/**
 * Eignungsprofil Stufe 3 (Dok. 60): Besonnung des Baufelds (synthetische Gebäude), Querungen auf dem Schulweg (synthetisches Netz
 * mit Querungsknoten), GTFS-Import und Zählung (kleiner Feed mit Kalenderausnahmen als ZIP), Plan-Datei mit Querungshilfen und
 * die Gewichte der neuen Kriterien.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeGtfsDb, gtfsDepartures, gtfsInfo, gtfsMapStops, gtfsStationsAround, importGtfsZip, parseCsvLine, serviceActive, transitModeOf } from '../src/lib/site/gtfs.js';
import { closePlanDb, CROSSING_ISLAND, CROSSING_MARKED, CROSSING_PLAIN, CROSSING_SIGNALS, crossingFlags, importPlanGeojsonSeq, planCrossingsAround, planIncomplete } from '../src/lib/site/planDb.js';
import { computePlotSun, sunGrid } from '../src/lib/site/plotSun.js';
import { countRouteCrossings, mainRoadChains, type CrossingNode, type SchoolRouteStreet } from '../src/lib/site/schoolRoute.js';
import { computeProfile, PROFILES, SCHOOL_SECURED_PENALTY, type SuitabilityInputs } from '../src/lib/site/suitability.js';
import { zipEntries } from '../src/lib/site/zipStream.js';
import { nameScore, transitStopInfo } from '../src/lib/site/transitStop.js';
import { withTransitStops } from '../src/lib/site/siteMap.js';
import { localFrame } from '../src/lib/site/geo.js';
import type { MapPoi } from '../src/lib/site/mapTypes.js';
import { Readable } from 'node:stream';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-stage3-'));
afterAll(() => {
  closeGtfsDb();
  closePlanDb();
  fs.rmSync(tmp, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ */
/* Besonnung                                                           */
/* ------------------------------------------------------------------ */

const rect = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const DRESDEN = { lat: 51.06, lon: 13.74 };

