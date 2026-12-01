<script lang="ts">
  import { marked } from 'marked';
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Spinner from '../components/ui/Spinner.svelte';
  import { miscApi } from '../lib/api/endpoints';
  import { pathname } from '../lib/router';
  import { t } from '../lib/i18n/index.svelte';

  const kind = $derived($pathname.startsWith('/terms') ? 'terms-of-use' : $pathname.startsWith('/privacy') ? 'privacy-policy' : 'cookies');
  const title = $derived(kind === 'terms-of-use' ? t('Terms & Conditions') : kind === 'privacy-policy' ? t('Privacy Policy') : t('Cookie Declaration'));

  let html = $state('');
  let loading = $state(true);

  function escapeHtml(s: string) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  }

  $effect(() => {
    const k = kind;
    loading = true;
    if (k === 'cookies') {
      html = marked.parse(
        `## ${t('Cookie Declaration')}\n\n${t('This application only uses strictly necessary cookies: a secure, httpOnly session cookie to keep you signed in. No analytics or marketing cookies are set in this build.')}`
      ) as string;
      loading = false;
      return;
    }
    miscApi
      .contract(k)
      .then((res: any) => {
        const md = typeof res === 'string' ? res : (res?.content ?? res?.markdown ?? res?.text ?? '');
        // Server-Markdown: rohes HTML escapen, dann rendern
        html = marked.parse(escapeHtml(String(md || `# ${title}\n\n${t('No content available.')}`))) as string;
      })
      .catch(() => (html = `<p>${escapeHtml(t('Could not load the document.'))}</p>`))
      .finally(() => (loading = false));
  });
</script>

<div class="page">
  <AppTopbar title={title} />
  <main class="wrap">
    {#if loading}
      <Spinner />
    {:else}
      <article class="markdown-body">{@html html}</article>
    {/if}
  </main>
</div>

<style>
  .wrap {
    width: min(44rem, 100% - 2 * clamp(20px, 4vw, 56px));
    margin: 0 auto;
    padding: clamp(40px, 6vw, 72px) 0;
  }
  /* Lesefläche: Titel eng, Text 15 px mit ruhigem Zeilenabstand, höchstens ~70 Zeichen */
  .markdown-body {
    color: var(--tinte-2);
  }
  .markdown-body :global(h1) {
    margin: 0 0 20px;
    font-size: var(--p-schrift-32);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
  }
  .markdown-body :global(h2) {
    margin: 32px 0 12px;
    font-size: var(--p-schrift-20);
    line-height: var(--p-zeile-eng);
    letter-spacing: -0.02em;
    color: var(--tinte);
  }
  .markdown-body :global(h3) {
    margin: 24px 0 8px;
    font-size: var(--p-schrift-16);
    letter-spacing: -0.02em;
    color: var(--tinte);
  }
  .markdown-body :global(p),
  .markdown-body :global(li) {
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-text);
    margin-bottom: 10px;
    overflow-wrap: anywhere;
  }
  .markdown-body :global(a) {
    color: var(--v-500);
    font-weight: var(--p-gewicht-betont);
    text-underline-offset: 3px;
  }
</style>
