'use client';
/*
 * Website veröffentlichen (Nutzer 27.11.2026): Knopf, Stand und Ausgabe des letzten Laufs. Der Lauf sichert den
 * Redaktionsstand in Git, prüft die Inhalte, baut die statische Website und lädt sie auf den Webspace (plotra.ai).
 */
import { useCallback, useEffect, useState } from 'react';

type Stand = {
  eingerichtet: boolean;
  laeuft: boolean;
  ergebnis: string | null;
  zeit: string | null;
  log: string;
  fehler?: string;
  seit: { name: string; zeit: string; stand: string } | null;
  veroeffentlichungen: { name: string; zeit: string; stand: string }[];
  geaendert: { pfad: string; art: string; name: string }[];
};
const datum = (s: string) => new Date(s).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

export default function Veroeffentlichen() {
  const [s, setS] = useState<Stand | null>(null);
  const [fehler, setFehler] = useState('');
  const laden = useCallback(() => fetch('/keystatic-veroeffentlichen/status', { cache: 'no-store' }).then((r) => r.json() as Promise<Stand>), []);
  // erster Stand, danach alle 2 s, solange ein Lauf läuft
  useEffect(() => {
    let aktiv = true;
    laden().then((j) => aktiv && setS(j));
    return () => {
      aktiv = false;
    };
  }, [laden]);
  const laeuft = !!s?.laeuft;
  useEffect(() => {
    if (!laeuft) return;
    const t = setInterval(() => laden().then(setS), 2000);
    return () => clearInterval(t);
  }, [laeuft, laden]);
  async function starten() {
    if (!confirm('Den aktuellen Stand der Redaktion auf plotra.ai veröffentlichen?')) return;
    setFehler('');
    const r = await fetch('/keystatic-veroeffentlichen/status', { method: 'POST' });
    const j = (await r.json()) as Stand;
    if (j.fehler) setFehler(j.fehler);
    setS(j);
  }
  const ok = s?.ergebnis?.startsWith('veröffentlicht');
  return (
    <main style={{ maxWidth: 820, margin: '0 auto', padding: '40px 20px' }}>
      <p style={{ margin: 0 }}>
        <a href="/keystatic" style={{ color: '#3e7c80' }}>← Zur Redaktion</a>
      </p>
      <h1 style={{ fontSize: 28, fontWeight: 500, margin: '16px 0 8px' }}>Website veröffentlichen</h1>
      <p style={{ margin: '0 0 20px', color: '#5f6669', lineHeight: 1.5 }}>
        Sichert den Stand der Redaktion, prüft die Inhalte, baut die Website und lädt sie auf plotra.ai. Dauert etwa zwei Minuten.
      </p>
      <button
        type="button"
        onClick={starten}
        disabled={!s || s.laeuft}
        style={{ height: 44, padding: '0 20px', border: 0, borderRadius: 8, background: '#22292b', color: '#fff', fontSize: 15, cursor: s?.laeuft ? 'wait' : 'pointer', opacity: !s || s.laeuft ? 0.6 : 1 }}
      >
        {s?.laeuft ? 'Wird veröffentlicht …' : 'Jetzt veröffentlichen'}
      </button>
      {fehler && <p style={{ color: '#b0442a' }}>{fehler}</p>}
      {s && (
        <section style={{ marginTop: 28 }}>
          <p style={{ margin: '0 0 8px', fontWeight: 600 }}>
            {s.seit ? `Geändert seit der letzten Veröffentlichung (${datum(s.seit.zeit)})` : 'Noch keine Veröffentlichung von hier – alles wird hochgeladen'}
          </p>
          {s.seit && !s.geaendert.length && <p style={{ margin: 0, color: '#5f6669' }}>Keine Änderungen an Inhalten oder Bildern.</p>}
          {s.geaendert.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
              {s.geaendert.map((g) => (
                <li key={g.pfad}>
                  {g.name} <span style={{ color: '#5f6669' }}>· {g.art}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {s && (
        <section style={{ marginTop: 28 }}>
          <p style={{ margin: '0 0 8px', fontWeight: 600 }}>
            Letzter Lauf{s.zeit ? `: ${new Date(s.zeit).toLocaleString('de-DE')}` : ': noch keiner'}
            {s.ergebnis && (
              <span style={{ marginLeft: 8, padding: '2px 8px', borderRadius: 4, fontWeight: 500, background: ok ? '#e3efef' : '#f6e3d9' }}>{s.ergebnis}</span>
            )}
          </p>
          {s.veroeffentlichungen.length > 0 && (
            <p style={{ margin: '0 0 10px', color: '#5f6669', fontSize: 13.5 }}>
              Bisher veröffentlicht: {s.veroeffentlichungen.map((v) => `${datum(v.zeit)} (${v.stand})`).join(' · ')}
            </p>
          )}
          {s.log && (
            <pre style={{ background: '#fff', border: '1px solid #dadad5', borderRadius: 8, padding: 14, fontSize: 12.5, lineHeight: 1.45, whiteSpace: 'pre-wrap', maxHeight: 460, overflow: 'auto' }}>{s.log}</pre>
          )}
        </section>
      )}
    </main>
  );
}
