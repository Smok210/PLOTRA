"use client";
import { useEffect, useState, type RefObject } from "react";

export function useMedia(query: string) {
  const [match, setMatch] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatch(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return match;
}

export const useReducedMotion = () => useMedia("(prefers-reduced-motion: reduce)");
export const useDesktop = () => useMedia("(min-width: 1024px)");

/** 0..1 progress of a tall track while its sticky child is pinned. */
export function useTrackProgress(ref: RefObject<HTMLElement | null>, enabled = true) {
  const [p, setP] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    let target = 0;
    let current = 0;
    let previousTime = 0;
    const tick = (time: number) => {
      const delta = previousTime ? Math.min(64, time - previousTime) : 16;
      previousTime = time;
      current += (target - current) * (1 - Math.exp(-delta / 85));
      if (Math.abs(target - current) < 0.0001) current = target;
      setP(current);
      raf = current === target ? 0 : requestAnimationFrame(tick);
    };
    const update = () => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const total = el.offsetHeight - window.innerHeight;
      target = total > 0 ? Math.min(1, Math.max(0, -r.top / total)) : 1;
      if (!raf) { previousTime = 0; raf = requestAnimationFrame(tick); }
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      cancelAnimationFrame(raf);
    };
  }, [ref, enabled]);
  return p;
}

export const seg = (p: number, a: number, b: number) => Math.min(1, Math.max(0, (p - a) / (b - a)));
