<script lang="ts">
  // "Upload" dialog in a modal with the page selector: drop zone → upload → (PDF: choose page) → name → Import → reference + overlay placed at the
  // view centre at A3 / 1:500 and selected.
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { miscApi } from '../../lib/api/endpoints';
  import { notify } from '../../lib/stores/ui';
  import { t } from '../../lib/i18n/index.svelte';
  import { DEFAULT_PAPER, PAPER_FORMATS, createImageOverlay, paperSizeMeters } from '../../lib/scene/layers/imageOverlays';

  const ws = getWorkspace();
  let input: HTMLInputElement | undefined = $state();
  let uploaded = $state<{ fileId: string; originalFileName: string; type: 'image' | 'pdf'; urls: string[] } | null>(null);
  let page = $state(0);
  let pageChosen = $state(false);
  let name = $state('');
  let baseName = $state('');
  let fileName = $state('');
  let dragging = $state(false);
  let uploading = $state(false);
  let importing = $state(false);
  let failed = $state(false);

  const pageCount = $derived(uploaded?.urls.length ?? 0);
  const choosing = $derived(pageCount > 1 && !pageChosen);
  const previewUrl = $derived(uploaded?.urls[page]);
  // drop-zone sentence with the “browse” link as {browse} placeholder
  const dropText = $derived(t('Drag and drop your file here, or {browse}').split('{browse}'));
  const paper = PAPER_FORMATS.find((p) => p.id === DEFAULT_PAPER) ?? PAPER_FORMATS[3];

  async function handle(file?: File | null) {
    if (!file) return;
    if (!/^image\/(png|jpeg)$|^application\/pdf$/.test(file.type)) {
      notify.error(t('Invalid file type. Please upload a PNG, JPEG, or PDF file.'));
      return;
    }
    try {
      uploading = true;
      failed = false;
      fileName = file.name;
      const res = (await miscApi.upload(file, ws.projectId)) as any;
      baseName = file.name.split('.').slice(0, -1).join('.') || file.name;
      name = baseName;
      uploaded = res;
      page = 0;
      pageChosen = res.urls.length === 1;
    } catch (e) {
      console.error('Failed to upload file:', e);
      failed = true;
    } finally {
      uploading = false;
    }
  }

  function reset() {
    uploaded = null;
    fileName = '';
    baseName = '';
    name = '';
    page = 0;
    pageChosen = false;
    failed = false;
  }

  function close() {
    ws.uploadOpen = false;
    reset();
  }

  async function importRef() {
    if (!uploaded?.urls[page] || !uploaded.fileId) return;
    importing = true;
    try {
      const ref = (await miscApi.createReference({
        projectId: ws.projectId,
        fileId: uploaded.fileId,
        originalFileName: uploaded.originalFileName,
        name: name.trim() || baseName,
        type: uploaded.type,
        pageNumber: page + 1
      })) as any;
      const center = ws.view?.getTargetLocal() ?? { x: 0, y: 0 };
      try {
        const obj = await createImageOverlay(ref, center, paperSizeMeters(paper));
        ws.add([obj]);
        ws.selectedId = obj.id;
        ws.setTool('select');
        // placement persisted right away (updateImageOverlay(id, {coordinates}))
        ws.referenceSync?.placed(obj);
      } catch {
        notify.error(t('Failed to load image from URL'));
      }
      close();
    } catch (e) {
      console.error('Failed to make API call:', e);
      notify.error(t('Something went wrong. Please try again.'));
    } finally {
      importing = false;
    }
  }
</script>

