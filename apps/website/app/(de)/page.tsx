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
  title: { absolute: 'PLOTRA – Generative Grundrisse, vorgeprüft nach Bauordnung' },
  description: 'PLOTRA verknüpft Standort-, Markt- und Geodaten, generiert Baukörper und möblierte Grundrisse und prüft sie gegen die Bauordnung vor (Sachsen, Bayern, sonst Musterbauordnung). Für Architektur, Projektentwicklung und Kommunen.',
  openGraph: { title: 'PLOTRA – Generative Grundrisse, vorgeprüft nach Bauordnung', description: 'Baukörper und möblierte Grundrisse aus Standort-, Markt- und Geodaten, vorgeprüft nach Bauordnung.', type: 'website' },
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
