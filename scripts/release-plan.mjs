import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Version rules for scheduled betas and stable promotion (docs/releasing.md).
 *
 * Betas are numbered `X.Y.Z-beta.N` for the next stable release: the desktop
 * version's X.Y.Z, or the patch after the latest stable once that version has
 * shipped. Stable is promoted from the latest published beta and takes its
 * X.Y.Z, so stable never ships code beta users haven't run.
 */

const STABLE = /^v(\d+)\.(\d+)\.(\d+)$/u;
const BETA = /^v(\d+)\.(\d+)\.(\d+)-beta\.(\d+)$/u;
const PACKAGE = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/u;

const core = (match) => [Number(match[1]), Number(match[2]), Number(match[3])];
const compareCore = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const text = (version) => version.join(".");

export function nextBetaVersion({ packageVersion, tags }) {
  const packageMatch = PACKAGE.exec(packageVersion);
  if (!packageMatch) throw new Error(`The desktop version ${packageVersion} is not a release version`);
  const stables = tags.map((tag) => STABLE.exec(tag)).filter(Boolean).map(core).sort(compareCore);
  const latestStable = stables.at(-1);
  let base = core(packageMatch);
  if (latestStable && compareCore(base, latestStable) <= 0) base = [latestStable[0], latestStable[1], latestStable[2] + 1];
  const numbers = tags.map((tag) => BETA.exec(tag)).filter((match) => match && compareCore(core(match), base) === 0).map((match) => Number(match[4]));
  return `${text(base)}-beta.${Math.max(0, ...numbers) + 1}`;
}

/** Tags of the published (not draft) releases on a channel, oldest first, from `gh release list --json tagName,isPrerelease,isDraft`. */
function published(releases, pattern) {
  return releases
    .filter((release) => !release.isDraft && release.isPrerelease === (pattern === BETA))
    .map((release) => ({ tag: release.tagName, match: pattern.exec(release.tagName) }))
    .filter(({ match }) => match)
    .sort((a, b) => compareCore(core(a.match), core(b.match)) || Number(a.match[4] ?? 0) - Number(b.match[4] ?? 0))
    .map(({ tag }) => tag);
}

export function latestBeta(releases) {
  return published(releases, BETA).at(-1);
}

/** Everything published except the two latest on each channel: the current release, and the one before it as the way back from a broken one. */
export function outdatedReleases(releases) {
  return [...published(releases, STABLE).slice(0, -2), ...published(releases, BETA).slice(0, -2)];
}

export function stableFromBeta(tag) {
  const match = BETA.exec(tag);
  if (!match) throw new Error(`${tag} is not a beta release tag`);
  return text(core(match));
}

function main([command, ...rest]) {
  if (command === "next-beta") {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const { version } = JSON.parse(readFileSync(resolve(root, "apps/desktop/package.json"), "utf8"));
    // Drafts left by a failed run have no git tag yet, but their number is taken.
    const releases = JSON.parse(readFileSync(0, "utf8")).map((release) => release.tagName);
    const tags = execFileSync("git", ["tag", "--list", "v*"], { cwd: root, encoding: "utf8" }).split("\n");
    return nextBetaVersion({ packageVersion: version, tags: [...tags, ...releases] });
  }
  if (command === "latest-beta") return latestBeta(JSON.parse(readFileSync(0, "utf8"))) ?? "";
  if (command === "outdated") return outdatedReleases(JSON.parse(readFileSync(0, "utf8"))).join("\n");
  if (command === "stable-from-beta") return stableFromBeta(rest[0]);
  throw new Error("Usage: release-plan.mjs next-beta < releases.json | latest-beta < releases.json | outdated < releases.json | stable-from-beta <tag>");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(`${main(process.argv.slice(2))}\n`);
}
