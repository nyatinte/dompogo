import http from "node:http";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionPath = path.join(rootDir, "dist");
const probeExtensionBase = path.join(rootDir, "bench/probe-extension");
const dataPath = path.join(rootDir, "docs/data/worker-bench.json");
const DESKTOP_CHROME_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

const STRICT_CSP = "default-src 'self'; script-src 'self'; style-src 'self'";
const DEFAULT_EXTENSION_CSP =
  "script-src 'self'; object-src 'self';";
const WASM_EXTENSION_CSP =
  "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';";
const FIXTURE_CSS =
  "#platform{position:absolute;left:200px;top:420px;width:640px;height:48px;background:#334155}";
const PLAIN_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>worker feasibility plain</title>
    <link rel="stylesheet" href="/fixture.css" />
  </head>
  <body>
    <div id="platform"></div>
  </body>
</html>
`;

async function startFixtureServer() {
  for (let port = 9300; port <= 9399; port += 1) {
    const server = http.createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname === "/fixture.css") {
        res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
        res.end(FIXTURE_CSS);
        return;
      }
      const headers = { "content-type": "text/html; charset=utf-8" };
      if (pathname === "/strict") {
        headers["content-security-policy"] = STRICT_CSP;
      }
      res.writeHead(200, headers);
      res.end(PLAIN_HTML);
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

async function prepareProbeExtension(variant, tempRoot) {
  const targetDir = path.join(tempRoot, `probe-${variant}`);
  await cp(probeExtensionBase, targetDir, { recursive: true });
  if (variant === "wasm-unsafe-eval") {
    const manifestPath = path.join(targetDir, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    manifest.content_security_policy = {
      extension_pages: WASM_EXTENSION_CSP,
    };
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  return targetDir;
}

async function readProbe(page) {
  await page.waitForFunction(
    () => {
      const raw = document.documentElement.getAttribute("data-worker-probe");
      if (!raw) {
        return false;
      }
      return JSON.parse(raw).done === true;
    },
    undefined,
    { timeout: 15000 },
  );
  const raw = await page.locator("html").getAttribute("data-worker-probe");
  return JSON.parse(raw);
}

async function readCanvasProbe(page, waitForDompogo) {
  if (waitForDompogo) {
    await page
      .waitForFunction(
        () => {
          const raw = document
            .getElementById("dompogo-overlay")
            ?.getAttribute("data-dompogo-state");
          return raw ? JSON.parse(raw).wasm === "ready" : false;
        },
        undefined,
        { timeout: 10000, polling: "raf" },
      )
      .catch(() => {});
  }
  return page.evaluate(() => {
    const describe = (fn) => {
      try {
        return { ok: true, value: fn() };
      } catch (error) {
        return {
          ok: false,
          name: error && error.name ? error.name : "Error",
          message: error && error.message ? error.message : String(error),
        };
      }
    };
    const overlayCanvas =
      document.querySelector("#dompogo-overlay canvas") ?? null;
    const overlayHasContext = overlayCanvas
      ? overlayCanvas.getContext("2d") !== null
      : null;
    return {
      overlayCanvasPresent: overlayCanvas !== null,
      overlayHasContext,
      overlayTransfer: overlayCanvas
        ? describe(() => {
            const offscreen = overlayCanvas.transferControlToOffscreen();
            return { width: offscreen.width, height: offscreen.height };
          })
        : null,
      freshCanvasTransfer: describe(() => {
        const canvas = document.createElement("canvas");
        const offscreen = canvas.transferControlToOffscreen();
        const ctx = offscreen.getContext("2d");
        ctx.fillRect(0, 0, 1, 1);
        return {
          width: offscreen.width,
          height: offscreen.height,
          type: Object.prototype.toString.call(offscreen),
        };
      }),
    };
  });
}

async function runTarget(target, probeExtensionPath) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    userAgent: DESKTOP_CHROME_UA,
    args: [
      `--disable-extensions-except=${extensionPath},${probeExtensionPath}`,
      `--load-extension=${extensionPath},${probeExtensionPath}`,
    ],
  });
  try {
    const page = await context.newPage();
    const consoleMessages = [];
    const cdp = await context.newCDPSession(page);
    await cdp.send("Log.enable");
    cdp.on("Log.entryAdded", (event) => {
      consoleMessages.push({
        source: event.entry.source,
        level: event.entry.level,
        text: event.entry.text,
        url: event.entry.url ?? null,
      });
    });
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.addInitScript(() => {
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
    });

    let navigationError = null;
    let status = null;
    let cspHeader = null;
    try {
      const response = await page.goto(target.url, {
        timeout: 30000,
        waitUntil: "domcontentloaded",
      });
      status = response ? response.status() : null;
      cspHeader = response
        ? (response.headers()["content-security-policy"] ?? null)
        : null;
    } catch (error) {
      navigationError = {
        name: error && error.name ? error.name : "Error",
        message: error && error.message ? error.message : String(error),
      };
    }
    if (navigationError) {
      return { url: target.url, navigationError };
    }
    const probe = await readProbe(page);
    const canvas = await readCanvasProbe(page, target.waitForDompogo);
    const result = {
      url: target.url,
      finalUrl: page.url(),
      httpStatus: status,
      cspHeader,
      probe,
      canvas,
      console: consoleMessages.filter(
        (entry) =>
          /worker|Content Security Policy|blob/i.test(entry.text) ||
          entry.level === "error",
      ),
    };
    await cdp.detach();
    return result;
  } finally {
    await context.close();
  }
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

const started = await startFixtureServer();
const tempRoot = await mkdtemp(path.join(os.tmpdir(), "dompogo-worker-bench-"));
const feasibility = {};
try {
  const probeDirs = {
    default: await prepareProbeExtension("default", tempRoot),
    "wasm-unsafe-eval": await prepareProbeExtension("wasm-unsafe-eval", tempRoot),
  };
  const chromiumInfo = await readChromiumVersion();
  const targets = [
    {
      key: "local-no-csp",
      url: `${started.url}/plain?dompogo=1`,
      waitForDompogo: true,
    },
    {
      key: "local-strict-csp",
      url: `${started.url}/strict?dompogo=1`,
      waitForDompogo: true,
    },
    {
      key: "github",
      url: "https://github.com/nyatinte",
      waitForDompogo: true,
    },
  ];
  for (const target of targets) {
    feasibility[target.key] = {
      defaultCsp: await runTarget(target, probeDirs.default),
      wasmUnsafeEvalCsp: await runTarget(
        target,
        probeDirs["wasm-unsafe-eval"],
      ),
    };
  }
  const existing = await readFile(dataPath, "utf8")
    .then((raw) => JSON.parse(raw))
    .catch(() => ({}));
  const output = {
    ...existing,
    generatedAt: new Date().toISOString(),
    chromium: chromiumInfo,
    feasibility: {
      extensionPagesCsp: {
        default: DEFAULT_EXTENSION_CSP,
        wasmUnsafeEval: WASM_EXTENSION_CSP,
      },
      targets: feasibility,
    },
  };
  await mkdir(path.dirname(dataPath), { recursive: true });
  await writeFile(dataPath, `${JSON.stringify(output, null, 2)}\n`);
  console.log(JSON.stringify(feasibility, null, 2));
} finally {
  await rm(tempRoot, { recursive: true, force: true });
  await new Promise((resolve) => started.server.close(resolve));
}
