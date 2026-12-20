import { defineConfig } from "@playwright/test";

/**
 * Screenshots for the docs site and README, taken from the built desktop app
 * (see salon.capture.ts). Not a test suite: run `npm run capture:salon`.
 */
export default defineConfig({
  testDir: ".",
  testMatch: "*.capture.ts",
  workers: 1,
  reporter: [["list"]],
  outputDir: "../../test-results/marketing",
});
