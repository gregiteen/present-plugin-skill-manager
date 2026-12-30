import test from 'node:test';
import assert from 'node:assert/strict';
import { checkWrite } from '../src/write-guard.mjs';

test('checkWrite blocks direct edits to plugin SKILL.md and skill references', () => {
  const skillRes = checkWrite({ path: '/Users/example/github/tr-plugin-accounting/skills/accounting/SKILL.md' });
  assert.equal(skillRes.allow, false);
  assert.match(skillRes.message, /present skill-manager export accounting --scope global --json/);
  assert.match(skillRes.message, /update-apply/);

  const refRes = checkWrite({ path: '/Users/example/github/tr-plugin-git/skills/git/references/notes.md' });
  assert.equal(refRes.allow, false);
  assert.equal(refRes.commands.export, 'present skill-manager export git --scope global --json');

  const agentSkillRes = checkWrite({ path: '/Users/example/github/.agent/skills/total-recall/SKILL.md' });
  assert.equal(agentSkillRes.allow, false);
  assert.equal(agentSkillRes.commands.export, 'present skill-manager export total-recall --scope global --json');
});

test('checkWrite allows non-skill source, docs, and test files', () => {
  assert.deepEqual(checkWrite({ path: '/Users/example/github/tr-plugin-accounting/cli.mjs' }), { allow: true });
  assert.deepEqual(checkWrite({ path: '/Users/example/github/tr-plugin-accounting/README.md' }), { allow: true });
  assert.deepEqual(checkWrite({ path: '/Users/example/github/tr-plugin-accounting/docs/projects/in-progress/A/A_PRD.md' }), { allow: true });
  assert.deepEqual(checkWrite({ path: '/tmp/test-fixture/skills/demo/SKILL.md' }), { allow: true });
});
