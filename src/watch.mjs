import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateConfig, taskRunsOnNode, authorizedPackage, packageHash, optimizerConfigHash, patchOptimizerRecord } from '../cli.mjs';

// A brain is installed as a skill package, so its folder also holds live runtime state
// (logs, sessions, queues, plugins) that changes constantly. Only its skill files are a package change.
const BRAIN_SKILL_ENTRIES = new Set(['SKILL.md', 'references', 'scripts', 'assets']);
const isBrainRuntimeEvent = (dir, parts) => parts.length > 1 && !BRAIN_SKILL_ENTRIES.has(parts[1]) && fs.existsSync(path.join(dir, 'memory-vault'));

/** Debounce filesystem events. The daemon owns startup and shutdown. */
export function watchRoots(config, { changed, error, watch = fs.watch, debounceMs = 250, pollIntervalMs = 60_000 }) {
  const timers = new Map(), watchers = new Set(), polling = new Map();
  let pollTimer;
  let stopped = false, pending = Promise.resolve();
  const reportError = err => { pending = pending.then(() => error(err)).catch(() => {}); };
  const enqueue = dir => {
    clearTimeout(timers.get(dir));
    timers.set(dir, setTimeout(() => {
      timers.delete(dir);
      pending = pending.then(() => stopped ? undefined : changed(dir)).catch(error);
    }, debounceMs));
  };
  const scan = root => {
    if (!fs.existsSync(root.path)) return;
    for (const entry of fs.readdirSync(root.path, { withFileTypes: true })) {
      const dir = path.join(root.path, entry.name);
      if (entry.isDirectory() && !entry.name.startsWith('.') && fs.existsSync(path.join(dir, 'SKILL.md'))) enqueue(dir);
    }
  };
  const fallbackCodes = new Set(['EMFILE', 'ENFILE', 'ENOSPC', 'ENOENT', 'ENOTDIR']);
  const fallback = (root, err, watcher) => {
    if (watcher && watchers.delete(watcher)) watcher.close();
    polling.set(root.path, root);
    reportError(err);
    if (!pollTimer) {
      pollTimer = setInterval(() => {
        if (stopped) return;
        for (const candidate of polling.values()) {
          try { scan(candidate); } catch (failure) { reportError(failure); }
        }
      }, pollIntervalMs);
      pollTimer.unref?.();
    }
  };
  const stop = async () => {
    stopped = true;
    if (pollTimer) clearInterval(pollTimer);
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    for (const watcher of watchers) watcher.close();
    await pending;
  };
  try {
    for (const root of config.roots) {
      let watcher;
      try { watcher = watch(root.path, { recursive: true, persistent: false }, (_event, filename) => {
        if (stopped) return;
        try {
          if (filename === null || filename === undefined) {
            scan(root);
            return;
          }
          const parts = String(filename).split(path.sep);
          if (path.isAbsolute(String(filename)) || parts.some(part => part.startsWith('.') || ['node_modules', 'memory-vault', 'memory-derived'].includes(part))) return;
          const bundled = root.scope === 'global' && parts[0] === 'total-recall' && parts[1] === 'skills' && parts.length > 3;
          const dir = path.join(root.path, ...parts.slice(0, bundled ? 3 : 1));
          if (!bundled && isBrainRuntimeEvent(dir, parts)) return;
          // Some native backends report the root name or a root-qualified path.
          // Rescan authorized packages when the filename cannot name a package.
          if (fs.existsSync(path.join(dir, 'SKILL.md'))) enqueue(dir);
          else scan(root);
        } catch (err) { reportError(err); }
      });
      } catch (err) {
        if (!fallbackCodes.has(err.code)) throw err;
        fallback(root, err);
        continue;
      }
      watcher.on('error', err => {
        if (fallbackCodes.has(err.code)) fallback(root, err, watcher);
        else reportError(err);
      });
      watchers.add(watcher);
    }
  } catch (err) { void stop(); throw err; }
  return stop;
}

async function loadCore() {
  if (!process.env.TR_PACKAGE_ROOT) throw new Error('Run the watch service through the Total Recall daemon');
  const load = name => import(pathToFileURL(path.join(process.env.TR_PACKAGE_ROOT, 'src/core', name + '.mjs')).href);
  const [loader, store, mesh, state, runner, optimizer, log] = await Promise.all([
    load('plugin-loader'), load('plugin-store'), load('mesh'), load('plugin-state'), load('plugin-runner'), load('skill-optimizer'), load('logger'),
  ]);
  return { ...loader, ...store, ...mesh, ...state, ...runner, optimizer, logger: log.logger };
}

/** Same runtime.daemon lifecycle used by the Automations scheduler. */
export async function start({ core, projectRoot = os.homedir(), watch, debounceMs } = {}) {
  core ||= await loadCore();
  const plugin = core.getPlugin('skill-manager', projectRoot);
  const read = () => core.readPluginRecord(plugin);
  const enabled = record => plugin?.valid && core.pluginExecutionEnabled(plugin, { projectRoot }) &&
    record?.optimizer_config && taskRunsOnNode({ command: 'optimize', placement: 'selected-node' }, record, core.getMeshSelf());
  if (!plugin || !enabled(read())) {
    core.logger.info('skill-manager', 'Watch idle: configure authorized roots and select this node, then restart the daemon');
    return async () => {};
  }
  const config = validateConfig(read().optimizer_config);
  const recordError = async error => {
    core.logger.warn('skill-manager', `Watch failed: ${error.message}`);
    await patchOptimizerRecord(core, plugin, { optimizer_watch: { at: new Date().toISOString(), ok: false, error: error.message } });
  };
  return watchRoots(config, { watch, debounceMs,
    error: async error => { try { await recordError(error); } catch (err) { core.logger.warn('skill-manager', err.message); } },
    changed: async requested => {
      const record = read();
      if (!enabled(record) || JSON.stringify(validateConfig(record.optimizer_config)) !== JSON.stringify(config)) return;
      // Deleted packages are removed from the cache by the daily sweep.
      if (!fs.existsSync(path.join(requested, 'SKILL.md'))) return;
      const dir = authorizedPackage(config, requested, core.optimizer);
      const hash = packageHash(dir);
      const previous = record.optimizer_report;
      if (previous?.applied === config.autoApply && previous?.packages?.[dir]?.hash === hash &&
          previous.configHash === optimizerConfigHash(config, true)) return;
      const result = await core.runPluginCommand(plugin, { subcommand: 'optimize', args: ['--package', dir, '--json'], cwd: projectRoot, timeoutMs: 60000 });
      await patchOptimizerRecord(core, plugin, { optimizer_watch: { at: new Date().toISOString(), package: dir, ok: result.ok === true,
        exitCode: result.exitCode ?? null, timedOut: !!result.timedOut } });
      if (!result.ok) core.logger.warn('skill-manager', `Change optimization failed for ${dir} (exit ${result.exitCode})`);
    },
  });
}
