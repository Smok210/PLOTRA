<script lang="ts">
  // „Als Muster speichern“ (Dok. 131 Stufe 3): Wohnung der bearbeiteten Fassung → Muster des Büros. Erst prüft der Server
  // (dryRun): Skizze, Rücktest im eigenen Feld, Probefelder, Änderungen gegenüber der Ausgangsfassung. Gespeichert wird als
  // Entwurf beim Büro; ohne „nur für mein Büro“ geht das Muster in die Prüfung durch PLOTRA (Admin), erst danach gilt es für alle.
  import { t } from '../lib/i18n/index.svelte';
  import Button from '../components/ui/Button.svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Checkbox from '../components/ui/Checkbox.svelte';
  import TextInput from '../components/ui/TextInput.svelte';
  import Badge from '../components/ui/Badge.svelte';
  import Callout from '../components/ui/Callout.svelte';
  import Spinner from '../components/ui/Spinner.svelte';
  import PatternPlan from './agent/PatternPlan.svelte';
  import { unitPatternApi } from '../lib/api/endpoints';
  import { ApiError } from '../lib/api/http';
  import { toast } from '../lib/stores/ui';
  import { sketchAsPreview, trimVariantForPattern, type ChangeStrength, type PlanPatternCheck } from '../lib/workspace/patternLibrary';

  type Variant = Parameters<typeof trimVariantForPattern>[0];
  interface Props {
    open: boolean;
    /** bearbeitete Fassung des Abschnitts und Ausgangsfassung (berechneter Plan) */
    after: Variant;
    before: Variant | null;
    /** Nummer der Wohnung im Plan (units[].index) */
    unitIndex: number;
    unitLabel: string;
    projectId?: string | null;
    /** Bundesland des Projekts (Regeln des Prüfstands) */
    land?: string;
    admin?: boolean;
    onclose?: () => void;
  }
  let { open = $bindable(), after, before, unitIndex, unitLabel, projectId = null, land, admin = false, onclose }: Props = $props();

  let loading = $state(false);
  let saving = $state(false);
  let errors = $state<string[]>([]);
  let check = $state<PlanPatternCheck | null>(null);
  let label = $state('');
  let onlyOffice = $state(false);
  let general = $state(false);
  let ran = $state('');

  const body = () => ({
    plan: { after: trimVariantForPattern(after), before: before ? trimVariantForPattern(before) : null, unitIndex, ...(label.trim() ? { label_de: label.trim() } : {}), ...(land ? { state: land } : {}) },
    projectId
  });

  async function runCheck() {
    loading = true;
    errors = [];
    check = null;
    try {
      const r = await unitPatternApi.fromPlan({ ...body(), dryRun: true });
      check = r.check;
      errors = r.errors ?? [];
      if (!label.trim() && 'label_de' in r.pattern) label = r.pattern.label_de;
    } catch (e) {
      const b = e instanceof ApiError ? (e.body as { errors?: string[]; check?: PlanPatternCheck }) : {};
      errors = b.errors?.length ? b.errors : [e instanceof Error ? e.message : String(e)];
      check = b.check ?? null;
    } finally {
      loading = false;
    }
  }
  // je geöffneter Wohnung einmal prüfen
  $effect(() => {
    const key = open ? `${unitIndex}` : '';
    if (key && key !== ran) {
      ran = key;
      label = '';
      onlyOffice = false;
      general = false;
      void runCheck();
    }
    if (!open) ran = '';
  });

  async function save() {
    saving = true;
    try {
      await unitPatternApi.fromPlan({ ...body(), onlyOffice: onlyOffice && !general, general: admin && general });
      toast(
        'success',
        t('Pattern saved'),
        general ? t('It now applies to every office.') : onlyOffice ? t('Switch it on in the floor plan library to use it.') : t('PLOTRA reviews it before it applies to every office. Your office can use it right away once you switch it on.')
      );
      close();
    } catch (e) {
      const b = e instanceof ApiError ? (e.body as { errors?: string[] }) : {};
      errors = b.errors?.length ? b.errors : [e instanceof Error ? e.message : String(e)];
    } finally {
      saving = false;
    }
  }
  function close() {
    open = false;
    onclose?.();
  }

  const STRENGTH: Record<Exclude<ChangeStrength, null>, { label: string; tone: 'dark' | 'blue' | 'grey'; hint: string }> = {
    kern: { label: 'Core', tone: 'dark', hint: 'Makes the pattern: must hold wherever it is used' },
    ziel: { label: 'Goal', tone: 'blue', hint: 'Aimed for; may give way where the field is tight' },
    ausweg: { label: 'Fallback', tone: 'grey', hint: 'Allowed deviation from the standard, only when space is short' }
  };
  const preview = $derived(check?.sketchAfter ? sketchAsPreview(check.sketchAfter, check.field) : null);
  const previewBefore = $derived(check?.sketchBefore && check.changes.length ? sketchAsPreview(check.sketchBefore, check.field) : null);
  const frame = $derived(preview ? { w: preview.field.w + 2.4, h: preview.field.d + 2.4 } : undefined);
  const canSave = $derived(!!check && check.reproduced && errors.length === 0 && label.trim().length >= 10 && !loading);
  const probesOk = $derived(check ? check.probes.filter((p) => p.derived).length : 0);
