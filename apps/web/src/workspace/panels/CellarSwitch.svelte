<script lang="ts">
  // Keller an/aus und Tiefgarage je Gebäude (Dok. 96 §3, Nutzer 30.11.2026: „Keller und TG sollte sich aber auch an/ausschalten
  // lassen und die Raumplanung muss darauf reagieren“). Keller: properties.cellar (Vorgabe an, Engine hasCellar). Die Tiefgarage
  // ist ein eigenes Parkobjekt (Stellplatzlösung im Generator bzw. Parkobjekt „Tiefgarage“); hier ihr Stand.
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { t } from '../../lib/i18n/index.svelte';
  import type { BuildingObject, ParkingObject } from '../../lib/types';
  import { getWorkspace } from '../../lib/workspace/context';
  import { effectivePlans } from '../../lib/workspace/effectivePlans.svelte';
  import { basementPlan } from '../../lib/workspace/basementPlan';
  import { cellarOn, commercialGroundBlocks } from '../../lib/workspace/groundFloorOf';
  import { planEditor } from '../../lib/workspace/planEditor.svelte';
  import { levelPlanSpots } from '../../lib/workspace/planSpots.svelte';
  import { outerWallThickness } from '../../lib/workspace/outerWall';
  import polygonClipping from 'polygon-clipping';
  import { worldOf } from '@plotra/engine/basement';

  interface Props { building: BuildingObject }
  let { building }: Props = $props();
  const ws = getWorkspace();
  const on = $derived(cellarOn(building));
  const bp = $derived(basementPlan(building, ws.objects, effectivePlans(building)));
  const garages = $derived(bp?.levels[0]?.garages ?? []);
  const levels = $derived(Math.max(0, ...garages.map((g) => g.levels)));
  // mit den im UG-Grundriss bearbeiteten Stellplätzen (Zugang/Abgang, Nutzer 10.12.2026)
  const wallT = $derived(outerWallThickness(effectivePlans(building)));
  const edited = $derived(planEditor.spotDelta(building.id) !== 0);
  const spots = $derived((bp?.levels ?? []).reduce((s, l) => s + (l.garages.length ? (levelPlanSpots(building, l, wallT, ws.objects)?.spots ?? l.spots) : l.spots), 0));
  /**
   * Tiefgaragen, die sich zum großen Teil überdecken (Browserprüfung 11.12.2026: zwei fast gleiche Parkobjekte „Tiefgarage“ – zwei
   * Rampen, die zweite Garage ohne Platz für Stellplätze): Hinweis, eine davon zu löschen
   */
  const overlapping = $derived.by(() => {
    const ids = new Set(garages.map((g) => g.id));
    const gs = ws.objects.filter((o): o is ParkingObject => o.type === 'parking' && ids.has(o.id) && o.footprint.type === 'polygon');
    for (let i = 0; i < gs.length; i++)
      for (let j = i + 1; j < gs.length; j++) {
        const ring = (o: (typeof gs)[number]) => { const w = worldOf(o as never); return [(o.footprint as { polygon: { x: number; y: number }[] }).polygon.map((q) => { const v = w(q); return [v.x, v.y] as [number, number]; })]; };
        const area = (m: [number, number][][][]) => m.reduce((s, pg) => s + pg.reduce((s2, r, k) => { let a = 0; for (let n = 0; n < r.length; n++) { const p = r[n]!, q = r[(n + 1) % r.length]!; a += p[0] * q[1] - q[0] * p[1]; } return s2 + (k ? -1 : 1) * Math.abs(a / 2); }, 0), 0);
        const a = ring(gs[i]!), b = ring(gs[j]!);
        const inter = area(polygonClipping.intersection(a, b) as never);
        if (inter > 0.5 * Math.min(area([a]), area([b]))) return true;
      }
    return false;
  });
  // Erdgeschossnutzung je Abschnitt (floorFunctionIds[0]); bisher nur über Generator und Assistent einstellbar
  const blocks = $derived(building.detailing.type === 'detailed' ? (building.detailing.blocks ?? []) : []);
  const commercial = $derived(blocks.length > 0 && commercialGroundBlocks(building).length === blocks.length);
  async function setGround(v: 'commercial' | 'apartments') {
    if (ws.readOnly || building.detailing.type !== 'detailed') return;
    const nb = structuredClone($state.snapshot(building)) as BuildingObject;
    if (nb.detailing.type !== 'detailed') return;
    nb.detailing.blocks = nb.detailing.blocks.map((bl) => {
      const n = Math.max(1, bl.numberOfFloors);
      const ids = Array.from({ length: n }, (_, i) => bl.floorFunctionIds?.[i] ?? (i === 0 ? 'commercial' : 'apartments'));
      ids[0] = v;
      return { ...bl, floorFunctionIds: ids };
    });
    // Teilung neu (Wohnungen im EG entfallen bzw. kommen dazu), wie eine Änderung der Geschosse
    await ws.regenerateBuilding(nb, { changedParameter: 'floors' });
  }
  function setCellar(v: 'on' | 'off') {
    if (ws.readOnly) return;
    ws.update(building.id, (x) => ({ ...x, properties: { ...x.properties, cellar: v === 'on' } }) as typeof x);
  }
</script>

<div class="group">
  <span class="hk-group-title">{t('Ground floor and basement')}</span>
  {#if blocks.length}
    <div class="row">
      <span class="lbl">{t('Ground floor')}</span>
      <SegmentedControl label={t('Ground floor')} value={commercial ? 'commercial' : 'apartments'} onchange={(v) => setGround(v as 'commercial' | 'apartments')} options={[{ value: 'apartments', label: t('Residential') }, { value: 'commercial', label: t('Commercial') }]} />
    </div>
  {/if}
  <div class="row">
    <span class="lbl">{t('Cellar')}</span>
    <SegmentedControl label={t('Cellar')} value={on ? 'on' : 'off'} onchange={(v) => setCellar(v as 'on' | 'off')} options={[{ value: 'on', label: t('On') }, { value: 'off', label: t('Off') }]} />
  </div>
  <div class="kv"><span>{t('Underground garage')}</span><b>{garages.length ? t('{n} levels · {s} spaces', { n: levels, s: spots }) : t('none')}{#if garages.length && edited}<span class="ed"> · {t('edited')}</span>{/if}</b></div>
  {#if overlapping}<p class="hint warn">{t('Two underground garages lie on top of each other (two ramps, fewer parking spaces). Delete one of them in the parking step.')}</p>{/if}
  <p class="hint">
    {#if on}
      {garages.length ? t('Cellar compartments only for apartments without a storage room; plant rooms and bicycle room in the basement.') : t('Cellar without garage: plant rooms and cellar compartments below, bicycle room on the ground floor.')}
    {:else}
      {t('Without cellar: utility connection, plant, bicycle and storage rooms are planned on the ground floor.')}
    {/if}
    {#if !garages.length}{t('An underground garage comes from the parking solution of the generator or a parking object “underground garage”.')}{/if}
  </p>
</div>

<style>
  .ed { font-weight: 400; color: var(--tinte-2); }
  .group {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 0 8px;
  }
  .lbl {
    color: var(--tinte-2);
    font-size: var(--fs-wert);
  }
  .kv {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 8px 0;
    border-bottom: 1px solid var(--linie-2);
    color: var(--tinte-2);
    font-size: var(--fs-wert);
  }
  .kv b {
    font: 500 var(--fs-wert) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
    white-space: nowrap;
  }
  .hint {
    margin: 8px 0 0;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .hint.warn { color: var(--ui-warn); }
</style>
