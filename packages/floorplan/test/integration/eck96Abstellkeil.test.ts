/**
 * Nutzer 17.12.2026 (Leipziger Straße, Neustadt): „grafische Fehler in den Wohnungen und der verzerrten Ecken“ – schräge Wand zwischen
 * Abstellraum und Schlafen, Möbel über der Wand. Eckabschnitt mit 96°-Ecke und Eckkern: je Schenkel ein Abstellraum vom Kern bis zur
 * Fassade band beide Schenkel starr aneinander (Kette über die Kernwände, die die Suche nicht sah), das Bauteilmodell (Stufe 4) fand
 * keine Lage, ausgeliefert wurde Stufe 3 mit schiefen Zimmerwänden. Jetzt nimmt der Abstellraum den Keil auf (leicht trapezförmig).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { initData } from '@/host';
import { planServerChain } from './serverChain';
import { planDefects } from '../freiform/sauberkeit';
import { PIPELINE_READY } from './ready';

describe('96°-Ecke mit Eckkern: Abstellraum als Keil', () => {
  it.skipIf(!PIPELINE_READY)('erste Variante aus dem Bauteilmodell, ohne schiefe Innenwände und ohne Möbel in Wänden', () => {
    initData();
    const { block } = JSON.parse(readFileSync(new URL('../fixtures/eck96Abstellkeil.json', import.meta.url), 'utf8'));
    const r = planServerChain(block, 5);
    expect(r.plan).toBeTruthy();
    const v0 = r.plan!.variants[0] as { skewStage?: number };
    expect(v0.skewStage).toBe(4);
    const hits = planDefects(v0 as never).filter((h) => h.kind === 'schief' || h.kind === 'moebel');
    expect(hits.map((h) => `${h.kind} ${h.note}`)).toEqual([]);
    // Nutzer 17.12.2026 („Wände bei Winkeln, die nicht 90° sind, merkwürdig verzerrt“): neben Varianten aus dem Bauteilmodell keine aus
    // Stufe 3 (Übergang) mit schiefen Zimmerwänden, verdrehten Möbeln und Balkonen
    expect(r.plan!.variants.map((v) => (v as { skewStage?: number }).skewStage)).not.toContain(3);
  }, 900_000);
});
