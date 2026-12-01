// Tooltip-Action: zeigt Text (optional mit Beschreibung) bei Hover UND Tastaturfokus.
export interface TooltipOpts {
  text: string;
  description?: string;
  /** Tastenkürzel, rechts in der Titelzeile als Taste gesetzt (z. B. '2', 'Ctrl/⌘ + Z') */
  shortcut?: string;
  placement?: 'top' | 'bottom' | 'left' | 'right';
  disabled?: boolean;
  /** Verzögerung bis zum Erscheinen in ms (Standard 250; Hauptnavigation länger, damit der Hinweis beim Überstreichen nicht aufspringt) */
  delay?: number;
}

let el: HTMLDivElement | null = null;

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
    timer = setTimeout(() => {
      const t = ensureEl();
      t.innerHTML = '';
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
      const place = opts.placement ?? 'bottom';
      let x = r.left + r.width / 2 - tr.width / 2;
      let y = r.bottom + 8;
      if (place === 'top') y = r.top - tr.height - 8;
      if (place === 'left') {
        x = r.left - tr.width - 8;
        y = r.top + r.height / 2 - tr.height / 2;
      }
      if (place === 'right') {
        x = r.right + 8;
        y = r.top + r.height / 2 - tr.height / 2;
      }
      x = Math.max(6, Math.min(window.innerWidth - tr.width - 6, x));
      y = Math.max(6, Math.min(window.innerHeight - tr.height - 6, y));
      t.style.left = `${x}px`;
      t.style.top = `${y}px`;
    }, opts.delay ?? 250);
  }
  function hide() {
    if (timer) clearTimeout(timer);
    if (el) el.style.display = 'none';
  }
  node.addEventListener('mouseenter', show);
  node.addEventListener('mouseleave', hide);
  node.addEventListener('focusin', show);
  node.addEventListener('focusout', hide);
  node.addEventListener('mousedown', hide);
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
      node.removeEventListener('focusin', show);
      node.removeEventListener('focusout', hide);
      node.removeEventListener('mousedown', hide);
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
