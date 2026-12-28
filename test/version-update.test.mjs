import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runOperation } from '../cli.mjs';
import { runSkillSourceOperation } from '../src/skill-update.mjs';
import { compareSemver, parseSemver, parseVersionArgs } from '../src/version-update.mjs';

const packageRoot = process.env.TR_PACKAGE_ROOT || path.join(import.meta.dirname, '../node_modules/total-recall-brain');
const load = file => import(pathToFileURL(path.join(packageRoot, 'src/core', file)).href);
const [registry, optimizer] = await Promise.all([load('skills-registry.mjs'), load('skill-optimizer.mjs')]);

const layouts = {
  metadata: ['---', 'name: example', 'description: Fixture', 'metadata:', '  version: "0.5.43"', '  source: fixture', 'repo_scoped: false', '---', '', '# Example', '', 'Body text.', ''],
  top: ['---', 'name: example', 'description: Fixture', 'version: 1.0.0', 'repo_scoped: false', '---', '', '# Example', '', 'Body text.', ''],
  none: ['---', 'name: example', 'description: Fixture', 'repo_scoped: false', '---', '', '# Example', '', 'Body text.', ''],
};

function fixture(t, layout = 'metadata', eol = '\n') {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'skill-version-')));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const agent = path.join(temp, 'agent');
  const brain = path.join(agent, 'skills', 'total-recall');
  const root = path.join(agent, 'skills');
  const source = path.join(root, 'example');
  const entrypoint = path.join(source, 'SKILL.md');
  const original = (layouts[layout] ?? layout).join(eol);
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(entrypoint, original, { mode: 0o640 });
  registry.registerSkill(brain, source, { source: 'original-source', source_type: 'path', authoritative_scope: true });
  const options = { registry, optimizer, config: { roots: [{ scope: 'global', path: root }] },
    agentDirs: { getGlobalBrainDir: () => brain, detectProjectBrain: () => null } };
  const run = (mode, extra = {}) => runSkillSourceOperation({ mode, id: 'example', scope: 'global', ...extra }, options);
  const revision = async () => (await run('export')).source.revision;
  return { temp, agent, brain, source, entrypoint, original, options, run, revision };
}

const bump = async (f, version, extra = {}) =>
  f.run('version-apply', { version, expectedRevision: await f.revision(), provenance: 'release', ...extra });

test('bumps metadata.version and preserves every other byte', async t => {
  const f = fixture(t);
  const applied = await bump(f, '0.5.44');
  assert.equal(applied.status, 'applied');
  assert.deepEqual(applied.version, { before: '0.5.43', after: '0.5.44', layout: 'metadata.version' });
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original.replace('"0.5.43"', '"0.5.44"'));
  assert.equal(fs.statSync(f.entrypoint).mode & 0o777, 0o640);
  assert.equal(applied.source.revision, await f.revision());
});

test('bumps the top-level version and keeps CRLF line endings', async t => {
  const f = fixture(t, 'top', '\r\n');
  const applied = await bump(f, '1.0.1');
  assert.equal(applied.version.layout, 'version');
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original.replace('version: 1.0.0', 'version: 1.0.1'));
});

test('bumps a repository-authorized canonical skill', async t => {
  const f = fixture(t, [...layouts.top.slice(0, 4), 'repo_scoped: true', ...layouts.top.slice(5)]);
  const repo = f.temp;
  const config = { roots: [{ scope: 'repository', path: path.dirname(f.source), repoRoot: repo }] };
  const agentDirs = { ...f.options.agentDirs, detectProjectBrain: () => ({ projectRoot: repo, brainDir: f.brain }) };
  const run = (mode, options = {}) => runSkillSourceOperation({ mode, id: 'example', scope: 'repository', repo, ...options },
    { ...f.options, config, agentDirs });
  const exported = await run('export');
  const saved = await run('version-apply', { expectedRevision: exported.source.revision, version: '1.0.1', provenance: 'Repository release' });
  assert.equal(saved.status, 'applied');
  assert.equal(saved.receipt.scope, 'repository');
  assert.equal(saved.source.repository, repo);
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original.replace('version: 1.0.0', 'version: 1.0.1'));
  const coreFile = path.join(f.source, 'core/SKILL.md');
  fs.mkdirSync(path.dirname(coreFile));
  fs.writeFileSync(coreFile, 'Managed shared guidance.\n');
  registry.registerSkill(f.brain, f.source, { authoritative_scope: true });
  const layered = await run('export');
  const bumped = await run('version-apply', { expectedRevision: layered.source.revision, version: '1.0.2', provenance: 'Layered release' });
  assert.equal(bumped.source.view, 'repository-layer');
  assert.equal(registry.loadRegistry(f.brain).skills.example.repo_hash, registry.hashSkillLayer(f.source, 'repo'));
  assert.equal(fs.readFileSync(coreFile, 'utf8'), 'Managed shared guidance.\n');
});

