'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import type { ClipEintrag } from '@/inhalt/clips';

/*
 * Kurzer, stummer Clip mit Standbild. Das Standbild steht immer im HTML (ohne JavaScript, bei reduzierter
 * Bewegung, solange kein Video hinterlegt ist oder wenn es nicht lädt). Das Video lädt erst kurz vor dem
 * Sichtbarwerden, spielt nur im Bild und lässt sich anhalten (WCAG 2.2.2).
 */
export function Clip({ clip, className }: { clip: ClipEintrag; className?: string }) {
  const ruhig = useReducedMotion() ?? false;
  const huelle = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [laden, setLaden] = useState(false);
  const [kaputt, setKaputt] = useState(false);
  const [angehalten, setAngehalten] = useState(false);
  const mitVideo = clip.videos.length > 0 && !ruhig && !kaputt;

  useEffect(() => {
    const el = huelle.current;
    if (!mitVideo || !el) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) setLaden(true);
      const v = video.current;
      if (!v) return;
      if (e.isIntersecting && !angehalten) v.play().catch(() => {});
      else v.pause();
    }, { rootMargin: '200px 0px', threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [mitVideo, angehalten, laden]);

  const umschalten = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) { v.play().catch(() => {}); setAngehalten(false); }
    else { v.pause(); setAngehalten(true); }
  };

  return (
    <div ref={huelle} className={`clip ${className ?? ''}`}>
      <img src={clip.poster} width={clip.breite} height={clip.hoehe} alt={clip.alt} loading="lazy" decoding="async" />
      {mitVideo && laden && (
        <video ref={video} muted loop playsInline preload="auto" poster={clip.poster} aria-hidden="true" tabIndex={-1}
          onError={() => setKaputt(true)}>
          {clip.videos.map((q) => <source key={q.src} src={q.src} type={q.type} onError={(e) => {
            if (!e.currentTarget.nextElementSibling) setKaputt(true);
          }} />)}
        </video>
      )}
      {mitVideo && laden && (
        <button type="button" className="clip-knopf" onClick={umschalten} aria-pressed={angehalten}
          aria-label={angehalten ? 'Bewegtbild abspielen' : 'Bewegtbild anhalten'}>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            {angehalten ? <path d="M3 2l7 4-7 4z" fill="currentColor" /> : <path d="M3 2h2v8H3zM7 2h2v8H7z" fill="currentColor" />}
          </svg>
        </button>
      )}
    </div>
  );
}
