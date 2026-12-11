import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { composeBase, composeTrees, coverage, cutLayer, cutTrees, dilate, dropSpecks, entryAt, entryMask, layerMasks, maskPng, movedBox, raster, treeLabels, treeRegion } from '../src/lib/renderLayers.js';
import { buildFixPrompt, buildPlatePrompt, buildRenderPrompt, buildFurnitureRemovalPrompt } from '../src/lib/renderPrompts.js';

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
    expect(plate).toMatch(/do not add any building there/);
    expect(plate).toMatch(/No people and no cars/);
    expect(buildPlatePrompt({ baseIsScan: true })).toMatch(/Redraw it as a new, sharp/);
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
