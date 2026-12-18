const PROBE_ATTR = "data-worker-probe";
let latestResults = null;
let attrObserver = null;
function publish(results) {
  latestResults = results;
  const tryWrite = () => {
    if (!latestResults || !document.documentElement) {
      return false;
    }
    document.documentElement.setAttribute(
      PROBE_ATTR,
      JSON.stringify(latestResults),
    );
    latestResults = null;
    return true;
  };
  if (tryWrite()) {
    return;
  }
  if (!attrObserver) {
    attrObserver = new MutationObserver(() => {
      if (tryWrite()) {
        attrObserver.disconnect();
        attrObserver = null;
      }
    });
    attrObserver.observe(document, { childList: true, subtree: true });
  }
}
const violations = [];
const recordViolation = (event) => {
  const entry = {
    blockedURI: event.blockedURI,
    effectiveDirective: event.effectiveDirective,
    violatedDirective: event.violatedDirective,
    originalPolicy: event.originalPolicy,
    disposition: event.disposition,
    statusMessage: event.statusMessage,
    sourceFile: event.sourceFile,
    lineNumber: event.lineNumber,
    columnNumber: event.columnNumber,
    sample: event.sample,
  };
  const key = JSON.stringify(entry);
  if (!violations.some((existing) => JSON.stringify(existing) === key)) {
    violations.push(entry);
  }
};
window.addEventListener("securitypolicyviolation", recordViolation, true);
document.addEventListener("securitypolicyviolation", recordViolation, true);

function errorInfo(error) {
  return {
    ok: false,
    name: error && error.name ? error.name : "Error",
    message: error && error.message ? error.message : String(error),
  };
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timeout after ${ms}ms: ${label}`)),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function workerPing(url, label) {
  return withTimeout(
    new Promise((resolve, reject) => {
      const worker = new Worker(url);
      let settled = false;
      const finish = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        worker.terminate();
        resolve(result);
      };
      worker.onmessage = (event) => {
        finish({ ok: true, label, reply: event.data });
      };
      worker.onerror = (event) => {
        finish({
          ok: false,
          label,
          name: event.error?.name ?? "ErrorEvent",
          message:
            event.message ||
            event.error?.message ||
            "worker onerror with empty message",
          filename: event.filename ?? null,
          lineno: event.lineno ?? null,
          colno: event.colno ?? null,
        });
      };
      worker.postMessage("ping");
    }),
    3000,
    label,
  ).catch((error) => ({ ...errorInfo(error), label }));
}

async function probeExtensionWorker() {
  const scriptUrl = chrome.runtime.getURL("worker-probe.js");
  return workerPing(scriptUrl, "extension-url-worker");
}

async function probeBlobWorker() {
  const source = `const wasmBytes = new Uint8Array([0x00,0x61,0x73,0x6d,0x01,0x00,0x00,0x00]); self.onmessage = async () => { try { await WebAssembly.instantiate(wasmBytes); self.postMessage({ reply: "pong", wasm: "ok" }); } catch (error) { self.postMessage({ reply: "pong", wasm: "error", name: error && error.name ? error.name : "Error", message: error && error.message ? error.message : String(error) }); } };`;
  const blob = new Blob([source], { type: "text/javascript" });
  const url = URL.createObjectURL(blob);
  try {
    return await workerPing(url, "blob-worker");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function probeIframeWorker() {
  return withTimeout(
    new Promise((resolve) => {
      const frame = document.createElement("iframe");
      frame.style.display = "none";
      frame.src = chrome.runtime.getURL("frame.html");
      let settled = false;
      const finish = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        window.removeEventListener("message", onMessage);
        frame.remove();
        resolve(result);
      };
      const onMessage = (event) => {
        if (
          event.source === frame.contentWindow &&
          event.data &&
          event.data.type === "probe-iframe-worker"
        ) {
          finish(event.data.result);
        }
      };
      window.addEventListener("message", onMessage);
      frame.onload = () => {
        frame.contentWindow?.postMessage({ type: "probe" }, "*");
      };
      (document.body ?? document.documentElement).appendChild(frame);
    }),
    4000,
    "iframe-worker",
  ).catch((error) => ({ ...errorInfo(error), label: "iframe-worker" }));
}

async function probeCanvasTransferToWorker() {
  const label = "offscreen-canvas-to-iframe-worker";
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 16;
  document.documentElement.appendChild(canvas);
  let offscreen;
  try {
    offscreen = canvas.transferControlToOffscreen();
  } catch (error) {
    canvas.remove();
    return { ...errorInfo(error), label };
  }
  const frame = document.createElement("iframe");
  frame.style.display = "none";
  frame.src = chrome.runtime.getURL("frame.html");
  try {
    const port = await withTimeout(
      new Promise((resolve, reject) => {
        const onMessage = (event) => {
          if (
            event.source === frame.contentWindow &&
            event.data &&
            event.data.type === "canvas-port" &&
            event.ports[0]
          ) {
            window.removeEventListener("message", onMessage);
            resolve(event.ports[0]);
          }
        };
        window.addEventListener("message", onMessage);
        frame.onload = () => {
          frame.contentWindow?.postMessage(
            { type: "canvas-port-request" },
            "*",
          );
        };
        (document.body ?? document.documentElement).appendChild(frame);
        setTimeout(() => reject(new Error("timeout waiting for canvas port")), 3000);
      }),
      4000,
      label,
    );
    const reply = await withTimeout(
      new Promise((resolve) => {
        port.onmessage = (event) => resolve(event.data);
        port.postMessage({ canvas: offscreen }, [offscreen]);
      }),
      3000,
      label,
    );
    return { ok: true, label, reply };
  } catch (error) {
    return { ...errorInfo(error), label };
  } finally {
    frame.remove();
    canvas.remove();
  }
}

async function probeOffscreenWorker() {
  let lastError = null;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const result = await withTimeout(
        chrome.runtime.sendMessage({ type: "probe-offscreen" }),
        1000,
        "offscreen-worker",
      );
      if (result) {
        return result;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return {
    ...errorInfo(lastError ?? new Error("offscreen worker probe failed")),
    label: "offscreen-worker",
  };
}

async function main() {
  const results = {
    cspViolations: violations,
    done: false,
  };
  publish(results);
  for (const [key, fn] of [
    ["extensionUrlWorker", probeExtensionWorker],
    ["blobWorker", probeBlobWorker],
    ["iframeWorker", probeIframeWorker],
    ["canvasTransferToWorker", probeCanvasTransferToWorker],
    ["offscreenWorker", probeOffscreenWorker],
  ]) {
    try {
      results[key] = await fn();
    } catch (error) {
      results[key] = { ...errorInfo(error), label: key, thrown: true };
    }
    results.cspViolations = violations;
    publish(results);
  }
  results.done = true;
  publish(results);
}

main().catch((error) => {
  publish({
    fatal: { ...errorInfo(error), stack: error?.stack ?? null },
    done: true,
  });
});
