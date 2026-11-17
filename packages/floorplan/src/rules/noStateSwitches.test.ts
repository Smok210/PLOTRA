/**
 * Landesrecht ist Daten (Nutzerentscheidung 17.11.2026): im Generator steht keine fest verdrahtete Weiche je Land
 * (`state === 'BY' ? … : …`) und keine Fundstelle eines Landes in Programmtext. Der Test durchsucht die Quellen
 * (ohne Tests, Kommentare und Daten) nach Länderkürzeln als Zeichenkette und nach Gesetzesnamen; jede verbleibende
 * Stelle steht unten mit Begründung. Eine neue Stelle lässt den Test scheitern – dann gehört der Wert ins
 * Landesprofil (state-profiles.json, Feld lawTexts bzw. der Parameter selbst; docs/landesprofil-anlegen.md).
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('..', import.meta.url));

/** Dateien, in denen Länderkürzel oder Gesetzesnamen stehen dürfen, mit Grund. */
const ALLOWED: Record<string, string> = {
  'model/index.ts': 'Typen: FundingId (Förderprofile SN, BY) und LAND_IDS (Liste der 16 Länderkürzel)',
  'rules/paramMap.ts': 'Förderregeln: Quelle der Förderprofile SN (FRL gMW) und BY (WFB 2023) – Förderung ist Landessache, kein Landesrecht-Schalter',
  'rules/schemas.ts': 'Aufzählung der Förderprofile in rules.json (fundingProfiles)',
  'gen/strategy/situation.ts': 'Förderprofil BY (WFB 2023: alle Wohnungen barrierefrei), nicht das Landesrecht',
  'gen/pipeline.ts': 'initLibraryErrors prüft die Musterbibliothek einmalig gegen ein festes Bezugsprofil (SN, Standard); kein Einfluss auf Ergebnisse',
  'gen/unit/library/giebel.ts': '„SN“ ist dort die Kennung eines Raumfelds (Schlafen Nord), kein Land',
  'site/parkingData.ts': 'erzeugte Daten (research/stellplatzschluessel.json): Stellplatzregeln und Satzungen aller 16 Länder',
  'rules/environment.hazards.ts': 'Quellenangaben zum Hochwasserrecht (SächsWG) in einer Standortregel – offen für Stufe 2 (Landeswassergesetze)',
};

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir).sort()) {
    if (e === 'node_modules' || e === 'data' || e === '__tests__' || e === '__fixtures__') continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (e.endsWith('.ts') && !/\.(test|bench|testkit)\.ts$/.test(e) && !e.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

/** Programmtext ohne Block- und Zeilenkommentare (Zeichenketten bleiben stehen; `//` in URLs wird nicht abgeschnitten). */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map((l) => l.replace(/(^|[^:'"`\\])\/\/.*$/, '$1'))
    .join('\n');
}

const PATTERN = /'(SN|BY)'|"(SN|BY)"|SächsBO|BayBO|Sächs|Bayer/;

describe('keine fest verdrahteten Länder-Weichen im Generator', () => {
  const hits = new Map<string, string[]>();
  for (const file of walk(SRC)) {
    const rel = relative(SRC, file).split(sep).join('/');
    const lines = stripComments(readFileSync(file, 'utf8')).split('\n');
    lines.forEach((l, i) => {
      if (PATTERN.test(l)) hits.set(rel, [...(hits.get(rel) ?? []), `${i + 1}: ${l.trim().slice(0, 140)}`]);
    });
  }

  it('Länderkürzel und Gesetzesnamen stehen nur an den begründeten Stellen', () => {
    const unexpected = [...hits].filter(([f]) => !(f in ALLOWED)).map(([f, ls]) => `${f}\n  ${ls.join('\n  ')}`);
    expect(unexpected, 'Wert oder Fundstelle gehört ins Landesprofil (state-profiles.json)').toEqual([]);
  });

  it('die Ausnahmeliste ist aktuell (keine Einträge ohne Fundstelle im Code)', () => {
    expect(Object.keys(ALLOWED).filter((f) => !hits.has(f))).toEqual([]);
    for (const why of Object.values(ALLOWED)) expect(why.length).toBeGreaterThan(20);
  });

  it('die früheren Weichen lesen das Landesprofil (core/stateLaw)', () => {
    for (const f of ['site/law.ts', 'site/setbacks.ts', 'site/parking.ts', 'gen/massing/cores.ts', 'gen/massing/generate.ts', 'gen/massing/parking.ts', 'rules/checks/law.ts', 'export/filename.ts']) {
      expect(readFileSync(join(SRC, f), 'utf8'), f).toMatch(/stateLaw\(/);
    }
  });
});
