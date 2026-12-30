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
        input: { index: resolve(__dirname, "src/main/index.ts"), "article-worker": resolve(__dirname, "src/main/article-worker.ts") },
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
