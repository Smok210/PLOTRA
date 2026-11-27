'use client';
/*
 * Bilder der Redaktion: hochladen (Ziehen oder Auswählen), Pfad kopieren und in Keystatic ins Feld „Titelbild“ oder in
 * den Baustein „Grafik“ einsetzen. Zeigt, wo ein Bild verwendet wird; unbenutzte lassen sich löschen.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { FARBE, Kopf, bytes } from '../kopf';

type Bild = { name: string; pfad: string; bytes: number; zeit: string; verwendet: string[] };
const API = '/keystatic-veroeffentlichen/bilder/dateien';

export default function Bilder() {
  const [bilder, setBilder] = useState<Bild[] | null>(null);
  const [suche, setSuche] = useState('');
  const [nurFrei, setNurFrei] = useState(false);
  const [meldung, setMeldung] = useState<{ text: string; ok: boolean } | null>(null);
  const [laedt, setLaedt] = useState(false);
  const [ziehen, setZiehen] = useState(false);
  const [ordnung, setOrdnung] = useState<'neu' | 'name' | 'gross'>('neu');
  const [masse, setMasse] = useState<Record<string, [number, number]>>({});
  const eingabe = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch(API, { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => setBilder(j.bilder));
  }, []);

  async function hochladen(dateien: FileList | File[]) {
    setLaedt(true);
    setMeldung(null);
    const fertig: string[] = [];
    const kleiner: string[] = [];
    for (const d of Array.from(dateien)) {
      const send = async (ersetzen: boolean) => {
        const f = new FormData();
        f.set('datei', d);
        if (ersetzen) f.set('ersetzen', '1');
        return fetch(API, { method: 'POST', body: f });
      };
      let r = await send(false);
      let j = await r.json();
      if (r.status === 409 && j.vorhanden && confirm(`${j.vorhanden} gibt es schon. Ersetzen? Alle Artikel mit diesem Bild zeigen danach das neue.`)) {
        r = await send(true);
        j = await r.json();
      }
      if (j.bilder) setBilder(j.bilder);
      if (j.ok) fertig.push(j.pfad);
      if (j.ok && j.verkleinert) kleiner.push(`${j.name} auf ${j.verkleinert.breite} px Breite verkleinert (${bytes(j.verkleinert.vorher)} → ${bytes(j.verkleinert.nachher)})`);
      else if (j.fehler && r.status !== 409) {
        setMeldung({ text: `${d.name}: ${j.fehler}`, ok: false });
      }
    }
    if (fertig.length) {
      await navigator.clipboard?.writeText(fertig[fertig.length - 1]).catch(() => {});
      setMeldung({ text: `Hochgeladen: ${fertig.join(', ')} – Pfad ist kopiert.${kleiner.length ? ` ${kleiner.join('; ')}.` : ''}`, ok: true });
    }
    setLaedt(false);
  }

  async function loeschen(b: Bild) {
    if (!confirm(`${b.name} löschen? Erst mit dem nächsten Veröffentlichen auch auf plotra.ai.`)) return;
    const r = await fetch(`${API}?name=${encodeURIComponent(b.name)}`, { method: 'DELETE' });
    const j = await r.json();
    if (j.bilder) setBilder(j.bilder);
    setMeldung(j.ok ? { text: `${b.name} gelöscht.`, ok: true } : { text: j.fehler, ok: false });
  }

  async function kopieren(p: string) {
    await navigator.clipboard?.writeText(p).catch(() => {});
    setMeldung({ text: `Kopiert: ${p}`, ok: true });
  }

  const sichtbar = useMemo(() => {
    const q = suche.trim().toLowerCase();
    const liste = (bilder ?? []).filter((b) => (!q || b.name.includes(q) || b.verwendet.some((v) => v.includes(q))) && (!nurFrei || !b.verwendet.length));
    const vergleich = {
      neu: (a: Bild, b: Bild) => b.zeit.localeCompare(a.zeit),
      name: (a: Bild, b: Bild) => a.name.localeCompare(b.name),
      gross: (a: Bild, b: Bild) => b.bytes - a.bytes,
    }[ordnung];
    return [...liste].sort(vergleich);
  }, [bilder, suche, nurFrei, ordnung]);

  /** Pixelmaße aus dem geladenen Vorschaubild (auch wenn es vor dem Hydrieren schon geladen war) */
  const merke = (name: string, i: HTMLImageElement) => {
    if (i.naturalWidth) setMasse((m) => (m[name] ? m : { ...m, [name]: [i.naturalWidth, i.naturalHeight] }));
  };
  const gross = (b: Bild) => !b.name.endsWith('.svg') && b.bytes > GROSS;

  return (
    <main style={{ maxWidth: 1080, margin: '0 auto', padding: '24px 20px 60px' }}>
      <Kopf aktiv="/keystatic-veroeffentlichen/bilder" />
      <h1 style={{ fontSize: 28, fontWeight: 500, margin: '16px 0 8px' }}>Bilder</h1>
      <p style={{ margin: '0 0 18px', color: FARBE.grau, lineHeight: 1.5 }}>
        Grafiken und Titelbilder für Blog und Glossar. Nach dem Hochladen den Pfad kopieren und in Keystatic ins Feld „Titelbild“ oder in den Baustein
        „Grafik“ einsetzen. Titelbilder im Format 16:9, Grafiken am besten als SVG; höchstens 5 MB. Rasterbilder breiter als 2400 px werden beim Hochladen verkleinert.
      </p>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setZiehen(true);
        }}
        onDragLeave={() => setZiehen(false)}
        onDrop={(e) => {
          e.preventDefault();
          setZiehen(false);
          if (e.dataTransfer.files.length) void hochladen(e.dataTransfer.files);
        }}
        style={{
          border: `2px dashed ${ziehen ? FARBE.petrol : FARBE.linie}`,
          background: ziehen ? FARBE.hellPetrol : '#fff',
          borderRadius: 10,
          padding: 24,
          textAlign: 'center',
          marginBottom: 14,
        }}
      >
        <p style={{ margin: '0 0 10px' }}>{laedt ? 'Wird hochgeladen …' : 'Dateien hierher ziehen oder'}</p>
        <button
          type="button"
          disabled={laedt}
          onClick={() => eingabe.current?.click()}
          style={{ height: 38, padding: '0 16px', border: 0, borderRadius: 8, background: FARBE.tinte, color: '#fff', fontSize: 14, cursor: 'pointer' }}
        >
          Dateien auswählen
        </button>
        <input
          ref={eingabe}
          type="file"
          multiple
          accept=".svg,.png,.jpg,.jpeg,.webp"
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void hochladen(e.target.files);
            e.target.value = '';
          }}
        />
        <p style={{ margin: '10px 0 0', fontSize: 12.5, color: FARBE.grau }}>Dateinamen werden vereinheitlicht (klein, ohne Umlaute und Leerzeichen).</p>
      </div>

      {meldung && (
        <p role="status" style={{ padding: '8px 12px', borderRadius: 6, background: meldung.ok ? FARBE.hellPetrol : FARBE.hellRot, margin: '0 0 14px' }}>
          {meldung.text}
        </p>
      )}

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <input
          type="search"
          placeholder="Name oder Artikel suchen"
          aria-label="Bilder nach Name oder Artikel suchen"
          value={suche}
          onChange={(e) => setSuche(e.target.value)}
          style={{ height: 36, padding: '0 10px', border: `1px solid ${FARBE.linie}`, borderRadius: 6, fontSize: 14, minWidth: 260 }}
        />
        <label style={{ fontSize: 14, display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={nurFrei} onChange={(e) => setNurFrei(e.target.checked)} /> nur unbenutzte
        </label>
        <select
          value={ordnung}
          onChange={(e) => setOrdnung(e.target.value as typeof ordnung)}
          aria-label="Sortieren"
          style={{ height: 36, padding: '0 8px', border: `1px solid ${FARBE.linie}`, borderRadius: 6, fontSize: 14, background: '#fff' }}
        >
          <option value="neu">Neueste zuerst</option>
          <option value="name">Name</option>
          <option value="gross">Größte zuerst</option>
        </select>
        <span style={{ color: FARBE.grau, fontSize: 13.5 }}>{bilder ? `${sichtbar.length} von ${bilder.length}` : 'Lädt …'}</span>
      </div>

      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 12 }}>
        {sichtbar.map((b) => (
          <li key={b.name} style={{ background: '#fff', border: `1px solid ${FARBE.linie}`, borderRadius: 10, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div style={{ aspectRatio: '16 / 9', background: '#f0f0ec', display: 'grid', placeItems: 'center' }}>
              <img
                src={`${b.pfad}?v=${encodeURIComponent(b.zeit)}`}
                alt=""
                loading="lazy"
                ref={(i) => {
                  if (i?.complete) merke(b.name, i);
                }}
                onLoad={(e) => merke(b.name, e.currentTarget)}
                style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
              />
            </div>
            <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
              <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12.5, overflowWrap: 'anywhere' }}>{b.name}</span>
              <span style={{ fontSize: 12.5, color: FARBE.grau }}>
                {bytes(b.bytes)}
                {masse[b.name] && !b.name.endsWith('.svg') ? ` · ${masse[b.name][0]} × ${masse[b.name][1]} px` : ''} · {new Date(b.zeit).toLocaleDateString('de-DE')}
              </span>
              {gross(b) && (
                <span style={{ fontSize: 12, padding: '3px 8px', borderRadius: 5, background: FARBE.gelb, alignSelf: 'flex-start' }}>
                  Groß: lädt langsam, besser verkleinern (unter {bytes(GROSS)})
                </span>
              )}
              <span style={{ fontSize: 12.5, color: b.verwendet.length ? FARBE.tinte : FARBE.grau }} title={b.verwendet.join('\n')}>
                {b.verwendet.length ? `verwendet in ${b.verwendet.length === 1 ? b.verwendet[0] : `${b.verwendet.length} Einträgen`}` : 'nicht verwendet'}
              </span>
              <span style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                <button type="button" onClick={() => kopieren(b.pfad)} style={knopf}>
                  Pfad kopieren
                </button>
                {!b.verwendet.length && (
                  <button type="button" onClick={() => loeschen(b)} style={{ ...knopf, color: FARBE.rot }}>
                    Löschen
                  </button>
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}

/** Rastergrafiken über dieser Größe bremsen die Seite; Hinweis auf der Karte */
const GROSS = 500 * 1024;

const knopf = { height: 30, padding: '0 10px', border: `1px solid ${FARBE.linie}`, borderRadius: 6, background: '#fff', fontSize: 13, cursor: 'pointer' } as const;
