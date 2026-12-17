// DGM1 aller Länder (Dok. 127): Kachelverzeichnisse, XYZ-Text, Landwahl am Wasser. Offline, ohne Netz.
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodePayload, demSourcesFor, parseXyz } from '../src/lib/dgm.js';
import { parseRpIndex, parseShIndex, SOURCES } from '../src/lib/dgmSources.js';

describe('XYZ-Text', () => {
  it('liest Pixelmitten zeilenweise (SH-Format mit CRLF), Norden oben', () => {
    const txt = '527000.50 6071002.50 3.0\r\n527001.50 6071002.50 4.0\r\n527000.50 6071001.50 1.0\r\n527001.50 6071001.50 2.0\r\n527000.50 6071000.50 0.5\r\n527001.50 6071000.50 0.25\r\n';
    const r = parseXyz(Buffer.from(txt))!;
    expect(r).toMatchObject({ width: 2, height: 3, x0: 527000, y0: 6071003, res: 1 });
    expect(Array.from(r.data)).toEqual([3, 4, 1, 2, 0.5, 0.25]);
  });

  it('fehlende Punkte bleiben NaN, andere Trenner gehen auch', () => {
    const r = parseXyz(Buffer.from('10.5;20.5;1\n12.5;20.5;3\n10.5;21.5;5\n11.5;21.5;6\n12.5;21.5;7\n'))!;
    expect(r.width).toBe(3);
    expect(Number.isNaN(r.data[4]!)).toBe(true);
  });

  it('Fehlerseite ist keine Kachel', () => {
    expect(decodePayload(Buffer.from('<!DOCTYPE HTML><title>*** Serviceinformation ***</title>'))).toBeNull();
  });

  it('XYZ im ZIP wird ausgepackt', () => {
    const body = Buffer.from('0.5 1.5 7\n1.5 1.5 8\n0.5 0.5 9\n1.5 0.5 10\n');
    const zip = makeZip('dgm1_test.xyz', body);
    const dec = decodePayload(zip);
    expect(dec && 'raster' in dec && Array.from(dec.raster.data)).toEqual([7, 8, 9, 10]);
  });
});

describe('Kachelverzeichnisse', () => {
  it('Schleswig-Holstein: jüngste Befliegung je Kachel', () => {
    const f = (k: string, d: string, y: string) => `{ "type": "Feature", "properties": { "kachel": "${k}", "datum": "${d}", "link_data": "https://x/massen.php?file=dgm1_${y}.xyz" } }`;
    const map = parseShIndex(`[${f('325276071', '2007-04-01', '2007')},${f('325276071', '2025-03-02', '2025')},${f('324246002', '2005-03-09', '2005')}]`);
    expect(map.get('527_6071')).toBe('https://x/massen.php?file=dgm1_2025.xyz');
    expect(map.get('424_6002')).toContain('2005');
  });

  it('Rheinland-Pfalz: Jahrgang aus der Verzeichnisliste', () => {
    const map = parseRpIndex('https://rp/', 'dgm1')('<a href="dgm1_32_448_5539_1_rp_2019.tif">x</a> <a href="dgm1_32_448_5539_1_rp_2023.tif">y</a>');
    expect(map.get('448_5539')).toBe('https://rp/dgm1_32_448_5539_1_rp_2023.tif');
  });
});

describe('Landwahl', () => {
  it('Flensburger Hafen (Mittelpunkt im Wasser) findet Schleswig-Holstein', () => {
    const b: [number, number, number, number] = [9.4335, 54.7937, 9.4395, 54.7973];
    expect(demSourcesFor(b)[0]?.state).toBe('SH');
  });

  it('jedes Land hat höchstens eine Quelle', () => {
    const states = SOURCES.map((s) => s.state);
    expect(new Set(states).size).toBe(states.length);
  });
});

/** kleinstes ZIP mit einem deflate-Eintrag */
function makeZip(name: string, data: Buffer): Buffer {
  const comp = zlib.deflateRawSync(data);
  const nameB = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameB.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(comp.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(nameB.length, 28);
  cd.writeUInt32LE(0, 42);
  const cdOffset = 30 + nameB.length + comp.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + nameB.length, 12);
  end.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, nameB, comp, cd, nameB, end]);
}