<Modal open={ws.uploadOpen} title={t('Upload')} width="40rem" padded={false} onclose={close}>
  {#snippet header()}
    <div class="head"><h5>{t('Upload')}</h5></div>
  {/snippet}
  <div class="body">
    <div class="upload-form">
      <input bind:this={input} type="file" accept="image/png, image/jpeg, application/pdf" style="display:none" onchange={(e) => handle((e.currentTarget as HTMLInputElement).files?.[0])} />
      {#if !uploaded}
        <div
          class="drop-zone"
          class:dragging
          class:loading={uploading}
          role="button"
          tabindex="0"
          ondragover={(e) => {
            e.preventDefault();
            dragging = true;
          }}
          ondragleave={(e) => {
            e.preventDefault();
            dragging = false;
          }}
          ondrop={(e) => {
            e.preventDefault();
            dragging = false;
            void handle(e.dataTransfer?.files?.[0]);
          }}
          onclick={() => !uploading && input?.click()}
          onkeydown={(e) => e.key === 'Enter' && input?.click()}
        >
          {#if uploading}
            <div class="drop-zone-content">
              <div class="spinning-dots"><div class="dot"></div><div class="dot"></div><div class="dot"></div></div>
              <p>{t('Uploading {file}...', { file: fileName })}</p>
            </div>
          {:else}
            <div class="drop-zone-content">
              <Icon name="upload" size={28} strokeWidth={1.5} />
              <p>{dropText[0]}<span class="browse-link">{t('browse')}</span>{dropText[1] ?? ''}</p>
              <small>{t('Supported formats: PNG, JPEG, PDF')}</small>
            </div>
          {/if}
        </div>
        {#if failed}<p class="upload-error">{t('Upload failed. Please try again.')}</p>{/if}
      {:else}
        <div class="file-card">
          {#if choosing}
            <div class="image-selector">
              <p class="selector-label">{t('Select page')}</p>
              <div class="image-grid">
                {#each uploaded.urls as u, i (u)}
                  <button
                    type="button"
                    class="image-item"
                    class:selected={i === page}
                    onclick={() => {
                      page = i;
                      pageChosen = true;
                    }}
                  >
                    <span class="thumbnail"><img src={u} alt={t('Page {n}', { n: i + 1 })} /></span>
                    <span class="page-number">{i + 1}</span>
                  </button>
                {/each}
              </div>
            </div>
          {:else}
            <div class="preview">
              <img src={previewUrl} alt={t('Preview')} />
              {#if pageCount > 1}
                <button type="button" class="page-badge" onclick={() => (pageChosen = false)}>{t('Page {n} of {total} — change', { n: page + 1, total: pageCount })}</button>
              {/if}
            </div>
          {/if}
          <div class="file-row">
            <div class="file-icon"><Icon name="file" size={16} strokeWidth={1.5} /></div>
            <span class="file-name">{fileName}</span>
            <button type="button" class="remove-file" aria-label={t('Remove file')} onclick={reset}><Icon name="x" size={14} strokeWidth={2} /></button>
          </div>
        </div>
        {#if !choosing}
          <TextInput label={t('Name')} bind:value={name} placeholder={baseName} />
        {/if}
      {/if}
    </div>
  </div>
  {#snippet footer()}
    <div class="foot">
      <Button variant="primary" loading={importing} disabled={!uploaded || choosing} onclick={importRef}>{t('Import')}</Button>
    </div>
  {/snippet}
</Modal>

<style>
  .head {
    padding: 1.5rem 2rem 1.25rem;
    border-bottom: 1px solid var(--grey-100);
  }
  .head h5 {
    margin: 0;
    font-size: var(--fs-lg);
    font-weight: var(--fw-semi);
    letter-spacing: var(--ls-tight);
  }
  .body {
    display: flex;
    flex-direction: column;
    align-items: center;
    min-height: 0;
    padding: 1.5rem 2rem 0.5rem;
    overflow-y: auto;
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    width: 100%;
  }
  .upload-form {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    width: 100%;
    max-width: 36rem;
  }
  .drop-zone {
    height: 200px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 2px dashed var(--grey-300);
    border-radius: var(--radius-lg);
    background-color: var(--off-white);
    cursor: pointer;
    transition: all var(--motion-fast) ease;
  }
  .drop-zone:hover {
    border-color: var(--green-300);
    background-color: var(--light-grey);
  }
  .drop-zone.dragging {
    border-color: var(--green-500);
    background-color: var(--green-50);
  }
  .drop-zone.loading {
    cursor: not-allowed;
    opacity: 0.7;
  }
  .drop-zone-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.75rem;
    color: var(--grey-400);
    text-align: center;
    padding: 1.5rem;
  }
  .drop-zone-content p {
    font-size: var(--fs-base);
    margin: 0;
    color: var(--dark-grey);
  }
  .browse-link {
    color: var(--green-500);
    font-weight: var(--fw-medium);
    text-decoration: underline;
  }
  .drop-zone-content small {
    font-size: var(--fs-sm);
    color: var(--grey-400);
  }
  .file-card {
    border: 1px solid var(--grey-300);
    border-radius: var(--radius-lg);
    overflow: hidden;
    background-color: var(--white);
  }
  .preview {
    position: relative;
    height: 200px;
    background-color: var(--off-white);
    border-bottom: 1px solid var(--grey-300);
  }
  .preview img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .page-badge {
    position: absolute;
    right: 0.5rem;
    bottom: 0.5rem;
    padding: 0.25rem 0.6rem;
    border: none;
    border-radius: var(--radius-pill);
    background-color: #0009;
    color: var(--white);
    font-size: var(--fs-xs);
    font-weight: var(--fw-medium);
    cursor: pointer;
  }
  .page-badge:hover {
    background-color: #000c;
  }
  .file-row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.75rem 1rem;
    background-color: var(--white);
  }
  .file-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    background-color: var(--green-50);
    border-radius: var(--radius-xs);
    color: var(--green-500);
    flex-shrink: 0;
  }
  .file-name {
    font-size: var(--fs-sm);
    color: var(--dark-grey);
    font-weight: var(--fw-medium);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
  }
  .remove-file {
    background: none;
    border: none;
    color: var(--grey-400);
    cursor: pointer;
    padding: 0.25rem;
    border-radius: var(--radius-xs);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .remove-file:hover {
    color: var(--dark-grey);
    background-color: var(--grey-200);
  }
  .upload-error {
    color: var(--error-color);
    font-size: var(--fs-sm);
    text-align: center;
    margin: 0;
  }
  .spinning-dots {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    justify-content: center;
    height: 2rem;
  }
  .dot {
    width: 0.5rem;
    height: 0.5rem;
    background-color: var(--dark-grey);
    border-radius: 50%;
    animation: dotPulse 1.5s ease-in-out infinite;
  }
  .dot:nth-child(2) {
    animation-delay: 0.2s;
  }
  .dot:nth-child(3) {
    animation-delay: 0.4s;
  }
  @keyframes dotPulse {
    0%,
    100% {
      opacity: 0.3;
      transform: scale(0.8);
    }
    50% {
      opacity: 1;
      transform: scale(1);
    }
  }
  .image-selector {
    padding: 0.75rem;
    border-bottom: 1px solid var(--grey-300);
    background-color: var(--off-white);
  }
  .selector-label {
    margin: 0 0 0.5rem 0.25rem;
    font-size: var(--fs-xs);
    font-weight: var(--fw-medium);
    color: var(--grey-500);
  }
  .image-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(118px, 1fr));
    gap: 0.6rem;
    max-height: 340px;
    overflow-y: auto;
  }
  .image-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
    padding: 0;
    border: none;
    background: none;
    cursor: pointer;
  }
  .thumbnail {
    display: block;
    width: 100%;
    aspect-ratio: 1/1.3;
    border: 1px solid var(--grey-300);
    border-radius: var(--radius-sm);
    background-color: var(--white);
    overflow: hidden;
    transition: all var(--motion-fast) ease;
  }
  .thumbnail img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .page-number {
    font-size: var(--fs-xs);
    color: var(--grey-500);
  }
  .image-item:hover .thumbnail {
    border-color: var(--green-300);
    box-shadow: var(--shadow-xs);
  }
  .image-item.selected .thumbnail {
    border-color: var(--green-500);
    box-shadow: 0 0 0 2px var(--green-200);
  }
  .image-item.selected .page-number {
    color: var(--green-600);
    font-weight: var(--fw-medium);
  }
</style>
