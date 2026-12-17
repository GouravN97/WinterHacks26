// src/shelter/ShelterScreen.jsx  (Role 4)
//
// React in 60 seconds, using this file:
//  - A component is a function that returns what to show (the HTML-looking part is JSX).
//  - useState remembers a value between redraws:  const [x, setX] = useState(start)
//    Calling setX(newValue) changes it and React redraws the screen.
//  - useEffect runs code when the screen appears (and cleans up when it goes away).
//    We use it to refresh the board every 2 seconds.
//  - onClick={...} runs a function when tapped. {value} shows a value. {list.map(...)} shows one thing per item.
//
// What the screen does:
//  1. Shows this shelter's needs from the board (refreshed every 2 s while the tab is visible).
//  2. Lets staff change the numbers, or paste a message and let the AI fill the numbers in.
//     The AI never saves anything. "Save needs" is the only thing that changes stock.
//  3. Lists runs that have been picked up for this shelter, so staff can confirm what arrived.
//
// Use it like:  <ShelterScreen driveId={driveId} shelterId="shelter-1" />

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, getJson, postJson, isApiConfigured } from '../../shared/api.js';

const STEP = 5;
const FALLBACK_ITEMS = ['blankets', 'jackets', 'sweaters', 'socks'];
const enc = encodeURIComponent;

// ---- board polling ------------------------------------------------------

