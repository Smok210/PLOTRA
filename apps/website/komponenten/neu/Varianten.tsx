'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { Titel } from './Bewegung';
import { MIXVARIANTEN, UMGEBUNG_3D, VARIANTEN, ZONE, type Variante } from './varianten-daten';

/*
 * Der Generator rechnet Varianten durch (varianten-daten.ts, alles mit der Engine der App gerechnet):
 * 1. Sieben Bauformen nacheinander. Das Modell baut sich jedes Mal neu auf, BGF, NUF, Wohnungen, Stellplätze und Mix laufen mit.
 *    Jede Variante wird gegen die Kriterien geprüft; am Ende gewinnt die mit dem besten Verhältnis NUF / BGF unter denen,
 *    die Ziel-GFZ und Stellplätze erfüllen.
 * 2. Auf der gewählten Bauform rechnet die Wohnungsteilung vier Mix-Ziele; die Verteilungen stehen als Balken nebeneinander.
 * Läuft von selbst, solange der Abschnitt sichtbar ist (mit Anhalten). Reduzierte Bewegung: Endzustand mit allen Werten.
 */

const ZIEL_GFZ = 3.0;
const besteht = (v: Variante) => Math.abs(v.gfz - ZIEL_GFZ) <= 0.1 && v.stp >= v.bedarf;
function grund(v: Variante) {
  if (v.gfz < ZIEL_GFZ - 0.1) return `GFZ ${komma(v.gfz)} unter Ziel`;
  if (v.gfz > ZIEL_GFZ + 0.1) return `GFZ ${komma(v.gfz)} über Ziel`;
  if (v.stp < v.bedarf) return 'Stellplätze fehlen';
  return null;
}
const GEWINNER = VARIANTEN.reduce((b, v, i) => (besteht(v) && (b < 0 || v.eff > VARIANTEN[b].eff) ? i : b), -1);

/* Zeitplan in Sekunden */
const T_VAR = 1.55;
const T_WAHL = T_VAR * VARIANTEN.length;
const T_MIX0 = T_WAHL + 2.2;
const T_MIX = 1.5;
const T_ENDE = T_MIX0 + T_MIX * MIXVARIANTEN.length + 3.5;

const komma = (n: number, d = 2) => n.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const zahl = (n: number) => Math.round(n).toLocaleString('de-DE');
const klemm = (v: number) => Math.min(1, Math.max(0, v));
const sanft = (t: number) => 1 - Math.pow(1 - t, 3);
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/* ---------- Projektion: Welt (x Ost, y Nord, z oben) → Bild ---------- */
const DREH = (-28 * Math.PI) / 180;
const proj = (x: number, y: number, z = 0): [number, number] => {
  const x1 = x * Math.cos(DREH) - y * Math.sin(DREH);
  const y1 = x * Math.sin(DREH) + y * Math.cos(DREH);
  return [x1, -y1 * 0.56 - z * 0.92];
};
const tiefe = (x: number, y: number) => x * Math.sin(DREH) + y * Math.cos(DREH); // größer = weiter hinten
const hoehe = (g: number) => (g <= 0 ? 0 : 4 + 3 * (g - 1));
const pts = (a: [number, number][]) => a.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

type Prisma = { p: [number, number][]; h: number };
function Prismen({ liste, dach, wand, kante, geschosse = false }: { liste: Prisma[]; dach: string; wand: [string, string]; kante: string; geschosse?: boolean }) {
  const sortiert = [...liste].filter((b) => b.h > 0.05).sort((a, b) => mitteTiefe(b.p) - mitteTiefe(a.p));
  return <>{sortiert.map((b, i) => {
    const n = b.p.length;
    const flaeche = b.p.reduce((s, [x, y], k) => { const [x2, y2] = b.p[(k + 1) % n]; return s + x * y2 - x2 * y; }, 0);
    const ccw = flaeche > 0;
    const waende = [];
    for (let k = 0; k < n; k++) {
      const [ax, ay] = b.p[k], [bx, by] = b.p[(k + 1) % n];
      // Außennormale; sichtbar, wenn sie zum Betrachter zeigt (nach vorn = kleinere Tiefe)
      const nx = ccw ? by - ay : ay - by, ny = ccw ? ax - bx : bx - ax;
      const vorn = nx * Math.sin(DREH) + ny * Math.cos(DREH) < 0;
      if (!vorn) continue;
      const licht = (nx * Math.cos(DREH) - ny * Math.sin(DREH)) < 0;
      waende.push(<polygon key={k} points={pts([proj(ax, ay), proj(bx, by), proj(bx, by, b.h), proj(ax, ay, b.h)])} fill={licht ? wand[0] : wand[1]} stroke={kante} strokeWidth={0.25} />);
      // Geschosslinien: Erdgeschoss 4 m, darüber 3 m
      if (geschosse) for (let zh = 4; zh < b.h - 0.5; zh += 3) {
        const [p1, p2] = [proj(ax, ay, zh), proj(bx, by, zh)];
        waende.push(<line key={`${k}-${zh}`} x1={p1[0]} y1={p1[1]} x2={p2[0]} y2={p2[1]} stroke={kante} strokeWidth={0.18} opacity={0.7} />);
      }
    }
    return <g key={i}>{waende}<polygon points={pts(b.p.map(([x, y]) => proj(x, y, b.h)))} fill={dach} stroke={kante} strokeWidth={0.3} /></g>;
  })}</>;
}
function mitteTiefe(p: [number, number][]) { let s = 0; for (const [x, y] of p) s += tiefe(x, y); return s / p.length; }

