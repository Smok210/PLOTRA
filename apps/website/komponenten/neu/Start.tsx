'use client';

import { useRef, type ReactNode } from 'react';
import { APP_URL, KONTAKT_URL } from '@/inhalt/seiten';
import { useDesktop, useReducedMotion, useTrackProgress, seg } from './scroll';
import { Haken, Mark, PfeilRechts } from './Marke';
import { Luftbild } from './Luftbild';
import { FloorPlan } from './Grundriss';
import { COURT, Massing } from './Iso';
import { AppMock, STAGES } from './AppMock';

/*
 * Startseite nach dem Lovable-Entwurf (25.11.2026): Einstieg mit Luftbild, Aussage, fünf Schritte als
 * Scroll-Geschichte, Präsentationsmappe, Tarife. Alle Zahlen gehören zur Beispielstudie Leipziger Straße 1, Dresden.
 */

const Legend = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <span className={`t-legend ${className}`}>{children}</span>
);

export function Einstieg() {
  return (
    <section className="sky-first pb-24 pt-36 lg:pt-44">
      <div className="site-container site-container-wide">
        <div className="grid min-w-0 gap-x-6 gap-y-8 lg:grid-cols-12">
          <h1 className="t-hero whitespace-nowrap lg:col-span-6">Adresse rein.</h1>
          <p className="t-hero whitespace-nowrap text-ink-60 lg:col-span-6 lg:text-right">Studie raus.</p>
          <p className="t-body min-w-0 max-w-md text-ink-60 lg:col-span-5">
            Baukörper, möblierte Grundrisse, Kennzahlen und Prüfung nach Landesbauordnung. Aus einem Grundstück, bevor das Erstgespräch beginnt.
          </p>
          <form
            className="flex min-w-0 flex-col gap-2 rounded-lg border border-hairline bg-white p-1 sm:h-12 sm:flex-row sm:items-center lg:col-span-6 lg:col-start-7"
            action={`${APP_URL}project/new`}
            method="get"
          >
            <label className="sr-only" htmlFor="adresse">Adresse oder Flurstück</label>
            <input id="adresse" name="adresse" defaultValue="Leipziger Straße 1, Dresden" autoComplete="street-address"
              className="t-body h-10 w-full min-w-0 bg-transparent px-3 outline-none sm:w-auto sm:flex-1" />
            <button type="submit" className="knopf-neu knopf-neu--haupt h-10 px-4 text-[14px]">
              Studie erzeugen
              <PfeilRechts className="size-4" />
            </button>
          </form>
        </div>
        <Luftbild />
      </div>
    </section>
  );
}

