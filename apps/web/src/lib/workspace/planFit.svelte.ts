// Hochgeladenen Plan am Bestand einpassen: Planbild laden, Geländelinien sammeln (Umrisse der Nachbargebäude, wo es Katasterdaten
// gibt auch Flurstücksgrenzen, in einem zweiten Lauf), Suche im Worker (planFit.worker.ts), belastbares Ergebnis als ein Bearbeitungsschritt übernehmen.
import { http, TIMEOUT } from '../api/http';
import { t } from '../i18n/index.svelte';
import { notify } from '../stores/ui';
import { normalizeContextBuildings } from '../scene/contextData';
import { fitTrusted, type FitResult, type Pt } from '../scene/layers/planFit';
import { overlayCorners, overlayFromCorners, overlayFromFit, overlaySize, scaleOverlay, type ImageOverlayObject } from '../scene/layers/imageOverlays';
import { apply as applySim, vectorFitTrusted, type VectorFit } from '../scene/layers/planVectorFit';
import { localToLonLat } from '../util/geo';
import { cadFitLines, cadFromSim, cadScale, cadSnapUV, isCadOverlay, type CadOverlayObject } from '../cad/cadOverlay';
import { toLocalParcels } from './parcels.svelte';
import { formatNumber } from '../util/math';
import type { Point2 } from '../types';
import type { WorkspaceStore } from './store.svelte';

import { PAL } from '../palette.gen';
/** längste Seite des Planbilds für die Suche (Bildpunkte) */
const MAX_SIDE = 1000;

async function loadPixels(url: string): Promise<{ rgba: Uint8ClampedArray; w: number; h: number }> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  const f = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * f));
  const h = Math.max(1, Math.round(img.naturalHeight * f));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = PAL.white;
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return { rgba: ctx.getImageData(0, 0, w, h).data, w, h };
}

const near = (l: Point2[], c: Point2, r: number) => l.some((p) => Math.hypot(p.x - c.x, p.y - c.y) <= r);
const closed = (l: Point2[]): Pt[] => [...l, l[0]].map((p) => [p.x, p.y]);

/** Geländelinien um `c` (lokale Meter): Umrisse der sichtbaren Nachbargebäude und, wo vorhanden, Flurstücksgrenzen */
async function groundLines(ws: WorkspaceStore, c: Point2, r: number): Promise<{ buildings: Pt[][]; parcels: Pt[][] }> {
  const buildings: Pt[][] = [];
  for (const b of normalizeContextBuildings(ws.contextBuildings.entities, ws.referencePoint)) if (!b.hidden && b.polygon.length >= 3 && near(b.polygon, c, r)) buildings.push(closed(b.polygon));
  const parcels: Pt[][] = [];
  try {
    const [w, s] = localToLonLat({ x: c.x - r, y: c.y - r }, ws.referencePoint);
    const [e, n] = localToLonLat({ x: c.x + r, y: c.y + r }, ws.referencePoint);
    const fc = await http.get<{ features: any[]; provider: string | null }>('/property-search/parcels', { query: { bbox: [w, s, e, n].map((v) => v.toFixed(6)).join(',') }, timeout: TIMEOUT.long }); // Bavaria: first load of an area is slow
    if (fc.provider)
      for (const p of toLocalParcels(fc.features ?? [], ws.referencePoint))
        for (const poly of p.polygons)
          for (const ring of poly)
            if (ring.length >= 3 && near(ring, c, r)) parcels.push(closed(ring));
  } catch {
    // ohne Katasterdaten nur die Gebäude
  }
  return { buildings, parcels };
}

let worker: Worker | null = null;
let seq = 0;

function runWorker<R = FitResult>(msg: Record<string, unknown>, transfer: Transferable[], onProgress: (s: number) => void): Promise<R | null> {
  worker ??= new Worker(new URL('../scene/layers/planFit.worker.ts', import.meta.url), { type: 'module', name: 'plotra-plan-fit' });
  const id = ++seq;
  const w = worker;
  return new Promise((resolve, reject) => {
    const on = (e: MessageEvent<{ id: number; ok?: boolean; result?: R | null; error?: string; progress?: number }>) => {
      if (e.data.id !== id) return;
      if (e.data.progress !== undefined) return onProgress(e.data.progress);
      w.removeEventListener('message', on);
      if (e.data.ok) resolve(e.data.result ?? null);
      else reject(new Error(e.data.error));
    };
    w.addEventListener('message', on);
    w.postMessage({ id, ...msg }, transfer);
  });
}

