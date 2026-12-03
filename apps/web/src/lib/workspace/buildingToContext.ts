// Gezeichnetes Gebäude → Umgebungsgebäude (Nutzer 03.12.2026: „Ein gezeichnetes Gebäude sollte sich zu einem Umgebungsgebäude
// ändern lassen“). Die Baukörper des Gebäudes (je Abschnitt bzw. Geschossstapel ein Prisma, scenarioPrisms) werden zu Teilen eines
// Umgebungsgebäudes mit Grundriss in Länge/Breite, Höhe und ggf. Unterkante. Quelle 'user': der LoD2-Abgleich des Servers lässt
// selbst angelegte Gebäude stehen (untouchedMapboxContext).
import type { BuildingObject } from '../types';
import { scenarioPrisms } from '../scene/scenarioPrisms';
import { localToLonLat } from '../util/geo';
import type { RawContextBuilding } from './contextBuildings.svelte';

export function buildingToContext(b: BuildingObject, ref: [number, number], id: number): RawContextBuilding | null {
  const prisms = scenarioPrisms([b]).filter((p) => p.polygon.length >= 3 && p.height > 0);
  if (!prisms.length) return null;
  const r = (v: number) => Math.round(v * 1e7) / 1e7;
  const parts = prisms.map((p) => ({
    footprints: [[p.polygon.map((q) => localToLonLat(q, ref)).map(([lon, lat]) => [r(lon), r(lat)])]],
    height: Math.round(p.height * 100) / 100,
    ...(p.base ? { minHeight: Math.round(p.base * 100) / 100 } : {})
  }));
  return { mapboxBuildingId: id, parts, source: 'user', heightDelta: 0, elevation: 0 };
}
