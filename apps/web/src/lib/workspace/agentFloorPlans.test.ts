import { describe, expect, it, vi } from 'vitest';
import { startAgentFloorPlans, type AgentFloorPlanHost } from './agentFloorPlans';
import type { PlotraObject } from '../types';

const building = (id: string, floors = 4) =>
  ({
    id,
    type: 'building',
    properties: { name: id },
    footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 30, y: 0 }], width: 12 },
    transformation: { rotation: 0, position: { x: 0, y: 0 } },
    detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: floors, firstFloorHeight: 3, floorHeight: 3 }] }
  }) as unknown as PlotraObject;

function host(objects: PlotraObject[], evaluationId = 'e1'): AgentFloorPlanHost & { updates: string[] } {
  const h = {
    projectId: 'p1',
    evaluationId,
    objects,
    globalInputs: { k: 1 },
    updates: [] as string[],
    update(id: string) {
      h.updates.push(id);
    },
    reloadEvaluation: vi.fn(async () => undefined)
  };
  return h;
}

describe('startAgentFloorPlans (assistant starts the floor plans)', () => {
  it('reloads, then starts the buildings one after the other like the panel button', async () => {
    const h = host([building('a'), building('b')]);
    const running = new Set<string>();
    const calls: string[] = [];
    const plans = {
      detecting: false,
      running: (id: string) => running.has(id),
      start: vi.fn(async (_p: string, b: { id: string }, effort: string, _prisms: unknown, opts: { userProjectDefaults?: unknown; adopt?: (nb: never) => void }) => {
        calls.push(`${b.id}:${effort}`);
        expect(opts.userProjectDefaults).toEqual({ k: 1 });
        opts.adopt?.({ id: b.id } as never);
        running.add(b.id);
        // der Auftrag ist nach dem nächsten Warten fertig
        setTimeout(() => running.delete(b.id), 0);
      })
    };
    const wait = vi.fn((ms: number) => new Promise((r) => setTimeout(r, Math.min(ms, 1))));
    await startAgentFloorPlans(h, { evaluationId: 'e1', buildingIds: ['a', 'missing', 'b'], effort: 'fast' }, { plans: plans as never, wait });
    expect(h.reloadEvaluation).toHaveBeenCalledOnce();
    expect(calls).toEqual(['a:fast', 'b:fast']);
    expect(h.updates).toEqual(['a', 'b']);
    // vor „b“ auf den laufenden Auftrag von „a“ gewartet
    expect(wait).toHaveBeenCalledWith(2000);
  });

  it('does nothing for another scenario', async () => {
    const h = host([building('a')], 'other');
    const plans = { detecting: false, running: () => false, start: vi.fn() };
    await startAgentFloorPlans(h, { evaluationId: 'e1', buildingIds: ['a'] }, { plans: plans as never });
    expect(plans.start).not.toHaveBeenCalled();
    expect(h.reloadEvaluation).not.toHaveBeenCalled();
  });

  it('waits for the building law of the site before starting', async () => {
    const h = host([building('a')]);
    const plans = { detecting: true, running: () => false, start: vi.fn() };
    let waited = 0;
    const wait = async () => {
      if (++waited === 3) plans.detecting = false;
    };
    await startAgentFloorPlans(h, { evaluationId: 'e1', buildingIds: ['a'] }, { plans: plans as never, wait });
    expect(waited).toBe(3);
    expect(plans.start).toHaveBeenCalledOnce();
  });
});
