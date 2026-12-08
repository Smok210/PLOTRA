// Legenden der Kartenebenen als Vektordaten (Farbe, Form, Text), damit die App Legenden selbst zeichnet statt Legendenbilder der
// Dienste anzuzeigen. Erfasst 18.11.2026 mit echten Abrufen je Dienst (Browser-User-Agent), in dieser Rangfolge der Genauigkeit:
//   1. ArcGIS REST /legend?f=json (Text + Symbol) und /layers?f=json (drawingInfo: exakte RGBA, Schraffurart, Umrandung)
//   2. WMS GetStyles (SLD) bzw. GeoServer GetLegendGraphic&FORMAT=application/json – exakte Hex-Farben und Deckkraft
//   3. Legenden-PNG (GetLegendGraphic): häufigste nicht-weiße Farbe im Symbolfeld (Python/PIL), Text vom Bild abgelesen
//   4. echtes GetMap-Bild des Dienstes (Flurstücke ohne GetLegendGraphic; Bedeutung von Linien- und Zahlfarben bei Bodenrichtwerten)
// Je Eintrag steht die Farbquelle als Kommentar. Große Zeichenerklärungen (TopPlus, Berlin BRW/FNP, Starkregen je Land) sind auf
// die tatsächlich gezeichneten Klassen reduziert (höchstens 12 Zeilen). Luftbilder sind nicht enthalten (bleiben `from: 'none'`).
// Formen: 'fill' Fläche, 'line' durchgezogene Linie/Umriss, 'dash' gestrichelte Linie, 'hatch' schraffierte/gemusterte Fläche,
// 'point' Punktsymbol bzw. farbige Zahl (Bodenrichtwerte). `opacity` = Deckkraft der Füllung laut Stil, `outline` = Randfarbe.
// LEGEND_SOURCES nennt die genutzte Legenden-URL je Ebene (für einen späteren monatlichen Änderungs-Prüflauf).
import type { LegendSpec } from './layerCatalog.js';

/** Lärmklassen der UBA-Lärmkartierung (Lden) – ArcGIS JSON (VeLa/LK, Layer *_Den), Farben identisch für Straße/Schiene/Flug/Industrie */
const NOISE_LDEN = [
  { color: '#e2f2bf', label: '55–59 dB(A)' },
  { color: '#f3c683', label: '60–64 dB(A)' },
  { color: '#cd463e', label: '65–69 dB(A)' },
  { color: '#75085c', label: '70–74 dB(A)' },
  { color: '#430a4a', label: '≥ 75 dB(A)' },
] as const;
/** Lärmklassen Lnight – ArcGIS JSON (VeLa/LK, Layer *_Night) */
const NOISE_LNIGHT = [
  { color: '#b8d6d1', label: '50–54 dB(A)' },
  { color: '#e2f2bf', label: '55–59 dB(A)' },
  { color: '#f3c683', label: '60–64 dB(A)' },
  { color: '#cd463e', label: '65–69 dB(A)' },
  { color: '#75085c', label: '≥ 70 dB(A)' },
] as const;
const NOISE_NOTE = 'Unter der kleinsten Klasse ist nichts kartiert.';

/** Flurstücksgrenze schwarz – aus Kartenbild abgelesen (Dienste ohne GetLegendGraphic) */
const PARCEL_BLACK: LegendSpec = {
  classes: [{ color: '#000000', label: 'Flurstücksgrenze', shape: 'line' }],
  note: 'Flurstücksnummern in Schwarz; nur in großem Maßstab sichtbar.',
};

