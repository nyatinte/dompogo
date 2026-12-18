import { copyFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(rootDir, "dist-contour");
const rapierWasmSrc = path.join(
  rootDir,
  "node_modules/@dimforge/rapier2d/rapier_wasm2d_bg.wasm",
);

const rapierWasmStubPlugin = {
  name: "rapier-wasm-stub",
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /rapier_wasm2d_bg\.wasm$/ }, () => ({
      path: "rapier_wasm2d_bg.wasm",
      namespace: "rapier-wasm-stub",
    }));
    pluginBuild.onLoad({ filter: /.*/, namespace: "rapier-wasm-stub" }, () => ({
      contents: "export default {};",
      loader: "js",
    }));
  },
};

await rm(distDir, { recursive: true, force: true });
await mkdir(distDir, { recursive: true });

await Promise.all([
  build({
    entryPoints: [path.join(rootDir, "src/contour-demo/main.ts")],
    outfile: path.join(distDir, "main.js"),
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "chrome120",
    plugins: [rapierWasmStubPlugin],
  }),
  copyFile(
    path.join(rootDir, "src/contour-demo/index.html"),
    path.join(distDir, "index.html"),
  ),
  copyFile(rapierWasmSrc, path.join(distDir, "rapier_wasm2d_bg.wasm")),
]);
