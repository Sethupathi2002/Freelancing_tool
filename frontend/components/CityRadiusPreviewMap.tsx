"use client";

import { useEffect } from "react";
import { Circle, CircleMarker, MapContainer, TileLayer, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";

const KM_PER_DEGREE = 111.32;

interface Props {
  center: { lat: number; lon: number };
  radiusKm: number;
}

// Unlike the campaign progress map (which fits once and then lets tiles/markers
// accumulate without jumping the view), this refits every time radius or center
// changes — the whole point here is to show how the coverage area grows/shrinks
// as the user tunes the km input before launching.
function FitToCircle({ center, radiusKm }: Props) {
  const map = useMap();
  useEffect(() => {
    const half = radiusKm / KM_PER_DEGREE;
    map.fitBounds(
      [
        [center.lat - half, center.lon - half],
        [center.lat + half, center.lon + half],
      ],
      { padding: [20, 20], animate: true }
    );
  }, [center.lat, center.lon, radiusKm, map]);
  return null;
}

export default function CityRadiusPreviewMap({ center, radiusKm }: Props) {
  return (
    <MapContainer center={[center.lat, center.lon]} zoom={11} className="h-full w-full">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <CircleMarker
        center={[center.lat, center.lon]}
        radius={5}
        pathOptions={{ color: "#2563eb", fillColor: "#2563eb", fillOpacity: 1 }}
      />
      <Circle
        center={[center.lat, center.lon]}
        radius={radiusKm * 1000}
        pathOptions={{ color: "#2563eb", weight: 2, fillOpacity: 0.08 }}
      />
      <FitToCircle center={center} radiusKm={radiusKm} />
    </MapContainer>
  );
}
