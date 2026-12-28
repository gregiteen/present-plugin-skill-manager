import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { withRegistryWrite } from './registry-write.mjs';
import { sourceManifest } from './bundled-skills.mjs';
import { refreshSharedProjections, repositoryFiles } from './shared-projections.mjs';
import { assertRegisteredVersionSource, proposeVersion } from './version-update.mjs';
import { recordUpdateReceipt } from './update-receipt.mjs';

const entrypoint = 'SKILL.md';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};
const within = (root, file) => root === file || inside(root, file);

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function physical(file) {
  try { return fs.realpathSync.native(file); }
  catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

function snapshot(files) {
  const manifest = sourceManifest(files);
  return { files: manifest, revision: digest(JSON.stringify(manifest)) };
}

export function readSkillSource({ id, scope, repo }, options) {
  const { config, registry, agentDirs, optimizer } = options;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/.test(id) || id.includes('..')) {
    fail('INVALID_REQUEST', 'A registered skill ID is required');
  }
  if (!(scope === 'global' && repo === undefined || scope === 'repository' && typeof repo === 'string' && path.isAbsolute(repo))) {
    fail('INVALID_REQUEST', 'Select --scope global or --scope repository --repo <absolute path>');
  }
  const repoRoot = repo && physical(repo);
  if (repo && !repoRoot) fail('UNAUTHORIZED_SCOPE', 'Repository does not exist on the selected node');

  const globalBrain = agentDirs.getGlobalBrainDir();
  const project = repoRoot && agentDirs.detectProjectBrain(repoRoot);
  const brains = project && physical(project.projectRoot) === repoRoot ? [project.brainDir, globalBrain] : [globalBrain];
  let entry, brainDir, catalog;
  for (const brain of brains) {
    const current = registry.loadRegistry(brain);
    if (!Object.hasOwn(current.skills, id)) continue;
    ({ [id]: entry } = current.skills);
    brainDir = brain;
    catalog = current;
    break;
  }
  if (!entry || entry.id !== id || !path.isAbsolute(entry.source_path || '')) {
    fail('SOURCE_NOT_REGISTERED', 'Skill has no registered canonical source in the selected scope');
  }
  if (scope === 'global' && entry.repo_scoped) fail('UNAUTHORIZED_SCOPE', 'Registered skill is repository-scoped');

  const packageDir = physical(entry.source_path);
  if (!packageDir) fail('SOURCE_MISSING', 'Registered canonical skill source is missing');
  const roots = config.roots?.filter(root => root.scope === scope && path.isAbsolute(root.path || '') &&
    (scope === 'global' || path.isAbsolute(root.repoRoot || '') && physical(root.repoRoot) === repoRoot));
  const root = roots?.map(root => physical(root.path)).find(root => root &&
    !root.split(path.sep).some(part => ['node_modules', 'memory-vault', 'memory-derived', '.git'].includes(part)) &&
    inside(root, packageDir) && (scope === 'global' || inside(repoRoot, root)) &&
    optimizer.skillDirectories(root, { includeBundled: scope === 'global' }).includes(packageDir));
  if (!root) fail('UNAUTHORIZED_SCOPE', 'Canonical skill source is outside the authorized roots for the selected scope');

  const packageFiles = registry.readSkillPackage(packageDir, { strictLinks: true });
  const wrapper = packageFiles.find(file => file.path === entrypoint);
  if (!wrapper) fail('SOURCE_MISSING', 'Canonical skill has no regular SKILL.md entrypoint');
  const meta = optimizer.skillMetadata(utf8.decode(wrapper.data));
  const ownership = optimizer.auditSkillOwnership(packageDir, {
    ...(scope === 'global' ? { globalRoot: root } : { repoRoot }),
    proposedMetadata: { repo_scoped: meta.repo_scoped ?? Boolean(entry.repo_scoped) },
  });
  if (meta.name !== id || !ownership.valid || (scope === 'global' && (meta.repo_scoped || meta.repository_id))) {
    fail('UNAUTHORIZED_SCOPE', 'Skill identity or ownership does not match the selected scope');
  }
  const source = scope === 'global' && entry.layered ? path.join(packageDir, 'core') : packageDir;
  const repositoryLayer = scope === 'repository' && entry.layered;
  const files = repositoryLayer ? repositoryFiles(packageFiles)
    : source === packageDir ? packageFiles : registry.readSkillPackage(source, { strictLinks: true });
  const file = files.find(file => file.path === entrypoint);
  if (!file) fail('SOURCE_MISSING', 'Canonical shared layer has no regular SKILL.md entrypoint');
  const content = utf8.decode(file.data);
  const selected = snapshot(files);
  const otherLayer = entry.layered ? packageFiles.filter(file => file.path.startsWith('core/') === repositoryLayer) : [];
  return { brainDir, catalog, entry, source, packageDir, root, repoRoot, content, repositoryLayer, packageFiles: files,
    packageRevision: files === packageFiles ? selected.revision : snapshot(packageFiles).revision,
    otherLayerRevision: snapshot(otherLayer).revision, ...selected };
}

