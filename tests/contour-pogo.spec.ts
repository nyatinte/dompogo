import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import type { Polyline } from "../src/contour/types";
import type {
  PogoInput,
  PogoSim,
  PogoSimOptions,
  PogoSnapshot,
} from "../src/contour-demo/pogo";
import type { RapierApi } from "../src/contour-demo/rapier";

type PogoModule = {
  loadRapier(wasmUrl: string): Promise<RapierApi>;
  createPogoSim(options: PogoSimOptions): PogoSim;
};

const NO_INPUT: PogoInput = { jump: false, left: false, right: false };

const wasmBase64 = readFileSync(
  new URL(
    "../node_modules/@dimforge/rapier2d/rapier_wasm2d_bg.wasm",
    import.meta.url,
  ),
).toString("base64");

let pogoModule: PogoModule;
let rapier: RapierApi;
let bundleDir = "";

test.beforeAll(async () => {
  const result = await build({
    bundle: true,
    format: "esm",
    platform: "node",
    plugins: [
      {
        name: "rapier-wasm-stub",
        setup(pluginBuild) {
          pluginBuild.onResolve(
            { filter: /rapier_wasm2d_bg\.wasm$/ },
            () => ({
              namespace: "rapier-wasm-stub",
              path: "rapier_wasm2d_bg.wasm",
            }),
          );
          pluginBuild.onLoad(
            { filter: /.*/, namespace: "rapier-wasm-stub" },
            () => ({ contents: "export default {};", loader: "js" }),
          );
        },
      },
    ],
    stdin: {
      contents:
        'export { loadRapier } from "./src/contour-demo/rapier"; export { createPogoSim } from "./src/contour-demo/pogo";',
      loader: "ts",
      resolveDir: process.cwd(),
    },
    target: "node26",
    write: false,
  });
  bundleDir = await mkdtemp(path.join(tmpdir(), "dompogo-contour-"));
  const bundlePath = path.join(bundleDir, "contour-pogo.mjs");
  await writeFile(bundlePath, result.outputFiles[0].contents);
  pogoModule = (await import(pathToFileURL(bundlePath).href)) as PogoModule;
  rapier = await pogoModule.loadRapier(
    `data:application/wasm;base64,${wasmBase64}`,
  );
});

test.afterAll(async () => {
  if (bundleDir) {
    await rm(bundleDir, { force: true, recursive: true });
  }
});

function closedRect(x0: number, y0: number, x1: number, y1: number): Polyline {
  return {
    closed: true,
    points: [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
  };
}

function run(
  sim: PogoSim,
  seconds: number,
  input: PogoInput,
  onSnapshot: (snapshot: PogoSnapshot) => void,
): void {
  for (let frame = 0; frame < Math.round(seconds * 60); frame += 1) {
    onSnapshot(sim.step(1 / 60, input));
  }
}

test("contour floor: /pogo physics lands, auto-hops, never falls through", () => {
  const sim = pogoModule.createPogoSim({
    guards: false,
    polylines: [closedRect(0, 600, 1280, 640)],
    rapier,
    spawn: { x: 300, y: 560 },
  });
  try {
    let grounded = 0;
    let minY = Number.POSITIVE_INFINITY;
    let maxTipY = Number.NEGATIVE_INFINITY;
    run(sim, 5, NO_INPUT, (snapshot) => {
      grounded += snapshot.grounded ? 1 : 0;
      minY = Math.min(minY, snapshot.pos.y);
      maxTipY = Math.max(maxTipY, snapshot.tip.y);
    });
    expect(grounded).toBeGreaterThan(0);
    expect(minY).toBeLessThan(500);
    expect(maxTipY).toBeLessThan(606);
  } finally {
    sim.destroy();
  }
});

test("holding D tilts right and hops toward +x", () => {
  const sim = pogoModule.createPogoSim({
    guards: false,
    polylines: [closedRect(0, 600, 1280, 640)],
    rapier,
    spawn: { x: 300, y: 600 },
  });
  try {
    run(sim, 0.6, NO_INPUT, () => {});
    run(sim, 0.06, { jump: false, left: false, right: true }, () => {});
    let last = sim.snapshot();
    run(sim, 3, NO_INPUT, (snapshot) => {
      last = snapshot;
    });
    expect(last.pos.x).toBeGreaterThan(330);
  } finally {
    sim.destroy();
  }
});

test("re-scan rebuilds terrain without leaking and respawns", () => {
  const sim = pogoModule.createPogoSim({
    guards: true,
    polylines: [closedRect(0, 600, 1280, 640)],
    rapier,
    spawn: { x: 300, y: 600 },
  });
  try {
    for (let index = 0; index < 3; index += 1) {
      sim.setTerrain([closedRect(0, 600, 1280, 640)], true);
      expect(sim.world.bodies.len()).toBe(3);
    }
    run(sim, 2, NO_INPUT, () => {});
    expect(sim.snapshot().tip.y).toBeLessThan(606);
  } finally {
    sim.destroy();
  }
});

async function startDistServer(distDir: string): Promise<{
  server: http.Server;
  url: string;
}> {
  const contentTypes: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".wasm": "application/wasm",
  };
  const server = http.createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(
        new URL(request.url ?? "/", "http://localhost").pathname,
      );
      const relative =
        pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const filePath = path.join(distDir, relative);
      if (!filePath.startsWith(distDir)) {
        response.writeHead(403);
        response.end("forbidden");
        return;
      }
      const data = await readFile(filePath);
      response.writeHead(200, {
        "content-type":
          contentTypes[path.extname(filePath)] ?? "application/octet-stream",
      });
      response.end(data);
    } catch {
      response.writeHead(404);
      response.end("not found");
    }
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { server, url: `http://127.0.0.1:${port}/` };
}

test("browser smoke: built page scans once and animates player", async () => {
  test.setTimeout(60_000);
  const repoRoot = process.cwd();
  execFileSync("node", ["scripts/build-contour.mjs"], {
    cwd: repoRoot,
    stdio: "pipe",
  });
  const { chromium } = await import("@playwright/test");
  const { server, url } = await startDistServer(
    path.join(repoRoot, "dist-contour"),
  );
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const pageErrors: Array<string> = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    await page.goto(url);
    await page.waitForFunction(
      () =>
        Boolean(
          (window as unknown as { __contourPogo?: unknown }).__contourPogo,
        ),
      undefined,
      { timeout: 20_000 },
    );
    const firstTransform = await page
      .locator("#player")
      .evaluate((node) => (node as HTMLElement).style.transform);
    await page.waitForTimeout(2000);
    const scanCount = await page.evaluate(
      () =>
        (
          window as unknown as {
            __contourPogo: { scanCount: number };
          }
        ).__contourPogo.scanCount,
    );
    const secondTransform = await page
      .locator("#player")
      .evaluate((node) => (node as HTMLElement).style.transform);
    expect(scanCount).toBe(1);
    expect(firstTransform.length).toBeGreaterThan(0);
    expect(secondTransform).not.toBe(firstTransform);
    expect(pageErrors).toEqual([]);
    await mkdir(path.join(repoRoot, "test-results"), { recursive: true });
    await page.screenshot({
      path: path.join(repoRoot, "test-results", "contour-pogo.png"),
    });
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
