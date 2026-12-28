import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import fixture from '../skills/plugin/evals/cases/06-correct-plugin.mjs';
import { bundledSkillManifest, projectBundledSkills, projectionPrefix } from '../src/bundled-skills.mjs';

test('the bundled plugin guide and projected verifier preserve the native tile-size contract', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-sizes-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const projection = path.join(root, 'projection');
  projectBundledSkills(projection, bundledSkillManifest().revision);
  const plugin = path.join(projection, projectionPrefix, 'plugin');
  const guidance = fs.readFileSync(path.join(plugin, 'references/generative-home.md'), 'utf8');
  assert.match(guidance, /sizes: \[glance, compact, regular, wide\]/);
  const example = path.join(root, 'example');
  for (const [file, content] of Object.entries(fixture.files)) {
    const target = path.join(example, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  const record = () => JSON.parse(execFileSync(process.execPath, [path.join(plugin, 'scripts/record.mjs'), example, '--home', '--json'], { encoding: 'utf8' }));
  const report = record();
  assert.equal(report.fail, 0);
  assert.ok(report.results.some(row => row.check === 'SSSS block' && row.level === 'PASS' && row.detail.endsWith('(sizes: regular)')));
});
