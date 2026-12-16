/**
 * Raumprogramm (Dok. 121 §8, Stufe N4): Schema, Erkennung aus Tabellen (XLSX/CSV/PDF-Text), Raumarten, Nachbarschaften,
 * Bilanz und Organigramm-Layout. Reine Funktionen ohne DOM – Web (Import, Prüftabelle, Organigramm) und API (PDF) nutzen dasselbe.
 *
 * Gemeinsamer Kern (§8.5): Räume + Nachbarschaftsgraph + Flächenziele, wie Wohnung und Hotelzimmer.
 */
import { useOf } from './uses.js';

export type ProgramStrength = 'muss' | 'soll' | 'nicht';

export interface ProgramRoom {
  id: string;
  /** Funktionsbereich (Gruppe im Organigramm) */
  bereich: string;
  name: string;
  /** Anzahl gleicher Räume (Fläche gilt je Raum) */
  anzahl: number;
  /** Fläche je Raum (m² NUF) */
  flaecheM2: number;
  /** Raumart aus dem Katalog (PROGRAM_ROOM_TYPES), automatisch zugeordnet */
  raumart?: string;
  geschoss?: string;
  tageslicht?: boolean;
  hoehe?: number;
  nr?: string;
  notiz?: string;
  /** Gründe, warum die Zeile in der Prüftabelle gelb ist (leer = erkannt) */
  unklar?: string[];
}

export interface ProgramEdge {
  id: string;
  a: string;
  b: string;
  staerke: ProgramStrength;
  /** Vorschlag (Regel/KI), gestrichelt bis bestätigt */
  vorschlag?: boolean;
  quelle?: 'tabelle' | 'regel' | 'ki' | 'nutzer';
}

export interface ProgramNodePos {
  x: number;
  y: number;
  /** vom Nutzer angeheftet */
  pin?: boolean;
}

export interface Program {
  rooms: ProgramRoom[];
  edges: ProgramEdge[];
  nutzung: string;
  quelle: string;
  /** Lage der Knoten im Organigramm (Raum-ID oder `b:<Bereich>`), in Metern des Organigramms */
  pos?: Record<string, ProgramNodePos>;
  /** Zonierung (N5, zoning.ts): vom Nutzer gesetzte Geschosse je Raum-ID (0 = EG) */
  stack?: Record<string, number>;
  /** Zonierung (N5): Reihenfolge und Grenzen der Bereiche je Geschoss (Schlüssel = Geschoss) */
  blocking?: Record<string, import('./zoning.js').BlockingSaved>;
}

// ── Raumarten ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ProgramRoomType {
  id: string;
  /** englischer Name (i18n-Schlüssel im Web) */
  name: string;
  /** Wortstämme (klein, ohne Umlaute normalisiert), der längste Treffer gewinnt */
  keys: string[];
  /** braucht Tageslicht (Vorgabe, wenn die Tabelle nichts sagt) */
  tageslicht: boolean;
}

/** Katalog (Dok. 121 §4.3 neue RoomTypes + Kita/Verwaltung); Reihenfolge = Anzeige */
export const PROGRAM_ROOM_TYPES: ProgramRoomType[] = [
  { id: 'BUERO', name: 'Office', keys: ['buero', 'arbeitsplatz', 'arbeitsraum', 'sachbearbeit', 'office', 'einzelbuero', 'doppelbuero', 'gruppenbuero', 'teambuero', 'leitung', 'sekretariat', 'vorzimmer', 'assistenz', 'workstation', 'open space', 'zelle', 'kombizone'], tageslicht: true },
  { id: 'BESPRECHUNG', name: 'Meeting room', keys: ['besprech', 'konferenz', 'fraktion', 'ausschuss', 'meeting', 'sitzung', 'beratung', 'workshop', 'seminar', 'schulung', 'fortbildung', 'projektraum', 'think tank', 'fokus', 'focus', 'telefon', 'call'], tageslicht: true },
  { id: 'TEEKUECHE', name: 'Tea kitchen', keys: ['teekueche', 'pantry', 'kaffee', 'coffee', 'kitchenette', 'teekuche'], tageslicht: false },
  { id: 'COPY', name: 'Copy / print', keys: ['kopier', 'copy', 'druck', 'print', 'post', 'poststelle'], tageslicht: false },
  { id: 'ARCHIV', name: 'Archive', keys: ['archiv', 'registratur', 'akten', 'archive', 'bibliothek', 'library'], tageslicht: false },
  { id: 'FOYER', name: 'Foyer / reception', keys: ['foyer', 'empfang', 'eingang', 'windfang', 'lobby', 'reception', 'wartebereich', 'warte', 'info', 'pforte', 'buergerbuero', 'servicecenter', 'halle', 'entree'], tageslicht: true },
  { id: 'GRUPPENRAUM', name: 'Group room', keys: ['gruppenraum', 'gruppe', 'krippe', 'kindergarten', 'hort', 'spielraum', 'spielflur', 'bewegung', 'turnraum', 'mehrzweck', 'atelier', 'werkraum', 'kreativ', 'nebenraum gruppe', 'intensiv', 'kleingruppe', 'gemeinschaftsraum', 'gemeinschaftskueche', 'common room'], tageslicht: true },
  { id: 'SCHLAFRAUM', name: 'Sleeping room', keys: ['schlafraum', 'schlaf', 'ruheraum', 'ruhe', 'rueckzug'], tageslicht: true },
  { id: 'SPEISEN', name: 'Dining', keys: ['speise', 'kantine', 'mensa', 'cafeteria', 'kinderrestaurant', 'essbereich', 'essraum', 'casino', 'bistro', 'fruehstueck', 'restaurant', 'breakfast'], tageslicht: true },
  // Beherbergung (16.12.2026): Gäste- und Wohnheimzimmer – Soll-Ist gegen die Zimmergrundrisse (lodgingProgram.ts), nicht in Büro-Zonen
  { id: 'GASTZIMMER', name: 'Guest room', keys: ['hotelzimmer', 'gaestezimmer', 'gastzimmer', 'einzelzimmer', 'doppelzimmer', 'zweibettzimmer', 'familienzimmer', 'suite', 'apartment', 'appartement', 'studio', 'studentenzimmer', 'wohnheimzimmer', 'wohnheimplatz', 'bewohnerzimmer', 'guest room', 'hotel room'], tageslicht: true },
  { id: 'KUECHE', name: 'Kitchen', keys: ['kueche', 'verteilerkueche', 'ausgabe', 'spuel', 'kitchen'], tageslicht: false },
  { id: 'SANITAER', name: 'Sanitary', keys: ['wc', 'toilette', 'sanitaer', 'waschraum', 'dusche', 'wickel', 'kinderbad', 'bad', 'umkleide', 'garderobe', 'putz', 'reinigung', 'toilet', 'shower', 'locker'], tageslicht: false },
  { id: 'PERSONAL', name: 'Staff room', keys: ['personal', 'aufenthalt', 'sozialraum', 'pausen', 'mitarbeiter', 'erzieher', 'team', 'elterngespraech', 'eltern', 'staff', 'break', 'etagenoffice', 'housekeeping'], tageslicht: true },
  { id: 'LAGER', name: 'Storage', keys: ['lager', 'abstell', 'waesche', 'wasch', 'material', 'geraete', 'depot', 'vorrat', 'storage', 'kinderwagen', 'buggy', 'muell', 'abfall', 'store', 'gepaeck', 'waschkueche', 'luggage', 'laundry'], tageslicht: false },
  { id: 'TECHNIK', name: 'Technical room', keys: ['technik', 'server', 'edv', 'it-raum', 'hausanschluss', 'heizung', 'lueftung', 'elektro', 'sprinkler', 'hausmeister', 'werkstatt', 'technical', 'plant', 'unterverteil'], tageslicht: false },
  { id: 'VERKEHR', name: 'Circulation', keys: ['flur', 'verkehr', 'treppe', 'aufzug', 'gang', 'corridor', 'circulation'], tageslicht: false },
  { id: 'SONDER', name: 'Special room', keys: ['labor', 'sitzungssaal', 'ratssaal', 'saal', 'aula', 'trauzimmer', 'kasse', 'schalter', 'sicherheit', 'erste hilfe', 'sanitaetsraum', 'arzt', 'behandlung', 'therapie', 'lab'], tageslicht: true },
];

