import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test, type BrowserContext } from "@playwright/test";
import {
  BODY_TO_TIP_PX,
  MAX_COMPRESSION_PX,
  TIP_RADIUS,
} from "../src/pogo/constants";

type Rect = {
  angleRad?: number;
  left: number;
  top: number;
  width: number;
  height: number;
};

type DompogoState = {
  wasm: "ready" | "error";
  grounded: boolean;
  playerX: number;
  playerY: number;
  colliderRects: Array<Rect>;
  colliders: number;
  scrollY: number;
  topLayer: boolean;
  placement: boolean;
  spawn: { x: number; y: number };
  spawnKind: "auto" | "placed";
};

type StateSample = DompogoState & { t: number };

type ProbeResult = {
  ok: boolean;
  name?: string;
  message?: string;
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extensionPath = path.resolve(__dirname, "../dist");
const probeExtensionPath = path.resolve(
  __dirname,
  "fixtures/main-world-probe",
);
const STRICT_CSP = "default-src 'self'; script-src 'self'; style-src 'self'";

const FIXTURE_CSS = `body { margin: 0; padding: 0; min-height: 100vh; }
#platform { position: absolute; left: 160px; top: 420px; width: 640px; height: 48px; background: #334155; }`;

const FIXTURE_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>dompogo fixture</title>
    <link rel="stylesheet" href="/fixture.css" />
  </head>
  <body>
    <div id="platform"></div>
  </body>
</html>
`;

const RED_FIXTURE_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>dompogo red fixture</title>
    <style>
      body { margin: 0; padding: 0; min-height: 100vh; }
      #platform { position: absolute; left: 160px; top: 420px; width: 640px; height: 48px; background: rgb(255, 0, 0); }
    </style>
  </head>
  <body>
    <div id="platform"></div>
  </body>
</html>
`;

const SPA_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>dompogo spa fixture</title>
    <style>
      body { margin: 0; padding: 0; }
      .platform { position: absolute; background: #334155; }
    </style>
  </head>
  <body>
    <main id="main">
      <div id="old-platform" class="platform" style="left:160px;top:420px;width:640px;height:48px"></div>
    </main>
    <script>
      window.navigate = () => {
        history.pushState({ page: "next" }, "", "/spa/next");
        document.getElementById("main").innerHTML =
          '<div id="new-platform" class="platform" style="left:300px;top:240px;width:400px;height:48px"></div>';
      };
    </script>
  </body>
</html>
`;

const SCROLL_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>dompogo infinite scroll fixture</title>
    <style>
      body { margin: 0; padding: 100px 0 0; }
      .scroll-block { width: 640px; height: 160px; margin: 0 0 12px 192px; background: #334155; }
      .scroll-block.tall { height: 900px; }
    </style>
  </head>
  <body>
    <div id="blocks">
      <div id="block-0" class="scroll-block tall"></div>
    </div>
    <script>
      let nextBlockIndex = 1;
      let appended = false;
      function appendBlocks() {
        for (let i = 0; i < 4; i += 1) {
          const block = document.createElement("div");
          block.id = "block-" + nextBlockIndex;
          block.className = "scroll-block";
          nextBlockIndex += 1;
          document.getElementById("blocks").appendChild(block);
        }
      }
      window.addEventListener("scroll", () => {
        const nearBottom =
          window.innerHeight + window.scrollY >=
          document.documentElement.scrollHeight - 150;
        if (nearBottom && !appended) {
          appended = true;
          appendBlocks();
        }
      });
    </script>
  </body>
</html>
`;

const PLACE_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>dompogo place fixture</title>
    <style>
      body { margin: 0; padding: 0; height: 2000px; }
      .platform { position: absolute; background: #334155; }
      #auto-platform { left: 312px; top: 360px; width: 400px; height: 48px; }
      #target-platform { left: 60px; top: 540px; width: 320px; height: 48px; }
      #target-link {
        position: absolute;
        left: 700px;
        top: 240px;
        display: block;
        width: 180px;
        height: 44px;
        background: #1d4ed8;
        color: #ffffff;
        line-height: 44px;
        text-align: center;
        text-decoration: none;
      }
    </style>
  </head>
  <body>
    <div id="auto-platform" class="platform"></div>
    <div id="target-platform" class="platform"></div>
    <a id="target-link" href="/clicked">Go</a>
    <script>
      window.__docClicks = 0;
      window.__linkClicks = 0;
      window.__windowPointerUps = 0;
      document.addEventListener("click", () => {
        window.__docClicks += 1;
      });
      window.addEventListener("pointerup", () => {
        window.__windowPointerUps += 1;
      });
      document.getElementById("target-link").addEventListener("click", () => {
        window.__linkClicks += 1;
      });
    </script>
  </body>
</html>
`;

const ROTATED_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>dompogo rotated fixture</title>
    <style>
      body { margin: 0; padding: 0; min-height: 100vh; }
      #rotated-platform { position: absolute; left: 400px; top: 320px; width: 360px; height: 48px; background: #334155; transform: rotate(20deg); }
    </style>
  </head>
  <body>
    <div id="rotated-platform"></div>
  </body>
</html>
`;

const CLICKED_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>clicked</title></head>
  <body>clicked</body>
</html>
`;

async function startFixtureServer(): Promise<{
  server: http.Server;
  url: string;
}> {
  for (let port = 9300; port <= 9399; port += 1) {
    const server = http.createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname === "/fixture.css") {
        res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
        res.end(FIXTURE_CSS);
        return;
      }
      const headers: Record<string, string> = {
        "content-type": "text/html; charset=utf-8",
      };
      if (pathname === "/strict") {
        headers["content-security-policy"] = STRICT_CSP;
      }
      res.writeHead(200, headers);
      if (pathname === "/spa" || pathname.startsWith("/spa/")) {
        res.end(SPA_HTML);
        return;
      }
      if (pathname === "/scroll") {
        res.end(SCROLL_HTML);
        return;
      }
      if (pathname === "/place") {
        res.end(PLACE_HTML);
        return;
      }
      if (pathname === "/clicked") {
        res.end(CLICKED_HTML);
        return;
      }
      if (pathname === "/red") {
        res.end(RED_FIXTURE_HTML);
        return;
      }
      if (pathname === "/rotated") {
        res.end(ROTATED_HTML);
        return;
      }
      res.end(FIXTURE_HTML);
    });
    const bound = await new Promise<boolean>((resolve) => {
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

async function platformRect(
  page: Awaited<ReturnType<BrowserContext["newPage"]>>,
): Promise<{ top: number; left: number; right: number; height: number }> {
  return page.locator("#platform").evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, left: r.left, right: r.right, height: r.height };
  });
}

async function elementRect(
  page: Awaited<ReturnType<BrowserContext["newPage"]>>,
  selector: string,
): Promise<Rect> {
  return page.locator(selector).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { height: r.height, left: r.left, top: r.top, width: r.width };
  });
}

function rectMatches(a: Rect, b: Rect): boolean {
  return (
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

async function readDompogoState(
  page: Awaited<ReturnType<BrowserContext["newPage"]>>,
): Promise<DompogoState> {
  const raw = await page
    .locator("#dompogo-overlay")
    .getAttribute("data-dompogo-state");
  expect(raw).not.toBeNull();
  return JSON.parse(raw!) as DompogoState;
}

function expectGroundedOnPlatform(
  state: DompogoState,
  boxRect: { top: number; left: number; right: number },
): void {
  const restBodyY = boxRect.top - TIP_RADIUS - BODY_TO_TIP_PX;
  expect(state.wasm).toBe("ready");
  expect(state.grounded).toBe(true);
  expect(state.colliders).toBeGreaterThanOrEqual(1);
  expect(state.topLayer).toBe(true);
  expect(state.playerX).toBeGreaterThanOrEqual(boxRect.left);
  expect(state.playerX).toBeLessThanOrEqual(boxRect.right);
  expect(state.playerY).toBeGreaterThanOrEqual(restBodyY - 2);
  expect(state.playerY).toBeLessThanOrEqual(restBodyY + MAX_COMPRESSION_PX + 2);
}

async function readProbe(
  page: Awaited<ReturnType<BrowserContext["newPage"]>>,
  attribute: string,
): Promise<ProbeResult> {
  const raw = await page.locator("html").getAttribute(attribute);
  expect(raw, `${attribute} must be written`).not.toBeNull();
  return JSON.parse(raw!) as ProbeResult;
}

async function waitForProbes(
  page: Awaited<ReturnType<BrowserContext["newPage"]>>,
): Promise<void> {
  await page.waitForFunction(
    () =>
      document.documentElement.hasAttribute(
        "data-dompogo-main-world-probe",
      ) &&
      document.documentElement.hasAttribute(
        "data-dompogo-isolated-world-probe",
      ),
    undefined,
    { timeout: 5000 },
  );
}

let server: http.Server | null = null;
let baseUrl = "";
let context: BrowserContext | null = null;

test.beforeAll(async () => {
  const started = await startFixtureServer();
  server = started.server;
  baseUrl = started.url;
  const extensions = [extensionPath, probeExtensionPath].join(",");
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${extensions}`,
      `--load-extension=${extensions}`,
    ],
  });
});

