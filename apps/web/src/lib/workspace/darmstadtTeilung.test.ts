// Nachstellung Darmstadt Bezirk 5 (Nutzer 14.12.2026): Löcher, Splitter und zerfallene Wohnungen nach dem Bearbeiten der Teilung.
// Jede Wohnung teilen, jede Grenze verschieben, danach jede Grenze noch einmal nachjustieren – kein Loch, kein Splitter, keine
// Wohnung in Stücken (vorher 174 von 2145 Abläufen fehlerhaft, Löcher bis 37 m²).
import { describe, expect, it } from 'vitest';
import { commitTeilung, divisionSegments, previewMoves, splitUnit } from './divisionEdit';
import { defects, withStoredTeilung } from './__fixtures__/darmstadt';

describe('Darmstadt: gespeicherte und neue Teilung ohne Lücken', () => {
  for (const id of ['bc32d28a', '9fa292bd', 'bc32d28a:neu', '9fa292bd:neu'])
    it(id, () => {
      // gespeicherte Teilung trägt Splitter aus älteren Bearbeitungen; die Volumen räumen sie auf – dort zählen nur Löcher und Stücke
      const d = defects(withStoredTeilung(id.split(':')[0]!, id.endsWith(':neu')));
      expect(id.endsWith(':neu') ? d : d.filter((x) => !x.startsWith('Splitter'))).toEqual([]);
    }, 120_000);
});

describe('Darmstadt: Teilen und Grenzen ziehen ohne Splitter und Löcher', () => {
  for (const id of ['9fa292bd', 'bc32d28a'])
    it(id, () => {
      const b0 = withStoredTeilung(id, true);
      const report: string[] = [];
      let runs = 0;
      const blocks = (b0.detailing as unknown as { blocks: { teilung: { fields: unknown[] } }[] }).blocks;
      for (let k = 0; k < blocks.length; k++)
        for (let ui = 0; ui < blocks[k]!.teilung.fields.length; ui++) {
          const sp = splitUnit(b0, k, ui);
          if ('error' in sp) continue;
          const d0 = defects(sp.building);
          if (d0.length) report.push(`teilen ${k}/${ui}: ${d0.join('; ')}`);
          for (const seg of divisionSegments(sp.building, k))
            for (const off of [-2.5, -1.2, -0.6, 0.6, 1.2, 2.5]) {
              const p = previewMoves(sp.building, k, [{ a: seg.a, b: seg.b, offset: off }]);
              if ('error' in p) continue;
              runs++;
              const b1 = commitTeilung(sp.building, k, p.teilung);
              const d = defects(b1);
              if (d.length) { report.push(`teilen ${k}/${ui}, Grenze ${seg.fields.join('|')} ${off} m: ${d.join('; ')}`); continue; }
              for (const s2 of divisionSegments(b1, k))
                for (const o2 of [-0.8, 0.8]) {
                  const p2 = previewMoves(b1, k, [{ a: s2.a, b: s2.b, offset: o2 }]);
                  if ('error' in p2) continue;
                  runs++;
                  const d2 = defects(commitTeilung(b1, k, p2.teilung));
                  if (d2.length) report.push(`teilen ${k}/${ui}, ${seg.fields.join('|')} ${off} m, dann ${s2.fields.join('|')} ${o2} m: ${d2.join('; ')}`);
                }
            }
        }
      expect(runs).toBeGreaterThan(500);
      expect(report.slice(0, 10)).toEqual([]);
    }, 600_000);
});
