import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

// A worker has a 30s watchdog. Give it another 30s for startup before
// recovering a reservation left behind by a crash.
const STALE_CHECK_MS = 60_000;

export function ownsCheck(file: string, owner: string): boolean {
  return readdirSync(file + ".nun-lock").includes(owner);
}

export function pendingCheck(file: string, owner: string): string {
  return join(file + ".nun-lock", owner, "pending");
}

export function releaseCheck(file: string, owner: string): void {
  if (!/^nun-[a-zA-Z0-9]{6}$/.test(owner)) return;
  const lock = file + ".nun-lock";
  try {
    // Revoke the source of a suspended worker's rename before admitting its successor.
    const marker = join(lock, owner);
    if (!lstatSync(marker).isDirectory()) return;
    rmSync(pendingCheck(file, owner), { force: true });
    rmdirSync(marker);
    rmdirSync(lock);
  } catch {
    // A new worker may have taken over, or the cache is no longer writable.
  }
}

export function reserveCheck(file: string): string | undefined {
  const lock = file + ".nun-lock";
  try {
    mkdirSync(lock, 0o700);
  } catch {
    // Read the owner before checking the age so an old observation cannot
    // evict a new worker that won the same race.
    const [owner] = readdirSync(lock);
    const info = lstatSync(lock);
    if (!info.isDirectory() || Date.now() - info.mtimeMs < STALE_CHECK_MS) return;
    if (owner) releaseCheck(file, owner);
    else rmdirSync(lock);
    mkdirSync(lock, 0o700);
  }
  const owner = basename(mkdtempSync(join(lock, "nun-")));
  // If an empty stale directory was replaced between mkdir and mkdtemp,
  // never start two workers that both left markers in the replacement.
  if (readdirSync(lock).length === 1) return owner;
  releaseCheck(file, owner);
}
