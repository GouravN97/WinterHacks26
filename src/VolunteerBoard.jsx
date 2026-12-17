import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import sampleBoard from '../api/sample/board.json';
import { ApiError, claimBundle, getJson, isApiConfigured, postJson } from '../shared/api.js';
import { ITEM_TYPES, RUN_STATUS } from '../shared/constants.js';
import { nearestBundles } from '../shared/geo.js';
import RouteMap from './RouteMap.jsx';

const freshSample = () => JSON.parse(JSON.stringify(sampleBoard));
const claimId = () => `run-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
const titleCase = (word) => word.charAt(0).toUpperCase() + word.slice(1);
const oneDecimal = (value) => `${value.toFixed(1)} km`;
let driveCreationPromise;

function startDemoDrive() {
  if (!driveCreationPromise) {
    driveCreationPromise = postJson('/api/drives', {}).finally(() => { driveCreationPromise = null; });
  }
  return driveCreationPromise;
}

export default function VolunteerBoard({ onBack }) {
  const [board, setBoard] = useState(null);
  const [driveId, setDriveId] = useState('');
  const [mode, setMode] = useState(isApiConfigured ? 'connecting' : 'sample');
  const [loadMessage, setLoadMessage] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [selectedId, setSelectedId] = useState('');
  const [originId, setOriginId] = useState('p1');
  const [origin, setOrigin] = useState(null);
  const [locationMessage, setLocationMessage] = useState('');
  const [volunteer, setVolunteer] = useState('');
  const [phone, setPhone] = useState('');
  const [shelterId, setShelterId] = useState('');
  const [busyBundleId, setBusyBundleId] = useState('');
  const [notice, setNotice] = useState(null);
  const [claimedRun, setClaimedRun] = useState(null);
  const pendingClaims = useRef(new Map());

  const loadLiveBoard = useCallback(async (id, signal) => {
    const next = await getJson(`/api/drives/${encodeURIComponent(id)}/board`, { signal });
    setBoard(next);
  }, []);

  useEffect(() => {
    let active = true;
    let timer;
    let inFlight = false;
    const controller = new AbortController();

    async function initialize() {
      if (!isApiConfigured) {
        setBoard(freshSample());
        setMode('sample');
        return;
      }
      setMode('connecting');
      setLoadMessage('Starting a drive…');
      try {
        const result = await startDemoDrive();
        if (!active) return;
        setDriveId(result.driveId);
        const initial = await getJson(`/api/drives/${encodeURIComponent(result.driveId)}/board`, { signal: controller.signal });
        if (!active) return;
        setBoard(initial);
        setMode('live');
        setLoadMessage('');
        timer = window.setInterval(async () => {
          if (!active || document.visibilityState !== 'visible' || inFlight) return;
          inFlight = true;
          try {
            await loadLiveBoard(result.driveId, controller.signal);
            if (active) setLoadMessage('');
          } catch (error) {
            if (active && error.name !== 'AbortError') setLoadMessage('Live refresh paused. Your last board is still here.');
          } finally {
            inFlight = false;
          }
        }, 2000);
      } catch (error) {
        if (!active || error.name === 'AbortError') return;
        setMode('error');
        setLoadMessage(error.message || 'Could not connect to the live board.');
      }
    }
    initialize();
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [loadLiveBoard]);

  const pointsById = useMemo(() => Object.fromEntries((board?.points ?? []).map((point) => [point.id, point])), [board]);
  const selectedBundle = board?.bundles.find((bundle) => bundle.id === selectedId) ?? null;
  const selectedPoint = selectedBundle ? pointsById[selectedBundle.pointId] : null;
  const availableBundles = (board?.bundles ?? []).filter((bundle) => bundle.status === RUN_STATUS.AVAILABLE);
  const visibleBundles = availableBundles.filter((bundle) => filterType === 'all' || bundle.itemType === filterType);
  const bundleWithLocation = useMemo(() => availableBundles.map((bundle) => ({ ...bundle, location: pointsById[bundle.pointId] })), [availableBundles, pointsById]);
  const activeOrigin = origin ?? pointsById[originId] ?? board?.points?.[0];
  const nearby = useMemo(() => nearestBundles(activeOrigin, bundleWithLocation, 3), [activeOrigin, bundleWithLocation]);
  const eligibleShelters = selectedBundle ? (board?.shelters ?? []).filter((shelter) => {
    const need = board?.needs.find((item) => item.shelterId === shelter.id && item.itemType === selectedBundle.itemType);
    return (need?.remaining ?? 0) >= selectedBundle.qty;
  }) : [];
  const selectedShelter = eligibleShelters.find((shelter) => shelter.id === shelterId) ?? eligibleShelters[0] ?? null;

  useEffect(() => {
    if (!selectedBundle) return;
    if (!eligibleShelters.some((shelter) => shelter.id === shelterId)) setShelterId(eligibleShelters[0]?.id ?? '');
  }, [selectedBundle?.id, eligibleShelters.map((item) => item.id).join(','), shelterId]);

  function chooseBundle(bundle) {
    setSelectedId(bundle.id);
    setClaimedRun(null);
    setNotice(null);
  }

  async function useMyLocation() {
    if (!navigator.geolocation) {
      setLocationMessage('Location isn’t available in this browser. Choose a collection point instead.');
      return;
    }
    setLocationMessage('Finding your location…');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setOrigin({ lat: coords.latitude, lng: coords.longitude, name: 'Your location' });
        setLocationMessage('Showing suggestions near you.');
      },
      () => setLocationMessage('Couldn’t get your location. Choose a collection point instead.'),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    );
  }

  function simulateClaim(bundle, shelter, runId) {
    const run = {
      id: runId,
      bundleId: bundle.id,
      shelterId: shelter.id,
      itemType: bundle.itemType,
      qty: bundle.qty,
      volunteer: volunteer.trim(),
      phone: phone.trim(),
      status: RUN_STATUS.CLAIMED,
      claimedAt: Date.now(),
      expiresAt: Date.now() + 30 * 60 * 1000,
    };
    setBoard((current) => ({
      ...current,
      bundles: current.bundles.map((item) => item.id === bundle.id ? { ...item, status: RUN_STATUS.CLAIMED, runId } : item),
      needs: current.needs.map((item) => item.shelterId === shelter.id && item.itemType === bundle.itemType ? { ...item, remaining: item.remaining - bundle.qty } : item),
      runs: [run, ...current.runs],
      events: [{ time: new Date().toISOString(), type: 'claimed', message: `${volunteer.trim()} claimed ${bundle.qty} ${bundle.itemType}` }, ...current.events],
    }));
    setClaimedRun(run);
    setNotice({ kind: 'success', text: 'Bundle claimed. Pickup details are ready.' });
  }

  async function handleClaim() {
    if (!selectedBundle || !selectedShelter || busyBundleId) return;
    if (!volunteer.trim() || !phone.trim()) {
      setNotice({ kind: 'error', text: 'Add your name and phone number before claiming a bundle.' });
      return;
    }
    const savedAttempt = pendingClaims.current.get(selectedBundle.id);
    const attempt = savedAttempt ?? {
      runId: claimId(),
      driveId,
      bundleId: selectedBundle.id,
      shelterId: selectedShelter.id,
      volunteer: volunteer.trim(),
      phone: phone.trim(),
    };
    pendingClaims.current.set(selectedBundle.id, attempt);
    setBusyBundleId(selectedBundle.id);
    setNotice({ kind: 'info', text: 'Checking that this bundle is still available…' });
    try {
      if (mode === 'live') {
        const run = await claimBundle(attempt, { runId: attempt.runId });
        pendingClaims.current.delete(selectedBundle.id);
        setClaimedRun(run);
        setNotice({ kind: 'success', text: `${run.qty} ${run.itemType} claimed for ${selectedShelter.name}.` });
        try {
          await loadLiveBoard(driveId);
        } catch {
          setLoadMessage('Claim saved. The live board will refresh again shortly.');
        }
      } else {
        simulateClaim(selectedBundle, selectedShelter, attempt.runId);
        pendingClaims.current.delete(selectedBundle.id);
      }
    } catch (error) {
      if (error instanceof ApiError && ['BUNDLE_TAKEN', 'NEED_FILLED', 'NOT_FOUND', 'WRONG_STATUS'].includes(error.code)) {
        pendingClaims.current.delete(selectedBundle.id);
        try { await loadLiveBoard(driveId); } catch { /* keep the last known board */ }
      }
      setNotice({ kind: 'error', text: error.message || 'The claim could not be completed. Refresh and try again.' });
    } finally {
      setBusyBundleId('');
    }
  }

  if (!board) {
    return <section className="board-loading"><button className="back back-compact" onClick={onBack}>← Change role</button><span className="eyebrow">Volunteer board</span><h1>{mode === 'error' ? 'The board is offline.' : 'Getting the board ready…'}</h1><p>{loadMessage}</p>{mode === 'error' && <button className="claim-button retry-board" onClick={() => window.location.reload()}>Try connecting again <span>→</span></button>}</section>;
  }

  return (
    <section className="volunteer-page">
      <div className="board-heading">
        <div>
          <button className="back back-compact" onClick={onBack}>← Change role</button>
          <div className="eyebrow">Volunteer workspace</div>
          <h1>Find a bundle.<br className="desktop-break" /> Carry some warmth.</h1>
          <p className="intro">Choose an available bundle and deliver it where it’s needed.</p>
        </div>
        <div className={`data-badge ${mode}`}><i />{mode === 'live' ? 'Live board' : mode === 'error' ? 'Offline' : 'Sample board'}</div>
      </div>

      {loadMessage && <div className={`sync-message ${mode === 'error' ? 'is-error' : ''}`} role="status">{loadMessage}{mode === 'error' && <button onClick={() => window.location.reload()}>Try again</button>}</div>}

      {claimedRun && <div className="claim-banner" role="status"><span className="claim-check">✓</span><div><strong>Bundle saved for your run</strong><span>{claimedRun.qty} {claimedRun.itemType} · {selectedShelter?.name ?? board.shelters.find((item) => item.id === claimedRun.shelterId)?.name}</span></div><button onClick={() => { setClaimedRun(null); setSelectedId(''); setNotice(null); }}>Got it</button></div>}

      <div className="board-layout">
        <div className="board-main">
          <section className="panel bundle-panel">
            <div className="section-head"><div><div className="eyebrow">Ready to go</div><h2>Available bundles <span className="count-pill">{visibleBundles.length}</span></h2></div>
              <label className="filter-label" htmlFor="item-filter"><span>Filter</span><select id="item-filter" value={filterType} onChange={(event) => setFilterType(event.target.value)}><option value="all">All items</option>{(board.itemTypes ?? ITEM_TYPES).map((type) => <option key={type} value={type}>{titleCase(type)}</option>)}</select></label>
            </div>
            {visibleBundles.length ? <div className="bundle-grid">{visibleBundles.map((bundle) => {
              const point = pointsById[bundle.pointId];
              const isSelected = selectedId === bundle.id;
              return <button key={bundle.id} className={`bundle-card ${isSelected ? 'is-selected' : ''}`} onClick={() => chooseBundle(bundle)} aria-pressed={isSelected}>
                <span className="bundle-glyph" aria-hidden="true">{bundle.itemType === 'blankets' ? '✳' : bundle.itemType === 'jackets' ? '◇' : bundle.itemType === 'sweaters' ? '≈' : '·'}</span>
                <span className="bundle-meta"><strong>{bundle.qty} {bundle.itemType}</strong><span>{point?.name ?? 'Collection point'}</span></span>
                <span className="bundle-arrow">↗</span>
              </button>;
            })}</div> : <div className="empty-state"><span>All caught up</span><p>No available bundles match this filter right now.</p><button className="text-button" onClick={() => setFilterType('all')}>Show all bundles</button></div>}
          </section>

          <section className="panel route-panel">
            <div className="section-head"><div><div className="eyebrow">The way there</div><h2>Route preview</h2></div><span className="route-tag">{selectedBundle ? 'Bundle selected' : 'Choose a bundle'}</span></div>
            <RouteMap points={board.points ?? []} shelters={board.shelters ?? []} selectedBundle={selectedBundle} selectedPoint={selectedPoint} destination={selectedShelter} />
          </section>
        </div>

        <aside className="board-side">
          <section className="panel nearby-panel">
            <div className="eyebrow">Quick pick</div><h2>Closest bundles</h2>
            <div className="origin-control"><label htmlFor="origin-point">Near</label><select id="origin-point" value={origin ? 'location' : originId} onChange={(event) => { setOrigin(null); setLocationMessage(''); setOriginId(event.target.value); }}><option value="location" disabled>Your location</option>{(board.points ?? []).map((point) => <option key={point.id} value={point.id}>{point.name.replace(' collection point', '')}</option>)}</select><button className="location-button" onClick={useMyLocation} aria-label="Use my current location">◎</button></div>
            {locationMessage && <p className="location-message" role="status">{locationMessage}</p>}
            {nearby.length ? <ol className="nearby-list">{nearby.map((bundle, index) => <li key={bundle.id}><button onClick={() => chooseBundle(bundle)} className={selectedId === bundle.id ? 'is-selected' : ''}><span className="nearby-rank">0{index + 1}</span><span className="nearby-copy"><strong>{bundle.qty} {bundle.itemType}</strong><small>{bundle.location?.name ?? 'Collection point'}</small></span><span className="distance">{oneDecimal(bundle.distanceKm)}</span></button></li>)}</ol> : <p className="no-nearby">No available bundles to suggest.</p>}
            <p className="distance-note">Distances are straight-line estimates.</p>
          </section>

          <section className="panel claim-panel">
            <div className="eyebrow">Make it yours</div><h2>{selectedBundle ? `Claim ${selectedBundle.qty} ${selectedBundle.itemType}` : 'Select a bundle'}</h2>
            {selectedBundle ? <>
              <div className="claim-context"><span>Pickup</span><strong>{selectedPoint?.name ?? 'Collection point'}</strong></div>
              <label className="field-label" htmlFor="destination">Deliver to</label>
              <select id="destination" value={selectedShelter?.id ?? ''} onChange={(event) => setShelterId(event.target.value)} disabled={!eligibleShelters.length}>
                {eligibleShelters.length ? eligibleShelters.map((shelter) => {
                  const need = board.needs.find((item) => item.shelterId === shelter.id && item.itemType === selectedBundle.itemType);
                  return <option key={shelter.id} value={shelter.id}>{shelter.name} · {need.remaining} needed</option>;
                }) : <option value="">No shelter currently needs this item</option>}
              </select>
              <label className="field-label" htmlFor="volunteer-name">Your name</label><input id="volunteer-name" value={volunteer} onChange={(event) => setVolunteer(event.target.value)} maxLength={60} placeholder="e.g. Asha" autoComplete="name" />
              <label className="field-label" htmlFor="volunteer-phone">Phone number</label><input id="volunteer-phone" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={20} placeholder="So the team can reach you" type="tel" autoComplete="tel" />
              {notice && <p className={`notice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
              <button className="claim-button" onClick={handleClaim} disabled={!selectedShelter || Boolean(busyBundleId)}>{busyBundleId === selectedBundle.id ? 'Checking availability…' : pendingClaims.current.has(selectedBundle.id) ? 'Retry same claim' : 'Claim this bundle'} <span>→</span></button>
              <p className="claim-footnote">Your details are shared with the drive team for this delivery.</p>
            </> : <p className="side-hint">Choose a bundle to see pickup details and shelters with an active need.</p>}
          </section>

          <section className="safety-note"><span aria-hidden="true">✦</span><p>One bundle, one volunteer. Claims are checked against the shared board.</p></section>
        </aside>
      </div>
    </section>
  );
}
