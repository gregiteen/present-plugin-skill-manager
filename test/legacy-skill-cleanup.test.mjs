import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authorizedPackage, inspect } from '../cli.mjs';

test('explicit optimization runs deterministic cleanup in an authorized nested package while authored changes stay in review', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-manager-legacy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const global = fs.realpathSync(root);
  const nested = path.join(global, 'total-recall', 'skills', 'legacy');
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(nested, 'SKILL.md'), 'fixture');
  const config = { maxTokens: 900, autoApply: false, roots: [{ path: global, scope: 'global' }] };
  const calls = [];
  const api = {
    skillDirectories: (_dir, options) => options.includeBundled ? [nested] : [],
    cleanupLegacySkillInjection: dir => { calls.push(dir); return { files: ['SKILL.md'] }; },
    optimizeSkills: (_dirs, options) => {
      assert.equal(options.apply, false);
      return [{ path: nested, status: 'current' }];
    },
  };
  assert.equal(authorizedPackage(config, nested, api), nested);
  const original = await inspect(config, null, api, { packagePath: nested });
  assert.deepEqual(calls, []);
  const result = await inspect(config, original, api, { packagePath: nested, cleanupLegacy: true });
  assert.deepEqual(calls, [nested]);
  assert.deepEqual(result.results[0].legacyCleanup.files, ['SKILL.md']);
  const alias = path.join(global, 'alias');
  fs.symlinkSync(nested, alias);
  assert.throws(() => authorizedPackage(config, alias, api), /regular directory/);
});
