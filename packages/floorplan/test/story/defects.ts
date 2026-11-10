// Mängel einer Variante gegen die Büroziele (Landing-Beispiel, Erkundung): Abstellraum an der Fassade, Wohnung über
// Zielgröße, Diele über 6/8 m². Harte Befunde stehen in v.report.hard.
import type { Variant } from '@/model';
import { UNIT_NET_TARGET_M2 } from '@/core';
import { toPlanPoint } from '@/geom';

export function defects(v: Variant, W: number, D: number): string[] {
  const out: string[] = [];
  const P = (a: { x: number; y: number }) => toPlanPoint(a, v.floor.frameRotationDeg, v.floor.frameOrigin);
  for (const u of v.floor.units) {
    const tgt = UNIT_NET_TARGET_M2[u.unitType];
    const wf = u.metrics?.woflv ?? 0;
    if (tgt && wf > tgt + 0.5) out.push(`gross ${u.unitType} ${Math.round(wf)}`);
    const circ = u.rooms.filter((r) => r.type === 'DIELE').reduce((a, r) => a + r.areaNet, 0);
    const rooms = Number(u.unitType.replace('Zi', ''));
    if (circ > (rooms >= 4 ? 8 : 6) + 0.25) out.push(`diele ${u.unitType} ${circ.toFixed(1)}`);
    for (const r of u.rooms.filter((x) => x.type === 'ABSTELL')) {
      const pts = r.polygonNet.outer.map(P);
      const atF = pts.some((p) => p.x < 1000 || p.x > W - 1000 || p.y < 1000 || p.y > D - 1000);
      if (atF) out.push(`abstell-fassade ${u.unitType} ${u.patternId}`);
    }
  }
  return out;
}