export type FitOutcome = 'placed' | 'uncertain' | 'no-context' | 'failed';

/** Planangaben vom Server (nur PDF): Blattgröße in mm, Maßstab aus dem Plantext, Fangpunkte [u, v, …] in Blattanteilen */
export interface PlanInfo {
  sheet: { w: number; h: number } | null;
  scale: number | null;
  snap: number[];
  /** gezeichnete Linienzüge [u0, v0, …] in Blattanteilen (Einpassen über die Vektorlinien) */
  lines?: number[][];
}

/** Linienzüge des PDFs in Blatt-mm (x nach rechts, y nach oben, Ursprung oben links); null, wenn zu wenig für das Einpassen */
function planLines(i: PlanInfo | null | undefined): Pt[][] | null {
  if (!i?.sheet || !i.lines) return null;
  const { w, h } = i.sheet;
  const out = i.lines.filter((l) => l.length >= 4).map((l) => {
    const o: Pt[] = [];
    for (let k = 0; k + 1 < l.length; k += 2) o.push([l[k] * w, -l[k + 1] * h]);
    return o;
  });
  return out.length >= 2 && out.reduce((s, l) => s + l.length, 0) >= 12 ? out : null;
}

/** Breite des Blatts im Gelände nach den Planangaben (m); null ohne Blattgröße oder Maßstab */
export const infoWidth = (i: PlanInfo | null | undefined): number | null => (i?.sheet && i.scale ? (i.sheet.w / 1000) * i.scale : null);

class PlanFitter {
  /** Planebene, die gerade eingepasst wird */
  running = $state<string | null>(null);
  progress = $state(0);
  /** letztes Ergebnis je Planebene (für den Hinweis im Panel) */
  last = $state<Record<string, FitOutcome>>({});
  /** Planangaben je Planebene (geladen bei Bedarf) */
  info = $state<Record<string, PlanInfo | null>>({});
  /** Planebene, für die gerade Referenzlängen eingemessen werden (Werkzeug „Messen“ im Einmess-Modus) */
  calibrating = $state<string | null>(null);
  private loading = new Map<string, Promise<PlanInfo | null>>();

  /** importierte Zeichnung: Fangpunkte aus den Scheiteln (statt Planangaben vom Server) */
  cadInfo(o: CadOverlayObject) {
    this.info = { ...this.info, [o.id]: { sheet: null, scale: null, snap: cadSnapUV(o) } };
  }

  /** Planangaben laden (einmal je Planebene) */
  loadInfo(id: string): Promise<PlanInfo | null> {
    if (id in this.info) return Promise.resolve(this.info[id]);
    let p = this.loading.get(id);
    if (!p) {
      p = http
        .get<PlanInfo>(`/reference/${id}/plan-info`)
        .catch(() => null)
        .then((i) => {
          this.info = { ...this.info, [id]: i };
          this.loading.delete(id);
          return i;
        });
      this.loading.set(id, p);
    }
    return p;
  }

  /** Plan auf die Breite `w` (m) bringen, um die Mitte (Seitenverhältnis bleibt); false, wenn nichts zu tun war */
  setWidth(ws: WorkspaceStore, id: string, w: number): boolean {
    const o = ws.objects.find((x) => x.id === id) as ImageOverlayObject | undefined;
    if (!o || o.properties.isLocked) return false;
    const cur = overlaySize(o).width;
    if (!(cur > 0) || Math.abs(w / cur - 1) < 1e-4) return false;
    ws.update(id, (x) => ({ ...x, ...scaleOverlay(x as ImageOverlayObject, w / cur) }) as typeof x);
    return true;
  }

