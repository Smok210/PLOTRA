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
    max-width: 48rem;
    margin: 0 auto;
    padding: 3rem 16px;
  }
  .markdown-body :global(h1),
  .markdown-body :global(h2) {
    margin: 1.5rem 0 0.75rem;
    font-size: var(--fs-xl);
  }
  .markdown-body :global(h3) {
    margin: 1.25rem 0 0.5rem;
    font-size: var(--fs-md);
  }
  .markdown-body :global(p),
  .markdown-body :global(li) {
    font-size: var(--fs-sm);
    margin-bottom: 0.6rem;
    overflow-wrap: anywhere;
  }
</style>
