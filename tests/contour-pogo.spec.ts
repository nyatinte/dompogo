import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import type { World } from "@dimforge/rapier2d";
import { build } from "esbuild";
import type { Polyline } from "../src/contour/types";
import type {
  PogoConfig,
  PogoInput,
  PogoSim,
  PogoSimOptions,
  PogoSnapshot,
} from "../src/contour-demo/pogo";
import type { RapierApi } from "../src/contour-demo/rapier";
import type { TerrainHandle, TerrainOptions } from "../src/contour-demo/terrain";

type PogoModule = {
  loadRapier(wasmUrl: string): Promise<RapierApi>;
  createPogoSim(options: PogoSimOptions): PogoSim;
  buildTerrain(
    world: World,
    rapier: RapierApi,
    polylines: ReadonlyArray<Polyline>,
    options: TerrainOptions,
  ): TerrainHandle;
  FIXED_DT: number;
  degToRad(deg: number): number;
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
        'export { loadRapier } from "./src/contour-demo/rapier"; export { buildTerrain } from "./src/contour-demo/terrain"; export { createPogoSim, FIXED_DT, degToRad } from "./src/contour-demo/pogo";',
      loader: "ts",
      resolveDir: process.cwd(),
    },
    target: "node26",
    write: false,
  });
  const output = result.outputFiles[0];
  bundleDir = await mkdtemp(path.join(tmpdir(), "dompogo-contour-"));
  const bundlePath = path.join(bundleDir, "contour-pogo.mjs");
  await writeFile(bundlePath, output.contents);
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

function stepFrames(
  sim: PogoSim,
  seconds: number,
  onSnapshot: (snapshot: PogoSnapshot, index: number) => boolean | void,
  input: PogoInput = NO_INPUT,
): void {
  const frames = Math.round(seconds * 120);
  for (let index = 0; index < frames; index += 1) {
    const snapshot = sim.step(1 / 120, input);
    if (onSnapshot(snapshot, index) === false) {
      return;
    }
  }
}

test("(a) flat floor lands in GROUNDED_CHARGE and auto-bounces without falling through", () => {
  const floor = closedRect(0, 600, 1280, 604);
  const sim = pogoModule.createPogoSim({
    polylines: [floor],
    rapier,
    spawn: { x: 300, y: 400 },
    terrain: { guards: false, oriented: false },
  });
  try {
    let sawGrounded = false;
    let sawBounce = false;
    let maxBodyY = Number.NEGATIVE_INFINITY;
    stepFrames(sim, 5, (snapshot) => {
      if (snapshot.state === "GROUNDED_CHARGE") {
        sawGrounded = true;
      }
      if (sawGrounded && snapshot.vel.y < -100) {
        sawBounce = true;
      }
      maxBodyY = Math.max(maxBodyY, snapshot.pos.y);
    });
    expect(sawGrounded).toBe(true);
    expect(sawBounce).toBe(true);
    expect(maxBodyY).toBeLessThan(590);
  } finally {
    sim.destroy();
  }
});

test("(b) oriented flat floor with contour-compatible winding still holds", () => {
  const floor = closedRect(0, 600, 1280, 604);
  const sim = pogoModule.createPogoSim({
    polylines: [floor],
    rapier,
    spawn: { x: 300, y: 400 },
    terrain: { guards: false, oriented: true },
  });
  try {
    let sawGrounded = false;
    let sawBounce = false;
    let maxBodyY = Number.NEGATIVE_INFINITY;
    stepFrames(sim, 5, (snapshot) => {
      if (snapshot.state === "GROUNDED_CHARGE") {
        sawGrounded = true;
      }
      if (sawGrounded && snapshot.vel.y < -100) {
        sawBounce = true;
      }
      maxBodyY = Math.max(maxBodyY, snapshot.pos.y);
    });
    expect(sawGrounded).toBe(true);
    expect(sawBounce).toBe(true);
    expect(maxBodyY).toBeLessThan(590);
  } finally {
    sim.destroy();
  }
});

test("(c) 70 degree slope slips instead of charging", () => {
  const slopeAngle = pogoModule.degToRad(70);
  const slope: Polyline = {
    closed: false,
    points: [
      { x: 200, y: 300 },
      { x: 400, y: 300 + 200 * Math.tan(slopeAngle) },
    ],
  };
  const sim = pogoModule.createPogoSim({
    config: { toppleSpeed: 1e9 } satisfies Partial<PogoConfig>,
    polylines: [slope],
    rapier,
    spawn: { x: 280, y: 430 },
    terrain: { guards: false, oriented: false },
  });
  try {
    let firstContactState: string | null = null;
    let sawSlipping = false;
    let sawGrounded = false;
    stepFrames(sim, 1.5, (snapshot) => {
      if (snapshot.state !== "AIRBORNE" && firstContactState === null) {
        firstContactState = snapshot.state;
      }
      if (snapshot.state === "SLIPPING") {
        sawSlipping = true;
      }
      if (snapshot.state === "GROUNDED_CHARGE") {
        sawGrounded = true;
      }
    });
    expect(firstContactState).toBe("SLIPPING");
    expect(sawSlipping).toBe(true);
    expect(sawGrounded).toBe(false);
  } finally {
    sim.destroy();
  }
});

