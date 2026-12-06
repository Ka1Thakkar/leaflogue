import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Tells React that every test drives it through act(), so updates are
    // flushed before assertions and React doesn't warn on each act() call.
    setupFiles: ["./src/test-setup.ts"],
    // Many main-process tests start real child processes (stand-ins for the
    // Claude and Codex CLIs) or in-memory PostgreSQL databases, which take a
    // few hundred milliseconds by design. Flag only tests slower than that.
    slowTestThreshold: 1000,
  },
});