const typeById = new Map(PROGRAM_ROOM_TYPES.map((t) => [t.id, t]));

/** klein, Umlaute als ae/oe/ue/ss, Satzzeichen weg */
export function normText(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/²/g, '2')
    .replace(/³/g, '3')
    .replace(/[^a-z0-9 /-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Raumart aus dem Raumnamen (längster Wortstamm gewinnt; der Bereich hilft bei allgemeinen Namen wie „Nebenraum“) */
export function classifyRoom(name: string, bereich = ''): string | undefined {
  // Wertung: längerer Stamm vor kürzerem, bei Gleichstand der weiter vorn stehende („Schlafraum Krippe“ ist ein Schlafraum);
  // Zielgruppen-Wörter (Krippe, Kindergarten, Hort) zählen nur halb – sie sagen, für wen, nicht wofür
  const CONTEXT = new Set(['krippe', 'kindergarten', 'hort', 'gruppe', 'team', 'eltern', 'info', 'halle', 'zelle']);
  const pick = (s: string): { id: string; score: number } | null => {
    const n = normText(s);
    let best: { id: string; score: number } | null = null;
    for (const t of PROGRAM_ROOM_TYPES)
      for (const k of t.keys) {
        const at = n.indexOf(k);
        if (at < 0) continue;
        // sehr kurze Stämme nur als eigenes Wort (wc, bad, it …), vierstellige am Wortanfang (putz…, post…)
        if (k.length <= 3 && !new RegExp(`(^|[ /-])${k}($|[ /-]|[a-z]{0,3}($|[ /-]))`).test(n)) continue;
        if (k.length === 4 && !(at === 0 || /[ /-]/.test(n[at - 1]!))) continue;
        const score = k.length * (CONTEXT.has(k) ? 0.5 : 1) - at * 0.001;
        if (!best || score > best.score) best = { id: t.id, score };
      }
    return best;
  };
  return (pick(name) ?? pick(bereich))?.id;
}

export const roomTypeOf = (id: string | undefined): ProgramRoomType | undefined => (id ? typeById.get(id) : undefined);

// ── Zahlen ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Zahl aus einer Zelle: „12,5“, „1.234,50“, „1,234.5“, „12.5 m²“, „ca. 20“, „≈ 18 qm“. null, wenn keine Zahl darin steht.
 * Deutsch zuerst: ein einzelnes Komma ist Dezimal, ein Punkt mit genau drei Ziffern danach und ohne Komma ist Tausender.
 */
export function parseNumber(cell: unknown): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
  if (typeof cell !== 'string') return null;
  const m = cell.replace(/ /g, ' ').match(/-?\d[\d.,' ]*/);
  if (!m) return null;
  let s = m[0].trim().replace(/[' ]/g, '');
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // beide: das spätere ist das Dezimalzeichen
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    // ein Komma = Dezimalzeichen („12,5“, auch „1,250“ als 1,25 m – Flächen in Raumprogrammen sind deutsch); mehrere = Tausender
    s = s.split(',').length > 2 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (lastDot >= 0) {
    const parts = s.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1]!.length === 3 && /^\d{1,3}$/.test(parts[0]!))) s = parts.join('');
  }
  s = s.replace(/[.,]$/, '');
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

/** „2 x 15“, „2x15 m²“, „3 × 20“: Anzahl und Fläche je Raum */
function parseTimes(cell: string): { n: number; a: number } | null {
  const m = cell.match(/(\d+)\s*[x×*]\s*(\d+(?:[.,]\d+)?)/i);
  if (!m) return null;
  const n = Number(m[1]);
  const a = parseNumber(m[2]!);
  return n > 0 && a !== null && a > 0 ? { n, a } : null;
}

// ── Tabellenerkennung ────────────────────────────────────────────────────────────────────────────────────────────────────

export type ProgramColumn = 'nr' | 'bereich' | 'name' | 'anzahl' | 'flaeche' | 'gesamt' | 'geschoss' | 'tageslicht' | 'hoehe' | 'notiz' | 'nachbar' | 'raumart';

/** Überschriften je Spalte (normalisiert); Reihenfolge = Vorrang bei mehreren Treffern */
const HEADERS: Record<ProgramColumn, string[]> = {
  nr: ['raumnummer', 'raum nr', 'raumnr', 'raum-nr', 'pos', 'nr', 'no', 'id', 'lfd', 'code'],
  bereich: ['funktionsbereich', 'bereich', 'abteilung', 'gruppe', 'zone', 'organisationseinheit', 'nutzungsbereich', 'department', 'group', 'kategorie', 'category', 'nutzergruppe'],
  name: ['raumbezeichnung', 'bezeichnung', 'raumname', 'raum', 'nutzung', 'funktion', 'room', 'name', 'space', 'beschreibung'],
  anzahl: ['anzahl', 'anz', 'stueck', 'stk', 'menge', 'qty', 'quantity', 'count', 'raeume', 'number'],
  flaeche: ['flaeche je raum', 'einzelflaeche', 'flaeche/raum', 'nuf je raum', 'm2 je raum', 'flaeche', 'nuf', 'nutzflaeche', 'groesse', 'qm', 'm2', 'area', 'size', 'soll'],
  gesamt: ['gesamtflaeche', 'summe flaeche', 'flaeche gesamt', 'nuf gesamt', 'gesamt', 'summe', 'total', 'total area'],
  geschoss: ['geschoss', 'ebene', 'etage', 'stockwerk', 'floor', 'level', 'lage'],
  tageslicht: ['tageslicht', 'belichtung', 'fenster', 'daylight', 'natural light'],
  hoehe: ['lichte hoehe', 'raumhoehe', 'hoehe', 'height'],
  notiz: ['bemerkung', 'anmerkung', 'notiz', 'hinweis', 'anforderung', 'ausstattung', 'note', 'notes', 'comment', 'remarks'],
  nachbar: ['naehe zu', 'nachbarschaft', 'zuordnung', 'lage zu', 'angrenzend', 'verbindung', 'adjacency', 'adjacent', 'near'],
  raumart: ['raumart', 'raumtyp', 'typ', 'type', 'din 277', 'din277', 'nutzungsart'],
};

const headerScore = (cell: string): { col: ProgramColumn; len: number } | null => {
  const n = normText(cell).replace(/ m 2/g, ' m2');
  if (!n || n.length > 40) return null;
  let best: { col: ProgramColumn; len: number } | null = null;
  for (const [col, keys] of Object.entries(HEADERS) as [ProgramColumn, string[]][])
    for (const k of keys) {
      const hit = n === k || n.startsWith(k + ' ') || n.endsWith(' ' + k) || (k.length >= 5 && n.includes(k));
      if (hit && (!best || k.length > best.len)) best = { col, len: k.length };
    }
  return best;
};

export interface ProgramImportReport {
  /** Zeilen der Tabelle mit Inhalt (ohne Kopf, ohne Leerzeilen) */
  rows: number;
  /** erkannte Räume (Zeilen) */
  rooms: number;
  /** davon unklar */
  unclear: number;
  bereiche: number;
  /** Zwischenüberschriften (Bereiche) und Summenzeilen, die übersprungen wurden */
  skipped: number;
  /** Spalte → Index */
  columns: Partial<Record<ProgramColumn, number>>;
  /** Zeile des Kopfes (0-basiert), -1 ohne Kopf */
  headerRow: number;
  /** Anteil der Raumzeilen ohne Nachfrage erkannt (0–1) */
  recognition: number;
}

const SUM_ROW = /\b(summe|zwischensumme|gesamt|total|subtotal|insgesamt|nuf gesamt|uebertrag)\b/;
const isBlank = (c: unknown) => c === null || c === undefined || (typeof c === 'string' && !c.trim());
const cellText = (c: unknown): string => (c === null || c === undefined ? '' : typeof c === 'number' ? String(c) : String(c).trim());

/** Spalten aus den Daten, wenn kein Kopf erkannt wurde: Textspalte mit den meisten Wörtern = Name, Zahlenspalte mit Flächenwerten = Fläche */
function guessColumns(rows: unknown[][]): Partial<Record<ProgramColumn, number>> {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const stats = Array.from({ length: width }, (_, i) => {
    let text = 0;
    let num = 0;
    let ints = 0;
    let sum = 0;
    for (const r of rows) {
      const c = r[i];
      if (isBlank(c)) continue;
      const v = parseNumber(c);
      const t = cellText(c);
      if (v !== null && /^[\s\d.,'m²qm²~ca≈-]*$/i.test(t)) {
        num++;
        sum += v;
        if (Number.isInteger(v) && v < 50) ints++;
      } else if (/[a-zA-ZäöüÄÖÜ]{3,}/.test(t)) text++;
    }
    return { i, text, num, ints, mean: num ? sum / num : 0 };
  });
  const cols: Partial<Record<ProgramColumn, number>> = {};
  const texts = stats.filter((s) => s.text > 0).sort((a, b) => b.text - a.text);
  if (texts[0]) cols.name = texts[0].i;
  const nums = stats.filter((s) => s.num > 0 && s.i !== cols.name);
  // Anzahl: kleine ganze Zahlen; Fläche: die Spalte mit dem größeren Mittelwert links von einer Summenspalte
  const counts = nums.filter((s) => s.ints >= s.num * 0.9 && s.mean < 20);
  const areas = nums.filter((s) => !counts.includes(s));
  if (areas.length) cols.flaeche = areas[0]!.i;
  if (areas.length > 1) cols.gesamt = areas[areas.length - 1]!.i;
  if (counts.length && counts[0]!.i !== cols.flaeche) cols.anzahl = counts[0]!.i;
  return cols;
}

const toBool = (c: unknown): boolean | undefined => {
  const t = normText(cellText(c));
  if (!t) return undefined;
  if (/^(ja|j|yes|y|x|true|1|erforderlich|notwendig|direkt)$/.test(t)) return true;
  if (/^(nein|n|no|false|0|nicht erforderlich|kein|keine)$/.test(t)) return false;
  return undefined;
};

let idSeq = 0;
const newId = (p: string) => `${p}${(++idSeq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Raumprogramm aus einer Tabelle (Zeilen × Zellen, aus XLSX, CSV oder PDF-Text). Erkennt die Kopfzeile in den ersten 20 Zeilen,
 * ordnet Spalten zu, liest Bereichsüberschriften (Zeile mit Text ohne Zahlen) und überspringt Summenzeilen. Unklare Zeilen
 * (keine Fläche, Fläche > 2 000 m², Anzahl keine ganze Zahl, nur eine Zahl ohne Namen) behalten ihren Inhalt und tragen `unklar`.
 */
export function parseProgramTable(table: unknown[][], opts: { nutzung?: string; quelle?: string } = {}): { program: Program; report: ProgramImportReport } {
  const rows = table.map((r) => (Array.isArray(r) ? r : []));
  // Kopf: Zeile mit den meisten erkannten Spalten (mind. 2, davon Name oder Fläche)
  let headerRow = -1;
  let cols: Partial<Record<ProgramColumn, number>> = {};
  let bestHits = 1;
  for (let r = 0; r < Math.min(20, rows.length); r++) {
    const found: Partial<Record<ProgramColumn, { i: number; len: number }>> = {};
    rows[r]!.forEach((c, i) => {
      if (typeof c !== 'string') return;
      const h = headerScore(c);
      if (h && (!found[h.col] || h.len > found[h.col]!.len)) found[h.col] = { i, len: h.len };
    });
    const hits = Object.keys(found).length;
    if (hits > bestHits && (found.name || found.flaeche || found.gesamt)) {
      bestHits = hits;
      headerRow = r;
      cols = Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v!.i])) as Partial<Record<ProgramColumn, number>>;
    }
  }
  // zweizeilige Köpfe („Fläche“ / „je Raum | gesamt“): die Zeile darunter ergänzt fehlende Spalten
  if (headerRow >= 0 && rows[headerRow + 1]) {
    rows[headerRow + 1]!.forEach((c, i) => {
      if (typeof c !== 'string' || Object.values(cols).includes(i)) return;
      const h = headerScore(c);
      if (h && cols[h.col] === undefined && !/\d/.test(c)) cols[h.col] = i;
    });
  }
  const body = rows.slice(headerRow + 1);
  if (headerRow < 0) cols = guessColumns(body);
  // Name fehlt im Kopf, aber eine Nr.-Spalte: die erste Textspalte rechts davon
  if (cols.name === undefined) {
    const used = new Set(Object.values(cols));
    const width = Math.max(0, ...body.map((r) => r.length));
    for (let i = 0; i < width; i++) {
      if (used.has(i)) continue;
      if (body.filter((r) => /[a-zA-ZäöüÄÖÜ]{3,}/.test(cellText(r[i]))).length >= Math.max(1, body.length * 0.3)) {
        cols.name = i;
        break;
      }
    }
  }
  // eine einzelne Flächenspalte heißt „gesamt“, wenn es keine Einzelfläche gibt: als Fläche nehmen
  if (cols.flaeche === undefined && cols.gesamt !== undefined && cols.anzahl === undefined) {
    cols.flaeche = cols.gesamt;
    delete cols.gesamt;
  }
  // die Raumart-Spalte nur, wenn sie wirklich Text hat (sonst ist „Typ“ oft eine Nummer)
  const at = (r: unknown[], c: ProgramColumn) => (cols[c] === undefined ? undefined : r[cols[c]!]);

  const rooms: ProgramRoom[] = [];
  const edgeNotes: { room: ProgramRoom; text: string }[] = [];
  let bereich = '';
  let skipped = 0;
  let contentRows = 0;
  for (const r of body) {
    if (r.every(isBlank)) continue;
    contentRows++;
    const name = cellText(at(r, 'name'));
    const joined = normText(r.map(cellText).join(' '));
    // Summen- und Übertragszeilen
    if (SUM_ROW.test(normText(name)) || (!name && SUM_ROW.test(joined))) {
      skipped++;
      continue;
    }
    const rawArea = at(r, 'flaeche');
    const rawTotal = at(r, 'gesamt');
    const rawCount = at(r, 'anzahl');
    let area = parseNumber(rawArea);
    const total = parseNumber(rawTotal);
    let count = parseNumber(rawCount);
    const times = typeof rawArea === 'string' ? parseTimes(rawArea) : typeof rawCount === 'string' ? parseTimes(rawCount) : null;
    if (times) {
      count = times.n;
      area = times.a;
    }
    const explicitBereich = cellText(at(r, 'bereich'));
    const anyNumber = [rawArea, rawTotal, rawCount].some((c) => parseNumber(c) !== null);
    // Zwischenüberschrift: Text, keine Zahl in den Mengenspalten – und entweder eine Gliederungsnummer („1“, „A“, „B.“) oder ein Name,
    // der keine Raumart ist. Mit eigener Bereichsspalte gibt es keine Zwischenüberschriften: dann ist es ein Raum ohne Fläche.
    const nrCell = cellText(at(r, 'nr'));
    const outline = /^([A-Z]|\d{1,2}|[IVX]{1,4})[.)]?$/.test(nrCell);
    const headingText = name || explicitBereich || r.map(cellText).find((t) => /[a-zA-ZäöüÄÖÜ]{3,}/.test(t)) || '';
    if (!anyNumber && cols.bereich === undefined && (outline || !classifyRoom(headingText) || !name)) {
      const text = headingText;
      if (text) {
        bereich = text.replace(/^[\dA-Z]{1,3}[.)]\s*|^\d+(\.\d+)*\s+/, '').replace(/[:–-]\s*$/, '').trim();
        skipped++;
        continue;
      }
    }
    const unklar: string[] = [];
    if (count === null || count <= 0) count = 1;
    else if (!Number.isInteger(count)) {
      unklar.push('count');
      count = Math.max(1, Math.round(count));
    }
    if ((area === null || area <= 0) && total !== null && total > 0) area = total / count;
    // Fläche und Gesamtfläche passen nicht zur Anzahl: die Gesamtfläche gilt
    if (area !== null && total !== null && total > 0 && count > 1 && Math.abs(area * count - total) > Math.max(1, total * 0.05) && Math.abs(area - total) < 1e-6) area = total / count;
    if (area === null || area <= 0) {
      unklar.push('area');
      area = 0;
    } else if (area > 2000) unklar.push('large');
    if (!name) unklar.push('name');
    const room: ProgramRoom = {
      id: newId('r'),
      bereich: explicitBereich || bereich || 'Allgemein',
      name: name || '—',
      anzahl: count,
      flaecheM2: Math.round(area * 100) / 100,
    };
    const nr = cellText(at(r, 'nr'));
    if (nr) room.nr = nr;
    const geschoss = cellText(at(r, 'geschoss'));
    if (geschoss) room.geschoss = geschoss;
    const tl = toBool(at(r, 'tageslicht'));
    const art = cellText(at(r, 'raumart'));
    room.raumart = classifyRoom(`${name} ${/[a-z]{3,}/i.test(art) ? art : ''}`, room.bereich);
    room.tageslicht = tl ?? roomTypeOf(room.raumart)?.tageslicht;
    const h = parseNumber(at(r, 'hoehe'));
    if (h !== null && h > 1.8 && h < 20) room.hoehe = h;
    const notiz = cellText(at(r, 'notiz'));
    if (notiz) room.notiz = notiz;
    if (!room.raumart && name) unklar.push('type');
    if (unklar.length) room.unklar = unklar;
    rooms.push(room);
    const nb = cellText(at(r, 'nachbar'));
    if (nb) edgeNotes.push({ room, text: nb });
    else if (notiz && /(naehe|neben|angrenz|direkt|zugang|verbind|nicht|davor|(^| )(bei|zu|am|an|vom) )/.test(normText(notiz))) edgeNotes.push({ room, text: notiz });
  }

  // Nachbarschaften aus Notiz- bzw. Nachbarspalten: genannte Räume (Name oder Nr.) mit „muss“ bei „direkt“, sonst „soll“
  const edges: ProgramEdge[] = [];
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const seen = new Set<string>();
  // Kurzname: erstes Wort des Raumnamens (ab 5 Zeichen), wenn es im Programm nur einmal vorkommt („nicht am Foyer“ → „Foyer mit Empfangstheke“)
  const firstWord = (r: ProgramRoom) => normText(r.name).split(/[ /-]/)[0] ?? '';
  const wordCount = new Map<string, number>();
  for (const r of rooms) wordCount.set(firstWord(r), (wordCount.get(firstWord(r)) ?? 0) + 1);
  for (const { room, text } of edgeNotes) {
    const n = normText(text);
    const strong = /(direkt|unmittelbar|zwingend|muss|direct)/.test(n);
    const neg = /(nicht|kein|fern|getrennt|away|not )/.test(n);
    for (const o of rooms) {
      if (o === room) continue;
      const on = normText(o.name);
      const fw = firstWord(o);
      const hit =
        (o.nr && new RegExp(`(^|[^0-9a-z.])${o.nr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').toLowerCase()}($|[^0-9a-z])`).test(text.toLowerCase())) ||
        (on.length >= 4 && n.includes(on)) ||
        (fw.length >= 5 && wordCount.get(fw) === 1 && new RegExp(`(^| )${fw}`).test(n));
      if (!hit) continue;
      const k = key(room.id, o.id);
      if (seen.has(k)) continue;
      seen.add(k);
      edges.push({ id: newId('e'), a: room.id, b: o.id, staerke: neg ? 'nicht' : strong ? 'muss' : 'soll', quelle: 'tabelle' });
    }
  }

  const program: Program = { rooms, edges, nutzung: opts.nutzung ?? guessUse(rooms), quelle: opts.quelle ?? '' };
  const roomRows = rooms.length;
  const unclear = rooms.filter((r) => r.unklar?.length).length;
  return {
    program,
    report: {
      rows: contentRows,
      rooms: roomRows,
      unclear,
      bereiche: new Set(rooms.map((r) => r.bereich)).size,
      skipped,
      columns: cols,
      headerRow,
      recognition: roomRows ? (roomRows - unclear) / roomRows : 0,
    },
  };
}

/** Nutzung aus den Raumarten (Büro, Gemeinbedarf/Kita, …); Vorgabe Büro */
export function guessUse(rooms: ProgramRoom[]): string {
  const area = (ids: string[]) => rooms.filter((r) => r.raumart && ids.includes(r.raumart)).reduce((s, r) => s + r.anzahl * r.flaecheM2, 0);
  const total = rooms.reduce((s, r) => s + r.anzahl * r.flaecheM2, 0) || 1;
  if (area(['GRUPPENRAUM', 'SCHLAFRAUM']) / total > 0.15 && useOf('civic')) return 'civic';
  // Hotel bzw. Wohnheim, wenn Zimmer den Großteil der Fläche ausmachen (Wohnheim an Studenten/Wohnheim/Azubi im Namen)
  if (area(['GASTZIMMER']) / total > 0.35) {
    const student = rooms.some((r) => r.raumart === 'GASTZIMMER' && /student|wohnheim|azubi|apartment|appartement/i.test(r.name));
    if (student && useOf('student')) return 'student';
    if (useOf('hotel')) return 'hotel';
  }
  return useOf('office') ? 'office' : 'apartments';
}

/** Tabelle als Text (Prompt für die KI, Zeilen mit Tabulatoren) */
export const tableToText = (rows: unknown[][], max = 60000): string =>
  rows
    .map((r) => r.map(cellText).join('\t').replace(/\t+$/, ''))
    .filter((l) => l.trim())
    .join('\n')
    .slice(0, max);

// ── Raumprogramm bearbeiten (reine Funktionen; Rückgängig über den Objektverlauf der App) ──────────────────────────────────

export const programArea = (p: Pick<Program, 'rooms'>): number => p.rooms.reduce((s, r) => s + r.anzahl * r.flaecheM2, 0);

export function programBereiche(p: Pick<Program, 'rooms'>): { name: string; area: number; rooms: number; count: number }[] {
  const m = new Map<string, { name: string; area: number; rooms: number; count: number }>();
  for (const r of p.rooms) {
    const b = m.get(r.bereich) ?? { name: r.bereich, area: 0, rooms: 0, count: 0 };
    b.area += r.anzahl * r.flaecheM2;
    b.rooms += 1;
    b.count += r.anzahl;
    m.set(r.bereich, b);
  }
  return [...m.values()];
}

/** Summen: NUF, Räume (mit Anzahl), Bereiche, geschätzte BGF aus dem NUF/BGF-Verhältnis der Nutzung */
export function programSums(p: Program): { nuf: number; rooms: number; rows: number; bereiche: number; bgf: number; unclear: number } {
  const nuf = programArea(p);
  const ratio = useOf(p.nutzung)?.niaToGfa ?? 0.7;
  return {
    nuf,
    rooms: p.rooms.reduce((s, r) => s + r.anzahl, 0),
    rows: p.rooms.length,
    bereiche: new Set(p.rooms.map((r) => r.bereich)).size,
    bgf: nuf / Math.max(0.3, ratio),
    unclear: p.rooms.filter((r) => r.unklar?.length).length,
  };
}

/** Raum ändern; eine geänderte Zeile ist nicht mehr unklar (der Nutzer hat sie geprüft), außer sie hat noch keine Fläche */
export function updateRoom(p: Program, id: string, patch: Partial<Omit<ProgramRoom, 'id'>>): Program {
  return {
    ...p,
    rooms: p.rooms.map((r) => {
      if (r.id !== id) return r;
      const n: ProgramRoom = { ...r, ...patch };
      if (patch.name !== undefined && patch.raumart === undefined && !r.raumart) n.raumart = classifyRoom(n.name, n.bereich);
      const left = (n.unklar ?? []).filter((u) => (u === 'area' ? !(n.flaecheM2 > 0) : u === 'type' ? !n.raumart : u === 'name' ? !n.name || n.name === '—' : false));
      if (left.length) n.unklar = left;
      else delete n.unklar;
      return n;
    }),
  };
}

export function addRoom(p: Program, room: Partial<ProgramRoom> & { bereich: string }): { program: Program; id: string } {
  const id = newId('r');
  const name = room.name ?? 'Raum';
  const r: ProgramRoom = { id, name, anzahl: 1, flaecheM2: 15, ...room, raumart: room.raumart ?? classifyRoom(name, room.bereich) };
  return { program: { ...p, rooms: [...p.rooms, r] }, id };
}

export function removeRooms(p: Program, ids: string[]): Program {
  const s = new Set(ids);
  const pos = { ...(p.pos ?? {}) };
  for (const id of ids) delete pos[id];
  return { ...p, rooms: p.rooms.filter((r) => !s.has(r.id)), edges: p.edges.filter((e) => !s.has(e.a) && !s.has(e.b)), pos };
}

/** Räume zusammenlegen: Fläche summiert, Name des ersten, Kanten umgehängt (doppelte und Schleifen entfallen) */
export function mergeRooms(p: Program, ids: string[]): { program: Program; id: string } | null {
  const rs = ids.map((id) => p.rooms.find((r) => r.id === id)).filter((r): r is ProgramRoom => !!r);
  if (rs.length < 2) return null;
  const keep = rs[0]!;
  const area = rs.reduce((s, r) => s + r.anzahl * r.flaecheM2, 0);
  const merged: ProgramRoom = { ...keep, anzahl: 1, flaecheM2: Math.round(area * 100) / 100 };
  delete merged.unklar;
  const gone = new Set(rs.slice(1).map((r) => r.id));
  const edges: ProgramEdge[] = [];
  const seen = new Set<string>();
  for (const e of p.edges) {
    const a = gone.has(e.a) ? keep.id : e.a;
    const b = gone.has(e.b) ? keep.id : e.b;
    if (a === b) continue;
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(k)) continue;
    seen.add(k);
    edges.push({ ...e, a, b });
  }
  const pos = { ...(p.pos ?? {}) };
  for (const id of gone) delete pos[id];
  return { program: { ...p, rooms: p.rooms.filter((r) => !gone.has(r.id)).map((r) => (r.id === keep.id ? merged : r)), edges, pos }, id: keep.id };
}

/** Raum teilen: Anzahl > 1 → ein Raum weniger in der Gruppe und ein eigener; Anzahl 1 → zwei Räume mit halber Fläche */
export function splitRoom(p: Program, id: string): { program: Program; id: string } | null {
  const r = p.rooms.find((x) => x.id === id);
  if (!r) return null;
  const nid = newId('r');
  const rooms = p.rooms.flatMap((x) => {
    if (x.id !== id) return [x];
    if (x.anzahl > 1) return [{ ...x, anzahl: x.anzahl - 1 }, { ...x, id: nid, anzahl: 1 }];
    const half = Math.round((x.flaecheM2 / 2) * 100) / 100;
    return [{ ...x, flaecheM2: half }, { ...x, id: nid, flaecheM2: half, name: `${x.name} (2)` }];
  });
  // die neue Hälfte erbt die Kanten
  const edges = [...p.edges, ...p.edges.filter((e) => e.a === id || e.b === id).map((e) => ({ ...e, id: newId('e'), a: e.a === id ? nid : e.a, b: e.b === id ? nid : e.b }))];
  return { program: { ...p, rooms, edges }, id: nid };
}

/** Kante setzen (vorhandene zwischen a und b wird ersetzt); staerke null löscht sie */
export function setEdge(p: Program, a: string, b: string, staerke: ProgramStrength | null, quelle: ProgramEdge['quelle'] = 'nutzer'): Program {
  if (a === b) return p;
  const rest = p.edges.filter((e) => !((e.a === a && e.b === b) || (e.a === b && e.b === a)));
  return { ...p, edges: staerke ? [...rest, { id: newId('e'), a, b, staerke, quelle }] : rest };
}

/** Vorschläge bestätigen (alle oder die genannten) */
export function confirmEdges(p: Program, ids?: string[]): Program {
  const s = ids ? new Set(ids) : null;
  return { ...p, edges: p.edges.map((e) => (e.vorschlag && (!s || s.has(e.id)) ? { ...e, vorschlag: false } : e)) };
}

// ── Nachbarschaften vorschlagen (Regeln, §8.1) ───────────────────────────────────────────────────────────────────────────

/** Regeln: Raumart A zu Raumart B, Stärke; nur innerhalb eines Bereichs (`same`) oder im ganzen Programm */
const RULES: { a: string; b: string; staerke: ProgramStrength; same?: boolean }[] = [
  { a: 'GRUPPENRAUM', b: 'SANITAER', staerke: 'muss', same: true },
  { a: 'GRUPPENRAUM', b: 'SCHLAFRAUM', staerke: 'muss', same: true },
  { a: 'SPEISEN', b: 'KUECHE', staerke: 'muss' },
  { a: 'BESPRECHUNG', b: 'FOYER', staerke: 'soll' },
  { a: 'TEEKUECHE', b: 'BUERO', staerke: 'soll', same: true },
  { a: 'COPY', b: 'BUERO', staerke: 'soll', same: true },
  { a: 'PERSONAL', b: 'TEEKUECHE', staerke: 'soll' },
  { a: 'FOYER', b: 'SANITAER', staerke: 'soll' },
  { a: 'TECHNIK', b: 'FOYER', staerke: 'nicht' },
  { a: 'SCHLAFRAUM', b: 'TECHNIK', staerke: 'nicht' },
];

/**
 * Vorschläge aus den Regeln (gestrichelt bis bestätigt). Je Raum höchstens ein Partner je Regel – der erste passende im selben
 * Bereich, sonst der erste im Programm –, damit ein Programm mit 300 Räumen nicht in Kanten ertrinkt. Vorhandene Kanten bleiben.
 */
export function suggestEdges(p: Program): Program {
  const have = new Set(p.edges.map((e) => (e.a < e.b ? `${e.a}|${e.b}` : `${e.b}|${e.a}`)));
  const add: ProgramEdge[] = [];
  const byType = new Map<string, ProgramRoom[]>();
  for (const r of p.rooms) if (r.raumart) byType.set(r.raumart, [...(byType.get(r.raumart) ?? []), r]);
  for (const rule of RULES) {
    for (const ra of byType.get(rule.a) ?? []) {
      const cands = (byType.get(rule.b) ?? []).filter((rb) => rb.id !== ra.id);
      const pick = cands.find((rb) => rb.bereich === ra.bereich) ?? (rule.same ? undefined : cands[0]);
      if (!pick) continue;
      const k = ra.id < pick.id ? `${ra.id}|${pick.id}` : `${pick.id}|${ra.id}`;
      if (have.has(k)) continue;
      have.add(k);
      add.push({ id: newId('e'), a: ra.id, b: pick.id, staerke: rule.staerke, vorschlag: true, quelle: 'regel' });
    }
  }
  return add.length ? { ...p, edges: [...p.edges, ...add] } : p;
}

// ── Organigramm: Kraft-Layout ────────────────────────────────────────────────────────────────────────────────────────────

export interface GraphNode {
  /** Raum-ID oder `b:<Bereich>` */
  id: string;
  kind: 'bereich' | 'room';
  bereich: string;
  label: string;
  area: number;
  /** Radius in Organigramm-Metern (Kreisfläche = NUF) */
  r: number;
  x: number;
  y: number;
  pin?: boolean;
}

export interface GraphEdge {
  a: string;
  b: string;
  staerke: ProgramStrength;
  vorschlag?: boolean;
  /** Anzahl zusammengefasster Raumkanten (Bereichskante) */
  n: number;
  /** Kante im Programm (nur bei Raumkanten) */
  id?: string;
}

export const bereichNodeId = (b: string) => `b:${b}`;
const radiusOf = (area: number) => Math.sqrt(Math.max(1, area) / Math.PI);

/**
 * Knoten und Kanten des Organigramms: Bereiche als Kreise (Fläche maßstäblich), offene Bereiche (`open`) mit ihren Räumen.
 * Kanten zwischen Räumen verschiedener geschlossener Bereiche werden zu Bereichskanten zusammengefasst (stärkste gewinnt).
 */
export function programGraph(p: Program, open: ReadonlySet<string> = new Set()): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = [];
  const nodeOf = new Map<string, string>();
  for (const b of programBereiche(p)) {
    if (open.has(b.name)) continue;
    const id = bereichNodeId(b.name);
    const pos = p.pos?.[id];
    nodes.push({ id, kind: 'bereich', bereich: b.name, label: b.name, area: b.area, r: radiusOf(b.area), x: pos?.x ?? NaN, y: pos?.y ?? NaN, pin: pos?.pin });
  }
  for (const r of p.rooms) {
    if (!open.has(r.bereich)) {
      nodeOf.set(r.id, bereichNodeId(r.bereich));
      continue;
    }
    nodeOf.set(r.id, r.id);
    const pos = p.pos?.[r.id];
    const area = r.anzahl * r.flaecheM2;
    nodes.push({ id: r.id, kind: 'room', bereich: r.bereich, label: r.anzahl > 1 ? `${r.anzahl}× ${r.name}` : r.name, area, r: radiusOf(area), x: pos?.x ?? NaN, y: pos?.y ?? NaN, pin: pos?.pin });
  }
  const rank: Record<ProgramStrength, number> = { muss: 3, nicht: 2, soll: 1 };
  const agg = new Map<string, GraphEdge>();
  for (const e of p.edges) {
    const a = nodeOf.get(e.a);
    const b = nodeOf.get(e.b);
    if (!a || !b || a === b) continue;
    const roomEdge = a === e.a && b === e.b;
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    const cur = agg.get(k);
    if (!cur) agg.set(k, { a, b, staerke: e.staerke, vorschlag: e.vorschlag, n: 1, ...(roomEdge ? { id: e.id } : {}) });
    else {
      cur.n++;
      if (rank[e.staerke] > rank[cur.staerke]) cur.staerke = e.staerke;
      cur.vorschlag = cur.vorschlag && e.vorschlag;
      delete cur.id;
    }
  }
  return { nodes, edges: [...agg.values()] };
}

