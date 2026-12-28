import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MemoryLeaseStore } from '@gregiteen/ssss-cli/leases';
import { bundledSkillIds, bundledSkillManifest, bundledSkillsRoot, projectBundledSkills, verifyBundledProjection, projectionPrefix, sha256 } from '../src/bundled-skills.mjs';
import { registerBundledSkills } from '../src/bundled-registration.mjs';
import { resolveTaskSkills, submitLessonPlacement, applyLessonPlacement } from '../src/task-skills.mjs';
import { runSkillSourceOperation } from '../src/skill-update.mjs';

const host = process.env.TR_PACKAGE_ROOT || path.resolve(import.meta.dirname, '../node_modules/total-recall-brain');
const load = name => import(pathToFileURL(path.join(host, 'src/core', name)).href);
const [registry, optimizer] = await Promise.all([load('skills-registry.mjs'), load('skill-optimizer.mjs')]);

function workspace(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bundled-skills-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

test('the public manifest produces byte- and mode-identical isolated projections and rejects drift', t => {
  const root = workspace(t);
  const manifest = bundledSkillManifest();
  assert.deepEqual(manifest.skills.map(skill => skill.skillId), bundledSkillIds);
  assert.ok(manifest.skills.every(skill => skill.scope === 'global'));
  assert.ok(manifest.skills.every(skill => skill.files.some(file => file.path === 'SKILL.md')));
  const first = path.join(root, 'first');
  const second = path.join(root, 'second');
  assert.throws(() => projectBundledSkills(first, '0'.repeat(64)), /revision changed/);
  assert.equal(fs.existsSync(first), false);
  assert.deepEqual(projectBundledSkills(first, manifest.revision), projectBundledSkills(second, manifest.revision));
  assert.deepEqual(verifyBundledProjection(first, manifest.revision), manifest);
  assert.deepEqual(verifyBundledProjection(second, manifest.revision), manifest);
  assert.throws(() => projectBundledSkills(first, manifest.revision), { code: 'EEXIST' });
  const unexpected = path.join(second, projectionPrefix, 'total-recall', 'memory-vault', 'fixture.md');
  write(unexpected, 'fixture');
  assert.throws(() => verifyBundledProjection(second, manifest.revision), /Unexpected bundled skill path/);
  const changed = path.join(first, projectionPrefix, 'start', 'SKILL.md');
  fs.appendFileSync(changed, '\nAuthor edit\n');
  assert.throws(() => verifyBundledProjection(first, manifest.revision), /content or mode mismatch/);
});

test('bundled registration protects project wrappers, install rows, and a reviewed prior state', async t => {
  const root = workspace(t);
  const brainDir = path.join(root, 'brain');
  const repo = path.join(root, 'private-project');
  const privateSource = path.join(repo, '.agent/skills/start');
  const body = '---\nname: start\ndescription: Private fixture\nrepo_scoped: true\n---\nPrivate wrapper.\n';
  write(path.join(privateSource, 'SKILL.md'), body);
  registry.registerSkill(brainDir, privateSource, { source_type: 'discovered' });
  const original = registry.loadRegistry(brainDir);
  original.installs = [{ skill_id: 'start', repo, path: privateSource, discovered: true, content_hash: original.skills.start.content_hash }];
  const index = registry.saveRegistry(brainDir, original);
  const repoBrain = path.join(repo, '.agent/skills/total-recall');
  registry.registerSkill(repoBrain, privateSource, { authoritative_scope: true });
  const localIndex = registry.resolveRegistryPath(repoBrain);
  const beforeLocal = fs.readFileSync(localIndex, 'utf8');
  const config = { roots: [{ scope: 'global', path: bundledSkillsRoot }] };
  const options = { brainDir, config, registry };
  const before = fs.readFileSync(index, 'utf8');
  await assert.rejects(registerBundledSkills({ ...options, config: { roots: [] } }), /authorized global root/);
  const first = await registerBundledSkills(options);
  assert.equal(first.sources.find(row => row.skillId === 'start').prior.repoScoped, true);
  assert.equal(fs.readFileSync(index, 'utf8'), before);
  const changed = registry.loadRegistry(brainDir);
  changed.skills.start.title = 'Concurrently changed';
  registry.saveRegistry(brainDir, changed);
  await assert.rejects(registerBundledSkills({ ...options, expectedRevision: first.revision }), { code: 'STALE_REVISION' });
  const second = await registerBundledSkills(options);
  const applied = await registerBundledSkills({ ...options, expectedRevision: second.revision });
  assert.equal(applied.status, 'registered');
  assert.deepEqual(registry.loadRegistry(brainDir).installs, original.installs);
  assert.equal(fs.readFileSync(localIndex, 'utf8'), beforeLocal);
  assert.equal(fs.readFileSync(path.join(privateSource, 'SKILL.md'), 'utf8'), body);
  for (const id of bundledSkillIds) {
    const source = await runSkillSourceOperation({ mode: 'export', id, scope: 'global' }, {
      registry, optimizer, config, includeProjections: false, agentDirs: { getGlobalBrainDir: () => brainDir },
    });
    assert.equal(source.source.revision, second.sources.find(row => row.skillId === id).revision);
  }
  const current = await registerBundledSkills(options);
  assert.equal((await registerBundledSkills({ ...options, expectedRevision: current.revision })).status, 'unchanged');
});

test('passive selection delivers two independent native layers and refreshes only the adopted shared subtree', async t => {
  const root = workspace(t);
  const repo = path.join(root, 'work');
  const secondRepo = path.join(root, 'second-work');
  const other = path.join(root, 'other');
  fs.mkdirSync(other);
  const sharedRoot = path.join(root, 'shared');
  const brain = path.join(root, 'brain');
  const writer = 'shared-workflow';
  const source = path.join(sharedRoot, writer);
  const installed = path.join(repo, '.agent/skills', writer);
  const secondInstall = path.join(secondRepo, '.agent/skills', writer);
  write(path.join(source, 'SKILL.md'), '---\nname: shared-workflow\ndescription: Reconcile invoices using double entry.\nrepo_scoped: false\n---\nRead the shared core.\n');
  write(path.join(source, 'core/SKILL.md'), '# Shared procedure\n\nReconcile by invoice.\n');
  write(path.join(source, 'core/references/check.md'), 'Check the invoice.\n');
  write(path.join(installed, 'SKILL.md'), '---\nname: shared-workflow\ndescription: Local accounting wrapper\nrepo_scoped: true\n---\nUse the branch ledger.\n');
  write(path.join(installed, 'references/branch.md'), 'Local reference.\n');
  write(path.join(secondInstall, 'SKILL.md'), '---\nname: shared-workflow\ndescription: Second accounting wrapper\nrepo_scoped: true\n---\nUse the regional ledger.\n');
  write(path.join(secondInstall, 'references/region.md'), 'Regional reference.\n');
  registry.registerSkill(brain, source);
  assert.equal(registry.deploySkill(brain, writer, { repo, routeCore: true }).success, true);
  assert.equal(registry.deploySkill(brain, writer, { repo: secondRepo, routeCore: true }).success, true);
  const wrapper = fs.readFileSync(path.join(installed, 'SKILL.md'));
  const secondWrapper = fs.readFileSync(path.join(secondInstall, 'SKILL.md'));
  const owner = { registry, optimizer, config: { roots: [{ scope: 'global', path: sharedRoot }] },
    agentDirs: { getGlobalBrainDir: () => brain, detectProjectBrain: () => null } };
  const select = (query, projectRoot) => resolveTaskSkills({ query, actions: ['read'], projectRoot }, owner);
  assert.deepEqual(await select('Calculate the sum of 17 and 24', repo), { status: 'ready', skills: [] });
  const initial = (await select('Use the shared workflow', repo)).skills[0];
  assert.deepEqual(initial.layers.map(layer => layer.scope), ['global', 'repository']);
  assert.deepEqual(initial.layers.map(layer => layer.source.path), [path.join(source, 'core'), installed]);
  for (const layer of initial.layers) {
    assert.equal(layer.source.revision, sha256(JSON.stringify(layer.source.files)));
    assert.equal(sha256(layer.content), layer.source.files.find(file => file.path === 'SKILL.md').sha256);
  }
  assert.equal((await select('Use the shared workflow', other)).skills[0].layers, undefined);
  const secondInitial = (await select('Use the shared workflow', secondRepo)).skills[0];
  assert.equal(secondInitial.layers[1].source.path, secondInstall);
  assert.notEqual(secondInitial.layers[1].source.revision, initial.layers[1].source.revision);
  const patch = { expectedRevision: initial.source.revision, provenance: 'owner-plan', before: 'Reconcile by invoice.', after: 'Reconcile by invoice and receipt.' };
  const applied = await runSkillSourceOperation({ mode: 'apply', scope: 'global', id: writer, patch }, owner);
  assert.deepEqual(applied.projections.map(({ path, status, revision }) => [path, status, revision]),
    [installed, secondInstall].map(target => [target, 'refreshed', applied.source.revision]));
  assert.deepEqual(fs.readFileSync(path.join(installed, 'SKILL.md')), wrapper);
  assert.equal(fs.readFileSync(path.join(installed, 'references/branch.md'), 'utf8'), 'Local reference.\n');
  const latest = (await select('Use the shared workflow', repo)).skills[0];
  assert.equal(latest.layers[0].source.revision, applied.source.revision);
  assert.equal(latest.layers[1].source.revision, initial.layers[1].source.revision);
  const secondLatest = (await select('Use the shared workflow', secondRepo)).skills[0];
  assert.equal(secondLatest.layers[0].source.revision, applied.source.revision);
  assert.equal(secondLatest.layers[1].source.revision, secondInitial.layers[1].source.revision);
  assert.deepEqual(fs.readFileSync(path.join(secondInstall, 'SKILL.md')), secondWrapper);
  assert.equal(fs.readFileSync(path.join(secondInstall, 'references/region.md'), 'utf8'), 'Regional reference.\n');
  const localBrain = path.join(repo, '.agent/skills/total-recall');
  registry.registerSkill(localBrain, installed, { authoritative_scope: true });
  const localOwner = { ...owner,
    config: { roots: [...owner.config.roots, { scope: 'repository', path: path.dirname(installed), repoRoot: repo }] },
    agentDirs: { ...owner.agentDirs, detectProjectBrain: target => target === repo ? { projectRoot: repo, brainDir: localBrain } : null },
  };
  const coreBytes = fs.readFileSync(path.join(installed, 'core/SKILL.md'));
  const sharedFile = 'references/check.md';
  const shared = await runSkillSourceOperation({ mode: 'apply', scope: 'global', id: writer,
    patch: { ...patch, expectedRevision: applied.source.revision, path: sharedFile,
      before: 'Check the invoice.', after: 'Check the invoice and receipt.' } }, owner);
  assert.deepEqual(shared.projections.map(row => row.status), ['refreshed', 'refreshed']);
  for (const target of [source, installed, secondInstall]) {
    assert.equal(fs.readFileSync(path.join(target, 'core', sharedFile), 'utf8'), 'Check the invoice and receipt.\n');
  }
  assert.deepEqual(fs.readFileSync(path.join(installed, 'SKILL.md')), wrapper);
  const localPatch = { expectedRevision: latest.layers[1].source.revision, provenance: 'repo-plan',
    path: 'references/branch.md', before: 'Local reference.', after: 'Approved branch reference.' };
  await assert.rejects(runSkillSourceOperation({ mode: 'apply', scope: 'repository', repo, id: writer,
    patch: { ...localPatch, path: `core/${sharedFile}` } }, localOwner), { code: 'PROTECTED_CONTENT' });
  const local = await runSkillSourceOperation({ mode: 'apply', scope: 'repository', repo, id: writer,
    patch: localPatch,
  }, localOwner);
  assert.equal(local.source.view, 'repository-layer');
  assert.notEqual(local.source.revision, latest.layers[1].source.revision);
  assert.deepEqual(fs.readFileSync(path.join(installed, 'core/SKILL.md')), coreBytes);
  assert.deepEqual(fs.readFileSync(path.join(source, 'core/SKILL.md')), coreBytes);
  assert.deepEqual(fs.readFileSync(path.join(secondInstall, 'core/SKILL.md')), coreBytes);
  assert.deepEqual(fs.readFileSync(path.join(installed, 'SKILL.md')), wrapper);
  assert.equal(fs.readFileSync(path.join(installed, localPatch.path), 'utf8'), 'Approved branch reference.\n');
  assert.equal(fs.readFileSync(path.join(secondInstall, 'references/region.md'), 'utf8'), 'Regional reference.\n');
  assert.deepEqual(fs.readFileSync(path.join(secondInstall, 'SKILL.md')), secondWrapper);
  const currentWrapper = fs.readFileSync(path.join(installed, 'SKILL.md'));
  const installEntries = registry.loadRegistry(brain).installs;
  const failStage = { ...owner, registry: { ...registry, copySkillDir(from, staged) {
    registry.copySkillDir(from, staged);
    fs.appendFileSync(path.join(staged, 'SKILL.md'), '\nCorrupted staged copy.\n');
  } } };
  const next = { ...patch, expectedRevision: shared.source.revision, before: patch.after, after: 'Reconcile by receipt.' };
  const rejected = await runSkillSourceOperation({ mode: 'apply', scope: 'global', id: writer, patch: next }, failStage);
  assert.deepEqual(rejected.projections.map(row => row.status), ['conflict', 'conflict']);
  assert.ok(rejected.projections.every(row => /before the swap/.test(row.detail)));
  assert.match(fs.readFileSync(path.join(installed, 'core/SKILL.md'), 'utf8'), /Reconcile by invoice and receipt/);
  assert.deepEqual(registry.loadRegistry(brain).installs, installEntries);
  assert.deepEqual(fs.readFileSync(path.join(installed, 'SKILL.md')), currentWrapper);
  fs.appendFileSync(path.join(installed, 'core/SKILL.md'), 'Unapproved projection edit.\n');
  const conflict = await select('Use the shared workflow', repo);
  assert.equal(conflict.status, 'unavailable');
  assert.match(conflict.detail, /installed hash/);
});

test('lessons record evidence before reviewed apply and replay an applied receipt without changing the source again', async t => {
  const root = workspace(t);
  const brain = path.join(root, 'brain');
  const skills = path.join(root, 'skills');
  const source = path.join(skills, 'pilot');
  const entry = path.join(source, 'SKILL.md');
  write(entry, '---\nname: pilot\ndescription: Manage procedure pilots\nrepo_scoped: false\n---\nReview deliveries.\n');
  registry.registerSkill(brain, source);
  const data = {};
  const owner = { registry, optimizer, config: { roots: [{ scope: 'global', path: skills }] },
    agentDirs: { getGlobalBrainDir: () => brain }, placementLeases: new MemoryLeaseStore(),
    store: { readPluginRecord: () => data, patchPluginRecord: async (_, patch) => Object.assign(data, patch) } };
  const prior = await runSkillSourceOperation({ mode: 'export', scope: 'global', id: 'pilot' }, owner);
  const id = 'a'.repeat(64);
  const proposal = { id, target: { skillId: 'pilot', scope: 'global', revision: prior.source.revision },
    placement: { kind: 'skill', skillId: 'pilot', scope: 'global' },
    evidence: { sourceRef: 'fixture-session', quote: 'Review delivery receipts.' }, directive: 'Require the saved receipt.' };
  assert.deepEqual(await submitLessonPlacement(proposal, owner), { status: 'submitted', receiptId: id });
  assert.equal(fs.readFileSync(entry, 'utf8'), prior.content);
  assert.equal(data.skill_placements[id].evidence.quote, undefined);
  const patch = { expectedRevision: prior.source.revision, before: 'Review deliveries.', after: 'Review delivery receipts.' };
  const applied = await applyLessonPlacement(id, patch, root, owner);
  assert.equal(applied.status, 'applied');
  assert.equal(applied.result.source.revision, (await runSkillSourceOperation({ mode: 'export', scope: 'global', id: 'pilot' }, owner)).source.revision);
  assert.equal((await submitLessonPlacement(proposal, owner)).status, 'applied');
  assert.equal((await submitLessonPlacement({ ...proposal, directive: 'Conflicting text' }, owner)).status, 'conflict');

  const relativePath = 'references/review.md';
  const reference = path.join(source, relativePath);
  write(reference, 'Review delivery receipts.\n');
  const current = await runSkillSourceOperation({ mode: 'export', scope: 'global', id: 'pilot' }, owner);
  const followup = { ...proposal, id: 'b'.repeat(64), target: { ...proposal.target, revision: current.source.revision } };
  assert.equal((await submitLessonPlacement(followup, owner)).status, 'submitted');
  const secondary = { expectedRevision: current.source.revision, path: relativePath,
    before: 'Review delivery receipts.', after: 'Review and retain delivery receipts.' };
  const interrupted = { ...owner, registry: { ...registry, saveRegistry() { throw new Error('Registry unavailable'); } } };
  await assert.rejects(applyLessonPlacement(followup.id, secondary, root, interrupted), /Registry unavailable/);
  assert.equal((await applyLessonPlacement(followup.id, { ...secondary, path: 'SKILL.md' }, root, owner)).status, 'conflict');
  assert.equal((await applyLessonPlacement(followup.id, secondary, root, owner)).status, 'applied');
  assert.equal(fs.readFileSync(entry, 'utf8'), current.content);
  assert.equal(fs.readFileSync(reference, 'utf8'), secondary.after + '\n');
});
