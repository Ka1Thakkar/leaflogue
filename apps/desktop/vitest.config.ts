import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Tells React that every test drives it through act(), so updates are
    // flushed before assertions and React doesn't warn on each act() call.
    setupFiles: ["./src/test-setup.ts"],
  },
});
