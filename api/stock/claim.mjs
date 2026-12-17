import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { db, eventStep, getItem, pk, StockError, TABLE, transact } from './core.mjs';

export const HOLD_MS = Number(process.env.HOLD_SECONDS ?? 1800) * 1000;

export async function claim({ driveId, runId, bundleId, shelterId, volunteer, phone }) {
  const bundle = await getItem(driveId, `BUNDLE#${bundleId}`);
  if (!bundle) throw new StockError('NOT_FOUND');
  if (!runId || !shelterId || !volunteer || !phone) throw new StockError('BAD_REQUEST');

  const { itemType, qty, ttl } = bundle;
  const PK = pk(driveId);
  const now = Date.now();
  const run = {
    PK,
    SK: `RUN#${runId}`,
    id: runId,
    bundleId,
    shelterId,
    itemType,
    qty,
    volunteer,
    phone,
    status: 'claimed',
    claimedAt: now,
    expiresAt: now + HOLD_MS,
    ...(ttl !== undefined && { ttl }),
  };

  try {
    await transact([
      {
        fail: 'RUN_EXISTS',
        Put: {
          TableName: TABLE,
          Item: run,
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      },
      {
        fail: 'BUNDLE_TAKEN',
        Update: {
          TableName: TABLE,
          Key: { PK, SK: `BUNDLE#${bundleId}` },
          UpdateExpression: 'SET #s = :claimed, runId = :run',
          ConditionExpression: '#s = :available',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: {
            ':claimed': 'claimed',
            ':available': 'available',
            ':run': runId,
          },
        },
      },
      {
        fail: 'NEED_FILLED',
        Update: {
          TableName: TABLE,
          Key: { PK, SK: `NEED#${shelterId}#${itemType}` },
          UpdateExpression: 'SET remaining = remaining - :qty',
          ConditionExpression: 'remaining >= :qty',
          ExpressionAttributeValues: { ':qty': qty },
        },
      },
      eventStep(driveId, 'claimed', `${volunteer} claimed ${qty} ${itemType}`, ttl),
    ]);
    return run;
  } catch (err) {
    if (err.code === 'RUN_EXISTS') {
      const saved = await getItem(driveId, `RUN#${runId}`);
      if (saved?.bundleId === bundleId && saved.volunteer === volunteer) return saved;
      throw new StockError('WRONG_STATUS');
    }

    if (err.code === 'BUNDLE_TAKEN' || err.code === 'NEED_FILLED') {
      if (err.code === 'BUNDLE_TAKEN') {
        const current = await getItem(driveId, `BUNDLE#${bundleId}`);
        const holder = current?.runId && await getItem(driveId, `RUN#${current.runId}`);
        err.details.by = holder?.volunteer;
      }
      const reason = err.code === 'BUNDLE_TAKEN' ? 'already taken' : 'shelter has enough';
      const rejected = eventStep(driveId, 'rejected', `${volunteer}'s claim was refused: ${reason}`, ttl);
      await db.send(new PutCommand(rejected.Put));
    }
    throw err;
  }
}
