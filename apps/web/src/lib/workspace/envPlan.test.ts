// Umweltblatt (Nutzer 17.12.2026): Pläne mit Farbsaum und Kennzahlen statt Tabelle.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import type { BuildingObject } from '../types';
import { envPlanSVG, envSummary } from './envPlan';
import { facadeEdges, facadeSidesOf, withOverride } from './environment';

const fx = JSON.parse(readFileSync(new URL('./__fixtures__/neustadt-848a-eg-ug.json', import.meta.url), 'utf8')) as { objects: BuildingObject[] };
const C = { building: '#fff', line: '#222', ink: '#222' };

describe('Umweltblatt', () => {
  let b = fx.objects.find((o) => o.type === 'building' && o.detailing?.type === 'detailed') as BuildingObject;
  const edges = facadeEdges(b);
  const n = b.detailing.type === 'detailed' ? b.detailing.blocks.length : 0;
  let k = 0;
  for (let i = 0; i < n; i++)
    for (const side of facadeSidesOf(edges, i)) {
      b = withOverride(b, i, 'sideNoise', side, (['quiet', 'moderate', 'loud', 'very_loud'] as const)[k % 4]);
      b = withOverride(b, i, 'sideSun', side, [1, 2, 3.5, 5][k % 4]);
      k++;
    }
  it('zeichnet je Fassade einen Farbsaum und zählt die Fassaden', () => {
    const svg = envPlanSVG(b, null, 'noise', C)!;
    expect(svg).toContain('<svg');
    expect((svg.match(/<path/g) ?? []).length).toBeGreaterThan(k);
    const s = envSummary(b, null);
    expect(s.facades).toBe(k);
    expect(Object.values(s.noise).reduce((a, x) => a + x, 0)).toBe(k);
    expect(s.sunMin).toBe(1);
    expect(s.sunMax).toBe(5);
    if (process.env.ENV_SVG) writeFileSync(process.env.ENV_SVG, envPlanSVG(b, null, 'sun', C)!.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"'));
  });
  it('ohne Werte kein Plan', () => {
    const plain = fx.objects.find((o) => o.type === 'building' && o.detailing?.type === 'detailed') as BuildingObject;
    expect(envPlanSVG(plain, null, 'sun', C)).toBeNull();
  });
});
