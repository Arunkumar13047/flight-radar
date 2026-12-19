export type OpenSkyStateVector = [
  string, // 0: icao24
  string, // 1: callsign
  string, // 2: origin_country
  number, // 3: time_position
  number, // 4: last_contact
  number, // 5: longitude
  number, // 6: latitude
  number, // 7: baro_altitude
  boolean,// 8: on_ground
  number, // 9: velocity (m/s)
  number  // 10: true_track (heading in degrees)
];

export interface Aircraft {
  icao24: string;
  callsign: string;
  lon: number;
  lat: number;
  targetLon: number;
  targetLat: number;
  velocity: number;
  heading: number;
  altitude: number;
  lastUpdated: number;
  // -> NEW: Array storing historical [lat, lon] waypoints
  trail: [number, number][];
}