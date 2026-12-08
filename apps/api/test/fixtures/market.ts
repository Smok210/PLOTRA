// Echte Antworten des Zensusatlas-WMS (Dresden-Neustadt, 13.7358/51.0638), abgefragt 19.11.2026 – für market.test.ts und suitability.test.ts
import zlib from 'node:zlib';
import type { SiteDeps } from '../../src/lib/site/types.js';
import type { ZensusDbDeps } from '../../src/lib/site/zensusDb.js';

export const ZENSUS_MARKET_100M = [
  '@Durchschnittliche_Nettokaltmiete_100mdurchschnMieteQM;DurchschnMieteQM_ZW_MWKS;OBJECTID_1;6,36;Null;1469368;',
  '@Leerstandsquote_100mLeerstQuote;LeerstQuote_ZW_VZKS;OBJECTID_1;0;Null;1469368;',
  '@Marktaktive_Leerstandsquote_100mMALeerstQoute;MALeerstQoute_ZW_VZKS;OBJECTID_1;0;Null;1469368;',
  '@Eigentuemerquote_100mEigentuemerquote;Eigentuemerquote_ZW_VZKS;OBJECTID_1;0;Null;1469368;',
  '@Wohnfläche_je_Wohnung_100mDurchschnFlaechejeWohn;DurchschnFlaechejeWohn_ZW_MWKS;OBJECTID_1;73,2;Null;1469368;',
].join('\n');
export const ZENSUS_MARKET_1KM = [
  '@Durchschnittliche_Nettokaltmiete_1kmDurchschnMieteQM;DurchschnMieteQM_ZW_MWKS;OBJECTID_1;10,66;Null;111778;',
  '@Leerstandsquote_1kmLeerstQuote;LeerstQuote_ZW_VZKS;OBJECTID_1;10,91;Null;111778;',
  '@Marktaktive_Leerstandsquote_1kmMALeerstQoute;MALeerstQoute_ZW_VZKS;OBJECTID_1;6,1;Null;111778;',
  '@Eigentuemerquote_1kmEigentuemerquote;Eigentuemerquote_ZW_VZKS;OBJECTID_1;8,52;Null;111778;',
  '@Wohnfläche_je_Wohnung_1kmDurchschnFlaechejeWohn;DurchschnFlaechejeWohn_ZW_MWKS;OBJECTID_1;54,2;Null;111778;',
].join('\n');
/** 10-km-Ebene: OBJECTID steht hier zuerst */
export const ZENSUS_MARKET_10KM = [
  '@Durchschnittliche_Nettokaltmiete_10kmOBJECTID;DurchschnMieteQM;DurchschnMieteQM_ZW_MWKS;1925;7,2;Null;',
  '@Leerstandsquote_10kmOBJECTID;LeerstQuote;LeerstQuote_ZW_VZKS;1925;3,83;Null;',
  '@Marktaktive_Leerstandsquote_10kmOBJECTID;MALeerstQoute;MALeerstQoute_ZW_VZKS;1925;2,4;Null;',
  '@Eigentuemerquote_10kmOBJECTID;Eigentuemerquote;Eigentuemerquote_ZW_VZKS;1925;12,21;Null;',
  '@Wohnfläche_je_Wohnung_10kmOBJECTID;DurchschnFlaechejeWohn;DurchschnFlaechejeWohn_ZW_MWKS;1925;70,5;Null;',
].join('\n');

/** Echte Antwort des BKG-WFS VG250 (Gemeinden) für denselben Punkt, abgefragt 20.11.2026 mit vg250Url() */
export const VG250_DRESDEN =
  '{"type":"FeatureCollection","features":[{"type":"Feature","id":"vg250_gem.9891","geometry":null,"properties":{"gf":4,"ars":"146120000000","ags":"14612000","gen":"Dresden"},"bbox":[820869.2128,5658120.1262,847949.7096,5680303.1211]}],"totalFeatures":1,"numberMatched":1,"numberReturned":1,"timeStamp":"2026-11-20T07:31:42.188Z","crs":null}';
/** Echte Antwort für Radebeul (13.6398/51.1036): kreisangehörige Gemeinde im Landkreis Meißen */
export const VG250_RADEBEUL =
  '{"type":"FeatureCollection","features":[{"type":"Feature","id":"vg250_gem.10016","geometry":null,"properties":{"gf":4,"ars":"146270210210","ags":"14627210","gen":"Radebeul"},"bbox":[820848.4735,5670156.4992,829049.5923,5675938.3653]}],"totalFeatures":1,"numberMatched":1,"numberReturned":1,"timeStamp":"2026-11-20T07:31:42.303Z","crs":null}';