test("(d) tilted 25 degrees right launches toward +x", () => {
  const floor = closedRect(0, 600, 1280, 604);
  const sim = pogoModule.createPogoSim({
    polylines: [floor],
    rapier,
    spawn: { angle: pogoModule.degToRad(25), x: 300, y: 400 },
    terrain: { guards: false, oriented: false },
  });
  try {
    let launchVelX: number | null = null;
    let previousState = "";
    stepFrames(sim, 2, (snapshot) => {
      if (
        snapshot.state === "LAUNCH_COOLDOWN" &&
        previousState !== "LAUNCH_COOLDOWN"
      ) {
        launchVelX = snapshot.vel.x;
      }
      previousState = snapshot.state;
      if (launchVelX !== null) {
        return false;
      }
    });
    expect(launchVelX).not.toBeNull();
    expect(launchVelX ?? -1).toBeGreaterThan(0);
  } finally {
    sim.destroy();
  }
});

test("(e) high speed drop onto a 2px thin polyline does not tunnel", () => {
  const platform = closedRect(100, 500, 1200, 502);
  const sim = pogoModule.createPogoSim({
    polylines: [platform],
    rapier,
    spawn: { vx: 0, vy: 1300, x: 400, y: -100 },
    terrain: { guards: false, oriented: true },
  });
  try {
    let sawGrounded = false;
    let maxBodyY = Number.NEGATIVE_INFINITY;
    stepFrames(sim, 2, (snapshot) => {
      if (snapshot.state === "GROUNDED_CHARGE") {
        sawGrounded = true;
      }
      maxBodyY = Math.max(maxBodyY, snapshot.pos.y);
    });
    expect(sawGrounded).toBe(true);
    expect(maxBodyY).toBeLessThan(500);
  } finally {
    sim.destroy();
  }
});

test("(f) head-first landing topples then recovers to AIRBORNE within stunDuration + 1s", () => {
  const floor = closedRect(0, 600, 1280, 604);
  const sim = pogoModule.createPogoSim({
    config: { freeRotation: true },
    polylines: [floor],
    rapier,
    spawn: { angle: pogoModule.degToRad(150), x: 300, y: 400 },
    terrain: { guards: false, oriented: false },
  });
  try {
    let toppleIndex = -1;
    let airborneIndex = -1;
    let bouncedIndex = -1;
    stepFrames(sim, 5, (snapshot, index) => {
      if (snapshot.state === "TOPPLING" && toppleIndex < 0) {
        toppleIndex = index;
      } else if (toppleIndex >= 0 && airborneIndex < 0 && snapshot.state === "AIRBORNE") {
        airborneIndex = index;
      } else if (airborneIndex >= 0 && snapshot.state === "GROUNDED_CHARGE") {
        bouncedIndex = index;
        return false;
      }
    });
    expect(toppleIndex).toBeGreaterThanOrEqual(0);
    expect(airborneIndex).toBeGreaterThanOrEqual(0);
    const toppleSeconds = (airborneIndex - toppleIndex) / 120;
    expect(toppleSeconds).toBeLessThanOrEqual(0.45 + 1);
    expect(bouncedIndex).toBeGreaterThanOrEqual(airborneIndex);
    expect((bouncedIndex - airborneIndex) / 120).toBeLessThanOrEqual(1);
  } finally {
    sim.destroy();
  }
});

test("(g) buildTerrain destroy/rebuild leaves body and collider counts unchanged", () => {
  const floor = closedRect(0, 600, 1280, 604);
  const world = new rapier.World({ x: 0, y: 1100 });
  world.lengthUnit = 72;
  world.timestep = pogoModule.FIXED_DT;
  try {
    let handle = pogoModule.buildTerrain(world, rapier, [floor], {
      guards: true,
      oriented: true,
    });
    const baseBodies = world.bodies.len();
    const baseColliders = world.colliders.len();
    for (let rebuild = 0; rebuild < 3; rebuild += 1) {
      handle.destroy();
      handle = pogoModule.buildTerrain(world, rapier, [floor], {
        guards: true,
        oriented: true,
      });
      expect(world.bodies.len()).toBe(baseBodies);
      expect(world.colliders.len()).toBe(baseColliders);
    }
    handle.destroy();
    expect(world.bodies.len()).toBe(0);
  } finally {
    world.free();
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
