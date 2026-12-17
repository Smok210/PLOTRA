import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { composeBase, composeTrees, coverage, cutLayer, cutTrees, dilate, dropSpecks, entryAt, entryMask, layerMasks, maskPng, movedBox, raster, treeLabels, treeRegion } from '../src/lib/renderLayers.js';
import { buildFixPrompt, buildPlatePrompt, buildRenderPrompt, buildFurnitureRemovalPrompt } from '../src/lib/renderPrompts.js';
import * as L from '../src/lib/renderLayers.js';
import * as P from '../src/lib/renderPrompts.js';

const W = 200;
const H = 100;
/** Bild aus Rechtecken: [x, y, w, h, Farbe] auf Grundfarbe */
const png = (bg: string, rects: [number, number, number, number, string][] = []) => {
  const c = createCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  for (const [x, y, w, h, col] of rects) {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
  }
  return c.toBuffer('image/png');
};

describe('Ebenen (Dok. 115 Stufe B)', () => {
  // Umgebung grau, Capture = Umgebung + Neubau (x 80–120) + Schatten rechts daneben (x 120–150, unten), Karte = Neubau in zwei Kennfarben
  const environment = png('#a0a0a0');
  const capture = png('#a0a0a0', [
    [80, 20, 40, 60, '#b04030'],
    [120, 60, 30, 20, '#606060'],
  ]);
  const partMap = png('#000000', [
    [80, 20, 40, 50, '#0a0a3c'],
    [80, 70, 40, 10, '#14143c'],
  ]);

  it('Silhouette aus der Bauteilkarte, Schatten aus dem Vergleich, Maske aufgeweitet', async () => {
    const m = await layerMasks({ capture, environment, partMap, width: W, height: H });
    expect(coverage(m.silhouette)).toBeCloseTo((40 * 60) / (W * H), 3);
    expect(m.shadow[70 * W + 130]).toBe(1);
    expect(m.shadow[30 * W + 30]).toBe(0);
    // aufgeweitet: 3 px links neben dem Gebäude gesetzt, 10 px daneben nicht
    expect(m.edit[40 * W + 77]).toBe(1);
    expect(m.edit[40 * W + 70]).toBe(0);
  });

  it('Grundbild: Platte außen, Capture in der Silhouette, Schatten abgedunkelt', async () => {
    const plate = png('#4080c0');
    const m = await layerMasks({ capture, environment, partMap, width: W, height: H });
    const base = await raster(await composeBase({ plate, capture, environment, masks: m }));
    const at = (x: number, y: number) => Array.from(base.data.slice((y * W + x) * 4, (y * W + x) * 4 + 3));
    expect(at(10, 10)).toEqual([0x40, 0x80, 0xc0]);
    expect(at(100, 40)).toEqual([0xb0, 0x40, 0x30]);
    const sh = at(130, 70);
    expect(sh[2]).toBeLessThan(0xc0 * 0.75);
  });

  it('Maske als deckendes PNG, Gebäudeebene mit Alpha', async () => {
    const m = new Uint8Array(W * H);
    for (let y = 20; y < 80; y++) for (let x = 80; x < 120; x++) m[y * W + x] = 1;
    const mp = await raster(await maskPng(m, W, H));
    expect(mp.data[(50 * W + 100) * 4]).toBe(255);
    expect(mp.data[(5 * W + 5) * 4]).toBe(0);
    expect(mp.data[(5 * W + 5) * 4 + 3]).toBe(255);
    const layer = await raster(await cutLayer(capture, m, W, H));
    expect(layer.data[(50 * W + 100) * 4 + 3]).toBe(255);
    expect(layer.data[(50 * W + 80) * 4 + 3]).toBe(128);
    expect(layer.data[(5 * W + 5) * 4 + 3]).toBe(0);
  });

  it('Masken je Eintrag und Fläche an einer Bildstelle', async () => {
    const legend = [
      { colour: '#0a0a3c', building: 'a', part: 'walls' as const, material: 'panel:redBrick' },
      { colour: '#14143c', building: 'a', part: 'roof' as const, material: 'roof:green' },
    ];
    const walls = await entryMask(partMap, ['#0a0a3c'], W, H, 0);
    expect(coverage(walls)).toBeCloseTo((40 * 50) / (W * H), 3);
    expect((await entryAt(partMap, legend, 100 / W, 40 / H))?.part).toBe('walls');
    expect((await entryAt(partMap, legend, 100 / W, 75 / H))?.part).toBe('roof');
    // knapp daneben (1 px): Umkreis findet die Wand
    expect((await entryAt(partMap, legend, 79 / W, 40 / H))?.part).toBe('walls');
    expect(await entryAt(partMap, legend, 10 / W, 10 / H)).toBeNull();
  });

  it('Aufweiten und Inseln entfernen', () => {
    const m = new Uint8Array(25);
    m[12] = 1;
    expect(coverage(dilate(m, 5, 5, 1))).toBeCloseTo(9 / 25);
    expect(coverage(dropSpecks(m, 5, 5, 2))).toBe(0);
  });

  it('Prompts: Platte ohne Neubau, Einsetzen nur in der Maske, Nachbesserung', () => {
    const plate = buildPlatePrompt({ withScanReference: true, locationName: 'Leipzig', crowd: 'none' });
    expect(plate).toMatch(/plain 3D model of a real place/);
    expect(plate).toMatch(/second image is a photogrammetric scan/);
    expect(plate).toMatch(/real, photographic tree/);
    expect(plate).toMatch(/same position in the scan/);
    expect(plate).toMatch(/do not add any building there/);
    expect(plate).toMatch(/No people and no cars/);
    expect(buildPlatePrompt({ baseIsScan: true })).toMatch(/Redraw it as a new, sharp/);
    const scanBase = buildPlatePrompt({ baseIsScan: true, withModelReference: true });
    expect(scanBase).toMatch(/railway tracks stay railway tracks/);
    expect(scanBase).toMatch(/second image is a clean 3D model/);
    const withGround = buildPlatePrompt({ baseIsScan: true, withModelReference: true, groundMapOrdinal: 'third' });
    expect(withGround).toMatch(/third image is a ground map/);
    expect(withGround).toMatch(/red: railway tracks/);
    const insert = buildRenderPrompt({ layerStep: 'insert', facadeMaterial: 'redBrick' });
    expect(insert).toMatch(/^Edit only the white area of the mask/);
    expect(insert).toMatch(/red|brick/i);
    expect(insert).not.toMatch(/Atmosphere:/);
    expect(insert).not.toMatch(/Surroundings:/);
    expect(buildFixPrompt('roof', 'extensive green roof')).toMatch(/roof surface.*\n.*extensive green roof/);
  });
});

