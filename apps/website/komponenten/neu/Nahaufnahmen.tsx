'use client';

import { memo, type CSSProperties, type ReactNode } from 'react';
import { useKennzahlen, useSprache, useT } from '../sprache';
import { FLURSTUECKE, VARIANTEN_PRUEFUNG } from './ablauf-daten';
import { BAEUME, PARZELLE, UMGEBUNG, abschnitt, glatt, kurve, pfad, type P } from './geometrie';

/*
 * Nahaufnahmen des Ablaufs (Vorbilder: Synaps, Snaptrude, Framer, Linear): nie die ganze App, sondern das eine Werkzeug als
 * stilisiertes Objekt auf körnigem Grund. Jede Szene ist Code mit echten Daten der Beispielstudie (Leipziger Straße 1, Dresden)
 * und wird über q (0 … 1, Scrollfortschritt im Schritt) gesteuert.
 * Quellen: Flurstücke aus dem ALKIS Sachsen, Varianten und Abstandsflächen aus Generator und Prüfung der App (ablauf-daten.ts),
 * Texte des KI-Assistenten wie in der App (Werkzeuge „Variante lesen“, „Zone bebauen“, „Abstandsflächen prüfen“, Freigabe).
 */

export const seg = abschnitt;
export const ein = (q: number, a: number, b: number) => kurve(seg(q, a, b));

/* ---------- Zeiger: fährt zwischen Stationen (Prozent der Bühne), Klickring bei den Klickzeiten ---------- */

export type Station = { t: number; x: number; y: number };
export function Zeiger({ q, wege, klicks, sichtbar = [0, 1], greift }: { q: number; wege: Station[]; klicks: number[]; sichtbar?: [number, number]; greift?: [number, number][] }) {
  let x = wege[0].x, y = wege[0].y;
  for (let i = 1; i < wege.length; i++) {
    const a = wege[i - 1], b = wege[i];
    if (q >= a.t) { const k = glatt(seg(q, a.t, b.t)); x = a.x + (b.x - a.x) * k; y = a.y + (b.y - a.y) * k; }
  }
  const an = q >= sichtbar[0] && q <= sichtbar[1];
  const klick = klicks.find((t) => q >= t && q < t + 0.07);
  const r = klick !== undefined ? seg(q, klick, klick + 0.07) : 0;
  const hand = greift?.some(([a, b]) => q >= a && q <= b);
  return (
    <span className="nh-zeiger" style={{ left: `${x}%`, top: `${y}%`, opacity: an ? 1 : 0 }} aria-hidden="true">
      {klick !== undefined && <i style={{ transform: `scale(${0.4 + r * 2.6})`, opacity: 1 - r }} />}
      {hand
        ? <svg viewBox="0 0 24 24" className="nh-hand"><path d="M8 11V5.5a1.5 1.5 0 013 0V10m0-1.5V4a1.5 1.5 0 013 0v5m0-1a1.5 1.5 0 013 0v2m0-.5a1.5 1.5 0 013 0V15c0 3.5-2.5 6-6 6h-1.5c-2 0-3.4-.8-4.6-2.3L4.6 15.5a1.5 1.5 0 012.2-2L8 14.6V11z" /></svg>
        : <svg viewBox="0 0 24 24" style={{ transform: `scale(${klick !== undefined && r < 0.4 ? 0.86 : 1})` }}><path d="M5 3l14 8-6 1.6L10 19z" /></svg>}
    </span>
  );
}

export const Karte = ({ className = '', style, children }: { className?: string; style?: CSSProperties; children?: ReactNode }) => (
  <div className={`nh-karte ${className}`} style={style}>{children}</div>
);

export const Haken = () => <svg viewBox="0 0 16 16" aria-hidden="true" className="nh-haken"><path d="M3.5 8.5l3 3 6-7" /></svg>;

/** Text, der sich Zeichen für Zeichen tippt (Anteil k) */
const tippe = (text: string, k: number) => text.slice(0, Math.round(k * text.length));
/** Wörter, die nacheinander erscheinen (Anteil k) */
function Fluss({ text, k }: { text: string; k: number }) {
  const w = text.split(' ');
  const n = Math.round(k * w.length);
  return <>{w.map((x, i) => <span key={i} style={{ opacity: i < n ? 1 : 0 }}>{x} </span>)}</>;
}

