import { useState } from 'react';
import { ROLE_OPTIONS } from '../shared/constants.js';

export default function App() {
  const [role, setRole] = useState('');

  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Blanket Run home">
          <span className="brand-mark" aria-hidden="true">B</span>
          Blanket Run
        </a>
        <span className="network"><span className="network-dot" /> Ready to help</span>
      </header>

      {!role ? (
        <section className="welcome">
          <div className="eyebrow">A little warmth goes a long way</div>
          <h1>Move blankets<br />where they’re needed.</h1>
          <p className="intro">One shared board keeps every bundle accounted for, from the collection point to the shelter.</p>
          <div className="role-picker">
            <label htmlFor="role">I’m here as a</label>
            <select id="role" value={role} onChange={(event) => setRole(event.target.value)}>
              <option value="">Choose your role</option>
              {ROLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
        </section>
      ) : (
        <section className="welcome">
          <button className="back" onClick={() => setRole('')}>← Change role</button>
          <div className="eyebrow">Volunteer workspace</div>
          <h1>Good to have<br />you with us.</h1>
          <p className="intro">Your bundle board and route suggestions will appear here once the team API is connected.</p>
          <div className="status-card"><span className="status-icon">✓</span><div><strong>{ROLE_OPTIONS.find((item) => item.value === role)?.label}</strong><span>Workspace scaffold is ready</span></div></div>
        </section>
      )}
      <footer>Every bundle gets where it needs to go.</footer>
    </main>
  );
}
