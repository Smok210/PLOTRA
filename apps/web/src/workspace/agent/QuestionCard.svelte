<script lang="ts">
  // Rückfragen des Assistenten als Auswahlkarten (ask_user, Dok. 88): je Frage 2–5 erklärte Optionen, die empfohlene zuerst;
  // „Andere Antwort“ als Freitext. Senden schickt alle Antworten auf einmal.
  import Button from '../../components/ui/Button.svelte';
  import type { Answers, Question } from './types';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    intro?: string;
    questions: Question[];
    status: 'pending' | 'answered' | 'skipped';
    answers?: Answers;
    disabled?: boolean;
    onSubmit: (answers: Answers, summary: string) => void;
  }
  let { intro, questions, status, answers, disabled = false, onSubmit }: Props = $props();

  const OTHER = '__other__';
  let picked = $state<Record<string, string[]>>({});
  let other = $state<Record<string, string>>({});

  // empfohlene Option vorauswählen
  $effect.pre(() => {
    for (const q of questions) if (picked[q.id] === undefined && q.recommended !== undefined && q.options[q.recommended]) picked[q.id] = [q.options[q.recommended].label];
  });

  function toggle(q: Question, label: string) {
    const cur = picked[q.id] ?? [];
    if (q.multiSelect) picked[q.id] = cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label];
    else picked[q.id] = [label];
  }
  const valueOf = (q: Question): string | string[] | null => {
    const sel = (picked[q.id] ?? []).map((l) => (l === OTHER ? (other[q.id] ?? '').trim() : l)).filter(Boolean);
    if (!sel.length) return null;
    return q.multiSelect ? sel : sel[0];
  };
  const complete = $derived(questions.every((q) => valueOf(q) !== null));

  function submit() {
    if (!complete) return;
    const a: Answers = {};
    const lines: string[] = [];
    for (const q of questions) {
      const v = valueOf(q)!;
      a[q.id] = v;
      lines.push(`${q.header ?? q.question}: ${Array.isArray(v) ? v.join(', ') : v}`);
    }
    onSubmit(a, lines.join('\n'));
  }
  const shown = (q: Question) => {
    const v = answers?.[q.id];
    return v === undefined ? '–' : Array.isArray(v) ? v.join(', ') : v;
  };
</script>

<section class="qcard" class:done={status !== 'pending'} aria-label={t('Questions from the assistant')}>
  {#if intro}<p class="intro">{intro}</p>{/if}
  {#if status === 'pending'}
    {#each questions as q, qi (q.id)}
      <fieldset class="q">
        <legend>
          {#if q.header}<span class="chip">{q.header}</span>{/if}
          <span class="qtext">{q.question}</span>
        </legend>
        <div class="opts" role={q.multiSelect ? 'group' : 'radiogroup'}>
          {#each q.options as o, oi (oi)}
            {@const on = (picked[q.id] ?? []).includes(o.label)}
            <button type="button" class="opt" class:on role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={on} {disabled} onclick={() => toggle(q, o.label)}>
              <span class="mark" class:square={q.multiSelect}></span>
              <span class="otext">
                <span class="olabel">{o.label}{#if q.recommended === oi}<span class="rec">{t('Recommended')}</span>{/if}</span>
                {#if o.description}<span class="odesc">{o.description}</span>{/if}
              </span>
            </button>
          {/each}
          <div class="opt other" class:on={(picked[q.id] ?? []).includes(OTHER)}>
            <button type="button" class="mark-btn" role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={(picked[q.id] ?? []).includes(OTHER)} aria-label={t('Other answer')} {disabled} onclick={() => toggle(q, OTHER)}><span class="mark" class:square={q.multiSelect}></span></button>
            <input
              type="text"
              placeholder={t('Other answer…')}
              aria-label={t('Other answer for question {n}', { n: qi + 1 })}
              maxlength="300"
              {disabled}
              bind:value={other[q.id]}
              onfocus={() => {
                if (!(picked[q.id] ?? []).includes(OTHER)) toggle(q, OTHER);
              }}
              onkeydown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  submit();
                }
              }}
            />
          </div>
        </div>
      </fieldset>
    {/each}
    <div class="actions">
      <span class="muted">{complete ? t('All questions answered') : t('{n} of {m} answered', { n: questions.filter((q) => valueOf(q) !== null).length, m: questions.length })}</span>
      <Button size="small" variant="primary" icon="send" disabled={!complete || disabled} onclick={submit}>{t('Send answers')}</Button>
    </div>
  {:else}
    <dl class="summary">
      {#each questions as q (q.id)}
        <dt>{q.header ?? q.question}</dt>
        <dd>{status === 'answered' ? shown(q) : t('not answered')}</dd>
      {/each}
    </dl>
  {/if}
</section>

<style>
  .qcard {
    background: var(--white);
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    padding: 12px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    font-size: var(--fs-ui);
  }
  .intro {
    margin: 0;
    color: var(--tinte);
  }
  .q {
    border: 0;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }
  legend {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: baseline;
    padding: 0;
    margin-bottom: 8px;
  }
  .chip {
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    background: var(--segment);
    border-radius: var(--r-marke);
    padding: 1px 6px;
  }
  .qtext {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .opts {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .opt {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    text-align: left;
    width: 100%;
    padding: 8px 8px;
    border: 1px solid var(--linie-2, var(--linie));
    border-radius: var(--r-knopf-s);
    background: var(--white);
    color: var(--tinte);
    transition: background-color var(--p-dauer-druck) var(--p-kurve-aus), border-color var(--p-dauer-druck) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  button.opt:not(.on):hover,
.opt.other:hover {
    background: var(--salbei-2);
  }
}
  .opt.on {
    background: var(--white);
    box-shadow: var(--wahl-kante);
  }
  .opt:focus-visible,
  .mark-btn:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 1px;
  }
  .mark {
    flex-shrink: 0;
    width: 14px;
    height: 14px;
    margin-top: 2px;
    border: 1.5px solid var(--tinte-2);
    border-radius: 50%;
    display: inline-block;
    position: relative;
  }
  .mark.square {
    border-radius: var(--p-radius-bedien);
  }
  .on .mark {
    border-color: var(--zustand);
  }
  .on .mark::after {
    content: '';
    position: absolute;
    inset: 2px;
    border-radius: inherit;
    background: var(--zustand);
  }
  .otext {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .olabel {
    font-weight: var(--p-gewicht-betont);
    display: inline-flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .rec {
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    color: var(--white);
    background: var(--v-300);
    border-radius: var(--r-marke);
    padding: 0 4px;
  }
  .odesc {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
  }
  .opt.other {
    align-items: center;
    padding: 4px 8px;
  }
  .mark-btn {
    display: inline-flex;
    padding: 2px 0;
  }
  .opt.other input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    padding: 4px 0;
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
  .opt.other input:focus {
    outline: none;
  }
  .actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .muted {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .summary {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 12px;
    margin: 0;
    font-size: var(--ui-fs-1);
  }
  .summary dt {
    color: var(--tinte-2);
  }
  .summary dd {
    margin: 0;
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
</style>
