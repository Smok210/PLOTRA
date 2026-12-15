// Bewegungsflächen und Mindestabstände (Dok. 58): Geometrie der Flächen und Prüfung je Möbeltyp, Überlagerung, Türen, Bad,
// barrierefrei. Synthetischer Raum 4,8 × 3,8 m (lichte Maße) mit Wänden 0,20 m; Möbel an der Südwand w1 (y = 0) bzw. davor.
import { describe, expect, it } from 'vitest';
import { CLEARANCES, checkClearances, clearanceZones, nearbyZones, type CDoor, type CFurniture, type CPart, type ClearanceFinding } from '../src/clearances.js';

const T = 0.2;
const walls = () => [
  { id: 'w1', a: [0, 0], b: [5, 0], thickness: T, kind: 'innen', roomLeft: 'r1' },
  { id: 'w2', a: [0, 0], b: [0, 4], thickness: T, kind: 'innen', roomRight: 'r1' },
  { id: 'w3', a: [0, 4], b: [5, 4], thickness: T, kind: 'innen', roomRight: 'r1' },
  { id: 'w4', a: [5, 0], b: [5, 4], thickness: T, kind: 'innen', roomLeft: 'r1' }
] as CPart['walls'];
/** Möbel mit Mitte der Rückseite bei x, `gap` vor der Wandfläche der Südwand, Tiefe nach Norden (rotation 0) */
const at = (id: string, type: string, w: number, d: number, x: number, gap = 0, extra: Partial<CFurniture> = {}): CFurniture => ({ id, type, roomId: 'r1', refWallId: 'w1', t: x, offset: T / 2 + gap, rotation: 0, w, d, ...extra });
/** umgedreht (rotation 180): Rückseite bei y = yBack, Tiefe nach Süden */
const facingSouth = (id: string, type: string, w: number, d: number, x: number, yBack: number): CFurniture => ({ id, type, roomId: 'r1', refWallId: 'w1', t: x, offset: yBack, rotation: 180, w, d });
const room = (furniture: CFurniture[], type = 'SCHLAFEN', doors: CDoor[] = []): CPart => ({ walls: walls(), doors, windows: [], furniture, rooms: [{ id: 'r1', type, at: [2.5, 2] }] });
const of = (fs: ClearanceFinding[], id: string, code?: string) => fs.filter((f) => f.id === id && (!code || f.code === code));
/** Hindernis ohne eigene Bewegungsfläche (frei stehender Stuhl) mit Vorderkante… hier: Unterkante bei y */
const block = (id: string, x: number, y: number, w = 0.6): CFurniture => ({ id, type: 'stuhl', roomId: 'r1', refWallId: 'w1', t: x, offset: y, rotation: 0, w, d: 0.3 });

describe('Daten', () => {
  it('jeder Typ mit Familie; Bad- und Küchenwerte nach DIN 18022 / VDI 6000-1 mit Fundstelle', () => {
    expect(Object.keys(CLEARANCES).length).toBeGreaterThanOrEqual(18);
    expect(CLEARANCES.kuechenzeile!.zones[0]!.rule.standard).toMatchObject({ min: 1.2 });
    expect(CLEARANCES.kuechenzeile!.zones[0]!.rule.standard.rec).toBeUndefined();
    expect(CLEARANCES.wc!.side).toMatchObject({ wall: 0.2, wallBoth: 0.25 });
    expect(CLEARANCES.wc!.zones[0]!.rule.standard).toMatchObject({ min: 0.6, width: 0.8 });
    expect(CLEARANCES.waschmaschine!.zones[0]!.rule.standard.min).toBe(0.9);
    for (const [k, d] of Object.entries(CLEARANCES)) for (const z of d.zones) expect(z.src, k).toMatch(/DIN|VDI|Raumpilot/);
  });
});

