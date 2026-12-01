// Gebäudeverbund im Store (Dok. 69): Verbundauswahl, gemeinsames Verschieben/Drehen und Löschen sowie die Bearbeitung des
// Umrisses – jeweils ein Undo-Schritt. Server und Browser-Engine sind ersetzt; neu zerlegt wird mit der echten Engine.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { regenerateBuilding as engineRegenerate } from '@plotra/engine';
import type { BuildingObject, Evaluation, PlotraObject, Point2 } from '../types';

vi.mock('../engine/localEngine', () => ({ previewCompute: () => Promise.resolve(null), warmupLocalEngine: () => undefined }));
vi.mock('../api/endpoints', async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    computeApi: { regenerateBuilding: vi.fn(async (req: unknown) => engineRegenerate(req as never)) },
    evaluationApi: { save: vi.fn(async () => ({ checksum: 'x' })), get: vi.fn() }
  };
});

const { WorkspaceStore } = await import('./store.svelte');

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 }
];
function building(id: string, polygon: Point2[], complexId?: string): BuildingObject {
  return {
    id,
    type: 'building',
    footprint: { type: 'polygon', polygon },
    detailing: { type: 'basic', floors: [{ height: 4, functionId: 'commercial' }, { height: 3, functionId: 'apartments' }, { height: 3, functionId: 'apartments' }], niaToGfaRatio: 0.8 },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    properties: { isLocked: false, isVisible: true, ...(complexId ? { complexId } : {}) }
  };
}
const objects = (): PlotraObject[] => [building('A', rect(0, 0, 40, 12), 'A'), building('A~1', rect(14, 12, 26, 32), 'A'), building('L', rect(60, 0, 80, 12))];

function store(objs = objects()) {
  const ws = new WorkspaceStore('p', 'e');
  ws.applyEvaluation({ _id: 'e', plotraObjects: objs } as unknown as Evaluation);
  return ws;
}
const pos = (ws: InstanceType<typeof WorkspaceStore>, id: string) => ws.objects.find((o) => o.id === id)!.transformation;

beforeEach(() => vi.useFakeTimers());

describe('Store: Verbundauswahl', () => {
  it('Klick auf ein Teil bietet den Verbund an; selectComplex wählt alle Teile, selectPartOnly nur das eine', () => {
    const ws = store();
    ws.selectedId = 'A~1';
    expect(ws.selectedComplexParts.map((p) => p.id)).toEqual(['A', 'A~1']);
    expect(ws.selectedComplex).toEqual([]);
    expect(ws.transformIds).toEqual(['A~1']);
    expect(ws.selectComplex()).toBe(true);
    expect(ws.selectedComplex.map((p) => p.id)).toEqual(['A', 'A~1']);
    expect(ws.transformIds).toEqual(['A', 'A~1']);
    ws.selectPartOnly();
    expect(ws.selectedComplex).toEqual([]);
  });
  it('ein Gebäude ohne Verbund bietet nichts an; Wechsel zu einem anderen Gebäude hebt die Verbundauswahl auf', () => {
    const ws = store();
    ws.selectedId = 'L';
    expect(ws.selectedComplexParts).toEqual([]);
    expect(ws.selectComplex()).toBe(false);
    ws.selectComplex('A');
    ws.selectedId = 'L';
    expect(ws.selectedComplex).toEqual([]);
  });
});

