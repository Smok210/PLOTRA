<script lang="ts">
  import { t, tServer } from '../../lib/i18n/index.svelte';
  import Modal from '../ui/Modal.svelte';
  import Button from '../ui/Button.svelte';
  import TextInput from '../ui/TextInput.svelte';
  import { authApi } from '../../lib/api/endpoints';
  import { isEmail } from '../../lib/util/math';
  import { notify } from '../../lib/stores/ui';
  import { user } from '../../lib/stores/session';

  let { open = $bindable() }: { open: boolean } = $props();
  let email = $state('');
  let error = $state<string | null>(null);
  let loading = $state(false);

  async function send(e: Event) {
    e.preventDefault();
    error = null;
    if (!isEmail(email)) return void (error = t('Please enter a valid email.'));
    if (email.trim().toLowerCase() === $user?.email?.toLowerCase()) return void (error = t('You cannot invite yourself.'));
    loading = true;
    try {
      await authApi.sendReferral(email.trim().toLowerCase());
      notify.success(t('Invitation sent'));
      email = '';
      open = false;
    } catch (err) {
      error = tServer((err as Error).message);
    } finally {
      loading = false;
    }
  }
</script>

<Modal bind:open title={t('Invite to PLOTRA')} description={t('Send a PLOTRA invitation mail and signup link to a friend.')} width="28rem">
  <form onsubmit={send} novalidate class="row-form">
    <TextInput bind:value={email} type="email" placeholder="contact@email.com" aria-label={t('Email')} {error} class="grow" />
    <Button type="submit" variant="primary" {loading}>{t('Send invite')}</Button>
  </form>
</Modal>

<style>
  .row-form {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
  }
  .row-form :global(.grow) {
    flex: 1;
  }
</style>
