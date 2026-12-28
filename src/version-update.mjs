import { isDeepStrictEqual } from 'node:util';
import { isMap, isScalar, parseDocument } from 'yaml';

// SemVer 2.0.0 identifiers with an absolute end assertion.
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?(?![\s\S])/;
const versionFlags = ['--scope', '--repo', '--version', '--expected-revision', '--provenance'];
const versionRequestFields = new Set(['id', 'mode', 'scope', 'repo', 'version', 'expectedRevision', 'provenance']);

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

/** Reuse the held source-update policy for verified shared-layer refreshes. */
export function assertRegisteredVersionSource(source, { registry, agentDirs }, physical) {
  const { entry, packageDir, repositoryLayer } = source;
  if (registry.hashSkillContent(packageDir) === entry.content_hash) return;
  if (repositoryLayer) {
    const shared = registry.loadRegistry(agentDirs.getGlobalBrainDir());
    const installed = shared.installs.find(row => row.skill_id === entry.id && row.layered &&
      !row.obsolete && !row.discovered && typeof row.path === 'string' && physical(row.path) === packageDir);
    if (installed?.core_hash && installed.core_hash === registry.hashSkillLayer(packageDir, 'core') &&
        (entry.repo_hash || installed.repo_hash) === registry.hashSkillLayer(packageDir, 'repo')) return;
  }
  fail('SOURCE_DRIFT', 'Skill files differ from the registered hash. Review the canonical package and registry entry before applying a version change');
}

export function parseSemver(value) {
  const match = typeof value === 'string' ? semver.exec(value) : null;
  return match && { core: match.slice(1, 4).map(BigInt), pre: match[4]?.split('.') ?? [] };
}

function compare(a, b) {
  return a === b ? 0 : a < b ? -1 : 1;
}

/** Compare SemVer precedence. Build metadata does not affect the result. */
export function compareSemver(a, b) {
  const [x, y] = [parseSemver(a), parseSemver(b)];
  for (let i = 0; i < x.core.length; i++) {
    const order = compare(x.core[i], y.core[i]);
    if (order) return order;
  }
  if (!x.pre.length || !y.pre.length) return compare(Boolean(y.pre.length), Boolean(x.pre.length));
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === q) continue;
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn) return compare(BigInt(p), BigInt(q));
    if (pn !== qn) return pn ? -1 : 1;
    return compare(p, q);
  }
  return compare(x.pre.length, y.pre.length);
}

export function parseVersionArgs([id, ...args], { apply }) {
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const [flag, value] = [args[i], args[i + 1]];
    if (flag.startsWith('--') && !versionFlags.includes(flag)) {
      fail('PROTECTED_CONTENT', 'Version operations may only change the skill version');
    }
    if (!versionFlags.includes(flag) || Object.hasOwn(options, flag) || value === undefined || value.startsWith('--')) {
      fail('INVALID_REQUEST', 'Invalid version arguments. See skill-manager --help');
    }
    options[flag] = value;
  }
  if (!Object.hasOwn(options, '--version') || !options['--expected-revision'] || (apply && !options['--provenance']?.trim())) {
    fail('INVALID_REQUEST', apply
      ? 'Specify --version, --expected-revision and --provenance'
      : 'Specify --version and --expected-revision');
  }
  return { id, scope: options['--scope'], repo: options['--repo'], version: options['--version'],
    expectedRevision: options['--expected-revision'], provenance: options['--provenance'] };
}

function parseHeader(yaml) {
  const document = parseDocument(yaml, { keepSourceTokens: true });
  if (document.errors.length || !isMap(document.contents)) {
    fail('PROTECTED_CONTENT', 'Skill front matter must be a valid YAML mapping');
  }
  return document;
}

function replaceRange(text, start, end, value) {
  return text.slice(0, start) + value + text.slice(end);
}

function fillScalar(yaml, start, end, value) {
  if (start === end) {
    if (yaml[start - 1] === ':') value = ' ' + value;
    if (yaml[start] === '#') value += ' ';
  }
  return replaceRange(yaml, start, end, value);
}