test.afterAll(async () => {
  await context?.close();
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
});

test("lands on visible box element with rapier wasm ready", async () => {
  const page = await context!.newPage();
  await page.addInitScript(() => {
    const globalWindow = window as unknown as {
      __dompogoSamples?: Array<Record<string, unknown>>;
    };
    const samples: Array<Record<string, unknown>> = [];
    globalWindow.__dompogoSamples = samples;
    let lastRaw: string | null = null;
    const started = performance.now();
    const poll = (): void => {
      const raw =
        document
          .getElementById("dompogo-overlay")
          ?.getAttribute("data-dompogo-state") ?? null;
      if (raw !== null && raw !== lastRaw) {
        lastRaw = raw;
        samples.push({
          ...(JSON.parse(raw) as Record<string, unknown>),
          t: Math.round(performance.now() - started),
        });
      }
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`${baseUrl}/?dompogo=1`);
  const boxRect = await platformRect(page);

  await page.waitForFunction(
    () => {
      const samples =
        (
          window as unknown as {
            __dompogoSamples?: Array<Record<string, unknown>>;
          }
        ).__dompogoSamples ?? [];
      return samples.some(
        (sample) => sample.wasm === "ready" && sample.grounded === true,
      );
    },
    undefined,
    { timeout: 5000, polling: "raf" },
  );

  const samples = await page.evaluate(
    () =>
      (
        window as unknown as {
          __dompogoSamples?: Array<Record<string, unknown>>;
        }
      ).__dompogoSamples ?? [],
  );
  const typedSamples = samples as Array<StateSample>;
  const groundedIndex = typedSamples.findIndex(
    (sample) => sample.wasm === "ready" && sample.grounded,
  );
  const airborne = typedSamples
    .slice(0, groundedIndex)
    .find((sample) => sample.wasm === "ready" && !sample.grounded);
  expect(airborne, "player must be observed airborne before landing").toBeDefined();
  expect(
    airborne!.playerY + BODY_TO_TIP_PX + TIP_RADIUS,
  ).toBeLessThan(boxRect.top);

  const grounded = typedSamples[groundedIndex];
  expectGroundedOnPlatform(grounded, boxRect);
});

test("opaque rgb(255, 0, 0) box without text is terrain", async () => {
  const page = await context!.newPage();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`${baseUrl}/red?dompogo=1`);
  const boxRect = await platformRect(page);

  const handle = await page.waitForFunction(
    () => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as DompogoState;
      return parsed.wasm === "ready" && parsed.grounded ? parsed : null;
    },
    undefined,
    { timeout: 5000, polling: "raf" },
  );

  const state = (await handle.jsonValue()) as DompogoState;
  expectGroundedOnPlatform(state, boxRect);
});

