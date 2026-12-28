import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runOperation } from '../cli.mjs';
import { runSkillSourceOperation } from '../src/skill-update.mjs';

const packageRoot = process.env.TR_PACKAGE_ROOT || path.join(import.meta.dirname, '../node_modules/total-recall-brain');
const load = file => import(pathToFileURL(path.join(packageRoot, 'src/core', file)).href);
const [registry, optimizer] = await Promise.all([load('skills-registry.mjs'), load('skill-optimizer.mjs')]);
const before = 'Record the approved scope.';
const after = 'Record the approved scope and the saved source revision.';
const provenance = 'EXAMPLE_PRD.md#acceptance';

function fixture(t, scope = 'global') {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'skill-update-')));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const repo = path.join(temp, 'project');
  const agent = path.join(temp, 'agent');
  const brain = path.join(agent, 'skills', 'total-recall');
  const root = path.join(scope === 'global' ? agent : repo, 'skills');
  const source = path.join(root, 'example');
  const entrypoint = path.join(source, 'SKILL.md');
  const reference = path.join(source, 'reference.md');
  const original = [
    '---', 'name: example', 'description: Fixture', `repo_scoped: ${scope === 'repository'}`, '---', '',
    '# Example', '', before, '', '<!-- BEGIN INJECTED MEMORY -->', 'Preserve this block.',
    '<!-- END INJECTED MEMORY -->', '', 'Preserve this authored paragraph.', '',
    '<!-- total-recall:platform-distribution:v1 -->', 'Read the platform core.',
    '<!-- /total-recall:platform-distribution:v1 -->', '',
    '<!-- total-recall:managed-core-route:v1 -->', 'Read the [maintained portable core](core/SKILL.md).', '',
  ].join('\r\n');
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(entrypoint, original, { mode: 0o740 });
  fs.writeFileSync(reference, 'Original support file\n');
  fs.writeFileSync(path.join(source, '.env'), 'Fixture state outside the export');
  registry.registerSkill(brain, source, { source: 'original-source', source_type: 'path', authoritative_scope: true });
  const repoArg = scope === 'repository' ? { repo } : {};
  const config = { roots: [{ scope, path: root, ...(repoArg.repo && { repoRoot: repo }) }] };
  const options = { registry, optimizer, config,
    agentDirs: { getGlobalBrainDir: () => brain, detectProjectBrain: () => null } };
  const run = (mode, patch, override = {}, opts = options) =>
    runSkillSourceOperation({ mode, id: 'example', scope, ...repoArg, patch, ...override }, opts);
  const patch = revision => ({ before, after, provenance, expectedRevision: revision });
  return { temp, repo, agent, brain, source, entrypoint, reference, original, options, run, patch };
}

