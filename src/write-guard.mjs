import os from 'node:os';
import path from 'node:path';

const SKILL_DIR_RE = /(?:^|\/)(?:\.agent\/skills|\.agents\/skills|\.claude\/skills|\.cursor\/skills|skills)\/([a-z0-9][a-z0-9._-]*)\/(?:SKILL\.md|(?:references|prompts|evals|scripts)\/.+)$/i;

function isTempPath(normPath) {
  const tmp = String(os.tmpdir() || '/tmp').replace(/\\/g, '/').replace(/\/+$/, '');
  return normPath.startsWith('/tmp/') || normPath.startsWith('/private/tmp/') || normPath.startsWith('/var/folders/') || (tmp && normPath.startsWith(`${tmp}/`));
}

/**
 * Preflight write guard owned by Skill Manager.
 * Blocks direct agent file writes to any SKILL.md or skill package asset and
 * routes the agent to `present skill-manager` (export -> update-apply / version-apply).
 */
export function checkWrite({ path: targetPath } = {}) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) return { allow: true };
  const norm = path.resolve(targetPath).replace(/\\/g, '/');
  if (isTempPath(norm)) return { allow: true };

  const base = path.posix.basename(norm);
  const dirMatch = norm.match(SKILL_DIR_RE);
  const isSkillEntrypoint = base.toLowerCase() === 'skill.md';
  if (!isSkillEntrypoint && !dirMatch) return { allow: true };

  const skillId = dirMatch?.[1] || path.posix.basename(path.posix.dirname(norm)) || '<skill-id>';
  const exportCmd = `present skill-manager export ${skillId} --scope global --json`;
  return {
    allow: false,
    message: `Direct edits to skill files (${base}) are blocked by Skill Manager. Export the canonical skill with \`${exportCmd}\`, preview/apply body edits with \`present skill-manager update-apply ${skillId} --scope global --patch <file> --json\` (or \`version-apply\` for version bumps; add \`--scope repository --repo <repo>\` for repo-scoped skills, or \`root-preview\`/\`root-apply\` to enroll an unauthorized skill root).`,
    commands: {
      export: exportCmd,
    },
  };
}
