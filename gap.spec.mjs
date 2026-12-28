import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as optimizer from './node_modules/total-recall-brain/src/core/skill-optimizer.mjs';
import { dispatchGap, runOperation, validateConfig } from './cli.mjs';
import { handleGap } from './src/gap.mjs';
import { MemoryLeaseStore } from '@gregiteen/ssss-cli/leases';

let root, config, states, save;
const source = 'https://example.org/official/specification';
const content = `---\nname: fixture-topic\ndescription: A researched fixture topic\nrepo_scoped: false\n---\nRead the [official specification](${source}).\n`;
const answer = () => ({ ok: true, response: JSON.stringify({ skill: content, sources: [{ url: source, title: 'Official fixture spec', summary: 'Controlled research finding' }] }), receiptId: 'fixture-receipt' });
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sm-gap-')));
  const skills = path.join(root, 'skills'); fs.mkdirSync(skills);
  config = validateConfig({ node: 'fixture-node', autoApply: true, maxTokens: 900, roots: [{ path: skills, scope: 'global' }], gap: { agent: 'fixture-agent', workspace: root } });
  states = [];
  save = vi.fn(async (_id, record) => { states.push(record); });
});
afterEach(() => { vi.restoreAllMocks(); process.exitCode = 0; fs.rmSync(root, { recursive: true, force: true }); });
const request = options => handleGap({ topic: 'fixture-topic', evidence: 'session:fixture#turn-3', config, optimizer, save, dispatch: async () => answer(), ...options });

