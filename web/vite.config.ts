import { defineConfig } from "vite";

// base "./" so the build works from GitHub Pages sub-paths, Cloudflare Pages, or any static host.
export default defineConfig({
  base: "./",
  server: { fs: { allow: [".."] } },
  build: { target: "es2022", sourcemap: false },
});
