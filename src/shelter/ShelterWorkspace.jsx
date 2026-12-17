// src/shelter/ShelterWorkspace.jsx  (Role 4)
// The page App.jsx shows for the Shelter role. App creates the drive and passes driveId in,
// so the volunteer and shelter screens share one drive. This page asks "which shelter are you?"
// and then shows ShelterScreen for that shelter. CSS classes are the ones VolunteerBoard uses.

import React, { useEffect, useState } from 'react';
import { getJson, isApiConfigured } from '../../shared/api.js';
import ShelterScreen from './ShelterScreen.jsx';

export default function ShelterWorkspace({ driveId, onBack }) {
  const [shelters, setShelters] = useState([]);
  const [shelterId, setShelterId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isApiConfigured || !driveId) return undefined; // App may still be creating the drive
    let active = true;
    (async () => {
      try {
        const board = await getJson(`/api/drives/${encodeURIComponent(driveId)}/board`);
        if (!active) return;
        setShelters(board.shelters ?? []);
        setShelterId((current) => current || board.shelters?.[0]?.id || '');
        setError('');
      } catch (e) {
        if (active) setError(e.message || 'Could not connect to the board.');
      }
    })();
    return () => { active = false; };
  }, [driveId]);

  return (
    <section className="volunteer-page">
      <button className="back back-compact" onClick={onBack}>← Change role</button>
      <div className="eyebrow">Shelter workspace</div>
      <h1>Tell volunteers<br className="desktop-break" /> what you need.</h1>

      {!isApiConfigured && <p className="intro">The shelter workspace needs the live board. Set VITE_API_URL (see .env.example).</p>}
      {error && <p className="notice error" role="alert">{error}</p>}
      {isApiConfigured && !driveId && <p className="intro">No drive is linked. Start a demo drive from the landing page, or open a shared drive link.</p>}
      {isApiConfigured && driveId && !error && !shelterId && <p className="intro">Getting the board ready…</p>}

      {shelterId && (
        <>
          <label className="field-label" htmlFor="my-shelter">Which shelter are you?</label>
          <select id="my-shelter" value={shelterId} onChange={(e) => setShelterId(e.target.value)}>
            {shelters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <ShelterScreen key={shelterId} driveId={driveId} shelterId={shelterId} />
        </>
      )}
    </section>
  );
}