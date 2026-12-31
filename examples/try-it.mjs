import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { startRegistry } from "./fake-registry.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const PACKAGE = "demo-cli";

if (!fs.existsSync(path.join(root, "dist", "index.js"))) {
  console.error("dist/ is missing — run `npm run build` first.");
  process.exit(1);
}

const registry = await startRegistry();
const configHome = fs.mkdtempSync(path.join(os.tmpdir(), "nun-playground-"));
fs.writeFileSync(path.join(configHome, ".npmrc"), "");
const cacheFile = path.join(configHome, "configstore", `update-notifier-${PACKAGE}.json`);

function childEnvironment(extra = {}) {
  return {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: configHome,
    USERPROFILE: configHome,
    NODE_ENV: "development",
    FORCE_COLOR: "1",
    XDG_CONFIG_HOME: configHome,
    npm_config_userconfig: path.join(configHome, ".npmrc"),
    npm_config_globalconfig: path.join(configHome, ".npmrc"),
    npm_config_registry: registry.url,
    DEMO_PKG_NAME: PACKAGE,
    DEMO_PKG_VERSION: "1.0.0",
    DEMO_INTERVAL: "86400000",
    ...extra,
  };
}

const execute = promisify(execFile);
async function run(script, { args = [], env = {}, notice = false } = {}) {
  const childEnv = childEnvironment(env);
  const marker = path.join(configHome, "worker-exit");
  if (childEnv.DEMO_INTERVAL === "0") {
    childEnv.NODE_OPTIONS = `--require "${path.join(here, "observe-worker.cjs").replaceAll("\\", "/")}"`;
  }

  // Capture both streams so the redirected case is a pipe even in a terminal.
  const started = Date.now();
  const { stdout, stderr } = await execute(process.execPath, [path.join(here, script), ...args], {
    cwd: configHome, env: childEnv, timeout: 15_000,
  });
  const elapsed = Date.now() - started;
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  assert.ok(stdout.includes(childEnv.DEMO_PKG_NAME));
  if (notice) assert.ok(stderr.includes("9.9.9"));
  else assert.equal(stderr, "");

  // Only the demo driver waits. The CLI has already exited.
  if (childEnv.NODE_OPTIONS) {
    const deadline = Date.now() + 15_000;
    while (!fs.existsSync(marker) && Date.now() < deadline) await delay(50);
    assert.equal(fs.readFileSync(marker, "utf8"), "0");
    fs.unlinkSync(marker);
  }
  return elapsed;
}

function seedCache(update) {
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify({ optOut: false, lastUpdateCheck: Date.now(), update }));
}

function heading(text) {
  console.log(`\n${text}`);
  console.log("─".repeat(Math.min(72, text.length)));
}

let closed = false;
try {
  heading("Setup");
  console.log(`fake registry : ${registry.url} (every package resolves to 9.9.9)`);
  console.log(`config home   : ${configHome}`);
  console.log(`cache file    : ${cacheFile}`);

  heading("1. First run — cold cache, no notification, must not block exit");
  const first = await run("demo-cli.mjs", { args: ["--force-tty"], env: { DEMO_INTERVAL: "0" } });
  console.log(`CLI exited in ${first} ms with code 0`);
  console.log("The worker writes the result to the cache after the CLI starts the check.");

  const cached = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  assert.equal(cached.update.latest, "9.9.9");
  assert.deepEqual(registry.requests, ["/demo-cli"]);
  console.log(`\nWorker wrote: ${JSON.stringify(cached.update)}`);
  console.log(`Registry saw ${registry.requests.length} request(s): ${registry.requests.join(", ")}`);

  heading("2. Second run — the cached update is rendered on exit");
  await run("demo-cli.mjs", { args: ["--force-tty"], notice: true });

  heading("3. The same update through the CommonJS entry point");
  seedCache(cached.update);
  await run("demo-cli.cjs", { args: ["--force-tty"], notice: true });

  heading("4. Custom message template");
  seedCache(cached.update);
  await run("demo-cli.mjs", {
    args: ["--force-tty"],
    notice: true,
    env: { DEMO_MESSAGE: "{packageName} {currentVersion} → {latestVersion}\nRun {updateCommand}" },
  });

  heading("5. Global install wording");
  seedCache(cached.update);
  await run("demo-cli.mjs", { args: ["--force-tty"], env: { DEMO_GLOBAL: "1" }, notice: true });

  heading("6. Opt-outs — each must print the CLI's own line and nothing else");
  for (const scenario of [
    { label: "--no-update-notifier flag", args: ["--force-tty", "--no-update-notifier"] },
    { label: "NO_UPDATE_NOTIFIER=1", args: ["--force-tty"], env: { NO_UPDATE_NOTIFIER: "1" } },
    { label: "CI=true", args: ["--force-tty"], env: { CI: "true" } },
    { label: "npm script", args: ["--force-tty"], env: { npm_config_user_agent: "npm/10.0.0 node/v20" } },
    { label: "output is not a TTY", args: [] },
  ]) {
    seedCache(cached.update);
    console.log(`\n> ${scenario.label}`);
    await run("demo-cli.mjs", scenario);
  }

  heading("7. Dead registry — the CLI can still exit");
  await registry.close();
  closed = true;
  const dead = await run("demo-cli.mjs", {
    args: ["--force-tty"],
    env: { DEMO_PKG_NAME: "demo-cli-offline", DEMO_INTERVAL: "0" },
  });
  console.log(`CLI exited in ${dead} ms with code 0`);

  heading("Done");
  console.log("Checks passed using only the demo registry and a temporary home.");
} finally {
  if (!closed) await registry.close();
  // The worker writes its exit marker before Windows releases its working directory.
  await fs.promises.rm(configHome, { recursive: true, force: true, maxRetries: 6 });
}