describe('Bäume als Ebenen (Dok. 115 Stufe C)', () => {
  it('stellt zwei Bäume getrennt frei, schließt Löcher im Laub und setzt sie verschoben wieder ein', async () => {
    // Baum 1 links mit Loch in Bodenfarbe (Laub wie Rasen), Baum 2 rechts
    const result = png('#7a9a60', [
      [30, 20, 30, 50, '#2f5a25'],
      [42, 40, 4, 4, '#7a9a60'],
      [130, 30, 25, 40, '#3a6a30'],
    ]);
    const cleared = png('#7a9a60');
    const treeMap = png('#000000', [
      [32, 22, 26, 46, 'rgb(0,1,200)'],
      [132, 32, 21, 36, 'rgb(0,2,200)'],
    ]);
    const labels = await treeLabels(treeMap, W, H);
    expect(labels[45 * W + 40]).toBe(1);
    expect(labels[50 * W + 140]).toBe(2);
    const region = await treeRegion({ labels, capture: result, withoutTrees: cleared, width: W, height: H });
    const cuts = await cutTrees({ result, cleared, labels, region, width: W, height: H });
    expect([...cuts.keys()].sort()).toEqual([1, 2]);
    const one = cuts.get(1)!;
    expect(one.bbox.x * W).toBeCloseTo(30, -0.5);
    const r1 = await raster(one.png, Math.round(one.bbox.w * W), Math.round(one.bbox.h * H));
    // Loch (42…46, 40…44) ist geschlossen
    const lx = 44 - Math.round(one.bbox.x * W);
    const ly = 42 - Math.round(one.bbox.y * H);
    expect(r1.data[(ly * r1.width + lx) * 4 + 3]).toBeGreaterThan(200);
    // Baum 1 um 60 px nach rechts: alte Stelle frei, neue Stelle dunkel
    const foot = { x: 45 / W, y: 70 / H };
    const b = movedBox({ bbox: one.bbox, foot }, { x: 105 / W, y: 70 / H }, 1);
    const out = await raster(await composeTrees(cleared, [{ png: one.png, bbox: b, footY: 0.7 }]), W, H);
    const at = (x: number, y: number) => out.data[(y * W + x) * 4 + 1]!;
    expect(at(36, 30)).toBeGreaterThan(140);
    expect(at(96, 30)).toBeLessThan(110);
  });
});

