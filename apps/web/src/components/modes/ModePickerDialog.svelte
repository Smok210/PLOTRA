<script lang="ts">
  // Einmalige Auswahl des Arbeitsmodus (Dok. 61 §3.2) für Nutzer ohne gespeicherten Modus: SSO-Anmeldung ohne Registrierung und
  // bestehende Konten. Vorauswahl aus der gespeicherten Rolle (suggestedMode der API), sonst Entwicklung.
  import Modal from '../ui/Modal.svelte';
  import Button from '../ui/Button.svelte';
  import ModeCards from './ModeCards.svelte';
  import { settingsLoaded, setUserMode, user, userSettings } from '../../lib/stores/session';
  import { DEFAULT_MODE, isWorkMode, type WorkMode } from '../../lib/modes/presets';
  import { notify } from '../../lib/stores/ui';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  let dismissed = $state(false);
  let saving = $state(false);
  const open = $derived($settingsLoaded && !!$user && !isWorkMode($userSettings.mode) && !dismissed);
  let choice = $state<WorkMode>(DEFAULT_MODE);
  let seeded = false;
  $effect(() => {
    if (open && !seeded) {
      seeded = true;
      choice = isWorkMode($user?.suggestedMode) ? $user!.suggestedMode! : DEFAULT_MODE;
    }
  });

  async function save(m: WorkMode) {
    saving = true;
    try {
      await setUserMode(m);
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      saving = false;
      dismissed = true;
    }
  }
</script>

<!-- Schließen ohne Wahl übernimmt die Vorauswahl: die Frage kommt nicht bei jedem Start wieder -->
<Modal open={open} onclose={() => void save(choice)} title={t('What would you like to start with?')} description={t('PLOTRA adjusts the project overview and the start view to your work. Nothing is locked.')} width="34rem">
  <ModeCards bind:value={choice} />
  <p class="note">{t('You can switch the mode at any time at the top of a project or in the settings.')}</p>
  {#snippet footer()}
    <Button variant="primary" loading={saving} onclick={() => save(choice)}>{t('Continue')}</Button>
  {/snippet}
</Modal>

<style>
  .note {
    margin: 12px 0 0;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
</style>
