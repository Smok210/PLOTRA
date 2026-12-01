<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import type { HTMLInputAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';

  interface Props extends Omit<HTMLInputAttributes, 'value' | 'class'> {
    value: string;
    label?: string;
    error?: string | null;
    hint?: string;
    passwordToggle?: boolean;
    class?: string;
    inputEl?: HTMLInputElement;
  }
  let {
    value = $bindable(),
    label,
    error = null,
    hint,
    passwordToggle = false,
    type = 'text',
    id = `in-${Math.random().toString(36).slice(2, 8)}`,
    class: cls = '',
    inputEl = $bindable(),
    ...rest
  }: Props = $props();
  let reveal = $state(false);
  const errId = `${id}-err`;
</script>

<div class="field {cls}">
  {#if label}<label class="label" for={id}>{label}</label>{/if}
  <div class="wrap" class:has-toggle={passwordToggle}>
    <input
      {id}
      class="control"
      class:error={!!error}
      type={passwordToggle ? (reveal ? 'text' : 'password') : type}
      bind:value
      bind:this={inputEl}
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? errId : undefined}
      {...rest}
    />
    {#if passwordToggle}
      <button type="button" class="password-toggle" aria-label={reveal ? t('Hide password') : t('Show password')} onclick={() => (reveal = !reveal)}>
        <Icon name={reveal ? 'eye-off' : 'eye'} size={16} />
      </button>
    {/if}
  </div>
  {#if error}
    <div class="field-error" id={errId} role="alert">{error}</div>
  {:else if hint}
    <div class="hint">{hint}</div>
  {/if}
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .wrap {
    position: relative;
  }
  .has-toggle .control {
    padding-right: 40px;
  }
  .password-toggle {
    position: absolute;
    right: 8px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--tinte-2);
    padding: 4px;
    border-radius: var(--r-knopf-s);
    display: flex;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .password-toggle:hover {
    background: var(--hover);
    color: var(--tinte);
  }
}
  .hint {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    margin-top: 0.25rem;
  }
</style>
