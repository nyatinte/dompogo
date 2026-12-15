import http from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionPath = path.join(rootDir, "dist");
const dataPath = path.join(rootDir, "docs/data/terrain-follow.json");
const CHANGE_COUNT = 30;
const FRAME_SAMPLE_COUNT = 30;
const VIEWPORT = { width: 1024, height: 768 };

const FIXTURE_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>dompogo terrain latency fixture</title>
    <style>
      body { margin: 0; padding: 0; }
      #platform { position: absolute; left: 200px; top: 420px; width: 640px; height: 48px; background: #334155; }
    </style>
  </head>
  <body>
    <div id="platform"></div>
  </body>
</html>
`;

async function startFixtureServer() {
  for (let port = 9300; port <= 9399; port += 1) {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(FIXTURE_HTML);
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

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle];
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
    values.length;
  const p95Index = Math.min(
    sorted.length - 1,
    Math.ceil(sorted.length * 0.95) - 1,
  );
  return {
    count: values.length,
    minMs: round(sorted[0]),
    medianMs: round(median),
    meanMs: round(mean),
    p95Ms: round(sorted[p95Index]),
    maxMs: round(sorted[sorted.length - 1]),
    stdevMs: round(Math.sqrt(variance)),
  };
}

function round(value) {
  return Math.round(value * 100) / 100;
}

const started = await startFixtureServer();
let chromiumVersion = null;
let result = null;
const extensions = extensionPath;
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  args: [
    `--disable-extensions-except=${extensions}`,
    `--load-extension=${extensions}`,
  ],
});
try {
  const page = await context.newPage();
  await page.setViewportSize(VIEWPORT);
  const cdp = await context.newCDPSession(page);
  const version = await cdp.send("Browser.getVersion");
  chromiumVersion = {
    product: version.product,
    revision: version.revision,
    browserUserAgent: version.userAgent,
  };
  await cdp.detach();
  await page.goto(`${started.url}/?dompogo=1`, {
    timeout: 15000,
    waitUntil: "domcontentloaded",
  });
  await page.waitForFunction(
    () => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return false;
      }
      const state = JSON.parse(raw);
      return (
        state.wasm === "ready" &&
        state.colliderRects.some(
          (rect) =>
            Math.abs(rect.left - 200) < 0.5 &&
            Math.abs(rect.top - 420) < 0.5 &&
            Math.abs(rect.width - 640) < 0.5 &&
            Math.abs(rect.height - 48) < 0.5,
        )
      );
    },
    undefined,
    { polling: "raf", timeout: 10000 },
  );
  result = await page.evaluate(
    async ({ changeCount, frameSampleCount }) => {
      const host = document.getElementById("dompogo-overlay");
      const platform = document.getElementById("platform");
      const waitRaf = () =>
        new Promise((resolve) => requestAnimationFrame(() => resolve()));
      const readState = () => JSON.parse(host.getAttribute("data-dompogo-state"));
      const rectMatches = (rect, expected) =>
        Math.abs(rect.left - expected.left) < 0.5 &&
        Math.abs(rect.top - expected.top) < 0.5 &&
        Math.abs(rect.width - expected.width) < 0.5 &&
        Math.abs(rect.height - expected.height) < 0.5;

      const frameTimes = [];
      for (let i = 0; i <= frameSampleCount; i += 1) {
        frameTimes.push(performance.now());
        await waitRaf();
      }
      const frameDeltas = frameTimes
        .slice(1)
        .map((time, index) => time - frameTimes[index]);

      const latencies = [];
      let pending = null;
      const observer = new MutationObserver(() => {
        if (!pending) {
          return;
        }
        const state = readState();
        if (state.colliderRects.some((rect) => rectMatches(rect, pending.expected))) {
          const latencyMs = performance.now() - pending.startedAt;
          latencies.push(latencyMs);
          const resolve = pending.resolve;
          pending = null;
          resolve(latencyMs);
        }
      });
      observer.observe(host, {
        attributeFilter: ["data-dompogo-state"],
        attributes: true,
      });

      for (let index = 0; index < changeCount; index += 1) {
        const left = 200 + (index + 1) * 2;
        const expected = { left, top: 420, width: 640, height: 48 };
        const done = new Promise((resolve) => {
          pending = { expected, startedAt: 0, resolve };
        });
        platform.style.left = `${left}px`;
        pending.startedAt = performance.now();
        await done;
      }
      observer.disconnect();
      return { frameDeltas, latencies };
    },
    { changeCount: CHANGE_COUNT, frameSampleCount: FRAME_SAMPLE_COUNT },
  );
} finally {
  await context.close();
  await new Promise((resolve) => started.server.close(resolve));
}

const output = {
  generatedAt: new Date().toISOString(),
  command: "node scripts/measure-terrain.mjs",
  chromium: chromiumVersion,
  viewport: VIEWPORT,
  fixture: {
    description:
      "local page with one absolutely positioned platform; each change sets style.left to the next 2px offset, detected through #dompogo-overlay[data-dompogo-state].colliderRects",
    changeCount: CHANGE_COUNT,
  },
  frameIntervalMs: summarize(result.frameDeltas),
  latencyMs: summarize(result.latencies),
  latenciesMs: result.latencies.map(round),
};

await mkdir(path.dirname(dataPath), { recursive: true });
await writeFile(dataPath, `${JSON.stringify(output, null, 2)}\n`);
console.log(JSON.stringify(output, null, 2));
