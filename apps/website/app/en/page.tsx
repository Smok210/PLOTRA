import type { Metadata } from 'next';
import { FarbfeldStart } from '@/komponenten/farbfeld/Startseite';

/* Englische Startseite (29.11.2026): dieselben Bausteine wie /, Sprache über SpracheRahmen im Layout, Claim „From plot to potential.“ */
export const metadata: Metadata = {
  title: { absolute: 'PLOTRA – From plot to potential' },
  description: 'Generative architecture from plot to potential: massing, furnished floor plans and statistics from site and geodata, checked against German state building law (building law checks cover Germany only for now). For architects, developers and municipalities.',
  alternates: { canonical: '/en/', languages: { de: '/', en: '/en/' } },
  openGraph: { title: 'PLOTRA – From plot to potential', description: 'Generative architecture: massing, furnished floor plans and statistics, checked against German state building law.', type: 'website', locale: 'en_GB' },
};

export default function Home() {
  return (
    <div id="top" className="startseite" data-unter-kopf>
      <FarbfeldStart />
    </div>
  );
}
