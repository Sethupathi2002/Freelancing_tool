"use client";

import { useEffect } from "react";
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import type { CampaignLeadMarker } from "@/lib/types";
import { LEAD_STATUS_COLOR, LEAD_STATUS_LABEL } from "@/lib/leadStatus";

interface Props {
  leads: CampaignLeadMarker[];
}

const DEFAULT_CENTER: [number, number] = [20, 0];

function FitToMarkers({ points }: { points: [number, number][] }) {
  const map = useMap();
  const key = points.map((p) => p.join(",")).join("|");
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 12);
      return;
    }
    map.fitBounds(points, { padding: [30, 30] });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit only when the actual set of points changes
  }, [key, map]);
  return null;
}

export default function PipelineMap({ leads }: Props) {
  const points: [number, number][] = leads.map((l) => [l.lat, l.lon]);

  return (
    <MapContainer center={DEFAULT_CENTER} zoom={2} className="h-full w-full">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {leads.map((l) => (
        <CircleMarker
          key={l.id}
          center={[l.lat, l.lon]}
          radius={6}
          pathOptions={{
            color: LEAD_STATUS_COLOR[l.status],
            fillColor: LEAD_STATUS_COLOR[l.status],
            fillOpacity: 0.9,
          }}
        >
          <Popup>
            <div className="text-sm">
              <p className="font-medium">{l.name}</p>
              {l.category && <p className="text-xs capitalize text-slate-500">{l.category}</p>}
              <p>{LEAD_STATUS_LABEL[l.status]}</p>
              {l.email && <p className="mt-1 text-xs text-slate-500">{l.email}</p>}
              {l.website && (
                <p className="text-xs text-slate-500">
                  <a href={l.website} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                    {l.website}
                  </a>
                </p>
              )}
            </div>
          </Popup>
        </CircleMarker>
      ))}
      <FitToMarkers points={points} />
    </MapContainer>
  );
}
