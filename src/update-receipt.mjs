import { randomUUID } from 'node:crypto';

export function recordUpdateReceipt(entry, update, revision) {
  const { scope, provenance, previousRevision, change, version } = update;
  const receipt = {
    id: randomUUID().replaceAll('-', ''),
    operation: version ? 'version-apply' : 'update-apply',
    skillId: entry.id,
    source: entry.source_path,
    scope,
    provenance,
    previousRevision,
    revision,
    change: version ? change : { path: change.path, line: change.line },
    at: entry.updated_at,
  };
  entry.update_receipts = [...(entry.update_receipts ?? []), receipt];
  return receipt;
}
