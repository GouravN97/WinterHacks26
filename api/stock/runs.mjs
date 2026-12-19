import {
  db,
  eventStep,
  getDriveItems,
  getItem,
  pk,
  StockError,
  TABLE,
  transact,
} from './core.mjs';

const runKey = (driveId, runId) => ({ PK: pk(driveId), SK: `RUN#${runId}` });
const bundleKey = (driveId, bundleId) => ({ PK: pk(driveId), SK: `BUNDLE#${bundleId}` });
const needKey = (driveId, shelterId, itemType) => ({ PK: pk(driveId), SK: `NEED#${shelterId}#${itemType}` });

async function readRun(driveId, runId) {
  const run = await getItem(driveId, `RUN#${runId}`);
  if (!run) throw new StockError('NOT_FOUND');
  return run;
}

async function alreadyAt(driveId, runId, predicate) {
  const run = await getItem(driveId, `RUN#${runId}`);
  return predicate(run) ? run : null;
}

export async function pickup({ driveId, runId }) {
  const now = Date.now();
  const run = await readRun(driveId, runId);
  if (run.status === 'picked_up') return run;
  if (run.status !== 'claimed') throw new StockError('WRONG_STATUS');
  try {
    await transact([
      {
        fail: 'WRONG_STATUS',
        Update: {
          TableName: TABLE,
          Key: runKey(driveId, runId),
          UpdateExpression: 'SET #s = :next REMOVE expiresAt',
          ConditionExpression: '#s = :current AND expiresAt > :now',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':next': 'picked_up', ':current': 'claimed', ':now': now },
        },
      },
      {
        fail: 'WRONG_STATUS',
        Update: {
          TableName: TABLE,
          Key: bundleKey(driveId, run.bundleId),
          UpdateExpression: 'SET #s = :next',
          ConditionExpression: 'runId = :run',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':next': 'picked_up', ':run': runId },
        },
      },
      eventStep(driveId, 'picked_up', `${run.volunteer} picked up ${run.qty} ${run.itemType}`, run.ttl),
    ]);
    return { ...run, status: 'picked_up', pickedUpAt: now, expiresAt: undefined };
  } catch (err) {
    if (err.code === 'WRONG_STATUS') {
      const repeated = await alreadyAt(driveId, runId, (saved) => saved?.status === 'picked_up');
      if (repeated) return repeated;
    }
    throw err;
  }
}

// People can only cancel. The other reasons are for settle(), so a request body can't choose them.
export async function release({ driveId, runId }) {
  return releaseRun(driveId, runId, 'cancelled');
}

// reason: 'cancelled' (a person), 'expired' (the hold ran out) or 'surplus' (the shelter needs fewer)
async function releaseRun(driveId, runId, reason) {
  const run = await readRun(driveId, runId);
  if (run.status === 'released') return run;
  if (run.status !== 'claimed') throw new StockError('WRONG_STATUS');

  const runCondition = ['#s = :claimed'];
  const runValues = { ':claimed': 'claimed', ':released': 'released' };
  if (reason === 'expired') {
    runCondition.push('expiresAt <= :now');
    runValues[':now'] = Date.now();
  }
  const needCondition = reason === 'surplus' ? 'remaining < :zero' : undefined;
  const needValues = { ':qty': run.qty };
  if (needCondition) needValues[':zero'] = 0;

  try {
    await transact([
      {
        fail: 'WRONG_STATUS',
        Update: {
          TableName: TABLE,
          Key: runKey(driveId, runId),
          UpdateExpression: 'SET #s = :released REMOVE expiresAt',
          ConditionExpression: runCondition.join(' AND '),
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: runValues,
        },
      },
      {
        fail: 'WRONG_STATUS',
        Update: {
          TableName: TABLE,
          Key: bundleKey(driveId, run.bundleId),
          UpdateExpression: 'SET #s = :available REMOVE runId',
          ConditionExpression: 'runId = :run',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':available': 'available', ':run': runId },
        },
      },
      {
        fail: 'WRONG_STATUS',
        Update: {
          TableName: TABLE,
          Key: needKey(driveId, run.shelterId, run.itemType),
          UpdateExpression: 'SET remaining = remaining + :qty',
          ...(needCondition && { ConditionExpression: needCondition }),
          ExpressionAttributeValues: needValues,
        },
      },
      eventStep(driveId, 'released', `${run.volunteer}'s ${run.itemType} run was released: ${reason}`, run.ttl),
    ]);
    return { ...run, status: 'released', expiresAt: undefined };
  } catch (err) {
    if (err.code === 'WRONG_STATUS') {
      const repeated = await alreadyAt(driveId, runId, (saved) => saved?.status === 'released');
      if (repeated) return repeated;
    }
    throw err;
  }
}

