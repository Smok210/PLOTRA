'use client';

import { useEffect, useRef } from 'react';

/*
 * Das Zeichen entfaltet sich zum Netz (19.11.2026, Nutzer: „Punkte-Kette des P faltet sich auseinander und wird zu einer
 * Netzstruktur – Analogie zu KI, Raum-Graphen“). Die Fläche des P verblasst, die Schlusskante löst sich, die sechs
 * Grenzpunkte wandern nach außen; aus ihnen wachsen drei kleinere Knoten und Querverbindungen, das Netz schwebt langsam.
 * Danach zieht sich das Netz wieder zum Zeichen zusammen. Die Grenzpunkte bleiben weiß und größer, damit das P lesbar bleibt.
 * Ausgeliefert und bei „weniger Bewegung“ steht das fertige Netz; die Schleife läuft nur, solange es im Bild ist.
 */
type P2 = [number, number];
const P: P2[] = [[154.4, 80.4], [245.6, 80.4], [245.6, 154.8], [197.6, 154.8], [197.6, 219.6], [154.4, 219.6]];
/** Variante A „Ruhig“ (19.11.2026, Nutzerwahl nach dem Raumgraph-Raster): wenige Nebenknoten, keine Signale, langsames Schweben */
const N: P2[] = [[72, 72], [188, 48], [312, 96], [226, 160], [302, 238], [112, 226]];
const NR = [7, 5.5, 6.5, 8, 5.5, 6.5];
const SCHWEBEN = 5;
/** Nebenknoten: wachsen aus dem Grenzpunkt p heraus */
const X = [{ p: 0, x: 140, y: 140, r: 5 }, { p: 2, x: 350, y: 172, r: 4 }, { p: 4, x: 204, y: 262, r: 4.5 }];
const KETTE: P2[] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5]];
const QUER: P2[] = [[0, 6], [6, 3], [6, 5], [1, 3], [2, 7], [7, 4], [5, 8], [8, 4]];
const SIGNALE: P2[] = [];
const DAUER = 10;
const STAND = 5.5;
const FLAECHE = P.map((p) => p.join(',')).join(' ');

const c = (v: number) => Math.max(0, Math.min(1, v));
const pr = (t: number, a: number, b: number) => c((t - a) / (b - a));
const ez = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const L = (a: number, b: number, u: number) => a + (b - a) * u;
const z = (v: number) => Math.round(v * 100) / 100;

type Attr = Record<string, number>;
function bild(t: number) {
  const u0 = ez(pr(t, 1.2, 3.4)) - ez(pr(t, 7.8, 9.4));
  const pos: [number, number, number][] = P.map((p, i) => {
    const d = i * 0.08;
    const u = c(ez(pr(t, 1.2 + d, 3.1 + d)) - ez(pr(t, 8.1 - d, 9.6 - d)));
    return [L(p[0], N[i][0], u) + Math.sin(t * 0.54 + i * 1.7) * SCHWEBEN * u, L(p[1], N[i][1], u) + Math.cos(t * 0.42 + i * 2.1) * SCHWEBEN * u, u];
  });
  X.forEach((x, i) => {
    const g = c(ez(pr(t, 2.5 + i * 0.1, 3.8 + i * 0.1)) - ez(pr(t, 7.1, 8.1)));
    const b = pos[x.p];
    pos.push([L(b[0], x.x, g) + Math.sin(t * 0.48 + i * 2.3) * SCHWEBEN * g, L(b[1], x.y, g) + Math.cos(t * 0.36 + i * 1.3) * SCHWEBEN * g, g]);
  });
  const linie = (a: number, b: number): Attr => ({ x1: z(pos[a][0]), y1: z(pos[a][1]), x2: z(pos[b][0]), y2: z(pos[b][1]) });
  const sw = z(L(9.6, 1.6, u0));
  const lebt = c(pr(t, 4.4, 5) - pr(t, 6.5, 6.9));
  return {
    flaeche: { 'fill-opacity': z(0.22 * (1 - pr(u0, 0, 0.12))) } as Attr,
    schluss: { ...linie(5, 0), 'stroke-width': sw, 'stroke-opacity': z(1 - pr(u0, 0, 0.18)) } as Attr,
    kette: KETTE.map(([a, b]) => ({ ...linie(a, b), 'stroke-width': sw })),
    quer: QUER.map(([a, b], i) => {
      const d = c(ez(pr(t, 3.0 + i * 0.07, 4.1 + i * 0.07)) - ez(pr(t, 6.9, 7.7)));
      return { ...linie(a, b), 'stroke-dashoffset': z(1 - d), 'stroke-opacity': z(0.75 * c(d * 3)) };
    }),
    signale: SIGNALE.map(([a, b], i) => {
      const f = (t * 0.55 + i * 0.37) % 1;
      return { cx: z(L(pos[a][0], pos[b][0], f)), cy: z(L(pos[a][1], pos[b][1], f)), opacity: z(lebt * Math.sin(f * Math.PI)) };
    }),
    punkte: P.map((_, i) => ({ cx: z(pos[i][0]), cy: z(pos[i][1]), r: z(L(10.2, NR[i], pos[i][2])), 'stroke-width': z(L(7.2, 2, pos[i][2])) })),
    neben: X.map((x, i) => ({ cx: z(pos[6 + i][0]), cy: z(pos[6 + i][1]), r: z(x.r * pos[6 + i][2]), opacity: z(c(pos[6 + i][2] * 2)) })),
  };
}

