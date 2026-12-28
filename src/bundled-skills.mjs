import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const bundledSkillIds = Object.freeze(['plugin', 'project-management', 'start', 'total-recall']);
export const bundledSkillsRoot = path.join(import.meta.dirname, '../skills');
export const projectionPrefix = 'scaffold/.agent/skills';
const assetDirectories = new Set(['evals', 'hooks', 'modules', 'prompts', 'references', 'scripts', 'subagents']);
const stateNames = /^(?:[.]|AGENTS[.]md$|config$|plugins$|node_modules$|memory[-_]|derived$|sessions$|logs$|scheduler$|backups$|skills-registry$|secrets[.]|recovery|browser-profile$)/i;
const assetName = /^[a-z\d][a-z\d._-]*$/i;
const assetFile = /\.(?:md|mjs|json|sh|yml)$/;
const scopeDeclaration = /^repo_scoped:[ \t]*false[ \t]*\r?$/m;
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const sourceManifest = files => files.map(({ path, mode, data }) => ({ path, mode, sha256: sha256(data) }));
const sortNames = (left, right) => left.name.localeCompare(right.name, 'en');

function readPublicFiles(directory) {
  if (!fs.lstatSync(directory).isDirectory()) throw new Error('Bundled source must be a regular directory');
  const files = [];
  function visit(folder, relative = '') {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true }).sort(sortNames)) {
      const target = path.join(folder, entry.name);
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (!assetName.test(entry.name) || stateNames.test(entry.name)) throw new Error(`Unexpected bundled skill path: ${name}`);
      if (entry.isDirectory() && (relative || assetDirectories.has(entry.name))) {
        visit(target, name);
      } else if (entry.isFile() && (name === 'SKILL.md' || (relative && assetFile.test(entry.name)))) {
        const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
        try {
          const stat = fs.fstatSync(fd);
          const mode = stat.mode & 0o777;
          if (!stat.isFile() || ![0o644, 0o755].includes(mode)) throw new Error(`Unsupported bundled skill file mode: ${name}`);
          files.push({ path: name, mode, data: fs.readFileSync(fd) });
        } finally { fs.closeSync(fd); }
      } else {
        throw new Error(`Unexpected bundled skill path: ${name}`);
      }
    }
  }
  visit(directory);
  return files;
}

function readBundled(root) {
  return bundledSkillIds.map(skillId => {
    const assets = readPublicFiles(path.join(root, skillId));
    const entrypoint = assets.find(file => file.path === 'SKILL.md');
    const raw = entrypoint?.data.toString('utf8');
    const frontmatter = raw?.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
    // Legacy total-recall has implicit global scope. Preserve its authored frontmatter.
    if (!frontmatter || !frontmatter.split(/\r?\n/).includes(`name: ${skillId}`) ||
        (!scopeDeclaration.test(frontmatter) && (skillId !== 'total-recall' || /^repo_scoped:/m.test(frontmatter)))) {
      throw new Error(`Bundled skill ID or public scope is invalid: ${skillId}`);
    }
    const files = sourceManifest(assets);
    return { skillId, scope: 'global', revision: sha256(JSON.stringify(files)), files, assets };
  });
}

function releaseManifest(packages) {
  const skills = packages.map(({ skillId, scope, revision, files }) => ({ skillId, scope, revision, files }));
  return { schema: 1, prefix: projectionPrefix, revision: sha256(JSON.stringify(skills)), skills };
}

/** Public npm API. Paths are relative to the Core package layout; no host state is read. */
export function bundledSkillManifest() {
  return releaseManifest(readBundled(bundledSkillsRoot));
}

/** Verify all four package trees, including extra files, against a pinned owner revision. */
export function verifyBundledProjection(destination, expectedRevision) {
  const root = path.join(destination, projectionPrefix);
  const children = fs.readdirSync(root).sort();
  if (JSON.stringify(children) !== JSON.stringify(bundledSkillIds)) throw new Error('Projection has unexpected skill directories');
  const manifest = releaseManifest(readBundled(root));
  if (manifest.revision !== expectedRevision) throw new Error('Bundled projection content or mode mismatch');
  return manifest;
}

/** Materialize a pinned revision in a new root. Corrections belong in the owner tree. */
export function projectBundledSkills(destination, expectedRevision) {
  if (!path.isAbsolute(destination || '')) throw new Error('Projection output must be an absolute path');
  const packages = readBundled(bundledSkillsRoot);
  const manifest = releaseManifest(packages);
  if (manifest.revision !== expectedRevision) throw new Error('Bundled source revision changed. Review the current manifest');
  fs.mkdirSync(destination);
  try {
    for (const { skillId, assets } of packages) {
      for (const asset of assets) {
        const target = path.join(destination, projectionPrefix, skillId, asset.path);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, asset.data, { flag: 'wx', mode: asset.mode });
        fs.chmodSync(target, asset.mode);
      }
    }
    verifyBundledProjection(destination, expectedRevision);
    return manifest;
  } catch (error) {
    fs.rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}
