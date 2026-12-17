// ApiFunction: picks the route, calls the stock rules, and turns every error into a clear reply.
// API Gateway HTTP API, payload format 2.0: event.routeKey is e.g. "POST /api/drives/{driveId}/claims".
import { StockError, takeRetries } from './stock/core.mjs';
import { claim } from './stock/claim.mjs';
import { changeNeed, deliver, pickup, release, reroute } from './stock/runs.mjs';
import { getBoard } from './board.mjs';
import { createDrive, resetDrive } from './seed.mjs';
import { emit } from './metrics.mjs';
import { ITEM_TYPES } from './items.mjs';

// Every error code the API can return, its HTTP status, and what a screen should say.
export const ERRORS = {
  BAD_INPUT: [400, 'Something in that request was missing or wrong.'],
  NOT_FOUND: [404, 'That no longer exists. The board will refresh.'],
  BUNDLE_TAKEN: [409, 'Someone just claimed this bundle.'],
  NEED_FILLED: [409, 'That shelter has enough of this now.'],
  WRONG_STATUS: [409, 'This changed while you were looking. The board will refresh.'],
  RUN_EXISTS: [409, 'That claim was already used for a different bundle.'],
  BUSY: [503, 'Busy right now. Tap again.'],
  AI_UNAVAILABLE: [503, "Couldn't read that message. Fill the form instead."],
  SERVER_ERROR: [500, 'Something went wrong on our side. Try again.'],
};

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isId = (value) => typeof value === 'string' && ID.test(value);
const isText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;

function need(condition) {
  if (!condition) throw new StockError('BAD_INPUT');
}

function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try {
    const body = JSON.parse(raw);
    return body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  } catch {
    throw new StockError('BAD_INPUT');
  }
}

const reply = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

const clean = (item) => {
  if (!item || typeof item !== 'object') return item;
  const { PK, SK, ttl, ...rest } = item;
  return rest;
};

// Runs one stock call and writes its metric line, whatever happens.
async function stockCall(action, fn) {
  takeRetries(); // start counting from zero for this call
  const started = Date.now();
  let refusal;
  try {
    return clean(await fn());
  } catch (err) {
    refusal = err.code ?? 'SERVER_ERROR';
    throw err;
  } finally {
    const values = { LatencyMs: Date.now() - started, ConflictRetries: takeRetries() };
    const split = {};
    if (action === 'claim') {
      values[refusal ? 'ClaimRefused' : 'ClaimWon'] = 1;
      if (refusal) split.ClaimRefused = { Reason: refusal };
    }
    emit(values, split);
  }
}

const ROUTES = {
  'POST /api/drives': async () => createDrive(),

  'GET /api/drives/{driveId}/board': async ({ driveId }) => {
    takeRetries();
    const board = await getBoard(driveId);
    const retries = takeRetries();
    if (retries) emit({ ConflictRetries: retries });
    if (!board) throw new StockError('NOT_FOUND');
    return board;
  },

  'POST /api/drives/{driveId}/reset': async ({ driveId }) => resetDrive(driveId),

  'POST /api/drives/{driveId}/claims': async ({ driveId }, body) => {
    const { runId, bundleId, shelterId, volunteer, phone } = body;
    need(isId(runId) && isId(bundleId) && isId(shelterId));
    need(isText(volunteer, 60) && isText(phone, 20));
    return stockCall('claim', () => claim({ driveId, runId, bundleId, shelterId,
      volunteer: volunteer.trim(), phone: phone.trim() }));
  },

  'POST /api/drives/{driveId}/runs/{runId}/pickup': async ({ driveId, runId }) =>
    stockCall('pickup', () => pickup({ driveId, runId })),

  'POST /api/drives/{driveId}/runs/{runId}/release': async ({ driveId, runId }) =>
    stockCall('release', () => release({ driveId, runId })),

  'POST /api/drives/{driveId}/runs/{runId}/reroute': async ({ driveId, runId }, body) => {
    const { fromShelterId, toShelterId } = body;
    need(isId(fromShelterId) && isId(toShelterId));
    return stockCall('reroute', () => reroute({ driveId, runId, fromShelterId, toShelterId }));
  },

  'POST /api/drives/{driveId}/runs/{runId}/deliver': async ({ driveId, runId }, body) => {
    const { shelterId, received } = body;
    need(isId(shelterId) && Number.isInteger(received));
    return stockCall('deliver', () => deliver({ driveId, runId, shelterId, received }));
  },

  'PUT /api/drives/{driveId}/shelters/{shelterId}/needs/{itemType}': async ({ driveId, shelterId, itemType }, body) => {
    const { oldRequested, requested } = body;
    need(ITEM_TYPES.includes(itemType));
    need(Number.isInteger(oldRequested) && Number.isInteger(requested) && requested <= 10000);
    return stockCall('changeNeed', () => changeNeed({ driveId, shelterId, itemType, oldRequested, requested }));
  },
};

export async function handler(event) {
  try {
    const route = ROUTES[event.routeKey];
    if (!route) return reply(404, { code: 'NOT_FOUND', message: 'No such route.' });
    const params = event.pathParameters ?? {};
    need(Object.values(params).every(isId));
    const result = await route(params, parseBody(event));
    return reply(200, result);
  } catch (err) {
    if (err instanceof StockError && ERRORS[err.code]) {
      const [status, message] = ERRORS[err.code];
      return reply(status, { code: err.code, message, ...err.details });
    }
    console.error(err);
    emit({ ServerErrors: 1 });
    const [status, message] = ERRORS.SERVER_ERROR;
    return reply(status, { code: 'SERVER_ERROR', message });
  }
}