/* ---------- 1 und 2 auf einer Karte: Adresse tippen, wählen, die Karte erscheint; auf demselben Ausschnitt die Flurstücke wählen ---------- */

const ADRESSE = 'Leipziger Straße 1, Dresden';
const FL_VB = '-96 -66 192 128';
const GEWAEHLT = FLURSTUECKE.filter((f) => f.wahl).sort((a, b) => b.m2 - a.m2);
const schwer = (p: P[]): P => p.reduce<P>((s, [x, y]) => [s[0] + x / p.length, s[1] + y / p.length], [0, 0]);
const inProzent = ([x, y]: P): P => [((x + 96) / 192) * 100, ((y + 66) / 128) * 100];
// Karte: links 4 %, oben 8 %, 66 % breit, Seitenverhältnis 192 : 128 auf der Bühne 16 : 10,5 – in beiden Schritten gleich
const KARTE_POS = { l: 4, t: 8, b: 66 };
const aufBuehne = ([px, py]: P): P => [KARTE_POS.l + (px / 100) * KARTE_POS.b, KARTE_POS.t + (py / 100) * (KARTE_POS.b * (128 / 192) * (16 / 10.5))];
const KLICK = [0.16, 0.34, 0.5];
// Suchfeld: erst mittig, nach der Wahl oben links auf der Karte (Mitte in Prozent der Bühne)
const SUCHE_A = { x: 50, y: 30, b: 58 }, SUCHE_B = { x: KARTE_POS.l + 2 + 19, y: KARTE_POS.t + 3, b: 38 };

const LageGrund = memo(function LageGrund() { return <>{UMGEBUNG.map((k, i) => <path key={i} d={pfad(k.fp)} className="nh-bestand" />)}</>; });
const LageBaeume = memo(function LageBaeume() { return <>{BAEUME.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={Math.max(1.4, r)} className="nh-baum" />)}</>; });

function Lageplan({ wahl = [], grenze = 0 }: { wahl?: number[]; grenze?: number }) {
  return (
    <svg viewBox={FL_VB} aria-hidden="true">
      <LageGrund />
      {FLURSTUECKE.map((f) => {
        const k = f.wahl ? GEWAEHLT.indexOf(f) : -1;
        const an = k >= 0 ? wahl[k] ?? 0 : 0;
        return <path key={f.nr} d={pfad(f.p)} className={`nh-flur ${f.wahl ? 'nh-flur--wahl' : ''}`} style={{ fillOpacity: an * 0.24 }} />;
      })}
      <LageBaeume />
      {grenze > 0 && <path d={pfad(PARZELLE)} className="nh-parzelle" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - grenze} />}
    </svg>
  );
}

function Suchfeld({ text, gewaehlt, k, kursor }: { text: string; gewaehlt: boolean; k: number; kursor: boolean }) {
  const t = useT();
  const x = SUCHE_A.x + (SUCHE_B.x - SUCHE_A.x) * k, y = SUCHE_A.y + (SUCHE_B.y - SUCHE_A.y) * k, b = SUCHE_A.b + (SUCHE_B.b - SUCHE_A.b) * k;
  return (
    <Karte className="nh-suche" style={{ left: `${x}%`, top: `${y}%`, width: `${b}%`, transform: 'translateX(-50%)', fontSize: `${1.8 - 0.45 * k}cqi`, height: `${5.6 - 1.4 * k}cqi` }}>
      <svg viewBox="0 0 24 24" className="nh-lupe" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
      <span className="nh-tipp">{text}{kursor && <b className="nh-caret" />}{!text && <span className="nh-platzhalter">{t('Adresse oder Flurstück', 'Address, coordinates or property')}</span>}</span>
      {gewaehlt && <span className="nh-suche-ok"><Haken /></span>}
    </Karte>
  );
}

