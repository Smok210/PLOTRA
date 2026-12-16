// Projektdatei (Export mit project + evaluation) als Generator-Anfrage: Zone, Eingaben, Nachbarn bis 150 m (Traufe aus LoD2).
import { readFileSync } from 'node:fs';
export function loadProject(file: string) {
  const j = JSON.parse(readFileSync(file, 'utf8'));
  const ev = j.evaluation;
  const ref = JSON.parse(ev.reference_point) as [number, number];
  const objs = JSON.parse(ev.plotra_objects) as any[];
  const zone = objs.find((o) => o.type === 'zone');
  const R = 6378137, DEG = Math.PI / 180;
  const loc = (lon: number, lat: number) => ({ x: (lon - ref[0]) * DEG * R * Math.cos(ref[1] * DEG), y: (lat - ref[1]) * DEG * R });
  const ctx: { id: string; polygon: { x: number; y: number }[]; height: number }[] = [];
  for (const b of JSON.parse(j.project.context_buildings) as any[]) {
    if (b.hidden) continue;
    const parts = b.parts?.length ? b.parts : [b];
    let n = 0;
    for (const p of parts) {
      const h = Number(p.height ?? b.height ?? 10) + Number(b.heightDelta ?? 0);
      let eaves = h;
      const roof = (p.lod2?.surfaces ?? []).filter((s: any) => s.t === 'r').flatMap((s: any) => s.ring.filter((_: number, i: number) => i % 3 === 2));
      if (roof.length) { const lo = Math.min(...roof), hi = Math.max(...roof); if (hi > lo + 0.3) eaves = lo + (hi - lo) / 3; }
      for (const poly of p.footprints ?? []) {
        const ring = Array.isArray(poly?.[0]?.[0]) ? poly[0] : poly;
        if (!Array.isArray(ring) || ring.length < 3 || h <= 0.5) continue;
        ctx.push({ id: `${b.mapboxBuildingId ?? b.id}-${n++}`, polygon: ring.map((q: number[]) => loc(q[0], q[1])), height: Math.max(0, eaves) });
      }
    }
  }
  const zpos = zone.transformation.position;
  const rot = (p: any, deg: number) => { const r = (deg * Math.PI) / 180; return { x: p.x * Math.cos(r) - p.y * Math.sin(r), y: p.x * Math.sin(r) + p.y * Math.cos(r) }; };
  const zpoly = zone.footprint.polygon.map((p: any) => { const q = rot(p, zone.transformation.rotation ?? 0); return { x: q.x + zpos.x, y: q.y + zpos.y }; });
  const near = ctx.filter((c) => c.polygon.some((p) => zpoly.some((q: any) => Math.hypot(p.x - q.x, p.y - q.y) < 150)));
  const inputs = JSON.parse(ev.generator_targets).zones[zone.id].inputs;
  const cfg = JSON.parse(ev.config);
  return { zone, zpoly, near, inputs, cfg, objs, request: { generativeZone: zone, inputs, plotraObjects: objs.filter((o) => o.type !== 'building'), globalInputs: cfg, contextBuildings: near, seed: 0, variation: 0, deferGarage: true } };
}
