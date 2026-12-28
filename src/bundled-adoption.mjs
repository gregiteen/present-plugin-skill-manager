import fs from 'node:fs';
import path from 'node:path';
import { bundledSkillIds, bundledSkillsRoot, sha256, sourceManifest } from './bundled-skills.mjs';
import { projectionPath } from './shared-projections.mjs';
import { readSkillSource } from './skill-update.mjs';
import { withRegistryWrite } from './registry-write.mjs';

const fingerprint = value => sha256(JSON.stringify(value));
const manifestAt = (registry, directory) =>
  sourceManifest(registry.readSkillPackage(directory, { strictLinks: true }));
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
// These repository/skill pairs are the exact copies verified in
// SKILL_MANAGER_MODERNIZATION/evidence/HISTORICAL_BUNDLED_SKILL_COPIES.md.
const reviewedHistoricalCopies = [
  { repository: 'deepseek-harness', skillId: 'project-management', coreCommit: '99a97158',
    revision: '89049913b862e6e9740400aa1910ec7456a0cb0fa01efb08feaf112363e9b288' },
  { repository: 'deepseek-harness', skillId: 'start', coreCommit: '99a97158',
    revision: 'b550c8e05260266bd0e8584c2376ee2e83172ee443c9510654e6d092376f8187' },
  { repository: 'total-recall', skillId: 'start', coreCommit: '1b1a5f6b',
    revision: '403935e3c40d431fe4386ca05243aaeb2624d3426961eb9b45e816c673bc7fee' },
  { repository: 'carbonx-dna', skillId: 'project-management', coreCommit: '1b1a5f6b',
    revision: '259482237a6646adfc15e914d63c983219bafc7c4586d59cd498f45cb297ac93' },
  { repository: 'carbonx-dna', skillId: 'start', coreCommit: '1b1a5f6b',
    revision: '403935e3c40d431fe4386ca05243aaeb2624d3426961eb9b45e816c673bc7fee' },
];

function portableTreeOnly(registry, root, relative = '') {
  return fs.readdirSync(path.join(root, relative), { withFileTypes: true }).every(entry => {
    const file = path.join(relative, entry.name);
    return !registry.skillPackageExcludedPath(file) && (entry.isFile() ||
      entry.isDirectory() && portableTreeOnly(registry, root, file));
  });
}

function inspect(install, source, candidates, { registry, optimizer, historicalCopies = reviewedHistoricalCopies }) {
  const row = { skillId: install.skill_id, repo: install.repo, target: install.path, scope: 'global' };
  const refuse = (reason, detail) => ({ ...row, status: 'refused', reason, ...(detail && { detail }) });
  if (install.obsolete) return { ...row, status: 'skipped', reason: 'obsolete-install' };
  const sameSkill = candidates.filter(other => !other.obsolete && other.skill_id === install.skill_id &&
    path.isAbsolute(other.repo || ''));
  const repo = path.isAbsolute(install.repo || '') && registry.canonicalPath(install.repo);
  if (repo && sameSkill.filter(other => registry.canonicalPath(other.repo) === repo).length > 1) {
    return refuse('ambiguous-install-records');
  }
  if (!source) return refuse('canonical-source-unavailable');
  row.source = source.source;
  row.sourceRevision = source.revision;
  try {
    const target = projectionPath(install);
    if (path.resolve(install.path) !== target || target === source.packageDir ||
        source.source.startsWith(target + path.sep) || target.startsWith(source.source + path.sep)) {
      return refuse('aliased-target');
    }
    if (stat(path.join(target, '.platform-distribution.json')) || stat(path.join(target, '.platform-refresh'))) {
      return { ...row, status: 'skipped', reason: 'platform-release-required' };
    }
    const files = manifestAt(registry, target);
    row.targetRevision = fingerprint(files);
    const entrypoint = files.find(file => file.path === 'SKILL.md');
    if (!entrypoint || optimizer.skillMetadata(fs.readFileSync(path.join(target, 'SKILL.md'), 'utf8')).name !== install.skill_id) {
      return refuse('wrapper-identity-mismatch');
    }
    const core = path.join(target, 'core');
    if (stat(core)) {
      if (!stat(core).isDirectory()) return refuse('invalid-shared-core');
      row.coreRevision = fingerprint(manifestAt(registry, core));
      if (install.layered && (install.discovered || !install.core_hash ||
          registry.hashSkillLayer(target, 'core') !== install.core_hash)) return refuse('native-core-drift');
      if (row.coreRevision !== source.revision) return refuse('shared-core-revision-mismatch');
      return { ...row, status: install.layered ? 'current' : 'eligible',
        action: install.layered ? 'none' : 'register-existing-core', files };
    }
    if (install.layered) return refuse('missing-adopted-core');
    if (row.targetRevision !== source.revision) {
      const historical = historicalCopies.find(copy => copy.skillId === install.skill_id && copy.repository === path.basename(repo));
      if (!historical) return refuse('flat-copy-revision-mismatch');
      row.historical = historical;
      if (sameSkill.some(other => {
        const registeredRepo = registry.canonicalPath(other.repo);
        return registeredRepo !== repo && path.basename(registeredRepo) === historical.repository;
      })) return refuse('ambiguous-historical-repository');
      if (row.targetRevision !== historical.revision) return refuse('historical-copy-revision-mismatch');
    }
    if (!portableTreeOnly(registry, target)) return refuse('flat-copy-contains-nonportable-files');
    return { ...row, status: 'eligible', action: row.historical ? 'project-historical-flat-copy' : 'project-exact-flat-copy', files };
  } catch (error) {
    return refuse('target-unverifiable', error.message);
  }
}

