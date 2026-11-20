// Berichtsblatt „Abstandsflächen“ (Vorlage Entwurf „Machbarkeitsstudie“, Aufräumen nach Stufe 2/3). Reine Funktionen (testbar):
// Kennwerte und Aussage aus der Prüfung der App (ws.setbacks = POST /compute/setback-check → Engine scenarioSetbackCheck, mit
// Nachbargebäuden wie die Schicht in der Szene) und die Flächen für den Lageplan (sitePlanSVG, Option `setbacks`).
import { t } from '../i18n/index.svelte';
import { formatNumber } from '../util/math';
import type { SetbackCheckJson } from '../api/endpoints';
import type { Point2 } from '../types';

export interface SetbackSummary {
  /** geprüfte Flächen (Wände) der eigenen Gebäude */
  areas: number;
  /** Wände mit Verstoß */
  violations: number;
  /** Fläche außerhalb des Grundstücks bzw. überlappend (m²) */
  conflictArea: number;
  /** Flächen von Nachbargebäuden, die auf das Grundstück reichen (davon mit Konflikt) */
  contextAreas: number;
  contextConflicts: number;
  /** Regel: Tiefe = factor × H, mindestens minDepth */
  factor: number;
  minDepth: number;
  /** größte bzw. kleinste Tiefe der geprüften Flächen (m) */
  maxDepth: number | null;
  minDepthUsed: number | null;
  /** Verstöße nach Art (eine Wand kann mehrere haben) */
  byIssue: { plot: number; overlap: number; building: number };
  /** Hinweise (kein Verstoß): Flächen über die Straßenmitte, Anzahl und m² */
  streetNotes: number;
  streetExcessArea: number;
}

export function setbackSummary(c: SetbackCheckJson): SetbackSummary {
  const depths = c.areas.map((a) => a.depth).filter((v) => Number.isFinite(v));
  const byIssue = { plot: 0, overlap: 0, building: 0 };
  for (const a of c.areas) if (!a.ok) for (const i of new Set(a.issues)) byIssue[i] = (byIssue[i] ?? 0) + 1;
  return {
    areas: c.areas.length,
    violations: c.violations,
    conflictArea: c.conflictArea,
    contextAreas: c.context?.length ?? 0,
    contextConflicts: c.context?.filter((a) => !a.ok).length ?? 0,
    factor: c.rules?.factor ?? 0.4,
    minDepth: c.rules?.minDepth ?? 3,
    maxDepth: depths.length ? Math.max(...depths) : null,
    minDepthUsed: depths.length ? Math.min(...depths) : null,
    byIssue,
    streetNotes: c.notes ?? 0,
    streetExcessArea: c.streetExcessArea ?? 0,
  };
}

/** Überschrift als Aussage: „Alle 24 Abstandsflächen liegen auf dem Grundstück“ bzw. „3 Wände verletzen die Abstandsflächen“ */
export function setbackHeadline(s: SetbackSummary | null, loading = false): string {
  if (!s) return loading ? t('Setback areas are being checked') : t('No buildings to check yet');
  if (!s.areas) return t('No buildings to check yet');
  if (!s.violations) return t('All {n} setback areas are kept', { n: formatNumber(s.areas, 0) });
  return s.violations === 1 ? t('1 wall violates the setback areas') : t('{n} walls violate the setback areas', { n: formatNumber(s.violations, 0) });
}

/** Flächen für den Lageplan: eigene (frei bzw. Konflikt) und die der Nachbargebäude auf dem Grundstück */
export function setbackPlanAreas(c: SetbackCheckJson | null): { pts: Point2[]; kind: 'free' | 'existing' | 'conflict' | 'street' }[] {
  if (!c) return [];
  return [
    ...(c.context ?? []).map((a) => ({ pts: a.polygon, kind: (a.ok ? 'existing' : 'conflict') as 'existing' | 'conflict' })),
    ...c.areas.filter((a) => !a.notes?.includes('boundary')).map((a) => ({ pts: a.polygon, kind: (!a.ok ? 'conflict' : a.notes?.includes('street') ? 'street' : 'free') as 'free' | 'conflict' | 'street' })),
  ];
}
