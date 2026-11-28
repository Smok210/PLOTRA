import type { Metadata } from 'next';
import { Funktionen } from '@/komponenten/neu/Funktionen';
import { Darstellungen } from '@/komponenten/neu/Darstellungen';
import { Standort } from '@/komponenten/neu/Standort';
import { Varianten } from '@/komponenten/neu/Varianten';
import { Bewegung, Bewegungsrahmen } from '@/komponenten/neu/Bewegung';
import { Hero } from '@/komponenten/neu/Hero';
import { Abschluss, Aussage, Baurecht, FuerWen, Grundriss, Mappe, Preise } from '@/komponenten/neu/Kapitel';

/*
 * Startseite, Konzept 86 (27.11.2026): Graphit und Frost im Wechsel, die Beispielstudie Leipziger Straße 1
 * zieht sich durch alle Kapitel. Kopf und Fuß kommen aus dem Layout.
 */
export const metadata: Metadata = {
  title: { absolute: 'PLOTRA – Machbarkeitsstudien für Wohnungsbau aus einer Adresse' },
  description: 'Baukörper, möblierte Grundrisse, Kennzahlen und Prüfung nach Landesbauordnung aus einer Adresse. Für Architekturbüros, Projektentwicklung und Kommunen.',
  openGraph: { title: 'PLOTRA – Sehen, was ein Grundstück kann.', description: 'Machbarkeitsstudien für Wohnungsbau mit Grundrissen, Kennzahlen und Bauordnungsprüfung.', type: 'website' },
};

export default function Startseite() {
  return (
    <div id="top" className="startseite" data-unter-kopf>
      <Bewegung />
      <Bewegungsrahmen>
      <Hero />
      <Aussage />
      <Funktionen />
      <Standort />
      <Varianten />
      <Grundriss />
      <Darstellungen />
      <Baurecht />
      <Mappe />
      <FuerWen />
      <Preise />
      <Abschluss />
      </Bewegungsrahmen>
    </div>
  );
}
