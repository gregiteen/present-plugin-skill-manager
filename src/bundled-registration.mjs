import fs from 'node:fs';
import path from 'node:path';
import { bundledSkillManifest, bundledSkillsRoot, sha256, sourceManifest } from './bundled-skills.mjs';
import { withRegistryWrite } from './registry-write.mjs';

function prepare(brainDir, config, registry) {
  const root = fs.realpathSync.native(bundledSkillsRoot);
  const authorized = config.roots?.some(item => item.scope === 'global' &&
    typeof item.path === 'string' && path.isAbsolute(item.path) && fs.existsSync(item.path) &&
    fs.realpathSync.native(item.path) === root);
  if (!authorized) throw new Error('Configure the Skill Manager skills directory as an authorized global root on this node');
  const manifest = bundledSkillManifest();
  const catalog = registry.loadRegistry(brainDir);
  const planned = manifest.skills.map(skill => {
    const id = skill.skillId;
    const source = path.join(root, id);
    const meta = registry.readSkillMeta(source);
    if (meta.id !== id || meta.repo_scoped || meta.layered || meta.core_hash ||
        JSON.stringify(sourceManifest(registry.readSkillPackage(source, { strictLinks: true }))) !== JSON.stringify(skill.files)) {
      throw new Error(`Native registry metadata or file snapshot disagrees with the bundled source: ${id}`);
    }
    const prior = catalog.skills[id] || null;
    const entry = {
      id, title: meta.title, description: meta.description, version: meta.version, tags: meta.tags,
      repo_scoped: false, source: `skill-manager:bundled/${id}`, source_type: 'skill-manager-bundled', source_path: source,
      content_hash: meta.content_hash, managed_files: meta.managed_files, core_hash: null, layered: false,
    };
    const unchanged = prior && Object.keys(entry).every(key => JSON.stringify(entry[key]) === JSON.stringify(prior[key]));
    return { skill, prior, entry, unchanged };
  });
  const revision = sha256(JSON.stringify(planned.map(({ skill, prior, entry }) => [skill.revision, prior, entry])));
  const sources = planned.map(({ skill, prior, entry, unchanged }) => ({
    skillId: skill.skillId, scope: skill.scope, path: entry.source_path, revision: skill.revision,
    registryHash: entry.content_hash, status: unchanged ? 'current' : 'would-register',
    prior: prior && { path: prior.source_path, sourceType: prior.source_type, repoScoped: prior.repo_scoped, hash: prior.content_hash },
    recordedInstalls: catalog.installs.filter(install => install.skill_id === skill.skillId).length,
  }));
  const installMapRevision = sha256(JSON.stringify(catalog.installs.filter(install => manifest.skills.some(skill => skill.skillId === install.skill_id))));
  return { planned, catalog, receipt: { revision, projectionRevision: manifest.revision, installMapRevision, sources } };
}

export async function registerBundledSkills({ expectedRevision, brainDir, config, registry }) {
  const plan = prepare(brainDir, config, registry);
  if (expectedRevision === undefined) return { ok: true, status: 'preview', ...plan.receipt };
  const verify = receipt => {
    if (receipt.revision !== expectedRevision) {
      throw Object.assign(new Error('Bundled registry or source changed. Review a fresh registration plan'), { code: 'STALE_REVISION' });
    }
  };
  verify(plan.receipt);
  if (plan.planned.every(item => item.unchanged)) return { ok: true, status: 'unchanged', ...plan.receipt };
  return withRegistryWrite(brainDir, registry, 'bundled-register', () => {
    const { planned, catalog, receipt } = prepare(brainDir, config, registry);
    verify(receipt);
    const now = new Date().toISOString();
    for (const { skill, prior, entry, unchanged } of planned) {
      if (unchanged) continue;
      catalog.skills[skill.skillId] = { ...entry, registered_at: prior?.registered_at || now, updated_at: now };
    }
    registry.saveRegistry(brainDir, catalog);
    return { ok: true, status: 'registered', ...receipt,
      sources: receipt.sources.map(source => source.status === 'current' ? source : { ...source, status: 'registered' }) };
  });
}