  /**
   * Planebene `id` einpassen. Bei PDFs mit Maßstab im Plantext bekommt der Plan zuerst die exakte Größe (auch wenn die Lage
   * danach nicht gefunden wird). Belastbares Ergebnis → Lage, Drehung und Größe übernehmen (ein Bearbeitungsschritt, wird wie
   * jede Verschiebung gespeichert); sonst bleibt der Plan, wo er ist. `quiet`: keine Hinweise bei Misserfolg (nach dem Hochladen).
   */
  async fit(ws: WorkspaceStore, id: string, opts: { quiet?: boolean; fallback?: boolean } = {}): Promise<FitOutcome> {
    if (this.running) return 'failed';
    const c0 = ws.objects.find((x) => x.id === id);
    if (c0 && isCadOverlay(c0)) return this.fitCad(ws, c0, opts);
    const o0 = c0 as ImageOverlayObject | undefined;
    if (!o0 || o0.properties.isLocked) return 'failed';
    this.running = id;
    this.progress = 0;
    let outcome: FitOutcome = 'failed';
    let scaled = false;
    const info = await this.loadInfo(id);
    const known = infoWidth(info);
    try {
      if (known) scaled = this.setWidth(ws, id, known);
      const o = ws.objects.find((x) => x.id === id) as ImageOverlayObject;
      const corners = overlayCorners(o);
      const centre = { x: (corners[0].x + corners[2].x) / 2, y: (corners[0].y + corners[2].y) / 2 };
      const { width, height } = overlaySize(o);
      const vplan = planLines(info);
      if (vplan) {
        // Vektorplan (Nutzer 27.11.2026): alle Planlinien zugleich auf Bestandsumrisse und Flurstücksgrenzen legen
        const ground = await groundLines(ws, centre, 450);
        if (ground.buildings.length < 4 && ground.parcels.length < 4) outcome = 'no-context';
        else {
          const r = await runWorker<VectorFit>({ mode: 'vector', plan: vplan, ground: [...ground.buildings, ...ground.parcels], scale: info?.scale ?? null }, [], (s) => (this.progress = s));
          // Kennwerte für die Fehlersuche (Konsole): Maßstab, Drehung, Restabstand, passende Ecken/Figuren/Kanten, Eindeutigkeit
          if (r) console.info('[plan-fit] vector', { scale: Math.round(r.scale), rot: +r.rot.toFixed(2), rms: +r.rms.toFixed(2), share: +r.share.toFixed(2), inliers: r.inliers, figures: r.figures, edges: r.edges, runnerUp: +r.runnerUp.toFixed(2), trusted: vectorFitTrusted(r) });
          const cur = ws.objects.find((x) => x.id === id) as ImageOverlayObject | undefined;
          if (r && vectorFitTrusted(r) && cur && !cur.properties.isLocked && info?.sheet) {
            const c = (x: number, y: number) => {
              const p = applySim(r, [x, y]);
              return { x: p[0], y: p[1] };
            };
            ws.update(id, (x) => ({ ...x, ...overlayFromCorners(c(0, 0), c(info.sheet!.w, 0), c(0, -info.sheet!.h)) }) as typeof x);
            outcome = 'placed';
            notify.success(t('Plan fitted to the existing buildings (scale 1:{m}, mean deviation {d} m).', { m: formatNumber(r.scale, 0), d: formatNumber(r.rms, 2) }));
          } else outcome = 'uncertain';
        }
      } else {
        // Rasterbild (Foto, Scan, PNG): Kanten des Planbilds gegen die Geländelinien (planFit.ts). Bestand im Umkreis des Blatts;
        // ohne bekannten Maßstab darf er bis zum Dreifachen daneben liegen
        const r = Math.max(80, Math.min(600, Math.max(width, height) * 0.6));
        const [px, ground] = await Promise.all([loadPixels(o.properties.imageUrl), groundLines(ws, centre, r)]);
        if (ground.buildings.length < 4 && ground.parcels.length < 4) outcome = 'no-context';
        else {
          const result = await runWorker(
            { rgba: px.rgba, w: px.w, h: px.h, buildings: ground.buildings, parcels: ground.parcels, origin: [centre.x, centre.y], k0: px.w / width, kRange: 3, known: known ? px.w / known : undefined },
            [px.rgba.buffer],
            (s) => (this.progress = s)
          );
          if (result && fitTrusted(result)) {
            const cur = ws.objects.find((x) => x.id === id) as ImageOverlayObject | undefined;
            if (cur && !cur.properties.isLocked) {
              const placed = overlayFromFit(result, centre, px.w, px.h);
              ws.update(id, (x) => ({ ...x, ...placed }) as typeof x);
              outcome = 'placed';
              notify.success(t('Plan fitted to the existing buildings (width {w} m).', { w: formatNumber(px.w / result.k, 0) }));
            }
          } else outcome = 'uncertain';
        }
      }
    } catch (e) {
      console.error('Plan fit failed:', e);
      outcome = 'failed';
    } finally {
      this.running = null;
      this.progress = 0;
    }
    this.last = { ...this.last, [id]: outcome };
    // Nach dem Hochladen (Nutzer 27.11.2026): ohne sichere Lage kleiner Hinweis und gleich das Einpassen über zwei Strecken
    // (nur wenn der Plan noch gewählt ist und kein anderes Werkzeug läuft)
    if (opts.fallback && outcome !== 'placed') {
      notify.info(
        scaled && info?.scale
          ? t('Scale 1:{m} taken from the PDF, position not found automatically. Click a line in the plan and the same line on an existing building.', { m: String(info.scale) })
          : t('Not fitted automatically. Click a line in the plan and the same line on an existing building.'),
        t('Fit plan')
      );
      const cur = ws.objects.find((x) => x.id === id) as ImageOverlayObject | undefined;
      if (cur && !cur.properties.isLocked && ws.selectedId === id && ws.tool === 'select' && !this.calibrating) {
        ws.setTool('measure');
        this.calibrating = id;
      }
      return outcome;
    }
    if (outcome !== 'placed' && scaled && info?.scale) notify.info(t('Scale 1:{m} taken from the PDF. Move and rotate the plan onto the existing buildings.', { m: String(info.scale) }));
    else if (!opts.quiet && outcome === 'no-context') notify.info(t('No existing buildings around the plan to fit it to.'));
    else if (!opts.quiet && outcome === 'uncertain') notify.info(t('No reliable position found. Place the plan roughly over the existing buildings and try again.'));
    else if (!opts.quiet && outcome === 'failed') notify.error(t('The plan could not be fitted.'));
    return outcome;
  }

