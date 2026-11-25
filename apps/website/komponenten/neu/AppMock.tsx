'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { seg } from './scroll';
import { COURT, Massing } from './Iso';
import { DetailedPlan, LayersIso } from './Zeichnungen';
import { Haken, Label, Mark } from './Marke';

/** Die fünf Schritte des Editors, mit den Musterdaten der Beispielstudie. */
export const STAGES = ['Grundstück', 'Standort', 'Baukörper', 'Grundrisse', 'Auswerten'] as const;
const fmt = (n: number, d = 0) => n.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const LAYER_NAMES = ['Planungsrecht', 'Nutzungen', 'Erschließung', 'Grün und Bäume', 'Gelände und Wasser'];
const TYPES = [['1-Zi.', 1, 43], ['2-Zi.', 3, 60], ['3-Zi.', 3, 76], ['4-Zi.', 2, 91]] as const;

const Row = ({ k, v, ok }: { k: string; v: ReactNode; ok?: boolean }) => (
  <div className="flex items-center justify-between border-b border-hairline py-2 text-[12px]">
    <span className="text-ink-60">{k}</span>
    <span className="flex items-center gap-1.5 tnum">{v}{ok && <Haken className="size-3 text-slate" />}</span>
  </div>
);
const Bar = ({ label, v }: { label: string; v: number }) => (
  <div className="py-1.5 text-[12px]"><div className="flex justify-between"><span>{label}</span><span className="tnum text-ink-60">{v}</span></div><div className="mt-1 h-1 bg-frost"><div className="h-1 bg-slate" style={{ width: `${v}%` }} /></div></div>
);

/** Zählt einmal hoch, sobald das Fenster sichtbar ist – unabhängig vom Scrollstand. */
function useCountUp(ref: RefObject<HTMLDivElement | null>, ms = 1400) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    let raf = 0;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { raf = requestAnimationFrame(() => setV(1)); return () => cancelAnimationFrame(raf); }
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return; io.disconnect();
      const t0 = performance.now();
      const tick = (now: number) => { const k = Math.min(1, (now - t0) / ms); setV(1 - Math.pow(1 - k, 3)); if (k < 1) raf = requestAnimationFrame(tick); };
      raf = requestAnimationFrame(tick);
    }, { threshold: 0.3 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [ref, ms]);
  return v;
}

