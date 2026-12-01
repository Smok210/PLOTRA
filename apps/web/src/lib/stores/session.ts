import { hasStoredLocale, isLocale, setLocale } from '../i18n/index.svelte';
// Sitzung: Benutzer, Credits, Einstellungen; Bootstrap wie UF-1 (refresh → validate-session → Initialdaten).
import { t } from '../i18n/index.svelte';
import { writable, derived, get } from 'svelte/store';
import { authApi, userApi, miscApi } from '../api/endpoints';
import { ApiError, refreshAccessToken, setAccessToken, setRefreshFailedHandler, Status } from '../api/http';
import type { Credits, User, UserSettings } from '../types';
import type { WorkMode } from '../modes/presets';
import { connectSocket, disconnectSocket } from '../socket';
import { queryClient } from '../query';
import { banners, storage, toast } from './ui';
import { navigate } from '../router';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous' | 'agreement' | 'onboarding';
export const authStatus = writable<AuthStatus>('loading');
export const user = writable<User | null>(null);
export const credits = writable<Credits>({});
export const userSettings = writable<UserSettings>({});
/** Einstellungen vom Server geladen (vorher ist `userSettings` leer – z. B. fehlt `mode` dann nur scheinbar) */
export const settingsLoaded = writable(false);

export const FREE_MAX_CREDITS = 50;
export const planType = derived(user, (u) => String(u?.planType ?? u?.plan ?? 'FREE').toUpperCase());
/** Tarife mit Grundrissen (Studio, Enterprise, 7-Tage-Test von Studio) – gleich mit FLOORPLAN_PLANS der API */
export const FLOORPLAN_PLANS: ReadonlySet<string> = new Set(['STUDIO', 'ENTERPRISE', 'TRIAL']);
/** Tarife mit Umweltdaten: ab Pro – gleich mit ENVIRONMENT_PLANS der API */
export const ENVIRONMENT_PLANS: ReadonlySet<string> = new Set(['PRO', 'STUDIO', 'ENTERPRISE', 'TRIAL']);
export const floorPlansAllowed = derived(planType, (p) => FLOORPLAN_PLANS.has(p));
export const environmentAllowed = derived(planType, (p) => ENVIRONMENT_PLANS.has(p));
export const creditInfo = derived([credits, planType], ([c, plan]) => {
  const isFree = plan === 'FREE';
  const remaining = Number((isFree ? c.free : c.license ?? c.free) ?? 0);
  const max = Number(isFree ? FREE_MAX_CREDITS : c.licenseMax ?? FREE_MAX_CREDITS) || FREE_MAX_CREDITS;
  return { remaining, max, used: Math.max(0, max - remaining), ratio: Math.max(0, Math.min(1, remaining / max)) };
});

/** Lokal nachgeführte Credits (Anzeige ohne erneuten /user/credits-Call). */
export function spendCredits(n: number) {
  credits.update((c) => {
    const key = get(planType) === 'FREE' ? 'free' : 'license';
    const cur = Number(c[key] ?? 0);
    return { ...c, [key]: Math.max(0, cur - n) };
  });
}

export async function loadCredits() {
  try {
    credits.set(await userApi.credits());
  } catch {
    /* ignorieren */
  }
}

async function loadInitialData() {
  await Promise.allSettled([
    loadCredits(),
    userApi.settings().then((s) => {
      userSettings.set(s ?? {});
      settingsLoaded.set(true);
      // account language applies on this device unless a language was chosen here explicitly
      if (s?.uiLanguage && isLocale(s.uiLanguage) && !hasStoredLocale()) void setLocale(s.uiLanguage, false);
    }),
    loadBanners()
  ]);
}

/** Mitteilungen der Verwaltung als Banner (beim Start und bei onNotificationsChanged); weggeklickte bleiben in dieser Sitzung weg */
export async function loadBanners() {
  const n = await miscApi.notifications();
  const removed = storage.get<string[]>('REMOVED_NOTIFICATION_IDS', [], 'session');
  const list = Array.isArray(n) ? n : [];
  banners.set(
    list
      .filter((b: any) => !removed.includes(String(b._id)))
      .map((b: any) => ({ id: String(b._id), level: b.level ?? 'INFO', text: String(b.text ?? b.message ?? '') }))
  );
}

