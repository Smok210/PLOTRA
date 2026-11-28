"use client";
import { useEffect, useState, useSyncExternalStore } from "react";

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
const nichts = () => () => {};
/** false beim Server-Rendern und beim Hydrieren, danach true (ohne setState im Effekt). */
export const useImBrowser = () => useSyncExternalStore(nichts, () => true, () => false);
