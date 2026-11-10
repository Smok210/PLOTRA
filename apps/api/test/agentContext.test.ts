import { describe, expect, it } from 'vitest';
import { scenarioState } from '../src/lib/agent/agent.js';

describe('agent context: current scenario figures', () => {
  it('carries version and current parking figures, incl. target vs. provided', () => {
    const ev = {
      version: 7,
      updated_at: '2026-11-09T20:00:00.000Z',
      statistics: JSON.stringify([
        { name: 'NUMBER_OF_APTS', value: 86 },
        { name: 'GFA', value: 7950.2 },
        { name: 'FLOOR_AREA_RATIO', value: 2.23 },
        { name: 'UNDERGROUND_PARKING_SPOTS', value: 85.001 },
        { name: 'GROUND_PARKING_SPOTS', value: 0 },
      ]),
      plotra_objects: JSON.stringify([{ type: 'parking', properties: { requiredSpots: 47 } }, { type: 'building', properties: {} }]),
    } as any;
    const lines = scenarioState(ev).join('\n');
    expect(lines).toContain('Scenario version: 7');
    expect(lines).toContain('units 86');
    expect(lines).toContain('underground garage 85');
    expect(lines).toContain('required spots 47 (provided − required 38)');
  });
  it('without stored statistics it asks for the read tools', () => {
    const lines = scenarioState({ version: 1, updated_at: 'x', statistics: '[]', plotra_objects: '[]' } as any).join('\n');
    expect(lines).toMatch(/not computed yet/);
  });
});
