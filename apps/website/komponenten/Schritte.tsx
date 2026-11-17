import { Ic } from './Ic';
import { PRODUKT } from '@/inhalt/seiten';

/**
 * Schlanker Link am Ende einer Unterseite auf die nächste Seite. Die Schritte selbst stehen nur im Kopf der Website.
 * Nach Export geht es zu den Preisen. `ziel` überschreibt das Ziel (Lösungsseiten).
 */
export function Weiter({ hier, ziel }: { hier?: string; ziel?: { name: string; href: string } }) {
  const i = PRODUKT.findIndex((p) => p.zeichen === hier);
  const naechster = ziel ?? PRODUKT[i + 1] ?? { name: 'Preise', href: '/preise/' };
  return (
    <nav className="s-wt" aria-label="Nächste Seite">
      <div className="s-wt-innen">
        <a className="s-wt-weiter" href={naechster.href}>Weiter mit {naechster.name}<Ic n="pfeil" /></a>
      </div>
    </nav>
  );
}
