// Katalog der Kartenebenen für GET /api/mapbox/layer.
// Neu aufgestellt 13.11.2026 (Dok. 46_kartenebenen_inventar.md): nur amtliche, frei nutzbare Dienste mit Bezug zur
// Projektentwicklung in Deutschland, jeder Dienst real mit GetMap in Leipzig/Dresden/München/Berlin geprüft.
// Je Eintrag: Thema (group), Gültigkeitsgebiet (Bundesland bzw. bundesweit, als Rechteck), Betreiber, Lizenz, Stand.
// Das Rechteck ist nur ein Grobfilter – ob am Projektort wirklich Daten liegen, entscheidet die Vorschau-Prüfung
// (/project-layer/previews: leeres PNG → noData → Ebene wird in der Oberfläche ausgeblendet).
// Bilder holt der Server (layerImages.ts) → CORS der Anbieter spielt keine Rolle; nur der Mapbox-Luftbild-Layer
// wird im Browser als Kachel geladen.
import type { AppConfig } from '../config.js';
import { datasetYear } from './datasetYears.js';
import { LEGEND_CLASSES } from './layerLegendClasses.js';
import { STATE_NAMES, type StateCode } from './germanStates.js';
import { HE_SERVICES, KOMMONE } from './site/bplanFetch.js';
import { BPLAN_SOURCES } from './site/bplanSources.js';
import { MONUMENT_SERVICES } from './site/stateSources.js';
import type { WfsSpec } from './wfsLayer.js';

/** Themen der Ebenen (Reihenfolge = Reihenfolge im Panel). */
export type LayerGroup = 'base' | 'cadastre' | 'planning' | 'value' | 'demography' | 'environment' | 'protection';
export const LAYER_GROUPS: LayerGroup[] = ['base', 'cadastre', 'planning', 'value', 'demography', 'environment', 'protection'];

/** Gültigkeitsgebiet einer Ebene. */
export type LayerRegion = 'DE' | StateCode | 'GLOBAL';

export interface CatalogLayer {
  serviceUrl: string;
  layerId: string;
  layerName: string;
  layerType: 'WMS';
  layerDataSource: string;
  maxBounds: [number, number, number, number];
  isLive: boolean;
  serviceType: 'WMS' | 'WMTS';
  metadata: {
    description: string;
    /** Thema (= Gruppe im Panel); `category` bleibt als Alias für ältere Clients */
    group: LayerGroup;
    category: LayerGroup;
    region: LayerRegion;
    /** Anzeigename des Gebiets, z. B. „Sachsen“ oder „bundesweit“ */
    regionName: string;
    attribution: string;
    license: string;
    /** Datenstand, soweit vom Anbieter angegeben */
    stand?: string;
    webpageUrl: string;
    /** true: Dienst braucht einen Schlüssel (nur Mapbox; Token kommt aus der Server-Umgebung) */
    needsKey?: boolean;
  };
  /** Legende (Nutzer 17.11.2026: „überall Legenden für die Kartenebenen“), siehe LegendSpec und layerLegends.ts */
  legend?: LegendSpec;
  /**
   * Höchste Bildauflösung in Pixel je Geländemeter (Dok. 56 §1). Kartenserver zeichnen Linien und Beschriftung in fester
   * Pixelgröße; bei 4096 px für ein 570-m-Gelände wird ein Bodenrichtwert zum Punkt von 2–3 px. Beschriftete Ebenen werden
   * deshalb maßstabsgerecht geholt (≈ 1,5 px/m: Zahlen ≈ 7 m hoch, in der Szene lesbar). Ohne Angabe: 4096 px.
   */
  pxPerMeter?: number;
  /**
   * Kleinster Maßstab (Nenner), bei dem der Dienst noch zeichnet (WMS: unter MinScaleDenominator bleibt das Bild leer). Die
   * Bildgröße wird so begrenzt, dass dieser Maßstab nicht unterschritten wird – z. B. Zensusatlas: 100-m-Zellen erst ab ≈ 1 : 3 000.
   */
  minScale?: number;
  /** gespeicherte Bilder, die vor diesem Zeitpunkt (ISO) geholt wurden, einmal neu holen – z. B. nach einem Quellenwechsel */
  refreshBefore?: string;
  /** nur Kartenebene, nicht Teil der Standortanalyse */
  mapOnly?: boolean;
  /** Vektordienst: der Server holt die Objekte und zeichnet das Bild selbst (wfsLayer.ts) */
  wfs?: WfsSpec;
  /** Deckkraft beim ersten Einblenden (Standard 1) – für Dienste, die Flächen deckend füllen */
  defaultOpacity?: number;
}

/** Eine Zeile einer im Katalog hinterlegten Legende: Farbe wie vom Dienst gezeichnet, Text; Linie oder Fläche */
export interface LegendClass {
  color: string;
  label: string;
  /** fill Fläche · line Linie · dash gestrichelte Linie · hatch schraffierte Fläche · point Punktsymbol */
  shape?: 'fill' | 'line' | 'dash' | 'hatch' | 'point';
  /** Randfarbe der Fläche wie vom Dienst gezeichnet */
  outline?: string;
  /** Deckkraft der Fläche (Standard 1) */
  opacity?: number;
}

/**
 * Legende einer Ebene im Katalog. Geprüft 17.11.2026 mit einem echten Abruf je Eintrag (WMS GetLegendGraphic je Layername bzw.
 * ArcGIS /legend?f=json), Ergebnis je Ebene in Dok. 46/Bericht:
 * - `from: 'service'` (Standard): Legende aus dem Dienst. `labels`: Text zu Symbolen, die der Dienst ohne Beschriftung liefert
 *   (18 × 18 px), je Layername; `classes` ist dann nur der Ersatz, falls der Dienst gerade keine brauchbare Legende liefert.
 * - `from: 'catalog'`: der Dienst liefert keine brauchbare Legende (Fehler, leeres oder riesiges Bild) – es gilt `classes`; die
 *   Farben sind aus dem Legendenbild bzw. einem echten Kartenbild des Dienstes abgelesen (Stand in `checked`).
 * - `from: 'none'`: bewusst ohne Legende (Luftbild, Grundkarte), `note` nennt den Grund.
 */
export interface LegendSpec {
  from?: 'service' | 'catalog' | 'none';
  title?: string;
  classes?: LegendClass[];
  labels?: Record<string, string>;
  note?: string;
}

/** Grobe Rechtecke [W, S, O, N] der Länder (WGS84). */
const BOUNDS: Record<LayerRegion, [number, number, number, number]> = {
  DE: [5.86, 47.27, 15.05, 55.06],
  SN: [11.87, 50.17, 15.04, 51.69],
  BY: [8.97, 47.27, 13.84, 50.57],
  BE: [13.08, 52.33, 13.77, 52.68],
  BB: [11.26, 51.36, 14.77, 53.56],
  ST: [10.56, 50.94, 13.19, 53.05],
  NW: [5.86, 50.32, 9.46, 52.53],
  HH: [9.73, 53.39, 10.33, 53.74],
  SH: [7.87, 53.36, 11.32, 55.06],
  HB: [8.48, 53.01, 8.99, 53.61],
  NI: [6.65, 51.29, 11.6, 53.89],
  HE: [7.77, 49.39, 10.24, 51.66],
  RP: [6.11, 48.97, 8.51, 50.94],
  BW: [7.51, 47.53, 10.5, 49.79],
  SL: [6.36, 49.11, 7.41, 49.64],
  MV: [10.59, 53.11, 14.42, 54.69],
  TH: [9.87, 50.2, 12.66, 51.65],
  GLOBAL: [-180, -90, 180, 90],
};
const REGION_NAME: Record<LayerRegion, string> = { DE: 'bundesweit', ...STATE_NAMES, GLOBAL: 'weltweit' };

/** WMS-GetMap-Vorlage. 1.3.0 mit crs=, 1.1.1 mit srs= (bei EPSG:3857 ist die Achsfolge in beiden x,y). */
const wms = (base: string, layers: string, version: '1.3.0' | '1.1.1' = '1.3.0', format: 'png' | 'jpeg' = 'png') =>
  `${base}${base.includes('?') ? '&' : '?'}service=WMS&request=GetMap&version=${version}&layers=${encodeURIComponent(layers).replace(/%2C/g, ',')}&styles=&${version === '1.3.0' ? 'crs' : 'srs'}=EPSG:3857&bbox={bbox-epsg-3857}&width=256&height=256&format=image/${format}${format === 'png' ? '&transparent=true' : ''}`;
/** deckende Grundlagen (Luftbild, Grundkarte) als JPEG: ein 4096er-Luftbild ist als PNG ≈ 25 MB, als JPEG ≈ 2–3 MB (Dok. 56 §3) */
const wmsPhoto = (base: string, layers: string, version: '1.3.0' | '1.1.1' = '1.3.0') => wms(base, layers, version, 'jpeg');
/** ArcGIS-REST-Export-Vorlage. */
const arcgis = (base: string, show: string) =>
  `${base}?layers=show:${show}&bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&f=image`;

const DL_BY = 'Datenlizenz Deutschland – Namensnennung 2.0';
const DL_ZERO = 'Datenlizenz Deutschland – Zero 2.0';
const CC_BY = 'CC BY 4.0';

interface Def {
  id: string;
  name: string;
  source: string;
  group: LayerGroup;
  region: LayerRegion;
  /** Dienst-URL; als Funktion, wenn sie vom aktuellen Jahrgang abhängt (datasetYears.ts) */
  url: string | (() => string);
  description: string;
  license: string;
  attribution?: string;
  stand?: string | (() => string);
  serviceType?: 'WMS' | 'WMTS';
  legend?: LegendSpec;
  pxPerMeter?: number;
  minScale?: number;
  /** gespeicherte Bilder, die vor diesem Zeitpunkt geholt wurden, einmal neu holen (Quelle gewechselt) */
  refreshBefore?: string;
  /** engere Abdeckung als die Region (Stadtdienste) [w, s, e, n] */
  bounds?: [number, number, number, number];
  /** nur Kartenebene: die Standortanalyse fragt diesen Dienst nicht ab (sie hat eigene Quellen, z. B. bplanSources) */
  mapOnly?: boolean;
  /** Vektordienst statt Kartenbild */
  wfs?: WfsSpec;
  /** Deckkraft beim ersten Einblenden (Standard 1) */
  opacity?: number;
}

/* ---------- Legenden (Prüfung 17.11.2026) ---------- */
const PHOTO: LegendSpec = { from: 'none', note: 'Luftbild (Foto) – keine Legende.' };
/** Flurstücksdienste ohne GetLegendGraphic (ServiceException „OperationNotSupported“); Linienfarbe aus einem echten Kartenbild */
const PARCEL_LINES: LegendSpec = { from: 'catalog', classes: [{ color: '#000000', label: 'Flurstücksgrenze', shape: 'line' }], note: 'Der Dienst bietet keine Legende an.' };
/**
 * Lärmpegelklassen der UBA-Lärmkartierung (5-dB-Klassen in dB(A)); Farben aus dem Legendenbild des Dienstes abgelesen. Nur Ersatz –
 * im Regelfall kommt die Legende aus dem Dienst (108 × 108 px, dieselben Klassen).
 */
