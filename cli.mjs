import { readAuthSecret } from './auth-client.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { FileLeaseStore } from '@gregiteen/ssss-cli/leases';
import { validateDecisionConfig, loadDecisionClient, routeMetadata } from './route.mjs';
import { discoverIdeSkills } from './src/ide-probe.mjs';
import { ingestIdeSkills } from './src/ingest-engine.mjs';
import { handleGap, validateGapConfig } from './src/gap.mjs';
import { runSkillSourceOperation } from './src/skill-update.mjs';
import { bundledSkillIds, bundledSkillManifest, bundledSkillsRoot, projectBundledSkills, verifyBundledProjection } from './src/bundled-skills.mjs';
import { registerBundledSkills } from './src/bundled-registration.mjs';
import { adoptBundledSkills } from './src/bundled-adoption.mjs';
import { applyLessonPlacement } from './src/task-skills.mjs';
import { parseVersionArgs } from './src/version-update.mjs';
import { readSelectedNodeIdentity } from './src/selected-node.mjs';

const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const sourceOperations = { export: 'export', update: 'preview', 'update-apply': 'apply', 'version-preview': 'version-preview', 'version-apply': 'version-apply' };

function parseSourceArgs(command, [id, ...args]) {
  if (command.startsWith('version-')) return { mode: command, ...parseVersionArgs([id, ...args], { apply: command === 'version-apply' }) };
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (!['--scope', '--repo', '--patch'].includes(flag) || Object.hasOwn(options, flag) || !value || value.startsWith('--')) {
      throw new Error('Invalid skill source arguments. See skill-manager --help');
    }
    options[flag] = value;
  }
  const mode = sourceOperations[command];
  if (Boolean(options['--patch']) !== (mode !== 'export')) {
    throw new Error('Specify --patch <JSON file> for update and update-apply');
  }
  return { mode, id, scope: options['--scope'], repo: options['--repo'],
    patch: options['--patch'] && JSON.parse(fs.readFileSync(options['--patch'], 'utf8')) };
}

export async function patchOptimizerRecord(store, plugin, patch) {
  for (let attempt = 0; ; attempt++) {
    try { return await store.patchPluginRecord(plugin, typeof patch === 'function' ? patch(store.readPluginRecord(plugin)) : patch); }
    catch (error) {
      if (attempt === 4 || !/version (?:mismatch|conflict)/i.test(error.message)) throw error;
    }
  }
}

