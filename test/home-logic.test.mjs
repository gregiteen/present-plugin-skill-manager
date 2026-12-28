import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.HTMLElement = class {
  attachShadow() {
    return { innerHTML: '', querySelectorAll: () => [], getElementById: () => null, querySelector: () => null };
  }
};
globalThis.customElements = { get: () => undefined, define: () => {} };

const { asObject, escapeHtml, ownerResult, SkillManagerHome } = await import('../ui/home.js');

test('decodes real host envelopes and preserves a review report', () => {
  assert.deepEqual(ownerResult({ success: true, output: '{"configured":true}' }), { configured: true });
  assert.deepEqual(ownerResult({ success: false, exitCode: 2, output: '{"results":[],"counts":{"review":1}}' }), { results: [], counts: { review: 1 } });
  assert.throws(() => ownerResult({ success: false, output: '{"ok":false,"error":"Denied"}' }), /Denied/);
});

test('shows completed audit and optimization reports rejected for nonzero exits', async () => {
  const home = new SkillManagerHome();
  const report = { results: [], counts: { review: 2, error: 1 } };
  home.host = { run: async () => { throw new Error(`owner diagnostic\n${JSON.stringify(report)}\n`); } };
  await home.runAudit();
  assert.deepEqual(home.auditData, report);
  assert.match(home.actionMessage.text, /2 to review and 1 errors/);
  await home.runOptimize();
  assert.match(home.actionMessage.text, /1 errors/);
  home.host = { run: async () => { throw new Error('Execution denied'); } };
  await home.runAudit();
  assert.match(home.actionMessage.text, /Audit failed: Execution denied/);
});

test('asObject handles valid JSON strings, objects, and malformed inputs', () => {
  assert.deepEqual(asObject('{"configured":true}'), { configured: true });
  assert.deepEqual(asObject({ configured: false }), { configured: false });
  assert.equal(asObject('invalid json'), null);
  assert.equal(asObject(null), null);
  assert.equal(asObject([1, 2, 3]), null);
});

test('escapeHtml sanitizes HTML entities correctly', () => {
  assert.equal(escapeHtml('<script>alert("xss")</script>'), '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
  assert.equal(escapeHtml("Tom & Jerry's"), 'Tom &amp; Jerry&#39;s');
  assert.equal(escapeHtml(123), '');
});

test('SkillManager Home declares five operational screens', () => {
  const card = new SkillManagerHome();
  assert.equal(card.screens.length, 5);
  assert.deepEqual(
    card.screens.map((s) => s.id),
    ['status', 'audit', 'optimize', 'route', 'ingest']
  );
});

test('SkillManager Home computes accurate operational verdicts', () => {
  const card = new SkillManagerHome();

  // Disconnected
  assert.equal(card.computeVerdict().tone, 'muted');

  // Unconfigured
  card.statusData = { configured: false };
  assert.equal(card.computeVerdict().tone, 'warn');
  assert.equal(card.computeVerdict().label, 'Unconfigured');

  // Active
  card.statusData = { configured: true, node: 'mac-mini', lastReport: { counts: { applied: 2 } } };
  assert.equal(card.computeVerdict().tone, 'ok');
  assert.equal(card.computeVerdict().label, 'Active & Verified');

  // Review needed
  card.statusData = { configured: true, node: 'mac-mini', lastReport: { counts: { review: 1 } } };
  assert.equal(card.computeVerdict().tone, 'warn');
  assert.equal(card.computeVerdict().label, 'Review Required');

  // Errors
  card.statusData = { configured: true, node: 'mac-mini', lastReport: { counts: { error: 2 } } };
  assert.equal(card.computeVerdict().tone, 'danger');
  assert.equal(card.computeVerdict().label, 'Errors Found');
});
