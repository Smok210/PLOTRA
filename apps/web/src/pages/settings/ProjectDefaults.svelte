<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import PreloadSetting from '../../components/settings/PreloadSetting.svelte';
  import Card from './Section.svelte';
  import Slider from '../../components/ui/Slider.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { userSettings } from '../../lib/stores/session';
  import { userApi } from '../../lib/api/endpoints';
  import { DEFAULT_GLOBAL_INPUTS, PROJECT_DEFAULT_PARAMS } from '../../lib/defaults';
  import { notify } from '../../lib/stores/ui';
  import { debounce, deepClone } from '../../lib/util/math';
  import type { GlobalInputs } from '../../lib/types';

  let values = $state<GlobalInputs>(
    deepClone({
      blockPlanConfig: { ...DEFAULT_GLOBAL_INPUTS.blockPlanConfig, ...($userSettings.projectDefaults?.blockPlanConfig ?? {}) },
      parkingConfig: { ...DEFAULT_GLOBAL_INPUTS.parkingConfig, ...($userSettings.projectDefaults?.parkingConfig ?? {}) }
    })
  );

  const save = debounce(async () => {
    try {
      const snapshot = $state.snapshot(values) as GlobalInputs;
      await userApi.updateSettings({ projectDefaults: snapshot });
      userSettings.update((s) => ({ ...s, projectDefaults: snapshot }));
      notify.success(t('Project defaults saved'));
    } catch (e) {
      notify.error((e as Error).message);
    }
  }, 600);

  /** nur die Werte dieser Karte zurücksetzen (Wandstärken und Tiefen liegen in derselben Gruppe) */
  function reset(params: { group: 'blockPlanConfig' | 'parkingConfig'; key: string }[]) {
    for (const p of params) (values as any)[p.group][p.key] = (DEFAULT_GLOBAL_INPUTS as any)[p.group][p.key];
    save();
  }
</script>

<h2 class="h">{t('Project defaults')}</h2>
<p class="sub">{t('These parameters are used for new generations and building plans in all your projects.')}</p>
<div class="groups">
  {#each PROJECT_DEFAULT_PARAMS as group (group.title)}
    {@const g = group.params[0].group}
    <Card title={t(group.title)}>
      {#snippet actions()}
        <Button size="small" icon="refresh" onclick={() => reset(group.params)}>{t('Reset')}</Button>
      {/snippet}
      <div class="params">
        {#each group.params as p (p.key)}
          <Slider
            label={t(p.label)}
            unit={p.unit}
            min={p.min}
            max={p.max}
            step={p.step}
            decimals={p.step < 1 ? (p.step < 0.1 ? 2 : 1) : 0}
            bind:value={(values as any)[p.group][p.key]}
            onchange={() => save()}
          />
        {/each}
      </div>
    </Card>
  {/each}
</div>
<PreloadSetting />

<style>
  .h {
    font-size: var(--p-schrift-32);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
  }
  .sub {
    color: var(--tinte-2);
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-text);
    margin: 10px 0 24px;
    max-width: 34em;
  }
  .groups {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 48px;
    max-width: 60rem;
  }
  .params {
    display: flex;
    flex-direction: column;
    gap: 1.1rem;
  }
  @media (max-width: 1000px) {
    .groups {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
