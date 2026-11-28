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
  'flag.set': 'Schalter gesetzt',
  'user.note': 'Notiz geändert',
  'user.reset-mail': 'Passwort-Mail geschickt',
  'user.export': 'Datenexport (Auskunft)',
  'user.session-revoke': 'Sitzung beendet',
  'share.revoke': 'Freigabe beendet',
  'project.restore': 'Projekt wiederhergestellt',
  'system.backup': 'Sicherung erstellt',
  'system.mail-test': 'Testmail gesendet',
  'notification.create': 'Mitteilung angelegt',
  'notification.update': 'Mitteilung geändert',
  'notification.delete': 'Mitteilung gelöscht',
  'request.update': 'Anfrage bearbeitet',
  'newsletter.export': 'Newsletter exportiert',
  'newsletter.unsubscribe': 'Vom Newsletter abgemeldet',
  'errors.clear': 'Serverfehler gelöscht'
};
/** Zweck einer Credit-Buchung (credit_ledger.reason) */
export const REASON_LABEL: Record<string, string> = {
  render: 'Rendering',
  'floor-plans': 'Grundrisse',
  'evaluation-save': 'Variante gespeichert',
  'evaluation-duplicate': 'Variante dupliziert',
  'chat-message': 'KI-Assistent',
  'admin:plan-reset': 'Tarif gesetzt (Verwaltung)',
  'test-refill': 'Testguthaben'
};
export const reasonLabel = (r: string) => REASON_LABEL[r] ?? (r.startsWith('admin') ? `Verwaltung: ${r.replace(/^admin:?/, '')}` : r);
export const LEVEL_LABEL: Record<string, string> = { INFO: 'Hinweis', WARNING: 'Warnung', ERROR: 'Störung' };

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

/** 1,2 GB */
export function fmtBytes(b: number | null | undefined): string {
  if (b === null || b === undefined) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = b;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString('de-DE', { maximumFractionDigits: v < 10 && i > 0 ? 1 : 0 })} ${u[i]}`;
}
/** 3 Tg. 4 Std. */
export function fmtDuration(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d ? `${d} Tg. ${h} Std.` : h ? `${h} Std. ${m} Min.` : `${m} Min.`;
}
/** Datei im Browser speichern */
export function saveFile(name: string, text: string, type = 'text/csv;charset=utf-8') {
  // Excel erkennt UTF-8 (Umlaute) nur mit BOM; fetch().text() entfernt das BOM der Serverantwort → hier wieder voranstellen
  const inhalt = type.startsWith('text/csv') && !text.startsWith('\uFEFF') ? `\uFEFF${text}` : text;
  const url = URL.createObjectURL(new Blob([inhalt], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** „Chrome · macOS“ aus dem User-Agent (grob, nur zur Anzeige) */
export function geraet(ua: string | null | undefined): string {
  if (!ua) return 'unbekannt';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const system = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return system ? `${browser} · ${system}` : browser;
}
