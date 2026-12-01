// Lernen aus Korrekturen (Dok. 52 §3): Stand für den Nutzer und Verwaltung für Admins (apps/api routes/learning.ts).
import { http } from './http';

/** users.settings.learning: 'on' Büro und global (Standard), 'office' nur fürs eigene Büro, 'off' aus */
export type LearningMode = 'on' | 'office' | 'off';

export interface LearnedItem {
  /** 'room:BAD' (Raumgröße je Raumtyp) bzw. 'weight:s_circ' (Gewicht eines Score-Terms) */
  key: string;
  factor: number;
  scope: 'office' | 'global';
}

/** Gelernte Präferenzen, mit denen eine Grundrissberechnung lief (Auftrag: settings.learned) */
export interface LearnedInfo {
  version: string;
  scope: 'office' | 'global' | 'office+global';
  globalVersion: number | null;
  officeVersion: number | null;
  items: LearnedItem[];
  summary_de: string;
}

export interface LearningStatus {
  mode: LearningMode;
  office: string | null;
  admin: boolean;
  effective: LearnedInfo | null;
}

export interface LearningNotice {
  id: number;
  createdAt: string;
  kind: 'global-adjust' | 'rollback' | 'gate-failed';
  scope: 'global' | 'office';
  key: string;
  version: number;
  summary_de: string;
  detail: Record<string, unknown>;
  readAt: string | null;
}

export interface LearningVersion {
  id: number;
  scope: 'global' | 'office';
  key: string;
  version: number;
  prefs: { roomScale?: Record<string, number>; weightScale?: Record<string, number> };
  evidence: Record<string, { projects: number; offices: number; signals: number; agreement: number; dir: number; median: number; target: number }>;
  summary_de: string;
  reason: 'auto' | 'rollback';
  basedOn: number | null;
  createdAt: string;
  createdBy: string | null;
  /** Benchmark-Gate globaler Anpassungen */
  gate?: 'none' | 'pending' | 'passed' | 'failed';
  gateSummary?: string | null;
}

export interface LearningScope {
  scope: 'global' | 'office';
  key: string;
  version: number;
}

export const learningApi = {
  status: () => http.get<LearningStatus>('/learning/status'),
  notices: () => http.get<{ notices: LearningNotice[] }>('/admin/learning/notices'),
  readNotice: (id: number) => http.post<{ ok: true }>(`/admin/learning/notices/${id}/read`),
  versions: (scope?: 'global' | 'office', key?: string) => {
    const q = scope ? `?scope=${scope}${key ? `&key=${encodeURIComponent(key)}` : ''}` : '';
    return http.get<{ versions: LearningVersion[]; scopes: LearningScope[] }>(`/admin/learning/versions${q}`);
  },
  rollback: (scope: 'global' | 'office', toVersion: number, key?: string) =>
    http.post<{ version: LearningVersion }>('/admin/learning/rollback', { scope, toVersion, ...(key ? { key } : {}) }),
  run: () => http.post<{ global: LearningVersion | null; offices: LearningVersion[] }>('/admin/learning/run')
};

/** Raumtyp bzw. Score-Term einer Präferenz → englischer Quelltext für t() */
const ROOM_LABEL: Record<string, string> = {
  BAD: 'Bathroom',
  WC: 'WC',
  WOHNEN: 'Living room',
  WOHNKUECHE: 'Kitchen-living room',
  ESSEN: 'Dining',
  KUECHE: 'Kitchen',
  SCHLAFEN: 'Bedroom',
  ZIMMER: 'Room',
  DIELE: 'Hallway',
  FLUR: 'Corridor',
  ABSTELL: 'Storage room',
  HWR: 'Utility room'
};
const WEIGHT_LABEL: Record<string, string> = { s_circ: 'compact circulation (weight)', s_storage: 'storage (weight)' };

/** Quelltext (für t()) einer Präferenz; unbekannte Schlüssel bleiben wie sie sind */
export function learnedLabelKey(key: string): string {
  const [kind, name] = key.split(':');
  return (kind === 'room' ? ROOM_LABEL[name] : WEIGHT_LABEL[name]) ?? name ?? key;
}

/** Faktor → „+10 %“ / „−5 %“ */
export function learnedPercent(factor: number): string {
  const p = Math.round((factor - 1) * 100);
  return `${p > 0 ? '+' : p < 0 ? '−' : '±'}${Math.abs(p)} %`;
}
