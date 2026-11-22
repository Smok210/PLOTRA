<script lang="ts">
  // Rückfrage beim Löschen eines Teils eines Gebäudeverbunds (Dok. 69): ganzer Verbund oder nur dieses Teil (ws.deleteAsk)
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { t } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  let open = $state(false);
  $effect(() => {
    open = !!ws.deleteAsk;
  });
</script>

<Modal bind:open title={t('Delete building complex?')} width="36rem" onclose={() => ws.answerDelete('cancel')}>
  <p>{t('This building is part of a building complex with {n} parts. Delete the whole complex or only this part?', { n: ws.deleteAsk?.parts ?? 0 })}</p>
  {#snippet footer()}
    <Button onclick={() => ws.answerDelete('cancel')}>{t('Cancel')}</Button>
    <Button onclick={() => ws.answerDelete('part')}>{t('Only this part')}</Button>
    <Button variant="danger" onclick={() => ws.answerDelete('all')}>{t('Whole complex ({n} parts)', { n: ws.deleteAsk?.parts ?? 0 })}</Button>
  {/snippet}
</Modal>
