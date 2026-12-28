import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileLeaseStore } from '@gregiteen/ssss-cli/leases';
import { sha256 } from './bundled-skills.mjs';
import { readRepositoryLayer } from './shared-projections.mjs';
import { runSkillSourceOperation } from './skill-update.mjs';

const idPattern = /^[a-z0-9][a-z0-9._-]*$/;
const revisionPattern = /^[a-f0-9]{64}$/;
const genericWords = new Set(('about action actions apply change check current data docs document edit example file find ' +
  'get guidance help implementation instructions manage new owning project read relevant request result review run scope ' +
  'selected show skill skills source status task test tool update use verify with work write').split(' '));
const words = text => String(text || '').toLowerCase().match(/[a-z][a-z0-9]+/g) || [];
const relevantWords = text => words(text).filter(word => word.length > 2 && !genericWords.has(word));

async function loadHost(projectRoot, { write = true } = {}) {
  const host = process.env.TR_PACKAGE_ROOT;
  if (!host) throw new Error('Load task-skills through the Total Recall plugin runtime');
  const load = file => import(pathToFileURL(path.join(host, 'src', file)).href);
  const [{ getPlugin }, store, registry, agentDirs, optimizer] = await Promise.all([
    load('core/plugin-loader.mjs'), load('core/plugin-store.mjs'),
    load('core/skills-registry.mjs'), load('cli/agent-dir.mjs'), load('core/skill-optimizer.mjs'),
  ]);
  const plugin = getPlugin('skill-manager', projectRoot);
  if (!plugin?.valid) throw new Error('Skill Manager is unavailable for this repository');
  const record = store.readPluginRecord(plugin);
  if (!record?.optimizer_config) throw new Error('Skill Manager has no local authorized roots');
  if (write) {
    const node = String(record.task_nodes?.optimize || '').toLowerCase();
    const self = (await load('core/mesh.mjs')).getMeshSelf();
    if (!node || !self?.hostname ||
        (node !== self.hostname.toLowerCase() && node !== self.ip)) throw new Error('Skill Manager has no write authorization on this node');
  }
  return { config: record.optimizer_config, plugin, store, registry, agentDirs, optimizer, includeProjections: false };
}

