/** JSON export (module-contracts §4.11): canonical (stableStringify) with schema version; `meta.dataSources` if passed (AP-12). */
import { MODEL_SCHEMA_VERSION, type ExportArtifact, type Variant } from '@/model';
import { stableStringify } from '@/core';
import { exportFilename, type ExportContext } from './filename';

export function toJson(v: Variant, ctx: ExportContext = {}): ExportArtifact {
  const doc: Record<string, unknown> = { schemaVersion: MODEL_SCHEMA_VERSION, variant: v };
  if (ctx.dataSources?.length) doc.meta = { dataSources: ctx.dataSources };
  const data = stableStringify(doc);
  return { filename: exportFilename(v, 'json', ctx.isoDate ?? '', ctx.state), mime: 'application/json', data };
}