export function validateConfig(input, { allowMissingRoots = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Configuration must be an object');
  if (typeof input.node !== 'string' || !input.node.trim()) throw new Error('Select a mesh node');
  if (typeof input.autoApply !== 'boolean') throw new Error('autoApply must be explicitly true or false');
  if (!Number.isInteger(input.maxTokens) || input.maxTokens < 100 || input.maxTokens > 10000) throw new Error('maxTokens must be 100..10000');
  if (!Array.isArray(input.roots) || !input.roots.length) throw new Error('Authorize at least one skill root');
  const roots = input.roots.map(root => {
    if (!root || !path.isAbsolute(root.path || '')) throw new Error('Skill root must be an absolute path on the selected node');
    if (!['global', 'repository'].includes(root.scope)) throw new Error('Root scope must be global or repository');
    const exists = fs.statSync(root.path, { throwIfNoEntry: false })?.isDirectory();
    if (!exists && allowMissingRoots) return { path: root.path, scope: root.scope, ...(root.scope === 'repository' ? { repoRoot: root.repoRoot } : {}) };
    const physical = fs.realpathSync(root.path);
    if (!fs.statSync(physical).isDirectory()) throw new Error('Skill root must be a directory');
    if (physical.split(path.sep).some(part => ['node_modules', 'memory-vault', 'memory-derived', '.git'].includes(part))) throw new Error('Unauthorized skill root');
    if (root.scope === 'global') return { path: physical, scope: 'global' };
    if (!path.isAbsolute(root.repoRoot || '')) throw new Error('Repository root must be explicit');
    const repoRoot = fs.realpathSync(root.repoRoot);
    if (!physical.startsWith(repoRoot + path.sep)) throw new Error('Skill root must belong to its repository');
    return { path: physical, scope: 'repository', repoRoot };
  });
  let ingestion;
  if (input.ingestion !== undefined) {
    const config = input.ingestion;
    if (!config || !path.isAbsolute(config.targetDir || '') || !Array.isArray(config.sources) || !config.sources.length) throw new Error('Ingestion requires a target and explicit IDE sources');
    const targetDir = fs.realpathSync(config.targetDir);
    if (!roots.some(root => root.scope === 'global' && root.path === targetDir)) throw new Error('Ingestion target must be an authorized global skill root');
    const sources = config.sources.map(source => {
      if (!source || !/^[a-z][a-z0-9-]{0,63}$/.test(source.name || '') || !path.isAbsolute(source.path || '') || !['builtin', 'custom'].includes(source.kind)) throw new Error('Invalid authorized IDE source');
      const resolved = fs.realpathSync(source.path);
      if (!fs.statSync(resolved).isDirectory() || resolved === targetDir || resolved.startsWith(targetDir + path.sep) || targetDir.startsWith(resolved + path.sep)) throw new Error('IDE source must be separate from the authorized target');
      return { name: source.name, kind: source.kind, path: resolved };
    });
    ingestion = { targetDir, sources };
  }
  return { node: input.node.trim(), autoApply: input.autoApply, maxTokens: input.maxTokens, roots, ...(ingestion ? { ingestion } : {}), ...(input.gap !== undefined ? { gap: validateGapConfig(input.gap) } : {}), ...(input.decision ? { decision: validateDecisionConfig(input.decision) } : {}) };
}

// Scope enrollment is incremental: never reconstruct a redacted configuration.
export function rootEnrollment(config, requested) {
  if (!config || !Array.isArray(config.roots)) throw new Error('Configure authorized roots and a selected node first');
  const root = validateConfig({node:config.node,autoApply:false,maxTokens:4000,roots:[requested]}).roots[0];
  const existing=config.roots.filter(r=>{
    if(typeof r.path!=='string')return false;
    try{return fs.realpathSync(r.path)===root.path;}catch{return path.resolve(r.path)===root.path;}
  });
  if(existing.some(r=>r.scope!==root.scope||(root.scope==='repository'&&path.resolve(r.repoRoot||'')!==root.repoRoot)))throw new Error('Existing root has a different authorized scope');
  const changed=existing.length===0;
  return {root,changed,revision:digest(JSON.stringify({config,root})),config:changed?{...config,roots:[...config.roots,root]}:config};
}
function parseRootEnrollment(command,args){
  const [rootPath,scopeFlag,scope,...rest]=args;
  if(scopeFlag!=='--scope'||!['global','repository'].includes(scope)||!path.isAbsolute(rootPath||''))throw new Error('Use root-preview <absolute root> --scope global|repository [--repo <absolute root>]');
  const request={path:rootPath,scope};
  if(scope==='repository'){
    if(rest.shift()!=='--repo'||!path.isAbsolute(rest[0]||''))throw new Error('Repository root required');
    request.repoRoot=rest.shift();
  }
  let revision;
  if(command==='root-apply'){
    if(rest.shift()!=='--revision'||!/^[a-f0-9]{64}$/.test(rest[0]||''))throw new Error('Reviewed revision required');
    revision=rest.shift();
  }
  if(rest.length)throw new Error('Unexpected enrollment arguments');
  return {request,revision};
}

// Include supporting references: a changed requirement invalidates the cached audit.
export function packageHash(dir) {
  const entries = [];
  function visit(folder) {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || ['node_modules', 'memory-vault', 'memory-derived'].includes(entry.name)) continue;
      const target = path.join(folder, entry.name);
      if (entry.isSymbolicLink()) throw Object.assign(new Error('Skill package contains a symlink; review required'), { code: 'SKILL_LINK_REVIEW' });
      if (entry.isDirectory()) visit(target);
      else if (entry.isFile()) entries.push(target);
    }
  }
  // List first: a package that needs review is refused before any file is read.
  visit(dir);
  return digest(JSON.stringify(entries.map(target => [path.relative(dir, target), digest(fs.readFileSync(target))])));
}

