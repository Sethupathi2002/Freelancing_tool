"use client";

import { useEffect, useRef } from "react";
import { Circle, CircleMarker, MapContainer, Popup, Rectangle, TileLayer, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import type { CampaignLeadStatus, CampaignTile } from "@/lib/types";
import { LEAD_STATUS_COLOR, LEAD_STATUS_LABEL } from "@/lib/leadStatus";

const KM_PER_DEGREE = 111.32;

export type CampaignMarkerStatus = CampaignLeadStatus;

export interface CampaignMarker {
  name: string;
  category?: string;
  website?: string | null;
  email?: string | null;
  lat: number;
  lon: number;
  status: CampaignMarkerStatus;
  error?: string | null;
}

interface Props {
  center: { lat: number; lon: number };
  radiusKm: number;
  currentTile?: CampaignTile;
  tileHistory: CampaignTile[];
  markers: CampaignMarker[];
}

function tileBounds(tile: CampaignTile): [[number, number], [number, number]] {
  const half = tile.width_km / KM_PER_DEGREE / 2;
  return [
    [tile.lat - half, tile.lon - half],
    [tile.lat + half, tile.lon + half],
  ];
}

// Fits the view to the overall search circle exactly once, on mount — the map
// otherwise never re-centers, so accumulating tiles/markers stay visible in
// context instead of the view jumping to whatever's currently being searched.
function FitOnce({ center, radiusKm }: { center: { lat: number; lon: number }; radiusKm: number }) {
  const map = useMap();
  const didFit = useRef(false);
  useEffect(() => {
    if (didFit.current) return;
    didFit.current = true;
    const half = radiusKm / KM_PER_DEGREE;
    map.fitBounds(
      [
        [center.lat - half, center.lon - half],
        [center.lat + half, center.lon + half],
      ],
      { padding: [20, 20] }
    );
  }, [center, radiusKm, map]);
  return null;
}

// Grows the view (never shrinks/re-centers away from where the user is looking)
// whenever a new marker lands outside the currently visible area — the search
// area can spill past the original circle once quadtree splitting works the
// edges, and the map should keep up with that instead of hiding new activity
// off-screen until the user manually pans out.
function AutoExpand({ markers }: { markers: { lat: number; lon: number }[] }) {
  const map = useMap();
  const lastCount = useRef(0);
  useEffect(() => {
    if (markers.length === 0 || markers.length === lastCount.current) return;
    lastCount.current = markers.length;
    const bounds = map.getBounds();
    const outside = markers.some((m) => !bounds.contains([m.lat, m.lon]));
    if (!outside) return;
    const extended = markers.reduce((b, m) => b.extend([m.lat, m.lon] as [number, number]), bounds);
    map.fitBounds(extended, { padding: [20, 20], animate: true });
  }, [markers, map]);
  return null;
}

export default function CampaignProgressMap({ center, radiusKm, currentTile, tileHistory, markers }: Props) {
  return (
    <MapContainer center={[center.lat, center.lon]} zoom={12} className="h-full w-full">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Circle
        center={[center.lat, center.lon]}
        radius={radiusKm * 1000}
        pathOptions={{ color: "#475569", weight: 2, fillOpacity: 0.03, dashArray: "4 4" }}
      />
      {tileHistory.map((tile, i) => (
        <Rectangle
          key={i}
          bounds={tileBounds(tile)}
          pathOptions={{ color: "#94a3b8", weight: 1, fillOpacity: 0.15 }}
        />
      ))}
      {currentTile && (
        <Rectangle bounds={tileBounds(currentTile)} pathOptions={{ color: "#2563eb", weight: 2, fillOpacity: 0.2 }} />
      )}
      {markers.map((m, i) => (
        <CircleMarker
          key={i}
          center={[m.lat, m.lon]}
          radius={6}
          pathOptions={{ color: LEAD_STATUS_COLOR[m.status], fillColor: LEAD_STATUS_COLOR[m.status], fillOpacity: 0.9 }}
        >
          <Popup>
            <div className="text-sm">
              <p className="font-medium">{m.name}</p>
              {m.category && <p className="text-xs capitalize text-slate-500">{m.category}</p>}
              <p>{LEAD_STATUS_LABEL[m.status]}</p>
              {m.email && <p className="mt-1 text-xs text-slate-500">{m.email}</p>}
              {m.website && (
                <p className="text-xs text-slate-500">
                  <a href={m.website} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                    {m.website}
                  </a>
                </p>
              )}
              {m.error && <p className="mt-1 text-xs text-slate-500">{m.error}</p>}
            </div>
          </Popup>
        </CircleMarker>
      ))}
      <FitOnce center={center} radiusKm={radiusKm} />
      <AutoExpand markers={markers} />
    </MapContainer>
  );
}