test("OBB mode keeps rotated element angle and Digit1 switches to AABB", async () => {
  const page = await context!.newPage();
  await page.goto(`${baseUrl}/rotated?dompogo=1`);
  const obbState = await waitForDompogoState(
    page,
    (s) =>
      s.wasm === "ready" &&
      s.colliderRects.some(
        (rect) =>
          rect.angleRad !== undefined &&
          Math.abs(rect.angleRad - (Math.PI * 20) / 180) < 0.02,
      ),
  );
  expect(obbState.colliders).toBeGreaterThanOrEqual(1);

  await page.keyboard.press("Digit1");
  const aabbState = await waitForDompogoState(
    page,
    (s) =>
      s.wasm === "ready" &&
      s.colliderRects.length > 0 &&
      s.colliderRects.every((rect) => rect.angleRad === undefined),
  );
  expect(aabbState.colliders).toBeGreaterThanOrEqual(1);
  await page.close();
});

test("contour mode scans the rendered page once and hops on it with view switching", async () => {
  const page = await context!.newPage();
  await page.goto(`${baseUrl}/?dompogo=contour`);
  const readContour = () =>
    page.evaluate(() =>
      JSON.parse(
        document
          .getElementById("dompogo-contour")
          ?.getAttribute("data-dompogo-contour") ?? "null",
      ),
    );
  await page.waitForFunction(
    () => {
      const raw = document
        .getElementById("dompogo-contour")
        ?.getAttribute("data-dompogo-contour");
      if (!raw) {
        return false;
      }
      const state = JSON.parse(raw);
      return state.scans === 1 && state.contours > 0 && state.grounded;
    },
    undefined,
    { timeout: 10_000 },
  );
  const platform = await platformRect(page);
  await page.waitForTimeout(1500);
  const state = await readContour();
  expect(state.scans).toBe(1);
  expect(state.tipY).toBeLessThan(platform.top + 6);
  expect(state.view).toBe("overlay");
  await page.keyboard.press("KeyV");
  expect((await readContour()).view).toBe("pogo");
  await page.keyboard.press("KeyV");
  expect((await readContour()).view).toBe("site");

  await page.keyboard.press("KeyP");
  expect((await readContour()).placing).toBe(true);
  const clickX = platform.left + 480;
  await page.mouse.click(clickX, platform.top - 120);
  await page.waitForTimeout(1500);
  const placed = await readContour();
  expect(placed.placing).toBe(false);
  expect(placed.placedX).toBe(clickX);
  expect(Math.abs(placed.x - clickX)).toBeLessThan(30);
  expect(placed.tipY).toBeLessThan(platform.top + 6);
  await page.close();
});

