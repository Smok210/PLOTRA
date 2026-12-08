// Aktueller Jahrgang jährlich neu veröffentlichter Dienste (Dok. 56 §1): BORIS Sachsen und Berlin legen je Stichtag einen eigenen
// Dienst an (boris_2026, brw2026). Im Katalog stand lange 2024, obwohl 2025 und 2026 längst online waren. Der Server prüft deshalb
// beim Start und danach täglich per GetCapabilities, welcher Jahrgang der neueste ist, und baut daraus Kartenadresse und Stand.
// Ohne Antwort gilt der zuletzt bekannte Jahrgang (Vorgabe unten, geprüft 18.11.2026).

/** Browser-UA wie beim Kartenbild (einige Anbieter weisen andere Clients ab) */
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

interface YearSource {
  /** GetCapabilities-Adresse für einen Jahrgang */
  caps: (y: number) => string;
  /** Layername, der im Jahrgang vorhanden sein muss */
  layer: (y: number) => string;
  /** ältester Jahrgang, den der Dienst anbietet (für Zeitreihen) */
  first: number;
}

export const YEAR_SOURCES: Record<string, YearSource> = {
  'sn-brw': {
    caps: (y) => `https://www.landesvermessung.sachsen.de/fp/httpproxy/svcdep/wms/boris_${y}?SERVICE=WMS&REQUEST=GetCapabilities`,
    layer: (y) => `brw_bauland_${y}`,
    first: 2018,
  },
  'be-brw': {
    caps: (y) => `https://gdi.berlin.de/services/wms/brw${y}?SERVICE=WMS&REQUEST=GetCapabilities`,
    layer: (y) => `brw${y}`,
    first: 2018,
  },
};

const years: Record<string, number> = { 'sn-brw': 2026, 'be-brw': 2026 };
let lastCheck = 0;

/** Neuester bekannter Jahrgang eines Dienstes */
export function datasetYear(id: string): number {
  return years[id] ?? new Date().getFullYear();
}

/** Nur für Tests */
export function setDatasetYear(id: string, y: number): void {
  years[id] = y;
}

async function hasYear(src: YearSource, y: number, fetchFn: typeof fetch): Promise<boolean> {
  try {
    const r = await fetchFn(src.caps(y), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return false;
    const text = await r.text();
    return text.includes(`<Name>${src.layer(y)}</Name>`);
  } catch {
    return false;
  }
}

/** Jahrgänge prüfen (höchstens einmal am Tag); vom nächsten Jahr abwärts bis zum bekannten Stand */
export async function refreshDatasetYears(fetchFn: typeof fetch = fetch, force = false): Promise<Record<string, number>> {
  if (!force && Date.now() - lastCheck < 24 * 3600 * 1000) return { ...years };
  lastCheck = Date.now();
  const now = new Date().getFullYear();
  await Promise.all(
    Object.entries(YEAR_SOURCES).map(async ([id, src]) => {
      for (let y = now + 1; y > (years[id] ?? src.first); y--) {
        if (await hasYear(src, y, fetchFn)) {
          years[id] = y;
          return;
        }
      }
    }),
  );
  return { ...years };
}
