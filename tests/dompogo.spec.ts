import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test, type BrowserContext } from "@playwright/test";

type DompogoState = {
  wasm: "ready" | "error";
  grounded: boolean;
  playerX: number;
  playerY: number;
  colliders: number;
  topLayer: boolean;
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extensionPath = path.resolve(__dirname, "../dist");

const FIXTURE_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>dompogo fixture</title>
  </head>
  <body style="margin: 0; padding: 0; min-height: 100vh;">
    <div
      id="platform"
      style="position: absolute; left: 160px; top: 420px; width: 640px; height: 48px; background: #334155;"
    ></div>
  </body>
</html>
`;

async function startFixtureServer(): Promise<{
  server: http.Server;
  url: string;
}> {
  for (let port = 9300; port <= 9399; port += 1) {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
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

let server: http.Server | null = null;
let baseUrl = "";
let context: BrowserContext | null = null;

test.beforeAll(async () => {
  const started = await startFixtureServer();
  server = started.server;
  baseUrl = started.url;
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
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
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`${baseUrl}/?dompogo=1`);

  const boxRect = await page.locator("#platform").evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, left: r.left, right: r.right, height: r.height };
  });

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
  expect(state.wasm).toBe("ready");
  expect(state.grounded).toBe(true);
  expect(state.colliders).toBeGreaterThanOrEqual(1);
  expect(state.topLayer).toBe(true);
  expect(state.playerX).toBeGreaterThanOrEqual(boxRect.left);
  expect(state.playerX).toBeLessThanOrEqual(boxRect.right);
  expect(state.playerY).toBeLessThan(boxRect.top);
  expect(state.playerY).toBeGreaterThan(boxRect.top - 90);
});