</script>

<Modal bind:open title={t('Save apartment as pattern')} description={unitLabel} width="44rem" onclose={close}>
  <div class="body" data-testid="save-pattern">
    {#if loading}
      <div class="loading"><Spinner size={18} /> {t('PLOTRA reads the apartment and tries to recreate it …')}</div>
    {:else}
      {#if errors.length}
        <Callout level="error">
          <ul class="errs">{#each errors as e, i (i)}<li>{e}</li>{/each}</ul>
        </Callout>
      {/if}
      {#if preview}
        <div class="plans">
          <figure>
            <PatternPlan {preview} {frame} label={t('After')} />
            <figcaption>{previewBefore ? t('Your version') : t('Apartment')}</figcaption>
          </figure>
          {#if previewBefore}
            <figure class="before">
              <PatternPlan preview={previewBefore} {frame} label={t('Before')} />
              <figcaption>{t('Computed plan')}</figcaption>
            </figure>
          {/if}
        </div>
      {/if}
      {#if check}
        <section>
          <h4>{t('Recreated in its own field')}</h4>
          {#if check.reproduced}
            <p class="ok">{t('PLOTRA recreates the apartment from the pattern; largest deviation of a room edge {cm} cm.', { cm: Math.round((check.maxDevMm ?? 0) / 10) })}</p>
          {:else}
            <p class="bad">{t('PLOTRA cannot yet recreate this apartment from the pattern, so it cannot be saved.')}</p>
          {/if}
        </section>
        {#if check.probes.length}
          <section>
            <h4>{t('Other field sizes')} <span class="muted">{probesOk}/{check.probes.length}</span></h4>
            <ul class="list">
              {#each check.probes as p, i (i)}
                <li><span class={p.derived ? 'ok' : 'bad'}>{p.derived ? '✓' : '–'}</span> {p.label_de}{#if !p.derived && p.reason_de}<span class="muted"> · {p.reason_de}</span>{/if}</li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if check.notes_de?.length}
          <section>
            <h4>{t('Kept to the rules')}</h4>
            <ul class="list">
              {#each check.notes_de as n, i (i)}<li>{n}</li>{/each}
            </ul>
          </section>
        {/if}
        {#if check.changes.length}
          <section>
            <h4>{t('Changes compared with the computed plan')}</h4>
            <ul class="list">
              {#each check.changes as c (c.no)}
                <li>
                  <span class="no">{c.no}</span> {c.text_de}
                  {#if c.strength}<span title={t(STRENGTH[c.strength].hint)}><Badge tone={STRENGTH[c.strength].tone}>{t(STRENGTH[c.strength].label)}</Badge></span>{/if}
                </li>
              {/each}
            </ul>
          </section>
        {:else if before}
          <p class="muted">{t('No changes compared with the computed plan – the pattern records the apartment as it is.')}</p>
        {/if}
        <section class="form">
          <TextInput bind:value={label} label={t('Name of the pattern')} hint={t('At least 10 characters, e.g. "3 rooms, storeroom at the end of the hall"')} />
          <Checkbox checked={onlyOffice} disabled={general} label={t('Only for my office')} description={t('No review by PLOTRA; the pattern stays with your office.')} onchange={(v) => (onlyOffice = v)} />
          {#if admin}
            <Checkbox checked={general} label={t('Save straight to the general library')} description={t('Administrators only: applies to every office at once.')} onchange={(v) => (general = v)} />
          {/if}
        </section>
      {/if}
    {/if}
  </div>
  {#snippet footer()}
    <Button variant="ghost" onclick={close}>{t('Cancel')}</Button>
    <Button variant="primary" loading={saving} disabled={!canSave || saving} onclick={save} data-testid="save-pattern-confirm">{t('Save pattern')}</Button>
  {/snippet}
</Modal>

<style>
  .body {
    display: grid;
    gap: 14px;
  }
  .loading {
    display: flex;
    gap: 8px;
    align-items: center;
    color: var(--ui-text-2);
  }
  .plans {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    gap: 12px;
  }
  figure {
    margin: 0;
    display: grid;
    gap: 4px;
  }
  figure.before {
    opacity: 0.75;
  }
  figcaption,
  .muted {
    color: var(--ui-text-2);
    font-size: var(--ui-fs-1);
  }
  h4 {
    margin: 0 0 4px;
    font-size: var(--ui-fs-2);
  }
  section p {
    margin: 0;
  }
  .ok {
    color: var(--ui-text);
  }
  .bad {
    color: var(--ui-warn-text);
  }
  .list,
  .errs {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 4px;
  }
  .list li {
    display: flex;
    gap: 6px;
    align-items: baseline;
    flex-wrap: wrap;
  }
  .no {
    font-variant-numeric: tabular-nums;
    color: var(--ui-text-2);
    min-width: 1.2em;
  }
  .form {
    display: grid;
    gap: 10px;
  }
</style>
