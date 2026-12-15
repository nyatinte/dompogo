import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test, type BrowserContext } from "@playwright/test";
import {
  BODY_TO_TIP_PX,
  MAX_COMPRESSION_PX,
  TIP_RADIUS,
} from "../src/pogo/constants";

type DompogoState = {
  wasm: "ready" | "error";
  grounded: boolean;
  playerX: number;
  playerY: number;
  colliders: number;
  topLayer: boolean;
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
