// Dachformen-Auswahl (Nutzer 27.11.2026, Dachformen-Übersicht): Reihenfolge aus der Engine (ROOF_TYPES), Symbol und Name je Form –
// gemeinsam für das Gebäude-Panel und die Generator-Einstellungen.
import { ROOF_TYPES } from '@plotra/engine';
import { t } from '../i18n/index.svelte';
import type { Roof } from '../types';

const META: Record<Roof['type'], { icon: string; label: string }> = {
  flat: { icon: 'roof-flat', label: 'Flat' },
  gable: { icon: 'roof-gable', label: 'Gable' },
  hip: { icon: 'roof-hip', label: 'Hip' },
  halfHip: { icon: 'roof-halfhip', label: 'Half-hip' },
  pyramid: { icon: 'roof-pyramid', label: 'Pyramid' },
  monopitch: { icon: 'roof-mono', label: 'Pulpet' },
  splitMonopitch: { icon: 'roof-splitmono', label: 'Split monopitch' },
  mansard: { icon: 'roof-mansard', label: 'Mansard' },
  mansardHip: { icon: 'roof-mansardhip', label: 'Mansard hip' },
  footHip: { icon: 'roof-foothip', label: 'Foot hip' },
  aframe: { icon: 'roof-aframe', label: 'A-frame' },
  barrel: { icon: 'roof-barrel', label: 'Barrel' },
  butterfly: { icon: 'roof-butterfly', label: 'Butterfly' },
  parallel: { icon: 'roof-parallel', label: 'Parallel roof' },
  sawtooth: { icon: 'roof-sawtooth', label: 'Sawtooth' },
  truncatedGable: { icon: 'roof-truncated', label: 'Truncated gable' }
};

export const roofOptions = (): { value: string; icon: string; label: string }[] =>
  (ROOF_TYPES as readonly Roof['type'][]).map((v) => ({ value: v, icon: META[v].icon, label: t(META[v].label) }));
