import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { discoverIdeSkills, parseSkillFrontmatter } from './ide-probe.mjs';

const skillId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function resolveGlobalSkillsDir() {
  return path.join(os.homedir(), '.agent', 'skills');
}

function lstatIfPresent(file) {
  try { return fs.lstatSync(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

function walk(folder, visit) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(folder, entry.name);
    if (!entry.isDirectory() && !entry.isFile()) throw new Error('Skill package contains an unsupported link or file type');
    visit(file, entry.isDirectory());
    if (entry.isDirectory()) walk(file, visit);
  }
}

function fingerprint(dir) {
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Skill package must be a regular directory');
  const hash = crypto.createHash('sha256');
  walk(dir, (file, directory) => {
    hash.update(JSON.stringify([path.relative(dir, file), directory ? null : crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
  });
  return hash.digest('hex');
}

export function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  walk(src, (file, directory) => {
    const target = path.join(dest, path.relative(src, file));
    if (directory) fs.mkdirSync(target);
    else fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL);
  });
}

function publishSkill(source, target, hash) {
  const parent = path.dirname(target);
  const lock = path.join(parent, '.ingest-lock-' + path.basename(target));
  const descriptor = fs.openSync(lock, 'wx', 0o600);
  let stage;
  try {
    if (lstatIfPresent(target)) throw new Error('Destination appeared during ingestion');
    stage = fs.mkdtempSync(path.join(parent, '.ingest-'));
    copyDirSync(source, stage);
    if (fingerprint(stage) !== hash) throw new Error('Source changed while staging skill');
    if (lstatIfPresent(target)) throw new Error('Destination appeared during ingestion');
    fs.renameSync(stage, target);
  } finally {
    try { if (stage) fs.rmSync(stage, { recursive: true, force: true }); }
    finally {
      const owned = fs.fstatSync(descriptor);
      fs.closeSync(descriptor);
      const current = lstatIfPresent(lock);
      if (current?.dev === owned.dev && current.ino === owned.ino) fs.unlinkSync(lock);
    }
  }
}

function planRevision(report) {
  const rows = report.results.map(row => ({ id:row.id, source:row.sourcePath, target:row.destPath, sha256:row.sha256, targetSha256:row.targetSha256, status:row.status, error:row.error }));
  rows.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return crypto.createHash('sha256').update(JSON.stringify({ targetDir:report.targetDir, rows })).digest('hex');
}

export function ingestIdeSkills({ dryRun = true, targetDir = resolveGlobalSkillsDir(), skills = discoverIdeSkills(), register, expectedRevision } = {}) {
  let approved;
  if (!dryRun) {
    const preview = ingestIdeSkills({dryRun:true,targetDir,skills});
    if (!preview.ok || !expectedRevision || preview.revision !== expectedRevision) throw new Error('IDE import preview changed or missing; preview again before applying');
    approved = new Map(preview.results.map(row => [JSON.stringify([row.id,row.sourcePath]),row]));
  }
  const root = lstatIfPresent(targetDir);
  if ((root && !root.isDirectory()) || (!root && !dryRun)) throw new Error('Ingestion target must be an existing regular directory for apply');
  const results = [];
  let imported = 0, proposed = 0, skipped = 0, collisions = 0, registered = 0, errors = 0;

  for (const skill of skills) {
    const row = { id: skill.id, name: skill.name, ide: skill.ide };
    try {
      if (typeof skill.id !== 'string' || skill.id.length > 64 || !skillId.test(skill.id)) throw new Error('Invalid portable skill identifier');
      const destPath = path.join(targetDir, skill.id);
      const sourcePath = skill.path;
      const sourceHash = fingerprint(sourcePath);
      const metadata = parseSkillFrontmatter(fs.readFileSync(path.join(sourcePath, 'SKILL.md'), 'utf8'));
      if (metadata.name !== skill.id || typeof metadata.description !== 'string' || !metadata.description.trim()) throw new Error('Skill frontmatter requires a matching name and a nonempty description');
      const existing = lstatIfPresent(destPath);
      const targetHash = existing?.isDirectory() ? fingerprint(destPath) : null;
      Object.assign(row, { sourcePath, destPath, sha256: sourceHash });
      if (approved) {
        const prior = approved.get(JSON.stringify([skill.id,sourcePath]));
        if (!prior || prior.sha256 !== sourceHash || (prior.status === 'identical' ? targetHash !== sourceHash : Boolean(existing))) {
          throw new Error('Approved IDE import package changed after preview');
        }
      }
      if (existing && targetHash !== sourceHash) {
        collisions++;
        results.push({ ...row, status: 'collision', action: 'preserved-existing', targetSha256: targetHash });
        continue;
      }
      if (existing) {
        skipped++;
        Object.assign(row, { status: 'identical', action: 'none' });
      } else if (dryRun) {
        proposed++;
        Object.assign(row, { status: 'would-import', action: 'dry-run' });
      } else {
        publishSkill(sourcePath, destPath, sourceHash);
        imported++;
        Object.assign(row, { status: 'imported', action: 'copied' });
      }
      if (!dryRun && register) {
        row.registration = 'failed';
        register(destPath);
        row.registration = 'registered';
        registered++;
      }
      results.push(row);
    } catch (error) {
      errors++;
      results.push({ ...row, status: 'error', error: error.message });
    }
  }

  const report = { ok: !errors && !collisions, dryRun, targetDir, totalDiscovered: skills.length, proposed, imported, skipped, collisions, registered, errors, results };
  if (dryRun) report.revision = planRevision(report);
  return report;
}
