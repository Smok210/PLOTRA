<script lang="ts">
  import { rectDims, resizeRect } from '../../lib/workspace/rectFootprint';
  // Detailliertes/einfaches Gebäude: Abschnitt, Geschosse (1–20), Geschosshöhe (2–6, 0.1), Ausrichtung, Dach,
  // Generative settings (Breite, Wohnungsmix) → /compute/regenerate-building.
  // Hausabschnitt: Auswahl gemeinsam mit dem Viewport (sectionFocus – zweiter Klick auf das Gebäude wählt den Abschnitt
  // unter dem Mauszeiger). Teilungsvarianten (Typengrundrisse) erst, wenn ein Abschnitt gewählt ist (vgl. Hektar/Forma).
  import NumberStepper from '../../components/ui/NumberStepper.svelte';
  import Callout from '../../components/ui/Callout.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Slider from '../../components/ui/Slider.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Row from '../../components/panel/Row.svelte';
  import Rows from '../../components/panel/Rows.svelte';
  import UnitDistributionTable from './UnitDistributionTable.svelte';
  import StackCard from './StackCard.svelte';
  import FloorUseList from './FloorUseList.svelte';
  import { floorSlots, groundUseOf, mainUseOf } from '../../lib/workspace/floorUse';
  import { groupedUseOptions } from '../../lib/workspace/useOptions';
  import { useDepthRange } from '@plotra/engine/uses';
  import PictoPicker from '../../components/ui/PictoPicker.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import Glyph, { unitRooms } from '../../components/ui/Glyph.svelte';
  import { sectionVariants, type SectionVariant } from '@plotra/engine/typologies';
  import PlanThumb from '../PlanThumb.svelte';
  import { PAL } from '../../lib/palette.gen';
  import { unitTypeColor } from '../../lib/scene/SceneView';
  import { sectionFocus } from '../../lib/workspace/sectionFocus.svelte';
  import { highRiseBlocks, HIGH_RISE_LIMIT } from '../../lib/workspace/highRise';
  import { detailedPlans } from '../../lib/workspace/detailedPlans.svelte';
  import { highRiseLawOf, highRiseTier, tierHint } from '../../lib/workspace/highRiseLaw';
  import { divisionShapes, variantKey } from '../../lib/workspace/divisionPreview';
  import { commonFrame, orient, shapeBounds, mainAxisAngle, type ThumbShape } from '../../lib/workspace/planThumbs';
  import { blockPolygon, polylineToPolygon } from '../../lib/util/geo';
  import { getWorkspace } from '../../lib/workspace/context';
  import { basicFloors } from '../../lib/workspace/factory';
  import { DEFAULT_INPUTS, groundFloorHeightOnUseChange } from '@plotra/engine';
  import { FIRST_FLOOR_HEIGHT } from '../../lib/scene/drawTool';
  import { buildingFloors, buildingTotals } from '../../lib/workspace/statistics';
  import { DEFAULT_UNIT_DISTRIBUTION } from '../../lib/far';
  import { clampStep, deepClone, formatNumber } from '../../lib/util/math';
  import { tooltip } from '../../lib/actions/tooltip';
  import { notify } from '../../lib/stores/ui';
  import Toggle from '../../components/ui/Toggle.svelte';
  import type { Alignment, BuildingDetail, BuildingObject, Roof, UnitDistributionEntry } from '../../lib/types';
  import { buildingDetailOf } from '../../lib/types';
  import { ROOF_DEFAULTS, defaultRoof, roofFlippable } from '../../lib/scene/roofs';
  import { roofOptions } from '../../lib/scene/roofOptions';
  import { ATTIC_MIN_CLEAR, atticOn, atticWinOf, buildingAttic } from '../../lib/scene/attic';
  import { t } from '../../lib/i18n/index.svelte';
  import { pinwheelFan } from '../../lib/workspace/floorPlan';
  import { lodgingGroupOf, lodgingMixOf, officeFitOutOf, planCheckSummary, planVariantSketch, type PlanSketch } from '../../lib/workspace/officeFloorModel';
  import { roomFill, CORE_FILL } from '../../lib/workspace/roomColors';

  let { building }: { building: BuildingObject } = $props();
  /** Nutzungen des Gebäudes für die Kopfzeile „Nutzung je Geschoss“ (Dok. 121) */
  const buildingUseNames = $derived.by(() => {
    const ids = [...new Set(floorSlots(building).map((s) => s.use))];
    const names = ids.map((id) => t(ws.buildingFunctions.find((f) => f.id === id)?.name ?? id));
    return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
  });
  const ws = getWorkspace();

  const det = $derived(building.detailing.type === 'detailed' ? building.detailing : null);
  // Büro, Hotel, Wohnheim (Dok. 121, Nutzer 15.12.2026 „exakt so wie Wohnen“): statt Wohnungs-Teilungsvorschlägen und Erschließung nach
  // Spännern die Varianten der Nutzung als schematische Grundrisse – Ausbau (nach Tiefe, Zellen, Open Space) bzw. Zimmermix
  const usePlan = $derived(det ? planCheckSummary(building) : null);
  const useOffice = $derived(!!usePlan && usePlan.workplaces > 0);
  const useVariants = $derived.by((): { value: string | number; label: string; sketch: PlanSketch | null; current: boolean }[] => {
    if (!usePlan) return [];
    if (useOffice) {
      const fit = officeFitOutOf(building) ?? {};
      const cur = Object.keys(fit).some((k) => k !== '*') ? null : (fit['*'] ?? 'auto');
      return (['auto', 'cells', 'open'] as const).map((v) => ({ value: v, label: t(({ auto: 'By depth', cells: 'Cellular', open: 'Open-plan' } as const)[v]), sketch: planVariantSketch(building, v), current: cur === v }));
    }
    const cur = lodgingMixOf(building);
    const grouped = lodgingGroupOf(building) > 0;
    const student = ((det?.blocks ?? []) as { floorFunctionIds?: string[] }[]).some((bl) => bl.floorFunctionIds?.includes('student'));
    const mixes = [...new Set([0, 0.2, 0.4, cur])].sort((a, b) => a - b).map((v) => ({
      value: v as string | number,
      label: v ? `${Math.round(v * 100)} % ${t(student ? 'Double apartments' : 'Suites')}` : t('Single rooms'),
      sketch: planVariantSketch(building, v),
      current: !grouped && Math.abs(cur - v) < 0.005
    }));
    // Wohnheim: Flurgemeinschaft (Gruppenküche je 6 Zimmer) als zweiter Grundtyp neben den Apartments mit Pantry
    return student ? [...mixes, { value: 'group', label: t('Shared kitchens (groups of 6)'), sketch: planVariantSketch(building, 'group'), current: grouped }] : mixes;
  });
  function applyUseVariant(v: string | number) {
    ws.update(building.id, (o) => {
      const b = o as BuildingObject;
      const props = { ...(b.properties as Record<string, unknown>) };
      if (v === 'group') {
        delete props.lodgingMix;
        props.lodgingGroup = 6;
      } else if (typeof v === 'string') {
        delete props.officeFitOut;
        if (v !== 'auto') props.officeFitOut = { '*': v };
      } else {
        delete props.lodgingMix;
        delete props.lodgingGroup;
        if (v > 0) props.lodgingMix = v;
      }
      b.properties = props as BuildingObject['properties'];
      return b;
    });
  }
  /** Skizze in Kartenkoordinaten (viewBox 100 × 62,5, Rand 4), y nach oben; längs der Hauptachse (längster Flur) waagerecht wie die Wohnvarianten */
  const sketchView = (sk: PlanSketch) => {
    const halls = sk.rooms.filter((r) => r.code === 'FLUR').map((r) => r.ring);
    const ang = mainAxisAngle(halls.length ? halls : sk.rooms.map((r) => r.ring));
    const c = Math.cos(-ang), sn = Math.sin(-ang);
    const rot = (r: readonly (readonly [number, number])[]) => r.map(([x, y]) => [x * c - y * sn, x * sn + y * c] as const);
    const rooms = sk.rooms.map((r) => ({ ring: rot(r.ring), fill: roomFill(r.code) }));
    const cores = sk.cores.map(rot);
    const all = [...rooms.flatMap((r) => r.ring), ...cores.flat()];
    const x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0]));
    const y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
    const k = Math.min(92 / Math.max(x1 - x0, 1e-6), 54.5 / Math.max(y1 - y0, 1e-6));
    const ox = (100 - (x1 - x0) * k) / 2, oy = (62.5 - (y1 - y0) * k) / 2;
    const pts = (r: readonly (readonly [number, number])[]) => r.map(([x, y]) => `${(ox + (x - x0) * k).toFixed(2)},${(62.5 - oy - (y - y0) * k).toFixed(2)}`).join(' ');
    return { rooms: rooms.map((r) => ({ pts: pts(r.ring), fill: r.fill })), cores: cores.map(pts) };
  };
  /** Darstellung (Nutzer 01.12.2026); Gebäude ohne Angabe (generiert, ältere Projekte) folgen dem Fassadenschalter = „detailliert“ */
  const detail = $derived<BuildingDetail>(buildingDetailOf(building) ?? 'detailliert');
  const blocks = $derived(det?.blocks ?? []);
  /** angewählter Hausabschnitt (null = alle Abschnitte); bei nur einem Abschnitt ist das Gebäude der Abschnitt */
  const section = $derived(sectionFocus.of(building.id, blocks.length));
  function selectSection(i: number | null) {
    sectionFocus.set(building.id, i);
  }
  const sel = $derived(section !== null ? blocks[section] : blocks[0]);

  const floors = $derived(sel ? sel.numberOfFloors : buildingFloors(building));
  /** gewählter Abschnitt (ohne Auswahl: der höchste) über der Hochhausgrenze – geplant mit Hochhauskern (Dok. 78 G3) */
  const highRise = $derived(highRiseBlocks(building).filter((h) => section === null || h.blockIndex === section).sort((a, b) => b.level - a.level)[0] ?? null);
  /** was die Höhenstufe verlangt (Dok. 77, Stufe 1): Richtlinie des Landes, sonst die Muster-Richtlinie */
  const highRiseNeeds = $derived.by(() => {
    if (!highRise) return '';
    const ov = detailedPlans.overrides.state;
    const law = highRiseLawOf(ov === 'SN' || ov === 'BY' ? ov : ov === 'MBO' ? null : (detailedPlans.law?.land ?? null));
    const tier = highRiseTier(highRise.level, law);
    if (!tier) return '';
    const h = tierHint(tier, law);
    return t(h.text, h.params);
  });
  /** Weg C (Dok. 81 Phase G): das Land kennt zwei Treppenräume bis 30 m und der Abschnitt liegt darunter */
  const highRiseWegC = $derived.by(() => {
    if (!highRise) return false;
    const ov = detailedPlans.overrides.state;
    const law = highRiseLawOf(ov === 'SN' || ov === 'BY' ? ov : ov === 'MBO' ? null : (detailedPlans.law?.land ?? null));
    return highRiseTier(highRise.level, law) === 'twoStairs';
  });
  const floorHeight = $derived(
    sel ? sel.floorHeight : building.detailing.type === 'basic' ? (building.detailing.floors[1]?.height ?? building.detailing.floors[0]?.height ?? 3) : 3
  );
  const alignment = $derived<Alignment>(det ? det.facadeAlignment : building.footprint.type === 'polyline' ? building.footprint.alignment : 'center');
  const roof = $derived<Roof>(sel?.roof ?? (building.detailing as any).roof ?? { type: 'flat' });
  const roofType = $derived(roof.type);
  /** Dachgeschoss (attic.ts) des gewählten Abschnitts bzw. des ganzen Gebäudes */
  const attic = $derived.by(() => {
    if (!atticOn(roof)) return null;
    const a = buildingAttic(building);
    if (!a) return null;
    const secs = a.sections.filter((x) => section === null || x.blockIndex === null || x.blockIndex === section);
    return { gross: secs.reduce((s, x) => s + x.areas.gross, 0), living: secs.reduce((s, x) => s + x.areas.living, 0), maxClear: Math.max(0, ...secs.map((x) => x.areas.maxClear)), approximate: a.approximate };
  });
  const width = $derived(building.footprint.type === 'polyline' ? building.footprint.width : 0);
  // rechteckige Flächen-Baukörper (Nutzer 27.11.2026): Tiefe (kurze Seite) und Länge einstellbar, mittig um die Achse
  const rect = $derived(building.footprint.type === 'polygon' ? rectDims(building.footprint.polygon) : null);
  const target = $derived<UnitDistributionEntry[]>(building.targets?.targetUnitDistribution?.targetDistribution ?? DEFAULT_UNIT_DISTRIBUTION);
  const totals = $derived(buildingTotals(building));
  const current = $derived(det?.meshDatas?.length ? totals.unitsByType : null);
  const locked = $derived(!!building.properties.isLocked || ws.readOnly);
  const busy = $derived(ws.computing === 'building');

  function spanOf(typologyId: string) {
    // Erschließungsvariante des Büros (KX-LG7-…): Wohnungen je Abschnitt aus der Kennung
    const k = typologyId.match(/^KX-[A-Z]+(\d+)-/);
    if (k) return `${k[1]}-span`;
    const m = typologyId.match(/^[A-Z]+(\d)/);
    return m ? `${m[1]}-span` : typologyId === 'Generic_straight' ? 'generic' : typologyId;
  }

  // Ebene 1: Teilungsvarianten (Typengrundrisse) des angewählten Abschnitts – erst nach der Abschnittswahl.
  const targetIndex = $derived(section ?? (blocks.length === 1 ? 0 : null));
  /** Ring: kein Giebel an Anfang und Ende (wie regenerateBuilding) */
  const closedRing = $derived.by(() => {
    const a = blocks[0]?.centerline[0];
    const z = blocks[blocks.length - 1]?.centerline.at(-1);
    return blocks.length > 1 && !!a && !!z && Math.hypot(a.x - z.x, a.y - z.y) < 0.05;
  });
  const cfg = $derived(ws.globalInputs.blockPlanConfig);
  const variants = $derived.by<SectionVariant[]>(() => {
    if (targetIndex === null || !det || !blocks.length || building.footprint.type !== 'polyline' || building.footprint.width <= 0) return [];
    const bl = blocks[targetIndex];
    if (!bl) return [];
    return sectionVariants(
      { centerline: bl.centerline, typologyId: bl.typologyId, variantId: bl.variantId },
      {
        width: bl.widths?.[0] ?? building.footprint.width,
        // Tiefe je Schenkel: Flächenschätzung einer Ecke mit der Tiefe beider Schenkel (wie die Engine)
        ...(bl.widths?.length ? { widths: bl.widths } : {}),
        startGable: targetIndex === 0 && !closedRing,
        endGable: targetIndex === blocks.length - 1 && !closedRing,
        cfg
      }
    );
  });

  // maßstäbliche Vorschau je Variante: echte Auslegung durch die Engine (divisionPreview), alle im gleichen Maßstab
  let shapes = $state<Map<string, ThumbShape>>(new Map());
  $effect(() => {
    const i = targetIndex;
    const vs = variants;
    if (i === null || !vs.length || building.footprint.type !== 'polyline') {
      shapes = new Map();
      return;
    }
    const bl = $state.snapshot(blocks[i]) as typeof blocks[number];
    const width = building.footprint.width;
    let alive = true;
    void divisionShapes({
      block: bl,
      blockIndex: i,
      width,
      startGable: i === 0 && !closedRing,
      endGable: i === blocks.length - 1 && !closedRing,
      cfg: $state.snapshot(cfg),
      variants: vs.map((v) => ({ typologyId: v.typologyId, variantId: v.variantId }))
    }).then((m) => {
      if (alive) shapes = m;
    });
    return () => {
      alive = false;
    };
  });
  /** Hauptachse des Abschnitts (alle Varianten gleich ausgerichtet) */
  const sectionAngle = $derived.by(() => {
    if (targetIndex === null || building.footprint.type !== 'polyline') return 0;
    const bl = blocks[targetIndex];
    const poly = bl ? blockPolygon(bl, building.footprint.width) : polylineToPolygon([], building.footprint.width, 'center');
    return mainAxisAngle([poly.map((p) => [p.x, p.y] as [number, number])]);
  });
  const oriented = $derived(new Map([...shapes].map(([k, s]) => [k, orient(s, sectionAngle)])));
  /** ein Rahmen für alle Abschnitte des Gebäudes: gleicher Maßstab auch beim Wechsel des Abschnitts */
  const frame = $derived.by(() => {
    const boxes = [...oriented.values()].map(shapeBounds);
    if (building.footprint.type === 'polyline') {
      const w = building.footprint.width;
      for (const bl of blocks) {
        const poly = blockPolygon(bl, w).map((p) => [p.x, p.y] as [number, number]);
        boxes.push(shapeBounds(orient({ outline: [poly], units: [], cores: [], walls: [] })));
      }
    }
    return commonFrame(boxes, 16 / 10);
  });

  /** Felder des Ersatzstreifens: Wohnungen nach Zimmerzahl gewichtet, der Kern in der Mitte */
  function stripCells(v: SectionVariant): { x: number; w: number; type: string | null; core: boolean }[] {
    const units = v.unitCounts.flatMap((c) => Array.from({ length: c.count }, () => c.key));
    if (!units.length) return [{ x: 8, w: 84, type: null, core: false }];
    // große Wohnungen außen, kleine am Kern – wie die Abschnitte der Engine
    const sorted = [...units].sort((a, b) => unitRooms(b) - unitRooms(a));
    const left = sorted.filter((_, i) => i % 2 === 0);
    const right = sorted.filter((_, i) => i % 2 === 1).reverse();
    const coreW = units.length > 1 ? 7 : 0;
    const weight = (u: string) => 1 + 0.5 * unitRooms(u);
    const total = units.reduce((a, u) => a + weight(u), 0);
    const out: { x: number; w: number; type: string | null; core: boolean }[] = [];
    let x = 8;
    for (const u of left) { const w = ((84 - coreW) * weight(u)) / total; out.push({ x, w, type: u, core: false }); x += w; }
    if (coreW) { out.push({ x, w: coreW, type: null, core: true }); x += coreW; }
    for (const u of right) { const w = ((84 - coreW) * weight(u)) / total; out.push({ x, w, type: u, core: false }); x += w; }
    return out;
  }
  const uid = $props.id();

  function mixLabel(v: SectionVariant): string {
    if (!v.unitCounts.length) return v.displayName;
    return v.unitCounts.map((c) => `${c.count}× ${unitRooms(c.key)}-Zi`).join(' · ');
  }

  function applyVariant(v: SectionVariant) {
    if (locked || busy || v.current || targetIndex === null) return;
    const i = targetIndex;
    void regenerate((b) => {
      const d = b.detailing as any;
      if (d.type !== 'detailed' || !d.blocks[i]) return;
      d.blocks[i].typologyId = v.typologyId;
      d.blocks[i].variantId = v.variantId;
      // ein gewählter Vorschlag ersetzt die von Hand bearbeitete Teilung des Abschnitts (Nutzer 12.12.2026: „beim Umstellen der
      // Teilungsvorschläge passiert nichts“ – die Engine behielt die Handteilung, weil Lage und Typologie nach dem Umstellen passten)
      if (d.blocks[i].teilung?.user) delete d.blocks[i].teilung.user;
    }, 'detailing');
  }

  async function regenerate(mutate: (b: BuildingObject) => void, changedParameter: string, extra: Record<string, unknown> = {}) {
    const b = deepClone($state.snapshot(building) as BuildingObject);
    mutate(b);
    await ws.regenerateBuilding(b, { changedParameter, ...extra });
  }

  function setFloors(n: number) {
    n = clampStep(n, 1, 20, 1);
    if (det) {
      void regenerate((b) => {
        const d = b.detailing as any;
        d.blocks.forEach((bl: any, i: number) => {
          if (section === null || section === i) bl.numberOfFloors = n;
        });
      }, 'floors');
    } else if (building.detailing.type === 'basic') {
      const fh = floorHeight;
      ws.update(building.id, (o) => {
        const b = o as BuildingObject;
        b.detailing = { ...(b.detailing as any), floors: basicFloors(n, mainUseOf(b), groundUseOf(b)).map((f, i) => (i === 0 ? { ...f, height: (b.detailing as any).floors?.[0]?.height ?? f.height } : { ...f, height: fh })) };
        return b;
      });
    } else {
      ws.update(building.id, (o) => {
        const b = o as BuildingObject;
        (b.detailing as any).height = 4 + (n - 1) * 3;
        return b;
      });
    }
  }

  function setFloorHeight(h: number) {
    h = clampStep(h, 2, 6, 0.1);
    if (det)
      void regenerate((b) => {
        (b.detailing as any).blocks.forEach((bl: any, i: number) => {
          if (section === null || section === i) bl.floorHeight = h;
        });
      }, 'height');
    else if (building.detailing.type === 'basic')
      ws.update(building.id, (o) => {
        const b = o as BuildingObject;
        (b.detailing as any).floors = (b.detailing as any).floors.map((f: any, i: number) => (i === 0 ? f : { ...f, height: h }));
        return b;
      });
  }

  function setAlignment(a: Alignment) {
    if (det) void regenerate((b) => ((b.detailing as any).facadeAlignment = a), 'alignment');
    else if (building.footprint.type === 'polyline')
      ws.update(building.id, (o) => {
        (o as any).footprint.alignment = a;
        return o;
      });
  }

  /** roof of the selected section (or all sections); visualisation only → no regeneration, no credits */
  function applyRoof(next: Roof) {
    ws.update(building.id, (o) => {
      const d = (o as BuildingObject).detailing as any;
      if (d.type === 'detailed') d.blocks.forEach((bl: any, i: number) => (section === null || section === i ? (bl.roof = next) : null));
      else d.roof = next;
      return o;
    });
  }
  function setRoof(t: Roof['type']) {
    // keep pitch/orientation when switching between pitched types
    const base = defaultRoof(t);
    const prev = roof as any;
    // Dachgeschoss bleibt beim Wechsel zwischen geneigten Formen erhalten
    if (base.type !== 'flat' && prev.type !== 'flat' && prev.attic) Object.assign(base, { attic: true, ...(prev.atticWin ? { atticWin: prev.atticWin } : {}) });
    // Neigung nur zwischen Formen mit gleicher Standardneigung übernehmen (Sattel ↔ Krüppelwalm, nicht Sattel → Schmetterling)
    if (t !== 'flat' && prev.type !== 'flat' && 'angle' in base && (defaultRoof(prev.type) as any).angle === base.angle) (base as any).angle = prev.angle;
    applyRoof(base);
  }
  function setRoofField(field: 'angle' | 'capHeight' | 'rotated' | 'flipped' | 'attic' | 'atticWin', v: number | boolean | string) {
    if (roof.type === 'flat') return;
    applyRoof({ ...roof, [field]: v } as Roof);
  }

  function setWidth(w: number) {
    if (building.footprint.type !== 'polyline') return;
    // eine Tiefe für alle Seiten: die Tiefen je Seite entfallen
    if (det)
      void regenerate((b) => {
        (b.footprint as any).width = w;
        delete (b.footprint as any).widths;
      }, 'width');
    else
      ws.update(building.id, (o) => {
        (o as any).footprint.width = w;
        delete (o as any).footprint.widths;
        return o;
      });
  }

  function setRect(next: { length?: number; depth?: number }) {
    if (building.footprint.type !== 'polygon') return;
    const poly = resizeRect(building.footprint.polygon, next);
    if (!poly) return;
    const fan = building.detailing.type === 'basic' && !!(building.detailing as { fan?: unknown }).fan;
    // geteilte Baukörper (Wohnungen, Fächerteilung um den Kern) neu teilen; einfache Volumen nur umformen wie beim Ziehen einer Ecke
    if (det || fan)
      void regenerate((b) => {
        (b.footprint as { polygon: typeof poly }).polygon = poly;
      }, 'width', { editedFootprint: { type: 'polygon', polygon: poly } });
    else
      ws.update(building.id, (o) => {
        (o as BuildingObject).footprint = { ...(o as BuildingObject).footprint, polygon: poly } as BuildingObject['footprint'];
        return o;
      });
  }

  // Tiefe je Seite (Tiefe je Schenkel, z. B. Blockrand mit 12 m tiefem Nord- und 14 m tiefem Südschenkel) und Erschließung je Seite
  type SideInfo = { depth: number; length: number; dir: string; lg: boolean | null };
  const sides = $derived.by<SideInfo[]>(() => {
    const fp = building.footprint;
    if (fp.type !== 'polyline' || fp.points.length < 3) return [];
    const pts = fp.points;
    const n = pts.length - 1;
    const c = pts.slice(0, n).reduce((a, p) => ({ x: a.x + p.x / n, y: a.y + p.y / n }), { x: 0, y: 0 });
    const rot = ((building.transformation?.rotation ?? 0) * Math.PI) / 180;
    const compass = [t('North'), t('East'), t('South'), t('West')];
    return Array.from({ length: n }, (_, i) => {
      const a = pts[i];
      const b = pts[i + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      // Außennormale: vom Schwerpunkt der Punkte weg (Ring: zur Straße), sonst links der Laufrichtung
      let nx = -(b.y - a.y) / len;
      let ny = (b.x - a.x) / len;
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if ((m.x - c.x) * nx + (m.y - c.y) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      const wx = nx * Math.cos(rot) - ny * Math.sin(rot);
      const wy = nx * Math.sin(rot) + ny * Math.cos(rot);
      // Himmelsrichtung der Fassade (y = Nord)
      const az = ((Math.atan2(wx, wy) * 180) / Math.PI + 360) % 360;
      return { depth: fp.widths?.[i] && fp.widths[i] > 0 ? fp.widths[i] : fp.width, length: len, dir: compass[Math.round(az / 90) % 4], lg: fp.laubengang?.[i] ?? null };
    });
  });
  const ownDepths = $derived(sides.some((sd) => Math.abs(sd.depth - width) > 1e-6));
  /** Laubengang nur bei 9,5–12 m Tiefe (Engine laubengangFor); außerhalb wirkt ein gespeicherter Schalter nicht */
  const lgPossible = (depth: number): boolean => depth >= 9.5 - 1e-6 && depth <= 12 + 1e-6;
  /** angezeigte Erschließung: ein Laubengang-Schalter außerhalb der Laubengang-Tiefen gilt nicht → „Automatisch“ */
  const accessValue = (sd: SideInfo): 'auto' | 'lg' | 'sp' => (sd.lg === null || (sd.lg && !lgPossible(sd.depth)) ? 'auto' : sd.lg ? 'lg' : 'sp');

  function setSideDepth(i: number, w: number) {
    if (building.footprint.type !== 'polyline' || !det) return;
    w = clampStep(w, 6, 30, 0.5);
    const list = sides.map((sd) => sd.depth);
    list[i] = w;
    // Laubengang-Schalter der Seite verfällt, wenn die neue Tiefe keinen Laubengang trägt (sonst stünde er unwirksam im Modell)
    const lg = sides.map((sd) => sd.lg);
    if (lg[i] === true && !lgPossible(w)) lg[i] = null;
    void regenerate((b) => {
      const fp = b.footprint as any;
      fp.widths = list;
      if (lg.some((x) => x !== null)) fp.laubengang = lg;
      else delete fp.laubengang;
    }, 'width');
  }

  function setSideAccess(i: number, v: 'auto' | 'lg' | 'sp') {
    if (building.footprint.type !== 'polyline' || !det) return;
    const list = sides.map((sd) => sd.lg);
    list[i] = v === 'auto' ? null : v === 'lg';
    void regenerate((b) => {
      const fp = b.footprint as any;
      if (list.some((x) => x !== null)) fp.laubengang = list;
      else delete fp.laubengang;
    }, 'width');
  }

  // Erschließung für das ganze Gebäude (Dok. 63, nach Hektars „Sectional | Corridor | Gallery“): schreibt den Schalter aller Seiten;
  // Laubengang trägt die Engine nur bei 9,5–12 m Tiefe – die Tiefe wird dafür wie bei Hektar in den Bereich gezogen
  type Access = 'auto' | 'sp' | 'lg' | 'mg';
  /** Mittelgang (Dok. 63): Giebelspänner je Abschnitt, nur gerade Gebäude (zwei Punkte), Tiefe 15–18,5 m (Engine MG_W) */
  const MG_W: [number, number] = [15, 18.5];
  const straightLine = $derived(building.footprint.type === 'polyline' && building.footprint.points.length === 2);
  const lineSides = $derived(building.footprint.type === 'polyline' ? Math.max(1, building.footprint.points.length - 1) : 0);
  const buildingAccess = $derived.by<Access | 'mixed'>(() => {
    const fp = building.footprint;
    if (fp.type !== 'polyline') return 'auto';
    if (fp.mittelgang?.some((x) => x === true) && straightLine) return 'mg';
    const lg = Array.from({ length: lineSides }, (_, i) => fp.laubengang?.[i] ?? null);
    const depthOf = (i: number) => (fp.widths?.[i] && fp.widths[i] > 0 ? fp.widths[i] : fp.width);
    const v = lg.map((x, i): Access => (x === null || (x && !lgPossible(depthOf(i))) ? 'auto' : x ? 'lg' : 'sp'));
    return v.every((x) => x === v[0]) ? v[0] : 'mixed';
  });
  function setBuildingAccess(v: Access) {
    if (building.footprint.type !== 'polyline' || locked || busy || v === buildingAccess) return;
    if (v === 'mg' && !straightLine) {
      notify.info(t('A central corridor is available for straight buildings (two points) for now.'), t('Mittelgang'));
      return;
    }
    const fit = (w: number) => (v === 'lg' ? Math.min(12, Math.max(9.5, w)) : v === 'mg' ? Math.min(MG_W[1], Math.max(MG_W[0], w)) : w);
    const changedDepth =
      (v === 'lg' && (!lgPossible(width) || (building.footprint.widths ?? []).some((w) => w > 0 && !lgPossible(w)))) || (v === 'mg' && fit(width) !== width);
    if (changedDepth && v === 'lg') notify.info(t('Gallery access needs a depth of 9.5–12 m; the depth was adjusted.'), t('Laubengang'));
    if (changedDepth && v === 'mg') notify.info(t('A central corridor needs a depth of 15–18.5 m; the depth was adjusted.'), t('Mittelgang'));
    void regenerate(
      (b) => {
        const fp = b.footprint as any;
        fp.width = fit(fp.width);
        if (fp.widths?.length) fp.widths = fp.widths.map((w: number) => (w > 0 ? fit(w) : w));
        if (v === 'auto' || v === 'mg') delete fp.laubengang;
        else fp.laubengang = Array.from({ length: lineSides }, () => v === 'lg');
        if (v === 'mg') fp.mittelgang = Array.from({ length: lineSides }, () => true);
        else delete fp.mittelgang;
        delete (b.properties as Record<string, unknown>).plainVolume;
      },
      // 'width' schneidet die Abschnitte neu zu (wie setSideAccess); Tiefen je Seite bleiben dabei erhalten
      'width',
      { targetUnitDistribution: { targetDistribution: $state.snapshot(target) } }
    );
  }

  // Länge eines geraden Liniengebäudes (zwei Punkte): der Endpunkt wandert in Achsrichtung, danach wird neu geteilt (Dok. 63)
  const lineLength = $derived.by(() => {
    const fp = building.footprint;
    if (fp.type !== 'polyline' || fp.points.length !== 2) return null;
    return Math.hypot(fp.points[1].x - fp.points[0].x, fp.points[1].y - fp.points[0].y);
  });
  function setLength(L: number) {
    const fp = building.footprint;
    if (fp.type !== 'polyline' || fp.points.length !== 2 || lineLength === null || lineLength < 1e-6) return;
    L = clampStep(L, 5, 300, 0.1);
    if (Math.abs(L - lineLength) < 0.05) return;
    const [a, b0] = fp.points;
    const d = { x: (b0.x - a.x) / lineLength, y: (b0.y - a.y) / lineLength };
    const pts = [{ ...a }, { x: a.x + d.x * L, y: a.y + d.y * L }];
    const edited = { ...$state.snapshot(fp), points: pts };
    void ws.resizeLine(deepClone($state.snapshot(building) as BuildingObject), edited as BuildingObject['footprint']);
  }

  function resetSideDepths() {
    setWidth(width);
  }

  function setTarget(t: UnitDistributionEntry[]) {
    ws.update(building.id, (o) => {
      (o as BuildingObject).targets = { ...(o as BuildingObject).targets, targetUnitDistribution: { targetDistribution: t } };
      return o;
    });
  }

  /** Plastische Fassade (Dok. 68 §5.4): detaillierte Gebäude werden neu geteilt, einfache merken sich den Wert für die Typengrundrisse */
  const plasticity = $derived(((building.properties as { plasticity?: string }).plasticity ?? 'off') as 'off' | 'light' | 'strong');
  function setPlasticity(v: 'off' | 'light' | 'strong') {
    if (locked || busy || v === plasticity) return;
    const apply = (b: BuildingObject) => {
      const p = b.properties as Record<string, unknown>;
      if (v === 'off') delete p.plasticity;
      else p.plasticity = v;
    };
    if (det) void regenerate(apply, 'plasticity');
    else
      ws.update(building.id, (o) => {
        apply(o as BuildingObject);
        return o;
      });
  }

  /**
   * Nutzung im Erdgeschoss (Nutzer 01.12.2026, „nicht alle Gebäude sollen Gewerbe im EG haben“): detaillierte Gebäude je Abschnitt
   * (floorFunctionIds[0], ohne Angabe Gewerbe wie in der Engine) – gewählter Abschnitt oder alle –, einfache im ersten Geschoss
   */
  // Hauptnutzung des Gebäudes (Dok. 132 §4): Obergeschosse; das EG ist „Gewerbe“ oder „wie die Obergeschosse“ (Foyer, Lobby, Wohnen)
  const mainUse = $derived(mainUseOf(building));
  const groundUse = $derived.by((): 'commercial' | 'main' | 'mixed' => {
    if (det) {
      const own = (section !== null ? [blocks[section]] : blocks).filter(Boolean);
      const uses = new Set(own.map((bl) => bl!.floorFunctionIds?.[0] ?? 'commercial'));
      return uses.size > 1 ? 'mixed' : uses.has('commercial') ? 'commercial' : 'main';
    }
    const fl = building.detailing.type === 'basic' ? building.detailing.floors?.[0] : undefined;
    return fl?.functionId === 'commercial' ? 'commercial' : 'main';
  });
  const mainUseOptions = $derived(groupedUseOptions(ws.buildingFunctions, { withOwn: true, filter: (id) => id !== 'commercial' }));
  const mainUseName = $derived(t(ws.buildingFunctions.find((f) => f.id === mainUse)?.name ?? mainUse));
  /** Tiefe passt nicht zur Nutzung (Dok. 132 §4): Befund mit Vorschlag statt verzerrtem Grundriss */
  const depthHint = $derived.by((): string | null => {
    const w = building.footprint.type === 'polyline' ? building.footprint.width : null;
    const r = w ? useDepthRange(mainUse) : null;
    if (!w || !r) return null;
    if (w < r[0] - 0.05) return t('{use} needs at least {d} m depth; this building is {w} m deep.', { use: mainUseName, d: formatNumber(r[0], 1), w: formatNumber(w, 1) });
    if (w > r[1] + 0.05) return t('{use} works up to {d} m depth; this building is {w} m deep.', { use: mainUseName, d: formatNumber(r[1], 1), w: formatNumber(w, 1) });
    return null;
  });
  function setMainUse(v: string | null) {
    if (!v || v.startsWith('__') || locked || busy || v === mainUse) return;
    void ws.setMainUse(building.id, v);
  }
  function setGroundUse(mode: 'commercial' | 'main') {
    if (locked || busy || mode === groundUse) return;
    const v = mode === 'commercial' ? 'commercial' : mainUse;
    const hv: 'commercial' | 'apartments' = mode === 'commercial' ? 'commercial' : 'apartments';
    if (det) {
      void regenerate((b) => {
        const d = b.detailing as { blocks: { numberOfFloors: number; floorFunctionIds?: string[]; firstFloorHeight: number; floorHeight: number }[] };
        d.blocks.forEach((bl, i) => {
          if (section !== null && section !== i) return;
          const n = Math.max(1, bl.numberOfFloors);
          const ids = Array.from({ length: n }, (_, k) => bl.floorFunctionIds?.[k] ?? (k === 0 ? 'commercial' : 'apartments'));
          ids[0] = v;
          bl.floorFunctionIds = ids;
        });
        // EG-Höhe geht mit (Nutzer 01.12.2026: Wohnen im EG so hoch wie die Obergeschosse) – nur wenn danach alle Abschnitte
        // dieselbe EG-Nutzung haben (Geschosse aneinanderstoßender Abschnitte bleiben auf einer Höhe) und nur voreingestellte Höhen
        if (d.blocks.every((bl) => (bl.floorFunctionIds?.[0] ?? 'commercial') === v))
          d.blocks.forEach((bl) => {
            bl.firstFloorHeight = groundFloorHeightOnUseChange({ current: bl.firstFloorHeight, floorHeight: bl.floorHeight, to: hv, commercialHeight: DEFAULT_INPUTS.firstFloorHeight });
          });
      }, 'floors');
      return;
    }
    ws.update(building.id, (o) => {
      const d = (o as BuildingObject).detailing;
      if (d.type === 'basic' && d.floors?.length) {
        const fh = d.floors[1]?.height ?? 3;
        const height = groundFloorHeightOnUseChange({ current: d.floors[0]!.height, floorHeight: fh, to: hv, commercialHeight: FIRST_FLOOR_HEIGHT });
        d.floors[0] = { ...d.floors[0]!, functionId: v, height };
      }
      return o;
    });
  }

  /** ganzer Verbund gewählt bzw. Umriss des Verbunds in Bearbeitung (Dok. 69) */
  const wholeComplex = $derived(ws.selectedComplex.some((p) => p.id === building.id));
  const outlineEditing = $derived(ws.outlineEdit?.id === building.id);
  /** Verbund (Dok. 69): Teile eines zerlegten Polygons tragen dieselbe complexId */
  const complexParts = $derived.by(() => {
    const cid = (building.properties as { complexId?: string }).complexId;
    return cid ? ws.objects.filter((o) => o.type === 'building' && (o.properties as { complexId?: string }).complexId === cid).length : 0;
  });

  /** Vieleck-Punkthaus (Dok. 68 §5.3): Fächerteilung des einfachen Gebäudes */
  const fanUnits = $derived(building.detailing.type === 'basic' ? (building.detailing.fan?.units.length ?? 0) : 0);
  /** Windmühle (Dok. 69 §13): Grundrisse planbar */
  const pinwheel = $derived(!!pinwheelFan(building));
  function removeFan() {
    ws.update(building.id, (o) => {
      const d = (o as BuildingObject).detailing as Record<string, unknown>;
      delete d.fan;
      return o;
    });
  }

  function generateTypePlans() {
    void regenerate((b) => delete (b.properties as Record<string, unknown>).plainVolume, 'unit_mix', { targetUnitDistribution: { targetDistribution: $state.snapshot(target) } });
  }

  function removeTypePlans() {
    if (!det) return;
    const n = Math.max(...blocks.map((b) => b.numberOfFloors));
    const fh = sel?.floorHeight ?? 3;
    ws.update(building.id, (o) => {
      const b = o as BuildingObject;
      b.detailing = { type: 'basic', floors: basicFloors(n, mainUseOf(b), groundUseOf(b)).map((f, i) => (i === 0 ? f : { ...f, height: fh })), niaToGfaRatio: 0.8 };
      // bleibt ein Volumen: Längenänderungen teilen es nicht wieder automatisch (Dok. 63)
      b.properties = { ...b.properties, plainVolume: true } as typeof b.properties;
      return b;
    });
    notify.info(t('Undo with Ctrl/⌘ + Z.'), t('Division removed'));
  }
  // angezeigte Bezeichnung der Symbolwahlen (Zeiger/Fokus, sonst gewählt) – kommt aus PictoPicker
  let alignName = $state<string | undefined>();
  let roofName = $state<string | undefined>();
</script>

<div class="building-panel" aria-busy={busy}>
  <div class="field">
    <span class="lbl ic">{t('Use')}<span use:tooltip={{ text: t('Use'), description: t('Main use of the upper floors. Floor plans, core and key figures follow the use; single floors can still be changed in the floor list below (key U).') }} class="q"><Icon name="info" size={13} /></span></span>
    <Select size="small" stretch ariaLabel={t('Use')} value={mainUse} options={mainUseOptions} onchange={(v) => setMainUse(v)} disabled={locked || busy} />
    {#if depthHint}<Callout level="warning">{depthHint}</Callout>{/if}
  </div>

  {#if building.footprint.type === 'polyline' && !usePlan}
    <!-- Erschließung als Bildsymbole (Dok. 74 Stufe 3); „je Seite“ in der Gruppe „Maße“ -->
    <div class="field access">
      <div class="pick-head"><span class="lbl" use:tooltip={{ text: t('Access'), description: t('How the units are reached: automatic by depth, stair cores (Spänner), a gallery (Laubengang, 9.5–12 m depth) or, for straight buildings, a central corridor (Mittelgang, 15–18.5 m depth). The building is divided again.') }}>{t('Access')}</span>{#if buildingAccess === 'mixed'}<span class="pick-val">{t('Set per side')}</span>{/if}</div>
      <PictoPicker
        label={t('Access')}
        columns={straightLine ? 4 : 3}
        value={buildingAccess === 'mixed' ? undefined : (buildingAccess as string)}
        options={[
          { value: 'auto', icon: 'access-auto', label: t('Automatic') },
          { value: 'sp', icon: 'access-core', label: t('Stair access') },
          { value: 'lg', icon: 'access-gallery', label: t('Laubengang') },
          ...(straightLine ? [{ value: 'mg', icon: 'access-corridor', label: t('Mittelgang') }] : [])
        ]}
        disabled={locked || busy}
        onchange={(v) => setBuildingAccess(v as Access)}
      />
    </div>
  {/if}
  <Select
    ariaLabel={t('Select building section')}
    placeholder={t('Select building section')}
    stretch
    size="small"
    disabled={!blocks.length || locked}
    value={section}
    onchange={selectSection}
    options={[{ value: null, label: t('All sections') }, ...blocks.map((b, i) => ({ value: i, label: t('Section {n} ({span})', { n: i + 1, span: spanOf(b.typologyId) }) }))]}
  />

  {#if useVariants.length}
    <div class="field">
      <span class="lbl ic">{t(useOffice ? 'Fit-out variants' : 'Room mix variants')}<span class="muted">· {t('standard floor')}</span></span>
      <div class="variants" role="radiogroup" aria-label={t(useOffice ? 'Fit-out variants' : 'Room mix variants')}>
        {#each useVariants as v (String(v.value))}
          <button type="button" role="radio" aria-checked={v.current} class="variant-card" class:checked={v.current} disabled={locked || busy} aria-label={v.label} onclick={() => applyUseVariant(v.value)}>
            <span class="thumb">
              {#if v.sketch}
                {@const sv = sketchView(v.sketch)}
                <svg class="strip" viewBox="0 0 100 62.5" role="img" aria-label={v.label}>
                  {#each sv.rooms as r, i (i)}<polygon points={r.pts} fill={r.fill} stroke={PAL.graphite100} stroke-width="0.35" />{/each}
                  {#each sv.cores as c, i (i)}<polygon points={c} fill={CORE_FILL} stroke={PAL.graphite100} stroke-width="0.6" />{/each}
                </svg>
              {/if}
            </span>
            <span class="mix">{v.label}</span>
            <span class="area"><span class="wert">{#if v.sketch}{useOffice ? t('{n} workplaces', { n: v.sketch.workplaces }) : t('{n} rooms', { n: v.sketch.units })}{/if}</span>{#if v.current} · {t('Current')}{/if}</span>
          </button>
        {/each}
      </div>
    </div>
  {:else if targetIndex !== null && variants.length > 1}
    <div class="field">
      <span class="lbl ic">{t('Division variants')}<span class="muted">· {t('Section {n}', { n: targetIndex + 1 })}</span></span>
      <div class="variants" role="radiogroup" aria-label={t('Division variants')}>
        {#each variants as v (v.typologyId + '/' + v.variantId)}
          {@const sh = oriented.get(variantKey(v))}
          <button
            type="button"
            role="radio"
            aria-checked={v.current}
            class="variant-card"
            class:checked={v.current}
            disabled={locked || busy}
            aria-label="{mixLabel(v)} · {formatNumber(v.nia, -1)} m²"
            onclick={() => applyVariant(v)}
          >
            {#if sh && sh.outline.length}
              <span class="thumb"><PlanThumb shape={sh} {frame} order={ws.unitAreaSpans.map((a) => a.name)} label={mixLabel(v)} bar={v.current} walls={{ outer: cfg.outerWallThickness, inner: cfg.unitSeparatingWallThickness, core: cfg.shaftWallThickness }} /></span>
            {:else}
              <!-- Ersatz, solange die maßstäbliche Vorschau fehlt: Streifen in den Farben und Wänden der Vorschau (vorher das lila
                   Bild der Engine mit Zimmerzahlen, Nutzer 12.12.2026) -->
              {@const cells = stripCells(v)}
              <span class="thumb">
                <svg class="strip" viewBox="0 0 100 62.5" role="img" aria-label={mixLabel(v)}>
                  <defs>
                    <pattern id="strip-hatch-{uid}" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                      <rect width="3" height="3" fill={PAL.fog25} />
                      <line x1="0" y1="0" x2="0" y2="3" stroke={PAL.graphite50} stroke-width="0.6" />
                    </pattern>
                  </defs>
                  {#each cells as c, i (i)}
                    <rect x={c.x} y="19" width={c.w} height="24.5" fill={c.core ? `url(#strip-hatch-${uid})` : unitTypeColor(c.type, ws.unitAreaSpans.map((a) => a.name))} stroke={PAL.graphite100} stroke-width="0.6" />
                  {/each}
                  <rect x="8" y="19" width="84" height="24.5" fill="none" stroke={PAL.graphite100} stroke-width="1.4" />
                </svg>
              </span>
            {/if}
            <span class="mix">{mixLabel(v)}</span>
            <span class="area"><span class="wert">{formatNumber(v.nia, -1)} m²</span>{#if v.current} · {t('Current')}{/if}</span>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  <div class="row-field">
    <span class="lbl">{t('Floors')}</span>
    <NumberStepper value={floors} min={1} max={20} label={t('Floors')} size="sm" disabled={locked || busy} onchange={setFloors} />
  </div>
  {#if highRise}
    <!-- Herleitung als Tooltip, sichtbar nur die Zeile (Panel-Inhalt 17.12.2026) -->
    <Callout level="info"><span class="has-hint" use:tooltip={{ text: t('High-rise'), description: t('High-rise: top floor level {h} m above ground (limit {limit} m). PLOTRA plans it with a high-rise core: without sprinkler at a gallery access and in central corridor sections up to about 28 m (safety stairwell and fire-fighting lift at an open gallery), otherwise with sprinkler (safety stairwell with lobby); with up to {n} storeys the section stays below the limit.', { h: formatNumber(highRise.level, 1), limit: HIGH_RISE_LIMIT, n: highRise.maxFloors }) + (highRiseWegC ? ' ' + t('Up to 30 m, central corridors from 34 m long get two stairwells without sprinkler instead, gallery accesses from 40 m two stairwells with only one lift core, point houses a scissor stair with two stairwells in the core (state high-rise guideline).') : '') + (highRiseNeeds ? ` ${highRiseNeeds} ${t('The presentation sheet “High-rise” lists the requirements.')}` : '') }}>{t('High-rise: top floor {h} m (limit {limit} m)', { h: formatNumber(highRise.level, 1), limit: HIGH_RISE_LIMIT })}</span></Callout>
  {/if}

  {#if lineLength !== null}
    <div class="row-field">
      <span class="lbl" use:tooltip={{ text: t('Length'), description: t('Length of the building along its reference line. The end point moves; the building is divided again. You can also drag an end point in the scene.') }}>{t('Length')}</span>
      <NumberStepper value={Math.round(lineLength * 10) / 10} min={5} max={300} step={1} decimals={1} label={t('Length')} size="sm" disabled={locked || busy} onchange={setLength} />
    </div>
  {/if}

  <!-- Darstellung (Nutzer 01.12.2026): einfach = weißer Baukörper mit Wohnungsteilung, detailliert = Fassade und Material -->
  <div class="field">
    <div class="pick-head">
      <span class="lbl"
        >{t('Display')}
        <span use:tooltip={{ text: t('Display'), description: t('Simple: white massing with the apartment division as a fine line. Detailed: facade with windows and material; shown while the facade is switched on.') }} class="q"><Icon name="info" size={13} /></span></span
      >
      {#if detail === 'detailliert'}<button type="button" class="detail-link" onclick={() => { ws.viewMode = '3d'; ws.facadeEditorOpen = true; }}>{t('Design facade')} …</button>{/if}
    </div>
    <SegmentedControl
      label={t('Display')}
      stretch
      value={detail}
      onchange={(v) => ws.setBuildingDetail(building.id, v as BuildingDetail)}
      options={[
        { value: 'einfach', label: t('Simple') },
        { value: 'detailliert', label: t('Detailed') }
      ]}
    />
  </div>

  <div class="field">
    <div class="pick-head"><span class="lbl">{t('Roof')} <span use:tooltip={{ text: t('Roof'), description: t('The roof shapes the building in the scene and the sun simulation and counts for the setback areas (< 70°: one third of its height). It adds floor area only when the roof storey is used.') }} class="q"><Icon name="info" size={13} /></span></span><span class="pick-val">{roofName}</span></div>
    <PictoPicker
      label={t('Roof')}
      columns={3}
      bind:shown={roofName}
      value={roofType as string}
      options={roofOptions()}
      disabled={locked || busy}
      onchange={(v) => setRoof(v as any)}
    />
  </div>

  <div class="field">
    <div class="pick-head">
      <span class="lbl"
        >{t('Plasticity')}
        <span use:tooltip={{ text: t('Plasticity'), description: t('Facade projections and recesses at unit boundaries: light – one unit per section steps 0.9 m forward; strong – additionally one unit steps 1.0 m back for a balcony niche. Applied when the type plans are generated.') }} class="q"><Icon name="info" size={13} /></span></span
      >
    </div>
    <SegmentedControl
      label={t('Plasticity')}
      stretch
      value={plasticity}
      onchange={(v) => setPlasticity(v as 'off' | 'light' | 'strong')}
      options={[
        { value: 'off', label: t('Off') },
        { value: 'light', label: t('Slight') },
        { value: 'strong', label: t('Strong') }
      ]}
    />
  </div>

  <div class="field">
    <div class="pick-head">
      <span class="lbl"
        >{t('Ground floor')}
        <span use:tooltip={{ text: t('Ground floor'), description: t('Use of the ground floor: commercial units or apartments. With a section selected only that section changes, otherwise all sections. The unit division is updated.') }} class="q"><Icon name="info" size={13} /></span></span
      >
      {#if groundUse === 'mixed'}<span class="pick-val">{t('mixed')}</span>{/if}
    </div>
    <SegmentedControl
      label={t('Ground floor')}
      stretch
      value={groundUse === 'mixed' ? '' : groundUse}
      onchange={(v) => setGroundUse(v as 'commercial' | 'main')}
      options={[
        { value: 'main', label: mainUse === 'apartments' ? t('Residential') : mainUseName },
        { value: 'commercial', label: t('Commercial') }
      ]}
    />
  </div>

  {#if outlineEditing}
    <div class="complex-box">
      <div class="complex-actions">
        <span use:tooltip={{ text: t('Divide into parts again'), description: t('Outline of the building complex: drag the corners, then divide it again into parts.') }}>
          <Button variant="primary" size="small" icon="check" loading={busy} disabled={locked} onclick={() => void ws.finishComplexOutline()}>{t('Divide into parts again')}</Button>
        </span>
        <Button variant="ghost" size="small" disabled={busy} onclick={() => ws.cancelComplexOutline()}>{t('Cancel')}</Button>
      </div>
    </div>
  {:else if complexParts > 1}
    <div class="complex-box">
      <p class="roof-note"><span class="has-hint" use:tooltip={{ text: t('Building complex'), description: t('Part of a building complex ({n} parts): joints carry no gable, abutting facades no windows.', { n: complexParts }) }}>{t('Part of a building complex ({n} parts)', { n: complexParts })}</span></p>
      <div class="complex-actions">
        <Button size="small" icon="link" selected={wholeComplex} onclick={() => (wholeComplex ? ws.selectPartOnly() : ws.selectComplex(building.id))}
          >{wholeComplex ? t('Select this part only') : t('Select whole building complex')}</Button
        >
        <Button size="small" icon="pencil" disabled={locked || busy || ws.readOnly} onclick={() => ws.startComplexOutline(building.id)}>{t('Edit outline of the complex')}</Button>
      </div>
    </div>
  {/if}

  <!-- Gruppen (Dok. 74 Stufe 3): Piktogramm und Kurzfassung im Kopf, standardmäßig zu -->
  <div class="groups">
    <Disclosure id="bp-dims" icon="floor-height" title={t('Building dimensions')} summary={`${building.footprint.type === 'polyline' ? formatNumber(width, 1) + ' m · ' : rect ? formatNumber(rect.depth, 1) + ' × ' + formatNumber(rect.length, 1) + ' m · ' : ''}${formatNumber(floorHeight, 1)} m ${t('floor height')}`}>
      {#if building.footprint.type === 'polyline'}
        <Slider label={t('Building depth')} unit="m" value={width} min={6} max={30} step={0.5} decimals={1} disabled={locked || busy} onchange={setWidth} />
        {#if det && sides.length >= 2}
          <div class="field">
            <div class="row-field">
              <span class="lbl" use:tooltip={{ text: t('Depth per side'), description: t('Each side of the building can have its own depth, e.g. a 12 m north wing and a 14 m south wing. Corners between different depths are mitred; gallery access is possible at 9.5–12 m depth.') }}>{t('Depth per side')}</span>
              {#if ownDepths}
                <IconButton shape="square" size="small" variant="ghost" icon="undo" label={t('Reset depths')} disabled={locked || busy} onclick={resetSideDepths} />
              {/if}
            </div>
            {#each sides as sd, i (i)}
              <div class="side-row">
                <span class="side-lbl">{t('Side {n}', { n: i + 1 })} · {sd.dir} · {formatNumber(sd.length, 0)} m</span>
                <div class="side-ctrl">
                <NumberStepper size="sm" value={sd.depth} min={6} max={30} step={0.5} decimals={1} disabled={locked || busy} onchange={(v) => setSideDepth(i, v)} />
                {#if lgPossible(sd.depth)}
                <Select
                  size="small"
                  ariaLabel={t('Access')}
                  value={accessValue(sd)}
                  disabled={locked || busy}
                  options={[
                    { value: 'auto', label: t('Automatic') },
                    { value: 'lg', label: t('Laubengang') },
                    { value: 'sp', label: t('Stair access') }
                  ]}
                  onchange={(v) => setSideAccess(i, v as 'auto' | 'lg' | 'sp')}
                />
                {/if}
                </div>
              </div>
            {/each}
            {#if sides.some((sd) => !lgPossible(sd.depth))}
              <!-- statt gesperrter Auswahlfelder einmal der Grund, warum es dort keine Wahl der Erschließung gibt -->
              <p class="side-note">{t('Gallery access only at 9.5–12 m depth')}</p>
            {/if}
          </div>
        {/if}
      {:else if rect}
        <Slider label={t('Building depth')} unit="m" value={rect.depth} min={4} max={40} step={0.5} decimals={1} disabled={locked || busy} onchange={(v) => setRect({ depth: v })} />
        <Slider label={t('Length')} unit="m" value={rect.length} min={4} max={120} step={0.5} decimals={1} disabled={locked || busy} onchange={(v) => setRect({ length: v })} />
      {/if}
  <Slider label={t('Floor height')} unit="m" value={floorHeight} min={2} max={6} step={0.1} decimals={1} disabled={locked || busy || building.detailing.type === 'volume'} onchange={setFloorHeight} />

  {#if building.footprint.type === 'polyline'}
    <div class="field">
      <!-- Wahl als Segmentschiene, die gewählte (oder angezeigte) Option als Wert rechts in der Kopfzeile -->
      <div class="pick-head"><span class="lbl">{t('Alignment')}</span><span class="pick-val">{alignName}</span></div>
      <PictoPicker
        label={t('Alignment')}
        compact
        bind:shown={alignName}
        value={alignment as string}
        options={[
          { value: 'left', icon: 'align-left', label: t('Left') },
          { value: 'center', icon: 'align-center', label: t('Center') },
          { value: 'right', icon: 'align-right', label: t('Right') }
        ]}
        disabled={locked || busy}
        onchange={(v) => setAlignment(v as Alignment)}
      />
    </div>
  {/if}

      {#if roof.type !== 'flat'}
      {#snippet pitchGlyph()}<Glyph kind="pitch" value={roof.angle} roof={roof.type as any} size={22} />{/snippet}
      <Slider
        label={t('Roof pitch')}
        unit="°"
        lead={pitchGlyph}
        value={roof.angle}
        min={ROOF_DEFAULTS.minAngle}
        max={ROOF_DEFAULTS.maxAngle}
        step={1}
        decimals={0}
        disabled={locked}
        onchange={(v) => setRoofField('angle', v)}
      />
      {#if roof.type === 'truncatedGable'}
        <Slider label={t('Cap height')} unit="m" value={roof.capHeight} min={ROOF_DEFAULTS.minCap} max={ROOF_DEFAULTS.maxCap} step={0.1} decimals={1} disabled={locked} onchange={(v) => setRoofField('capHeight', v)} />
      {/if}
      {#if roofFlippable(roof.type)}
        <span use:tooltip={{ text: t('Flip slope'), description: t('Let the roof rise towards the other facade instead.') }}>
          <Toggle checked={!!(roof as any).flipped} label={t('Flip slope')} disabled={locked} onchange={(v) => setRoofField('flipped', v)} />
        </span>
      {:else if roof.type === 'gable' || roof.type === 'truncatedGable'}
        <span use:tooltip={{ text: t('Ridge across the building'), description: t('Turn the roof a quarter turn: the ridge runs across the building and the gables sit in the facades.') }}>
          <Toggle checked={roof.rotated} label={t('Ridge across the building')} disabled={locked} onchange={(v) => setRoofField('rotated', v)} />
        </span>
      {/if}
      <span use:tooltip={{ text: t('Use roof storey'), description: t('Use the space under the pitched roof as a storey. Floor area with a clear height of at least 1.5 m counts as roof storey in the key figures (GFA, not FAR); living area according to WoFlV. Whether it is a full storey under state law is not checked.') }}>
        <Toggle checked={!!roof.attic} label={t('Use roof storey')} disabled={locked} onchange={(v) => setRoofField('attic', v)} />
      </span>
      {#if roof.attic}
        <div class="field">
          <span class="lbl" use:tooltip={{ text: t('Roof windows'), description: t('Light for the roof storey on every window axis of the facade: dormers or roof windows. Visible with the facade display.') }}>{t('Roof windows')}</span>
          <SegmentedControl
            label={t('Roof windows')}
            stretch
            value={atticWinOf(roof)}
            onchange={(v) => !locked && setRoofField('atticWin', v)}
            options={[
              { value: 'dormer', label: t('Dormers') },
              { value: 'skylight', label: t('Roof windows') },
              { value: 'none', label: t('None') }
            ]}
          />
        </div>
        {#if attic}
          {#if attic.gross < 1}
            <p class="roof-note warn">{t('The roof is too flat or too narrow for a usable roof storey.')}</p>
          {:else}
            <Rows>
              <Row label={t('Roof storey')} hint={t('Roof storey: {gross} m² floor area with clear height ≥ {h} m, {living} m² living area (WoFlV), max. clear height {max} m.', { gross: Math.round(attic.gross), h: formatNumber(ATTIC_MIN_CLEAR, 1), living: Math.round(attic.living), max: formatNumber(attic.maxClear, 1) })} value={`${formatNumber(attic.gross, 0)} m²`} />
              <Row label={t('Living area (WoFlV)')} value={`${formatNumber(attic.living, 0)} m²`} />
              <Row label={t('Max. clear height')} value={`${formatNumber(attic.maxClear, 1)} m`} />
            </Rows>
          {/if}
        {/if}
      {/if}
      {/if}
    </Disclosure>
    <Disclosure id="bp-uses" icon="layers" title={t('Uses per floor')} summary={buildingUseNames}>
      <FloorUseList {building} />
    </Disclosure>
    <Disclosure id="bp-stack" icon="stagger" title={t('Floor stacking')} summary={t('Set-back, projection, twist')}>
      <StackCard {building} floors={buildingFloors(building)} {locked} />
    </Disclosure>
    {#if !usePlan}
      <Disclosure id="bp-mix" icon="units" title={t('Unit mix')} summary={`${target.filter((d) => d.percentage > 0).length} ${t('types')}`}>
        <UnitDistributionTable spans={ws.unitAreaSpans} {target} {current} onchange={setTarget} />
      </Disclosure>
    {/if}
  </div>

  <!-- Kennzahlen beschriftet (02.12.2026): BGF · NUF · WE statt nur Symbol; voller Name im Tooltip -->
  <div class="stats" title={totals.approximate ? t('(est.)') : undefined}>
    <span use:tooltip={{ text: t('Gross floor area') }}><span class="stat-lbl">{t('GFA')}</span><b class="hk-num">{formatNumber(totals.gfa, -1)}</b> <span class="hk-unit">m²</span></span>
    <span use:tooltip={{ text: t('Net internal area') }}><span class="stat-lbl">{t('NIA')}</span><b class="hk-num">{formatNumber(totals.nia, -1)}</b> <span class="hk-unit">m²</span></span>
    {#if usePlan}
      <!-- Büro: Arbeitsplätze, Beherbergung: Zimmer – über alle Geschosse aus den Grundrissen -->
      <span use:tooltip={{ text: t(useOffice ? 'Workplaces' : 'Rooms') }}><span class="stat-lbl">{t(useOffice ? 'WP (abbr.)' : 'Rooms')}</span><b class="hk-num">{useOffice ? Math.round(usePlan.workplaces) : usePlan.rooms}</b></span>
    {:else}
      <span use:tooltip={{ text: t('Units') }}><span class="stat-lbl">{t('Units (abbr.)')}</span><b class="hk-num">{totals.units}</b>{#if totals.approximate}<span class="hk-unit">≈</span>{/if}</span>
    {/if}
  </div>

  <div class="footer">
    <span class="grow" use:tooltip={{ text: t('Regenerate type plans from the current generative settings.'), placement: 'top' }}>
      <Button variant="secondary" stretch loading={busy} disabled={locked} onclick={generateTypePlans}>{t('Divide again')}</Button>
    </span>
    <!-- wie im Generator: Entfernen als leiser Textlink unter dem Hauptknopf, nicht als gleichrangiges Symbol daneben -->
    {#if fanUnits && !locked}
      <!-- Art der Teilung als Tooltip am Link statt als Absatz -->
      <button type="button" class="text-link" disabled={busy} use:tooltip={{ text: t('Remove division'), description: pinwheel ? t('{n} units per floor as a pinwheel around a central core (point house), each along one side of the core. Calculate the floor plans in the step “Floor plans”.', { n: fanUnits }) : t('{n} units per floor as a fan around a central core (point house). Floor plans for fan divisions follow later.', { n: fanUnits }), placement: 'top' }} onclick={removeFan}>{t('Remove division')}</button>
    {/if}
    {#if det && !locked}
      <button type="button" class="text-link" disabled={busy} onclick={removeTypePlans}>{t('Remove division')}</button>
    {/if}
  </div>
</div>

<style>
  .detail-link {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  @media (hover: hover) and (pointer: fine) {
  .detail-link:hover {
    color: var(--tinte);
  }
}
  /* Website-Sprache (18.11.2026): Feldnamen Geist gedämpft, Werte Geist Mono Variable, Varianten gewählt mit Fliederhauch und
     violettem Innenring, Abschnitte mit Haarlinie, Textlinks Violett. */
  /* je Seite zwei Zeilen: Beschriftung in voller Breite, darunter Tiefe und Erschließung */
  .side-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .side-row + .side-row {
    margin-top: 4px;
  }
  .side-ctrl {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
  }
  .side-lbl {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .side-note {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
    margin-top: 4px;
  }
  .pick-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .pick-val {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  /* leiser Entfernen-Link: Tinte 2 mit dauerhafter, dezenter Unterstreichung, damit er als Link lesbar bleibt */
  .text-link {
    align-self: flex-start;
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    text-decoration: underline;
    text-decoration-color: var(--linie-knopf);
    text-underline-offset: 3px;
    transition: color var(--p-dauer-bedien) var(--p-kurve-aus), text-decoration-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .text-link:hover:not(:disabled) {
    color: var(--tinte);
    text-decoration-color: currentColor;
  }
}
  .text-link:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
    border-radius: var(--r-marke);
  }
  .complex-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .complex-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .roof-note {
    margin: 0;
    font-size: var(--p-text-klein);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .roof-note.warn {
    color: var(--ui-warn-text);
  }
  .has-hint {
    text-decoration: underline dotted var(--fog);
    text-underline-offset: 3px;
    cursor: help;
  }
  .building-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .row-field {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .lbl {
    font-size: var(--fs-wert);
    color: var(--tinte-2);
  }
  .lbl.ic {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .lbl.ic :global(.glyph) {
    color: var(--tinte);
  }
  .q {
    color: var(--ui-text-3);
    cursor: help;
  }
  .muted {
    color: var(--ui-text-3);
    font-weight: var(--p-gewicht-normal);
    margin-left: 4px;
  }
  .variants {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
    max-height: 258px;
    overflow-y: auto;
    padding: 1px 2px 1px 1px;
  }
  /* Variante ohne Rahmen (kein Kasten im Schwebepanel): nur das Vorschaubild auf hellem Grund;
     gewählt = Auswahlrahmen (Fliederhauch mit violetter Kante) */
  .variant-card {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    padding: 4px;
    border: 0;
    border-radius: var(--r-kasten);
    background: transparent;
    text-align: left;
    cursor: pointer;
    transition: box-shadow var(--p-dauer-bedien) var(--p-kurve-aus), background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .variant-card:hover:not(:disabled):not(.checked) .thumb {
    box-shadow: inset 0 0 0 1px var(--linie-knopf);
  }
}
  /* gewählt wie jede Karte: weiß mit 2-px-Petrol-Kante */
  .variant-card.checked {
    background: var(--white);
    box-shadow: var(--wahl-kante);
  }
  .variant-card:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .variant-card:disabled {
    opacity: 0.55;
    cursor: default;
  }
  .variant-card .thumb {
    width: 100%;
    height: auto;
    aspect-ratio: 16 / 10;
    border-radius: var(--r-kasten);
    background: var(--frost-10);
    display: block;
    transition: box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
    overflow: hidden;
  }
  .variant-card .thumb .strip {
    display: block;
    width: 100%;
    height: 100%;
  }
  .variant-card .mix {
    padding: 0 2px;
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    line-height: var(--p-zeile-eng);
    text-wrap: balance;
  }
  .variant-card .area {
    padding: 0 2px 2px;
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  .variant-card .area .wert {
    font-weight: var(--p-gewicht-normal);
  }
  /* Abschnitt ohne Fläche: nur die Haarlinie über dem Aufklapper trennt */
  .groups {
    display: flex;
    flex-direction: column;
  }
  .stats {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .stats > span {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    min-width: 0;
    white-space: nowrap;
  }
  /* Einheit als Token (vorher 0,92 em aus ui.css = 11,04 px) */
  .stats .hk-unit {
    font-size: var(--p-text-mini);
  }
  .stats b {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .stat-lbl {
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  .footer {
    display: flex;
    flex-direction: column;
    gap: 8px;
    position: sticky;
    bottom: -16px;
    background: var(--white);
    padding: 12px 0 4px;
  }
  .grow {
    flex: 1;
    min-width: 0;
    display: flex;
  }
  .grow :global(.btn) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