function Adresse({ q }: { q: number }) {
  const t = useT();
  const n = Math.round(seg(q, 0.04, 0.34) * ADRESSE.length);
  const liste = seg(q, 0.34, 0.4) * (1 - seg(q, 0.58, 0.64));
  const gewaehlt = q > 0.56;
  const k = glatt(seg(q, 0.62, 0.86));
  const karte = ein(q, 0.62, 0.9);
  return (
    <>
      <Karte className="nh-kataster" style={{ left: `${KARTE_POS.l}%`, top: `${KARTE_POS.t}%`, width: `${KARTE_POS.b}%`, opacity: karte, transform: `scale(${0.97 + 0.03 * karte})` }}>
        <Lageplan />
        <span className="nh-kataster-quelle">{t('Kataster · ALKIS Sachsen', 'Cadastre · ALKIS Saxony')}</span>
      </Karte>
      <Suchfeld text={ADRESSE.slice(0, n)} gewaehlt={gewaehlt} k={k} kursor={!gewaehlt} />
      <Karte className="nh-liste" style={{ left: `${SUCHE_A.x}%`, top: `${SUCHE_A.y + 10}%`, width: `${SUCHE_A.b}%`, transform: `translate(-50%, ${(1 - liste) * -8}px)`, opacity: liste }}>
        <p className={q > 0.5 ? 'ist-gewaehlt' : ''}><b>Leipziger Straße 1</b><span>01097 Dresden, {t('Deutschland', 'Germany')}</span></p>
        <p><b>Straße des 17. Juni 1</b><span>01257 Dresden, {t('Deutschland', 'Germany')}</span></p>
      </Karte>
      <Zeiger q={q} klicks={[0.54]} sichtbar={[0.36, 0.7]} wege={[{ t: 0.36, x: 76, y: 82 }, { t: 0.52, x: 36, y: 45 }, { t: 0.7, x: 52, y: 62 }]} />
    </>
  );
}

function Flurstuecke({ q }: { q: number }) {
  const t = useT();
  const KENNZAHLEN = useKennzahlen();
  const wahl = KLICK.map((t) => ein(q, t + 0.02, t + 0.1));
  const grenze = glatt(seg(q, 0.6, 0.82));
  const summe = ein(q, 0.8, 0.92);
  const auswahl = ein(q, 0.02, 0.12);
  const ziele = GEWAEHLT.map((f) => aufBuehne(inProzent(schwer(f.p))));
  return (
    <>
      <Karte className="nh-kataster" style={{ left: `${KARTE_POS.l}%`, top: `${KARTE_POS.t}%`, width: `${KARTE_POS.b}%` }}>
        <Lageplan wahl={wahl} grenze={grenze} />
        <span className="nh-kataster-quelle">{t('Kataster · ALKIS Sachsen', 'Cadastre · ALKIS Saxony')}</span>
      </Karte>
      <Suchfeld text={ADRESSE} gewaehlt k={1} kursor={false} />
      <Karte className="nh-auswahl" style={{ opacity: auswahl, transform: `translateX(${(1 - auswahl) * 10}px)` }}>
        <p className="nh-klein">{t('Auswahl', 'Selection')}</p>
        <ul>
          {GEWAEHLT.map((f, i) => (
            <li key={f.nr} style={{ opacity: wahl[i], transform: `translateY(${(1 - wahl[i]) * 6}px)` }}>
              <i className="ist-an" />{t('Flurstück', 'Parcel')} {f.nr}<span>Neustadt</span>
            </li>
          ))}
        </ul>
        <p className="nh-auswahl-summe" style={{ opacity: summe }}>{t('Grundstück', 'Plot')} <b>{KENNZAHLEN.grundstueck}</b></p>
        <span className={`nh-knopf ${q > 0.9 ? 'ist-an' : ''}`} style={{ opacity: 0.3 + 0.7 * summe }}>{t('Projekt anlegen', 'Create project')}</span>
      </Karte>
      <Zeiger q={q} klicks={[...KLICK, 0.9]} sichtbar={[0, 0.98]}
        wege={[{ t: 0, x: 52, y: 62 }, { t: KLICK[0] - 0.02, x: ziele[0][0], y: ziele[0][1] }, { t: KLICK[1] - 0.02, x: ziele[1][0], y: ziele[1][1] },
          { t: KLICK[2] - 0.02, x: ziele[2][0], y: ziele[2][1] }, { t: 0.86, x: 85, y: 45.6 }]} />
    </>
  );
}

/* ---------- 3 und 4 KI-Assistent: Vorhaben beschreiben, Rückfragen beantworten, freigeben, rechnen ---------- */

