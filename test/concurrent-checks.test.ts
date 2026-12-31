import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/check.js";
import updateNotifier, { UpdateNotifier } from "../src/index.js";
import { useTemporaryHome } from "./helpers.js";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn }));

useTemporaryHome();

const pkg = { name: "@scope/cli", version: "1.0.0" };

function expire(name = pkg.name) {
  const config = new UpdateNotifier({ pkg: { ...pkg, name } }).config!;
  config.set({ lastUpdateCheck: 1, preference: "keep" });
  return config;
}

beforeEach(() => {
  spawn.mockReset().mockImplementation(() => Object.assign(new EventEmitter(), { unref() {} }));
});

describe("overlapping automatic checks", () => {
  it("starts one worker per overdue cache without advancing its timestamp", () => {
    const config = expire();
    expire("other-cli");
    updateNotifier({ pkg });
    updateNotifier({ pkg });
    updateNotifier({ pkg: { ...pkg, name: "other-cli" } });
    expect(spawn).toHaveBeenCalledTimes(2);
    config.reload();
    expect(config.all).toEqual({ optOut: false, lastUpdateCheck: 1, preference: "keep" });
  });

  it.each([{ lastUpdateCheck: Date.now() }, { optOut: true }])(
    "rechecks persisted state before starting a worker after %o",
    (change) => {
      const config = expire();
      const waiting = new UpdateNotifier({ pkg });
      config.set(change);
      waiting.check();
      expect(spawn).not.toHaveBeenCalled();
      expect(fs.readdirSync(path.dirname(config.path))).toEqual([path.basename(config.path)]);
    },
  );

  it("lets the next CLI retry after a synchronous or asynchronous spawn failure", () => {
    expire();
    spawn.mockImplementationOnce(() => { throw new Error("unavailable"); });
    updateNotifier({ pkg });
    updateNotifier({ pkg });
    expect(spawn).toHaveBeenCalledTimes(2);
    spawn.mock.results[1]!.value.emit("error", new Error("not started"));
    updateNotifier({ pkg });
    expect(spawn).toHaveBeenCalledTimes(3);
  });

  it("does not overwrite an opt-out while consuming an older notification", () => {
    const config = expire();
    const update = { name: pkg.name, current: pkg.version, latest: "2.0.0", type: "major" };
    config.set("update", update);
    const waiting = new UpdateNotifier({ pkg });
    config.set({ optOut: true, preference: "changed" });
    waiting.check();
    expect(waiting.update).toBeUndefined();
    expect(spawn).not.toHaveBeenCalled();
    config.reload();
    expect(config.all).toEqual({ optOut: true, preference: "changed", lastUpdateCheck: 1, update });
  });

  it.each(["consume", "save"])("keeps a preference changed just before a cache rename (%s)", async (step) => {
    const config = expire();
    const update = { name: pkg.name, current: pkg.version, latest: "2.0.0", type: "major" } as const;
    if (step === "consume") config.set("update", update);
    const cli = new UpdateNotifier({ pkg });
    const change = { optOut: true, preference: "changed", lastUpdateCheck: 456 };
    const write = fs.writeFileSync;
    const pending = vi.spyOn(fs, "writeFileSync").mockImplementationOnce((...args) => {
      write(...args);
      config.set(change);
    });
    try {
      if (step === "consume") cli.check();
      else {
        vi.spyOn(cli, "fetchInfo").mockResolvedValue(update);
        await runCheck(cli);
      }
      expect(pending).toHaveBeenCalled();
    } finally {
      pending.mockRestore();
    }
    config.reload();
    expect(config.all).toEqual({ ...change, ...(step === "consume" ? { update } : {}) });
    expect(cli.update).toBeUndefined();
    expect(spawn).not.toHaveBeenCalled();
    expect(fs.readdirSync(path.dirname(config.path))).toEqual([path.basename(config.path)]);
  });

  it("recovers after a crashed worker without letting its late cleanup release a newer check", () => {
    const config = expire();
    updateNotifier({ pkg });
    const old = spawn.mock.results[0]!.value;
    fs.utimesSync(config.path + ".nun-lock", new Date(0), new Date(0));
    updateNotifier({ pkg });
    old.emit("error", new Error("late"));
    updateNotifier({ pkg });
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it.each(["before", "during"])("ignores a worker that lost its reservation %s the lookup", async (when) => {
    const config = expire();
    updateNotifier({ pkg });
    const owner = spawn.mock.calls[0]![1][2];
    const worker = new UpdateNotifier({ pkg });
    const replace = () => {
      fs.utimesSync(config.path + ".nun-lock", new Date(0), new Date(0));
      updateNotifier({ pkg });
      expect(spawn).toHaveBeenCalledTimes(2);
      config.set({ lastUpdateCheck: 123, preference: "newer" });
    };
    const fetch = vi.spyOn(worker, "fetchInfo").mockImplementation(async () => {
      if (when === "during") replace();
      return { name: pkg.name, current: pkg.version, latest: "2.0.0", type: "major" };
    });
    if (when === "before") replace();

    await runCheck(worker, owner);
    expect(fetch).toHaveBeenCalledTimes(when === "before" ? 0 : 1);
    config.reload();
    expect(config.all).toEqual({ optOut: false, lastUpdateCheck: 123, preference: "newer" });
  });

  it("invalidates a suspended worker's staged result even after the final cache read", async () => {
    const config = expire();
    updateNotifier({ pkg });
    const owner = spawn.mock.calls[0]![1][2];
    const worker = new UpdateNotifier({ pkg });
    const update = { name: pkg.name, current: pkg.version, latest: "2.0.0", type: "major" } as const;
    vi.spyOn(worker, "fetchInfo").mockResolvedValue(update);
    const newer = { lastUpdateCheck: 123, preference: "newer", update: { ...update, latest: "3.0.0" } };
    const lock = config.path + ".nun-lock";
    const rename = fs.renameSync;
    const pending = vi.spyOn(fs, "renameSync").mockImplementationOnce((from, to) => {
      fs.utimesSync(lock, new Date(0), new Date(0));
      updateNotifier({ pkg });
      config.set(newer);
      rename(from, to);
    });
    try {
      await runCheck(worker, owner);
    } finally {
      pending.mockRestore();
    }

    expect(spawn).toHaveBeenCalledTimes(2);
    spawn.mock.results[0]!.value.emit("error", new Error("late"));
    expect(fs.readdirSync(lock)).toEqual([spawn.mock.calls[1]![1][2]]);
    config.reload();
    expect(config.all).toEqual({ optOut: false, ...newer });
    spawn.mock.results[1]!.value.emit("error", new Error("done"));
    expect(fs.readdirSync(path.dirname(config.path))).toEqual([path.basename(config.path)]);
  });

  it("recovers if the first process stopped before creating its owner marker", () => {
    const config = expire();
    const lock = config.path + ".nun-lock";
    fs.mkdirSync(lock);
    fs.utimesSync(lock, new Date(0), new Date(0));
    updateNotifier({ pkg });
    expect(spawn).toHaveBeenCalledOnce();
  });

  it("leaves an occupied reservation path intact and keeps the CLI usable", () => {
    const config = expire();
    const lock = config.path + ".nun-lock";
    fs.writeFileSync(lock, "existing file");
    expect(updateNotifier({ pkg }).update).toBeUndefined();
    expect(spawn).not.toHaveBeenCalled();
    expect(fs.readFileSync(lock, "utf8")).toBe("existing file");
    expect(config.get("lastUpdateCheck")).toBe(1);
  });

  it("leaves unrelated files inside a stale owner directory intact", () => {
    const config = expire();
    const lock = config.path + ".nun-lock";
    const marker = path.join(lock, "nun-ABC123");
    fs.mkdirSync(marker, { recursive: true });
    const other = path.join(marker, "unrelated");
    fs.writeFileSync(other, "keep");
    fs.utimesSync(lock, new Date(0), new Date(0));
    updateNotifier({ pkg });
    expect(spawn).not.toHaveBeenCalled();
    expect(fs.readFileSync(other, "utf8")).toBe("keep");
  });

  it("leaves explicit zero-interval checks independent", () => {
    updateNotifier({ pkg, updateCheckInterval: 0 });
    updateNotifier({ pkg, updateCheckInterval: 0 });
    expect(spawn).toHaveBeenCalledTimes(2);
  });
});
