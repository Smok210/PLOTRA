'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/* Schritt-Bühne der Startseite. Die Szene bleibt stehen; der Schritt, der die Auslöselinie kreuzt,
   bestimmt ihren Zustand (data-schritt, data-var, data-pruef). Das Aussehen der Zustände steht im CSS. */

const VARIANTEN: Record<string, [string, string, string]> = {
  a: ['A', '1,8', 'winkelform'],
  b: ['B', '1,6', 'zeile'],
  c: ['C', '2,2', 'uform'],
};
const GESPRAECH: Record<string, [string, string]> = {
  a: ['Winkel mit Punkthaus, Ziel-GFZ 1,8.', 'Variante A erzeugt: GFZ 1,8.'],
  b: ['Versuche zwei Zeilen.', 'Variante B erzeugt: GFZ 1,6.'],
  c: ['Jetzt eine U-Form.', 'Variante C erzeugt: GFZ 2,2.'],
  '3': ['Wie viele Wohnungen sind es?', '42 Wohnungen, davon 16 mit zwei Zimmern.'],
  abstand: ['Halten alle Wände die Abstandsflächen ein?', 'Ja. Alle Wände halten 0,4 H ein.'],
  brand: ['Ist der zweite Rettungsweg gesichert?', 'Ja, über die Aufstellfläche an der Straße.'],
  bplan: ['Passt die Variante zum B-Plan?', 'Ja. GRZ, GFZ und Geschosse liegen in den Festsetzungen.'],
  sonne: ['Wie viel Sonne bekommt der Hof?', '5,2 Stunden direkte Sonne am Stichtag.'],
};
const PRUEFUNGEN = ['abstand', 'brand', 'bplan', 'sonne'];

export function Story({ children }: { children: ReactNode }) {
  const wurzel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const story = wurzel.current;
    if (!story) return;
    const alle = <T extends Element>(s: string) => Array.from(story.querySelectorAll<T>(s));
    const szene = story.querySelector<HTMLElement>('.story__szene')!;
    const schritte = alle<HTMLElement>('.story__schritt');
    const tafeln = alle<HTMLElement>('.story__tafel');
    const marken = alle<HTMLElement>('.story__fortschritt span');
    const frage = story.querySelector<HTMLElement>('[data-chat-frage]')!;
    const antwort = story.querySelector<HTMLElement>('[data-chat-antwort]')!;
    const chatfeld = story.querySelector<HTMLElement>('.chat')!;
    const tippfeld = story.querySelector<HTMLElement>('[data-tippe]');
    const tipptext = tippfeld?.dataset.tippe ?? '';
    const ruhig = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let aktiv = 0;
    let zyklus: ReturnType<typeof setInterval> | undefined;
    let tipper: ReturnType<typeof setInterval> | undefined;
    let chattakt: ReturnType<typeof setTimeout> | undefined;

    function variante(v: string) {
      szene.dataset.var = v;
      const w = VARIANTEN[v];
      if (!w) return;
      alle('[data-var-name]').forEach((e) => { e.textContent = w[0]; });
      alle('[data-var-gfz]').forEach((e) => { e.textContent = w[1]; });
      alle<HTMLElement>('[data-form]').forEach((e) => e.classList.toggle('gewaehlt', e.dataset.form === w[2]));
    }
    function chat(k: string) {
      clearTimeout(chattakt);
      chatfeld.classList.remove('beantwortet');
      const g = GESPRAECH[k];
      if (!g) { chatfeld.classList.remove('offen'); return; }
      frage.textContent = g[0];
      antwort.textContent = g[1];
      chatfeld.classList.add('offen');
      chattakt = setTimeout(() => chatfeld.classList.add('beantwortet'), ruhig ? 0 : 700);
    }
    function pruefe(k: string) {
      szene.dataset.pruef = k;
      alle<HTMLElement>('.story__tafel [data-pruef]').forEach((e) => e.classList.toggle('aktiv', e.dataset.pruef === k));
      if (k) chat(k);
    }
    function tippe() {
      if (!tippfeld) return;
      clearInterval(tipper);
      if (ruhig) { tippfeld.textContent = tipptext; return; }
      let n = 0;
      tippfeld.textContent = '';
      tipper = setInterval(() => {
        n += 1;
        tippfeld.textContent = tipptext.slice(0, n);
        if (n >= tipptext.length) clearInterval(tipper);
      }, 70);
    }
    function setze(n: number) {
      if (n === aktiv) return;
      aktiv = n;
      szene.dataset.schritt = String(n);
      schritte.forEach((s, i) => s.classList.toggle('aktiv', i + 1 === n));
      tafeln.forEach((t, i) => { t.classList.toggle('aktiv', i + 1 === n); t.setAttribute('aria-hidden', String(i + 1 !== n)); });
      marken.forEach((m, i) => m.classList.toggle('aktiv', i + 1 <= n));
      clearInterval(zyklus);
      pruefe('');
      if (n === 1) { variante(''); tippe(); chat(''); }
      else if (n === 2) {
        let i = 0;
        variante('a'); chat('a');
        if (!ruhig) zyklus = setInterval(() => { i = (i + 1) % 3; variante('abc'[i]); chat('abc'[i]); }, 5600);
      } else if (n === 4) {
        let p = 0;
        variante('a'); pruefe(PRUEFUNGEN[0]);
        if (!ruhig) zyklus = setInterval(() => { p = (p + 1) % PRUEFUNGEN.length; pruefe(PRUEFUNGEN[p]); }, 6400);
      } else { variante('a'); chat(String(n)); }
    }
    /* Auslöselinie: am Desktop die Bildmitte, auf dem Handy knapp unter der stehenden Szene. */
    function messe() {
      const linie = innerHeight * (matchMedia('(min-width: 1000px)').matches ? 0.5 : 0.68);
      let n = 1;
      schritte.forEach((s, i) => { if (s.getBoundingClientRect().top <= linie) n = i + 1; });
      setze(n);
    }
    addEventListener('scroll', messe, { passive: true });
    addEventListener('resize', messe);
    messe();
    return () => {
      removeEventListener('scroll', messe);
      removeEventListener('resize', messe);
      clearInterval(zyklus); clearInterval(tipper); clearTimeout(chattakt);
    };
  }, []);

  return <div className="story" ref={wurzel}>{children}</div>;
}