const NOISE_LDEN: LegendClass[] = [
  { color: '#e2f2bf', label: '55–59 dB(A)' },
  { color: '#f3c683', label: '60–64 dB(A)' },
  { color: '#cd463e', label: '65–69 dB(A)' },
  { color: '#75085c', label: '70–74 dB(A)' },
  { color: '#430a4a', label: '> 75 dB(A)' },
];
const NOISE_LNIGHT: LegendClass[] = [
  { color: '#b8d6d1', label: '50–54 dB(A)' },
  { color: '#e2f2bf', label: '55–59 dB(A)' },
  { color: '#f3c683', label: '60–64 dB(A)' },
  { color: '#cd463e', label: '65–69 dB(A)' },
  { color: '#75085c', label: '> 70 dB(A)' },
];
const noiseLegend = (title: string, classes: LegendClass[]): LegendSpec => ({ title, classes, note: 'Unter der kleinsten Klasse ist nichts kartiert.' });

/** Auflösung beschrifteter Ebenen (px je Geländemeter, siehe CatalogLayer.pxPerMeter) */
const LABELLED = 1.5;
/** Flurstücksnummern sind kleiner gesetzt als Bodenrichtwerte → etwas feiner */
const PARCEL = 2;

/** Zensusatlas 2022 als WMS (betrieben von IT.NRW, Daten bundesweit); 100-m-Gitterzellen, geprüft 18.11.2026 */
export const ZENSUS_WMS = 'https://www.wms.nrw.de/wms/zensusatlas';
/** Die 100-m-Ebenen zeichnen erst ab ≈ 1 : 2 600 (gemessen 18.11.2026, Mercator-Maßstab); mit Reserve */
const ZENSUS_MIN_SCALE = 4000;
/** [WMS-Layer, Katalog-Id, Name, Beschreibung] */
const ZENSUS: [string, string, string, string][] = [
  ['bevoelkerung_100m', 'de-zensus-einwohner', 'Einwohner je Hektar (Zensus 2022)', 'Einwohnerzahl je 100-m-Gitterzelle.'],
  ['durchschnittMiete_100m', 'de-zensus-miete', 'Nettokaltmiete (Zensus 2022)', 'Durchschnittliche Nettokaltmiete in €/m² je 100-m-Gitterzelle (Stichtag 15.05.2022).'],
  ['durchschnittsalter_100m', 'de-zensus-alter', 'Durchschnittsalter (Zensus 2022)', 'Durchschnittsalter der Bevölkerung je 100-m-Gitterzelle.'],
  ['anteilue65_100m', 'de-zensus-65plus', 'Anteil ab 65 Jahre (Zensus 2022)', 'Anteil der Bevölkerung ab 65 Jahren je 100-m-Gitterzelle.'],
  ['leerstandsquote_100m', 'de-zensus-leerstand', 'Leerstandsquote (Zensus 2022)', 'Anteil leer stehender Wohnungen je 100-m-Gitterzelle.'],
  ['eigentuemerquote_100m', 'de-zensus-eigentum', 'Eigentümerquote (Zensus 2022)', 'Anteil der von Eigentümern bewohnten Wohnungen je 100-m-Gitterzelle.'],
];

const UBA_LK = 'https://datahub.uba.de/server/services/VeLa/LK/MapServer/WMSServer';
const EBA_ISO = 'https://geoinformation.eisenbahn-bundesamt.de/wms/isophonen';

