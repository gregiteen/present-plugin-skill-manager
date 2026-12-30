import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import * as optimizer from './node_modules/total-recall-brain/src/core/skill-optimizer.mjs';
import { inspect, packageHash, runOperation, validateConfig } from './cli.mjs';
import { start, watchRoots } from './src/watch.mjs';
import { validatePluginManifest } from './node_modules/total-recall-brain/src/core/plugin-loader.mjs';

let root, config, a, b;
const skill = name => `---\nname: ${name}\ndescription: Controlled fixture instructions\nrepo_scoped: false\n---\nRead fixture data.\n`;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sm-trigger-')));
  const skills = path.join(root, 'skills');
  fs.mkdirSync(skills);
  [a, b] = ['a', 'b'].map(name => {
    const dir = path.join(skills, name);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'SKILL.md'), skill(name));
    return dir;
  });
  config = validateConfig({ node: 'fixture-node', autoApply: false, maxTokens: 900, roots: [{ path: skills, scope: 'global' }] });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); process.exitCode = 0; fs.rmSync(root, { recursive: true, force: true }); });

function fixture(overrides = {}) {
  const plugin = { valid: true };
  let record = { optimizer_config: config, task_nodes: { optimize: config.node } };
  const store = { readPluginRecord: () => record, patchPluginRecord: vi.fn(async (_plugin, patch) => { record = { ...record, ...patch }; }) };
  const core = {
    getPlugin: vi.fn(() => plugin), ...store, getMeshSelf: () => ({ hostname: 'fixture-node' }), optimizer,
    pluginExecutionEnabled: () => true, logger: { info: vi.fn(), warn: vi.fn() }, ...overrides,
  };
  return { core, read: () => record, store, cli: [{ getPlugin: core.getPlugin }, store, { getMeshSelf: core.getMeshSelf }, optimizer] };
}
const argv = (...args) => ['node', 'total-recall', 'skill-manager', ...args, '--json'];