function matchingIds(query, entries) {
  const text = ` ${words(query).join(' ')} `;
  const terms = new Set(relevantWords(query));
  return [...entries.entries()].map(([id, descriptions]) => {
    const identity = words(id);
    const named = identity.length && text.includes(` ${identity.join(' ')} `) &&
      (identity.length > 1 || !genericWords.has(identity[0]));
    const fit = Math.max(...descriptions.map(description =>
      new Set(relevantWords(description).filter(word => terms.has(word))).size));
    return { id, score: named ? 100 + identity.length : fit >= 2 ? fit : 0 };
  }).filter(item => item.score).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

async function readScoped(id, scope, projectRoot, owner) {
  try {
    const result = await runSkillSourceOperation({
      mode: 'export', id, scope, ...(scope === 'repository' && { repo: projectRoot }),
    }, owner);
    return { skillId: id, scope, source: result.source, content: result.content };
  } catch (error) {
    if (!['SOURCE_MISSING', 'SOURCE_NOT_REGISTERED', 'UNAUTHORIZED_SCOPE'].includes(error.code)) throw error;
    return null;
  }
}

/** Passive triggering uses the query itself. Action labels authorize work and do not indicate relevance. */
export async function resolveTaskSkills({ query, projectRoot }, dependencies) {
  if (!String(query || '').trim()) return { status: 'ready', skills: [] };
  try {
    const owner = dependencies || await loadHost(projectRoot, { write: false });
    const { registry, agentDirs } = owner;
    const repo = fs.realpathSync.native(projectRoot);
    const globalBrain = agentDirs.getGlobalBrainDir();
    const project = agentDirs.detectProjectBrain(repo);
    const catalogs = project?.projectRoot && fs.realpathSync.native(project.projectRoot) === repo
      ? [registry.loadRegistry(project.brainDir), registry.loadRegistry(globalBrain)] : [registry.loadRegistry(globalBrain)];
    const entries = new Map();
    for (const catalog of catalogs) {
      for (const { id, description } of Object.values(catalog.skills)) {
        if (!idPattern.test(id || '') || id.includes('..')) continue;
        entries.set(id, [...entries.get(id) || [], description]);
      }
    }
    const matches = matchingIds(query, entries);
    let selected;
    for (const { id, score } of matches) {
      if (selected && score < selected.score) break;
      const global = await readScoped(id, 'global', repo, owner);
      const wrapper = global && readRepositoryLayer({ projectRoot: repo, skillId: id, globalSource: global.source, registry, brainDir: globalBrain });
      const skill = wrapper ? { ...global, layers: [
        { scope: global.scope, source: global.source, content: global.content }, wrapper,
      ] } : await readScoped(id, 'repository', repo, owner) || global;
      if (!skill) continue;
      if (selected) return { status: 'ready', skills: [] };
      selected = { skill, score };
    }
    return { status: 'ready', skills: selected ? [selected.skill] : [] };
  } catch (error) {
    return { status: 'unavailable', skills: [], detail: error.message };
  }
}

function receiptResult(receipt) {
  return { status: receipt.status, receiptId: receipt.id,
    ...(receipt.detail && { detail: receipt.detail }), ...(receipt.result && { result: receipt.result }) };
}

function receipts(owner) {
  return owner.store.readPluginRecord(owner.plugin)?.skill_placements || {};
}

async function withPlacement(owner, id, work) {
  const leases = owner.placementLeases || new FileLeaseStore(path.join(path.dirname(owner.store.vaultFor(owner.plugin)), 'config', 'skill-manager', 'placement-leases'));
  const lease = await leases.acquire({ workspace_id: 'local', target: id, principal_id: 'skill-manager', operation_id: 'lesson-placement' });
  try { return await work(); }
  finally { await leases.release(lease); }
}

async function savePlacement(owner, receipt) {
  for (let attempt = 0; ; attempt++) {
    try {
      await owner.store.patchPluginRecord(owner.plugin, { skill_placements: { ...receipts(owner), [receipt.id]: receipt } });
      return receiptResult(receipt);
    } catch (error) {
      if (attempt === 4 || !/version (?:mismatch|conflict)/i.test(error.message)) throw error;
    }
  }
}

function scopeRequest(target) {
  return { id: target.skillId, scope: target.scope, ...(target.scope === 'repository' && { repo: target.projectRoot }) };
}

/** Accept a lesson for explicit review. A directive is never treated as an authored patch. */
export async function submitLessonPlacement({ id, target, placement, evidence, directive }, dependencies) {
  if (!revisionPattern.test(id || '') || !idPattern.test(target?.skillId || '') || !revisionPattern.test(target?.revision || '') ||
      placement?.kind !== 'skill' || placement.skillId !== target.skillId || placement.scope !== target.scope ||
      typeof evidence?.sourceRef !== 'string' || !evidence.sourceRef.trim() || typeof directive !== 'string' || !directive.trim()) {
    return { status: 'pending', detail: 'Lesson placement needs a scoped source revision and session evidence' };
  }
  const owner = dependencies || await loadHost(target.projectRoot);
  const evidenceRef = { sourceRef: evidence.sourceRef, entry: evidence.entry, offset: evidence.offset };
  const request = scopeRequest(target);
  const key = sha256(JSON.stringify([request, directive, evidenceRef, evidence.quote]));
  return withPlacement(owner, id, async () => {
    const prior = receipts(owner)[id];
    if (prior) return prior.key === key ? receiptResult(prior)
      : { status: 'conflict', receiptId: id, detail: 'Lesson ID already binds different evidence or scope' };
    const source = await runSkillSourceOperation({ ...request, mode: 'export' }, owner);
    const status = source.source.revision === target.revision ? 'submitted' : 'conflict';
    return savePlacement(owner, { id, key, status, target: request, directive, evidence: evidenceRef,
      expectedRevision: target.revision, ...(status === 'conflict' && { detail: 'Canonical source revision changed' }) });
  });
}

/** Apply the reviewed replacement through the same canonical path as update-apply. */
export async function applyLessonPlacement(id, patch, projectRoot, dependencies) {
  if (!revisionPattern.test(id || '')) throw new Error('Specify a lesson placement receipt ID');
  const owner = dependencies || await loadHost(projectRoot);
  return withPlacement(owner, id, async () => {
    let receipt = receipts(owner)[id];
    if (!receipt) throw new Error('Skill Manager lesson placement was not found');
    if (receipt.target.scope === 'repository' &&
        fs.realpathSync.native(receipt.target.repo) !== fs.realpathSync.native(projectRoot)) throw new Error('This placement belongs to another repository');
    if (receipt.status !== 'submitted') return receiptResult(receipt);
    if (patch?.expectedRevision !== receipt.expectedRevision) return { status: 'conflict', receiptId: id, detail: 'Patch revision differs from the submitted revision' };
    const revision = sha256(JSON.stringify([patch.expectedRevision, patch.before, patch.after,
      ...(patch.path === undefined || patch.path === 'SKILL.md' ? [] : [patch.path])]));
    if (receipt.patchRevision && receipt.patchRevision !== revision) return { status: 'conflict', receiptId: id, detail: 'A different patch is already recorded for this placement' };
    patch = { ...patch, provenance: `session://${receipt.evidence.sourceRef}` };
    const request = { ...receipt.target, patch };
    if (receipt.proposedRevision) {
      const current = await runSkillSourceOperation({ ...request, mode: 'export' }, owner);
      if (current.source.revision === receipt.proposedRevision) {
        return savePlacement(owner, { ...receipt, status: 'applied', result: current.source });
      }
    }
    try {
      const preview = await runSkillSourceOperation({ ...request, mode: 'preview' }, owner);
      if (preview.status === 'unchanged') return savePlacement(owner, { ...receipt, status: 'duplicate' });
      receipt = { ...receipt, patchRevision: revision, proposedRevision: preview.proposedRevision };
      await savePlacement(owner, receipt);
      const result = await runSkillSourceOperation({ ...request, mode: 'apply' }, { ...owner, includeProjections: true });
      return savePlacement(owner, { ...receipt, status: 'applied', result: { source: result.source, projections: result.projections } });
    } catch (error) {
      if (!['STALE_REVISION', 'EDIT_CONFLICT', 'PROTECTED_CONTENT'].includes(error.code)) throw error;
      return savePlacement(owner, { ...receipt, status: 'conflict', detail: error.message });
    }
  });
}
