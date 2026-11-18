// Bevölkerung und Wohnen (Dok. 56 §4.1): Zensus 2022 je Gitterzelle über den Zensusatlas-WMS (IT.NRW, bundesweite Daten),
// Punktabfrage GetFeatureInfo für die 100-m-Zelle des Grundstücks und die 1-km-Zelle (Viertel). Geprüft 18.11.2026.
//
// Antwort (text/plain) je Ebene eine Zeile: „@<Titel><Feld1>;<Feld2>;…;<Wert1>;<Wert2>;…;“ – erst alle Feldnamen, dann die Werte
// in derselben Reihenfolge; der erste Wert ist die Kennzahl. Dezimalkomma. Geheimgehaltene oder leere Zellen fehlen in der Antwort.
import { lonLatToWebMercator } from '../environment/wmsQuery.js';
import { ZENSUS_WMS } from '../layerCatalog.js';
import type { Demography, LonLat, SiteDeps, SiteSource, ZensusCell } from './types.js';

export const ZENSUS_SOURCE: SiteSource = {
  id: 'zensus2022',
  name: 'Zensus 2022 (Zensusatlas)',
  attribution: '© Statistische Ämter des Bundes und der Länder, Zensus 2022',
  license: 'Datenlizenz Deutschland – Namensnennung 2.0',
  stand: '15.05.2022',
  url: 'https://atlas.zensus2022.de',
};

/** Layer-Stamm → Feld im Ergebnis; Anteile liefert der Dienst in Prozent */
const FIELDS: [string, keyof ZensusCell, 'abs' | 'pct'][] = [
  ['bevoelkerung', 'population', 'abs'],
  ['durchschnittMiete', 'rentPerSqm', 'abs'],
  ['durchschnittsalter', 'meanAge', 'abs'],
  ['anteilu18', 'shareUnder18', 'pct'],
  ['anteilue65', 'share65plus', 'pct'],
  ['leerstandsquote', 'vacancy', 'pct'],
  ['durchschnittHaushaltsgroesse', 'householdSize', 'abs'],
  ['wohnflaecheBewohner', 'livingSpacePerPerson', 'abs'],
  ['eigentuemerquote', 'ownerShare', 'pct'],
];

/** Titelanfang der Antwortzeile je Layer-Stamm (der Dienst nennt den Titel, nicht den Layernamen) */
const TITLE: Record<string, RegExp> = {
  bevoelkerung: /^Bev[öo]lkerungszahl/i,
  durchschnittMiete: /^Durchschnittliche_Nettokaltmiete/i,
  durchschnittsalter: /^Dur(ch)?schnittsalter/i,
  anteilu18: /^AnteilUnter18/i,
  anteilue65: /^AnteilUeber65/i,
  leerstandsquote: /^Leerstandsquote/i,
  durchschnittHaushaltsgroesse: /^Durchschnittliche Haushaltsgr/i,
  wohnflaecheBewohner: /^Wohnfl[äa]che_je_Bewohner/i,
  eigentuemerquote: /^Eigent(ü|ue|u)merquote/i,
};

export function zensusInfoUrl(at: LonLat, size: '100m' | '1km'): string {
  const m = lonLatToWebMercator(at);
  const h = size === '100m' ? 5 : 50;
  const layers = FIELDS.map(([l]) => `${l}_${size}`).join(',');
  const q = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetFeatureInfo',
    LAYERS: layers,
    QUERY_LAYERS: layers,
    STYLES: '',
    CRS: 'EPSG:3857',
    BBOX: [m.x - h, m.y - h, m.x + h, m.y + h].join(','),
    WIDTH: '11',
    HEIGHT: '11',
    I: '5',
    J: '5',
    INFO_FORMAT: 'text/plain',
    FEATURE_COUNT: '1',
  });
  return `${ZENSUS_WMS}?${q.toString()}`;
}

const num = (s: string | undefined): number | undefined => {
  if (s === undefined) return undefined;
  const v = Number(s.trim().replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(v) ? v : undefined;
};

/** Antwort lesen; unbekannte Zeilen werden übergangen */
export function parseZensusInfo(text: string): ZensusCell {
  const out: ZensusCell = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('@')) continue;
    const parts = line.slice(1).split(';');
    if (parts[parts.length - 1] === '') parts.pop();
    if (parts.length < 2 || parts.length % 2) continue;
    const n = parts.length / 2;
    const value = num(parts[n]);
    if (value === undefined) continue;
    const head = parts[0]!;
    const f = FIELDS.find(([stem]) => TITLE[stem]!.test(head));
    if (!f) continue;
    out[f[1]] = f[2] === 'pct' ? Math.round(value * 10) / 1000 : value;
  }
  return out;
}

async function cellAt(deps: SiteDeps, at: LonLat, size: '100m' | '1km'): Promise<ZensusCell> {
  const r = await deps.fetch(zensusInfoUrl(at, size), { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(deps.timeoutMs) });
  if (!r.ok) throw new Error(`zensus ${r.status}`);
  return parseZensusInfo(await r.text());
}

export async function demographyAt(deps: SiteDeps, at: LonLat): Promise<Demography> {
  const [cell, km] = await Promise.all([cellAt(deps, at, '100m'), cellAt(deps, at, '1km')]);
  return { cell, km, stand: '15.05.2022', source: ZENSUS_SOURCE };
}
