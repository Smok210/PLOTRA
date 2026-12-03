'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { useSprache } from '@/komponenten/sprache';
import { CLIPS, type ClipName } from '@/inhalt/clips';

/*
 * Ein Clip aus der App: Standbild sofort, Video lädt erst, wenn es ins Bild kommt, läuft stumm in Schleife und hält außerhalb an.
 * Bei reduzierter Bewegung bleibt das Standbild. Gibt es keine Aufnahme in dieser Sprache, zeigt er die Szene aus `ersatz`.
 */
export function Clip({ name, ersatz, className = '' }: { name: ClipName; ersatz?: React.ReactNode; className?: string }) {
  const lang = useSprache();
  const ruhig = useReducedMotion() ?? false;
  const ref = useRef<HTMLVideoElement>(null);
  const [laden, setLaden] = useState(false);
  const sprachen = CLIPS[name] ?? [];
  const sprache = sprachen.includes(lang) ? lang : sprachen[0];
  useEffect(() => {
    const v = ref.current;
    if (!v || ruhig) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setLaden(true); v.play().catch(() => {}); } else v.pause();
    }, { rootMargin: '200px 0px' });
    io.observe(v);
    return () => io.disconnect();
  }, [ruhig, sprache]);
  if (!sprache) return <>{ersatz ?? null}</>;
  const basis = `/video/${name}-${sprache}`;
  return (
    <video ref={ref} className={`ff-clip ${className}`} muted loop playsInline preload="none" poster={`${basis}.webp`} aria-hidden="true">
      {laden && !ruhig && <source src={`${basis}.mp4`} type="video/mp4" />}
    </video>
  );
}

/** true, wenn es für diesen Namen eine Aufnahme gibt */
export const hatClip = (name: ClipName) => (CLIPS[name] ?? []).length > 0;
