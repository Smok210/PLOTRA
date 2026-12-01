import { describe, expect, it } from 'vitest';
import { aciColor, parseDxf } from './dxf';
import { parseKml, parseKmz } from './kml';
import { unzip } from './unzip';
import { makeZip } from '../export/zip';
import { lonLatToUtm, utmLike, utmToLonLat } from './utm';
import { cadFromSim, cadScale, cadWorldPaths, closedPathAt, placeDrawing, reduceForStorage, simplify } from './cadOverlay';
import { readCadFile } from './index';

/** DXF aus Gruppencode/Wert-Paaren */
const dxf = (...pairs: (string | number)[]) => pairs.join('\n') + '\n';

const HEADER = (units: number) => ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', units, '0', 'ENDSEC'];
const TABLES = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '0', 'LAYER', '2', 'Gebaeude', '70', 0, '62', 1, '0', 'LAYER', '2', 'Aus', '70', 0, '62', -3, '0', 'ENDTAB', '0', 'ENDSEC'];

describe('DXF-Leser', () => {
  it('LINE, LWPOLYLINE (geschlossen), Ebenenfarben und Einheit', () => {
    const d = parseDxf(
      dxf(
        ...HEADER(4),
        ...TABLES,
        '0', 'SECTION', '2', 'ENTITIES',
        '0', 'LINE', '8', 'Gebaeude', '10', 0, '20', 0, '30', 0, '11', 1000, '21', 0, '31', 0,
        '0', 'LWPOLYLINE', '8', 'Aus', '90', 4, '70', 1, '10', 0, '20', 0, '10', 10, '20', 0, '10', 10, '20', 10, '10', 0, '20', 10,
        '0', 'TEXT', '8', 'Gebaeude', '10', 0, '20', 0, '1', 'Haus',
        '0', 'ENDSEC', '0', 'EOF'
      )
    );
    expect(d.unitToMetre).toBe(0.001);
    expect(d.paths).toHaveLength(2);
    expect(d.paths[0]).toEqual({ layer: 0, closed: false, pts: [0, 0, 1000, 0] });
    expect(d.paths[1].closed).toBe(true);
    expect(d.paths[1].pts).toHaveLength(8);
    expect(d.layers[0]).toEqual({ name: 'Gebaeude', color: '#ff0000', visible: true });
    expect(d.layers[1].visible).toBe(false); // negative Farbe = Ebene aus
    expect(d.skipped.TEXT).toBe(1);
  });

  it('Bögen: CIRCLE, ARC und LWPOLYLINE mit Ausbuchtung', () => {
    const d = parseDxf(
      dxf(
        '0', 'SECTION', '2', 'ENTITIES',
        '0', 'CIRCLE', '8', '0', '10', 5, '20', 5, '40', 2,
        '0', 'ARC', '8', '0', '10', 0, '20', 0, '40', 1, '50', 0, '51', 90,
        '0', 'LWPOLYLINE', '8', '0', '90', 2, '70', 0, '10', 0, '20', 0, '42', 1, '10', 2, '20', 0,
        '0', 'ENDSEC', '0', 'EOF'
      )
    );
    expect(d.unitToMetre).toBeNull();
    const [circle, arc, bulge] = d.paths;
    expect(circle.closed).toBe(true);
    for (let k = 0; k < circle.pts.length; k += 2) expect(Math.hypot(circle.pts[k] - 5, circle.pts[k + 1] - 5)).toBeCloseTo(2, 9);
    expect(arc.pts.slice(0, 2)).toEqual([1, 0]);
    expect(arc.pts[arc.pts.length - 2]).toBeCloseTo(0, 9);
    expect(arc.pts[arc.pts.length - 1]).toBeCloseTo(1, 9);
    // Halbkreis (0,0) → (2,0) gegen den Uhrzeigersinn: unterhalb der Sehne, Mitte (1,0)
    expect(bulge.pts[bulge.pts.length - 2]).toBeCloseTo(2, 9);
    const ys = bulge.pts.filter((_, i) => i % 2 === 1);
    expect(Math.min(...ys)).toBeCloseTo(-1, 2);
    for (let k = 0; k < bulge.pts.length; k += 2) expect(Math.hypot(bulge.pts[k] - 1, bulge.pts[k + 1])).toBeCloseTo(1, 9);
  });

  it('POLYLINE mit VERTEX und INSERT (Block verschoben, gedreht, skaliert, Ebene 0 erbt)', () => {
    const d = parseDxf(
      dxf(
        '0', 'SECTION', '2', 'BLOCKS',
        '0', 'BLOCK', '8', '0', '2', 'B1', '70', 0, '10', 1, '20', 0,
        '0', 'LINE', '8', '0', '10', 1, '20', 0, '11', 2, '21', 0,
        '0', 'ENDBLK', '8', '0',
        '0', 'ENDSEC',
        '0', 'SECTION', '2', 'ENTITIES',
        '0', 'POLYLINE', '8', 'P', '66', 1, '70', 1,
        '0', 'VERTEX', '8', 'P', '10', 0, '20', 0,
        '0', 'VERTEX', '8', 'P', '10', 4, '20', 0,
        '0', 'VERTEX', '8', 'P', '10', 4, '20', 3,
        '0', 'SEQEND', '8', 'P',
        '0', 'INSERT', '8', 'Moebel', '2', 'B1', '10', 100, '20', 50, '41', 2, '42', 2, '50', 90,
        '0', 'ENDSEC', '0', 'EOF'
      )
    );
    expect(d.paths).toHaveLength(2);
    expect(d.paths[0]).toMatchObject({ closed: true, pts: [0, 0, 4, 0, 4, 3] });
    const ins = d.paths[1];
    expect(d.layers[ins.layer].name).toBe('Moebel');
    // Blockpunkt (1,0) = Basispunkt → Einfügepunkt; (2,0) → 2 m Abstand, um 90° gedreht
    expect(ins.pts[0]).toBeCloseTo(100, 9);
    expect(ins.pts[1]).toBeCloseTo(50, 9);
    expect(ins.pts[2]).toBeCloseTo(100, 9);
    expect(ins.pts[3]).toBeCloseTo(52, 9);
  });

  it('mehrere Blöcke, verschachteltes INSERT und Raster (Spalten × Zeilen)', () => {
    const d = parseDxf(
      dxf(
        '0', 'SECTION', '2', 'BLOCKS',
        '0', 'BLOCK', '2', 'INNER', '10', 0, '20', 0,
        '0', 'LINE', '8', '0', '10', 0, '20', 0, '11', 1, '21', 0,
        '0', 'ENDBLK',
        '0', 'BLOCK', '2', 'OUTER', '10', 0, '20', 0,
        '0', 'INSERT', '8', '0', '2', 'INNER', '10', 10, '20', 0,
        '0', 'ENDBLK',
        '0', 'ENDSEC',
        '0', 'SECTION', '2', 'ENTITIES',
        '0', 'INSERT', '8', 'Raster', '2', 'OUTER', '10', 0, '20', 0, '70', 2, '71', 3, '44', 100, '45', 50,
        '0', 'INSERT', '8', 'X', '2', 'FEHLT', '10', 0, '20', 0,
        '0', 'ENDSEC', '0', 'EOF'
      )
    );
    expect(d.paths).toHaveLength(6);
    expect(d.paths.every((p) => d.layers[p.layer].name === 'Raster')).toBe(true);
    const starts = d.paths.map((p) => `${p.pts[0]},${p.pts[1]}`).sort();
    expect(starts).toEqual(['10,0', '10,100', '10,50', '110,0', '110,100', '110,50']);
    expect(d.skipped.INSERT).toBe(1);
  });

  it('ACI-Farben und Binär-DXF', () => {
    expect(aciColor(1)).toBe('#ff0000');
    expect(aciColor(7)).toBe('#333333');
    expect(aciColor(10)).toBe('#ff0000');
    expect(aciColor(250)).toBe('#333333');
    expect(() => parseDxf('AutoCAD Binary DXF\r\n\x1a\0')).toThrow(/Binary DXF/);
  });
});

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Projekt</name>
<Style id="rot"><LineStyle><color>ff0000ff</color></LineStyle></Style>
<Folder><name>Grundstück</name>
<Placemark><name>Flst. 12</name><styleUrl>#rot</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>
13.7000,51.0000,0 13.7010,51.0000,0 13.7010,51.0010,0 13.7000,51.0010,0 13.7000,51.0000,0
</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
</Folder>
<Placemark><name>Weg &amp; Zufahrt</name><MultiGeometry><LineString><coordinates>13.7,51.0 13.701,51.0005</coordinates></LineString><Point><coordinates>13.7005,51.0005</coordinates></Point></MultiGeometry></Placemark>
</Document></kml>`;

describe('KML/KMZ-Leser', () => {
  it('Polygon, LineString, Point je Ordner, Farbe aus dem Stil', () => {
    const d = parseKml(KML);
    expect(d.crs).toBe('wgs84');
    expect(d.layers.map((l) => l.name)).toEqual(['Grundstück', 'Projekt']);
    expect(d.layers[0].color).toBe('#ff0000');
    expect(d.paths[0]).toMatchObject({ layer: 0, closed: true });
    expect(d.paths[0].pts).toHaveLength(8); // Wiederholung des Anfangs entfernt
    expect(d.paths.filter((p) => p.layer === 1)).toHaveLength(3); // Linie + Kreuz (2 Striche)
  });

  it('KMZ über ZIP (stored)', async () => {
    const zip = makeZip([{ name: 'files/readme.txt', data: 'x' }, { name: 'doc.kml', data: KML }]);
    const files = await unzip(zip);
    expect([...files.keys()]).toEqual(['files/readme.txt', 'doc.kml']);
    const d = await parseKmz(zip);
    expect(d.format).toBe('kmz');
    expect(d.paths.length).toBe(4);
  });

  it('DWG wird abgelehnt (Hinweis auf DXF)', async () => {
    await expect(readCadFile({ name: 'plan.DWG', arrayBuffer: async () => new ArrayBuffer(4) })).rejects.toThrow(/DXF/);
  });
});

describe('UTM', () => {
  it('Hin und zurück, Mittelmeridian', () => {
    const [e, n] = lonLatToUtm(13.7373, 51.0504, 33);
    const [lon, lat] = utmToLonLat(e, n, 33);
    expect(lon).toBeCloseTo(13.7373, 7);
    expect(lat).toBeCloseTo(51.0504, 7);
    expect(utmToLonLat(500000, 5_650_000, 32)[0]).toBeCloseTo(9, 9);
    expect(utmLike(411_000, 5_656_000)).toEqual({ zone: null });
    expect(utmLike(33_411_000, 5_656_000)).toEqual({ zone: 33 });
    expect(utmLike(3_411_000, 5_656_000)).toBeNull(); // Gauß-Krüger
    expect(utmLike(120, 80)).toBeNull();
  });
});

describe('Platzieren und Speichern', () => {
  const ref: [number, number] = [13.7373, 51.0504];

  it('KML: verortet über den Bezugspunkt', () => {
    const pl = placeDrawing(parseKml(KML), [13.7, 51.0], { x: 0, y: 0 }, 'KML');
    expect(pl.georef).toBe('wgs84');
    const o = pl.object;
    // Flurstück 13.700…13.701 × 51.000…51.001: ca. 70 × 111 m, SW-Ecke am Bezugspunkt
    const ring = cadWorldPaths(o)[0].pts;
    expect(ring[0].x).toBeCloseTo(0, 1);
    expect(ring[0].y).toBeCloseTo(0, 1);
    expect(ring[2].y).toBeCloseTo(111.19, 0);
    expect(o.properties.cad.unitsKnown).toBe(true);
  });

  it('DXF in UTM-Metern (EPSG:25833) wird verortet, Ebenen bleiben', () => {
    const [e, n] = lonLatToUtm(ref[0], ref[1], 33);
    const d = parseDxf(
      dxf(...HEADER(6), '0', 'SECTION', '2', 'ENTITIES', '0', 'LWPOLYLINE', '8', 'Flst', '90', 4, '70', 1, '10', e, '20', n, '10', e + 20, '20', n, '10', e + 20, '20', n + 10, '10', e, '20', n + 10, '0', 'ENDSEC', '0', 'EOF')
    );
    const pl = placeDrawing(d, ref, { x: 500, y: 500 }, 'Lageplan');
    expect(pl.georef).toBe('utm');
    const ring = cadWorldPaths(pl.object)[0].pts;
    expect(ring[0].x).toBeCloseTo(0, 0);
    expect(ring[0].y).toBeCloseTo(0, 0);
    // Meridiankonvergenz im Streifen 33 bei 13,7° Ost: Kante um knapp 1° gedreht, Länge bleibt
    expect(Math.hypot(ring[1].x - ring[0].x, ring[1].y - ring[0].y)).toBeCloseTo(20, 1);
    // Punkt mitten im Ring → Ring als Grundstücksumriss
    expect(closedPathAt(pl.object, { x: 10, y: 5 })).toHaveLength(4);
    expect(closedPathAt(pl.object, { x: 50, y: 5 })).toBeNull();
  });

  it('DXF ohne Einheit und ohne Lage: in mm geraten, auf die Bildmitte gelegt; Maßstab und Einpassen', () => {
    const d = parseDxf(dxf('0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', 'A', '10', 0, '20', 0, '11', 40000, '21', 0, '0', 'ENDSEC', '0', 'EOF'));
    const pl = placeDrawing(d, ref, { x: 100, y: -20 }, 'x');
    expect(pl.georef).toBeNull();
    expect(pl.unitGuessed).toBe(true);
    const o = pl.object;
    expect(o.properties.cad.base).toBe(40);
    expect(cadWorldPaths(o)[0].pts).toEqual([{ x: 80, y: -20 }, { x: 120, y: -20 }]);
    // Ähnlichkeitsabbildung: Maßstab 2, Drehung 90°, nach (5, 5)
    const placed = { ...o, ...cadFromSim(o, { a: 0, b: 2, tx: 5, ty: 5 }) };
    expect(cadScale(placed)).toBeCloseTo(2, 9);
    const w = cadWorldPaths(placed)[0].pts;
    expect(w[0].x).toBeCloseTo(5, 9);
    expect(w[0].y).toBeCloseTo(-35, 9);
    expect(w[1].y).toBeCloseTo(45, 9);
  });

  it('Vereinfachung und Obergrenze', () => {
    const line = Array.from({ length: 101 }, (_, i) => [i, i % 2 ? 0.001 : 0]).flat();
    expect(simplify(line, 0.01)).toEqual([0, 0, 100, 0]);
    const many = Array.from({ length: 50 }, (_, i) => ({ l: 0, p: [0, i, 10 + i, i, 10 + i, i + 5] }));
    const r = reduceForStorage(many, 30);
    expect(r.truncated).toBe(true);
    expect(r.paths.reduce((s, q) => s + q.p.length / 2, 0)).toBeLessThanOrEqual(30);
  });
});
