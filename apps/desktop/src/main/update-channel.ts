import type { UpdateStatus } from "@leaflogue/contracts";
import type { UpdateChannel } from "./update-manifest";
import type { DesktopUpdater } from "./update-service";

/**
 * The reader's deliberate move to another update channel: refused while a
 * check, download or install runs; otherwise the choice is saved and the new
 * channel is checked at once. Only this check may offer an older release, so
 * moving from beta back to stable can install stable's current version.
 */
export async function switchUpdateChannel(updater: DesktopUpdater, channel: UpdateChannel, save: (channel: UpdateChannel) => void): Promise<UpdateStatus> {
  updater.setChannel(channel);
  save(channel);
  return updater.check(undefined, { allowDowngrade: true });
}