export async function validateSession(): Promise<boolean> {
  try {
    const u = await authApi.validateSession();
    user.set(u);
    authStatus.set('authenticated');
    connectSocket();
    void loadInitialData();
    void retryPendingEvaluationSave();
    return true;
  } catch (e) {
    const err = e as ApiError;
    if (err.status === Status.AgreementMissing) authStatus.set('agreement');
    else if (err.status === Status.OnboardingRequired) authStatus.set('onboarding');
    else {
      setAccessToken(null);
      authStatus.set('anonymous');
    }
    return false;
  }
}

/** App-Start (UF-1). */
export async function bootstrap() {
  setRefreshFailedHandler(handleSessionExpired);
  const token = await refreshAccessToken();
  if (!token) {
    authStatus.set('anonymous');
    return;
  }
  await validateSession();
}

export async function loginWithPassword(email: string, password: string) {
  const res = await authApi.login(email.trim().toLowerCase(), password);
  setAccessToken(res.accessToken);
  try {
    sessionStorage.removeItem('session_expired');
  } catch {
    /* ignore */
  }
  return validateSession();
}

export function setTokenAndValidate(token: string) {
  setAccessToken(token);
  return validateSession();
}

function resetLocal() {
  setAccessToken(null);
  user.set(null);
  credits.set({});
  userSettings.set({});
  settingsLoaded.set(false);
  disconnectSocket();
  queryClient.clear();
}

export async function logout() {
  try {
    await authApi.logout();
  } catch {
    /* Fehler ignoriert */
  }
  resetLocal();
  authStatus.set('anonymous');
  navigate('/login');
}

let expiredHandled = false;
export function handleSessionExpired() {
  if (expiredHandled || get(authStatus) !== 'authenticated') return;
  expiredHandled = true;
  try {
    sessionStorage.setItem('session_expired', 'true');
  } catch {
    /* ignore */
  }
  resetLocal();
  authStatus.set('anonymous');
  setTimeout(() => (expiredHandled = false), 1000);
  navigate('/login');
}

// ---------- pendingEvaluationSave (Retry nach Re-Login, max. 2 Versuche) ----------
export interface PendingSave { evaluationId: string; evaluationData: Record<string, unknown>; timestamp: number; attempts: number }
const PENDING_KEY = 'pendingEvaluationSave';

export function storePendingSave(evaluationId: string, evaluationData: Record<string, unknown>) {
  storage.set(PENDING_KEY, { evaluationId, evaluationData, timestamp: Date.now(), attempts: 0 } satisfies PendingSave);
}

export async function retryPendingEvaluationSave() {
  const pending = storage.get<PendingSave | null>(PENDING_KEY, null);
  if (!pending) return;
  const { evaluationApi } = await import('../api/endpoints');
  try {
    await evaluationApi.save(pending.evaluationId, pending.evaluationData as any);
    storage.remove(PENDING_KEY);
    toast('success', t('Saved'), t('Your previous work has been saved.'));
  } catch (e) {
    const err = e as ApiError;
    if (err.status >= 500 && pending.attempts + 1 < 2) storage.set(PENDING_KEY, { ...pending, attempts: pending.attempts + 1 });
    else {
      storage.remove(PENDING_KEY);
      toast('danger', t('Error'), t('Could not save your previous work.'));
    }
  }
}

export const displayName = derived(user, (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.email || '');
export const initials = derived(user, (u) => (u?.firstName?.[0] ?? u?.email?.[0] ?? '?').toUpperCase());

/** Arbeitsmodus des Nutzers setzen (Dok. 61): Standard für neue Projekte und Spalten der Projektübersicht */
export async function setUserMode(mode: WorkMode) {
  const s = await userApi.updateSettings({ mode });
  userSettings.update((x) => ({ ...x, ...(s ?? {}), mode }));
  settingsLoaded.set(true);
  void queryClient.invalidateQueries({ queryKey: ['projects'] });
}
