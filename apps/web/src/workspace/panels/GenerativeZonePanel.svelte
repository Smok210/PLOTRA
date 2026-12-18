<script lang="ts">
  import { groupedUseOptions, maturityOf } from '../../lib/workspace/useOptions';
  // Generative Zone: Subdivide, Typologien, GFA⇄FAR (gekoppelt), Floors/SCR, Avg. floors (3–15), Priorities,
  // Unit distribution (Σ 100), Parking, Warnung, Generate → POST /compute/generate-on-parcel/:evaluationId.
  import Select from '../../components/ui/Select.svelte';
  import { useOf, leadMetrics } from '@plotra/engine/uses';
  import { HALL_DEFAULT_TARGET, hallKind, type HallInputs } from '@plotra/engine/halls';
  import Slider from '../../components/ui/Slider.svelte';
  import RangeSlider from '../../components/ui/RangeSlider.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import NumberStepper from '../../components/ui/NumberStepper.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Glyph from '../../components/ui/Glyph.svelte';
  import Callout from '../../components/ui/Callout.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import UnitDistributionTable from './UnitDistributionTable.svelte';
  import ParkingDemandCard from './ParkingDemandCard.svelte';
  import { parkingRuleById } from '@plotra/engine/parkingRules';
  import PictoPicker from '../../components/ui/PictoPicker.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import { untrack } from 'svelte';
  import { storage } from '../../lib/stores/ui';
  import { getWorkspace } from '../../lib/workspace/context';
  import { gfaFromFar, targetRange, validateTargets, validateUnitDistribution } from '../../lib/far';
  import { centroid, footprintPolygon, pointInPolygon, polygonArea, transformPoints } from '../../lib/util/geo';
  import { formatNumber, normalizeNumberInput } from '../../lib/util/math';
  import { notify } from '../../lib/stores/ui';
  import { userSettings } from '../../lib/stores/session';
  import { isLawDefault, setbackLawOf } from '../../lib/workspace/setbackLaw';
  import { tooltip } from '../../lib/actions/tooltip';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { Popover } from 'bits-ui';
  import Schwebe from '../../components/ui/Schwebe.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import type { GenerateOnParcelInputs, Roof, ZoneObject } from '../../lib/types';
  import { ROOF_DEFAULTS, defaultRoof } from '../../lib/scene/roofs';
  import { roofOptions } from '../../lib/scene/roofOptions';
  import { siteTargets } from '../../lib/workspace/report';
  import { suitability } from '../../lib/workspace/suitability.svelte';
  import { modePreset } from '../../lib/modes/presets';
  import { DENSITY_IDS, DENSITY_SCENARIOS, MIX_PROPOSAL_IDS, applyDensity, applyMixProposal, matchingDensity, matchingMixProposal, type DensityId, type MixProposalId } from '../../lib/modes/generatorPresets';
  import { t } from '../../lib/i18n/index.svelte';
  import { FACADE_STYLES, MAIN_STYLES } from '../../lib/scene/facadeDesign';
  import { bplan } from '../../lib/workspace/bplan.svelte';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { qk } from '../../lib/query';
  import { evaluationApi, type SetbackAreaJson } from '../../lib/api/endpoints';
  import { hasPlanTargets, planTargets, stanceOf, type PlanStance, type PlanTargets } from '../../lib/workspace/bplanScenario';
  import { roman } from '../../lib/workspace/bplanForm';
  import { currentVariantIndex, formatFar, shapeSummary } from '../../lib/workspace/variantHistory';
  import { resolveTypology, shapeFlags, typologyForFar, typologyReason } from '../../lib/workspace/typologyByDensity';
  import { bestSunVariant, variantSunShares } from '../../lib/workspace/sunImprove';

  let { zone }: { zone: ZoneObject } = $props();
  const ws = getWorkspace();
  /** Bestand auf der Zone (Nutzer 28.11.2026): der Generator baut darum herum – ein Klick reißt ihn ab (rückgängig machbar) */
  const existing = $derived(ws.existingOnZone(zone));
  /** Nebenfunktionen des Generierens (Fassade beim ersten Generieren, letzte Ergebnisse, Gebäude entfernen) eine Ebene tiefer */
  let moreOpen = $state(false);
  /** Fassadenwahl beim ersten Generieren (Auswahl in der Schwebe) */
  const facadeOptions = $derived([
    { value: 'none', label: t('White model') },
    { value: 'site', label: t('Suited to the location') },
    ...FACADE_STYLES.slice(0, MAIN_STYLES).map((st) => ({ value: st.id, label: t(st.label) }))
  ]);

  // Eingaben der Zone (Arbeitsmodi Stufe 3): gespeicherte Ziele der Variante (Server; einmal aus dem alten Browserwert übernommen),
  // sonst – neue Generierung – die Voreinstellung des Arbeitsmodus (lib/modes/generatorPresets.ts)
  function restore(): GenerateOnParcelInputs {
    return ws.generatorInputsFor(zone.id, suitability.data?.profile ?? null).inputs;
  }
  let inputs = $state<GenerateOnParcelInputs>(restore());
  let lastZone = zone.id;
  $effect(() => {
    if (zone.id !== lastZone) {
      lastZone = zone.id;
      inputs = restore();
    }
  });

  // Voreinstellung des Modus (Dok. 61 §5.3): Entwicklung drei Mix-Vorschläge, Städtebau Dichteszenarien; Entwurf wählt die
  // Typologie wie bisher. Alles bleibt danach frei einstellbar.
  const genPreset = $derived(modePreset(ws.project?.effectiveMode).generator);
  const mixPick = $derived(matchingMixProposal(inputs));
  const densityPick = $derived(matchingDensity(inputs));
  const MIX_LABEL = $derived<Record<MixProposalId, string>>({ compact: t('Compact'), balanced: t('Balanced'), family: t('Family') });
  const DENSITY_LABEL = $derived<Record<DensityId, string>>({ low: t('Low'), medium: t('Medium'), high: t('High') });
  function pickMix(id: MixProposalId) {
    inputs = applyMixProposal(inputs, id);
  }
  function pickDensity(id: DensityId) {
    inputs = applyDensity(inputs, id);
  }
  const presetTag = $derived(genPreset === 'yield' && mixPick ? `mix:${mixPick}` : genPreset === 'density' && densityPick ? `density:${densityPick}` : undefined);

  // Dok. 75 Stufe 3: Festsetzungen des maßgeblichen Baugebiets als Vorgabe – einhalten, ein Geschoss mehr, eigene Ziele.
  // Der Schalter setzt nur Ziel-GFZ, Geschosse und Höhe; „frei“ stellt die Ziele von vor der Übernahme wieder her.
  $effect(() => {
    if (ws.projectId) bplan.open(ws.projectId);
  });
  const planZone = $derived(hasPlanTargets(bplan.activeZone) ? bplan.activeZone : null);
  const planCtx = $derived({ area: polygonArea(footprintPolygon(zone.footprint)), floorHeight: Number(inputs.floorHeight) || 3 });
  const pickTargets = (i: GenerateOnParcelInputs): PlanTargets => ({ targetFloorAreaRatio: i.targetFloorAreaRatio, averageNumberOfFloorsMin: i.averageNumberOfFloorsMin, averageNumberOfFloorsMax: i.averageNumberOfFloorsMax, maxHeight: i.maxHeight });
  const planStance = $derived<PlanStance>(planZone ? stanceOf(planZone, pickTargets(inputs), planCtx) : 'free');
  let ownTargets: PlanTargets | null = null;
  function pickStance(st: PlanStance) {
    if (!planZone || st === planStance || ws.readOnly) return;
    if (planStance === 'free') ownTargets = pickTargets(inputs);
    if (st === 'free') {
      if (ownTargets) inputs = { ...inputs, ...ownTargets };
      return;
    }
    inputs = { ...inputs, ...planTargets(planZone, ownTargets ?? pickTargets(inputs), st, planCtx) };
  }
  /**
   * Szenarien als Varianten (Dok. 75 §4.3): „Plan eingehalten“ und „Ein Geschoss mehr“ werden nacheinander generiert und je als
   * Kopie der Variante abgelegt (vorhandener Weg „Variante kopieren“, ein Credit je Kopie). Danach steht die offene Variante
   * wieder so da wie vorher – sie ist das dritte Szenario mit den eigenen Zielen.
   */
  const queryClient = useQueryClient();
  let scenarioStep = $state<PlanStance | null>(null);
  async function scenarioVariants() {
    if (!planZone || scenarioStep || ws.readOnly || ws.computing) return;
    const { targetNia: _nia, targetGfa: _gfa, keepFloors: _keep, ...own } = $state.snapshot(inputs) as GenerateOnParcelInputs & { targetNia?: number; targetGfa?: number; keepFloors?: boolean };
    // erst die Straßenkanten der Zone bestimmen (das ändert die Zone), dann den Stand festhalten, auf den zurückgesetzt wird
    const z = own.setbackRules?.enabled ? await ws.ensureStreetEdges(zone) : zone;
    const before = $state.snapshot(ws.objects) as typeof ws.objects;
    // an der Variante gespeicherte Ziele (Kennzahlen, Abstandsflächen, Projektübersicht lesen sie): nach dem Lauf unverändert
    const saved = $state.snapshot(ws.generatorTargets?.zones?.[zone.id]) as { inputs: GenerateOnParcelInputs; preset?: string } | undefined;
    const names: Record<Exclude<PlanStance, 'free'>, string> = { conform: t('Plan kept'), plus: t('One storey more') };
    let made = 0;
    try {
      for (const st of ['conform', 'plus'] as const) {
        scenarioStep = st;
        const snap = resolveTypology({ ...own, ...planTargets(planZone, pickTargets(own), st, planCtx), plannedParking: parkingMode !== 'courtyard', ...officeDepths(), ...useInput() });
        if (!(await ws.generateOnParcel(z, snap, `bplan:${st}`))) break;
        // die Tiefgarage kommt nach den Gebäuden: abwarten, damit die Kopie sie enthält (höchstens 90 s)
        for (let i = 0; i < 180 && ws.garagePending[zone.id] !== undefined; i++) await new Promise((r) => setTimeout(r, 500));
        const copy = await ws.duplicate();
        if (!copy?._id) break;
        await evaluationApi.rename(copy._id, `${names[st]} · ${planZone.name}`).catch(() => undefined);
        made++;
      }
    } finally {
      // offene Variante zurück auf den Stand von vorher (ein Rückgängig-Schritt bleibt) und auf die eigenen Ziele
      ws.commit(before);
      inputs = own;
      // jede Generierung speichert ihre Ziele an der Variante: die vorherigen wieder eintragen (gab es keine, die eigenen)
      await ws.saveGeneratorTargets(zone.id, saved?.inputs ?? own, saved ? saved.preset : presetTag);
      scenarioStep = null;
      await queryClient.invalidateQueries({ queryKey: qk.evaluations(ws.projectId) });
    }
    if (made === 2) notify.success(t('Two variants created: “Plan kept” and “One storey more”. Compare them in the variant overview.'));
    else if (made === 1) notify.info(t('Only one variant could be created.'));
  }
  const planLine = $derived.by(() => {
    const z = planZone;
    if (!z) return '';
    const h = z.heightRef === 'nhn' ? undefined : [z.eavesM, z.ridgeM, z.heightM].filter((v): v is number => v !== undefined).sort((a, b) => a - b)[0];
    return [z.name, z.grz !== undefined ? `GRZ ${formatNumber(z.grz, 2)}` : '', z.gfz !== undefined ? `GFZ ${formatNumber(z.gfz, 2)}` : '', z.storeys !== undefined ? roman(z.storeys) : '', h !== undefined ? `${formatNumber(h, 1)} m` : ''].filter(Boolean).join(' · ');
  });

  // Dok. 74 Stufe 3: Geschosse sind die Eingabe, GRZ das Ergebnis (kein Umschalter mehr); Fachmaße in den Gruppen
  let showSetbackRule = $state(false);

  const area = $derived(polygonArea(footprintPolygon(zone.footprint)));
  const range = $derived(targetRange(inputs, area));
  const gfa = $derived(gfaFromFar(inputs.targetFloorAreaRatio, area));
  const messages = $derived(validateTargets(inputs, area));
  const errors = $derived(messages.filter((m) => m.level === 'error'));
  const unitError = $derived(validateUnitDistribution(inputs.targetUnitDistribution.targetDistribution));
  const zonePoly = $derived(transformPoints(footprintPolygon(zone.footprint), zone.transformation));
  const hasBuildings = $derived(
    ws.objects.some((o) => o.type === 'building' && pointInPolygon(centroid(transformPoints(footprintPolygon(o.footprint), o.transformation)), zonePoly))
  );
  const busy = $derived(ws.computing === 'generate');
  const locked = $derived(ws.readOnly);
  // Variantenverlauf (Dok. 66 P5): letzte Generierungen dieser Zone, neueste zuerst; Klick setzt sie wieder ein
  const variants = $derived(ws.variantHistory[zone.id] ?? []);
  const currentVariant = $derived(currentVariantIndex(variants, ws.objects));
  const variantTime = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const TYPES: [keyof GenerateOnParcelInputs, string, string][] = [
    ['pointHouseBuildings', 'Point', 'point'],
    ['slabBuildings', 'Slab', 'slab'],
    ['lShapedBuildings', 'L-shaped', 'lshape'],
    ['uShapedBuildings', 'U-shaped', 'ushape'],
    ['oShapedBuildings', 'O-shaped', 'oshape'],
    ['solitaireBuildings', 'Solitaire', 'solitaire']
  ];

  // Typologie nach Dichte (Planimetric „Auto typology FAR“): Automatik wählt die Bauformen aus der Ziel-GFZ; wer eine Bauform
  // antippt, wechselt auf die eigene Auswahl (ausgehend von der automatisch gewählten)
  const autoTypology = $derived(!!inputs.autoTypology);
  const autoFlags = $derived(shapeFlags(typologyForFar(inputs.targetFloorAreaRatio)));
  const shapeOn = (k: keyof GenerateOnParcelInputs) => (autoTypology ? !!(autoFlags as Record<string, boolean>)[k as string] : !!inputs[k]);
  function toggleShape(k: string, on: boolean) {
    if (autoTypology) {
      Object.assign(inputs, autoFlags);
      inputs.autoTypology = false;
    }
    (inputs as any)[k] = on;
  }
  function setAutoTypology(on: boolean) {
    inputs.autoTypology = on;
  }

  // Varianten nach Besonnung (Planimetric „Rearrange for sunlight“): Anteil der Wohnungen ≥ 1,5 h je Generierung, auf Wunsch
  let sunShares = $state.raw<{ key: string; shares: (number | null)[] } | null>(null);
  let sunRanking = $state(false);
  const variantsKey = $derived(variants.map((v) => v.nr).join(','));
  const shares = $derived(sunShares && sunShares.key === variantsKey ? sunShares.shares : null);
  const bestSun = $derived(shares ? bestSunVariant(variants, shares) : -1);
  async function rankBySun() {
    if (sunRanking) return;
    sunRanking = true;
    await new Promise((r) => setTimeout(r, 30));
    try {
      sunShares = { key: variantsKey, shares: variantSunShares(ws.objects, variants, zonePoly, ws.referencePoint) };
    } finally {
      sunRanking = false;
    }
  }

  // BGF = GFZ × Zonenfläche (nur Anzeige; eingegeben wird die GFZ)
  function setFar(v: number) {
    inputs.targetFloorAreaRatio = Math.max(0, +v.toFixed(2));
  }

  // Abstandsregel aus dem Landesrecht des Standorts (Dok. 74 §12): solange die Werte nicht von Hand geändert sind, folgen sie dem Land
  const setbackLaw = $derived(setbackLawOf(inputs.garageLand));
  $effect(() => {
    const law = setbackLaw;
    const sr = inputs.setbackRules;
    if (!sr || locked || !isLawDefault(sr.factor, sr.minDepth)) return;
    if (sr.factor !== law.factor || sr.minDepth !== law.minDepth || sr.depthByGK !== law.depthByGK) {
      const { depthByGK: _old, ...rest } = sr;
      inputs.setbackRules = { ...rest, factor: law.factor, minDepth: law.minDepth, ...(law.depthByGK ? { depthByGK: law.depthByGK } : {}) };
    }
  });

  // Abstandsflächen als eine Wahl: einhalten · an die Nachbargrenze bauen · nicht prüfen
  type SetbackMode = 'keep' | 'boundary' | 'off';
  const setbackMode = $derived<SetbackMode>(!inputs.setbackRules?.enabled ? 'off' : zone.properties.boundaryBuilding ? 'boundary' : 'keep');
  function setSetbackMode(m: SetbackMode) {
    inputs.setbackRules = { ...inputs.setbackRules!, enabled: m !== 'off' };
    const boundary = m === 'boundary';
    if (!!zone.properties.boundaryBuilding !== boundary) ws.update(zone.id, (o) => ({ ...o, properties: { ...o.properties, boundaryBuilding: boundary } }) as typeof o);
  }

  // Höhenbild als eine Wahl statt drei Regler (Höhenakzent, Höhenverlauf, Hochpunkt als Punkthaus); gewählt ist das nächste
  type HeightPick = 'mixed' | 'even' | 'accent' | 'rising' | 'point';
  const HEIGHT_PICKS: Record<HeightPick, { heightAccent: number; heightGradient: number; accentShape: 'section' | 'point' }> = {
    mixed: { heightAccent: 0.3, heightGradient: 0.2, accentShape: 'section' },
    even: { heightAccent: 0, heightGradient: 0, accentShape: 'section' },
    accent: { heightAccent: 0.7, heightGradient: 0, accentShape: 'section' },
    rising: { heightAccent: 0, heightGradient: 0.7, accentShape: 'section' },
    point: { heightAccent: 0.7, heightGradient: 0, accentShape: 'point' }
  };
  const heightPick = $derived.by<HeightPick>(() => {
    if (inputs.accentShape === 'point') return 'point';
    const a = inputs.heightAccent ?? 0.3, g = inputs.heightGradient ?? 0.2;
    let best: HeightPick = 'mixed', d = Infinity;
    for (const [k, v] of Object.entries(HEIGHT_PICKS) as [HeightPick, (typeof HEIGHT_PICKS)[HeightPick]][]) {
      if (k === 'point') continue;
      const dd = (v.heightAccent - a) ** 2 + (v.heightGradient - g) ** 2;
      if (dd < d) { d = dd; best = k; }
    }
    return best;
  });
  function setHeightPick(p: HeightPick) {
    Object.assign(inputs, HEIGHT_PICKS[p]);
  }
  // Umgebung und Durchgänge als Mehrfachwahl
  const context = $derived([inputs.alignToContext !== false ? 'lines' : '', inputs.contextHeights !== false ? 'heights' : '', inputs.openings !== false ? 'openings' : '', inputs.protectTrees !== false ? 'trees' : ''].filter(Boolean));
  function toggleContext(k: string, on: boolean) {
    if (k === 'lines') inputs.alignToContext = on;
    else if (k === 'heights') inputs.contextHeights = on;
    else if (k === 'openings') inputs.openings = on ? undefined : false;
    else if (k === 'trees') inputs.protectTrees = on ? undefined : false;
  }
  const HEIGHT_LABEL = $derived<Record<HeightPick, string>>({ mixed: t('Varied'), even: t('even'), accent: t('Accent'), rising: t('rising'), point: t('Point house') });
  /** Beschriftung ohne „[m]“: die Einheit steht im Panel als Suffix am Feld, Klammern nur in Tabellenköpfen */
  const lbl = (key: string) => t(key).replace(/\s*\[[^\]]*\]\s*$/, '');

  // Rückmeldung unter „Generieren“ aus allen vorhandenen Prüfungen: GRZ der Zone gegen den Zielbereich
  // (gleiche Rechnung wie Auswerten › Kennzahlen) und Abstandsflächen
  const scrIssue = $derived.by(() => {
    if (!hasBuildings) return '';
    const z = ws.stats.statisticsZones.find((s) => s.zoneId === zone.id);
    const v = z?.ratios.siteCoverageRatio;
    const tg = siteTargets(ws.objects, ws.savedZoneInputs, zone.id);
    if (v === undefined || !tg) return '';
    const f = (x: number) => formatNumber(x, 2);
    if (v > tg.scrMax + 1e-9) return t('{label} {d} above the maximum {m}', { label: t('SCR'), d: f(v - tg.scrMax), m: f(tg.scrMax) });
    if (v < tg.scrMin - 1e-9) return t('{label} {d} below the minimum {m}', { label: t('SCR'), d: f(tg.scrMin - v), m: f(tg.scrMin) });
    return '';
  });


  // parking mode → parkingSolution (+ planned parking); the courtyard rule stays selectable
  type ParkingMode = 'garage' | 'surface' | 'both' | 'courtyard';
  const parkingMode = $derived<ParkingMode>(
    inputs.plannedParking === false || inputs.parkingSolution.includes('underCourtyardParking')
      ? 'courtyard'
      : inputs.parkingSolution.includes('groundParking') && inputs.parkingSolution.includes('undergroundParking')
        ? 'both'
        : inputs.parkingSolution.includes('groundParking')
          ? 'surface'
          : 'garage'
  );
  function setParkingMode(m: ParkingMode) {
    inputs.plannedParking = m !== 'courtyard';
    inputs.parkingSolution =
      m === 'courtyard' ? ['underCourtyardParking', 'undergroundParking'] : m === 'both' ? ['groundParking', 'undergroundParking'] : m === 'surface' ? ['groundParking'] : ['undergroundParking'];
  }
  /** Typologie-Tiefen und Punkthausgröße aus den Projektvorgaben des Kontos (Dok. 74 §12) – gelten für jede Generierung */
  function officeDepths(): Partial<GenerateOnParcelInputs> {
    const b = ($userSettings.projectDefaults?.blockPlanConfig ?? {}) as Record<string, unknown>;
    const n = (k: string) => (typeof b[k] === 'number' && Number.isFinite(b[k]) ? (b[k] as number) : undefined);
    const out: Partial<GenerateOnParcelInputs> = {};
    for (const k of ['slabDepth', 'lDepth', 'uDepth', 'oDepth'] as const) if (n(k) !== undefined) (out as any)[k] = n(k);
    const ph = n('pointHouseSize');
    if (ph === 16 || ph === 17 || ph === 18) (out as any).pointHouseVariant = `pointHouse${ph}m`;
    return out;
  }

  async function generate() {
    // Abstandsflächen may reach the street middle: classify the zone edges from the cadastral parcels first
    const z = inputs.setbackRules?.enabled ? await ws.ensureStreetEdges(zone) : zone;
    // the parking mode shown decides (saved inputs from before planned parking have no flag)
    // Raumprogramm-Ziele (NUF/BGF, Geschosse halten) stammen aus „Volumen vorschlagen“ im Programm-Schritt und bleiben in den
    // gespeicherten Zielen der Zone stehen; hier gelten GFZ und Bauformen des Panels (Nutzer 18.12.2026: GFZ 3,9 eingestellt,
    // 3.300 m² BGF erhalten – das alte NUF-Ziel von 2.448 m² regelte die GFZ herunter)
    const { targetNia: _nia, targetGfa: _gfa, keepFloors: _keep, ...own } = $state.snapshot(inputs) as GenerateOnParcelInputs & { targetNia?: number; targetGfa?: number; keepFloors?: boolean };
    const snap = resolveTypology({ ...(own as GenerateOnParcelInputs), plannedParking: parkingMode !== 'courtyard', ...officeDepths(), ...useInput() });
    await ws.generateOnParcel(z, snap, presetTag);
  }
  // ---------------- Hauptnutzung der Variante (Dok. 121 §5) ----------------
  const scenarioUse = $derived(ws.scenarioUse ?? null);
  /** Wohnen (oder eine eigene Nutzung ohne Profil): Wohnungsmix wie bisher; sonst Kennzahlen der Nutzung */
  const residential = $derived(!scenarioUse || scenarioUse === 'apartments' || !useOf(scenarioUse));
  // nach Reifegrad gruppiert (Dok. 132 §7): mit Grundriss, Grundriss in Arbeit, nur Kubatur
  const useOptions = $derived(groupedUseOptions(ws.buildingFunctions.filter((f) => f.catalog || f.id === 'apartments'), { filter: (id) => id !== 'commercial' }));
  /** Generator-Eingabe `use`: nur bei einer anderen Nutzung als Wohnen */
  // ausdrücklich undefined statt weglassen: gespeicherte Eingaben eines früheren Laufs (z. B. use 'hotel', useMix mit Büro) würden
  // sonst bleiben – Wohnen ohne zweite Nutzung erzeugte dann weiter Bürohäuser (16.12.2026)
  const useInput = (): { use?: string; useMix?: { use: string; share: number }[]; useLayout?: 'ensemble' | 'podium' | 'mixed'; podiumUse?: string } => {
    const main = scenarioUse && scenarioUse !== 'apartments' ? scenarioUse : undefined;
    // Sockel (Dok. 132 §5): Hauptnutzung oben, die zweite Nutzung im EG aller Häuser – kein Mix in der Engine
    if (programAdds.length && programLayout === 'podium') return { use: main, useMix: undefined, useLayout: 'podium', podiumUse: programAdds[0]!.use };
    return {
      use: main,
      // Nutzungsprogramm (Dok. 125 Stufe 4, Dok. 132 §5): weitere Nutzungen mit Anteil an der BGF; Anordnung Ensemble (je Nutzung eigene
      // Gebäude) oder im Haus gemischt (je Abschnitt)
      useMix: programAdds.length ? [{ use: scenarioUse ?? 'apartments', share: mainShare }, ...programAdds] : undefined,
      useLayout: programAdds.length ? programLayout : undefined,
      podiumUse: undefined,
    };
  };
  /** weitere Nutzungen: keine Hallen (eigener Generator), nicht die Hauptnutzung */
  const HALL_USES = new Set(['datacenter', 'logistics', 'production', 'retail']);
  const addOptions = $derived(groupedUseOptions(ws.buildingFunctions.filter((f) => f.catalog || f.id === 'apartments'), { filter: (id) => !HALL_USES.has(id) && (id === 'apartments' || !!useOf(id)) }));
  /** Programm: neue Liste `mixUses`, sonst die alte zweite Nutzung (gespeicherte Eingaben) */
  const programAdds = $derived.by((): { use: string; share: number }[] => {
    if (HALL_USES.has(scenarioUse ?? '')) return [];
    const main = scenarioUse ?? 'apartments';
    const raw = inputs.mixUses ?? (inputs.mixUse ? [{ use: inputs.mixUse, share: inputs.mixShare ?? 40 }] : []);
    const seen = new Set<string>([main]);
    return raw.filter((m) => m.use && !HALL_USES.has(m.use) && !seen.has(m.use) && (seen.add(m.use), true)).slice(0, 3).map((m) => ({ use: m.use, share: Math.min(90, Math.max(5, Math.round(m.share))) }));
  });
  /** Anteil der Hauptnutzung: der Rest, mindestens 10 % */
  const mainShare = $derived(Math.max(10, 100 - programAdds.reduce((a, m) => a + m.share, 0)));
  /** gespeicherte Szenarien mit zweiter Nutzung, aber ohne Anordnung, rechnen wie bisher gemischt (Dok. 132 §5) */
  const programLayout = $derived.by((): 'ensemble' | 'podium' | 'mixed' => {
    const l = inputs.useLayout ?? (inputs.mixUse && !inputs.mixUses ? 'mixed' : 'ensemble');
    return l === 'podium' && programAdds.length !== 1 ? 'ensemble' : l;
  });
  function setProgram(list: { use: string; share: number }[]) {
    inputs.mixUses = list;
    inputs.mixUse = undefined;
    inputs.mixShare = undefined;
    if (!inputs.useLayout) inputs.useLayout = 'ensemble';
  }
  function addProgramUse() {
    const main = scenarioUse ?? 'apartments';
    const cand = (main === 'apartments' ? ['office', 'hotel', 'civic', 'gastro'] : ['apartments', 'office', 'hotel', 'civic']).find((u) => u !== main && !programAdds.some((m) => m.use === u));
    if (!cand) return;
    const share = Math.max(5, Math.min(40, mainShare - 10));
    setProgram([...programAdds, { use: cand, share }]);
  }
  function setProgramUse(i: number, v: string | null) {
    if (!v || v.startsWith('__')) return;
    setProgram(programAdds.map((m, k) => (k === i ? { ...m, use: v } : m)));
  }
  function setProgramShare(i: number, v: number) {
    const others = programAdds.reduce((a, m, k) => a + (k === i ? 0 : m.share), 0);
    setProgram(programAdds.map((m, k) => (k === i ? { ...m, share: Math.max(5, Math.min(90 - others, v)) } : m)));
  }
  function removeProgramUse(i: number) {
    setProgram(programAdds.filter((_, k) => k !== i));
  }
  function pickUse(v: string | null) {
    if (!v || v === scenarioUse) return;
    void ws.setScenarioUse(v);
    // Geschosshöhen der Nutzung als Vorgabe (änderbar unter „Gebäude“)
    const p = useOf(v);
    if (p && !locked) {
      inputs.floorHeight = p.floorHeight.regular;
      inputs.firstFloorHeight = p.floorHeight.ground;
    }
  }
  // ---------------- Hallen-Nutzungen (Dok. 121 N7): Leitgröße statt GFZ und Bauformen ----------------
  const hallUse = $derived(scenarioUse === 'datacenter' || scenarioUse === 'logistics' || scenarioUse === 'production' || scenarioUse === 'retail');
  const hk = $derived(hallKind(scenarioUse ?? undefined, inputs.hall));
  const hallTarget = $derived(hk ? (inputs.hall?.target ?? HALL_DEFAULT_TARGET[hk]) : 0);
  function setHall(patch: Partial<HallInputs>) {
    inputs.hall = { ...(inputs.hall ?? {}), ...patch };
  }
  /** Leitgrößen der Nutzung aus der Ziel-BGF (Richtwerte des Profils) */
  const leadLines = $derived.by(() => {
    const p = scenarioUse ? useOf(scenarioUse) : null;
    if (!p || !p.leads.length) return [];
    const v = leadMetrics(p.id, gfa * p.niaToGfa, gfa, 1);
    return p.leads.filter((l) => v[l.id] !== undefined).map((l) => ({ label: t(l.label), value: `${formatNumber(v[l.id]!, l.decimals)}${l.unit === 'M2' ? ' m²' : l.unit === 'MW' ? ' MW' : ''}` }));
  });

  function clearZone() {
    const keep = ws.objects.filter((o) => {
      if (!(['building', 'parking', 'tree'].includes(o.type) || (o.type === 'road' && o.properties.generated)) || o.properties.isLocked || (o.type === 'tree' && o.properties.planted) || (o.type === 'parking' && o.properties.drawn)) return true;
      const c = 'footprint' in o && o.footprint ? centroid(transformPoints(footprintPolygon(o.footprint), o.transformation)) : o.transformation.position;
      return !pointInPolygon(c, zonePoly);
    });
    const n = ws.objects.filter((o) => o.type === 'building' && !keep.includes(o)).length;
    ws.commit(keep);
    // Rückmeldung, weil der Textknopf ohne Rückfrage löscht; Rückgängig bleibt über die Kopfzeile bzw. Ctrl/⌘ + Z
    notify.info(t('{n} buildings removed. Undo with Ctrl/⌘ + Z.', { n }), t('Zone cleared'));
  }
  // Abreißen mit Rückfrage: blendet alle Bestandsgebäude der Zone aus (rückgängig machbar)
  let demolishOpen = $state(false);
  function demolish() {
    demolishOpen = false;
    ws.contextBuildings.setHiddenMany(existing.map((e) => e.id), true);
  }
  // Fußleiste: eine Statuszeile fasst die Prüfungen zusammen, die Liste klappt über der Fußleiste auf
  let issuesOpen = $state(false);
  // 02.12.2026: jeder Eintrag hat ein Ziel – „Zeigen“ blendet die Abstandsflächen ein und schwenkt zur ersten verletzten,
  // „Zur Regel“ öffnet den Reiter mit der Einstellung
  type Issue = { text: string; bad: boolean; act?: { label: string; run: () => void } };
  function toRule(tab: GzTab, id?: string) {
    issuesOpen = false;
    setGzTab(tab);
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }
  function showSetbackArea(pick: (a: SetbackAreaJson) => boolean) {
    ws.setShowSetbacks(true);
    const a = ws.setbacks?.areas.find(pick);
    if (a?.polygon.length) ws.view?.focusPoint(centroid(a.polygon));
  }
  const issues = $derived.by(() => {
    const out: Issue[] = [];
    if (!hasBuildings) return out;
    if (scrIssue) out.push({ text: scrIssue, bad: true, act: { label: t('Go to rule'), run: () => toRule('goal') } });
    if (ws.setbacks?.violations) out.push({ text: t('Setback areas: {n} wall(s) violate', { n: ws.setbacks.violations }), bad: true, act: { label: t('Show in scene'), run: () => showSetbackArea((a) => !a.ok) } });
    // Stellplätze (02.12.2026): Bedarf > 0, aber keiner angelegt – vorher sagte das nur der Assistent. Bedarf aus den
    // Parkplätzen der Generierung, ohne Parkplatz aus Wohnungen × Schlüssel der Zone (aufgerundet)
    const q = ws.stats.statisticsZones.find((s) => s.zoneId === zone.id)?.quantities;
    const need = q?.requiredParkingSpots ?? Math.ceil((q?.numberOfUnits ?? 0) * (Number(inputs.targetParkingRatio) || 0) - 1e-9);
    if (q && need > 0 && Math.round(q.numberOfParkingSpots) === 0)
      out.push({ text: t('Parking spaces: {have} of {need}', { have: 0, need }), bad: true, act: { label: t('Go to rule'), run: () => toRule('rules', 'gz-parking') } });
    if (ws.setbacks?.notes) out.push({ text: t('Note: {n} area(s) reach past the street middle', { n: ws.setbacks.notes }), bad: false, act: { label: t('Show in scene'), run: () => showSetbackArea((a) => !!a.notes?.length) } });
    return out;
  });
  const problemCount = $derived(issues.filter((i) => i.bad).length);
  const statusText = $derived(
    problemCount ? (problemCount === 1 ? t('1 problem') : t('{n} problems', { n: problemCount })) : ws.setbacksLoading && !ws.setbacks ? t('Checking…') : ws.setbacks ? t('Setback areas kept') : ''
  );
  $effect(() => {
    if (!issues.length) issuesOpen = false;
  });
  const parkingLabel = $derived({ garage: t('Underground garage'), surface: t('Surface parking'), both: t('Surface + underground garage'), courtyard: t('Under courtyard') }[parkingMode]);
  const setbackSummary = $derived(setbackMode === 'off' ? t('Off') : `${setbackMode === 'boundary' ? t('On the boundary') + ' · ' : ''}${formatNumber(inputs.setbackRules!.factor, 2)} H · ${t('min.')} ${formatNumber(inputs.setbackRules!.minDepth, 1)} m`);
  const mixSummary = $derived(unitError ? t('Check') : (mixPick ? MIX_LABEL[mixPick] + ' · ' : '') + `${inputs.targetUnitDistribution.targetDistribution.filter((d) => d.percentage > 0).length} ${t('types')}`);
  // angezeigte Bezeichnung der Symbolwahlen: Option unter Zeiger/Fokus, sonst die gewählte (aus PictoPicker)
  let shapeName = $state<string | undefined>();
  let roofName = $state<string | undefined>();
  // Erschließung (Nutzer 27.11.2026): automatisch, Spänner (Laubengang aus), Laubengang, Mittelflur
  type AccessPick = 'auto' | 'sp' | 'lg' | 'mg';
  const accessPick = $derived<AccessPick>(inputs.mittelgang ? 'mg' : inputs.laubengang === true ? 'lg' : inputs.laubengang === false ? 'sp' : 'auto');
  const ACCESS_LABEL: Record<AccessPick, string> = $derived({ auto: t('Automatic'), sp: t('Stair access'), lg: t('Laubengang'), mg: t('Mittelgang') });
  function setAccess(v: AccessPick) {
    inputs.laubengang = v === 'lg' ? true : v === 'sp' || v === 'mg' ? false : undefined;
    inputs.mittelgang = v === 'mg' ? true : undefined;
  }
  // Reiter des Generators (gemerkt je Gerät)
  type GzTab = 'goal' | 'rules' | 'form';
  let gzTab = $state<GzTab>(untrack(() => storage.get<GzTab>('gzTab', 'goal')));
  function setGzTab(v: GzTab) {
    gzTab = v;
    storage.set('gzTab', v);
  }
