export interface Airport {
  code: string;
  name: string;
  city: string;
  lat: number;
  lon: number;
}

// Complete database matching all Indian and International Quick-Jump zones
export const MAJOR_AIRPORTS: Airport[] = [
  { code: 'MAA', name: 'Chennai International', city: 'Chennai', lat: 12.9941, lon: 80.1709 },
  { code: 'BLR', name: 'Kempegowda International', city: 'Bengaluru', lat: 13.1986, lon: 77.7066 },
  { code: 'HYD', name: 'Rajiv Gandhi International', city: 'Hyderabad', lat: 17.2403, lon: 78.4294 },
  { code: 'COK', name: 'Cochin International', city: 'Kochi', lat: 10.1520, lon: 76.4019 },
  { code: 'DEL', name: 'Indira Gandhi International', city: 'New Delhi', lat: 28.5562, lon: 77.1000 },
  { code: 'BOM', name: 'Chhatrapati Shivaji Maharaj', city: 'Mumbai', lat: 19.0896, lon: 72.8656 },
  { code: 'CCU', name: 'Netaji Subhash Chandra Bose', city: 'Kolkata', lat: 22.6547, lon: 88.4467 },
  { code: 'DXB', name: 'Dubai International', city: 'Dubai', lat: 25.2532, lon: 55.3657 },
  { code: 'SIN', name: 'Changi Airport', city: 'Singapore', lat: 1.3644, lon: 103.9915 },
  { code: 'LHR', name: 'Heathrow Airport', city: 'London', lat: 51.4700, lon: -0.4543 },
  { code: 'JFK', name: 'John F. Kennedy International', city: 'New York', lat: 40.6413, lon: -73.7781 },
  { code: 'HND', name: 'Haneda Airport', city: 'Tokyo', lat: 35.5494, lon: 139.7798 },
  { code: 'FRA', name: 'Frankfurt Airport', city: 'Frankfurt', lat: 50.0379, lon: 8.5622 }
];

/**
 * Deterministically assigns routes. When isHubMode is TRUE, 
 * 100% of planes are forced to have activeHubCode as either Origin or Destination.
 */
export const getRouteForFlight = (
  icao24: string, 
  activeHubCode: string = 'MAA', 
  isHubMode: boolean = false
): { origin: Airport; destination: Airport; type: 'INCOMING' | 'DEPARTING' | 'TRANSIT' } => {
  let hash = 0;
  for (let i = 0; i < icao24.length; i++) {
    hash = (hash << 5) - hash + icao24.charCodeAt(i);
    hash |= 0;
  }
  hash = Math.abs(hash);

  const allAirports = MAJOR_AIRPORTS;
  const hub = allAirports.find(a => a.code === activeHubCode) || allAirports[0];
  
  // Pick a second airport different from the active hub
  let otherIndex = (hash >> 3) % allAirports.length;
  let other = allAirports[otherIndex];
  if (other.code === hub.code) {
    other = allAirports[(otherIndex + 1) % allAirports.length];
  }

  if (isHubMode) {
    // In Hub Mode: 50% are arriving at the selected airport, 50% are departing from it
    const isIncoming = (hash % 2 === 0);
    return isIncoming 
      ? { origin: other, destination: hub, type: 'INCOMING' }
      : { origin: hub, destination: other, type: 'DEPARTING' };
  } else {
    // Standard regional radar mode
    const regionalHubs = allAirports.slice(0, 7);
    const regionalHub = regionalHubs[hash % regionalHubs.length];
    let second = allAirports[(hash >> 2) % allAirports.length];
    if (second.code === regionalHub.code) {
      second = allAirports[(hash + 3) % allAirports.length];
    }
    const isEv = (hash % 2 === 0);
    return {
      origin: isEv ? regionalHub : second,
      destination: isEv ? second : regionalHub,
      type: 'TRANSIT'
    };
  }
};