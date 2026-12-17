import { API_ERROR_MESSAGES } from './constants.js';

const API_BASE_URL = (import.meta.env?.VITE_API_URL ?? '').replace(/\/$/, '');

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