/** Attribute im React-Namen (strokeWidth statt stroke-width) für das ausgelieferte Standbild */
const jsx = (a: Attr) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k.replace(/-(\w)/g, (_, b: string) => b.toUpperCase()), v]));
const START = bild(STAND);

export function Netz({ k }: { k?: string }) {
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = svg.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const gruppen = ['flaeche', 'schluss', 'kette', 'quer', 'signale', 'punkte', 'neben'] as const;
    const knoten = Object.fromEntries(gruppen.map((g) => [g, Array.from(el.querySelectorAll(`[data-n="${g}"]`))])) as Record<(typeof gruppen)[number], Element[]>;
    // die Schleife beginnt beim geschlossenen Zeichen, sobald das Netz zum ersten Mal ins Bild kommt
    let t = STAND;
    let begonnen = false;
    let zuletzt: number | null = null;
    let lauf = 0;
    const zeichne = () => {
      const b = bild(t);
      for (const g of gruppen) {
        const werte = (Array.isArray(b[g]) ? b[g] : [b[g]]) as Attr[];
        werte.forEach((a, i) => { for (const n in a) knoten[g][i].setAttribute(n, String(a[n])); });
      }
    };
    const takt = (jetzt: number) => {
      if (zuletzt !== null) t = (t + Math.min(0.1, (jetzt - zuletzt) / 1000)) % DAUER;
      zuletzt = jetzt;
      zeichne();
      lauf = requestAnimationFrame(takt);
    };
    const sicht = new IntersectionObserver(([e]) => {
      cancelAnimationFrame(lauf);
      zuletzt = null;
      if (!e.isIntersecting) return;
      if (!begonnen) { begonnen = true; t = 0; }
      lauf = requestAnimationFrame(takt);
    }, { threshold: 0.25 });
    sicht.observe(el);
    return () => { sicht.disconnect(); cancelAnimationFrame(lauf); };
  }, []);

  return (
    <svg ref={svg} className={k ? `netz ${k}` : 'netz'} viewBox="20 6 360 272" aria-hidden="true">
      <polygon data-n="flaeche" points={FLAECHE} fill="#9C8AD0" {...jsx(START.flaeche)} />
      <g stroke="#9C8AD0">
        <line data-n="schluss" {...jsx(START.schluss)} />
        {START.kette.map((a, i) => <line key={i} data-n="kette" {...jsx(a)} />)}
        {START.quer.map((a, i) => <line key={i} data-n="quer" strokeWidth={1.4} pathLength={1} strokeDasharray={1} {...jsx(a)} />)}
      </g>
      <g fill="#FFFFFF">{START.signale.map((a, i) => <circle key={i} data-n="signale" r={2.6} {...jsx(a)} />)}</g>
      <g fill="#16332F" stroke="#9C8AD0" strokeWidth={1.6}>{START.neben.map((a, i) => <circle key={i} data-n="neben" {...jsx(a)} />)}</g>
      <g fill="#16332F" stroke="#FFFFFF">{START.punkte.map((a, i) => <circle key={i} data-n="punkte" {...jsx(a)} />)}</g>
    </svg>
  );
}
