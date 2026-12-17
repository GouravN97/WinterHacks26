// Run: node --test tests/
// Uses fake model replies, so it needs no AWS account.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler, normalizeProposal, mockConverse, SET_NEEDS_TOOL, ITEMS } from '../intake.mjs';

const call = (handler, body) => handler({ body: typeof body === 'string' ? body : JSON.stringify(body) });

test('schema only allows the agreed items', () => {
  const allowed = SET_NEEDS_TOOL.toolSpec.inputSchema.json.properties.needs.items.properties.itemType.enum;
  assert.deepEqual(allowed, ITEMS);
});

test('rounds quantities UP to a multiple of 5', () => {
  const out = normalizeProposal({ needs: [{ itemType: 'jackets', requested: 12 }, { itemType: 'socks', requested: 5 }] });
  assert.deepEqual(out.needs, [{ itemType: 'jackets', requested: 15 }, { itemType: 'socks', requested: 5 }]);
});

test('keeps 0 as 0 (shelter no longer needs it)', () => {
  const out = normalizeProposal({ needs: [{ itemType: 'jackets', requested: 0 }] });
  assert.deepEqual(out.needs, [{ itemType: 'jackets', requested: 0 }]);
});

test('unknown items go to unclear, never to needs', () => {
  const out = normalizeProposal({ needs: [{ itemType: 'water bottles', requested: 10 }, { itemType: 'blankets', requested: 20 }] });
  assert.deepEqual(out.needs, [{ itemType: 'blankets', requested: 20 }]);
  assert.match(out.unclear[0], /water bottles/);
});

test('same item twice is added up', () => {
  const out = normalizeProposal({ needs: [{ itemType: 'blankets', requested: 10 }, { itemType: 'blankets', requested: 10 }] });
  assert.deepEqual(out.needs, [{ itemType: 'blankets', requested: 20 }]);
});

test('negative, missing and non-numeric amounts are dropped into unclear', () => {
  const out = normalizeProposal({ needs: [
    { itemType: 'socks', requested: -5 },
    { itemType: 'jackets', requested: 'lots' },
    { itemType: 'sweaters' },
  ] });
  assert.deepEqual(out.needs, []);
  assert.equal(out.unclear.length, 3);
});

test('huge amounts are capped', () => {
  const out = normalizeProposal({ needs: [{ itemType: 'blankets', requested: 999999 }] });
  assert.equal(out.needs[0].requested, 500);
});

test('garbage from the model cannot crash it', () => {
  for (const bad of [null, undefined, {}, { needs: 'x' }, { needs: [null, 5, 'a'] }, { needs: [], unclear: [1, null, '  '] }]) {
    const out = normalizeProposal(bad);
    assert.ok(Array.isArray(out.needs) && Array.isArray(out.unclear));
  }
});

test('handler returns 200 with a normalized proposal', async () => {
  const h = makeHandler({ converse: async () => ({ needs: [{ itemType: 'blankets', requested: 18 }] }) });
  const res = await call(h, { shelterId: 's1', text: 'need 18 blankets' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body).needs, [{ itemType: 'blankets', requested: 20 }]);
});

test('any Bedrock error becomes 503 AI_UNAVAILABLE', async () => {
  const h = makeHandler({ converse: async () => { throw new Error('ValidationException: Operation not allowed'); } });
  const res = await call(h, { text: 'need blankets' });
  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).code, 'AI_UNAVAILABLE');
});

test('bad input gets 400, and the model is never called', async () => {
  let called = false;
  const h = makeHandler({ converse: async () => { called = true; return {}; } });
  for (const body of ['not json', {}, { text: '   ' }, { text: 'x'.repeat(1001) }]) {
    const res = await call(h, body);
    assert.equal(res.statusCode, 400);
  }
  assert.equal(called, false);
});

test('mock mode parses simple messages and flags the rest', async () => {
  const a = normalizeProposal(await mockConverse({ text: 'We need 20 blankets and 10 jackets' }));
  assert.deepEqual(a.needs, [{ itemType: 'blankets', requested: 20 }, { itemType: 'jackets', requested: 10 }]);
  const b = normalizeProposal(await mockConverse({ text: 'hello' }));
  assert.deepEqual(b.needs, []);
  assert.ok(b.unclear.length > 0);
});