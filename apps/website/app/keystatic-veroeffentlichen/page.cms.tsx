'use client';
/*
 * Website veröffentlichen (Nutzer 27.11.2026): Knopf, Stand und Ausgabe des letzten Laufs. Der Lauf sichert den
 * Redaktionsstand in Git, prüft die Inhalte, baut die statische Website und lädt sie auf den Webspace (plotra.ai).
 */
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { FARBE, Kopf } from './kopf';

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
/** inhalt/blog/de/slug.mdx (auch mit apps/website/ davor) → Links in Keystatic und in die Vorschau */
function eintragLinks(pfad: string) {
  const m = /(?:^|\/)inhalt\/(blog|glossar)\/(de|en)\/([^/]+)\.mdx$/.exec(pfad);
  if (!m) return null;
  return { bearbeiten: `/keystatic/collection/${m[1]}${m[2] === 'de' ? 'De' : 'En'}/item/${m[3]}`, vorschau: `/keystatic-vorschau/${m[2]}/${m[1]}/${m[3]}` };
}

type Meldung = { datei: string | null; text: string; name: string; link: string | null };
type Verweis = Meldung & { nr: number | string; key: string; art?: string };
type Pruefung = { zeit: string; anzahl: { artikel: number; begriffe: number }; fehler: Meldung[]; warnungen: Meldung[]; todos: Verweis[]; fehlendeLinks: Verweis[] };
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
  // Inhaltsprüfung (dieselbe wie vor dem Veröffentlichen): beim Öffnen und auf Knopfdruck
  const [p, setP] = useState<Pruefung | null>(null);
  const [prueft, setPrueft] = useState(true);
  const holePruefung = useCallback(
    () =>
      fetch('/keystatic-veroeffentlichen/pruefung', { cache: 'no-store' })
        .then((r) => r.json())
        .then((j) => {
          const kaputt = j.fehler && !Array.isArray(j.fehler);
          setP(kaputt ? null : j);
          if (kaputt) setFehler(j.fehler);
        })
        .finally(() => setPrueft(false)),
    [],
  );
  useEffect(() => {
    void holePruefung();
  }, [holePruefung]);
  const pruefen = () => {
    setPrueft(true);
    void holePruefung();
  };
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
    <main style={{ maxWidth: 880, margin: '0 auto', padding: '24px 20px 60px' }}>
      <Kopf aktiv="/keystatic-veroeffentlichen" />
      <h1 style={{ fontSize: 28, fontWeight: 500, margin: '16px 0 8px' }}>Website veröffentlichen</h1>
      <p style={{ margin: '0 0 20px', color: '#5f6669', lineHeight: 1.5 }}>
        Sichert den Stand der Redaktion, prüft die Inhalte, baut die Website und lädt sie auf plotra.ai. Dauert etwa zwei Minuten.
      </p>
      <button
        type="button"
        onClick={starten}
        disabled={!s || s.laeuft || !!p?.fehler.length}
        style={{ height: 44, padding: '0 20px', border: 0, borderRadius: 8, background: '#22292b', color: '#fff', fontSize: 15, cursor: s?.laeuft ? 'wait' : 'pointer', opacity: !s || s.laeuft || p?.fehler.length ? 0.6 : 1 }}
      >
        {s?.laeuft ? 'Wird veröffentlicht …' : 'Jetzt veröffentlichen'}
      </button>
      {!!p?.fehler.length && (
        <p style={{ color: FARBE.rot, margin: '10px 0 0' }}>Erst die {p.fehler.length === 1 ? 'Fehlermeldung' : `${p.fehler.length} Fehler`} unten beheben – sonst bricht das Veröffentlichen ab.</p>
      )}
      {fehler && <p style={{ color: '#b0442a' }}>{fehler}</p>}
      <Pruefbericht p={p} prueft={prueft} pruefen={pruefen} />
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
                  {eintragLinks(g.pfad) && g.art !== 'gelöscht' && (
                    <>
                      {' · '}
                      <a href={eintragLinks(g.pfad)!.bearbeiten} style={{ color: FARBE.petrol }}>
                        bearbeiten
                      </a>
                      {' · '}
                      <a href={eintragLinks(g.pfad)!.vorschau} target="_blank" rel="noopener" style={{ color: FARBE.petrol }}>
                        Vorschau
                      </a>
                    </>
                  )}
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

const zeile = { padding: '6px 0', borderTop: `1px solid ${FARBE.linie}`, fontSize: 14, lineHeight: 1.45 } as const;

