// The board: one reply that every screen polls every 2 seconds.
import { check, settle } from './stock/runs.mjs';
import { ITEM_TYPES } from './items.mjs';

export const EVENT_LIMIT = 30;

// Great-circle distance in km.
export function km(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const round1 = (n) => Math.round(n * 10) / 10;
const strip = ({ PK, SK, ttl, ...rest }) => rest;
const kind = (items, prefix) => items.filter((item) => item.SK?.startsWith(prefix));

// Reroute offers. After settle(), a need below zero can only mean drivers already on the
// road (picked up) are bringing more than the shelter now wants. Offer the newest of
// them, until the excess is covered, the nearest shelter that still has room.
// No shelter with room: the run is marked surplus and delivers as planned.
export function rerouteOffers({ needs, runs, shelters }) {
  const room = new Map(needs.map((need) => [`${need.shelterId}#${need.itemType}`, need.remaining]));
  const shelterById = new Map(shelters.map((shelter) => [shelter.id, shelter]));
  const offers = [];

  for (const need of needs.filter((n) => n.remaining < 0)) {
    let excess = -need.remaining;
    const from = shelterById.get(need.shelterId);
    const onRoad = runs
      .filter((run) => run.status === 'picked_up' && run.shelterId === need.shelterId
        && run.itemType === need.itemType)
      .sort((a, b) => b.claimedAt - a.claimedAt);

    for (const run of onRoad) {
      if (excess <= 0) break;
      excess -= run.qty;
      const options = shelters
        .filter((s) => s.id !== need.shelterId && (room.get(`${s.id}#${need.itemType}`) ?? 0) >= run.qty)
        .map((s) => ({ shelter: s, km: from ? km(from, s) : Infinity }))
        .sort((a, b) => a.km - b.km);
      const best = options[0];
      if (best) room.set(`${best.shelter.id}#${need.itemType}`, room.get(`${best.shelter.id}#${need.itemType}`) - run.qty);
      offers.push({
        runId: run.id,
        volunteer: run.volunteer,
        phone: run.phone,
        itemType: run.itemType,
        qty: run.qty,
        fromShelterId: need.shelterId,
        toShelterId: best?.shelter.id ?? null,
        km: best && Number.isFinite(best.km) ? round1(best.km) : null,
        surplus: !best,
        since: need.cutAt ?? null, // the coordinator shows "Call driver" 60 s after this
      });
    }
  }
  return offers;
}

// Pure: turns every item in a drive into the board reply.
export function buildBoard(driveId, items, now = Date.now()) {
  const points = kind(items, 'POINT#').map(strip);
  const shelters = kind(items, 'SHELTER#').map(strip);
  const bundles = kind(items, 'BUNDLE#').map(strip);
  const needs = kind(items, 'NEED#').map(strip).map((need) => ({ cutAt: null, ...need }));
  const runs = kind(items, 'RUN#').map(strip).map((run) => ({ ...run, expiresAt: run.expiresAt ?? null }));
  const events = kind(items, 'EVENT#')
    .sort((a, b) => (a.SK < b.SK ? 1 : -1))
    .slice(0, EVENT_LIMIT)
    .map(({ time, type, message }) => ({ time, type, message }));

  return {
    driveId,
    serverTime: now,
    itemTypes: ITEM_TYPES,
    points,
    shelters,
    bundles,
    needs,
    runs,
    events,
    offers: rerouteOffers({ needs, runs, shelters }),
    stockOk: check(items).length === 0,
  };
}

export async function getBoard(driveId) {
  const items = await settle(driveId); // tidies expired holds and over-supply first
  if (!items.length) return null;
  return buildBoard(driveId, items);
}
