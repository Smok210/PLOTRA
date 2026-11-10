import type { Metadata } from 'next';
import { Rechtstext } from '@/komponenten/Rechtstext';
import { ANBIETER } from '@/inhalt/recht';

export const metadata: Metadata = { title: 'Impressum' };

export default function Seite() {
  const a = ANBIETER;
  return (
    <Rechtstext titel="Impressum">
      <h2>Angaben gemäß § 5 DDG</h2>
      <p>
        {a.name}
        <br />
        {a.strasse}
        <br />
        {a.ort}
        <br />
        {a.land}
      </p>

      <h2>Kontakt</h2>
      <p>
        E-Mail: {a.email ? <a href={`mailto:${a.email}`}>{a.email}</a> : 'E-Mail-Adresse folgt'}
        {a.telefon ? (
          <>
            <br />
            Telefon: {a.telefon}
          </>
        ) : null}
      </p>

      {a.ustId ? (
        <>
          <h2>Umsatzsteuer-ID</h2>
          <p>Umsatzsteuer-Identifikationsnummer gemäß § 27 a Umsatzsteuergesetz: {a.ustId}</p>
        </>
      ) : null}

      <h2>Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV</h2>
      <p>
        {a.name}, {a.strasse}, {a.ort}
      </p>

      <h2>Verbraucherstreitbeilegung</h2>
      <p>Wir sind nicht bereit und nicht verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.</p>
    </Rechtstext>
  );
}