test('adds metadata.version when the skill has none', async t => {
  const f = fixture(t, 'none');
  const applied = await bump(f, '0.1.0');
  assert.deepEqual(applied.version, { before: null, after: '0.1.0', layout: 'metadata.version' });
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original.replace('repo_scoped: false\n---', 'repo_scoped: false\nmetadata:\n  version: "0.1.0"\n---'));
});

test('updates the native version field and preserves comments and nested keys', async t => {
  const f = fixture(t, [
    '---', 'name: example', 'description: Fixture', 'version: 0.2.0',
    'metadata: {source: {version: older}, "version": "1.0.0"} # keep', '---', '', 'Body text.', '',
  ]);
  await assert.rejects(bump(f, '0.6.0'), { code: 'VERSION_DOWNGRADE' });
  await bump(f, '1.0.1');
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original.replace('"1.0.0"', '"1.0.1"'));
});

test('retains comments, formatting and mixed newlines outside the version value', async t => {
  const f = fixture(t, [
    '---\r', 'name: example', 'description: Fixture', "version:    '1.0.0'  # keep\r",
    'metadata:', '    source: path\r', '---', '', 'Body text.', '',
  ]);
  await assert.rejects(bump(f, '0.6.0'), { code: 'VERSION_DOWNGRADE' });
  await bump(f, '1.0.1');
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original.replace("'1.0.0'", "'1.0.1'"));
});

test('updates a block scalar version and retains its comment', async t => {
  const f = fixture(t, ['---', 'name: example', 'description: Fixture', 'version: >- # note', '  1.0.0', 'source: path', '---', '', 'Body text.', '']);
  await bump(f, '1.0.1');
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original.replace('>- # note\n  1.0.0', '"1.0.1" # note'));
});

test('adds a version to existing metadata using its mapping layout', async t => {
  const head = ['---', 'name: example', 'description: Fixture'];
  const tail = ['---', '', 'Body text.', ''];
  const flow = fixture(t, [...head, 'metadata: {source: current}', ...tail]);
  await bump(flow, '1.0.1');
  assert.equal(fs.readFileSync(flow.entrypoint, 'utf8'), flow.original.replace('{source:', '{version: "1.0.1", source:'));
  const block = fixture(t, [...head, 'metadata:', '    source: current', ...tail]);
  await bump(block, '1.0.1');
  assert.equal(fs.readFileSync(block.entrypoint, 'utf8'), block.original.replace('    source:', '    version: "1.0.1"\n    source:'));
});

test('refuses changing a version anchor when another field aliases it', async t => {
  const f = fixture(t, ['---', 'name: example', 'description: Fixture', 'version: &release 1.0.0', 'source: *release', '---', '', 'Body text.', '']);
  await assert.rejects(bump(f, '1.0.1'), { code: 'PROTECTED_CONTENT' });
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
});