describe('package optimization', () => {
  it('declares the gap operation, daemon service and daily backstop in a valid manifest', () => {
    const manifest = JSON.parse(fs.readFileSync(new URL('./plugin.json', import.meta.url)));
    expect(validatePluginManifest(manifest)).toMatchObject({ valid: true });
    expect(manifest.cli.subcommands.find(command => command.name === 'gap')).toMatchObject({ effect: 'write', timeout_ms: 600000 });
    expect(manifest.runtime).toEqual({ modules: { watch: 'src/watch.mjs', 'task-skills': 'src/task-skills.mjs', 'write-guard': 'src/write-guard.mjs' }, daemon: ['watch'] });
    expect(manifest.tasks).toContainEqual(expect.objectContaining({ command: 'optimize', schedule: '30 4 * * 0', placement: 'selected-node' }));
  });
  it('limits a request to one package, retains the sweep cache and retries errors', async () => {
    const optimizeSkills = vi.fn(optimizer.optimizeSkills);
    const api = { ...optimizer, optimizeSkills };
    const all = await inspect(config, null, api);
    fs.writeFileSync(path.join(a, 'reference.md'), 'changed support');
    const one = await inspect(config, all, api, { packagePath: a });
    expect(one.results).toHaveLength(1);
    expect(Object.keys(one.packages)).toEqual([a, b]);
    await inspect(config, one, api);
    expect(optimizeSkills).toHaveBeenCalledTimes(3);
    const failed = await inspect(config, null, { ...api, optimizeSkills: () => [{ status: 'error' }] }, { packagePath: a });
    expect(failed.packages[a]).toBeUndefined();
    await inspect(config, failed, api, { packagePath: a });
    expect(optimizeSkills).toHaveBeenCalledTimes(4);
  });

  it('rejects outside, nested and symlink packages before optimization', async () => {
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'SKILL.md'), skill('outside'));
    const link = path.join(config.roots[0].path, 'link');
    fs.symlinkSync(outside, link);
    const nested = path.join(a, 'nested');
    fs.mkdirSync(nested); fs.writeFileSync(path.join(nested, 'SKILL.md'), skill('nested'));
    const api = { ...optimizer, optimizeSkills: vi.fn() };
    for (const packagePath of [outside, link, nested, root]) await expect(inspect(config, null, api, { packagePath })).rejects.toThrow();
    expect(api.optimizeSkills).not.toHaveBeenCalled();
  });

  it('refuses a package with a symlink before reading any of its files', () => {
    fs.writeFileSync(path.join(a, 'data.bin'), 'large');
    fs.symlinkSync(b, path.join(a, 'zz-link'));
    const read = vi.spyOn(fs, 'readFileSync');
    expect(() => packageHash(a)).toThrow('symlink');
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    fs.unlinkSync(path.join(a, 'zz-link'));
    const hash = packageHash(a);
    fs.writeFileSync(path.join(a, 'data.bin'), 'other');
    expect(packageHash(a)).not.toBe(hash);
  });

  it('rechecks ownership and explicit apply policy with the real optimizer', async () => {
    fs.writeFileSync(path.join(a, 'SKILL.md'), skill('a') + '\n## One\n' + 'Long fixture text. '.repeat(200) + '\n## Two\n' + 'More fixture text. '.repeat(200));
    const source = fs.readFileSync(path.join(a, 'SKILL.md'), 'utf8');
    expect((await inspect(config, null, optimizer, { packagePath: a })).counts.candidate).toBe(1);
    expect(fs.readFileSync(path.join(a, 'SKILL.md'), 'utf8')).toBe(source);
    const applied = await inspect(config, null, optimizer, { apply: true, packagePath: a });
    expect(applied.counts.applied).toBe(1);
    expect((await inspect(config, applied, optimizer, { apply: true, packagePath: a })).results[0].cached).toBe(true);
    fs.writeFileSync(path.join(b, 'SKILL.md'), skill('b').replace('repo_scoped: false', 'repo_scoped: true'));
    expect((await inspect(config, null, optimizer, { packagePath: b })).counts.review).toBe(1);
  });

  it('enforces CLI authorization, syntax, reporting and status without machine state', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const f = fixture();
    await runOperation(argv('optimize', '--package', a), { core: f.cli, packageRoot: root });
    expect(f.read().optimizer_report.results).toHaveLength(1);
    expect(f.read().optimizer_report.applied).toBe(false);
    const calls = f.store.patchPluginRecord.mock.calls.length;
    for (const args of [['optimize', '--package'], ['audit', '--package', a], ['optimize', '--unknown', a]]) {
      await expect(runOperation(argv(...args), { core: f.cli, packageRoot: root })).rejects.toThrow('Usage');
    }
    expect(f.store.patchPluginRecord).toHaveBeenCalledTimes(calls);
    await runOperation(argv('status'), { core: f.cli, packageRoot: root });
    expect(JSON.parse(log.mock.calls.at(-1)[0]).lastReport.results).toHaveLength(1);
    const foreign = fixture({ getMeshSelf: () => ({ hostname: 'another-node' }) });
    await expect(runOperation(argv('optimize', '--package', a), { core: foreign.cli, packageRoot: root })).rejects.toThrow('selected');
    await foreign.store.patchPluginRecord(null, { optimizer_config: null });
    await expect(runOperation(argv('optimize'), { core: foreign.cli, packageRoot: root })).rejects.toThrow('Configure');
  });

  it('requests package optimization only after IDE registration on apply', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const source = path.join(root, 'ide'); fs.mkdirSync(source);
    const sourceSkill = path.join(source, 'from-ide'); fs.mkdirSync(sourceSkill);
    fs.writeFileSync(path.join(sourceSkill, 'SKILL.md'), skill('from-ide'));
    config = validateConfig({ ...config, ingestion: { targetDir: config.roots[0].path, sources: [{ name: 'fixture-ide', kind: 'custom', path: source }] } });
    const f = fixture(), register = vi.fn();
    await runOperation(argv('ingest-ide'), { core: f.cli, packageRoot: root, register });
    expect(register).not.toHaveBeenCalled(); expect(f.read().optimizer_report).toBeUndefined();
    const revision = JSON.parse(log.mock.calls.at(-1)[0]).revision;
    await runOperation(argv('ingest-ide-apply', '--revision', revision), { core: f.cli, packageRoot: root, register });
    expect(register).toHaveBeenCalledTimes(1);
    expect(f.read().optimizer_report.results[0].path).toBe(path.join(config.roots[0].path, 'from-ide'));
    const failed = fixture();
    await runOperation(argv('ingest-ide'), { core: failed.cli, packageRoot: root });
    const nextRevision = JSON.parse(log.mock.calls.at(-1)[0]).revision;
    await runOperation(argv('ingest-ide-apply', '--revision', nextRevision), { core: failed.cli, packageRoot: root, register: () => { throw Error('fixture registry failure'); } });
    expect(failed.read().optimizer_report).toBeUndefined();
  });
});