const managedPackages = (root, api) => api.skillDirectories(root.path, { includeBundled: root.scope === 'global' });

export function authorizedPackage(config, requested, api) {
  const absolute = path.resolve(requested);
  const physical = fs.realpathSync(absolute);
  if (!fs.lstatSync(absolute).isDirectory()) throw new Error('Package must be a regular directory');
  const root = config.roots.find(root => managedPackages(root, api).includes(physical));
  if (!root || !fs.existsSync(path.join(physical, 'SKILL.md'))) throw new Error('Package is outside authorized skill roots');
  // A link into an authorized root is still an unapproved source path.
  if (path.dirname(physical) !== fs.realpathSync(path.dirname(absolute))) throw new Error('Package alias is not authorized');
  return physical;
}

export const optimizerConfigHash = (config, cleanupLegacy) => digest(JSON.stringify({ config, cleanupLegacy }));

export async function inspect(config, previous, api, { apply = false, cleanupLegacy = false, packagePath } = {}) {
  const configHash = optimizerConfigHash(config, cleanupLegacy);
  const cached = previous?.configHash === configHash && previous?.applied === apply ? previous.packages || {} : {};
  const selected = packagePath === undefined ? null : authorizedPackage(config, packagePath, api);
  const packages = selected ? { ...cached } : {}, results = [], skippedRoots = [];
  for (const root of config.roots) {
    // A saved config can outlive its roots (a moved or removed checkout). Skip a missing
    // root and report it clearly; configure keeps refusing roots that do not exist.
    const stat = fs.statSync(root.path, { throwIfNoEntry: false });
    if (!stat?.isDirectory()) {
      skippedRoots.push({ path: root.path, scope: root.scope, reason: stat ? 'not-a-directory' : 'missing-root' });
      continue;
    }
    const options = { maxTokens: config.maxTokens, apply, ...(root.scope === 'global' ? { globalRoot: root.path } : { repoRoot: root.repoRoot }) };
    for (const dir of managedPackages(root, api)) {
      if (selected && dir !== selected) continue;
      try {
        const before = packageHash(dir);
        if (cached[dir]?.hash === before) {
          packages[dir] = cached[dir];
          results.push({ ...cached[dir].result, cached: true });
          continue;
        }
        const bundled = path.dirname(dir) === bundledSkillsRoot && bundledSkillIds.includes(path.basename(dir));
        let cleanup = null;
        if (!bundled && cleanupLegacy && api.cleanupLegacySkillInjection) {
          try {
            cleanup = api.cleanupLegacySkillInjection(dir);
          } catch (err) {
            // An optimized entrypoint whose references/optimized manifest is absent cannot be
            // safely cleaned or re-optimized. Report it for human review instead of failing
            // the whole optimize run with a raw ENOENT.
            if (err.code === 'ENOENT') {
              results.push({ path: dir, status: 'review', reason: 'optimizer-references-missing' });
              delete packages[dir];
              continue;
            }
            throw err;
          }
        }
        const optimized = api.optimizeSkills([dir], bundled ? { ...options, apply: false } : options)[0];
        // A package marked optimized whose references/optimized manifest is gone cannot be
        // re-optimized safely (the core optimizer throws ENOENT on its first read). Report it
        // as a review item with an actionable reason rather than failing the whole run.
        const truncated = optimized?.status === 'error' && /ENOENT/.test(optimized.reason || '')
          && /references/.test(optimized.reason || '');
        const result = truncated ? { path: dir, status: 'review', reason: 'optimizer-references-missing' }
          : cleanup ? { ...optimized, legacyCleanup: cleanup } : optimized;
        results.push(result);
        if (result.status === 'error') delete packages[dir];
        else packages[dir] = { hash: packageHash(dir), result: result.status === 'applied' ? { ...result, status: 'current', reason: 'previously-applied', saved: 0 } : result };
      } catch (err) {
        delete packages[dir];
        results.push({ path: dir, status: err.code === 'SKILL_LINK_REVIEW' ? 'review' : 'error', reason: err.message });
      }
    }
  }
  return { at: new Date().toISOString(), configHash, applied: apply, packages, results, skippedRoots,
    counts: results.reduce((counts, result) => ({ ...counts, [result.status]: (counts[result.status] || 0) + 1 }), {}) };
}

