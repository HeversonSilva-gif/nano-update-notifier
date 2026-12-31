import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("published entry points", () => {
  it("loads the ESM default export", () => {
    const output = execFileSync(
      process.execPath,
      ["--input-type=module", "--eval", "import('./dist/index.js').then(module => console.log(typeof module.default))"],
      { cwd: root, encoding: "utf8" },
    );
    expect(output.trim()).toBe("function");
  });

  it("loads the CommonJS export as a callable function", () => {
    const output = execFileSync(
      process.execPath,
      ["--eval", "console.log(typeof require('./dist/index.cjs'))"],
      { cwd: root, encoding: "utf8" },
    );
    expect(output.trim()).toBe("function");
  });

  it("ships types and the detached checker", () => {
    for (const file of ["index.d.ts", "index.d.cts", "check.cjs"]) {
      expect(fs.existsSync(path.join(root, "dist", file)), file).toBe(true);
    }
  });
});

// A fresh environment keeps case variants of npm_config_registry, user npmrc
// files and the test runner's CI flags out of the detached process.
function cliOptions(home: string, registry: string) {
  const npmrc = path.join(home, ".npmrc");
  fs.writeFileSync(npmrc, "");
  const observer = path.join(root, "examples", "observe-worker.cjs").replaceAll("\\", "/");
  return {
    cwd: home,
    timeout: 10_000,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: home,
      NODE_ENV: "development",
      CI: "0",
      NODE_OPTIONS: `--require "${observer}"`,
      npm_config_userconfig: npmrc,
      npm_config_globalconfig: npmrc,
      npm_config_registry: registry,
    },
  };
}

async function waitForWorker(home: string) {
  // The CLI has already returned. Observe the worker's exit before reading
  // the cache so the test never races its atomic rename on Windows.
  const marker = path.join(home, "worker-exit");
  const deadline = Date.now() + 30_000;
  while (!fs.existsSync(marker) && Date.now() < deadline) await delay(50);
  expect(fs.existsSync(marker), "the detached worker never exited").toBe(true);
  expect(fs.readFileSync(marker, "utf8")).toBe("0");
}

describe("exit behaviour", () => {
  for (const fixture of ["short-lived-cli.mjs", "short-lived-cli.cjs"]) {
    it(`${fixture} exits while a detached check is in flight`, async () => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), "nun-exit-"));
      try {
        const options = cliOptions(home, "http://127.0.0.1:9/");
        const started = Date.now();
        execFileSync(process.execPath, [path.join(root, "test", "fixtures", fixture)], options);
        expect(Date.now() - started).toBeLessThan(5000);
        await waitForWorker(home);
      } finally {
        await fs.promises.rm(home, { recursive: true, force: true, maxRetries: 6 });
      }
    }, 45_000);
  }
});

describe("detached check integration", () => {
  it("fetches in the worker and exposes the cached update on the next run", async () => {
    const requests: string[] = [];
    const server = http.createServer((request, response) => {
      requests.push(request.url!);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ "dist-tags": { latest: "2.0.0" } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    const home = fs.mkdtempSync(path.join(os.tmpdir(), "nun-worker-"));
    const name = `nano-update-notifier-worker-${process.pid}`;
    const cache = path.join(home, "configstore", `update-notifier-${name}.json`);

    try {
      const port = (server.address() as AddressInfo).port;
      const options = cliOptions(home, `http://127.0.0.1:${port}/`);
      const fixture = path.join(root, "test", "fixtures", "cached-update.mjs");
      const run = (updateCheckInterval?: number) => {
        const args = { pkg: { name, version: "1.0.0" }, updateCheckInterval };
        return JSON.parse(execFileSync(process.execPath, [fixture, JSON.stringify(args)], {
          ...options, encoding: "utf8",
        }));
      };

      fs.mkdirSync(path.dirname(cache), { recursive: true });
      fs.writeFileSync(cache, JSON.stringify({ optOut: false, lastUpdateCheck: 1 }));
      expect(run()).toBeNull();
      await waitForWorker(home);
      expect(fs.readdirSync(path.dirname(cache))).toEqual([path.basename(cache)]);
      expect(requests).toEqual([`/${name}`]);
      const expected = { latest: "2.0.0", current: "1.0.0", type: "major", name };
      expect(JSON.parse(fs.readFileSync(cache, "utf8")).update).toEqual(expected);
      expect(run()).toEqual(expected);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await fs.promises.rm(home, { recursive: true, force: true, maxRetries: 6 });
    }
  }, 45_000);
});
