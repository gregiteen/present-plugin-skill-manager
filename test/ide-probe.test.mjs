import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { parseSkillFrontmatter, computeSha256, discoverIdeSkills } from '../src/ide-probe.mjs';

test('ide-probe parses YAML frontmatter correctly', () => {
  const content = `---
name: test-skill
description: A skill for testing IDE probing
---
# Test Skill Body
`;
  const meta = parseSkillFrontmatter(content);
  assert.equal(meta.name, 'test-skill');
  assert.equal(meta.description, 'A skill for testing IDE probing');
});

test('ide-probe computes sha256 hash of a file', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ide-probe-test-'));
  try {
    const filePath = path.join(tmpDir, 'test.txt');
    fs.writeFileSync(filePath, 'hello world\n', 'utf8');
    const hash = computeSha256(filePath);
    assert.ok(hash);
    assert.equal(typeof hash, 'string');
    assert.equal(hash.length, 64);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ide-probe discovers skills across provided targets', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ide-probe-test-'));
  try {
    const fakeBuiltinDir = path.join(tmpDir, 'builtin');
    const skillDir = path.join(fakeBuiltinDir, 'my-skill');
    fs.mkdirSync(skillDir, { recursive: true });

    const skillContent = `---
name: my-skill
description: Custom test skill
---
# Body
`;
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skillContent, 'utf8');

    const targets = [
      { name: 'fake-ide', kind: 'builtin', path: fakeBuiltinDir }
    ];

    const discovered = discoverIdeSkills(targets);
    assert.equal(discovered.length, 1);
    assert.equal(discovered[0].id, 'my-skill');
    assert.equal(discovered[0].name, 'my-skill');
    assert.equal(discovered[0].description, 'Custom test skill');
    assert.equal(discovered[0].ide, 'fake-ide');
    assert.ok(discovered[0].sha256);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
