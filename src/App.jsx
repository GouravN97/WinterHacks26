import React, { useState } from 'react';
import { ROLE_OPTIONS } from '../shared/constants.js';
import { isApiConfigured, postJson } from '../shared/api.js';
import VolunteerBoard from './volunteer/VolunteerBoard.jsx';
import ShelterWorkspace from './shelter/ShelterWorkspace.jsx';
import OrganizerWorkspace from './organizer/OrganizerWorkspace.jsx';
import RacePage from './race/RacePage.jsx';

export default function App() {
  const params = new URLSearchParams(window.location.search);
  // The race test for the video: /?view=race (uses the demo drive unless ?drive= is given)
  if (params.get('view') === 'race') return <RacePage driveId={params.get('drive') || 'demo'} />;
  return <Board />;
}

function Board() {
  const initialDriveId = new URLSearchParams(window.location.search).get('drive') ?? '';
  const [role, setRole] = useState(() => initialDriveId ? 'volunteer' : '');
  const [driveId, setDriveId] = useState(initialDriveId);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');

  async function handleStartDrive() {
    setStarting(true);
    setStartError('');
    try {
      const newDriveId = isApiConfigured ? (await postJson('/api/drives', {})).driveId : 'demo';
      const url = new URL(window.location.href);
      url.searchParams.set('drive', newDriveId);
      window.history.pushState({}, '', url);
      setDriveId(newDriveId);
      setRole('volunteer');
    } catch (error) {
      setStartError(error.message || 'Could not start a drive. Please try again.');
    } finally {
      setStarting(false);
    }
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      return 'Shared drive link copied.';
    } catch {
      return 'Copy the drive link from your browser address bar.';
    }
  }

  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Blanket Run home" onClick={(event) => { event.preventDefault(); setRole(''); }}>
          <span className="brand-mark" aria-hidden="true">B</span>
          Blanket Run
        </a>
        <span className="network"><span className="network-dot" /> Warmth, on the way</span>
      </header>

      {!role ? (
        <section className="welcome">
          <div className="eyebrow">A little warmth goes a long way</div>
          <h1>Move blankets<br />where they’re needed.</h1>
          <p className="intro">A shared board keeps every bundle accounted for, from the collection point to the shelter.</p>
          <div className="role-picker">
            <label htmlFor="role">I’m here as a</label>
            <select id="role" value={role} onChange={(event) => setRole(event.target.value)}>
              <option value="">Choose your role</option>
              {ROLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
          <button className="start-drive-button" onClick={handleStartDrive} disabled={starting}>
            {starting ? 'Starting your drive…' : 'Start a demo drive'} <span>→</span>
          </button>
          {!isApiConfigured && <p className="demo-caption">Uses the sample board on this device. Add the deployed API URL for a shared live drive.</p>}
          {startError && <p className="start-feedback" role="status">{startError}</p>}
        </section>
      ) : role === 'volunteer' ? (
        <VolunteerBoard driveId={driveId} onBack={() => setRole('')} onCopyLink={handleCopyLink} />
      ) : role === 'shelter' ? (
        <ShelterWorkspace driveId={driveId} onBack={() => setRole('')} />
      ) : role === 'organizer' ? (
        <OrganizerWorkspace driveId={driveId} onBack={() => setRole('')} />
      ) : (
        <section className="welcome">
          <button className="back" onClick={() => setRole('')}>← Change role</button>
          <div className="eyebrow">{ROLE_OPTIONS.find((item) => item.value === role)?.label} workspace</div>
          <h1>Thanks for<br />being here.</h1>
          <p className="intro">This workspace is coming soon. Choose Volunteer to explore available bundles and routes.</p>
        </section>
      )}
      <footer>Every bundle gets where it needs to go.</footer>
    </main>
  );
}