function managedRanges(content) {
  const ranges = [];
  const platform = '<!-- total-recall:platform-distribution:v1 -->';
  const platformEnd = '<!-- /total-recall:platform-distribution:v1 -->';
  const memoryEnd = '<!-- END INJECTED MEMORY -->';
  let open;
  for (const line of content.matchAll(/^[^\n]*(?:\n|$)/gm)) {
    const value = line[0].trim();
    const end = line.index + line[0].length;
    if (value === platform || value.startsWith('<!-- BEGIN INJECTED MEMORY')) {
      if (open) fail('PROTECTED_CONTENT', 'Malformed managed block');
      open = { start: line.index, marker: value === platform ? platformEnd : memoryEnd };
    } else if (value === platformEnd || value === memoryEnd) {
      if (open?.marker !== value) fail('PROTECTED_CONTENT', 'Malformed managed block');
      ranges.push([open.start, end]);
      open = undefined;
    } else if (!open && value.startsWith('<!-- total-recall:')) {
      const route = value === '<!-- total-recall:managed-core-route:v1 -->'
        ? content.slice(end).match(/^Read the \[maintained portable core\][^\n]*(?:\n|$)/)?.[0] : undefined;
      ranges.push([line.index, end + (route?.length || 0)]);
    }
  }
  if (open) fail('PROTECTED_CONTENT', 'Malformed managed block');
  return ranges;
}

function selectUpdateFile(source, relativePath = entrypoint) {
  if (typeof relativePath !== 'string' || /^[a-z]:/i.test(relativePath) || /[\\\0]/.test(relativePath) ||
      relativePath.split('/').some(part => !part || part === '.' || part === '..')) {
    fail('INVALID_REQUEST', 'Patch path must be an exact package-relative file path');
  }
  if (relativePath === 'core' || relativePath.startsWith('core/') || relativePath === '.platform-distribution.json' ||
      (relativePath !== entrypoint && source.source !== source.packageDir &&
        fs.lstatSync(path.join(source.packageDir, '.platform-distribution.json'), { throwIfNoEntry: false }))) {
    fail('PROTECTED_CONTENT', 'Patch cannot target a Core-managed file');
  }
  const file = source.packageFiles.find(file => file.path === relativePath);
  if (!file) fail('SOURCE_MISSING', 'Patch path must name an existing regular file in the source manifest');
  return file;
}