function prepare(repo, options) {
  const { agentDirs, registry, bundledRoot = bundledSkillsRoot } = options;
  const brainDir = agentDirs.getGlobalBrainDir();
  const catalog = registry.loadRegistry(brainDir);
  const canonical = {};
  const sourceReceipts = bundledSkillIds.map(id => {
    try {
      const source = readSkillSource({ id, scope: 'global' }, options);
      if (source.entry.source_type !== 'skill-manager-bundled' ||
          source.packageDir !== path.join(fs.realpathSync.native(bundledRoot), id) || source.entry.layered) {
        throw new Error('Registered source is not the flat bundled Skill Manager package');
      }
      canonical[id] = source;
      return { skillId: id, path: source.source, revision: source.revision };
    } catch (error) { return { skillId: id, error: error.message }; }
  });
  const repoKey = install => typeof install.repo === 'string' && path.isAbsolute(install.repo)
    ? registry.canonicalPath(install.repo) : install.repo;
  const installs = catalog.installs.filter(install => bundledSkillIds.includes(install.skill_id) && (!repo || repoKey(install) === repo));
  const rows = installs.map(install => inspect(install, canonical[install.skill_id], catalog.installs, options));
  const revision = fingerprint({ repo, sources: sourceReceipts, installs, rows });
  return { brainDir, canonical, installs, receipt: { revision, sources: sourceReceipts, targets: rows } };
}

function convertFlat(row, source, conversion, { registry, optimizer }) {
  const target = row.target;
  const replacement = registry.replaceSkillDir(source.source, target, {
    copyFn(from, stage) {
      registry.copySkillDir(from, path.join(stage, 'core'));
      const wrapper = path.join(stage, 'SKILL.md');
      const { frontmatter } = optimizer.splitSkill(fs.readFileSync(wrapper, 'utf8'));
      fs.writeFileSync(wrapper, frontmatter.trimEnd() +
        '\n\n<!-- total-recall:managed-core-route:v1 -->\nRead the [maintained portable core](core/SKILL.md) for the shared instructions.\n');
      if (fingerprint(manifestAt(registry, path.join(stage, 'core'))) !== row.sourceRevision ||
          fingerprint(manifestAt(registry, target)) !== row.targetRevision ||
          !portableTreeOnly(registry, target)) throw new Error('Installed or staged content changed before adoption');
      conversion.stagedRevision = fingerprint(manifestAt(registry, stage));
    },
  });
  if (!replacement.ok) throw new Error('Native staged conversion was refused');
}