describe('Bewegungsfläche je Typ: frei gültig, verkürzt Fehler mit fehlendem Maß', () => {
  // Typ, Maße, Zone vorn: Mindesttiefe
  const cases: [string, number, number, number][] = [
    ['kleiderschrank', 1.2, 0.6, 0.7], ['einbauschrank', 1.6, 0.6, 0.7], ['schreibtisch', 1.2, 0.6, 0.7], ['sofa', 2, 0.85, 0.7], ['sessel', 0.8, 0.8, 0.7],
    ['kuechenzeile', 2.7, 0.6, 1.2], ['kochinsel', 1.8, 0.9, 1.2], ['wc', 0.4, 0.6, 0.6], ['waschtisch', 0.6, 0.45, 0.6], ['handwaschbecken', 0.45, 0.35, 0.6],
    ['dusche', 0.9, 0.9, 0.75], ['badewanne', 1.7, 0.75, 0.75], ['waschmaschine', 0.6, 0.6, 0.9], ['bett-einzel', 0.9, 2, 0.7], ['bett-doppel', 1.6, 2, 0.7]
  ];
  for (const [type, w, d, min] of cases) {
    it(type, () => {
      // Kochinsel frei im Raum (Arbeitsseiten vorn und hinten), sonst an der Wand
      const gap = type === 'kochinsel' ? 1.3 : 0;
      const free = room([at('m', type, w, d, 2.5, gap)]);
      expect(of(checkClearances(free), 'm').filter((f) => f.severity === 'error'), 'frei').toEqual([]);
      const zones = clearanceZones(free, 'm');
      const front = zones.find((z) => z.edge === 'front')!;
      expect(front.status).not.toBe('error');
      expect(front.min).toBe(min);
      // Hindernis 0,10 m näher als die Mindesttiefe vor der Vorderkante
      const y = T / 2 + gap + d + min - 0.1;
      // Dusche und Wanne: Einstieg auch versetzt (ZoneRule.slide) – das Hindernis reicht über die ganze Vorderkante
      const slides = type === 'dusche' || type === 'badewanne';
      const blocked = room([at('m', type, w, d, 2.5, gap), block('x', 2.5, y, slides ? w + 1.7 : 0.6)]);
      const err = of(checkClearances(blocked), 'm', 'MOEBEL-BEWEGUNG').find((f) => f.other === 'x');
      expect(err, 'verkürzt').toBeDefined();
      expect(err!.missing).toBeCloseTo(0.1, 3);
      expect(err!.params.missing).toBe(10);
      expect(err!.message_de).toContain('fehlen 10 cm');
      expect(err!.src).toMatch(/DIN|VDI|Raumpilot/);
    });
  }

  it('zwischen Mindest- und Empfehlungswert: Hinweis, kein Fehler', () => {
    const p = room([at('m', 'kleiderschrank', 1.2, 0.6, 2.5), block('x', 2.5, T / 2 + 0.6 + 0.8)]);
    const fs = of(checkClearances(p), 'm');
    expect(fs.map((f) => `${f.code}:${f.severity}`)).toEqual(['MOEBEL-BEWEGUNG-EMPF:hint']);
    expect(fs[0]!.params.need).toBe(90);
  });

  it('Bett: Einzelbett mit einer Längsseite an der Wand gültig, Doppelbett braucht beide Seiten', () => {
    // Bett längs der Westwand: Rückseite (Kopf) an der Südwand, linke Seite an der Westwand
    const single = room([at('b', 'bett-einzel', 0.9, 2, T / 2 + 0.45)]);
    expect(checkClearances(single).filter((f) => f.severity === 'error')).toEqual([]);
    const double = room([at('b', 'bett-doppel', 1.6, 2, T / 2 + 0.8)]);
    const e = of(checkClearances(double), 'b', 'MOEBEL-BEWEGUNG');
    expect(e).toHaveLength(1);
    expect(e[0]!.zone).toMatch(/links|rechts/);
    expect(e[0]!.missing).toBeCloseTo(0.7, 3);
  });

  it('Esstisch ohne Stühle im Rechteck (Generator): Fläche hinter den Stühlen, 0,30 zur Wand und 0,70 zu Möbeln', () => {
    // Tisch 1,0 × 0,8 parallel zur Südwand, Stühle (Gruppe) 0,10 + 0,40 vor und hinter dem Tisch
    const tY = T / 2 + 0.75; // Tischkante 0,75 m vor der Wand (wie DINING_SIDE des Generators)
    const table = at('t', 'esstisch', 1, 0.8, 2.5, 0.75);
    const chairs = [at('c1', 'stuhl', 0.4, 0.4, 2.5, 0.25, { group: 't' }), facingSouth('c2', 'stuhl', 0.4, 0.4, 2.5, tY + 0.8 + 0.5)];
    const fs = of(checkClearances(room([table, ...chairs])), 't', 'MOEBEL-BEWEGUNG');
    // hinter dem südlichen Stuhl bleiben 0,25 m zur Wand: fehlen 5 cm; der nördliche Stuhl gehört (c2 ohne group) nicht zur Gruppe
    expect(fs.map((f) => [f.zone, Math.round(f.missing! * 100)])).toEqual([['stuehle-back', 5]]);
    // mit 0,80 m zur Wand gültig
    const ok = room([at('t', 'esstisch', 1, 0.8, 2.5, 0.8), at('c1', 'stuhl', 0.4, 0.4, 2.5, 0.3, { group: 't' })]);
    expect(of(checkClearances(ok), 't')).toEqual([]);
  });

  it('Küchenzeile gegenüber Esstisch: Stühle stehen in der Fläche des Tischs, gemessen wird bis zur Tischkante (Nutzerfestlegung 26.11.2026)', () => {
    // Küchenzeile an der Südwand (Front 0,60), Stuhl 1,45 m davor, Tischkante 1,75 m davor
    const k = at('k', 'kuechenzeile', 2, 0.6, 2.5, 0);
    const chair = at('c1', 'stuhl', 0.4, 0.4, 2.5, 0.6 + 1.45, { group: 't' });
    const table = at('t', 'esstisch', 1, 0.8, 2.5, 0.6 + 1.75);
    expect(of(checkClearances(room([k, chair, table])), 'k')).toEqual([]);
    // ein freistehender Stuhl (ohne Tisch) verkürzt die Fläche weiterhin – unter 1,20 m ein Fehler (Empfehlung 1,50 entfällt, 11.12.2026)
    expect(of(checkClearances(room([k, at('c2', 'stuhl', 0.4, 0.4, 2.5, 0.6 + 1.45)])), 'k')).toEqual([]);
    expect(of(checkClearances(room([k, at('c2', 'stuhl', 0.4, 0.4, 2.5, 0.6 + 1.1)])), 'k').map((f) => f.code)).toEqual(['MOEBEL-BEWEGUNG']);
  });

  it('Katalog-Essplatz (Tisch samt Stühlen, Tiefe 1,80): Flächen auf beiden Längsseiten', () => {
    const p = room([at('t', 'esstisch', 1, 1.8, 2.5, 0.5)]);
    const z = clearanceZones(p, 't');
    expect(z.map((x) => x.id).sort()).toEqual(['stuehle-back', 'stuehle-front']);
    expect(checkClearances(p)).toEqual([]);
    // an die Wand geschoben: hinten 0 statt 0,30
    expect(of(checkClearances(room([at('t', 'esstisch', 1, 1.8, 2.5, 0)])), 't', 'MOEBEL-BEWEGUNG')[0]!.missing).toBeCloseTo(0.3, 3);
  });
});