export async function deliver({ driveId, runId, shelterId, received }) {
  const run = await readRun(driveId, runId);
  if (!Number.isInteger(received) || received < 0 || received > run.qty) throw new StockError('BAD_INPUT');
  if (run.status === 'delivered' && run.shelterId === shelterId && run.received === received) return run;
  if (run.status !== 'picked_up' || run.shelterId !== shelterId) throw new StockError('WRONG_STATUS');

  try {
    await transact([
      {
        fail: 'WRONG_STATUS',
        Update: {
          TableName: TABLE,
          Key: runKey(driveId, runId),
          UpdateExpression: 'SET #s = :delivered, received = :received, deliveredAt = :now',
          ConditionExpression: '#s = :picked AND shelterId = :shelter',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: {
            ':delivered': 'delivered', ':picked': 'picked_up', ':received': received,
            ':now': Date.now(), ':shelter': shelterId,
          },
        },
      },
      {
        fail: 'WRONG_STATUS',
        Update: {
          TableName: TABLE,
          Key: bundleKey(driveId, run.bundleId),
          UpdateExpression: 'SET #s = :delivered',
          ConditionExpression: 'runId = :run',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':delivered': 'delivered', ':run': runId },
        },
      },
      {
        fail: 'WRONG_STATUS',
        Update: {
          TableName: TABLE,
          Key: needKey(driveId, shelterId, run.itemType),
          UpdateExpression: 'SET delivered = if_not_exists(delivered, :zero) + :received, remaining = remaining + :shortfall',
          ExpressionAttributeValues: {
            ':zero': 0, ':received': received, ':shortfall': run.qty - received,
          },
        },
      },
      eventStep(driveId, 'delivered', `${received} of ${run.qty} ${run.itemType} arrived`, run.ttl),
    ]);
    return { ...run, status: 'delivered', received, deliveredAt: Date.now() };
  } catch (err) {
    if (err.code === 'WRONG_STATUS') {
      const repeated = await alreadyAt(driveId, runId,
        (saved) => saved?.status === 'delivered' && saved.shelterId === shelterId);
      if (repeated) return repeated;
    }
    throw err;
  }
}

export async function reroute({ driveId, runId, fromShelterId, toShelterId }) {
  if (!toShelterId || fromShelterId === toShelterId) throw new StockError('BAD_INPUT');
  const run = await readRun(driveId, runId);
  if (run.status === 'picked_up' && run.shelterId === toShelterId) return run;
  if (run.status !== 'picked_up' || run.shelterId !== fromShelterId) throw new StockError('WRONG_STATUS');

  try {
    await transact([
      {
        fail: 'WRONG_STATUS',
        Update: {
          TableName: TABLE,
          Key: runKey(driveId, runId),
          UpdateExpression: 'SET shelterId = :to',
          ConditionExpression: '#s = :picked AND shelterId = :from',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':picked': 'picked_up', ':from': fromShelterId, ':to': toShelterId },
        },
      },
      {
        fail: 'WRONG_STATUS',
        Update: {
          TableName: TABLE,
          Key: needKey(driveId, fromShelterId, run.itemType),
          UpdateExpression: 'SET remaining = remaining + :qty',
          ExpressionAttributeValues: { ':qty': run.qty },
        },
      },
      {
        fail: 'NEED_FILLED',
        Update: {
          TableName: TABLE,
          Key: needKey(driveId, toShelterId, run.itemType),
          UpdateExpression: 'SET remaining = remaining - :qty',
          ConditionExpression: 'remaining >= :qty',
          ExpressionAttributeValues: { ':qty': run.qty },
        },
      },
      eventStep(driveId, 'rerouted', `${run.volunteer}'s ${run.itemType} run was rerouted`, run.ttl),
    ]);
    return { ...run, shelterId: toShelterId };
  } catch (err) {
    if (err.code === 'WRONG_STATUS') {
      const repeated = await alreadyAt(driveId, runId,
        (saved) => saved?.status === 'picked_up' && saved.shelterId === toShelterId);
      if (repeated) return repeated;
    }
    throw err;
  }
}