export const LEGEND_CLASSES: Record<string, LegendSpec> = {
  /* ---------- Grundlage ---------- */
  // TopPlusOpen: aus PNG abgelesen (Zeichenerklärung 380 × 2580 px), auf die im Stadtgebiet tragenden Klassen reduziert.
  // Hinweis: Grundkarte – ob die App sie überhaupt mit Legende zeigt, entscheidet der Katalog (bisher `from: 'none'`).
  'de-topplus': {
    title: 'Topografische Karte',
    classes: [
      { color: '#f8baa9', label: 'Wohn- und öffentliche Gebäude' },
      { color: '#c5c5c5', label: 'Industrie- und Gewerbegebäude', outline: '#e5e5e5' },
      { color: '#d2e8a7', label: 'Wald' },
      { color: '#f0fbdd', label: 'Grünland' },
      { color: '#c8f7c1', label: 'Park, Kleingärten' },
      { color: '#c6f1ff', label: 'See, Fluss', outline: '#1ad4ff' },
      { color: '#00ceff', label: 'Bach, Kanal', shape: 'line' },
      { color: '#ff6c18', label: 'Autobahn, Schnellstraße', shape: 'line' },
      { color: '#ffcf26', label: 'Bundesstraße', shape: 'line' },
      { color: '#fffa00', label: 'Landes-/Staatsstraße', shape: 'line' },
      { color: '#fffb74', label: 'Kreis- und Gemeindestraße', shape: 'line' },
      { color: '#000000', label: 'Eisenbahn', shape: 'line' },
    ],
    note: 'Auswahl der wichtigsten Signaturen; die vollständige Zeichenerklärung des BKG umfasst über 150 Zeichen.',
  },

  /* ---------- Kataster ---------- */
  // aus PNG abgelesen (18 × 18 px, Umriss #343434); GetMap-Prüfung am 18.11. ohne Antwort
  'saxony-cadastral-parcels': {
    classes: [{ color: '#343434', label: 'Flurstücksgrenze', shape: 'line' }],
    note: 'Nur in großem Maßstab sichtbar.',
  },
  'by-flurstuecke': PARCEL_BLACK, // aus Kartenbild abgelesen (München, nur #000000)
  // GeoServer JSON-Legende: stroke #3333ff, Flurstückskennzeichen als Text #3333FF
  'be-flurstuecke': {
    classes: [{ color: '#3333ff', label: 'Flurstücksgrenze', shape: 'line' }],
    note: 'Flurstücksnummern in derselben blauen Farbe.',
  },
  'bb-flurstuecke': PARCEL_BLACK, // aus Kartenbild abgelesen (Potsdam, schwarz mit Grautönen der Kantenglättung)
  'st-flurstuecke': PARCEL_BLACK, // aus Kartenbild abgelesen (Halle, nur #000000)
  'nw-flurstuecke': PARCEL_BLACK, // aus Kartenbild abgelesen (Köln, nur #000000)

  /* ---------- Planungsrecht ---------- */
  // SLD / GeoServer JSON-Legende (b_bp_fs, a_bp_iv): Füllung mit fill-opacity 0.4, Rand stroke
  'be-bplan': {
    title: 'Bebauungspläne',
    classes: [
      { color: '#e66464', label: 'Festgesetzt', outline: '#be0f0f', opacity: 0.4 },
      { color: '#5a73be', label: 'Im Verfahren', outline: '#323296', opacity: 0.4 },
      { color: '#faaa2d', label: 'Frühzeitige Öffentlichkeitsbeteiligung', outline: '#cd8205', opacity: 0.4 },
      { color: '#91e63c', label: 'Öffentliche Auslegung', outline: '#70ad47', opacity: 0.4 },
    ],
    note: 'Planname in der Farbe des Verfahrensstands.',
  },
  // aus PNG abgelesen (Zeichenerklärung 602 × 910 px; der Vektorstil des Dienstes ist transparent), reduziert auf Flächenarten
  'be-fnp': {
    title: 'Flächennutzungsplan',
    classes: [
      { color: '#f5877e', label: 'Wohnbaufläche W1 (GFZ über 1,5)' },
      { color: '#deac9d', label: 'Wohnbaufläche W2 (GFZ bis 1,5)' },
      { color: '#fbc1b1', label: 'Wohnbaufläche W3 (GFZ bis 0,8)' },
      { color: '#fed9c9', label: 'Wohnbaufläche W4 (GFZ bis 0,4)' },
      { color: '#9a3e16', label: 'Gemischte Baufläche M1' },
      { color: '#deac9d', label: 'Gemischte Baufläche M2', shape: 'hatch' },
      { color: '#c4c4c4', label: 'Gewerbliche Baufläche' },
      { color: '#d00049', label: 'Sonderbaufläche, Gemeinbedarf' },
      { color: '#c2a8d9', label: 'Bahnfläche' },
      { color: '#c8e4c0', label: 'Grünfläche' },
      { color: '#6fa28a', label: 'Wald' },
      { color: '#99d8ff', label: 'Wasserfläche' },
    ],
    note: 'Gemeinbedarf und Sonderbauflächen sind durch Symbole (Schule, Krankenhaus …) näher bestimmt.',
  },
  // aus PNG abgelesen (hh_hh_festgestellt: Rahmen #0000ff, hh_lgv_imverfahren: Rahmen #cb0101); GetStyles ohne Antwort
  'hh-bplan': {
    title: 'Bebauungspläne',
    classes: [
      { color: '#0000ff', label: 'Festgestellt', shape: 'line' },
      { color: '#cb0101', label: 'Im Verfahren', shape: 'line' },
    ],
  },
  // aus PNG abgelesen (18 × 18 px je Layer, Text aus Katalog); GetStyles liefert nur NamedStyle „default“
  'saxony-regional-planning-settlement': {
    title: 'Regionalplan',
    classes: [
      { color: '#a78954', label: 'Regionaler Grünzug', shape: 'hatch' }, // Punktraster
      { color: '#a07f45', label: 'Grünzäsur', shape: 'line' }, // breites Band
      { color: '#373435', label: 'Siedlungsbeschränkungsbereich', shape: 'dash' },
      { color: '#da353a', label: 'Vorranggebiet Industrie und Gewerbe', shape: 'hatch' }, // Gitterraster
    ],
  },

  /* ---------- Bodenwert ---------- */
  // SLD (GetStyles boris_2026): Zonengrenze stroke #780000 2 px, Zahlfarbe je Art der Nutzung; Maßnahmen #a60000 3 px.
  // Bedeutung im Kartenbild Dresden/Leipzig geprüft: dunkelrote Zonenlinien, blaue (W), rote (M), violette (S) Zahlen.
  'sn-brw': {
    title: 'Bodenrichtwerte',
    classes: [
      { color: '#780000', label: 'Grenze der Bodenrichtwertzone', shape: 'line' },
      { color: '#0000ff', label: 'Wohnbaufläche (blaue Zahl)', shape: 'point' },
      { color: '#ff0000', label: 'Gemischte Baufläche (rote Zahl)', shape: 'point' },
      { color: '#000000', label: 'Gewerbliche Baufläche (schwarze Zahl)', shape: 'point' },
      { color: '#a900e6', label: 'Sonderbaufläche (violette Zahl)', shape: 'point' },
      { color: '#a60000', label: 'Sanierungsgebiet', shape: 'hatch', outline: '#a60000' },
      { color: '#a60000', label: 'Entwicklungs-, Stadtumbaugebiet, Soziale Stadt', shape: 'line' },
    ],
    note: 'Zahl = Bodenrichtwert in €/m², ihre Farbe = Art der Nutzung. Kürzel San, Entw, StUm, SoSt benennen das Maßnahmengebiet. Sichtbar bis 1 : 50 000.',
  },
  // GeoServer JSON-Legende (Linien #FF0000, Breite 0.75/1.5, gestrichelt 5/5) und PNG (612 × 1829 px, „Sonstige Darstellungen“);
  // Kartenbild Berlin-Mitte: rote Zahlen, Stadtkarte grau mit Gewässern #a8d6ff als Hintergrund im selben Layer.
  'be-brw': {
    title: 'Bodenrichtwerte',
    classes: [
      { color: '#ff0000', label: 'Bodenrichtwert in €/m² (rote Zahl)', shape: 'point' },
      { color: '#ff0000', label: 'Grenze der Bodenrichtwertzone', shape: 'dash' },
      { color: '#ff0000', label: 'Sanierungsgebiet (SAN, breite Linie)', shape: 'line' },
      { color: '#ff0000', label: 'Entwicklungsbereich (ENT, schmale Linie)', shape: 'line' },
      { color: '#ff0000', label: 'Schutzzonen Fluglärmbereich BER (gepunktet)', shape: 'dash' },
    ],
    note: 'Unter der Zahl: Art der Nutzung und WGFZ, z. B. „W 2,0“ (W Wohnen, M1/M2 Kern-/Mischgebiet, G Gewerbe, GB Gemeinbedarf, SF sonstige Fläche). SU/EU: Anfangswert vor Sanierung bzw. Entwicklung, N: Wert mit Neuordnung. Die graue Stadtkarte gehört zum Dienst.',
  },
  // aus PNG abgelesen (Layer 14/17/20: Rahmen #ff1e1e) und Kartenbild Köln (#ff1e1e, Zahlen rot); GetStyles nur „default“
  'nw-brw': {
    title: 'Bodenrichtwerte',
    classes: [
      { color: '#ff1e1e', label: 'Grenze der Bodenrichtwertzone', shape: 'line' },
      { color: '#ff1e1e', label: 'Bodenrichtwert in €/m² (rote Zahl)', shape: 'point' },
    ],
    note: 'Zonen für ein-/zweigeschossigen und mehrgeschossigen Wohnungsbau sowie Gewerbe werden gleich (rot) dargestellt.',
  },

  /* ---------- Umwelt & Risiko ---------- */
  'germany-road-noise-lden': { title: 'Lärmpegel Lden', classes: [...NOISE_LDEN], note: NOISE_NOTE }, // ArcGIS JSON
  'germany-road-noise-night': { title: 'Lärmpegel Lnight', classes: [...NOISE_LNIGHT], note: NOISE_NOTE }, // ArcGIS JSON
  'germany-rail-noise-lden': { title: 'Lärmpegel Lden', classes: [...NOISE_LDEN], note: NOISE_NOTE }, // EBA-Isophonen, gleiche Klassen und Farben
  'germany-rail-noise-night': { title: 'Lärmpegel Lnight', classes: [...NOISE_LNIGHT], note: NOISE_NOTE }, // EBA-Isophonen
  'germany-air-noise-lden': { title: 'Lärmpegel Lden', classes: [...NOISE_LDEN], note: NOISE_NOTE }, // ArcGIS JSON
  'germany-industry-noise-lden': { title: 'Lärmpegel Lden', classes: [...NOISE_LDEN], note: NOISE_NOTE }, // ArcGIS JSON
  // ArcGIS JSON (/layers drawingInfo, NZ.HazardArea: esriSFSSolid, Rand transparent)
  'germany-flood-hazard-bfg': {
    title: 'Hochwassergefahr',
    classes: [
      { color: '#004da8', label: 'Flusshochwasser häufig (≈ HQ10–30)' },
      { color: '#006ffa', label: 'Flusshochwasser 100-jährlich (≈ HQ100)' },
      { color: '#74b3ff', label: 'Flusshochwasser extrem (≥ HQ200)' },
      { color: '#c500ff', label: 'Küstenhochwasser häufig (≈ HQ10–30)' },
      { color: '#f27bf5', label: 'Küstenhochwasser 100-jährlich (≈ HQ100)' },
      { color: '#e8beff', label: 'Küstenhochwasser extrem (≥ HQ200)' },
    ],
  },
  // ArcGIS JSON (/layers drawingInfo: Vollfläche, Schraffur esriSFSBackwardDiagonal/esriSFSVertical)
  'saxony-flood-zones': {
    title: 'Überschwemmungsgebiete',
    classes: [
      { color: '#005ce6', label: 'Festgesetztes Überschwemmungsgebiet (§ 72 Abs. 1 SächsWG)', shape: 'hatch', outline: '#005ce6' },
      { color: '#00c3ff', label: 'Überschwemmungsgebiet kraft Gesetzes (§ 72 Abs. 2 Nr. 2 SächsWG)', outline: '#00c5ff' },
      { color: '#ff7f7f', label: 'Überschwemmungsgefährdet (§ 75 Abs. 1 Nr. 1 SächsWG)' },
      { color: '#ffaa00', label: 'Überschwemmungsgefährdet (§ 75 Abs. 1 Nr. 2 SächsWG)', shape: 'hatch', outline: '#ffaa00' },
      { color: '#df73ff', label: 'Überschwemmungsgefährdet (§ 75 Abs. 3 SächsWG)', outline: '#df73ff' },
    ],
  },
  // aus PNG abgelesen (festsetzung: Kreuzschraffur #1371a2, sicherung: einfache Schraffur #1371a2); GetStyles nur „default“
  'by-ueg': {
    title: 'Überschwemmungsgebiete',
    classes: [
      { color: '#1371a2', label: 'Festgesetzt (Kreuzschraffur)', shape: 'hatch', outline: '#1371a2' },
      { color: '#1371a2', label: 'Vorläufig gesichert (einfache Schraffur)', shape: 'hatch', outline: '#1371a2' },
    ],
  },
  // aus PNG abgelesen (BB-Block der Zeichenerklärung 278 × 2262 px; alle Länder identisch) – deckt sich mit dem bisherigen Katalog
  'germany-heavy-rain-hazard': {
    title: 'Überflutungstiefe, außergewöhnliches Ereignis',
    classes: [
      { color: '#ccecff', label: '10 bis < 30 cm' },
      { color: '#99ccff', label: '30 bis < 50 cm' },
      { color: '#6e99ff', label: '50 bis < 100 cm' },
      { color: '#3d66ff', label: '100 bis < 200 cm' },
      { color: '#0033cc', label: '200 bis < 400 cm' },
      { color: '#08306b', label: '≥ 400 cm' },
    ],
    note: 'Unter 10 cm ist nichts dargestellt. Nicht für alle Länder vorhanden.',
  },
  // SLD (GetStyles radonpotential): Klassen nach grp_pb_, „zu verifizieren“ = shape://horline #c84644
  'germany-radon-bfs': {
    title: 'Radonpotenzial (RP)',
    classes: [
      { color: '#233745', label: 'über 50' },
      { color: '#3f5d77', label: '45–50' },
      { color: '#748297', label: '40–45' },
      { color: '#4f9199', label: '35–40' },
      { color: '#80b8af', label: '30–35' },
      { color: '#adceba', label: '25–30' },
      { color: '#ccddc1', label: '20–25' },
      { color: '#f8e49a', label: '15–20' },
      { color: '#fdefc3', label: '10–15' },
      { color: '#fdf7e4', label: '5–10' },
      { color: '#f4f4f4', label: '1–5' },
      { color: '#c84644', label: 'Wert zu verifizieren', shape: 'hatch' },
    ],
    note: 'Radonpotenzial ohne Einheit (aus Radon in der Bodenluft und Gasdurchlässigkeit). Radonvorsorgegebiete legen die Länder fest.',
  },
  // ArcGIS JSON (Bildsymbole esriPMS 16 px, Farbe aus dem Symbolbild abgelesen)
  'saxony-seveso-sites': {
    title: 'Betriebsbereiche (Störfall-Verordnung)',
    classes: [
      { color: '#e60000', label: 'Obere Klasse', shape: 'point' },
      { color: '#ff9412', label: 'Obere Klasse, Biogasanlage', shape: 'point' },
      { color: '#38a800', label: 'Untere Klasse', shape: 'point' },
      { color: '#98d40f', label: 'Untere Klasse, Biogasanlage', shape: 'point' },
    ],
    note: 'Angemessener Abstand nach § 50 BImSchG beachten.',
  },

  /* ---------- Schutzgebiete & Denkmal ---------- */
  // aus PNG abgelesen (BfN: Umriss + Punktmuster bzw. Schraffur, heller Innensaum); GetStyles nur „default“
  'germany-protected-areas': {
    title: 'Schutzgebiete',
    classes: [
      { color: '#e60000', label: 'Naturschutzgebiet', outline: '#e60000', opacity: 0.15 },
      { color: '#8400a8', label: 'Nationalpark', outline: '#8400a8', opacity: 0.15 },
      { color: '#9f4338', label: 'FFH-Gebiet', shape: 'hatch', outline: '#9f4338' },
      { color: '#007479', label: 'Vogelschutzgebiet', shape: 'hatch', outline: '#007479' },
    ],
  },
  // ArcGIS JSON (/layers drawingInfo, Trinkwasserschutzgebiete = WMS-Layer 1: esriSFSBackwardDiagonal #00a9e6, Rand #0084a8)
  'germany-water-protection-areas-bfg': {
    title: 'Wasserschutzgebiete',
    classes: [{ color: '#00a9e6', label: 'Trinkwasserschutzgebiet', shape: 'hatch', outline: '#0084a8' }],
    note: 'Der Katalog zeigt nur Trinkwasserschutzgebiete (Heilquellenschutzgebiete: eigener Layer 0, grün).',
  },
  // SLD (GetStyles denkmal): fill-opacity 0.65; landschaftsprägendes Denkmal als blaues Punktsymbol (aus PNG abgelesen)
  'by-denkmal': {
    title: 'Denkmäler',
    classes: [
      { color: '#ff387f', label: 'Baudenkmal', opacity: 0.65 },
      { color: '#ffb3a3', label: 'Ensemble', outline: '#ffb3a3', opacity: 0.65 },
      { color: '#ff0000', label: 'Bodendenkmal', opacity: 0.65 },
      { color: '#0000ff', label: 'Landschaftsprägendes Denkmal', shape: 'point' },
    ],
    note: 'Blauer Rand: Benehmen mit der Gemeinde noch nicht hergestellt.',
  },
  // GeoServer JSON-Legende (exakte Farben, fill-opacity); Bodendenkmal als schwarzer Punkt laut PNG und Kartenbild
  'be-denkmal': {
    title: 'Denkmalkarte',
    classes: [
      { color: '#ff0000', label: 'Baudenkmal', outline: '#ff0000', opacity: 0.6 },
      { color: '#000000', label: 'Bodendenkmal', shape: 'point' },
      { color: '#d6ffa8', label: 'Gartendenkmal', opacity: 0.7 },
      { color: '#ffbfa8', label: 'Denkmalbereich (Gesamtanlage)', opacity: 0.7 },
      { color: '#ffa8a8', label: 'Denkmalbereich (Ensemble)', opacity: 0.7 },
    ],
  },

  /* Zensus 2022 (Zensusatlas-WMS, IT.NRW) – Farben aus den Legenden-PNG je *_100m abgelesen (Mitte des Symbolfelds), Klassen vom Bild */
  'de-zensus-einwohner': { title: 'Einwohner je 100-m-Zelle', classes: [
    { color: '#ccebc5', label: '3 bis unter 25' }, { color: '#a8ddb5', label: '25 bis unter 50' }, { color: '#7bccc4', label: '50 bis unter 100' },
    { color: '#4eb3d3', label: '100 bis unter 200' }, { color: '#2b8cbe', label: '200 bis unter 400' }, { color: '#08589e', label: '400 und mehr' },
  ], note: 'Zellen mit weniger als 3 Einwohnern sind geheim gehalten.' },
  'de-zensus-miete': { title: 'Durchschnittliche Nettokaltmiete', classes: [
    { color: '#ffffcc', label: 'bis 4 €/m²' }, { color: '#ffefa5', label: '4–6,5 €/m²' }, { color: '#fedd7f', label: '6,5–9 €/m²' }, { color: '#febf5a', label: '9–11,5 €/m²' },
    { color: '#fd9d43', label: '11,5–14 €/m²' }, { color: '#fd7134', label: '14–16,5 €/m²' }, { color: '#f43d25', label: '16,5–19 €/m²' }, { color: '#db141e', label: '19–21,5 €/m²' },
    { color: '#b60026', label: '21,5–24 €/m²' }, { color: '#800026', label: 'über 24 €/m²' },
  ], note: 'Stichtag 15.05.2022.' },
  'de-zensus-alter': { title: 'Durchschnittsalter', classes: [
    { color: '#ffffe5', label: 'bis 35 Jahre' }, { color: '#edf8b2', label: '35–40 Jahre' }, { color: '#bce395', label: '40–45 Jahre' }, { color: '#78c679', label: '45–50 Jahre' },
    { color: '#379e54', label: '50–60 Jahre' }, { color: '#0c713b', label: '60–70 Jahre' }, { color: '#004529', label: 'über 70 Jahre' },
  ] },
  'de-zensus-65plus': { title: 'Anteil ab 65 Jahre', classes: [
    { color: '#ffffe5', label: 'bis 6 %' }, { color: '#f7fcb9', label: '6–12 %' }, { color: '#d9f0a3', label: '12–18 %' }, { color: '#addd8e', label: '18–24 %' },
    { color: '#78c679', label: '24–30 %' }, { color: '#41ab5d', label: '30–36 %' }, { color: '#238443', label: '36–42 %' }, { color: '#006837', label: '42–48 %' }, { color: '#004529', label: 'über 48 %' },
  ] },
  'de-zensus-leerstand': { title: 'Leerstandsquote', classes: [
    { color: '#ffffe5', label: 'bis 1 %' }, { color: '#fff4b6', label: '1–2 %' }, { color: '#feda7e', label: '2–4 %' }, { color: '#feb23f', label: '4–6 %' },
    { color: '#f4821d', label: '6–8 %' }, { color: '#d55607', label: '8–10 %' }, { color: '#a03704', label: '10–12 %' }, { color: '#662506', label: 'über 12 %' },
  ] },
  'de-zensus-eigentum': { title: 'Eigentümerquote', classes: [
    { color: '#ffffe5', label: 'bis 15 %' }, { color: '#fff0ae', label: '15–30 %' }, { color: '#fece65', label: '30–45 %' }, { color: '#fe9929', label: '45–60 %' },
    { color: '#e1640e', label: '60–75 %' }, { color: '#aa3c03', label: '75–90 %' }, { color: '#662506', label: 'über 90 %' },
  ] },
};

