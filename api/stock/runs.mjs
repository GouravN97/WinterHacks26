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

export async function pickup({ driveId, runId, now = Date.now() }) {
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

export async function release({ driveId, runId, expiredOnly = false, surplusOnly = false, now = Date.now() }) {
  const run = await readRun(driveId, runId);
  if (run.status === 'released') return run;
  if (run.status !== 'claimed') throw new StockError('WRONG_STATUS');

  const runCondition = ['#s = :claimed'];
  const runValues = { ':claimed': 'claimed', ':released': 'released' };
  if (expiredOnly) {
    runCondition.push('expiresAt <= :now');
    runValues[':now'] = now;
  }
  const needCondition = surplusOnly ? 'remaining < :zero' : undefined;
  const needValues = { ':qty': run.qty };
  if (surplusOnly) needValues[':zero'] = 0;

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
      eventStep(driveId, 'released', `${run.volunteer}'s ${run.itemType} run was released`, run.ttl),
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
  if (!Number.isInteger(received) || received < 0 || received > run.qty) throw new StockError('BAD_REQUEST');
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
  if (fromShelterId === toShelterId) throw new StockError('BAD_REQUEST');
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
  if (!Number.isInteger(oldRequested) || !Number.isInteger(requested) || requested < 0) {
    throw new StockError('BAD_REQUEST');
  }
  const need = await getItem(driveId, `NEED#${shelterId}#${itemType}`);
  if (!need) throw new StockError('NOT_FOUND');
  if (need.requested === requested) return { ...need };
  if (need.requested !== oldRequested) throw new StockError('WRONG_STATUS');
  const delta = requested - oldRequested;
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
      eventStep(driveId, 'need_changed', `${itemType}: ${oldRequested} to ${requested}`, need.ttl),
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

export async function settle(driveId, now = Date.now()) {
  const items = await getDriveItems(driveId);
  const runs = items.filter((item) => item.SK?.startsWith('RUN#'));
  for (const run of runs) {
    if (run.status === 'claimed' && run.expiresAt <= now) {
      try { await release({ driveId, runId: run.id, expiredOnly: true, now }); }
      catch (err) { if (!['WRONG_STATUS', 'BUSY'].includes(err.code)) throw err; }
    }
  }

  const freshItems = await getDriveItems(driveId);
  const needs = freshItems.filter((item) => item.SK?.startsWith('NEED#') && item.remaining < 0);
  for (const need of needs) {
    const [, shelterId, itemType] = need.SK.split('#');
    const candidates = freshItems
      .filter((run) => run.SK?.startsWith('RUN#') && run.status === 'claimed'
        && run.shelterId === shelterId && run.itemType === itemType)
      .sort((a, b) => b.claimedAt - a.claimedAt);
    let remaining = need.remaining;
    for (const run of candidates) {
      if (remaining >= 0) break;
      try {
        await release({ driveId, runId: run.id, surplusOnly: true, now });
        remaining += run.qty;
      } catch (err) {
        if (!['WRONG_STATUS', 'BUSY'].includes(err.code)) throw err;
      }
    }
  }
  return getDriveItems(driveId);
}

export function check(items) {
  const problems = [];
  const needs = items.filter((item) => item.SK?.startsWith('NEED#'));
  const bundles = items.filter((item) => item.SK?.startsWith('BUNDLE#'));
  const runs = items.filter((item) => item.SK?.startsWith('RUN#'));

  for (const need of needs) {
    const [, shelterId, itemType] = need.SK.split('#');
    const held = runs.filter((run) => run.shelterId === shelterId && run.itemType === itemType
      && ['claimed', 'picked_up'].includes(run.status)).reduce((sum, run) => sum + run.qty, 0);
    const delivered = runs.filter((run) => run.shelterId === shelterId && run.itemType === itemType
      && run.status === 'delivered').reduce((sum, run) => sum + (run.received ?? 0), 0);
    const expected = need.requested - held - delivered;
    if (need.remaining !== expected) {
      problems.push({ code: 'NEED_BALANCE', key: need.SK, expected, actual: need.remaining });
    }
  }

  for (const bundle of bundles) {
    const active = runs.filter((run) => run.bundleId === bundle.id
      && ['claimed', 'picked_up'].includes(run.status));
    if (active.length > 1) {
      problems.push({ code: 'MULTIPLE_ACTIVE_RUNS', key: bundle.SK, runIds: active.map((run) => run.id) });
    }
    if (active.length === 1 && (bundle.runId !== active[0].id || bundle.status !== active[0].status)) {
      problems.push({ code: 'BUNDLE_RUN_MISMATCH', key: bundle.SK, runId: active[0].id, status: active[0].status });
    }
    if (active.length === 0 && bundle.runId) {
      const linked = runs.find((run) => run.id === bundle.runId);
      if (linked && bundle.status !== linked.status) {
        problems.push({ code: 'BUNDLE_RUN_MISMATCH', key: bundle.SK, runId: linked.id, status: linked.status });
      }
    }
  }
  return problems;
}