function replaceVersion(yaml, node, version) {
  if (!isScalar(node)) fail('PROTECTED_CONTENT', 'The skill version must be a YAML scalar');
  const [start, end] = node.range;
  if (node.srcToken?.type === 'block-scalar') {
    const { props, source } = node.srcToken;
    const header = props[0];
    const scalarStart = end - source.length;
    return replaceRange(yaml, start, end, JSON.stringify(version) + yaml.slice(header.offset + header.source.length, scalarStart));
  }
  const value = node.type === 'QUOTE_DOUBLE' ? JSON.stringify(version)
    : node.type === 'QUOTE_SINGLE' ? `'${version}'` : version;
  return fillScalar(yaml, start, end, value);
}

function insertVersion(yaml, metadata, version, eol) {
  const field = `version: "${version}"`;
  if (!metadata) return yaml + `metadata:${eol}  ${field}${eol}`;
  if (isScalar(metadata) && metadata.value === null) {
    const [start, end] = metadata.range;
    return fillScalar(yaml, start, end, `{${field}}`);
  }
  if (!isMap(metadata)) fail('PROTECTED_CONTENT', 'Adding a version would replace the existing metadata value');
  const { offset, indent, type } = metadata.srcToken;
  if (type === 'flow-collection') {
    return replaceRange(yaml, offset + 1, offset + 1, field + (metadata.items.length ? ', ' : ''));
  }
  const lineStart = yaml.lastIndexOf('\n', offset - 1) + 1;
  return replaceRange(yaml, lineStart, lineStart, ' '.repeat(indent) + field + eol);
}

/** Propose a version-only change against the authorized canonical entrypoint. */
export function proposeVersion(source, request, snapshot) {
  const { version, expectedRevision, provenance, mode } = request;
  if (Object.keys(request).some(field => !versionRequestFields.has(field))) {
    fail('PROTECTED_CONTENT', 'Version operations may only change the skill version');
  }
  if (typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(expectedRevision) ||
      (mode === 'version-apply' && (typeof provenance !== 'string' || !provenance.trim()))) {
    fail('INVALID_REQUEST', 'Specify a 64-character --expected-revision and supply --provenance for apply');
  }
  if (source.source !== source.packageDir) {
    fail('PROTECTED_CONTENT', 'The managed shared layer does not own the package version');
  }

  const content = source.content;
  const header = /^---(\r?\n)([\s\S]*?)^---(?:\r?\n|$)/m.exec(content);
  if (header?.index !== 0) fail('PROTECTED_CONTENT', 'Skill has no front matter to carry a version');
  const [, eol, yaml] = header;
  const document = parseHeader(yaml);
  const metadata = document.get('metadata', true);
  const nested = isMap(metadata) && metadata.has('version');
  const top = !nested && document.has('version');
  const layout = top ? 'version' : 'metadata.version';
  const current = nested ? metadata.get('version') : top ? document.get('version') : null;
  const before = current == null ? null : String(current);
  const change = { path: 'SKILL.md', field: layout, before, after: version };
  const evidence = { version: { before, after: version, layout }, change };
  const refuse = (code, message) => ({ ...evidence, revision: null, reasons: [{ code, message }] });
  if (expectedRevision !== source.revision) {
    return refuse('STALE_REVISION', `Source revision is ${source.revision}. Export the current skill and review the edit again`);
  }
  if (!parseSemver(version)) return refuse('INVALID_VERSION', 'Specify a strict SemVer version such as 1.2.3');
  if (parseSemver(before)) {
    const order = compareSemver(version, before);
    if (order < 0) return refuse('VERSION_DOWNGRADE', `Version ${version} is lower than the current ${before}`);
    if (order === 0) return {
      version: { before, after: before, layout },
      change: { ...change, after: before },
      revision: source.revision,
      reasons: [],
    };
  }

  let updated;
  if (nested || top) {
    updated = replaceVersion(yaml, (nested ? metadata : document).get('version', true), version);
  } else {
    updated = insertVersion(yaml, metadata, version, eol);
  }

  const expected = { ...document.toJS() };
  if (top) expected.version = version;
  else expected.metadata = { ...expected.metadata, version };
  if (!isDeepStrictEqual(parseHeader(updated).toJS(), expected)) {
    fail('PROTECTED_CONTENT', 'Changing this version would also modify other front-matter fields');
  }
  const start = 3 + eol.length;
  const changedContent = replaceRange(content, start, start + yaml.length, updated);
  const file = source.packageFiles.find(item => item.path === change.path);
  const proposed = snapshot(source.packageFiles.map(item => item === file
    ? { ...item, data: Buffer.from(changedContent) } : item));
  return { ...evidence, ...proposed, file, changedContent, reasons: [] };
}
