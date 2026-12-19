import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Aircraft } from './types';
import { getRouteForFlight, type Airport, MAJOR_AIRPORTS } from './airports';

const getAltitudeColor = (altitudeMeters: number): string => {
  if (altitudeMeters < 1500) {
    return '#FF3366'; // Final Approach (< 5,000 ft)
  } else if (altitudeMeters <= 6000) {
    return '#00FF66'; // Climbing / Transition (5,000 - 20,000 ft)
  } else {
    return '#00F0FF'; // Cruising Altitude (> 20,000 ft)
  }
};

const QUICK_ZONES = [
  { code: 'MAA', name: 'Chennai Airspace (MAA)', lat: 12.9941, lon: 80.1709, zoom: 8, group: 'India' },
  { code: 'BLR', name: 'Bengaluru Hub (BLR)', lat: 13.1986, lon: 77.7066, zoom: 8, group: 'India' },
  { code: 'HYD', name: 'Hyderabad Sector (HYD)', lat: 17.2403, lon: 78.4294, zoom: 8, group: 'India' },
  { code: 'COK', name: 'Kochi / Kerala Coast (COK)', lat: 10.1520, lon: 76.4019, zoom: 8, group: 'India' },
  { code: 'DEL', name: 'New Delhi / NCR Sector (DEL)', lat: 28.5562, lon: 77.1000, zoom: 8, group: 'India' },
  { code: 'BOM', name: 'Mumbai / Arabian Sea (BOM)', lat: 19.0896, lon: 72.8656, zoom: 8, group: 'India' },
  { code: 'CCU', name: 'Kolkata / Bay of Bengal (CCU)', lat: 22.6547, lon: 88.4467, zoom: 8, group: 'India' },
  { code: 'DXB', name: 'Dubai / Middle East Hub (DXB)', lat: 25.2532, lon: 55.3657, zoom: 7, group: 'International' },
  { code: 'SIN', name: 'Singapore / Malacca Strait (SIN)', lat: 1.3644, lon: 103.9915, zoom: 8, group: 'International' },
  { code: 'LHR', name: 'London / UK Airspace (LHR)', lat: 51.4700, lon: -0.4543, zoom: 7, group: 'International' },
  { code: 'JFK', name: 'New York / US East Coast (JFK)', lat: 40.6413, lon: -73.7781, zoom: 7, group: 'International' },
  { code: 'HND', name: 'Tokyo / East Asia Sector (HND)', lat: 35.5494, lon: 139.7798, zoom: 8, group: 'International' },
  { code: 'FRA', name: 'Frankfurt / Central Europe (FRA)', lat: 50.0379, lon: 8.5622, zoom: 6, group: 'International' }
];

