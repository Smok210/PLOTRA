'use client';

import { useEffect, useRef } from 'react';

/**
 * Setzt data-blick am Element: „wartet“, solange es unter dem Fensterrand liegt, „an“, sobald es zu sehen ist.
 * Ohne Skript, bei „weniger Bewegung“ oder wenn das Element beim Laden schon zu sehen ist, bleibt das Attribut weg:
 * dann steht alles sofort und ruhig da. Die Bewegung selbst steht in app/stil/start.css.
 */
export function useImBlick<T extends HTMLElement>(schwelle = 0.3) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !('IntersectionObserver' in window)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight * 0.9 && r.bottom > 0) return;
    el.dataset.blick = 'wartet';
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      el.dataset.blick = 'an';
      io.disconnect();
    }, { threshold: schwelle });
    io.observe(el);
    return () => io.disconnect();
  }, [schwelle]);
  return ref;
}