test('records a receipt with provenance and bumps the registry hash', async t => {
  const f = fixture(t);
  const previous = await f.revision();
  const applied = await bump(f, '0.6.0', { provenance: 'Metaharness release' });
  assert.equal(applied.receipt.provenance, 'Metaharness release');
  assert.equal(applied.provenance, 'Metaharness release');
  assert.match(applied.receipt.id, /^[a-f0-9]{32}$/);
  assert.equal(applied.receipt.previousRevision, previous);
  assert.equal(applied.receipt.revision, applied.source.revision);
  assert.deepEqual(applied.receipt.change, { path: 'SKILL.md', field: 'metadata.version', before: '0.5.43', after: '0.6.0' });
  const row = registry.loadRegistry(f.brain).skills.example;
  assert.equal(row.content_hash, registry.hashSkillContent(f.source));
  assert.equal(row.version, '0.6.0');
  assert.deepEqual(row.update_receipts, [applied.receipt]);
  assert.deepEqual((await f.run('export')).receipts, [applied.receipt]);
});

test('a registry save failure rolls back the version and leaves no receipt', async t => {
  const f = fixture(t);
  await assert.rejects(runSkillSourceOperation({
    mode: 'version-apply', id: 'example', scope: 'global', version: '0.5.44',
    expectedRevision: await f.revision(), provenance: 'release',
  }, { ...f.options, registry: { ...registry, saveRegistry: () => { throw new Error('test save failure'); } } }), /test save failure/);
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
  assert.deepEqual((await f.run('export')).receipts, []);
});

test('policy: equal version is unchanged, a downgrade is refused', async t => {
  const f = fixture(t);
  const same = await bump(f, '0.5.43');
  assert.equal(same.status, 'unchanged');
  const samePrecedence = await bump(f, '0.5.43+build.2');
  assert.equal(samePrecedence.status, 'unchanged');
  assert.equal(samePrecedence.version.after, '0.5.43');
  assert.deepEqual((await f.run('export')).receipts, []);
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
  await assert.rejects(bump(f, '0.5.42'), { code: 'VERSION_DOWNGRADE' });
  await assert.rejects(bump(f, '0.5.43-rc.1'), { code: 'VERSION_DOWNGRADE' });
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
  assert.ok(compareSemver('1.0.0', '1.0.0-rc.1') > 0 && compareSemver('1.0.0-alpha.2', '1.0.0-alpha.10') < 0);
  assert.ok(compareSemver('9007199254740993.0.0', '9007199254740992.0.0') > 0);
  assert.ok(compareSemver('1.0.0-9007199254740993', '1.0.0-9007199254740992') > 0);
});

test('refuses invalid semver and writes nothing', async t => {
  const f = fixture(t);
  for (const version of ['1.2', 'v1.2.3', '01.2.3', '1.2.3.4', '1.2.3-01', '1.2.3\n', '', 'latest']) {
    await assert.rejects(bump(f, version), { code: 'INVALID_VERSION' }, version);
  }
  assert.equal(parseSemver('1.2.3-beta.1+build.5').pre.length, 2);
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
});

test('refuses a stale expected revision', async t => {
  const f = fixture(t);
  const stale = await f.revision();
  await bump(f, '0.5.44');
  await assert.rejects(f.run('version-apply', { version: '0.5.45', expectedRevision: stale, provenance: 'release' }), { code: 'STALE_REVISION' });
  assert.match(fs.readFileSync(f.entrypoint, 'utf8'), /0\.5\.44/);
});

test('refuses registered source drift with a current exported revision', async t => {
  const f = fixture(t);
  const index = registry.resolveRegistryPath(f.brain);
  const before = fs.readFileSync(index);
  fs.writeFileSync(path.join(f.source, 'reference.md'), 'An unregistered change.\n');
  const expectedRevision = await f.revision();
  const preview = await f.run('version-preview', { version: '0.5.44', expectedRevision });
  assert.equal(preview.reasons[0].code, 'SOURCE_DRIFT');
  assert.equal(preview.proposedRevision, null);
  assert.deepEqual(preview.version, { before: '0.5.43', after: '0.5.44', layout: 'metadata.version' });
  await assert.rejects(bump(f, '0.5.44'), { code: 'SOURCE_DRIFT' });
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
  assert.deepEqual(fs.readFileSync(index), before);
});

