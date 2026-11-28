// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// Cross-origin isolation lets the CPU (WASM) models use SharedArrayBuffer, which
// is what allows onnxruntime to spread each token over several threads.
export const ISOLATION_HEADERS = {
  // Note: static hosts (GitHub Pages) can't send these, so CPU models there run
  // single-threaded; the app still works, just slower.

  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
};

// STATIC_BUILD=1 produces a pure client-side SPA in dist/client for static hosts
// (GitHub Pages). Default builds keep the nitro server.
const staticBuild = process.env["STATIC_BUILD"] === "1";

// PAGES_BASE sets the deploy base path for static builds — GitHub Pages project
// sites serve under /<repo>/ (e.g. PAGES_BASE=/burpoai/), custom domains use "/".
const staticConfig = staticBuild
  ? {
      nitro: false as const,
      vite: {
        base: process.env["PAGES_BASE"] || "/",
        // No server on a static host, so the hosted model is hidden from the picker.
        define: { __STATIC_HOST__: JSON.stringify(true) },
      },
    }
  : {};

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
    // SPA mode: prerender a static shell that client-renders every path.
    ...(staticBuild ? { spa: { enabled: true } } : {}),
  },
  vite: {
    server: { headers: ISOLATION_HEADERS },
    preview: { headers: ISOLATION_HEADERS },
  },
  ...staticConfig,
});
