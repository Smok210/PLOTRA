import { Ic } from './Ic';
import { PRODUKT } from '@/inhalt/seiten';

/**
 * Schmale Leiste am Ende der Produktseiten in der Sprache der App-Reiter: alle Reiter, der aktuelle gewählt,
 * rechts der Link auf den nächsten Schritt. Nach Export geht es zu den Preisen.
 */
export function Weiter({ hier }: { hier: string }) {
  const i = PRODUKT.findIndex((p) => p.zeichen === hier);
  const naechster = PRODUKT[i + 1] ?? { name: 'Preise', href: '/preise/' };
  return (
    <nav className="s-wt" aria-label="Weitere Schritte">
      <div className="s-wt-innen">
        <div className="s-wt-reiter">
          {PRODUKT.map((p) => <a key={p.href} href={p.href} aria-current={p.zeichen === hier ? 'page' : undefined}>{p.name}</a>)}
        </div>
        <a className="s-wt-weiter" href={naechster.href}>Weiter mit {naechster.name}<Ic n="pfeil" /></a>
      </div>
    </nav>
  );
}
