import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { pdfPlanInfo, scaleFromText } from '../src/lib/planInfo.js';

describe('Planangaben aus dem PDF', () => {
  it('Maßstab aus dem Plantext', () => {
    expect(scaleFromText('WOHNBEBAUUNG STAUFFENBERGALLEE 9M  Lageplan Maßstab 1:1000')).toBe(1000);
    expect(scaleFromText('M 1:500 Detail 1:50')).toBe(500);
    expect(scaleFromText('Lageplan 1 : 1.000')).toBe(1000);
    expect(scaleFromText('Ansicht 1:100, Schnitt 1:50')).toBeNull();
    expect(scaleFromText('Bebauungsplan Nr. 12')).toBeNull();
  });

  const SAMPLE = process.env.PLAN_INFO_PDF;
  it.skipIf(!SAMPLE || !fs.existsSync(SAMPLE))('echter Lageplan: Blatt, Maßstab, Fangpunkte', async () => {
    const info = await pdfPlanInfo(fs.readFileSync(SAMPLE!), 1);
    console.log('INFO', info?.sheet, info?.scale, (info?.snap.length ?? 0) / 2);
    expect(info?.scale).toBe(1000);
    expect(info!.snap.length).toBeGreaterThan(200);
  }, 60_000);
});