describe('Store: Verschieben, Drehen, Löschen des Verbunds', () => {
  it('Verschieben wirkt auf alle Teile, Undo und Redo als ein Schritt', () => {
    const ws = store();
    ws.selectComplex('A');
    ws.moveSelection(10, 5);
    expect(pos(ws, 'A').position).toEqual({ x: 10, y: 5 });
    expect(pos(ws, 'A~1').position).toEqual({ x: 10, y: 5 });
    expect(pos(ws, 'L').position).toEqual({ x: 0, y: 0 });
    ws.undo();
    expect(pos(ws, 'A').position).toEqual({ x: 0, y: 0 });
    expect(pos(ws, 'A~1').position).toEqual({ x: 0, y: 0 });
    expect(ws.canUndo).toBe(false);
    ws.redo();
    expect(pos(ws, 'A~1').position).toEqual({ x: 10, y: 5 });
  });
  it('Drehen um einen gemeinsamen Punkt, ein Undo-Schritt; ohne Verbundauswahl nur das Teil', () => {
    const ws = store();
    ws.selectComplex('A');
    ws.rotateSelection({ x: 20, y: 6 }, 90);
    expect(pos(ws, 'A').rotation).toBe(90);
    expect(pos(ws, 'A~1').rotation).toBe(90);
    expect(pos(ws, 'A').position.x).toBeCloseTo(26);
    expect(pos(ws, 'A').position.y).toBeCloseTo(-14);
    ws.undo();
    expect(pos(ws, 'A~1').rotation).toBe(0);
    ws.selectPartOnly();
    ws.selectedId = 'A~1';
    ws.moveSelection(1, 0);
    expect(pos(ws, 'A~1').position.x).toBe(1);
    expect(pos(ws, 'A').position.x).toBe(0);
  });
  it('Löschen eines Teils fragt nach; „ganzer Verbund“ löscht alle Teile in einem Schritt', () => {
    const ws = store();
    ws.selectedId = 'A';
    ws.requestRemove('A');
    expect(ws.deleteAsk).toEqual({ id: 'A', complexId: 'A', parts: 2 });
    expect(ws.objects).toHaveLength(3);
    ws.answerDelete('all');
    expect(ws.objects.map((o) => o.id)).toEqual(['L']);
    ws.undo();
    expect(ws.objects).toHaveLength(3);
  });
  it('„nur dieses Teil“ löscht ein Teil; ganz gewählter Verbund wird ohne Rückfrage ganz gelöscht', () => {
    const ws = store();
    ws.requestRemove('A~1');
    ws.answerDelete('part');
    expect(ws.objects.map((o) => o.id)).toEqual(['A', 'L']);
    const ws2 = store();
    ws2.selectComplex('A~1');
    ws2.requestRemove('A~1');
    expect(ws2.deleteAsk).toBeNull();
    expect(ws2.objects.map((o) => o.id)).toEqual(['L']);
  });
});

describe('Store: Umriss des Verbunds bearbeiten', () => {
  it('vereinigt die Teile zu einem Polygon, nach dem Bearbeiten zerlegt die Engine neu – ein Undo-Schritt', async () => {
    const ws = store();
    ws.selectedId = 'A~1';
    expect(ws.startComplexOutline()).toBe(true);
    expect(ws.objects.map((o) => o.id)).toEqual(['A', 'L']);
    const merged = ws.objects[0] as BuildingObject;
    expect(merged.footprint.type).toBe('polygon');
    expect(ws.outlineEdit?.id).toBe('A');
    expect(ws.selectedId).toBe('A');
    // Nutzer verlängert den Ansatz um 8 m (zwei Ecken gezogen = zwei Bearbeitungsschritte)
    const poly = merged.footprint.type === 'polygon' ? merged.footprint.polygon : [];
    for (const q of poly.filter((p) => Math.abs(p.y - 32) < 1e-6)) {
      const i = poly.indexOf(q);
      ws.update('A', (o) => {
        const fp = (o as BuildingObject).footprint as { polygon: Point2[] };
        fp.polygon[i] = { x: q.x, y: 40 };
        return o;
      });
    }
    const ok = await ws.finishComplexOutline();
    expect(ok).toBe(true);
    expect(ws.outlineEdit).toBeNull();
    const parts = ws.objects.filter((o) => (o.properties as { complexId?: string }).complexId === 'A');
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.some((p) => p.id === 'A')).toBe(true);
    // die neuen Teile sind gemeinsam gewählt
    expect(ws.selectedComplex.length).toBe(parts.length);
    // ein Undo bringt die ursprünglichen zwei Teile zurück
    ws.undo();
    expect(ws.objects.map((o) => o.id)).toEqual(['A', 'A~1', 'L']);
    expect(ws.canUndo).toBe(false);
  });
  it('Abbrechen stellt die Teile ohne Undo-Eintrag wieder her; Undo des Vereinigens beendet die Bearbeitung', () => {
    const ws = store();
    ws.startComplexOutline('A');
    ws.cancelComplexOutline();
    expect(ws.objects.map((o) => o.id)).toEqual(['A', 'A~1', 'L']);
    expect(ws.canUndo).toBe(false);
    expect(ws.selectedComplex.map((p) => p.id)).toEqual(['A', 'A~1']);
    ws.startComplexOutline('A');
    ws.undo();
    expect(ws.outlineEdit).toBeNull();
    expect(ws.objects.map((o) => o.id)).toEqual(['A', 'A~1', 'L']);
  });
});
