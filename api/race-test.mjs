// RaceTestFunction: 20 people claim one bundle at the same moment.
// It makes its own small drive, so it never touches the demo data.
import { randomUUID } from 'node:crypto';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { TABLE, db, pk, getDriveItems, takeRetries } from './stock/core.mjs';
import { claim } from './stock/claim.mjs';
import { check } from './stock/runs.mjs';
import { emit } from './metrics.mjs';

const PEOPLE = 20;

export async function raceTest() {
  const driveId = `race-${randomUUID()}`;
  const base = { PK: pk(driveId), ttl: Math.floor(Date.now() / 1000) + 86400 };
  const put = (item) => db.send(new PutCommand({ TableName: TABLE, Item: { ...base, ...item } }));
  await put({ SK: 'BUNDLE#b1', id: 'b1', pointId: 'p1', itemType: 'blankets', qty: 5, status: 'available' });
  await put({ SK: 'NEED#s1#blankets', shelterId: 's1', itemType: 'blankets',
    requested: 100, remaining: 100, delivered: 0 });       // plenty of room, so only the bundle decides

  takeRetries();
  const results = await Promise.allSettled(Array.from({ length: PEOPLE }, (_, i) => claim({
    driveId, runId: randomUUID(), bundleId: 'b1', shelterId: 's1',
    volunteer: `Volunteer ${i + 1}`, phone: '0000000000' })));

  const won = results.filter((r) => r.status === 'fulfilled').length;
  const winner = results.findIndex((r) => r.status === 'fulfilled') + 1;   // 0 if nobody won
  const refused = results.filter((r) => r.reason?.code === 'BUNDLE_TAKEN').length;
  const problems = check(await getDriveItems(driveId));
  return { sent: PEOPLE, won, winner, refused, other: PEOPLE - won - refused,
    retries: takeRetries(), checkOk: problems.length === 0, problems };
}

export async function handler() {
  try {
    const started = Date.now();
    const result = { ...await raceTest(), ms: Date.now() - started };
    emit({ ClaimWon: result.won, ClaimRefused: result.refused, ConflictRetries: result.retries,
      RaceTests: 1, RaceTestFailures: result.checkOk && result.won === 1 ? 0 : 1 },
    { ClaimRefused: { Reason: 'BUNDLE_TAKEN' } });
    return { statusCode: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(result) };
  } catch (err) {
    console.error(err);
    return { statusCode: 500, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'SERVER_ERROR' }) };
  }
}