describe('Esstisch: Flächen nur an den Stuhlseiten (Nutzervorgabe 18.11.2026)', () => {
  // Tisch 1,30 × 0,80 ohne Stühle (Rotation 0: Breite längs der Südwand)
  it('Stirnseite an der Wand gültig; Längsseiten brauchen Stuhlzone 0,50 + 0,30 zur Wand bzw. + 0,70 zu Möbeln', () => {
    // Tisch quer zur Westwand: Stirnseite (links) an der Wand, Längsseiten (vorn/hinten) frei
    const t = at('t', 'esstisch', 1.3, 0.8, T / 2 + 0.65, 1.2);
    const p = room([t]);
    expect(clearanceZones(p, 't').map((z) => z.id).sort()).toEqual(['stuehle-back', 'stuehle-front']);
    expect(checkClearances(p)).toEqual([]);
    // Längsseite 0,70 m vor der Südwand: 0,50 Stuhlzone + 0,20 – fehlen 10 cm zur Wand
    const near = of(checkClearances(room([at('t', 'esstisch', 1.3, 0.8, 2.5, 0.7)])), 't', 'MOEBEL-BEWEGUNG');
    expect(near.map((f) => [f.zone, Math.round(f.missing! * 100), f.need])).toEqual([['stuehle-back', 10, 0.3]]);
    // Möbel 1,00 m vor der Längsseite: 0,50 + 0,50 < 0,70 – fehlen 20 cm
    const obj = of(checkClearances(room([at('t', 'esstisch', 1.3, 0.8, 2.5, 1.2), block('x', 2.5, T / 2 + 1.2 + 0.8 + 1.0)])), 't', 'MOEBEL-BEWEGUNG');
    expect(obj.map((f) => [f.zone, f.other, Math.round(f.missing! * 100)])).toEqual([['stuehle-front', 'x', 20]]);
  });
  it('Stühle der Gruppe bestimmen die Seiten; untergeschobene Stühle zählen mit der vollen Stuhlzone', () => {
    // Stühle nur vorn, 0,20 m über die Tischkante (halb untergeschoben): hinten an der Wand gültig, vorn Stuhlzone 0,50
    const t = at('t', 'esstisch', 1.3, 0.8, 2.5, 0);
    const c = at('c', 'stuhl', 0.4, 0.4, 2.5, 0.6, { group: 't' });
    const z = clearanceZones(room([t, c]), 't');
    expect(z.map((x) => x.id)).toEqual(['stuehle-front']);
    // Hindernis 0,90 m vor der Tischkante: 0,50 + 0,40 < 0,70
    const fs = of(checkClearances(room([t, c, block('x', 2.5, T / 2 + 0.8 + 0.9)])), 't', 'MOEBEL-BEWEGUNG');
    expect(fs.map((f) => Math.round(f.missing! * 100))).toEqual([30]);
  });
  it('quadratischer Tisch ohne Stühle bzw. mit Stühlen an allen Seiten: alle vier Seiten', () => {
    expect(clearanceZones(room([at('t', 'esstisch', 0.9, 0.9, 2.5, 1.2)]), 't').map((z) => z.edge).sort()).toEqual(['back', 'front', 'left', 'right']);
    const t = at('t', 'esstisch', 1.3, 0.8, 2.5, 1.2);
    const y0 = T / 2 + 1.2;
    const chairs = [
      at('c1', 'stuhl', 0.4, 0.4, 2.5, 0.7, { group: 't' }), at('c2', 'stuhl', 0.4, 0.4, 2.5, 1.2 + 0.8 + 0.1, { group: 't' }),
      { ...at('c3', 'stuhl', 0.4, 0.4, 2.5 - 0.65 - 0.1 - 0.2, 0, { group: 't' }), offset: y0 + 0.2 }, { ...at('c4', 'stuhl', 0.4, 0.4, 2.5 + 0.65 + 0.1 + 0.2, 0, { group: 't' }), offset: y0 + 0.2 }
    ];
    expect(clearanceZones(room([t, ...chairs]), 't').map((z) => z.edge).sort()).toEqual(['back', 'front', 'left', 'right']);
  });
  it('Möbel hinter der Wand (Nachbarraum) verkürzen die Fläche nicht', () => {
    // Längsseite 0,80 m vor der Südwand (0,50 + 0,30 gültig); hinter der Wand steht ein Möbel 0,10 m jenseits der Wand
    const behind: CFurniture = { id: 'x', type: 'stuhl', roomId: 'r0', refWallId: 'w1', t: 2.5, offset: -T / 2 - 0.4, rotation: 0, w: 1, d: 0.3 };
    expect(of(checkClearances(room([at('t', 'esstisch', 1.3, 0.8, 2.5, 0.8), behind])), 't')).toEqual([]);
  });
});