const UBA_LEGEND = 'https://datahub.uba.de/server/rest/services/VeLa/LK/MapServer/legend?f=json';
const glg = (base: string, layer: string, version = '1.3.0', format = 'image/png') =>
  `${base}?service=WMS&request=GetLegendGraphic&version=${version}&format=${encodeURIComponent(format)}&layer=${layer}${version === '1.3.0' ? '&sld_version=1.1.0' : ''}`;
const getStyles = (base: string, layers: string) => `${base}?service=WMS&request=GetStyles&version=1.1.1&layers=${layers}`;
const getMap = (base: string, layers: string) => `${base}?service=WMS&request=GetMap&version=1.3.0&layers=${layers}&styles=&crs=EPSG:3857&format=image/png&transparent=true`;

/** Genutzte Legenden-URL je Ebene und Verfahren (für den monatlichen Änderungs-Prüflauf). */
export const LEGEND_SOURCES: Record<string, { url: string; method: string }> = {
  'de-topplus': { url: glg('https://sgx.geodatenzentrum.de/wms_topplus_open', 'web'), method: 'PNG (Farben abgelesen, Auswahl)' },
  'saxony-cadastral-parcels': { url: glg('https://geodienste.sachsen.de/wms_geosn_flurstuecke/guest', 'Flurstueck'), method: 'PNG' },
  'by-flurstuecke': { url: getMap('https://geoservices.bayern.de/od/wms/alkis/v1/parzellarkarte', 'by_alkis_parzellarkarte_umr_schwarz'), method: 'Kartenbild (kein GetLegendGraphic)' },
  'be-flurstuecke': { url: glg('https://gdi.berlin.de/services/wms/alkis_flurstuecke', 'flurstuecke', '1.3.0', 'application/json'), method: 'GeoServer JSON' },
  'bb-flurstuecke': { url: getMap('https://isk.geobasis-bb.de/ows/alkis_wms', 'adv_alkis_flurstuecke'), method: 'Kartenbild (kein GetLegendGraphic)' },
  'st-flurstuecke': { url: getMap('https://www.geodatenportal.sachsen-anhalt.de/wss/service/ST_LVermGeo_ALKIS_WMS_AdV_konform_App/guest', 'adv_alkis_flurstuecke'), method: 'Kartenbild (kein GetLegendGraphic)' },
  'nw-flurstuecke': { url: getMap('https://www.wms.nrw.de/geobasis/wms_nw_alkis', 'adv_alkis_flurstuecke'), method: 'Kartenbild (kein GetLegendGraphic)' },
  'be-bplan': { url: getStyles('https://gdi.berlin.de/services/wms/bplan', 'b_bp_fs,a_bp_iv'), method: 'SLD (GetStyles) / GeoServer JSON' },
  'be-fnp': { url: glg('https://gdi.berlin.de/services/wms/fnp_ak', 'fnp_ak'), method: 'PNG (Farben abgelesen, Auswahl)' },
  'hh-bplan': { url: glg('https://geodienste.hamburg.de/HH_WMS_Bebauungsplaene', 'hh_hh_festgestellt'), method: 'PNG (je Layer, auch hh_lgv_imverfahren)' },
  'saxony-regional-planning-settlement': { url: glg('https://geodienste.sachsen.de/wms_rpv_siedlungsstruktur/guest', 'regionaler_gruenzug'), method: 'PNG (je Layer: regionaler_gruenzug, gruenzaesur, siedlungsbeschraenkungsbereich, industrie_gewerbe_vrg)' },
  'sn-brw': { url: getStyles('https://www.landesvermessung.sachsen.de/fp/httpproxy/svcdep/wms/boris_2026', 'brw_bauland_2026,brw_massnahme_2026'), method: 'SLD (GetStyles) + Kartenbild' },
  'be-brw': { url: glg('https://gdi.berlin.de/services/wms/brw2025', 'brw2025'), method: 'PNG + GeoServer JSON + Kartenbild' },
  'nw-brw': { url: glg('https://www.wms.nrw.de/boris/wms_nw_brw', '14'), method: 'PNG + Kartenbild' },
  'germany-road-noise-lden': { url: UBA_LEGEND, method: 'ArcGIS JSON' },
  'germany-road-noise-night': { url: UBA_LEGEND, method: 'ArcGIS JSON' },
  'germany-rail-noise-lden': { url: 'https://geoinformation.eisenbahn-bundesamt.de/wms/isophonen?service=WMS&request=GetLegendGraphic&version=1.3.0&format=image/png&layer=isophonen_kombiniert_lden', method: 'PNG (EBA)' },
  'germany-rail-noise-night': { url: 'https://geoinformation.eisenbahn-bundesamt.de/wms/isophonen?service=WMS&request=GetLegendGraphic&version=1.3.0&format=image/png&layer=isophonen_kombiniert_lnight', method: 'PNG (EBA)' },
  'germany-air-noise-lden': { url: UBA_LEGEND, method: 'ArcGIS JSON' },
  'germany-industry-noise-lden': { url: UBA_LEGEND, method: 'ArcGIS JSON' },
  'germany-flood-hazard-bfg': { url: 'https://geoportal.bafg.de/arcgis1/rest/services/INSPIRE/NZ/MapServer/layers?f=json', method: 'ArcGIS JSON (drawingInfo)' },
  'saxony-flood-zones': { url: 'https://luis.sachsen.de/arcgis/rest/services/wasser/ueg_uegef/MapServer/layers?f=json', method: 'ArcGIS JSON (drawingInfo)' },
  'by-ueg': { url: glg('https://www.lfu.bayern.de/gdi/wms/wasser/ueberschwemmungsgebiete', 'festsetzung'), method: 'PNG (je Layer, auch sicherung)' },
  'germany-heavy-rain-hazard': { url: glg('https://sgx.geodatenzentrum.de/wms_starkregen', 'tiefe_extrem'), method: 'PNG (Farben abgelesen, ein Länderblock)' },
  'germany-radon-bfs': { url: getStyles('https://www.imis.bfs.de/geoserver-public/opendata/wms', 'radonpotential'), method: 'SLD (GetStyles)' },
  'saxony-seveso-sites': { url: 'https://luis.sachsen.de/arcgis/rest/services/luft/betriebsbereiche_wms/MapServer/legend?f=json', method: 'ArcGIS JSON (Symbolbild abgelesen)' },
  'germany-protected-areas': { url: glg('https://geodienste.bfn.de/ogc/wms/schutzgebiet', 'Naturschutzgebiete'), method: 'PNG (je Layer, auch Nationalparke, Fauna_Flora_Habitat_Gebiete, Vogelschutzgebiete)' },
  'germany-water-protection-areas-bfg': { url: 'https://geoportal.bafg.de/arcgis3/rest/services/WFD/WSG/MapServer/layers?f=json', method: 'ArcGIS JSON (drawingInfo)' },
  'by-denkmal': { url: getStyles('https://geoservices.bayern.de/od/wms/gdi/v1/denkmal', 'einzeldenkmalO,bauensembleO,bodendenkmalO,landschaftsdenkmalO'), method: 'SLD (GetStyles)' },
  'be-denkmal': { url: getStyles('https://gdi.berlin.de/services/wms/denkmale', 'a_baudenkmal,b_bodendenkmal,c_gartendenkmal,d_denkmalbereich_gesamtanlage,e_denkmalbereich_ensemble'), method: 'SLD (GetStyles) / GeoServer JSON' },
};
