import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { startRegistry } from "../examples/fake-registry.mjs";

const run = promisify(execFile);
const project = process.cwd();
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "nano-consumer-"));
const npm = (directory, ...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
  cwd: directory, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
});

async function checkRuntime(cwd) {
  const registry = await startRegistry({ latest: "2.0.0" });
  const env = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    HOME: cwd, USERPROFILE: cwd, XDG_CONFIG_HOME: cwd, CI: "0", NO_COLOR: "1",
    npm_config_registry: registry.url,
    npm_config_userconfig: path.join(cwd, "user.npmrc"),
    npm_config_globalconfig: path.join(cwd, "global.npmrc"),
  };
  const cli = async (mode, interval) => {
    const { stdout, stderr } = await run(process.execPath, ["cli.mjs", mode, String(interval)], {
      cwd, env, timeout: 15_000,
    });
    assert.equal(stdout.trim(), "sample-cli ok");
    return stderr.trim();
  };
  const cache = path.join(cwd, "configstore", "update-notifier-sample-cli.json");
  const read = () => JSON.parse(fs.readFileSync(cache, "utf8"));
  try {
    assert.equal(await cli("import", 0), "");
    const deadline = Date.now() + 30_000;
    while (!read().update && Date.now() < deadline) await delay(50);
    assert.equal(read().update?.latest, "2.0.0", "detached checker did not write the update");
    assert.match(await cli("require", 86_400_000), /2\.0\.0 \| npm i sample-cli/);
    assert.equal(await cli("import", 86_400_000), "");
    assert.deepEqual(registry.requests, ["/sample-cli"]);
  } finally {
    await registry.close();
  }

  // Wait for the installed worker itself so cleanup cannot race a detached process.
  const before = read();
  const worker = path.join("node_modules", "nano-update-notifier", "dist", "check.cjs");
  const options = JSON.stringify({ pkg: { name: "sample-cli", version: "1.0.0" } });
  const result = await run(process.execPath, [worker, options], { cwd, env, timeout: 15_000 });
  assert.equal(result.stdout + result.stderr, "");
  assert.deepEqual(read(), before);
}

try {
  const relative = path.relative(project, cwd);
  assert.ok(relative.startsWith(".." + path.sep) || path.isAbsolute(relative),
    "The consumer must be outside the checkout");
  const [pack] = JSON.parse(npm(project, "pack", "--ignore-scripts", "--json", "--pack-destination", cwd));
  assert.ok(pack.unpackedSize <= 32 * 1024, `Package too large: ${pack.unpackedSize}`);
  assert.equal(pack.bundled.length, 0);
  assert.ok(pack.files.some(file => file.path === "LICENSE"));
  const install = (dir) => npm(dir, "install", "--offline", "--ignore-scripts", "--no-save",
    "--no-audit", "--no-fund", path.join(cwd, pack.filename));
  // Type dependencies (including boxen) must not be available to the runtime.
  const runtime = path.join(cwd, "runtime");
  fs.mkdirSync(runtime);
  fs.writeFileSync(path.join(runtime, ".npmrc"), "");
  fs.writeFileSync(path.join(runtime, "package.json"), '{"private":true}');
  fs.copyFileSync("scripts/consumer/cli.mjs", path.join(runtime, "cli.mjs"));
  install(runtime);
  const manifest = JSON.parse(fs.readFileSync(path.join(runtime, "node_modules", pack.name, "package.json"), "utf8"));
  for (const key of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    assert.deepEqual(Object.keys(manifest[key] ?? {}), [], key);
  }
  await checkRuntime(runtime);

  const types = path.join(cwd, "types");
  fs.mkdirSync(types);
  for (const name of ["package.json", "package-lock.json", "reference.ts"]) {
    fs.copyFileSync(path.join("scripts/consumer", name), path.join(types, name));
  }
  for (const name of ["types-cjs.cts", "types-esm.ts"]) {
    fs.copyFileSync(path.join("test/fixtures", name), path.join(types, name));
  }
  npm(types, "ci", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund");
  install(types);
  for (const mode of ["nodenext", "bundler"]) {
    execFileSync(process.execPath, [
      "node_modules/typescript/bin/tsc", "--noEmit", "--strict", "--skipLibCheck", "false",
      "--target", "es2022", "--moduleResolution", mode, "--module", mode === "bundler" ? "esnext" : mode,
      "reference.ts", "types-esm.ts", ...(mode === "nodenext" ? ["types-cjs.cts"] : []),
    ], { cwd: types, stdio: "inherit" });
  }
  console.log(JSON.stringify({
    node: process.version, os: process.platform, package: pack.id, integrity: pack.integrity,
    unpackedBytes: pack.unpackedSize, files: pack.entryCount, runtimeDependencies: 0,
    passed: ["ESM", "CommonJS", "worker", "offline", "NodeNext", "bundler", "reference types"],
  }));
} finally {
  fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
}
