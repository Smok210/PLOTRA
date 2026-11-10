/**
 * Deutscher Kurzbericht `out/realism/BASELINE.md` aus der Baseline (AP-10). Rein und deterministisch: keine
 * Zeitstempel (die stehen nur im Laufprotokoll `run-log.json`).
 */
import { KS_TARGET_TYPES, type CaseRun, type DistCompare, type StateBaseline, TARGETS } from './benchmark';

export interface BaselineDoc {
  schema: string;
  generator: { goldenHashesSha256: string; rulesVersion: string; profileHashes: Record<string, string> };
  reference: { priorsSha256: string; accessPriorsSha256: string; source: string; licence: string; attribution_de: string; apartments: number; sites: number };
  settings: { topVariants: number; shaftMinAreaM2: number; atShaftThresholdM: number; topPatterns: number };
  cases: CaseRun[];
  states: Record<string, StateBaseline>;
}

const num = (x: number | null | undefined, d = 2): string => (x === null || x === undefined ? '–' : x.toFixed(d).replace('.', ','));
const pct = (x: number | null | undefined): string => (x === null || x === undefined ? '–' : `${Math.round(x * 100)} %`);
/** Prozent mit einer Nachkommastelle (kleine Musteranteile). */
const pct1 = (x: number | null | undefined): string => (x === null || x === undefined ? '–' : `${(Math.round(x * 1000) / 10).toFixed(1).replace('.', ',')} %`);
const int = (x: number): string => String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const yes = (b: boolean | null | undefined): string => (b === null || b === undefined ? '–' : b ? 'ja' : '**nein**');

function deOrCh(c: { areaDE: DistCompare | null; areaCH: DistCompare | null }): DistCompare | null {
  return c.areaDE ?? c.areaCH;
}

