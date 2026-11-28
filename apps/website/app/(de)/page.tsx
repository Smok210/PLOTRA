import type { Metadata } from 'next';
import { Bewegung, Bewegungsrahmen } from '@/komponenten/neu/Bewegung';
import { Hero } from '@/komponenten/neu/Hero';
import { Ablauf, Grundrisse } from '@/komponenten/neu/Kapitelfolge';
import { Standort } from '@/komponenten/neu/Standort';
import { Abschluss, Mappe } from '@/komponenten/neu/Kapitel';

/*
 * Startseite (28.11.2026), chronologisch wie die Arbeit in PLOTRA, durchgehend am Beispiel Leipziger Straße 1, Dresden:
 * Einstieg · Ablauf (Adresse, Flurstücke, Vorhaben beim KI-Assistenten, Rückfragen, Varianten mit Abstandsflächen) ·
 * Standort (was die Stellplätze mindert) · Grundrisse (Geschoss mit Rettungswegen, Generieren, Wohnung wählen, Bearbeiten) ·
 * Mappe · KI-Assistent als Einstieg. Preise stehen auf /preise/. Kopf und Fuß kommen aus dem Layout.
 */
export const metadata: Metadata = {
  title: { absolute: 'PLOTRA – Machbarkeitsstudien für Wohnungsbau aus einer Adresse' },
  description: 'Von der Adresse zur fertigen Studie mit Grundrissen, vorgeprüft nach Bauordnung (Sachsen, Bayern, sonst Musterbauordnung). Für Architekturbüros, Projektentwicklung und Kommunen.',
  openGraph: { title: 'PLOTRA – Was passt auf dieses Grundstück?', description: 'Machbarkeitsstudien für Wohnungsbau mit Grundrissen, Kennzahlen und Bauordnungsprüfung.', type: 'website' },
};

export default function Startseite() {
  return (
    <div id="top" className="startseite" data-unter-kopf>
      <Bewegung />
      <Bewegungsrahmen>
      <Hero />
      <Ablauf />
      <Standort />
      <Grundrisse />
      <Mappe />
      <Abschluss />
      </Bewegungsrahmen>
    </div>
  );
}
