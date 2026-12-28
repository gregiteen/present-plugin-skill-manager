import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { ingestIdeSkills, copyDirSync } from '../src/ingest-engine.mjs';
import { computeSha256 } from '../src/ide-probe.mjs';

test('copyDirSync copies directory recursively', () => {
  const tmpSrc = fs.mkdtempSync(path.join(os.tmpdir(), 'copy-src-'));
  const tmpDest = fs.mkdtempSync(path.join(os.tmpdir(), 'copy-dest-'));

  try {
    fs.mkdirSync(path.join(tmpSrc, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(tmpSrc, 'a.txt'), 'hello', 'utf8');
    fs.writeFileSync(path.join(tmpSrc, 'sub', 'b.txt'), 'world', 'utf8');

    copyDirSync(tmpSrc, tmpDest);

    assert.equal(fs.readFileSync(path.join(tmpDest, 'a.txt'), 'utf8'), 'hello');
    assert.equal(fs.readFileSync(path.join(tmpDest, 'sub', 'b.txt'), 'utf8'), 'world');
  } finally {
    fs.rmSync(tmpSrc, { recursive: true, force: true });
    fs.rmSync(tmpDest, { recursive: true, force: true });
  }
});

test('ingestIdeSkills imports new skills on apply', () => {
  const tmpSource = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-src-'));
  const tmpTarget = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-dest-'));

  try {
    const skillDir = path.join(tmpSource, 'test-skill');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: test-skill\ndescription: A fixture skill\n---\nBody\n', 'utf8');
    const sha = computeSha256(path.join(skillDir, 'SKILL.md'));

    const skills = [{
      id: 'test-skill',
      name: 'test-skill',
      ide: 'antigravity',
      path: skillDir,
      sha256: sha
    }];

    // 1. Dry run
    const absent = path.join(tmpTarget, 'not-created');
    const dryReport = ingestIdeSkills({ dryRun: true, targetDir: absent, skills });
    assert.equal(dryReport.dryRun, true);
    assert.equal(dryReport.imported, 0);
    assert.equal(dryReport.proposed, 1);
    assert.equal(fs.existsSync(absent), false);

    // 2. Apply run
    const applyReport = ingestIdeSkills({ dryRun: false, targetDir: tmpTarget, skills, expectedRevision: ingestIdeSkills({targetDir:tmpTarget,skills}).revision, register: () => { throw new Error('registry denied'); } });
    assert.equal(applyReport.dryRun, false);
    assert.equal(applyReport.imported, 1);
    assert.equal(applyReport.ok, false);
    assert.equal(applyReport.results[0].registration, 'failed');
    assert.equal(fs.existsSync(path.join(tmpTarget, 'test-skill', 'SKILL.md')), true);

    // 3. Second run (identical hash -> skip)
    const paths = [];
    const skipReport = ingestIdeSkills({ dryRun: false, targetDir: tmpTarget, skills, expectedRevision: ingestIdeSkills({targetDir:tmpTarget,skills}).revision, register: target => paths.push(target) });
    assert.equal(skipReport.skipped, 1);
    assert.equal(skipReport.imported, 0);
    assert.equal(skipReport.registered, 1);
    assert.deepEqual(paths, [path.join(tmpTarget, 'test-skill')]);

    // 4. Collision (different hash -> non-destructive preservation)
    fs.writeFileSync(path.join(skillDir, 'reference.md'), 'Support file change');
    const collisionReport = ingestIdeSkills({ targetDir: tmpTarget, skills });
    assert.throws(() => ingestIdeSkills({dryRun:false,targetDir:tmpTarget,skills,expectedRevision:collisionReport.revision}), /preview changed/);
    assert.equal(collisionReport.collisions, 1);
    assert.equal(collisionReport.results[0].status, 'collision');
    assert.equal(fs.existsSync(path.join(tmpTarget, 'test-skill', 'reference.md')), false);
  } finally {
    fs.rmSync(tmpSource, { recursive: true, force: true });
    fs.rmSync(tmpTarget, { recursive: true, force: true });
  }
});

test('applied packages can register through the pinned host into a disposable global catalog', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-native-intake-'));
  const packageRoot = process.env.TR_PACKAGE_ROOT || path.join(import.meta.dirname, '../node_modules/total-recall-brain');
  const agent = path.join(root, 'agent');
  const brain = path.join(agent, 'skills', 'total-recall');
  const source = path.join(root, 'source/native-intake');
  const dest = path.join(root, 'target');
  const env = {
    PATH: process.env.PATH,
    AGENT_DIR: agent,
    _TR_TEST_AGENT_DIR: agent,
    TR_SECRETS_BRAIN: brain,
    TR_SECRETS_NO_KEYCHAIN: '1',
    TR_SECRETS_NO_HOST_CARRIER: '1',
    TR_ENV_FILE: path.join(root, 'missing-carrier.env'),
  };
  const skill = (...args) => spawnSync(process.execPath, [path.join(packageRoot, 'bin/total-recall.mjs'), 'skill', ...args, '--global'], {
    cwd: root, env, encoding: 'utf8', timeout: 12_000,
  });
  try {
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: native-intake\ndescription: A disposable skill to verify registry intake.\n---\nReview controlled fixtures.\n');
    const approved = [{ id: 'native-intake', name: 'native-intake', path: source }];
    assert.equal(ingestIdeSkills({ targetDir: dest, skills: approved, dryRun: true }).proposed, 1);
    assert.equal(fs.existsSync(dest), false);
    assert.match(skill('registry').stdout, /Catalog empty/);
    fs.mkdirSync(dest);
    const report = ingestIdeSkills({
      targetDir: dest, skills: approved, dryRun: false, expectedRevision: ingestIdeSkills({targetDir:dest,skills:approved}).revision, register: target => {
        const receipt = skill('register', target);
        assert.equal(receipt.status, 0, receipt.stderr);
        assert.match(receipt.stdout, /Registered: native-intake/);
      },
    });
    assert.equal(report.ok, true, JSON.stringify(report));
    assert.equal(report.registered, 1);
    assert.match(skill('registry').stdout, /native-intake/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

 test('changed sources and newly discovered packages invalidate approval before writes', () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'skill-revision-'));
  try {
    const target=path.join(root,'target');fs.mkdirSync(target);
    const source=path.join(root,'one');fs.mkdirSync(source);
    fs.writeFileSync(path.join(source,'SKILL.md'),'---\nname: one\ndescription: fixture\n---\nBody');
    const skills=[{id:'one',name:'one',path:source}];
    const preview=ingestIdeSkills({targetDir:target,skills});
    fs.writeFileSync(path.join(source,'new.md'),'changed');
    assert.throws(()=>ingestIdeSkills({targetDir:target,skills,dryRun:false,expectedRevision:preview.revision}),/preview changed/);
    assert.deepEqual(fs.readdirSync(target),[]);
    const next=ingestIdeSkills({targetDir:target,skills});
    const two=path.join(root,'two');fs.mkdirSync(two);fs.writeFileSync(path.join(two,'SKILL.md'),'---\nname: two\ndescription: fixture\n---\nBody');
    assert.throws(()=>ingestIdeSkills({targetDir:target,skills:[...skills,{id:'two',name:'two',path:two}],dryRun:false,expectedRevision:next.revision}),/preview changed/);
    assert.deepEqual(fs.readdirSync(target),[]);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
 });