function propose(source, patch, optimizer) {
  if (typeof patch?.expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(patch.expectedRevision) ||
      typeof patch.provenance !== 'string' || !patch.provenance.trim() ||
      typeof patch.before !== 'string' || !patch.before.trim() || !patch.before.isWellFormed() ||
      typeof patch.after !== 'string' || !patch.after.isWellFormed() || patch.after.includes('\0')) {
    fail('INVALID_REQUEST', 'Patch requires expectedRevision, provenance, before and after');
  }
  if (patch.expectedRevision !== source.revision) {
    fail('STALE_REVISION', `Source revision is ${source.revision}. Export the current skill and review the edit again`);
  }
  const file = selectUpdateFile(source, patch.path);
  let content = source.content;
  if (file.path !== entrypoint) {
    try { content = utf8.decode(file.data); }
    catch { fail('PROTECTED_CONTENT', 'Patch target must contain UTF-8 text'); }
    if (content.includes('\0')) fail('PROTECTED_CONTENT', 'Patch target must contain UTF-8 text');
  }
  const start = content.indexOf(patch.before);
  if (start === -1 || content.indexOf(patch.before, start + 1) !== -1) {
    fail('EDIT_CONFLICT', 'The source text to replace must occur exactly once');
  }
  const end = start + patch.before.length;
  const frontmatterOf = text => file.path === entrypoint && source.source === source.packageDir
    ? optimizer.splitSkill(text).frontmatter : text.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0] || '';
  const frontmatter = frontmatterOf(content);
  const ranges = managedRanges(content);
  if (start < frontmatter.length || ranges.some(([from, to]) => start < to && end > from)) {
    fail('PROTECTED_CONTENT', 'An edit may only change authored body text');
  }
  const changedContent = content.slice(0, start) + patch.after + content.slice(end);
  const protectedText = (text, spans) => spans.map(([from, to]) => text.slice(from, to));
  if (frontmatterOf(changedContent) !== frontmatter ||
      JSON.stringify(protectedText(changedContent, managedRanges(changedContent))) !== JSON.stringify(protectedText(content, ranges))) {
    fail('PROTECTED_CONTENT', 'An edit must preserve frontmatter and managed blocks');
  }
  const proposed = snapshot(source.packageFiles.map(item => item === file
    ? { ...file, data: Buffer.from(changedContent) } : item));
  return { file, changedContent, ...proposed,
    change: { path: file.path, line: content.slice(0, start).split('\n').length, before: patch.before, after: patch.after } };
}

function projections(source, targetRevision, registry, previousRevision) {
  return source.catalog.installs.filter(install => install.skill_id === source.entry.id &&
    (!source.repoRoot || (path.isAbsolute(install.repo || '') && path.resolve(install.repo) === source.repoRoot))).map(install => {
    const evidence = { path: install.path, repository: install.repo, recordedHash: install.registry_hash ?? null };
    if (install.obsolete) return { ...evidence, status: 'obsolete' };
    if (!path.isAbsolute(install.path || '')) return { ...evidence, status: 'unverified' };
    try {
      const live = physical(install.path);
      if (!live) return { ...evidence, status: 'missing' };
      if (live === source.source) return { ...evidence, status: 'linked', revision: source.revision };
      const repo = path.isAbsolute(install.repo || '') && physical(install.repo);
      if (!repo || !inside(repo, live)) return { ...evidence, status: 'unverified' };
      const files = registry.readSkillPackage(live, { strictLinks: true });
      if (!files.some(file => file.path === entrypoint)) return { ...evidence, status: 'missing' };
      const { revision } = snapshot(files);
      const unchangedInstall = install.registry_hash && install.registry_hash !== source.entry.content_hash &&
        install.content_hash && install.content_hash === registry.hashSkillContent(live);
      const status = revision === targetRevision ? 'current'
        : revision === source.revision || revision === previousRevision || unchangedInstall ? 'stale' : 'different';
      return { ...evidence, status, revision };
    } catch {
      return { ...evidence, status: 'unverified' };
    }
  });
}

function sourceEvidence(source) {
  return {
    path: source.source, registeredPath: source.entry.source_path, root: source.root,
    ...(source.repoRoot && { repository: source.repoRoot }),
    ...(source.repositoryLayer && { view: 'repository-layer' }),
    revision: source.revision, registryHash: source.entry.content_hash, files: source.files,
  };
}

