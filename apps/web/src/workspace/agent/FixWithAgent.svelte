<script lang="ts">
  // „Beheben lassen“ an Warnungen (Dok. 88 §14): öffnet den Assistenten und sendet die Beschreibung des Problems. Geändert wird
  // wie bei jeder Chat-Anfrage – im Modus „Freigabe“ erst nach Bestätigung; jede Änderung lässt sich im Chat rückgängig machen.
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { agentAsk } from '../../lib/workspace/agentAsk.svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    /** Anfrage an den Assistenten (in der Sprache der Oberfläche) */
    prompt: string;
    label?: string;
  }
  let { prompt, label }: Props = $props();
  const ws = getWorkspace();
</script>

{#if !ws.readOnly && !ws.shareToken}
  <span class="fix" use:tooltip={{ text: t('Let the assistant fix it'), description: t('Opens the chat and sends the problem; each change can be undone there'), placement: 'top' }}>
    <Button size="small" variant="ghost" icon="plotra" onclick={() => agentAsk.ask(prompt, { send: true })}>{label ?? t('Fix with assistant')}</Button>
  </span>
{/if}

<style>
  .fix {
    display: inline-flex;
  }
</style>
