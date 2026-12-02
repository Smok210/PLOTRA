'use client';

import { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';

/**
 * Szene einmal abspielen (q 0 → 1), sobald das Element zum Teil sichtbar ist (ruhige Startseite, 29.11.2026):
 * kein Anhalten beim Scrollen, kein Umschalten. Reduzierte Bewegung: sofort Endbild (q = 1, still).
 */
export function useEinmalAbspielen(ref: React.RefObject<HTMLElement | null>, verzoegerung = 0, dauer = 2600, schwelle = 0.5) {
  const ruhig = useReducedMotion() ?? false;
  const [q, setQ] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (ruhig || !el) return;
    setQ(0);
    let raf = 0, start = 0, timer = 0, zuletzt = -1;
    // Fortschritt in Schritten von 1/40, setState nur bei Änderung (02.12.2026, vorher 1/300 in jedem Bild)
    const lauf = (t: number) => {
      if (!start) start = t;
      const k = Math.min(1, (t - start) / dauer);
      const stufe = Math.round(k * 40) / 40;
      if (stufe !== zuletzt) { zuletzt = stufe; setQ(stufe); }
      if (k < 1) raf = requestAnimationFrame(lauf);
    };
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      timer = window.setTimeout(() => { raf = requestAnimationFrame(lauf); }, verzoegerung);
    }, { threshold: schwelle });
    io.observe(el);
    return () => { io.disconnect(); clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [ref, verzoegerung, dauer, schwelle, ruhig]);
  return { q, still: ruhig };
}
