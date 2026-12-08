import { DEFAULT_PROJECT_OPTIONS } from '@/model';
import { describe, expect, it } from 'vitest';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../../../../test/fixtures/builders';
import { LIBRARY, WOHNFLUR_LIBRARY } from './index';
import { BAUKASTEN_PRIOR, baukastenCandidates, baukastenNeedsVariant, baukastenPatterns } from './zonenBaukasten';
import baukastenJson from './zonenBaukasten.json';

/** Zonenbaukasten (library/zonenBaukasten.ts): committed bench result zonenBaukasten.json → patterns of the standard library. */
const KEPT = (baukastenJson as { kept: string[] }).kept;

describe('Zonenbaukasten', () => {
  it('Kandidaten sind deterministisch, ids eindeutig, alle binden an eine zertifizierte Vorlageninstanz', () => {
    const a = baukastenCandidates();
    const b = baukastenCandidates();
    expect(a.map((p) => p.id)).toEqual(b.map((p) => p.id));
    expect(new Set(a.map((p) => p.id)).size).toBe(a.length);
    const cert = certifyLibrary(a, makeRulesJson(), makeProfileView('SN'), { templateVariants: DEFAULT_PROJECT_OPTIONS.templateVariants });
    expect(cert.errors).toEqual([]);
    expect(a.filter((p) => !cert.bindings.find((x) => x.patternId === p.id)?.ok).map((p) => p.id)).toEqual([]);
  }, 120_000);

  it('jede aufgenommene id ist ein Kandidat und steht in der Standardbibliothek', () => {
    const ids = new Set(baukastenCandidates().map((p) => p.id));
    for (const id of KEPT) {
      expect(ids.has(id), id).toBe(true);
      // Zimmer an der Wohnküche (C3_WK_AZ) bindet nur mit Vorlagenvariante → WOHNFLUR_LIBRARY (Standard: aktiv)
      expect([...LIBRARY, ...WOHNFLUR_LIBRARY].filter((p) => p.id === id).length, id).toBe(1);
    }
    expect(baukastenPatterns().length).toBe(KEPT.length);
    expect(LIBRARY.filter((p) => p.id.startsWith('ZB-')).length + WOHNFLUR_LIBRARY.filter((p) => p.id.startsWith('ZB-')).length).toBe(KEPT.length);
    expect(WOHNFLUR_LIBRARY.filter((p) => p.id.startsWith('ZB-')).every((p) => baukastenNeedsVariant(p))).toBe(true);
  });

  it('Muster tragen deutsche Bezeichnung, Herkunft und stehen hinter den Handmustern', () => {
    for (const p of baukastenPatterns()) {
      expect(p.label_de).toMatch(/^\d Zi /);
      expect(p.source_de).toMatch(/^BKG-H Zonenbaukasten/);
      expect(p.prior).toBe(BAUKASTEN_PRIOR);
      expect(p.requires.length).toBeGreaterThan(0);
    }
  });
});
