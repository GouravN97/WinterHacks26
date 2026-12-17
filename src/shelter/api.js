// web/src/shelter/api.js  (Role 4)
// Every call from the shelter screens to the backend lives in this one file.
// When Role 3's shared API client arrives, change only this file.

const BASE = '/api/drives';

async function request(path, options) {
  const res = await fetch(BASE + path, {
    headers: { 'content-type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // The backend sends { code, message }. Keep both so screens can react to the code.
    const err = new Error(data.message || 'Something went wrong');
    err.code = data.code;
    throw err;
  }
  return data;
}

// Ask the AI to read a message. Returns { needs: [{ itemType, requested }], unclear: [...] }
export function readMessage(driveId, shelterId, text) {
  return request(`/${driveId}/intake`, {
    method: 'POST',
    body: JSON.stringify({ shelterId, text }),
  });
}

// TODO: match the real "PUT needs" route and body from v1 before connecting to the live API.
export function saveNeed(driveId, shelterId, itemType, requested) {
  return request(`/${driveId}/shelters/${shelterId}/needs`, {
    method: 'PUT',
    body: JSON.stringify({ itemType, requested }),
  });
}