/** Echte Antwort außerhalb Deutschlands (Nordsee) */
export const VG250_NONE = '{"type":"FeatureCollection","features":[],"totalFeatures":0,"numberMatched":0,"numberReturned":0,"timeStamp":"2026-11-20T07:31:42.393Z","crs":null}';

/** Ersatzdienst: Antwort je Zellgröße (aus den Layernamen der Anfrage), VG250 → Dresden */
export const fakeMarketFetch: SiteDeps['fetch'] = async (url) => {
  const text = /wfs_vg250/.test(url) ? VG250_DRESDEN : /_10km/.test(url) ? ZENSUS_MARKET_10KM : /_1km/.test(url) ? ZENSUS_MARKET_1KM : /_100m/.test(url) ? ZENSUS_MARKET_100M : '';
  return { ok: !!text, status: text ? 200 : 404, text: async () => text };
};

/* ------------------------------------------------------------------ */
/* Zensus-Datenbank (GENESIS REST 2020, tablefile, Format ffcsv)        */
/* ------------------------------------------------------------------ */
// Kopfzeile und Zeilenaufbau wie in echten Antworten derselben Schnittstelle (pystatis-Aufzeichnungen 1000A-0000 und 4000W-2030,
// ergebnisse.zensus2022.de, März 2026: Gemeinden als GEOGM4 mit ARS 12 Stellen, Dezimalkomma, Antwort als ZIP). Die ZAHLEN sind
// ERFUNDEN (ohne Zugang nicht abrufbar) – sie prüfen nur das Lesen, nicht die Werte.
const FF_HEAD = 'statistics_code;statistics_label;time_code;time_label;time;1_variable_code;1_variable_label;1_variable_attribute_code;1_variable_attribute_label;value;value_unit;value_variable_code;value_variable_label';
const FF_STAT = '4000W;Wohnungen (Gebietsstand 15.05.2022);STAG;Stichtag;2022-05-15';
const REG: Record<string, string> = {
  GEOGM4: 'GEOGM4;Gemeinden (Gebietsstand 15.05.2022);146120000000;Dresden, Stadt',
  GEOGM4_RB: 'GEOGM4;Gemeinden (Gebietsstand 15.05.2022);146270210210;Radebeul, Stadt',
  GEOLK4: 'GEOLK4;Landkreise u. krsfr. Städte (Stand 15.05.22);14627;Meißen, Landkreis',
  GEOLK4_DD: 'GEOLK4;Landkreise u. krsfr. Städte (Stand 15.05.22);14612;Dresden, Stadt',
  GEODL1: 'GEODL1;Deutschland;DG;Deutschland',
};
/** erfundene Werte je Ebene: [Miete, Leerstand %, marktaktiv %, Eigentum %, Wohnfläche] */
export const ZDB_VALUES: Record<string, [string, string, string, string, string]> = {
  GEOGM4: ['6,95', '4,2', '2,9', '14,8', '62,4'],
  GEOGM4_RB: ['7,40', '3,1', '1,8', '38,5', '78,0'],
  GEOLK4: ['6,10', '6,8', '4,0', '45,1', '84,2'],
  GEOLK4_DD: ['6,95', '4,2', '2,9', '14,8', '62,4'],
  GEODL1: ['7,28', '4,3', '2,5', '43,6', '94,4'],
};
export function ffcsvFor(table: string, reg: string): string {
  const r = REG[reg]!;
  const v = ZDB_VALUES[reg]!;
  const row = (value: string, unit: string, code: string, label: string) => `${FF_STAT};${r};${value};${unit};${code};${label}`;
  const rows: Record<string, string[]> = {
    '4000W-0001': [row(v[1], 'Prozent', 'WHG009', 'Leerstandsquote'), row(v[3], 'Prozent', 'WHG007', 'Eigentumsquote')],
    '4000W-0002': [row(v[2], 'Prozent', 'WHG014', 'Marktaktive Leerstandsquote (Geschosswohnungen)')],
    '4000W-0003': [row(v[4], 'qm', 'WHG008', 'Durchschnittliche Wohnfläche je Wohnung'), row('3,9', 'Anzahl', 'WHG011', 'Durchschnittliche Anzahl der Räume je Wohnung')],
    '4000W-0004': [row(v[0], 'EUR', 'WHG010', 'Durchschnittliche Nettokaltmiete')],
  };
  return [FF_HEAD, ...rows[table]!].join('\n') + '\n';
}

