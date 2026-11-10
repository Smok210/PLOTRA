import type { Metadata } from 'next';
import { Platzhalter } from '@/komponenten/Platzhalter';

export const metadata: Metadata = { title: 'Datenschutz' };

export default function Seite() {
  return <Platzhalter titel="Datenschutz" satz="Der Text folgt. Dafür werden Firmendaten und Rechtstexte gebraucht." />;
}