test("wasm initializes on a strict-CSP page", async () => {
  const page = await context!.newPage();
  await page.setViewportSize({ width: 1024, height: 768 });
  const response = await page.goto(`${baseUrl}/strict?dompogo=1`);
  expect(response?.headers()["content-security-policy"]).toBe(STRICT_CSP);
  const boxRect = await platformRect(page);

  const handle = await page.waitForFunction(
    () => {
      const host = document.getElementById("dompogo-overlay");
      const raw = host?.getAttribute("data-dompogo-state");
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as DompogoState;
      if (parsed.wasm === "error") {
        return parsed;
      }
      if (parsed.wasm === "ready" && parsed.grounded) {
        return parsed;
      }
      return null;
    },
    undefined,
    { timeout: 5000, polling: "raf" },
  );

  const state = (await handle.jsonValue()) as DompogoState;
  expectGroundedOnPlatform(state, boxRect);
});

test("main-world wasm fails on strict CSP while isolated-world wasm succeeds", async () => {
  const page = await context!.newPage();
  await page.goto(`${baseUrl}/strict`);
  await waitForProbes(page);

  const mainResult = await readProbe(page, "data-dompogo-main-world-probe");
  const isolatedResult = await readProbe(
    page,
    "data-dompogo-isolated-world-probe",
  );

  expect(isolatedResult.ok).toBe(true);
  expect(mainResult.ok).toBe(false);
  expect(mainResult.name).toBe("CompileError");
  expect(mainResult.message).toMatch(/Content Security Policy|unsafe-eval/);
});

