# Docker release lookups after a 403

Renovate misses an available Docker update after the registry recovers. Changing only the cache directory makes the update appear.

## Run

Use Node.js 26.15.1, pnpm 11 and Git. No Docker daemon, registry account or Renovate checkout is required.

```sh
node run.mjs
```

The script runs Renovate 45.25.3 via `pnpm dlx`. It creates a temporary Git repository containing one Dockerfile pinned to `demo:1.0.0` on a local HTTP registry. Each lookup starts a separate Renovate CLI process with `platform=local` and `cachePrivatePackages=true` so Renovate caches results for this non-Hub registry. The script removes the temporary repository and caches on exit.

## Current behavior

The registry returns 403 for the first run. For both subsequent runs it offers `1.0.0` and `1.1.0`.

```text
Forbidden, empty cache: no-result (tag requests: 1)
Recovered, same cache: no-result (tag requests: 0)
Recovered, fresh cache: 1.1.0 (tag requests: 2)
```

The second run reports `no-result` without contacting the tag endpoint. The third run uses a fresh cache and finds the update. The script exits with a failed assertion on the second run's result.

## Expected behavior

Both runs after recovery should find `1.1.0`. To check a Renovate source checkout with dependencies installed and generated files in place, run:

```sh
node run.mjs /path/to/renovate/lib/renovate.ts
```

Related: [#45249](https://github.com/renovatebot/renovate/discussions/45249) and [#49029](https://github.com/renovatebot/renovate/discussions/49029). This isolates the lookup after recovery. It does not simulate a Cloudflare challenge or test serving stale tags during an outage.