function useBoard(driveId) {
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null);

  const refresh = useCallback(
    async (signal) => {
      try {
        setBoard(await getJson(`/api/drives/${enc(driveId)}/board`, { signal }));
        setError(null);
      } catch (e) {
        if (e.name !== 'AbortError') setError(e.message);
      }
    },
    [driveId],
  );

  useEffect(() => {
    const controller = new AbortController();
    refresh(controller.signal);
    const timer = setInterval(() => {
      if (!document.hidden) refresh(controller.signal); // pause while the tab is hidden
    }, 2000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [refresh]);

  return { board, error, refresh: () => refresh() };
}

// ---- the screen ---------------------------------------------------------

export default function ShelterScreen({ driveId, shelterId }) {
  const { board, error: boardError, refresh } = useBoard(driveId);

  // What the person has typed or tapped but not saved yet: itemType -> number.
  const [draft, setDraft] = useState({});
  // The value the screen was showing when they started editing that item. The server needs it
  // (oldRequested) so two staff members can't overwrite each other.
  const [base, setBase] = useState({});
  const [fromAi, setFromAi] = useState([]); // items the AI filled in, to label them

  const [message, setMessage] = useState('');
  const [unclear, setUnclear] = useState([]);
  const [received, setReceived] = useState({}); // runId -> number typed in the delivery box
  const [notice, setNotice] = useState(null); // { kind: 'info' | 'error' | 'ok', text }
  const [busy, setBusy] = useState(false);

  if (!isApiConfigured) return <p>Set VITE_API_URL (see .env.example) to connect to the API.</p>;
  if (!board) return <p>{boardError ?? 'Loading…'}</p>;

  const items = board.itemTypes ?? FALLBACK_ITEMS;
  const need = (itemType) => board.needs.find((n) => n.shelterId === shelterId && n.itemType === itemType);
  const serverValue = (itemType) => need(itemType)?.requested ?? 0;
  const shownValue = (itemType) => draft[itemType] ?? serverValue(itemType);
  const shelter = board.shelters.find((s) => s.id === shelterId);

  const startEditing = (itemType) => setBase((b) => (b[itemType] === undefined ? { ...b, [itemType]: serverValue(itemType) } : b));
  const forget = (itemType) => {
    setDraft((d) => { const { [itemType]: _gone, ...rest } = d; return rest; });
    setBase((b) => { const { [itemType]: _gone, ...rest } = b; return rest; });
  };

  // + and - buttons.
  function change(itemType, delta) {
    startEditing(itemType);
    setDraft((d) => ({ ...d, [itemType]: Math.max(0, shownValue(itemType) + delta) }));
    setFromAi((old) => old.filter((i) => i !== itemType)); // the person edited it, so it's theirs now
  }

  // "Read my message": the AI fills in the numbers. Nothing is saved.
  async function handleRead() {
    setBusy(true);
    setNotice(null);
    try {
      const result = await postJson(`/api/drives/${enc(driveId)}/intake`, { shelterId, text: message });
      for (const n of result.needs) {
        startEditing(n.itemType);
        setDraft((d) => ({ ...d, [n.itemType]: n.requested }));
      }
      setFromAi(result.needs.map((n) => n.itemType));
      setUnclear(result.unclear);
      setNotice({
        kind: 'info',
        area: 'read',
        text: result.needs.length ? 'Check the numbers below, then tap Save needs.' : "Couldn't find any items. Use the form below.",
      });
    } catch (err) {
      setNotice({ kind: 'error', area: 'read', text: err.message }); // the form is already on screen, so they can carry on
    } finally {
      setBusy(false);
    }
  }

  // "Save needs": the only place stock changes. Only items that really changed are sent.
  async function handleSave() {
    const changed = items.filter((i) => draft[i] !== undefined && draft[i] !== base[i]);
    if (!changed.length) {
      setNotice({ kind: 'info', area: 'save', text: 'Nothing to save. Change a number first.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      for (const itemType of changed) {
        try {
          await apiRequest(`/api/drives/${enc(driveId)}/shelters/${enc(shelterId)}/needs/${enc(itemType)}`, {
            method: 'PUT',
            body: JSON.stringify({ oldRequested: base[itemType], requested: draft[itemType] }),
          });
        } catch (err) {
          forget(itemType); // show the server's current number instead of our stale one
          throw err;
        }
        forget(itemType);
      }
      setFromAi([]);
      setUnclear([]);
      setNotice({ kind: 'ok', area: 'save', text: 'Saved. Volunteers can see your request.' });
    } catch (err) {
      setNotice({ kind: 'error', area: 'save', text: `${err.message} Check the numbers and try again.` });
    } finally {
      setBusy(false);
      refresh();
    }
  }

  // "Confirm delivery": how many actually arrived (0 up to the run's qty).
  async function handleDeliver(run) {
    const count = Number(received[run.id] ?? run.qty);
    if (!Number.isInteger(count) || count < 0 || count > run.qty) {
      setNotice({ kind: 'error', area: 'deliver', text: `Enter a whole number from 0 to ${run.qty}.` });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await postJson(`/api/drives/${enc(driveId)}/runs/${enc(run.id)}/deliver`, { shelterId, received: count });
      setNotice({ kind: 'ok', area: 'deliver', text: `Thanks. Recorded ${count} of ${run.qty} ${run.itemType}.` });
    } catch (err) {
      setNotice({ kind: 'error', area: 'deliver', text: err.message });
    } finally {
      setBusy(false);
      refresh();
    }
  }

  // Show a message only in the place where the button that caused it lives.
  const showNotice = (area) => notice?.area === area && (
    <p role="status" style={{ color: notice.kind === 'error' ? 'crimson' : notice.kind === 'ok' ? 'green' : 'inherit', fontWeight: 600 }}>
      {notice.text}
    </p>
  );

  const onTheWay = board.runs.filter((r) => r.shelterId === shelterId && r.status === 'picked_up');
  const waiting = board.runs.filter((r) => r.shelterId === shelterId && r.status === 'claimed');

  return (
    <div style={{ maxWidth: 480, padding: "16px 0" }}>
      <h2>{shelter?.name ?? "Your shelter"}</h2>
      {boardError && <p style={{ color: 'crimson' }}>Can't reach the server. Showing the last numbers we had.</p>}

      {/* 1. Optional: type a message and let the AI fill the numbers */}
      <section>
        <h2>What do you need?</h2>
        <label htmlFor="msg">Paste or type your request</label>
        <textarea
          id="msg"
          rows={3}
          style={{ width: '100%', fontSize: 16 }}
          placeholder="e.g. need 20 blankets and 10 jackets"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <button onClick={handleRead} disabled={busy || !message.trim()} style={{ fontSize: 16, padding: '10px 16px' }}>
          Read my message
        </button>
      </section>

      {showNotice('read')}
      {unclear.length > 0 && <p>Couldn't use: {unclear.join(', ')}</p>}

      {/* 2. The form. Always visible, so the AI is never required. */}
      <section>
        {items.map((itemType) => {
          const n = need(itemType);
          return (
            <div key={itemType} style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '8px 0' }}>
              <span style={{ flex: 1 }}>
                <span style={{ textTransform: 'capitalize' }}>{itemType}</span>
                {fromAi.includes(itemType) && <small> (from your message)</small>}
                {n && <small style={{ display: 'block', color: '#555' }}>not yet covered: {n.remaining} · delivered: {n.delivered}</small>}
              </span>
              <button onClick={() => change(itemType, -STEP)} aria-label={`fewer ${itemType}`} style={{ width: 44, height: 44, fontSize: 20 }}>−</button>
              <strong style={{ minWidth: 32, textAlign: 'center' }}>{shownValue(itemType)}</strong>
              <button onClick={() => change(itemType, STEP)} aria-label={`more ${itemType}`} style={{ width: 44, height: 44, fontSize: 20 }}>+</button>
            </div>
          );
        })}
        <button onClick={handleSave} disabled={busy} style={{ fontSize: 18, padding: '12px 20px', marginTop: 12 }}>
          Save needs
        </button>
        {showNotice('save')}
      </section>

      {/* 3. Deliveries */}
      <section>
        <h2>Deliveries</h2>
        {showNotice('deliver')}
        {waiting.length > 0 && <p>{waiting.length} claimed, waiting for pickup.</p>}
        {onTheWay.length === 0 && <p>Nothing on the way yet.</p>}
        {onTheWay.map((run) => (
          <div key={run.id} style={{ margin: '12px 0', padding: 12, border: '1px solid #ccc', borderRadius: 8 }}>
            <p style={{ margin: 0 }}>
              <strong>{run.volunteer}</strong> is bringing {run.qty} {run.itemType}
            </p>
            <label>
              How many arrived?{' '}
              <input
                type="number"
                min={0}
                max={run.qty}
                value={received[run.id] ?? run.qty}
                onChange={(e) => setReceived((r) => ({ ...r, [run.id]: e.target.value }))}
                style={{ width: 64, fontSize: 16 }}
              />
            </label>{' '}
            <button onClick={() => handleDeliver(run)} disabled={busy} style={{ fontSize: 16, padding: '8px 14px' }}>
              Confirm delivery
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}