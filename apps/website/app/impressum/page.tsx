import type { Metadata } from 'next';
import { Platzhalter } from '@/komponenten/Platzhalter';

export const metadata: Metadata = { title: 'Impressum' };

export default function Seite() {
  return <Platzhalter titel="Impressum" satz="Der Text folgt. Dafür werden Firmendaten und Rechtstexte gebraucht." />;
}