function saveOriginal(row, registry) {
  const directory = fs.mkdtempSync(path.join(path.dirname(row.target), '.skill-adoption-original-'));
  const copy = path.join(directory, 'original');
  try {
    fs.cpSync(row.target, copy, { recursive: true, preserveTimestamps: true });
    if (!portableTreeOnly(registry, copy) || fingerprint(manifestAt(registry, copy)) !== row.targetRevision) {
      throw new Error('Original flat copy changed while preparing the verified recovery copy');
    }
    return { directory, copy };
  } catch (error) {
    fs.rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

function restoreOriginal(row, conversion, registry) {
  const { copy, stagedRevision } = conversion;
  const parent = path.dirname(row.target);
  if (fs.realpathSync.native(parent) !== parent) throw new Error('Install parent changed before rollback');
  const revision = fingerprint(manifestAt(registry, row.target));
  if (revision === row.targetRevision && portableTreeOnly(registry, row.target) &&
      projectionPath({ path: row.target, repo: row.repo, skill_id: row.skillId }) === row.target) return;
  const verifyTarget = () => {
    if (stat(row.target) && (projectionPath({ path: row.target, repo: row.repo, skill_id: row.skillId }) !== row.target ||
        !stagedRevision || fingerprint(manifestAt(registry, row.target)) !== stagedRevision ||
        !portableTreeOnly(registry, row.target))) throw new Error('Target changed before rollback');
  };
  verifyTarget();
  const restored = registry.replaceSkillDir(copy, row.target, {
    preserveExisting: false,
    copyFn(from, stage) {
      fs.cpSync(from, stage, { recursive: true, preserveTimestamps: true });
      if (!portableTreeOnly(registry, stage) || fingerprint(manifestAt(registry, stage)) !== row.targetRevision) {
        throw new Error('Recovery copy does not match the reviewed original');
      }
      verifyTarget();
    },
  });
  if (!restored.ok || fingerprint(manifestAt(registry, row.target)) !== row.targetRevision) {
    throw new Error('Restored flat copy did not match the reviewed original');
  }
}

function applyRow(row, install, plan, options) {
  const { registry } = options;
  const source = plan.canonical[row.skillId];
  const catalog = registry.loadRegistry(plan.brainDir);
  if (fingerprint(catalog.skills[row.skillId]) !== fingerprint(source.entry) ||
      fingerprint(manifestAt(registry, source.source)) !== row.sourceRevision) {
    throw new Error('Canonical registry entry or source changed after the reviewed plan');
  }
  const matches = catalog.installs.filter(candidate => !candidate.obsolete && candidate.skill_id === row.skillId &&
    path.isAbsolute(candidate.repo || '') && registry.canonicalPath(candidate.repo) === registry.canonicalPath(row.repo));
  if (matches.length !== 1 || fingerprint(matches[0]) !== fingerprint(install) ||
      fingerprint(inspect(matches[0], source, catalog.installs, options)) !== fingerprint(row)) {
    throw new Error('Install record or target changed after the reviewed plan');
  }
  const current = matches[0];
  const conversion = {};
  let result;
  try {
    if (row.action !== 'register-existing-core') {
      Object.assign(conversion, saveOriginal(row, registry));
      convertFlat(row, source, conversion, options);
    }
    const core = path.join(row.target, 'core');
    if (fingerprint(manifestAt(registry, core)) !== row.sourceRevision ||
        fingerprint(manifestAt(registry, row.target)) !== (conversion.stagedRevision ?? row.targetRevision)) {
      throw new Error('Adopted content failed native readback');
    }
    Object.assign(current, {
      layered: true, discovered: false,
      version: source.entry.version, registry_hash: source.entry.content_hash,
      content_hash: registry.hashSkillContent(row.target), core_hash: registry.hashSkillLayer(row.target, 'core'),
      repo_hash: registry.hashSkillLayer(row.target, 'repo'),
    });
    registry.saveRegistry(plan.brainDir, catalog);
    result = { ...row, status: 'adopted', installedRevision: conversion.stagedRevision ?? row.targetRevision,
      coreHash: current.core_hash, repoHash: current.repo_hash };
  } catch (error) {
    if (conversion.copy) {
      try {
        restoreOriginal(row, conversion, registry);
        fs.rmSync(conversion.directory, { recursive: true, force: true });
      }
      catch (rollback) {
        throw Object.assign(new Error(`${error.message}. Rollback failed: ${rollback.message}`, { cause: error }),
          { recoveryPath: conversion.copy });
      }
    }
    throw error;
  }
  if (conversion.directory) {
    try { fs.rmSync(conversion.directory, { recursive: true, force: true }); }
    catch (error) { Object.assign(result, { recoveryPath: conversion.copy, cleanupError: error.message }); }
  }
  return result;
}

export async function adoptBundledSkills({ expectedRevision, repo }, options) {
  if (repo !== undefined && !path.isAbsolute(repo)) throw new Error('Specify an absolute repository root');
  const selected = repo && fs.realpathSync.native(repo);
  const initial = prepare(selected, options);
  if (expectedRevision === undefined) return { ok: true, status: 'preview', ...initial.receipt };
  const verify = plan => {
    if (plan.receipt.revision !== expectedRevision) {
      throw Object.assign(new Error('Stale adoption plan. Review the current canonical and installed revisions'), { code: 'STALE_REVISION' });
    }
  };
  verify(initial);
  if (!initial.receipt.targets.some(row => row.status === 'eligible')) return { ok: true, status: 'unchanged', ...initial.receipt };
  return withRegistryWrite(initial.brainDir, options.registry, 'bundled-adopt', () => {
    const current = prepare(selected, options);
    verify(current);
    const targets = current.receipt.targets.map((row, index) => {
      if (row.status !== 'eligible') return row;
      try { return applyRow(row, current.installs[index], current, options); }
      catch (error) {
        return { ...row, status: 'failed', reason: 'adoption-failed', detail: error.message,
          ...(error.recoveryPath && { recoveryPath: error.recoveryPath }) };
      }
    });
    const ok = targets.every(row => row.status !== 'failed');
    return { ...current.receipt, ok, status: ok ? 'applied' : 'partial', targets };
  });
}