const CHAT = {
  de: {
    VORHABEN: 'Wohnungsbau mit rund 100 Wohnungen, Gewerbe im Erdgeschoss und Tiefgarage. Vor allem Zwei- und Dreizimmerwohnungen.',
    ANTWORT_1: 'Das Grundstück hat 3.566 m² und liegt im Innenbereich nach § 34 BauGB: das Vorhaben muss sich in die Umgebung einfügen. Zwei Fragen, bevor ich rechne:',
    FRAGEN: ['Darf ein Hochpunkt über die Nachbarhäuser hinausgehen?', 'Welche Dichte peilen Sie an?'],
    ANTWORT_RF: 'Ein Hochpunkt bis VIII Geschosse ist in Ordnung, GFZ etwa 3,0.',
    ANTWORT_2: 'Gut. Ich rechne fünf Bauformen auf dem Grundstück und prüfe jede auf Abstandsflächen.',
  },
  en: {
    VORHABEN: 'Housing with around 100 units, commercial on the ground floor and an underground garage. Mostly two- and three-room units.',
    ANTWORT_1: 'The plot has 3,566 m² and lies in a built-up area under § 34 BauGB: the project has to fit into its surroundings. Two questions before I calculate:',
    FRAGEN: ['May a high point rise above the neighbouring buildings?', 'Which density are you aiming for?'],
    ANTWORT_RF: 'A high point of up to VIII floors is fine, FAR around 3.0.',
    ANTWORT_2: 'Good. I will calculate five building types on the plot and check each one for setback areas.',
  },
};
const useChat = () => CHAT[useSprache()];

function Werkzeug({ name, fertig, sicht, zusatz }: { name: string; fertig: boolean; sicht: boolean; zusatz?: string }) {
  if (!sicht) return null;
  return <p className="nh-werkzeug">{fertig ? <Haken /> : <i className="nh-dreht" />}{name}{zusatz && <span>{zusatz}</span>}</p>;
}

function Chat({ kopf, verlauf, eingabe, senden }: { kopf?: ReactNode; verlauf: ReactNode; eingabe: string; senden: boolean }) {
  const t = useT();
  return (
    <Karte className="nh-chat">
      <p className="nh-chat-kopf"><b>{t('KI-Assistent', 'AI assistant')}</b><span>Leipziger Straße 1 · {t('Variante 1', 'Scenario 1')}</span></p>
      {kopf}
      <div className="nh-verlauf"><div>{verlauf}</div></div>
      <div className={`nh-eingabe ${eingabe ? 'ist-voll' : ''}`}>
        <span>{eingabe || t('Sagen Sie PLOTRA, was Sie tun möchten…', 'Tell PLOTRA what you want to do…')}{eingabe && <b className="nh-caret" />}</span>
        <i className={`nh-senden ${senden ? 'ist-an' : ''}`}><svg viewBox="0 0 16 16"><path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" /></svg></i>
      </div>
    </Karte>
  );
}

function Vorhaben({ q }: { q: number }) {
  const t = useT();
  const { VORHABEN, ANTWORT_1, FRAGEN } = useChat();
  const getippt = seg(q, 0.04, 0.4);
  const gesendet = q > 0.44;
  const lesen = q > 0.5, gelesen = q > 0.6;
  const k = seg(q, 0.62, 0.9);
  const fragen = ein(q, 0.88, 0.96);
  return (
    <>
      <Chat eingabe={gesendet ? '' : tippe(VORHABEN, getippt)} senden={getippt >= 1 && !gesendet} verlauf={<>
        {gesendet && <p className="nh-frage">{VORHABEN}</p>}
        <Werkzeug name={t('Variante lesen', 'Read scenario')} sicht={lesen} fertig={gelesen} />
        {k > 0 && <p className="nh-antwort"><Fluss text={ANTWORT_1} k={k} /></p>}
        {fragen > 0 && <ol className="nh-fragen" style={{ opacity: fragen }}>{FRAGEN.map((f) => <li key={f}>{f}</li>)}</ol>}
      </>} />
      <Zeiger q={q} klicks={[0.42]} sichtbar={[0.3, 0.5]} wege={[{ t: 0.3, x: 70, y: 98 }, { t: 0.41, x: 75.3, y: 86 }, { t: 0.5, x: 79, y: 94 }]} />
    </>
  );
}

