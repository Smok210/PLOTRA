'use client';

import { useEffect, useRef, useState } from 'react';
import { AblaufSzene } from '../neu/Nahaufnahmen';
import { GrundrissSzene } from '../neu/GrundrissSzenen';
import { Erreichbarkeit, Stellplaetze } from '../neu/Standort';
import { Schichten } from '../neu/Schichten';
import { Szene } from '../neu/Modell';
import { GesamtPlan, VorschauXlsx } from '../neu/Kapitel';
import { blickFuer } from '../neu/geometrie';
import { useEinmalAbspielen } from '../neu/abspielen';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { useT } from '../sprache';
import type { GBauteil } from '../neu/gebaeude-daten';

/*
 * Live-Szenen der Startseite für die Unterseiten (29.11.2026): statt Aufnahmen der App im nachgebauten App-Fenster dieselben
 * gezeichneten Szenen wie auf der Startseite. Jede spielt einmal ab, sobald sie sichtbar ist; reduzierte Bewegung zeigt das Endbild.
 * Der Rahmen (Karte, Bühne) kommt vom umgebenden Baustein (Kapitel, Karten, Seitenkopf).
 */

export type SzenenArt =
  | 'adresse' | 'flurstuecke' | 'vorhaben' | 'rueckfragen' | 'varianten'
  | 'geschoss' | 'grundriss' | 'wohnung' | 'editor'
  | 'schichten' | 'erreichbarkeit' | 'stellplaetze'
  | 'modell' | 'wohnungen' | 'plan' | 'tabelle';

const ABLAUF: Partial<Record<SzenenArt, number>> = { adresse: 0, flurstuecke: 1, vorhaben: 2, rueckfragen: 3, varianten: 4 };
const GRUNDRISS: Partial<Record<SzenenArt, number>> = { geschoss: 0, grundriss: 1, wohnung: 2, editor: 3 };
const BLICK = blickFuer(0);

function GanzerPlan() {
  const [bauteile, setBauteile] = useState<(GBauteil | null)[] | null>(null);
  useEffect(() => {
    let aus = false;
    import('../neu/gebaeude-daten').then((m) => { if (!aus) setBauteile(m.BAUTEILE); });
    return () => { aus = true; };
  }, []);
  return <div className="sb-plan"><GesamtPlan bauteile={bauteile} /></div>;
}

export function SzenenBild({ art, label, verzoegerung = 0, dauer = 3000, klasse = '' }: { art: SzenenArt; label: string; verzoegerung?: number; dauer?: number; klasse?: string }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const { q, still } = useEinmalAbspielen(ref, verzoegerung, dauer, 0.35);
  const ruhigesBild = art === 'plan' || art === 'tabelle';
  let inhalt: React.ReactNode;
  if (ABLAUF[art] !== undefined) inhalt = <div className={`nh-szene nh-ablauf-${ABLAUF[art]}`}><AblaufSzene i={ABLAUF[art]!} q={q} still={still} /></div>;
  // „Grundriss generieren“ beginnt mit einem leeren Fenster: erst ab einem Drittel einsetzen, damit sofort Plan zu sehen ist
  else if (GRUNDRISS[art] !== undefined) inhalt = <div className={`nh-szene nh-grundrisse-${GRUNDRISS[art]}`}><GrundrissSzene i={GRUNDRISS[art]!} q={art === 'grundriss' ? 0.33 + 0.67 * q : q} still={still} /></div>;
  else if (art === 'schichten') inhalt = <div className="nh-szene"><Schichten q={q} /></div>;
  else if (art === 'erreichbarkeit') inhalt = <div className="nh-szene"><Erreichbarkeit q={q} /></div>;
  else if (art === 'stellplaetze') inhalt = <div className="nh-szene"><Stellplaetze q={q} /></div>;
  else if (art === 'modell' || art === 'wohnungen') {
    inhalt = (
      <div className="sb-modell">
        <Szene p={still ? 1 : Math.max(0.05, q)} fassade={still ? 1 : q} blick={BLICK} still masse={false} modus={art === 'wohnungen' ? 'wohnungen' : 'modell'}
          label={t(`Modell der Variante 1: U-Form mit Hochpunkt, ${KENNZAHLEN.geschosse} Geschosse`, `Model of scenario 1: U-shape with high point, ${KENNZAHLEN.geschosse} floors`)} />
      </div>
    );
  } else if (art === 'plan') inhalt = <GanzerPlan />;
  else inhalt = <div className="sb-tabelle"><VorschauXlsx /></div>;
  return (
    // Tabelle mit Blattreitern ist bedienbar: Gruppe statt Bild, sonst liegen Knöpfe in role="img" (axe nested-interactive, 02.12.2026)
    <div ref={ref} className={`sb-bild sb-bild--${art} ${ruhigesBild ? 'sb-bild--frei' : ''} ${klasse}`} role={art === 'tabelle' ? 'group' : 'img'} aria-label={label}>
      {inhalt}
    </div>
  );
}
