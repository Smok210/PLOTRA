import type { ReactNode } from 'react';

/* Zeichen, Wortmarke und kleine Linien-Icons der Neugestaltung (25.11.2026, Lovable-Entwurf „farblos“). */

export function Mark({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
      <path d="M0 0H28L40 12V28H22L0 6ZM0 10L18 28V40H10L0 30Z" fill="currentColor" />
    </svg>
  );
}

/** Große Wortmarke im Fuß: als Schrift gesetzt, füllt die volle Breite. */
export function Wortmarke({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 1000 200" className={className} role="img" aria-label="PLOTRA">
      <text x="500" y="182" textAnchor="middle" textLength="1000" lengthAdjust="spacingAndGlyphs" fill="currentColor"
        style={{ fontFamily: 'var(--font-display)', fontWeight: 500, fontSize: 246, letterSpacing: '-0.02em' }}>PLOTRA</text>
    </svg>
  );
}

export function Label({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`label-mono ${className}`}>{children}</span>;
}

const Linie = ({ d, className = 'size-4', sw = 1.5 }: { d: string; className?: string; sw?: number }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
export const PfeilRechts = (p: { className?: string }) => <Linie d="M5 12h14M13 6l6 6-6 6" {...p} />;
export const PfeilLinks = (p: { className?: string }) => <Linie d="M19 12H5M11 6l-6 6 6 6" {...p} />;
export const Haken = (p: { className?: string }) => <Linie d="M4.5 12.5l5 5 10-11" sw={2} {...p} />;
export const Menue = (p: { className?: string }) => <Linie d="M4 7h16M4 12h16M4 17h16" {...p} />;
export const Schliessen = (p: { className?: string }) => <Linie d="M6 6l12 12M18 6L6 18" {...p} />;
