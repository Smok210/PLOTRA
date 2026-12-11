// Teile des Agenten-Chats der Chat-gesteuerten Generierung (Dok. 88) – Formen wie vom Server (apps/api/src/lib/agent)

export interface PlanShape {
  zones: { kind: string; poly: [number, number][] }[];
  buildings: { id: string; poly: [number, number][]; floors: number; height: number; status: 'new' | 'changed' | 'same' }[];
  removed: { id: string; poly: [number, number][] }[];
  context?: { poly: [number, number][]; height: number }[];
}

export interface Figures {
  gfa: number | null;
  far: number | null;
  siteCoverage: number | null;
  units: number | null;
  buildings: number;
  maxHeight: number;
}

export interface Question {
  id: string;
  header?: string;
  question: string;
  options: { label: string; description?: string }[];
  multiSelect?: boolean;
  recommended?: number;
}

export interface Brief {
  title: string;
  summary: string;
  decisions: { topic: string; value: string; source: 'user' | 'site' | 'proposed' | 'assumed'; note?: string }[];
  variants?: { name: string; idea: string }[];
  openPoints?: string[];
}

export interface IterationInfo {
  iterationId: string;
  evaluationId: string;
  evaluationName: string;
  index: number;
  tool: string;
  title: string;
  before: Figures;
  after: Figures;
  setbackViolations: number | null;
  plan: PlanShape;
  createdAt: string;
  restored?: 'before' | 'after';
}

export interface Preview {
  ok: boolean;
  summary: string;
  plan?: PlanShape;
  report?: { before: Figures; after: Figures };
  /** Grundriss bearbeiten (Dok. 113): Vorher/Nachher-Bild (data-URL), Änderungen, neue Befunde */
  image?: string;
  lines?: string[];
  findings?: string[];
}

export type Answers = Record<string, string | string[]>;
