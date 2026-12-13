/**
 * Nutzer 13.12.2026 (Demo Dresden, Staffelgeschoss, mittlerer Abschnitt): „Im Staffelgeschoss kann gerne der Abstellraum innenliegend
 * und kleiner sein und dafür die Wohnküche vergrößert werden“ (Skizze) und „Deine Lösung ist auch eine Variante wert aber mit
 * kleinerem HWR und größerer Küchennische. Dennoch auch bitte meine gezeichnete Variante umsetzen“. Die 3-Zi-Wohnung um den Kernkopf
 * hatte im Flurband über dem Kern einen 6 m² großen Abstellraum am Fassadenstreifen. Jetzt zwei Fassungen: die Wohnküche nimmt den
 * ganzen Streifen, der Abstellraum liegt klein am Ende des Dielenarms (Skizze); oder kleiner HWR innen, größere Küchennische.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { GenInput } from '@/model';
import { generate } from '@/host';

describe('Staffelgeschoss am Kernkopf: kleiner Abstellraum innen, größere Wohnküche', () => {
  it('Skizze des Nutzers und Fassung mit kleinem HWR stehen als Varianten', () => {
    const { input } = JSON.parse(readFileSync(new URL('../fixtures/staffelKernkopf.json', import.meta.url), 'utf8')) as { input: GenInput };
    const r = generate(input);
    expect(r.variants.length).toBeGreaterThan(0);
    // die 3-Zi-Wohnung um den Kernkopf je Variante: Wohnküche und Abstellraum/HWR (Nettofläche)
    const head = r.variants.map((v) => {
      const u = v.floor.units.find((x) => x.unitType === '3Zi')!;
      const wk = u.rooms.find((x) => x.type === 'WOHNKUECHE')!;
      const st = u.rooms.filter((x) => x.type === 'ABSTELL');
      return { wk: wk.areaNet, st: st.map((x) => x.areaNet), wc: u.rooms.some((x) => x.type === 'WC') };
    });
    // keine Fassung mehr mit großem Abstellraum über dem Kern
    for (const h of head) expect(Math.max(...h.st)).toBeLessThan(3.5);
    // Skizze: Wohnküche über den ganzen Streifen (≥ 35 m²); Fassung C (Nutzer: „Unten HWR und der HWR wird WC“): Küchennische,
    // Wohnküche 32–35 m², WC neben der Nische, Abstellraum/HWR am Ende des Dielenarms
    expect(head.some((h) => h.wk >= 35 && !h.wc)).toBe(true);
    expect(head.some((h) => h.wk >= 32 && h.wk < 35 && h.wc && h.st.length === 1)).toBe(true);
  }, 900_000);
});