// Bildausschnitt aus Grundstück, Nachbarn und Höhen
const RAHMEN = (() => {
  const alle: [number, number][] = [];
  for (const q of ZONE) { alle.push(proj(q[0], q[1], 0)); alle.push(proj(q[0], q[1], 26)); }
  const xs = alle.map((a) => a[0]), ys = alle.map((a) => a[1]);
  // eng um das Grundstück, im Seitenverhältnis 16 : 10; die Nachbarn laufen aus dem Bild
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2 + 4;
  const h = Math.max(Math.max(...ys) - Math.min(...ys) + 26, (Math.max(...xs) - Math.min(...xs) + 40) / 1.6);
  const w = h * 1.6;
  return `${(cx - w / 2).toFixed(0)} ${(cy - h / 2).toFixed(0)} ${w.toFixed(0)} ${h.toFixed(0)}`;
})();
const NACHBARN: Prisma[] = UMGEBUNG_3D.filter((u) => Math.hypot(u.p[0][0], u.p[0][1]) < 140).map((u) => ({ p: u.p, h: u.h }));

/* ---------- Zustand aus der Zeit ableiten ---------- */
function zustand(t: number) {
  const i = Math.min(VARIANTEN.length - 1, Math.floor(t / T_VAR));
  const imWahl = t >= T_WAHL;
  const aktiv = imWahl ? GEWINNER : i;
  const lokal = imWahl ? 1 : (t - i * T_VAR) / T_VAR;
  const vorige = imWahl ? (t < T_WAHL + 0.9 ? VARIANTEN.length - 1 : GEWINNER) : Math.max(0, i - 1);
  // Wechsel zur Gewinnerin nach dem Durchlauf
  const wechselWahl = imWahl ? klemm((t - T_WAHL) / 0.9) : 1;
  return { i, aktiv, lokal, vorige, imWahl, wechselWahl };
}

