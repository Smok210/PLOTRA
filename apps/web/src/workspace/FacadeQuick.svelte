<script lang="ts">
  // Fassade gestalten, einfache Ansicht (Dok. 76 §18): für die frühe Planung nur Entscheidungen über das Erscheinungsbild –
  // Stil, Material, abgesetzte Geschosse, Rahmenfarbe, Fensterform, Sonnenschutz, Geländer, Gliederung. Keine Maße; die
  // Bauteile mit Zentimetern liegen in den Feinheiten (FacadeEditor.svelte).
  import {
    FACADE_STYLES, FRAME_MATS, MAIN_STYLES, RAILINGS, ROOF_MATS, SHADE_KINDS, TRIM_DEFAULT, TRIM_KINDS, TRIM_LABEL, WALL_MATS, matOf, partMat, resolveParts, styleOf,
    type FacadeDesign, type FacadeStyle, type Railing, type ResolvedDesign, type Scope, type ShadeKind, type TrimKind,
  } from '../lib/scene/facadeDesign';
  import { t } from '../lib/i18n/index.svelte';

  let {
    design,
    raw,
    readOnly = false,
    hasStreets = false,
    hasNoise = false,
    write,
    variants = [],
    note = '',
    insight = null,
    marks = false,
    onMarks,
    onStreetView,
    onRender,
  }: {
    design: ResolvedDesign;
    raw: FacadeDesign;
    readOnly?: boolean;
    /** das Grundstück hat eine Straßenkante: „Straßenseite“ lässt sich absetzen */
    hasStreets?: boolean;
    /** für das Gebäude liegen Lärmdaten vor */
    hasNoise?: boolean;
    write: (next: FacadeDesign) => void;
    /** drei Stile passend zum Ort, als kleine Ansicht des Gebäudes (Dok. 76 §21) */
    variants?: { id: string; svg: string }[];
    /** was der Vorschlag über den Ort weiß */
    note?: string;
    /** was die Fassade über den Entwurf sagt: Räume unter dem Mindestwert, Fensteranteil nach Süden und Westen */
    insight?: { dim: number; rooms: number; swShare: number; withPlans: boolean; shops: number } | null;
    marks?: boolean;
    onMarks?: (v: boolean) => void;
    onStreetView?: () => void;
    onRender?: () => void;
  } = $props();

  const patch = (p: Partial<FacadeDesign>) => write({ ...raw, style: design.style, ...p });

  /**
   * neuer Stil: seine Wand, sein Dach und seine Rahmen gelten. Bringt der Stil eine eigene Ordnung mit (abgesetzte Geschosse,
   * Gliederung, Bogenfenster), gilt sie; sonst bleiben die bisherigen abgesetzten Flächen und die Gliederung. Regeln bleiben.
   */
  function pickStyle(id: string) {
    const st = styleOf(id);
    const scopes = Object.fromEntries(Object.entries(raw.scopes ?? {}).flatMap(([k, v]) => (v?.wall ? [[k, { wall: v.wall }]] : [])));
    const order: FacadeDesign = st.preset
      ? structuredClone(st.preset)
      : { ...(Object.keys(scopes).length ? { scopes } : {}), ...(raw.trims ? { trims: $state.snapshot(raw.trims) } : {}), ...(raw.arched ? { arched: true } : {}) };
    const keep = Object.fromEntries((['shade', 'noise', 'pv', 'terrace', 'corner', 'entrance'] as const).flatMap((k) => (raw[k] ? [[k, $state.snapshot(raw[k])]] : [])));
    write({ style: id, ...order, ...keep });
  }
  // weitere Stile: ausgeklappt, wenn der gewählte Stil dort liegt
  let more = $state(false);
  const inMore = $derived(FACADE_STYLES.findIndex((x) => x.id === design.style) >= MAIN_STYLES);
  const shown = $derived(more || inMore ? FACADE_STYLES : FACADE_STYLES.slice(0, MAIN_STYLES));

  // kleines Bild je Stil: ein Fenster des Stils auf seiner Wand
  const PX = 15;
  function thumb(st: FacadeStyle) {
    const W = 1.26, H = 1.38;
    const x0 = 32 - (W * PX) / 2, zb = 36;
    return resolveParts(st.groups['window:m'] ?? [], W, H, st.reveal, { guard: false, sill: true })
      .filter((b) => !b.part.shape)
      .sort((a, b) => Math.max(a.y1, a.yt1) - Math.max(b.y1, b.yt1))
      .map((b) => ({ x: x0 + b.x0 * PX, y: zb - b.z1 * PX, w: (b.x1 - b.x0) * PX, h: (b.z1 - b.z0) * PX, fill: matOf(partMat(b.part.mat, st.wall)).color }));
  }

  // abgesetzte Flächen: eigenes Wandmaterial für Erdgeschoss, oberstes Geschoss und Straßenseite
  const APART: [Scope, string][] = [['base', 'Ground floor'], ['top', 'Top floor'], ['street', 'Street side']];
  function setApart(sc: Scope, wall: string) {
    const scopes = { ...(raw.scopes ?? {}) };
    const cur = { ...(scopes[sc] ?? {}) };
    if (wall) cur.wall = wall;
    else delete cur.wall;
    if (Object.keys(cur).length) scopes[sc] = cur;
    else delete scopes[sc];
    patch({ scopes });
  }

  // Sonnenschutz: wie im Stil, keiner, oder eine Art – dann an Ost-, Süd- und Westseite
  type Shade = 'style' | 'none' | ShadeKind;
  const shade = $derived<Shade>(!design.shade.sides.length ? 'none' : (design.shade.add ?? 'style'));
  const SHADE_SHORT: Record<Shade, string> = { style: 'As in the style', none: 'None', awning: 'Awnings', blind: 'Blinds', shutters: 'Shutters' };
  function setShade(v: Shade) {
    if (v === 'style') {
      const { shade: _drop, ...rest } = raw;
      return write({ ...rest, style: design.style });
    }
    patch({ shade: v === 'none' ? { sides: [] } : { sides: ['E', 'S', 'W'], add: v } });
  }

  const RAIL_LABEL: Record<Railing, string> = { glass: 'Glass', bars: 'Bars', solid: 'Solid parapet' };

  /** Gliederung ein- und ausschalten; das Material hebt sich von der Wand ab */
  function toggleTrim(k: TrimKind) {
    const trims = { ...(raw.trims ?? {}) };
    if (trims[k]) delete trims[k];
    else {
      const def = TRIM_DEFAULT[k];
      trims[k] = { ...def, mat: def.mat === design.wall ? (design.wall === 'plaster_white' ? 'plaster_warm' : 'plaster_white') : def.mat };
    }
    patch({ trims });
  }
  function setFrame(m: string) {
    if (m) return patch({ frame: m });
    const { frame: _drop, ...rest } = raw;
    write({ ...rest, style: design.style });
  }
  /** Schalter der Gestaltung (Dach, Ecken, Eingänge): an = true, aus = Feld entfernen */
  function flag(k: 'pv' | 'terrace' | 'corner' | 'entrance', on: boolean) {
    const next: FacadeDesign = { ...raw, style: design.style };
    if (on) next[k] = true;
    else delete next[k];
    write(next);
  }
  const styleFrame = $derived(styleOf(design.style).groups['window:m']?.find((p) => (FRAME_MATS as readonly string[]).includes(p.mat))?.mat ?? 'frame');