/** kleiner deterministischer Zufall (Startlage) */
const hash01 = (s: string, salt: number) => {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
};

/**
 * Kraft-Layout (deterministisch): Kanten ziehen (muss stark, soll schwach, nicht stößt ab), Räume eines Bereichs ziehen zu ihrem
 * Bereich, Kreise stoßen sich ab und überlappen nicht. Angeheftete Knoten bleiben; Knoten mit Lage starten dort. Raster-Abstoßung
 * über ein Gitter, damit 300 Räume flüssig bleiben (O(n) je Schritt statt O(n²)).
 */
export function layoutGraph(nodes: GraphNode[], edges: GraphEdge[], opts: { iterations?: number; gap?: number } = {}): GraphNode[] {
  const out = nodes.map((n) => ({ ...n }));
  if (!out.length) return out;
  const gap = opts.gap ?? 1.5;
  const byId = new Map(out.map((n) => [n.id, n]));
  // Startlage: Bereiche auf einem Kreis, Räume um ihren Bereichsschwerpunkt
  const bereiche = [...new Set(out.map((n) => n.bereich))];
  const totalR = out.reduce((s, n) => s + n.r * n.r, 0);
  const R0 = Math.sqrt(totalR) * 1.6 + 5;
  bereiche.forEach((b, i) => {
    const ang = (i / bereiche.length) * Math.PI * 2;
    const cx = Math.cos(ang) * R0;
    const cy = Math.sin(ang) * R0;
    for (const n of out)
      if (n.bereich === b && !(Number.isFinite(n.x) && Number.isFinite(n.y))) {
        n.x = cx + (hash01(n.id, 1) - 0.5) * R0 * 0.5;
        n.y = cy + (hash01(n.id, 2) - 0.5) * R0 * 0.5;
      }
  });
  const its = opts.iterations ?? (out.length > 150 ? 220 : 300);
  const k: Record<ProgramStrength, number> = { muss: 0.08, soll: 0.03, nicht: -0.02 };
  const vx = new Float64Array(out.length);
  const vy = new Float64Array(out.length);
  const idx = new Map(out.map((n, i) => [n.id, i]));
  const maxR = Math.max(...out.map((n) => n.r));
  const cell = Math.max(2, maxR * 2 + gap);
  for (let it = 0; it < its; it++) {
    const t = 1 - it / its;
    vx.fill(0);
    vy.fill(0);
    // Kanten
    for (const e of edges) {
      const a = byId.get(e.a);
      const b = byId.get(e.b);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1e-6;
      const rest = a.r + b.r + gap * (e.staerke === 'nicht' ? 6 : 1);
      const f = (e.staerke === 'nicht' ? (d < rest * 2 ? k.nicht * (d - rest * 2) : 0) : k[e.staerke] * (d - rest)) * (e.vorschlag ? 0.5 : 1);
      const ia = idx.get(a.id)!;
      const ib = idx.get(b.id)!;
      vx[ia] += (f * dx) / d;
      vy[ia] += (f * dy) / d;
      vx[ib] -= (f * dx) / d;
      vy[ib] -= (f * dy) / d;
    }
    // Zusammenhalt der Bereiche (offene Bereiche: Räume zum Schwerpunkt ihres Bereichs) und schwach zur Mitte
    const cen = new Map<string, { x: number; y: number; n: number }>();
    for (const n of out) {
      const c = cen.get(n.bereich) ?? { x: 0, y: 0, n: 0 };
      c.x += n.x;
      c.y += n.y;
      c.n++;
      cen.set(n.bereich, c);
    }
    out.forEach((n, i) => {
      const c = cen.get(n.bereich)!;
      if (c.n > 1) {
        vx[i] += ((c.x / c.n - n.x) * 0.02);
        vy[i] += ((c.y / c.n - n.y) * 0.02);
      }
      vx[i] -= n.x * 0.004;
      vy[i] -= n.y * 0.004;
    });
    // Abstoßung und Überlappung über ein Gitter
    const grid = new Map<string, number[]>();
    out.forEach((n, i) => {
      const g = `${Math.floor(n.x / cell)},${Math.floor(n.y / cell)}`;
      const l = grid.get(g);
      if (l) l.push(i);
      else grid.set(g, [i]);
    });
    out.forEach((n, i) => {
      const gx = Math.floor(n.x / cell);
      const gy = Math.floor(n.y / cell);
      for (let ox = -1; ox <= 1; ox++)
        for (let oy = -1; oy <= 1; oy++)
          for (const j of grid.get(`${gx + ox},${gy + oy}`) ?? []) {
            if (j <= i) continue;
            const m = out[j]!;
            const dx = m.x - n.x;
            const dy = m.y - n.y;
            const d = Math.hypot(dx, dy) || 1e-6;
            const min = n.r + m.r + gap;
            if (d >= min * 1.6) continue;
            const push = d < min ? (min - d) * 0.5 : (min * 1.6 - d) * 0.02;
            const ux = dx / d;
            const uy = dy / d;
            vx[i] -= ux * push;
            vy[i] -= uy * push;
            vx[j] += ux * push;
            vy[j] += uy * push;
          }
    });
    out.forEach((n, i) => {
      if (n.pin) return;
      const lim = cell * (0.2 + t);
      n.x += Math.max(-lim, Math.min(lim, vx[i]!));
      n.y += Math.max(-lim, Math.min(lim, vy[i]!));
    });
  }
  // letzte Runden: nur Überlappungen lösen (Kreise berühren sich nicht)
  for (let it = 0; it < 200; it++) {
    let moved = false;
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i]!;
        const b = out[j]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 1e-6;
        const min = a.r + b.r + gap * 0.5;
        if (d >= min) continue;
        moved = true;
        const push = (min - d) / 2 + 1e-3;
        const ux = dx / d;
        const uy = dy / d;
        const wa = a.pin ? 0 : b.pin ? 2 : 1;
        const wb = b.pin ? 0 : a.pin ? 2 : 1;
        a.x -= ux * push * wa;
        a.y -= uy * push * wa;
        b.x += ux * push * wb;
        b.y += uy * push * wb;
      }
    if (!moved) break;
  }
  return out;
}

// ── Bilanz ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Soll gegen Ist: NUF des Programms gegen die NUF des Baukörpers (Gebäude mit der Programmnutzung, sonst alle) */
export function programBalance(p: Program, istNuf: number): { soll: number; ist: number; diff: number; share: number; floorsMore: number | null } {
  const soll = programArea(p);
  const diff = istNuf - soll;
  return { soll, ist: istNuf, diff, share: soll > 0 ? istNuf / soll : 0, floorsMore: null };
}
