import http from "node:http";
import { execFileSync } from "node:child_process";
import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionPath = path.join(rootDir, "dist");
const artifactsDir = "/workspace/dompogo-artifacts";
const videoDir = path.join(artifactsDir, ".demo-video");
const gifPath = path.join(artifactsDir, "demo.gif");
const pngPath = path.join(artifactsDir, "demo.png");
const PLAY_MS = 6000;
const VIEWPORT = { width: 1280, height: 720 };
const DESKTOP_CHROME_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const MAX_GIF_BYTES = 8 * 1024 * 1024;
const SITE_URL = "https://github.com/";

const FALLBACK_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>dompogo demo fixture</title>
    <style>
      body { margin: 0; background: #0f172a; font-family: sans-serif; color: #e2e8f0; }
      .panel { position: absolute; background: #334155; border-radius: 4px; }
      #base { left: 320px; top: 480px; width: 640px; height: 48px; }
      #step-a { left: 980px; top: 300px; width: 220px; height: 44px; }
      #step-b { left: 80px; top: 220px; width: 220px; height: 44px; }
    </style>
  </head>
  <body>
    <div id="base" class="panel"></div>
    <div id="step-a" class="panel"></div>
    <div id="step-b" class="panel"></div>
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

async function waitForReady(page) {
  await page.waitForFunction(
    () => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return false;
      }
      const state = JSON.parse(raw);
      return state.wasm === "ready" && state.colliderRects.length > 0;
    },
    undefined,
    { polling: "raf", timeout: 15000 },
  );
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

async function playAndCapture(page) {
  await waitForReady(page);
  await page.evaluate(() => window.scrollTo(0, 1000));
  await page.waitForTimeout(400);
  await page.keyboard.press("KeyR");
  await page.waitForTimeout(150);
  let snapshotTaken = false;
  const startedAt = Date.now();
  let direction = "KeyD";
  let cycle = 0;
  while (Date.now() - startedAt < PLAY_MS) {
    direction = cycle % 2 === 0 ? "KeyD" : "KeyA";
    await page.keyboard.down("Space");
    await page.waitForTimeout(90);
    await page.keyboard.down(direction);
    await page.waitForTimeout(180);
    await page.keyboard.up("Space");
    await page.waitForTimeout(120);
    await page.keyboard.up(direction);
    await page.waitForTimeout(80);
    cycle += 1;
    if (!snapshotTaken && Date.now() - startedAt >= 2500) {
      snapshotTaken = true;
      await page.screenshot({ path: pngPath });
    }
  }
  await page.keyboard.up("Space").catch(() => {});
  await page.keyboard.up("KeyA").catch(() => {});
  await page.keyboard.up("KeyD").catch(() => {});
  if (!snapshotTaken) {
    await page.screenshot({ path: pngPath });
  }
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

function buildGif(videoPath, startSeconds, maxColors) {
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
    "7.2",
    "-filter_complex",
    filter,
    "-loop",
    "0",
    gifPath,
  ]);
}

await mkdir(artifactsDir, { recursive: true });
await rm(videoDir, { recursive: true, force: true });
await mkdir(videoDir, { recursive: true });
await rm(gifPath, { force: true });
await rm(pngPath, { force: true });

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
try {
  const page = await context.newPage();
  activePage = page;
  await page.setViewportSize(VIEWPORT);
  try {
    const response = await page.goto(SITE_URL, {
      timeout: 30000,
      waitUntil: "domcontentloaded",
    });
    if (!response || response.status() >= 400) {
      throw new Error(`HTTP ${response ? response.status() : "no response"}`);
    }
    await page.addInitScript(desktopMarkerInitScript);
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
    await waitForReady(page);
  } catch (error) {
    console.error(
      `live site failed (${error instanceof Error ? error.message : String(error)}), using local fixture`,
    );
    await page.close();
    fallback = await startFallbackServer();
    sourceUrl = fallback.url;
    const fixturePage = await context.newPage();
    activePage = fixturePage;
    await fixturePage.setViewportSize(VIEWPORT);
    await fixturePage.addInitScript(desktopMarkerInitScript);
    await fixturePage.goto(`${fallback.url}/`, { timeout: 15000 });
    await waitForReady(fixturePage);
  }
  await playAndCapture(activePage);
} finally {
  const video = activePage?.video() ?? null;
  await context.close();
  const videoPath = video ? await video.path() : null;
  if (!videoPath) {
    throw new Error("Playwright did not produce a video");
  }
  const durationSeconds = probeDurationSeconds(videoPath);
  const startSeconds = Math.max(
    0,
    durationSeconds - (PLAY_MS / 1000 + 1.2),
  );
  buildGif(videoPath, startSeconds, 160);
  let gifInfo = await stat(gifPath);
  if (gifInfo.size > MAX_GIF_BYTES) {
    buildGif(videoPath, startSeconds, 96);
    gifInfo = await stat(gifPath);
  }
  if (gifInfo.size > MAX_GIF_BYTES) {
    throw new Error(`demo.gif exceeds 8 MB: ${gifInfo.size} bytes`);
  }
  const pngInfo = await stat(pngPath);
  console.log(
    JSON.stringify(
      {
        fallback,
        gifBytes: gifInfo.size,
        gifPath,
        pngBytes: pngInfo.size,
        pngPath,
        sourceUrl,
        videoDurationSeconds: Math.round(durationSeconds * 100) / 100,
        videoPath,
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
