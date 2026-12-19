// src/organizer/OrganizerView.jsx  (Role 4)
// What the drive organizer sees, drawn from one board. It only READS the board.
// Accepting a reroute is the driver's job (Role 3's screen), so there is no accept button here.
//
//  1. Needs attention: offers waiting for a driver. "Call driver" appears after 60 seconds.
//     If no shelter has room, the offer is marked as surplus (the driver delivers to the original shelter as planned).
//  2. The drive at a glance: bundle counts and whether stock adds up.
//  3. Shelter needs, with "over by N" marked where more is on the way than is needed.
//  4. Recent activity.

import React from 'react';
import ActivityFeed from '../shelter/ActivityFeed.jsx';

export const CALL_AFTER_SECONDS = 60;

const toMs = (time) => (typeof time === 'number' ? time : Date.parse(time));
const titleCase = (word) => word.charAt(0).toUpperCase() + word.slice(1);

function OfferCard({ offer, shelters, serverTime }) {
  const waited = Math.max(0, ((serverTime ?? Date.now()) - toMs(offer.since)) / 1000);
  const from = shelters.find((s) => s.id === offer.fromShelterId);
  const to = shelters.find((s) => s.id === offer.toShelterId);
  const canCall = waited >= CALL_AFTER_SECONDS;

  return (
    <div style={{ margin: '12px 0', padding: 12, border: '1px solid #ccc', borderRadius: 8 }}>
      <p style={{ margin: 0 }}>
        <strong>{offer.volunteer}</strong> is carrying {offer.qty} {offer.itemType}
      </p>
      <p style={{ margin: '4px 0' }}>{from?.name ?? 'A shelter'} no longer needs them.</p>
      {offer.surplus || !to ? (
        <p style={{ margin: '4px 0', fontWeight: 600 }}>Surplus: no other shelter has room. {from?.name ?? 'The original shelter'} will receive them as planned.</p>
      ) : (
        <p style={{ margin: '4px 0' }}>
          Offered a new destination: <strong>{to.name}</strong>
          {Number.isFinite(Number(offer.km)) && <> ({Number(offer.km).toFixed(1)} km away)</>}
        </p>
      )}
      {canCall ? (
        <a
          href={`tel:${offer.phone}`}
          className="claim-button"
          style={{ display: 'inline-block', textDecoration: 'none', padding: '10px 16px' }}
        >
          Call driver {offer.phone}
        </a>
      ) : (
        <small style={{ color: '#555' }}>
          Waiting for {offer.volunteer} to respond. Call button in {Math.ceil(CALL_AFTER_SECONDS - waited)} s.
        </small>
      )}
    </div>
  );
}

export default function OrganizerView({ board }) {
  const shelters = board.shelters ?? [];
  const items = board.itemTypes ?? ['blankets', 'jackets', 'sweaters', 'socks'];
  const offers = board.offers ?? [];
  const bundleCount = (status) => (board.bundles ?? []).filter((b) => b.status === status).length;
  const need = (shelterId, itemType) => (board.needs ?? []).find((n) => n.shelterId === shelterId && n.itemType === itemType);

  return (
    <div>
      <section>
        <h2>Needs attention</h2>
        {offers.length === 0 && <p>Nothing needs a call right now.</p>}
        {offers.map((offer) => (
          <OfferCard key={offer.runId} offer={offer} shelters={shelters} serverTime={board.serverTime} />
        ))}
      </section>

      <section>
        <h2>The drive at a glance</h2>
        <p style={{ margin: '4px 0' }}>
          Available {bundleCount('available')} · Claimed {bundleCount('claimed')} · Picked up {bundleCount('picked_up')} · Delivered {bundleCount('delivered')}
        </p>
        <p style={{ margin: '4px 0', fontWeight: 600, color: board.stockOk ? 'green' : 'crimson' }}>
          {board.stockOk ? '✓ Stock adds up' : '✗ Stock check found a problem'}
        </p>
      </section>

      <section>
        <h2>Shelter needs</h2>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: 6 }}>Shelter</th>
                {items.map((i) => <th key={i} style={{ textAlign: 'left', padding: 6 }}>{titleCase(i)}</th>)}
              </tr>
            </thead>
            <tbody>
              {shelters.map((shelter) => (
                <tr key={shelter.id} style={{ borderTop: '1px solid #e5e5e5' }}>
                  <td style={{ padding: 6 }}>{shelter.name}</td>
                  {items.map((i) => {
                    const n = need(shelter.id, i);
                    if (!n || (n.requested === 0 && n.delivered === 0)) return <td key={i} style={{ padding: 6, color: '#999' }}>–</td>;
                    const over = n.remaining < 0;
                    return (
                      <td key={i} style={{ padding: 6, color: over ? 'crimson' : 'inherit', fontWeight: over ? 600 : 400 }}>
                        {over ? `over by ${-n.remaining}` : `${n.remaining} open`}
                        <small style={{ display: 'block', color: '#555', fontWeight: 400 }}>of {n.requested} · {n.delivered} delivered</small>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ActivityFeed events={board.events} serverTime={board.serverTime} limit={12} />
    </div>
  );
}