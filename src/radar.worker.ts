import type { Aircraft, OpenSkyStateVector } from './types';

let aircraftMap: Map<string, Aircraft> = new Map();
let isRunning = false;

let BBOX = {
  lamin: 8.0,
  lamax: 16.0,
  lomin: 76.0,
  lomax: 85.0
};

async function fetchFlightData() {
  try {
    const url = `/api/opensky/api/states/all?lamin=${BBOX.lamin}&lomin=${BBOX.lomin}&lamax=${BBOX.lamax}&lomax=${BBOX.lomax}`;
    const response = await fetch(url);
    if (!response.ok) return;
    
    const data = await response.json();
    const states: OpenSkyStateVector[] = data.states || [];
    const now = Date.now();

    states.forEach((state) => {
      const icao = state[0];
      const lon = state[5];
      const lat = state[6];
      
      if (!lon || !lat || state[8]) return;

      const existing = aircraftMap.get(icao);
      if (existing) {
        // -> NEW: Save the last known target coordinate into the trail array
        if (existing.targetLat !== lat || existing.targetLon !== lon) {
          existing.trail.push([existing.targetLat, existing.targetLon]);
          // Keep only the last 20 waypoints to maintain 60 FPS performance
          if (existing.trail.length > 20) {
            existing.trail.shift();
          }
        }

        existing.lon = existing.targetLon;
        existing.lat = existing.targetLat;
        existing.targetLon = lon;
        existing.targetLat = lat;
        existing.heading = state[10] || existing.heading;
        existing.velocity = state[9] || existing.velocity;
        existing.lastUpdated = now;
      } else {
        // -> NEW: Initialize new aircraft with a starting waypoint in their trail
        aircraftMap.set(icao, {
          icao24: icao,
          callsign: (state[1] || 'UNKNOWN').trim(),
          lon: lon,
          lat: lat,
          targetLon: lon,
          targetLat: lat,
          velocity: state[9] || 0,
          heading: state[10] || 0,
          altitude: state[7] || 0,
          lastUpdated: now,
          trail: [[lat, lon]]
        });
      }
    });
  } catch (err) {
    console.error("Worker fetch error:", err);
  }
}

function startInterpolationLoop() {
  const POLLING_INTERVAL = 10000;

  setInterval(() => {
    const now = Date.now();
    const activeAircraft: Aircraft[] = [];

    aircraftMap.forEach((plane, icao) => {
      if (now - plane.lastUpdated > 30000) {
        aircraftMap.delete(icao);
        return;
      }

      const elapsed = now - plane.lastUpdated;
      const progress = Math.min(elapsed / POLLING_INTERVAL, 1.0);

      const currentLon = plane.lon + (plane.targetLon - plane.lon) * progress;
      const currentLat = plane.lat + (plane.targetLat - plane.lat) * progress;

      activeAircraft.push({
        ...plane,
        lon: currentLon,
        lat: currentLat
      });
    });

    self.postMessage({ type: 'AIRCRAFT_UPDATE', payload: activeAircraft });
  }, 1000 / 30);
}

self.onmessage = (e) => {
  if (e.data.type === 'START' && !isRunning) {
    isRunning = true;
    if (e.data.payload) BBOX = e.data.payload;
    fetchFlightData();
    setInterval(fetchFlightData, 10000);
    startInterpolationLoop();
  } else if (e.data.type === 'UPDATE_BBOX') {
    BBOX = e.data.payload;
    fetchFlightData();
  }
};