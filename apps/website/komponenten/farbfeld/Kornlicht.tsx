'use client';

import { useEffect, useRef } from 'react';
import { motion, useMotionTemplate, useMotionValue, useSpring } from 'motion/react';

/*
 * Kornlicht (Marke „Farbfeld“): das feine Korn des Farbfelds wird um den Cursor heller und dichter, wie Licht,
 * das über eine körnige Fläche streicht (Vorbild Antimetal). Keine groben Pixel: dieselbe SVG-Körnung wie im Feld,
 * nur über eine weiche Kreismaske verstärkt, die dem Cursor mit einer Feder ohne Überschwingen folgt.
 * Nur mit Maus; ohne Maus und bei reduzierter Bewegung steht das Licht ruhig an seinem Startpunkt.
 * 02.12.2026: auf der Startseite nur noch im Hero; gerechnet wird nur, solange der Zeiger über der Fläche ist
 * (pointermove hängt erst nach pointerenter), und ohne CSS-filter auf der bewegten Ebene (farbfeld.css).
 */
type Props = { radius?: number; staerke?: number; start?: [number, number]; className?: string };

export function Kornlicht({ radius = 420, staerke = 0.9, start, className = '' }: Props) {
  const [s0, s1] = start ?? [0.72, 0.62];
  const ref = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0), y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 36, damping: 20 }), sy = useSpring(y, { stiffness: 36, damping: 20 });
  const maske = useMotionTemplate`radial-gradient(${radius}px circle at ${sx}px ${sy}px, #000 0%, rgba(0,0,0,.45) 45%, transparent 75%)`;

  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const r0 = el.getBoundingClientRect();
    x.jump(r0.width * s0); y.jump(r0.height * s1);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const maus = (e: PointerEvent) => { const r = el.getBoundingClientRect(); x.set(e.clientX - r.left); y.set(e.clientY - r.top); };
    const rein = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      el.addEventListener('pointermove', maus, { passive: true });
    };
    const raus = () => el.removeEventListener('pointermove', maus);
    el.addEventListener('pointerenter', rein);
    el.addEventListener('pointerleave', raus);
    return () => { el.removeEventListener('pointerenter', rein); el.removeEventListener('pointerleave', raus); raus(); };
  }, [x, y, s0, s1]);

  return (
    <motion.div ref={ref} className={`ff-kornlicht ${className}`} aria-hidden="true"
      style={{ WebkitMaskImage: maske, maskImage: maske, opacity: staerke }} />
  );
}
