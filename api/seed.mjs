// Sample drive data, and creating or resetting a drive.
// The data is made up: a winter blanket drive in Delhi.
import { randomUUID } from 'node:crypto';
import { BatchWriteCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { db, pk, TABLE } from './stock/core.mjs';
import { BUNDLE_SIZE, ITEM_TYPES } from './items.mjs';

export const DEMO_DRIVE = 'demo';
const KEEP_SECONDS = 3 * 24 * 3600; // drives made from the landing page tidy themselves away

const POINTS = [
  { id: 'p1', name: 'Lajpat Nagar collection point', lat: 28.5677, lng: 77.2433 },
  { id: 'p2', name: 'Karol Bagh collection point', lat: 28.6519, lng: 77.1909 },
  { id: 'p3', name: 'Mayur Vihar collection point', lat: 28.6080, lng: 77.2937 },
];

const SHELTERS = [
  { id: 's1', name: 'Shelter A, Kashmere Gate', lat: 28.6675, lng: 77.2280, phone: '+91 90000 00001' },
  { id: 's2', name: 'Shelter B, Sarai Kale Khan', lat: 28.5890, lng: 77.2560, phone: '+91 90000 00002' },
  { id: 's3', name: 'Shelter C, Nizamuddin', lat: 28.5933, lng: 77.2507, phone: '+91 90000 00003' },
];

// How many bundles of each item sit at each point.
const STOCK = {
  p1: { blankets: 4, jackets: 2, sweaters: 1 },
  p2: { blankets: 3, sweaters: 2, socks: 2 },
  p3: { blankets: 3, jackets: 2, socks: 1 },
};

// What each shelter asks for. Anything not listed starts at 0.
const NEEDS = {
  s1: { blankets: 20, jackets: 10 },
  s2: { blankets: 15, sweaters: 10, socks: 5 },
  s3: { blankets: 10, jackets: 5, socks: 10 },
};

export function sampleItems(driveId, { ttl } = {}) {
  const base = { PK: pk(driveId), ...(ttl !== undefined && { ttl }) };
  const items = [];
  for (const point of POINTS) items.push({ ...base, SK: `POINT#${point.id}`, ...point });
  for (const shelter of SHELTERS) items.push({ ...base, SK: `SHELTER#${shelter.id}`, ...shelter });

  let n = 0;
  for (const [pointId, counts] of Object.entries(STOCK)) {
    for (const [itemType, count] of Object.entries(counts)) {
      for (let i = 0; i < count; i += 1) {
        n += 1;
        items.push({ ...base, SK: `BUNDLE#b${n}`, id: `b${n}`, pointId, itemType,
          qty: BUNDLE_SIZE, status: 'available' });
      }
    }
  }

  for (const shelter of SHELTERS) {
    for (const itemType of ITEM_TYPES) {
      const requested = NEEDS[shelter.id][itemType] ?? 0;
      items.push({ ...base, SK: `NEED#${shelter.id}#${itemType}`, shelterId: shelter.id, itemType,
        requested, remaining: requested, delivered: 0 });
    }
  }

  const time = new Date().toISOString();
  items.push({ ...base, SK: `EVENT#${time}#seed`, time, type: 'seeded', message: 'The drive started' });
  return items;
}

async function batchWrite(requests) {
  for (let i = 0; i < requests.length; i += 25) {
    let pending = { [TABLE]: requests.slice(i, i + 25) };
    for (let attempt = 0; pending[TABLE]?.length; attempt += 1) {
      if (attempt === 8) throw new Error('DynamoDB kept returning unprocessed items');
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt));
      const { UnprocessedItems } = await db.send(new BatchWriteCommand({ RequestItems: pending }));
      pending = UnprocessedItems ?? {};
    }
  }
}

async function driveKeys(driveId) {
  const keys = [];
  let ExclusiveStartKey;
  do {
    const page = await db.send(new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': pk(driveId) },
      ProjectionExpression: 'PK, SK',
      ...(ExclusiveStartKey && { ExclusiveStartKey }),
    }));
    keys.push(...(page.Items ?? []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return keys;
}

// The demo drive keeps forever so judges can open it any time; other drives expire.
const ttlFor = (driveId) => (driveId === DEMO_DRIVE
  ? undefined : Math.floor(Date.now() / 1000) + KEEP_SECONDS);

export async function seedDrive(driveId) {
  await batchWrite(sampleItems(driveId, { ttl: ttlFor(driveId) }).map((Item) => ({ PutRequest: { Item } })));
  return { driveId };
}

// A fresh drive for "Start a demo drive", so two people trying it never collide.
export async function createDrive() {
  return seedDrive(`d-${randomUUID().slice(0, 8)}`);
}

// Wipes the drive and puts the sample data back. Not a stock change: it replaces the
// whole ledger, so it doesn't go through the stock rules.
export async function resetDrive(driveId) {
  const keys = await driveKeys(driveId);
  await batchWrite(keys.map((Key) => ({ DeleteRequest: { Key } })));
  return seedDrive(driveId);
}