test("main-world wasm succeeds on a page without CSP", async () => {
  const page = await context!.newPage();
  await page.goto(`${baseUrl}/plain`);
  await waitForProbes(page);

  const mainResult = await readProbe(page, "data-dompogo-main-world-probe");
  const isolatedResult = await readProbe(
    page,
    "data-dompogo-isolated-world-probe",
  );

  expect(isolatedResult.ok).toBe(true);
  expect(mainResult.ok).toBe(true);
});

test("terrain colliders and player follow history.pushState layout replacement", async () => {
  const page = await context!.newPage();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`${baseUrl}/spa?dompogo=1`);
  const oldRect = await elementRect(page, "#old-platform");

  await page.waitForFunction(
    (oldRect) => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return false;
      }
      const state = JSON.parse(raw) as DompogoState;
      return (
        state.wasm === "ready" &&
        state.grounded === true &&
        state.colliderRects.some(
          (rect) =>
            Math.abs(rect.left - oldRect.left) < 0.5 &&
            Math.abs(rect.top - oldRect.top) < 0.5 &&
            Math.abs(rect.width - oldRect.width) < 0.5 &&
            Math.abs(rect.height - oldRect.height) < 0.5,
        )
      );
    },
    oldRect,
    { timeout: 5000, polling: "raf" },
  );

  await page.evaluate(() =>
    (window as unknown as { navigate(): void }).navigate(),
  );
  expect(new URL(page.url()).pathname).toBe("/spa/next");
  const newRect = await elementRect(page, "#new-platform");
  const restBodyY = newRect.top - TIP_RADIUS - BODY_TO_TIP_PX;

  await page.waitForFunction(
    ({ oldRect, newRect, restBodyY, maxCompressionPx }) => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return false;
      }
      const state = JSON.parse(raw) as DompogoState;
      const matches = (rect: Rect, target: Rect): boolean =>
        Math.abs(rect.left - target.left) < 0.5 &&
        Math.abs(rect.top - target.top) < 0.5 &&
        Math.abs(rect.width - target.width) < 0.5 &&
        Math.abs(rect.height - target.height) < 0.5;
      const hasOld = state.colliderRects.some((rect) =>
        matches(rect, oldRect),
      );
      const newMatches = state.colliderRects.filter((rect) =>
        matches(rect, newRect),
      );
      const onNewPlatform =
        state.playerX >= newRect.left &&
        state.playerX <= newRect.left + newRect.width &&
        state.playerY >= restBodyY - 2 &&
        state.playerY <= restBodyY + maxCompressionPx + 2;
      return (
        state.wasm === "ready" &&
        !hasOld &&
        newMatches.length === 1 &&
        state.grounded === true &&
        onNewPlatform
      );
    },
    { maxCompressionPx: MAX_COMPRESSION_PX, newRect, oldRect, restBodyY },
    { timeout: 8000, polling: "raf" },
  );
});

