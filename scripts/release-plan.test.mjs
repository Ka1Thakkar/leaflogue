import assert from "node:assert/strict";
import test from "node:test";
import { latestBeta, nextBetaVersion, outdatedReleases, stableFromBeta } from "./release-plan.mjs";

test("numbers betas of the desktop version's next release", () => {
  const older = ["v0.1.0-beta.3", "v0.1.1-beta.4", "v0.1.1-beta.6"];
  assert.equal(nextBetaVersion({ packageVersion: "1.0.0", tags: older }), "1.0.0-beta.1");
  assert.equal(nextBetaVersion({ packageVersion: "1.0.0", tags: [...older, "v1.0.0-beta.1", "v1.0.0-beta.2"] }), "1.0.0-beta.3");
  assert.equal(nextBetaVersion({ packageVersion: "0.1.1-beta.6", tags: older }), "0.1.1-beta.7");
  // Numbers compare as numbers, not text.
  assert.equal(nextBetaVersion({ packageVersion: "1.0.0", tags: ["v1.0.0-beta.9", "v1.0.0-beta.10"] }), "1.0.0-beta.11");
});

test("moves betas past a version once it ships as stable", () => {
  assert.equal(nextBetaVersion({ packageVersion: "1.0.0", tags: ["v1.0.0-beta.3", "v1.0.0"] }), "1.0.1-beta.1");
  assert.equal(nextBetaVersion({ packageVersion: "1.0.0", tags: ["v1.0.0", "v1.0.1-beta.1"] }), "1.0.1-beta.2");
  // A maintainer aiming at a minor release bumps the desktop version.
  assert.equal(nextBetaVersion({ packageVersion: "1.1.0", tags: ["v1.0.0", "v1.0.1-beta.2"] }), "1.1.0-beta.1");
});

test("ignores tags that aren't releases", () => {
  assert.equal(nextBetaVersion({ packageVersion: "1.0.0", tags: ["beta-candidate-1-1", "v1.0.0-rc.1", "latest", ""] }), "1.0.0-beta.1");
  assert.throws(() => nextBetaVersion({ packageVersion: "one", tags: [] }), /desktop version/u);
});

test("finds the newest published beta, ignoring drafts and stable releases", () => {
  assert.equal(latestBeta([
    { tagName: "v1.0.0-beta.10", isPrerelease: true, isDraft: true },
    { tagName: "v1.0.0-beta.9", isPrerelease: true, isDraft: false },
    { tagName: "v1.0.0-beta.2", isPrerelease: true, isDraft: false },
    { tagName: "v0.9.0", isPrerelease: false, isDraft: false },
    { tagName: "beta-candidate-1-1", isPrerelease: true, isDraft: false },
  ]), "v1.0.0-beta.9");
  assert.equal(latestBeta([{ tagName: "v1.0.0", isPrerelease: false, isDraft: false }]), undefined);
});

test("keeps the two latest releases on each channel, and hides the rest", () => {
  const stable = (tagName) => ({ tagName, isPrerelease: false, isDraft: false });
  const beta = (tagName) => ({ tagName, isPrerelease: true, isDraft: false });
  assert.deepEqual(outdatedReleases([
    beta("v1.0.2-beta.1"), beta("v1.0.1-beta.10"), beta("v1.0.1-beta.9"), stable("v0.9.0"), stable("v1.0.1"), stable("v1.0.0"),
  ]), ["v0.9.0", "v1.0.1-beta.9"]);
  // A draft is hidden already, and must not push a published release out.
  assert.deepEqual(outdatedReleases([
    { ...beta("v1.0.1-beta.7"), isDraft: true }, { ...stable("v1.0.1"), isDraft: true },
    beta("v1.0.1-beta.6"), beta("v1.0.1-beta.5"), stable("v1.0.0"), beta("beta-candidate-1-1"),
  ]), []);
  assert.deepEqual(outdatedReleases([]), []);
});

test("promotes a beta to the stable version it was heading for", () => {
  assert.equal(stableFromBeta("v1.0.0-beta.3"), "1.0.0");
  assert.equal(stableFromBeta("v1.0.1-beta.12"), "1.0.1");
  assert.throws(() => stableFromBeta("v1.0.0"), /beta/u);
  assert.throws(() => stableFromBeta("beta-candidate-1-1"), /beta/u);
});
