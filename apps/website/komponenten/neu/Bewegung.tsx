'use client';

import { Fragment, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { MotionConfig } from 'motion/react';

/*
 * Bewegungssystem der Website (Konzept 86): GSAP + ScrollTrigger für alles, was am Scrollen hängt,
 * Lenis als einzige Glättung des Scrollens. Bei reduzierter Bewegung startet keins von beiden;
 * die Seite zeigt dann sofort alle Endzustände.
 */

if (typeof window !== 'undefined') gsap.registerPlugin(ScrollTrigger);

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
export const bewegungErlaubt = () => typeof window !== 'undefined' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let lenisAktiv: Lenis | null = null;
/** Scrollt über Lenis, falls aktiv (sonst nativ). Für Sprungmarken und die Schritte im App-Fenster. */
export function scrollZu(ziel: number | HTMLElement, offset = 0) {
  if (lenisAktiv) { lenisAktiv.scrollTo(ziel, { offset }); return; }
  const y = typeof ziel === 'number' ? ziel : ziel.getBoundingClientRect().top + window.scrollY + offset;
  window.scrollTo({ top: y, behavior: bewegungErlaubt() ? 'smooth' : 'auto' });
}

/** Sperrt das Scrollen (Menü offen) und gibt es wieder frei; mit Lenis über stop/start, sonst über overflow. */
export function scrollSperre(an: boolean) {
  if (typeof document === 'undefined') return;
  document.documentElement.style.overflow = an ? 'hidden' : '';
  if (lenisAktiv) { if (an) lenisAktiv.stop(); else lenisAktiv.start(); }
}

/** Startet Lenis und verbindet es mit ScrollTrigger. Einmal im Layout (de, en) eingebunden, gilt für alle Seiten (02.12.2026).
 * Reduzierte Bewegung: kein Lenis; ändert sich die Einstellung, startet oder endet es sofort (matchMedia change). */
export function Bewegung() {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let ende: (() => void) | null = null;
    const pruefen = () => {
      if (mq.matches) { ende?.(); ende = null; }
      else if (!ende) ende = lenisStarten();
    };
    pruefen();
    mq.addEventListener('change', pruefen);
    return () => { mq.removeEventListener('change', pruefen); ende?.(); ende = null; };
  }, []);
  return null;
}

function lenisStarten() {
  const lenis = new Lenis({ lerp: 0.12, wheelMultiplier: 1 });
  lenisAktiv = lenis;
  lenis.on('scroll', ScrollTrigger.update);
  const takt = (t: number) => lenis.raf(t * 1000);
  gsap.ticker.add(takt);
  gsap.ticker.lagSmoothing(0);
  // Sprungmarken (#ablauf …) weich anfahren; Hash und Fokus wie beim normalen Link
  const klick = (ev: MouseEvent) => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const a = (ev.target as HTMLElement).closest('a[href^="#"], a[href^="/#"]');
    if (!a) return;
    const hash = (a.getAttribute('href') ?? '').replace(/^\//, '');
    const ziel = hash.length > 1 ? document.querySelector<HTMLElement>(hash) : null;
    if (!ziel) return;
    ev.preventDefault();
    history.pushState(null, '', hash);
    lenis.scrollTo(ziel, { offset: -64 });
    if (!ziel.hasAttribute('tabindex')) ziel.setAttribute('tabindex', '-1');
    ziel.focus({ preventScroll: true });
  };
  document.addEventListener('click', klick);
  document.fonts?.ready.then(() => ScrollTrigger.refresh());
  return () => {
    document.removeEventListener('click', klick);
    gsap.ticker.remove(takt);
    lenis.destroy();
    lenisAktiv = null;
  };
}

/**
 * GSAP-Effekt an einem Element: läuft nur mit erlaubter Bewegung, räumt sich selbst auf (gsap.context).
 * Ersetzt das wiederholte ref + Effekt + context + revert in den Kapiteln.
 */
export function useGsap<T extends HTMLElement>(wirkung: (el: T) => void, deps: unknown[] = []) {
  const ref = useRef<T>(null);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el || !bewegungErlaubt()) return;
    const ctx = gsap.context(() => wirkung(el), el);
    return () => ctx.revert();
  }, deps);
  return ref;
}

/**
 * Überschrift, deren Wörter beim ersten Erscheinen nacheinander aus einer Kante steigen.
 * Der volle Text bleibt als Name für Vorleseprogramme erhalten; ohne JavaScript steht er ganz normal da.
 */
export function Titel({ text, as = 'h2', className = '', id }: { text: string; as?: 'h1' | 'h2' | 'h3' | 'p'; className?: string; id?: string }) {
  const ref = useRef<HTMLElement>(null);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el || !bewegungErlaubt()) return;
    const ctx = gsap.context(() => {
      gsap.from(el.querySelectorAll('.wort > span'), {
        yPercent: 105,
        duration: 0.9,
        ease: 'expo.out',
        stagger: 0.045,
        scrollTrigger: { trigger: el, start: 'top 85%', once: true },
      });
    }, el);
    return () => ctx.revert();
  }, []);
  const woerter = text.split(' ');
  const Tag = as;
  return (
    <Tag ref={ref as never} id={id} className={className} aria-label={text}>
      {woerter.map((w, i) => (
        <Fragment key={i}>
          <span className="wort" aria-hidden="true"><span>{w}</span></span>
          {i < woerter.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </Tag>
  );
}

/** Kleiner Einblender für Absätze und Bilder (einmal, beim ersten Erscheinen). */
export function Einblenden({ children, className = '', verzoegerung = 0 }: { children: ReactNode; className?: string; verzoegerung?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el || !bewegungErlaubt()) return;
    const ctx = gsap.context(() => {
      gsap.from(el, { autoAlpha: 0, y: 24, duration: 0.9, delay: verzoegerung, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 88%', once: true } });
    }, el);
    return () => ctx.revert();
  }, [verzoegerung]);
  return <div ref={ref} className={className}>{children}</div>;
}

export { gsap, ScrollTrigger, useIsoLayoutEffect };

/** Motion-Übergänge (Reiter, Varianten, Schnitt) folgen der Systemeinstellung „Bewegung reduzieren“. */
export function Bewegungsrahmen({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
