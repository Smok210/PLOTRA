// Nutzung aus der Legende auf ein Geschoss ziehen (Dok. 121 §14.2). Beim Ziehen ist die Nutzung nur über diesen Zustand lesbar,
// denn dataTransfer.getData gibt es erst beim Ablegen; die Szene (Viewport.svelte) zeigt das Ziel und weist beim Ablegen zu.

export const USE_MIME = 'application/x-plotra-use';

export const useDrag = $state<{ use: string | null }>({ use: null });

export function startUseDrag(ev: DragEvent, use: string): void {
  useDrag.use = use;
  if (!ev.dataTransfer) return;
  ev.dataTransfer.setData(USE_MIME, use);
  ev.dataTransfer.setData('text/plain', use);
  ev.dataTransfer.effectAllowed = 'copy';
}

export function endUseDrag(): void {
  useDrag.use = null;
}