describe('Besonnung des Baufelds', () => {
  const plot = rect(-20, -20, 20, 20);

  it('Raster 5–8 m im Grundstück, kleines Grundstück wenigstens ein Punkt', () => {
    const g = sunGrid(plot);
    expect(g.spacing).toBe(5);
    expect(g.pts.length).toBeGreaterThanOrEqual(49);
    expect(g.pts.every((p) => Math.abs(p.x) <= 20 && Math.abs(p.y) <= 20)).toBe(true);
    const big = sunGrid(rect(0, 0, 200, 200));
    expect(big.spacing).toBe(8);
    expect(sunGrid(rect(0, 0, 2, 2)).pts).toHaveLength(1);
  });

  it('freies Feld: alle Punkte über den Schwellen, Stunden = möglich (DIN 5034-1, Sonne ≥ 6°)', () => {
    const s = computePlotSun(plot, [{ polygon: rect(500, 500, 510, 510), height: 10 }], DRESDEN.lat, DRESDEN.lon, 'context');
    expect(s.march.share).toBe(1);
    expect(s.winter.share).toBe(1);
    expect(s.march.meanHours).toBeCloseTo(s.march.freeHours, 1);
    // 21.3. rund 10,7 h, 21.12. rund 5,8 h über 6° in Dresden
    expect(s.march.freeHours).toBeGreaterThan(10);
    expect(s.march.freeHours).toBeLessThan(11.5);
    expect(s.winter.freeHours).toBeGreaterThan(5);
    expect(s.winter.freeHours).toBeLessThan(6.5);
    expect(s.buildings).toBe(0);
  });

  it('hohe Zeile im Süden verschattet im Winter fast alles, im März weniger; Gebäude im Norden kaum', () => {
    const south = computePlotSun(plot, [{ polygon: rect(-60, -40, 60, -25), height: 25 }], DRESDEN.lat, DRESDEN.lon, 'context');
    const north = computePlotSun(plot, [{ polygon: rect(-60, 25, 60, 40), height: 25 }], DRESDEN.lat, DRESDEN.lon, 'context');
    expect(south.winter.meanHours).toBeLessThan(1.5);
    expect(south.winter.share).toBeLessThan(0.2);
    expect(south.march.meanHours).toBeGreaterThan(south.winter.meanHours);
    expect(north.winter.share).toBe(1);
    expect(north.march.meanHours).toBeGreaterThan(south.march.meanHours + 2);
  });

  it('Bestand auf dem Grundstück zählt nicht (wird überplant)', () => {
    const s = computePlotSun(plot, [{ polygon: rect(-10, -10, 10, 10), height: 30 }], DRESDEN.lat, DRESDEN.lon, 'context');
    expect(s.onPlot).toBe(1);
    expect(s.buildings).toBe(0);
    expect(s.winter.share).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Schulweg                                                            */
/* ------------------------------------------------------------------ */

describe('Schulweg: Querungen von Hauptstraßen', () => {
  // Hauptstraße entlang y = 0 (in zwei OSM-Stücken), Nebenstraße x = 0
  const main: SchoolRouteStreet[] = [
    { pts: [{ x: -300, y: 0 }, { x: 0, y: 0 }], cls: 'primary', name: 'Hauptstraße' },
    { pts: [{ x: 0, y: 0 }, { x: 300, y: 0 }], cls: 'primary', name: 'Hauptstraße' },
    { pts: [{ x: 0, y: -300 }, { x: 0, y: 300 }], cls: 'residential', name: 'Nebenweg' },
  ];
  const across = [{ x: 50, y: -100 }, { x: 50, y: 100 }];

  it('Stücke derselben Straße werden zu einem Zug verbunden', () => {
    const ch = mainRoadChains(main);
    expect(ch).toHaveLength(1);
    expect(ch[0]!.pts).toHaveLength(3);
  });

  it('Weg quer über die Straße: eine Querung; ohne Knoten ungesichert, mit Ampel/Zebra/Insel gesichert', () => {
    expect(countRouteCrossings(across, main, [])).toMatchObject({ unsecured: 1, secured: 0, crossings: [{ street: 'Hauptstraße', cls: 'primary', aid: 'none' }] });
    const at = (flags: number, x = 52): CrossingNode[] => [{ p: { x, y: 0 }, flags }];
    expect(countRouteCrossings(across, main, at(CROSSING_SIGNALS)).crossings[0]!.aid).toBe('signals');
    expect(countRouteCrossings(across, main, at(CROSSING_MARKED)).crossings[0]!.aid).toBe('marked');
    expect(countRouteCrossings(across, main, at(CROSSING_ISLAND)).crossings[0]!.aid).toBe('island');
    expect(countRouteCrossings(across, main, at(CROSSING_PLAIN)).crossings[0]!.aid).toBe('none');
    // Zebrastreifen zu weit weg (> 20 m) zählt nicht; Kreuzungsampel bis 30 m
    expect(countRouteCrossings(across, main, at(CROSSING_MARKED, 80)).crossings[0]!.aid).toBe('none');
    expect(countRouteCrossings(across, main, at(CROSSING_SIGNALS, 75)).crossings[0]!.aid).toBe('signals');
  });

  it('Weg auf der Straße entlang: Abzweig auf derselben Seite quert nicht, auf der anderen Seite schon', () => {
    const same = [{ x: -100, y: -60 }, { x: -100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: -60 }];
    const other = [{ x: -100, y: -60 }, { x: -100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }];
    expect(countRouteCrossings(same, main, []).crossings).toHaveLength(0);
    expect(countRouteCrossings(other, main, []).crossings).toHaveLength(1);
  });

  it('Nebenstraßen, Brücken und Unterführungen zählen nicht; Richtungsfahrbahnen sind eine Querung', () => {
    const side = [{ x: -50, y: 50 }, { x: 50, y: 50 }];
    expect(countRouteCrossings(side, main, []).crossings).toHaveLength(0);
    const bridged = [...main, { pts: [{ x: 50, y: -20 }, { x: 50, y: 20 }], cls: 'path' as const, bridge: true }];
    expect(countRouteCrossings(across, bridged, []).crossings).toHaveLength(0);
    const dual: SchoolRouteStreet[] = [
      { pts: [{ x: -300, y: 0 }, { x: 300, y: 0 }], cls: 'secondary', name: 'Allee' },
      { pts: [{ x: 300, y: 12 }, { x: -300, y: 12 }], cls: 'secondary', name: 'Allee' },
    ];
    // gesichert nur, wenn beide Fahrbahnen gesichert sind
    expect(countRouteCrossings(across, dual, [])).toMatchObject({ unsecured: 1, secured: 0 });
    expect(countRouteCrossings(across, dual, [{ p: { x: 50, y: 0 }, flags: CROSSING_MARKED }, { p: { x: 50, y: 12 }, flags: CROSSING_MARKED }])).toMatchObject({ unsecured: 0, secured: 1 });
  });

  it('Querungshilfe aus OSM-Tags', () => {
    expect(crossingFlags({ highway: 'traffic_signals' })).toBe(CROSSING_SIGNALS);
    expect(crossingFlags({ highway: 'crossing', crossing: 'traffic_signals' })).toBe(CROSSING_SIGNALS);
    expect(crossingFlags({ highway: 'crossing', crossing: 'uncontrolled', crossing_ref: 'zebra' })).toBe(CROSSING_MARKED);
    expect(crossingFlags({ highway: 'crossing', crossing: 'unmarked', 'crossing:island': 'yes' })).toBe(CROSSING_ISLAND);
    expect(crossingFlags({ highway: 'crossing', crossing: 'unmarked' })).toBe(CROSSING_PLAIN);
    expect(crossingFlags({ crossing: 'no' })).toBe(0);
    expect(crossingFlags({ amenity: 'bench' })).toBe(0);
  });

  it('Note: Kurve der ungesicherten Querungen, je gesicherter Querung Abzug; ohne Querungsdaten fehlt das Kriterium', () => {
    const base = (sr: SuitabilityInputs['schoolRoute'], extra: Partial<SuitabilityInputs> = {}): SuitabilityInputs => ({ location: null, environment: null, planning: null, schoolRoute: sr, ...extra });
    const sr = (unsecured: number, secured: number) => ({
      school: { poiId: 'n1', name: 'Grundschule', length: 700, minutes: 9 },
      crossings: [...Array(unsecured).fill({ aid: 'none' }), ...Array(secured).fill({ aid: 'signals' })],
      unsecured,
      secured,
      source: { id: 'school-route', name: 'OSM' },
    });
    const score = (u: number, s: number) => computeProfile('family', base(sr(u, s))).subAreas[0]!.criteria.find((c) => c.id === 'school_route')!.score;
    expect(score(0, 0)).toBe(100);
    expect(score(0, 2)).toBe(100 - 2 * SCHOOL_SECURED_PENALTY);
    expect(score(1, 0)).toBe(50);
    expect(score(2, 1)).toBe(20 - SCHOOL_SECURED_PENALTY);
    expect(score(3, 0)).toBe(0);
    const miss = computeProfile('family', base(null, { schoolRouteMissing: 'no-crossing-data' })).subAreas[0]!.criteria.find((c) => c.id === 'school_route')!;
    expect(miss).toMatchObject({ score: null, missing: 'no-crossing-data' });
    // nur Familie
    expect(PROFILES.compact.location.some((d) => d.id === 'school_route')).toBe(false);
    expect(PROFILES.senior.location.some((d) => d.id === 'school_route')).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Plan-Datei: Querungshilfen                                          */
/* ------------------------------------------------------------------ */

describe('Plan-Datei mit Querungshilfen', () => {
  it('Knoten werden importiert und um einen Punkt abgefragt; ältere Dateien gelten als unvollständig', async () => {
    const file = path.join(tmp, 'plan.sqlite');
    const feats = [
      { type: 'Feature', geometry: { type: 'Point', coordinates: [13.74, 51.06] }, properties: { '@id': 1, highway: 'traffic_signals' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [13.7402, 51.0601] }, properties: { '@id': 2, highway: 'crossing', crossing: 'zebra' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [13.9, 51.2] }, properties: { '@id': 3, highway: 'crossing', crossing: 'unmarked' } },
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [[13.739, 51.06], [13.741, 51.06]] }, properties: { '@id': 4, highway: 'primary' } },
    ];
    const stats = await importPlanGeojsonSeq(Readable.from(feats.map((f) => JSON.stringify(f) + '\n')), file, { osmDate: '2026-11-19' });
    expect(stats.crossings).toBe(3);
    const near = planCrossingsAround(file, [13.74, 51.06], 200)!;
    expect(near.map((c) => c[2]).sort()).toEqual([CROSSING_SIGNALS, CROSSING_MARKED].sort());
    expect(planIncomplete({ routes: '5', holes: '1' })).toBe(true);
    expect(planIncomplete({ routes: '5', holes: '1', crossings: '1' })).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* GTFS                                                                */
/* ------------------------------------------------------------------ */

/** kleines ZIP (Deflate) ohne Werkzeug */
function writeZip(file: string, files: Record<string, string>) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const comp = zlib.deflateRawSync(data);
    const nm = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc32(data), 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nm.length, 26);
    parts.push(lh, nm, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc32(data), 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nm.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nm);
    offset += 30 + nm.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...parts, cd, end]));
}

describe('GTFS: Import und Zählung', () => {
  const zip = path.join(tmp, 'feed.zip');
  const db = path.join(tmp, 'gtfs.sqlite');
  beforeAll(async () => {
    // Stichtag-Suche ab Mo 23.11.2026: Di 24.11. hat wegen Ausnahme weniger Fahrten → Mi 25.11. gewinnt
    writeZip(zip, {
      'routes.txt': 'route_id,route_short_name,route_long_name,route_type\nT7,7,,0\nB61,61,,3\nS1,S1,,2\nICE,ICE 1,,2\nBX,77,,700\n',
      'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,0,0,20261101,20261231\nSA,0,0,0,0,0,1,0,20261101,20261231\n',
      'calendar_dates.txt': 'service_id,date,exception_type\nWK,20261124,2\nSA,20261125,1\n',
      'trips.txt': 'route_id,service_id,trip_id\nT7,WK,t1\nT7,WK,t2\nT7,WK,t3\nB61,WK,b1\nS1,WK,s1\nICE,WK,i1\nT7,SA,x1\nBX,WK,bx\n',
      'stops.txt':
        'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\nP,"Markt, Mitte",51.0600,13.7400,1,\nP1,Markt Gleis 1,51.06001,13.74001,0,P\nP2,Markt Gleis 2,51.05999,13.73999,0,P\nQ,Schule,51.0610,13.7420,0,\nR,Fern,51.2000,13.9000,0,\n',
      'stop_times.txt': [
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence,stop_headsign,pickup_type,drop_off_type',
        // t1: 07:10 Markt → Schule (Schule ist Endhalt, zählt nicht)
        't1,07:10:00,07:10:00,P1,1,"Ziel, Nord",,',
        't1,07:15:00,07:15:00,Q,2,"Ziel, Nord",,',
        // t2: 8:50 (einstellige Stunde) Markt Gleis 2 → Schule
        't2,8:50:00,8:50:00,P2,1,,,',
        't2,8:55:00,8:55:00,Q,2,,,',
        // t3: 09:00 außerhalb des Fensters
        't3,09:00:00,09:00:00,P1,1,,,',
        't3,09:05:00,09:05:00,Q,2,,,',
        // b1: Bus hält an Schule 7:30 und Markt 7:40 (beide zählen außer dem Endhalt)
        'b1,07:30:00,07:30:00,Q,1,,,',
        'b1,07:40:00,07:40:00,P1,2,,,',
        'b1,07:50:00,07:50:00,R,3,,,',
        // s1: S-Bahn 7:20 an Markt, Ausstieg nur an R; Halt ohne Einstieg zählt nicht
        's1,07:20:00,07:20:00,P2,1,,,',
        's1,07:25:00,07:25:00,Q,2,,1,',
        's1,07:35:00,07:35:00,R,3,,,',
        // ICE (Fernverkehr) zählt nicht
        'i1,07:05:00,07:05:00,P1,1,,,',
        'i1,08:05:00,08:05:00,R,2,,,',
        // Samstagsfahrt, am Stichtag per Ausnahme zusätzlich
        'x1,07:45:00,07:45:00,P1,1,,,',
        'x1,07:50:00,07:50:00,Q,2,,,',
        // erweiterter Bus-Typ 700
        'bx,08:10:00,08:10:00,Q,1,,,',
        'bx,08:20:00,08:20:00,R,2,,,',
      ].join('\n') + '\n',
    });
    await importGtfsZip(zip, db, { lastModified: 'Sat, 14 Nov 2026 09:28:10 GMT' }, { from: new Date(Date.UTC(2026, 10, 23)) });
  });

  it('ZIP-Verzeichnis und CSV mit Anführungszeichen', () => {
    expect(zipEntries(zip).map((e) => e.name)).toContain('stop_times.txt');
    expect(parseCsvLine('a,"b, c",,"d ""e"""')).toEqual(['a', 'b, c', '', 'd "e"']);
  });

  it('Verkehrsmittel aus route_type, Fernverkehr ausgenommen', () => {
    expect(transitModeOf(0)).toBe('tram');
    expect(transitModeOf(900)).toBe('tram');
    expect(transitModeOf(3)).toBe('bus');
    expect(transitModeOf(700)).toBe('bus');
    expect(transitModeOf(2, 'S1')).toBe('rail');
    expect(transitModeOf(2, 'RE 50')).toBe('rail');
    expect(transitModeOf(2, 'ICE 1')).toBeNull();
    expect(transitModeOf(2, 'IC 2049')).toBeNull();
    expect(transitModeOf(1)).toBe('subway');
    expect(transitModeOf(4)).toBe('other');
  });

  it('Kalender: Wochentag und Zeitraum, Ausnahmen fügen hinzu bzw. nehmen weg', () => {
    const wk = { days: [true, true, true, true, true, false, false], start: '20261101', end: '20261231' };
    expect(serviceActive(wk, undefined, '20261125')).toBe(true);
    expect(serviceActive(wk, new Map([['20261124', 2]]), '20261124')).toBe(false);
    expect(serviceActive(wk, undefined, '20261128')).toBe(false);
    expect(serviceActive(undefined, new Map([['20261128', 1]]), '20261128')).toBe(true);
    expect(serviceActive(wk, undefined, '20270105')).toBe(false);
  });

  it('Stichtag mit den meisten Fahrten; Abfahrten 7–9 Uhr je Station ohne Endhalt, ohne Halt ohne Einstieg, ohne Fernverkehr', () => {
    expect(gtfsInfo(db)?.refDate).toBe('2026-11-25');
    const st = gtfsStationsAround(db, [13.74, 51.06], 500)!;
    const markt = st.find((s) => s.name === 'Markt, Mitte')!;
    const schule = st.find((s) => s.name === 'Schule')!;
    expect(markt).toBeTruthy();
    // Bahnsteige zur Station zusammengefasst
    expect(st.filter((s) => s.name?.startsWith('Markt'))).toHaveLength(1);
    const m = gtfsDepartures(db, [markt.id]);
    // t1, t2 (Tram), b1 (Bus), s1 (S-Bahn), x1 (Samstagsfahrt per Ausnahme); nicht t3 (9:00), nicht i1 (ICE)
    expect(m.map((d) => d.trip).length).toBe(5);
    expect(m.filter((d) => d.mode === 'tram').length).toBe(3);
    expect(m.filter((d) => d.mode === 'rail').map((d) => d.line)).toEqual(['S1']);
    // Schule: b1 7:30 und bx 8:10 (Typ 700); t1/t2 enden dort, s1 ohne Einstieg
    const s = gtfsDepartures(db, [schule.id]);
    expect(s.map((d) => d.mode).sort()).toEqual(['bus', 'bus']);
    // beide Stationen: je Fahrt einmal (b1 fährt beide an)
    expect(gtfsDepartures(db, [markt.id, schule.id])).toHaveLength(6);
  });

  it('Haltestelle im Plan: Linien mit Takt, Name vor Entfernung, ohne Station in der Nähe none', () => {
    expect(nameScore('Dresden, Markt Mitte', 'Markt, Mitte')).toBe(1);
    expect(nameScore('Schule', 'Markt, Mitte')).toBe(0);
    // Klick zwischen beiden Stationen, näher an „Schule“, Name „Markt“: Markt gewinnt
    const r = transitStopInfo(db, [13.7415, 51.0607], 'Markt Mitte')!;
    expect(r.info?.name).toBe('Markt, Mitte');
    const lines = r.info!.lines;
    // S-Bahn vor Straßenbahn vor Bus; Tram 7: t1, t2, x1 = 3 Abfahrten in 2 h → 1,5/h, je Richtung 0,75/h → kein Takt
    expect(lines.map((l) => `${l.mode} ${l.name}`)).toEqual(['rail S1', 'tram 7', 'bus 61']);
    expect(lines[1]).toMatchObject({ perHour: 1.5, everyMin: null });
    expect(r.info!.perHour).toBe(2.5);
    // ohne Namen: die nächste
    expect(transitStopInfo(db, [13.7419, 51.0609])!.info?.name).toBe('Schule');
    expect(transitStopInfo(db, [13.8, 51.1])!.info).toBeNull();
    // OSM-Halt, den der Fahrplan nicht kennt (nur bei Umleitungen bedient): keine fremden Abfahrten der nächsten Station …
    expect(transitStopInfo(db, [13.7414, 51.0612], 'Eisenbahnstraße')!.info).toBeNull();
    // … außer die Station liegt praktisch am Punkt (anders geschriebener Name)
    expect(transitStopInfo(db, [13.7419, 51.0609], 'Eisenbahnstraße')!.info?.name).toBe('Schule');
    expect(transitStopInfo(path.join(tmp, 'fehlt.sqlite'), [13.74, 51.06])).toBeNull();
  });

  it('Haltestellen im Plan aus dem Fahrplan: Verkehrsmittel und Linien; OSM-Halte ersetzt, OSM-Name bei Übereinstimmung', () => {
    const st = gtfsMapStops(db, [13.74, 51.06], 500)!;
    const markt = st.find((s) => s.name === 'Markt, Mitte')!;
    expect(markt.modes).toContain('tram');
    expect(markt.lines.tram).toEqual(['7']);
    expect(markt.lines.rail).toEqual(['S1']);
    expect(st.find((s) => s.name === 'Schule')!.modes).toEqual(['bus']);
    // Fern liegt außerhalb
    expect(st.some((s) => s.name === 'Fern')).toBe(false);
    const f = localFrame([13.74, 51.06]);
    const to = (p: [number, number]) => f.to(p);
    const osm: MapPoi[] = [
      { id: 'o1', category: 'tram', group: 'mobility', name: 'Markt Mitte', at: [3, 2], air: 3 },
      { id: 'o2', category: 'tram', group: 'mobility', name: 'Eisenbahnstraße', at: [100, 120], air: 150 },
      { id: 'o3', category: 'school', group: 'education', name: 'Grundschule', at: [50, 50], air: 60 },
    ];
    const pois = withTransitStops(osm, st, to, [{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }], 1600);
    const stops = pois.filter((p) => p.group === 'mobility');
    // Eisenbahnstraße (nur OSM) fällt weg; Markt mit S-Bahn → Bahn, Name aus OSM, Lage aus dem Fahrplan; Schule als Bushalt
    expect(stops.map((p) => `${p.category} ${p.name}`).sort()).toEqual(['bus Schule', 'rail Markt Mitte']);
    const m = stops.find((p) => p.category === 'rail')!;
    expect(Math.hypot(m.at[0], m.at[1])).toBeLessThan(1);
    expect(m.lines).toEqual(['S1']);
    expect(pois.some((p) => p.category === 'school')).toBe(true);
    // ohne Fahrplan bleibt OSM
    expect(withTransitStops(osm, null, to, [], 1600)).toBe(osm);
  });

  it('Zusatzfeed: Station gleichen Namens zusammengelegt, gleiche Abfahrt nicht doppelt, neue Station, Stichtag außerhalb → übersprungen', async () => {
    const extra = path.join(tmp, 'extra.zip');
    // VVO-artig: Straßenbahn 3 an „Markt Mitte“ (40 m neben P), Bus 61 um 7:40 an Markt (gibt es im Hauptfeed schon), neue Station Neumarkt
    writeZip(extra, {
      'routes.txt': 'route_id,route_short_name,route_long_name,route_type\nV3,3,,0\nV61,61,,3\n',
      'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nW,1,1,1,1,1,0,0,20261101,20261231\n',
      'trips.txt': 'route_id,service_id,trip_id\nV3,W,v1\nV3,W,v2\nV61,W,v3\n',
      'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\nM,Markt Mitte,51.06035,13.74,0,\nN,Neumarkt,51.0620,13.7380,0,\n',
      'stop_times.txt': [
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
        'v1,07:05:00,07:05:00,M,1',
        'v1,07:08:00,07:08:00,N,2',
        'v2,07:35:00,07:35:00,N,1',
        'v2,07:38:00,07:38:00,M,2',
        'v3,07:40:00,07:40:00,M,1',
        'v3,07:45:00,07:45:00,N,2',
      ].join('\n') + '\n',
    });
    const both = path.join(tmp, 'both.sqlite');
    await importGtfsZip([zip, extra], both, {}, { from: new Date(Date.UTC(2026, 10, 23)) });
    const st = gtfsStationsAround(both, [13.74, 51.06], 500)!;
    // Markt einmal (Zusatzstation auf die Hauptstation gelegt), Neumarkt neu
    expect(st.filter((s) => s.name?.startsWith('Markt'))).toHaveLength(1);
    expect(st.find((s) => s.name === 'Neumarkt')).toBeTruthy();
    const info = transitStopInfo(both, [13.74, 51.06], 'Markt')!.info!;
    // Hauptfeed 5 Abfahrten + Straßenbahn 3 (v1); v2 endet an Markt, v3 = b1 (61, 7:40) zählt nicht doppelt
    expect(info.lines.map((l) => `${l.mode} ${l.name}`)).toEqual(['rail S1', 'tram 3', 'tram 7', 'bus 61']);
    expect(info.perHour).toBe(3);
    closeGtfsDb();
    // Zusatzfeed, der den Stichtag nicht abdeckt
    const old = path.join(tmp, 'old.zip');
    writeZip(old, {
      'routes.txt': 'route_id,route_short_name,route_long_name,route_type\nX,9,,0\n',
      'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nW,1,1,1,1,1,0,0,20250101,20250131\n',
      'trips.txt': 'route_id,service_id,trip_id\nX,W,x\n',
      'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\nA,A,51.06,13.74\nB,B,51.07,13.75\n',
      'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nx,07:00:00,07:00:00,A,1\nx,07:05:00,07:05:00,B,2\n',
    });
    const skip = path.join(tmp, 'skip.sqlite');
    const stats = await importGtfsZip([zip, old], skip, {}, { from: new Date(Date.UTC(2026, 10, 23)) });
    // nur der Hauptfeed: Markt 5 + Schule 2
    expect(stats.departuresWindow).toBe(7);
    closeGtfsDb();
  });
});

/* ------------------------------------------------------------------ */
/* Gewichte                                                            */
/* ------------------------------------------------------------------ */

describe('Gewichte Stufe 3', () => {
  const w = (p: keyof typeof PROFILES, area: 'location' | 'environment', id: string) => PROFILES[p][area].find((d) => d.id === id)?.weight ?? 0;
  it('Takt: kompakt und Senioren am höchsten; Besonnung: Familie und Senioren höher als kompakt', () => {
    expect(w('compact', 'location', 'transit_frequency')).toBeGreaterThan(w('family', 'location', 'transit_frequency'));
    expect(w('senior', 'location', 'transit_frequency')).toBeGreaterThan(w('family', 'location', 'transit_frequency'));
    const sun = (p: keyof typeof PROFILES) => w(p, 'environment', 'sun_march') + w(p, 'environment', 'sun_winter');
    expect(sun('family')).toBeGreaterThan(sun('compact'));
    expect(sun('senior')).toBeGreaterThan(sun('compact'));
    expect(w('family', 'location', 'school_route')).toBe(10);
  });
  it('fehlende Fahrplandaten: Kriterium fehlt („Fahrplandaten fehlen“), nicht null Punkte', () => {
    const p = computeProfile('compact', { location: null, environment: null, planning: null, transit: null, transitMissing: 'no-timetable' });
    expect(p.subAreas[0]!.criteria.find((c) => c.id === 'transit_frequency')).toMatchObject({ score: null, missing: 'no-timetable' });
  });
});