export function AppMock({ stage, t, className = '' }: { stage: number; t: number; className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const count = useCountUp(root);
  const draw = stage > 0 ? 1 : seg(t, 0.05, 0.75);
  const rise = stage > 2 ? 1 : stage === 2 ? seg(t, 0.05, 0.75) : 0;
  const setbacks = stage === 4 ? seg(t, 0.05, 0.6) : 0;
  const layers = stage === 1 ? Math.max(1, Math.ceil(seg(t, 0, 0.8) * 5)) : 5;

  const panel: ReactNode[] = [
    <><Label className="text-ink-60">Flurstück</Label><div className="h-display mt-3 text-4xl tnum">{fmt(3566 * count)}</div><div className="text-[12px] text-ink-60">m² Grundstück</div><div className="mt-3"><Row k="Flurstück" v="848/a +2" /><Row k="Gemarkung" v="Neustadt" /><Row k="Planungsrecht" v="§ 34 BauGB" /></div></>,
    <><Label className="text-ink-60">Schichten</Label><div className="mt-2">{LAYER_NAMES.map((l, i) => <div key={l} className={`flex items-center justify-between border-b border-hairline py-1.5 text-[12px] transition-opacity ${i < layers ? '' : 'opacity-30'}`}><span>{l}</span>{i < layers && <Haken className="size-3 text-slate" />}</div>)}</div><div className="mt-3"><Bar label="Lage und Erreichbarkeit" v={65} /><Bar label="Planungsrecht" v={96} /></div></>,
    <><Label className="text-ink-60">Ergebnis · Winkel + Zeile</Label><div className="h-display mt-3 text-5xl tnum">{fmt(82 * rise)}</div><div className="text-[12px] text-ink-60">Wohnungen</div><div className="mt-3"><Row k="GFZ" v={fmt(2.63 * rise, 2)} /><Row k="BGF" v={`${fmt(9368 * rise)} m²`} /><Row k="NUF" v={`${fmt(7174 * rise)} m²`} /><Row k="Stellplätze" v="33" /></div></>,
    <><Label className="text-ink-60">Haus 1 · 1. OG</Label><div className="h-display mt-3 text-5xl tnum">9</div><div className="text-[12px] text-ink-60">Wohnungen · 636 m²</div><div className="mt-3">{TYPES.map(([l, n, a], i) => <div key={l} className="flex items-center gap-2 border-b border-hairline py-2 text-[12px]"><span className="size-2.5" style={{ background: `var(--t${i + 1})` }} />{n}× {l}<span className="ml-auto tnum text-ink-60">Ø {a} m²</span></div>)}</div></>,
    <><Label className="text-ink-60">Kennzahlen</Label><div className="h-display mt-3 text-5xl tnum">{fmt(20 * setbacks)}<span className="text-2xl text-ink-60"> / 20</span></div><div className="text-[12px] text-ink-60">Abstandsflächen eingehalten</div><div className="mt-3"><Row k="BGF" v="9.368 m²" /><Row k="NUF" v="7.174 m²" /><Row k="GFZ" v="2,63 · Ziel 3,00" /><Row k="Wohnungen" v="82" ok /></div></>,
  ];

  return (
    <div ref={root} className={`overflow-hidden rounded-md bg-white text-ink ring-1 ring-hairline-light ${className}`}>
      <div className="flex h-11 items-center gap-3 border-b border-hairline px-3">
        <Mark className="size-4" />
        <span className="hidden truncate text-[12px] sm:inline">Neustadt · Leipziger Straße <span className="text-ink-60">/ V1 Winkel + Zeile</span></span>
        <div className="mx-auto flex gap-1">
          {STAGES.map((s, i) => (
            <span key={s} className={`flex items-center gap-1.5 rounded-sm px-2 py-1 text-[11px] transition-colors ${i === stage ? 'bg-ink text-white' : 'text-ink-60'}`}>
              <span className="tnum">{i < stage ? <Haken className="size-3" /> : i + 1}</span><span className="hidden xl:inline">{s}</span>
            </span>
          ))}
        </div>
        <span className="hidden text-[11px] text-ink-60 md:inline">Beispielstudie</span>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-[210px_1fr]">
        <div className="hidden border-r border-hairline p-3 md:block">{panel[stage]}</div>
        <div className="relative aspect-[4/3] overflow-hidden bg-canvas md:aspect-auto md:h-[min(58vh,540px)]">
          {stage === 3 ? (
            <div className="flex h-full items-center bg-white p-6"><DetailedPlan house="Haus 1" /></div>
          ) : stage === 1 ? (
            <div key={layers === 5 ? 'all' : 'fan'} className="flex h-full items-center justify-center bg-white p-4"><LayersIso /></div>
          ) : (
            <Massing className="absolute inset-0 h-full w-full" blocks={COURT} draw={draw} rise={rise} setbacks={setbacks} selected={stage === 2 && rise > 0.98} />
          )}
          <div className="label-mono absolute bottom-3 left-3 flex items-end gap-1.5 rounded-sm bg-white/90 px-1.5 py-1 text-ink"><span className="block h-1.5 w-6 border-x border-b border-ink" />10 m</div>
          <div className="absolute right-3 top-3"><Label className="rounded-sm bg-white px-1.5 py-1 text-ink-60">{STAGES[stage]}</Label></div>
        </div>
      </div>
      <div className="flex h-7 items-center justify-between border-t border-hairline px-3 text-ink-60">
        <Label>51,0620° N · 13,7480° O</Label><Label className="hidden sm:inline">Haus 1 Winkel · Haus 2 Zeile</Label>
      </div>
    </div>
  );
}
