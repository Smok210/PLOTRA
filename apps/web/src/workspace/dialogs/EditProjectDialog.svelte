<script lang="ts">
  import { useQueryClient } from '@tanstack/svelte-query';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import { projectApi } from '../../lib/api/endpoints';
  import { qk } from '../../lib/query';
  import { notify } from '../../lib/stores/ui';
  import { isSanitizedName } from '../../lib/util/math';
  import { getWorkspace } from '../../lib/workspace/context';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  let { open = $bindable() }: { open: boolean } = $props();
  const ws = getWorkspace();
  const client = useQueryClient();
  let name = $state('');
  let city = $state('');
  let district = $state('');
  let description = $state('');
  let errors = $state<Record<string, string>>({});
  let saving = $state(false);

  $effect(() => {
    if (open && ws.project) {
      name = ws.project.name ?? '';
      city = ws.project.city ?? '';
      district = ws.project.district ?? '';
      description = ws.project.description ?? '';
      errors = {};
    }
  });

  async function save(e: Event) {
    e.preventDefault();
    const err: Record<string, string> = {};
    const msg = t('Names can be 1 to 100 characters without special characters.');
    if (!isSanitizedName(name)) err.name = msg;
    if (city && !isSanitizedName(city)) err.city = msg;
    if (district && !isSanitizedName(district)) err.district = msg;
    if (description.length > 5000) err.description = t('Description can be at most 5000 characters.');
    errors = err;
    if (Object.keys(err).length) return;
    saving = true;
    try {
      const updates = { name: name.trim(), city: city.trim(), district: district.trim(), description };
      await projectApi.update(ws.projectId, updates);
      if (ws.project) ws.project = { ...ws.project, ...updates };
      await client.invalidateQueries({ queryKey: qk.projects });
      notify.success(t('Project updated'));
      open = false;
    } catch (e2) {
      notify.error(tServer((e2 as Error).message));
    } finally {
      saving = false;
    }
  }
</script>

<Modal bind:open title={t('Edit project')} width="30rem">
  <form class="edit-popup" onsubmit={save} novalidate>
    <TextInput label={t('Project name')} bind:value={name} error={errors.name} />
    <div class="two">
      <TextInput label={t('City')} bind:value={city} error={errors.city} />
      <TextInput label={t('District')} bind:value={district} error={errors.district} />
    </div>
    <div class="description-field">
      <label class="label" for="proj-desc">{t('Description')}</label>
      <textarea id="proj-desc" class="control" rows="5" maxlength="5000" bind:value={description}></textarea>
      <span class="count muted">{description.length}/5000</span>
      {#if errors.description}<span class="field-error">{errors.description}</span>{/if}
    </div>
    <div class="actions">
      <Button onclick={() => (open = false)}>{t('Cancel')}</Button>
      <Button type="submit" variant="primary" loading={saving}>{t('Save')}</Button>
    </div>
  </form>
</Modal>

<style>
  .edit-popup {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  textarea {
    resize: vertical;
  }
  .count {
    font: var(--p-gewicht-normal) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
    text-align: right;
    display: block;
    margin-top: 4px;
  }
  /* Fuß wie im Dialog: Haarlinie oben, rechts der eine Hauptknopf */
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 10px;
    padding-top: 16px;
    border-top: 1px solid var(--linie-2);
  }
  @media (max-width: 480px) {
    .two {
      grid-template-columns: 1fr;
    }
  }
</style>
