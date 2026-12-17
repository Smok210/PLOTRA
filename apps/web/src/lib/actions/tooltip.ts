// Tooltip-Action: zeigt Text (optional mit Beschreibung) bei Hover UND Tastaturfokus.
// 02.12.2026: kippt auf die Gegenseite, wenn der Platz fehlt; blendet in 125 ms aus dem Auslöser ein; ist eben noch
// ein Tooltip offen gewesen (< 400 ms), erscheint der nächste sofort und ohne Animation (Werkzeugleisten fühlen sich
// schneller an). Escape schließt. Bewusst als Action statt Bits-UI-Tooltip: 78 Stellen, kein Umbau der Auslöser nötig.
export interface TooltipOpts {
  text: string;
  description?: string;
  /** Tastenkürzel, rechts in der Titelzeile als Taste gesetzt (z. B. '2', 'Ctrl/⌘ + Z') */
  shortcut?: string;
  placement?: 'top' | 'bottom' | 'left' | 'right';
  disabled?: boolean;
  /** Vorschaubild über dem Titel (Kartenebenen: das Kartenbild am Projektort, 17.12.2026) */
  image?: string;
  /** ruhiger Hintergrund unter dem Vorschaubild (transparente Kartenbilder brauchen eine Grundkarte) */
  imageBackdrop?: string;
  /** Verzögerung bis zum Erscheinen in ms (Standard 250; Hauptnavigation länger, damit der Hinweis beim Überstreichen nicht aufspringt) */
  delay?: number;
}

let el: HTMLDivElement | null = null;
/** Zeitpunkt, zu dem zuletzt ein Tooltip verschwand – „warm“ heißt: nächster ohne Verzögerung */
let zuletzt = 0;
const WARM_MS = 400;

function ensureEl() {
  if (el) return el;
  el = document.createElement('div');
  el.className = 'hk-tooltip';
  el.setAttribute('role', 'tooltip');
  document.body.appendChild(el);
  return el;
}

export function tooltip(node: HTMLElement, initial: TooltipOpts | string) {
  let opts: TooltipOpts = typeof initial === 'string' ? { text: initial } : initial;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function show() {
    if (!opts?.text || opts.disabled) return;
    const warm = performance.now() - zuletzt < WARM_MS;
    timer = setTimeout(() => {
      const t = ensureEl();
      t.innerHTML = '';
      t.classList.toggle('hk-tooltip--bild', !!opts.image);
      if (opts.image) {
        const fig = document.createElement('div');
        fig.className = 'hk-tooltip-bild';
        if (opts.imageBackdrop) {
          const b = document.createElement('img');
          b.className = 'hk-tooltip-bild-grund';
          b.src = opts.imageBackdrop;
          b.alt = '';
          fig.appendChild(b);
        }
        const i = document.createElement('img');
        i.src = opts.image;
        i.alt = '';
        fig.appendChild(i);
        t.appendChild(fig);
      }
      const title = document.createElement('div');
      title.className = 'hk-tooltip-title';
      title.textContent = opts.text;
      if (opts.shortcut) {
        const k = document.createElement('kbd');
        k.className = 'hk-tooltip-key';
        k.textContent = opts.shortcut;
        title.appendChild(k);
      }
      t.appendChild(title);
      if (opts.description) {
        const d = document.createElement('div');
        d.className = 'hk-tooltip-desc';
        d.textContent = opts.description;
        t.appendChild(d);
      }
      t.style.display = 'block';
      const r = node.getBoundingClientRect();
      const tr = t.getBoundingClientRect();
      const want = opts.placement ?? 'bottom';
      const W = window.innerWidth, H = window.innerHeight, G = 8;
      // passt die Wunschseite nicht, auf die Gegenseite kippen
      const passt = { top: r.top - tr.height - G >= 6, bottom: r.bottom + tr.height + G <= H - 6, left: r.left - tr.width - G >= 6, right: r.right + tr.width + G <= W - 6 };
      const gegen = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;
      const place = passt[want] || !passt[gegen[want]] ? want : gegen[want];
      let x = r.left + r.width / 2 - tr.width / 2;
      let y = r.bottom + G;
      if (place === 'top') y = r.top - tr.height - G;
      if (place === 'left') {
        x = r.left - tr.width - G;
        y = r.top + r.height / 2 - tr.height / 2;
      }
      if (place === 'right') {
        x = r.right + G;
        y = r.top + r.height / 2 - tr.height / 2;
      }
      x = Math.max(6, Math.min(W - tr.width - 6, x));
      y = Math.max(6, Math.min(H - tr.height - 6, y));
      t.dataset.side = place;
      t.toggleAttribute('data-instant', warm);
      // Einblenden neu starten (Klasse kurz entfernen)
      t.classList.remove('hk-tooltip--ein');
      void t.offsetWidth;
      t.classList.add('hk-tooltip--ein');
      t.style.left = `${x}px`;
      t.style.top = `${y}px`;
    }, warm ? 0 : (opts.delay ?? 250));
  }
  function hide() {
    if (timer) clearTimeout(timer);
    if (el && el.style.display === 'block') {
      el.style.display = 'none';
      zuletzt = performance.now();
    }
  }
  const taste = (e: KeyboardEvent) => e.key === 'Escape' && hide();
  node.addEventListener('mouseenter', show);
  node.addEventListener('mouseleave', hide);
  // Fokus nur bei sichtbarem Tastaturfokus (nicht nach Klick oder programmatischem Fokus)
  const fokus = (e: FocusEvent) => (e.target as HTMLElement).matches?.(':focus-visible') && show();
  node.addEventListener('focusin', fokus);
  node.addEventListener('focusout', hide);
  node.addEventListener('mousedown', hide);
  node.addEventListener('keydown', taste);
  return {
    update(n: TooltipOpts | string) {
      const was = opts?.disabled;
      opts = typeof n === 'string' ? { text: n } : n;
      // abgeschaltet (z. B. Menü des Knopfs geöffnet): ein wartender bzw. gezeigter Tooltip verschwindet sofort
      if (opts.disabled && !was) hide();
    },
    destroy() {
      hide();
      node.removeEventListener('mouseenter', show);
      node.removeEventListener('mouseleave', hide);
      node.removeEventListener('focusin', fokus);
      node.removeEventListener('focusout', hide);
      node.removeEventListener('mousedown', hide);
      node.removeEventListener('keydown', taste);
    }
  };
}

/** Klick außerhalb → Callback. */
export function clickOutside(node: HTMLElement, cb: () => void) {
  let handler = cb;
  const fn = (e: MouseEvent) => {
    if (!node.contains(e.target as Node)) handler();
  };
  setTimeout(() => document.addEventListener('mousedown', fn), 0);
  return {
    update(n: () => void) {
      handler = n;
    },
    destroy() {
      document.removeEventListener('mousedown', fn);
    }
  };
}
