import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchLatest, resolveRegistry } from "../src/registry.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("resolveRegistry", () => {
  it("uses the public registry by default", () => {
    expect(resolveRegistry("lodash", {}, "")).toBe("https://registry.npmjs.org/");
  });

  it("honours environment and scope-specific npm configuration", () => {
    const npmrc = [
      "registry=https://mirror.internal",
      "@acme:registry=https://acme.jfrog.io/npm",
    ].join("\n");
    expect(resolveRegistry("lodash", { npm_config_registry: "https://env.internal" }, npmrc)).toBe(
      "https://env.internal/",
    );
    expect(resolveRegistry("@acme/tool", {}, npmrc)).toBe("https://acme.jfrog.io/npm/");
  });

  it("expands environment variables in npmrc values", () => {
    expect(
      resolveRegistry("demo", { PRIVATE_REGISTRY: "https://packages.internal" }, "registry=${PRIVATE_REGISTRY}"),
    ).toBe("https://packages.internal/");
  });
});

describe("fetchLatest", () => {
  it.each([
    ["https://other.invalid/team/", undefined],
    ["https://packages.invalid/team-other/", undefined],
    ["https://packages.invalid:8443/team/", undefined],
    ["https://packages.invalid/team?view=compact", "Bearer team-token"],
    ["https://packages.invalid/team#section", "Bearer team-token"],
    ["https://packages.invalid/team/sub/", "Bearer team-token"],
    ["https://packages.invalid/team/tools/", "Basic ZGVtbzpkZW1v"],
    ["https://packages.invalid/pair/", "Basic ZGVtbzpkZW1v"],
  ])("limits authentication to the closest matching scope for %s", async (registry, expected) => {
    const requests: { path: string; auth: string | null }[] = [];
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      requests.push({ path: url.pathname, auth: new Headers(init.headers).get("authorization") });
      return Response.json({ "dist-tags": { latest: "1.0.0" } });
    });
    const npmrc = [
      `registry=${registry}`,
      "_auth=dW5zY29wZWQ=",
      "//packages.invalid/team/:_authToken=team-token",
      "//packages.invalid/team/tools/:_auth=ZGVtbzpkZW1v",
      "//packages.invalid/pair/:username=demo",
      "//packages.invalid/pair/:_password=ZGVtbw==",
    ].join("\n");

    await fetchLatest("demo", "latest", { env: {}, npmrc });
    const folder = new URL(registry).pathname.replace(/\/$/, "");
    expect(requests).toEqual([{ path: folder + "/demo", auth: expected ?? null }]);
  });

  it("keeps path-scoped authorization on the configured endpoint during redirects", async () => {
    const visits: string[] = [];
    const server = createServer((request, response) => {
      visits.push(request.url!);
      if (request.url === "/team/demo") {
        response.writeHead(302, { location: "/public/demo" }).end();
      } else {
        response.end(JSON.stringify({ "dist-tags": { latest: "1.0.0" } }));
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected TCP server");
      const host = `127.0.0.1:${address.port}`;
      const npmrc = `registry=http://${host}/team/\n//${host}/team/:_authToken=test`;
      await expect(fetchLatest("demo", "latest", { env: {}, npmrc })).rejects.toThrow();
      expect(visits).toEqual(["/team/demo"]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("allows bounded redirects within the same authenticated scope", async () => {
    const visits: string[] = [];
    const server = createServer((request, response) => {
      const authorized = request.headers.authorization === "Bearer test";
      visits.push(`${request.url} ${authorized}`);
      if (request.url === "/team/meta") {
        response.end(JSON.stringify({ "dist-tags": { latest: "1.2.3" } }));
      } else {
        const location = request.url === "/team/loop" ? "loop" : "meta";
        response.writeHead(307, { location }).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected TCP server");
      const host = `127.0.0.1:${address.port}`;
      const npmrc = `registry=http://${host}/team/\n//${host}/team/:_authToken=test`;
      await expect(fetchLatest("demo", "latest", { env: {}, npmrc })).resolves.toBe("1.2.3");
      expect(visits).toEqual(["/team/demo true", "/team/meta true"]);
      visits.length = 0;
      await expect(fetchLatest("loop", "latest", { env: {}, npmrc })).rejects.toThrow();
      expect(visits).toHaveLength(6);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("requests abbreviated metadata and the selected dist-tag", async () => {
    const fetchSpy = vi.fn(async (_url: string | URL, _init: RequestInit) =>
      new Response(JSON.stringify({ "dist-tags": { next: "3.1.4" } })),
    );
    vi.stubGlobal("fetch", fetchSpy);

    await expect(fetchLatest("@acme/demo", "next", { npmrc: "" })).resolves.toBe("3.1.4");
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toContain("@acme%2Fdemo");
    expect(String((init.headers as Record<string, string>).accept)).toContain("install-v1+json");
  });

  it("sends a registry-scoped bearer token", async () => {
    const fetchSpy = vi.fn(async (_url: string | URL, _init: RequestInit) =>
      new Response(JSON.stringify({ "dist-tags": { latest: "1.0.0" } })),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const npmrc = [
      "registry=https://registry.internal/npm/",
      "//registry.internal/npm/:_authToken=${TOKEN}",
    ].join("\n");

    await fetchLatest("demo", "latest", { env: { TOKEN: "secret" }, npmrc });
    expect((fetchSpy.mock.calls[0]![1].headers as Record<string, string>).authorization).toBe(
      "Bearer secret",
    );
  });

  it("accepts registry credentials from npm_config environment variables", async () => {
    const fetchSpy = vi.fn(async (_url: string | URL, _init: RequestInit) =>
      new Response(JSON.stringify({ "dist-tags": { latest: "1.0.0" } })),
    );
    vi.stubGlobal("fetch", fetchSpy);
    await fetchLatest("demo", "latest", {
      env: {
        npm_config_registry: "https://registry.internal/",
        "npm_config_//registry.internal/:_authToken": "environment-secret",
      },
      npmrc: "",
    });
    expect((fetchSpy.mock.calls[0]![1].headers as Record<string, string>).authorization).toBe(
      "Bearer environment-secret",
    );
  });

  it("rejects non-ok, malformed, and missing-tag responses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    await expect(fetchLatest("demo", "latest", { npmrc: "" })).rejects.toThrow();

    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>")));
    await expect(fetchLatest("demo", "latest", { npmrc: "" })).rejects.toThrow();

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ "dist-tags": {} }))));
    await expect(fetchLatest("demo", "next", { npmrc: "" })).rejects.toThrow();
  });

  it("aborts a request at the configured timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
        }),
      ),
    );
    await expect(fetchLatest("demo", "latest", { npmrc: "", timeoutMs: 5 })).rejects.toThrow();
  });
});
