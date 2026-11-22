'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Fenster des KI-Assistenten mit einem abgetippten Gespräch.
 * Fragen und Antworten stammen aus dem Assistenten selbst (Beispielprojekt Leipziger Straße 1, Dresden,
 * Modus „Nur lesen“, 17.11.2026) und sind gekürzt. Ohne Skript und bei „weniger Bewegung“ steht das ganze Gespräch da.
 */
type Teil = { art: 'frage' | 'werkzeug' | 'antwort' | 'tabelle'; text: string; tippen?: number; start: number };

const GESPRAECH: Teil[] = (() => {
  const teile: Omit<Teil, 'start'>[] = [
    { art: 'frage', text: 'Hält diese Variante die Abstandsflächen ein?' },
    { art: 'werkzeug', text: 'Abstandsflächen prüfen' },
    { art: 'antwort', text: 'Ja, die Variante hält die Abstandsflächen ein. Die Prüfung mit 0,4·H und mindestens 3 m ergab keine Verstöße und eine Konfliktfläche von 0 m².' },
    { art: 'antwort', text: 'Es wurde ein Gebäude geprüft. Seine größte Abstandsflächentiefe beträgt 6,4 m.' },
    { art: 'frage', text: 'Vergleiche Variante 1 und Variante 2. Welche hat die höhere GFZ?' },
    { art: 'werkzeug', text: 'Varianten auflisten' },
    { art: 'antwort', text: 'Variante 1 hat die höhere GFZ.' },
    { art: 'tabelle', text: '' },
    { art: 'antwort', text: 'Variante 1 liegt bei der GFZ also um rund 0,58 höher.' },
  ];
  let t = 10;
  return teile.map((m) => {
    let tippen: number | undefined;
    let start = t;
    if (m.art === 'frage') { tippen = t; t += Math.ceil(m.text.length / 2) + 8; start = t; t += 10; }
    else if (m.art === 'werkzeug') t += 22;
    else if (m.art === 'tabelle') t += 16;
    else t += Math.ceil(m.text.length / 3) + 10;
    return { ...m, tippen, start };
  });
})();
const ENDE = GESPRAECH[GESPRAECH.length - 1].start + Math.ceil(GESPRAECH[GESPRAECH.length - 1].text.length / 3) + 100;
/** Die Schleife beginnt bei der zweiten Frage: Das erste Gespräch steht immer da, das Fenster ist nie leer. */
const NEUSTART = GESPRAECH[4].tippen! - 20;
const PLATZHALTER = 'Sagen Sie PLOTRA, was Sie tun möchten';

export function Assistentchat() {
  // Start mit dem vollständigen Gespräch (so steht es auch im ausgelieferten HTML), danach läuft die Schleife.
  const [takt, setTakt] = useState(ENDE);
  const verlauf = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Schmal wächst der Verlauf mit dem Inhalt: Höhe des vollständigen Gesprächs festhalten, damit die Schleife nichts verschiebt.
    const el = verlauf.current;
    if (el && window.matchMedia('(max-width: 999px)').matches) el.style.minHeight = `${el.offsetHeight}px`;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const uhr = window.setInterval(() => setTakt((t) => (t >= ENDE ? NEUSTART : t + 1)), 45);
    return () => window.clearInterval(uhr);
  }, []);

  const tippt = GESPRAECH.find((m) => m.art === 'frage' && takt >= m.tippen! && takt < m.start);
  return (
    <div className="ki" role="img" aria-label="Gespräch mit dem KI-Assistenten: Er prüft die Abstandsflächen einer Variante und vergleicht zwei Varianten nach GFZ und BGF.">
      <div className="ki-kopf" aria-hidden="true">
        {/* Grenzpunkt statt Funkelstern; rechts der echte Modus des Assistenten */}
        <svg className="ki-punkt" viewBox="0 0 14 14" width="14" height="14"><circle cx="7" cy="7" r="5" fill="#16332D" stroke="currentColor" strokeWidth="3" /></svg>
        <span className="ki-titel">Assistent</span>
        <span className="ki-projekt">Leipziger Straße 1 · Variante 1</span>
        <span className="ki-modus">Nur lesen</span>
      </div>
      <div className="ki-verlauf" aria-hidden="true" ref={verlauf}>
        {GESPRAECH.filter((m) => takt >= m.start).map((m, i) => {
          if (m.art === 'frage') return <p className="ki-frage" key={i}>{m.text}</p>;
          if (m.art === 'werkzeug') return <p className="ki-werkzeug" key={i}><span></span>{m.text}</p>;
          if (m.art === 'tabelle') return (
            <table className="ki-tabelle" key={i}>
              <thead><tr><th></th><th>Variante 1</th><th>Variante 2</th></tr></thead>
              <tbody>
                <tr><th scope="row">GFZ</th><td>3,08</td><td>2,50</td></tr>
                <tr><th scope="row">BGF</th><td>10.965 m²</td><td>8.897 m²</td></tr>
              </tbody>
            </table>
          );
          return <p className="ki-antwort" key={i}>{m.text.slice(0, (takt - m.start) * 3) || '…'}</p>;
        })}
      </div>
      <div className="ki-eingabe" aria-hidden="true">
        <span className={tippt ? 'ki-eingabe__text ki-eingabe__text--tippt' : 'ki-eingabe__text'}>{tippt ? tippt.text.slice(0, (takt - tippt.tippen!) * 2) : PLATZHALTER}</span>
        <span className="ki-senden"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M12 19V5M6 11l6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
      </div>
    </div>
  );
}
