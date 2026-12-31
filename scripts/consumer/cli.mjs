import { createRequire } from "node:module";

const notify = process.argv[2] === "require"
  ? createRequire(import.meta.url)("nano-update-notifier")
  : (await import("nano-update-notifier")).default;
Object.defineProperty(process.stdout, "isTTY", { value: true });
const notifier = notify({
  pkg: { name: "sample-cli", version: "1.0.0" },
  updateCheckInterval: Number(process.argv[3]),
});
notifier.notify({ message: "{latestVersion} | {updateCommand}", isGlobal: false });
console.log("sample-cli ok");
