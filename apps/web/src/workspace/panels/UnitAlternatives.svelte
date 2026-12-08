<script lang="ts">
  // Grundrissbibliothek pro Wohnung (Nutzer 05.12.2026: „Pro Wohnung statt global“): zur gewählten Wohnung die alternativen
  // Raumanordnungen, die der Generator für genau ihr Feld findet – je ein maßstäbliches Vorschaubild mit Raumliste und Flächen. Ein
  // Klick übernimmt die Anordnung in den Plan (Blockvariante mit getauschter Wohnung, detailedPlans.adoptVariant). Gerechnet wird
  // auf dem Server (Lauf des Teilstücks, Sekunden); das Ergebnis bleibt für die Sitzung gemerkt.
  import { untrack } from 'svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { detailedPlans } from '../../lib/workspace/detailedPlans.svelte';
  import { effectivePlans } from '../../lib/workspace/effectivePlans.svelte';
  import { swapsAfter, unitAlternatives, type FpUnitAlternative } from '../../lib/workspace/unitAlternatives.svelte';
  import { mainAxisAngle, wallRing, ringsPath } from '../../lib/workspace/planThumbs';
  import { roomFill } from '../../lib/workspace/roomColors';
  import { floorPlansAllowed } from '../../lib/stores/session';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';
  import { PAL } from '../../lib/palette.gen';
  import type { BuildingObject } from '../../lib/types';
  import type { FpVariant, PtM } from '../../lib/workspace/floorPlanDto';
  import type { P, Ring } from '../../lib/workspace/floorPlan';

  interface Props {
    building: BuildingObject;
    blockIndex: number;
    /** Wohnung im Blockplan, 1-basiert (units[].index) */
    unitIndex: number;
    readOnly: boolean;
  }
  let { building, blockIndex, unitIndex, readOnly }: Props = $props();

  const base = $derived(detailedPlans.alternativesBase(building, blockIndex));
  /** bearbeiteter Abschnitt: die Bearbeitung gilt vor der Variantenwahl – erst zurücksetzen, dann übernehmen */
  const edited = $derived(effectivePlans(building).some((s) => s.blockIndex === blockIndex && s.edited));
  const req = $derived(base ? { jobId: base.jobId, blockIndex, variantIndex: base.variantIndex, unitIndex, swaps: base.swaps } : null);
  const entry = $derived(unitAlternatives.of(req));
  const data = $derived(entry?.status === 'done' ? entry.data : null);
  const list = $derived(data?.alternatives ?? []);
  const others = $derived(list.filter((a) => !a.current).length);

  $effect(() => {
    const r = req;
    if (r && $floorPlansAllowed && !readOnly) untrack(() => void unitAlternatives.load(r));
  });

  // ---- Vorschaubilder: Wohnung mit Räumen und Wänden, um die Hauptachse des Abschnitts gedreht, alle im gleichen Maßstab ----
  const angle = $derived(base ? mainAxisAngle([base.variant.outline.map((p) => [p.x, p.y] as P)]) : 0);
  const rot = (p: PtM): P => {
    const c = Math.cos(-angle), n = Math.sin(-angle);
    return [p.x * c - p.y * n, p.x * n + p.y * c];
  };
  const box = (pts: PtM[]) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    return { x0, y0, x1, y1 };
  };
  interface Thumb {
    rooms: { d: string; fill: string }[];
    walls: string;
    outline: string;
  }
  function thumbOf(a: FpUnitAlternative, v: FpVariant | undefined): Thumb {
    const u = a.unit;
    const b = box(u.polygon);
    const pad = 0.3;
    const inUnit = (p: PtM) => p.x >= b.x0 - pad && p.x <= b.x1 + pad && p.y >= b.y0 - pad && p.y <= b.y1 + pad;
    const walls: Ring[] = (v?.walls ?? []).filter((w) => w.thicknessM > 0 && inUnit({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 })).map((w) => wallRing(w.a, w.b, w.thicknessM).map(([x, y]) => rot({ x, y })));
    return {
      rooms: u.rooms.filter((r) => r.polygon.length >= 3).map((r) => ({ d: ringsPath([r.polygon.map(rot)]), fill: roomFill(r.type) })),
      walls: ringsPath(walls),
      outline: ringsPath([u.polygon.map(rot)])
    };
  }
  /** gemeinsamer Bildausschnitt (alle Anordnungen haben denselben Umriss der Wohnung); das Bildformat folgt dem Umriss, damit
   * Hoch- wie Querformat die Kachel füllen – Wände der Nachbarn ragen nicht herein (clipPath auf den Ausschnitt) */
  const view = $derived.by(() => {
    const u = list[0]?.unit;
    if (!u) return { x: 0, y: 0, w: 1, h: 1 };
    const pts = u.polygon.map(rot);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => -p[1]);
    const pad = 0.6;
    const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
    return { x, y, w: Math.max(...xs) - x + pad, h: Math.max(...ys) - y + pad };
  });
  const viewBox = $derived(`${view.x.toFixed(2)} ${view.y.toFixed(2)} ${view.w.toFixed(2)} ${view.h.toFixed(2)}`);
  /** Seitenverhältnis der Kachel: das des Ausschnitts, begrenzt auf 3 : 4 bis 16 : 9 */
  const aspect = $derived(Math.min(16 / 9, Math.max(3 / 4, view.w / view.h)));
  const clipId = $props.id();
  const thumbs = $derived(list.map((a) => thumbOf(a, a.variant ?? (a.current ? base?.variant : undefined))));

  function adopt(a: FpUnitAlternative) {
    if (!base || !a.variant || a.current || edited || readOnly) return;
    detailedPlans.adoptVariant(building.id, blockIndex, a.variant, base.variantIndex, swapsAfter(base.swaps, unitIndex, a.id));
  }
  const roomsOf = (a: FpUnitAlternative) => a.unit.rooms.filter((r) => r.areaM2 > 0);
