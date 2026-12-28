import fs from 'node:fs';
import path from 'node:path';
import { sha256, sourceManifest } from './bundled-skills.mjs';

function physical(target) {
  try { return fs.realpathSync.native(target); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export function projectionPath(install) {
  if (!path.isAbsolute(install.path || '') || !path.isAbsolute(install.repo || '')) throw new Error('Install paths must be absolute');
  const repo = physical(install.repo);
  if (!repo) throw new Error('Registered repository is missing');
  const expected = path.join(repo, '.agent', 'skills', install.skill_id);
  if (physical(install.path) !== expected || physical(expected) !== expected) throw new Error('Registered skill path is missing or aliased');
  return expected;
}

const platformReceipt = target => path.join(target, '.platform-distribution.json');
const packageRevision = (registry, directory) =>
  sha256(JSON.stringify(sourceManifest(registry.readSkillPackage(directory, { strictLinks: true }))));
export const repositoryFiles = (files, stagedName) => files.filter(file =>
  !file.path.startsWith('core/') && (!stagedName || !file.path.startsWith(stagedName + '/')));
const repositoryRevision = (registry, directory, stagedName) =>
  sha256(JSON.stringify(sourceManifest(repositoryFiles(registry.readSkillPackage(directory, { strictLinks: true }), stagedName))));

/** Native layered installs adopted by deploy: replace their shared subtree only. */
export function refreshSharedProjections(saved, registry) {
  const results = [];
  for (const install of saved.catalog.installs.filter(row => row.skill_id === saved.entry.id && !row.obsolete && !row.discovered)) {
    if (!install.layered && !fs.existsSync(platformReceipt(install.path || ''))) continue;
    try {
      const target = projectionPath(install);
      if (fs.existsSync(platformReceipt(target))) {
        results.push({ path: install.path, status: 'platform-release-required' });
        continue;
      }
      const core = path.join(target, 'core');
      if (!install.core_hash || registry.hashSkillLayer(target, 'core') !== install.core_hash) {
        throw new Error('Shared projection differs from its installed hash');
      }
      const priorRepo = repositoryRevision(registry, target);
      if (physical(core) !== core || core === saved.source || saved.source.startsWith(target + path.sep)) {
        throw new Error('Shared projection aliases the canonical source');
      }
      const replace = registry.replaceSkillDir(saved.source, core, {
        preserveExisting: false,
        copyFn(from, staged) {
          registry.copySkillDir(from, staged);
          if (packageRevision(registry, staged) !== saved.revision ||
              registry.hashSkillLayer(target, 'core') !== install.core_hash ||
              repositoryRevision(registry, target, path.basename(staged)) !== priorRepo) {
            throw new Error('Staged shared projection or installed layers changed before the swap');
          }
        },
      });
      if (!replace.ok) throw new Error('Native shared projection replacement was refused');
      const revision = packageRevision(registry, core);
      if (revision !== saved.revision || repositoryRevision(registry, target) !== priorRepo) {
        throw new Error('Shared projection or repository layer failed readback');
      }
      install.core_hash = registry.hashSkillLayer(target, 'core');
      install.content_hash = registry.hashSkillContent(target);
      install.registry_hash = saved.entry.content_hash;
      results.push({ path: install.path, status: 'refreshed', revision });
    } catch (error) {
      results.push({ path: install.path, status: 'conflict', detail: error.message });
    }
  }
  return results;
}

/** Read a repository wrapper only from a verified, explicitly adopted install. */
export function readRepositoryLayer({ projectRoot, skillId, globalSource, registry, brainDir }) {
  const root = physical(projectRoot);
  const adopted = registry.listInstalls(brainDir, { skillId }).filter(install => !install.obsolete && !install.discovered &&
    path.isAbsolute(install.repo || '') && physical(install.repo) === root &&
    (install.layered || fs.existsSync(platformReceipt(install.path || ''))));
  if (!adopted.length) return null;
  if (adopted.length !== 1) throw new Error('Conflicting adopted shared skill installations');
  const [install] = adopted;
  const target = projectionPath(install);
  const receipt = platformReceipt(target);
  let core = path.join(target, 'core');
  let platform;
  if (fs.existsSync(receipt)) {
    if (!fs.lstatSync(receipt).isFile()) throw new Error('Platform projection receipt is not a regular file');
    platform = JSON.parse(fs.readFileSync(receipt, 'utf8'));
    if (platform.schema !== 1 || platform.skill !== skillId || !/^[a-f0-9]{64}$/.test(platform.hash || '')) {
      throw new Error('Invalid native platform projection receipt');
    }
    core = path.join(core, 'distributions', platform.hash);
  } else if (!install.core_hash || registry.hashSkillLayer(target, 'core') !== install.core_hash) {
    throw new Error('Shared projection differs from its installed hash');
  }
  if (physical(core) !== core) throw new Error('Shared skill projection is missing or aliased');
  const shared = sourceManifest(registry.readSkillPackage(core, { strictLinks: true }));
  if (sha256(JSON.stringify(shared)) !== globalSource.revision) throw new Error('Registered shared projection is stale');
  if (platform && (Object.keys(platform.files || {}).length !== shared.length ||
      shared.some(file => platform.files?.[file.path] !== file.sha256))) throw new Error('Platform projection failed native receipt verification');
  const repository = repositoryFiles(registry.readSkillPackage(target, { strictLinks: true }));
  const content = repository.find(file => file.path === 'SKILL.md')?.data.toString('utf8');
  if (!content || platform && !content.includes(`](core/distributions/${platform.hash}/SKILL.md)`)) {
    throw new Error('Repository wrapper or its managed platform route is missing');
  }
  const files = sourceManifest(repository);
  return { scope: 'repository', content,
    source: { path: target, repository: root, view: 'repository-layer', revision: sha256(JSON.stringify(files)), files } };
}
