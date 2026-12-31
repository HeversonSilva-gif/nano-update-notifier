# Trying nano-update-notifier in a CLI

Keep the current manifest, lockfile and CLI output as a baseline. Use an
isolated copy of the CLI and the same Node and package manager versions for
both installations. This package targets the API of `update-notifier@7.3.1`.
The comparison tests cover specific call sites and behaviors, not every
possible environment.

## Try the migration

```sh
npm remove update-notifier
npm install nano-update-notifier
```

```diff
-import updateNotifier from 'update-notifier';
+import updateNotifier from 'nano-update-notifier';
```

For CommonJS, replace the name inside `require('update-notifier')`.
Keep passing the name and version of the **host CLI**. TypeScript
declarations ship in both formats. Update type-only imports too, then
remove `@types/update-notifier` only if nothing else uses it.

```ts
import updateNotifier, { type Package, type Settings, type UpdateInfo } from 'nano-update-notifier';

const pkg: Package = {name: 'my-cli', version: '1.0.0'};
const settings: Settings = {pkg, updateCheckInterval: 86_400_000};
const notifier = updateNotifier(settings);
const cached: UpdateInfo | undefined = notifier.update;
notifier.notify({defer: true, isGlobal: false});
```

In a TypeScript CommonJS module, use
`import updateNotifier = require('nano-update-notifier')` and
`updateNotifier.Package`. The type of `update.type` follows the reference
declarations. At runtime, pre-release comparisons can also return
`premajor`, `preminor` and `prepatch`.

## Check behavior

- A fresh cache starts the interval. Its default is one day. Once due,
  a detached Node process checks the registry, so the CLI can exit first.
  The next eligible run consumes the cached result. To see this promptly,
  use the [local demo](examples/README.md) with its test interval.
- `notifier.update` is optional and contains `latest`, `current`, `type`
  and `name`. `notify()` returns the notifier. It prints on stderr at exit
  unless `defer: false` is set. You can supply a `message` using
  `{packageName}`, `{currentVersion}`, `{latestVersion}` and
  `{updateCommand}`, plus `isGlobal` and `boxenOptions`.
- `NO_UPDATE_NOTIFIER` (even empty), `--no-update-notifier`, recognized CI
  environments and `NODE_ENV=test` disable automatic checks. A non-TTY
  stdout suppresses rendering. npm and Yarn scripts suppress rendering
  unless `shouldNotifyInNpmScript: true` is set. A silent terminal alone
  does not disable background traffic.
- Keep the installed package intact. If your CLI is bundled, mark
  `nano-update-notifier` as external and ship it as a production dependency.
  The worker must find `dist/check.cjs` next to its runtime.
- A failed background lookup leaves the timestamp available for retry.
  Explicit calls to `fetchInfo()` can reject. A missing package name or
  version is a caller error. An inaccessible config directory can produce
  a diagnostic on stderr.
- The legacy `packageName` and `packageVersion` options still work.
  The optional `config` provides `get`, `set`, `has`, `delete`, `clear`,
  `all`, `size` and `path`.

## Registries and cache

The checker considers the global and user npm configuration, the nearest
project `.npmrc` from the working directory, environment overrides and
package scopes. It reads the registry's package metadata and uses the
requested `distTag` (default `latest`). Configure credentials for the
specific registry host and path as described in the
[npm configuration guide](https://docs.npmjs.com/cli/v11/configuring-npm/npmrc/#auth-related-configuration).
Move any unscoped legacy setting to the correct registry scope. For
authenticated registries, use the final endpoint directly. The checker
follows up to five redirects within the same origin and credential scope.
Never commit a credential or include one in a bug report.

Both libraries use a per-package cache in the `configstore` folder under
`XDG_CONFIG_HOME` or `~/.config`. A stored `optOut` applies to both.
Changing `distTag` does not isolate the cache or add a tag to the
suggested npm command. Alternating beta and stable can show a result
from the previous channel. Use a consistent channel for a given cache.

## Overlapping invocations

With a positive check interval, CLIs sharing an overdue cache let one
detached worker check for updates. Other invocations continue without
waiting. This works across the ESM and CommonJS entry points and requires
write access to the local cache directory. Separate installations that
share a cache also share its last successful check time and result.

The reservation is a temporary `.nun-lock` directory beside the cache
file. A normal worker exit releases it. If a process is killed before
cleanup, a later invocation can recover the reservation after one minute.
The worker stages its result inside its own reservation. Recovery removes
that file and its directory before the next worker starts. This prevents
a suspended worker from replacing its successor's result even if it
paused immediately before renaming the file.

Before replacing the cache, the notifier checks for intervening writes.
If it detects a change, it skips the write and leaves the new state intact.
Other programs can still write between the final read and the rename.

Only a successful lookup advances the timestamp, so a failed lookup can
be retried before a day has elapsed. This is not a daily request quota.

An explicit `updateCheckInterval: 0` requests a check on every invocation.
Direct `fetchInfo()` calls also bypass the reservation. When testing, use
a separate `XDG_CONFIG_HOME` to keep the user's cache intact.

## Validate and roll back

Run the CLI's tests and compare its help, normal commands, redirected output,
exit statuses and generated files. Compare clean production installs with
`npm ci --omit=dev --ignore-scripts` and `npm ls --omit=dev --all`.
Count shared packages once per name and version. Measure installed bytes
separately. The savings depend on what the rest of the CLI already uses.

To undo the trial, restore **only** the imports, manifest and lockfile
from the baseline, then run `npm ci` in the trial copy. Do not erase the
user's cache or opt-out. See [contributing](CONTRIBUTING.md) for test
commands, release verification and support.
