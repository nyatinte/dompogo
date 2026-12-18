import http from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionPath = path.join(rootDir, "dist");
const benchExtensionPath = path.join(rootDir, "bench/bench-extension");
const dataPath = path.join(rootDir, "docs/data/worker-bench.json");
const rawPath = "/workspace/dompogo-artifacts/worker-bench-raw.json";
const VIEWPORT = { width: 1024, height: 768 };
const COLLIDER_COUNTS = [50, 300, 1000];
const MODES = ["current", "worker"];

function fixtureHtml(colliders) {
  const columns = Math.ceil(Math.sqrt(colliders * 1.5));
  const rows = Math.ceil(colliders / columns);
  const cell = 18;
  const blockSize = 14;
  const leftMargin = 120;
  const topMargin = 140;
  const blocks = [];
  for (let index = 0; index < colliders; index += 1) {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const left = leftMargin + col * cell;
    const top = topMargin + row * cell;
    blocks.push(
      `<div class="block" style="left:${left}px;top:${top}px"></div>`,
    );
  }
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>dompogo worker bench ${colliders} blocks</title>
    <style>
      html, body { margin: 0; padding: 0; overflow: hidden; }
      .block { position: absolute; width: ${blockSize}px; height: ${blockSize}px; background: #334155; }
    </style>
  </head>
  <body>
    ${blocks.join("\n    ")}
  </body>
</html>
<!-- ${columns}x${rows} grid -->
`;
}

async function startFixtureServer() {
  for (let port = 9300; port <= 9399; port += 1) {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const colliders = Number(url.searchParams.get("colliders") ?? "50");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(fixtureHtml(Number.isFinite(colliders) ? colliders : 50));
    });
    const bound = await new Promise((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => resolve(true));
    });
    if (bound) {
      return { server, url: `http://127.0.0.1:${port}` };
    }
    server.close();
  }
  throw new Error("No free port in 9300-9399");
}

async function readChromiumVersion() {
  const browser = await chromium.launch({ channel: "chromium", headless: true });
  try {
    const session = await browser.newBrowserCDPSession();
    const version = await session.send("Browser.getVersion");
    await session.detach();
    return {
      product: version.product,
      revision: version.revision,
      browserUserAgent: version.userAgent,
    };
  } finally {
    await browser.close();
  }
}

async function runOne(baseUrl, colliders, mode) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${extensionPath},${benchExtensionPath}`,
      `--load-extension=${extensionPath},${benchExtensionPath}`,
    ],
  });
  try {
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") {
        consoleErrors.push(message.text());
      }
    });
    await page.setViewportSize(VIEWPORT);
    const url = `${baseUrl}/?bench=1&colliders=${colliders}&mode=${mode}`;
    const startedAt = Date.now();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(
      () => {
        const raw = document.documentElement.getAttribute("data-bench-result");
        if (!raw) {
          return false;
        }
        return JSON.parse(raw).done === true;
      },
      undefined,
      { timeout: 180000, polling: 100 },
    );
    const raw = await page
      .locator("html")
      .getAttribute("data-bench-result");
    const result = JSON.parse(raw);
    if (result.error) {
      throw new Error(
        `${mode}-${colliders} failed: ${result.error.name}: ${result.error.message}\n${result.error.stack}`,
      );
    }
    return {
      url,
      wallMs: Date.now() - startedAt,
      consoleErrors,
      ...result,
    };
  } finally {
    await context.close();
  }
}

const started = await startFixtureServer();
const chromiumInfo = await readChromiumVersion();
const runs = {};
try {
  for (const colliders of COLLIDER_COUNTS) {
    for (const mode of MODES) {
      const key = `${mode}-${colliders}`;
      console.error(`run ${key}`);
      runs[key] = await runOne(started.url, colliders, mode);
      const summary = runs[key].phases;
      console.error(
        `  done wall=${runs[key].wallMs}ms ` +
          JSON.stringify(
            Object.fromEntries(
              Object.entries(summary).map(([phase, stats]) => [
                phase,
                [stats.medianMs, stats.p95Ms],
              ]),
            ),
          ),
      );
    }
  }
} finally {
  await new Promise((resolve) => started.server.close(resolve));
}

const existing = await readFile(dataPath, "utf8")
  .then((raw) => JSON.parse(raw))
  .catch(() => ({}));
const benchmark = {
  command: "node bench/build.mjs && node bench/bench.mjs",
  viewport: VIEWPORT,
  warmupFrames: 60,
  measuredFrames: 600,
  fixture:
    "local page with N absolutely positioned 14x14 blocks in an 18px grid; each frame blocks[0].style.left toggles by 1px so terrain changes every frame; current mode calls collectTerrain + sim.setTerrain(all rects) + sim.step + overlay.render each frame; worker mode collects terrain, diffs rects, posts diffs+input to an extension-origin iframe-hosted worker running Rapier + OffscreenCanvas draw, and receives player state",
  runs,
};
const rawOutput = {
  ...existing,
  generatedAt: new Date().toISOString(),
  chromium: chromiumInfo,
  benchmark,
};
const summaryRuns = Object.fromEntries(
  Object.entries(runs).map(([key, run]) => {
    const { samples, sampleKeys, ...summary } = run;
    return [key, summary];
  }),
);
const summaryOutput = {
  ...rawOutput,
  benchmark: { ...benchmark, runs: summaryRuns },
};
await mkdir(path.dirname(rawPath), { recursive: true });
await writeFile(rawPath, `${JSON.stringify(rawOutput, null, 2)}\n`);
await mkdir(path.dirname(dataPath), { recursive: true });
await writeFile(dataPath, `${JSON.stringify(summaryOutput, null, 2)}\n`);
console.log(
  JSON.stringify(
    Object.fromEntries(
      Object.entries(runs).map(([key, run]) => [
        key,
        {
          fixtureBlocks: run.fixtureBlocks,
          collectedColliders: run.collectedColliders,
          simulatedColliders: run.simulatedColliders,
          wallMs: run.wallMs,
          phases: run.phases,
          consoleErrors: run.consoleErrors,
        },
      ]),
    ),
    null,
    2,
  ),
);
