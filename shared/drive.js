// shared/drive.js
// One demo drive per visitor, shared by every role screen (volunteer, shelter, coordinator).
// Order: the ?drive= part of the address, then this browser tab's saved drive, then create a new one.
// The drive is written into the address, so copying the link to a second phone opens the SAME drive.

import { postJson } from './api.js';

const KEY = 'blanketRunDrive';
let pending; // so two screens asking at once only create one drive

function fromUrl() {
  try { return new URLSearchParams(window.location.search).get('drive'); } catch { return null; }
}
function fromStorage() {
  try { return window.sessionStorage.getItem(KEY); } catch { return null; }
}
function remember(driveId) {
  try { window.sessionStorage.setItem(KEY, driveId); } catch { /* storage can be blocked, that's fine */ }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('drive', driveId);
    window.history.replaceState(null, '', url);
  } catch { /* ignore */ }
}

/** Returns { driveId }, the same shape as POST /api/drives. */
export function getOrCreateDrive() {
  const existing = fromUrl() ?? fromStorage();
  if (existing) {
    remember(existing);
    return Promise.resolve({ driveId: existing });
  }
  pending ??= postJson('/api/drives', {})
    .then((result) => { remember(result.driveId); return result; })
    .finally(() => { pending = null; });
  return pending;
}