describe('Überlagerung und Stellflächen', () => {
  it('Bewegungsflächen dürfen sich überlagern (VDI 6000-1): zwei Schränke 0,80 m gegenüber – nur Hinweise', () => {
    const p = room([at('a', 'kleiderschrank', 1.2, 0.6, 2.5), facingSouth('b', 'kleiderschrank', 1.2, 0.6, 2.5, T / 2 + 0.6 + 0.8 + 0.6)]);
    const fs = checkClearances(p);
    expect(fs.filter((f) => f.severity === 'error')).toEqual([]);
    expect(fs.map((f) => f.code)).toEqual(['MOEBEL-BEWEGUNG-EMPF', 'MOEBEL-BEWEGUNG-EMPF']);
    const za = clearanceZones(p, 'a')[0]!, zb = clearanceZones(p, 'b')[0]!;
    expect(za.status).toBe('hint');
    expect(zb.status).toBe('hint');
  });

  it('Stellfläche auf Stellfläche bzw. in der Wand: MOEBEL-STELLFLAECHE je Paar einmal; Gruppenglieder ausgenommen', () => {
    const p = room([at('a', 'kleiderschrank', 1.2, 0.6, 2.5), at('b', 'sessel', 0.8, 0.8, 2.8)]);
    const s = checkClearances(p).filter((f) => f.code === 'MOEBEL-STELLFLAECHE');
    expect(s).toHaveLength(1);
    expect([s[0]!.id, s[0]!.other].sort()).toEqual(['a', 'b']);
    const wall = checkClearances(room([at('a', 'kleiderschrank', 1.2, 0.6, 2.5, -0.15)])).filter((f) => f.code === 'MOEBEL-STELLFLAECHE');
    expect(wall.map((f) => f.other)).toEqual(['w1']);
    const grp = room([at('s', 'sofa', 2, 0.85, 2.5), at('c', 'couchtisch', 0.8, 0.6, 2.5, 0.85 + 0.4, { group: 's' })]);
    expect(checkClearances(grp).filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('freies Wandende endet an der Achse: bündig anschließender Schrank ragt nicht in die Wand, an der Ecke weiter Fehler', () => {
    // Zungenwand von der Westwand nach Osten, endet frei bei x = 1,5 auf Höhe der Schrankvorderkante (wie Badwand neben Schranknische)
    const yFront = T / 2 + 0.6;
    const tongue = { id: 'w5', a: [0, yFront], b: [1.5, yFront], thickness: 0.1, kind: 'innen', roomLeft: 'r1', roomRight: 'r1' } as CPart['walls'][number];
    const flush: CPart = { ...room([at('s', 'einbauschrank', 0.8, 0.6, 1.5 + 0.4)]), walls: [...walls(), tongue] };
    expect(checkClearances(flush).filter((f) => f.code === 'MOEBEL-STELLFLAECHE')).toEqual([]);
    // 3 cm unter das Wandende geschoben: dort steht Wand
    const under: CPart = { ...room([at('s', 'einbauschrank', 0.8, 0.6, 1.5 + 0.4 - 0.03)]), walls: [...walls(), tongue] };
    expect(checkClearances(under).filter((f) => f.code === 'MOEBEL-STELLFLAECHE').map((f) => f.other)).toEqual(['w5']);
  });

  it('Übereck-Küche: aneinanderstoßende Zeilen sind eine Einrichtung; parallele Zeilen brauchen 1,20 m', () => {
    const run1 = at('k1', 'kuechenzeile', 2.7, 0.6, T / 2 + 1.35);
    // zweite Zeile an der Westwand, Rückseite an w2, beginnt an der Vorderkante der ersten
    const run2: CFurniture = { id: 'k2', type: 'kuechenzeile', roomId: 'r1', refWallId: 'w2', t: T / 2 + 0.6 + 1.05, offset: -T / 2, rotation: 270, w: 2.1, d: 0.6 };
    expect(checkClearances(room([run1, run2], 'KUECHE')).filter((f) => f.severity === 'error')).toEqual([]);
    const parallel = room([at('k1', 'kuechenzeile', 2.7, 0.6, 2.5), facingSouth('k2', 'kuechenzeile', 2.7, 0.6, 2.5, T / 2 + 0.6 + 1.1 + 0.6)], 'KUECHE');
    expect(checkClearances(parallel).filter((f) => f.code === 'MOEBEL-BEWEGUNG').map((f) => Math.round(f.missing! * 100))).toEqual([10, 10]);
  });
});

describe('Türen', () => {
  const door = (extra: Partial<CDoor> = {}): CDoor => ({ id: 'd1', wallId: 'w1', t: 1, width: 0.885, clearWidth: 0.81, hinge: 'a', swing: 'in', swingInto: 'r1', kind: 'innen', ...extra });
  it('Stellfläche im Türaufschlag: Fehler; Schiebetür: nicht', () => {
    const p = room([at('a', 'kleiderschrank', 1.2, 0.6, 1.2, 0.2)], 'SCHLAFEN', [door()]);
    expect(of(checkClearances(p), 'a', 'MOEBEL-TUER').map((f) => f.other)).toEqual(['d1']);
    const sliding = room([at('a', 'kleiderschrank', 1.2, 0.6, 1.2, 0.2)], 'SCHLAFEN', [door({ swing: 'sliding' })]);
    expect(of(checkClearances(sliding), 'a', 'MOEBEL-TUER')).toEqual([]);
  });
  it('Türleibung: Küche und Bad mindestens 0,10 m (DIN 18022)', () => {
    // Küchenzeile endet 0,05 m neben der Leibung (Tür bei t = 1, Leibung bei 1,4425); Aufschlag zur anderen Seite
    const p = room([at('k', 'kuechenzeile', 2.1, 0.6, 1.4425 + 0.05 + 1.05)], 'KUECHE', [door({ hinge: 'a', swingInto: null, swing: 'out' })]);
    const r = of(checkClearances({ ...p, doors: [{ ...p.doors[0]!, swing: 'sliding' }] }), 'k', 'MOEBEL-TUER');
    expect(r).toHaveLength(1);
    expect(r[0]!.missing).toBeCloseTo(0.05, 3);
    expect(r[0]!.src).toContain('DIN 18022');
  });
  it('Türaufschlag über der Bewegungsfläche: im Bad mehr als die Hälfte → Fehler (VDI 6000-1 9.2), im Schlafraum Hinweis', () => {
    // WC an der Nordwand gegenüber der Tür in der Südwand: der Flügel (0,81 m) reicht in die Fläche vor dem WC
    const wc = (rt: string) => room([facingSouth('wc', 'wc', 0.4, 0.6, 1, 4 - T / 2)], rt, [door()]);
    // Raum ist 3,8 m tief: der Aufschlag erreicht das WC nicht – zuerst den Raum auf 1,6 m verkleinern (Nordwand bei y = 1,7)
    const small = (rt: string): CPart => { const p = wc(rt); p.walls = p.walls.map((w) => (w.id === 'w3' ? { ...w, a: [0, 1.7], b: [5, 1.7] } : w)); p.furniture = [facingSouth('wc', 'wc', 0.4, 0.6, 1.1, 1.7 - T / 2)]; return p; };
    const bath = checkClearances(small('BAD')).filter((f) => f.code === 'MOEBEL-TUERSCHWENK');
    expect(bath.map((f) => f.severity)).toEqual(['error']);
    const bed = checkClearances(small('SCHLAFEN')).filter((f) => f.code === 'MOEBEL-TUERSCHWENK');
    expect(bed.map((f) => f.severity)).toEqual(['hint']);
  });
  it('vor dem Waschtisch darf die Badtür aufschlagen (Nutzerfestlegung 26.11.2026)', () => {
    const p = room([facingSouth('wt', 'waschtisch', 0.6, 0.5, 1, 4 - T / 2)], 'BAD', [door()]);
    p.walls = p.walls.map((w) => (w.id === 'w3' ? { ...w, a: [0, 1.7], b: [5, 1.7] } : w));
    p.furniture = [facingSouth('wt', 'waschtisch', 0.6, 0.5, 1.1, 1.7 - T / 2)];
    expect(checkClearances(p).filter((f) => f.code === 'MOEBEL-TUERSCHWENK')).toEqual([]);
    // gleiche Lage mit WC: weiterhin Fehler
    const q = { ...p, furniture: [facingSouth('wc', 'wc', 0.4, 0.6, 1.1, 1.7 - T / 2)] };
    expect(checkClearances(q).filter((f) => f.code === 'MOEBEL-TUERSCHWENK').map((f) => f.severity)).toEqual(['error']);
  });
});

describe('Bad: Seitenabstände (DIN 18022 Tab. 3, VDI 6000-1 Tab. 5)', () => {
  it('WC 0,20 zur Wand, 0,25 bei Wänden auf beiden Seiten; 0,20 zum Waschtisch', () => {
    const wcAt = (x: number) => room([at('wc', 'wc', 0.4, 0.6, x)], 'BAD');
    expect(of(checkClearances(wcAt(T / 2 + 0.2 + 0.2)), 'wc', 'MOEBEL-SEITE')).toEqual([]);
    const near = of(checkClearances(wcAt(T / 2 + 0.1 + 0.2)), 'wc', 'MOEBEL-SEITE');
    expect(near.map((f) => [f.other, Math.round(f.missing! * 100)])).toEqual([['w2', 10]]);
    // WC-Raum 0,85 m breit: Wände beiderseits 0,225 entfernt → 0,25 verlangt
    const narrow = room([at('wc', 'wc', 0.4, 0.6, 2.5)], 'WC');
    narrow.walls = narrow.walls.map((w) => (w.id === 'w2' ? { ...w, a: [2.075, 0], b: [2.075, 4] } : w.id === 'w4' ? { ...w, a: [2.925, 0], b: [2.925, 4] } : w));
    const both = of(checkClearances(narrow), 'wc', 'MOEBEL-SEITE');
    expect(both.map((f) => f.need)).toEqual([0.25, 0.25]);
    const pair = room([at('wc', 'wc', 0.4, 0.6, 2), at('wt', 'waschtisch', 0.6, 0.45, 2 + 0.2 + 0.1 + 0.3)], 'BAD');
    const p = checkClearances(pair).filter((f) => f.code === 'MOEBEL-SEITE');
    expect(p).toHaveLength(1);
    expect(p[0]!.missing).toBeCloseTo(0.1, 3);
  });
  it('Dusche und Badewanne dürfen an Wand und aneinander stehen', () => {
    const p = room([at('du', 'dusche', 0.9, 0.9, T / 2 + 0.45), at('ba', 'badewanne', 1.7, 0.75, T / 2 + 0.9 + 0.85)], 'BAD');
    expect(checkClearances(p).filter((f) => f.code === 'MOEBEL-SEITE')).toEqual([]);
  });
});

describe('Prüfung eines bewegten Möbels (Editor)', () => {
  it('Nachbarn nur, soweit das bewegte Möbel sie stört', () => {
    // Schrank a hat schon vorher zu wenig Platz (Wand im Norden nicht im Spiel: Stuhl x davor), b wird vor das Sofa geschoben
    const p = room([at('a', 'kleiderschrank', 1.2, 0.6, 1), block('x', 1, T / 2 + 0.6 + 0.3), at('s', 'sofa', 2, 0.85, 3.6), at('b', 'kleiderschrank', 0.8, 0.6, 3.6, 0.85 + 0.3)]);
    const fs = checkClearances(p, { subjects: new Set(['b']) });
    expect(fs.some((f) => f.id === 'a')).toBe(false);
    expect(fs.some((f) => f.id === 's' && f.code === 'MOEBEL-BEWEGUNG' && f.other === 'b')).toBe(true);
  });
  it('Einblendung beim Ziehen: Bewegungsflächen der Möbel im Umkreis von 0,5 m', () => {
    const p = room([at('s', 'sofa', 2, 0.85, 3.6), at('b', 'kleiderschrank', 0.8, 0.6, 1.2)]);
    expect(nearbyZones(p, 'b').map((z) => z.owner)).toEqual([]);
    const close = room([at('s', 'sofa', 2, 0.85, 3.6), at('b', 'kleiderschrank', 0.8, 0.6, 1.9)]);
    expect([...new Set(nearbyZones(close, 'b').map((z) => z.owner))]).toEqual(['s']);
  });
});

describe('barrierefrei (DIN 18040-2)', () => {
  it('vor sonstigen Möbeln 0,90 m (BF) bzw. 1,50 m (R); Bad 1,20 × 1,20', () => {
    const p = room([at('a', 'kleiderschrank', 1.2, 0.6, 2.5), block('x', 2.5, T / 2 + 0.6 + 0.8)]);
    expect(of(checkClearances(p, { mode: 'standard' }), 'a').map((f) => f.severity)).toEqual(['hint']);
    const bf = of(checkClearances(p, { mode: 'BF' }), 'a', 'MOEBEL-BEWEGUNG');
    expect(bf[0]).toMatchObject({ severity: 'error', src: 'DIN 18040-2 5.4' });
    expect(bf[0]!.missing).toBeCloseTo(0.1, 3);
    const z = clearanceZones(room([at('wc', 'wc', 0.4, 0.6, 2.5)], 'BAD'), 'wc', 'R')[0]!;
    expect([z.min, z.src]).toEqual([1.5, 'DIN 18040-2 5.5.2']);
  });
  it('Bewegungsfläche an Türen nur rollstuhlgerecht (DIN 18040-2 4.3.3.4, 5.3.1): 1,50 m breit ab 0,50 m neben dem Drücker', () => {
    // Tür bei t = 1 (lichte Breite 0,81), Band bei a (t = 0,595), Drücker bei t = 1,405: Fläche t 0,405 … 1,905, Aufschlagseite 1,50 tief
    const d: CDoor = { id: 'd1', wallId: 'w1', t: 1, width: 0.885, clearWidth: 0.81, hinge: 'a', swing: 'in', swingInto: 'r1', kind: 'innen' };
    const inArea = room([block('x', 1.75, T / 2 + 1.0)], 'SCHLAFEN', [d]);
    const r = of(checkClearances(inArea, { mode: 'R' }), 'x', 'MOEBEL-TUER');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ other: 'd1', severity: 'error', need: 1.5, src: 'DIN 18040-2 4.3.3.4, 5.3.1' });
    expect(of(checkClearances(inArea, { mode: 'BF' }), 'x', 'MOEBEL-TUER')).toEqual([]);
    expect(of(checkClearances(inArea), 'x', 'MOEBEL-TUER')).toEqual([]);
    // außerhalb (hinter 1,905 bzw. tiefer als 1,50 m vor der Wandfläche): frei
    expect(of(checkClearances(room([block('x', 2.3, T / 2 + 1.0)], 'SCHLAFEN', [d]), { mode: 'R' }), 'x', 'MOEBEL-TUER')).toEqual([]);
    expect(of(checkClearances(room([block('x', 1.0, T / 2 + 1.55)], 'SCHLAFEN', [d]), { mode: 'R' }), 'x', 'MOEBEL-TUER')).toEqual([]);
    // Schiebetür: beidseitig 1,20 m tief, je 0,50 m über die Öffnung hinaus (t 0,095 … 1,905)
    const sl = { ...d, swing: 'sliding' as const };
    expect(of(checkClearances(room([block('x', 0.4, T / 2 + 0.8)], 'SCHLAFEN', [sl]), { mode: 'R' }), 'x', 'MOEBEL-TUER')).toHaveLength(1);
    expect(of(checkClearances(room([block('x', 1.0, T / 2 + 1.25)], 'SCHLAFEN', [sl]), { mode: 'R' }), 'x', 'MOEBEL-TUER')).toEqual([]);
  });
  it('Bett: 1,20 an einer, 0,90 an der anderen Längsseite (BF)', () => {
    const p = room([at('b', 'bett-doppel', 1.6, 2, 2.5)]);
    const z = clearanceZones(p, 'b', 'BF').filter((x) => x.edge === 'left' || x.edge === 'right').map((x) => x.min).sort();
    expect(z).toEqual([0.9, 1.2]);
  });
  it('Wendefläche 1,20 × 1,20 m je Raum: leerer Raum gültig, vollgestellter Raum Fehler; Standard prüft sie nicht', () => {
    const poly: [number, number][] = [[0.1, 0.1], [4.9, 0.1], [4.9, 3.9], [0.1, 3.9]];
    const empty = room([]);
    expect(checkClearances(empty, { mode: 'BF', roomPolys: new Map([['r1', poly]]) })).toEqual([]);
    const full = room([0.7, 1.9, 3.1, 4.3].flatMap((x, i) => [at(`s${i}`, 'kleiderschrank', 1.2, 1.5, x), facingSouth(`n${i}`, 'kleiderschrank', 1.2, 1.5, x, 3.9)]));
    expect(checkClearances(full, { mode: 'BF', roomPolys: new Map([['r1', poly]]) }).filter((f) => f.code === 'MOEBEL-WENDEN').map((f) => f.id)).toEqual(['r1']);
    expect(checkClearances(full, { mode: 'standard', roomPolys: new Map([['r1', poly]]) }).some((f) => f.code === 'MOEBEL-WENDEN')).toBe(false);
  });
});

describe('Dusche in der Ecke (Nutzer 11.12.2026): Einstieg auch schräg vor der Dusche', () => {
  // Bad 2,2 × 2,2 m licht: Dusche 0,90 in der Ecke Süd/West, WC an der Westwand 20 cm davor, Waschtisch an der Südwand 20 cm daneben
  const W = 2.4, H = 2.4;
  const bath = (furniture: CFurniture[]): CPart => ({
    walls: [
      { id: 'w1', a: [0, 0], b: [W, 0], thickness: T, kind: 'innen', roomLeft: 'r1' },
      { id: 'w2', a: [0, 0], b: [0, H], thickness: T, kind: 'innen', roomRight: 'r1' },
      { id: 'w3', a: [0, H], b: [W, H], thickness: T, kind: 'innen', roomRight: 'r1' },
      { id: 'w4', a: [W, 0], b: [W, H], thickness: T, kind: 'innen', roomLeft: 'r1' }
    ] as CPart['walls'],
    doors: [], windows: [], furniture, rooms: [{ id: 'r1', type: 'BAD', at: [1.2, 1.2] }]
  });
  const shower = at('s', 'dusche', 0.9, 0.9, T / 2 + 0.45);
  const basin = at('b', 'waschtisch', 0.6, 0.55, T / 2 + 0.9 + 0.2 + 0.3);
  const wcAt = (y: number): CFurniture => ({ id: 'c', type: 'wc', roomId: 'r1', refWallId: 'w2', t: y, offset: -T / 2, rotation: 270, w: 0.4, d: 0.6 });
  it('WC an der Seitenwand 20 cm vor der Dusche: keine Bewegungsfläche verletzt', () => {
    const fs = checkClearances(bath([shower, basin, wcAt(T / 2 + 0.9 + 0.2 + 0.2)]));
    expect(fs.filter((f) => f.severity === 'error').map((f) => `${f.code}:${f.id}:${f.other ?? ''}`)).toEqual([]);
  });
  it('WC direkt vor der ganzen Dusche (kein Einstieg von 30 cm frei): Befund bleibt', () => {
    const wide: CFurniture = { ...wcAt(T / 2 + 0.9 + 0.3), w: 0.4, d: 1.9 };
    expect(of(checkClearances(bath([shower, wide])), 's', 'MOEBEL-BEWEGUNG').length).toBe(1);
  });
});

describe('Bewegungsfläche längs der Kante verschiebbar (Nutzer 13.12.2026)', () => {
  it('Bett: Schrägwand schneidet die Ecke der Langseite an – kein Befund, Fläche rückt längs der Langseite', () => {
    // Einzelbett mit rechter Langseite an der Ostwand, linke Langseite frei 0,90 m; Schrägwand kappt die Ecke am Fußende um 0,15 m
    const x = 5 - T / 2 - 0.45 - 0.9;
    const slant = { id: 'ws', a: [x - 0.45 - 0.4, 2.3], b: [x - 0.45 + 0.1, 1.8], thickness: 0.1, kind: 'innen' } as CPart['walls'][number];
    const p: CPart = { ...room([at('b', 'bett-einzel', 0.9, 2, x + 0.9)]), walls: [...walls(), slant] };
    const fs = of(checkClearances(p), 'b').filter((f) => f.code.startsWith('MOEBEL-BEWEGUNG'));
    expect(fs).toEqual([]);
  });
  it('Hindernis an nur 10 cm der Kante zählt nicht, über die halbe Kante schon', () => {
    // Schrank 1,9…3,1; Stuhl 1,4…2,0 berührt 0,10 m der Kante, 0,30 m vor der Vorderkante (nötig 0,70)
    const touch = room([at('m', 'kleiderschrank', 1.2, 0.6, 2.5), block('x', 1.7, T / 2 + 0.6 + 0.3)]);
    expect(of(checkClearances(touch), 'm', 'MOEBEL-BEWEGUNG')).toEqual([]);
    const half = room([at('m', 'kleiderschrank', 1.2, 0.6, 2.5), block('x', 2.2, T / 2 + 0.6 + 0.3)]);
    expect(of(checkClearances(half), 'm', 'MOEBEL-BEWEGUNG').length).toBe(1);
  });
});

describe('Arbeitsplatz im Büro nach ASR A1.2 (Dok. 123, 16.12.2026)', () => {
  const sideboard = (y: number): CFurniture => facingSouth('s', 'sideboard', 1.6, 0.45, 2.5, y);
  it('Schreibtisch im Büro braucht 1,0 m davor, im Wohnraum 0,7 m; der Bürostuhl steht in der Fläche', () => {
    // Schrank 0,85 m vor dem Tisch: im Wohnen frei, im Büro fehlen 15 cm
    const y = T / 2 + 0.8 + 0.85 + 0.45;
    const desk = at('m', 'schreibtisch', 1.6, 0.8, 2.5);
    expect(of(checkClearances(room([desk, sideboard(y)], 'ARBEITEN')), 'm', 'MOEBEL-BEWEGUNG')).toEqual([]);
    const e = of(checkClearances(room([desk, sideboard(y)], 'BUERO')), 'm', 'MOEBEL-BEWEGUNG');
    expect(e).toHaveLength(1);
    expect(e[0]!.params.missing).toBe(15);
    expect(e[0]!.src).toMatch(/ASR A1\.2/);
    // Bürostuhl 0,1 m vor dem Tisch, Schrank 1,2 m: frei
    const chair = { id: 'c', type: 'stuhl', roomId: 'r1', refWallId: 'w1', t: 2.5, offset: T / 2 + 0.9, rotation: 0, w: 0.5, d: 0.5 } as CFurniture;
    expect(of(checkClearances(room([desk, chair, sideboard(T / 2 + 0.8 + 1.2 + 0.45)], 'BUERO')), 'm', 'MOEBEL-BEWEGUNG')).toEqual([]);
  });
  it('Büromöbel ohne Wohn-Gegenstück haben Regeln (Besprechungstisch, Urinal, Empfang)', async () => {
    const { clearanceDefIn } = await import('../src/clearances.js');
    for (const t of ['konferenztisch', 'urinal', 'empfang', 'stehtisch']) expect(clearanceDefIn(t, 'BESPRECHUNG'), t).not.toBeNull();
  });
});
