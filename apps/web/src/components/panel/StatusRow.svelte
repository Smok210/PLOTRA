<script lang="ts">
  // Prüfzeile (wie Abstandsflächen im Kopf des Panels): Statusring, Titel 13/500, eine leise Zeile 12 px darunter
  let { ok, title, detail }: { ok: boolean; title: string; detail?: string } = $props();
</script>

<div class="status" class:bad={!ok} role="status">
  <div class="txt">
    <span class="title">{title}</span>
    {#if detail}<span class="detail">{detail}</span>{/if}
  </div>
</div>

<style>
  .status {
    display: flex;
    gap: var(--p-abstand-bedien);
    align-items: flex-start;
    min-width: 0;
  }
  .status::before {
    content: '';
    flex: none;
    margin-top: 2px;
    width: 12px;
    height: 12px;
    box-sizing: border-box;
    border-radius: 50%;
    border: 1.5px solid var(--g-600);
    background: var(--salbei);
  }
  .bad::before {
    border-color: var(--ui-warn-line);
    background: var(--ui-warn-soft);
  }
  .txt {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: var(--p-zeile-klein);
  }
  .title {
    font-size: var(--p-text-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .bad .title {
    color: var(--ui-warn-text);
  }
  .detail {
    font-size: var(--p-text-klein);
    color: var(--tinte-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