test("terrain colliders and player follow infinite scroll appends", async () => {
  const page = await context!.newPage();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.addInitScript(() => {
    const samples: Array<Record<string, unknown>> = [];
    (
      window as unknown as {
        __terrainSamples?: Array<Record<string, unknown>>;
      }
    ).__terrainSamples = samples;
    const poll = (): void => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (raw) {
        const state = JSON.parse(raw) as {
          grounded: boolean;
          playerY: number;
          colliders: number;
          colliderRects: Array<Rect>;
          scrollY: number;
        };
        samples.push({
          colliderRects: state.colliderRects,
          colliders: state.colliders,
          grounded: state.grounded,
          playerY: state.playerY,
          scrollY: state.scrollY,
        });
      }
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  });
  await page.goto(`${baseUrl}/scroll?dompogo=1`);
  const tallRect = await elementRect(page, "#block-0");

  await page.waitForFunction(
    (tallRect) => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return false;
      }
      const state = JSON.parse(raw) as DompogoState;
      return (
        state.wasm === "ready" &&
        state.grounded === true &&
        state.colliderRects.some(
          (rect) =>
            Math.abs(rect.left - tallRect.left) < 0.5 &&
            Math.abs(rect.top - tallRect.top) < 0.5 &&
            Math.abs(rect.width - tallRect.width) < 0.5 &&
            Math.abs(rect.height - tallRect.height) < 0.5,
        )
      );
    },
    tallRect,
    { timeout: 5000, polling: "raf" },
  );
  const initialState = await readDompogoState(page);
  const initialDocY = initialState.playerY + initialState.scrollY;

  await page.evaluate(() => window.scrollTo(0, 220));
  await page.waitForSelector("#block-1", { state: "attached", timeout: 5000 });
  const pendingBlockRect = await elementRect(page, "#block-1");
  expect(pendingBlockRect.top).toBeGreaterThanOrEqual(768);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  const stateAt220 = await readDompogoState(page);
  expect(await page.evaluate(() => window.scrollY)).toBe(220);
  expect(
    stateAt220.colliderRects.some((rect) =>
      rectMatches(rect, pendingBlockRect),
    ),
  ).toBe(false);

  await page.evaluate(() => window.scrollTo(0, 450));
  await page.waitForFunction(
    ({ initialDocY }) => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return false;
      }
      const state = JSON.parse(raw) as DompogoState;
      const block1 = document.getElementById("block-1")?.getBoundingClientRect();
      if (!block1) {
        return false;
      }
      return (
        Math.abs(window.scrollY - 450) < 1 &&
        state.colliderRects.some(
          (rect) =>
            Math.abs(rect.left - block1.left) < 0.5 &&
            Math.abs(rect.top - block1.top) < 0.5 &&
            Math.abs(rect.width - block1.width) < 0.5 &&
            Math.abs(rect.height - block1.height) < 0.5,
        ) &&
        Math.abs(state.playerY + window.scrollY - initialDocY) < 180
      );
    },
    { initialDocY },
    { timeout: 5000, polling: "raf" },
  );

  await page.evaluate(() => window.scrollTo(0, 600));
  await page.waitForFunction(
    ({ initialDocY }) => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return false;
      }
      const state = JSON.parse(raw) as DompogoState;
      const block1 = document.getElementById("block-1")?.getBoundingClientRect();
      const block2 = document.getElementById("block-2")?.getBoundingClientRect();
      if (!block1 || !block2) {
        return false;
      }
      const matches = (rect: Rect, target: DOMRect | undefined): boolean =>
        target !== undefined &&
        Math.abs(rect.left - target.left) < 0.5 &&
        Math.abs(rect.top - target.top) < 0.5 &&
        Math.abs(rect.width - target.width) < 0.5 &&
        Math.abs(rect.height - target.height) < 0.5;
      return (
        Math.abs(window.scrollY - 600) < 1 &&
        state.colliderRects.some((rect) => matches(rect, block1)) &&
        state.colliderRects.some((rect) => matches(rect, block2)) &&
        Math.abs(state.playerY + window.scrollY - initialDocY) < 180
      );
    },
    { initialDocY },
    { timeout: 5000, polling: "raf" },
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );

  const samples = (await page.evaluate(
    () =>
      (
        window as unknown as {
          __terrainSamples?: Array<{
            playerY: number;
            scrollY: number;
          }>;
        }
      ).__terrainSamples ?? [],
  )) as Array<{ playerY: number; scrollY: number }>;
  const scrollTransitions = samples.filter(
    (sample, index) =>
      index > 0 && sample.scrollY !== samples[index - 1].scrollY,
  );
  expect(scrollTransitions.length).toBeGreaterThanOrEqual(3);
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1];
    const current = samples[index];
    if (current.scrollY === previous.scrollY) {
      continue;
    }
    const docYBefore = previous.playerY + previous.scrollY;
    const docYAfter = current.playerY + current.scrollY;
    expect(Math.abs(docYAfter - docYBefore)).toBeLessThan(25);
  }
  for (const sample of samples) {
    const docY = sample.playerY + sample.scrollY;
    expect(Math.abs(docY - initialDocY)).toBeLessThan(180);
  }
});

