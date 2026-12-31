# nano-update-notifier

Update notices for Node.js 18+ CLIs. ESM, CommonJS, TypeScript and zero runtime dependencies.

```sh
npm install nano-update-notifier
```

```js
import updateNotifier from 'nano-update-notifier';
// const updateNotifier = require('nano-update-notifier');

updateNotifier({pkg: {name: 'my-cli', version: '1.0.0'}}).notify();
```

By default, concurrent runs share a background check per cache.
A later run shows the update on stderr. Opt out with `NO_UPDATE_NOTIFIER=1` or
`--no-update-notifier`.

[Migrate from update-notifier](https://github.com/HeversonSilva-gif/nano-update-notifier/blob/main/MIGRATION.md) ·
[Demo](https://github.com/HeversonSilva-gif/nano-update-notifier/tree/main/examples) ·
[Tests](https://github.com/HeversonSilva-gif/nano-update-notifier/blob/main/CONTRIBUTING.md) ·
[Security](https://github.com/HeversonSilva-gif/nano-update-notifier/security/policy)

MIT