describe('Innenansicht (Dok. 115 Stufe D)', () => {
  it('Prompt: Raum, Möbel, Ausblick, Licht ohne Deckenleuchten; Bad mit Fliesen', () => {
    const p = buildRenderPrompt({
      style: 'photorealistic',
      interior: { roomType: 'WOHNKUECHE', roomLabel: 'Wohnen', areaM2: 31.4, clearHeightM: 2.6, floorIndex: 2, furniture: ['sofa', 'stuhl', 'stuhl', 'kuechenzeile', 'unbekannt'], hasView: true, windowFacings: ['south-west'], floor: 'lightOak' },
    });
    expect(p).toContain('open-plan living room with kitchen');
    expect(p).toContain('about 31 m²');
    expect(p).toContain('second floor');
    expect(p).toContain('2 × chair');
    expect(p).toContain('pale white-oiled oak');
    expect(p).toContain('face south-west');
    expect(p).toContain('no ceiling lights');
    expect(p).not.toContain('aerial');
    const bad = buildRenderPrompt({ interior: { roomType: 'BAD', light: 'evening' } });
    expect(bad).toContain('stone-look floor tiles');
    expect(bad).toContain('table and floor lamps');
    expect(bad).not.toContain('through the windows in the first image');
    expect(buildFurnitureRemovalPrompt()).toContain('furniture');
  });
});

describe('Fußgänger (Dok. 115 Stufe D §6.1)', () => {
  it('Erdgeschoss je Gebäude nur auf Augenhöhe, Stadtmöbel in Bild und Platte', () => {
    const gf = [
      { x: -0.6, y: 0.1, use: 'shops' as const },
      { x: 0.6, y: 0.1, use: 'homes' as const },
    ];
    const eye = buildRenderPrompt({ cameraPitchDeg: 3, groundFloors: gf, streetFurniture: true });
    expect(eye).toContain('the building on the left has shops and cafés');
    expect(eye).toContain('the building on the right has apartments raised half a storey');
    expect(eye).toContain('street furniture');
    const same = buildRenderPrompt({ cameraPitchDeg: 3, groundFloors: [gf[1]!, { ...gf[1]!, x: 0 }] });
    expect(same).toContain('Ground floors of the new buildings: apartments');
    const air = buildRenderPrompt({ cameraPitchDeg: 50, groundFloors: gf, streetFurniture: true });
    expect(air).not.toContain('front gardens behind low hedges, a recessed');
    expect(air).not.toContain('street furniture');
    expect(buildPlatePrompt({ cameraPitchDeg: 3, streetFurniture: true })).toContain('street furniture');
  });
});