const DEFS: Def[] = [
  /* ---------- Grundlage ---------- */
  { id: 'de-topplus', name: 'Topografische Karte', source: 'BKG', group: 'base', region: 'DE', url: wmsPhoto('https://sgx.geodatenzentrum.de/wms_topplus_open', 'web'), description: 'TopPlusOpen: amtliche topografische Webkarte für ganz Deutschland, gut als ruhiger Hintergrund.', license: DL_BY, attribution: '© BKG (2026), dl-de/by-2-0', legend: { from: 'none', note: 'Topografische Grundkarte – die Zeichenerklärung des Dienstes ist für die Ansicht zu umfangreich (380 × 2580 px).' } },
  { id: 'sn-dop', name: 'Luftbild Sachsen (DOP 20 cm)', source: 'GeoSN', group: 'base', region: 'SN', url: wmsPhoto('https://geodienste.sachsen.de/wms_geosn_dop-rgb/guest', 'sn_dop_020'), description: 'Amtliche Digitale Orthophotos mit 20 cm Bodenauflösung.', license: DL_BY, attribution: '© GeoSN, dl-de/by-2-0', legend: PHOTO },
  { id: 'by-dop', name: 'Luftbild Bayern (DOP 20 cm)', source: 'LDBV Bayern', group: 'base', region: 'BY', url: wmsPhoto('https://geoservices.bayern.de/od/wms/dop/v1/dop20', 'by_dop20c', '1.1.1'), description: 'Amtliche Digitale Orthophotos mit 20 cm Bodenauflösung (Open Data).', license: CC_BY, attribution: '© Bayerische Vermessungsverwaltung, CC BY 4.0', legend: PHOTO },
  { id: 'be-dop', name: 'Luftbild Berlin (TrueDOP 2024)', source: 'GDI Berlin', group: 'base', region: 'BE', url: wmsPhoto('https://gdi.berlin.de/services/wms/truedop_2024', 'truedop_2024'), description: 'Echte Orthophotos (ohne Gebäudekippung) 2024, 20 cm.', license: DL_ZERO, attribution: 'Geoportal Berlin / TrueDOP 2024', stand: '2024', legend: PHOTO },
  { id: 'bb-dop', name: 'Luftbild Brandenburg (DOP 20 cm)', source: 'LGB Brandenburg', group: 'base', region: 'BB', url: wmsPhoto('https://isk.geobasis-bb.de/mapproxy/dop20c/service/wms', 'bebb_dop20c'), description: 'Amtliche Digitale Orthophotos Brandenburg/Berlin, 20 cm.', license: DL_BY, attribution: '© GeoBasis-DE/LGB, dl-de/by-2-0', legend: PHOTO },
  { id: 'nw-dop', name: 'Luftbild NRW (DOP)', source: 'Geobasis NRW', group: 'base', region: 'NW', url: wmsPhoto('https://www.wms.nrw.de/geobasis/wms_nw_dop', 'nw_dop_rgb'), description: 'Amtliche Digitale Orthophotos Nordrhein-Westfalen.', license: DL_ZERO, attribution: 'Geobasis NRW', legend: PHOTO },

  /* ---------- Kataster ---------- */
  { id: 'saxony-cadastral-parcels', name: 'Flurstücke Sachsen', source: 'GeoSN', group: 'cadastre', region: 'SN', url: wms('https://geodienste.sachsen.de/wms_geosn_flurstuecke/guest', 'Flurstueck'), description: 'Flurstücksgrenzen und -nummern aus ALKIS (nur in großem Maßstab sichtbar).', license: DL_BY, attribution: '© GeoSN, dl-de/by-2-0', legend: { labels: { Flurstueck: 'Flurstücksgrenze' }, classes: [{ color: '#343434', label: 'Flurstücksgrenze', shape: 'line' }] }, pxPerMeter: PARCEL },
  { id: 'by-flurstuecke', name: 'Flurstücke Bayern', source: 'LDBV Bayern', group: 'cadastre', region: 'BY', url: wms('https://geoservices.bayern.de/od/wms/alkis/v1/parzellarkarte', 'by_alkis_parzellarkarte_umr_schwarz'), description: 'ALKIS-Parzellarkarte: Flurstücksumringe (Open Data).', license: CC_BY, attribution: '© Bayerische Vermessungsverwaltung, CC BY 4.0', legend: PARCEL_LINES, pxPerMeter: PARCEL },
  { id: 'be-flurstuecke', name: 'Flurstücke Berlin', source: 'GDI Berlin', group: 'cadastre', region: 'BE', url: wms('https://gdi.berlin.de/services/wms/alkis_flurstuecke', 'flurstuecke'), description: 'Flurstücke aus ALKIS Berlin.', license: DL_ZERO, attribution: 'Geoportal Berlin / ALKIS', pxPerMeter: PARCEL },
  { id: 'bb-flurstuecke', name: 'Flurstücke Brandenburg', source: 'LGB Brandenburg', group: 'cadastre', region: 'BB', url: wms('https://isk.geobasis-bb.de/ows/alkis_wms', 'adv_alkis_flurstuecke'), description: 'Flurstücke aus ALKIS Brandenburg.', license: DL_BY, attribution: '© GeoBasis-DE/LGB, dl-de/by-2-0', legend: PARCEL_LINES, pxPerMeter: PARCEL },
  { id: 'st-flurstuecke', name: 'Flurstücke Sachsen-Anhalt', source: 'LVermGeo Sachsen-Anhalt', group: 'cadastre', region: 'ST', url: wms('https://www.geodatenportal.sachsen-anhalt.de/wss/service/ST_LVermGeo_ALKIS_WMS_AdV_konform_App/guest', 'adv_alkis_flurstuecke'), description: 'Flurstücke aus ALKIS Sachsen-Anhalt.', license: DL_BY, attribution: '© GeoBasis-DE/LVermGeo ST, dl-de/by-2-0', legend: PARCEL_LINES, pxPerMeter: PARCEL },
  { id: 'nw-flurstuecke', name: 'Flurstücke NRW', source: 'Geobasis NRW', group: 'cadastre', region: 'NW', url: wms('https://www.wms.nrw.de/geobasis/wms_nw_alkis', 'adv_alkis_flurstuecke'), description: 'Flurstücke aus ALKIS Nordrhein-Westfalen.', license: DL_ZERO, attribution: 'Geobasis NRW', legend: PARCEL_LINES, pxPerMeter: PARCEL },

  /* ---------- Planungsrecht ---------- */
  { id: 'be-bplan', name: 'Bebauungspläne Berlin', source: 'SenSBW Berlin', group: 'planning', region: 'BE', url: wms('https://gdi.berlin.de/services/wms/bplan', 'b_bp_fs,a_bp_iv'), description: 'Geltungsbereiche festgesetzter Bebauungspläne und solcher im Verfahren.', license: DL_ZERO, attribution: 'Geoportal Berlin / Bebauungspläne', pxPerMeter: LABELLED },
  { id: 'be-fnp', name: 'Flächennutzungsplan Berlin', source: 'SenSBW Berlin', group: 'planning', region: 'BE', url: wms('https://gdi.berlin.de/services/wms/fnp_ak', 'fnp_ak'), description: 'Flächennutzungsplan Berlin, aktuelle Arbeitskarte.', license: DL_ZERO, attribution: 'Geoportal Berlin / FNP' },
  { id: 'hh-bplan', name: 'Bebauungspläne Hamburg', source: 'LGV Hamburg', group: 'planning', region: 'HH', url: wms('https://geodienste.hamburg.de/HH_WMS_Bebauungsplaene', 'hh_hh_festgestellt,hh_lgv_imverfahren'), description: 'Festgestellte Bebauungspläne und Pläne im Verfahren.', license: DL_BY, attribution: 'Freie und Hansestadt Hamburg, LGV', pxPerMeter: LABELLED },
  { id: 'saxony-regional-planning-settlement', name: 'Regionalplan Sachsen (Siedlung, Grünzüge)', source: 'Regionale Planungsverbände Sachsen', group: 'planning', region: 'SN', url: wms('https://geodienste.sachsen.de/wms_rpv_siedlungsstruktur/guest', 'regionaler_gruenzug,gruenzaesur,siedlungsbeschraenkungsbereich,industrie_gewerbe_vrg'), description: 'Ziele der Regionalpläne: regionale Grünzüge, Grünzäsuren, Siedlungsbeschränkung, Vorranggebiete Industrie/Gewerbe.', license: DL_BY, attribution: 'Regionale Planungsverbände Sachsen', legend: { labels: { regionaler_gruenzug: 'Regionaler Grünzug', gruenzaesur: 'Grünzäsur', siedlungsbeschraenkungsbereich: 'Siedlungsbeschränkungsbereich', industrie_gewerbe_vrg: 'Vorranggebiet Industrie und Gewerbe' } } },

  /* ---------- Bodenwert ---------- */
  { id: 'sn-brw', name: 'Bodenrichtwerte Sachsen', source: 'Gutachterausschüsse Sachsen / GeoSN', group: 'value', region: 'SN', url: () => { const y = datasetYear('sn-brw'); return wms(`https://www.landesvermessung.sachsen.de/fp/httpproxy/svcdep/wms/boris_${y}`, `brw_bauland_${y},brw_massnahme_${y}`); }, description: 'Bodenrichtwertzonen und -werte für Bauland und Sanierungsgebiete (BORIS Sachsen).', license: DL_BY, attribution: '© Gutachterausschüsse Sachsen, GeoSN', stand: () => `01.01.${datasetYear('sn-brw')}`, pxPerMeter: LABELLED },
  { id: 'be-brw', name: 'Bodenrichtwerte Berlin', source: 'Gutachterausschuss Berlin', group: 'value', region: 'BE', url: () => { const y = datasetYear('be-brw'); return wms(`https://gdi.berlin.de/services/wms/brw${y}`, `brw${y}`); }, description: 'Bodenrichtwertzonen Berlin.', license: DL_ZERO, attribution: 'Geoportal Berlin / Bodenrichtwerte', stand: () => `01.01.${datasetYear('be-brw')}`, pxPerMeter: LABELLED },
  { id: 'nw-brw', name: 'Bodenrichtwerte NRW', source: 'Gutachterausschüsse NRW', group: 'value', region: 'NW', url: wms('https://www.wms.nrw.de/boris/wms_nw_brw', '14,15,17,18,20,21'), description: 'Bodenrichtwerte für Wohnbau (ein-/mehrgeschossig) und Gewerbe (BORIS-NRW).', license: DL_ZERO, attribution: 'Gutachterausschüsse NRW, BORIS-NRW', legend: { labels: { '14': 'Bodenrichtwertzone', '17': 'Bodenrichtwertzone', '20': 'Bodenrichtwertzone' }, note: 'Zahl in der Zone: Bodenrichtwert in €/m².' }, pxPerMeter: LABELLED },

  /* ---------- Bevölkerung (Zensus 2022, 100-m-Gitter; Dok. 56 §4) ---------- */
  ...ZENSUS.map(([layer, id, name, description]): Def => ({ id, name, source: 'Zensus 2022 (IT.NRW, Zensusatlas)', group: 'demography', region: 'DE', url: wms(ZENSUS_WMS, layer), description, license: DL_BY, attribution: '© Statistische Ämter des Bundes und der Länder, Zensus 2022', stand: '15.05.2022', minScale: ZENSUS_MIN_SCALE })),

  /* ---------- Umwelt & Risiko ---------- */
  { id: 'germany-road-noise-lden', name: 'Straßenlärm Lden', source: 'Umweltbundesamt', group: 'environment', region: 'DE', url: wms(UBA_LK, '27,30'), description: 'EU-Lärmkartierung: Straßenverkehr ganztags (Lden) an Hauptverkehrsstraßen und in Ballungsräumen.', license: DL_BY, attribution: '© Umweltbundesamt, Lärmkartierung', stand: '2022', legend: noiseLegend('Lärmpegelklasse Lden', NOISE_LDEN) },
  { id: 'germany-road-noise-night', name: 'Straßenlärm nachts (Lnight)', source: 'Umweltbundesamt', group: 'environment', region: 'DE', url: wms(UBA_LK, '26,29'), description: 'EU-Lärmkartierung: Straßenverkehr nachts (Lnight) an Hauptverkehrsstraßen und in Ballungsräumen.', license: DL_BY, attribution: '© Umweltbundesamt, Lärmkartierung', stand: '2022', legend: noiseLegend('Lärmpegelklasse Lnight', NOISE_LNIGHT) },
  // Schienenlärm direkt vom Eisenbahn-Bundesamt (22.11.2026, wie Hektar): Isophonen als Flächen, glatt in jeder Auflösung –
  // das UBA-Bild derselben Kartierung ist ein 10-m-Raster (Treppenstufen). Bestehende Projekte holen das Bild einmal neu.
  { id: 'germany-rail-noise-lden', name: 'Schienenlärm Lden', source: 'Eisenbahn-Bundesamt', group: 'environment', region: 'DE', url: wms(EBA_ISO, 'isophonen_kombiniert_lden'), description: 'EU-Lärmkartierung: Schienenverkehr ganztags (Lden) an Haupteisenbahnstrecken und in Ballungsräumen (Isophonen).', license: DL_BY, attribution: '© Eisenbahn-Bundesamt', stand: '2022', legend: noiseLegend('Lärmpegelklasse Lden', NOISE_LDEN), refreshBefore: '2026-11-22T13:30:00.000Z' },
  { id: 'germany-rail-noise-night', name: 'Schienenlärm nachts (Lnight)', source: 'Eisenbahn-Bundesamt', group: 'environment', region: 'DE', url: wms(EBA_ISO, 'isophonen_kombiniert_lnight'), description: 'EU-Lärmkartierung: Schienenverkehr nachts (Lnight) an Haupteisenbahnstrecken und in Ballungsräumen (Isophonen).', license: DL_BY, attribution: '© Eisenbahn-Bundesamt', stand: '2022', legend: noiseLegend('Lärmpegelklasse Lnight', NOISE_LNIGHT) },
  { id: 'germany-air-noise-lden', name: 'Fluglärm Lden', source: 'Umweltbundesamt', group: 'environment', region: 'DE', url: wms(UBA_LK, '13,16'), description: 'EU-Lärmkartierung: Flugverkehr (Lden) an Großflughäfen und in Ballungsräumen.', license: DL_BY, attribution: '© Umweltbundesamt, Lärmkartierung', stand: '2022', legend: noiseLegend('Lärmpegelklasse Lden', NOISE_LDEN) },
  { id: 'germany-industry-noise-lden', name: 'Industrie- und Hafenlärm Lden', source: 'Umweltbundesamt', group: 'environment', region: 'DE', url: wms(UBA_LK, '9'), description: 'EU-Lärmkartierung: Industrie und Häfen (Lden) in Ballungsräumen.', license: DL_BY, attribution: '© Umweltbundesamt, Lärmkartierung', stand: '2022', legend: noiseLegend('Lärmpegelklasse Lden', NOISE_LDEN) },
  { id: 'germany-flood-hazard-bfg', name: 'Hochwassergefahrenflächen', source: 'BfG', group: 'environment', region: 'DE', url: wms('https://geoportal.bafg.de/arcgis1/services/INSPIRE/NZ/MapServer/WMSServer', 'NZ.HazardArea'), description: 'Überflutungsflächen bei häufigem, 100-jährlichem und extremem Hochwasser (EU-Hochwasserrichtlinie), bundesweit zusammengeführt.', license: DL_BY, attribution: '© BfG / Länder' },
  { id: 'saxony-flood-zones', name: 'Überschwemmungsgebiete Sachsen', source: 'LfULG Sachsen', group: 'environment', region: 'SN', serviceType: 'WMTS', url: arcgis('https://luis.sachsen.de/arcgis/rest/services/wasser/ueg_uegef/MapServer/export', '0,1'), description: 'Festgesetzte und überschwemmungsgefährdete Gebiete (rechtlich bindend für die Bebaubarkeit).', license: DL_BY, attribution: '© LfULG Sachsen' },
  { id: 'by-ueg', name: 'Überschwemmungsgebiete Bayern', source: 'LfU Bayern', group: 'environment', region: 'BY', url: wms('https://www.lfu.bayern.de/gdi/wms/wasser/ueberschwemmungsgebiete', 'festsetzung,sicherung'), description: 'Festgesetzte und vorläufig gesicherte Überschwemmungsgebiete.', license: CC_BY, attribution: '© Bayerisches Landesamt für Umwelt' },
  { id: 'germany-heavy-rain-hazard', name: 'Starkregengefahr', source: 'BKG', group: 'environment', region: 'DE', url: wms('https://sgx.geodatenzentrum.de/wms_starkregen', 'tiefe_extrem'), description: 'Hinweiskarte Starkregen: Wassertiefen bei einem außergewöhnlichen Ereignis (nicht für alle Länder vorhanden).', license: DL_BY, attribution: '© BKG / Länder', legend: { from: 'catalog', title: 'Überflutungstiefe, außergewöhnliches Ereignis', classes: [{ color: '#ccecff', label: '10 bis < 30 cm' }, { color: '#99ccff', label: '30 bis < 50 cm' }, { color: '#6e99ff', label: '50 bis < 100 cm' }, { color: '#3d66ff', label: '100 bis < 200 cm' }, { color: '#0033cc', label: '200 bis < 400 cm' }, { color: '#08306b', label: '≥ 400 cm' }], note: 'Unter 10 cm ist nichts dargestellt. Die Legende des Dienstes wiederholt diese Klassen je Bundesland (296 × 2262 px).' } },
  { id: 'germany-radon-bfs', name: 'Radon', source: 'BfS', group: 'environment', region: 'DE', url: wms('https://www.imis.bfs.de/geoserver-public/opendata/wms', 'radonpotential'), description: 'Radonpotenzial; maßgeblich für Radonschutz im Neubau (Radonvorsorgegebiete).', license: DL_BY, attribution: '© Bundesamt für Strahlenschutz', legend: { title: 'Radonpotenzial' } },
  { id: 'saxony-seveso-sites', name: 'Störfallbetriebe Sachsen', source: 'LfULG Sachsen', group: 'environment', region: 'SN', serviceType: 'WMTS', url: arcgis('https://luis.sachsen.de/arcgis/rest/services/luft/betriebsbereiche_wms/MapServer/export', '0,1,2,3'), description: 'Betriebsbereiche nach Störfall-Verordnung (Seveso III) – angemessene Abstände beachten.', license: DL_BY, attribution: '© LfULG Sachsen' },

  /* ---------- Schutzgebiete & Denkmal ---------- */
  { id: 'germany-protected-areas', name: 'Naturschutzgebiete (NSG, FFH, Vogelschutz)', source: 'BfN', group: 'protection', region: 'DE', url: wms('https://geodienste.bfn.de/ogc/wms/schutzgebiet', 'Naturschutzgebiete,Nationalparke,Fauna_Flora_Habitat_Gebiete,Vogelschutzgebiete'), description: 'Naturschutzgebiete, Nationalparke, FFH- und Vogelschutzgebiete.', license: DL_BY, attribution: '© BfN / Länder' },
  { id: 'germany-water-protection-areas-bfg', name: 'Wasserschutzgebiete', source: 'BfG', group: 'protection', region: 'DE', url: wms('https://geoportal.bafg.de/arcgis3/services/WFD/WSG/MapServer/WMSServer', '1'), description: 'Trinkwasserschutzgebiete, bundesweit zusammengeführt.', license: DL_BY, attribution: '© BfG / Länder', legend: { labels: { '1': 'Wasserschutzgebiet' }, classes: [{ color: '#bcddf4', label: 'Wasserschutzgebiet' }] } },
  { id: 'by-denkmal', name: 'Denkmäler Bayern', source: 'BLfD', group: 'protection', region: 'BY', url: wms('https://geoservices.bayern.de/od/wms/gdi/v1/denkmal', 'einzeldenkmalO,bauensembleO,bodendenkmalO,landschaftsdenkmalO', '1.1.1'), description: 'Baudenkmäler, Ensembles, Bodendenkmäler und landschaftsprägende Denkmäler.', license: CC_BY, attribution: '© Bayerisches Landesamt für Denkmalpflege', pxPerMeter: LABELLED },
  { id: 'be-denkmal', name: 'Denkmalkarte Berlin', source: 'LDA Berlin', group: 'protection', region: 'BE', url: wms('https://gdi.berlin.de/services/wms/denkmale', 'a_baudenkmal,b_bodendenkmal,c_gartendenkmal,d_denkmalbereich_gesamtanlage,e_denkmalbereich_ensemble'), description: 'Bau-, Boden- und Gartendenkmäler sowie Denkmalbereiche.', license: DL_ZERO, attribution: 'Geoportal Berlin / Denkmalkarte', pxPerMeter: LABELLED },
];