export function Aussage() {
  const facts = [['3.566 m²', 'Grundstück'], ['9.368 m²', 'BGF'], ['82', 'Wohnungen']];
  return (
    <section className="bg-paper py-28 lg:py-36">
      <div className="site-container site-container-reading">
        <p className="t-say max-w-5xl">
          Wie viel passt auf dieses Grundstück? PLOTRA antwortet in Minuten,{' '}
          <span className="text-ink-60">mit Baukörpern, Wohnungen und Flächen aus einer einzigen Adresse.</span>
        </p>
        <div className="mt-20 grid gap-10 border-t border-hairline pt-10 sm:grid-cols-3">
          {facts.map(([v, l]) => (
            <div key={l}>
              <div className="t-chapter tnum">{v}</div>
              <Legend className="mt-3 block text-ink-60">{l}</Legend>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const STEP_COPY = [
  'Flurstück 848/a +2 gefunden, Grenzen nachgezogen, 3.566 m² gemessen.',
  'Planungsrecht, Nutzungen, Erschließung, Grün und Gelände am Ort.',
  'Haus 1 als Winkel, Haus 2 als Zeile: GFZ 2,63 und 9.368 m² BGF.',
  'Haus 1, Regelgeschoss: neun möblierte Wohnungen.',
  '20 von 20 Abstandsflächen eingehalten, 82 Wohnungen, 33 Stellplätze.',
];

export function Schritte() {
  const track = useRef<HTMLDivElement>(null);
  const desktop = useDesktop();
  const reduced = useReducedMotion();
  const pinned = desktop && !reduced;
  const p = useTrackProgress(track, pinned);
  const n = STAGES.length;
  const stage = pinned ? Math.min(n - 1, Math.floor(p * n)) : n - 1;
  const t = pinned ? Math.min(1, p * n - stage) : 1;
  return (
    <section id="produkt" className="bg-paper">
      <div ref={track} style={{ height: pinned ? `${n * 80}vh` : 'auto' }}>
        <div className={`${pinned ? 'sticky top-0 h-screen' : ''} flex flex-col justify-center py-24`}>
          <div className="site-container site-container-visual grid items-center gap-10 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <h2 className="t-chapter">Fünf Schritte, ein Durchgang.</h2>
              <ol className="mt-10 border-t border-hairline">
                {STAGES.map((s, i) => (
                  <li key={s} className="relative border-b border-hairline py-4">
                    <span className={`block text-[22px] leading-tight transition-colors duration-500 ${i === stage ? 'text-ink' : 'text-ink-60/45'}`}>{s}</span>
                    <div className={`grid transition-[grid-template-rows,opacity] duration-500 ${i === stage ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
                      <p className="t-body overflow-hidden pt-2 text-ink-60">{STEP_COPY[i]}</p>
                    </div>
                    {i === stage && <span aria-hidden="true" className="absolute -bottom-px left-0 h-px bg-ink" style={{ width: `${(pinned ? t : 1) * 100}%` }} />}
                  </li>
                ))}
              </ol>
              <a href="/produkt/grundstueck/" className="mt-8 inline-flex items-center gap-2 text-[14px] text-ink-60 hover:text-ink">
                Die Schritte im Einzelnen <PfeilRechts className="size-4" />
              </a>
            </div>
            <div className="rounded-xl border border-hairline bg-white p-2 lg:col-span-8">
              <AppMock stage={stage} t={t} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

const Fact = ({ k, v }: { k: string; v: string }) => (
  <div className="flex items-baseline justify-between border-b border-hairline py-1">
    <span className="text-ink-60">{k}</span>
    <span className="tnum">{v}</span>
  </div>
);

/** Ein Präsentationsblatt: Kopfzeile, große Darstellung, Seitenspalte mit Aussage und Werten, Fußzeile. */
function Sheet({ no, title, lead, facts, scale, children }: { no: number; title: string; lead: string; facts: [string, string][]; scale: string; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col text-[9px] leading-snug">
      <div className="flex items-center justify-between border-b border-ink pb-1.5">
        <span className="flex items-center gap-1.5 font-medium"><Mark className="size-3" />Leipziger Straße 1, Dresden</span>
        <span className="t-legend !text-[8px] text-ink-60">Machbarkeitsstudie · {String(no).padStart(2, '0')} / 05</span>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[1fr_32%] gap-4 pt-3">
        <div className="min-h-0 rounded-sm bg-canvas p-2">{children}</div>
        <div className="flex min-h-0 flex-col">
          <div className="text-[15px] font-medium leading-tight" style={{ fontFamily: 'var(--font-display)' }}>{title}</div>
          <p className="mt-1.5 text-ink-60">{lead}</p>
          <div className="mt-auto">{facts.map(([k, v]) => <Fact key={k} k={k} v={v} />)}</div>
        </div>
      </div>
      <div className="mt-2 flex justify-between text-ink-60"><span>V1 Winkel + Zeile</span><span>{scale}</span></div>
    </div>
  );
}

const MIX: [string, number][] = [['1-Zi.', 14], ['2-Zi.', 28], ['3-Zi.', 26], ['4-Zi.', 14]];
const KeyFigures = () => (
  <div className="grid h-full grid-cols-2 gap-3 p-2">
    <div className="flex flex-col justify-between">
      <span className="t-legend !text-[8px] text-ink-60">Wohnungen</span>
      <span className="tnum text-[44px] font-medium leading-none" style={{ fontFamily: 'var(--font-display)' }}>82</span>
      <span className="text-ink-60">in zwei Häusern, IV–VI Geschosse</span>
    </div>
    <div className="flex flex-col justify-end gap-1.5">
      <span className="t-legend !text-[8px] text-ink-60">Wohnungsmix (Beispiel)</span>
      {MIX.map(([l, n]) => (
        <div key={l} className="flex items-center gap-2">
          <span className="w-7">{l}</span>
          <span className="h-2 bg-ink" style={{ width: `${(n / 28) * 70}%` }} />
          <span className="tnum text-ink-60">{n}</span>
        </div>
      ))}
    </div>
    <div className="col-span-2 flex flex-col gap-1">
      <span className="t-legend !text-[8px] text-ink-60">Flächeneffizienz NUF / BGF</span>
      <div className="flex h-3 overflow-hidden rounded-sm bg-white"><span className="bg-ink" style={{ width: '76.6%' }} /></div>
      <div className="flex justify-between tnum text-ink-60"><span>7.174 m² NUF</span><span>76,6 %</span><span>9.368 m² BGF</span></div>
    </div>
  </div>
);

const SHEETS: [string, ReactNode][] = [
  ['Lage', <Sheet key="a" no={1} title="Grundstück und Lage" lead="Drei Flurstücke in der Neustadt, Innenbereich nach § 34 BauGB." facts={[['Flurstück', '848/a +2'], ['Gemarkung', 'Neustadt'], ['Grundstück', '3.566 m²']]} scale="ohne Maßstab"><Massing blocks={COURT} rise={0} className="h-full w-full" /></Sheet>],
  ['Baukörper', <Sheet key="b" no={2} title="Baukörper" lead="Haus 1 als Winkel an der Straßenecke, Haus 2 als Zeile im Süden." facts={[['GFZ', '2,63'], ['BGF', '9.368 m²'], ['Geschosse', 'IV–VI']]} scale="ohne Maßstab"><Massing blocks={COURT} className="h-full w-full" /></Sheet>],
  ['Grundriss', <Sheet key="c" no={3} title="Regelgeschoss Haus 1" lead="Neun möblierte Wohnungen um einen Kern." facts={[['Wohnungen', '9'], ['Wohnfläche', '636 m²'], ['Ø Größe', '71 m²']]} scale="1:200"><FloorPlan className="h-full w-full" /></Sheet>],
  ['Abstandsflächen', <Sheet key="d" no={4} title="Abstandsflächen" lead="Tiefe 0,4 H, mindestens 3 m. Alle Flächen liegen auf dem Grundstück." facts={[['Eingehalten', '20 / 20'], ['Tiefe', '0,4 H'], ['Mindestens', '3 m']]} scale="ohne Maßstab"><Massing blocks={COURT} setbacks={1} className="h-full w-full" /></Sheet>],
  ['Kennzahlen', <Sheet key="e" no={5} title="Kennzahlen" lead="Die Studie in Zahlen, für Bauherr, Bank und Planungsamt." facts={[['Grundstück', '3.566 m²'], ['GFZ', '2,63'], ['Stellplätze', '33']]} scale="Beispielwerte"><KeyFigures /></Sheet>],
];

export function Mappe() {
  const track = useRef<HTMLDivElement>(null);
  const desktop = useDesktop();
  const reduced = useReducedMotion();
  const pinned = desktop && !reduced;
  const raw = useTrackProgress(track, pinned);
  const fan = pinned ? seg(raw, 0.08, 0.8) : 1;
  return (
    <section id="mappe" className="bg-paper">
      <div ref={track} style={{ height: pinned ? '220vh' : 'auto' }}>
        <div className={`${pinned ? 'sticky top-0 h-screen' : ''} flex flex-col justify-center overflow-hidden py-24`}>
          <div className="site-container site-container-wide">
            <div className="grid gap-6 lg:grid-cols-12">
              <h2 className="t-chapter lg:col-span-5">Alles als Mappe für den nächsten Termin.</h2>
              <p className="t-body text-ink-60 lg:col-span-4 lg:col-start-8">
                Ein Klick exportiert die Studie als PDF-Mappe: für das Gespräch mit Bauherr, Bank oder Planungsamt. Dazu DXF, 3DM und XLSX zur Weiterbearbeitung.
              </p>
            </div>
            <div className={pinned ? 'relative mt-16 h-[46vh]' : 'mt-12 grid gap-6 sm:grid-cols-2'}>
              {SHEETS.map(([title, art], i) => {
                const style = pinned
                  ? { left: `calc((100% - 46vh * 1.414) * ${(i * fan) / 4})`, top: `${(SHEETS.length - 1 - i) * 10 * (1 - fan)}px`, zIndex: i }
                  : undefined;
                return (
                  <article key={title} style={style}
                    className={`${pinned ? 'absolute h-full' : ''} aspect-[1.414] rounded-md border border-hairline bg-white p-4 text-ink shadow-[0_24px_48px_-28px_rgba(37,37,37,.35)]`}>
                    {art}
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* Tarife wie auf /preise/ (Nutzerentscheidung 18.11.2026), hier nur die Eckdaten. */
const TARIFE: { name: string; preis: string; knopf: string; href: string; punkte: string[] }[] = [
  { name: 'Free', preis: '0 €', knopf: 'Kostenlos testen', href: APP_URL, punkte: ['Ein Projekt', '50 Credits im Monat', 'Baukörper und Kennzahlen'] },
  { name: 'Pro', preis: '79 €', knopf: 'Pro wählen', href: APP_URL, punkte: ['Projekte ohne Grenze', '1.000 Credits im Monat', 'Umweltdaten und alle Exporte'] },
  { name: 'Studio', preis: '249 €', knopf: 'Studio wählen', href: APP_URL, punkte: ['2.500 Credits im Monat', 'Grundrisse bis zum Möbel', '7 Tage testen mit Jahresabo'] },
  { name: 'Enterprise', preis: 'Auf Anfrage', knopf: 'Kontakt aufnehmen', href: KONTAKT_URL, punkte: ['Anmeldung per SSO', 'Persönlicher Support', 'Eigene Datenanbindungen'] },
];

export function Tarife() {
  return (
    <section id="preise" className="bg-paper pt-28 text-ink lg:pt-36">
      <div className="site-container pb-28">
        <h2 className="t-say max-w-3xl">Vier Tarife. Starten Sie bei null.</h2>
        <p className="t-body mt-5 max-w-md text-ink-60">
          Credits bezahlen die Rechenarbeit. <a className="underline underline-offset-4 hover:text-ink" href="/preise/">Alle Leistungen im Vergleich</a>
        </p>
        <div className="mt-16 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {TARIFE.map((t) => {
            const hi = t.name === 'Pro';
            return (
              <div key={t.name} className={`flex flex-col rounded-lg border bg-white p-7 ${hi ? 'border-ink' : 'border-hairline'}`}>
                <div className="flex items-center justify-between">
                  <span className="t-body font-medium">{t.name}</span>
                  {hi && <Legend className="text-ink-60">Empfohlen</Legend>}
                </div>
                <div className="t-chapter tnum mt-8">
                  {t.preis}
                  {t.preis.endsWith('€') && <span className="t-body ml-1 text-ink-60">/ Monat</span>}
                </div>
                <ul className="mt-8 flex-1 space-y-3">
                  {t.punkte.map((x) => (
                    <li key={x} className="flex gap-2 text-[15px] text-ink-60"><Haken className="mt-1 size-3.5 shrink-0" />{x}</li>
                  ))}
                </ul>
                <a href={t.href} className={`knopf-neu mt-10 h-11 justify-between px-4 text-[14px] ${hi ? 'knopf-neu--haupt' : 'knopf-neu--zweit'}`}>
                  {t.knopf}
                  <PfeilRechts className="size-4" />
                </a>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
