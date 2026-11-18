<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Button from '../components/ui/Button.svelte';
  import Badge from '../components/ui/Badge.svelte';
  import { billingApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { planType } from '../lib/stores/session';
  import { notify, storage } from '../lib/stores/ui';
  import { t, tServer, locale } from '../lib/i18n/index.svelte';
  import { formatNumber } from '../lib/util/math';

  const plans = createQuery({ queryKey: qk.plans, queryFn: billingApi.plans });
  createQuery({ queryKey: qk.subscriptions, queryFn: billingApi.subscriptions });

  let credits = $state(500);
  let loading = $state(false);
  let enterpriseSent = $state(storage.get('plotra-enterprise-request-sent', false, 'session'));

  const tiers = $derived.by(() => {
    const raw: any = $plans.data;
    const list: any[] = Array.isArray(raw) ? raw : (raw?.plans ?? []);
    const pro = list.filter((p) => String(p.planType ?? p.title ?? '').toUpperCase().includes('PRO'));
    if (pro.length) return pro.map((p) => ({ credits: Number(p.credits ?? 500), price: Math.round(Number(p.monthlyPriceCents ?? 2500) / 100), priceId: p.priceId }));
    return [
      { credits: 500, price: 25, priceId: undefined },
      { credits: 1000, price: 45, priceId: undefined },
      { credits: 2500, price: 99, priceId: undefined }
    ];
  });
  // Die Stufen kommen aus der API; startet die Auswahl auf einem Wert, den es dort nicht gibt,
  // stünde die Select leer und Preis und Liste widersprächen sich. Darum immer auf eine echte Stufe setzen.
  $effect(() => {
    if (tiers.length && !tiers.some((tr) => tr.credits === credits)) credits = tiers[0].credits;
  });
  const tier = $derived(tiers.find((tr) => tr.credits === credits) ?? tiers[0]);
  const planName = $derived($planType ? $planType.charAt(0) + $planType.slice(1).toLowerCase() : '');
  const price = $derived(
    new Intl.NumberFormat(locale.current, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(tier.price)
  );

  // Ab Free/Testphase ist Pro ein Aufstieg; aus einem höheren Tarif (Studio, Enterprise) nicht – dort kein „upgraden“
  const canUpgrade = $derived(!$planType || $planType === 'FREE' || $planType === 'TRIAL');

  async function upgrade() {
    loading = true;
    try {
      const res: any = await billingApi.checkout({ priceId: tier.priceId, trigger: 'direct', surface: 'page' });
      if (res?.url) window.location.href = res.url;
      else notify.info(t('Checkout is not available in this environment.'));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      loading = false;
    }
  }
  async function talkToSales() {
    try {
      await billingApi.requestEnterprise({});
      storage.set('plotra-enterprise-request-sent', true, 'session');
      enterpriseSent = true;
      notify.success(t('Our team will get in touch with you shortly.'), t('Request sent'));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }
</script>

<div class="page">
  <AppTopbar />
  <main class="wrap">
    <header class="ph">
      <h1>{t('Choose your plan')}</h1>
      <p>{t('Unlock unlimited projects, more credits and exports.')}</p>
      {#if planName && $planType !== 'PRO'}
        <p class="mine">{t('Your plan')}: <strong>{planName}</strong></p>
      {/if}
    </header>
    {#if $plans.isPending}
      <div class="skeleton-box sk"></div>
    {:else}
      <div class="tafel">
        <section class="spalte spalte--wahl" aria-labelledby="pro-title">
          <!-- Auswahlrahmen wie auf plotra.ai: violette Kante, vier Ringgriffe -->
          <i class="griff" aria-hidden="true"></i><i class="griff" aria-hidden="true"></i><i class="griff" aria-hidden="true"></i><i class="griff" aria-hidden="true"></i>
          <h2 id="pro-title" class="name">PLOTRA <Badge tone="blue">Pro</Badge></h2>
          {#if tiers.length > 1}
          <fieldset class="stufen">
            <legend class="visually-hidden">{t('Select credit tier')}</legend>
            {#each tiers as tr (tr.credits)}
              <label data-an={tr.credits === credits ? '' : undefined}>
                <input type="radio" name="credit-stufe" value={tr.credits} bind:group={credits} />
                {formatNumber(tr.credits)}
              </label>
            {/each}
          </fieldset>
          {:else}
            <!-- nur eine Stufe: keine Wahl zeigen, die Zeile bleibt für die gemeinsame Achse -->
            <span aria-hidden="true"></span>
          {/if}
          <div class="preis"><strong>{price}</strong><small>{t('/month')}</small></div>
          {#if $planType === 'PRO'}
            <p class="current">{t('Current plan')}</p>
          {:else if canUpgrade}
            <Button variant="primary" size="large" stretch {loading} onclick={upgrade}>{t('Upgrade to Pro')}</Button>
          {:else}
            <span aria-hidden="true"></span>
          {/if}
          <!-- Eckdaten als Wertzeilen wie .s-tf-eckdaten auf plotra.ai/preise: Name gedämpft links, Wert rechts -->
          <dl class="eckdaten">
            <div><dt>{t('Credits')}</dt><dd>{t('{n} per month', { n: formatNumber(tier.credits) })}</dd></div>
            <div><dt>{t('Projects')}</dt><dd>{t('no limit')}</dd></div>
            <div><dt>{t('Scenarios')}</dt><dd>{t('Compare')}</dd></div>
            <div><dt>{t('Export format')}</dt><dd>PDF, 3DM, OBJ, XLS</dd></div>
          </dl>
        </section>
        <section class="spalte" aria-labelledby="ent-title">
          <h2 id="ent-title" class="name">Enterprise</h2>
          <p class="satz">{t('For teams and organisations')}</p>
          <div class="preis preis--text"><strong>{t('Custom')}</strong></div>
          <Button size="large" stretch disabled={enterpriseSent} onclick={talkToSales}>{enterpriseSent ? t('Request sent') : t('Talk to sales')}</Button>
          <dl class="eckdaten">
            <div><dt>{t('Credits')}</dt><dd>{t('Custom')}</dd></div>
            <div><dt>{t('Onboarding')}</dt><dd>{t('personal')}</dd></div>
            <div><dt>{t('Support')}</dt><dd>{t('priority')}</dd></div>
            <div><dt>{t('Licences')}</dt><dd>{t('by volume')}</dd></div>
          </dl>
        </section>
      </div>
    {/if}
    <p class="contact">{t('Questions?')} <a href="/book-demo">{t('Book a demo with our team.')}</a></p>
  </main>
</div>

<style>
  .wrap {
    width: min(56rem, 100% - 2 * clamp(20px, 4vw, 56px));
    margin: 0 auto;
    padding: clamp(40px, 6vw, 72px) 0 64px;
  }
  .ph {
    margin-bottom: 32px;
  }
  .ph h1 {
    font-size: 32px;
    line-height: 1.06;
    letter-spacing: -0.035em;
    color: var(--tinte);
    text-wrap: balance;
  }
  .ph p {
    max-width: 34em;
    margin-top: 10px;
    font-size: 15px;
    line-height: 1.55;
    color: var(--tinte-2);
  }
  .ph .mine {
    margin-top: 6px;
    font-size: 14px;
  }
  .ph .mine strong {
    font-weight: 600;
    color: var(--tinte);
  }
  .sk {
    height: 30rem;
    border-radius: var(--r-fenster);
  }

  /* Tafel nach plotra.ai/preise (.s-tf): eine Fläche, Spalten durch Haarlinien getrennt.
     Beide Spalten teilen dieselben fünf Zeilen, damit Preise, Knöpfe und Listen auf einer Achse stehen. */
  .tafel {
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-template-rows: repeat(4, auto) 1fr;
    border: 1px solid var(--linie);
    border-radius: var(--r-fenster);
    background: #fff;
  }
  .spalte {
    position: relative;
    display: grid;
    grid-row: span 5;
    grid-template-rows: subgrid;
    gap: 14px;
    align-items: center;
    padding: 26px 24px 22px;
  }
  .spalte + .spalte {
    border-left: 1px solid var(--linie-2);
  }
  /* gewählte Spalte: Auswahlrahmen (Kante 1,5 px violett, Fliederhauch innen, vier Ringgriffe) */
  .spalte--wahl {
    z-index: 1;
    margin: -1px 0 -1px -1px;
    border-radius: var(--r-fenster) 0 0 var(--r-fenster);
    background: var(--v-50);
    box-shadow: inset 0 0 0 1.5px var(--v-500);
  }
  .griff {
    position: absolute;
    z-index: 2;
    width: 10px;
    height: 10px;
    border: 2px solid var(--v-500);
    border-radius: 50%;
    background: #fff;
  }
  .griff:nth-of-type(1) { top: -5px; left: -5px; }
  .griff:nth-of-type(2) { top: -5px; right: -5px; }
  .griff:nth-of-type(3) { bottom: -5px; left: -5px; }
  .griff:nth-of-type(4) { bottom: -5px; right: -5px; }

  .name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    min-height: 32px;
    font-size: 21px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--tinte);
  }
  .satz {
    font-size: 14.5px;
    line-height: 1.45;
    color: var(--tinte-2);
  }

  /* Credit-Stufen wie .s-tf-stufen: Werte in DM Mono, gewählte Stufe violett */
  .stufen {
    display: flex;
    margin: 0;
    padding: 3px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: #fff;
    min-inline-size: 0;
  }
  .stufen label {
    position: relative;
    flex: 1;
    padding: 7px 4px;
    border-radius: var(--r-reiter);
    text-align: center;
    font: 500 13px/1.2 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte-2);
    cursor: pointer;
    transition: background-color 160ms var(--kurve), color 160ms var(--kurve);
  }
  .stufen label:hover {
    color: var(--tinte);
  }
  .stufen label[data-an] {
    background: var(--v-500);
    color: #fff;
  }
  .stufen input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .stufen label:has(input:focus-visible) {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }

  /* Preis wie auf der Website in DM Sans 44 px mit Tabellenziffern */
  .preis {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-height: 52px;
    color: var(--tinte);
  }
  .preis strong {
    font-size: 44px;
    font-weight: 600;
    line-height: 1.1;
    letter-spacing: -0.04em;
    font-variant-numeric: tabular-nums;
  }
  .preis small {
    font-size: 14px;
    line-height: 1.2;
    color: var(--tinte-2);
  }
  .preis--text {
    align-items: center;
  }
  .preis--text strong {
    font-size: 28px;
    letter-spacing: -0.03em;
  }
  /* Aktiver Tarif: Text statt deaktiviertem Knopf – der Auswahlrahmen zeichnet Pro schon aus */
  .current {
    display: flex;
    align-items: center;
    min-height: 44px;
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--tinte);
  }

  .eckdaten {
    align-self: start;
    margin: 4px 0 0;
    font-size: 14px;
    line-height: 1.4;
  }
  .eckdaten div {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 9px 0;
    border-top: 1px solid var(--linie-2);
  }
  .spalte--wahl .eckdaten div {
    border-top-color: var(--v-100);
  }
  .eckdaten dt {
    color: var(--tinte-2);
  }
  .eckdaten dd {
    margin: 0;
    font-weight: 500;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
  }

  .contact {
    margin-top: 28px;
    font-size: 14px;
    color: var(--tinte-2);
  }
  .contact a {
    font-weight: 600;
    color: var(--v-500);
    text-decoration: none;
    text-underline-offset: 3px;
  }
  .contact a:hover {
    text-decoration: underline;
  }
  @media (max-width: 720px) {
    .tafel {
      grid-template-columns: 1fr;
      grid-template-rows: none;
    }
    .spalte {
      grid-row: auto;
      grid-template-rows: none;
    }
    .spalte--wahl {
      margin: -1px -1px 0;
      border-radius: var(--r-fenster) var(--r-fenster) 0 0;
    }
    .spalte + .spalte {
      border-left: 0;
      border-top: 1px solid var(--linie-2);
    }
  }
</style>
