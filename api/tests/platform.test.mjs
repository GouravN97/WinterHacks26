// No AWS needed:  npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emit, metric, setWriter } from '../metrics.mjs';
import { buildBoard, km, rerouteOffers, EVENT_LIMIT } from '../board.mjs';
import { sampleItems } from '../seed.mjs';
import { handler, ERRORS } from '../handler.mjs';
import { ITEM_TYPES } from '../items.mjs';

function capture(fn) {
  const lines = [];
  setWriter((line) => lines.push(JSON.parse(line)));
  try { fn(); } finally { setWriter((line) => process.stdout.write(`${line}\n`)); }
  return lines;
}

test('metrics: one embedded-metric line, totals plus a split by reason', () => {
  const [line] = capture(() => emit({ LatencyMs: 42, ClaimRefused: 1 }, { ClaimRefused: { Reason: 'BUNDLE_TAKEN' } }));
  const [total, byReason] = line._aws.CloudWatchMetrics;
  assert.deepEqual(total.Dimensions, [[]]);
  assert.deepEqual(total.Metrics, [{ Name: 'LatencyMs', Unit: 'Milliseconds' }, { Name: 'ClaimRefused', Unit: 'Count' }]);
  assert.deepEqual(byReason.Dimensions, [['Reason']]);
  assert.equal(line.Reason, 'BUNDLE_TAKEN');
  assert.equal(line.LatencyMs, 42);
  assert.equal(typeof line._aws.Timestamp, 'number');
});

test('metrics: the v2 one-liner works, and bad values are skipped', () => {
  const lines = capture(() => {
    metric('ClaimWon', 1);
    emit({ Nothing: undefined });
  });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].ClaimWon, 1);
});

test('km: Delhi distances are sensible', () => {
  const d = km({ lat: 28.6675, lng: 77.2280 }, { lat: 28.5933, lng: 77.2507 });
  assert.ok(d > 8 && d < 9, String(d));
});

test('seed: every shelter has a need row for every item type, and the stock adds up', () => {
  const items = sampleItems('t');
  const needs = items.filter((item) => item.SK.startsWith('NEED#'));
  const shelters = items.filter((item) => item.SK.startsWith('SHELTER#'));
  assert.equal(needs.length, shelters.length * ITEM_TYPES.length);
  assert.ok(needs.every((need) => need.requested % 5 === 0 && need.remaining === need.requested));
  assert.equal(buildBoard('t', items).stockOk, true);
});

const shelters = [
  { id: 'a', lat: 28.60, lng: 77.20 },
  { id: 'near', lat: 28.61, lng: 77.20 },
  { id: 'far', lat: 28.80, lng: 77.20 },
];
const run = (id, claimedAt, shelterId = 'a') => ({ id, claimedAt, shelterId, status: 'picked_up', itemType: 'blankets', qty: 5 });
const needRow = (shelterId, remaining) => ({ shelterId, itemType: 'blankets', remaining, cutAt: 1 });

test('offers: only enough drivers to cover the excess, newest first, nearest shelter with room', () => {
  const offers = rerouteOffers({
    shelters,
    needs: [needRow('a', -5), needRow('near', 5), needRow('far', 20)],
    runs: [run('old', 1), run('new', 2)],
  });
  assert.equal(offers.length, 1);
  assert.deepEqual([offers[0].runId, offers[0].toShelterId, offers[0].surplus], ['new', 'near', false]);
});

test('offers: two drivers never get sent to the same last 5', () => {
  const offers = rerouteOffers({
    shelters,
    needs: [needRow('a', -10), needRow('near', 5), needRow('far', 5)],
    runs: [run('r1', 1), run('r2', 2)],
  });
  assert.deepEqual(offers.map((o) => o.toShelterId), ['near', 'far']);
});

test('offers: nobody has room, so the run is surplus and delivers as planned', () => {
  const [offer] = rerouteOffers({ shelters, needs: [needRow('a', -5), needRow('near', 0)], runs: [run('r1', 1)] });
  assert.deepEqual([offer.toShelterId, offer.surplus, offer.km], [null, true, null]);
});

test('board: newest events first, capped, and no internal keys leak', () => {
  const items = sampleItems('t');
  for (let i = 0; i < 40; i += 1) {
    const time = new Date(Date.UTC(2026, 11, 18, 10, i)).toISOString();
    items.push({ PK: 'DRIVE#t', SK: `EVENT#${time}#x`, time, type: 'claimed', message: `m${i}` });
  }
  const board = buildBoard('t', items);
  assert.equal(board.events.length, EVENT_LIMIT);
  assert.equal(board.events[0].message, 'm39');
  for (const list of [board.points, board.shelters, board.bundles, board.needs]) {
    assert.ok(list.every((item) => !('PK' in item) && !('SK' in item) && !('ttl' in item)));
  }
});

const call = (routeKey, pathParameters = {}, body) => handler({
  routeKey, pathParameters, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
}).then((res) => ({ status: res.statusCode, body: JSON.parse(res.body) }));

test('handler: unknown route is a 404 with a code', async () => {
  const res = await call('DELETE /nope');
  assert.deepEqual([res.status, res.body.code], [404, 'NOT_FOUND']);
});

test('handler: bad input is refused before touching the database', async () => {
  const drive = { driveId: 'demo' };
  const cases = [
    ['POST /api/drives/{driveId}/claims', drive, '{not json'],
    ['POST /api/drives/{driveId}/claims', drive, { runId: 'r1', bundleId: 'b1', shelterId: 's1', volunteer: '  ', phone: '1' }],
    ['POST /api/drives/{driveId}/claims', drive, { runId: 'r 1', bundleId: 'b1', shelterId: 's1', volunteer: 'A', phone: '1' }],
    ['POST /api/drives/{driveId}/claims', { driveId: 'DRIVE#x' }, { runId: 'r1', bundleId: 'b1', shelterId: 's1', volunteer: 'A', phone: '1' }],
    ['PUT /api/drives/{driveId}/shelters/{shelterId}/needs/{itemType}', { ...drive, shelterId: 's1', itemType: 'hats' }, { oldRequested: 0, requested: 5 }],
    ['PUT /api/drives/{driveId}/shelters/{shelterId}/needs/{itemType}', { ...drive, shelterId: 's1', itemType: 'socks' }, { oldRequested: '0', requested: 5 }],
    ['POST /api/drives/{driveId}/runs/{runId}/deliver', { ...drive, runId: 'r1' }, { shelterId: 's1', received: 4.5 }],
    ['POST /api/drives/{driveId}/runs/{runId}/reroute', { ...drive, runId: 'r1' }, { fromShelterId: 's1' }],
  ];
  for (const [routeKey, params, body] of cases) {
    const res = await call(routeKey, params, body);
    assert.deepEqual([res.status, res.body.code], [400, 'BAD_INPUT'], `${routeKey} ${JSON.stringify(body)}`);
    assert.equal(res.body.message, ERRORS.BAD_INPUT[1]);
  }
});

test('handler: every error code has a status and a message', () => {
  for (const [code, [status, message]] of Object.entries(ERRORS)) {
    assert.ok(status >= 400 && message.length > 5, code);
  }
});