/** Tabelle mit zweitem Merkmal: nur „Insgesamt“ (leerer Ausprägungscode) zählt; Geheimhaltung „/“ fehlt; value_q-Spalte am Ende */
export const FFCSV_TWO_DIMS = [
  'statistics_code;statistics_label;time_code;time_label;time;1_variable_code;1_variable_label;1_variable_attribute_code;1_variable_attribute_label;2_variable_code;2_variable_label;2_variable_attribute_code;2_variable_attribute_label;value;value_unit;value_variable_code;value_variable_label;value_q',
  `${FF_STAT};${REG.GEOGM4};GEBTP2;Gebäudetyp (Größe);GEB-EIN-FREI;Freistehendes Einfamilienhaus;9,80;EUR;WHG010;Durchschnittliche Nettokaltmiete;e`,
  `${FF_STAT};${REG.GEOGM4};GEBTP2;Gebäudetyp (Größe);;Insgesamt;6,95;EUR;WHG010;Durchschnittliche Nettokaltmiete;e`,
  `${FF_STAT};${REG.GEOGM4};GEBTP2;Gebäudetyp (Größe);;Insgesamt;/;Prozent;WHG009;Leerstandsquote;`,
  `${FF_STAT};GEOGM4;Gemeinden (Gebietsstand 15.05.2022);146120001001;Andere Gemeinde;GEBTP2;Gebäudetyp (Größe);;Insgesamt;11,0;Prozent;WHG007;Eigentumsquote;e`,
  '__________',
  'Stand: 20.11.2026',
].join('\n');

/** Echte Fehlerantwort der Schnittstelle ohne gültigen Zugang (HTTP 401, abgefragt 20.11.2026) */
export const GENESIS_ERROR_15 =
  '{"Code":15,"Content":"Sie sind nicht berechtigt diesen Service aufzurufen oder der Header Ihres Requests enthält nicht alle notwendigen Angaben, sodass Ihre Zugangsdaten nicht erkannt werden.","Type":"ERROR"}';

/** kleines ZIP (eine Datei, Deflate) wie die Antworten der Zensus-Datenbank */
export function zipOne(name: string, text: string): Buffer {
  const data = Buffer.from(text, 'utf8');
  const comp = zlib.deflateRawSync(data);
  const nameBuf = Buffer.from(name);
  const crc = zlib.crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0808, 6); // Datendeskriptor-Flag wie in den echten Antworten: Größen im lokalen Kopf 0
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(nameBuf.length, 26);
  const desc = Buffer.alloc(16);
  desc.writeUInt32LE(0x08074b50, 0);
  desc.writeUInt32LE(crc, 4);
  desc.writeUInt32LE(comp.length, 8);
  desc.writeUInt32LE(data.length, 12);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(0x0808, 8);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(crc, 16);
  cd.writeUInt32LE(comp.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(nameBuf.length, 28);
  cd.writeUInt32LE(0, 42);
  const cdStart = local.length + nameBuf.length + comp.length + desc.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(cd.length + nameBuf.length, 12);
  end.writeUInt32LE(cdStart, 16);
  return Buffer.concat([local, nameBuf, comp, desc, cd, nameBuf, end]);
}

export interface ZdbCall {
  body: URLSearchParams;
  headers: Record<string, string>;
}
/** Ersatz für die Zensus-Datenbank: Antwort je Tabelle und Ebene als ZIP; Aufrufe werden mitgeschrieben (ohne Zugangsdaten zu prüfen) */
export function fakeZensusDb(opts: { radebeul?: boolean; status?: number; error?: string } = {}) {
  const calls: ZdbCall[] = [];
  const deps: ZensusDbDeps = {
    timeoutMs: 1000,
    fetch: async (_url, init) => {
      const body = new URLSearchParams(init.body);
      calls.push({ body, headers: init.headers });
      const send = (status: number, buf: Buffer, type: string) => ({ ok: status < 400, status, headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? type : null) }, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer });
      if (opts.error) return send(opts.status ?? 401, Buffer.from(opts.error), 'application/json');
      const rv = body.get('regionalvariable')!;
      const key = body.get('regionalkey') ?? '';
      const reg = rv === 'GEODL1' ? 'GEODL1' : rv === 'GEOGM4' ? (key === '146270210210' ? 'GEOGM4_RB' : 'GEOGM4') : key.startsWith('14612') ? 'GEOLK4_DD' : 'GEOLK4';
      return send(200, zipOne(`${body.get('name')}_1773175669890_de_flat.csv`, '﻿' + ffcsvFor(body.get('name')!, reg)), 'application/zip');
    },
  };
  return { deps, calls };
}
