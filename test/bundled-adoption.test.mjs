import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { adoptBundledSkills } from '../src/bundled-adoption.mjs';
import { sha256, sourceManifest } from '../src/bundled-skills.mjs';
import { runSkillSourceOperation } from '../src/skill-update.mjs';

const host = process.env.TR_PACKAGE_ROOT || path.resolve(import.meta.dirname, '../node_modules/total-recall-brain');
const load = name => import(pathToFileURL(path.join(host, 'src/core', name)).href);
const [registry, optimizer] = await Promise.all([load('skills-registry.mjs'), load('skill-optimizer.mjs')]);
const body = text => `---\nname: start\ndescription: Start the project\nrepo_scoped: false\n---\n${text}\n`;

function write(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sm-adoption-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const brain = path.join(root, 'brain');
  const bundledRoot = path.join(root, 'skills');
  const source = path.join(bundledRoot, 'start');
  write(path.join(source, 'SKILL.md'), body('Run the shared readiness check.'));
  registry.registerSkill(brain, source, { source_type: 'skill-manager-bundled' });
  const catalog = registry.loadRegistry(brain);
  function install(name, kind, copy) {
    const repo = path.join(root, name);
    const target = path.join(repo, '.agent/skills/start');
    if (kind === 'layered') {
      write(path.join(target, 'SKILL.md'), body(copy));
      write(path.join(target, 'references/local.md'), copy);
      registry.copySkillDir(source, path.join(target, 'core'));
    } else write(path.join(target, 'SKILL.md'), body(copy));
    const row = { skill_id: 'start', path: target, repo, discovered: true, content_hash: registry.hashSkillContent(target) };
    catalog.installs.push(row);
    return { repo, target, row };
  }
  const ssss = { skill_id: 'ssss', repo: path.join(root, 'work'), path: path.join(root, 'work/.agent/skills/ssss'),
    layered: true, core_hash: 'native-core', repo_hash: 'native-repo' };
  catalog.installs.push(ssss);
  const options = { registry, optimizer, bundledRoot, config: { roots: [{ scope: 'global', path: bundledRoot }] },
    agentDirs: { getGlobalBrainDir: () => brain } };
  return { brain, source, catalog, install, ssss, options, plan: request => adoptBundledSkills(request || {}, options) };
}

test('reviewed adoption preserves two native repository wrappers and refuses stale and ambiguous copies', async t => {
  const f = fixture(t);
  const first = f.install('first', 'layered', 'Start the first database.');
  const second = f.install('second', 'layered', 'Start the second service.');
  const stale = f.install('stale', 'flat', 'Old shared instructions.');
  const ambiguous = f.install('duplicate', 'flat', 'Run the shared readiness check.');
  const platform = f.install('platform', 'flat', 'Keep this platform-managed wrapper.');
  write(path.join(platform.target, '.platform-distribution.json'), '{}');
  f.catalog.installs.push({ ...ambiguous.row, discovered: false });
  const index = registry.saveRegistry(f.brain, f.catalog);
  const before = fs.readFileSync(index);
  const wrapperFiles = [first, second].map(({ target }) => fs.readFileSync(path.join(target, 'SKILL.md')));
  const preview = await f.plan();
  assert.deepEqual(fs.readFileSync(index), before);
  assert.deepEqual(preview.targets.filter(row => row.status === 'eligible').map(row => row.target), [first.target, second.target]);
  assert.equal(preview.targets.find(row => row.target === stale.target).reason, 'flat-copy-revision-mismatch');
  assert.equal(preview.targets.find(row => row.target === platform.target).reason, 'platform-release-required');
  assert.deepEqual(preview.targets.filter(row => row.target === ambiguous.target).map(row => row.reason),
    ['ambiguous-install-records', 'ambiguous-install-records']);

  write(path.join(first.target, 'references/local.md'), 'Concurrent local edit.');
  await assert.rejects(f.plan({ expectedRevision: preview.revision }), { code: 'STALE_REVISION' });
  assert.deepEqual(fs.readFileSync(index), before);
  const reviewed = await f.plan();
  const adopted = await f.plan({ expectedRevision: reviewed.revision });
  assert.deepEqual(adopted.targets.filter(row => row.status === 'adopted').map(row => row.target), [first.target, second.target]);
  assert.deepEqual(registry.loadRegistry(f.brain).installs.find(row => row.skill_id === 'ssss'), f.ssss);

  const updated = await runSkillSourceOperation({ mode: 'apply', scope: 'global', id: 'start', patch: {
    expectedRevision: reviewed.sources.find(row => row.skillId === 'start').revision,
    provenance: 'owner-plan', before: 'Run the shared readiness check.', after: 'Run the updated shared readiness check.',
  } }, f.options);
  assert.deepEqual(updated.projections.filter(row => row.status === 'refreshed').map(row => row.path), [first.target, second.target]);
  for (const [index, { target }] of [first, second].entries()) {
    assert.deepEqual(fs.readFileSync(path.join(target, 'SKILL.md')), wrapperFiles[index]);
    assert.equal(fs.readFileSync(path.join(target, 'references/local.md'), 'utf8'),
      index === 0 ? 'Concurrent local edit.' : 'Start the second service.');
    assert.equal(fs.readFileSync(path.join(target, 'core/SKILL.md'), 'utf8'), body('Run the updated shared readiness check.'));
  }
  assert.equal(fs.readFileSync(path.join(stale.target, 'SKILL.md'), 'utf8'), body('Old shared instructions.'));
  assert.equal(fs.existsSync(path.join(ambiguous.target, 'core')), false);
  assert.equal(fs.readFileSync(path.join(platform.target, '.platform-distribution.json'), 'utf8'), '{}');
});