test('exports, previews and applies through the native registry and CLI handler', async t => {
  const f = fixture(t);
  const copy = path.join(f.repo, 'installed');
  const linked = path.join(f.repo, 'linked');
  const missing = path.join(f.repo, 'absent');
  fs.mkdirSync(f.repo);
  registry.copySkillDir(f.source, copy);
  fs.symlinkSync(f.source, linked);
  const catalog = registry.loadRegistry(f.brain);
  const originalEntry = catalog.skills.example;
  catalog.installs = [copy, linked, missing].map(p => ({
    path: p, repo: f.repo, skill_id: 'example', registry_hash: originalEntry.content_hash, content_hash: originalEntry.content_hash,
  }));
  const index = registry.saveRegistry(f.brain, catalog);
  const beforeRegistry = fs.readFileSync(index, 'utf8');

  const oldAgent = process.env.AGENT_DIR;
  process.env.AGENT_DIR = f.agent;
  t.after(() => {
    if (oldAgent === undefined) delete process.env.AGENT_DIR;
    else process.env.AGENT_DIR = oldAgent;
  });
  const logs = t.mock.method(console, 'log', () => {});
  const record = { optimizer_config: f.options.config, task_nodes: { optimize: 'fixture-mini' } };
  const core = [{ getPlugin: () => ({ valid: true }) }, { readPluginRecord: () => record },
    { getMeshSelf: () => ({ hostname: 'fixture-mini' }) }, optimizer];
  const cli = async (command, ...args) => {
    await runOperation(['node', 'total-recall', 'skill-manager', command, 'example', '--scope', 'global', ...args, '--json'],
      { core, packageRoot });
    return JSON.parse(logs.mock.calls.at(-1).arguments[0]);
  };

  const exported = await cli('export');
  assert.equal(exported.content, f.original);
  assert.deepEqual(exported.source.files.map(file => file.path), ['reference.md', 'SKILL.md']);
  assert.deepEqual(exported.projections.map(item => item.status), ['current', 'linked', 'missing']);
  const patchFile = path.join(f.temp, 'edit.json');
  fs.writeFileSync(patchFile, JSON.stringify(f.patch(exported.source.revision)));
  const preview = await cli('update', '--patch', patchFile);
  assert.equal(preview.status, 'preview');
  assert.deepEqual(preview.change, { path: 'SKILL.md', line: 9, before, after });
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
  assert.equal(fs.readFileSync(index, 'utf8'), beforeRegistry);
  assert.deepEqual(fs.readdirSync(path.dirname(index)), ['index.yaml']);

  const applied = await cli('update-apply', '--patch', patchFile);
  assert.equal(applied.status, 'applied');
  assert.equal(applied.provenance, provenance);
  assert.equal(applied.source.revision, preview.proposedRevision);
  assert.equal(applied.previousRevision, exported.source.revision);
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original.replace(before, after));
  assert.equal(fs.statSync(f.entrypoint).mode & 0o777, 0o740);
  assert.equal(fs.readFileSync(f.reference, 'utf8'), 'Original support file\n');
  assert.equal(fs.readFileSync(path.join(copy, 'SKILL.md'), 'utf8'), f.original);
  assert.deepEqual(applied.projections.map(item => item.status), ['stale', 'linked', 'missing']);
  assert.equal(applied.projections[1].revision, applied.source.revision);
  const saved = registry.loadRegistry(f.brain);
  assert.deepEqual(saved.installs, catalog.installs);
  assert.equal(applied.receipt.provenance, provenance);
  assert.deepEqual(applied.receipt.change, { path: 'SKILL.md', line: 9 });
  assert.deepEqual(saved.skills.example, { ...originalEntry, updated_at: saved.skills.example.updated_at,
    content_hash: registry.hashSkillContent(f.source), update_receipts: [applied.receipt] });
  assert.equal(applied.source.registryHash, saved.skills.example.content_hash);
  assert.equal((await cli('export')).projections[0].status, 'stale');
  await assert.rejects(cli('update-apply', '--patch', patchFile), { code: 'STALE_REVISION' });

  const relativePath = 'prompts/verify.md';
  const target = path.join(f.source, relativePath);
  fs.mkdirSync(path.dirname(target));
  const authored = '\uFEFF---\r\ntitle: Verify\r\n---\r\n\r\n# Checklist\r\nReview this result.\r\n';
  fs.writeFileSync(target, authored, { mode: 0o740 });
  const current = await cli('export');
  const currentIndex = fs.readFileSync(index);
  const secondary = { ...f.patch(current.source.revision), path: relativePath,
    before: 'Review this result.', after: 'Review the recorded result.' };
  fs.writeFileSync(patchFile, JSON.stringify(secondary));
  const secondaryPreview = await cli('update', '--patch', patchFile);
  assert.equal(secondaryPreview.status, 'preview');
  assert.deepEqual(secondaryPreview.change, { path: relativePath, line: 6, before: secondary.before, after: secondary.after });
  assert.equal(fs.readFileSync(target, 'utf8'), authored);
  assert.deepEqual(fs.readFileSync(index), currentIndex);
  const secondaryApply = await cli('update-apply', '--patch', patchFile);
  assert.equal(secondaryApply.status, 'applied');
  assert.equal(secondaryApply.source.revision, secondaryPreview.proposedRevision);
  const readback = await cli('export');
  assert.equal(readback.source.revision, secondaryApply.source.revision);
  assert.deepEqual(readback.receipts, [applied.receipt, secondaryApply.receipt]);
  assert.equal(fs.readFileSync(target, 'utf8'), authored.replace(secondary.before, secondary.after));
  assert.equal(fs.statSync(target).mode & 0o777, 0o740);
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original.replace(before, after));
  assert.equal(secondaryApply.source.registryHash, registry.hashSkillContent(f.source));
  const savedIndex = fs.readFileSync(index);
  await assert.rejects(cli('update-apply', '--patch', patchFile), { code: 'STALE_REVISION' });
  assert.deepEqual(fs.readFileSync(index), savedIndex);
});

test('rejects stale supporting files, ambiguous text and edits to protected content', async t => {
  const f = fixture(t);
  const first = await f.run('export');
  fs.appendFileSync(f.reference, 'Updated outside the command.');
  await assert.rejects(f.run('apply', f.patch(first.source.revision)), { code: 'STALE_REVISION' });
  const current = await f.run('export');
  const patch = f.patch(current.source.revision);
  await assert.rejects(f.run('apply', { ...patch, before: 'Preserve' }), { code: 'EDIT_CONFLICT' });
  await assert.rejects(f.run('apply', { ...patch, before: 'repo_scoped: false', after: 'repo_scoped: true' }), { code: 'PROTECTED_CONTENT' });
  await assert.rejects(f.run('apply', { ...patch, before: 'Preserve this block.' }), { code: 'PROTECTED_CONTENT' });
  await assert.rejects(f.run('apply', { ...patch, before: 'Read the platform core.' }), { code: 'PROTECTED_CONTENT' });
  await assert.rejects(f.run('apply', { ...patch, before: 'core/SKILL.md' }), { code: 'PROTECTED_CONTENT' });
  await assert.rejects(f.run('apply', { ...patch, after: '<!-- total-recall:new -->' }), { code: 'PROTECTED_CONTENT' });
  const index = registry.resolveRegistryPath(f.brain);
  const originalIndex = fs.readFileSync(index, 'utf8');
  assert.equal((await f.run('apply', { ...patch, after: before })).status, 'unchanged');
  assert.equal(fs.readFileSync(index, 'utf8'), originalIndex);
  assert.deepEqual(fs.readdirSync(path.dirname(index)), ['index.yaml']);
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
});