// Minimized, selected-node-only view for the native Home. Never expose authorized
// root paths, package rows, optimizer gaps, revisions or provider configuration.
export function nativeSkillSummary(record, selectedNode) {
  const report = record?.optimizer_report;
  const state = !record?.optimizer_config ? 'unconfigured' : !selectedNode ? 'unavailable' : !report?.counts || !Number.isFinite(Date.parse(report.at)) ? 'not-observed' : 'observed';
  const keys = ['review', 'error', 'current', 'applied'];
  const counts = state === 'observed' ? Object.fromEntries(keys.map(key=>[key,Number.isSafeInteger(report.counts[key]??0)&&(report.counts[key]??0)>=0?(report.counts[key]??0):null])) : null;
  return {coverage:'selected-node-review-counts-only',state,observedAt:state==='observed'?new Date(report.at).toISOString():null,counts};
}
export async function runOperation(argv, dependencies = {}) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: total-recall skill-manager <configure|status|home-summary|audit|optimize|gap|route|discover-ide|ingest-ide|ingest-ide-apply|export|update|update-apply|version-preview|version-apply|bundled-register|bundled-register-apply|bundled-adopt|bundled-adopt-apply|bundled-project|bundled-verify|lesson-apply> [--json]');
    console.log('configure <file>: authorize roots/node explicitly; status: report configuration and previous results; audit: inspect authorized skills; optimize: apply only authorized changes; route: typed decision routing.');
    console.log('root-preview <absolute root> --scope global|repository [--repo <absolute root>]; root-apply with the same arguments plus --revision <reviewed revision>. Preserve all existing settings.');
    console.log('discover-ide and ingest-ide read authorized sources. ingest-ide-apply --revision <preview revision> copies and registers only the approved skills on the selected node.');
    console.log('optimize [--package <path>]: process authorized packages and remove retired injected memory. gap <topic> --evidence <session ref>: research and draft for review through configured Metaharness.');
    console.log('export <id> --scope global|repository [--repo <absolute path>]: read the registered skill and its revision.');
    console.log('update / update-apply <id> --scope global|repository [--repo <absolute path>] --patch <JSON file>: preview or save an exact authored text edit. The patch has expectedRevision, provenance, before and after fields and an optional package-relative path (default SKILL.md).');
    console.log('version-preview <id> --scope global|repository [--repo <absolute path>] --version <semver> --expected-revision <rev> [--provenance <text>]: preview a version-only change without writes.');
    console.log('version-apply <id> --scope global|repository [--repo <absolute path>] --version <semver> --expected-revision <rev> --provenance <text>: apply a version-only change and record its receipt. Supply a repository path for repository scope.');
    console.log('bundled-register: preview canonical registration. bundled-register-apply --revision <plan revision>: apply the reviewed registration.');
    console.log('bundled-adopt [--repo <absolute path>]: preview existing bundled installations. bundled-adopt-apply --revision <plan revision> [--repo <absolute path>]: adopt only verified targets.');
    console.log('bundled-project [--out <new absolute directory> --revision <projection revision>]: describe or build the public Core scaffold projection.');
    console.log('bundled-verify <projection root> --revision <projection revision>: verify an isolated public projection.');
    console.log('lesson-apply <receipt ID> --patch <JSON file>: apply a reviewed submitted lesson to its original scoped source.');
    return;
  }
  argv = argv.filter(arg => arg !== '--json');
  const packageRoot = dependencies.packageRoot || process.env.TR_PACKAGE_ROOT;
  if (!packageRoot) throw new Error('Run through total-recall skill-manager');
  const load = module => import(pathToFileURL(path.join(packageRoot, 'src/core', module)).href);
  // Core's plugin task scheduler moved to the automations plugin; placement is checked here.
  const [{ getPlugin }, store, mesh, optimizer] = dependencies.core || await Promise.all([
    load('plugin-loader.mjs'), load('plugin-store.mjs'), load('mesh.mjs'), load('skill-optimizer.mjs')
  ]);
  const plugin = getPlugin('skill-manager');
  if (!plugin?.valid) throw new Error('Install a valid skill-manager plugin first');
  const command = argv[3] || 'status';
  // One place for skills: the management verbs that used to live only in the core `skill`
  // built-in run here, through the same core implementation (no second copy of the logic).
  // `status` stays skill-manager's own audit view; `skill-status` maps to the registry status.
  const delegated = {
    list: 'list', ls: 'list', find: 'find', scan: 'scan', create: 'create', new: 'create',
    install: 'install', add: 'install', load: 'install', remove: 'remove', rm: 'remove',
    register: 'register', unregister: 'unregister', deploy: 'deploy', registry: 'registry',
    track: 'track', discover: 'discover', sync: 'sync', push: 'push', pull: 'pull',
    publish: 'publish', 'generate-expert': 'generate-expert', edit: 'edit',
    'skill-status': 'status', 'sync-registry': 'sync-registry', links: 'links',
    'refresh-platform': 'refresh-platform', optimize: 'optimize', config: 'config',
  };
  // Scheduled and watched packages use the plugin's authorized roots and reporting.
  const explicitTarget = argv.slice(4).some(arg => /^--(?:skill|root)(?:=|$)/.test(arg));
  if (Object.hasOwn(delegated, command) && (command !== 'optimize' || explicitTarget)) {
    const skill = await import(pathToFileURL(path.join(packageRoot, 'src/cli/skill.mjs')).href);
    return skill.default([delegated[command], ...argv.slice(4)]);
  }
  if (command === 'bundled-project' || command === 'bundled-verify') {
    if (command === 'bundled-project' && argv.length === 4) console.log(JSON.stringify(bundledSkillManifest()));
    else if (command === 'bundled-project' && argv.length === 8 && argv[4] === '--out' && argv[6] === '--revision') {
      console.log(JSON.stringify(projectBundledSkills(argv[5], argv[7])));
    } else if (command === 'bundled-verify' && argv.length === 7 && argv[5] === '--revision') {
      console.log(JSON.stringify(verifyBundledProjection(argv[4], argv[6])));
    } else throw new Error('Invalid bundled projection arguments. See skill-manager --help');
    return;
  }
  let record = store.readPluginRecord(plugin);
  if (command === 'configure') {
    if (argv.length !== 5) throw new Error('Usage: skill-manager configure <JSON file on selected node>');
    const config = validateConfig(JSON.parse(fs.readFileSync(argv[4], 'utf8')));
    const self = await readSelectedNodeIdentity(mesh, load, dependencies.warmMeshStatus);
    if (!taskRunsOnNode({ command: 'optimize', placement: 'selected-node' }, { task_nodes: { optimize: config.node } }, self)) {
      throw new Error('Configure on the selected node using mesh exec <node>; no remote paths are guessed');
    }
    await store.patchPluginRecord(plugin, { optimizer_config: config, task_nodes: { ...record?.task_nodes, optimize: config.node } });
    console.log(JSON.stringify({ configured: true, ...config }));
    return;
  }
  if (command === 'home-summary') {
    if (argv.length !== 4) throw new Error('Usage: present skill-manager home-summary [--json]');
    let selectedNode=false;
    if(record?.optimizer_config){try {const self=await readSelectedNodeIdentity(mesh,load,dependencies.warmMeshStatus);selectedNode=taskRunsOnNode({command:'optimize',placement:'selected-node'},record,self);}catch{}}
    console.log(JSON.stringify(nativeSkillSummary(record,selectedNode)));
    return;
  }
  if (command === 'status') {
    const config = record?.optimizer_config || null;
    // A configured transport URL can contain private query or path data.
    const publicConfig = config?.decision ? { ...config, decision: {
      ...config.decision, endpoint: undefined,
    } } : config;
    console.log(JSON.stringify({ configured: !!record?.optimizer_config, node: record?.task_nodes?.optimize || null,
      config: publicConfig, lastReport: record?.optimizer_report || null,
      lastChangeRun: record?.optimizer_watch || null, gaps: record?.optimizer_gaps || {} }));
    return;
  }
  if (!Object.hasOwn(sourceOperations, command) &&
      !['root-preview', 'root-apply', 'audit', 'optimize', 'gap', 'route', 'discover-ide', 'ingest-ide', 'ingest-ide-apply', 'bundled-register', 'bundled-register-apply', 'bundled-adopt', 'bundled-adopt-apply', 'lesson-apply'].includes(command)) throw new Error('Unknown skill-manager command');
  if (!record?.optimizer_config) throw new Error('Configure authorized roots and a selected node first');
  const self = await readSelectedNodeIdentity(mesh, load, dependencies.warmMeshStatus);
  if (!taskRunsOnNode({ command: 'optimize', placement: 'selected-node' }, record, self)) throw new Error('This is not the selected mesh node');
  if (command === 'root-preview' || command === 'root-apply') {
    const {request,revision}=parseRootEnrollment(command,argv.slice(4));
    let plan=rootEnrollment(record.optimizer_config,request);
    if(command==='root-apply'){
      if(plan.revision!==revision)throw new Error('Enrollment revision changed; preview again');
      if(plan.changed)await patchOptimizerRecord(store,plugin,current=>{
        if(!taskRunsOnNode({command:'optimize',placement:'selected-node'},current,self))throw new Error('Selected node changed; preview again');
        plan=rootEnrollment(current.optimizer_config,request);
        if(plan.revision!==revision)throw new Error('Enrollment revision changed; preview again');
        return {optimizer_config:plan.config};
      });
    }
    console.log(JSON.stringify({ok:true,root:plan.root,revision:plan.revision,changed:plan.changed,applied:command==='root-apply'&&plan.changed}));
    return;
  }
  if (command === 'lesson-apply') {
    if (argv.length !== 7 || argv[5] !== '--patch') throw new Error('Use lesson-apply <receipt ID> --patch <JSON file>');
    console.log(JSON.stringify(await applyLessonPlacement(argv[4], JSON.parse(fs.readFileSync(argv[6], 'utf8')), process.cwd())));
    return;
  }
  if (Object.hasOwn(sourceOperations, command) || ['bundled-register', 'bundled-register-apply', 'bundled-adopt', 'bundled-adopt-apply'].includes(command)) {
    const [registry, agentDirs] = await Promise.all([
      load('skills-registry.mjs'),
      import(pathToFileURL(path.join(packageRoot, 'src/cli/agent-dir.mjs')).href),
    ]);
    let receipt;
    if (command === 'bundled-adopt' || command === 'bundled-adopt-apply') {
      const apply = command === 'bundled-adopt-apply';
      const tail = argv.slice(apply ? 6 : 4);
      if ((apply && (argv[4] !== '--revision' || !/^[a-f0-9]{64}$/.test(argv[5] || ''))) ||
          (tail.length && !(tail.length === 2 && tail[0] === '--repo' && tail[1]))) {
        throw new Error('Use bundled-adopt [--repo <absolute path>] or bundled-adopt-apply --revision <plan revision> [--repo <absolute path>]');
      }
      receipt = await adoptBundledSkills({ expectedRevision: apply ? argv[5] : undefined, repo: tail[1] },
        { config: record.optimizer_config, registry, agentDirs, optimizer });
    } else if (Object.hasOwn(sourceOperations, command)) {
      const request = parseSourceArgs(command, argv.slice(4));
      receipt = await runSkillSourceOperation(request, { config: record.optimizer_config, registry, agentDirs, optimizer });
    } else {
      const apply = command === 'bundled-register-apply';
      if (!(apply ? argv.length === 6 && argv[4] === '--revision' : argv.length === 4)) {
        throw new Error('Use bundled-register to preview or bundled-register-apply --revision <plan revision> to write');
      }
      receipt = await registerBundledSkills({ expectedRevision: apply ? argv[5] : undefined,
        brainDir: agentDirs.getGlobalBrainDir(), config: record.optimizer_config, registry });
    }
    console.log(JSON.stringify(receipt));
    if (receipt.ok === false) process.exitCode = 1;
    return;
  }
  // Saved configuration: a root whose checkout has moved or been removed is skipped and
  // reported by inspect(); configure and root enrollment stay strict.
  const config = validateConfig(record.optimizer_config, { allowMissingRoots: true });
  if (command === 'gap') {
    if (argv[5] !== '--evidence' || !(argv.length === 7 || (argv.length === 9 && argv[7] === '--lesson-models'))) {
      throw new Error('Usage: skill-manager gap <topic> --evidence <session ref> [--lesson-models <JSON pairs>]');
    }
    const lessonModels = argv.length === 9 ? JSON.parse(argv[8]) : undefined;
    const leases = dependencies.leases || new FileLeaseStore(path.join(path.dirname(store.vaultFor(plugin)), 'config', 'skill-manager', 'gap-leases'));
    const lease = await leases.acquire({ workspace_id: 'local', target: 'skill-gap', principal_id: 'skill-manager', operation_id: 'gap' }, 600_000);
    let result;
    try {
      result = await handleGap({ topic: argv[4], evidence: argv[6], config, optimizer, lessonModels,
        id: digest(JSON.stringify([argv[4], argv[6]])).slice(0, 32),
        records: store.readPluginRecord(plugin)?.optimizer_gaps,
        save: (id, request) => patchOptimizerRecord(store, plugin, current => ({ optimizer_gaps: { ...current?.optimizer_gaps, [id]: request } })),
        dispatch: dependencies.dispatch || (request => dispatchGap(packageRoot, request)),
      });
    } finally {
      await leases.release(lease);
    }
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
    return;
  }
  if (['discover-ide', 'ingest-ide', 'ingest-ide-apply'].includes(command)) {
    const apply = command === 'ingest-ide-apply';
    if (apply ? argv.length !== 6 || argv[4] !== '--revision' || !/^[a-f0-9]{64}$/.test(argv[5] || '') : argv.length !== 4) throw new Error('Use ingest-ide to preview and ingest-ide-apply --revision <preview revision> to write.');
    if (!config.ingestion) throw new Error('Configure authorized IDE sources and a global ingestion target first');
    const skills = discoverIdeSkills(config.ingestion.sources);
    if (command === 'discover-ide') {
      console.log(JSON.stringify({ ok: true, count: skills.length, skills }, null, 2));
      return;
    }
    const dryRun = command === 'ingest-ide';
    const register = dryRun ? undefined : target => {
      const result = spawnSync(process.execPath, [path.join(packageRoot, 'bin', 'total-recall.mjs'), 'skill', 'register', target, '--global'], {
        cwd: process.cwd(), encoding: 'utf8', timeout: 30_000, maxBuffer: 128 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      });
      if (result.error || result.status !== 0) throw new Error(`Skill registry command failed (${result.error?.code ?? result.status ?? result.signal ?? 'unknown'})`);
    };
    const report = ingestIdeSkills({ dryRun, targetDir: config.ingestion.targetDir, skills, expectedRevision: apply ? argv[5] : undefined, register: dependencies.register || register });
    if (!dryRun) {
      report.optimizations = [];
      for (const row of report.results.filter(row => row.registration === 'registered')) {
        const optimization = await inspect(config, record.optimizer_report, optimizer, { apply: config.autoApply, packagePath: row.destPath });
        await store.patchPluginRecord(plugin, { optimizer_report: optimization });
        record = store.readPluginRecord(plugin);
        report.optimizations.push(optimization);
        if (optimization.counts.error || optimization.counts.review) report.ok = false;
      }
    }
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
    return;
  }
  if (command === 'route') {
    if (argv.length !== 5 && argv.length !== 7 || argv.length === 7 && argv[5] !== '--repo') throw Error('Usage: skill-manager route <task> [--repo <repository on selected node>]');
    const repoRoot = argv[6] || process.cwd();
    const client = config.decision ? await loadDecisionClient(config.decision, getPlugin(config.decision.plugin)) : null;
    let request;
    if (client) {
      const value = readAuthSecret(config.decision.secretKey);
      const secret = { found: !!value, value };
      if (secret.found) {
        request = options => client({ ...options, apiKey: secret.value });
        request.fingerprint = client.fingerprint;
      }
    }
    const result = await routeMetadata(argv[4], config, optimizer, { repoRoot, request, previous: record.optimizer_route });
    if (!result.cached) await store.patchPluginRecord(plugin, { optimizer_route: result });
    console.log(JSON.stringify(result));
    return;
  }
  if (command === 'audit' && argv.length !== 4 || command === 'optimize' && !(argv.length === 4 || argv.length === 6 && argv[4] === '--package' && argv[5])) throw new Error('Usage: skill-manager optimize [--package <path>] or audit');
  const report = await inspect(config, record.optimizer_report, optimizer, {
    apply: command === 'optimize' && config.autoApply,
    cleanupLegacy: command === 'optimize',
    packagePath: argv[5],
  });
  const reviewRequests = report.results.flatMap(result => {
    if (result.status === 'candidate') return [{ path: result.path, reason: 'automatic-application-disabled', action: 'Approve this optimization or keep its current entrypoint' }];
    if (result.status === 'review') return [{ path: result.path, reason: result.reason, action: 'Review the package and resolve its reported ownership or source issue' }];
    return [];
  });
  const outcome = { ...report, status: report.counts.error ? 'error' : reviewRequests.length ? 'review' : 'success',
    reviewRequests, ...(reviewRequests.length > 0 && { reviewSummary: `Review ${reviewRequests.length} package(s) in Skill Manager status for the reason and requested action.` }) };
  if (command === 'optimize') await patchOptimizerRecord(store, plugin, { optimizer_report: outcome });
  console.log(JSON.stringify(outcome));
  if (report.counts.error) process.exitCode = 1;
  else if (command === 'audit' && report.counts.review) process.exitCode = 2;
}