function watchFixture() {
  const callbacks = [], watchers = [];
  const watch = vi.fn((_root, _options, callback) => {
    callbacks.push(callback);
    const watcher = new EventEmitter(); watcher.close = vi.fn(); watchers.push(watcher); return watcher;
  });
  return { watch, callbacks, watchers };
}

describe('change watch service', () => {
  it('debounces bursts, serializes packages, handles missing filenames and stops cleanly', async () => {
    vi.useFakeTimers();
    const w = watchFixture(), changed = vi.fn(async () => {}), error = vi.fn();
    const stop = watchRoots(config, { ...w, changed, error, debounceMs: 10 });
    w.callbacks[0]('change', 'a/SKILL.md'); w.callbacks[0]('rename', 'a/reference.md');
    w.callbacks[0]('change', '../outside'); w.callbacks[0]('change', 'node_modules/x');
    await vi.advanceTimersByTimeAsync(10);
    expect(changed.mock.calls).toEqual([[a]]);
    w.callbacks[0]('rename', null);
    await vi.advanceTimersByTimeAsync(10);
    expect(changed.mock.calls.slice(1)).toEqual([[a], [b]]);
    w.callbacks[0]('change', 'b/SKILL.md');
    await stop(); await vi.runAllTimersAsync();
    expect(changed).toHaveBeenCalledTimes(3);
    expect(w.watchers[0].close).toHaveBeenCalledOnce();
  });

  it('falls back to bounded deterministic polling on descriptor exhaustion without losing the other watchers', async () => {
    vi.useFakeTimers();
    const w = watchFixture(), changed = vi.fn(async () => {}), error = vi.fn();
    const extra = path.join(root, 'second-root'); fs.mkdirSync(extra);
    const c = path.join(extra, 'c'); fs.mkdirSync(c); fs.writeFileSync(path.join(c,'SKILL.md'), skill('c'));
    const watch = vi.fn((folder, options, cb) => {
      if (folder === extra) throw Object.assign(Error('too many open files'),{code:'EMFILE'});
      return w.watch(folder,options,cb);
    });
    const stop = watchRoots({...config,roots:[...config.roots,{path:extra,scope:'global'}]}, {watch,changed,error,debounceMs:10,pollIntervalMs:100});
    try {
      w.callbacks[0]('change','a/SKILL.md'); await vi.advanceTimersByTimeAsync(10);
      expect(changed).toHaveBeenCalledWith(a);
      await vi.advanceTimersByTimeAsync(100);
      expect(changed).toHaveBeenCalledWith(c);
      expect(error).toHaveBeenCalledOnce();
    } finally { await stop(); }
    expect(w.watchers[0].close).toHaveBeenCalledOnce();
  });

  it('ignores runtime state inside a brain package but still sees its skill files', async () => {
    vi.useFakeTimers();
    fs.mkdirSync(path.join(a, 'memory-vault'));
    const w = watchFixture(), changed = vi.fn(async () => {}), error = vi.fn();
    const stop = watchRoots(config, { ...w, changed, error, debounceMs: 10 });
    for (const file of ['a/lesson-reviews/x.json', 'a/logs/usage.jsonl', 'a/config/plugins.json', 'a/plugins/p/cli.mjs', 'a/daemon.pid']) w.callbacks[0]('change', file);
    await vi.advanceTimersByTimeAsync(10);
    expect(changed).not.toHaveBeenCalled();
    w.callbacks[0]('change', 'a/SKILL.md');
    await vi.advanceTimersByTimeAsync(10);
    w.callbacks[0]('change', 'a/references/memory.md');
    await vi.advanceTimersByTimeAsync(10);
    // An ordinary package is unaffected.
    w.callbacks[0]('change', 'b/logs/note.md');
    await vi.advanceTimersByTimeAsync(10);
    expect(changed.mock.calls).toEqual([[a], [a], [b]]);
    expect(error).not.toHaveBeenCalled();
    await stop();
  });

  it('records real optimization reports, skips its own output and rechecks activation and config', async () => {
    vi.useFakeTimers();
    const f = fixture(), w = watchFixture();
    f.core.runPluginCommand = vi.fn(async (_plugin, request) => {
      await runOperation(argv(request.subcommand, ...request.args.filter(arg => arg !== '--json')), { core: f.cli, packageRoot: root });
      return { ok: true, exitCode: 0 };
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const stop = await start({ core: f.core, projectRoot: root, ...w, debounceMs: 10 });
    try {
      expect(f.core.getPlugin).toHaveBeenCalledWith('skill-manager', root);
      w.callbacks[0]('change', 'a/SKILL.md'); await vi.advanceTimersByTimeAsync(10);
      expect(f.read().optimizer_watch).toMatchObject({ ok: true, package: a, exitCode: 0 });
      w.callbacks[0]('change', 'a/SKILL.md'); await vi.advanceTimersByTimeAsync(10);
      expect(f.core.runPluginCommand).toHaveBeenCalledTimes(1);
      fs.writeFileSync(path.join(a, 'reference.md'), 'changed');
      f.core.pluginExecutionEnabled = () => false;
      w.callbacks[0]('change', 'a/reference.md'); await vi.advanceTimersByTimeAsync(10);
      expect(f.core.runPluginCommand).toHaveBeenCalledTimes(1);
      f.core.pluginExecutionEnabled = () => true;
      await f.store.patchPluginRecord(null, { optimizer_config: { ...config, maxTokens: 800 } });
      w.callbacks[0]('change', 'a/reference.md'); await vi.advanceTimersByTimeAsync(10);
      expect(f.core.runPluginCommand).toHaveBeenCalledTimes(1);
    } finally { await stop(); }
  });

  it('stays idle without selected configuration and records runner and watcher failures', async () => {
    vi.useFakeTimers();
    const wrong = fixture({ getMeshSelf: () => ({ hostname: 'other-node' }) }), unused = watchFixture();
    await (await start({ core: wrong.core, ...unused }))(); expect(unused.watch).not.toHaveBeenCalled();
    const f = fixture(), w = watchFixture();
    f.core.runPluginCommand = vi.fn(async () => ({ ok: false, exitCode: 2, timedOut: false }));
    const stop = await start({ core: f.core, projectRoot: root, ...w, debounceMs: 10 });
    try {
      w.callbacks[0]('change', 'a/SKILL.md'); await vi.advanceTimersByTimeAsync(10);
      expect(f.read().optimizer_watch).toMatchObject({ ok: false, exitCode: 2 });
      w.watchers[0].emit('error', Error('fixture watch failed'));
      await vi.advanceTimersByTimeAsync(0);
      expect(f.read().optimizer_watch).toMatchObject({ ok: false, error: 'fixture watch failed' });
      f.core.runPluginCommand.mockRejectedValueOnce(Error('fixture runner failed'));
      w.callbacks[0]('change', 'a/SKILL.md'); await vi.advanceTimersByTimeAsync(10);
      expect(f.read().optimizer_watch.error).toBe('fixture runner failed');
    } finally { await stop(); }
  });

  it('receives a native filesystem save in a disposable root', async () => {
    let resolve;
    const events = [];
    const event = new Promise(done => { resolve = done; });
    const stop = watchRoots(config, { changed: dir => { if (dir === a) resolve(dir); }, error: err => { throw err; }, debounceMs: 5,
      watch: (dir, options, callback) => fs.watch(dir, options, (event, file) => { events.push([event, file]); callback(event, file); }) });
    let timeout;
    try {
      // Native recursive backends register asynchronously and expose no ready event.
      await new Promise(resolve => setTimeout(resolve, 100));
      fs.writeFileSync(path.join(a, 'SKILL.md'), skill('a') + 'Saved.\n');
      expect(await Promise.race([event, new Promise((_, reject) => { timeout = setTimeout(() => reject(Error(`No fixture watch event: ${JSON.stringify(events)}`)), 3000); })])).toBe(a);
    } finally { clearTimeout(timeout); await stop(); }
  });
});
