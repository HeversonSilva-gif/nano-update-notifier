import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/check.js";
import { UpdateNotifier } from "../src/index.js";
import { useTemporaryHome } from "./helpers.js";

useTemporaryHome();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("runCheck", () => {
  it.each([true, false])("keeps preferences written during a check (optOut=%s)", async (optOut) => {
    const pkg = { name: "demo", version: "1.0.0" };
    const worker = new UpdateNotifier({ pkg });
    worker.config!.set("lastUpdateCheck", 123);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(worker, "fetchInfo").mockImplementation(async () => {
      await pending;
      return { name: "demo", current: "1.0.0", latest: "2.0.0", type: "major" };
    });

    const request = runCheck(worker);
    new UpdateNotifier({ pkg }).config!.set({ optOut, preference: "new" });
    release();
    await request;

    const next = new UpdateNotifier({ pkg });
    expect(next.config!.get("optOut")).toBe(optOut);
    expect(next.config!.get("preference")).toBe("new");
    next.check();
    if (optOut) {
      expect(next.config!.get("lastUpdateCheck")).toBe(123);
      expect(next.config!.has("update")).toBe(false);
      expect(next.update).toBeUndefined();
    } else {
      expect(next.update?.latest).toBe("2.0.0");
    }
  });

  it("leaves the cache untouched if the worker cannot re-read preferences", async () => {
    const pkg = { name: "demo", version: "1.0.0" };
    const worker = new UpdateNotifier({ pkg });
    const file = worker.config!.path;
    worker.config!.set("lastUpdateCheck", 123);
    vi.spyOn(worker, "fetchInfo").mockImplementation(async () => {
      new UpdateNotifier({ pkg }).config!.set({ optOut: true, preference: "keep" });
      vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => {
        throw Object.assign(new Error("cache busy"), { code: "EBUSY" });
      });
      return { name: "demo", current: "1.0.0", latest: "2.0.0", type: "major" };
    });
    await runCheck(worker);
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({
      lastUpdateCheck: 123, optOut: true, preference: "keep",
    });
  });

  it("stores a newer update and advances the timestamp", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ "dist-tags": { latest: "2.0.0" } }))),
    );
    const notifier = new UpdateNotifier({ pkg: { name: "demo", version: "1.0.0" } });
    notifier.config!.set("lastUpdateCheck", 123);

    await runCheck(notifier);

    expect(notifier.config!.get("update")).toEqual({
      latest: "2.0.0",
      current: "1.0.0",
      type: "major",
      name: "demo",
    });
    expect(Number(notifier.config!.get("lastUpdateCheck"))).toBeGreaterThan(123);
  });

  it("does not cache a result whose type equals the dist-tag", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ "dist-tags": { latest: "1.0.0" } }))),
    );
    const notifier = new UpdateNotifier({ pkg: { name: "demo", version: "1.0.0" } });
    await runCheck(notifier);
    expect(notifier.config!.get("update")).toBeUndefined();
  });

  it("leaves the timestamp untouched when the registry fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    const notifier = new UpdateNotifier({ pkg: { name: "demo", version: "1.0.0" } });
    notifier.config!.set("lastUpdateCheck", 123);
    await expect(runCheck(notifier)).resolves.toBeUndefined();
    expect(notifier.config!.get("lastUpdateCheck")).toBe(123);
  });
});
