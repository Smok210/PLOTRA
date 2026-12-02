<script lang="ts">
  // Demo buchen: Anfrage an das Team (POST /contact/demo). Wird gespeichert (Verwaltung · Anfragen) und an MAIL_CONTACT gemeldet.
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Button from '../components/ui/Button.svelte';
  import TextInput from '../components/ui/TextInput.svelte';
  import { miscApi } from '../lib/api/endpoints';
  import { t, tServer } from '../lib/i18n/index.svelte';
  import { user } from '../lib/stores/session';

  let company = $state('');
  let phone = $state('');
  let message = $state('');
  let preferred = $state('');
  let sending = $state(false);
  let sent = $state(false);
  let error = $state<string | null>(null);

  async function submit(e: Event) {
    e.preventDefault();
    if (message.trim().length < 3) {
      error = t('Please describe briefly what you would like to see.');
      return;
    }
    sending = true;
    error = null;
    try {
      await miscApi.requestDemo({ company: company.trim() || undefined, phone: phone.trim() || undefined, message: message.trim(), preferred: preferred.trim() || undefined });
      sent = true;
    } catch (err) {
      error = tServer(err instanceof Error ? err.message : String(err));
    } finally {
      sending = false;
    }
  }
</script>

<div class="page">
  <AppTopbar />
  <main class="wrap">
    <h1>{t('Book a demo')}</h1>
    <p class="sub">{t('Get a personal walkthrough of PLOTRA with our team.')}</p>
    {#if sent}
      <p class="done" role="status">{t('Thank you! We will get back to you at {email} within one working day.', { email: $user?.email ?? '' })}</p>
    {:else}
      <form onsubmit={submit} novalidate>
        <div class="row">
          <TextInput label={t('Company')} bind:value={company} autocomplete="organization" maxlength={200} />
          <TextInput label={t('Phone (optional)')} type="tel" bind:value={phone} autocomplete="tel" maxlength={60} />
        </div>
        <div class="field">
          <label class="label" for="demo-message">{t('What would you like to see? Briefly describe your projects.')}</label>
          <textarea id="demo-message" class="control" class:error={!!error} bind:value={message} maxlength="2000" rows="5" aria-invalid={error ? 'true' : undefined}></textarea>
        </div>
        <TextInput label={t('Preferred dates (optional)')} bind:value={preferred} placeholder={t('e.g. Tuesday or Thursday afternoon')} maxlength={200} />
        {#if error}<div class="field-error" role="alert">{error}</div>{/if}
        <div class="actions">
          <Button variant="primary" type="submit" loading={sending}>{t('Send request')}</Button>
        </div>
      </form>
    {/if}
  </main>
</div>

<style>
  .wrap {
    width: min(52rem, 100% - 2 * clamp(16px, 4vw, 48px));
    margin: 0 auto;
    padding: clamp(48px, 6vw, 64px) 0;
  }
  h1 {
    font-size: var(--p-schrift-32);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
    text-wrap: balance;
  }
  .sub {
    max-width: 34em;
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-text);
    color: var(--tinte-2);
    margin: 12px 0 24px;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 16px;
    max-width: 36rem;
  }
  .row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
  }
  textarea.control {
    min-height: 7.5rem;
    resize: vertical;
    font: inherit;
    line-height: var(--p-zeile-text);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .done {
    max-width: 36rem;
    padding: 24px 24px;
    border: 1px solid var(--linie);
    border-radius: var(--r-fenster);
    background: var(--white);
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-text);
    color: var(--tinte);
  }
  @media (max-width: 560px) {
    .row {
      grid-template-columns: 1fr;
    }
  }
</style>