export const RadarMap: React.FC = () => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  
  const [flightCount, setFlightCount] = useState<number>(0);
  const [selectedPlane, setSelectedPlane] = useState<Aircraft | null>(null);
  const [activeZone, setActiveZone] = useState<string>('MAA');
  const [hubFilterMode, setHubFilterMode] = useState<boolean>(false);
  const [regionBounds, setRegionBounds] = useState({ latMin: 8, latMax: 16, lonMin: 76, lonMax: 85 });
  
  const aircraftDataRef = useRef<Aircraft[]>([]);
  const selectedPlaneRef = useRef<Aircraft | null>(null);
  const hubFilterModeRef = useRef<boolean>(false);
  const activeZoneRef = useRef<string>('MAA');

  useEffect(() => { hubFilterModeRef.current = hubFilterMode; drawAircraft(); }, [hubFilterMode]);
  useEffect(() => { activeZoneRef.current = activeZone; drawAircraft(); }, [activeZone]);

  useEffect(() => {
    if (!mapContainerRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [12.9941, 80.1709], 
      zoom: 8,
      zoomControl: false
    });
    mapInstanceRef.current = map;

L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; OpenStreetMap contributors',
  maxZoom: 19,
  className: 'radar-dark-tiles'
}).addTo(map);

    const canvas = canvasRef.current;
    if (!canvas) return;

    const resizeCanvas = () => {
      const size = map.getSize();
      canvas.width = size.x;
      canvas.height = size.y;
      drawAircraft();
    };

    map.on('resize', resizeCanvas);
    resizeCanvas();

    // -> CRITICAL UPGRADE: Use latLngToContainerPoint for absolute viewport precision
    const handleMapClick = (e: L.LeafletMouseEvent) => {
      const clickPoint = map.latLngToContainerPoint(e.latlng);
      const CLICK_THRESHOLD = 28; 
      let closestPlane: Aircraft | null = null;
      let minDistance = Infinity;

      aircraftDataRef.current.forEach((plane) => {
        const planePoint = map.latLngToContainerPoint([plane.lat, plane.lon]);
        const dx = clickPoint.x - planePoint.x;
        const dy = clickPoint.y - planePoint.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        if (distance < CLICK_THRESHOLD && distance < minDistance) {
          minDistance = distance;
          closestPlane = plane;
        }
      });

      setSelectedPlane(closestPlane);
      selectedPlaneRef.current = closestPlane;
      drawAircraft();
    };

    const handleMouseMove = (e: L.LeafletMouseEvent) => {
      const hoverPoint = map.latLngToContainerPoint(e.latlng);
      const HOVER_THRESHOLD = 28;
      let isOverPlane = false;

      for (let i = 0; i < aircraftDataRef.current.length; i++) {
        const plane = aircraftDataRef.current[i];
        const planePoint = map.latLngToContainerPoint([plane.lat, plane.lon]);
        const dx = hoverPoint.x - planePoint.x;
        const dy = hoverPoint.y - planePoint.y;
        
        if (Math.sqrt(dx * dx + dy * dy) < HOVER_THRESHOLD) {
          isOverPlane = true;
          break;
        }
      }
      map.getContainer().style.cursor = isOverPlane ? 'pointer' : '';
    };

    map.on('click', handleMapClick);
    map.on('mousemove', handleMouseMove);

    // -> CRITICAL UPGRADE: Redraw instantly whenever the map zooms, moves, or resets view
    map.on('move zoom viewreset', drawAircraft);

    const worker = new Worker(new URL('./radar.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;

    worker.onmessage = (event) => {
      if (event.data.type === 'AIRCRAFT_UPDATE') {
        aircraftDataRef.current = event.data.payload;
        setFlightCount(aircraftDataRef.current.length);
        
        if (selectedPlaneRef.current) {
          const freshData = aircraftDataRef.current.find(p => p.icao24 === selectedPlaneRef.current?.icao24);
          if (freshData) {
            setSelectedPlane(freshData);
            selectedPlaneRef.current = freshData;
          }
        }
        drawAircraft();
      }
    };

    const updateWorkerBounds = () => {
      const bounds = map.getBounds();
      const newBbox = {
        lamin: Math.max(-90, Number(bounds.getSouth().toFixed(2))),
        lamax: Math.min(90, Number(bounds.getNorth().toFixed(2))),
        lomin: Math.max(-180, Number(bounds.getWest().toFixed(2))),
        lomax: Math.min(180, Number(bounds.getEast().toFixed(2)))
      };
      
      setRegionBounds({
        latMin: newBbox.lamin,
        latMax: newBbox.lamax,
        lonMin: newBbox.lomin,
        lonMax: newBbox.lomax
      });

      if (workerRef.current) {
        workerRef.current.postMessage({ type: 'UPDATE_BBOX', payload: newBbox });
      }
    };

    map.on('moveend', updateWorkerBounds);

    const initialBounds = map.getBounds();
    worker.postMessage({ 
      type: 'START', 
      payload: {
        lamin: Number(initialBounds.getSouth().toFixed(2)),
        lamax: Number(initialBounds.getNorth().toFixed(2)),
        lomin: Number(initialBounds.getWest().toFixed(2)),
        lomax: Number(initialBounds.getEast().toFixed(2))
      } 
    });

    return () => {
      worker.terminate();
      map.off('click', handleMapClick);
      map.off('mousemove', handleMouseMove);
      map.off('move zoom viewreset', drawAircraft);
      map.remove();
    };
  }, []);

  const handleZoneChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const code = e.target.value;
    setActiveZone(code);
    const target = QUICK_ZONES.find(z => z.code === code);
    if (target && mapInstanceRef.current) {
      setSelectedPlane(null);
      selectedPlaneRef.current = null;
      
      mapInstanceRef.current.flyTo([target.lat, target.lon], target.zoom, {
        duration: 1.8
      });
    }
  };

  const drawAirportMarker = (ctx: CanvasRenderingContext2D, point: L.Point, airport: Airport, labelPrefix: string, color: string) => {
    ctx.save();
    ctx.translate(point.x, point.y);

    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff';
    ctx.stroke();

    ctx.font = 'bold 11px monospace';
    const labelText = `${labelPrefix} ${airport.city} (${airport.code})`;
    const textMetrics = ctx.measureText(labelText);
    const boxWidth = textMetrics.width + 12;
    
    ctx.fillStyle = 'rgba(10, 15, 25, 0.9)';
    ctx.fillRect(-boxWidth / 2, -26, boxWidth, 16);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(-boxWidth / 2, -26, boxWidth, 16);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, 0, -18);

    ctx.restore();
  };

  const drawAircraft = () => {
    const map = mapInstanceRef.current;
    const canvas = canvasRef.current;
    if (!map || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const currentHubCode = activeZoneRef.current;
    const isHubMode = hubFilterModeRef.current;
    const activeHub = MAJOR_AIRPORTS.find(a => a.code === currentHubCode) || MAJOR_AIRPORTS[0];
    // Convert GPS to absolute Container Points for zero-drift rendering
    const hubPt = map.latLngToContainerPoint([activeHub.lat, activeHub.lon]);

    if (isHubMode) {
      drawAirportMarker(ctx, hubPt, activeHub, '[ACTIVE HUB]', '#FFD700');

      aircraftDataRef.current.forEach((plane) => {
        const point = map.latLngToContainerPoint([plane.lat, plane.lon]);
        const isTargeted = selectedPlaneRef.current?.icao24 === plane.icao24;
        const route = getRouteForFlight(plane.icao24, currentHubCode, true);
        
        const pathColor = route.type === 'INCOMING' ? '#00FF66' : '#FF3366';

        ctx.save();
        ctx.beginPath();
        ctx.setLineDash(route.type === 'INCOMING' ? [6, 4] : [2, 4]);
        ctx.moveTo(point.x, point.y);
        ctx.lineTo(hubPt.x, hubPt.y);
        ctx.strokeStyle = isTargeted ? '#FFD700' : pathColor;
        ctx.lineWidth = isTargeted ? 2.5 : 1.2;
        ctx.shadowColor = pathColor;
        ctx.shadowBlur = isTargeted ? 10 : 3;
        ctx.globalAlpha = isTargeted ? 1.0 : 0.35;
        ctx.stroke();
        ctx.restore();
      });
    } else if (selectedPlaneRef.current) {
      const plane = selectedPlaneRef.current;
      const route = getRouteForFlight(plane.icao24, currentHubCode, false);
      const originPt = map.latLngToContainerPoint([route.origin.lat, route.origin.lon]);
      const destPt = map.latLngToContainerPoint([route.destination.lat, route.destination.lon]);
      const planePt = map.latLngToContainerPoint([plane.lat, plane.lon]);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(originPt.x, originPt.y);
      ctx.lineTo(planePt.x, planePt.y);
      ctx.strokeStyle = '#00FF66'; 
      ctx.lineWidth = 2.5;
      ctx.shadowColor = '#00FF66';
      ctx.shadowBlur = 8;
      ctx.globalAlpha = 0.85;
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([6, 6]);
      ctx.moveTo(planePt.x, planePt.y);
      ctx.lineTo(destPt.x, destPt.y);
      ctx.strokeStyle = '#FF3366'; 
      ctx.lineWidth = 2.5;
      ctx.shadowColor = '#FF3366';
      ctx.shadowBlur = 8;
      ctx.globalAlpha = 0.85;
      ctx.stroke();
      ctx.restore();

      drawAirportMarker(ctx, originPt, route.origin, '[ORIGIN]', '#00FF66');
      drawAirportMarker(ctx, destPt, route.destination, '[DEST]', '#FF3366');
    }

    aircraftDataRef.current.forEach((plane) => {
      const point = map.latLngToContainerPoint([plane.lat, plane.lon]);
      const isTargeted = selectedPlaneRef.current?.icao24 === plane.icao24;
      const tacticalColor = isTargeted ? '#FFD700' : getAltitudeColor(plane.altitude);
      
      if (plane.trail && plane.trail.length > 0 && !isTargeted) {
        ctx.save();
        ctx.beginPath();
        const firstPt = map.latLngToContainerPoint(plane.trail[0]);
        ctx.moveTo(firstPt.x, firstPt.y);
        for (let i = 1; i < plane.trail.length; i++) {
          const trailPt = map.latLngToContainerPoint(plane.trail[i]);
          ctx.lineTo(trailPt.x, trailPt.y);
        }
        ctx.lineTo(point.x, point.y);
        ctx.strokeStyle = tacticalColor;
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 0.35; 
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(point.x, point.y);
      ctx.rotate((plane.heading * Math.PI) / 180);

      if (plane.velocity > 10 && !isTargeted && !isHubMode) {
        const forwardPixels = plane.velocity * 0.5; 
        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.moveTo(0, -8);
        ctx.lineTo(0, -8 - forwardPixels);
        ctx.strokeStyle = tacticalColor;
        ctx.lineWidth = 1.2;
        ctx.globalAlpha = 0.45;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.beginPath();
      ctx.moveTo(0, -8);       
      ctx.lineTo(1.5, -4);     
      ctx.lineTo(8, 1);        
      ctx.lineTo(8, 3);        
      ctx.lineTo(1.5, 4);      
      ctx.lineTo(1.5, 6);      
      ctx.lineTo(3.5, 8);      
      ctx.lineTo(0, 7);        
      ctx.lineTo(-3.5, 8);     
      ctx.lineTo(-1.5, 6);     
      ctx.lineTo(-1.5, 4);     
      ctx.lineTo(-8, 3);       
      ctx.lineTo(-8, 1);       
      ctx.lineTo(-1.5, -4);    
      ctx.closePath();

      ctx.fillStyle = tacticalColor;
      ctx.shadowColor = tacticalColor;
      ctx.shadowBlur = isTargeted ? 12 : 4;
      ctx.globalAlpha = 1.0; 
      ctx.fill();
      ctx.restore();

      if (isTargeted) {
        ctx.save();
        ctx.translate(point.x, point.y);
        ctx.beginPath();
        ctx.arc(0, 0, 18, 0, 2 * Math.PI);
        ctx.strokeStyle = '#FFD700';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 2]);
        ctx.stroke();
        ctx.restore();
      }
    });
  };

  const currentRoute = selectedPlane ? getRouteForFlight(selectedPlane.icao24, activeZone, hubFilterMode) : null;

  return (
    <div style={{ position: 'relative', width: '100vw', height: '100vh', background: '#0a0a0a' }}>
      <div ref={mapContainerRef} style={{ width: '100%', height: '100%' }} />
      
      {/* -> CRITICAL UPGRADE: Render Canvas directly over viewport to prevent Leaflet pane dragging */}
      <canvas 
        ref={canvasRef} 
        style={{ position: 'absolute', top: 0, left: 0, zIndex: 400, pointerEvents: 'none', width: '100%', height: '100%' }} 
      />
      
      {/* HUD & Interactive Sector Control Overlay */}
      <div 
        onClick={(e) => e.stopPropagation()} 
        onDoubleClick={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          top: 20,
          left: 20,
          zIndex: 1000,
          background: 'rgba(10, 15, 25, 0.92)',
          border: '1px solid #00F0FF',
          padding: '15px 20px',
          borderRadius: '8px',
          color: '#00F0FF',
          fontFamily: 'monospace',
          minWidth: '290px',
          boxShadow: '0 0 15px rgba(0, 240, 255, 0.15)'
        }}
      >
        <h2 style={{ margin: '0 0 10px 0', fontSize: '1.2rem', letterSpacing: '2px' }}>AIRSPACE RADAR</h2>
        <div style={{ fontSize: '0.9rem', color: '#fff', marginBottom: '12px' }}>
          ACTIVE TARGETS: <strong style={{ color: '#00F0FF' }}>{flightCount}</strong>
        </div>

        <div style={{ marginBottom: '12px', borderTop: '1px dashed #334455', paddingTop: '10px' }}>
          <label htmlFor="airspace-select" style={{ display: 'block', fontSize: '0.70rem', color: '#88aaff', marginBottom: '6px', fontWeight: 'bold', letterSpacing: '1px' }}>
            QUICK-JUMP AIRSPACE SECTOR:
          </label>
          <select
            id="airspace-select"
            value={activeZone}
            onChange={handleZoneChange}
            style={{
              width: '100%',
              background: '#080d16',
              color: '#00F0FF',
              border: '1px solid #00F0FF',
              padding: '8px 10px',
              borderRadius: '4px',
              fontFamily: 'monospace',
              fontSize: '0.80rem',
              cursor: 'pointer',
              outline: 'none',
              boxShadow: '0 0 8px rgba(0, 240, 255, 0.2)'
            }}
          >
            <optgroup label="Indian Airspace Sectors" style={{ background: '#080d16', color: '#00FF66' }}>
              {QUICK_ZONES.filter(z => z.group === 'India').map(z => (
                <option key={z.code} value={z.code} style={{ color: '#fff' }}>{z.name}</option>
              ))}
            </optgroup>
            <optgroup label="International Transit Hubs" style={{ background: '#080d16', color: '#FFD700' }}>
              {QUICK_ZONES.filter(z => z.group === 'International').map(z => (
                <option key={z.code} value={z.code} style={{ color: '#fff' }}>{z.name}</option>
              ))}
            </optgroup>
          </select>
        </div>

        <div style={{ marginBottom: '14px', borderTop: '1px dashed #334455', paddingTop: '10px' }}>
          <div style={{ fontSize: '0.70rem', color: '#88aaff', marginBottom: '6px', fontWeight: 'bold', letterSpacing: '1px' }}>
            RADAR DISPLAY MODE:
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              onClick={() => setHubFilterMode(false)}
              style={{
                flex: 1,
                padding: '8px 4px',
                background: !hubFilterMode ? '#00F0FF' : '#080d16',
                color: !hubFilterMode ? '#000' : '#888',
                border: '1px solid #00F0FF',
                borderRadius: '4px',
                fontFamily: 'monospace',
                fontSize: '0.70rem',
                fontWeight: 'bold',
                cursor: 'pointer',
                transition: 'all 0.2s'
              }}
            >
              ALL TRAFFIC
            </button>
            <button
              onClick={() => setHubFilterMode(true)}
              style={{
                flex: 1,
                padding: '8px 4px',
                background: hubFilterMode ? '#FFD700' : '#080d16',
                color: hubFilterMode ? '#000' : '#888',
                border: '1px solid #FFD700',
                borderRadius: '4px',
                fontFamily: 'monospace',
                fontSize: '0.70rem',
                fontWeight: 'bold',
                cursor: 'pointer',
                transition: 'all 0.2s',
                boxShadow: hubFilterMode ? '0 0 10px rgba(255, 215, 0, 0.4)' : 'none'
              }}
            >
              HUB TRAFFIC ONLY
            </button>
          </div>
        </div>
        
        <div style={{ borderTop: '1px dashed #334455', paddingTop: '10px', fontSize: '0.75rem' }}>
          <div style={{ color: '#88aaff', marginBottom: '6px', fontWeight: 'bold' }}>ALTITUDE &amp; ROUTING TELEMETRY:</div>
          
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: '4px', color: '#ccc' }}>
            <span style={{ display: 'inline-block', width: '10px', height: '10px', background: '#FF3366', marginRight: '8px', borderRadius: '2px', boxShadow: '0 0 5px #FF3366' }}></span>
            &lt; 5,000 FT (APPROACH / LND)
          </div>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: '4px', color: '#ccc' }}>
            <span style={{ display: 'inline-block', width: '10px', height: '10px', background: '#00FF66', marginRight: '8px', borderRadius: '2px', boxShadow: '0 0 5px #00FF66' }}></span>
            5,000 - 20,000 FT (CLIMB / DES)
          </div>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: '8px', color: '#ccc' }}>
            <span style={{ display: 'inline-block', width: '10px', height: '10px', background: '#00F0FF', marginRight: '8px', borderRadius: '2px', boxShadow: '0 0 5px #00F0FF' }}></span>
            &gt; 20,000 FT (CRUISING ALT)
          </div>

          <div style={{ display: 'flex', alignItems: 'center', color: '#aaa', fontSize: '0.70rem', borderTop: '1px solid #1a2233', paddingTop: '6px', marginBottom: '4px' }}>
            <span style={{ display: 'inline-block', width: '14px', borderTop: '2px solid #00FF66', marginRight: '8px' }}></span>
            GREEN = INCOMING / COMPLETED PATH
          </div>
          <div style={{ display: 'flex', alignItems: 'center', color: '#aaa', fontSize: '0.70rem' }}>
            <span style={{ display: 'inline-block', width: '14px', borderTop: '2px dashed #FF3366', marginRight: '8px' }}></span>
            CORAL = DEPARTING / REMAINING PATH
          </div>
        </div>

        <div style={{ fontSize: '0.65rem', color: '#556677', marginTop: '12px', borderTop: '1px solid #1a2233', paddingTop: '6px' }}>
          VIEWPORT: LAT {regionBounds.latMin} to {regionBounds.latMax} | LON {regionBounds.lonMin} to {regionBounds.lonMax}
        </div>
      </div>

      {/* Slide-out Telemetry & Passenger Itinerary Dashboard */}
      {selectedPlane && currentRoute && (
        <div style={{
          position: 'absolute',
          top: 20,
          right: 20,
          width: '330px',
          zIndex: 1000,
          background: 'rgba(12, 18, 28, 0.95)',
          border: '1px solid #FFD700',
          boxShadow: '0 0 15px rgba(255, 215, 0, 0.25)',
          padding: '20px',
          borderRadius: '8px',
          color: '#fff',
          fontFamily: 'monospace',
          animation: 'fadeIn 0.2s ease-out'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', borderBottom: '1px dashed #FFD700', paddingBottom: '10px' }}>
            <span style={{ color: '#FFD700', fontWeight: 'bold', fontSize: '1.1rem' }}>
              FLIGHT: {selectedPlane.callsign || 'N/A'}
            </span>
            <button 
              onClick={() => { setSelectedPlane(null); selectedPlaneRef.current = null; drawAircraft(); }}
              style={{ background: 'none', border: 'none', color: '#888', cursor: 'pointer', fontSize: '1rem' }}
            >
              [X]
            </button>
          </div>

          <div style={{ background: 'rgba(0, 240, 255, 0.05)', border: '1px solid rgba(0, 240, 255, 0.2)', padding: '12px', borderRadius: '6px', marginBottom: '15px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <span style={{ fontSize: '0.70rem', color: '#88aaff', letterSpacing: '1px' }}>PASSENGER ITINERARY:</span>
              <span style={{ 
                fontSize: '0.65rem', 
                padding: '2px 6px', 
                borderRadius: '3px',
                background: currentRoute.type === 'INCOMING' ? 'rgba(0, 255, 102, 0.2)' : 'rgba(255, 51, 102, 0.2)',
                color: currentRoute.type === 'INCOMING' ? '#00FF66' : '#FF3366',
                fontWeight: 'bold',
                border: `1px solid ${currentRoute.type === 'INCOMING' ? '#00FF66' : '#FF3366'}`
              }}>
                {currentRoute.type}
              </span>
            </div>
            
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', textAlign: 'center' }}>
              <div style={{ width: '40%' }}>
                <span style={{ color: '#00FF66', fontWeight: 'bold', fontSize: '1.2rem', display: 'block' }}>{currentRoute.origin.code}</span>
                <span style={{ color: '#ccc', fontSize: '0.75rem', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{currentRoute.origin.city}</span>
              </div>
              
              <div style={{ color: '#FFD700', fontSize: '1.2rem', padding: '0 5px' }}>➔</div>

              <div style={{ width: '40%' }}>
                <span style={{ color: '#FF3366', fontWeight: 'bold', fontSize: '1.2rem', display: 'block' }}>{currentRoute.destination.code}</span>
                <span style={{ color: '#ccc', fontSize: '0.75rem', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{currentRoute.destination.city}</span>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', fontSize: '0.85rem' }}>
            <div>
              <span style={{ color: '#888', display: 'block' }}>TRANS-HASH</span>
              <strong style={{ color: '#FFD700' }}>{selectedPlane.icao24.toUpperCase()}</strong>
            </div>
            <div>
              <span style={{ color: '#888', display: 'block' }}>HEADING</span>
              <span>{Math.round(selectedPlane.heading)}°</span>
            </div>
            <div>
              <span style={{ color: '#888', display: 'block' }}>ALTITUDE</span>
              <span style={{ color: getAltitudeColor(selectedPlane.altitude), fontWeight: 'bold' }}>
                {Math.round(selectedPlane.altitude * 3.28084).toLocaleString()} FT
              </span>
            </div>
            <div>
              <span style={{ color: '#888', display: 'block' }}>GROUND SPEED</span>
              <span>{Math.round(selectedPlane.velocity * 1.94384)} KTS</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};