async function waitForDompogoState<TArg = undefined>(
  page: Awaited<ReturnType<BrowserContext["newPage"]>>,
  predicate: (state: DompogoState, arg: TArg) => boolean,
  arg?: TArg,
  timeout = 5000,
): Promise<DompogoState> {
  const handle = await page.waitForFunction(
    ({ source, arg: fnArg }) => {
      const raw = document
        .getElementById("dompogo-overlay")
        ?.getAttribute("data-dompogo-state");
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as DompogoState;
      const fn = new Function("return " + source)() as (
        s: DompogoState,
        a: unknown,
      ) => boolean;
      return fn(parsed, fnArg) ? parsed : null;
    },
    { arg, source: predicate.toString() },
    { polling: "raf", timeout },
  );
  return (await handle.jsonValue()) as DompogoState;
}

test("click-to-place lands player on clicked element", async () => {
  const page = await context!.newPage();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`${baseUrl}/place?dompogo=1`);

  const autoRect = await elementRect(page, "#auto-platform");
  const targetRect = await elementRect(page, "#target-platform");

  const initialState = await waitForDompogoState(
    page,
    (s) => s.wasm === "ready" && s.grounded === true,
  );
  expect(initialState.spawnKind).toBe("auto");
  expectGroundedOnPlatform(initialState, {
    left: autoRect.left,
    right: autoRect.left + autoRect.width,
    top: autoRect.top,
  });

  await page.keyboard.press("KeyP");
  await waitForDompogoState(page, (s) => s.placement === true);

  const clickX = targetRect.left + 80;
  const clickY = targetRect.top + targetRect.height / 2;
  await page.mouse.click(clickX, clickY);

  const placedState = await waitForDompogoState(
    page,
    (s, rect) =>
      s.placement === false &&
      s.spawnKind === "placed" &&
      s.grounded === true &&
      s.playerX >= rect.left &&
      s.playerX <= rect.left + rect.width &&
      s.playerY > rect.top - 80,
    targetRect,
  );
  expectGroundedOnPlatform(placedState, {
    left: targetRect.left,
    right: targetRect.left + targetRect.width,
    top: targetRect.top,
  });
  expect(Math.abs(placedState.playerX - clickX)).toBeLessThan(20);
  expect(Math.abs(placedState.spawn.y - (targetRect.top - 24))).toBeLessThan(
    0.5,
  );
});

test("placement click does not reach page and Esc cancels placement", async () => {
  const page = await context!.newPage();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`${baseUrl}/place?dompogo=1`);
  await waitForDompogoState(
    page,
    (s) => s.wasm === "ready" && s.grounded === true,
  );

  const linkRect = await elementRect(page, "#target-link");
  const platformRect = await elementRect(page, "#target-platform");
  const linkClickX = linkRect.left + linkRect.width / 2;
  const linkClickY = linkRect.top + linkRect.height / 2;

  await page.keyboard.press("KeyP");
  await waitForDompogoState(page, (s) => s.placement === true);

  await page.mouse.click(linkClickX, linkClickY);
  const afterPlace = await waitForDompogoState(
    page,
    (s) => s.placement === false && s.spawnKind === "placed",
  );
  expect(new URL(page.url()).pathname).toBe("/place");
  expect(
    await page.evaluate(() => {
      const w = window as unknown as {
        __docClicks: number;
        __linkClicks: number;
        __windowPointerUps: number;
      };
      return {
        doc: w.__docClicks,
        link: w.__linkClicks,
        pointerup: w.__windowPointerUps,
      };
    }),
  ).toEqual({ doc: 0, link: 0, pointerup: 0 });

  await page.mouse.click(
    platformRect.left + 40,
    platformRect.top + platformRect.height / 2,
  );
  expect(
    await page.evaluate(() => {
      const w = window as unknown as {
        __docClicks: number;
        __windowPointerUps: number;
      };
      return { doc: w.__docClicks, pointerup: w.__windowPointerUps };
    }),
  ).toEqual({ doc: 1, pointerup: 1 });

  await page.keyboard.press("KeyP");
  await waitForDompogoState(page, (s) => s.placement === true);
  await page.keyboard.press("Escape");
  const afterEsc = await waitForDompogoState(
    page,
    (s) => s.placement === false,
  );
  expect(afterEsc.spawn).toEqual(afterPlace.spawn);

  await Promise.all([
    page.waitForURL("**/clicked"),
    page.mouse.click(linkClickX, linkClickY),
  ]);
  expect(new URL(page.url()).pathname).toBe("/clicked");
});