function replaceSourceFile(sourceRoot, file, content, verify = () => {}, stagingRoot = path.dirname(sourceRoot)) {
  const target = path.join(sourceRoot, file.path);
  const temp = path.join(stagingRoot, `.skill-update-${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, content, { flag: 'wx', mode: file.mode });
    fs.chmodSync(temp, file.mode);
    verify();
    fs.renameSync(temp, target);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/** Update the registered canonical source with the same request used for preview. */
export async function runSkillSourceOperation(request, options) {
  // version-preview and version-apply reuse this flow with a front matter version proposal (src/version-update.mjs).
  const versionMode = ['version-preview', 'version-apply'].includes(request.mode);
  const mode = versionMode ? request.mode.slice('version-'.length) : request.mode;
  const { id, scope } = request;
  const patch = versionMode ? { path: entrypoint, provenance: request.provenance } : request.patch;
  const { registry, optimizer, includeProjections = true } = options;
  const source = readSkillSource(request, options);
  const base = { ok: true, skillId: id, scope };
  if (mode === 'export') return { ...base, status: 'exported', source: sourceEvidence(source), content: source.content,
    receipts: source.entry.update_receipts ?? [],
    projections: includeProjections ? projections(source, source.revision, registry) : [] };
  if (!['preview', 'apply'].includes(mode)) fail('INVALID_REQUEST', 'Unknown skill source operation');

  let proposed;
  if (versionMode) {
    try {
      proposed = proposeVersion(source, request, snapshot);
      if (!proposed.reasons.length && proposed.revision !== source.revision) {
        assertRegisteredVersionSource(source, options, physical);
      }
    }
    catch (error) {
      if (mode !== 'preview' || !error.code) throw error;
      return { ...base, ok: false, status: 'refused', previousRevision: source.revision, proposedRevision: null,
        ...(proposed && { version: proposed.version }),
        reasons: [{ code: error.code, message: error.message }] };
    }
    if (proposed.reasons.length && mode === 'apply') fail(proposed.reasons[0].code, proposed.reasons[0].message);
  } else proposed = propose(source, patch, optimizer);
  const update = { ...base, provenance: patch.provenance, previousRevision: source.revision,
    proposedRevision: proposed.revision, change: proposed.change,
    ...(versionMode && { version: proposed.version, reasons: proposed.reasons }) };
  if (versionMode && proposed.reasons.length) {
    return { ...update, ok: false, status: 'refused', source: sourceEvidence(source), projections: [] };
  }
  if (mode === 'preview' || proposed.revision === source.revision) {
    return { ...update, status: proposed.revision === source.revision ? 'unchanged' : 'preview',
      source: sourceEvidence(source), projections: includeProjections ? projections(source, proposed.revision, registry) : [] };
  }

  return withRegistryWrite(source.brainDir, registry, 'update', () => {
    const stagingRoot = path.dirname(source.packageDir);
    replaceSourceFile(source.source, proposed.file, proposed.changedContent, () => {
      const current = readSkillSource(request, options);
      if (current.source !== source.source || current.brainDir !== source.brainDir || current.packageRevision !== source.packageRevision) {
        fail('STALE_REVISION', 'Canonical source or its revision changed before the write');
      }
      if (versionMode) assertRegisteredVersionSource(current, options, physical);
      selectUpdateFile(current, patch.path);
    }, stagingRoot);
    let saved, receipt;
    try {
      saved = readSkillSource(request, options);
      if (saved.source !== source.source || saved.brainDir !== source.brainDir || saved.revision !== proposed.revision ||
          saved.otherLayerRevision !== source.otherLayerRevision) {
        fail('STALE_REVISION', 'Canonical source changed before verification');
      }
      const registryHash = registry.hashSkillContent(saved.packageDir);
      saved.entry.content_hash = registryHash;
      if (saved.entry.layered) saved.entry.core_hash = registry.hashSkillLayer(saved.packageDir, 'core');
      if (versionMode) {
        saved.entry.version = proposed.version.after;
        if (saved.repositoryLayer) saved.entry.repo_hash = registry.hashSkillLayer(saved.packageDir, 'repo');
      }
      saved.entry.updated_at = new Date().toISOString();
      receipt = recordUpdateReceipt(saved.entry, update, saved.revision);
      registry.saveRegistry(saved.brainDir, saved.catalog);
    } catch (error) {
      const target = path.join(source.source, proposed.file.path);
      if (physical(target) === target && fs.lstatSync(target).isFile() &&
          fs.readFileSync(target).equals(Buffer.from(proposed.changedContent))) {
        replaceSourceFile(source.source, proposed.file, proposed.file.data, undefined, stagingRoot);
      }
      throw error;
    }
    const refresh = scope === 'global' ? refreshSharedProjections(saved, registry) : [];
    if (refresh.some(item => item.status === 'refreshed')) {
      try { registry.saveRegistry(saved.brainDir, saved.catalog); }
      catch (error) {
        for (const item of refresh.filter(item => item.status === 'refreshed')) {
          Object.assign(item, { status: 'install-record-error', detail: error.message });
        }
      }
    }
    const observed = includeProjections ? projections(saved, saved.revision, registry, source.revision) : [];
    const byPath = new Map(refresh.map(item => [item.path, item]));
    return { ...update, status: 'applied', source: sourceEvidence(saved), receipt,
      projections: observed.map(item => ({ ...item, ...byPath.get(item.path) })) };
  });
}
