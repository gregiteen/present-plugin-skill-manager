import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseDocument } from '@gregiteen/ssss-cli/frontmatter';

export const IDE_HARNESS_TARGETS = [
  {
    name: 'antigravity',
    kind: 'builtin',
    path: path.join(os.homedir(), '.gemini/antigravity/builtin/skills'),
  },
  {
    name: 'antigravity-custom',
    kind: 'custom',
    path: path.join(os.homedir(), '.gemini/config/skills'),
  },
  {
    name: 'claude-code',
    kind: 'custom',
    path: path.join(os.homedir(), '.claude/skills'),
  },
  {
    name: 'hermes',
    kind: 'builtin',
    path: path.join(os.homedir(), '.hermes/skills'),
  },
  {
    name: 'cursor',
    kind: 'custom',
    path: path.join(os.homedir(), '.cursor/skills'),
  }
];

export function parseSkillFrontmatter(content) {
  if (typeof content !== 'string') return {};
  try {
    const { data } = parseDocument(content);
    return Object.fromEntries(['name', 'description'].filter(key => typeof data[key] === 'string').map(key => [key, data[key]]));
  } catch { return {}; }
}

export function computeSha256(filePath) {
  try {
    const data = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(data).digest('hex');
  } catch {
    return null;
  }
}

export function discoverIdeSkills(targets = IDE_HARNESS_TARGETS) {
  const discovered = [];

  for (const target of targets) {
    if (!fs.existsSync(target.path)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(target.path, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.')) continue;

      const skillDir = path.join(target.path, entry.name);
      const skillMd = path.join(skillDir, 'SKILL.md');

      let content = '';
      try {
        if (!fs.lstatSync(skillMd).isFile()) continue;
        content = fs.readFileSync(skillMd, 'utf8');
      } catch {
        continue;
      }

      const meta = parseSkillFrontmatter(content);
      const hash = computeSha256(skillMd);

      discovered.push({
        id: entry.name,
        name: meta.name || entry.name,
        description: meta.description || '',
        ide: target.name,
        kind: target.kind,
        path: skillDir,
        skillMdPath: skillMd,
        sha256: hash
      });
    }
  }

  return discovered;
}
