# nano-update-notifier

Update notifications for Node.js CLIs with zero runtime dependencies.
Supports Node.js 18+, ESM, CommonJS and TypeScript.

```sh
npm install nano-update-notifier
```

```js
import updateNotifier from 'nano-update-notifier';

updateNotifier({pkg: {name: 'my-cli', version: '1.0.0'}}).notify();
```

In CommonJS, use `const updateNotifier = require('nano-update-notifier')`.
Migrating from `update-notifier`? Change the import, then check your CLI
against the [migration and rollback guide](https://github.com/HeversonSilva-gif/nano-update-notifier/blob/main/MIGRATION.md).

Checks run in a detached process. A later invocation displays the cached
notification on stderr. Set `NO_UPDATE_NOTIFIER=1` or pass
`--no-update-notifier` to disable checks.

[Local demo](https://github.com/HeversonSilva-gif/nano-update-notifier/tree/main/examples) ·
[Tests and support](https://github.com/HeversonSilva-gif/nano-update-notifier/blob/main/CONTRIBUTING.md) ·
[Security](https://github.com/HeversonSilva-gif/nano-update-notifier/security/policy)

MIT
