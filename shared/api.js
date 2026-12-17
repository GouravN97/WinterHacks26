import { API_ERROR_MESSAGES } from './constants.js';

const API_BASE_URL = (import.meta.env?.VITE_API_URL ?? '').replace(/\/$/, '');
export const isApiConfigured = Boolean(API_BASE_URL);

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener('abort', abort);
      resolve();
    }
    function abort() {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    }
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export class ApiError extends Error {
  constructor(code, details = {}, serverMessage) {
    super(serverMessage ?? API_ERROR_MESSAGES[code] ?? 'Something went wrong. Please try again.');
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
  }
}

/** Shared JSON transport. Only GET requests retry on lost connections; mutations never auto-retry. */
export async function apiRequest(path, { signal, retries, ...options } = {}) {
  const method = (options.method ?? 'GET').toUpperCase();
  const retryCount = retries ?? (method === 'GET' ? 2 : 0);
  let response;
  for (let attempt = 0; ; attempt += 1) {
    try {
      response = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        method,
        signal,
        headers: { Accept: 'application/json', ...(options.body && { 'Content-Type': 'application/json' }), ...options.headers },
      });
      break;
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      if (attempt >= retryCount || method !== 'GET') throw new ApiError('NETWORK_ERROR');
      await pause(250 * (2 ** attempt), signal);
    }
  }

  const payload = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const code = payload?.code ?? payload?.error ?? 'REQUEST_FAILED';
    const { code: _code, error: _error, message, ...details } = payload ?? {};
    throw new ApiError(code, payload?.details ?? details, message);
  }
  return payload;
}

export const getJson = (path, options) => apiRequest(path, { ...options, method: 'GET' });

export const postJson = (path, body, options) => apiRequest(path, {
  ...options,
  method: 'POST',
  body: JSON.stringify(body),
});

/** A claim is safe to retry with the same runId: the API returns the original run. */
export async function claimBundle({ driveId, bundleId, shelterId, volunteer, phone }, {
  runId = `run-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
  signal,
  maxAttempts = 3,
} = {}) {
  let lastError;
  const path = `/api/drives/${encodeURIComponent(driveId)}/claims`;
  const body = { runId, bundleId, shelterId, volunteer, phone };
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await postJson(path, body, { signal });
    } catch (error) {
      lastError = error;
      const retryable = error.code === 'BUSY' || error.code === 'NETWORK_ERROR';
      if (!retryable || attempt === maxAttempts - 1) throw error;
      await pause(300 * (2 ** attempt), signal);
    }
  }
  throw lastError;
}

/** Pickup, release and reroute are idempotent in the stock API, so retrying the same action is safe. */
export async function runAction(driveId, runId, action, body = {}, { signal, maxAttempts = 3 } = {}) {
  const allowed = new Set(['pickup', 'release', 'reroute']);
  if (!allowed.has(action)) throw new TypeError(`Unsupported run action: ${action}`);
  const path = `/api/drives/${encodeURIComponent(driveId)}/runs/${encodeURIComponent(runId)}/${action}`;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await postJson(path, body, { signal });
    } catch (error) {
      if (!['BUSY', 'NETWORK_ERROR'].includes(error.code) || attempt >= maxAttempts - 1) throw error;
      await pause(300 * (2 ** attempt), signal);
    }
  }
}