/*
 * Landesdienste der Standortanalyse auch als Kartenebenen (22.11.2026, Nutzer: „mit den übrigen Themen ganz Deutschland abdecken“):
 * Bebauungspläne (bplanSources.ts) und Denkmäler (stateSources.ts) – dieselben Dienste, Lizenzen und Abdeckung, hier per GetMap.
 * Länder mit eigenem Katalogeintrag (Berlin, Hamburg, Bayern) bleiben beim bestehenden Eintrag.
 */
/** Hauptfarben der Dienste (aus Testbildern abgelesen, 22.11.2026); die genaue Zeichenerklärung liefert der Anbieter */
const GEN_LEGEND: Record<string, [string, string, 'line' | 'fill' | 'point' | 'hatch'][]> = {
  // Planebenen zu den Abruf-Anbietern: Hauptfarben aus Kartenbildern vom 23.11.2026 (1,5 km um den Testpunkt)
  's-bplan': [['#a8a8a8', 'Geltungsbereich', 'fill']],
  'r-bplan': [['#787878', 'Bebauungsplan', 'fill']],
  'hro-bplan': [['#c8c808', 'Rechtskraft', 'fill'], ['#7838a8', 'Entwurf', 'line'], ['#089808', 'Aufstellung', 'fill']],
  'da-bplan': [['#e81818', 'Geltungsbereich', 'line']],
  'bhv-bplan': [['#e81818', 'Bebauungsplan', 'line']],
  'fks-bplan': [['#f80808', 'Plan in Rechtskraft', 'line'], ['#f89808', 'Plan im Verfahren', 'line']],
  'hi-bplan': [['#080808', 'Geltungsbereich', 'line']],
  'd-bplan': [['#082868', 'Bebauungsplan', 'fill']],
  'by-bplan': [['#707078', 'Bebauungsplan', 'fill'], ['#f8f800', 'Umring', 'line']],
  'st-bplan': [['#606058', 'Geltungsbereich', 'line']],
  'hn-bplan': [['#000000', 'Geltungsbereich', 'line']],
  'hd-bplan': [['#000000', 'Geltungsbereich', 'line']],
  'wi-bplan': [['#002060', 'Bebauungsplan', 'fill']],
  'ks-bplan': [['#f88888', 'Bebauungsplan', 'fill']],
  'goe-bplan': [['#38a808', 'Bebauungsplan', 'line']],
  'ol-bplan': [['#78b8f8', 'Bebauungsplan', 'line']],
  'l-bplan': [['#38a808', 'Bebauungsplan', 'line']],
  'bs-bplan': [['#f83818', 'Bebauungsplan', 'line']],
  'de-bplan': [['#f80808', 'Bebauungsplan', 'fill']],
  'a-bplan': [['#f88808', 'Bebauungsplan', 'fill']],
  'dd-bplan': [['#cc0000', 'Bebauungsplan in Kraft', 'line'], ['#005186', 'Bebauungsplan im Verfahren', 'line']],
  'dd-vbplan': [['#cc0000', 'Vorhabenbezogener Bebauungsplan', 'line'], ['#005186', 'im Verfahren', 'line']],
  'sn-rapis-bplan': [['#343434', 'Geltungsbereich', 'line']],
  'bb-bplan': [['#92393f', 'Bebauungsplan (rechtswirksam)', 'fill']],
  'mv-bplan': [['#00f892', 'Geltungsbereich', 'fill']],
  'nw-bplan': [['#000000', 'Geltungsbereich', 'line']],
  'hb-bplan': [['#5b5e58', 'Planinhalt (Planzeichen nach XPlanung)', 'fill']],
  'hb-bplan-pre': [['#5b5e58', 'Planinhalt im Verfahren (XPlanung)', 'fill']],
  'sh-bplan': [['#000000', 'Planinhalt (XPlanung)', 'line']],
  'th-bplan': [['#000000', 'Geltungsbereich', 'line'], ['#d3aa2c', 'Planfläche', 'fill']],
  'denkmal-sn': [['#ff0000', 'Kulturdenkmal', 'fill'], ['#ffbee8', 'Denkmalbereich', 'fill']],
  'denkmal-st': [['#ff7f7f', 'Denkmal (Fläche)', 'fill'], ['#ff497f', 'Denkmal', 'point']],
  'denkmal-he': [['#000000', 'Kulturdenkmal', 'line'], ['#805a52', 'Gesamtanlage', 'fill']],
  'denkmal-hb': [['#000000', 'Kulturdenkmal', 'line'], ['#804047', 'Ensemble', 'fill']],
  'denkmal-rp': [['#ff0000', 'Einzeldenkmal', 'fill'], ['#fc7ca3', 'Denkmalzone', 'fill']],
  'denkmal-sl': [['#fe0d33', 'Baudenkmal', 'point']],
  'denkmal-sh': [['#ffcccc', 'Baudenkmal', 'fill'], ['#c5e0b4', 'Gründenkmal', 'fill']],
  'denkmal-th': [['#000000', 'Kulturdenkmal (Fläche)', 'line']],
  'denkmal-nw-koeln': [['#000000', 'Denkmal', 'line']],
  'de-uesg-bfg': [['#ff9999', 'Überschwemmungsgebiet (festgesetzt oder vorläufig gesichert)', 'hatch']],
  'be-uesg': [['#0f7fff', 'Festgesetztes Überschwemmungsgebiet', 'fill']],
  'hb-uesg': [['#131b1d', 'Überschwemmungsgebiet', 'line']],
  'bb-uesg': [['#0070ff', 'Festgesetztes Überschwemmungsgebiet', 'fill']],
  'hh-uesg': [['#004da8', 'Überschwemmungsgebiet', 'fill'], ['#00c5ff', 'Überschwemmungsgebiet (weitere Fläche)', 'fill']],
  'he-uesg': [['#0070ff', 'Überschwemmungsgebiet HQ100', 'fill'], ['#e600a9', 'Grenze', 'line']],
  'ni-uesg': [['#9cd1ff', 'Festgesetztes Überschwemmungsgebiet', 'fill'], ['#d2efff', 'Vorläufig gesichert', 'fill']],
  'nw-uesg': [['#0070ff', 'Überschwemmungsgebiet', 'fill']],
  'rp-uesg': [['#00699e', 'Gesetzlich festgesetztes Überschwemmungsgebiet', 'fill']],
  'sl-uesg': [['#ffaa00', 'Überschwemmungsgebiet', 'fill']],
  'th-uesg': [['#000000', 'Überschwemmungsgebiet', 'hatch']],
  'muc-bplan': [['#e60000', 'Umgriff Bebauungsplan', 'line']],
  'ffm-bplan': [['#443fe3', 'Bebauungsplan rechtsverbindlich', 'line'], ['#b3d4ff', 'Planfläche', 'fill']],
  'lm-bplan': [['#000000', 'Geltungsbereich', 'line']],
  'rtk-bplan': [['#000000', 'Geltungsbereich', 'line']],
  'k-bplan': [['#001422', 'Geltungsbereich', 'line']],
  'rp-bplan': [['#60fa00', 'Bebauungsplan (gemeldet)', 'fill']],
  'bw-denkmal': [['#ff0000', 'Kulturdenkmal', 'fill'], ['#5b99ff', 'Gesamtanlage', 'fill'], ['#a3ff34', 'Grünfläche/Garten', 'fill']],
  'hh-denkmal': [['#f57171', 'Baudenkmal', 'fill'], ['#fbc2c5', 'Ensemble', 'fill']],
  'nw-denkmal': [['#2d2091', 'Denkmal', 'fill'], ['#e0fcb6', 'Denkmalbereich', 'fill']],
  'hro-denkmal': [['#ac9ae8', 'Denkmalbereich', 'fill'], ['#473583', 'Baudenkmal', 'fill']],
  'vie-denkmal': [['#b60000', 'Baudenkmal', 'fill']],
};
const genLegend = (id: string): LegendSpec | undefined =>
  GEN_LEGEND[id] ? { from: 'catalog', classes: GEN_LEGEND[id]!.map(([color, label, shape]) => ({ color, label, shape })), note: 'Hauptfarben des Dienstes; die vollständige Zeichenerklärung liefert der Anbieter.' } : undefined;
const BPLAN_REGION: Record<string, StateCode> = { dd: 'SN', sn: 'SN', bb: 'BB', mv: 'MV', nw: 'NW', hb: 'HB', sh: 'SH', th: 'TH' };
const DEF_IDS = new Set(DEFS.map((d) => d.id));
for (const b of BPLAN_SOURCES) {
  const region = BPLAN_REGION[b.id.split('-')[0]!];
  if (!region || DEF_IDS.has(b.id)) continue;
  DEFS.push({
    id: b.id,
    name: b.name,
    source: b.attribution,
    group: 'planning',
    region,
    bounds: b.bounds,
    url: wms(b.base, b.layers.join(',')),
    description: `Geltungsbereiche von Bebauungsplänen${b.coverage === 'partial' ? ' (nicht jede Gemeinde liefert ihre Pläne an den Dienst)' : ''}.`,
    license: b.license,
    attribution: `© ${b.attribution}`,
    legend: genLegend(b.id),
    mapOnly: true,
  });
}
const MONUMENT_IN_CATALOG = new Set<StateCode>(['BY', 'BE']);
for (const m of MONUMENT_SERVICES) {
  // BLDAM Brandenburg: GetFeatureInfo ja, GetMap liefert leere Bilder (geprüft 22.11.2026)
  if (m.query.kind !== 'wms' || MONUMENT_IN_CATALOG.has(m.state) || DEF_IDS.has(m.id) || m.id === 'denkmal-bb') continue;
  DEFS.push({
    id: m.id,
    name: m.id === 'denkmal-nw-koeln' ? 'Denkmäler Köln' : `Denkmäler ${STATE_NAMES[m.state]}`,
    source: m.name.split(',')[0]!,
    group: 'protection',
    region: m.state,
    ...(m.id === 'denkmal-nw-koeln' ? { bounds: [6.77, 50.83, 7.17, 51.09] as [number, number, number, number] } : {}),
    url: m.query.crs === 'CRS:84' ? wms(m.query.base, m.query.layers).replace('crs=EPSG:3857&bbox={bbox-epsg-3857}', 'crs=CRS:84&bbox={bbox-crs84}') : wms(m.query.base, m.query.layers),
    description: `${m.name}${m.partial ? ' – nicht vollständig erfasst' : ''}.`,
    license: m.licence,
    attribution: m.attribution,
    legend: genLegend(m.id),
    mapOnly: true,
  });
}

