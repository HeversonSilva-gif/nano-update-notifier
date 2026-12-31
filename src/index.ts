import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { box, reset, style, type BoxOptions } from "./box.js";
import { Store } from "./cache.js";
import { releaseCheck, reserveCheck } from "./check-lock.js";
import { isDisabled, isInstalledGlobally, isNpmOrYarn } from "./env.js";
import { fetchLatest } from "./registry.js";
import { interpolate } from "./template.js";
import { diff, gt, parse } from "./version.js";

const ONE_DAY = 1000 * 60 * 60 * 24;

export type Update = {
  latest: string;
  current: string;
  /**
   * Matches the union `@types/update-notifier` declares, which is what every
   * TypeScript consumer compiles against — `update-notifier` itself ships no types.
   * The runtime is wider: `diff` returns premajor/preminor/prepatch too, exactly as
   * upstream's `semver.diff` does. Declaring the wider truth would make this type
   * unassignable to `UpdateInfo` and break drop-in use, so the incumbent's gap is
   * reproduced deliberately rather than fixed. Pinned by test/types.differential.test.ts.
   */
  type: "latest" | "major" | "minor" | "patch" | "prerelease" | "build";
  name: string;
};

export type PackageInformation = {
  name?: string;
  version?: string;
};

export type Options = {
  pkg?: PackageInformation;
  packageName?: string;
  packageVersion?: string;
  updateCheckInterval?: number;
  shouldNotifyInNpmScript?: boolean;
  distTag?: string;
};

export type NotifyOptions = {
  defer?: boolean;
  message?: string;
  isGlobal?: boolean;
  boxenOptions?: BoxOptions;
};

export class UpdateNotifier {
  config: Store | undefined;
  update: Update | undefined;
  _packageName: string;
  _shouldNotifyInNpmScript: boolean | undefined;

  #options: Options;
  #packageVersion: string;
  #updateCheckInterval: number;
  #isDisabled: boolean;

  constructor(options: Options = {}) {
    options.pkg ??= {};
    options.distTag ??= "latest";
    options.pkg = {
      name: options.pkg.name ?? options.packageName,
      version: options.pkg.version ?? options.packageVersion,
    };

    if (!options.pkg.name || !options.pkg.version) {
      throw new Error("pkg.name and pkg.version required");
    }

    this.#options = options;
    this._packageName = options.pkg.name;
    this.#packageVersion = options.pkg.version;
    this.#updateCheckInterval =
      typeof options.updateCheckInterval === "number" ? options.updateCheckInterval : ONE_DAY;
    this.#isDisabled = isDisabled();
    this._shouldNotifyInNpmScript = options.shouldNotifyInNpmScript;

    if (this.#isDisabled) return;

    try {
      this.config = new Store(`update-notifier-${this._packageName}`, {
        optOut: false,
        lastUpdateCheck: Date.now(),
      });
    } catch {
      const configHome = process.env.XDG_CONFIG_HOME ?? process.env.APPDATA ?? "the local config directory";
      const message =
        ` ${this._packageName} update check failed \n` +
        " Try running with sudo or get access \n" +
        ` to the local update config store via \n ${configHome} `;
      process.on("exit", () => {
        console.error(box(message, { textAlignment: "center", borderStyle: "round" }));
      });
    }
  }

  check(): void {
    const config = this.config;
    if (!config || this.#isDisabled) return;
    this.update = undefined;
    let cached: Update | undefined;
    try {
      if (config.has("update")) config.reload();
      if (config.get("optOut")) return;
      cached = config.get<Update>("update");
      if (cached !== undefined) config.commitCheck();
    } catch {
      return;
    }
    if (
      cached?.name === this._packageName &&
      typeof cached.current === "string" &&
      parse(cached.current) &&
      typeof cached.type === "string" &&
      cached.type &&
      typeof cached.latest === "string" &&
      parse(cached.latest)
    ) {
      // A shared cache can describe the previous or the running CLI version.
      // When the versions match, the worker uses the selected dist-tag.
      const change = diff(cached.current, cached.latest);
      if (!change || cached.type === change || cached.type === diff(this.#packageVersion, cached.latest)) {
        this.update = { ...cached, current: this.#packageVersion };
      }
    }
    const recent = () =>
      Date.now() - Number(config.get("lastUpdateCheck") ?? 0) < this.#updateCheckInterval;
    if (recent()) return;

    let owner: string | undefined;
    const release = () => {
      if (owner) releaseCheck(config.path, owner);
    };
    try {
      const options = JSON.stringify(this.#options);
      if (this.#updateCheckInterval > 0) {
        owner = reserveCheck(config.path);
        if (!owner) return;
        // A different worker may have completed since this CLI loaded its cache.
        config.reload();
        if (config.get("optOut") || recent()) return release();
      }
      const moduleDirectory =
        typeof __dirname === "string" ? __dirname : dirname(fileURLToPath(import.meta.url));
      const childEntry = join(moduleDirectory, "check.cjs");
      const child = spawn(process.execPath, [childEntry, options, owner ?? ""], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      child.on("error", release);
      child.unref();
    } catch {
      release();
    }
  }

  async fetchInfo(): Promise<Update> {
    const distTag = this.#options.distTag ?? "latest";
    const latest = await fetchLatest(this._packageName, distTag);
    if (!parse(latest)) throw new Error("Invalid registry version");
    return {
      latest,
      current: this.#packageVersion,
      // Widening back down: the value is whatever semver reports, which can fall
      // outside the declared union. See the note on Update["type"].
      type: (diff(this.#packageVersion, latest) ?? distTag) as Update["type"],
      name: this._packageName,
    };
  }

  notify(options: NotifyOptions = {}): this {
    const suppressForNpm = !this._shouldNotifyInNpmScript && isNpmOrYarn();
    if (
      !process.stdout.isTTY ||
      suppressForNpm ||
      !this.update ||
      !gt(this.update.latest, this.update.current)
    ) {
      return this;
    }

    const globallyInstalled = options.isGlobal ?? isInstalledGlobally();
    const updateCommand = globallyInstalled
      ? `npm i -g ${this._packageName}`
      : `npm i ${this._packageName}`;
    const defaultTemplate =
      "Update available " +
      style("{currentVersion}", undefined, true) +
      reset(" → ") +
      style("{latestVersion}", "green") +
      " \nRun " +
      style("{updateCommand}", "cyan") +
      " to update";
    const template = options.message || defaultTemplate;
    options.boxenOptions ??= {
      padding: 1,
      margin: 1,
      textAlignment: "center",
      borderColor: "yellow",
      borderStyle: "round",
    };

    const message = box(
      interpolate(template, {
        packageName: this._packageName,
        currentVersion: this.update.current,
        latestVersion: this.update.latest,
        updateCommand,
      }),
      options.boxenOptions,
    );

    if (options.defer === false) {
      console.error(message);
    } else {
      process.on("exit", () => {
        console.error(message);
      });
    }
    return this;
  }
}

export default function updateNotifier(options: Options = {}): UpdateNotifier {
  const notifier = new UpdateNotifier(options);
  notifier.check();
  return notifier;
}
