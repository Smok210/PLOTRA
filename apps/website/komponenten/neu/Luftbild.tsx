'use client';

import { useEffect, useRef, useState } from 'react';
import { seg, useDesktop, useReducedMotion, useTrackProgress } from './scroll';

/*
 * Einstiegsbild der Startseite (Lovable-Entwurf „AerialStudy“): Auf dem Luftbild zieht sich die Grundstücksgrenze nach,
 * die Baukörper erscheinen, die Abstandsflächen werden geprüft. Beim Scrollen zoomt das Bild in die App.
 * Koordinaten im Bildraum 1920 × 1280 (public/img/neu/luftbild.jpg). Reine Illustration, keine Berechnung.
 */
const PLOT = [[775, 362], [1246, 356], [1256, 914], [786, 920]] as const;
const PARCEL = `M ${PLOT.map((p) => p.join(' ')).join(' L ')} Z`;
const BUILDINGS = [
  'M 792 380 L 1236 376 L 1238 690 L 1156 691 L 1155 488 L 793 491 Z',
  'M 798 786 L 1100 783 L 1101 894 L 799 897 Z',
];
const SETBACKS = 'M 800 386 L 1232 381 L 1241 897 L 804 903 Z';
const ease = (t: number) => t * t * (3 - 2 * t);

export function Luftbild() {
  const track = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLElement>(null);
  const elapsed = useRef(0);
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState(false);
  const reduced = useReducedMotion();
  const desktop = useDesktop();
  const pinned = desktop && !reduced;
  const scroll = useTrackProgress(track, pinned);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting ?? false), { threshold: 0.2 });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || reduced) return;
    let frame = 0;
    let previous = 0;
    const tick = (time: number) => {
      elapsed.current = Math.min(11000, elapsed.current + (previous ? Math.min(time - previous, 64) : 0));
      previous = time;
      setProgress(elapsed.current / 11000);
      if (elapsed.current < 11000) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [visible, reduced]);
  // Scrollen zieht die Planung nach, falls die Zeit noch nicht so weit ist.
  const p = reduced ? 1 : Math.max(progress, pinned ? seg(scroll, 0, 0.4) : 0);
  const z = pinned ? ease(seg(scroll, 0.45, 0.95)) : 0;
  const boundary = ease(seg(p, 0.04, 0.3));
  const building = ease(seg(p, 0.36, 0.66));
  const evaluation = ease(seg(p, 0.72, 0.95));
  const phase = z > 0.2 ? 3 : p < 0.34 ? 0 : p < 0.7 ? 1 : 2;
  const zoom = 1 + z * 0.7;
  const scene = (
    <figure ref={ref} className="aerial-study" data-phase={phase} aria-label="Beispielstudie auf einem Luftbild: Grundstücksgrenze, Baukörper und Abstandsflächen">
      <div className="aerial-study-scene">
        <div className="aerial-study-zoom" style={{ transform: `scale(${zoom})`, transformOrigin: '53% 50%' }}>
          <img
            src="/img/neu/luftbild.jpg"
            alt="Schwarz-Weiß-Luftbild eines unbebauten Grundstücks zwischen Wohnblöcken"
            width={1920}
            height={1280}
            fetchPriority="high"
            style={{ opacity: 1 - z * 0.82 }}
          />
          <svg viewBox="0 0 1920 1280" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            <path d={PARCEL} className="aerial-parcel-line" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - boundary} opacity={0.55 + boundary * 0.3} />
            <g opacity={boundary > 0.98 ? 1 : 0} style={{ transition: 'opacity .6s' }}>
              {PLOT.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={6 / zoom} className="aerial-handle" />)}
            </g>
            <g opacity={building}>
              {BUILDINGS.map((d) => (
                <g key={d} transform={`translate(0 ${14 * (1 - building)})`}>
                  <path d={d} className="aerial-building" />
                  <path d={d} className="aerial-building-line" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - building} />
                </g>
              ))}
            </g>
            <path d={SETBACKS} className="aerial-setbacks" opacity={evaluation * 0.7} />
          </svg>
        </div>
        {pinned && (
          <div className="aerial-app" aria-hidden="true" style={{ opacity: seg(z, 0.35, 1) }}>
            <div className="aerial-app-rail" style={{ transform: `translateX(${-24 * (1 - z)}px)` }}>
              {[0, 1, 2, 3, 4].map((i) => <span key={i} className={i === 2 ? 'is-active' : ''} />)}
            </div>
            <div className="aerial-app-panel" style={{ transform: `translateX(${32 * (1 - z)}px)` }}>
              <span className="t-legend">Baukörper</span>
              <strong>V1 Winkel + Zeile</strong>
              <dl>
                <div><dt>GFZ</dt><dd>2,63</dd></div>
                <div><dt>BGF</dt><dd>9.368 m²</dd></div>
                <div><dt>Wohnungen</dt><dd>82</dd></div>
              </dl>
            </div>
          </div>
        )}
      </div>
      <figcaption className="aerial-study-caption">
        <div><span className="t-legend">Beispielstudie · Leipziger Straße 1, Dresden</span></div>
        <dl className="aerial-study-metrics">
          <div><dt>Grundstück</dt><dd>{Math.round(3566 * boundary).toLocaleString('de-DE')} m²</dd></div>
          <div><dt>BGF</dt><dd>{Math.round(9368 * building).toLocaleString('de-DE')} m²</dd></div>
          <div><dt>Wohnungen</dt><dd>{Math.round(82 * evaluation)}</dd></div>
        </dl>
      </figcaption>
    </figure>
  );
  if (!pinned) return scene;
  return (
    <div ref={track} className="aerial-track">
      <div className="aerial-sticky">{scene}</div>
    </div>
  );
}
