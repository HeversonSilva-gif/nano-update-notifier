import notify, { type Package, type Settings, type UpdateInfo } from "nano-update-notifier";
import type * as Original from "update-notifier";

// Compile in a separate project so test/oracles.d.ts cannot hide upstream changes.
declare const oldPackage: Original.Package;
declare const oldSettings: Original.Settings;
declare const oldUpdate: Original.UpdateInfo;
const pkg: Package = oldPackage;
const settings: Settings = oldSettings;
const update: UpdateInfo = oldUpdate;
const notifier = notify({ ...settings, pkg });
const fromCache: Original.UpdateInfo | undefined = notifier.update;
const checked: Original.UpdateInfo = await notifier.fetchInfo();
if (notifier.config) {
  const elapsed: number = Date.now() - notifier.config.get("lastUpdateCheck");
  void elapsed;
}
void [update, fromCache, checked];
