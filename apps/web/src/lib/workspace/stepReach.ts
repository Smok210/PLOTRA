// Stand der Schrittleiste: erreicht ist ein Schritt, wofür es Inhalt gibt (nicht die Position in der Leiste).
// Grundstück und Standort immer (das Standort-Tool zeigt selbst, wenn noch kein Grundstück da ist); Baukörper und Auswerten, sobald es ein Gebäude gibt; Grundrisse erst, wenn ein Gebäude einen
// detaillierten Grundriss hat – übernommen (Block.floorplanKey) oder in dieser Sitzung berechnet. Der Detaillierungstyp
// 'detailed' allein reicht nicht: ihn hat jeder generierte Baukörper (Blöcke, Wohnungsumrisse als Vorschau).
import type { BuildingObject, PlotraObject } from '../types';
import type { Step } from './store.svelte';

export function stepReach(objects: readonly PlotraObject[], hasCalculatedPlan: (b: BuildingObject) => boolean = () => false): Record<Step, boolean> {
  const buildings = objects.filter((o): o is BuildingObject => o.type === 'building');
  const plans = buildings.some((b) => b.detailing.type === 'detailed' && (b.detailing.blocks.some((bl) => !!bl.floorplanKey) || hasCalculatedPlan(b)));
  const any = buildings.length > 0;
  return { site: true, location: true, program: objects.some((o) => o.type === 'program'), design: any, plans, review: any, visualize: any };
}
