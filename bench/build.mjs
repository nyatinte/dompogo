import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(rootDir, "bench/bench-extension");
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

await mkdir(outDir, { recursive: true });
await Promise.all([
  build({
    entryPoints: [path.join(rootDir, "bench/harness.js")],
    outfile: path.join(outDir, "harness.js"),
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "chrome120",
    plugins: [rapierWasmStubPlugin],
  }),
  build({
    entryPoints: [path.join(rootDir, "bench/sim-worker.js")],
    outfile: path.join(outDir, "sim-worker.js"),
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "chrome120",
    plugins: [rapierWasmStubPlugin],
  }),
  copyFile(rapierWasmSrc, path.join(outDir, "rapier_wasm2d_bg.wasm")),
  ...["manifest.json", "worker-frame.html", "worker-frame.js"].map((name) =>
    copyFile(
      path.join(rootDir, "bench/extension", name),
      path.join(outDir, name),
    ),
  ),
]);