function Rueckfragen({ q }: { q: number }) {
  const t = useT();
  const { VORHABEN, ANTWORT_1, FRAGEN, ANTWORT_RF, ANTWORT_2 } = useChat();
  const getippt = seg(q, 0.04, 0.26);
  const gesendet = q > 0.29;
  const k = seg(q, 0.33, 0.48);
  const freigabe = q > 0.5;
  const erlaubt = q > 0.62;
  const bebauen = q > 0.66;
  const n = Math.min(5, Math.floor(seg(q, 0.66, 0.86) * 5) + (q > 0.66 ? 1 : 0));
  const prueft = q > 0.86, geprueft = q > 0.94;
  return (
    <>
      <Chat eingabe={gesendet ? '' : tippe(ANTWORT_RF, getippt)} senden={getippt >= 1 && !gesendet} verlauf={<>
        <p className="nh-frage nh-frage--alt">{VORHABEN}</p>
        <p className="nh-antwort nh-antwort--alt">{ANTWORT_1}</p>
        <ol className="nh-fragen">{FRAGEN.map((f) => <li key={f}>{f}</li>)}</ol>
        {gesendet && <p className="nh-frage">{ANTWORT_RF}</p>}
        {k > 0 && <p className="nh-antwort"><Fluss text={ANTWORT_2} k={k} /></p>}
        {freigabe && (
          <div className="nh-freigabe">
            <p>{t('PLOTRA möchte das Projekt ändern.', 'PLOTRA wants to change the project.')}</p>
            {erlaubt ? <span className="nh-klein">{t('Erlaubt', 'Allowed')}</span> : <div><span>{t('Ablehnen', 'Deny')}</span><span className="ist-an">{t('Erlauben', 'Allow')}</span><span className="nh-knopf-dunkel">{t('Immer erlauben', 'Always allow')}</span></div>}
          </div>
        )}
        <Werkzeug name={t('Zone bebauen', 'Build zone')} sicht={bebauen} fertig={n >= 5 && q > 0.86} zusatz={t(`${n} von 5 Bauformen`, `${n} of 5 building types`)} />
        <Werkzeug name={t('Abstandsflächen prüfen', 'Check setback areas')} sicht={prueft} fertig={geprueft} />
      </>} />
      <Zeiger q={q} klicks={[0.27, 0.6]} sichtbar={[0.18, 0.66]} greift={[]}
        wege={[{ t: 0.18, x: 70, y: 98 }, { t: 0.26, x: 75.3, y: 86 }, { t: 0.4, x: 60, y: 84 }, { t: 0.58, x: 31.5, y: 77.5 }, { t: 0.66, x: 36, y: 86 }]} />
    </>
  );
}

/* ---------- 5 Varianten: fünf Bauformen erscheinen nacheinander, jede mit geprüften Abstandsflächen ---------- */

const VAR_VB = '-50 -52 100 100';
function Minikarte({ v, k, pruef }: { v: (typeof VARIANTEN_PRUEFUNG)[number]; k: number; pruef: number }) {
  const gmax = 8;
  return (
    <svg viewBox={VAR_VB} aria-hidden="true">
      <path d={pfad(PARZELLE)} className="nh-v-parzelle" />
      <g style={{ opacity: pruef }}>
        {v.abstand.map((a, i) => <path key={i} d={pfad(a)} className="nh-v-abstand" />)}
      </g>
      {v.bloecke.map((b, i) => (
        <path key={i} d={pfad(b.p)} className="nh-v-block" style={{ opacity: ein(k, i / v.bloecke.length * 0.6, i / v.bloecke.length * 0.6 + 0.4), fill: `color-mix(in oklab, var(--graphit) ${12 + (b.g / gmax) * 46}%, #fff)` }} />
      ))}
    </svg>
  );
}

const BEST = { we: Math.max(...VARIANTEN_PRUEFUNG.map((v) => v.we)), gfz: Math.max(...VARIANTEN_PRUEFUNG.map((v) => v.gfz)), grz: Math.min(...VARIANTEN_PRUEFUNG.map((v) => v.grz)) };
const zwei = (x: number, en = false) => x.toLocaleString(en ? 'en-GB' : 'de-DE', { minimumFractionDigits: 2 });
/* Englische Namen der Bauformen und Stärken (Begriffe der App) */
export const VAR_EN: Record<string, [string, string, string]> = {
  'Punkthäuser': ['Point houses', 'Most open space', 'GRZ 0.19'],
  'Zeilen': ['Rows', 'Most 1-room units', '16 units'],
  'Winkel': ['L-shape', 'Best unit mix', '93 % of target mix'],
  'Blockrand': ['Perimeter block', 'Most 3-room units', '41 units'],
  'U-Form mit Hochpunkt': ['U-shape with high point', 'Best area efficiency', 'NIA 79 % of GFA'],
};
const ROEM = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
export const geschosse = (v: (typeof VARIANTEN_PRUEFUNG)[number]) => {
  const g = v.bloecke.map((b) => b.g);
  const lo = Math.min(...g), hi = Math.max(...g);
  return lo === hi ? ROEM[lo - 1] : `${ROEM[lo - 1]}–${ROEM[hi - 1]}`;
};

