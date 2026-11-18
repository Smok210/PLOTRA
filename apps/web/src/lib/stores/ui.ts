import { writable } from 'svelte/store';
import { t, tServer } from '../i18n/index.svelte';

// ---------- Toasts ----------
export type ToastKind = 'success' | 'warning' | 'danger' | 'info';
export interface Toast { id: number; kind: ToastKind; title: string; text?: string; onClick?: () => void; timeout: number }
let tid = 0;
export const toasts = writable<Toast[]>([]);
export function toast(kind: ToastKind, title: string, text?: string, opts: { timeout?: number; onClick?: () => void } = {}) {
  const t: Toast = { id: ++tid, kind, title, text, timeout: opts.timeout ?? 4500, onClick: opts.onClick };
  toasts.update((l) => [...l, t]);
  if (t.timeout > 0) setTimeout(() => dismissToast(t.id), t.timeout);
  return t.id;
}
export function dismissToast(id: number) {
  toasts.update((l) => l.filter((t) => t.id !== id));
}
export const notify = {
  success: (text: string, title = t('Success')) => toast('success', title, text),
  error: (text: string, title = t('Error')) => toast('danger', title, tServer(text), { timeout: 7000 }),
  warning: (text: string, title = t('Warning')) => toast('warning', title, text),
  info: (text: string, title = t('Info')) => toast('info', title, text)
};

// ---------- Upgrade / Paywall ----------
/** Upgrade-Trigger. */
export type UpgradeTrigger =
  | 'credit_cap_pro'
  | 'credit_cap_trial'
  | 'credit_cap_free'
  | 'project_limit'
  | 'feature_gate'
  | 'floor_plans'
  | 'export'
  | 'upgrade_button'
  | 'direct';
export const upgradeModal = writable<{ open: boolean; trigger: UpgradeTrigger }>({ open: false, trigger: 'direct' });
export function openUpgrade(trigger: UpgradeTrigger) {
  upgradeModal.set({ open: true, trigger });
}
export function closeUpgrade() {
  upgradeModal.update((s) => ({ ...s, open: false }));
}

// ---------- Notification-Banner ----------
export interface Banner { id: string; level: 'ERROR' | 'WARNING' | 'INFO'; text: string }
export const banners = writable<Banner[]>([]);

// ---------- Online-Status ----------
export const online = writable(typeof navigator === 'undefined' ? true : navigator.onLine);
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => online.set(true));
  window.addEventListener('offline', () => online.set(false));
}

// ---------- Safe storage ----------
export const storage = {
  get<T>(key: string, fallback: T, area: 'local' | 'session' = 'local'): T {
    try {
      const s = (area === 'local' ? localStorage : sessionStorage).getItem(key);
      return s === null ? fallback : (JSON.parse(s) as T);
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown, area: 'local' | 'session' = 'local') {
    try {
      (area === 'local' ? localStorage : sessionStorage).setItem(key, JSON.stringify(value));
    } catch {
      /* Speicher voll/gesperrt */
    }
  },
  remove(key: string, area: 'local' | 'session' = 'local') {
    try {
      (area === 'local' ? localStorage : sessionStorage).removeItem(key);
    } catch {
      /* ignore */
    }
  }
};

/** Persistenter Svelte-Store (localStorage) – Schlüssel z. B. leftSidebarTab, aiChatLayout … */
export function persisted<T>(key: string, initial: T) {
  const store = writable<T>(storage.get(key, initial));
  store.subscribe((v) => storage.set(key, v));
  return store;
}