export function renderReport(doc: BaselineDoc): string {
  const S = Object.keys(doc.states).sort((a, b) => (a === 'SN' ? -1 : b === 'SN' ? 1 : a < b ? -1 : 1));
  const st = (s: string) => doc.states[s] as StateBaseline;
  const L: string[] = [];
  const row = (...cells: (string | number)[]) => L.push(`| ${cells.join(' | ')} |`);

  L.push('# Realismus-Benchmark: Baseline des heutigen Stands (AP-10)');
  L.push('');
  L.push('Erzeugt von `npm run bench:realism` (`app/test/realism/`), Entwurf: `design/datensaetze-integration.md` §1.4 und §3 AP-10.');
  L.push('Diese Datei wird **generiert**; Änderungen gehören in `app/test/realism/report.ts`. Maschinenlesbar: `baseline.json`.');
  L.push('');
  L.push('Kennzeichnung: **FAKT** = Messung dieses Laufs; **ANNAHME** = Entwurfsentscheidung des Benchmarks (Abschnitt „Annahmen und Grenzen“).');
  L.push('Das Benchmark misst **Ähnlichkeit zur Schweizer Praxis nach DE-Korrektur, nicht Qualität**. Ein Abstand ist ein Hinweis, kein Fehler (§1.4).');
  L.push('');
  L.push('## Grundlage');
  L.push('');
  L.push(`- Generator-Stand (das Benchmark ändert ihn nicht): Golden-Hashes \`app/test/golden/hashes.json\` sha256 \`${doc.generator.goldenHashesSha256.slice(0, 16)}…\`, Regelwerk ${doc.generator.rulesVersion}.`);
  L.push(`- Fälle: Golden Floors G1–G6 × ${S.join('/')} mit \`generateSync\`; gemessen werden die Wohnungen der **Top-${doc.settings.topVariants}-Varianten** je Fall (§1.4). G6 ist absichtlich unlösbar und liefert keine Wohnungen.`);
  L.push(`- Referenz: \`research/derived/priors.json\` (sha256 \`${doc.reference.priorsSha256.slice(0, 16)}…\`) und \`access-priors.json\` (sha256 \`${doc.reference.accessPriorsSha256.slice(0, 16)}…\`), Quelle ${doc.reference.source}, ${doc.reference.licence}, ${int(doc.reference.apartments)} Wohnungen aus ${int(doc.reference.sites)} Sites.`);
  L.push(`- Quellenvermerk: ${doc.reference.attribution_de}`);
  L.push('- Interne MSD-Artefakte (CC BY-SA 4.0) werden nicht verwendet.');
  L.push('');
  for (const s of S) {
    const b = st(s);
    L.push(`- ${s}: ${b.units} Wohnungen in den Top-3-Varianten (${b.uniqueUnits} verschiedene Ableitungen), Typen ${Object.entries(b.unitTypes).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
  }
  L.push('');

  // ------------------------------------------------------------------ Kurzfassung
  L.push('## Ergebnis in Kürze (FAKT, Ziele ANNAHME nach §1.4)');
  L.push('');
  row('Kennzahl', 'Ziel', ...S.flatMap((s) => [s, `${s} erfüllt`]));
  row('---', '---', ...S.flatMap(() => ['---:', '---']));
  for (const t of KS_TARGET_TYPES) {
    row(`D_KS Fläche ${t} (DE-skaliert, alle Zi)`, `≤ ${num(TARGETS.ksMax)}`, ...S.flatMap((s) => {
      const r = st(s).rooms.find((x) => x.type === t);
      const c = r ? (r.pooled.areaDE ?? r.pooled.areaCH) : null;
      if (!r) return [t === 'KUECHE' ? 'keine geschlossene Küche erzeugt (n 0)' : 'n 0', '–'];
      // Fixer round 1: D_KS against the reference cut off at the DE minimum area; in brackets the uncensored value and
      // its floor (mass of the scaled reference below the minimum area, unreachable for any valid plan)
      const raw = c && c.ksUncensored !== undefined ? ` [ungekürzt ${num(c.ksUncensored)}, Untergrenze ${num(c.ksFloor)}]` : '';
      return [c ? `${num(c.ks)} (n ${c.n})${raw}` : '–', yes(r.pooled.ksTargetMet)];
    }));
  }
  row('GED-Nähe Median (nächstes P1-Muster gleicher Zi, Vergleichsform)', `≥ ${num(TARGETS.gedSimilarityMedianMin)}`, ...S.flatMap((s) => [num(st(s).graphs.pooled.gedSimilarity?.p50), yes(st(s).graphs.gedTargetMet)]));
  row('GED-Nähe Median (Graph wie erzeugt, WOHNKUECHE ein Knoten)', `≥ ${num(TARGETS.gedSimilarityMedianMin)}`, ...S.flatMap((s) => [num(st(s).graphsRaw.pooled.gedSimilarity?.p50), yes(st(s).graphsRaw.gedTargetMet)]));
  row('Musterabdeckung (WL-Hash in Top-50 der Referenz, Vergleichsform / wie erzeugt)', 'Trend ↑', ...S.flatMap((s) => [`${pct(st(s).graphs.pooled.coverageTop50)} / ${pct(st(s).graphsRaw.pooled.coverageTop50)}`, '–']));
  row('Bad am Schacht (≤ 0,5 m, Raumpolygon; Geschosse mit Schacht)', `≥ ${pct(TARGETS.bathAtShaftMin)} (D5)`, ...S.flatMap((s) => [pct(st(s).wet.wet[0]?.genAtShaftShareGivenShaft), yes(st(s).wet.bathTargetMet)]));
  row('Grundrate SCHLAFEN/ZIMMER am Schacht (≤ 0,5 m; Geschosse mit Schacht)', `≤ ${pct(TARGETS.baseRateMax)} (D5)`, ...S.flatMap((s) => [pct(st(s).wet.baseRate.genGivenShaft), yes(st(s).wet.baseTargetMet)]));
  row('WC-Fläche größtes WC (Netto)', `≤ ${num(TARGETS.wcMaxM2)} m² (D3)`, ...S.flatMap((s) => [st(s).wc.n ? `${num(st(s).wc.maxM2)} m² (n ${st(s).wc.n})` : 'kein WC erzeugt (n 0)', st(s).wc.n ? yes(st(s).wc.targetMet) : 'nicht geprüft']));
  row('Abstellbilanz: gezählt ≥ 80 % des Ziels (Anteil Wohnungen, D1)', `Ziel ${num(st(S[0] as string).storage.targetM2, 1)} m²`, ...S.flatMap((s) => {
    const b = st(s).storage;
    return [b.n ? `${pct(b.meetsWarnShare)} (Median ${num(b.countedM2?.p50, 1)} m², n ${b.n})` : 'keine Bilanz (n 0)', '–'];
  }));
  row('Abstellraum/HWR separat · HWR · Nische/Einbauschrank (Anteil Wohnungen, D1)', 'Trend ↑', ...S.flatMap((s) => {
    const b = st(s).storage;
    return [`${pct(b.separateRoomShare)} · ${pct(b.hwrShare)} · ${pct(b.nicheShare)}`, '–'];
  }));
  row('Verkehrsflächenanteil Median / p90', `${num(TARGETS.circMedian[0])}–${num(TARGETS.circMedian[1])} / ≤ ${num(TARGETS.circP90Max)}`, ...S.flatMap((s) => {
    const c = st(s).unit.circPooled;
    return [`${num(c?.gen?.p50, 3)} / ${num(c?.gen?.p90, 3)}`, yes(st(s).unit.circTargetMet)];
  }));
  row('Fallback-Anteil (alle ausgewählten Varianten)', `≤ ${pct(TARGETS.fallbackMax)} (M4)`, ...S.flatMap((s) => [pct(st(s).fallback.shareAllSelected), yes(st(s).fallback.targetMet)]));
  row('Durchgangszimmer (C-H3-Verstöße)', '0', ...S.flatMap((s) => [pct(st(s).ch3.violationShare), yes(st(s).ch3.targetMet)]));
  L.push('');

  // ------------------------------------------------------------------ Befunde
  L.push('### Größte Abweichungen der Raumflächen (D_KS gegen DE-skalierte Referenz, Zellen mit n ≥ 3)');
  L.push('');
  for (const s of S) {
    const cells = st(s).rooms.flatMap((r) => r.byZi.map((c) => ({ t: r.type, c, d: deOrCh(c) })))
      .filter((x) => x.d && x.d.ks !== null && x.c.n >= 3)
      .sort((a, b) => (b.d!.ks as number) - (a.d!.ks as number) || (a.t < b.t ? -1 : 1) || a.c.zi - b.c.zi)
      .slice(0, 6);
    L.push(`- ${s}: ${cells.map((x) => {
      const ref = x.d!.ref?.p50;
      const gen = x.d!.gen?.p50;
      const dir0 = ref !== undefined && gen !== undefined && gen !== null && ref !== null ? (gen > ref ? 'zu groß' : 'zu klein') : '';
      // D1: the storage room is sized to the project target (5,0 m²), not to the Swiss Reduit – larger by intent
      const dir = x.t === 'ABSTELL' && dir0 === 'zu groß' ? 'größer als CH-Reduit, erwartet nach D1-Ziel' : dir0;
      return `${x.t} ${x.c.zi} Zi D_KS ${num(x.d!.ks)} (Median ${num(gen, 1)} gegen ${num(ref, 1)} m², ${dir}, n ${x.c.n})`;
    }).join('; ')}.`);
  }
  L.push('');

  // ------------------------------------------------------------------ Raumflächen gepoolt
  L.push('## Raumflächen je Typ, alle Zimmerzahlen (FAKT)');
  L.push('');
  L.push('D_KS = Kolmogorow–Smirnow-Abstand, W₁ = Wasserstein-Abstand in m², jeweils gegen die mit der Zahl der generierten Räume je Zi gewichtete Mischung der Referenzen. „außerhalb“ = Anteil unter p10 / über p90 der Referenz (erwartet je 10 %). DE = Referenz auf das zweistufige DE-Ziel skaliert (nur Typen des DE-Raumprogramms) und an der DE-Mindestfläche abgeschnitten (Masse darunter liegt auf der Mindestfläche, ANNAHME seit Fixer-Runde 1); „D_KS DE ungekürzt“ = gegen die rein skalierte Referenz, „Untergrenze“ = deren Masse unter der Mindestfläche, die kein zulässiger Grundriss unterschreiten kann. Küchen nur geschlossen (K3).');
  L.push('');
  for (const s of S) {
    L.push(`**${s}**`);
    L.push('');
    row('Typ', 'n', 'Median gen. m²', 'D_KS CH', 'W₁ CH', 'D_KS DE', 'W₁ DE', 'D_KS DE ungekürzt', 'Untergrenze', 'unter p10 / über p90 (DE, sonst CH)');
    row('---', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:');
    for (const r of st(s).rooms) {
      const ch = r.pooled.areaCH;
      const de = r.pooled.areaDE;
      const o = de ?? ch;
      const gen = ch?.gen?.p50 ?? r.byZi.find((c) => c.genAreaOnly)?.genAreaOnly?.p50;
      row(r.type, r.n, num(gen, 1), num(ch?.ks), num(ch?.w1, 1), num(de?.ks), num(de?.w1, 1), num(de?.ksUncensored), num(de?.ksFloor), o ? `${pct(o.below)} / ${pct(o.above)}` : 'kein Prior');
    }
    L.push('');
  }

  // ------------------------------------------------------------------ Raumflächen je Zi
  L.push('## Raumflächen je Typ und Zimmerzahl (FAKT)');
  L.push('');
  L.push('Median generiert gegen Median der Referenz (CH-Rohwert und DE-Ziel). Zellen mit kleinem n sind nur Hinweise. WOHNKUECHE hat keinen Prior; in Klammern steht die Summe der Mediane bzw. DE-Ziele von WOHNEN und KUECHE (grobe Plausibilität, ANNAHME).');
  L.push('');
  for (const s of S) {
    L.push(`**${s}**`);
    L.push('');
    row('Typ', 'Zi', 'n', 'gen. p10 / p50 / p90', 'CH p50', 'DE-Ziel', 'D_KS DE', 'W₁ DE', 'außerhalb p10–p90', 'Breite < CH-p10', `Seitenverh. > maxAspect`);
    row('---', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:');
    for (const r of st(s).rooms) {
      for (const c of r.byZi) {
        const d = deOrCh(c);
        const g = c.areaCH?.gen ?? c.genAreaOnly;
        row(r.type, c.zi, `${c.n}${c.openKitchensExcluded ? ` (+${c.openKitchensExcluded} offen)` : ''}`, g ? `${num(g.p10, 1)} / ${num(g.p50, 1)} / ${num(g.p90, 1)}` : '–',
          c.sumWohnenKueche ? `(Σ W+K ${num(c.sumWohnenKueche.chP50M2, 1)})` : num(c.areaCH?.ref?.p50, 1),
          c.areaDE ? num(c.areaDE.targetM2, 1) : c.sumWohnenKueche ? `(Σ W+K ${num(c.sumWohnenKueche.deTargetM2, 1)})` : '–', c.areaDE ? num(c.areaDE.ks) : c.areaCH ? `(CH ${num(c.areaCH.ks)})` : '–',
          c.areaDE ? num(c.areaDE.w1, 1) : '–', d ? pct(d.outside) : 'kein Prior', pct(c.widthBelowRefP10), pct(c.aspectOverMax));
      }
    }
    L.push('');
  }

  // ------------------------------------------------------------------ Seitenverhältnis
  L.push('## Seitenverhältnisse (FAKT)');
  L.push('');
  L.push('MRR lange / kurze Seite, Referenz `rooms.*.aspect` (CH, nicht skaliert).');
  L.push('');
  for (const s of S) {
    L.push(`**${s}**`);
    L.push('');
    row('Typ', 'n', 'gen. p50 / p90', 'D_KS', 'unter p10 / über p90', '> maxAspect (gen.)');
    row('---', '---:', '---:', '---:', '---:', '---:');
    for (const r of st(s).rooms) {
      const a = r.pooled.aspect;
      if (!a) continue;
      row(r.type, a.n, `${num(a.gen?.p50)} / ${num(a.gen?.p90)}`, num(a.ks), `${pct(a.below)} / ${pct(a.above)}`, pct(r.pooled.aspectOverMax));
    }
    L.push('');
  }

  // ------------------------------------------------------------------ Wohnungsebene
  L.push('## Wohnungsebene (FAKT)');
  L.push('');
  L.push('Verkehrsflächenanteil = (DIELE + FLUR) / Netto-Wohnfläche wie in der Pipeline; in Klammern `UnitMetrics.circRatio` der App (zählt Gehstreifen mit). Netto ohne Freisitz; net_DE = Förderziel − ¼ Freisitz-p50 (§1.1 Nr. 2).');
  L.push('');
  for (const s of S) {
    L.push(`**${s}**`);
    L.push('');
    row('Zi', 'n', 'Verkehrsfl. gen. p50 / p90', 'Ref. p50 / p90', 'D_KS', 'Netto gen. p50', 'CH p50', 'net_DE', 'Küche–Wohnen gen. offen / Tür / keine (Vergleichsform)', 'Ref.');
    row('---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:');
    for (const u of st(s).unit.byZi) {
      const ref = doc.states[s] ? u.circShare.ref : null;
      const kl = u.kitchenLiving;
      row(u.zi, u.n, `${num(u.circShare.gen?.p50, 3)} / ${num(u.circShare.gen?.p90, 3)} (${num(u.circShare.appCircRatioMedian, 3)})`, `${num(ref?.p50, 3)} / ${num(ref?.p90, 3)}`, num(u.circShare.ks),
        num(u.netM2.gen?.p50, 1), num(u.netM2.ref?.p50, 1), num(u.netM2.netDeM2, 1),
        `${kl.n ? `${pct(kl.gen.open)} / ${pct(kl.gen.door)} / ${pct(kl.gen.none)} (n ${kl.n})` : 'keine getrennte Küche'}; ${u.kitchenLivingNorm.n ? `${pct(u.kitchenLivingNorm.gen.open)} / ${pct(u.kitchenLivingNorm.gen.door)} / ${pct(u.kitchenLivingNorm.gen.none)} (n ${u.kitchenLivingNorm.n})` : '–'}`,
        `${pct(kl.ref.open)} / ${pct(kl.ref.door)} / ${pct(kl.ref.none)}`);
    }
    L.push('');
  }

  // ------------------------------------------------------------------ Nassräume
  L.push('## Nassräume am Schacht (FAKT)');
  L.push('');
  L.push(`Abstand Raumpolygon → nächster Schacht des Geschosses mit ≥ ${num(doc.settings.shaftMinAreaM2)} m², Schwelle ${num(doc.settings.atShaftThresholdM, 1)} m. Referenz: Raumpolygon-Wert der Priors; in Klammern der Sanitärobjekt-Wert (SD v3, §6.3 T2), den der Generator mangels Objekten nicht messen kann. Je Zelle zwei Werte: alle Räume (ohne Schacht ≥ Mindestgröße im Geschoss = nicht am Schacht) | nur Geschosse mit Schacht. In SD v3 liegen nur rund drei Viertel der Bäder auf Geschossen mit einem solchen Schacht; der Generator plant Schächte immer mit, deshalb wird das Ziel am zweiten Wert gemessen.`);
  L.push('');
  row('Land', 'Typ', 'n (mit Schacht)', 'am Schacht gen. alle \\| mit Schacht', 'Ref. Raumpolygon alle \\| mit Schacht (Sanitärobjekt alle \\| mit Schacht)', 'Abstand gen. p50 / p90 m', 'D_KS Abstand');
  row('---', '---', '---:', '---:', '---:', '---:', '---:');
  for (const s of S) {
    const w = st(s).wet;
    for (const x of w.wet) row(s, `${x.key} (${x.types.join(', ')})`, `${x.n} (${x.nGivenShaft})`, `${pct(x.genAtShaftShare)} \\| ${pct(x.genAtShaftShareGivenShaft)}`, `${pct(x.refAtShaftShareRoomPolygon)} \\| ${pct(x.refAtShaftShareRoomPolygonGivenShaft)} (${pct(x.refAtShaftShareSanitary)} \\| ${pct(x.refAtShaftShareSanitaryGivenShaft)})`, `${num(x.distM.gen?.p50)} / ${num(x.distM.gen?.p90)}`, num(x.distM.ks));
    row(s, `Grundrate ${w.baseRate.types.join('/')}`, `${w.baseRate.n} (${w.baseRate.nGivenShaft})`, `${pct(w.baseRate.gen)} \\| ${pct(w.baseRate.genGivenShaft)}`, `${pct(w.baseRate.ref)} \\| ${pct(w.baseRate.refGivenShaft)}`, '–', '–');
    row(s, 'BAD, C-H8-Maß der App', w.appC_H8Bad.n, pct(w.appC_H8Bad.atShaftShare), '–', `${num(w.appC_H8Bad.distM?.p50)} / ${num(w.appC_H8Bad.distM?.p90)}`, '–');
  }
  L.push('');

  // ------------------------------------------------------------------ Graphen
  L.push('## Zugangsgraphen (FAKT)');
  L.push('');
  L.push('WL-Hash nach `graph/canon.ts` (dieselbe Funktion wie für die SD-v3-Graphen). Muster = P1-Klassen von `access-priors.json` (n ≥ 10 aus ≥ 3 Sites). GED-Nähe = 1 − GED / (|V| + |E|) des nächsten Musters gleicher Zi (wie C-S8, `graph/ged.ts`, auf 0 begrenzt). „real“ = Anteil realer SD-v3-Wohnungen in einem P1-Muster.');
  L.push('');
  L.push('**Vergleichsform (ANNAHME):** SD v3 zeichnet offene Küchen meist als eigene Fläche mit Durchgang zum Wohn-Ess-Raum; der Generator legt sie oft zu einer Wohnküche `k+e+w` (1 Zi: `k+w`) zusammen. Für den Hauptwert wird dieser Knoten in WOHNEN (`e+w`) und KUECHE mit `open`-Kante geteilt (`normaliseKitchen` in `extract.ts`). Darunter dieselbe Tabelle für die Graphen wie erzeugt.');
  L.push('');
  for (const form of ['graphs', 'graphsRaw'] as const) {
    L.push(form === 'graphs' ? '**Vergleichsform**' : '**Wie erzeugt**');
    L.push('');
    row('Land', 'Zi', 'n', 'versch. Graphen', 'Muster Ref.', 'Abdeckung Top-50', 'real', 'GED-Nähe p10 / p50 / p90', 'GED p50', '≥ 0,8', 'exakt', 'häufigstes nächstes Muster (Anteil real)');
    row('---', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---', '---');
    for (const s of S) {
      for (const g of st(s)[form].byZi) {
        const q = g.gedSimilarity;
        const top = g.nearestTop[0];
        row(s, g.zi, g.n, g.distinctHashes, g.refPatterns, pct(g.coverageTop50), pct(g.refInPatternsShare), q ? `${num(q.p10)} / ${num(q.p50)} / ${num(q.p90)}` : '–',
          num(g.gedMedian, 0), pct(g.gedSimilarityAtLeast08), g.allExact ? 'ja' : 'nein', top ? `\`${top.wlHash}\` ×${top.count} (${pct1(top.refShare)})` : '–');
      }
    }
    L.push('');
  }

  // ------------------------------------------------------------------ Fallback
  L.push('## Fallback je Fall (FAKT)');
  L.push('');
  L.push('Fallback = Wohnung aus GENERIC-Grammatik oder Zonen-Suche (`synthesizer` `generic`/`search`), wie `fallbackShare` der Golden-Tests.');
  L.push('');
  row('Fall', 'Land', 'Varianten', 'Wohnungen (alle / Top-3)', 'Fallback alle', 'Fallback Top-3', 'Synthese Top-3', 'Mix Rang 1');
  row('---', '---', '---:', '---:', '---:', '---:', '---', '---:');
  for (const c of doc.cases) {
    row(c.caseId, c.state, c.variants, `${c.unitsAll} / ${c.unitsTop}`, c.unitsAll ? pct(c.fallbackUnitsAll / c.unitsAll) : '–', c.unitsTop ? pct(c.fallbackUnitsTop / c.unitsTop) : '–',
      Object.entries(c.synthesizersTop).map(([k, v]) => `${k} ${v}`).join(', ') || '–', c.mixPctTop1 === null ? '–' : `${Math.round(c.mixPctTop1)} %`);
  }
  L.push('');

  // ------------------------------------------------------------------ DE-Ziele
  L.push('## DE-Ziele der Referenzskalierung (zweistufig, ANNAHME)');
  L.push('');
  L.push('`net_DE = defaultTarget − ¼ · Freisitz_p50`; Stufe 1 SCHLAFEN/ZIMMER = max(Mindestfläche, CH-p50); Stufe 2 Rest nach `deCorrection.remainderShareP50`, auf das Programm normiert (`test/realism/deScaling.ts` = `datapipeline/bkgh_data/de_scaling.py`).');
  L.push('');
  row('Land', 'Zi', 'net_DE m²', 'Rest m²', 'Überschuss m²', 'Ziele je Raum m²', 'Minimum greift');
  row('---', '---:', '---:', '---:', '---:', '---', '---');
  for (const s of S) {
    for (const [z, d] of Object.entries(st(s).deScaling)) {
      row(s, z, num(d.netDeM2, 1), num(d.remainderM2, 1), num(d.overshootM2, 1), Object.entries(d.targets).map(([k, v]) => `${k} ${num(v, 1)}`).join(', '), d.minBinding.join(', ') || '–');
    }
  }
  L.push('');

  // ------------------------------------------------------------------ Annahmen
  L.push('## Annahmen und Grenzen (ANNAHME)');
  L.push('');
  L.push('- **Referenz nur als Quantile.** `priors.json` enthält p10–p90, keine Rohdaten (P1). Die Referenz-Verteilungsfunktion ist stückweise linear durch die Quantile, die Ränder unter p10 und über p90 sind linear mit der Steigung des Nachbarsegments verlängert (`stats.ts`). D_KS und W₁ hängen in den Rändern von dieser Annahme ab. Eine eigene Datei `research/derived/benchmark/reference-distributions.json` (§2.2) gibt es noch nicht.');
  L.push('- **DE-Skalierung der Referenz** verschiebt die CH-Verteilung multiplikativ, bis ihr Median das zweistufige DE-Ziel trifft. Die Form (Streuung relativ zum Median) bleibt schweizerisch. Typen außerhalb des DE-Programms (WOHNKUECHE, ESSEN, KOCHNISCHE, FLUR bei ≤ 3 Zi, WC bei ≤ 3 Zi) werden nur gegen CH verglichen. Die Skalierung nutzt den Standardmodus je Land (nicht Modus R, nicht die Förderdeckel `unitSizes.caps`).');
  L.push('- **Gleiche Messung wie die Pipeline, aber andere Geometriequelle.** Flächen sind Netto-Flächen (`Room.areaNet`), Seitenverhältnis über das minimale umschließende Rechteck, Breite = `Room.minWidth`. Schachtabstand vom Raumpolygon, nicht vom Sanitärobjekt (der Generator kennt keine Objekte); verglichen wird daher mit `wet.*.roomPolygon`.');
  L.push('- **Stichprobe.** Gemessen werden alle Wohnungen der Top-3-Varianten, auch wenn dieselbe Ableitung in mehreren Varianten vorkommt (§1.4 „Top-3-Varianten“). Gleiche Ableitungen zählen damit mehrfach; die Zahl der verschiedenen Ableitungen steht oben. Die Golden Floors sind nur 5 lösbare Umrisse; viele Zellen haben kleines n. Der „SD-Refit“ (50 Regelgeschosse, AP-13) fehlt noch.');
  L.push('- **Muster.** Abdeckung und GED-Nähe beziehen sich nur auf die P1-Muster (häufige Klassen). Ein seltener, aber realistischer Graph zählt als „nicht abgedeckt“. 5 Zi hat nur 3 Muster.');
  L.push('- **Küche–Wohnen** nur für Wohnungen mit getrennter Küche (KUECHE/KOCHNISCHE) und getrenntem Wohnraum, wie in der Pipeline; Wohnküchen fallen heraus.');
  L.push('- **Ziele** stammen aus §1.4 und sind vorläufig. Sie werden hier gemeldet, nicht erzwungen; das Benchmark ist kein Gate.');
  L.push('');
  L.push('## Reproduktion');
  L.push('');
  L.push('```bash');
  L.push('cd app');
  L.push('npm run bench:realism      # BKG_REALISM=1 vitest run test/realism; schreibt out/realism/{baseline.json,BASELINE.md,run-log.json}');
  L.push('```');
  L.push('');
  L.push('`baseline.json` und `BASELINE.md` sind bei gleichem Generator und gleichen Referenzdateien byte-gleich; Laufzeiten und Datum stehen nur in `run-log.json`.');
  L.push('');
  return L.join('\n');
}