test('requires registered and authorized scope and refuses links inside the canonical package', async t => {
  const f = fixture(t, 'repository');
  const other = path.join(f.temp, 'other-repo');
  fs.mkdirSync(other);
  const exported = await f.run('export');
  const patch = f.patch(exported.source.revision);
  await assert.rejects(f.run('apply', patch, { repo: other }), { code: 'UNAUTHORIZED_SCOPE' });
  await assert.rejects(f.run('apply', patch, { repo: undefined, scope: 'global' }), { code: 'UNAUTHORIZED_SCOPE' });
  const unregistered = path.join(path.dirname(f.source), 'other');
  registry.copySkillDir(f.source, unregistered);
  await assert.rejects(f.run('apply', patch, { id: 'other' }), { code: 'SOURCE_NOT_REGISTERED' });
  fs.symlinkSync(path.join(unregistered, 'reference.md'), path.join(f.source, 'linked-reference.md'));
  await assert.rejects(f.run('apply', patch), /contains a symlink/);
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
  fs.unlinkSync(path.join(f.source, 'linked-reference.md'));
  assert.equal((await f.run('apply', patch)).source.repository, f.repo);
});

test('refuses paths outside authored package text and rejects stale secondary edits without a registry write', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.source, 'core'));
  fs.writeFileSync(path.join(f.source, 'core/SKILL.md'), 'Original support file\n');
  fs.writeFileSync(path.join(f.source, 'binary.dat'), Buffer.from([255, 0, 128]));
  fs.appendFileSync(f.reference, '<!-- BEGIN INJECTED MEMORY -->\nPreserve this block.\n<!-- END INJECTED MEMORY -->\n');
  const exported = await f.run('export');
  const index = registry.resolveRegistryPath(f.brain);
  const originalIndex = fs.readFileSync(index);
  const originalReference = fs.readFileSync(f.reference);
  const patch = { ...f.patch(exported.source.revision), path: 'reference.md', before: 'Original support file' };
  for (const path of [null, '', '../reference.md', 'core/../reference.md', '/reference.md', './reference.md',
    'a//reference.md', 'a\\reference.md', 'C:reference.md', 'reference.md\0']) {
    await assert.rejects(f.run('preview', { ...patch, path }), { code: 'INVALID_REQUEST' });
  }
  for (const path of ['core/SKILL.md', '.platform-distribution.json', 'binary.dat']) {
    await assert.rejects(f.run('apply', { ...patch, path }), { code: 'PROTECTED_CONTENT' });
  }
  for (const path of ['.env', 'REFERENCE.md', 'missing.md']) {
    await assert.rejects(f.run('apply', { ...patch, path }), { code: 'SOURCE_MISSING' });
  }
  await assert.rejects(f.run('apply', { ...patch, before: 'Preserve this block.' }), { code: 'PROTECTED_CONTENT' });
  const linked = path.join(f.source, 'alias');
  fs.symlinkSync(f.source, linked);
  await assert.rejects(f.run('apply', { ...patch, path: 'alias/reference.md' }), /contains a symlink/);
  fs.unlinkSync(linked);
  fs.appendFileSync(f.entrypoint, 'Concurrent entrypoint edit.');
  await assert.rejects(f.run('apply', patch), { code: 'STALE_REVISION' });
  assert.deepEqual(fs.readFileSync(index), originalIndex);
  assert.deepEqual(fs.readFileSync(f.reference), originalReference);
});

test('competing edits cannot replace each other and a registry failure restores the source', async t => {
  const f = fixture(t);
  const exported = await f.run('export');
  const patch = f.patch(exported.source.revision);
  const failing = { ...f.options, registry: { ...registry, saveRegistry: () => { throw Error('Registry write failed'); } } };
  await assert.rejects(f.run('apply', patch, {}, failing), /Registry write failed/);
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
  await assert.rejects(f.run('apply', { ...patch, path: 'reference.md', before: 'Original support file' }, {}, failing), /Registry write failed/);
  assert.equal(fs.readFileSync(f.reference, 'utf8'), 'Original support file\n');
  const competing = await Promise.allSettled([f.run('apply', patch), f.run('apply', { ...patch, after: 'Competing edit.' })]);
  assert.equal(competing.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(competing.find(result => result.status === 'rejected').reason.message, /Lease conflict|revision changed/);
  assert.equal((await f.run('export')).source.revision, competing.find(result => result.status === 'fulfilled').value.source.revision);
});
