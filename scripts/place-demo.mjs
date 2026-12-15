import http from "node:http";
import { execFileSync } from "node:child_process";
import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionPath = path.join(rootDir, "dist");
const artifactsDir = "/workspace/dompogo-artifacts";
const videoDir = path.join(artifactsDir, ".place-demo-video");
const gifPath = path.join(artifactsDir, "place-demo.gif");
const framePaths = [
  path.join(artifactsDir, "place-frame-1.png"),
  path.join(artifactsDir, "place-frame-2.png"),
  path.join(artifactsDir, "place-frame-3.png"),
];
const VIEWPORT = { width: 1280, height: 720 };
const DESKTOP_CHROME_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const MAX_GIF_BYTES = 8 * 1024 * 1024;
const SITE_URL = "https://github.com/";

const FALLBACK_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>dompogo click-to-place demo</title>
    <style>
      body { margin: 0; background: #0f172a; font-family: system-ui, sans-serif; color: #e2e8f0; }
      .card {
        position: absolute;
        background: #1e293b;
        border: 2px solid #475569;
        border-radius: 8px;
        display: flex;
        align-items: center;
        justify-content: center;
        font-weight: 600;
        font-size: 16px;
      }
      #auto-platform { left: 440px; top: 380px; width: 400px; height: 52px; }
      #target-platform { left: 140px; top: 540px; width: 340px; height: 52px; background: #1e3a5f; border-color: #38bdf8; }
      #upper-platform { left: 840px; top: 210px; width: 300px; height: 48px; }
    </style>
  </head>
  <body>
    <div id="auto-platform" class="card">Initial Auto Spawn</div>
    <div id="target-platform" class="card">Click Target Platform</div>
    <div id="upper-platform" class="card">Upper Platform</div>
  </body>
</html>
`;

async function startFallbackServer() {
  for (let port = 9300; port <= 9399; port += 1) {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(FALLBACK_HTML);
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

function desktopMarkerInitScript() {
  const mark = () => {
    if (document.documentElement) {
      document.documentElement.dataset.dompogo = "1";
    }
  };
  mark();
  if (!document.documentElement) {
    const observer = new MutationObserver(() => {
      if (document.documentElement) {
        mark();
        observer.disconnect();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  }
}

async function waitForReady(page) {
  const handle = await page.waitForFunction(
    () => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return null;
      }
      const state = JSON.parse(raw);
      return state.wasm === "ready" &&
        state.grounded === true &&
        state.colliderRects.length > 0
        ? state
        : null;
    },
    undefined,
    { polling: "raf", timeout: 15000 },
  );
  return handle.jsonValue();
}

async function waitForPlacement(page, active) {
  const handle = await page.waitForFunction(
    (expected) => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return null;
      }
      const state = JSON.parse(raw);
      return state.placement === expected ? state : null;
    },
    active,
    { polling: "raf", timeout: 10000 },
  );
  return handle.jsonValue();
}

async function waitForLandedNear(page, expectedX, tolerance) {
  const handle = await page.waitForFunction(
    ({ x, tol }) => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return null;
      }
      const state = JSON.parse(raw);
      return state.placement === false &&
        state.spawnKind === "placed" &&
        state.grounded === true &&
        Math.abs(state.playerX - x) < tol
        ? state
        : null;
    },
    { tol: tolerance, x: expectedX },
    { polling: "raf", timeout: 10000 },
  );
  return handle.jsonValue();
}

function pickClickTarget(state) {
  const candidates = state.colliderRects.filter(
    (r) =>
      r.width >= 90 &&
      r.height >= 20 &&
      r.left >= 80 &&
      r.left + r.width <= VIEWPORT.width - 80 &&
      r.top >= 150 &&
      r.top + r.height <= VIEWPORT.height - 60 &&
      Math.hypot(
        r.left + r.width / 2 - state.playerX,
        r.top - 24 - state.playerY,
      ) >= 140,
  );
  if (candidates.length === 0) {
    return null;
  }
  candidates.sort((a, b) => b.top - a.top);
  const chosen = candidates[0];
  return {
    rect: chosen,
    x: Math.round(chosen.left + chosen.width / 2),
    y: Math.round(chosen.top + chosen.height / 2),
  };
}

function probeDurationSeconds(videoPath) {
  return Number.parseFloat(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        videoPath,
      ],
      { encoding: "utf8" },
    ).trim(),
  );
}

function buildGif(videoPath, startSeconds, durationSeconds, maxColors) {
  const filter = [
    `[0:v]fps=12,scale=800:-1:flags=lanczos,split [a][b];`,
    `[a]palettegen=max_colors=${maxColors}:stats_mode=diff [p];`,
    `[b][p]paletteuse=dither=bayer:bayer_scale=3`,
  ].join("");
  execFileSync("ffmpeg", [
    "-y",
    "-ss",
    startSeconds.toFixed(3),
    "-i",
    videoPath,
    "-t",
    durationSeconds.toFixed(3),
    "-filter_complex",
    filter,
    "-loop",
    "0",
    gifPath,
  ]);
}

function extractFrame(offsetSeconds, outPath) {
  execFileSync("ffmpeg", [
    "-y",
    "-ss",
    Math.max(0, offsetSeconds).toFixed(3),
    "-i",
    gifPath,
    "-frames:v",
    "1",
    "-update",
    "1",
    outPath,
  ]);
}

async function runDemo(page, initialState, pageCreatedAtMs) {
  const target = pickClickTarget(initialState);
  if (!target) {
    throw new Error("No suitable click target element found on page");
  }

  const sequenceStartMs = Date.now();
  await page.waitForTimeout(450);

  await page.keyboard.press("KeyP");
  await waitForPlacement(page, true);
  await page.mouse.move(target.x, target.y, { steps: 12 });
  await page.waitForTimeout(500);
  const placementAtMs = Date.now();
  await page.waitForTimeout(500);

  await page.mouse.click(target.x, target.y);
  const placedState = await waitForLandedNear(page, target.x, 35);
  const landedAtMs = Date.now();
  await page.waitForTimeout(700);

  const hopKey = target.x > VIEWPORT.width * 0.65 ? "KeyA" : "KeyD";
  for (let i = 0; i < 2; i += 1) {
    await page.keyboard.down("Space");
    await page.waitForTimeout(80);
    await page.keyboard.down(hopKey);
    await page.waitForTimeout(240);
    await page.keyboard.up("Space");
    await page.waitForTimeout(160);
    await page.keyboard.up(hopKey);
    await page.waitForTimeout(180);
  }

  await page.keyboard.press("KeyR");
  const respawnedState = await waitForLandedNear(
    page,
    placedState.spawn.x,
    25,
  );
  const respawnedAtMs = Date.now();
  await page.waitForTimeout(800);
  const sequenceEndMs = Date.now();

  return {
    landedAtMs,
    pageCreatedAtMs,
    placedState,
    placementAtMs,
    respawnedAtMs,
    respawnedState,
    sequenceEndMs,
    sequenceStartMs,
    target,
  };
}

await mkdir(artifactsDir, { recursive: true });
await rm(videoDir, { recursive: true, force: true });
await mkdir(videoDir, { recursive: true });
await rm(gifPath, { force: true });
for (const framePath of framePaths) {
  await rm(framePath, { force: true });
}

const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  recordVideo: { dir: videoDir, size: VIEWPORT },
  userAgent: DESKTOP_CHROME_UA,
  args: [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
  ],
});

let fallback = null;
let activePage = null;
let sourceUrl = SITE_URL;
let runResult = null;
let videoCloseStartedMs = 0;

try {
  const pageCreatedAtMs = Date.now();
  const page = await context.newPage();
  activePage = page;
  await page.setViewportSize(VIEWPORT);
  try {
    const response = await page.goto(SITE_URL, {
      timeout: 15000,
      waitUntil: "domcontentloaded",
    });
    if (!response || response.status() >= 400) {
      throw new Error(`HTTP ${response ? response.status() : "no response"}`);
    }
    await page.addInitScript(desktopMarkerInitScript);
    await page.reload({ waitUntil: "domcontentloaded", timeout: 15000 });
    const readyState = await waitForReady(page);
    if (!pickClickTarget(readyState)) {
      throw new Error("No distinct click target on live site");
    }
    runResult = await runDemo(page, readyState, pageCreatedAtMs);
  } catch (error) {
    console.error(
      `live site skipped (${error instanceof Error ? error.message : String(error)}), using local fixture`,
    );
    await page.close();
    fallback = await startFallbackServer();
    sourceUrl = fallback.url;
    const fixtureCreatedAtMs = Date.now();
    const fixturePage = await context.newPage();
    activePage = fixturePage;
    await fixturePage.setViewportSize(VIEWPORT);
    await fixturePage.addInitScript(desktopMarkerInitScript);
    await fixturePage.goto(`${fallback.url}/`, { timeout: 15000 });
    const readyState = await waitForReady(fixturePage);
    runResult = await runDemo(fixturePage, readyState, fixtureCreatedAtMs);
  }
} finally {
  const video = activePage?.video() ?? null;
  videoCloseStartedMs = Date.now();
  await context.close();
  const videoPath = video ? await video.path() : null;
  if (!videoPath || !runResult) {
    if (fallback) {
      await new Promise((resolve) => fallback.server.close(resolve));
    }
    throw new Error("Playwright did not produce a video");
  }

  const videoDurationSeconds = probeDurationSeconds(videoPath);
  const startSeconds = Math.max(
    0,
    (runResult.sequenceStartMs - runResult.pageCreatedAtMs) / 1000 - 0.15,
  );
  const clipSeconds = Math.min(
    videoDurationSeconds - startSeconds,
    (runResult.sequenceEndMs - runResult.sequenceStartMs) / 1000 + 0.3,
  );

  buildGif(videoPath, startSeconds, clipSeconds, 160);
  let gifInfo = await stat(gifPath);
  if (gifInfo.size > MAX_GIF_BYTES) {
    buildGif(videoPath, startSeconds, clipSeconds, 96);
    gifInfo = await stat(gifPath);
  }
  if (gifInfo.size > MAX_GIF_BYTES) {
    throw new Error(`place-demo.gif exceeds 8 MB: ${gifInfo.size} bytes`);
  }

  const gifOriginMs = runResult.pageCreatedAtMs + startSeconds * 1000;
  const frameOffsets = [
    (runResult.placementAtMs - gifOriginMs) / 1000,
    (runResult.landedAtMs - gifOriginMs) / 1000,
    (runResult.respawnedAtMs - gifOriginMs) / 1000,
  ];
  frameOffsets.forEach((offset, index) => {
    extractFrame(offset, framePaths[index]);
  });

  const frameSizes = await Promise.all(
    framePaths.map(async (p) => ({ path: p, bytes: (await stat(p)).size })),
  );

  console.log(
    JSON.stringify(
      {
        clipSeconds: Math.round(clipSeconds * 100) / 100,
        frameOffsets: frameOffsets.map((o) => Math.round(o * 100) / 100),
        frameSizes,
        gifBytes: gifInfo.size,
        gifPath,
        placedSpawn: runResult.placedState.spawn,
        respawnedPlayer: {
          x: runResult.respawnedState.playerX,
          y: runResult.respawnedState.playerY,
        },
        sourceUrl,
        startSeconds: Math.round(startSeconds * 100) / 100,
        target: runResult.target,
        videoDurationSeconds: Math.round(videoDurationSeconds * 100) / 100,
      },
      null,
      2,
    ),
  );

  if (fallback) {
    await new Promise((resolve) => fallback.server.close(resolve));
  }
  await rm(videoDir, { recursive: true, force: true });
}
