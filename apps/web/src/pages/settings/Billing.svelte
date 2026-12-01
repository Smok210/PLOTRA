<script lang="ts">
  import { t, intlLocale } from '../../lib/i18n/index.svelte';
  import { createQuery } from '@tanstack/svelte-query';
  import Card from './Section.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { billingApi } from '../../lib/api/endpoints';
  import { qk } from '../../lib/query';
  import { notify } from '../../lib/stores/ui';
  import { formatDate } from '../../lib/util/math';

  const subs = createQuery({ queryKey: qk.subscriptions, queryFn: billingApi.subscriptions });
  const invoice = createQuery({ queryKey: ['upcoming-invoice'], queryFn: billingApi.upcomingInvoice, retry: false });
  const history = createQuery({ queryKey: ['payment-history'], queryFn: billingApi.paymentHistory, retry: false });

  const active = $derived.by(() => {
    const d: any = $subs.data;
    const l: any[] = Array.isArray(d) ? d : (d?.subscriptions ?? d?.data ?? []);
    return l.filter((s) => s && s.status !== 'canceled');
  });
  const payments = $derived.by(() => {
    const d: any = $history.data;
    return (Array.isArray(d) ? d : (d?.payments ?? [])) as any[];
  });

  async function portal() {
    try {
      const r: any = await billingApi.portal();
      if (r?.url) window.location.href = r.url;
    } catch (e) {
      notify.error((e as Error).message);
    }
  }
  const money = (cents: number, cur = 'eur') => new Intl.NumberFormat(intlLocale(), { style: 'currency', currency: cur.toUpperCase() }).format((cents ?? 0) / 100);
</script>

<h2 class="h">{t('Billing')}</h2>
<div class="stack">
  {#if $subs.isPending}
    <div class="skeleton-box" style="height: 8rem"></div>
  {:else if !active.length}
    <Card title={t('Subscription')}>
      <div class="empty">
        <p class="muted">{t('No active subscription')}</p>
        <Button variant="primary" href="/plans">{t('See plans')}</Button>
      </div>
    </Card>
  {:else}
    {#each active as s (s.id ?? s._id)}
      <Card title={t('Subscription')}>
        <dl class="kv">
          <div><dt>{t('Status')}</dt><dd>{t(s.status)}</dd></div>
          <div><dt>{t('Seats')}</dt><dd class="wert">{s.quantity ?? 1}</dd></div>
          <div><dt>{t('Renews')}</dt><dd class="datum">{s.currentPeriodEnd ? formatDate(s.currentPeriodEnd * (s.currentPeriodEnd < 1e12 ? 1000 : 1)) : '–'}</dd></div>
          {#if s.cancelAt}<div><dt>{t('Cancels')}</dt><dd class="datum">{formatDate(s.cancelAt * (s.cancelAt < 1e12 ? 1000 : 1))}</dd></div>{/if}
        </dl>
        <div class="mt"><Button onclick={portal}>{t('Manage payment methods')}</Button></div>
      </Card>
    {/each}
    {#if $invoice.data}
      <Card title={t('Upcoming invoice')}>
        <p class="amount wert">{money(($invoice.data as any).amountDue ?? ($invoice.data as any).total, ($invoice.data as any).currency)}</p>
      </Card>
    {/if}
  {/if}
  <Card title={t('Payment history')}>
    {#if !payments.length}
      <p class="muted">{t('No payments yet — your first invoice will show up here once Stripe processes it.')}</p>
    {:else}
      <table class="invoice-table">
        <thead><tr><th>{t('Date')}</th><th>{t('Description')}</th><th class="r">{t('Amount')}</th></tr></thead>
        <tbody>
          {#each payments as p, i (i)}
            <tr><td class="datum">{formatDate(p.created * (p.created < 1e12 ? 1000 : 1))}</td><td>{p.description ?? ''}</td><td class="r wert">{money(p.amount, p.currency)}</td></tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </Card>
</div>

<style>
  .muted {
    color: var(--tinte-2);
  }
  .h {
    font-size: var(--p-schrift-32);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
    margin-bottom: 8px;
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 0;
    max-width: 44rem;
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.75rem;
  }
  .kv {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
    gap: 0.75rem;
    margin: 0;
    font-size: var(--fs-sm);
  }
  dt {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  dd {
    margin: 2px 0 0;
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
  dd.wert,
  dd.datum {
    font-size: var(--p-schrift-13);
  }
  .mt {
    margin-top: 1rem;
  }
  .invoice-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--fs-sm);
  }
  /* Tabelle nach .s-vv: Kopf leise mit Unterkante in Tinte, Zeilen mit leiser Haarlinie */
  th {
    text-align: left;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    font-weight: var(--p-gewicht-normal);
    padding: 0 10px 10px 0;
    border-bottom: 1px solid var(--tinte);
  }
  td {
    padding: 8px 10px 8px 0;
    border-bottom: 1px solid var(--linie-2);
    color: var(--tinte);
  }
  td.wert,
  td.datum {
    font-size: var(--p-schrift-12);
  }
  .amount {
    font-size: var(--p-schrift-20);
    letter-spacing: -0.03em;
    color: var(--tinte);
  }
  .r {
    text-align: right;
  }
  .amount,
  td {
    font-variant-numeric: tabular-nums;
  }
  .muted {
    margin: 0;
    font-size: var(--fs-sm);
  }
</style>
