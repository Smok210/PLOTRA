'use client';

import type { FormEvent } from 'react';
import { APP_URL } from '@/inhalt/seiten';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { PfeilRechts } from './Marke';

/*
 * Adressfeld für Einstieg und Abschluss. Das Feld bleibt frei für die eigene Adresse; der Platzhalter zeigt das
 * Beispiel (im Einstieg tippt er sich ein). Wer leer absendet, startet mit dem Beispiel.
 * Sichtbar steht der Satz „Adresse rein. Studie raus.“, vorgelesen wird „Adresse oder Flurstück“.
 */
export function Adressfeld({ id, platzhalter = KENNZAHLEN.adresse, className = '' }: { id: string; platzhalter?: string; className?: string }) {
  const absenden = (ev: FormEvent<HTMLFormElement>) => {
    const feld = ev.currentTarget.elements.namedItem('adresse') as HTMLInputElement | null;
    if (feld && !feld.value.trim()) feld.value = KENNZAHLEN.adresse;
  };
  return (
    <form className={`hero-eingabe ${className}`} action={`${APP_URL}project/new`} method="get" onSubmit={absenden}>
      <label className="hero-eingabe-label" htmlFor={id}>
        <span aria-hidden="true">Adresse rein. Studie raus.</span>
        <span className="nur-vorlesen">Adresse oder Flurstück</span>
      </label>
      <div className="hero-eingabe-feld">
        <input id={id} name="adresse" placeholder={platzhalter ? `${platzhalter}…` : 'Adresse oder Flurstück…'} autoComplete="street-address" spellCheck={false} />
        <button type="submit">
          Studie erzeugen
          <PfeilRechts className="size-4" />
        </button>
      </div>
    </form>
  );
}
