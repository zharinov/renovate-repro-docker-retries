import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const [command, ...args] = process.argv[2]
  ? [process.execPath, resolve(process.argv[2])]
  : ['pnpm', 'dlx', 'renovate@45.25.3'];
const root = await mkdtemp(join(tmpdir(), 'docker-retry-'));
const repo = join(root, 'repo');
let healthy = false;
let probes = 0;

const registry = createServer((req, res) => {
  const path = req.url.split('?')[0];
  res.setHeader('Content-Type', 'application/json');
  if (path === '/v2/demo/tags/list') {
    probes++;
    if (!healthy) {
      res.writeHead(403).end('{}');
      return;
    }
    res.end(JSON.stringify({ name: 'demo', tags: ['1.0.0', '1.1.0'] }));
    return;
  }
  if (path === '/v2/') {
    res.end('{}');
    return;
  }
  res.writeHead(404).end('{}');
});

registry.listen(0, '127.0.0.1');
await once(registry, 'listening');
const host = `127.0.0.1:${registry.address().port}`;

async function lookup(label, cache) {
  probes = 0;
  const config = {
    platform: 'local',
    onboarding: false,
    enabledManagers: ['dockerfile'],
    baseDir: root,
    cacheDir: join(root, cache),
    cachePrivatePackages: true,
    hostRules: [
      { hostType: 'docker', matchHost: '127.0.0.1', insecureRegistry: true },
    ],
  };
  const { stdout } = await run(command, args, {
    cwd: repo,
    env: {
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      TMPDIR: root,
      LOG_LEVEL: 'debug',
      LOG_FORMAT: 'json',
      RENOVATE_CONFIG: JSON.stringify(config),
    },
  });
  const logs = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const report = logs.find(
    (entry) => entry.msg === 'packageFiles with updates',
  );
  const dep = report?.config.dockerfile?.[0].deps[0];
  assert.equal(
    dep?.depName,
    `${host}/demo`,
    'Expected Renovate to extract the Dockerfile',
  );
  const result = dep.warnings?.some((w) => w.message.endsWith(': no-result'))
    ? 'no-result'
    : dep.updates[0]?.newValue;
  console.log(`${label}: ${result} (tag requests: ${probes})`);
  return { result, probes };
}

try {
  await mkdir(repo);
  await writeFile(join(repo, 'Dockerfile'), `FROM ${host}/demo:1.0.0\n`);
  const gitOptions = { cwd: repo, env: { PATH: process.env.PATH } };
  await run('git', ['init', '--quiet'], gitOptions);
  await run('git', ['add', 'Dockerfile'], gitOptions);

  const first = await lookup('Forbidden, empty cache', 'shared');
  assert.equal(first.result, 'no-result');
  assert.ok(first.probes > 0);

  healthy = true;
  const second = await lookup('Recovered, same cache', 'shared');
  const control = await lookup('Recovered, fresh cache', 'fresh');
  assert.equal(control.result, '1.1.0');
  assert.ok(control.probes > 0);
  assert.equal(
    second.result,
    '1.1.0',
    'The recovered registry should offer the update with either cache',
  );
} finally {
  registry.close();
  await rm(root, { recursive: true, force: true });
}
