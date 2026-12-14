<script lang="ts">
  // Bebauungsplan-Steckbrief (Dok. 75 §3, Stufe 1): Festsetzungen je Baugebiet von Hand erfassen und bestätigen, Planunterlagen
  // ablegen. Der Dialog arbeitet auf einem Entwurf; erst „Speichern“ schreibt (ein Datensatz je Projekt).
  import { untrack } from 'svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Reiter from '../../components/ui/Reiter.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { bplan, zoneId, type PlanDocument } from '../../lib/workspace/bplan.svelte';
  import { festsetzungen } from '../../lib/workspace/festsetzungen.svelte';
  import { siteAnalysis } from '../../lib/workspace/siteAnalysis.svelte';
  import { BPLAN_BUILDING_MODES, BPLAN_HEIGHT_REFS, BPLAN_HOUSE_TYPES, HOUSE_TYPE_LABEL, BPLAN_LAND_USES, BPLAN_LIMITS, BPLAN_ROOFS, BPLAN_STOREY_KINDS, type BplanFile, type BplanGeoref, type BplanRecord, type BplanWindow, type BplanZone } from '../../lib/workspace/bplanTypes';
  import { parseDecimal } from '../../lib/workspace/bplanForm';
  import { consentDeadline } from '../../lib/workspace/bplanScenario';
  import { sheetPlacement } from '../../lib/workspace/bplanGeoref';
  import { windowsLocal } from '../../lib/workspace/bplanDesign';
  import { footprintPolygon, transformPoints } from '../../lib/util/geo';
  import { formatNumber } from '../../lib/util/math';
  import { createImageOverlay } from '../../lib/scene/layers/imageOverlays';
  import { miscApi } from '../../lib/api/endpoints';
  import { notify } from '../../lib/stores/ui';
  import { intlLocale } from '../../lib/i18n/index.svelte';
  import { t } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const ro = $derived(ws.readOnly);

  /** Formularfelder eines Baugebiets als Text (Dezimalkomma erlaubt) */
  const NUM = ['grz', 'gr', 'gfz', 'gf', 'bmz', 'storeys', 'storeysMin', 'eavesM', 'ridgeM', 'heightM', 'heightMinM'] as const;
  type NumKey = (typeof NUM)[number];
  interface ZoneForm extends Omit<BplanZone, NumKey> {
    num: Record<NumKey, string>;
  }
  const toForm = (z: BplanZone): ZoneForm => ({ ...z, num: Object.fromEntries(NUM.map((k) => [k, z[k] === undefined ? '' : String(z[k]).replace('.', ',')])) as Record<NumKey, string> });

  let planName = $state('');
  let stage = $state('');
  let date = $state('');
  let baunvo = $state('');
  let zones = $state<ZoneForm[]>([]);
  let files = $state<BplanFile[]>([]);
  let activeId = $state<string | undefined>(undefined);
  let shownId = $state<string | undefined>(undefined);
  let errors = $state<Record<string, string>>({});
  let uploading = $state(false);
  let fileInput: HTMLInputElement | undefined = $state();
  // Stufe 3: Zustimmung der Gemeinde (§ 36a BauGB) – Eingang des Ersuchens, Öffentlichkeitsbeteiligung, Bedingungen
  let requestedAt = $state('');
  let participation = $state('');
  let conditions = $state('');
  const deadline = $derived(requestedAt ? consentDeadline(requestedAt, Number(participation) || 0) : null);
  const longDate = (isoDay: string) => new Date(`${isoDay}T12:00:00`).toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  // Stufe 2: Plan lesen lassen, Plan vom Amt holen
  let reading = $state(false);
  let readNote = $state<{ count: number; remarks: string; placed?: string; near?: number; ambiguous?: boolean } | null>(null);
  /** Lage der Planzeichnung aus der Einpassung; wird mit dem Steckbrief gespeichert */
  let georef = $state<BplanGeoref | undefined>(undefined);
  /** Fundstelle je gelesenem Baugebiet (nur in diesem Dialog, nicht gespeichert) */
  let evidence = $state<Record<string, string>>({});
  let documents = $state<PlanDocument[]>([]);
  /** die Dienste sind gefragt worden (erst dann steht fest, dass es nichts zu holen gibt) */
  let documentsChecked = $state(false);
  let fetching = $state<string | null>(null);

  /** Plan laut Dienst am Grundstück (Standortanalyse): füllt Name, Stand und Datum vor */
  const serviceHit = $derived(siteAnalysis.analysis?.planning?.hits.find((h) => !!h.status));
  const paragraph = $derived(siteAnalysis.analysis?.planning?.hint.paragraph);

  // beim Öffnen den Entwurf aus dem gespeicherten Stand füllen
  let wasOpen = false;
  $effect(() => {
    const open = bplan.dialogOpen;
    if (open && !wasOpen) {
      const d = bplan.draft();
      // amtliche Festsetzungen (XPlanung) für das Angebot „Übernehmen“, auch wenn die Ebene ausgeblendet ist
      if (ws.projectId && ws.referencePoint[0] !== 0) void untrack(() => festsetzungen.load(ws.projectId, ws.referencePoint, ws.evaluationId || null));
      const hit = serviceHit;
      const detail = (re: RegExp) => hit?.details.find((x) => re.test(x.key))?.value ?? '';
      planName = d.planName ?? hit?.label ?? '';
      stage = d.stage ?? (hit ? detail(/stand|stage|status/i) : '');
      date = d.date ?? (hit ? detail(/datum|date|kraft/i) : '');
      baunvo = d.baunvo ?? '';
      zones = d.zones.map(toForm);
      files = d.files;
      activeId = d.activeZoneId ?? d.zones[0]?.id;
      shownId = activeId;
      requestedAt = d.consent?.requestedAt ?? '';
      participation = d.consent?.participationDays ? String(d.consent.participationDays) : '';
      conditions = d.consent?.conditions ?? '';
      errors = {};
      readNote = null;
      evidence = {};
      georef = d.georef;
      windows = d.windows ?? [];
      windowsOrigin = d.windowsOrigin;
      found = null;
      documents = [];
      documentsChecked = false;
      // Unterlagen aus dem Chat (Dok. 88 §14): übernehmen und gleich lesen lassen
      const queued = untrack(() => bplan.pendingRead);
      if (queued?.length) {
        bplan.pendingRead = null;
        for (const f of queued) if (files.length < BPLAN_LIMITS.files && !files.some((x) => x.fileId === f.fileId)) files.push(f);
        if (!ro) queueMicrotask(() => void readPlan());
      }
      // Pläne, die das Amt als PDF führt (zurzeit Hamburg)
      if (!ro) void bplan.planDocuments(ws.evaluationId || null).then((d) => {
          if (!bplan.dialogOpen) return;
          documents = d;
          documentsChecked = true;
        });
    }
    wasOpen = open;
  });

  const shown = $derived(zones.find((z) => z.id === shownId) ?? null);

  function addZone() {
    const id = zoneId(zones.map((z) => z.id));
    const n = zones.length + 1;
    zones.push(toForm({ id, name: zones.length ? t('Zone {n}', { n }) : 'WA', origin: 'manual', confirmed: false, storeysKind: 'max' }));
    shownId = id;
    activeId ??= id;
  }
  function removeZone(id: string) {
    zones = zones.filter((z) => z.id !== id);
    if (activeId === id) activeId = zones[0]?.id;
    if (shownId === id) shownId = zones[0]?.id;
  }

  async function pick(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const list = [...(input.files ?? [])];
    input.value = '';
    uploading = true;
    try {
      for (const f of list) {
        if (files.length >= BPLAN_LIMITS.files) break;
        const up = await bplan.upload(f);
        if (up) files.push(up);
      }
    } finally {
      uploading = false;
    }
  }

  /** vom Amt geholte Pläne erscheinen unter ihrem Namen („Niendorf17.pdf“); in dieser Sitzung geholte merkt sich `fetched` */
  let fetched = $state<Record<string, string>>({});
  /** Namen vergleichen ohne Satzzeichen: der Server bereinigt und kürzt Dateinamen („2020 / 01 …“ → „2020 01 …“) */
  const nameKey = (v: string) => v.toLowerCase().replace(/\.pdf$/, '').replace(/[^a-z0-9äöüß]+/g, '');
  const sameFile = (file: string, doc: string) => {
    const f = nameKey(file);
    const d = nameKey(doc);
    return f === d || (f.length >= 24 && d.startsWith(f));
  };
  const offered = $derived(documents.filter((d) => !files.some((f) => sameFile(f.name, d.name ?? d.id) || f.fileId === fetched[d.id])));
  /** höchstens so viele Unterlagen eines Plans auf einmal (Zeichnung, Text, weitere Blätter) */
  const FETCH_TOGETHER = 4;
  /**
   * Plan holen: mit der gewählten Unterlage kommen die übrigen desselben Plans (Zeichnung und Text gehören zusammen –
   * Claude liest sonst nur das eine Blatt). Gelingt eine nicht, bleiben die anderen.
   */
  async function fetchPlan(d: PlanDocument) {
    const together = [d, ...offered.filter((o) => o.id !== d.id && !!d.plan && o.plan === d.plan)].slice(0, FETCH_TOGETHER);
    fetching = d.id;
    try {
      for (const doc of together) {
        if (files.length >= BPLAN_LIMITS.files) break;
        const f = await bplan.fetchPlan(doc.id, ws.evaluationId || null);
        if (!f) continue;
        files.push(f);
        fetched[doc.id] = f.fileId;
        if (!planName.trim()) planName = doc.plan ?? doc.id;
        if (!date.trim() && doc.date) date = doc.date;
      }
    } finally {
      fetching = null;
    }
  }

  /**
   * Claude liest die Unterlagen. Der Vorschlag ersetzt frühere, noch nicht bestätigte Lesungen; von Hand erfasste und
   * bestätigte Baugebiete bleiben. Gespeichert wird erst mit „Speichern“.
   */
  async function readPlan() {
    if (reading || !files.length) return;
    reading = true;
    readNote = null;
    try {
      const got = await bplan.read(files.map((f) => f.fileId), ws.evaluationId || null);
      if (!got) return;
      const p = got.proposal;
      const keep = zones.filter((z) => z.origin !== 'read' || z.confirmed);
      const room = BPLAN_LIMITS.zones - keep.length;
      const added = p.record.zones.slice(0, Math.max(0, room));
      const ev: Record<string, string> = {};
      added.forEach((z, i) => p.evidence[i] && (ev[z.id] = p.evidence[i]));
      evidence = ev;
      zones = [...keep, ...added.map(toForm)];
      if (!planName.trim() && p.record.planName) planName = p.record.planName;
      if (!stage.trim() && p.record.stage) stage = p.record.stage;
      if (!date.trim() && p.record.date) date = p.record.date;
      if (!baunvo.trim() && p.record.baunvo) baunvo = p.record.baunvo;
      if (!zones.some((z) => z.id === activeId)) activeId = zones[0]?.id;
      shownId = added[0]?.id ?? shownId ?? zones[0]?.id;
      // Einpassung: Lage merken und das Baugebiet am Grundstück vorschlagen (der Nutzer kann anders wählen)
      const pl = got.placement;
      if (pl?.trusted && pl.georef) georef = pl.georef;
      const near = pl?.trusted && pl.suggestion ? added[pl.suggestion.index] : undefined;
      if (near) {
        activeId = near.id;
        shownId = near.id;
      }
      readNote = { count: added.length, remarks: p.remarks, ...(near && pl?.suggestion ? { placed: near.name, near: pl.suggestion.distance, ambiguous: pl.suggestion.ambiguous } : {}) };
    } finally {
      reading = false;
    }
  }

  /**
   * Planzeichnung lagerichtig unter den Entwurf legen (Dok. 75 §5.4): als Referenzbild der Variante, halb durchsichtig und
   * gesperrt. Die Lage stammt aus der Einpassung; der Nutzer kann das Bild entsperren und nachrücken.
   */
  /** Baufenster: übernommene (werden gespeichert) und frisch erkannte (Vorschlag) */
  let windows = $state<BplanWindow[]>([]);
  let windowsOrigin = $state<'xplan' | 'drawing' | undefined>(undefined);
  let found = $state<BplanWindow[] | null>(null);
  let finding = $state(false);
  async function findWindows() {
    if (!georef || finding) return;
    finding = true;
    try {
      found = await bplan.windows(georef);
    } finally {
      finding = false;
    }
  }
  /** Lageskizze: Fenster (Vorschlag oder übernommen), Gebäude des Entwurfs und Zonen, in lokalen Metern, auf 320 × 200 eingepasst */
  const sketch = $derived.by(() => {
    const shown = found ?? windows;
    if (!shown.length) return null;
    const win = windowsLocal(shown, ws.referencePoint);
    const poly = (o: { footprint?: unknown; transformation: { position: { x: number; y: number }; rotation: number } }) => transformPoints(footprintPolygon(o.footprint as never), o.transformation).map((p) => [p.x, p.y] as [number, number]);
    const buildings = ws.objects.filter((o) => o.type === 'building').map(poly);
    const zonesXY = ws.objects.filter((o) => o.type === 'zone').map(poly);
    // Ausschnitt: Gebäude und Zonen, sonst die Fenster; Fenster weit außerhalb schneidet die Skizze ab
    const focus = [...buildings, ...zonesXY].flat();
    const box = (pts: [number, number][]) => [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
    let [x0, x1, y0, y1] = box(focus.length ? focus : win.flat());
    if (focus.length) {
      // Fenster in der Nähe (bis 120 m) gehören in den Ausschnitt
      const near = win.filter((w) => w.some(([x, y]) => x > x0 - 120 && x < x1 + 120 && y > y0 - 120 && y < y1 + 120)).flat();
      if (near.length) [x0, x1, y0, y1] = box([...focus, ...near]);
    }
    const pad = Math.max(15, (x1 - x0) * 0.12, (y1 - y0) * 0.12);
    x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
    const k = Math.min(320 / (x1 - x0), 200 / (y1 - y0));
    const d = (ring: [number, number][]) => ring.map(([x, y], i) => `${i ? 'L' : 'M'}${((x - x0) * k).toFixed(1)},${((y1 - y) * k).toFixed(1)}`).join('') + 'Z';
    return { w: (x1 - x0) * k, h: (y1 - y0) * k, windows: win.map(d), buildings: buildings.map(d), zones: zonesXY.map(d), count: shown.length, area: shown.reduce((a, w) => a + w.area, 0) };
  });

  let underlaying = $state(false);
  const georefFile = $derived(georef ? files.find((f) => f.fileId === georef?.fileId) : undefined);
  async function underlay() {
    const g = georef;
    const f = georefFile;
    if (!g || !f || underlaying || ro) return;
    underlaying = true;
    try {
      // Collage aus mehreren Scans: nur das passende Teilblatt, als eigenes Bild
      const part = g.crop ? await bplan.panel(g) : null;
      if (g.crop && !part) throw new Error('panel');
      const ref = (await miscApi.createReference(
        part
          ? { projectId: ws.projectId, fileId: part.fileId, originalFileName: part.name, name: planName.trim() || f.name, type: 'image', pageNumber: 1 }
          : { projectId: ws.projectId, fileId: g.fileId, originalFileName: f.name, name: planName.trim() || f.name, type: f.type === 'image' ? 'image' : 'pdf', pageNumber: g.page },
      )) as { _id: string; imageUrl: string; name: string; stackIndex: number };
      const pl = sheetPlacement(g, ws.referencePoint);
      const obj = await createImageOverlay(ref, pl.center, Math.max(pl.width, pl.height));
      obj.transformation.rotation = pl.rotation;
      obj.properties.opacity = 0.6;
      obj.properties.isLocked = true;
      ws.add([obj]);
      ws.referenceSync?.placed(obj);
      notify.success(t('The plan drawing now lies under the design. Unlock it under “Layers” to adjust it.'));
    } catch {
      notify.error(t('The plan drawing could not be placed.'));
    } finally {
      underlaying = false;
    }
  }

  /**
   * Amtliche Festsetzungen aus XPlanung übernehmen (Dok. 121): Baugebiete als Vorschlag (Herkunft 'xplan', unbestätigt) und die
   * überbaubaren Flächen am Grundstück als Baufenster. Werte, die der Nutzer schon bestätigt hat, bleiben.
   */
  const xplanZones = $derived(festsetzungen.zones);
  const xplanWindows = $derived.by((): BplanWindow[] => {
    // überbaubare Flächen bis 150 m um das Grundstück, nach Nähe
    const near = festsetzungen.items
      .filter((f) => f.kind === 'buildable' && f.rings?.length)
      .flatMap((f) => f.polygons.map((p, i) => ({ ring: f.rings![i]!, local: p[0]! })))
      .filter((w) => w.ring && w.local && w.local.some((q) => Math.hypot(q.x, q.y) < 150))
      .map((w) => ({ ...w, d: Math.min(...w.local.map((q) => Math.hypot(q.x, q.y))) }))
      .sort((a, b) => a.d - b.d);
    return near.slice(0, BPLAN_LIMITS.windows).map((w) => {
      const pts = w.local;
      let a = 0;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i]!;
        const q = pts[(i + 1) % pts.length]!;
        a += p.x * q.y - q.x * p.y;
      }
      const ring = w.ring.slice(0, BPLAN_LIMITS.windowPoints).map(([x, y]) => [x, y] as [number, number]);
      return { ring, area: Math.round(Math.abs(a) / 2) };
    });
  });
  function adoptXplan() {
    if (ro) return;
    const keep = zones.filter((z) => z.confirmed || z.origin === 'manual');
    const taken = keep.map((z) => z.id);
    const added = xplanZones.slice(0, BPLAN_LIMITS.zones - keep.length).map((v) => {
      const id = zoneId(taken);
      taken.push(id);
      return toForm({ ...v, id, origin: 'xplan', confirmed: false });
    });
    zones = [...keep, ...added];
    const plan = festsetzungen.planAtPlot ?? (festsetzungen.plans.length === 1 ? festsetzungen.plans[0] : null);
    if (!planName.trim() && plan) planName = plan;
    if (xplanWindows.length) {
      windows = xplanWindows;
      windowsOrigin = 'xplan';
    }
    if (!zones.some((z) => z.id === activeId)) activeId = zones[0]?.id;
    shownId = added[0]?.id ?? shownId;
  }

  /** von anderen Nutzern bestätigte Werte für diesen Plan übernehmen (nicht amtlich; hier noch unbestätigt) */
  function adoptShared() {
    const sh = bplan.shared;
    if (!sh || ro) return;
    const taken = zones.map((z) => z.id);
    const added = sh.zones.slice(0, BPLAN_LIMITS.zones - zones.length).map((z) => {
      const id = zoneId(taken);
      taken.push(id);
      return toForm({ ...z, id, origin: 'shared', confirmed: false });
    });
    zones = [...zones, ...added];
    if (!planName.trim() && sh.planName) planName = sh.planName;
    if (!stage.trim() && sh.stage) stage = sh.stage;
    if (!date.trim() && sh.date) date = sh.date;
    if (!baunvo.trim() && sh.baunvo) baunvo = sh.baunvo;
    activeId ??= added[0]?.id;
    shownId = added[0]?.id ?? shownId;
  }

  /** Grenzen wie auf dem Server (routes/bplan.ts) */
  const RANGE: Record<NumKey, [number, number, boolean]> = {
    grz: [0, 1, false],
    gr: [0, 1e6, false],
    gfz: [0, 20, false],
    gf: [0, 1e7, false],
    bmz: [0, 60, false],
    storeys: [1, 80, true],
    storeysMin: [1, 80, true],
    eavesM: [0, 400, false],
    ridgeM: [0, 400, false],
    heightM: [0, 400, false],
    heightMinM: [0, 400, false],
  };

  function collect(): BplanRecord | null {
    const errs: Record<string, string> = {};
    const out: BplanZone[] = [];
    for (const z of zones) {
      const { num, ...rest } = z;
      const zone: BplanZone = { ...rest, name: z.name.trim() };
      if (!zone.name) errs[`${z.id}.name`] = t('Please enter a name.');
      for (const k of NUM) {
        delete zone[k];
        const raw = num[k].trim();
        if (!raw) continue;
        const v = parseDecimal(raw);
        const [min, max, int] = RANGE[k];
        if (v === null || v < min || v > max || (int && !Number.isInteger(v))) errs[`${z.id}.${k}`] = int ? t('Whole number from {min} to {max}', { min, max }) : t('Number from {min} to {max}', { min, max });
        else zone[k] = v;
      }
      if (zone.storeysKind !== 'range') delete zone.storeysMin;
      else if (zone.storeysMin !== undefined && zone.storeys !== undefined && zone.storeysMin > zone.storeys) errs[`${z.id}.storeysMin`] = t('The minimum exceeds the maximum.');
      // Spanne der Gebäudehöhe: der untere Wert braucht das Höchstmaß und liegt nicht darüber
      if (zone.heightMinM !== undefined && (zone.heightM === undefined || zone.heightMinM > zone.heightM)) errs[`${z.id}.heightMinM`] = t('Needs a building height and must not exceed it.');
      for (const k of ['note', 'roofPitch'] as const) if (!zone[k]?.trim()) delete zone[k];
      out.push(zone);
    }
    errors = errs;
    const bad = Object.keys(errs)[0];
    if (bad) {
      // zum Baugebiet mit dem ersten Fehler springen
      shownId = bad.split('.')[0];
      return null;
    }
    const days = Math.max(0, Math.min(31, Math.round(Number(participation) || 0)));
    const consent = { ...(requestedAt ? { requestedAt } : {}), ...(days ? { participationDays: days } : {}), ...(conditions.trim() ? { conditions: conditions.trim() } : {}) };
    return { planName: planName.trim(), stage: stage.trim(), date: date.trim(), baunvo: baunvo.trim(), zones: out, activeZoneId: activeId, files, ...(Object.keys(consent).length ? { consent } : {}), ...(georef && files.some((f) => f.fileId === georef?.fileId) ? { georef } : {}), ...(windows.length && (windowsOrigin === 'xplan' || (georef && files.some((f) => f.fileId === georef?.fileId))) ? { windows, ...(windowsOrigin === 'xplan' ? { windowsOrigin } : {}) } : {}) };
  }

  async function save(e?: Event) {
    e?.preventDefault();
    const rec = collect();
    if (!rec) return;
    if (await bplan.save(rec)) bplan.dialogOpen = false;
  }

  const useLabel = (u: string) => u;
  const modeLabel = (m: string) => ({ open: t('open'), closed: t('closed'), deviating: t('deviating') })[m] ?? m;
  const kindLabel = (k: string) => ({ max: t('maximum'), mandatory: t('mandatory'), range: t('minimum and maximum') })[k] ?? k;
  const roofLabel = (r: string) => ({ flat: t('Flat roof'), gable: t('Gable roof'), hip: t('Hip roof'), mono: t('Mono-pitch roof'), mansard: t('Mansard roof'), other: t('other') })[r] ?? r;
  const refLabel = (r: string) => ({ terrain: t('above terrain'), street: t('above street level'), nhn: t('above sea level (NHN)'), other: t('other reference') })[r] ?? r;
  const none = { value: '', label: '–' };