/** The native Metaharness reasoning owner enforces one included-plan, read-only turn and returns its receipt. */
export async function dispatchGap(packageRoot, request, load = async () => {
  const { loadPluginModule } = await import(pathToFileURL(path.join(packageRoot, 'src/core/plugin-runtime.mjs')).href);
  return loadPluginModule('meta-harness', 'reasoning-runtime', { activeRequired: true, projectRoot: request.cwd });
}) {
  const owner = await load();
  if (typeof owner.submitBoundedResearch !== 'function') throw new Error('Installed Metaharness does not support the bounded research owner; update Metaharness before retrying.');
  const response = await owner.submitBoundedResearch(request);
  if (typeof response?.ok !== 'boolean') throw new Error('Metaharness returned no structured research result');
  return response;
}

/** Does a task with `selected-node` placement run on this node? (Same rule as the automations scheduler.) */
export function taskRunsOnNode(task, record, self) {
  if (task.placement !== 'selected-node') return true;
  const selected = String(record?.task_nodes?.[task.command] || '').trim();
  if (!selected || !self?.hostname) return false;
  return selected === self.ip || selected.toLowerCase() === String(self.hostname).toLowerCase();
}

export async function run(argv) {
  try { await runOperation(argv); }
  catch (error) {
    if (argv.includes('--json')) {
      const refusal = { ok: false, error: error.message, ...(error.code && { code: error.code }) };
      if (argv[3] === 'version-preview' && error.code) Object.assign(refusal, {
        status: 'refused', proposedRevision: null, reasons: [{ code: error.code, message: error.message }],
      });
      console.log(JSON.stringify(refusal));
    } else console.error(error.message);
    process.exitCode = 1;
  }
}
