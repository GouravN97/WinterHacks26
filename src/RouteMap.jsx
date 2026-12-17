import React from 'react';

function project(point, bounds) {
  const { minLat, maxLat, minLng, maxLng } = bounds;
  const width = maxLng - minLng || 1;
  const height = maxLat - minLat || 1;
  return {
    x: 42 + ((point.lng - minLng) / width) * 316,
    y: 34 + ((maxLat - point.lat) / height) * 212,
  };
}

export default function RouteMap({ points, shelters, selectedBundle, destination, selectedPoint }) {
  const allLocations = [...points, ...shelters].filter((place) => Number.isFinite(place.lat) && Number.isFinite(place.lng));
  if (!allLocations.length) return <div className="map-empty">Location details aren’t available for this board yet.</div>;
  const bounds = {
    minLat: Math.min(...allLocations.map((place) => place.lat)) - 0.004,
    maxLat: Math.max(...allLocations.map((place) => place.lat)) + 0.004,
    minLng: Math.min(...allLocations.map((place) => place.lng)) - 0.004,
    maxLng: Math.max(...allLocations.map((place) => place.lng)) + 0.004,
  };
  const start = selectedPoint && project(selectedPoint, bounds);
  const end = destination && project(destination, bounds);

  return (
    <div className="map-wrap">
      <svg className="route-map" viewBox="0 0 400 280" role="img" aria-label="Schematic route map showing collection points and shelters">
        <path className="map-road road-one" d="M-20 212 C80 175 85 93 190 110 S320 130 430 38" />
        <path className="map-road road-two" d="M45 -20 C91 66 202 59 215 126 S258 210 363 298" />
        <path className="map-road road-three" d="M-10 62 C100 112 135 213 226 204 S330 185 410 235" />
        {start && end && <line className="route-line" x1={start.x} y1={start.y} x2={end.x} y2={end.y} />}
        {points.map((point) => {
          const pos = project(point, bounds);
          const active = point.id === selectedBundle?.pointId;
          return <g key={point.id} className={`map-point ${active ? 'is-active' : ''}`} transform={`translate(${pos.x} ${pos.y})`}>
            <circle r={active ? 12 : 9} /><text y={active ? 4 : 3.5} textAnchor="middle">{active ? 'P' : '·'}</text>
          </g>;
        })}
        {shelters.map((shelter) => {
          const pos = project(shelter, bounds);
          const active = shelter.id === destination?.id;
          return <g key={shelter.id} className={`map-shelter ${active ? 'is-active' : ''}`} transform={`translate(${pos.x} ${pos.y})`}>
            <rect x="-8" y="-8" width="16" height="16" rx="5" /><text y="3.5" textAnchor="middle">S</text>
          </g>;
        })}
      </svg>
      <div className="map-legend"><span><i className="legend-point" /> Pickup point</span><span><i className="legend-shelter" /> Shelter</span></div>
      <p className="map-caption">{selectedBundle && destination ? `Preview: ${selectedPoint?.name ?? 'Pickup'} to ${destination.name}` : 'Select a bundle and shelter to preview a route.'} <span>· Straight-line overview</span></p>
    </div>
  );
}