/*
 * Weitere Länder- und Stadtdienste (Recherche 22.11.2026, jeder per GetMap in EPSG:3857 mit Inhalt geprüft; nur offene Lizenzen,
 * die gewerbliche Nutzung erlauben). Weggelassen: ÜSG Baden-Württemberg (Lizenz unklar), ÜSG Mecklenburg-Vorpommern (CC BY-SA),
 * ÜSG Schleswig-Holstein (ohne Lizenz, erst ab großem Ausschnitt), B-Pläne Osnabrück/Stuttgart und Denkmäler LK Rostock (Lizenz unklar).
 */
type Extra = Omit<Def, 'url' | 'description'> & { base: string; layers: string; description: string };
const EXTRA: Extra[] = [
  // Überschwemmungsgebiete
  { id: 'de-uesg-bfg', name: 'Überschwemmungsgebiete (bundesweit)', source: 'BfG / WasserBLIcK', group: 'environment', region: 'DE', base: 'https://geoportal.bafg.de/arcgis/services/INSPIRE/AM/MapServer/WMSServer', layers: 'AM.Floodplain', description: 'Festgesetzte und vorläufig gesicherte Überschwemmungsgebiete der Länder, bundesweit zusammengeführt (ohne Baden-Württemberg).', license: 'GeoNutzV', attribution: 'WasserBLIcK/BfG & zuständige Behörden der Länder' },
  { id: 'be-uesg', name: 'Überschwemmungsgebiete Berlin', source: 'SenMVKU Berlin', group: 'environment', region: 'BE', base: 'https://gdi.berlin.de/services/wms/ua_uesg', layers: 'c_ueberschwemmungsgebiete', description: 'Festgesetzte Überschwemmungsgebiete nach § 76 WHG (Umweltatlas).', license: DL_ZERO, attribution: 'Geoportal Berlin / Umweltatlas' },
  { id: 'bb-uesg', name: 'Überschwemmungsgebiete Brandenburg', source: 'LfU Brandenburg', group: 'environment', region: 'BB', base: 'https://maps.brandenburg.de/services/wms/uesg', layers: 'Festgesetzte_Ueberschwemmungsgebiete', description: 'Festgesetzte Überschwemmungsgebiete.', license: DL_BY, attribution: 'Daten des Landesamtes für Umwelt Brandenburg' },
  { id: 'hb-uesg', name: 'Überschwemmungsgebiete Bremen', source: 'SUKW Bremen', group: 'environment', region: 'HB', base: 'https://geodienste.bremen.de/wms_ueberschwemmungsgebiete', layers: 'ueberschwemmungsgebiete_im_land_bremen', description: 'Überschwemmungsgebiete im Land Bremen.', license: 'CC BY', attribution: 'Freie Hansestadt Bremen, Die Senatorin für Umwelt, Klima und Wissenschaft' },
  { id: 'hh-uesg', name: 'Überschwemmungsgebiete Hamburg', source: 'BUKEA Hamburg', group: 'environment', region: 'HH', base: 'https://geodienste.hamburg.de/HH_WMS_UESG', layers: 'ueberschwemmungsgebiete', description: 'Festgesetzte Überschwemmungsgebiete in Hamburg.', license: DL_BY, attribution: 'Freie und Hansestadt Hamburg, BUKEA' },
  { id: 'he-uesg', name: 'Überschwemmungsgebiete Hessen', source: 'HLNUG', group: 'environment', region: 'HE', base: 'https://geodienste-umwelt.hessen.de/arcgis/services/inspire/gebiete_naturbedingter_risiken/MapServer/WMSServer', layers: 'Ueberschwemmungsgebiete_HQ100_nach_HWG', description: 'Festgesetzte und vorläufig gesicherte Überschwemmungsgebiete (HQ100) nach Hessischem Wassergesetz.', license: 'CC BY 3.0 DE', attribution: '© HLNUG' },
  { id: 'ni-uesg', name: 'Überschwemmungsgebiete Niedersachsen', source: 'NLWKN', group: 'environment', region: 'NI', base: 'https://www.umweltkarten-niedersachsen.de/arcgis/services/HWSchutz_wms/MapServer/WMSServer', layers: 'Überschwemmungsgebiete_Verordnungsfläechen_Niedersachsen11182,vorläufig_gesicherte_Überschwemmungsgebiete_Niedersachsen45895', description: 'Per Verordnung festgesetzte und vorläufig gesicherte Überschwemmungsgebiete.', license: DL_BY, attribution: '© NLWKN' },
  { id: 'nw-uesg', name: 'Überschwemmungsgebiete NRW', source: 'LANUV NRW', group: 'environment', region: 'NW', base: 'https://www.wms.nrw.de/umwelt/uesg', layers: '5,6', description: 'Festgesetzte und vorläufig gesicherte Überschwemmungsgebiete.', license: DL_ZERO, attribution: 'LANUV NRW' },
  { id: 'rp-uesg', name: 'Überschwemmungsgebiete Rheinland-Pfalz', source: 'MKUEM / LfU RLP', group: 'environment', region: 'RP', base: 'https://geodienste-wasser.rlp-umwelt.de/maps/uesg/wms', layers: 'uesg_gesetzlich', description: 'Gesetzlich festgesetzte Überschwemmungsgebiete.', license: 'CC BY 4.0', attribution: 'MKUEM / LfU Rheinland-Pfalz' },
  { id: 'sl-uesg', name: 'Überschwemmungsgebiete Saarland', source: 'LUA Saarland', group: 'environment', region: 'SL', base: 'https://geoportal.saarland.de/arcgis/services/Internet/Wasser_Internet/MapServer/WMSServer', layers: 'Ueberschwemmungsgebiet', description: 'Festgesetzte Überschwemmungsgebiete (Neufestsetzungen ab 2018 im Landesdienst gesondert).', license: 'CC BY 4.0', attribution: 'GDI-Saarland / LUA' },
  { id: 'th-uesg', name: 'Überschwemmungsgebiete Thüringen', source: 'GDI-Th', group: 'environment', region: 'TH', base: 'https://www.geoproxy.geoportal-th.de/geoproxy/services/UESG', layers: 'uesg', description: 'Festgesetzte Überschwemmungsgebiete.', license: 'CC BY 4.0', attribution: '© GDI-Th' },
  // Bebauungspläne
  { id: 'muc-bplan', name: 'Bebauungspläne München', source: 'Landeshauptstadt München', group: 'planning', region: 'BY', bounds: [11.36, 48.06, 11.72, 48.25], base: 'https://geoportal.muenchen.de/geoserver/gsm_wfs/vagrund_baug_umgriff_opendata/ows', layers: 'vagrund_baug_umgriff_opendata', description: 'Umgriffe der Bebauungspläne.', license: DL_BY, attribution: 'Landeshauptstadt München' },
  { id: 'ffm-bplan', name: 'Bebauungspläne Frankfurt am Main', source: 'Stadtplanungsamt Frankfurt', group: 'planning', region: 'HE', bounds: [8.47, 50.01, 8.8, 50.23], base: 'https://planas.frankfurt.de/wms/bebauungsplaene_geltungsbereiche', layers: 'bplan_rv,bplan_iv', description: 'Geltungsbereiche rechtsverbindlicher Bebauungspläne und solcher im Verfahren.', license: DL_BY, attribution: 'Stadtplanungsamt Frankfurt am Main' },
  { id: 'lm-bplan', name: 'Bebauungspläne LK Limburg-Weilburg', source: 'LK Limburg-Weilburg', group: 'planning', region: 'HE', bounds: [7.98, 50.28, 8.45, 50.6], base: 'https://www.gdi-inspireumsetzer.de/ows/services/org.48.9eb0070a-2cbc-4fc5-a162-9b435248face_wms', layers: 'Bebauungsplaene', description: 'Geltungsbereiche von Bebauungsplänen im Landkreis.', license: DL_BY, attribution: 'Landkreis Limburg-Weilburg' },
  { id: 'rtk-bplan', name: 'Bebauungspläne Rheingau-Taunus-Kreis', source: 'Rheingau-Taunus-Kreis', group: 'planning', region: 'HE', bounds: [7.75, 49.96, 8.37, 50.35], base: 'https://www.gdi-inspireumsetzer.de/ows/services/org.45.bd7db733-0b0c-4eea-8e18-f68bc6e2ec43_wms', layers: 'Bebauungsplaene', description: 'Geltungsbereiche von Bebauungsplänen im Kreis.', license: DL_BY, attribution: 'Rheingau-Taunus-Kreis' },
  { id: 'k-bplan', name: 'Bebauungspläne Köln', source: 'Stadt Köln', group: 'planning', region: 'NW', bounds: [6.77, 50.83, 7.17, 51.09], base: 'https://geoportal.stadt-koeln.de/wss/service/bplan_bauportal_wms/guest', layers: 'geltungsbereiche', description: 'Geltungsbereiche der Kölner Bebauungspläne.', license: DL_ZERO, attribution: 'Stadt Köln' },
  { id: 'rp-bplan', name: 'Bebauungspläne Rheinland-Pfalz', source: 'GeoPortal.rlp', group: 'planning', region: 'RP', base: 'https://www.geoportal.rlp.de/cgi-bin/mapserv?map=/data/mapbender/tools/wms_extent/metadata_bplan.map', layers: 'bplan_polygon', description: 'Geltungsbereiche gemeldeter Bebauungspläne (nicht alle Kommunen, z. B. Mainz und Trier fehlen).', license: DL_BY, attribution: 'GeoPortal.rlp' },
  // Planebenen zu den Abruf-Anbietern (bplanFetch.ts), damit der Steckbrief per Klick auch dort geht (Dok. 75 §23); je Dienst
  // am 23.11.2026 ein Kartenbild am Testpunkt abgerufen
  { id: 's-bplan', name: 'Bebauungspläne Stuttgart', source: 'Landeshauptstadt Stuttgart', group: 'planning', region: 'BW', bounds: [9.03, 48.69, 9.32, 48.87], base: 'https://geoserver.stuttgart.de/geoserver/GEOLINE_FLEX/A61_BPLAN_EPSG25832/wms', layers: 'A61_BPLAN_EPSG25832', description: 'Geltungsbereiche der Stuttgarter Bebauungspläne (oft mehrere übereinander).', license: 'Vorbehalt der Stadt für gewerbliche Nutzung', attribution: 'Landeshauptstadt Stuttgart, Stadtmessungsamt' },
  { id: 'r-bplan', name: 'Bebauungspläne Regensburg', source: 'Stadt Regensburg', group: 'planning', region: 'BY', bounds: [12.0, 48.96, 12.2, 49.08], base: 'https://mapservice.regensburg.de/cgi-bin/mapserv?map=/data/ows/maps/bebauungsplaene.map', layers: 'bebauungsplaene_inkraftgetreten,bebauungsplan_oeffentlichkeitsbeteiligung,bebauungsplan_fruehzeitige_oeffentlichkeitsbeteiligung', description: 'Bebauungspläne in Kraft und in der Beteiligung.', license: 'Vorbehalt der Stadt für gewerbliche Nutzung', attribution: 'Stadt Regensburg' },
  { id: 'hro-bplan', name: 'Bebauungspläne Rostock', source: 'Hanse- und Universitätsstadt Rostock', group: 'planning', region: 'MV', bounds: [11.99, 54.05, 12.3, 54.25], base: 'https://geo.sv.rostock.de/geodienste/bplaene/wms', layers: 'hro.bplaene.bplaene_rechtskraft_geltungsbereiche,hro.bplaene.bplaene_entwurf_geltungsbereiche,hro.bplaene.bplaene_aufstellung_geltungsbereiche', description: 'Geltungsbereiche: Rechtskraft, Entwurf und Aufstellung.', license: 'CC0 1.0', attribution: 'Hanse- und Universitätsstadt Rostock' },
  { id: 'da-bplan', name: 'Bebauungspläne Darmstadt', source: 'Wissenschaftsstadt Darmstadt', group: 'planning', region: 'HE', bounds: [8.55, 49.79, 8.75, 49.96], base: 'https://geowebdienste.darmstadt.de/geoserver/DA-Planen/wms', layers: 'v_bebauungsplaene_25832_poly', description: 'Geltungsbereiche der Darmstädter Bebauungspläne.', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Wissenschaftsstadt Darmstadt' },
  { id: 'bhv-bplan', name: 'Bebauungspläne Bremerhaven', source: 'Stadt Bremerhaven', group: 'planning', region: 'HB', bounds: [8.48, 53.46, 8.67, 53.61], base: 'https://geoportal.bremerhaven.de/frei/ows/pg/projects/basisinformationen', layers: 'Bebauungsplan', description: 'Geltungsbereiche der Bremerhavener Bebauungspläne.', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Stadt Bremerhaven' },
  { id: 'fks-bplan', name: 'Bebauungspläne Falkensee', source: 'Stadt Falkensee', group: 'planning', region: 'BB', bounds: [12.99, 52.52, 13.17, 52.62], base: 'https://www.geoportal-falkensee.de/isk/falk_xp_uebersicht', layers: 'xp_uebersicht,xp_uebersicht_verfahren', description: 'Pläne in Rechtskraft und im Verfahren.', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Stadt Falkensee' },
  { id: 'hi-bplan', name: 'Bebauungspläne Hildesheim', source: 'Stadt Hildesheim', group: 'planning', region: 'NI', bounds: [9.85, 52.09, 10.05, 52.2], base: 'https://services.gdi.stadt-hildesheim.de/ows/services/org.2.75925358-79cc-4fa7-81de-bc9f0adcda9f_wms', layers: 'LU.SpatialPlan', description: 'Geltungsbereiche der Hildesheimer Bauleitpläne.', license: DL_BY, attribution: 'Stadt Hildesheim' },
  { id: 'd-bplan', name: 'Bebauungspläne Düsseldorf', source: 'Landeshauptstadt Düsseldorf', group: 'planning', region: 'NW', bounds: [6.68, 51.12, 6.95, 51.36], base: 'https://geodata.o-sp.de/service/duesseldorf.cgi', layers: 'bebauungsplaene', description: 'Geltungsbereiche der Düsseldorfer Bebauungspläne.', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Landeshauptstadt Düsseldorf', opacity: 0.5 },
  // Dok. 75 §26: Länder und Städte mit Kartendienst und direktem Abruf
  { id: 'by-bplan', name: 'Bebauungspläne Bayern', source: 'Bauleitpläne Bayern', group: 'planning', region: 'BY', bounds: [8.97, 47.27, 13.84, 50.57], base: 'https://gdiserv.bayern.de/bauleitplanung/wms', layers: 'bplan_rechtskraft,bplan_im_verfahren', description: 'Umringe der Bebauungspläne teilnehmender Gemeinden (in Kraft und im Verfahren).', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Bauleitpläne Bayern', opacity: 0.45 },
  { id: 'st-bplan', name: 'Bebauungspläne Sachsen-Anhalt', source: 'Land Sachsen-Anhalt', group: 'planning', region: 'ST', bounds: [10.56, 50.93, 13.19, 53.05], base: 'https://xplan2.geodatenportal.sachsen-anhalt.de/xplan-wms/services/wms', layers: 'bp_plan', description: 'Bebauungspläne im landesweiten XPlanung-Dienst (im Aufbau).', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Land Sachsen-Anhalt und Gemeinden' },
  { id: 'wi-bplan', name: 'Bebauungspläne Wiesbaden', source: 'Landeshauptstadt Wiesbaden', group: 'planning', region: 'HE', bounds: [8.11, 49.99, 8.39, 50.16], base: 'https://geodata.o-sp.de/service/wiesbaden.cgi', layers: 'bebauungsplaene', description: 'Geltungsbereiche der Wiesbadener Bebauungspläne.', license: DL_BY, attribution: 'Landeshauptstadt Wiesbaden, Stadtplanungsamt', opacity: 0.5 },
  // Denkmäler
  { id: 'bw-denkmal', name: 'Denkmäler Baden-Württemberg', source: 'LAD im RP Stuttgart', group: 'protection', region: 'BW', base: 'https://owsproxy.lgl-bw.de/owsproxy/ows/WMS_LAD_Kulturdenkmale_Bau_Kunstdenkmalpflege', layers: 'v_bau_kunstdenkmalpflege_gesamtanlagen,v_bau_kunstdenkmalpflege_kulturdenkmale', description: 'Kulturdenkmale und Gesamtanlagen der Bau- und Kunstdenkmalpflege.', license: DL_BY, attribution: 'Landesamt für Denkmalpflege im RP Stuttgart' },
  { id: 'hh-denkmal', name: 'Denkmäler Hamburg', source: 'Denkmalschutzamt Hamburg', group: 'protection', region: 'HH', base: 'https://geodienste.hamburg.de/HH_WMS_Denkmalschutz', layers: 'kd_gebaeude,kd_ensembles,kd_flaechen_gartendenkmale,kd_flaechen_aussenanlagen,kd_denkmalobjekte_symbolhaft', description: 'Baudenkmäler, Ensembles, Garten- und Außenanlagen.', license: DL_BY, attribution: 'Freie und Hansestadt Hamburg, Denkmalschutzamt' },
  { id: 'nw-denkmal', name: 'Denkmäler NRW', source: 'Denkmal.NRW', group: 'protection', region: 'NW', base: 'https://www.wms.nrw.de/wms/denkmal', layers: '0,1,2', description: 'Denkmäler aus Denkmal.NRW – nicht alle Städte melden (Köln über eigenen Dienst).', license: DL_ZERO, attribution: 'Denkmal.NRW' },
  { id: 'hro-denkmal', name: 'Denkmäler Rostock', source: 'Hanse- und Universitätsstadt Rostock', group: 'protection', region: 'MV', bounds: [11.99, 54.04, 12.3, 54.25], base: 'https://geo.sv.rostock.de/geodienste/baudenkmale_denkmalbereiche/wms', layers: 'hro.baudenkmale_denkmalbereiche', description: 'Baudenkmale und Denkmalbereiche im Stadtgebiet.', license: 'CC0', attribution: 'Hanse- und Universitätsstadt Rostock' },
  { id: 'vie-denkmal', name: 'Denkmäler Kreis Viersen', source: 'Kreis Viersen (KRZN)', group: 'protection', region: 'NW', bounds: [6.08, 51.14, 6.53, 51.43], base: 'https://geoservices.krzn.de/security-proxy/services/wms_kvie_denkmal', layers: 'A_Baudenkmal_Denkmalliste,D_Denkmalbereich_Denkmalliste', description: 'Baudenkmäler und Denkmalbereiche laut Denkmalliste.', license: DL_ZERO, attribution: 'Kreis Viersen' },
];
for (const e of EXTRA) {
  if (DEF_IDS.has(e.id)) continue;
  const { base, layers, ...rest } = e;
  DEFS.push({ ...rest, url: wms(base, layers), legend: genLegend(e.id), mapOnly: true });
}
// ArcGIS-Kartendienste der Abruf-Anbieter (Dok. 75 §23)
const AGS_BPLAN: Def[] = [
  { id: 'ks-bplan', name: 'Bebauungspläne Kassel', source: 'Stadt Kassel', group: 'planning', region: 'HE', bounds: [9.35, 51.26, 9.58, 51.37], serviceType: 'WMTS', url: arcgis('https://geoportal.kassel.de/arcgis/rest/services/Service_Daten/B_Plan/MapServer/export', '3'), description: 'Geltungsbereiche rechtsverbindlicher Bebauungspläne.', license: DL_BY, attribution: 'Stadt Kassel', mapOnly: true },
  { id: 'goe-bplan', name: 'Bebauungspläne Göttingen', source: 'Stadt Göttingen', group: 'planning', region: 'NI', bounds: [9.8, 51.48, 10.06, 51.6], serviceType: 'WMTS', url: arcgis('https://geoportal.goettingen.de/arcgis/rest/services/Inspire/Inspire_Internet/MapServer/export', '0'), description: 'Geltungsbereiche der Göttinger Bebauungspläne.', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Stadt Göttingen', mapOnly: true },
  { id: 'ol-bplan', name: 'Bebauungspläne Oldenburg', source: 'Stadt Oldenburg', group: 'planning', region: 'NI', bounds: [8.13, 53.08, 8.32, 53.21], serviceType: 'WMTS', url: arcgis('https://gis4ol.oldenburg.de/portal/sharing/servers/b0a09ae4c16f48e09d380fb5208427b3/rest/services/FD400/FD400_Bebauungsplanauskunft/MapServer/export', '12'), description: 'Geltungsbereiche der Oldenburger Bebauungspläne.', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Stadt Oldenburg', mapOnly: true },
  { id: 'l-bplan', name: 'Bebauungspläne Leipzig', source: 'Stadt Leipzig', group: 'planning', region: 'SN', bounds: [12.23, 51.23, 12.55, 51.45], serviceType: 'WMTS', url: arcgis('https://geo.leipzig.de/ags2/rest/services/Anwendungsfaelle/bebauungsplaene_extern/MapServer/export', '1,2'), description: 'Bebauungspläne rechtskräftig und im Verfahren.', license: 'Vorbehalt der Stadt für gewerbliche Nutzung', attribution: 'Stadt Leipzig', mapOnly: true },
  { id: 'bs-bplan', name: 'Bebauungspläne Braunschweig', source: 'Stadt Braunschweig', group: 'planning', region: 'NI', bounds: [10.41, 52.18, 10.66, 52.37], serviceType: 'WMTS', url: arcgis('https://geoportal.braunschweig.de/arcgis/rest/services/BPlanKat_Net_WMS/MapServer/export', '0'), description: 'Gültige Bebauungspläne.', license: 'Vorbehalt der Stadt für gewerbliche Nutzung', attribution: 'Stadt Braunschweig', mapOnly: true },
  { id: 'de-bplan', name: 'Bebauungspläne Dessau-Roßlau', source: 'Stadt Dessau-Roßlau', group: 'planning', region: 'ST', bounds: [12.1, 51.75, 12.4, 51.93], serviceType: 'WMTS', url: arcgis('https://geoportal.dessau-rosslau.de/arcgis/rest/services/Geoportal/Geoportal_Staedtebau/MapServer/export', '4'), description: 'Geltungsbereiche der Bebauungspläne.', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Stadt Dessau-Roßlau', mapOnly: true },
  { id: 'a-bplan', name: 'Bebauungspläne Augsburg', source: 'Stadt Augsburg', group: 'planning', region: 'BY', bounds: [10.76, 48.26, 10.96, 48.46], serviceType: 'WMTS', url: arcgis('https://geodaten.augsburg.de/server/rest/services/Geoportal_Projekte/Planen_Bauen/MapServer/export', '77'), description: 'Geltungsbereiche rechtsverbindlicher Bebauungspläne.', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Stadt Augsburg', mapOnly: true },
];
for (const d of AGS_BPLAN) if (!DEF_IDS.has(d.id)) DEFS.push({ ...d, legend: genLegend(d.id) });
// Städte beim Dienstleister komm.one (XPlanung)
for (const c of KOMMONE) DEFS.push({ id: `${c.id}-bplan`, name: `Bebauungspläne ${c.name}`, source: `Stadt ${c.name}`, group: 'planning', region: 'BW', bounds: [...c.bounds], url: wms(`https://geodienste.komm.one/ows/services/${c.service}_wms`, 'bp_plan'), description: 'Geltungsbereiche der Bebauungspläne.', license: 'ohne Lizenzangabe des Dienstes', attribution: `Stadt ${c.name}`, legend: genLegend(`${c.id}-bplan`), mapOnly: true });
// Hessen: je Kreis- oder Stadtdienst „Kommunale Boden- und Raumplanung“ eine Ebene (Limburg-Weilburg und Rheingau-Taunus stehen oben)
const HE_HAVE = new Set(DEFS.map((d) => (typeof d.url === 'string' ? /services\/(org\.[\w.-]+)_wms/.exec(d.url)?.[1] : undefined)).filter(Boolean));
for (const h of HE_SERVICES) {
  if (HE_HAVE.has(h.id)) continue;
  DEFS.push({ id: `he-${h.id.split('.')[1]}-bplan`, name: `Bebauungspläne ${h.name}`, source: h.name, group: 'planning', region: 'HE', bounds: h.bounds, url: wms(`https://www.gdi-inspireumsetzer.de/ows/services/${h.id}_wms`, 'Bebauungsplaene'), description: 'Geltungsbereiche von Bebauungsplänen.', license: DL_BY, attribution: h.name, legend: { from: 'catalog', classes: [{ color: '#080808', label: 'Geltungsbereich', shape: 'line' }], note: 'Hauptfarbe des Dienstes; die vollständige Zeichenerklärung liefert der Anbieter.' }, mapOnly: true });
}

/*
 * Vektordienste (WFS, wfsLayer.ts): der Server zeichnet die Objekte selbst in PLOTRA-Farben. Je Thema eine Farbe:
 * Planung Violett 500 (Linie), Denkmäler Rot (Fläche), Überschwemmungsgebiete Blau (Schraffur).
 */
const WFS_STYLE = {
  planning: { line: '#744dbe', fill: '#744dbe', fillOpacity: 0.12, lineM: 0.8 },
  protection: { line: '#b3261e', fill: '#e8635a', fillOpacity: 0.35, lineM: 0.5 },
  flood: { line: '#2b6cb0', fill: '#3b82c4', hatch: true, lineM: 0.4 },
} as const;
type WfsExtra = Omit<Def, 'url' | 'legend' | 'mapOnly' | 'wfs'> & { wfs: Omit<WfsSpec, 'style'>; theme: keyof typeof WFS_STYLE; label: string };
const WFS_EXTRA: WfsExtra[] = [
  { id: 'fr-bplan', name: 'Bebauungspläne Freiburg', source: 'Stadt Freiburg im Breisgau', group: 'planning', region: 'BW', bounds: [7.66, 47.9, 7.93, 48.07], theme: 'planning', label: 'Bebauungsplan in Kraft', description: 'Geltungsbereiche rechtskräftiger Bebauungspläne (Vektordaten).', license: DL_BY, attribution: 'Stadt Freiburg im Breisgau', wfs: { base: 'https://geoportal.freiburg.de/wfs/stpla_bplan/wfs_mapfile/geltungsbereiche', typeNames: 'ms:geltungsbereiche', version: '2.0.0', crs: 'EPSG:25832', outputFormat: 'application/json; subtype=geojson; charset=utf-8' } },
  { id: 'fr-bplan-verf', name: 'Bebauungspläne Freiburg (im Verfahren)', source: 'Stadt Freiburg im Breisgau', group: 'planning', region: 'BW', bounds: [7.66, 47.9, 7.93, 48.07], theme: 'planning', label: 'Bebauungsplan im Verfahren', description: 'Geltungsbereiche von Bebauungsplänen im Verfahren (Vektordaten).', license: DL_BY, attribution: 'Stadt Freiburg im Breisgau', wfs: { base: 'https://geoportal.freiburg.de/wfs/stpla_bplan_verf/stpla_bplan_verf', typeNames: 'ms:bplan_verf', version: '2.0.0', crs: 'EPSG:25832', outputFormat: 'application/json; subtype=geojson; charset=utf-8' } },
  { id: 'nue-bplan', name: 'Bebauungspläne Nürnberg', source: 'Stadt Nürnberg', group: 'planning', region: 'BY', bounds: [10.99, 49.33, 11.21, 49.54], theme: 'planning', label: 'Bebauungsplan (in Kraft / im Verfahren)', description: 'Bebauungspläne in Kraft und im Verfahren (Vektordaten).', license: 'CC BY 4.0', attribution: '© Stadt Nürnberg', wfs: { base: 'https://geoportal.nuernberg.de/server/services/Fachdaten/BISS_MP_F_V/MapServer/WFSServer', typeNames: 'BISS_MP_F_V:Bebauungsplaene_in_Kraft,BISS_MP_F_V:Bebauungsplaene_im_Verfahren', version: '2.0.0', crs: 'EPSG:25832', outputFormat: 'GEOJSON' } },
  { id: 'lkr-r-bplan', name: 'Bebauungspläne LK Regensburg', source: 'Landkreis Regensburg', group: 'planning', region: 'BY', bounds: [11.78, 48.82, 12.42, 49.24], theme: 'planning', label: 'Bebauungsplan (wirksam)', description: 'Geltungsbereiche wirksamer Bebauungspläne im Landkreis (Vektordaten).', license: 'CC0', attribution: 'Landkreis Regensburg', wfs: { base: 'https://geoportal.landkreis-regensburg.de/arcgis/services/www/bauleitplanung/MapServer/WFSServer', typeNames: 'lkr_bauleitplanung:Bebauungsplaene_mit_Wirksamkeit_-_Geltungsbereiche', version: '2.0.0', crs: 'EPSG:25832', outputFormat: 'GEOJSON' } },
  { id: 'lk-fd-bplan', name: 'Bebauungspläne LK Fulda', source: 'Landkreis Fulda', group: 'planning', region: 'HE', bounds: [9.43, 50.34, 10.08, 50.81], theme: 'planning', label: 'Bebauungsplan', description: 'Bebauungspläne im Landkreis Fulda (Vektordaten).', license: 'CC0', attribution: 'Landkreis Fulda', wfs: { base: 'https://gmsck09.kc-systemhaus.de/geoserver/BPLKFD/wfs', typeNames: 'BPLKFD:BP_LKFD', version: '2.0.0', crs: 'EPSG:25832', outputFormat: 'application/json' } },
  { id: 'os-bplan', name: 'Bebauungspläne Osnabrück', source: 'Stadt Osnabrück', group: 'planning', region: 'NI', bounds: [7.95, 52.21, 8.13, 52.33], theme: 'planning', label: 'Bebauungsplan', description: 'Übersicht der Bebauungspläne (Vektordaten).', license: DL_BY, attribution: 'Stadt Osnabrück', wfs: { base: 'https://geo.osnabrueck.de/arcgis/services/Bebauungsplaene/MapServer/WFSServer', typeNames: 'Bebauungsplaene:B_Plan_Uebersicht', version: '2.0.0', crs: 'EPSG:25832', outputFormat: 'GEOJSON' } },
  // Abruf-Anbieter ohne Kartenbild: Datendienste, selbst gezeichnet (Dok. 75 §25)
  { id: 'c-bplan', name: 'Bebauungspläne Chemnitz', source: 'Stadt Chemnitz', group: 'planning', region: 'SN', bounds: [12.77, 50.74, 13.06, 50.92], theme: 'planning', label: 'Bebauungsplan', description: 'Geltungsbereiche der Bebauungspläne (Vektordaten).', license: DL_BY, attribution: 'Stadt Chemnitz', wfs: { base: 'https://services6.arcgis.com/jiszdsDupTUO3fSM/arcgis/rest/services/Bebauungsplaene/FeatureServer/0', typeNames: '', version: '2.0.0', crs: 'EPSG:4326', arcgis: true } },
  { id: 'sz-bplan', name: 'Bebauungspläne Salzgitter', source: 'Stadt Salzgitter', group: 'planning', region: 'NI', bounds: [10.2, 52.0, 10.5, 52.22], theme: 'planning', label: 'Bebauungsplan', description: 'Geltungsbereiche der Bebauungspläne (Vektordaten).', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Stadt Salzgitter', wfs: { base: 'https://services7.arcgis.com/trmg2NhJbLzZxYMC/arcgis/rest/services/BPlan_Bereiche/FeatureServer/0', typeNames: '', version: '2.0.0', crs: 'EPSG:4326', arcgis: true } },
  { id: 'p-bplan', name: 'Bebauungspläne Potsdam', source: 'Landeshauptstadt Potsdam', group: 'planning', region: 'BB', bounds: [12.88, 52.34, 13.17, 52.52], theme: 'planning', label: 'Bebauungsplan in Kraft', description: 'Geltungsbereiche der Bebauungspläne (Vektordaten).', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Landeshauptstadt Potsdam', wfs: { base: 'https://services-eu1.arcgis.com/J2gm83t5cQNxVGkH/arcgis/rest/services/Rechtsgueltige_Bebauungsplaene_Potsdam/FeatureServer/0', typeNames: '', version: '2.0.0', crs: 'EPSG:4326', arcgis: true } },
  { id: 'ka-bplan', name: 'Bebauungspläne Karlsruhe', source: 'Stadt Karlsruhe', group: 'planning', region: 'BW', bounds: [8.27, 48.94, 8.55, 49.1], theme: 'planning', label: 'Bebauungsplan', description: 'Geltungsbereiche der Bebauungspläne (Vektordaten).', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Stadt Karlsruhe', wfs: { base: 'https://geoportal.karlsruhe.de/ags04/rest/services/Hosted/Bebauungsplan/FeatureServer/0', typeNames: '', version: '2.0.0', crs: 'EPSG:4326', arcgis: true } },
  { id: 'tr-bplan', name: 'Bebauungspläne Trier', source: 'Stadt Trier', group: 'planning', region: 'RP', bounds: [6.55, 49.68, 6.75, 49.86], theme: 'planning', label: 'Bebauungsplan', description: 'Geltungsbereiche der Bebauungspläne (Vektordaten).', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Stadt Trier', wfs: { base: 'https://geoportal.trier.de/trier/mod_ogc/wfs_getmap.php?mapfile=b_plan_poly', typeNames: 'ms:b_plan_poly', version: '1.1.0', crs: 'EPSG:25832', outputFormat: '' } },
  { id: 'pf-bplan', name: 'Bebauungspläne Pforzheim', source: 'Stadt Pforzheim', group: 'planning', region: 'BW', bounds: [8.6, 48.84, 8.8, 48.94], theme: 'planning', label: 'Bebauungsplan', description: 'Geltungsbereiche der Bebauungspläne (Vektordaten).', license: 'ohne Lizenzangabe des Dienstes', attribution: 'Stadt Pforzheim', wfs: { base: 'https://services-eu1.arcgis.com/HqGXuqnJjW8wYYe3/arcgis/rest/services/INSPIRE_PF/FeatureServer/0', typeNames: '', version: '2.0.0', crs: 'EPSG:4326', arcgis: true } },
  // Saarland: der Landesdienst kennt nur UTM – das Bild wird umgerechnet; von weitem Umringe, aus der Nähe die Planzeichnungen selbst
  { id: 'sl-bplan', name: 'Bebauungspläne Saarland', source: 'LVGL Saarland', group: 'planning', region: 'SL', bounds: [6.35, 49.11, 7.41, 49.64], theme: 'planning', label: 'Bebauungsplan', description: 'Bebauungspläne und Umringe saarlandweit (Kartenbild des Landes).', license: 'ohne Lizenzangabe des Dienstes', attribution: 'LVGL Saarland', wfs: { base: 'https://geoportal.saarland.de/geofachdaten/mapserv?map=/data/mapfiles/geofachdaten/Internet/bplan/gesamt/gesamt_raster.map', typeNames: '', version: '1.1.0', crs: 'EPSG:25832', raster: { layers: 'BPLAENE_GESAMT_RASTER' } } },
];
for (const e of WFS_EXTRA) {
  if (DEF_IDS.has(e.id)) continue;
  const { wfs: w, theme, label, ...rest } = e;
  const style = WFS_STYLE[theme];
  const sep = w.base.includes('?') ? '&' : '?';
  DEFS.push({
    ...rest,
    url: w.arcgis ? `${w.base}?f=json` : `${w.base}${sep}service=${w.raster ? 'WMS' : 'WFS'}&request=GetCapabilities`,
    wfs: { ...w, style },
    legend: w.raster
      ? { from: 'catalog', classes: [{ color: '#1c1c8c', label: 'Geltungsbereich', shape: 'line' }], note: 'Kartenbild des Dienstes: von weitem die Umringe, aus der Nähe die Planzeichnungen; die Zeichenerklärung steht auf dem jeweiligen Plan.' }
      : { from: 'catalog', classes: [{ color: style.fill, label, shape: 'hatch' in style && style.hatch ? 'hatch' : 'fill' }, { color: style.line, label: 'Umriss', shape: 'line' }], note: 'Vom Dienst als Vektordaten geholt und in PLOTRA-Farben gezeichnet.' },
    mapOnly: true,
  });
}

/** Upstreams hinter dem alten WMS-Proxy (/proxy/mapbox-layer/<layerId>/…) – nur noch für gespeicherte Alt-URLs. */
export const PROXY_UPSTREAMS: Record<string, string> = {
  'germany-protected-areas': 'https://geodienste.bfn.de',
  'germany-radon-bfs': 'https://www.imis.bfs.de',
};

export function layerCatalog(cfg: AppConfig): CatalogLayer[] {
  const list: CatalogLayer[] = DEFS.map((d) => {
    const url = typeof d.url === 'function' ? d.url() : d.url;
    const stand = typeof d.stand === 'function' ? d.stand() : d.stand;
    // Legende als Vektordaten (layerLegendClasses.ts, Dok. 56 §2) vor der Angabe im Eintrag
    // Grundkarten bleiben ohne Legende (die Zeichenerklärung der TopPlus wäre für die Ansicht zu umfangreich)
    const legend = LEGEND_CLASSES[d.id] && d.legend?.from !== 'none' ? { from: 'catalog' as const, ...LEGEND_CLASSES[d.id] } : d.legend;
    return {
    serviceUrl: url,
    layerId: d.id,
    layerName: d.name,
    layerType: 'WMS',
    layerDataSource: d.source,
    maxBounds: d.bounds ?? BOUNDS[d.region],
    isLive: false,
    serviceType: d.serviceType ?? 'WMS',
    metadata: {
      description: d.description,
      group: d.group,
      category: d.group,
      region: d.region,
      regionName: REGION_NAME[d.region],
      attribution: d.attribution ?? `© ${d.source}`,
      license: d.license,
      ...(stand ? { stand } : {}),
      webpageUrl: new URL(url.replace('{bbox-epsg-3857}', '0').replace('{bbox-crs84}', '0')).origin,
    },
    ...(legend ? { legend } : {}),
    ...(d.pxPerMeter ? { pxPerMeter: d.pxPerMeter } : {}),
    ...(d.minScale ? { minScale: d.minScale } : {}),
    ...(d.refreshBefore ? { refreshBefore: d.refreshBefore } : {}),
    ...(d.mapOnly ? { mapOnly: true } : {}),
    ...(d.wfs ? { wfs: d.wfs } : {}),
    ...(d.opacity ? { defaultOpacity: d.opacity } : {}),
  };
  });
  // Live-Luftbild von Mapbox (Kacheln im Browser) – nur mit öffentlichem Token aus der Server-Umgebung.
  if (cfg.mapboxPublicToken) {
    list.unshift({
      serviceUrl: `https://api.mapbox.com/styles/v1/mapbox/satellite-v9/tiles/512/{z}/{x}/{y}?access_token=${cfg.mapboxPublicToken}`,
      layerId: 'mapbox-satellite',
      layerName: 'Luftbild (Mapbox)',
      layerType: 'WMS',
      layerDataSource: 'Mapbox',
      maxBounds: BOUNDS.GLOBAL,
      isLive: true,
      serviceType: 'WMTS',
      metadata: {
        description: 'Weltweites Satelliten- und Luftbildmosaik von Mapbox/Maxar; Aktualität je Ort unterschiedlich.',
        group: 'base',
        category: 'base',
        region: 'GLOBAL',
        regionName: REGION_NAME.GLOBAL,
        attribution: '© Mapbox © Maxar',
        license: 'Mapbox-Nutzungsbedingungen',
        webpageUrl: 'https://www.mapbox.com',
        needsKey: true,
      },
      legend: PHOTO,
    });
  }
  return list;
}

/**
 * Nicht mehr in der Kartenliste (Nutzer 22.11.2026): Grundkarten und Luftbilder gibt es über den Kartenumschalter unten rechts,
 * Flurstücke als Vektorlinien zum Auswählen, Zensus und Bodenrichtwerte werden im Standort als Werte ausgewertet (die 100-m-Zellen
 * bzw. beschrifteten Pixelbilder waren im Ausschnitt kaum lesbar). Die Einträge bleiben im Katalog, weil die Standortanalyse
 * einzelne Dienste daraus abfragt (z. B. Bodenrichtwerte per GetFeatureInfo).
 */
const NOT_ON_MAP = new Set([
  'mapbox-satellite', 'de-topplus', 'sn-dop', 'by-dop', 'be-dop', 'bb-dop', 'nw-dop',
  'saxony-cadastral-parcels', 'by-flurstuecke', 'be-flurstuecke', 'bb-flurstuecke', 'st-flurstuecke', 'nw-flurstuecke',
  'de-zensus-einwohner', 'de-zensus-miete', 'de-zensus-alter', 'de-zensus-65plus', 'de-zensus-leerstand', 'de-zensus-eigentum',
  'sn-brw', 'be-brw', 'nw-brw',
  // Radon (ein Wert für große Gebiete) und Störfallbetriebe (Abstand) wertet der Standort aus
  'germany-radon-bfs', 'saxony-seveso-sites',
]);
/** gehört die Ebene in die Kartenliste der Szene? (eigene hochgeladene Pläne ohne Katalog-Id: ja) */
export const isMapLayer = (layerId: string | null | undefined) => !layerId || !NOT_ON_MAP.has(layerId);

export function layersAt(cfg: AppConfig, lon?: number, lat?: number): CatalogLayer[] {
  const all = layerCatalog(cfg);
  if (lon === undefined || lat === undefined || !Number.isFinite(lon) || !Number.isFinite(lat)) return all;
  return all.filter((l) => lon >= l.maxBounds[0] && lon <= l.maxBounds[2] && lat >= l.maxBounds[1] && lat <= l.maxBounds[3]);
}

/** Dienst-URL mit 3857-bbox und Pixelgröße füllen (WMS width/height bzw. ArcGIS size=w,h). */
export function fillServiceUrl(serviceUrl: string, bbox: number[], width: number, height: number): string {
  return serviceUrl
    .replace('{bbox-epsg-3857}', bbox.join(','))
    // Dienste ohne EPSG:3857 (z. B. BLDAM Brandenburg): CRS:84 mit Länge/Breite; über ≤ 2 km weicht das Bild um < 0,1 % ab
    .replace('{bbox-crs84}', () => {
      const lon = (x: number) => (x / 6378137) * (180 / Math.PI);
      const lat = (y: number) => (2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * (180 / Math.PI);
      return [lon(bbox[0]!), lat(bbox[1]!), lon(bbox[2]!), lat(bbox[3]!)].map((v) => v.toFixed(7)).join(',');
    })
    .replace(/([?&])width=\d+/i, `$1width=${width}`)
    .replace(/([?&])height=\d+/i, `$1height=${height}`)
    .replace(/([?&])size=\d+,\d+/i, `$1size=${width},${height}`);
}

/** PLOTRA-Proxy-URLs für serverseitige Abrufe auf den Upstream umschreiben. */
export function resolveUpstream(url: string, cfg: AppConfig): string {
  const base = cfg.publicBaseUrl.replace(/\/$/, '');
  const m = url.startsWith(`${base}/proxy/mapbox-layer/`) ? url.slice(`${base}/proxy/mapbox-layer/`.length) : null;
  if (!m) return url;
  const slash = m.indexOf('/');
  const id = m.slice(0, slash);
  const up = PROXY_UPSTREAMS[id];
  return up ? `${up}/${m.slice(slash + 1)}` : url;
}
