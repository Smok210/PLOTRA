// Katalog der Kartenebenen für GET /api/mapbox/layer.
// Neu aufgestellt 13.11.2026 (Dok. 46_kartenebenen_inventar.md): nur amtliche, frei nutzbare Dienste mit Bezug zur
// Projektentwicklung in Deutschland, jeder Dienst real mit GetMap in Leipzig/Dresden/München/Berlin geprüft.
// Je Eintrag: Thema (group), Gültigkeitsgebiet (Bundesland bzw. bundesweit, als Rechteck), Betreiber, Lizenz, Stand.
// Das Rechteck ist nur ein Grobfilter – ob am Projektort wirklich Daten liegen, entscheidet die Vorschau-Prüfung
// (/project-layer/previews: leeres PNG → noData → Ebene wird in der Oberfläche ausgeblendet).
// Bilder holt der Server (layerImages.ts) → CORS der Anbieter spielt keine Rolle; nur der Mapbox-Luftbild-Layer
// wird im Browser als Kachel geladen.
import type { AppConfig } from '../config.js';

/** Themen der Ebenen (Reihenfolge = Reihenfolge im Panel). */
export type LayerGroup = 'base' | 'cadastre' | 'planning' | 'value' | 'environment' | 'protection';
export const LAYER_GROUPS: LayerGroup[] = ['base', 'cadastre', 'planning', 'value', 'environment', 'protection'];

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
}

