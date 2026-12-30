# Try the CLI demo in one minute

A place to run `nano-update-notifier` by hand and watch what it actually does.

Nothing here is published: `package.json` ships only `dist`, so this folder stays
out of the tarball.

## Run it from a checkout

```sh
npm ci
npm run build
npm run demo
```

`try-it.mjs` starts a throwaway npm registry on localhost, points a fake CLI at it,
and walks through the behaviour worth seeing:

1. **Cold cache** — first run prints the CLI's own output and exits without
   waiting for the update. The demo sets the interval to zero for this check.
2. **Warm cache** — the next run renders the notification.
3. **CommonJS** — the same result through `require()`.
4. **Custom message** — `{packageName}`, `{currentVersion}`, `{latestVersion}`,
   `{updateCommand}`.
5. **Global install** — `npm i -g` wording.
6. **Opt-outs** — `--no-update-notifier`, `NO_UPDATE_NOTIFIER`, CI, npm scripts, and
   non-TTY output each stay silent.
7. **Dead registry** — no error, no hang, no change in exit code.

The guided demo uses a temporary home, cache and npm configuration.
It closes the local registry for the offline example. No account is required.

In a CLI that uses `update-notifier`, change the import to
`import updateNotifier from 'nano-update-notifier'` and keep the host
package name and version. The package ships with zero runtime dependencies.
Use the [migration and rollback guide](../MIGRATION.md) to compare both
production installs. Run `npm run test:package` to try the packed files.

## Poke at it yourself

Manual runs below use your normal npm settings and cache. For an isolated
example use `npm run demo`. To drive the demo directly in a POSIX shell, run
the registry on its own.

```sh
node examples/fake-registry.mjs
# in another terminal, with the port it printed:
npm_config_registry=http://127.0.0.1:PORT/ NODE_ENV=development node examples/demo-cli.mjs
```

The demo CLI reads a few environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `DEMO_PKG_NAME` | `demo-cli` | package name to check |
| `DEMO_PKG_VERSION` | `1.0.0` | version to compare against the registry |
| `DEMO_INTERVAL` | `0` | `updateCheckInterval` in ms |
| `DEMO_DIST_TAG` | `latest` | dist-tag to resolve |
| `DEMO_MESSAGE` | — | custom message template |
| `DEMO_GLOBAL` | — | `1` forces the global install wording |

Pass `--force-tty` when you redirect or pipe the output — notifications only render
on a TTY, which is the library behaving correctly, not a bug.

## Against a real package

To watch it hit the public registry, skip the fake one:

```sh
DEMO_PKG_NAME=npm DEMO_PKG_VERSION=1.0.0 NODE_ENV=development node examples/demo-cli.mjs --force-tty
```

Run it twice. The first run only fills the cache; the second shows the box. This
writes to your real config store under the name `update-notifier-npm`.