test('an exact flat copy can be restored if the native install record cannot be saved', async t => {
  const f = fixture(t);
  const { repo, target } = f.install('flat', 'flat', 'Run the shared readiness check.');
  const index = registry.saveRegistry(f.brain, f.catalog);
  const before = fs.readFileSync(index);
  const preview = await f.plan({ repo });
  assert.equal(preview.targets[0].action, 'project-exact-flat-copy');
  const failed = await adoptBundledSkills({ repo, expectedRevision: preview.revision }, {
    ...f.options, registry: { ...registry, saveRegistry() { throw new Error('fixture registry save failure'); } },
  });
  assert.equal(failed.status, 'partial');
  assert.match(failed.targets[0].detail, /fixture registry save failure/);
  assert.deepEqual(fs.readFileSync(index), before);
  assert.equal(fs.existsSync(path.join(target, 'core')), false);
  assert.equal(fs.readFileSync(path.join(target, 'SKILL.md'), 'utf8'), body('Run the shared readiness check.'));
  assert.equal((await f.plan({ repo, expectedRevision: preview.revision })).targets[0].status, 'adopted');
  assert.match(fs.readFileSync(path.join(target, 'SKILL.md'), 'utf8'), /maintained portable core/);
  assert.equal(fs.readFileSync(path.join(target, 'core/SKILL.md'), 'utf8'), body('Run the shared readiness check.'));
});