test("Enter on focused control during placement does not place at origin", async () => {
  const page = await context!.newPage();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`${baseUrl}/place?dompogo=1`);
  const initialState = await waitForDompogoState(
    page,
    (s) => s.wasm === "ready" && s.grounded === true,
  );

  await page.focus("#target-link");
  await page.keyboard.press("KeyP");
  await waitForDompogoState(page, (s) => s.placement === true);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);

  const state = await readDompogoState(page);
  expect(state.placement).toBe(true);
  expect(state.spawn).toEqual(initialState.spawn);
  expect(new URL(page.url()).pathname).toBe("/place");
});

test("respawn returns to clicked spawn and scroll keeps spawn anchored", async () => {
  const page = await context!.newPage();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`${baseUrl}/place?dompogo=1`);
  await waitForDompogoState(
    page,
    (s) => s.wasm === "ready" && s.grounded === true,
  );

  const targetRect = await elementRect(page, "#target-platform");
  const clickX = targetRect.left + 90;
  const clickY = targetRect.top + targetRect.height / 2;

  await page.keyboard.press("KeyP");
  await waitForDompogoState(page, (s) => s.placement === true);
  await page.mouse.click(clickX, clickY);

  const placedState = await waitForDompogoState(
    page,
    (s, rect) =>
      s.placement === false &&
      s.spawnKind === "placed" &&
      s.grounded === true &&
      s.playerX >= rect.left &&
      s.playerX <= rect.left + rect.width &&
      s.playerY > rect.top - 80,
    targetRect,
  );

  await page.keyboard.down("Space");
  await page.keyboard.down("KeyD");
  await page.waitForTimeout(450);
  await page.keyboard.up("Space");
  await page.keyboard.up("KeyD");

  const movedState = await readDompogoState(page);
  expect(
    Math.hypot(
      movedState.playerX - placedState.spawn.x,
      movedState.playerY - placedState.playerY,
    ),
  ).toBeGreaterThan(20);

  await page.keyboard.press("KeyR");
  const respawnedState = await waitForDompogoState(
    page,
    (s, spawnX) => s.grounded === true && Math.abs(s.playerX - spawnX) < 15,
    placedState.spawn.x,
  );
  expect(Math.abs(respawnedState.playerX - placedState.spawn.x)).toBeLessThan(
    15,
  );
  expectGroundedOnPlatform(respawnedState, {
    left: targetRect.left,
    right: targetRect.left + targetRect.width,
    top: targetRect.top,
  });

  const scrollDelta = 160;
  await page.evaluate((dy) => window.scrollTo(0, dy), scrollDelta);
  const scrolledState = await waitForDompogoState(
    page,
    (s, expected) =>
      s.scrollY === expected.scrollDelta &&
      Math.abs(s.spawn.y - expected.spawnY) < 2,
    { scrollDelta, spawnY: placedState.spawn.y - scrollDelta },
  );
  const scrolledRect = await elementRect(page, "#target-platform");
  expect(scrolledState.spawnKind).toBe("placed");
  expect(
    Math.abs(scrolledState.spawn.y - (placedState.spawn.y - scrollDelta)),
  ).toBeLessThan(1);
  expect(
    Math.abs(scrolledState.spawn.y - (scrolledRect.top - 24)),
  ).toBeLessThan(1);
});