describe('vollständige Objekte (Dok. 117 E2–E3)', () => {
  const rgba = (draw: (g: import('@napi-rs/canvas').SKRSContext2D) => void) => {
    const c = createCanvas(W, H);
    draw(c.getContext('2d'));
    return c.encode('png');
  };
  it('Sprite einpassen: Streureste außerhalb des Rahmens fallen weg, gepflanzte Objekte stehen auf dem Fuß', async () => {
    const sprite = await rgba((g) => {
      g.fillStyle = '#3c7832';
      g.fillRect(40, 20, 20, 40); // Objekt
      g.fillRect(150, 10, 10, 10); // Streurest
    });
    const cut = await L.fitSprite({ sprite, width: W, height: H, keep: { x0: 30, y0: 10, x1: 80, y1: 70 } });
    expect(cut!.bbox).toMatchObject({ x: 40 / W, y: 20 / H, w: 20 / W, h: 40 / H });
    const placed = await L.fitSprite({ sprite, width: W, height: H, keep: { x0: 30, y0: 10, x1: 80, y1: 70 }, target: { footX: 100, footY: 90, heightPx: 20 } });
    expect((placed!.bbox.y + placed!.bbox.h) * H).toBeCloseTo(90);
    expect(placed!.bbox.h * H).toBeCloseTo(20);
    expect((placed!.bbox.x + placed!.bbox.w / 2) * W).toBeCloseTo(100, 0);
    expect(await L.fitSprite({ sprite, width: W, height: H, keep: { x0: 0, y0: 80, x1: 10, y1: 99 } })).toBeNull();
  });
  it('Zusammensetzen: alte Plätze aus der Platte, Objekt hinter dem Neubau abgeschnitten, Schattenellipse am Fuß', async () => {
    const source = await png('#aaaaaa', [[10, 10, 20, 60, '#ff0000']]);
    const cleared = await png('#00ff00');
    const clear = new Uint8Array(W * H);
    for (let y = 10; y < 70; y++) for (let x = 10; x < 30; x++) clear[y * W + x] = 1;
    const sprite = await rgba((g) => ((g.fillStyle = '#0000ff'), g.fillRect(0, 0, W, H)));
    const occluder = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 100; x < 120; x++) occluder[y * W + x] = 1;
    const out = await L.composeSprites({
      source,
      cleared,
      clear,
      sprites: [{ png: sprite, bbox: { x: 90 / W, y: 20 / H, w: 40 / W, h: 40 / H }, footY: 0.6, behind: true }],
      occluder,
      width: W,
      height: H,
    });
    const r = await raster(out, W, H, true);
    const at = (x: number, y: number) => Array.from(r.data.slice((y * W + x) * 4, (y * W + x) * 4 + 3));
    expect(at(20, 40)).toEqual([0, 255, 0]); // freigeräumt
    expect(at(95, 40)).toEqual([0, 0, 255]); // Objekt
    expect(at(110, 40)).toEqual([170, 170, 170]); // hinter dem Neubau
    expect(at(150, 40)).toEqual([170, 170, 170]);
    const m = new Uint8Array(W * H);
    L.shadowEllipse(m, { x: 0.5, y: 0.5 }, { w: 0.1, h: 0.4 }, W, H);
    expect(m[52 * W + 100]).toBe(1);
    expect(m[52 * W + 117]).toBe(1);
    expect(m[30 * W + 100]).toBe(0);
  });
  it('Prompts: Freistellen mit Ergänzen, Pflanzen, Schatten', () => {
    expect(P.buildSpriteCutPrompt(P.objectWord({ kind: 'street', type: 'lamp' }))).toContain('red box around one object: a street lamp');
    expect(P.buildPlantPrompt(P.treeSpeciesWord('oak'), 'autumn')).toContain('Create a mature oak tree in autumn');
    expect(P.buildShadowPrompt(true)).toContain('floor');
  });
});

describe('lesbare Materialkarte (Dok. 117 §10)', () => {
  it('schon bei einem Material; ohne beschreibbares Material keine Karte; gleiche Materialien gleiche Signalfarbe', async () => {
    const { readableMaterialMap } = await import('../src/lib/renderLayers.js');
    const { createCanvas } = await import('@napi-rs/canvas');
    const c = createCanvas(4, 2);
    const g = c.getContext('2d');
    for (const [x, col] of [[0, '#0a0a3c'], [1, '#1e0a3c'], [2, '#140a3c'], [3, '#000000']] as const) {
      g.fillStyle = col;
      g.fillRect(x, 0, 1, 2);
    }
    const map = await c.encode('png');
    const describe = (m: string) => ({ 'panel:redBrick': 'red brick', 'panel:whiteRender': 'white render', 'roof:green': 'green roof' })[m] ?? null;
    const one = await readableMaterialMap(map, [{ colour: '#0a0a3c', building: 'b1', part: 'walls', material: 'panel:redBrick' }, { colour: '#140a3c', building: 'b1', part: 'roof', material: 'roof:green' }], 4, 2, describe);
    expect(one!.text).toContain('blue: red brick; magenta: green roof');
    expect(await readableMaterialMap(map, [{ colour: '#0a0a3c', building: 'b1', part: 'walls', material: 'unknown' }], 4, 2, describe)).toBeNull();
    const two = await readableMaterialMap(
      map,
      [
        { colour: '#0a0a3c', building: 'b1', part: 'walls', material: 'panel:redBrick' },
        { colour: '#1e0a3c', building: 'b1', part: 'trim', material: 'panel:whiteRender' },
        { colour: '#140a3c', building: 'b1', part: 'roof', material: 'roof:green' },
      ],
      4,
      2,
      describe,
    );
    expect(two!.text).toContain('blue: red brick; magenta: white render; cyan: green roof');
    const { loadImage } = await import('@napi-rs/canvas');
    const img = await loadImage(two!.png);
    const cv = createCanvas(4, 2);
    cv.getContext('2d').drawImage(img, 0, 0);
    const px = (x: number) => Array.from(cv.getContext('2d').getImageData(x, 0, 1, 1).data.slice(0, 3));
    expect([px(0), px(1), px(2), px(3)]).toEqual([[0, 0, 255], [255, 0, 255], [0, 255, 255], [0, 0, 0]]);
  });
});
