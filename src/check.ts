import process from "node:process";
import { ownsCheck, releaseCheck } from "./check-lock.js";
import { UpdateNotifier, type Options } from "./index.js";

export async function runCheck(notifier: UpdateNotifier, owner?: string): Promise<void> {
  try {
    const { config } = notifier;
    if (!config) return;
    const allowed = () => !config.get("optOut") && (!owner || ownsCheck(config.path, owner));
    if (!allowed()) return;
    const update = await notifier.fetchInfo();

    // A suspended worker can lose its reservation while the registry is responding.
    config.reload();
    if (!allowed()) return;
    config.commitCheck(
      {
        lastUpdateCheck: Date.now(),
        ...(update.type && update.type !== "latest" ? { update } : {}),
      },
      owner,
    );
  } catch {
    // A failed background check leaves the old timestamp in place so the next run retries.
  }
}

export async function runDetachedCheck(serializedOptions = process.argv[2]): Promise<void> {
  const selfDestruct = setTimeout(() => process.exit(0), 30_000);
  try {
    const options = JSON.parse(serializedOptions ?? "{}") as Options;
    const notifier = new UpdateNotifier(options);
    const owner = process.argv[3];
    const file = notifier.config?.path;
    if (file && owner) process.prependOnceListener("exit", () => releaseCheck(file, owner));
    await runCheck(notifier, owner);
  } catch {
    // This detached worker has no caller to report malformed options or cache failures to.
  } finally {
    clearTimeout(selfDestruct);
  }
  process.exit(0);
}
