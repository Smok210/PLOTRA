// Kleiner History-Router (svelte-routing-artige Muster mit :param und *).
import { writable, derived, get } from 'svelte/store';

const initial = typeof location !== 'undefined' ? location : ({ pathname: '/', search: '' } as Location);
export const pathname = writable(initial.pathname);
export const search = writable(initial.search);
export const query = derived(search, (s) => new URLSearchParams(s));

let beforeLeave: (() => boolean) | null = null;
/** Guard für „You have unsaved changes. Are you sure you want to leave?“ */
export function setLeaveGuard(fn: (() => boolean) | null) {
  beforeLeave = fn;
}

function sync() {
  pathname.set(location.pathname);
  search.set(location.search);
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', sync);
  // Interne Links (<a href="/…">) abfangen
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as HTMLElement)?.closest?.('a');
    if (!a || a.target || a.hasAttribute('download') || a.dataset.external !== undefined) return;
    const href = a.getAttribute('href');
    if (!href || !href.startsWith('/') || href.startsWith('//') || href.startsWith('/api')) return;
    e.preventDefault();
    navigate(href);
  });
}

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (beforeLeave && !beforeLeave()) return;
  const url = new URL(to, location.origin);
  if (url.pathname + url.search === location.pathname + location.search) return;
  if (opts.replace) history.replaceState({}, '', url.pathname + url.search + url.hash);
  else history.pushState({}, '', url.pathname + url.search + url.hash);
  sync();
  window.scrollTo(0, 0);
}

/** Ziel aus ?redirect=… nur als Pfad dieser App (kein //andere-seite oder https://…), sonst die Projekte */
export function safeRedirect(to: string | null | undefined): string {
  return to && to.startsWith('/') && !to.startsWith('//') && !to.startsWith('/\\') ? to : '/';
}

export function currentPath() {
  return get(pathname);
}

/** Pfad-Muster matchen: "/project/:projectId/scenario/:evaluationId", "/forgot/*". */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const clean = (s: string) => s.replace(/\/+$/, '') || '/';
  const pp = clean(pattern).split('/').filter(Boolean);
  const sp = clean(path).split('/').filter(Boolean);
  const params: Record<string, string> = {};
  for (let i = 0; i < pp.length; i++) {
    const p = pp[i];
    if (p === '*') {
      params['*'] = sp.slice(i).map(decodeURIComponent).join('/');
      return params;
    }
    const s = sp[i];
    if (s === undefined) return null;
    if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(s);
    else if (p !== s) return null;
  }
  return pp.length === sp.length ? params : null;
}
