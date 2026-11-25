import type { Metadata } from 'next';
import { Aussage, Einstieg, Mappe, Schritte, Tarife } from '@/komponenten/neu/Start';

/*
 * Startseite nach dem Lovable-Entwurf (25.11.2026): Adresse rein, Studie raus – Luftbild, Aussage,
 * fünf Schritte als Scroll-Geschichte, Präsentationsmappe und Tarife. Kopf und Fuß kommen aus dem Layout.
 */
export const metadata: Metadata = {
  title: { absolute: 'PLOTRA – Machbarkeitsstudien für Wohnungsbau aus einer Adresse' },
  description: 'Adresse rein, Studie raus: Baukörper, möblierte Grundrisse, Kennzahlen und Prüfung nach Landesbauordnung für Architekturbüros.',
  openGraph: { title: 'PLOTRA – Adresse rein. Studie raus.', description: 'Machbarkeitsstudien für Wohnungsbau mit Grundrissen, Kennzahlen und Bauordnungsprüfung.', type: 'website' },
};

export default function Startseite() {
  return (
    <div id="top" className="bg-paper text-ink">
      <Einstieg />
      <Aussage />
      <Schritte />
      <Mappe />
      <Tarife />
    </div>
  );
}
