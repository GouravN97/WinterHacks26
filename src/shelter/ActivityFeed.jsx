// src/shelter/ActivityFeed.jsx  (Role 4)
// A plain list of what just happened on the drive, newest first, from board.events.
// Used on the shelter screen now, and reusable on the organizer view.
//
// board.events looks like: [{ time, type, message }], newest first, at most 30.
// `time` might be an ISO string or a number of milliseconds, so we accept both.
// Ages are measured against board.serverTime (the server's clock), not the phone's.

import React from 'react';

const toMs = (time) => (typeof time === 'number' ? time : Date.parse(time));

function ago(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${Math.round(seconds)} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  return `${Math.floor(seconds / 3600)} h ago`;
}

export default function ActivityFeed({ events = [], serverTime, limit = 8 }) {
  const now = serverTime ?? Date.now();
  const shown = events.slice(0, limit);

  return (
    <section aria-label="Recent activity">
      <h2>Recent activity</h2>
      {shown.length === 0 && <p>Nothing has happened yet.</p>}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {shown.map((event, i) => (
          <li key={`${event.time}-${i}`} style={{ display: 'flex', gap: 12, padding: '6px 0', borderBottom: '1px solid #e5e5e5' }}>
            <span style={{ flex: 1 }}>{event.message}</span>
            <small style={{ color: '#666', whiteSpace: 'nowrap' }}>{ago((now - toMs(event.time)) / 1000)}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}