import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionPath = path.join(rootDir, "dist");
const probeExtensionPath = path.join(
  rootDir,
  "tests/fixtures/main-world-probe",
);
const artifactsDir = "/workspace/dompogo-artifacts";
const dataPath = path.join(rootDir, "docs/data/csp-live.json");
const SAMPLE_DURATION_MS = 3000;
const SAMPLE_INTERVAL_MS = 100;
const DESKTOP_CHROME_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

const SITES = [
  { name: "github", url: "https://github.com/nyatinte" },
  { name: "x", url: "https://x.com/" },
  { name: "stripe", url: "https://stripe.com/" },
];

function splitDirectives(csp) {
  if (!csp) {
    return [];
  }
  return csp
    .split(",")
    .flatMap((policy) => policy.split(";"))
    .map((directive) => directive.trim())
    .filter((directive) => directive.length > 0);
}

function scriptSrcDirectives(header, metaValues) {
  const combined = [header, ...metaValues].filter(Boolean).join(",");
  return splitDirectives(combined).filter((directive) =>
    /^script-src(\s|$)/i.test(directive),
  );
}

function directiveHasToken(directives, token) {
  const wanted = token.toLowerCase();
  return directives.some((directive) =>
    directive
      .split(/\s+/)
      .slice(1)
      .some((part) => part.toLowerCase() === wanted),
  );
}

async function sampleDompogo(page, durationMs) {
  const timeline = [];
  const start = Date.now();
  for (;;) {
    const elapsedMs = Date.now() - start;
    const state = await page
      .evaluate(() => {
        const host = document.getElementById("dompogo-overlay");
        const raw = host?.getAttribute("data-dompogo-state");
        return raw ? JSON.parse(raw) : null;
      })
      .catch(() => null);
    if (state) {
      timeline.push({
        elapsedMs,
        wasm: state.wasm,
        colliders: state.colliders,
        grounded: state.grounded,
        playerX: state.playerX,
        playerY: state.playerY,
        topLayer: state.topLayer,
      });
    }
    if (elapsedMs >= durationMs) {
      break;
    }
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        Math.min(SAMPLE_INTERVAL_MS, Math.max(1, durationMs - elapsedMs)),
      ),
    );
  }
  const final = timeline.length > 0 ? timeline[timeline.length - 1] : null;
  return {
    observed: timeline.length > 0,
    sampleCount: timeline.length,
    wasmObserved: [...new Set(timeline.map((sample) => sample.wasm))],
    groundedObserved: timeline.some((sample) => sample.grounded === true),
    finalState: final
      ? {
          elapsedMs: final.elapsedMs,
          wasm: final.wasm,
          colliders: final.colliders,
          grounded: final.grounded,
          playerX: final.playerX,
          playerY: final.playerY,
          topLayer: final.topLayer,
        }
      : null,
    timeline,
  };
}

async function measureSite(context, site) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = [];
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

  let response = null;
  try {
    response = await page.goto(site.url, {
      timeout: 45000,
      waitUntil: "domcontentloaded",
    });
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  const status = response ? response.status() : null;
  const finalUrl = page.url();
  const headerCsp = response
    ? response.headers()["content-security-policy"] ?? null
    : null;
  const metaCsp = await page
    .evaluate(() =>
      Array.from(document.querySelectorAll("meta[http-equiv]"))
        .filter(
          (element) =>
            element.getAttribute("http-equiv")?.toLowerCase() ===
            "content-security-policy",
        )
        .map((element) => element.getAttribute("content") ?? ""),
    )
    .catch(() => []);
  const scriptSrc = scriptSrcDirectives(headerCsp, metaCsp);

  let dompogoAppeared = false;
  try {
    await page.waitForFunction(
      () =>
        document
          .getElementById("dompogo-overlay")
          ?.hasAttribute("data-dompogo-state") === true,
      undefined,
      { polling: 250, timeout: 15000 },
    );
    dompogoAppeared = true;
  } catch {
    dompogoAppeared = false;
  }

  const dompogo = await sampleDompogo(page, SAMPLE_DURATION_MS);
  const probe = await page
    .evaluate(() => {
      const read = (attribute) => {
        const raw = document.documentElement.getAttribute(attribute);
        return raw ? JSON.parse(raw) : null;
      };
      return {
        mainWorld: read("data-dompogo-main-world-probe"),
        isolatedWorld: read("data-dompogo-isolated-world-probe"),
      };
    })
    .catch(() => ({ mainWorld: null, isolatedWorld: null }));

  const screenshotPath = path.join(artifactsDir, `csp-${site.name}.png`);
  let screenshotSaved = false;
  try {
    await page.screenshot({ path: screenshotPath });
    screenshotSaved = true;
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  await page.close();

  return {
    name: site.name,
    url: site.url,
    finalUrl,
    status,
    csp: {
      header: headerCsp,
      meta: metaCsp,
      scriptSrc,
      hasWasmUnsafeEval: directiveHasToken(
        scriptSrc,
        "'wasm-unsafe-eval'",
      ),
      hasUnsafeEval: directiveHasToken(scriptSrc, "'unsafe-eval'"),
    },
    dompogo: {
      overlayAppeared: dompogoAppeared,
      ...dompogo,
    },
    probes: probe,
    screenshot: screenshotSaved ? screenshotPath : null,
    errors,
  };
}

await mkdir(artifactsDir, { recursive: true });
await mkdir(path.dirname(dataPath), { recursive: true });

const extensions = [extensionPath, probeExtensionPath].join(",");
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  userAgent: DESKTOP_CHROME_UA,
  args: [
    `--disable-extensions-except=${extensions}`,
    `--load-extension=${extensions}`,
  ],
});

let chromiumVersion = null;
const results = [];
try {
  const probePage = await context.newPage();
  const cdp = await context.newCDPSession(probePage);
  const version = await cdp.send("Browser.getVersion");
  chromiumVersion = {
    product: version.product,
    revision: version.revision,
    browserUserAgent: version.userAgent,
    contextUserAgent: DESKTOP_CHROME_UA,
  };
  await cdp.detach();
  await probePage.close();

  for (const site of SITES) {
    results.push(await measureSite(context, site));
  }
} finally {
  await context.close();
}

const output = {
  generatedAt: new Date().toISOString(),
  command: "node scripts/measure-csp.mjs",
  chromium: chromiumVersion,
  sampleDurationMs: SAMPLE_DURATION_MS,
  sampleIntervalMs: SAMPLE_INTERVAL_MS,
  sites: results,
};

await writeFile(dataPath, `${JSON.stringify(output, null, 2)}\n`);
console.log(JSON.stringify(output, null, 2));
