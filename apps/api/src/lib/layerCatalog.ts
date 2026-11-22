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

/** Themen der Ebenen (Reihenfolge = Reihenfolge im Panel). */
export type LayerGroup = 'base' | 'cadastre' | 'planning' | 'value' | 'demography' | 'environment' | 'protection';
export const LAYER_GROUPS: LayerGroup[] = ['base', 'cadastre', 'planning', 'value', 'demography', 'environment', 'protection'];

/** Gültigkeitsgebiet einer Ebene. */
export type LayerRegion = 'DE' | 'SN' | 'BY' | 'BE' | 'BB' | 'ST' | 'NW' | 'HH' | 'GLOBAL';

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
  GLOBAL: [-180, -90, 180, 90],
};
const REGION_NAME: Record<LayerRegion, string> = {
  DE: 'bundesweit',
  SN: 'Sachsen',
  BY: 'Bayern',
  BE: 'Berlin',
  BB: 'Brandenburg',
  ST: 'Sachsen-Anhalt',
  NW: 'Nordrhein-Westfalen',
  HH: 'Hamburg',
  GLOBAL: 'weltweit',
};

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
    maxBounds: BOUNDS[d.region],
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
      webpageUrl: new URL(url.replace('{bbox-epsg-3857}', '0')).origin,
    },
    ...(legend ? { legend } : {}),
    ...(d.pxPerMeter ? { pxPerMeter: d.pxPerMeter } : {}),
    ...(d.minScale ? { minScale: d.minScale } : {}),
    ...(d.refreshBefore ? { refreshBefore: d.refreshBefore } : {}),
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
