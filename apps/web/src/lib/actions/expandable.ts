// Abgeschnittene Hinweise („…“) aufklappen: Klick zeigt den ganzen Text, ein zweiter Klick kürzt ihn wieder.
// Nur wirksam, solange der Text tatsächlich abgeschnitten ist (oder aufgeklappt wurde) – sonst bleibt das Element, wie es ist.
// Nicht für Texte in Schaltflächen gedacht: dort löst der Klick die Schaltfläche aus.
const isCut = (n: HTMLElement) => n.scrollWidth > n.clientWidth + 1;

export function expandable(node: HTMLElement) {
  function mark() {
    const open = node.classList.contains('hk-expanded');
    const can = open || isCut(node);
    node.classList.toggle('hk-expandable', can);
    if (can) {
      node.setAttribute('role', 'button');
      node.tabIndex = 0;
      node.setAttribute('aria-expanded', String(open));
    } else {
      node.removeAttribute('role');
      node.removeAttribute('tabindex');
      node.removeAttribute('aria-expanded');
    }
  }
  function toggle(e: Event) {
    if (!node.classList.contains('hk-expanded') && !isCut(node)) return;
    e.stopPropagation();
    node.classList.toggle('hk-expanded');
    mark();
  }
  function key(e: KeyboardEvent) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!node.classList.contains('hk-expandable')) return;
    e.preventDefault();
    toggle(e);
  }
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(mark);
  ro?.observe(node);
  const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(mark);
  mo?.observe(node, { childList: true, characterData: true, subtree: true });
  node.addEventListener('pointerenter', mark);
  node.addEventListener('click', toggle);
  node.addEventListener('keydown', key);
  mark();
  return {
    destroy() {
      ro?.disconnect();
      mo?.disconnect();
      node.removeEventListener('pointerenter', mark);
      node.removeEventListener('click', toggle);
      node.removeEventListener('keydown', key);
    },
  };
}