/** Name des Eintrags, mit Link in Keystatic und in die Vorschau, wenn es einer ist */
function Eintrag({ m }: { m: Meldung }) {
  const vorschau = m.datei ? eintragLinks(m.datei)?.vorschau : null;
  return m.link ? (
    <>
      <a href={m.link} style={{ color: FARBE.petrol, fontWeight: 500 }}>
        {m.name}
      </a>
      {vorschau && (
        <>
          {' '}
          <a href={vorschau} target="_blank" rel="noopener" style={{ color: FARBE.grau, fontSize: 13 }}>
            (Vorschau)
          </a>
        </>
      )}
    </>
  ) : (
    <b style={{ fontWeight: 500 }}>{m.name}</b>
  );
}

function Gruppe({ titel, anzahl, farbe, offen, children }: { titel: string; anzahl: number; farbe: string; offen?: boolean; children: ReactNode }) {
  if (!anzahl) return null;
  return (
    <details open={offen} style={{ background: '#fff', border: `1px solid ${FARBE.linie}`, borderRadius: 8, padding: '10px 14px', marginTop: 10 }}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
        <span style={{ display: 'inline-block', minWidth: 26, textAlign: 'center', padding: '0 6px', marginRight: 8, borderRadius: 4, background: farbe, fontWeight: 600 }}>{anzahl}</span>
        {titel}
      </summary>
      <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>{children}</ul>
    </details>
  );
}

function Pruefbericht({ p, prueft, pruefen }: { p: Pruefung | null; prueft: boolean; pruefen: () => void }) {
  return (
    <section style={{ marginTop: 28 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <p style={{ margin: 0, fontWeight: 600 }}>Inhaltsprüfung</p>
        {p && (
          <span style={{ color: FARBE.grau, fontSize: 13.5 }}>
            {p.anzahl.artikel} Artikel und {p.anzahl.begriffe} Glossar-Einträge · {datum(p.zeit)}
          </span>
        )}
        <button type="button" onClick={pruefen} disabled={prueft} style={{ marginLeft: 'auto', height: 32, padding: '0 12px', border: `1px solid ${FARBE.linie}`, borderRadius: 6, background: '#fff', cursor: 'pointer' }}>
          {prueft ? 'Prüft …' : 'Erneut prüfen'}
        </button>
      </div>
      {!p && <p style={{ color: FARBE.grau }}>{prueft ? 'Prüft …' : 'Noch nicht geprüft.'}</p>}
      {p && !p.fehler.length && (
        <p style={{ margin: '10px 0 0', padding: '8px 12px', borderRadius: 6, background: FARBE.hellPetrol }}>Keine Fehler – bereit zum Veröffentlichen.</p>
      )}
      {p && (
        <>
          <Gruppe titel="Fehler (verhindern das Veröffentlichen)" anzahl={p.fehler.length} farbe={FARBE.hellRot} offen>
            {p.fehler.map((m, i) => (
              <li key={i} style={zeile}>
                <Eintrag m={m} /> – {m.text}
              </li>
            ))}
          </Gruppe>
          <Gruppe titel="Hinweise (Suchmaschinen und Umfang)" anzahl={p.warnungen.length} farbe={FARBE.gelb}>
            {p.warnungen.map((m, i) => (
              <li key={i} style={zeile}>
                <Eintrag m={m} /> – {m.text}
              </li>
            ))}
          </Gruppe>
          <Gruppe titel="Links auf Artikel oder Begriffe, die es noch nicht gibt" anzahl={p.fehlendeLinks.length} farbe="#eceeec">
            {p.fehlendeLinks.map((m, i) => (
              <li key={i} style={zeile}>
                <Eintrag m={m} /> – {m.art} „{m.key}“{m.nr === 'relatedPosts' ? ' unter „Verwandte Artikel“' : ` (Zeile ${m.nr})`}
                <span style={{ color: FARBE.grau }}> · {m.nr === 'relatedPosts' ? 'wird ausgelassen' : 'erscheint als normaler Text'}, bis es ihn gibt</span>
              </li>
            ))}
          </Gruppe>
          <Gruppe titel="Offene Prüfungen im Text (TODO)" anzahl={p.todos.length} farbe="#eceeec">
            {p.todos.map((m, i) => (
              <li key={i} style={zeile}>
                <Eintrag m={m} /> <span style={{ color: FARBE.grau }}>Zeile {m.nr}</span> – {m.text}
              </li>
            ))}
          </Gruppe>
        </>
      )}
    </section>
  );
}
