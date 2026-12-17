// Run against a real DynamoDB table:  TABLE_NAME=blanket-test npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { TABLE, db, pk, getItem, getDriveItems } from '../stock/core.mjs';
import { claim } from '../stock/claim.mjs';
import { pickup, release, reroute, deliver, changeNeed, settle, check } from '../stock/runs.mjs';
import { raceTest } from '../race-test.mjs';

const ttl = Math.floor(Date.now() / 1000) + 86400;
async function newDrive({ bundles = 6, needs = { s1: 50, s2: 15 } } = {}) {
  const driveId = `test-${randomUUID()}`, base = { PK: pk(driveId), itemType: 'blankets', ttl };
  const items = [
    ...Array.from({ length: bundles }, (_, i) => ({ SK: `BUNDLE#b${i + 1}`, id: `b${i + 1}`, qty: 5, status: 'available' })),
    ...Object.entries(needs).map(([shelterId, n]) => ({ SK: `NEED#${shelterId}#blankets`, shelterId,
      requested: n, remaining: n, delivered: 0 }))];
  await Promise.all(items.map((item) => db.send(new PutCommand({ TableName: TABLE, Item: { ...base, ...item } }))));
  return driveId;
}
const claimOne = (driveId, extra) => claim({ driveId, runId: randomUUID(), bundleId: 'b1', shelterId: 's1',
  volunteer: 'Asha', phone: '0000000000', ...extra });
const need = (driveId, shelterId) => getItem(driveId, `NEED#${shelterId}#blankets`);
const count = (results, code) => results.filter((r) => (code ? r.reason?.code === code : r.status === 'fulfilled')).length;
const stockAddsUp = async (driveId) => assert.deepEqual(check(await getDriveItems(driveId)), []);
const cutToZero = (driveId) => changeNeed({ driveId, shelterId: 's1', itemType: 'blankets', oldRequested: 50, requested: 0 });

test('1. 20 claims on one bundle: exactly 1 wins', async () => {
  const result = await raceTest();
  console.log(result);
  assert.deepEqual([result.won, result.refused, result.checkOk], [1, 19, true]);
});

test('2. 20 bundles, one shelter with room for 5: exactly 5 win', async () => {
  const driveId = await newDrive({ bundles: 20, needs: { s1: 25 } });
  const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => claimOne(driveId, { bundleId: `b${i + 1}` })));
  assert.deepEqual([count(results), count(results, 'NEED_FILLED')], [5, 15]);
  await stockAddsUp(driveId);
});

test('3. The same claim sent three times: one run', async () => {
  const driveId = await newDrive(), runId = randomUUID();
  const results = await Promise.allSettled([1, 2, 3].map(() => claimOne(driveId, { runId })));
  assert.equal(count(results), 3);
  assert.equal((await getDriveItems(driveId)).filter((item) => item.SK.startsWith('RUN#')).length, 1);
  await stockAddsUp(driveId);
});

test('4. Five board loads as a hold expires: stock comes back once', async () => {
  const driveId = await newDrive(), run = await claimOne(driveId);
  await db.send(new UpdateCommand({ TableName: TABLE, Key: { PK: run.PK, SK: run.SK },
    UpdateExpression: 'SET expiresAt = :past', ExpressionAttributeValues: { ':past': Date.now() - 1 } }));
  await Promise.all([1, 2, 3, 4, 5].map(() => settle(driveId)));
  assert.equal((await need(driveId, 's1')).remaining, 50);
  await assert.rejects(pickup({ driveId, runId: run.id }), { code: 'WRONG_STATUS' });
  await stockAddsUp(driveId);
});

test('5. A pickup and a need cut together: picked up or released, never both', async () => {
  for (let i = 0; i < 10; i++) {
    const driveId = await newDrive(), run = await claimOne(driveId);
    await Promise.allSettled([pickup({ driveId, runId: run.id }), cutToZero(driveId)]);
    assert.ok(['picked_up', 'released'].includes((await getItem(driveId, run.SK)).status));
    await stockAddsUp(driveId);
  }
});