export function Varianten() {
  const ruhig = useReducedMotion() ?? false;
  const [t, setT] = useState(T_ENDE - 0.01);
  const [laeuft, setLaeuft] = useState(true);
  const [sichtbar, setSichtbar] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const tRef = useRef(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setSichtbar(e.isIntersecting), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (ruhig || !laeuft || !sichtbar) return;
    let raf = 0, vor = 0;
    const lauf = (jetzt: number) => {
      if (vor) tRef.current = (tRef.current + (jetzt - vor) / 1000) % T_ENDE;
      vor = jetzt;
      setT(tRef.current);
      raf = requestAnimationFrame(lauf);
    };
    raf = requestAnimationFrame(lauf);
    return () => cancelAnimationFrame(raf);
  }, [ruhig, laeuft, sichtbar]);

  const zeit = ruhig ? T_ENDE - 0.01 : t;
  const z = zustand(zeit);

  // Modell: alte Variante sinkt, neue wächst Block für Block
  let modell: Prisma[];
  if (z.imWahl) {
    const w = z.wechselWahl;
    const alt = VARIANTEN[z.vorige], neu = VARIANTEN[GEWINNER];
    modell = z.vorige === GEWINNER ? neu.bloecke.map((b) => ({ p: b.p, h: hoehe(b.g) }))
      : w < 0.4 ? alt.bloecke.map((b) => ({ p: b.p, h: hoehe(b.g) * (1 - sanft(w / 0.4)) }))
      : neu.bloecke.map((b, k) => ({ p: b.p, h: hoehe(b.g) * sanft(klemm((w - 0.4 - k * 0.05) / 0.45)) }));
  } else {
    const alt = VARIANTEN[z.vorige], neu = VARIANTEN[z.i];
    const l = z.lokal;
    modell = z.i === 0 && zeit < 0.02 ? [] : l < 0.22 && z.i > 0
      ? alt.bloecke.map((b) => ({ p: b.p, h: hoehe(b.g) * (1 - sanft(l / 0.22)) }))
      : neu.bloecke.map((b, k) => ({ p: b.p, h: hoehe(b.g) * sanft(klemm((l - 0.22 - k * 0.04) / 0.42)) }));
  }

  // Kennzahlen gleiten von der vorigen zur aktuellen Variante
  const a = VARIANTEN[z.vorige], b = VARIANTEN[z.aktiv];
  const k = z.imWahl ? inOut(klemm((z.wechselWahl - 0.3) / 0.6)) : inOut(klemm((z.lokal - 0.2) / 0.5));
  const mische = (x: number, y: number) => x + (y - x) * k;
  const imMix = zeit >= T_MIX0;
  const mixI = imMix ? Math.min(MIXVARIANTEN.length - 1, Math.floor((zeit - T_MIX0) / T_MIX)) : -1;
  const mixK = imMix ? inOut(klemm(((zeit - T_MIX0) % T_MIX) / (T_MIX * 0.6))) : 0;
  const mixVor = mixI > 0 ? MIXVARIANTEN[mixI - 1].mix : b.mix;
  const mixNach = mixI >= 0 ? MIXVARIANTEN[mixI].mix : b.mix;
  const mix = imMix ? mixVor.map((m, j) => m + (mixNach[j] - m) * mixK) : a.mix.map((m, j) => mische(m, b.mix[j]));
  const we = imMix ? (mixI > 0 ? MIXVARIANTEN[mixI - 1].we : b.we) + ((MIXVARIANTEN[mixI]?.we ?? b.we) - (mixI > 0 ? MIXVARIANTEN[mixI - 1].we : b.we)) * mixK : mische(a.we, b.we);
  const nuf = imMix ? (mixI > 0 ? MIXVARIANTEN[mixI - 1].nuf : b.nuf) + ((MIXVARIANTEN[mixI]?.nuf ?? b.nuf) - (mixI > 0 ? MIXVARIANTEN[mixI - 1].nuf : b.nuf)) * mixK : mische(a.nuf, b.nuf);
  const geprueft = z.imWahl ? VARIANTEN.length : z.i + (z.lokal > 0.75 ? 1 : 0);
  const gewaehlt = z.imWahl && z.wechselWahl > 0.5;
  const zeile = imMix ? `Wohnungsteilung ${mixI + 1} von ${MIXVARIANTEN.length}: ${MIXVARIANTEN[mixI].name}`
    : z.imWahl ? `Gewählt: ${VARIANTEN[GEWINNER].name}, NUF / BGF ${komma(VARIANTEN[GEWINNER].eff, 3)}`
    : `Rechnet Variante ${z.i + 1} von ${VARIANTEN.length}: ${VARIANTEN[z.i].name}`;

  return (
    <section ref={ref} id="varianten" className="va-abschnitt korn" data-ton="dunkel" aria-labelledby="va-titel">
      <div className="site-container site-container-wide">
        <div className="va-kopf">
          <Titel id="va-titel" text="Varianten durchrechnen lassen, statt zu skizzieren." className="ab-h2" />
          <p className="va-lead">Der Generator probiert Bauformen auf demselben Grundstück, prüft jede gegen Ihre Ziele und behält die beste. Danach teilt er die Wohnungen nach verschiedenen Mix-Zielen.</p>
        </div>

        <div className="va-buehne">
          <div className="va-modell">
            <p className="va-zeile" aria-live="off"><i className={z.imWahl || imMix ? 'fertig' : ''} />{zeile}</p>
            <svg viewBox={RAHMEN} aria-hidden="true">
              <Prismen liste={NACHBARN} dach="#30393C" wand={['#283033', '#22292B']} kante="#1A1E20" />
              <polygon points={pts(ZONE.map(([x, y]) => proj(x, y)))} fill="rgba(255,255,255,.035)" stroke="#FF7A45" strokeWidth={0.5} strokeDasharray="2 1.5" />
              <Prismen liste={modell} dach="#EEF1F0" wand={['#C9D2CF', '#A7B3AF']} kante="#7E8A86" geschosse />
            </svg>
            <ul className="va-kriterien" aria-label="Kriterien">
              <li>Ziel-GFZ 3,0 ± 0,1</li><li>Abstandsflächen 0,4 H</li><li>Stellplätze gedeckt</li><li>beste NUF / BGF</li>
            </ul>
          </div>

          <div className="va-werte">
            <dl className="va-zahlen">
              <div><dt>BGF</dt><dd>{zahl(mische(a.bgf, b.bgf))} m²</dd></div>
              <div><dt>NUF</dt><dd>{zahl(nuf)} m²</dd></div>
              <div><dt>Wohnungen</dt><dd>{zahl(we)}</dd></div>
              <div><dt>Stellplätze</dt><dd>{zahl(mische(a.stp, b.stp))}<small> / {zahl(mische(a.bedarf, b.bedarf))} nötig</small></dd></div>
              <div><dt>GFZ</dt><dd>{komma(mische(a.gfz, b.gfz))}</dd></div>
              <div><dt>NUF / BGF</dt><dd>{komma(mische(a.eff, b.eff), 3)}</dd></div>
            </dl>
            <Mixbalken mix={mix} />
            {imMix || zeit >= T_MIX0 ? <Mixvergleich bis={mixI} k={mixK} /> : (
              <ol className="va-kandidaten" aria-label="Geprüfte Varianten">
                {VARIANTEN.map((v, j) => {
                  const fertig = j < geprueft;
                  const g = grund(v);
                  return (
                    <li key={v.name} className={`${j === z.aktiv && !gewaehlt ? 'jetzt' : ''} ${fertig && g ? 'raus' : ''} ${gewaehlt && j === GEWINNER ? 'gewinnt' : ''}`}>
                      <b>{v.name}</b>
                      <span>{fertig ? (g ?? `NUF / BGF ${komma(v.eff, 3)}`) : j === z.i ? 'rechnet …' : 'wartet'}</span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>
        {!ruhig && (
          <button type="button" className="va-knopf" onClick={() => setLaeuft((x) => !x)} aria-pressed={!laeuft}>
            {laeuft ? 'Anhalten' : 'Weiter abspielen'}
          </button>
        )}
        <p className="va-quelle">Alle Werte mit dem Generator von PLOTRA gerechnet, Leipziger Straße 1, Dresden. Stellplatzbedarf nach der Stellplatzsatzung Dresden: 0,8 je Wohnung, 30 % ÖPNV-Minderung, zwei Carsharing-Plätze ersetzen je fünf und werden mitgebaut. Die Tiefgarage plant der Generator mit.</p>
        <p className="nur-vorlesen">
          {VARIANTEN.map((v) => `${v.name}: ${v.we} Wohnungen, BGF ${zahl(v.bgf)} m², NUF ${zahl(v.nuf)} m², ${v.stp} Stellplätze, GFZ ${komma(v.gfz)}.`).join(' ')}
          {` Gewählt: ${VARIANTEN[GEWINNER].name}. Wohnungsteilung: `}
          {MIXVARIANTEN.map((m) => `${m.name}: ${m.we} Wohnungen.`).join(' ')}
        </p>
      </div>
    </section>
  );
}

const ZIMMER = ['1 Zi.', '2 Zi.', '3 Zi.', '4 Zi.', '5 Zi.'];
const MIXFARBE = ['#5B6664', '#8FA6A0', '#C8D4CE', '#FF8F63', '#C4502A'];

function Mixbalken({ mix }: { mix: number[] }) {
  const summe = mix.reduce((s, m) => s + m, 0) || 1;
  return (
    <div className="va-mix">
      <div className="va-mix-balken">{mix.map((m, j) => m > 0.05 && <i key={j} style={{ width: `${(m / summe) * 100}%`, background: MIXFARBE[j] }} />)}</div>
      <ul>{mix.map((m, j) => m > 0.5 && <li key={j}><i style={{ background: MIXFARBE[j] }} />{ZIMMER[j]} <b>{Math.round(m)}</b></li>)}</ul>
    </div>
  );
}

function Mixvergleich({ bis, k }: { bis: number; k: number }) {
  const max = Math.max(...MIXVARIANTEN.map((m) => m.we));
  return (
    <div className="va-vergleich" aria-label="Wohnungsteilung nach Mix-Ziel">
      {MIXVARIANTEN.map((m, j) => {
        const sicht = j < bis ? 1 : j === bis ? k : 0;
        return (
          <div key={m.name} className={`va-spalte ${j === bis ? 'jetzt' : ''}`} style={{ opacity: 0.25 + 0.75 * Math.min(1, sicht * 1.4) }}>
            <div className="va-saeule" style={{ height: `${(m.we / max) * 100}%` }}>
              {m.mix.map((x, i) => x > 0 && <i key={i} style={{ flexGrow: x * sicht + 0.0001, background: MIXFARBE[i] }} />)}
            </div>
            <b>{m.we}</b>
            <span>{m.name}</span>
            <small>Ziel zu {m.treffer} % getroffen</small>
          </div>
        );
      })}
    </div>
  );
}
