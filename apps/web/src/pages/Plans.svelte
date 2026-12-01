<script lang="ts">
  // Tarife wie auf plotra.ai/preise (Nutzerentscheidung 18.11.2026): Free · Pro 79 € ohne Grundrisse · Studio 249 € mit
  // Grundrissen · Enterprise auf Anfrage. Werte aus /billing/plans, Rückfall auf dieselben Zahlen.
  import { createQuery } from '@tanstack/svelte-query';
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Button from '../components/ui/Button.svelte';
  import { billingApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { planType } from '../lib/stores/session';
  import { notify, storage } from '../lib/stores/ui';
  import { t, tServer } from '../lib/i18n/index.svelte';

  const plans = createQuery({ queryKey: qk.plans, queryFn: billingApi.plans });
  createQuery({ queryKey: qk.subscriptions, queryFn: billingApi.subscriptions });

  let loading = $state<string | null>(null);
  let enterpriseSent = $state(storage.get('plotra-enterprise-request-sent', false, 'session'));

  type Paid = { planType: 'PRO' | 'STUDIO'; credits: number; price: number; priceId?: string };
  const FALLBACK: Record<Paid['planType'], Paid> = {
    PRO: { planType: 'PRO', credits: 1000, price: 79 },
    STUDIO: { planType: 'STUDIO', credits: 2500, price: 249 }
  };
  const paid = $derived.by(() => {
    const raw: any = $plans.data;
    const list: any[] = Array.isArray(raw) ? raw : (raw?.plans ?? []);
    const pick = (type: Paid['planType']): Paid => {
      const p = list.find((x) => String(x.planType ?? '').toUpperCase() === type);
      if (!p) return FALLBACK[type];
      return { planType: type, credits: Number(p.credits ?? FALLBACK[type].credits), price: Math.round(Number(p.monthlyPriceCents ?? FALLBACK[type].price * 100) / 100), priceId: p.priceId ?? undefined };
    };
    return { PRO: pick('PRO'), STUDIO: pick('STUDIO') };
  });
  const fmt = (n: number) => n.toLocaleString();
  // Zahl = Wert (Geist Mono Variable), Wort in Geist: die übersetzte Zeile an der Zahl teilen
  const MARK = '\u0000';
  const creditsLine = $derived(t('{n} credits / month', { n: MARK }).split(MARK));

  async function upgrade(tier: Paid) {
    loading = tier.planType;
    try {
      const res: any = await billingApi.checkout({ priceId: tier.priceId, trigger: 'direct', surface: 'page' });
      if (res?.url) window.location.href = res.url;
      else notify.info(t('Checkout is not available in this environment.'));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      loading = null;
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
      <p>{t('Pro with all exports, Studio with floor plans.')}</p>
    </header>
    {#if $plans.isPending}
      <div class="skeleton-box sk"></div>
    {:else}
      <!-- Tafel nach plotra.ai/preise (.s-tf): vier Spalten auf einer Fläche, Studio im Auswahlrahmen -->
      <div class="tafel">
        <section class="spalte" aria-labelledby="free-title">
          <h2 id="free-title" class="name">Free</h2>
          <p class="satz">{t('One project, from the address to the evaluation.')}</p>
          <div class="preis"><strong>€0</strong></div>
          {#if $planType === 'FREE'}<p class="current">{t('Current plan')}</p>{:else}<span aria-hidden="true"></span>{/if}
          <ul class="eckdaten">
            <li>{t('1 project')}</li>
            <li>{creditsLine[0]}<span class="wert">50</span>{creditsLine[1]}</li>
            <li class="no">{t('No export')}</li>
            <li class="no">{t('No floor plans')}</li>
          </ul>
        </section>
        {#each [paid.PRO, paid.STUDIO] as tier (tier.planType)}
          {@const studio = tier.planType === 'STUDIO'}
          <section class="spalte" class:spalte--wahl={studio} aria-labelledby="{tier.planType}-title">
            {#if studio}
              <!-- Auswahlrahmen wie auf plotra.ai: violette Kante, vier Ringgriffe -->
              <i class="griff" aria-hidden="true"></i><i class="griff" aria-hidden="true"></i><i class="griff" aria-hidden="true"></i><i class="griff" aria-hidden="true"></i>
            {/if}
            <h2 id="{tier.planType}-title" class="name">{studio ? 'Studio' : 'Pro'}{#if studio}<span class="marke">{t('Floor plans')}</span>{/if}</h2>
            <p class="satz">{studio ? t('Plus floor plans down to the furniture, checked against state law.') : t('Massing, variants and sheets for every project.')}</p>
            <div class="preis"><strong>€{tier.price}</strong><small>{t('/month')}</small></div>
            {#if $planType === tier.planType}
              <p class="current">{t('Current plan')}</p>
            {:else if studio && $planType === 'TRIAL'}
              <p class="current">{t('Trial running')}</p>
            {:else if $planType !== 'ENTERPRISE' && !(studio === false && $planType === 'STUDIO')}
              <Button variant={studio ? 'primary' : 'secondary'} size="large" stretch loading={loading === tier.planType} onclick={() => upgrade(tier)}>{studio ? t('Choose Studio') : t('Choose Pro')}</Button>
            {:else}
              <span aria-hidden="true"></span>
            {/if}
            <div class="fuss">
              <ul class="eckdaten">
                <li>{t('Unlimited projects')}</li>
                <li>{creditsLine[0]}<span class="wert">{fmt(tier.credits)}</span>{creditsLine[1]}</li>
                <li>{t('All exports: PDF, PNG, DXF, SVG, 3DM, OBJ, XLSX, CSV')}</li>
                <li>{t('Team collaboration')}</li>
                {#if studio}
                  <li><b>{t('Floor plans')}</b></li>
                {:else}
                  <li class="no">{t('No floor plans')}</li>
                {/if}
              </ul>
              {#if studio}<p class="fine">{t('7-day trial when you take out an annual subscription.')}</p>{/if}
            </div>
          </section>
        {/each}
        <section class="spalte" aria-labelledby="ent-title">
          <h2 id="ent-title" class="name">Enterprise</h2>
          <p class="satz">{t('For offices with their own requirements.')}</p>
          <div class="preis preis--text"><strong>{t('On request')}</strong></div>
          {#if $planType === 'ENTERPRISE'}
            <p class="current">{t('Current plan')}</p>
          {:else}
            <Button size="large" stretch disabled={enterpriseSent} onclick={talkToSales}>{enterpriseSent ? t('Request sent') : t('Talk to sales')}</Button>
          {/if}
          <ul class="eckdaten">
            <li>{t('Custom credits')}</li>
            <li>{t('Floor plans')}</li>
            <li>{t('Single sign-on (SSO)')}</li>
            <li>{t('Personal support')}</li>
            <li>{t('Custom data integrations')}</li>
          </ul>
        </section>
      </div>
    {/if}
    <p class="contact">{t('Questions?')} <a href="/book-demo">{t('Book a demo with our team.')}</a></p>
  </main>
</div>

<style>
  .wrap {
    width: min(76rem, 100% - 2 * clamp(16px, 4vw, 56px));
    margin: 0 auto;
    padding: clamp(40px, 6vw, 72px) 0 64px;
  }
  .ph {
    margin-bottom: 32px;
  }
  .ph h1 {
    font-size: var(--p-schrift-32);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
    text-wrap: balance;
  }
  .ph p {
    max-width: 34em;
    margin-top: 10px;
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-text);
    color: var(--tinte-2);
  }
  .sk {
    height: 30rem;
    border-radius: var(--r-fenster);
  }

  /* Tafel nach plotra.ai/preise (.s-tf): eine Fläche, Spalten durch Haarlinien getrennt.
     Alle Spalten teilen dieselben fünf Zeilen (Subgrid), damit Preise, Knöpfe und Listen auf einer Achse stehen. */
  .tafel {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    grid-template-rows: repeat(4, auto) 1fr;
    border: 1px solid var(--linie);
    border-radius: var(--r-fenster);
    background: var(--white);
  }
  .spalte {
    position: relative;
    display: grid;
    grid-row: span 5;
    grid-template-rows: subgrid;
    gap: 12px;
    align-items: center;
    padding: 24px 24px 20px;
  }
  .spalte + .spalte {
    border-left: 1px solid var(--linie-2);
  }
  /* empfohlene Spalte: Auswahlrahmen (Kante 2 px violett, Fliederhauch innen, vier Ringgriffe) */
  .spalte--wahl {
    z-index: 1;
    background: var(--v-50);
    outline: 1px solid var(--zustand);
    outline-offset: -1px;
  }
  .griff {
    position: absolute;
    z-index: 2;
    width: 10px;
    height: 10px;
    border: 1px solid var(--zustand);
    border-radius: 50%;
    background: var(--white);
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
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.02em;
    color: var(--tinte);
  }
  /* Tarifmarke wie .s-tf-marke: Flieder hell, violetter Text, 12 px 600, Radius 4 */
  .marke {
    padding: 2px 8px;
    border-radius: var(--r-marke);
    background: var(--v-100);
    color: var(--v-500);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: 0;
    line-height: var(--p-zeile-ui);
  }
  .satz {
    align-self: start;
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }

  /* Preis wie auf der Website in Geist 44 px mit Tabellenziffern */
  .preis {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-height: 52px;
    color: var(--tinte);
  }
  .preis strong {
    font-size: var(--p-schrift-40);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.04em;
    font-variant-numeric: tabular-nums;
  }
  .preis small {
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-eng);
    color: var(--tinte-2);
  }
  .preis--text {
    align-items: center;
  }
  .preis--text strong {
    font-size: var(--p-schrift-28);
    letter-spacing: -0.03em;
  }
  /* Aktiver Tarif bzw. laufende Testphase: Text statt deaktiviertem Knopf */
  .current {
    display: flex;
    align-items: center;
    min-height: 44px;
    margin: 0;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }

  /* Eckdaten als Zeilen zwischen Haarlinien wie .s-tf-eckdaten; nicht Enthaltenes gedämpft */
  .fuss {
    align-self: start;
  }
  .eckdaten {
    align-self: start;
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
    color: var(--tinte);
  }
  .eckdaten li {
    padding: 8px 0;
    border-top: 1px solid var(--linie-2);
  }
  .spalte--wahl .eckdaten li {
    border-top-color: var(--v-100);
  }
  .eckdaten li.no {
    color: var(--ui-text-3);
  }
  .eckdaten b {
    font-weight: var(--p-gewicht-betont);
  }
  .eckdaten .wert {
    font-size: var(--p-schrift-13);
  }
  .fine {
    margin: 10px 0 0;
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }

  .contact {
    margin-top: 24px;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
  /* Textlink: Violett 600, Unterstreichung erst bei Hover */
  .contact a {
    font-weight: var(--p-gewicht-betont);
    color: var(--v-500);
    text-decoration: none;
    text-underline-offset: 3px;
  }
  @media (hover: hover) and (pointer: fine) {
  .contact a:hover {
    text-decoration: underline;
  }
}

  /* zwei Spalten: je zwei Tarife teilen fünf Zeilen */
  @media (max-width: 1100px) {
    .tafel {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-rows: repeat(2, repeat(4, auto) 1fr);
    }
    .spalte:nth-child(odd) {
      border-left: 0;
    }
    .spalte:nth-child(n + 3) {
      border-top: 1px solid var(--linie-2);
    }
    .spalte--wahl {
      border-radius: 0 0 0 var(--r-fenster);
    }
  }
  @media (max-width: 640px) {
    .tafel {
      grid-template-columns: 1fr;
      grid-template-rows: none;
    }
    .spalte {
      grid-row: auto;
      grid-template-rows: none;
    }
    .spalte + .spalte {
      border-left: 0;
      border-top: 1px solid var(--linie-2);
    }
    .spalte--wahl {
      border-radius: 0;
    }
  }
</style>
