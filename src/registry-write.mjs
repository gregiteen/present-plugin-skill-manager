import fs from 'node:fs';
import path from 'node:path';
import { FileLeaseStore } from '@gregiteen/ssss-cli/leases';

export async function withRegistryWrite(brainDir, registry, operation, work) {
  const index = registry.resolveRegistryPath(brainDir);
  const parent = path.dirname(index);
  fs.mkdirSync(parent, { recursive: true });
  const physicalIndex = fs.existsSync(index)
    ? fs.realpathSync.native(index) : path.join(fs.realpathSync.native(parent), path.basename(index));
  const leases = new FileLeaseStore(path.join(path.dirname(physicalIndex), '.skill-manager-leases'));
  const lease = await leases.acquire({ workspace_id: 'local', target: physicalIndex, principal_id: 'skill-manager', operation_id: operation });
  try { return await work(); }
  finally { await leases.release(lease); }
}
