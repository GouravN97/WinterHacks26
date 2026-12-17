import React, { useState } from 'react';
import { ROLE_OPTIONS } from '../shared/constants.js';
import VolunteerBoard from './VolunteerBoard.jsx';
import ShelterWorkspace from './shelter/ShelterWorkspace.jsx';

export default function App() {
  const [role, setRole] = useState('');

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
        </section>
      ) : role === 'volunteer' ? (
        <VolunteerBoard onBack={() => setRole('')} />
      ) : role === 'shelter' ? (
        <ShelterWorkspace onBack={() => setRole('')} />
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