</script>

<div class="gz">
  {#if existing.length && !locked}
    <!-- Bestand auf der Zone: ruhige Zeile oben, Aktion rechts; Abreißen erst nach Rückfrage -->
    <div class="existing" role="status">
      <Icon name="building" size={14} />
      <!-- eine kurze Zeile, der Satz zum Generator als Tooltip (Panel-Inhalt 17.12.2026) -->
      <span
        class="existing-text"
        use:tooltip={{
          text: t('Existing buildings'),
          description:
            existing.length === 1
              ? t('An existing building ({height} m) stands on this zone – the generator builds around it.', { height: formatNumber(existing[0].height, 1) })
              : t('{n} existing buildings stand on this zone – the generator builds around them.', { n: existing.length })
        }}
      >
        {existing.length === 1 ? t('Existing building · {height} m', { height: formatNumber(existing[0].height, 1) }) : t('{n} existing buildings', { n: existing.length })}
      </span>
      <Button size="small" variant="secondary" icon="trash" onclick={() => (demolishOpen = true)}>{t('Demolish')}</Button>
    </div>
    <Modal bind:open={demolishOpen} title={t('Demolish existing buildings?')} width="26rem">
      <p class="modal-p">
        {existing.length === 1
          ? t('The existing building on this zone is hidden and no longer considered by the generator. Undo with Ctrl/⌘ + Z.')
          : t('The {n} existing buildings on this zone are hidden and no longer considered by the generator. Undo with Ctrl/⌘ + Z.', { n: existing.length })}
      </p>
      {#snippet footer()}
        <Button onclick={() => (demolishOpen = false)}>{t('Cancel')}</Button>
        <Button variant="danger" icon="trash" onclick={demolish}>{t('Demolish')}</Button>
      {/snippet}
    </Modal>
  {/if}
  <!-- Nutzer 27.11.2026: drei Reiter statt einer langen Liste – Ziel (Formen, GFZ, Geschosse, Wohnungsmix), Regeln (Abstandsflächen,
       Stellplätze), Gestalt (Städtebau, Gebäude); „Generieren“ bleibt unten fest -->
  <div class="gz-tabs">
    <SegmentedControl label={t('Generator settings')} stretch value={gzTab} onchange={(v) => setGzTab(v as GzTab)} options={[{ value: 'goal', label: t('Target') }, { value: 'rules', label: t('Rules') }, { value: 'form', label: t('Form') }]} />
  </div>
  {#if gzTab === 'goal'}
  <!-- 0 · Nutzung der Variante (Dok. 121 §5): einmal gefragt, danach Umschalter; Wohnen bleibt die Vorgabe -->
  <div class="group use">
    <span class="hk-group-title">{scenarioUse ? t('Use') : t('What should be built?')}</span>
    <Select size="small" stretch ariaLabel={t('Use')} value={scenarioUse} placeholder={t('Residential (default)')} options={useOptions} onchange={(v) => pickUse(v)} disabled={locked} />
    {#if !hallUse}
      <!-- Nutzungsprogramm (Dok. 132 §5): weitere Nutzungen mit Anteil an der BGF und ihre Anordnung -->
      {#if programAdds.length}
        <span class="hk-group-title" use:tooltip={{ text: t('Use programme'), description: t('Further uses as a share of the GFA. Ensemble: each use in its own buildings with its own depth – offices and hotels towards the street, housing towards the courtyard. Podium: the second use on the ground floor of all buildings. Mixed: uses change between building sections.') }}>{t('Use programme')}<span class="muted prog-main">· {t('{use} {p} %', { use: t(ws.buildingFunctions.find((f) => f.id === (scenarioUse ?? 'apartments'))?.name ?? 'Residential'), p: mainShare })}</span></span>
        {#each programAdds as m, i (i)}
          <div class="prog-row">
            <Select size="small" stretch ariaLabel={t('Further use')} value={m.use} options={addOptions.filter((o) => o.gruppe || (o.value !== (scenarioUse ?? 'apartments') && (o.value === m.use || !programAdds.some((x) => x.use === o.value))))} onchange={(v) => setProgramUse(i, v)} disabled={locked} />
            <IconButton icon="x" size="small" label={t('Remove use')} onclick={() => removeProgramUse(i)} disabled={locked} />
          </div>
          <Slider label={t('Share of GFA')} unit="%" value={m.share} min={5} max={90} step={5} decimals={0} disabled={locked} onchange={(v) => setProgramShare(i, v)} />
        {/each}
        <SegmentedControl
          label={t('Arrangement')}
          stretch
          value={programLayout}
          onchange={(v) => (inputs.useLayout = v as 'ensemble' | 'podium' | 'mixed')}
          options={[
            { value: 'ensemble', label: t('Ensemble') },
            ...(programAdds.length === 1 ? [{ value: 'podium', label: t('Podium') }] : []),
            { value: 'mixed', label: t('Mixed') }
          ]}
        />
      {/if}
      {#if programAdds.length < 3}
        <Button variant="ghost" size="small" icon="plus" onclick={addProgramUse} disabled={locked}>{t('Add use')}</Button>
      {/if}
    {/if}
  </div>
  {#if genPreset === 'yield' && residential}
    <!-- 0 · Entwicklung: drei Mix-Vorschläge (höchste Ausnutzung im zulässigen Rahmen; Vorauswahl nach dem Eignungsprofil) -->
    <div class="group preset" data-preset="yield">
      <span class="hk-group-title" use:tooltip={{ text: t('Mix proposals'), description: t('Highest yield within the limits: setback areas kept, below the high-rise limit. Pick one of three unit mixes; everything stays adjustable below.') }}>{t('Mix proposals')}</span>
      <SegmentedControl label={t('Mix proposals')} stretch value={(mixPick ?? '') as MixProposalId} onchange={(v) => pickMix(v)} options={MIX_PROPOSAL_IDS.map((id) => ({ value: id, label: MIX_LABEL[id] }))} />
    </div>
  {:else if genPreset === 'density'}
    <!-- 0 · Städtebau: Dichteszenarien, Baukörper als Volumen (Grundrisse nur auf Wunsch) -->
    <div class="group preset" data-preset="density">
      <span class="hk-group-title" use:tooltip={{ text: t('Density scenario'), description: t('Sets FAR, average storeys and coverage. The result is building volumes; detailed floor plans are only calculated on request.') }}>{t('Density scenario')}</span>
      <SegmentedControl label={t('Density scenario')} stretch value={(densityPick ?? '') as DensityId} onchange={(v) => pickDensity(v)} options={DENSITY_IDS.map((id) => ({ value: id, label: `${DENSITY_LABEL[id]} · ${formatNumber(DENSITY_SCENARIOS[id].far, 1)}` }))} />
    </div>
  {/if}
  {#if hallUse}
  <!-- Hallen-Nutzungen (Dok. 121 N7): Halle, Hof, Aggregate und Parkplatz nach einer Leitgröße -->
  <div class="group target hall">
    <span class="hk-group-title">{t('Target')}</span>
    {#if scenarioUse === 'retail'}
      <SegmentedControl label={t('Retail form')} stretch value={inputs.hall?.retailForm ?? 'store'} onchange={(v) => setHall({ retailForm: v as 'store' | 'row' })} options={[{ value: 'store', label: t('Retail store with parking') }, { value: 'row', label: t('Shop row') }]} />
    {/if}
    {#if hk === 'datacenter'}
      <div class="metric"><span class="metric-lbl">{t('IT power (MW)')}</span><NumberStepper size="sm" label={t('IT power (MW)')} value={hallTarget} min={1} max={300} step={1} disabled={locked} onchange={(v) => setHall({ target: v })} /></div>
      <div class="metric"><span class="metric-lbl">{t('kW per rack')}</span><NumberStepper size="sm" label={t('kW per rack')} value={inputs.hall?.kwPerRack ?? 15} min={5} max={150} step={5} disabled={locked} onchange={(v) => setHall({ kwPerRack: v })} /></div>
      <div class="metric"><span class="metric-lbl">{t('Storeys')}</span><NumberStepper size="sm" label={t('Storeys')} value={inputs.hall?.floors ?? 2} min={1} max={4} step={1} disabled={locked} onchange={(v) => setHall({ floors: v })} /></div>
      <p class="hint">{t('Hall with 6 m storeys, delivery yard towards the street, emergency generators (N+1) behind the hall. More storeys if the plot is too small.')}</p>
    {:else if hk === 'logistics' || hk === 'production'}
      <div class="metric"><span class="metric-lbl">{t('Hall area (m²)')}</span><NumberStepper size="sm" label={t('Hall area (m²)')} value={hallTarget} min={0} max={200000} step={1000} disabled={locked} onchange={(v) => setHall({ target: v })} /></div>
      {#if hk === 'logistics'}
        <SegmentedControl label={t('Dock doors')} stretch value={inputs.hall?.docking ?? 'one'} onchange={(v) => setHall({ docking: v as 'one' | 'cross' })} options={[{ value: 'one', label: t('One side') }, { value: 'cross', label: t('Cross-dock') }]} />
      {/if}
      <div class="metric"><span class="metric-lbl">{t('Yard depth (m)')}</span><NumberStepper size="sm" label={t('Yard depth (m)')} value={inputs.hall?.yardDepth ?? (hk === 'production' ? 25 : 35)} min={hk === 'production' ? 20 : 30} max={50} step={5} disabled={locked} onchange={(v) => setHall({ yardDepth: v })} /></div>
      <p class="hint">{hallTarget > 0 ? t('Hall on a 24 m grid, truck yard in front of the doors towards the street, car park beside or behind.') : t('0 = as large as the plot allows. Hall on a 24 m grid, truck yard in front of the doors towards the street.')}</p>
    {:else if hk === 'retail'}
      <div class="metric"><span class="metric-lbl">{t('Sales area (m²)')}</span><NumberStepper size="sm" label={t('Sales area (m²)')} value={hallTarget} min={300} max={10000} step={100} disabled={locked} onchange={(v) => setHall({ target: v })} /></div>
      <p class="hint">{t('Single-storey store, parking in front towards the street, delivery lane at the side.')}</p>
    {/if}
  </div>
  {/if}
  {#if !hk}
  <!-- 1 · Bauformen (Dok. 74 Stufe 3: ohne Zahnrad; Tiefen und Punkthaus in der Gruppe „Gebäude“) -->
  <div class="group">
    <div class="shape-head">
      <span class="hk-group-title">{t('Building shapes')}</span>
      <!-- Typologie nach Dichte: Bauformen aus der Ziel-GFZ; eine eigene Auswahl schaltet die Automatik ab -->
      <span class="auto-typ" use:tooltip={{ text: t('Typology by density'), description: t('Chooses the building shapes from the target FAR: up to 0.8 point houses and villas, up to 1.6 rows and L-shapes, up to 2.8 perimeter blocks, above that perimeter blocks with high points. Picking a shape yourself switches to manual.') }}>
        <Toggle checked={autoTypology} label={t('Typology by density')} disabled={locked} onchange={setAutoTypology} />
      </span>
    </div>
    <PictoPicker
      label={t('Typologies')}
      columns={3}
      values={TYPES.filter(([k]) => shapeOn(k)).map(([k]) => k as string)}
      bind:shown={shapeName}
      options={TYPES.map(([k, l, ic]) => ({ value: k as string, icon: ic, label: t(l) }))}
      disabled={locked}
      ontoggle={toggleShape}
    />
    <!-- gewählte Bauformen stehen schon markiert in den Kacheln: keine Wiederholung als Text (Nutzer 30.11.) -->
    {#if shapeName || autoTypology || !TYPES.some(([k]) => !!inputs[k])}
      <p class="hint">{shapeName ? shapeName : autoTypology ? typologyReason(inputs.targetFloorAreaRatio, t) : t('None selected: each click shows the next solution – urban ensembles and a single typology.')}</p>
    {/if}
  </div>

  <!-- 2 · Ziel: GFZ eingeben, BGF als Ergebnis; Geschosse als ein Bereich (GRZ ist Ergebnis) -->
  <div class="group target">
    <span class="hk-group-title">{t('Target')}</span>
    {#if planZone}
      <!-- Festsetzungen als Vorgabe (Dok. 75 §4.2): setzt Ziel-GFZ, Geschosse und Höhe; Abstandsflächen und Stellplätze bleiben, wie sie sind -->
      <SegmentedControl
        label={t('Zoning plan')}
        stretch
        value={planStance}
        onchange={(v) => pickStance(v as PlanStance)}
        options={[
          { value: 'conform', label: t('Keep to plan') },
          { value: 'plus', label: t('One more storey') },
          { value: 'free', label: t('Own targets') }
        ]}
      />
      <p class="hint">{planLine}{#if planStance === 'plus'}{' · '}{t('deviation: exemption needed')}{:else if planStance === 'free'}{' · '}{t('deviations are shown in the statistics')}{/if}</p>
      {#if !locked}
        <div class="scen">
          <span use:tooltip={{ text: t('Create as variants'), description: t('Two copies of this variant, 1 credit each.'), disabled: !!scenarioStep }}>
            <Button size="small" variant="ghost" icon="scenarios" loading={!!scenarioStep} disabled={!!scenarioStep || busy} onclick={scenarioVariants}>{t('Create as variants')}</Button>
          </span>
          {#if scenarioStep}<span class="hint">{scenarioStep === 'conform' ? t('Generating “Plan kept” …') : t('Generating “One storey more” …')}</span>{/if}
        </div>
      {/if}
    {/if}
    <div class="far">
      <label class="far-lbl" for="far-in">{t('FAR')}</label>
      <input id="far-in" class="far-num" inputmode="decimal" value={formatNumber(inputs.targetFloorAreaRatio, 1)} onchange={(e) => setFar(Number(normalizeNumberInput((e.currentTarget as HTMLInputElement).value)))} disabled={locked} />
      <span class="ro-note">≈ {formatNumber(gfa, 0)} {t('m² GFA')}</span>
    </div>
    <Slider value={inputs.targetFloorAreaRatio} min={0.1} max={8} step={0.1} showInput={false} oninput={setFar} disabled={locked} />
    <div class="metric">
      <span class="metric-lbl">{t('Avg. floors')}</span>
      <span class="ro-note">{formatNumber(inputs.averageNumberOfFloorsMin, 0)}–{formatNumber(inputs.averageNumberOfFloorsMax, 0)} · {t('Ø {a}–{b} m', { a: formatNumber(range.avgFloorHeightBot, 0), b: formatNumber(range.avgFloorHeightTop, 0) })}</span>
    </div>
    <RangeSlider label={t('Avg. floors')} min={1} max={20} bind:low={inputs.averageNumberOfFloorsMin} bind:high={inputs.averageNumberOfFloorsMax} />
    {#each messages as m, i (i)}
      <Callout level={m.level}>{m.text}</Callout>
    {/each}
  </div>
  {/if}

  {/if}

  <!-- 3 · Fünf Regelgruppen: Piktogramm und Kurzfassung im Kopf, geöffnet Bildsymbole statt Textzeilen -->
  <div class="rules">
    {#if gzTab === 'goal'}
    {#if hk}
    <!-- Hallen: Leitgröße steht oben, die Kennzahlen kommen mit dem Ergebnis -->
    {:else if !residential}
    <Disclosure defaultOpen id="gz-lead" icon="units" title={t('Key figures of the use')} summary={leadLines.map((l) => `${l.value} ${l.label}`).join(' · ')}>
      {#each leadLines as l (l.label)}
        <div class="metric"><span class="metric-lbl">{l.label}</span><span class="ro-note">≈ {l.value}</span></div>
      {/each}
      {#if scenarioUse && maturityOf(scenarioUse) === 'massing'}
      <p class="hint">{t('Estimated from the target GFA with typical values of the use. Floor plans for this use follow in a later stage; the buildings are planned as volumes.')}</p>
      {:else}
      <p class="hint">{t('Estimated from the target GFA with typical values of the use; the floor plans give the exact numbers.')}</p>
      {/if}
    </Disclosure>
    {:else}
    <Disclosure defaultOpen id="gz-units" icon="units" title={t('Unit mix')} summary={mixSummary} tone={unitError ? 'warn' : 'default'}>
      <UnitDistributionTable
        spans={ws.unitAreaSpans}
        target={inputs.targetUnitDistribution.targetDistribution}
        onchange={(d) => {
          inputs.targetUnitDistribution = { targetDistribution: d };
          // ein Ziel-Mix für Generator, Gebäude und Kennzahlen (Dok. 74 §6.3)
          if (!locked && hasBuildings && !validateUnitDistribution(d)) ws.setMixTarget(d);
        }}
      />
    </Disclosure>
    {/if}
    {:else if gzTab === 'rules'}

    <Disclosure defaultOpen id="gz-parking" icon="parking" title={t('Parking')} summary={`${parkingLabel} · ${formatNumber(inputs.targetParkingRatio, 2)} / ${t('unit')}`}>
      <PictoPicker
        label={t('Parking solution')}
        columns={2}
        value={parkingMode}
        options={[
          { value: 'garage', icon: 'park-garage', label: t('Underground garage') },
          { value: 'surface', icon: 'park-surface', label: t('Surface parking') },
          { value: 'both', icon: 'park-both', label: t('Surface + underground garage') },
          { value: 'courtyard', icon: 'park-courtyard', label: t('Under courtyard'), hint: t('A maximum of 1 will be used per parcel') }
        ]}
        disabled={locked}
        onchange={(v) => setParkingMode(v as ParkingMode)}
      />
      <ParkingDemandCard bind:inputs {locked} />
      {#if !inputs.parkingDemand}
        <Slider label={t('Parking ratio')} unit={t('spots/unit')} value={inputs.targetParkingRatio} min={0} max={2} step={0.05} decimals={2} onchange={(v) => (inputs.targetParkingRatio = v)} />
      {/if}
      {#if parkingMode === 'garage' || parkingMode === 'both'}
        <div class="metric">
          <span class="mini-lbl" use:tooltip={{ text: t('Max. basement levels'), description: t('The underground garage gets as many levels as the demand needs, at most this many; a shortfall is reported.') }}>{t('Max. basement levels')}</span>
          <NumberStepper value={inputs.maxUndergroundLevels ?? 2} onchange={(v) => (inputs.maxUndergroundLevels = v)} min={1} max={6} size="sm" label={t('Max. basement levels')} />
        </div>
      {/if}
    </Disclosure>

    <Disclosure defaultOpen id="gz-setbacks" icon="setback" title={t('Setback areas')} summary={setbackSummary}>
      <PictoPicker
        label={t('Setback areas')}
        columns={3}
        value={setbackMode}
        options={[
          { value: 'keep', icon: 'setback', label: t('Keep'), hint: t("Keeps the setback area of every wall (factor × wall height, at least the minimum) on the plot or up to the street middle, free of other areas and of the neighbours' areas. Not modelled: Baulast, 16 m privilege.") },
          { value: 'boundary', icon: 'building-line', label: t('On the boundary'), hint: t("Closed development (e.g. perimeter blocks): walls standing on a boundary to a neighbour plot need no setback area there, and neighbours' firewalls on that boundary throw none onto the plot (§ 6 (1) sentence 3 MBO/SächsBO). Only if the development plan or the surroundings call for it.") },
          { value: 'off', icon: 'eye-off', label: t('Off') }
        ]}
        disabled={locked}
        onchange={(v) => setSetbackMode(v as SetbackMode)}
      />
      {#if setbackMode !== 'off'}
        <div class="rule-chip">
          <Icon name="check" size={14} />
          <span>{isLawDefault(inputs.setbackRules!.factor, inputs.setbackRules!.minDepth) ? `${setbackLaw.law} · ` : ''}{formatNumber(inputs.setbackRules!.factor, 2)} H · {t('min.')} {formatNumber(inputs.setbackRules!.minDepth, 1)} m{ws.setbackProjections ? ` · ${t('Leave projections out')}` : ''}</span>
          <button type="button" class="text-link" aria-expanded={showSetbackRule} onclick={() => (showSetbackRule = !showSetbackRule)}>{showSetbackRule ? t('Done') : t('Change')}</button>
        </div>
        {#if !setbackLaw.exact}<p class="hint" use:tooltip={{ text: t('Model Building Code'), description: t('No state building code on file for this state yet – the Model Building Code is used.') }}>{t('No state code on file – MBO applies')}</p>{/if}
        {#if showSetbackRule}
          <div class="grid2">
            <label class="mini"><span class="ml"><Glyph kind="setback" value={inputs.setbackRules!.factor} size={18} />{t('Factor × H')}</span><input type="number" min="0.2" max="1" step="0.05" bind:value={inputs.setbackRules!.factor} /></label>
            <label class="mini"><span class="ml">{lbl('Min. depth [m]')}</span><span class="fld"><input type="number" min="0" max="10" step="0.5" bind:value={inputs.setbackRules!.minDepth} /><span class="u">m</span></span></label>
          </div>
          <div class="box-head">
            <span class="mini-lbl" use:tooltip={{ text: t('Overlap within one building'), description: t('Setback areas of the same building may overlap, and buildings on a shared underground garage count as one building. Note: by its wording § 6 (3) SächsBO forbids overlaps also within one building, except for walls at more than 75° – check with the approval practice.') }}>{t('Overlap within one building')}</span>
            <Toggle checked={ws.setbackOverlap} label={t('Overlap within one building')} hideLabel disabled={locked} onchange={(v) => { ws.setSetbackOverlap(v); inputs.setbackRules = { ...inputs.setbackRules!, overlapSameBuilding: v }; }} />
          </div>
          <div class="box-head">
            <span class="mini-lbl" use:tooltip={{ text: t('Leave projections out'), description: t('Bays and other projections that stand at most 1.50 m in front of the wall, take at most a third of its width and keep 2 m to the neighbour boundary are left out of the setback areas (§ 6 (6) no. 2 MBO/SächsBO). Other states differ: Bavaria only subordinate, single-storey projections of at most 5 m each; NRW and Thuringia 1.60 m; Baden-Württemberg 5 m wide; Hamburg 2.50 m to the boundary. Check with the approval practice.') }}>{t('Leave projections out')}</span>
            <Toggle checked={ws.setbackProjections} label={t('Leave projections out')} hideLabel disabled={locked} onchange={(v) => ws.setSetbackProjections(v)} />
          </div>
          <div class="box-head">
            <span class="mini-lbl" use:tooltip={{ text: t('Set-back top floors'), description: t('Where a section would lose its top storey to the setback areas, the top storey steps back on that side instead (by 0.4 × storey height, at least 1.50 m). When filling up to the target, an extra storey may come as a set-back top floor. It counts as a storey; the max. storeys still apply.') }}>{t('Set-back top floors')}</span>
            <Toggle checked={inputs.autoStaffel !== false} label={t('Set-back top floors')} hideLabel disabled={locked} onchange={(v) => (inputs.autoStaffel = v ? undefined : false)} />
          </div>
        {/if}
      {/if}
    </Disclosure>
    {:else}

    <Disclosure defaultOpen id="gz-urban" icon="stagger" title={t('Urban design')} summary={`${HEIGHT_LABEL[heightPick]} · ${inputs.siteDivisionActive ? t('Subdivide') : t('Whole zone')}`}>
      <span class="sub">{t('Height profile')}</span>
      <PictoPicker
        label={t('Height profile')}
        columns={3}
        value={heightPick}
        options={[
          { value: 'mixed', icon: 'height-mixed', label: t('Varied'), hint: t('PLOTRA varies high points and gradients from click to click.') },
          { value: 'even', icon: 'height-even', label: t('even') },
          { value: 'accent', icon: 'height-accent', label: t('Accent'), hint: t('One section at a corner or street rises towards the max. storeys, the others are lowered to keep the floor area.') },
          { value: 'rising', icon: 'height-rising', label: t('rising'), hint: t('Storeys rise across the zone; neighbouring sections differ by at most one storey.') },
          { value: 'point', icon: 'point-house', label: t('Point house'), hint: t('The high point is split off the block as a free-standing point house with a rectangular or square footprint and an inner core, deepened towards the courtyard where the Abstandsflächen allow it.') }
        ]}
        disabled={locked}
        onchange={(v) => setHeightPick(v as HeightPick)}
      />
      <span class="sub">{t('Surroundings')}</span>
      <PictoPicker
        label={t('Surroundings')}
        columns={4}
        values={context}
        options={[
          { value: 'lines', icon: 'building-line', label: t('Lines'), hint: t('Street facades step back to the line of the neighbouring buildings along the same street, where the setback areas allow it.') },
          { value: 'heights', icon: 'stagger', label: t('Heights'), hint: t('Section heights follow the neighbouring buildings (±3 storeys around the height from the target FAR); setback areas are re-checked.') },
          { value: 'openings', icon: 'open-space', label: t('Passages'), hint: t('Generate may open courtyard rings and long buildings with a passage (at least 8 m or the gable distance) and set split-off rows back by 2–4 m.') },
          { value: 'trees', icon: 'tree', label: t('Trees'), hint: t('Existing trees from tree registers, laser scans and maps stay free: no building within the crown plus 1.5 m (DIN 18920). Estimated trees of wooded areas are not protected. Hidden trees count as removed.') }
        ]}
        disabled={locked}
        ontoggle={(k, on) => toggleContext(k, on)}
      />
      <div class="dist">
        <span class="mini-lbl" use:tooltip={{ text: t('Coverage'), description: t('Little footprint and taller buildings, or much footprint and lower buildings – for the same target floor area.') }}>{t('Coverage')}</span>
        <div class="ends-row">
          <span class="end" use:tooltip={{ text: t('little, taller') }}><Glyph kind="coverage" value={0.05} size={22} /></span>
          <Slider value={inputs.coverage ?? 0.5} min={0} max={1} step={0.05} showInput={false} disabled={locked} oninput={(v) => (inputs.coverage = v)} onchange={(v) => (inputs.coverage = v)} />
          <span class="end" use:tooltip={{ text: t('much, lower') }}><Glyph kind="coverage" value={0.95} size={22} /></span>
        </div>
      </div>
      <span class="sub">{t('Zone')}</span>
      <PictoPicker
        label={t('Generation mode')}
        columns={2}
        value={inputs.siteDivisionActive ? 'subdivide' : 'whole'}
        options={[
          { value: 'whole', icon: 'mode-whole', label: t('Whole zone') },
          { value: 'subdivide', icon: 'mode-subdivide', label: t('Subdivide'), hint: t('Split the zone into blocks with streets') }
        ]}
        disabled={locked}
        onchange={(v) => (inputs.siteDivisionActive = v === 'subdivide')}
      />
      {#if inputs.siteDivisionActive}
        <div class="grid2">
          <label class="mini"><span class="ml">{lbl('Street width [m]')}</span><span class="fld"><input type="number" min="0" bind:value={inputs.streetWidth} /><span class="u">m</span></span></label>
          <label class="mini"><span class="ml">{lbl('Block side [m]')}</span><span class="fld"><input type="number" min="0" bind:value={inputs.typicalBlockSideLengthTop} /><span class="u">m</span></span></label>
        </div>
      {/if}
    </Disclosure>

    <Disclosure defaultOpen id="gz-building" icon="building" title={t('Buildings')} summary={[ACCESS_LABEL[accessPick], roofName ?? t('Flat'), inputs.stayBelowHighRise ? t('below 22 m') : '', inputs.groundFloorUse === 'apartments' ? t('residential ground floor') : inputs.groundFloorUse === 'commercial' ? t('commercial ground floor') : ''].filter(Boolean).join(' · ')}>
      <span class="sub">{t('Access')}</span>
      <PictoPicker
        label={t('Access')}
        columns={4}
        value={accessPick}
        options={[
          { value: 'auto', icon: 'access-auto', label: t('Automatic') },
          { value: 'sp', icon: 'access-core', label: t('Stair access') },
          { value: 'lg', icon: 'access-gallery', label: t('Laubengang') },
          { value: 'mg', icon: 'access-corridor', label: t('Mittelgang') }
        ]}
        disabled={locked}
        onchange={(v) => setAccess(v as AccessPick)}
      />
      <span class="sub">{t('Roof')}</span>
      <PictoPicker
        label={t('Roof of generated buildings')}
        columns={4}
        value={(inputs.roof?.type ?? 'flat') as string}
        bind:shown={roofName}
        options={roofOptions()}
        disabled={locked}
        onchange={(v) => (inputs.roof = defaultRoof(v as Roof['type']))}
      />
      {#if inputs.roof && inputs.roof.type !== 'flat'}
        {#snippet pitchGlyph()}<Glyph kind="pitch" value={(inputs.roof as any)?.angle ?? 0} roof={(inputs.roof?.type ?? 'gable') as any} size={22} />{/snippet}
        <Slider label={t('Roof pitch')} unit="°" lead={pitchGlyph} value={inputs.roof.angle} min={ROOF_DEFAULTS.minAngle} max={ROOF_DEFAULTS.maxAngle} step={1} decimals={0} onchange={(v) => (inputs.roof = { ...(inputs.roof as any), angle: v })} />
      {/if}
      <span class="sub">{t('Plasticity')}</span>
      <SegmentedControl
        label={t('Plasticity')}
        stretch
        value={inputs.plasticity ?? 'off'}
        onchange={(v) => (inputs.plasticity = v === 'off' ? undefined : (v as 'light' | 'strong'))}
        options={[
          { value: 'off', label: t('Off') },
          { value: 'light', label: t('Slight') },
          { value: 'strong', label: t('Strong') }
        ]}
      />
      <span class="sub" use:tooltip={{ text: t('Ground floor use'), description: t('On the street: commercial units only in sections along a street edge of the zone, apartments in the courtyard. Without known street edges every ground floor is commercial.') }}>{t('Ground floor use')}</span>
      <SegmentedControl
        label={t('Ground floor use')}
        stretch
        value={inputs.groundFloorUse ?? 'street'}
        onchange={(v) => (inputs.groundFloorUse = v === 'street' ? undefined : (v as 'commercial' | 'apartments'))}
        options={[
          { value: 'street', label: t('On the street') },
          { value: 'commercial', label: t('Commercial') },
          { value: 'apartments', label: t('Residential') }
        ]}
      />
      <div class="box-head">
        <span class="mini-lbl" use:tooltip={{ text: t('Stay below high-rise limit'), description: t('Top floor level at most 22 m above ground (SächsBO § 2 (4) No. 1); above it high-rise rules apply, e.g. a second structural escape route.') }}>{t('Stay below high-rise limit')}</span>
        <Toggle checked={!!inputs.stayBelowHighRise} label={t('Stay below high-rise limit')} hideLabel disabled={locked} onchange={(v) => (inputs.stayBelowHighRise = v)} />
      </div>
      <!-- Verweis als Link, der Satz im Tooltip -->
      <a class="text-link" href="/settings/project-defaults" use:tooltip={{ text: t('Project defaults'), description: t('Building depths and point house size: Settings › Project defaults.') }}>{t('Project defaults')}</a>
    </Disclosure>
    {/if}
  </div>

  {#if area < 400}
    <Callout level="error"><span use:tooltip={{ text: t('Zone under 400 m² – too small to generate'), description: t('This zone is below 400 m² and cannot be used for generation. You can still draw buildings on it manually.') }}>{t('Zone under 400 m² – too small to generate')}</span></Callout>
  {/if}

  <!-- Fußleiste (02.12.2026): nur „Generieren“, „…“ und eine Statuszeile; die Liste der Probleme klappt darüber auf -->
  <div class="footer">
    {#if issuesOpen && issues.length}
      <ul class="issues" id="gz-issues">
        {#each issues as it, i (i)}
          <li class:bad={it.bad}>
            <span class="dot" aria-hidden="true"></span><span class="issue-text">{it.text}</span>
            {#if it.act}<button type="button" class="text-link issue-act" onclick={it.act.run}>{it.act.label}</button>{/if}
          </li>
        {/each}
      </ul>
    {/if}
    <!-- eine Hauptaktion; Nebenfunktionen im Menü daneben (Anordnung 25.11.2026, Briefing 83 §1) -->
    <div class="gen-row">
      <!-- Erklärung als Tooltip am Knopf statt als Text in der Fußleiste -->
      <span class="gen-btn" use:tooltip={{ text: t('Generate'), description: t('Replaces the planned buildings in this zone; existing buildings that are shown stay.'), disabled: !hasBuildings, placement: 'top' }}>
        <Button variant="primary" stretch loading={busy} disabled={locked || errors.length > 0 || !!unitError || area < 400} onclick={generate}>{t('Generate')}</Button>
      </span>
      {#if !locked && (hasBuildings || variants.length >= 2 || !ws.objects.some((o) => o.type === 'building' && (o.properties as Record<string, unknown> | undefined)?.facadeDesign))}
      <span class="more-wrap">
        <Popover.Root bind:open={moreOpen}>
          <Popover.Trigger>
            {#snippet child({ props })}
              <IconButton {...props} icon="more" label={t('Options')} hasMenu selected={moreOpen} />
            {/snippet}
          </Popover.Trigger>
          <Schwebe side="top" align="end" breite="264px" roh ariaLabel={t('Options')}>
          <div class="more-pop">
          {#if !locked && !ws.objects.some((o) => o.type === 'building' && (o.properties as Record<string, unknown> | undefined)?.facadeDesign)}
            <!-- Erscheinungsbild beim ersten Generieren (Dok. 76 §21); danach übernehmen neue Gebäude die vorhandene Gestaltung -->
            <div class="facade-first">
              <span>{t('Facade')}</span>
              <Select size="small" ariaLabel={t('Facade')} value={ws.facadeOnGenerate} options={facadeOptions} onchange={(v) => ws.setFacadeOnGenerate(v)} />
            </div>
          {/if}
          {#if variants.length >= 2 && !locked}
            <!-- Verlauf der letzten Generierungen: Nummer, Formen, GFZ; die eingesetzte ist markiert, Klick stellt eine frühere wieder her -->
            <div class="variants">
              <span class="hk-group-title" use:tooltip={{ text: t('Recent generations'), description: t('The last results of Generate on this zone. Click one to put it back (undo with Ctrl/⌘ + Z). Kept until the page is reloaded.') }}>{t('Recent generations')}</span>
              <!-- Besonnung je Variante: Anteil der Wohnungen ≥ 1,5 h am 21. März; die beste bei gleicher BGF (±5 %) ist markiert -->
              <button type="button" class="text-link sun-rank" disabled={sunRanking || busy} use:tooltip={{ text: t('Rank by sunlight'), description: t('Share of apartments with at least 1.5 h of sun on 21 March for each generation. The best one with about the same GFA (within 5 %) is marked.') }} onclick={rankBySun}>{sunRanking ? t('Calculating…') : t('Rank by sunlight')}</button>
              <ul>
                {#each variants as v, i (v.nr)}
                  <li>
                    <button
                      type="button"
                      class:on={i === currentVariant}
                      class:with-sun={!!shares}
                      aria-pressed={i === currentVariant}
                      disabled={busy}
                      use:tooltip={{ text: t('{n} buildings · BGF {gfa} m²', { n: v.buildings, gfa: v.gfa === undefined ? '–' : formatNumber(v.gfa) }), description: t('Generated at {time} · seed {seed}', { time: variantTime(v.at), seed: v.seed }) }}
                      onclick={() => ws.restoreVariant(zone.id, i)}
                    >
                      <span class="v-nr">{v.nr}</span>
                      <span class="v-shape">{shapeSummary(v.shapes)}</span>
                      <span class="v-far">{t('FAR')} {formatFar(v.far)}</span>
                      {#if shares}<span class="v-sun" class:best={i === bestSun} title={i === bestSun ? t('Best sunlight at equal GFA') : undefined}>{shares[i] === null ? '–' : `${shares[i]} %`}{#if i === bestSun} ☀{/if}</span>{/if}
                    </button>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
            {#if hasBuildings && !locked}
              <button type="button" class="text-link remove" onclick={() => { moreOpen = false; clearZone(); }}>{t('Remove buildings from zone')}</button>
            {/if}
          </div>
          </Schwebe>
        </Popover.Root>
      </span>
      {/if}
    </div>
    {#if hasBuildings}
      <!-- Ergebnis der Prüfungen (laufen im Hintergrund) in einer Zeile: Anzahl der Probleme bzw. „eingehalten“, Weg zu Auswerten -->
      <div class="status-row" role="status">
        {#if issues.length}
          <button type="button" class="status" class:bad={problemCount > 0} aria-expanded={issuesOpen} aria-controls="gz-issues" onclick={() => (issuesOpen = !issuesOpen)}>
            {#if problemCount}<span class="dot" aria-hidden="true"></span>{/if}
            <span class="status-text">{statusText}</span>
            <Icon name={issuesOpen ? 'chevron-down' : 'chevron-up'} size={14} />
          </button>
        {:else if statusText}
          <span class="status plain"><span class="status-text">{statusText}</span></span>
        {/if}
        <button type="button" class="text-link review" onclick={() => ws.setStep('review')}>{t('Review')}<Icon name="chevron-right" size={14} /></button>
      </div>
    {/if}
  </div>
</div>

<style>
  /* haftende Leiste Ziel/Regeln/Gestalt: deckt beim Scrollen die ganze Breite und das obere Polster des Panels ab
     (StepPanel .body: 16 px Polster; davor steht ggf. der Bestands-Hinweis), sonst schiebt sich der Inhalt seitlich und darüber durch (Nutzer 02.12.) */
  .prog-main {
    margin-left: 4px;
  }
  .prog-row {
    display: flex;
    gap: 4px;
    align-items: center;
  }
  .gz-tabs {
    position: sticky;
    top: -16px;
    z-index: 2;
    margin: -8px -16px 0;
    padding: 16px 16px 8px;
    background: var(--ui-panel, var(--white));
  }
  /* Website-Sprache (18.11.2026): Abschnitte zwischen Haarlinien (s-fp-gruppe), Feldnamen Geist gedämpft,
     Zahlenfelder und Werte in Geist Mono Variable, gewählte Chips mit Fliederhauch und violettem Innenring. */
  .rule-chip {
    display: flex;
    align-items: center;
    gap: 8px;
    background: var(--salbei);
    border-radius: var(--r-knopf-s);
    padding: var(--p-abstand-bedien) var(--p-abstand-zeile); /* 02.12.2026: Hinweiszeile 8/12 statt 6/8 */
    font-size: var(--ui-fs-1);
    color: var(--tinte);
  }
  .rule-chip :global(svg) {
    color: var(--g-600);
    flex: none;
  }
  .rule-chip .text-link {
    margin-left: auto;
  }
  .sub {
    font-size: var(--p-schrift-11);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text-3);
    margin-top: 4px;
  }
  .gz {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  /* Abschnitte zwischen vollbreiten Nebel-Linien (Lovable `.project-panel-section`) */
  .group + .group,
  .rules {
    margin: 0 -16px;
    padding: 16px 16px 0;
    border-top: 1px solid var(--fog);
  }
  .box-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .target {
    padding: 0;
  }
  .far {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .far-lbl {
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
  }
  /* Ein Feldstil für GFZ, BGF, Geschosse und Max. Höhe: Haarlinie, Radius 6, 32 px; Wert in Geist Mono Variable rechts */
  .far-num {
    box-sizing: border-box;
    height: 32px;
    padding: 0 8px;
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf-s);
    background: var(--white);
    color: var(--tinte);
    font: 500 var(--fs-wert) var(--font-family-mono);
    text-align: right;
    font-variant-numeric: tabular-nums;
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .far-num:hover:not(:disabled) {
    border-color: var(--linie-knopf);
  }
}
  .far-num:focus {
    outline: none;
    border-color: var(--zustand);
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .far-num:disabled {
    background: var(--segment);
    border-color: transparent;
    color: var(--ui-text-3);
  }
  .far-num {
    width: 4rem;
  }
  .far :global(.hk-unit) {
    white-space: nowrap;
    font-size: var(--p-schrift-11);
  }
  .metric-lbl {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
  }
  .mini-lbl {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-ui);
    color: var(--tinte);
    cursor: help;
  }
  .ml {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .ends-row {
    display: grid;
    grid-template-columns: 22px 1fr 22px;
    align-items: center;
    gap: 8px;
  }
  .end {
    display: inline-flex;
    color: var(--tinte-2);
  }
  .hint {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
  }
  /* eine Statuszeile (24): Zusammenfassung links, „Auswerten“ rechts */
  .status-row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: var(--h-mini);
  }
  .status {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    height: var(--h-mini);
    padding: 0 4px;
    margin-left: -4px;
    border-radius: var(--p-radius-bedien);
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .status.bad {
    color: var(--ui-warn-text);
    font-weight: var(--p-gewicht-betont);
  }
  .status-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button.status:active {
    transform: scale(0.97);
  }
  button.status:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  @media (hover: hover) and (pointer: fine) {
    button.status:hover {
      background: var(--hover);
      color: var(--tinte);
    }
  }
  /* Statuspunkt 6 px statt farbiger Ränder */
  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ui-text-3);
  }
  .status.bad .dot,
  .issues .bad .dot {
    background: var(--p-farbe-hinweis);
  }
  /* aufgeklappte Liste der Probleme direkt über „Generieren“ */
  .issues {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 0;
    padding: 0 0 4px;
    list-style: none;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .issues li {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }
  .issues li .dot {
    transform: translateY(-2px);
  }
  .issues li.bad {
    color: var(--tinte);
  }
  .issue-text {
    flex: 1 1 auto;
    min-width: 0;
  }
  .issue-act {
    flex: none;
  }
  .text-link.review {
    margin-left: auto;
  }
  .facade-first {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 8px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  /* Bestand auf der Zone: eine ruhige Zeile ohne Kasten, Aktion rechts */
  .existing {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .existing > :global(svg) {
    flex: none;
    color: var(--grey-500);
  }
  .existing-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .existing :global(.btn) {
    flex: none;
  }
  .modal-p {
    margin: 0;
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  /* Textlink: Violett 600, Unterstreichung erst bei Hover, Chevron schiebt sich 3 px nach rechts */
  .text-link {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    color: var(--v-500);
    white-space: nowrap;
  }
  .text-link :global(svg) {
    transition: transform var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .text-link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
  @media (hover: hover) and (pointer: fine) {
  .text-link:hover :global(svg) {
    transform: translateX(3px);
  }
}
  .text-link:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
    border-radius: var(--r-marke);
  }
  /* leiser Entfernen-Link: Tinte 2 mit dauerhafter, dezenter Unterstreichung (gleich wie im Gebäude-Inspector) */
  .text-link.remove {
    color: var(--tinte-2);
    font-weight: var(--p-gewicht-betont);
    text-decoration: underline;
    text-decoration-color: var(--linie-knopf);
    text-underline-offset: 3px;
  }
  @media (hover: hover) and (pointer: fine) {
  .text-link.remove:hover {
    color: var(--tinte);
    text-decoration-color: currentColor;
  }
}
  .metric {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .ro-note {
    font: var(--p-gewicht-normal) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .mini {
    display: flex;
    flex-direction: column;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    gap: 4px;
  }
  /* Feld mit Einheit als Suffix (Geist Mono Variable, gedämpft) */
  .fld {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .fld .u {
    font: var(--p-gewicht-normal) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
  }
  .mini input {
    flex: 1;
    min-width: 0;
    height: 32px;
    box-sizing: border-box;
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf-s);
    padding: 0 8px;
    background: var(--white);
    font: 500 var(--fs-wert) var(--font-family-mono);
    color: var(--tinte);
    text-align: right;
    font-variant-numeric: tabular-nums;
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .mini input:hover {
    border-color: var(--linie-knopf);
  }
}
  .mini input:focus {
    outline: none;
    border-color: var(--zustand);
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .rules {
    border-bottom: 1px solid var(--linie-2);
  }
  /* haftende Fußzeile mit dem einen Hauptknopf des Panels, Haarlinie oben */
  .footer {
    display: flex;
    flex-direction: column;
    gap: 8px;
    position: sticky;
    /* bündig an der Unterkante des Panels (Scrollbereich hat 24 px Polster unten) – sonst scheint Inhalt darunter durch */
    bottom: -24px;
    z-index: 1;
    background: var(--white);
    padding: 12px 16px 12px;
    margin: 0 -16px -16px;
    border-top: 1px solid var(--fog);
  }
  .gen-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .gen-btn {
    flex: 1;
    min-width: 0;
    display: flex;
  }
  .more-wrap {
    position: relative;
    flex: none;
  }
  /* Inhalt der Schwebe (Fläche und Schatten von Schwebe.svelte) */
  .more-pop {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 8px;
  }
  .dist {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  /* Variantenverlauf: kompakte Zeilen wie die Chips (Fliederhauch + violetter Innenring = eingesetzt), ab 5 Zeilen scrollbar */
  .shape-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .auto-typ {
    font-size: var(--ui-fs-1);
  }
  .variants .sun-rank {
    display: inline;
    align-self: flex-start;
    width: auto;
    height: auto;
    padding: 0;
    font-size: var(--ui-fs-1);
  }
  .variants button.with-sun {
    grid-template-columns: 22px 1fr auto auto;
  }
  .v-sun {
    font-variant-numeric: tabular-nums;
    color: var(--tinte-2);
  }
  .v-sun.best {
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
  .variants {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .variants ul {
    display: flex;
    flex-direction: column;
    gap: 1px;
    max-height: 124px;
    overflow-y: auto;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .variants button {
    display: grid;
    grid-template-columns: 22px 1fr auto;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: 24px;
    padding: 0 6px;
    border-radius: var(--r-knopf-s);
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    text-align: left;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .variants button:hover:not(:disabled) {
    background: var(--hover);
    color: var(--tinte);
  }
}
  .variants button.on {
    background: var(--v-50);
    box-shadow: inset 0 0 0 1px var(--zustand);
    color: var(--v-500);
  }
  .variants button:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .v-nr,
  .v-far {
    font: var(--p-gewicht-betont) var(--p-schrift-11) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
  }
  .v-shape {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .scen {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
</style>