/** Eine Zeile einer im Katalog hinterlegten Legende: Farbe wie vom Dienst gezeichnet, Text; Linie oder Fläche */
export interface LegendClass {
  color: string;
  label: string;
  shape?: 'fill' | 'line';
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
const wms = (base: string, layers: string, version: '1.3.0' | '1.1.1' = '1.3.0') =>
  `${base}${base.includes('?') ? '&' : '?'}service=WMS&request=GetMap&version=${version}&layers=${encodeURIComponent(layers).replace(/%2C/g, ',')}&styles=&${version === '1.3.0' ? 'crs' : 'srs'}=EPSG:3857&bbox={bbox-epsg-3857}&width=256&height=256&format=image/png&transparent=true`;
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
  url: string;
  description: string;
  license: string;
  attribution?: string;
  stand?: string;
  serviceType?: 'WMS' | 'WMTS';
  legend?: LegendSpec;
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

const UBA_LK = 'https://datahub.uba.de/server/services/VeLa/LK/MapServer/WMSServer';

const DEFS: Def[] = [
  /* ---------- Grundlage ---------- */
  { id: 'de-topplus', name: 'Topografische Karte', source: 'BKG', group: 'base', region: 'DE', url: wms('https://sgx.geodatenzentrum.de/wms_topplus_open', 'web'), description: 'TopPlusOpen: amtliche topografische Webkarte für ganz Deutschland, gut als ruhiger Hintergrund.', license: DL_BY, attribution: '© BKG (2026), dl-de/by-2-0', legend: { from: 'none', note: 'Topografische Grundkarte – die Zeichenerklärung des Dienstes ist für die Ansicht zu umfangreich (380 × 2580 px).' } },
  { id: 'sn-dop', name: 'Luftbild Sachsen (DOP 20 cm)', source: 'GeoSN', group: 'base', region: 'SN', url: wms('https://geodienste.sachsen.de/wms_geosn_dop-rgb/guest', 'sn_dop_020'), description: 'Amtliche Digitale Orthophotos mit 20 cm Bodenauflösung.', license: DL_BY, attribution: '© GeoSN, dl-de/by-2-0', legend: PHOTO },
  { id: 'by-dop', name: 'Luftbild Bayern (DOP 20 cm)', source: 'LDBV Bayern', group: 'base', region: 'BY', url: wms('https://geoservices.bayern.de/od/wms/dop/v1/dop20', 'by_dop20c', '1.1.1'), description: 'Amtliche Digitale Orthophotos mit 20 cm Bodenauflösung (Open Data).', license: CC_BY, attribution: '© Bayerische Vermessungsverwaltung, CC BY 4.0', legend: PHOTO },
  { id: 'be-dop', name: 'Luftbild Berlin (TrueDOP 2024)', source: 'GDI Berlin', group: 'base', region: 'BE', url: wms('https://gdi.berlin.de/services/wms/truedop_2024', 'truedop_2024'), description: 'Echte Orthophotos (ohne Gebäudekippung) 2024, 20 cm.', license: DL_ZERO, attribution: 'Geoportal Berlin / TrueDOP 2024', stand: '2024', legend: PHOTO },
  { id: 'bb-dop', name: 'Luftbild Brandenburg (DOP 20 cm)', source: 'LGB Brandenburg', group: 'base', region: 'BB', url: wms('https://isk.geobasis-bb.de/mapproxy/dop20c/service/wms', 'bebb_dop20c'), description: 'Amtliche Digitale Orthophotos Brandenburg/Berlin, 20 cm.', license: DL_BY, attribution: '© GeoBasis-DE/LGB, dl-de/by-2-0', legend: PHOTO },
  { id: 'nw-dop', name: 'Luftbild NRW (DOP)', source: 'Geobasis NRW', group: 'base', region: 'NW', url: wms('https://www.wms.nrw.de/geobasis/wms_nw_dop', 'nw_dop_rgb'), description: 'Amtliche Digitale Orthophotos Nordrhein-Westfalen.', license: DL_ZERO, attribution: 'Geobasis NRW', legend: PHOTO },

  /* ---------- Kataster ---------- */
  { id: 'saxony-cadastral-parcels', name: 'Flurstücke Sachsen', source: 'GeoSN', group: 'cadastre', region: 'SN', url: wms('https://geodienste.sachsen.de/wms_geosn_flurstuecke/guest', 'Flurstueck'), description: 'Flurstücksgrenzen und -nummern aus ALKIS (nur in großem Maßstab sichtbar).', license: DL_BY, attribution: '© GeoSN, dl-de/by-2-0', legend: { labels: { Flurstueck: 'Flurstücksgrenze' }, classes: [{ color: '#343434', label: 'Flurstücksgrenze', shape: 'line' }] } },
  { id: 'by-flurstuecke', name: 'Flurstücke Bayern', source: 'LDBV Bayern', group: 'cadastre', region: 'BY', url: wms('https://geoservices.bayern.de/od/wms/alkis/v1/parzellarkarte', 'by_alkis_parzellarkarte_umr_schwarz'), description: 'ALKIS-Parzellarkarte: Flurstücksumringe (Open Data).', license: CC_BY, attribution: '© Bayerische Vermessungsverwaltung, CC BY 4.0', legend: PARCEL_LINES },
  { id: 'be-flurstuecke', name: 'Flurstücke Berlin', source: 'GDI Berlin', group: 'cadastre', region: 'BE', url: wms('https://gdi.berlin.de/services/wms/alkis_flurstuecke', 'flurstuecke'), description: 'Flurstücke aus ALKIS Berlin.', license: DL_ZERO, attribution: 'Geoportal Berlin / ALKIS' },
  { id: 'bb-flurstuecke', name: 'Flurstücke Brandenburg', source: 'LGB Brandenburg', group: 'cadastre', region: 'BB', url: wms('https://isk.geobasis-bb.de/ows/alkis_wms', 'adv_alkis_flurstuecke'), description: 'Flurstücke aus ALKIS Brandenburg.', license: DL_BY, attribution: '© GeoBasis-DE/LGB, dl-de/by-2-0', legend: PARCEL_LINES },
  { id: 'st-flurstuecke', name: 'Flurstücke Sachsen-Anhalt', source: 'LVermGeo Sachsen-Anhalt', group: 'cadastre', region: 'ST', url: wms('https://www.geodatenportal.sachsen-anhalt.de/wss/service/ST_LVermGeo_ALKIS_WMS_AdV_konform_App/guest', 'adv_alkis_flurstuecke'), description: 'Flurstücke aus ALKIS Sachsen-Anhalt.', license: DL_BY, attribution: '© GeoBasis-DE/LVermGeo ST, dl-de/by-2-0', legend: PARCEL_LINES },
  { id: 'nw-flurstuecke', name: 'Flurstücke NRW', source: 'Geobasis NRW', group: 'cadastre', region: 'NW', url: wms('https://www.wms.nrw.de/geobasis/wms_nw_alkis', 'adv_alkis_flurstuecke'), description: 'Flurstücke aus ALKIS Nordrhein-Westfalen.', license: DL_ZERO, attribution: 'Geobasis NRW', legend: PARCEL_LINES },

  /* ---------- Planungsrecht ---------- */
  { id: 'be-bplan', name: 'Bebauungspläne Berlin', source: 'SenSBW Berlin', group: 'planning', region: 'BE', url: wms('https://gdi.berlin.de/services/wms/bplan', 'b_bp_fs,a_bp_iv'), description: 'Geltungsbereiche festgesetzter Bebauungspläne und solcher im Verfahren.', license: DL_ZERO, attribution: 'Geoportal Berlin / Bebauungspläne' },
  { id: 'be-fnp', name: 'Flächennutzungsplan Berlin', source: 'SenSBW Berlin', group: 'planning', region: 'BE', url: wms('https://gdi.berlin.de/services/wms/fnp_ak', 'fnp_ak'), description: 'Flächennutzungsplan Berlin, aktuelle Arbeitskarte.', license: DL_ZERO, attribution: 'Geoportal Berlin / FNP' },
  { id: 'hh-bplan', name: 'Bebauungspläne Hamburg', source: 'LGV Hamburg', group: 'planning', region: 'HH', url: wms('https://geodienste.hamburg.de/HH_WMS_Bebauungsplaene', 'hh_hh_festgestellt,hh_lgv_imverfahren'), description: 'Festgestellte Bebauungspläne und Pläne im Verfahren.', license: DL_BY, attribution: 'Freie und Hansestadt Hamburg, LGV' },
  { id: 'saxony-regional-planning-settlement', name: 'Regionalplan Sachsen (Siedlung, Grünzüge)', source: 'Regionale Planungsverbände Sachsen', group: 'planning', region: 'SN', url: wms('https://geodienste.sachsen.de/wms_rpv_siedlungsstruktur/guest', 'regionaler_gruenzug,gruenzaesur,siedlungsbeschraenkungsbereich,industrie_gewerbe_vrg'), description: 'Ziele der Regionalpläne: regionale Grünzüge, Grünzäsuren, Siedlungsbeschränkung, Vorranggebiete Industrie/Gewerbe.', license: DL_BY, attribution: 'Regionale Planungsverbände Sachsen', legend: { labels: { regionaler_gruenzug: 'Regionaler Grünzug', gruenzaesur: 'Grünzäsur', siedlungsbeschraenkungsbereich: 'Siedlungsbeschränkungsbereich', industrie_gewerbe_vrg: 'Vorranggebiet Industrie und Gewerbe' } } },

  /* ---------- Bodenwert ---------- */
  { id: 'sn-brw', name: 'Bodenrichtwerte Sachsen', source: 'Gutachterausschüsse Sachsen / GeoSN', group: 'value', region: 'SN', url: wms('https://www.landesvermessung.sachsen.de/fp/httpproxy/svcdep/wms/boris_2024', 'brw_bauland_2024,brw_massnahme_2024'), description: 'Bodenrichtwertzonen und -werte für Bauland und Sanierungsgebiete (BORIS Sachsen).', license: DL_BY, attribution: '© Gutachterausschüsse Sachsen, GeoSN', stand: '01.01.2024' },
  { id: 'be-brw', name: 'Bodenrichtwerte Berlin', source: 'Gutachterausschuss Berlin', group: 'value', region: 'BE', url: wms('https://gdi.berlin.de/services/wms/brw2025', 'brw2025'), description: 'Bodenrichtwertzonen Berlin.', license: DL_ZERO, attribution: 'Geoportal Berlin / Bodenrichtwerte', stand: '01.01.2025', legend: { from: 'none', note: 'Rote Zahl: Bodenrichtwert in €/m²; darunter Art der Nutzung (W Wohnen, M Mischgebiet, G Gewerbe) und WGFZ. Die Zeichenerklärung des Dienstes ist für die Ansicht zu umfangreich (612 × 1829 px).' } },
  { id: 'nw-brw', name: 'Bodenrichtwerte NRW', source: 'Gutachterausschüsse NRW', group: 'value', region: 'NW', url: wms('https://www.wms.nrw.de/boris/wms_nw_brw', '14,15,17,18,20,21'), description: 'Bodenrichtwerte für Wohnbau (ein-/mehrgeschossig) und Gewerbe (BORIS-NRW).', license: DL_ZERO, attribution: 'Gutachterausschüsse NRW, BORIS-NRW', legend: { labels: { '14': 'Bodenrichtwertzone', '17': 'Bodenrichtwertzone', '20': 'Bodenrichtwertzone' }, note: 'Zahl in der Zone: Bodenrichtwert in €/m².' } },

  /* ---------- Umwelt & Risiko ---------- */
  { id: 'germany-road-noise-lden', name: 'Straßenlärm Lden', source: 'Umweltbundesamt', group: 'environment', region: 'DE', url: wms(UBA_LK, '27,30'), description: 'EU-Lärmkartierung: Straßenverkehr ganztags (Lden) an Hauptverkehrsstraßen und in Ballungsräumen.', license: DL_BY, attribution: '© Umweltbundesamt, Lärmkartierung', stand: '2022', legend: noiseLegend('Lärmpegelklasse Lden', NOISE_LDEN) },
  { id: 'germany-road-noise-night', name: 'Straßenlärm nachts (Lnight)', source: 'Umweltbundesamt', group: 'environment', region: 'DE', url: wms(UBA_LK, '26,29'), description: 'EU-Lärmkartierung: Straßenverkehr nachts (Lnight) an Hauptverkehrsstraßen und in Ballungsräumen.', license: DL_BY, attribution: '© Umweltbundesamt, Lärmkartierung', stand: '2022', legend: noiseLegend('Lärmpegelklasse Lnight', NOISE_LNIGHT) },
  { id: 'germany-rail-noise-lden', name: 'Schienenlärm Lden', source: 'Umweltbundesamt', group: 'environment', region: 'DE', url: wms(UBA_LK, '20,23'), description: 'EU-Lärmkartierung: Schienenverkehr ganztags (Lden) an Haupteisenbahnstrecken und in Ballungsräumen.', license: DL_BY, attribution: '© Umweltbundesamt, Eisenbahn-Bundesamt', stand: '2022', legend: noiseLegend('Lärmpegelklasse Lden', NOISE_LDEN) },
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
  { id: 'germany-water-protection-areas-bfg', name: 'Wasserschutzgebiete', source: 'BfG', group: 'protection', region: 'DE', url: wms('https://geoportal.bafg.de/arcgis3/services/WFD/WSG/MapServer/WMSServer', '1'), description: 'Trinkwasser- und Heilquellenschutzgebiete, bundesweit zusammengeführt.', license: DL_BY, attribution: '© BfG / Länder', legend: { labels: { '1': 'Wasserschutzgebiet' }, classes: [{ color: '#bcddf4', label: 'Wasserschutzgebiet' }] } },
  { id: 'by-denkmal', name: 'Denkmäler Bayern', source: 'BLfD', group: 'protection', region: 'BY', url: wms('https://geoservices.bayern.de/od/wms/gdi/v1/denkmal', 'einzeldenkmalO,bauensembleO,bodendenkmalO,landschaftsdenkmalO', '1.1.1'), description: 'Baudenkmäler, Ensembles, Bodendenkmäler und landschaftsprägende Denkmäler.', license: CC_BY, attribution: '© Bayerisches Landesamt für Denkmalpflege' },
  { id: 'be-denkmal', name: 'Denkmalkarte Berlin', source: 'LDA Berlin', group: 'protection', region: 'BE', url: wms('https://gdi.berlin.de/services/wms/denkmale', 'a_baudenkmal,b_bodendenkmal,c_gartendenkmal,d_denkmalbereich_gesamtanlage,e_denkmalbereich_ensemble'), description: 'Bau-, Boden- und Gartendenkmäler sowie Denkmalbereiche.', license: DL_ZERO, attribution: 'Geoportal Berlin / Denkmalkarte' },
];

/** Upstreams hinter dem alten WMS-Proxy (/proxy/mapbox-layer/<layerId>/…) – nur noch für gespeicherte Alt-URLs. */
export const PROXY_UPSTREAMS: Record<string, string> = {
  'germany-protected-areas': 'https://geodienste.bfn.de',
  'germany-radon-bfs': 'https://www.imis.bfs.de',
};

export function layerCatalog(cfg: AppConfig): CatalogLayer[] {
  const list: CatalogLayer[] = DEFS.map((d) => ({
    serviceUrl: d.url,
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
      ...(d.stand ? { stand: d.stand } : {}),
      webpageUrl: new URL(d.url.replace('{bbox-epsg-3857}', '0')).origin,
    },
    ...(d.legend ? { legend: d.legend } : {}),
  }));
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
