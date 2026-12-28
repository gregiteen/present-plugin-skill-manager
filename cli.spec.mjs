import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateConfig, inspect, runOperation, patchOptimizerRecord } from './cli.mjs';

describe('daemon skill manager', () => {
  it('retries a concurrent owner record update against freshly read state', async () => {
    const record = { optimizer_gaps: {} };
    const patchPluginRecord = vi.fn(async (_, patch) => {
      if (!record.optimizer_gaps.other) {
        record.optimizer_gaps.other = { status: 'review' };
        throw new Error('Commit failed: Version mismatch');
      }
      Object.assign(record, patch);
    });
    const store = { readPluginRecord: () => record, patchPluginRecord };
    await patchOptimizerRecord(store, {}, current => ({ optimizer_gaps: { ...current.optimizer_gaps, ours: { status: 'review' } } }));
    expect(Object.keys(record.optimizer_gaps)).toEqual(['other', 'ours']);
    expect(patchPluginRecord).toHaveBeenCalledTimes(2);
  });
  it('requires explicit roots, scope, node and apply policy', () => {
    expect(() => validateConfig({})).toThrow('node');
    expect(() => validateConfig({ node: 'build-box', maxTokens: 900, roots: [] })).toThrow('autoApply');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-manager-'));
    try {
      expect(() => validateConfig({ node: 'build-box', autoApply: false, maxTokens: 900, roots: [{ path: root, scope: 'repository', repoRoot: os.tmpdir() + '/different' }] })).toThrow();
      expect(validateConfig({ node: 'build-box', autoApply: false, maxTokens: 900, roots: [{ path: root, scope: 'global' }] }).roots[0].path).toBe(fs.realpathSync(root));
    } finally { fs.rmSync(root, { recursive: true }); }
  });

  it('invalidates cache for support changes and changed apply policy', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-manager-'));
    const dir = path.join(root, 'sample');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'SKILL.md'), 'sample');
    fs.writeFileSync(path.join(dir, 'reference.md'), 'Always preserve ownership');
    let calls = 0;
    const api = { skillDirectories: () => [dir], optimizeSkills: (_, options) => { calls++; return [{ path: dir, status: options.apply ? 'applied' : 'candidate' }]; } };
    const config = { node: 'box', roots: [{ path: root, scope: 'global' }], maxTokens: 900, autoApply: true };
    try {
      const first = await inspect(config, null, api);
      const second = await inspect(config, first, api);
      expect(calls).toBe(1);
      expect(second.results[0].cached).toBe(true);
      fs.writeFileSync(path.join(dir, 'reference.md'), 'Never edit foreign repositories');
      const third = await inspect(config, second, api);
      expect(calls).toBe(2);
      await inspect(config, third, api, { apply: true });
      expect(calls).toBe(3);
      fs.symlinkSync(path.join(dir, 'reference.md'), path.join(dir, 'escaped.md'));
      const linked = await inspect(config, third, api);
      expect(linked.counts.review).toBe(1);
      expect(linked.results[0].reason).toContain('symlink');
      expect(calls).toBe(3);
    } finally { fs.rmSync(root, { recursive: true }); }
  });
  it('keeps configure strict about missing roots but loads saved config with them skipped', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-manager-load-'));
    try {
      const missing = path.join(root, 'gone');
      const strict = () => validateConfig({ node: 'box', autoApply: false, maxTokens: 900, roots: [{ path: missing, scope: 'global' }] });
      expect(strict).toThrow();
      const loaded = validateConfig({ node: 'box', autoApply: false, maxTokens: 900, roots: [{ path: missing, scope: 'global' }] }, { allowMissingRoots: true });
      expect(loaded.roots).toEqual([{ path: missing, scope: 'global' }]);
    } finally { fs.rmSync(root, { recursive: true }); }
  });

  it('skips a missing authorized root, reports it, and still optimizes the roots that exist', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-manager-missing-root-')));
    const dir = path.join(root, 'sample');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'SKILL.md'), 'sample');
    let calls = 0;
    const api = {
      skillDirectories: (settled) => {
        if (settled !== root) throw new Error('skillDirectories called for a skipped root');
        return [dir];
      },
      optimizeSkills: () => { calls++; return [{ path: dir, status: 'candidate' }]; },
    };
    const missing = path.join(root, 'does-not-exist');
    const config = { node: 'box', roots: [{ path: root, scope: 'global' }, { path: missing, scope: 'global' }], maxTokens: 900, autoApply: true };
    try {
      const report = await inspect(config, null, api);
      expect(calls).toBe(1);
      expect(report.counts.candidate).toBe(1);
      expect(report.skippedRoots).toEqual([{ path: missing, scope: 'global', reason: 'missing-root' }]);
      expect(report.counts.error ?? 0).toBe(0);
    } finally { fs.rmSync(root, { recursive: true }); }
  });

  it('reports an optimized package with missing references as review instead of error', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-manager-truncated-')));
    const dir = path.join(root, 'truncated');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '<!-- total-recall:skill-router:v1 -->\n\n# Truncated\n');
    const enoent = Object.assign(new Error("ENOENT: no such file or directory, lstat '" + path.join(dir, 'references') + "'"), { code: 'ENOENT' });
    const api = {
      skillDirectories: () => [dir],
      optimizeSkills: () => { throw new Error('should not optimize a package whose cleanup failed'); },
      cleanupLegacySkillInjection: () => { throw enoent; },
    };
    const config = { node: 'box', roots: [{ path: root, scope: 'global' }], maxTokens: 900, autoApply: true };
    try {
      const report = await inspect(config, null, api, { cleanupLegacy: true });
      expect(report.results).toEqual([{ path: dir, status: 'review', reason: 'optimizer-references-missing' }]);
      expect(report.counts.review).toBe(1);
      expect(report.counts.error ?? 0).toBe(0);
      // The same truncated package reported from the core optimizer as an error result.
      const api2 = {
        skillDirectories: () => [dir],
        optimizeSkills: () => [{ path: dir, status: 'error', reason: enoent.message }],
        cleanupLegacySkillInjection: () => null,
      };
      const report2 = await inspect(config, null, api2, { cleanupLegacy: true });
      expect(report2.results).toEqual([{ path: dir, status: 'review', reason: 'optimizer-references-missing' }]);
      expect(report2.counts.error ?? 0).toBe(0);
    } finally { fs.rmSync(root, { recursive: true }); }
  });

  it('persists actionable review entries and completes scheduled optimize successfully', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-manager-review-')));
    const dir = path.join(root, 'sample');
    const priorExit = process.exitCode;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      process.exitCode = 0;
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'SKILL.md'), 'sample');
      let record = { optimizer_config: { node: 'box', maxTokens: 400, autoApply: false, roots: [{ path: root, scope: 'global' }] }, task_nodes: { optimize: 'box' } };
      const store = { readPluginRecord: () => record, patchPluginRecord: async (_, patch) => { record = { ...record, ...patch }; } };
      const optimizer = { skillDirectories: () => [dir], optimizeSkills: () => [{ path: dir, status: 'review', reason: 'undeclared-skill-scope' }] };
      let self = {};
      const mesh = { getMeshSelf: () => self };
      const warmMeshStatus = vi.fn(async () => { self = { hostname: 'box' }; });
      const core = [{ getPlugin: () => ({ valid: true }) }, store, mesh, optimizer];
      await runOperation(['node', 'total-recall', 'skill-manager', 'optimize'], { core, packageRoot: root, warmMeshStatus });
      expect(warmMeshStatus).toHaveBeenCalledOnce();
      expect(process.exitCode).toBe(0);
      expect(record.optimizer_report).toMatchObject({ status: 'review', reviewRequests: [{ path: dir, reason: 'undeclared-skill-scope', action: expect.any(String) }] });
      expect(JSON.parse(log.mock.calls[0][0]).reviewSummary).toMatch(/Review 1 package/);
    } finally { log.mockRestore(); process.exitCode = priorExit; fs.rmSync(root, { recursive: true, force: true }); }
  });
});

import { taskRunsOnNode as placement } from './cli.mjs';
import { it as it2, expect as expect2 } from 'vitest';
it2('checks selected-node placement without the removed core scheduler module', () => {
  expect2(placement({ command: 'optimize', placement: 'per-node' }, null, null)).toBe(true);
  expect2(placement({ command: 'optimize', placement: 'selected-node' }, { task_nodes: { optimize: 'MacMini' } }, { hostname: 'macmini', ip: '100.64.0.2' })).toBe(true);
  expect2(placement({ command: 'optimize', placement: 'selected-node' }, { task_nodes: { optimize: '100.64.0.2' } }, { hostname: 'x', ip: '100.64.0.2' })).toBe(true);
  expect2(placement({ command: 'optimize', placement: 'selected-node' }, { task_nodes: {} }, { hostname: 'macmini' })).toBe(false);
});
