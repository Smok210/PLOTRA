/**
 * Findings of the floor stages (S1 plate, S2 precheck) via rules/report.makeFinding (module-contracts §3, §4.4):
 * severity policy, provenance and wording come from A2. Rules of the catalogue are looked up with ruleMeta();
 * the two plate hints that are not part of the catalogue (N1 approximation, plate shape) get a local design meta.
 */
import type { Finding, Id, RuleId, RuleMeta } from '@/model';
import { makeFinding, ruleMeta } from '@/rules';

/** gen/floor-only hints (designInference, never hard). */
const LOCAL_RULES: Readonly<Record<string, RuleMeta>> = {
  N1: {
    id: 'N1', title_de: 'Rechtwinkel-Näherung des Umrisses', scope: 'floor', category: 'design', basis: 'designInference',
    defaultSeverity: 'warning', paramKeys: [], refs: ['N1'], allowsBaseFallback: true, generationTier: 'construction',
  },
  // RFC 017 (E3): lift by the office option „Aufzug ab n Geschossen“ (no Aufzugspflicht)
  'BUERO-AUFZUG': {
    id: 'BUERO-AUFZUG', title_de: 'Aufzug nach Büroregel', scope: 'floor', category: 'design', basis: 'designFact',
    defaultSeverity: 'info', paramKeys: [], refs: ['A-17'], allowsBaseFallback: true, generationTier: 'construction',
  },
  'PLATTE-FORM': {
    id: 'PLATTE-FORM', title_de: 'Plattenform', scope: 'floor', category: 'design', basis: 'designInference',
    defaultSeverity: 'info', paramKeys: [], refs: ['A-11'], allowsBaseFallback: true, generationTier: 'construction',
  },
};

export interface FloorFindingOptions {
  status: Finding['status'];
  message_de: string;
  elementIds?: Id[];
  measured?: number | string;
  required?: number | string;
  unit?: Finding['unit'];
  idSuffix?: string;
}

/** Finding with effective severity and provenance (architektur-generator §6.3). */
export function floorFinding(P: Parameters<typeof makeFinding>[1], ruleId: RuleId, o: FloorFindingOptions): Finding {
  return makeFinding(LOCAL_RULES[ruleId] ?? ruleMeta(ruleId), P, o);
}
