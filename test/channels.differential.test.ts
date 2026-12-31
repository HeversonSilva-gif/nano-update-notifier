import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const execute = promisify(execFile);
const pkg = { name: "channel-test", version: "1.0.0" };
const implementations = [
  { name: "reference", worker: "node_modules/update-notifier/check.js", main: "node_modules/update-notifier/index.js" },
  { name: "nano", worker: "dist/check.cjs", main: "dist/index.js" },
];

it.each(implementations)("$name retries malformed metadata and shares the reference's channel cache", async ({ worker, main }) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "nun-tags-"));
  fs.writeFileSync(path.join(home, ".npmrc"), "");
  const cache = path.join(home, "configstore", `update-notifier-${pkg.name}.json`);
  fs.mkdirSync(path.dirname(cache));
  const seed = { optOut: false, lastUpdateCheck: 123 };
  fs.writeFileSync(cache, JSON.stringify(seed));
  const read = () => JSON.parse(fs.readFileSync(cache, "utf8"));
  const tags = { latest: "not-a-version", beta: "3.0.0-beta.1" };
  const paths: string[] = [];
  const server = http.createServer((req, res) => {
    paths.push(req.url!);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({
      name: pkg.name,
      "dist-tags": tags,
      versions: Object.fromEntries(Object.values(tags).map(version => [version, { name: pkg.name, version }])),
    }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected TCP server");
    const env = {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home,
      XDG_CONFIG_HOME: home, NODE_ENV: "development", CI: "0", NO_COLOR: "1",
      npm_config_registry: `http://127.0.0.1:${address.port}/`,
      npm_config_userconfig: path.join(home, "user.npmrc"),
      npm_config_globalconfig: path.join(home, "global.npmrc"),
    };
    const run = (...args: string[]) => execute(process.execPath, args, { cwd: home, env, timeout: 15_000 });
    const check = (distTag: string) => run(path.join(root, worker), JSON.stringify({ pkg, distTag }));
    const consume = (distTag: string) => run("--input-type=module", "--eval", `
      import notifier from ${JSON.stringify(pathToFileURL(path.join(root, main)).href)};
      Object.defineProperty(process.stdout, "isTTY", {value: true});
      notifier(${JSON.stringify({ pkg, distTag })}).notify({
        defer: false, isGlobal: false, message: "{latestVersion} | {updateCommand}"
      });
    `);

    // The reference exits with 1 on failure. The observable contract is the cache.
    await check("latest").catch(error => { if (error.code !== 1) throw error; });
    expect(paths).toEqual(["/channel-test"]);
    expect(read()).toEqual(seed);
    tags.latest = "2.0.0";
    await check("latest");
    expect(read().lastUpdateCheck).toBeGreaterThan(123);
    expect(read().update.latest).toBe(tags.latest);
    expect((await consume("beta")).stderr).toContain("2.0.0 | npm i channel-test");
    await check("beta");
    expect(read().update.latest).toBe(tags.beta);
    expect((await consume("latest")).stderr).toContain("3.0.0-beta.1 | npm i channel-test");
    expect(read().update).toBeUndefined();
    expect(paths).toHaveLength(3);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(home, { recursive: true, force: true });
  }
}, 60_000);
