// src/organizer/OrganizerWorkspace.jsx  (Role 4)
// The page App.jsx shows for the drive organizer role. App passes the shared driveId in.
// CSS classes are the ones VolunteerBoard uses.

import React from 'react';
import { isApiConfigured } from '../../shared/api.js';
import { useBoard } from '../shelter/useBoard.js';
import OrganizerView from './OrganizerView.jsx';

export default function OrganizerWorkspace({ driveId, onBack }) {
  const { board, error } = useBoard(driveId);

  return (
    <section className="volunteer-page">
      <button className="back back-compact" onClick={onBack}>← Change role</button>
      <div className="eyebrow">Drive organizer workspace</div>
      <h1>Keep every bundle<br className="desktop-break" /> moving.</h1>

      {!isApiConfigured && <p className="intro">The organizer workspace needs the live board. Set VITE_API_URL (see .env.example).</p>}
      {isApiConfigured && !driveId && <p className="intro">No drive is linked. Start a demo drive from the landing page, or open a shared drive link.</p>}
      {error && <p className="notice error" role="alert">{board ? "Can't reach the server. Showing the last numbers we had." : error}</p>}
      {isApiConfigured && driveId && !board && !error && <p className="intro">Getting the board ready…</p>}

      {board && <OrganizerView board={board} />}
    </section>
  );
}