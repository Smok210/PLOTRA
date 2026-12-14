<script lang="ts">
  // "Upload" dialog in a modal with the page selector: drop zone → upload → (PDF: choose page) → name → Import → reference + overlay placed at the
  // view centre at A3 / 1:500 and selected.
  // Zeichnungen (DXF, KML, KMZ) werden nicht hochgeladen, sondern im Browser gelesen und als Objekt „cadOverlay“ gespeichert:
  // KML/KMZ und DXF in UTM-Koordinaten verortet, sonst in der Bildmitte und gleich am Bestand eingepasst.
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { miscApi } from '../../lib/api/endpoints';
  import { notify } from '../../lib/stores/ui';
  import { t } from '../../lib/i18n/index.svelte';
  import { planFitter } from '../../lib/workspace/planFit.svelte';
  import { DEFAULT_PAPER, PAPER_FORMATS, createImageOverlay, paperSizeMeters } from '../../lib/scene/layers/imageOverlays';
  import { isCadFile, readCadFile } from '../../lib/cad';
  import { placeDrawing } from '../../lib/cad/cadOverlay';
  import type { CadDrawing } from '../../lib/cad/drawing';
  import { georefPlacement, guessObjUnit, loadModel, modelFootprint, modelFormatOf, type LoadedModel, type ModelOverlayObject, type ModelUnit, type ModelUp } from '../../lib/scene/modelImport';
  import { uid, formatNumber } from '../../lib/util/math';
  import { programImport } from '../../lib/program/importState.svelte';
  import { isTableFile } from '../../lib/program/readTable';
  import { programFromSheets } from '../../lib/program/importProgram';

  const ws = getWorkspace();
  let input: HTMLInputElement | undefined = $state();
  let uploaded = $state<{ fileId: string; originalFileName: string; type: 'image' | 'pdf'; urls: string[]; program?: { table: string[][] | null; aiCredits: number | null } } | null>(null);
  // Raumprogramm in der PDF (Dok. 121 §8.1): Textlesung vom Server, sonst KI-Lesung auf Wunsch
  const pdfProgram = $derived(uploaded?.program?.table ? programFromSheets([{ name: 'PDF', rows: uploaded.program.table }], uploaded.originalFileName) : null);
  let aiReading = $state(false);
  function usePdfProgram() {
    if (!pdfProgram || !uploaded) return;
    programImport.offerParsed(pdfProgram, uploaded.originalFileName);
    close();
  }
  async function readPdfWithAi() {
    if (!uploaded) return;
    aiReading = true;
    try {
      const res = await miscApi.programReadPdf(ws.projectId, uploaded.fileId);
      const imp = programFromSheets([{ name: 'PDF', rows: res.rows }], uploaded.originalFileName);
      if (!imp) {
        notify.error(t('No room table recognised in {f}.', { f: uploaded.originalFileName }));
        return;
      }
      notify.success(t('Read with AI · {n} {n:credit|credits}', { n: res.credits }));
      programImport.offerParsed(imp, uploaded.originalFileName);
      close();
    } catch (e) {
      console.error('Failed to read PDF with AI:', e);
      notify.error(t('The PDF could not be read with AI.'));
    } finally {
      aiReading = false;
    }
  }
  let page = $state(0);
  let pageChosen = $state(false);
  let name = $state('');
  let baseName = $state('');
  let fileName = $state('');
  let dragging = $state(false);
  let uploading = $state(false);
  let importing = $state(false);
  let failed = $state(false);
  /** gelesene Zeichnung (DXF/KML/KMZ), bleibt im Browser */
  let drawing = $state.raw<CadDrawing | null>(null);
  /** 3D-Modell (IFC, OBJ; Nutzer 01.12.2026): hochgeladen und im Browser geladen, um die Größe zu kennen */
  let model = $state.raw<{ url: string; format: 'ifc' | 'obj'; fileName: string; unit: ModelUnit; up: ModelUp; loaded: LoadedModel } | null>(null);

  const pageCount = $derived(uploaded?.urls.length ?? 0);
  const choosing = $derived(pageCount > 1 && !pageChosen);
  const previewUrl = $derived(uploaded?.urls[page]);
  // drop-zone sentence with the “browse” link as {browse} placeholder
  const dropText = $derived(t('Drag and drop your file here, or {browse}').split('{browse}'));
  const paper = PAPER_FORMATS.find((p) => p.id === DEFAULT_PAPER) ?? PAPER_FORMATS[3];

  // auf die Arbeitsfläche abgelegte Datei übernehmen (Workspace öffnet den Dialog)
  $effect(() => {
    const f = programImport.dropped;
    if (!f || !ws.uploadOpen) return;
    programImport.dropped = null;
    void handle(f);
  });

  async function handle(file?: File | null) {
    if (!file) return;
    // Raumprogramm (Dok. 121 §8.1): Tabellen liest der Browser; erkannt → „Als Raumprogramm verwenden?“
    if (isTableFile(file.name)) {
      uploading = true;
      fileName = file.name;
      const ok = await programImport.offer(file);
      uploading = false;
      fileName = '';
      if (ok) close();
      else notify.error(t('No room table recognised in {f}.', { f: file.name }));
      return;
    }
    if (isCadFile(file.name)) {
      void readDrawing(file);
      return;
    }
    if (modelFormatOf(file.name)) {
      void readModel(file);
      return;
    }
    if (!/^image\/(png|jpeg)$|^application\/pdf$/.test(file.type)) {
      notify.error(t('Invalid file type. Please upload a PNG, JPEG, PDF, DXF, KML, KMZ, IFC or OBJ file.'));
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

  async function readDrawing(file: File) {
    try {
      uploading = true;
      failed = false;
      fileName = file.name;
      const d = await readCadFile(file);
      if (!d.paths.length) throw new Error('The file contains no supported drawing objects.');
      baseName = file.name.split('.').slice(0, -1).join('.') || file.name;
      name = baseName;
      drawing = d;
    } catch (e) {
      console.error('Failed to read drawing:', e);
      notify.error(e instanceof Error ? t(e.message) : t('The file could not be read.'));
      fileName = '';
    } finally {
      uploading = false;
    }
  }

  /** 3D-Modell hochladen und im Browser laden (Größe, Einheit bei OBJ geraten) */
  async function readModel(file: File) {
    try {
      uploading = true;
      failed = false;
      fileName = file.name;
      const res = (await miscApi.upload(file, ws.projectId)) as { url: string; format?: 'ifc' | 'obj' };
      const format = res.format ?? modelFormatOf(file.name)!;
      let unit: ModelUnit = 'm';
      let up: ModelUp = 'y';
      let loaded = await loadModel({ url: res.url, format, fileName: file.name, unit, up, base: 0 });
      if (format === 'obj') {
        // Achse oben aus den waagrechten Flächen (Rhino, Vectorworks, SketchUp: Z oben), Einheit aus der Ausdehnung
        const guess = guessObjUnit(Math.max(loaded.size.x, loaded.size.y, loaded.size.z));
        if (guess !== 'm' || loaded.upGuess === 'z') {
          unit = guess;
          up = loaded.upGuess ?? 'y';
          loaded = await loadModel({ url: res.url, format, fileName: file.name, unit, up, base: 0 });
        }
      }
      if (!loaded.meshes) throw new Error('The model contains no geometry.');
      baseName = file.name.split('.').slice(0, -1).join('.') || file.name;
      name = baseName;
      model = { url: res.url, format, fileName: file.name, unit, up, loaded };
    } catch (e) {
      console.error('Failed to read model:', e);
      notify.error(e instanceof Error && e.message === 'The model contains no geometry.' ? t(e.message) : t('The file could not be read.'));
      fileName = '';
      failed = true;
    } finally {
      uploading = false;
    }
  }

  /** Lage aus der IFC-Georeferenz (null: keine; error: nicht umrechenbar; far: weiter als 30 km vom Projekt) */
  const MAX_GEO_DISTANCE = 30_000;
  const geo = $derived.by(() => {
    if (!model) return null;
    const g = georefPlacement(model.loaded, ws.referencePoint);
    if (!g) return null;
    if ('error' in g) return { state: 'crs' as const, crs: g.crs };
    if (g.distance > MAX_GEO_DISTANCE) return { state: 'far' as const, crs: g.crs, place: g };
    return { state: 'ok' as const, crs: g.crs, place: g };
  });

  /** Modell als Objekt „modelOverlay“ an seine Koordinaten (IFC-Georeferenz) oder mittig in die Ansicht setzen und auswählen */
  function importModel() {
    if (!model) return;
    const center = ws.view?.getTargetLocal() ?? { x: 0, y: 0 };
    const placed = geo?.state === 'ok' ? geo.place : null;
    const { size } = model.loaded;
    const obj: ModelOverlayObject = {
      id: uid(),
      type: 'modelOverlay',
      footprint: { type: 'polygon', polygon: modelFootprint(size.x, size.z) },
      transformation: placed ? { position: { x: placed.position.x, y: placed.position.y }, rotation: placed.rotation } : { position: { x: center.x, y: center.y }, rotation: 0 },
      properties: {
        isLocked: false,
        isVisible: true,
        name: (name.trim() || baseName).slice(0, 100),
        model: { url: model.url, format: model.format, fileName: model.fileName, unit: model.unit, up: model.up, base: Math.max(0.5, size.x), elevation: 0, georef: placed ? placed.kind : null }
      }
    };
    ws.add([obj as never]);
    ws.selectedId = obj.id;
    ws.setTool('select');
    if (ws.viewMode !== '3d') ws.viewMode = '3d';
    if (placed) {
      notify.success(t('3D model placed at its coordinates.'));
      ws.view?.focusPoint(placed.position);
    } else if (geo?.state === 'far') notify.info(t('The coordinates of the model are far away from the project. It was placed in the middle of the view.'));
    else notify.success(t('3D model placed in the middle of the view. Move, rotate or scale it at the corners.'));
    close();
  }

  function importDrawing() {
    if (!drawing) return;
    try {
      const center = ws.view?.getTargetLocal() ?? { x: 0, y: 0 };
      const pl = placeDrawing(drawing, ws.referencePoint, center, (name.trim() || baseName).slice(0, 100));
      ws.add([pl.object]);
      ws.selectedId = pl.object.id;
      ws.setTool('select');
      if (pl.object.properties.cad.truncated) notify.info(t('The drawing was simplified because it has too many points.'));
      if (pl.georef) notify.success(t('Drawing placed at its coordinates.'));
      else {
        if (pl.farAway) notify.info(t('The coordinates of the drawing are far away from the project. It was placed in the middle of the view.'));
        else if (pl.unitGuessed) notify.info(t('The drawing has no unit. Millimetres or metres were assumed – check the size.'));
        // ohne Koordinaten: am Bestand einpassen, sonst Einpassen über zwei Strecken
        void planFitter.fit(ws, pl.object.id, { quiet: true, fallback: true });
      }
      close();
    } catch (e) {
      console.error('Failed to import drawing:', e);
      notify.error(e instanceof Error ? t(e.message) : t('Something went wrong. Please try again.'));
    }
  }

  function reset() {
    drawing = null;
    model = null;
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
        // gleich am Bestand einpassen; ohne belastbare Lage kleiner Hinweis und Einpassen über zwei Strecken als Ersatz
        void planFitter.fit(ws, obj.id, { quiet: true, fallback: true });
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
      <input bind:this={input} type="file" accept="image/png, image/jpeg, application/pdf, .dxf, .dwg, .kml, .kmz, .ifc, .obj, .xlsx, .csv" style="display:none" onchange={(e) => handle((e.currentTarget as HTMLInputElement).files?.[0])} />
      {#if model}
        {@const s = model.loaded.size}
        <div class="file-card">
          <div class="drawing-info">
            <p>{t('3D model ({format}) · {w} × {d} m, {h} m high', { format: model.format.toUpperCase(), w: formatNumber(s.x, 1), d: formatNumber(s.z, 1), h: formatNumber(s.y, 1) })}</p>
            <p class="muted">
              {geo?.state === 'ok'
                ? t('Georeferenced ({crs}): placed at its coordinates.', { crs: geo.crs ?? (geo.place.kind === 'site' ? t('latitude/longitude of the site') : 'UTM') })
                : geo?.state === 'crs'
                  ? t('The coordinate system {crs} is not supported (only UTM/ETRS89). Placed in the middle of the view.', { crs: geo.crs ?? '?' })
                  : geo?.state === 'far'
                    ? t('The coordinates of the model are far away from the project. It was placed in the middle of the view.')
                    : model.format === 'ifc'
                ? t('Placed in the middle of the view. Move and rotate it to its position; the corners change the size.')
                : t('OBJ without unit: {unit} assumed. Unit and up axis can be changed in the properties.', { unit: model.unit })}
            </p>
          </div>
          <div class="file-row">
            <div class="file-icon"><Icon name="file" size={16} /></div>
            <span class="file-name">{fileName}</span>
            <button type="button" class="remove-file" aria-label={t('Remove file')} onclick={reset}><Icon name="x" size={14} /></button>
          </div>
        </div>
        <TextInput label={t('Name')} bind:value={name} placeholder={baseName} />
      {:else if drawing}
        {@const visible = drawing.layers.filter((l) => l.visible).length}
        <div class="file-card">
          <div class="drawing-info">
            <p>{t('{n} lines on {m} layers', { n: drawing.paths.length, m: drawing.layers.length })}{visible < drawing.layers.length ? ` · ${t('{n} layers switched off', { n: drawing.layers.length - visible })}` : ''}</p>
            <p class="muted">
              {drawing.crs === 'wgs84'
                ? t('Coordinates in WGS84 – the drawing is placed at its location.')
                : t('Drawings in UTM coordinates (ETRS89) are placed at their location, others in the middle of the view and fitted to the existing buildings.')}
            </p>
          </div>
          <div class="file-row">
            <div class="file-icon"><Icon name="file" size={16} /></div>
            <span class="file-name">{fileName}</span>
            <button type="button" class="remove-file" aria-label={t('Remove file')} onclick={reset}><Icon name="x" size={14} /></button>
          </div>
        </div>
        <TextInput label={t('Name')} bind:value={name} placeholder={baseName} />
      {:else if !uploaded}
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
              <Icon name="upload" size={28} />
              <p>{dropText[0]}<span class="browse-link">{t('browse')}</span>{dropText[1] ?? ''}</p>
              <small>{t('Supported formats: PNG, JPEG, PDF, DXF, KML, KMZ – 3D models: IFC, OBJ – room programmes: XLSX, CSV')}</small>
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
            <div class="file-icon"><Icon name="file" size={16} /></div>
            <span class="file-name">{fileName}</span>
            <button type="button" class="remove-file" aria-label={t('Remove file')} onclick={reset}><Icon name="x" size={14} /></button>
          </div>
        </div>
        {#if !choosing}
          <TextInput label={t('Name')} bind:value={name} placeholder={baseName} />
        {/if}
        {#if pdfProgram}
          <div class="program-hint">
            <p>{t('This PDF contains a room programme: {n} rooms in {b} areas.', { n: pdfProgram.report.rooms, b: pdfProgram.report.bereiche })}</p>
            <Button size="small" variant="secondary" onclick={usePdfProgram}>{t('Use as room programme')}</Button>
          </div>
        {:else if uploaded.type === 'pdf' && uploaded.program?.aiCredits}
          <div class="program-hint quiet">
            <p>{t('A room programme as a scan or in running text?')}</p>
            <Button size="small" variant="ghost" loading={aiReading} onclick={readPdfWithAi}>{t('Read with AI (~{n} {n:credit|credits})', { n: uploaded.program.aiCredits })}</Button>
          </div>
        {/if}
      {/if}
    </div>
  </div>
  {#snippet footer()}
    <div class="foot">
      {#if model}
        <Button variant="primary" onclick={importModel}>{t('Import')}</Button>
      {:else if drawing}
        <Button variant="primary" onclick={importDrawing}>{t('Import')}</Button>
      {:else}
        <Button variant="primary" loading={importing} disabled={!uploaded || choosing} onclick={importRef}>{t('Import')}</Button>
      {/if}
    </div>
  {/snippet}
</Modal>

<style>
  .program-hint {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border: 1px solid var(--ui-line);
    border-radius: 8px;
  }
  .program-hint p {
    margin: 0;
    font-size: var(--ui-fs-1);
  }
  .program-hint.quiet p {
    color: var(--ui-text-2);
  }
  /* Website-Sprache (18.11.2026): Titel 22/600, Ablagefläche mit gestrichelter Haarlinie auf Planweiß,
     Datei als Zeile mit Haarlinie, gewählte Seite mit violetter Kante. */
  .head {
    padding: 24px 24px 16px;
    border-bottom: 1px solid var(--linie-2);
  }
  .head h5 {
    margin: 0;
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.02em;
    line-height: var(--p-zeile-eng);
    color: var(--tinte);
  }
  .body {
    display: flex;
    flex-direction: column;
    align-items: center;
    min-height: 0;
    padding: 24px 24px 8px;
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
    gap: 24px;
    width: 100%;
    max-width: 36rem;
  }
  .drop-zone {
    height: 200px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1px dashed var(--linie-knopf);
    border-radius: var(--r-panel);
    background-color: var(--flaeche-plan);
    cursor: pointer;
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .drop-zone:hover {
    border-color: var(--tinte-2);
    background-color: var(--salbei-2);
  }
}
  .drop-zone:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .drop-zone.dragging {
    border-color: var(--zustand);
    border-style: solid;
    background-color: var(--v-50);
  }
  .drop-zone.loading {
    cursor: not-allowed;
    opacity: 0.7;
  }
  .drop-zone-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    color: var(--tinte-2);
    text-align: center;
    padding: 24px;
  }
  .drop-zone-content p {
    font-size: var(--p-schrift-13);
    margin: 0;
    color: var(--tinte);
  }
  .browse-link {
    color: var(--v-500);
    font-weight: var(--p-gewicht-betont);
  }
  @media (hover: hover) and (pointer: fine) {
  .drop-zone:hover .browse-link {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
  .drop-zone-content small {
    font-size: var(--fs-wert);
    color: var(--tinte-2);
  }
  .file-card {
    border: 1px solid var(--linie);
    border-radius: var(--r-panel);
    overflow: hidden;
    background-color: var(--white);
  }
  .preview {
    position: relative;
    height: 200px;
    background-color: var(--flaeche-plan);
    border-bottom: 1px solid var(--linie);
  }
  .preview img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .page-badge {
    position: absolute;
    right: 8px;
    bottom: 8px;
    padding: 4px 8px;
    border: none;
    border-radius: var(--r-knopf-s);
    background-color: var(--white);
    box-shadow: var(--ui-float-shadow);
    color: var(--tinte);
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    cursor: pointer;
  }
  @media (hover: hover) and (pointer: fine) {
  .page-badge:hover {
    background-color: var(--hover);
  }
}
  .drawing-info {
    padding: 12px;
    border-bottom: 1px solid var(--linie);
    background-color: var(--flaeche-plan);
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
  .drawing-info p {
    margin: 0;
  }
  .drawing-info p + p {
    margin-top: 8px;
  }
  .drawing-info .muted {
    color: var(--tinte-2);
    font-size: var(--fs-wert);
  }
  .file-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 12px;
    background-color: var(--white);
  }
  .file-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    background-color: var(--salbei);
    border-radius: var(--r-knopf-s);
    color: var(--tinte);
    flex-shrink: 0;
  }
  .file-name {
    font-size: var(--fs-ui);
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
  }
  .remove-file {
    background: none;
    border: none;
    color: var(--tinte-2);
    cursor: pointer;
    width: 24px;
    height: 24px;
    border-radius: var(--r-knopf-s);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .remove-file:hover {
    color: var(--tinte);
    background-color: var(--hover);
  }
}
  .upload-error {
    color: var(--ui-danger);
    font-size: var(--fs-ui);
    text-align: center;
    margin: 0;
  }
  .spinning-dots {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: center;
    height: 32px;
  }
  .dot {
    width: 8px;
    height: 8px;
    background-color: var(--v-300);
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
  @media (prefers-reduced-motion: reduce) {
    .dot {
      animation: none;
    }
  }
  .image-selector {
    padding: 12px;
    border-bottom: 1px solid var(--linie);
    background-color: var(--flaeche-plan);
  }
  .selector-label {
    margin: 0 0 8px 4px;
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .image-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(118px, 1fr));
    gap: 12px;
    max-height: 340px;
    overflow-y: auto;
  }
  .image-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 0;
    border: none;
    background: none;
    cursor: pointer;
  }
  .image-item:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
    border-radius: var(--r-kasten);
  }
  .thumbnail {
    display: block;
    width: 100%;
    aspect-ratio: 1/1.3;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background-color: var(--white);
    overflow: hidden;
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .thumbnail img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .page-number {
    font: var(--p-gewicht-betont) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
  }
  @media (hover: hover) and (pointer: fine) {
  .image-item:hover .thumbnail {
    border-color: var(--linie-knopf);
  }
}
  .image-item.selected .thumbnail {
    border-color: var(--zustand);
    box-shadow: 0 0 0 1px var(--zustand);
  }
  .image-item.selected .page-number {
    color: var(--v-500);
  }
</style>
