// Legenden der Kartenebenen im Browser: einmal je Ebene vom Server geholt (GET /mapbox/layer-legend, der Server ruft die Dienste ab
// und speichert zwischen) und für Panel und Ansicht gemerkt. Der Browser lädt nie direkt von den Kartendiensten.
import { miscApi } from '../../api/endpoints';
import type { ServerLegend } from '../../workspace/legends';

export type LegendState = { status: 'loading' } | { status: 'error' } | { status: 'done'; legend: ServerLegend };

class LayerLegends {
  byId = $state<Record<string, LegendState>>({});

  of(layerId: string): LegendState | undefined {
    return this.byId[layerId];
  }

  /** Legenden dieser Ebenen holen, soweit noch nicht geladen (fehlgeschlagene nur mit `retry` erneut) */
  async ensure(layerIds: readonly string[], retry = false): Promise<void> {
    const ids = [...new Set(layerIds)].filter((id) => {
      const s = this.byId[id];
      return !s || (retry && s.status === 'error');
    });
    if (!ids.length) return;
    this.byId = { ...this.byId, ...Object.fromEntries(ids.map((id) => [id, { status: 'loading' } as LegendState])) };
    let list: ServerLegend[] = [];
    let failed = false;
    try {
      list = (await miscApi.layerLegends(ids)) as unknown as ServerLegend[];
    } catch {
      failed = true;
    }
    const got = new Map((Array.isArray(list) ? list : []).filter((g) => g && typeof g.layerId === 'string').map((g) => [g.layerId, g]));
    const next = { ...this.byId };
    for (const id of ids) {
      const g = got.get(id);
      // nicht im Katalog (aus dem Angebot genommen): keine Legende, kein Fehler
      next[id] = g ? { status: 'done', legend: g } : failed ? { status: 'error' } : { status: 'done', legend: { layerId: id, origin: 'none', entries: [], images: [] } };
    }
    this.byId = next;
  }
}

export const layerLegends = new LayerLegends();
