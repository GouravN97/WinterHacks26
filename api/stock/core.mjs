import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';

export const TABLE = process.env.TABLE_NAME;
export const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
export const pk = (driveId) => `DRIVE#${driveId}`;

export class StockError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.name = 'StockError';
    this.code = code;
    this.details = details;
  }
}

const RETRY = new Set([
  'TransactionConflict',
  'ThrottlingError',
  'ProvisionedThroughputExceeded',
]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function getItem(driveId, SK) {
  const { Item } = await db.send(new GetCommand({
    TableName: TABLE,
    Key: { PK: pk(driveId), SK },
    ConsistentRead: true,
  }));
  return Item;
}

export async function getDriveItems(driveId) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const page = await db.send(new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': pk(driveId) },
      ConsistentRead: true,
      ...(ExclusiveStartKey && { ExclusiveStartKey }),
    }));
    items.push(...(page.Items ?? []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

// Each step may include `fail`, the StockError code for its failed condition.
export async function transact(steps) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      return await db.send(new TransactWriteCommand({
        TransactItems: steps.map(({ fail, ...step }) => step),
      }));
    } catch (err) {
      if (err.name !== 'TransactionCanceledException') throw err;
      const reasons = err.CancellationReasons ?? [];
      const failed = reasons.findIndex((reason) => reason.Code === 'ConditionalCheckFailed');
      if (failed >= 0) throw new StockError(steps[failed]?.fail ?? 'WRONG_STATUS');
      if (!reasons.some((reason) => RETRY.has(reason.Code))) throw err;
      if (attempt === 9) break;
      await sleep(Math.random() * Math.min(1000, 50 * 2 ** attempt));
    }
  }
  throw new StockError('BUSY');
}

export function eventStep(driveId, type, message, ttl) {
  const time = new Date().toISOString();
  return {
    Put: {
      TableName: TABLE,
      Item: {
        PK: pk(driveId),
        SK: `EVENT#${time}#${randomUUID().slice(0, 8)}`,
        time,
        type,
        message,
        ...(ttl !== undefined && { ttl }),
      },
    },
  };
}
