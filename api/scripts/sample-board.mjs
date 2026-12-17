// Prints a realistic board reply from the sample data, with no AWS needed.
// Screens can build against it before the API is live:
//   node api/scripts/sample-board.mjs > api/sample/board.json
import { sampleItems } from '../seed.mjs';
import { buildBoard } from '../board.mjs';

const driveId = 'demo';
const items = sampleItems(driveId);
const at = Date.parse('2026-12-18T09:00:00Z');
const PK = items[0].PK;
const set = (SK, change) => Object.assign(items.find((item) => item.SK === SK), change);
const event = (minute, type, message) => {
  const time = new Date(at + minute * 60000).toISOString();
  items.push({ PK, SK: `EVENT#${time}#m${minute}`, time, type, message });
};

// Asha has claimed a bundle and has 25 minutes left to pick it up.
items.push({ PK, SK: 'RUN#r-asha', id: 'r-asha', bundleId: 'b1', shelterId: 's1', itemType: 'blankets',
  qty: 5, volunteer: 'Asha', phone: '+91 90000 10001', status: 'claimed', claimedAt: at + 5 * 60000,
  expiresAt: at + 35 * 60000 });
set('BUNDLE#b1', { status: 'claimed', runId: 'r-asha' });
event(5, 'claimed', 'Asha claimed 5 blankets');
event(5, 'rejected', "Ravi's claim was refused: already taken");

// Ravi is on the road to Shelter A with jackets, but Shelter A just cut jackets from 10 to 0,
// so the board offers him Shelter C instead.
items.push({ PK, SK: 'RUN#r-ravi', id: 'r-ravi', bundleId: 'b5', shelterId: 's1', itemType: 'jackets',
  qty: 5, volunteer: 'Ravi', phone: '+91 90000 10002', status: 'picked_up', claimedAt: at + 2 * 60000 });
set('BUNDLE#b5', { status: 'picked_up', runId: 'r-ravi' });
set('NEED#s1#jackets', { requested: 0, remaining: -5, cutAt: at + 8 * 60000 });
event(2, 'claimed', 'Ravi claimed 5 jackets');
event(4, 'picked_up', 'Ravi picked up 5 jackets');
event(8, 'need_changed', 'jackets: 10 to 0');

// Meera's run was delivered to Shelter B, 4 of 5 arrived.
items.push({ PK, SK: 'RUN#r-meera', id: 'r-meera', bundleId: 'b8', shelterId: 's2', itemType: 'blankets',
  qty: 5, volunteer: 'Meera', phone: '+91 90000 10003', status: 'delivered', claimedAt: at,
  received: 4, deliveredAt: at + 9 * 60000 });
set('BUNDLE#b8', { status: 'delivered', runId: 'r-meera' });
set('NEED#s2#blankets', { remaining: 11, delivered: 4 });
event(9, 'delivered', '4 of 5 blankets arrived');

set('NEED#s1#blankets', { remaining: 15 });

const board = buildBoard(driveId, items, at + 10 * 60000);
if (!board.stockOk) throw new Error('sample board does not add up');
console.log(JSON.stringify(board, null, 2));