</script>

<div class="fq">
  {#if variants.length}
    <section>
      <h3>{t('Suggested for this location')}</h3>
      <div class="vars">
        {#each variants as v (v.id)}
          <button type="button" class="var" class:on={design.style === v.id} disabled={readOnly} onclick={() => pickStyle(v.id)} title={t(styleOf(v.id).label)}>
            <span class="vimg">{@html v.svg}</span>
            <span>{t(styleOf(v.id).label)}</span>
          </button>
        {/each}
      </div>
      {#if note}<p class="hint">{note}</p>{/if}
    </section>
  {/if}

  <section>
    <h3>{t('Style')}</h3>
    <div class="cards">
      {#each shown as st (st.id)}
        <button type="button" class="card" class:on={design.style === st.id} disabled={readOnly} onclick={() => pickStyle(st.id)} title={t(st.label)}>
          <svg viewBox="0 0 64 44" aria-hidden="true">
            <rect width="64" height="44" fill={matOf(st.wall).color} />
            {#if st.preset?.scopes?.top?.wall}<rect width="64" height="9" fill={matOf(st.preset.scopes.top.wall).color} />{/if}
            {#if st.preset?.scopes?.base?.wall}<rect y="36" width="64" height="8" fill={matOf(st.preset.scopes.base.wall).color} />{/if}
            {#if st.preset?.trims?.cornice}<rect width="64" height="3" fill={matOf(st.preset.trims.cornice.mat).color} />{/if}
            {#if st.preset?.trims?.band}<rect y="8" width="64" height="2.5" fill={matOf(st.preset.trims.band.mat).color} />{/if}
            {#if st.preset?.trims?.plinth}<rect y="38" width="64" height="6" fill={matOf(st.preset.trims.plinth.mat).color} />{/if}
            <rect x={32 - (1.26 * PX) / 2} y={36 - 1.38 * PX} width={1.26 * PX} height={1.38 * PX} fill="#4d5654" />
            {#each thumb(st) as r, i (i)}<rect x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />{/each}
            {#if st.preset?.arched}<path d={`M${32 - (1.26 * PX) / 2 - 0.5} ${36 - 1.38 * PX - 0.5}h${1.26 * PX + 1}v${0.63 * PX}a${0.63 * PX + 0.5} ${0.63 * PX} 0 0 0 ${-(1.26 * PX + 1)} 0z`} fill={matOf(st.wall).color} />{/if}
          </svg>
          <span>{t(st.label)}</span>
        </button>
      {/each}
    </div>
    {#if !inMore}
      <button type="button" class="more" aria-expanded={more} onclick={() => (more = !more)}>{more ? t('Fewer styles') : t('More styles')} <span aria-hidden="true">{more ? '▴' : '▾'}</span></button>
    {/if}
  </section>

  <section>
    <h3>{t('Wall')}</h3>
    <div class="swatches">
      {#each WALL_MATS as m (m)}
        <button type="button" class="sw" class:on={design.wall === m} style:background={matOf(m).color} disabled={readOnly} title={t(matOf(m).label)} aria-label={t(matOf(m).label)} aria-pressed={design.wall === m} onclick={() => patch({ wall: m })}></button>
      {/each}
    </div>
    <p class="name">{t(matOf(design.wall).label)}</p>
    <div class="apart">
      {#each APART.filter(([sc]) => sc !== 'street' || hasStreets) as [sc, label] (sc)}
        {@const cur = design.scopes[sc]?.wall ?? ''}
        <label>
          <span>{t(label)}</span>
          <span class="swsel"><i style:background={matOf(cur || design.wall).color} class:same={!cur}></i>
            <select class="in" value={cur} disabled={readOnly} onchange={(e) => setApart(sc, e.currentTarget.value)}>
              <option value="">{t('Like the building')}</option>
              {#each WALL_MATS as m (m)}<option value={m}>{t(matOf(m).label)}</option>{/each}
            </select></span>
        </label>
      {/each}
    </div>
  </section>

  <section>
    <h3>{t('Windows')}</h3>
    <div class="line">
      <span class="k">{t('Frame')}</span>
      <div class="swatches small">
        {#each FRAME_MATS as m (m)}
          {@const on = (design.frame ?? styleFrame) === m}
          <button type="button" class="sw" class:on style:background={matOf(m).color} disabled={readOnly} title={t(matOf(m).label)} aria-label={t(matOf(m).label)} aria-pressed={on} onclick={() => setFrame(m === styleFrame ? '' : m)}></button>
        {/each}
      </div>
    </div>
    <div class="line">
      <span class="k">{t('Shape')}</span>
      <div class="seg">
        <button type="button" class:on={!design.arched} disabled={readOnly} onclick={() => { const { arched: _a, ...rest } = raw; write({ ...rest, style: design.style }); }}>{t('Straight')}</button>
        <button type="button" class:on={design.arched} disabled={readOnly} onclick={() => patch({ arched: true })}>{t('Arched')}</button>
      </div>
    </div>
    <div class="line">
      <span class="k">{t('Sun protection')}</span>
      <select class="in" value={shade} disabled={readOnly} onchange={(e) => setShade(e.currentTarget.value as Shade)}>
        <option value="style">{t(SHADE_SHORT.style)}</option>
        <option value="none">{t(SHADE_SHORT.none)}</option>
        {#each SHADE_KINDS as k (k)}<option value={k}>{t(SHADE_SHORT[k])}</option>{/each}
      </select>
    </div>
    {#if shade !== 'none' && !design.ownShade || (design.ownShade && shade !== 'none' && shade !== 'style')}<p class="hint">{t('Sun protection sits on the east, south and west sides.')}</p>{/if}
    {#if hasNoise && design.noise}<p class="hint">{t('Very loud facades get sound-control glazing.')}</p>{/if}
    {#if insight?.shops}<p class="hint">{t('Commercial ground floor: shopfronts to the street, windows to the courtyard.')}</p>{/if}
  </section>

  <section>
    <h3>{t('Balconies and roof')}</h3>
    <div class="line">
      <span class="k">{t('Railing')}</span>
      <div class="seg">
        {#each RAILINGS as r (r)}
          <button type="button" class:on={design.railing === r} disabled={readOnly} onclick={() => patch({ railing: r })}>{t(RAIL_LABEL[r])}</button>
        {/each}
      </div>
    </div>
    <div class="line">
      <span class="k">{t('Roof')}</span>
      <div class="swatches small">
        {#each ROOF_MATS as m (m)}
          <button type="button" class="sw" class:on={design.roof === m} style:background={matOf(m).color} disabled={readOnly} title={t(matOf(m).label)} aria-label={t(matOf(m).label)} aria-pressed={design.roof === m} onclick={() => patch({ roof: m })}></button>
        {/each}
      </div>
    </div>
    <div class="chips">
      <button type="button" class:on={design.pv} disabled={readOnly} aria-pressed={design.pv} onclick={() => flag('pv', !design.pv)}>{t('Photovoltaics')}</button>
      <button type="button" class:on={design.terrace} disabled={readOnly} aria-pressed={design.terrace} onclick={() => flag('terrace', !design.terrace)}>{t('Roof terrace')}</button>
    </div>
  </section>

  <section>
    <h3>{t('Articulation')}</h3>
    <div class="chips">
      {#each TRIM_KINDS as k (k)}
        <button type="button" class:on={!!design.trims[k]} disabled={readOnly} aria-pressed={!!design.trims[k]} onclick={() => toggleTrim(k)}>{t(TRIM_LABEL[k])}</button>
      {/each}
      <button type="button" class:on={!!design.corner} disabled={readOnly} aria-pressed={!!design.corner} onclick={() => flag('corner', !design.corner)}>{t('Corner emphasis')}</button>
      <button type="button" class:on={design.entrance} disabled={readOnly} aria-pressed={design.entrance} onclick={() => flag('entrance', !design.entrance)}>{t('Entrances')}</button>
    </div>
  </section>

  {#if insight && (insight.dim > 0 || insight.swShare > 0.35)}
    <section class="notes">
      <h3>{t('What the facade says')}</h3>
      {#if insight.dim > 0}
        <p class="warn">{t('{n} of {total} habitable rooms get too little daylight.', { n: insight.dim, total: insight.rooms })}</p>
        <label class="tick"><input type="checkbox" checked={marks} onchange={(e) => onMarks?.(e.currentTarget.checked)} /> {t('Mark their windows in 3D')}</label>
      {/if}
      {#if insight.swShare > 0.35}
        <p class="warn">{t('High window share to the south and west ({p} %): check summer heat protection (DIN 4108-2).', { p: Math.round(insight.swShare * 100) })}{#if shade === 'none'}{' '}{t('No sun protection chosen.')}{/if}</p>
      {/if}
    </section>
  {/if}

  <section class="go">
    <button type="button" class="ghost" onclick={() => onStreetView?.()}>{t('Street view')}</button>
    <button type="button" class="primary" disabled={readOnly} onclick={() => onRender?.()}>{t('Render like this')}</button>
  </section>
</div>

<style>
  .vars { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
  .var { display: flex; flex-direction: column; gap: 4px; padding: 4px 4px 6px; border: 0.5px solid var(--grey-200, #dee3df); border-radius: 8px; background: var(--white, #fff); color: inherit; font: inherit; font-size: 10.5px; line-height: 1.25; text-align: left; cursor: pointer; }
  .var.on { border-color: var(--blue-400, #744dbe); box-shadow: 0 0 0 1.5px var(--blue-300, #c8aefa); }
  .var:disabled { cursor: default; opacity: 0.6; }
  .vimg { display: block; aspect-ratio: 132 / 72; background: #f4f6f4; border-radius: 5px; overflow: hidden; }
  .vimg :global(svg) { display: block; }
  .notes .warn { margin: 0; font-size: 12px; color: var(--ui-danger, #b3261e); }
  .tick { display: flex; align-items: center; gap: 6px; font-size: 12px; }
  .go { flex-direction: row; gap: 6px; }
  .go button { flex: 1; padding: 7px 8px; border-radius: 7px; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
  .go .ghost { border: 0.5px solid var(--grey-300, #c3d0cb); background: var(--white, #fff); color: inherit; }
  .go .primary { border: 0; background: var(--blue-300, #c8aefa); color: var(--green-900, #16332d); }
  .go .primary:disabled { opacity: 0.6; cursor: default; }
  .fq { display: flex; flex-direction: column; gap: 14px; }
  section { display: flex; flex-direction: column; gap: 7px; }
  h3 { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: 0.02em; color: var(--grey-500, #4e645e); }
  .cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
  .card { display: flex; flex-direction: column; gap: 4px; padding: 4px 4px 6px; border: 0.5px solid var(--grey-200, #dee3df); border-radius: 8px; background: var(--white, #fff); color: inherit; font: inherit; font-size: 10.5px; line-height: 1.25; text-align: left; cursor: pointer; }
  .card svg { display: block; width: 100%; border-radius: 5px; }
  .card span { padding: 0 2px; }
  .card.on { border-color: var(--blue-400, #744dbe); box-shadow: 0 0 0 1.5px var(--blue-300, #c8aefa); }
  .card:disabled, .sw:disabled, .seg button:disabled, .chips button:disabled { cursor: default; opacity: 0.6; }
  .more { align-self: flex-start; border: 0; background: none; padding: 0; color: var(--blue-400, #744dbe); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
  .swatches { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; }
  .swatches.small { display: flex; gap: 6px; }
  .sw { aspect-ratio: 1.6; min-width: 0; border: 0.5px solid rgb(0 0 0 / 0.22); border-radius: 6px; cursor: pointer; padding: 0; }
  .swatches.small .sw { width: 30px; height: 22px; aspect-ratio: auto; }
  .sw.on { outline: 2px solid var(--blue-400, #744dbe); outline-offset: 1.5px; }
  .name, .hint { margin: 0; font-size: 11px; color: var(--grey-500, #4e645e); }
  .apart { display: flex; flex-direction: column; gap: 5px; padding-top: 3px; }
  .apart label, .line { display: grid; grid-template-columns: 104px minmax(0, 1fr); align-items: center; gap: 8px; font-size: 12px; }
  .k, .apart label > span:first-child { color: var(--grey-600, #2f4a43); }
  .swsel { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .swsel i { flex: none; width: 16px; height: 16px; border-radius: 4px; border: 0.5px solid rgb(0 0 0 / 0.25); }
  .swsel i.same { opacity: 0.35; }
  .in { height: 28px; min-width: 0; width: 100%; padding: 0 6px; border: 0.5px solid var(--grey-300, #c3d0cb); border-radius: 6px; background: var(--white, #fff); color: inherit; font: inherit; font-size: 12px; }
  .in:focus-visible, .sw:focus-visible, .card:focus-visible, .seg button:focus-visible, .chips button:focus-visible { outline: 2px solid var(--blue-300, #c8aefa); outline-offset: 1px; }
  .seg { display: flex; border: 0.5px solid var(--grey-300, #c3d0cb); border-radius: 7px; overflow: hidden; }
  .seg button { flex: 1; padding: 5px 6px; border: 0; border-left: 0.5px solid var(--grey-300, #c3d0cb); background: var(--white, #fff); color: inherit; font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; }
  .seg button:first-child { border-left: 0; }
  .seg button.on { background: var(--blue-100, #f0e9ff); font-weight: 600; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chips button { padding: 4px 10px; border: 0.5px solid var(--grey-300, #c3d0cb); border-radius: 999px; background: var(--white, #fff); color: inherit; font: inherit; font-size: 12px; cursor: pointer; }
  .chips button.on { background: var(--blue-100, #f0e9ff); border-color: var(--blue-300, #c8aefa); font-weight: 600; }
</style>
