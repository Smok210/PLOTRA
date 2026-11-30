import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { xlsxWorkbook } from './xlsx';
import { scenarioSheets, type WorkbookText } from './workbook';
import { PAL } from '../palette.gen';

const TEXT: WorkbookText = {
  title: 'Leipziger Straße 1 – Variante A', date: '30. Nov. 2026', keyFigures: 'Kennzahlen', mix: 'Wohnungsmix', buildings: 'Gebäude',
  apartments: 'Wohnungen', metric: 'Kennzahl', value: 'Wert', sections: { areas: 'Flächen', ratios: 'Kennwerte', quantities: 'Mengen' },
  zones: 'Kennzahlen-Zone', zoneType: 'Typ', area: 'Fläche [m²]', building: 'Gebäude', floors: 'Geschosse', floor: 'Geschoss',
  unit: 'Wohnung', type: 'Typ', count: 'Anzahl', share: 'Anteil', avgSize: 'Ø Größe [m²]', gfa: 'BGF', nia: 'NUF', units: 'Wohnungen',
  total: 'Summe', groundFloor: 'Erdgeschoss', unitType: (n) => ({ Studio: '1-Zi.', '1-bed': '2-Zi.', '2-bed': '3-Zi.', '3-bed': '4-Zi.', '4-bed': '5-Zi.' })[n] ?? n
};
const TYPES = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
const COLORS = [PAL.apt1, PAL.apt2, PAL.apt3, PAL.apt4, PAL.apt5];

function sample() {
  const units = [] as { building: number; floor: number; unit: number; type: string; nia: number; gfa: number }[];
  for (let b = 1; b <= 3; b++) for (let f = 0; f < 5; f++) for (let u = 1; u <= 4; u++) {
    const type = TYPES[(b + f + u) % 5]!;
    const nia = 32 + TYPES.indexOf(type) * 19 + u * 1.3;
    units.push({ building: b, floor: f, unit: u, type, nia, gfa: nia * 1.27 });
  }
  return scenarioSheets({
    stats: {
      buildings: [1, 2, 3].map((i) => ({ floors: 4 + i, gfa: 4100.4 * i, nia: 3120.7 * i, units: 20 })) as never,
      statisticsZones: [{ name: 'Baufeld Nord', type: 'Wohnen', area: 3120.2, areas: { grossFloorArea: 9800, netInternalArea: 7400 }, quantities: { numberOfUnits: 60, unitsByType: { Studio: 12, '1-bed': 18, '2-bed': 20, '3-bed': 8, '4-bed': 2 } } }] as never,
      areas: {} as never, ratios: {} as never, quantities: {} as never
    },
    rows: {
      areas: [{ key: 'GFA', label: 'BGF [m²]', value: 17276.5, decimals: -1, description: '' }, { key: 'NIA', label: 'NUF [m²]', value: 13110.2, decimals: -1, description: '' }, { key: 'R', label: 'davon Dachgeschoss [m²]', value: 820, decimals: -1, description: '', indent: true }],
      ratios: [{ key: 'FAR', label: 'GFZ', value: 2.14, decimals: 2, description: '' }, { key: 'E', label: 'NUF / BGF [%]', value: 75.9, decimals: 1, description: '' }],
      quantities: [{ key: 'U', label: 'Wohnungen', value: 60, decimals: 0, description: '' }]
    },
    units, unitTypes: TYPES, unitColor: (t) => COLORS[TYPES.indexOf(t)] ?? PAL.fog25, text: TEXT
  });
}

describe('gestaltete Excel-Datei (30.11.2026)', () => {
  it('vier Blätter mit Stilen, fixierter Kopfzeile, Filter und Summenformeln', () => {
    const sheets = sample();
    expect(sheets.map((s) => s.name)).toEqual(['Kennzahlen', 'Wohnungsmix', 'Gebäude', 'Wohnungen']);
    const bytes = xlsxWorkbook(sheets, { title: TEXT.title });
    const s = new TextDecoder().decode(bytes);
    expect(s).toContain('state="frozen"');
    expect(s).toContain('<autoFilter ref="A4:F64"/>');
    expect(s).toContain('SUBTOTAL(109,E5:E64)');
    expect(s).toContain('showGridLines="0"');
    expect(s).toContain(`FF${PAL.apt3.slice(1)}`);
    if (process.env.XLSX_OUT) writeFileSync(process.env.XLSX_OUT, bytes);
  });
});
