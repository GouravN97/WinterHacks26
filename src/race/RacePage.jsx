// The race test page: 20 people claim one bundle at the same moment.
// Each stripe of the blanket is one claim.
import React, { useState } from 'react';
import './race.css';

const CLAIMS = 20;

async function runRaceTest(driveId) {
  const base = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
  if (!base) throw new Error('The API address is missing. Add VITE_API_URL to .env.local, then restart.');
  let res;
  try {
    res = await fetch(`${base}/api/drives/${driveId}/race-test`, { method: 'POST' });
  } catch {
    throw new Error("Couldn't reach the API. Check your connection, then run it again.");
  }
  if (!res.ok) throw new Error(`The test didn't finish (error ${res.status}). Run it again.`);
  return res.json();
}

function headline(phase, result) {
  if (phase === 'running') return 'Sending 20 claims…';
  if (phase !== 'done') return 'Who gets the bundle?';
  if (result.won !== 1) return `${result.won} people got the same bundle. That should never happen.`;
  return result.winner ? `Volunteer ${result.winner} got the bundle.` : 'One volunteer got the bundle.';
}

export default function RacePage({ driveId = 'demo' }) {
  const [phase, setPhase] = useState('idle');       // idle, running, done or failed
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  async function run() {
    setPhase('running');
    setResult(null);
    try {
      setResult(await runRaceTest(driveId));
      setPhase('done');
    } catch (err) {
      setError(err.message);
      setPhase('failed');
    }
  }

  const passed = phase === 'done' && result.won === 1 && result.refused === result.sent - 1 && result.checkOk;
  const numbers = [
    ['Claims sent', result?.sent],
    ['Got the bundle', result?.won],
    ['Refused', result?.refused],
    ['Collisions retried', result?.retries],
  ];

  return (
    <main className="race" data-phase={phase}>
      <header className="race-intro">
        <h1>20 people want the same blankets</h1>
        <p>This sends 20 claims for one bundle at the same moment, using the same code and database as the app.</p>
        <button type="button" onClick={run} disabled={phase === 'running'}>
          {phase === 'running' ? 'Running the race test' : 'Run the race test'}
        </button>
      </header>

      <div className="race-blanket" aria-hidden="true">
        {Array.from({ length: CLAIMS }, (_, i) => {
          const won = phase === 'done' && (result.winner ? result.winner === i + 1 : i < result.won);
          return <span key={i} className={won ? 'race-stripe race-won' : 'race-stripe'} style={{ '--i': i }}>{i + 1}</span>;
        })}
      </div>

      <div role="status">
        {phase === 'failed'
          ? <p className="race-headline race-bad">{error}</p>
          : <p className="race-headline">{headline(phase, result)}</p>}
        {phase === 'done' && (
          <p className={passed ? 'race-verdict race-good' : 'race-verdict race-bad'}>
            {passed ? 'Stock adds up' : 'Something is wrong with the stock'}
          </p>
        )}
      </div>

      <dl className="race-numbers">
        {numbers.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value ?? '–'}</dd></div>
        ))}
      </dl>

      {phase === 'done' && !passed && result.problems?.length > 0 && (
        <pre className="race-problems">{JSON.stringify(result.problems, null, 2)}</pre>
      )}
    </main>
  );
}