function Varianten({ q }: { q: number }) {
  const t = useT();
  const KENNZAHLEN = useKennzahlen();
  const en = useSprache() === 'en';
  const gewaehlt = q > 0.86;
  return (
    <>
      <div className="nh-varianten">
        {VARIANTEN_PRUEFUNG.map((v, i) => {
          const t0 = 0.04 + i * 0.13;
          const k = seg(q, t0, t0 + 0.14);
          const pruef = ein(q, t0 + 0.12, t0 + 0.2);
          const sicht = ein(q, t0, t0 + 0.06);
          const wahl = gewaehlt && i === VARIANTEN_PRUEFUNG.length - 1;
          return (
            <Karte key={v.name} className={`nh-variante ${wahl ? 'ist-gewaehlt' : ''}`} style={{ opacity: sicht, transform: `translateY(${(1 - sicht) * 12}px) ${wahl ? 'scale(1.04)' : ''}` }}>
              <Minikarte v={v} k={k} pruef={pruef} />
              <p className="nh-v-name">{en ? VAR_EN[v.name]?.[0] ?? v.name : v.name}</p>
              <p className="nh-v-staerke" style={{ opacity: ein(q, t0 + 0.14, t0 + 0.22) }}><b>{en ? VAR_EN[v.name]?.[1] ?? v.staerke[0] : v.staerke[0]}</b><span>{en ? VAR_EN[v.name]?.[2] ?? v.staerke[1] : v.staerke[1]}</span></p>
              <dl className="nh-v-werte">
                <div className={v.we === BEST.we ? 'ist-best' : ''}><dt>{t('WE', 'Units')}</dt><dd>{v.we}</dd></div>
                <div className={v.gfz === BEST.gfz ? 'ist-best' : ''}><dt>{t('GFZ', 'FAR')}</dt><dd>{zwei(v.gfz, en)}</dd></div>
                <div><dt>{t('Geschosse', 'Floors')}</dt><dd>{geschosse(v)}</dd></div>
              </dl>
              <p className="nh-v-pruef" style={{ opacity: pruef }}><Haken />{v.flaechen - v.verstoesse} {t('von', 'of')} {v.flaechen} {t('Abstandsflächen', 'setback areas')}</p>
            </Karte>
          );
        })}
      </div>
      <span className="nh-ergebnis" style={{ opacity: ein(q, 0.86, 0.96) }}>
        {t('Gewählt:', 'Selected:')} <b>{t('U-Form mit Hochpunkt', 'U-shape with high point')}</b><i /> <b>{KENNZAHLEN.wohnungen}</b> {t('Wohnungen', 'units')}<i /> {t('GFZ', 'FAR')} <b>{KENNZAHLEN.gfz}</b>
      </span>
      <Zeiger q={q} klicks={[0.84]} sichtbar={[0.7, 0.95]} wege={[{ t: 0.7, x: 70, y: 96 }, { t: 0.83, x: 87, y: 46 }, { t: 0.95, x: 84, y: 60 }]} />
    </>
  );
}

type SzenenProps = { q: number; still: boolean };
const SZENEN: ((p: SzenenProps) => ReactNode)[] = [Adresse, Flurstuecke, Vorhaben, Rueckfragen, Varianten];

/** Schritte, die auf derselben Bühne weiterlaufen (kein Überblenden): Adresse und Flurstücke teilen die Karte */
export const ABLAUF_BUEHNE = (i: number) => (i <= 1 ? 'karte' : `s${i}`);

export function AblaufSzene({ i, q, still }: { i: number; q: number; still: boolean }) {
  const S = SZENEN[i] ?? Adresse;
  return <S q={q} still={still} />;
}