test('accepts a verified shared refresh and rejects concurrent changes to that layer', async t => {
  const f = fixture(t, [...layouts.top.slice(0, 4), 'repo_scoped: true', ...layouts.top.slice(5)]);
  const core = path.join(f.source, 'core');
  const coreFile = path.join(core, 'SKILL.md');
  fs.mkdirSync(core);
  fs.writeFileSync(coreFile, 'Original shared guidance.\n');
  registry.registerSkill(f.brain, f.source, { authoritative_scope: true });

  fs.writeFileSync(coreFile, 'Recorded shared refresh.\n');
  const record = registry.loadRegistry(f.brain);
  record.installs.push({ skill_id: 'example', path: f.source, layered: true,
    core_hash: registry.hashSkillLayer(f.source, 'core'), repo_hash: registry.hashSkillLayer(f.source, 'repo') });
  registry.saveRegistry(f.brain, record);
  const options = {
    ...f.options,
    config: { roots: [{ scope: 'repository', path: path.dirname(f.source), repoRoot: f.temp }] },
    agentDirs: { ...f.options.agentDirs, detectProjectBrain: () => ({ projectRoot: f.temp, brainDir: f.brain }) },
  };
  const request = { id: 'example', scope: 'repository', repo: f.temp };
  const exported = await runSkillSourceOperation({ ...request, mode: 'export' }, options);
  const bumpRequest = { ...request, mode: 'version-apply', expectedRevision: exported.source.revision,
    version: '1.0.1', provenance: 'Repository release' };

  for (const changeDuringRead of [2, 3]) {
    let reads = 0;
    const racingRegistry = { ...registry, readSkillPackage(directory, readOptions) {
      if (directory === f.source && ++reads === changeDuringRead) fs.writeFileSync(coreFile, 'Concurrent shared change.\n');
      return registry.readSkillPackage(directory, readOptions);
    } };
    await assert.rejects(runSkillSourceOperation(bumpRequest, { ...options, registry: racingRegistry }),
      { code: 'STALE_REVISION' });
    assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
    assert.equal(fs.readFileSync(coreFile, 'utf8'), 'Concurrent shared change.\n');
    assert.deepEqual(registry.loadRegistry(f.brain).skills.example.update_receipts, undefined);
    fs.writeFileSync(coreFile, 'Recorded shared refresh.\n');
  }

  const applied = await runSkillSourceOperation(bumpRequest, options);
  assert.equal(applied.status, 'applied');
  assert.equal(applied.receipt.provenance, 'Repository release');
  assert.equal(fs.readFileSync(coreFile, 'utf8'), 'Recorded shared refresh.\n');
});

test('preview shows before, after, revision and writes nothing', async t => {
  const f = fixture(t);
  const index = registry.resolveRegistryPath(f.brain);
  const registryBefore = fs.readFileSync(index, 'utf8');
  const expectedRevision = await f.revision();
  const preview = await f.run('version-preview', { version: '0.5.44', expectedRevision });
  assert.equal(preview.status, 'preview');
  assert.deepEqual(preview.version, { before: '0.5.43', after: '0.5.44', layout: 'metadata.version' });
  assert.notEqual(preview.proposedRevision, expectedRevision);
  assert.deepEqual(preview.reasons, []);
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
  assert.equal(fs.readFileSync(index, 'utf8'), registryBefore);
  const applied = await f.run('version-apply', { version: '0.5.44', expectedRevision, provenance: 'p' });
  assert.equal(applied.source.revision, preview.proposedRevision);
});

test('preview reports refusal reasons instead of writing', async t => {
  const f = fixture(t);
  const expectedRevision = await f.revision();
  const down = await f.run('version-preview', { version: '0.1.0', expectedRevision });
  assert.equal(down.status, 'refused');
  assert.equal(down.ok, false);
  assert.equal(down.reasons[0].code, 'VERSION_DOWNGRADE');
  assert.equal(down.proposedRevision, null);
  const bad = await f.run('version-preview', { version: 'nope', expectedRevision });
  assert.equal(bad.reasons[0].code, 'INVALID_VERSION');
  const stale = await f.run('version-preview', { version: '0.5.44', expectedRevision: 'a'.repeat(64) });
  assert.equal(stale.reasons[0].code, 'STALE_REVISION');
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
});