</script>

{#if base && $floorPlansAllowed}
  <div class="alts" aria-busy={entry?.status === 'loading'}>
    <div class="alts-head">
      <span class="alts-title"><Icon name="layout" size={13} />{t('Floor plan alternatives')}</span>
      {#if data && others}<span class="muted">{t('{n} for this unit', { n: others })}</span>{/if}
    </div>
    {#if !entry || entry.status === 'loading'}
      <p class="muted small" role="status"><span class="spin" aria-hidden="true"></span>{t('Searching for alternative room layouts for this unit …')}</p>
    {:else if entry.status === 'error'}
      <p class="muted small">{t('The alternatives could not be loaded.')} {entry.error}</p>
      <Button size="small" variant="secondary" onclick={() => req && void unitAlternatives.load(req, true)}>{t('Try again')}</Button>
    {:else}
      {#if data?.reason_de && !others}<p class="muted small">{data.reason_de}</p>{/if}
      {#if edited && others}<p class="note small">{t('This section is edited – reset the edits to adopt an alternative.')}</p>{/if}
      {#if list.length > 1}
        <ul class="alt-grid">
          {#each list as a, i (a.id)}
            {@const th = thumbs[i]}
            <li>
              <button type="button" class="alt-card" class:on={a.current} disabled={a.current || edited || readOnly || !a.variant} aria-pressed={a.current}
                aria-label={a.current ? t('Room layout {n} – in the plan', { n: i + 1 }) : t('Room layout {n} – adopt', { n: i + 1 })}
                title={a.current ? t('In the plan') : t('Adopt this room layout into the plan')}
                onclick={() => adopt(a)}>
                <svg class="alt-thumb" viewBox={viewBox} preserveAspectRatio="xMidYMid meet" style:aspect-ratio={aspect} aria-hidden="true">
                  <clipPath id="{clipId}-{i}"><rect x={view.x} y={view.y} width={view.w} height={view.h} /></clipPath>
                  <g clip-path="url(#{clipId}-{i})">
                    {#each th.rooms as r, k (k)}<path d={r.d} fill={r.fill} />{/each}
                    <path d={th.walls} fill={PAL.graphite100} />
                    <path d={th.outline} fill="none" stroke={PAL.graphite100} stroke-width="0.12" />
                  </g>
                </svg>
                <span class="alt-meta">
                  <span class="alt-n">{i + 1}</span>
                  <span><span class="hk-num">{formatNumber(a.unit.woflvM2, 1)}</span> <span class="hk-unit">m²</span></span>
                  {#if a.current}<span class="tag">{t('In the plan')}</span>{/if}
                </span>
                <span class="alt-rooms">
                  {#each roomsOf(a) as r, k (k)}<span>{r.label} <span class="hk-num">{formatNumber(r.areaM2, 1)}</span></span>{/each}
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>
{/if}

<style>
  /* wie die Typplan-Karten (DetailedPlansCard): weiße Fläche mit Haarlinie; im Plan = Auswahlrahmen (Kante violett, Fliederhauch) */
  .alts {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--linie-2);
  }
  .alts-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  .alts-title {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--fs-ui);
    font-weight: 600;
    color: var(--tinte);
  }
  .muted {
    font-size: var(--ui-fs-1);
    line-height: 1.45;
    color: var(--tinte-2);
  }
  .small {
    margin: 0;
  }
  .note {
    margin: 0;
    font-size: var(--ui-fs-1);
    line-height: 1.45;
    color: var(--ui-warn);
  }
  .spin {
    display: inline-block;
    width: 9px;
    height: 9px;
    margin-right: 6px;
    border: 1.5px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
    vertical-align: -1px;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spin {
      animation: none;
    }
  }
  .alt-grid {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .alt-card {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 4px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    font: inherit;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .alt-card:hover:not(:disabled) {
    border-color: var(--linie-knopf);
  }
  .alt-card:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .alt-card.on {
    border-color: var(--zustand);
    background: var(--v-50);
    box-shadow: inset 0 0 0 1px var(--zustand);
    cursor: default;
  }
  .alt-card:disabled:not(.on) {
    cursor: not-allowed;
  }
  .alt-thumb {
    width: 100%;
    aspect-ratio: 4 / 3;
    display: block;
  }
  .alt-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 2px;
    font-size: 11.5px;
    color: var(--tinte-2);
  }
  .alt-n {
    font: 500 11.5px var(--font-family-mono);
    color: var(--tinte);
  }
  .tag {
    margin-left: auto;
    padding: 0 6px;
    border-radius: var(--r-marke);
    background: var(--zustand);
    color: var(--white);
    font-size: var(--ui-fs-1);
    font-weight: 600;
    white-space: nowrap;
  }
  .alt-rooms {
    display: flex;
    flex-wrap: wrap;
    gap: 1px 8px;
    padding: 0 2px 2px;
    font-size: 10.5px;
    line-height: 1.35;
    color: var(--tinte-2);
  }
</style>