  /**
   * Importierte Zeichnung (DXF/KML) am Bestand einpassen: alle Linien der sichtbaren Ebenen über die Vektorsuche (wie bei
   * PDF-Plänen). Bekannte Einheit → Maßstab fest (±3 %), sonst frei. Belastbares Ergebnis → Lage, Drehung, Maßstab übernehmen.
   */
  private async fitCad(ws: WorkspaceStore, o: CadOverlayObject, opts: { quiet?: boolean; fallback?: boolean }): Promise<FitOutcome> {
    if (o.properties.isLocked) return 'failed';
    const id = o.id;
    this.running = id;
    this.progress = 0;
    let outcome: FitOutcome = 'failed';
    try {
      const known = o.properties.cad.unitsKnown;
      // bekannte Einheit: Linien in Metern der Datei (Maßstab 1), sonst im heutigen Maßstab
      const planScale = known ? 1 : cadScale(o);
      const plan = cadFitLines(o, planScale);
      const ground = await groundLines(ws, o.transformation.position, 450);
      if (ground.buildings.length < 4 && ground.parcels.length < 4) outcome = 'no-context';
      else {
        const r = await runWorker<VectorFit>({ mode: 'vector', plan, ground: [...ground.buildings, ...ground.parcels], scale: known ? 1000 : null }, [], (s) => (this.progress = s));
        if (r) console.info('[plan-fit] cad', { scale: +(r.scale / 1000).toFixed(4), rot: +r.rot.toFixed(2), rms: +r.rms.toFixed(2), share: +r.share.toFixed(2), inliers: r.inliers, figures: r.figures, trusted: vectorFitTrusted(r) });
        const cur = ws.objects.find((x) => x.id === id);
        if (r && vectorFitTrusted(r) && cur && isCadOverlay(cur) && !cur.properties.isLocked) {
          ws.update(id, (x) => ({ ...x, ...cadFromSim(x as CadOverlayObject, r, planScale) }) as typeof x);
          outcome = 'placed';
          notify.success(t('Drawing fitted to the existing buildings (mean deviation {d} m).', { d: formatNumber(r.rms, 2) }));
        } else outcome = 'uncertain';
      }
    } catch (e) {
      console.error('Drawing fit failed:', e);
      outcome = 'failed';
    } finally {
      this.running = null;
      this.progress = 0;
    }
    this.last = { ...this.last, [id]: outcome };
    if (opts.fallback && outcome !== 'placed') {
      notify.info(t('Not fitted automatically. Click a line in the plan and the same line on an existing building.'), t('Fit plan'));
      const cur = ws.objects.find((x) => x.id === id);
      if (cur && isCadOverlay(cur) && !cur.properties.isLocked && ws.selectedId === id && ws.tool === 'select' && !this.calibrating) {
        this.cadInfo(cur);
        ws.setTool('measure');
        this.calibrating = id;
      }
      return outcome;
    }
    if (!opts.quiet && outcome === 'no-context') notify.info(t('No existing buildings around the plan to fit it to.'));
    else if (!opts.quiet && outcome === 'uncertain') notify.info(t('No reliable position found. Place the plan roughly over the existing buildings and try again.'));
    else if (!opts.quiet && outcome === 'failed') notify.error(t('The plan could not be fitted.'));
    return outcome;
  }
}

export const planFitter = new PlanFitter();
