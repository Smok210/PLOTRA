/* Kopfzeile der Redaktionswerkzeuge (Veröffentlichen, Bilder) neben Keystatic */
export const FARBE = { tinte: '#22292b', grau: '#5f6669', linie: '#dadad5', petrol: '#3e7c80', rot: '#b0442a', hellRot: '#f6e3d9', hellPetrol: '#e3efef', gelb: '#f5ecd2' };

const LINKS = [
  { href: '/keystatic', label: 'Redaktion' },
  { href: '/keystatic-veroeffentlichen/bilder', label: 'Bilder' },
  { href: '/keystatic-veroeffentlichen', label: 'Prüfen und veröffentlichen' },
];
/** Verwaltung der App (gleiche Adresse auf dem Server; lokal gibt es sie unter dieser Adresse nicht) */
const VERWALTUNG = '/admin/website';

export function Kopf({ aktiv }: { aktiv: string }) {
  return (
    <nav style={{ display: 'flex', gap: 4, flexWrap: 'wrap', borderBottom: `1px solid ${FARBE.linie}`, paddingBottom: 10, marginBottom: 8 }}>
      <span style={{ fontWeight: 600, marginRight: 12, alignSelf: 'center' }}>PLOTRA Website</span>
      {LINKS.map((l) => (
        <a
          key={l.href}
          href={l.href}
          aria-current={l.href === aktiv ? 'page' : undefined}
          style={{
            padding: '5px 10px',
            borderRadius: 6,
            fontSize: 14,
            textDecoration: 'none',
            color: l.href === aktiv ? '#fff' : FARBE.tinte,
            background: l.href === aktiv ? FARBE.tinte : 'transparent',
          }}
        >
          {l.label}
        </a>
      ))}
      <a href={VERWALTUNG} style={{ marginLeft: 'auto', padding: '5px 10px', fontSize: 14, color: FARBE.grau, textDecoration: 'none' }}>
        Verwaltung der App
      </a>
    </nav>
  );
}

export const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