test('historical adoption binds the reviewed repo and exact bytes, then restores the old package on failure', async t => {
  const f = fixture(t);
  const historic = body('Run the older readiness check.');
  const payload = Buffer.from([0, 174, 9, 255]);
  const approved = f.install('reviewed', 'flat', 'Run the older readiness check.');
  const unreviewed = f.install('unreviewed', 'flat', 'Run the older readiness check.');
  for (const install of [approved, unreviewed]) {
    const file = path.join(install.target, 'references/old.bin');
    write(file, payload);
    fs.chmodSync(file, 0o640);
  }
  const index = registry.saveRegistry(f.brain, f.catalog);
  const baseline = fs.readFileSync(index);
  const manifest = target => sourceManifest(registry.readSkillPackage(target, { strictLinks: true }));
  const original = manifest(approved.target);
  const history = { repository: 'reviewed', skillId: 'start', coreCommit: '99a97158', revision: sha256(JSON.stringify(original)) };
  const options = { ...f.options, historicalCopies: [history] };
  const run = (request = {}, native = registry) => adoptBundledSkills(request, { ...options, registry: native });
  const preview = await run();
  const eligible = preview.targets.filter(row => row.status === 'eligible');
  assert.deepEqual(eligible.map(row => row.target), [approved.target]);
  assert.deepEqual(eligible[0].historical, history);
  assert.equal(eligible[0].action, 'project-historical-flat-copy');
  assert.equal(preview.targets.find(row => row.target === unreviewed.target).reason, 'flat-copy-revision-mismatch');
  assert.deepEqual(fs.readFileSync(index), baseline);

  const oldPath = path.join(approved.target, 'SKILL.md');
  fs.appendFileSync(oldPath, 'New local instruction.\n');
  await assert.rejects(run({ expectedRevision: preview.revision }), { code: 'STALE_REVISION' });
  assert.equal((await run()).targets.find(row => row.target === approved.target).reason, 'historical-copy-revision-mismatch');
  assert.match(fs.readFileSync(oldPath, 'utf8'), /New local instruction/);
  assert.deepEqual(fs.readFileSync(index), baseline);
  fs.writeFileSync(oldPath, historic);

  const current = fs.readFileSync(path.join(f.source, 'SKILL.md'));
  const recovery = () => fs.readdirSync(path.dirname(approved.target)).filter(file => file.startsWith('.skill-adoption-original-'));
  const readVerifiedRecovery = () => {
    const [directory] = recovery();
    assert.ok(directory);
    return manifest(path.join(path.dirname(approved.target), directory, 'original'));
  };
  const assertRestored = () => {
    assert.deepEqual(manifest(approved.target), original);
    assert.deepEqual(fs.readFileSync(index), baseline);
    assert.deepEqual(recovery(), []);
  };
  const failedApply = await run({ expectedRevision: preview.revision }, {
    ...registry,
    replaceSkillDir(from, dest, config) {
      const result = registry.replaceSkillDir(from, dest, config);
      if (from === f.source) throw new Error('fixture failure after the native swap');
      return result;
    },
  });
  assert.match(failedApply.targets[0].detail, /failure after the native swap/);
  assertRestored();
  const failedSave = await run({ expectedRevision: preview.revision }, {
    ...registry,
    saveRegistry() {
      assert.deepEqual(readVerifiedRecovery(), original);
      assert.deepEqual(fs.readFileSync(path.join(approved.target, 'core/SKILL.md')), current);
      throw new Error('fixture failure saving the historical install record');
    },
  });
  assert.match(failedSave.targets[0].detail, /failure saving the historical install record/);
  assertRestored();

  const applied = await run({ expectedRevision: preview.revision }, {
    ...registry,
    saveRegistry(brain, catalog) {
      assert.deepEqual(readVerifiedRecovery(), original);
      return registry.saveRegistry(brain, catalog);
    },
  });
  assert.equal(applied.targets[0].status, 'adopted');
  assert.deepEqual(fs.readFileSync(path.join(approved.target, 'core/SKILL.md')), current);
  assert.deepEqual(fs.readFileSync(path.join(approved.target, 'references/old.bin')), payload);
  assert.deepEqual(manifest(unreviewed.target), original);
  assert.deepEqual(registry.loadRegistry(f.brain).installs.find(row => row.skill_id === 'ssss'), f.ssss);
  assert.deepEqual(recovery(), []);
});

test('a repo filter cannot hide ambiguity between two registered paths with the reviewed name', async t => {
  const f = fixture(t);
  const left = f.install('first/reviewed', 'flat', 'Run the older readiness check.');
  f.install('second/reviewed', 'flat', 'Run the older readiness check.');
  registry.saveRegistry(f.brain, f.catalog);
  const revision = sha256(JSON.stringify(sourceManifest(registry.readSkillPackage(left.target))));
  const preview = await adoptBundledSkills({ repo: left.repo }, {
    ...f.options, historicalCopies: [{ repository: 'reviewed', skillId: 'start', coreCommit: '99a97158', revision }],
  });
  assert.equal(preview.targets[0].reason, 'ambiguous-historical-repository');
});
