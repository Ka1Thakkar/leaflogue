import type { MediaStatistics } from "@leaflogue/contracts";
import type { ToolReader } from "@leaflogue/library-tools";
import type { LocalLibrary } from "@leaflogue/storage";

/**
 * The local library as the shared library tools read it, with the Statistics
 * page's figures beside it. Every other read goes to the library itself,
 * bound to it, so its private state reads as before.
 */
export function localToolReader(library: LocalLibrary, mediaStatistics: () => MediaStatistics): LocalLibrary & ToolReader {
  return new Proxy(library, {
    get(target, key) {
      if (key === "mediaStatistics") return mediaStatistics;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  }) as LocalLibrary & ToolReader;
}