export async function changeNeed({ driveId, shelterId, itemType, oldRequested, requested }) {
  if (!Number.isInteger(oldRequested) || !Number.isInteger(requested)
    || requested < 0 || requested % 5 !== 0) {
    throw new StockError('BAD_INPUT');
  }
  const need = await getItem(driveId, `NEED#${shelterId}#${itemType}`);
  if (!need) throw new StockError('NOT_FOUND');
  if (need.requested === requested) return { ...need };
  if (need.requested !== oldRequested) throw new StockError('WRONG_STATUS');
  const delta = requested - oldRequested;
  // Only used to word the activity message, so a missing shelter record falls back to the id.
  const shelter = await getItem(driveId, `SHELTER#${shelterId}`);
  const who = shelter?.name ?? shelterId;
  const now = Date.now();

  try {
    await transact([
      {
        fail: 'WRONG_STATUS',
        Update: {
          TableName: TABLE,
          Key: needKey(driveId, shelterId, itemType),
          UpdateExpression: `SET requested = :requested, remaining = remaining + :delta${delta < 0 ? ', cutAt = :now' : ''}`,
          ConditionExpression: 'requested = :old',
          ExpressionAttributeValues: {
            ':requested': requested, ':delta': delta, ':old': oldRequested,
            ...(delta < 0 && { ':now': now }),
          },
        },
      },
      eventStep(driveId, 'need_changed', `${who} ${delta < 0 ? 'cut' : 'raised'} ${itemType} from ${oldRequested} to ${requested}`, need.ttl),
    ]);
  } catch (err) {
    if (err.code === 'WRONG_STATUS') {
      const current = await getItem(driveId, `NEED#${shelterId}#${itemType}`);
      if (current?.requested === requested) return current;
    }
    throw err;
  }
  await settle(driveId);
  return getItem(driveId, `NEED#${shelterId}#${itemType}`);
}

// Tidies up, then returns every item in the drive. The board calls this on each refresh,
// so it only reads the drive again when something changed.
export async function settle(driveId) {
  let items = await getDriveItems(driveId);
  let changed = false;

  async function tryRelease(run, reason) {
    try {
      await releaseRun(driveId, run.id, reason);
      changed = true;
      return true;
    } catch (err) {
      if (!['WRONG_STATUS', 'BUSY'].includes(err.code)) throw err; // another screen got there first
      return false;
    }
  }

  const now = Date.now();
  for (const run of items) {
    if (run.SK.startsWith('RUN#') && run.status === 'claimed' && run.expiresAt <= now) {
      await tryRelease(run, 'expired');
    }
  }
  if (changed) items = await getDriveItems(driveId);
  changed = false;

  const needs = items.filter((item) => item.SK.startsWith('NEED#') && item.remaining < 0);
  for (const need of needs) {
    const [, shelterId, itemType] = need.SK.split('#');
    const candidates = items
      .filter((run) => run.SK.startsWith('RUN#') && run.status === 'claimed'
        && run.shelterId === shelterId && run.itemType === itemType)
      .sort((a, b) => b.claimedAt - a.claimedAt);
    let { remaining } = need;
    for (const run of candidates) {
      if (remaining >= 0) break;
      if (await tryRelease(run, 'surplus')) remaining += run.qty;
    }
  }
  return changed ? getDriveItems(driveId) : items;
}

// Returns a list of problems. It should always be empty.
export function check(items) {
  const problems = [];
  const needs = items.filter((item) => item.SK?.startsWith('NEED#'));
  const bundles = items.filter((item) => item.SK?.startsWith('BUNDLE#'));
  const runs = items.filter((item) => item.SK?.startsWith('RUN#'));
  const held = ['claimed', 'picked_up'];
  const total = (list, field) => list.reduce((sum, run) => sum + (run[field] ?? 0), 0);

  for (const need of needs) {
    const [, shelterId, itemType] = need.SK.split('#');
    const mine = runs.filter((run) => run.shelterId === shelterId && run.itemType === itemType);
    const expected = need.requested - total(mine.filter((run) => held.includes(run.status)), 'qty')
      - need.delivered;
    if (need.remaining !== expected) {
      problems.push({ code: 'NEED_BALANCE', key: need.SK, expected, actual: need.remaining });
    }
    const arrived = total(mine.filter((run) => run.status === 'delivered'), 'received');
    if (need.delivered !== arrived) {
      problems.push({ code: 'DELIVERED_MISMATCH', key: need.SK, expected: arrived, actual: need.delivered });
    }
  }

  for (const bundle of bundles) {
    const active = runs.filter((run) => run.bundleId === bundle.id && held.includes(run.status));
    if (active.length > 1) {
      problems.push({ code: 'MULTIPLE_ACTIVE_RUNS', key: bundle.SK, runIds: active.map((run) => run.id) });
    } else if (active.length === 1) {
      if (bundle.runId !== active[0].id || bundle.status !== active[0].status) {
        problems.push({ code: 'BUNDLE_RUN_MISMATCH', key: bundle.SK, runId: active[0].id, status: active[0].status });
      }
    } else if (held.includes(bundle.status)) {
      problems.push({ code: 'HELD_WITHOUT_RUN', key: bundle.SK, status: bundle.status });
    } else if (bundle.status === 'delivered'
      && runs.find((run) => run.id === bundle.runId)?.status !== 'delivered') {
      problems.push({ code: 'DELIVERED_WITHOUT_RUN', key: bundle.SK });
    }
  }
  return problems;
}