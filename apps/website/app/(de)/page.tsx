import type { Metadata } from 'next';
import { Bewegung } from '@/komponenten/neu/Bewegung';
import { FarbfeldStart } from '@/komponenten/farbfeld/Startseite';

/*
 * Startseite (ruhige Fassung, 29.11.2026), durchgehend am Beispiel Leipziger Straße 1, Dresden, ohne Anhalten beim Scrollen:
 * Einstieg · Überblick in drei Karten (Grundstück, Vorhaben, Varianten) · Grundrisse (ein großes Bild, drei Merkmale) ·
 * Standort (zwei Karten: Stellplätze, Erreichbarkeit) · Mappe (fächert einmal auf) · KI-Assistent als Einstieg. Preise stehen auf /preise/. Kopf und Fuß kommen aus dem Layout.
 */
export const metadata: Metadata = {
  title: { absolute: 'PLOTRA – Vom Grundstück zum Grundriss' },
  description: 'Generative Architektur vom Grundstück zum Grundriss: Baukörper, möblierte Grundrisse und Kennzahlen aus Standort- und Geodaten, geprüft nach Landesbauordnung. Für Architekturbüros, Projektentwicklung und Kommunen.',
  openGraph: { title: 'PLOTRA – Vom Grundstück zum Grundriss', description: 'Generative Architektur: Baukörper, möblierte Grundrisse und Kennzahlen, geprüft nach Landesbauordnung.', type: 'website' },
};

export default function Startseite() {
  return (
    <div id="top" className="startseite" data-unter-kopf>
      <Bewegung />
      <FarbfeldStart />
    </div>
  );
}
