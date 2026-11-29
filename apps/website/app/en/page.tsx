import type { Metadata } from 'next';
import { Bewegung, Bewegungsrahmen } from '@/komponenten/neu/Bewegung';
import { Hero } from '@/komponenten/neu/Hero';
import { Ablauf, Grundrisse } from '@/komponenten/neu/Kapitelfolge';
import { Standort } from '@/komponenten/neu/Standort';
import { Abschluss, Mappe } from '@/komponenten/neu/Kapitel';

/* Englische Startseite (29.11.2026): dieselben Bausteine wie /, Sprache über SpracheRahmen im Layout, Claim „From plot to potential.“ */
export const metadata: Metadata = {
  title: { absolute: 'PLOTRA – From plot to potential' },
  description: 'Generative architecture from plot to potential: massing, furnished floor plans and statistics from site and geodata, checked against state building law. For architects, developers and municipalities.',
  alternates: { canonical: '/en/', languages: { de: '/', en: '/en/' } },
  openGraph: { title: 'PLOTRA – From plot to potential', description: 'Generative architecture: massing, furnished floor plans and statistics, checked against state building law.', type: 'website', locale: 'en_GB' },
};

export default function Home() {
  return (
    <div id="top" className="startseite" data-unter-kopf>
      <Bewegung />
      <Bewegungsrahmen>
        <Hero />
        <Ablauf />
        <Grundrisse />
        <Standort />
        <Mappe />
        <Abschluss />
      </Bewegungsrahmen>
    </div>
  );
}