test('6. Reroute, then 4 of 5 arrive, with every request sent twice', async () => {
  const driveId = await newDrive(), { id: runId } = await claimOne(driveId);
  const twice = async (fn) => { await fn(); await fn(); };
  await twice(() => pickup({ driveId, runId }));
  await twice(() => cutToZero(driveId));
  assert.equal((await need(driveId, 's1')).remaining, -5);
  await twice(() => reroute({ driveId, runId, fromShelterId: 's1', toShelterId: 's2' }));
  await twice(() => deliver({ driveId, runId, shelterId: 's2', received: 4 }));
  const { delivered, remaining } = await need(driveId, 's2');
  assert.deepEqual([delivered, remaining], [4, 11]);
  await stockAddsUp(driveId);
});

test('7. Random overlapping actions: the stock always adds up', async () => {
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const allowed = ['WRONG_STATUS', 'BUNDLE_TAKEN', 'NEED_FILLED', 'BUSY'];
  for (let session = 0; session < 5; session++) {
    const driveId = await newDrive({ needs: { s1: 15, s2: 15 } });
    for (let round = 0; round < 8; round++) {
      const items = await getDriveItems(driveId), runs = items.filter((item) => item.SK.startsWith('RUN#'));
      const results = await Promise.allSettled(Array.from({ length: 6 }, () => {
        const run = pick(runs), shelter = pick(['s1', 's2']);
        const { requested } = items.find((item) => item.SK === `NEED#${shelter}#blankets`);
        const actions = [
          () => claimOne(driveId, { bundleId: `b${pick([1, 2, 3, 4, 5, 6])}`, shelterId: shelter }),
          () => changeNeed({ driveId, shelterId: shelter, itemType: 'blankets', oldRequested: requested, requested: pick([0, 5, 10, 15, 20]) }),
          () => settle(driveId),
          ...(run ? [
            () => pickup({ driveId, runId: run.id }), () => release({ driveId, runId: run.id }),
            () => deliver({ driveId, runId: run.id, shelterId: run.shelterId, received: pick([4, 5]) }),
            () => reroute({ driveId, runId: run.id, fromShelterId: run.shelterId, toShelterId: run.shelterId === 's1' ? 's2' : 's1' }),
          ] : [])];
        return pick(actions)();
      }));
      for (const r of results) if (r.status === 'rejected') assert.ok(allowed.includes(r.reason.code), String(r.reason));
      await stockAddsUp(driveId);
    }
  }
});

test('8. A request cannot get around an expired hold', async () => {
  const driveId = await newDrive(), run = await claimOne(driveId);
  await db.send(new UpdateCommand({ TableName: TABLE, Key: { PK: run.PK, SK: run.SK },
    UpdateExpression: 'SET expiresAt = :past', ExpressionAttributeValues: { ':past': Date.now() - 1 } }));
  await assert.rejects(pickup({ driveId, runId: run.id, now: 0 }), { code: 'WRONG_STATUS' });
});

test('9. Bad input is refused with BAD_INPUT', async () => {
  const driveId = await newDrive(), { id: runId } = await claimOne(driveId);
  const bad = { code: 'BAD_INPUT' };
  await assert.rejects(claimOne(driveId, { volunteer: '' }), bad);
  await assert.rejects(changeNeed({ driveId, shelterId: 's1', itemType: 'blankets', oldRequested: 50, requested: 7 }), bad);
  await assert.rejects(deliver({ driveId, runId, shelterId: 's1', received: 6 }), bad);
  await assert.rejects(reroute({ driveId, runId, fromShelterId: 's1', toShelterId: 's1' }), bad);
});

test('10. check() notices when the stock is wrong', async () => {
  const driveId = await newDrive();
  await claimOne(driveId);
  const broken = async (SK, change) => check((await getDriveItems(driveId))
    .map((item) => (item.SK === SK ? { ...item, ...change } : item)));
  assert.ok((await broken('NEED#s1#blankets', { delivered: 99 })).length);
  assert.ok((await broken('NEED#s1#blankets', { remaining: 50 })).length);
  assert.ok((await broken('BUNDLE#b1', { status: 'available' })).length);
  assert.ok((await broken('BUNDLE#b2', { status: 'claimed' })).length);
  assert.ok((await broken('BUNDLE#b2', { status: 'delivered' })).length);
});