describe('skill gap review flow', () => {
  it('records evidence, routes, dispatches research read-only and keeps a valid draft in review', async () => {
    const dispatch = vi.fn(async () => answer());
    const files = fs.readdirSync(config.roots[0].path);
    const result = await request({ dispatch });
    expect(result).toMatchObject({ ok: true, status: 'review', evidence: 'session:fixture#turn-3', receiptId: 'fixture-receipt', draft: { filename: 'SKILL.md', content } });
    expect(states.map(state => state.status)).toEqual(['requested', 'requested', 'researching', 'review']);
    expect(dispatch.mock.calls[0][0]).toMatchObject({ agent: 'fixture-agent', cwd: root, permissions: { read: true, write: false, send: false, destructive: false } });
    expect(dispatch.mock.calls[0][0]).toMatchObject({ timeoutMs: 180_000, internalReasoning: true, includedPlanOnly: true, maxTurns: 1, maxTokens: 320_000 });
    expect(dispatch.mock.calls[0][0].prompt).toContain('current official sources');
    expect(result.optimization.status).toBe('current');
    expect(fs.readdirSync(config.roots[0].path)).toEqual(files);
    expect(fs.readdirSync(root)).toEqual(['skills']);
  });

  it('keeps a typed quota deferral retryable and replaces it with one review record', async () => {
    const id = 'gap-job';
    const now = Date.parse('2026-12-01T21:30:00Z');
    const resetsAt = '2026-12-01T22:00:00.000Z';
    const result = await request({ id, now, dispatch: async () => ({ ok: false, failureKind: 'quota', error: 'Quota held', resetsAt }) });
    expect(result).toMatchObject({ ok: false, id, status: 'deferred', retryAt: resetsAt });
    const recovered = await request({ id, now: Date.parse(resetsAt), records: { [id]: result } });
    expect(recovered).toMatchObject({ ok: true, id, status: 'review' });
  });

  it('uses only the supplied model pins and tries the next one when quota blocks the first', async () => {
    const lessonModels = [{ agent: 'fixture-first', model: 'budget-model-a' }, { agent: 'fixture-second', model: 'budget-model-b' }];
    const dispatch = vi.fn().mockResolvedValueOnce({ ok: false, failureKind: 'quota' }).mockResolvedValueOnce(answer());
    expect(await request({ lessonModels, dispatch })).toMatchObject({ ok: true, status: 'review' });
    expect(dispatch.mock.calls.map(([{ agent, model }]) => ({ agent, model }))).toEqual(lessonModels);
    await expect(request({ lessonModels: [{ agent: 'fixture-first' }], dispatch })).rejects.toThrow('approved harness and model pairs');
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it('reuses a recent draft for equivalent topics and records the new evidence', async () => {
    const prior = await request({ topic: 'Retrieving session references' });
    const dispatch = vi.fn(async () => answer());
    for (const topic of ['Retrieving and verifying saved session references', 'Retrieving a session transcript by reference', 'Total Recall session retrieval']) {
      const result = await request({ topic, evidence: 'session://incoming/turns/1-2', records: { [prior.id]: prior }, dispatch });
      expect(result).toMatchObject({ ok: true, status: 'reused', reviewId: prior.id, evidence: 'session://incoming/turns/1-2' });
    }
    expect(dispatch).not.toHaveBeenCalled();
    expect((await request({ topic: 'Session access authorization and retrieval', records: { [prior.id]: prior }, dispatch })).status).toBe('review');
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it('reuses punctuation variants but starts fresh when a draft is old or the previous request failed', async () => {
    const topic = 'macOS encrypted removable-volume automation';
    const prior = await request({ topic });
    const dispatch = vi.fn(async () => answer());
    const ask = record => request({ topic: 'macOS encrypted removable volume automation', records: { [record.id]: record }, dispatch });
    expect((await ask(prior)).status).toBe('reused');
    expect((await ask({ ...prior, updated: '2026-01-01T00:00:00Z' })).status).toBe('review');
    expect((await ask({ ...prior, status: 'failed' })).status).toBe('review');
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it('passes an existing suggestion to research without treating advisory routing as approval', async () => {
    const dir = path.join(config.roots[0].path, 'fixture-topic'); fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'SKILL.md'), content);
    const dispatch = vi.fn(async () => answer());
    const result = await request({ dispatch });
    expect(result.status).toBe('review');
    expect(result.route.selected).toBe('fixture-topic');
    expect(dispatch).toHaveBeenCalledOnce();
    expect(dispatch.mock.calls[0][0].prompt).toContain('fixture-topic');
    expect(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8')).toBe(content);
  });

  it('rejects missing or oversized evidence before any state or provider action', async () => {
    for (const options of [{ topic: '' }, { evidence: '' }, { evidence: 'x'.repeat(2049) }, { topic: 'x'.repeat(4097) }]) await expect(request(options)).rejects.toThrow('Gap requires');
    expect(save).not.toHaveBeenCalled();
  });

  it('records missing configuration, dispatch failures, queued runs and invalid drafts as failures', async () => {
    const absent = await request({ config: { ...config, gap: undefined } });
    expect(absent).toMatchObject({ ok: false, status: 'failed' });
    expect(absent.error).toContain('Configure');
    const replies = [
      { ok: false, error: 'fixture quota' }, { ok: true, response: 'not JSON' },
      { ok: true, response: JSON.stringify({ skill: content, sources: [] }) },
      { ok: true, response: JSON.stringify({ skill: content.replace('false', 'true'), sources: [{ url: source, title: 'Spec', summary: 'Finding' }] }) },
      { ok: true, response: JSON.stringify({ skill: content, sources: [{ url: 'https://example.org/uncited', title: 'Spec', summary: 'Finding' }] }) },
      { ok: true, response: JSON.stringify({ skill: content, sources: [{ url: 'http://example.org', title: 'Spec', summary: 'Finding' }] }) },
    ];
    for (const reply of replies) {
      const result = await request({ dispatch: async () => reply });
      expect(result).toMatchObject({ ok: false, status: 'failed' });
      expect(result.draft).toBeUndefined();
      expect(states.at(-1).status).toBe('failed');
    }
    expect((await request({ dispatch: async () => { throw Error('fixture timeout'); } })).error).toBe('fixture timeout');
    expect(await request({ dispatch: async () => ({ ok: false, queued: true, queueId: 'fixture-queue' }) })).toMatchObject({ ok: false, status: 'queued', queueId: 'fixture-queue' });
  });

  it('validates optional configuration and cannot dispatch before recording the request', async () => {
    for (const gap of [false, {}, { agent: 'x', workspace: 'relative' }, { agent: '../x', workspace: root }]) expect(() => validateConfig({ ...config, gap })).toThrow('Gap');
    const dispatch = vi.fn();
    await expect(request({ dispatch, save: async () => { throw Error('fixture store failed'); } })).rejects.toThrow('fixture store failed');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('uses the native bounded research owner and propagates receipts without CLI overrides', async () => {
    const research = vi.fn(async () => answer());
    const payload = { agent: 'fixture-agent', cwd: root, prompt: 'fixture topic' };
    const load = async () => ({ submitBoundedResearch: research });
    expect(await dispatchGap(root, payload, load)).toEqual(answer());
    expect(research).toHaveBeenCalledWith(payload);
    await expect(dispatchGap(root, payload, async () => ({}))).rejects.toThrow('Metaharness');
    await expect(dispatchGap(root, payload, async () => ({ submitBoundedResearch: async () => 'broken' }))).rejects.toThrow('Metaharness');
    expect(await dispatchGap(root, payload, async () => ({ submitBoundedResearch: async () => ({ ok: false, queued: true, queueId: 'fixture-queue' }) }))).toMatchObject({ queued: true, queueId: 'fixture-queue' });
    await expect(dispatchGap(root, payload, async () => ({ submitBoundedResearch: async () => { throw Error('ETIMEDOUT'); } }))).rejects.toThrow('ETIMEDOUT');
  });

  it('exposes gap in the CLI, preserves earlier requests and reports failures', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    let record = { optimizer_config: config, task_nodes: { optimize: 'fixture-node' }, optimizer_gaps: { prior: { status: 'review' } } };
    const store = { readPluginRecord: () => record, patchPluginRecord: async (_plugin, patch) => { record = { ...record, ...patch }; } };
    const core = [{ getPlugin: () => ({ valid: true }) }, store, { getMeshSelf: () => ({ hostname: 'fixture-node' }) }, optimizer];
    const argv = ['node', 'total-recall', 'skill-manager', 'gap', 'fixture-topic', '--evidence', 'session:fixture', '--json'];
    const leases = new MemoryLeaseStore();
    const options = { core, packageRoot: root, leases };
    await runOperation(argv, { ...options, dispatch: async () => answer() });
    expect(Object.values(record.optimizer_gaps).filter(request => request.draft)).toHaveLength(1);
    expect(record.optimizer_gaps.prior.status).toBe('review');
    await runOperation(argv.with(4, 'unrelated-topic'), { ...options, dispatch: async () => ({ ok: false, error: 'fixture unavailable' }) });
    expect(process.exitCode).toBe(1);
    expect(Object.values(record.optimizer_gaps).some(request => request.error === 'fixture unavailable')).toBe(true);
    await expect(runOperation(argv.slice(0, 5), options)).rejects.toThrow('Usage');
  });
});
