// Verwaltung: Beschreibung von Tabellenspalten und Filtern (AdminTable)
export interface Column<T> {
  key: string;
  label: string;
  /** Sortierschlüssel des Servers; fehlt = nicht sortierbar */
  sort?: string;
  align?: 'left' | 'right';
  /** Zelltext */
  cell: (row: T) => string;
  /** zweite, leise Zeile */
  sub?: (row: T) => string | null;
  /** Marke statt Text: Ton je Zeile */
  tone?: (row: T) => 'ok' | 'warn' | 'bad' | 'muted' | null;
  mono?: boolean;
}
export interface Filter {
  key: string;
  label: string;
  options: { value: string; label: string }[];
}


/* ---------- Beschriftung und Formate (deutsch: die Verwaltung ist ein internes Werkzeug) ---------- */
export const PLAN_LABEL: Record<string, string> = { FREE: 'Free', TRIAL: 'Studio-Test', PRO: 'Pro', STUDIO: 'Studio', ENTERPRISE: 'Enterprise' };
export const STATUS_LABEL: Record<string, string> = { ACTIVE: 'Aktiv', INACTIVE: 'Inaktiv', BANNED: 'Gesperrt' };
export const LICENSE_LABEL: Record<string, string> = { FREE: 'Keine Lizenz', PRO: 'Lizenz aktiv', CHURNED: 'Gekündigt' };
export const ACTION_LABEL: Record<string, string> = {
  'user.update': 'Nutzer geändert',
  'user.credits': 'Credits angepasst',
  'user.signout': 'Überall abgemeldet',
  'flag.set': 'Schalter gesetzt'
};

const dtf = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const dtt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const fmtDate = (s: string | null | undefined) => (s ? dtf.format(new Date(s)) : '–');
export const fmtDateTime = (s: string | null | undefined) => (s ? dtt.format(new Date(s)) : '–');
export const fmtNum = (v: number | null | undefined) => (v === null || v === undefined ? '–' : v.toLocaleString('de-DE'));
/** „vor 3 Tagen“ */
export function fmtAgo(s: string | null | undefined): string {
  if (!s) return 'nie';
  const d = (Date.now() - new Date(s).getTime()) / 86400_000;
  if (d < 1 / 24) return 'gerade eben';
  if (d < 1) return `vor ${Math.round(d * 24)} Std.`;
  if (d < 60) return `vor ${Math.round(d)} Tagen`;
  return fmtDate(s);
}
