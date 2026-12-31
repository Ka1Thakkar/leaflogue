import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: ["@leaflogue/catalog", "@leaflogue/ai", "@leaflogue/appearance", "@leaflogue/contracts", "@leaflogue/domain", "@leaflogue/importers", "@leaflogue/library-tools", "@leaflogue/remote", "@leaflogue/storage", "@leaflogue/ui"],
      }),
    ],
    build: {
      rollupOptions: {
        // `index` picks between the other two; each stays beside it, where the paths they work out expect.
        input: { index: resolve(__dirname, "src/main/main.ts"), app: resolve(__dirname, "src/main/index.ts"), mcp: resolve(__dirname, "src/main/mcp-app.ts"), "article-worker": resolve(__dirname, "src/main/article-worker.ts"), "import-worker": resolve(__dirname, "src/main/import-worker.ts"), "pdf-worker": resolve(__dirname, "src/main/pdf-worker.ts") },
        output: {
          format: "es",
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ["@leaflogue/contracts"] })],
    build: {
      rollupOptions: {
        output: {
          entryFileNames: "[name].cjs",
          format: "cjs",
        },
      },
    },
  },
  renderer: {
    resolve: {
      alias: {
        "@renderer": resolve("src/renderer/src"),
      },
    },
    plugins: [react()],
    // electron-vite leaves this off; it halves what each window reads and compiles.
    build: { minify: "esbuild" },
  },
});
