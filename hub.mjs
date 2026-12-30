import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const entry = pathToFileURL(resolve(process.argv[2]));
const nock = createRequire(entry)('nock').default;
nock.disableNetConnect();
process.env.RENOVATE_X_DOCKER_HUB_DISABLE_LABEL_LOOKUP = 'true';
const { DockerDatasource } = await import(
  new URL('./modules/datasource/docker/index.ts', entry)
);
const cache = await import(new URL('./util/cache/package/index.ts', entry));
const cacheDir = await mkdtemp(join(tmpdir(), 'hub-retry-'));
const registryUrl = 'https://index.docker.io';
const config = { registryUrl, packageName: 'library/node' };
const tagPath = '/v2/library/node/tags/list?n=10000';
const hubPath =
  '/v2/repositories/library/node/tags?page_size=1000&ordering=last_updated';
const timestamp = '2026-01-01T00:00:00.000Z';

try {
  await cache.init({ cacheDir });
  const ds = new DockerDatasource();
  nock('https://hub.docker.com').get(hubPath).reply(403);
  nock(registryUrl).get(tagPath).reply(403);
  assert.equal(await ds.getReleases(config), null);
  assert.ok(nock.isDone());

  nock('https://hub.docker.com')
    .get(hubPath)
    .reply(200, {
      count: 1,
      results: [
        {
          id: 1,
          name: '1.1.0',
          last_updated: timestamp,
          tag_last_pushed: timestamp,
        },
      ],
    });
  nock(registryUrl)
    .get(tagPath)
    .optionally()
    .reply(200)
    .get(tagPath)
    .optionally()
    .reply(200, { tags: ['1.1.0'] });

  const result = await ds.getReleases(config);
  console.log('Recovered, same cache:', result?.releases);
  assert.equal(result?.releases[0]?.releaseTimestamp, timestamp);
  assert.ok(nock.isDone());
} finally {
  await cache.cleanup({});
  await rm(cacheDir, { recursive: true, force: true });
}