</script>

<Modal bind:open={bplan.dialogOpen} title={t('Zoning plan')} description={t('What the plan sets for the plot. The comparison in the statistics uses these values.')} width="46rem">
  <form class="bp" onsubmit={save} novalidate>
    {#if !serviceHit && paragraph && paragraph !== '30' && !zones.length}
      <p class="lead">{t('No zoning plan in force was found at the plot. If one applies, enter it here.')}</p>
    {/if}

    <section class="grp">
      <h4>{t('Plan data')}</h4>
      <div class="plan-row">
        <TextInput label={t('Name and number')} bind:value={planName} disabled={ro} maxlength={200} />
        <TextInput label={t('Plan status')} bind:value={stage} disabled={ro} maxlength={120} />
      </div>
      <div class="plan-row narrow">
        <TextInput label={t('Date')} bind:value={date} disabled={ro} maxlength={20} placeholder="TT.MM.JJJJ" />
        <TextInput label={t('BauNVO version (year)')} bind:value={baunvo} disabled={ro} maxlength={20} placeholder="1990" />
        {#if serviceHit?.link}
          <a class="ext" href={serviceHit.link} target="_blank" rel="noopener noreferrer"><Icon name="external" size={13} />{t('Plan at the authority')}</a>
        {/if}
      </div>
    </section>

    <section class="grp">
      <h4>
        {t('Plan documents')}
        {#if !ro}
          <Button size="small" variant="ghost" icon="upload" loading={uploading} disabled={uploading || files.length >= BPLAN_LIMITS.files} onclick={() => fileInput?.click()}>{t('Upload plan')}</Button>
          <input bind:this={fileInput} class="sr" type="file" accept="application/pdf,image/png,image/jpeg" multiple onchange={pick} tabindex="-1" aria-hidden="true" />
        {/if}
      </h4>
      {#if files.length}
        <ul class="files">
          {#each files as f (f.fileId)}
            <li>
              {#if f.urls?.[0]}
                <a class="thumb" href={f.urls[0]} target="_blank" rel="noopener noreferrer" title={t('Open page 1')}><img src={f.urls[0]} alt="" loading="lazy" /></a>
              {:else}
                <span class="thumb empty"><Icon name="file" size={16} /></span>
              {/if}
              <span class="fname">
                {f.name}
                <small>
                  {#if f.type === 'pdf'}{f.urls?.length === 1 ? t('1 page') : t('{n} pages', { n: f.urls?.length ?? 0 })}{:else}{t('Image')}{/if}
                  {#if f.url} · <a href={f.url} target="_blank" rel="noopener noreferrer">{t('Original')}</a>{/if}
                </small>
              </span>
              {#if !ro}<IconButton icon="trash" label={t('Remove from the record')} size="small" onclick={() => (files = files.filter((x) => x.fileId !== f.fileId))} />{/if}
            </li>
          {/each}
        </ul>
      {:else}
        <p class="note">{t('Plan drawing and written part as PDF or image. Claude can read the provisions from them.')}</p>
      {/if}
      {#if !ro && offered.length}
        <ul class="offer">
          {#each offered as d (d.id)}
            <li>
              <span class="fname">{d.name ?? d.id}<small>{d.kind === 'older' ? t('older plan') : t('Zoning plan')}{#if d.date} · {d.date}{/if} · {d.attribution}</small></span>
              <Button size="small" variant="secondary" icon="download" loading={fetching === d.id} disabled={!!fetching || files.length >= BPLAN_LIMITS.files} onclick={() => fetchPlan(d)}>{t('Fetch plan')}</Button>
            </li>
          {/each}
        </ul>
        {#if offered.some((d) => !!d.plan && offered.filter((o) => o.plan === d.plan).length > 1)}
          <p class="note">{t('“Fetch plan” fetches all documents of that plan together (drawing and written part).')}</p>
        {/if}
      {/if}
      {#if !ro && documentsChecked && !documents.length && !files.length}
        <p class="note manual"><Icon name="upload" size={14} /> {t('No service offers the plan for this plot for direct retrieval. Please download it from the municipality and upload it here.')}</p>
      {/if}
      {#if !ro && files.length}
        <div class="read">
          <Button size="small" variant="secondary" icon="plotra" loading={reading} disabled={reading || uploading} onclick={readPlan}>{t('Read provisions from the plan')}</Button>
          <span class="note">{reading ? t('Claude is reading the plan – this can take a minute or two.') : t('The documents are sent to Claude (Anthropic) for this. You check every value.')}</span>
        </div>
      {/if}
      {#if georef && georefFile && !ro}
        <div class="read">
          <Button size="small" variant="secondary" icon="layers" loading={underlaying} disabled={underlaying} onclick={underlay}>{t('Place plan drawing under the design')}</Button>
          <span class="note">{t('Position found from the parcel boundaries (scale 1:{s}). Accuracy about one metre; not a survey.', { s: georef.scale })}</span>
        </div>
      {/if}
      {#if georef && georefFile && !ro && georefFile.type === 'pdf'}
        <!-- Baufenster (Dok. 75 §5.4): aus blauen Baugrenzen und roten Baulinien; erst nach „Übernehmen“ zählt der Vergleich sie -->
        <div class="read">
          <Button size="small" variant="secondary" icon="building-line" loading={finding} disabled={finding} onclick={findWindows}>{t('Find building windows')}</Button>
          <span class="note">
            {#if found && !found.length}{t('No enclosed building window found. This works with coloured plans (blue building boundaries, red building lines).')}
            {:else if windows.length && !found}{t('{n} building windows adopted.', { n: windows.length })}
            {:else}{t('From the blue building boundaries and red building lines of the drawing.')}{/if}
          </span>
        </div>
        {#if sketch}
          <div class="sketch">
            <svg viewBox={`0 0 ${sketch.w} ${sketch.h}`} width={sketch.w} height={sketch.h} role="img" aria-label={t('Building windows and design')}>
              {#each sketch.zones as z, i (i)}<path d={z} class="sk-zone" />{/each}
              {#each sketch.windows as w, i (i)}<path d={w} class="sk-win" />{/each}
              {#each sketch.buildings as b, i (i)}<path d={b} class="sk-bld" />{/each}
            </svg>
            <div class="sk-side">
              <p class="sk-key"><i class="k-win"></i>{t('Building window')}<i class="k-bld"></i>{t('Design')}<i class="k-zone"></i>{t('Zone')}</p>
              <p class="note">{t('{n} windows, {a} m² in total. They are about one metre smaller all round than drawn.', { n: sketch.count, a: formatNumber(sketch.area, 0) })}</p>
              {#if found?.length}
                <div class="sk-act">
                  <Button size="small" variant="primary" onclick={() => ((windows = found ?? []), (windowsOrigin = 'drawing'), (found = null))}>{t('Adopt')}</Button>
                  <Button size="small" variant="ghost" onclick={() => (found = null)}>{t('Discard')}</Button>
                </div>
              {:else if windows.length}
                <div class="sk-act"><Button size="small" variant="ghost" icon="trash" onclick={() => (windows = [])}>{t('Remove building windows')}</Button></div>
              {/if}
            </div>
          </div>
        {/if}
      {/if}
      {#if readNote}
        <p class="read-note" role="status">
          <Icon name={readNote.count ? 'check' : 'alert'} size={13} />
          <span>
            {readNote.count ? t('{n} zones read. Please check each one against the plan and confirm it.', { n: readNote.count }) : t('No zone with provisions was found in the documents.')}
            {#if readNote.placed}
              <small class="placed">
                {readNote.near ? t('{zone} lies closest to the plot ({n} m) and is preselected.', { zone: readNote.placed, n: readNote.near }) : t('{zone} lies on the plot and is preselected.', { zone: readNote.placed })}
                {#if readNote.ambiguous}{' '}{t('Another zone is similarly close – please check the choice.')}{/if}
              </small>
            {/if}
            {#if readNote.remarks}<small>{readNote.remarks}</small>{/if}
          </span>
        </p>
      {/if}
    </section>

    <section class="grp">
      <h4>{t('Zones of the plan')}</h4>
      {#if (xplanZones.length || xplanWindows.length) && !ro && !zones.some((z) => z.origin === 'xplan')}
        <div class="read-note shared" role="status">
          <Icon name="building-line" size={13} />
          <span>
            {t('The development plan is available digitally ({source}): {z} zones, {w} building windows near the plot.', { source: festsetzungen.source ?? 'XPlanung', z: xplanZones.length, w: xplanWindows.length })}
            <small>{t('Official geometry and values from the municipality – please confirm each zone.')}</small>
          </span>
          <Button size="small" variant="secondary" onclick={adoptXplan}>{t('Adopt')}</Button>
        </div>
      {/if}
      {#if bplan.shared && !zones.length && !ro}
        <div class="read-note shared" role="status">
          <Icon name="users" size={13} />
          <span>
            {t('Other users have confirmed {n} zones for this plan.', { n: bplan.shared.zones.length })}
            <small>{t('Not official – please check the values against the plan yourself.')}</small>
          </span>
          <Button size="small" variant="secondary" onclick={adoptShared}>{t('Adopt')}</Button>
        </div>
      {/if}
      <div class="chips">
        <Reiter
          value={shownId ?? ''}
          onchange={(v) => (shownId = v)}
          ariaLabel={t('Zones of the plan')}
          items={zones.map((z) => ({ value: z.id, label: z.name || '–' }))}
        >
          {#snippet zusatz(id)}
            {@const z = zones.find((x) => x.id === id)}
            {#if z && Object.keys(errors).some((k) => k.startsWith(`${z.id}.`))}<i class="err-punkt" aria-hidden="true"></i>{/if}
            {#if z && (z.origin === 'read' || z.origin === 'shared' || z.origin === 'xplan') && !z.confirmed}<i class="unread" title={t('read from the plan, not yet checked')}></i>{/if}
            {#if id === activeId}<span class="mark" title={t('applies to the plot')}><Icon name="check" size={11} /></span>{/if}
          {/snippet}
        </Reiter>
        {#if !ro && zones.length < BPLAN_LIMITS.zones}
          <Button size="small" variant="secondary" icon="plus" onclick={addZone}>{t('Add zone')}</Button>
        {/if}
      </div>

      {#if shown}
        {@const z = shown}
        {@const err = (k: string) => errors[`${z.id}.${k}`]}
        <div class="zone">
          <div class="zone-head">
            <TextInput label={t('Designation in the plan')} bind:value={z.name} disabled={ro} maxlength={BPLAN_LIMITS.name} error={err('name')} placeholder="WA 1" />
            <Select label={t('Type of use')} value={z.landUse ?? ''} disabled={ro} stretch options={[none, ...BPLAN_LAND_USES.map((u) => ({ value: u, label: useLabel(u) }))]} onchange={(v) => (z.landUse = (v || undefined) as BplanZone['landUse'])} />
          </div>
          {#if z.origin === 'shared'}
            <p class="origin" class:ok={z.confirmed}>
              <Icon name={z.confirmed ? 'check' : 'users'} size={13} />
              <span>{z.confirmed ? t('Confirmed by other users and checked.') : t('Confirmed by other users, not official – please check against the plan.')}</span>
            </p>
          {/if}
          {#if z.origin === 'xplan'}
            <p class="origin" class:ok={z.confirmed}>
              <Icon name={z.confirmed ? 'check' : 'building-line'} size={13} />
              <span>{z.confirmed ? t('From the digital development plan and checked.') : t('From the digital development plan (XPlanung) – please confirm.')}</span>
            </p>
          {/if}
          {#if z.origin === 'read'}
            <p class="origin" class:ok={z.confirmed}>
              <Icon name={z.confirmed ? 'check' : 'bot'} size={13} />
              <span>{z.confirmed ? t('Read from the plan and checked.') : t('Read from the plan – please check against the plan.')}{#if evidence[z.id]}<small>{evidence[z.id]}</small>{/if}</span>
            </p>
          {/if}
          {#if zones.length > 1}
            <Checkbox checked={z.id === activeId} disabled={ro || z.id === activeId} label={t('This zone applies to the plot')} onchange={() => (activeId = z.id)} />
          {/if}

          <div class="sub">{t('Extent of use')}</div>
          <div class="four">
            <TextInput label={t('GRZ')} bind:value={z.num.grz} disabled={ro} inputmode="decimal" error={err('grz')} placeholder="0,4" />
            <TextInput label={t('or footprint (m²)')} bind:value={z.num.gr} disabled={ro} inputmode="decimal" error={err('gr')} />
            <TextInput label={t('GFZ')} bind:value={z.num.gfz} disabled={ro} inputmode="decimal" error={err('gfz')} placeholder="1,2" />
            <TextInput label={t('or floor area (m²)')} bind:value={z.num.gf} disabled={ro} inputmode="decimal" error={err('gf')} />
          </div>

          <div class="sub">{t('Full storeys')}</div>
          <div class="four">
            <TextInput label={t('Number')} bind:value={z.num.storeys} disabled={ro} inputmode="numeric" error={err('storeys')} placeholder="3" />
            <Select label={t('Kind')} value={z.storeysKind ?? 'max'} disabled={ro} stretch options={BPLAN_STOREY_KINDS.map((k) => ({ value: k, label: kindLabel(k) }))} onchange={(v) => (z.storeysKind = v as BplanZone['storeysKind'])} />
            {#if z.storeysKind === 'range'}
              <TextInput label={t('Minimum')} bind:value={z.num.storeysMin} disabled={ro} inputmode="numeric" error={err('storeysMin')} />
            {/if}
          </div>

          <div class="sub">{t('Heights (maximum, m)')}</div>
          <div class="four">
            <TextInput label={t('Eaves height')} bind:value={z.num.eavesM} disabled={ro} inputmode="decimal" error={err('eavesM')} />
            <TextInput label={t('Ridge height')} bind:value={z.num.ridgeM} disabled={ro} inputmode="decimal" error={err('ridgeM')} />
            <TextInput label={t('Building height')} bind:value={z.num.heightM} disabled={ro} inputmode="decimal" error={err('heightM')} />
            <TextInput label={t('Lowest building height')} bind:value={z.num.heightMinM} disabled={ro} inputmode="decimal" error={err('heightMinM')} placeholder={t('only for a range')} />
            <Select label={t('Height reference')} value={z.heightRef ?? ''} disabled={ro} stretch options={[none, ...BPLAN_HEIGHT_REFS.map((r) => ({ value: r, label: refLabel(r) }))]} onchange={(v) => (z.heightRef = (v || undefined) as BplanZone['heightRef'])} />
          </div>

          <div class="sub">{t('Building mode and roof')}</div>
          <div class="four">
            <Select label={t('Building mode')} value={z.buildingMode ?? ''} disabled={ro} stretch options={[none, ...BPLAN_BUILDING_MODES.map((m) => ({ value: m, label: modeLabel(m) }))]} onchange={(v) => (z.buildingMode = (v || undefined) as BplanZone['buildingMode'])} />
            <Select label={t('House types')} value={z.houseTypes ?? ''} disabled={ro} stretch options={[none, ...BPLAN_HOUSE_TYPES.map((h) => ({ value: h, label: t(HOUSE_TYPE_LABEL[h]) }))]} onchange={(v) => (z.houseTypes = (v || undefined) as BplanZone['houseTypes'])} />
            <Select label={t('Roof form')} value={z.roof ?? ''} disabled={ro} stretch options={[none, ...BPLAN_ROOFS.map((r) => ({ value: r, label: roofLabel(r) }))]} onchange={(v) => (z.roof = (v || undefined) as BplanZone['roof'])} />
            <TextInput label={t('Roof pitch (°)')} value={z.roofPitch ?? ''} oninput={(e) => (z.roofPitch = (e.currentTarget as HTMLInputElement).value)} disabled={ro} maxlength={20} placeholder="30–45" />
          </div>
          <Checkbox checked={!!z.buildingLines} disabled={ro} label={t('The plan sets building lines or building boundaries')} onchange={(v) => (z.buildingLines = v)} />

          <div class="note-field">
            <label class="label" for="bp-note">{t('Other provisions from the written part')}</label>
            <textarea id="bp-note" class="control" rows="2" maxlength={BPLAN_LIMITS.note} disabled={ro} placeholder={t('Parking, planting, noise protection, subsidised housing …')} value={z.note ?? ''} oninput={(e) => (z.note = e.currentTarget.value)}></textarea>
          </div>

          <div class="zone-foot">
            <Checkbox checked={z.confirmed} disabled={ro} label={t('Checked against the plan')} description={t('Unconfirmed values appear with a note in the comparison.')} onchange={(v) => (z.confirmed = v)} />
            {#if !ro}<Button size="small" variant="ghost" icon="trash" onclick={() => removeZone(z.id)}>{t('Delete zone')}</Button>{/if}
          </div>
        </div>
      {:else}
        <p class="note">{t('Add a zone for each usage template of the plan (for example WA 1, WA 2).')}</p>
      {/if}
    </section>

    <!-- Zustimmung der Gemeinde: Fristenrechner (Dok. 75 §4.5). Die App rechnet nur die Frist; sie beurteilt nichts. -->
    <section class="grp">
      <h4>{t('Consent of the municipality')}<span class="para">§ 36a BauGB</span></h4>
      <div class="plan-row narrow consent">
        <TextInput label={t('Request received on')} type="date" bind:value={requestedAt} disabled={ro} />
        <TextInput label={t('Public participation (days)')} bind:value={participation} disabled={ro} inputmode="numeric" maxlength={2} placeholder="0" />
        {#if deadline}
          <p class="deadline" class:over={deadline.daysLeft < 0} role="status">
            <strong>{longDate(deadline.end)}</strong>
            <span>{deadline.daysLeft < 0 ? t('Deadline passed {n} days ago – consent is deemed granted unless it was refused.', { n: -deadline.daysLeft }) : t('{n} days left. Without a refusal by then, consent is deemed granted.', { n: deadline.daysLeft })}</span>
          </p>
        {:else}
          <p class="note">{t('Three months from receipt of the request; a public participation extends the period by its duration.')}</p>
        {/if}
      </div>
      {#if requestedAt}
        <div class="note-field">
          <label class="label" for="bp-cond">{t('Conditions of the municipality')}</label>
          <textarea id="bp-cond" class="control" rows="2" maxlength={BPLAN_LIMITS.note} disabled={ro} placeholder={t('For example a share of subsidised housing')} bind:value={conditions}></textarea>
        </div>
        <p class="note">{t('Weekends are taken into account, public holidays are not. The calculation does not replace checking the deadline.')}</p>
      {/if}
    </section>

    <div class="actions">
      <Button onclick={() => (bplan.dialogOpen = false)}>{ro ? t('Close') : t('Cancel')}</Button>
      {#if !ro}<Button type="submit" variant="primary" loading={bplan.saving}>{t('Save')}</Button>{/if}
    </div>
  </form>
</Modal>

<style>
  .bp {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .lead,
  .note {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    margin: 0;
    line-height: var(--p-zeile-klein);
  }
  .grp {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  h4 {
    margin: 0;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 28px;
  }
  .plan-row {
    display: grid;
    grid-template-columns: 2fr 1fr;
    gap: 12px;
  }
  .plan-row.narrow {
    grid-template-columns: 1fr 1fr 2fr;
    align-items: end;
  }
  .ext {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--p-schrift-12);
    color: var(--v-500);
    padding-bottom: 8px;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }
  .files {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .files li {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .thumb {
    width: 54px;
    height: 40px;
    border: 1px solid var(--linie-2);
    border-radius: var(--r-reiter);
    overflow: hidden;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--white);
    color: var(--tinte-2);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .fname {
    flex: 1;
    min-width: 0;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .fname small {
    display: block;
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  .fname small a {
    color: var(--v-500);
  }
  .offer {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .offer li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border: 1px dashed var(--linie-knopf);
    border-radius: var(--r-reiter);
  }
  .read {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  .read .note {
    flex: 1;
    min-width: 12rem;
  }
  .sketch {
    display: flex;
    gap: 16px;
    align-items: flex-start;
    flex-wrap: wrap;
    padding: 12px;
    border: 1px solid var(--linie-2);
    border-radius: var(--r-reiter);
  }
  .sketch svg {
    flex-shrink: 0;
    max-width: 100%;
    background: var(--white);
  }
  .sk-zone {
    fill: none;
    stroke: var(--tinte-2);
    stroke-width: 1;
    stroke-dasharray: 4 3;
  }
  .sk-win {
    fill: color-mix(in srgb, var(--steel) 12%, transparent);
    stroke: var(--steel);
    stroke-width: 1.5;
  }
  .sk-bld {
    fill: color-mix(in srgb, var(--fog-100) 75%, transparent);
    stroke: var(--tinte);
    stroke-width: 1;
  }
  .sk-side {
    flex: 1;
    min-width: 12rem;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .sk-key {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .sk-key i {
    width: 14px;
    height: 10px;
    margin-left: 8px;
  }
  .sk-key i:first-child {
    margin-left: 0;
  }
  .k-win {
    background: color-mix(in srgb, var(--steel) 12%, transparent);
    border: 1.5px solid var(--steel);
  }
  .k-bld {
    background: color-mix(in srgb, var(--fog-100) 75%, transparent);
    border: 1px solid var(--tinte);
  }
  .k-zone {
    border: 1px dashed var(--tinte-2);
  }
  .sk-act {
    display: flex;
    gap: 8px;
  }
  .read-note,
  .origin {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: 0;
    padding: 8px 12px;
    border-radius: var(--r-reiter);
    background: var(--ui-warn-soft);
    color: var(--ui-warn-text);
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
  }
  .read-note :global(svg),
  .origin :global(svg) {
    flex-shrink: 0;
    margin-top: 2px;
  }
  .origin.ok {
    background: transparent;
    padding: 0;
    color: var(--tinte-2);
  }
  .read-note.shared {
    align-items: center;
  }
  .read-note.shared span {
    flex: 1;
  }
  .read-note small.placed {
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
  .read-note small,
  .origin small {
    display: block;
    margin-top: 2px;
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  /* Zone mit Fehlern: roter Punkt am Reiter (vorher roter Chip-Rand) */
  .err-punkt {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ui-danger);
  }
  .unread {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ui-warn);
  }
  .para {
    font-weight: var(--p-gewicht-normal);
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .plan-row.narrow.consent {
    align-items: start;
  }
  .deadline {
    margin: 0;
    padding-top: 24px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .deadline strong {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .deadline.over strong {
    color: var(--ui-warn-text);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .mark {
    display: inline-flex;
  }
  .zone {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px;
    border: 1px solid var(--linie-2);
    border-radius: var(--r-kasten);
  }
  .zone-head {
    display: grid;
    grid-template-columns: 2fr 1fr;
    gap: 12px;
  }
  .sub {
    font-size: var(--p-schrift-11);
    letter-spacing: 0.02em;
    color: var(--tinte-2);
    margin-top: 8px;
  }
  .four {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 12px;
    align-items: start;
  }
  textarea {
    resize: vertical;
  }
  .zone-foot {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding-top: 16px;
    border-top: 1px solid var(--linie-2);
  }
  @media (max-width: 640px) {
    .plan-row,
    .plan-row.narrow,
    .zone-head {
      grid-template-columns: 1fr;
    }
    .four {
      grid-template-columns: 1fr 1fr;
    }
  }
  .note.manual {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    padding: 8px 12px;
    border-radius: var(--r-kasten);
    background: var(--ui-warn-soft);
    color: var(--ui-warn-text);
  }
</style>
