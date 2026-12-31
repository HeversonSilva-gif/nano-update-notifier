# Contributing

[HeversonSilva-gif](https://github.com/HeversonSilva-gif) maintains this
package. Use [GitHub Issues](https://github.com/HeversonSilva-gif/nano-update-notifier/issues)
for reproducible bugs and questions. Search for an existing report first.
For security concerns, follow [the private reporting guidance](SECURITY.md).

## Before proposing a change

Run the following in a clean checkout with Node.js 18 or newer and npm.

```sh
npm ci
npm run verify
npm run test:package
npm run demo
```

`verify` builds the two entry points and detached worker, checks types,
runs the unit and differential tests, and checks the 32 KiB unpacked
budget. Keep runtime, optional and peer dependencies empty.

`test:package` runs after the build. It creates a tarball with npm,
installs it outside the checkout, exercises the worker against a loopback
registry, and compiles strict NodeNext and bundler consumers with the
published reference types. The fixture has its own lockfile. Its first
install needs access to npm or a populated cache. The CLI checks use
synthetic data. [CI](https://github.com/HeversonSilva-gif/nano-update-notifier/actions/workflows/ci.yml)
defines the Windows, Linux and macOS matrix.

For a bug fix, include a regression test that fails before the fix and
passes afterwards. Explain any intentional difference from the reference
and include the actual Node version, system and commands you tested.

## Check a release

Find the version in [Releases](https://github.com/HeversonSilva-gif/nano-update-notifier/releases).
Compare its tag with the source commit shown in the npm provenance statement
and the [publishing run](https://github.com/HeversonSilva-gif/nano-update-notifier/actions/workflows/publish.yml).
The workflow uses npm trusted publishing via GitHub Actions OIDC.
For example, inspect a published version without installing it.

```sh
npm view nano-update-notifier@1.3.0 gitHead dist.integrity dist.attestations --json
```

Check that the attestation points to this repository and workflow.
[Provenance](https://docs.npmjs.com/generating-provenance-statements/)
establishes the build's origin. Review code and compatibility separately.
