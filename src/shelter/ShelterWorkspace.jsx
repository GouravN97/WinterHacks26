// src/shelter/ShelterWorkspace.jsx  (Role 4)
// The page App.jsx shows for the Shelter role: gets the shared drive, asks "which shelter are you?",
// then shows ShelterScreen for that shelter. The CSS classes are the ones VolunteerBoard uses.

import React, { useEffect, useState } from 'react';
import { getJson, isApiConfigured } from '../../shared/api.js';
import { getOrCreateDrive } from '../../shared/drive.js';
import ShelterScreen from './ShelterScreen.jsx';

export default function ShelterWorkspace({ onBack }) {
  const [driveId, setDriveId] = useState('');
  const [shelters, setShelters] = useState([]);
  const [shelterId, setShelterId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isApiConfigured) return undefined;
    let active = true;
    (async () => {
      try {
        const { driveId: id } = await getOrCreateDrive();
        const board = await getJson(`/api/drives/${encodeURIComponent(id)}/board`);
        if (!active) return;
        setDriveId(id);
        setShelters(board.shelters ?? []);
        setShelterId(board.shelters?.[0]?.id ?? '');
      } catch (e) {
        if (active) setError(e.message || 'Could not connect to the board.');
      }
    })();
    return () => { active = false; };
  }, []);

  return (
    <section className="volunteer-page">
      <button className="back back-compact" onClick={onBack}>← Change role</button>
      <div className="eyebrow">Shelter workspace</div>
      <h1>Tell volunteers<br className="desktop-break" /> what you need.</h1>

      {!isApiConfigured && <p className="intro">The shelter workspace needs the live board. Set VITE_API_URL (see .env.example).</p>}
      {error && <p className="notice error" role="alert">{error}</p>}
      {isApiConfigured && !error && !driveId && <p className="intro">Getting the board ready…</p>}

      {driveId && (
        <>
          <label className="field-label" htmlFor="my-shelter">Which shelter are you?</label>
          <select id="my-shelter" value={shelterId} onChange={(e) => setShelterId(e.target.value)}>
            {shelters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {shelterId && <ShelterScreen key={shelterId} driveId={driveId} shelterId={shelterId} />}
        </>
      )}
    </section>
  );
}