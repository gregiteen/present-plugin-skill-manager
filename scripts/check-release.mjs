#!/usr/bin/env node
/** Release acceptance on the designated macOS build host, without live brain or network writes. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sandbox = '/usr/bin/sandbox-exec';
const json = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
function verifyMetadata() {
  const pkg = json('package.json'), lock = json('package-lock.json'), plugin = json('plugin.json');
  const expected = pkg.dependencies['@gregiteen/ssss-cli'];
  if (pkg.version !== lock.version || pkg.version !== lock.packages[''].version ||
      pkg.version !== plugin.version || plugin.id !== 'skill-manager') throw Error('Release identity differs between package, lock and plugin');
  if (lock.packages[''].dependencies['@gregiteen/ssss-cli'] !== expected ||
      lock.packages['node_modules/@gregiteen/ssss-cli']?.version !== expected ||
      json('node_modules/@gregiteen/ssss-cli/package.json').version !== expected ||
      json('node_modules/total-recall-brain/package.json').version !== pkg.devDependencies['total-recall-brain']) {
    throw Error('Installed release test dependencies do not match exact declared versions');
  }
}
function main() {
  if (process.platform !== 'darwin' || !fs.existsSync(sandbox)) throw Error('Release verification requires the isolated macOS build host');
  verifyMetadata();
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'skill-release-')));
  try {
    const home = path.join(work, 'home'), tmp = path.join(work, 'tmp');
    fs.mkdirSync(home); fs.mkdirSync(tmp);
    const profile = path.join(work, 'deny.sb');
    fs.writeFileSync(profile, `(version 1)
(allow default)
(deny network*)
(deny file-write*)
(allow file-write* (subpath ${JSON.stringify(work)}) (literal "/dev/null"))
`);
    const env = { HOME: home, TMPDIR: tmp, AGENT_DIR: path.join(home, '.agent'), PATH: process.env.PATH || '', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: 'file', npm_config_offline: 'true' };
    const tests = fs.readdirSync(path.join(root, 'test')).filter(f => f.endsWith('.test.mjs')).sort().map(f => path.join('test', f));
    if (!tests.length) throw Error('Release test inventory is empty');
    const run = args => {
      const result = spawnSync(sandbox, ['-f', profile, process.execPath, ...args], { cwd: root, env, stdio: 'inherit', timeout: 120000 });
      if (result.error || result.status !== 0) throw Error(`Release test failed (${result.error?.message || result.status || result.signal})`);
    };
    run(['--test', ...tests]);
    run([path.join(root, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--configLoader', 'native', '--no-cache']);
    console.log('Skill Manager release gate passed in isolated test home.');
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