test('a description change is refused with PROTECTED_CONTENT and writes nothing', async t => {
  const f = fixture(t);
  const expectedRevision = await f.revision();
  await assert.rejects(f.run('apply', { patch: { before: 'description: Fixture', after: 'description: Changed', provenance: 'x', expectedRevision } }),
    { code: 'PROTECTED_CONTENT' });
  // A version patch that smuggles the description through update-apply is refused the same way.
  await assert.rejects(f.run('apply', { patch: { before: 'name: example\ndescription: Fixture', after: 'name: example\ndescription: Fixture 2', provenance: 'x', expectedRevision } }),
    { code: 'PROTECTED_CONTENT' });
  assert.throws(() => parseVersionArgs(['example', '--scope', 'global', '--description', 'Changed'], { apply: true }), { code: 'PROTECTED_CONTENT' });
  assert.throws(() => parseVersionArgs(['example', '--name', 'other'], { apply: false }), { code: 'PROTECTED_CONTENT' });
  assert.throws(() => parseVersionArgs(['example', '--other-field', 'other'], { apply: false }), { code: 'PROTECTED_CONTENT' });
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
});

test('a body-only change is refused by version-apply arguments', async t => {
  const f = fixture(t);
  assert.throws(() => parseVersionArgs(['example', '--scope', 'global', '--body', 'x', '--version', '1.0.0'], { apply: true }), { code: 'PROTECTED_CONTENT' });
  assert.throws(() => parseVersionArgs(['example', '--scope', 'global', '--version', '1.0.0', '--expected-revision', 'a'.repeat(64)], { apply: true }), { code: 'INVALID_REQUEST' });
  await assert.rejects(bump(f, '0.5.44', { patch: { before: 'Body text.', after: 'Edited text.' } }), { code: 'PROTECTED_CONTENT' });
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
  const applied = await bump(f, '0.5.44');
  assert.ok(fs.readFileSync(f.entrypoint, 'utf8').endsWith('Body text.\n'));
  assert.equal(applied.change.field, 'metadata.version');
});

test('CLI version-preview and version-apply are wired through the handler', async t => {
  const f = fixture(t);
  const oldAgent = process.env.AGENT_DIR;
  process.env.AGENT_DIR = f.agent;
  t.after(() => { if (oldAgent === undefined) delete process.env.AGENT_DIR; else process.env.AGENT_DIR = oldAgent; });
  const logs = t.mock.method(console, 'log', () => {});
  const record = { optimizer_config: f.options.config, task_nodes: { optimize: 'fixture-mini' } };
  const core = [{ getPlugin: () => ({ valid: true }) }, { readPluginRecord: () => record },
    { getMeshSelf: () => ({ hostname: 'fixture-mini' }) }, optimizer];
  const cli = async (command, ...args) => {
    await runOperation(['node', 'total-recall', 'skill-manager', command, 'example', '--scope', 'global', ...args, '--json'], { core, packageRoot });
    return JSON.parse(logs.mock.calls.at(-1).arguments[0]);
  };
  const revision = await f.revision();
  const preview = await cli('version-preview', '--version', '0.5.44', '--expected-revision', revision);
  assert.equal(preview.status, 'preview');
  assert.equal(fs.readFileSync(f.entrypoint, 'utf8'), f.original);
  await assert.rejects(cli('version-apply', '--version', '0.5.44', '--expected-revision', revision), { code: 'INVALID_REQUEST' });
  const applied = await cli('version-apply', '--version', '0.5.44', '--expected-revision', revision, '--provenance', 'Metaharness 0.5.44 release');
  assert.equal(applied.receipt.provenance, 'Metaharness 0.5.44 release');
  assert.match(fs.readFileSync(f.entrypoint, 'utf8'), /"0\.5\.44"/);
});
