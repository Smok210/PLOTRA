import type { Metadata } from 'next';
import { Platzhalter } from '@/komponenten/Platzhalter';

export const metadata: Metadata = { title: 'AGB' };

export default function Seite() {
  return <Platzhalter titel="AGB" satz="Der Text folgt. Dafür werden Firmendaten und Rechtstexte gebraucht." />;
}
