import { createOverlay } from "../src/overlay";
import {
  BODY_TO_TIP_PX,
  MAX_COMPRESSION_PX,
  TIP_RADIUS,
} from "../src/pogo/constants";
import { createPogoSimulation } from "../src/pogo/simulate";
import { collectTerrain, pickSpawnPoint } from "../src/terrain";

const WARMUP_FRAMES = 60;
const MEASURE_FRAMES = 600;
const RESULT_ATTR = "data-bench-result";

const params = new URLSearchParams(window.location.search);
if (params.get("bench") === "1") {
  void runBench();
}

function round(value) {
  return Math.round(value * 1000) / 1000;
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

function publish(result) {
  const text = JSON.stringify(result);
  const tryWrite = () => {
    if (!document.documentElement) {
      return false;
    }
    document.documentElement.setAttribute(RESULT_ATTR, text);
    return true;
  };
  if (tryWrite()) {
    return;
  }
  const observer = new MutationObserver(() => {
    if (tryWrite()) {
      observer.disconnect();
    }
  });
  observer.observe(document, { childList: true, subtree: true });
}

function makeFixture() {
  const blocks = Array.from(document.querySelectorAll(".block"));
  const allRects = blocks.map((el) => {
    const rect = el.getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    };
  });
  return { allRects, blocks };
}

function moveFirstBlock(blocks, allRects, baseLeft, frameNo) {
  const left = baseLeft + (frameNo % 2 === 0 ? 0 : 1);
  blocks[0].style.left = `${left}px`;
  allRects[0] = { ...allRects[0], left };
}

async function runCurrent() {
  const { allRects, blocks } = makeFixture();
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const overlay = createOverlay({ debugState: true });
  const initialCollected = collectTerrain(overlay.host).rects.length;
  const spawn = pickSpawnPoint(allRects, viewport.width, viewport.height);
  const simulation = await createPogoSimulation({
    spawn,
    stageBounds: {
      minX: 0,
      minY: 0,
      maxX: viewport.width,
      maxY: viewport.height,
    },
    terrain: allRects,
  });
  const input = { jump: false, left: false, right: false };
  const baseLeft = allRects[0].left;
  const samples = [];
  let frameNo = 0;
  let lastTimestamp = 0;

  await new Promise((resolve) => {
    function frame(timestamp) {
      const dtMs = lastTimestamp === 0 ? 0 : timestamp - lastTimestamp;
      lastTimestamp = timestamp;
      const currentFrame = frameNo;
      frameNo += 1;
      moveFirstBlock(blocks, allRects, baseLeft, currentFrame);

      const t0 = performance.now();
      const collected = collectTerrain(overlay.host);
      const t1 = performance.now();
      simulation.setTerrain(allRects);
      const t2 = performance.now();
      const snapshot = simulation.step(dtMs, input);
      const t3 = performance.now();
      overlay.render(snapshot, allRects, "ready");
      const t4 = performance.now();

      if (currentFrame >= WARMUP_FRAMES) {
        samples.push({
          terrainCollectMs: round(t1 - t0),
          terrainApplyMs: round(t2 - t1),
          terrainSyncMs: round(t2 - t0),
          physicsMs: round(t3 - t2),
          drawMs: round(t4 - t3),
          frameWorkMs: round(t4 - t0),
          frameIntervalMs: round(dtMs),
          colliders: snapshot.colliders,
          collectedColliders: collected.rects.length,
        });
        if (samples.length >= MEASURE_FRAMES) {
          resolve();
          return;
        }
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });

  const last = samples[samples.length - 1];
  simulation.destroy();
  return {
    mode: "current",
    fixtureBlocks: blocks.length,
    collectedColliders: initialCollected,
    simulatedColliders: last.colliders,
    spawn,
    warmupFrames: WARMUP_FRAMES,
    measuredFrames: samples.length,
    phases: {
      terrainSync: summarize(samples.map((s) => s.terrainSyncMs)),
      terrainCollect: summarize(samples.map((s) => s.terrainCollectMs)),
      terrainApply: summarize(samples.map((s) => s.terrainApplyMs)),
      physicsStep: summarize(samples.map((s) => s.physicsMs)),
      draw: summarize(samples.map((s) => s.drawMs)),
      frameWork: summarize(samples.map((s) => s.frameWorkMs)),
      frameInterval: summarize(samples.map((s) => s.frameIntervalMs)),
    },
    samples,
  };
}

function createDebugHost() {
  const host = document.createElement("div");
  host.id = "dompogo-overlay";
  host.setAttribute("popover", "manual");
  host.style.cssText =
    "position:fixed;inset:0;width:100vw;height:100vh;background:transparent;pointer-events:none;z-index:2147483647";
  document.documentElement.appendChild(host);
  return host;
}

function writeDebugState(host, rects, snapshot) {
  host.setAttribute(
    "data-dompogo-state",
    JSON.stringify({
      colliderRects: rects,
      colliders: rects.length,
      grounded: snapshot.grounded,
      playerX: Math.round(snapshot.body.x * 100) / 100,
      playerY: Math.round(snapshot.body.y * 100) / 100,
      scrollY: window.scrollY,
      topLayer: true,
      wasm: "ready",
    }),
  );
}

async function connectWorker() {
  const frame = document.createElement("iframe");
  frame.style.display = "none";
  frame.src = chrome.runtime.getURL("worker-frame.html");
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("timeout waiting for worker port")),
      5000,
    );
    const onMessage = (event) => {
      if (
        event.source === frame.contentWindow &&
        event.data &&
        event.data.type === "harness-port" &&
        event.ports[0]
      ) {
        clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(event.ports[0]);
      }
    };
    window.addEventListener("message", onMessage);
    frame.onload = () => {
      frame.contentWindow?.postMessage({ type: "harness-port-request" }, "*");
    };
    document.documentElement.appendChild(frame);
  });
  port.start();
  return { frame, port };
}

async function runWorker() {
  const { allRects, blocks } = makeFixture();
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const host = createDebugHost();
  const dpr = window.devicePixelRatio || 1;
  const initialCollected = collectTerrain(host).rects.length;
  const spawn = pickSpawnPoint(allRects, viewport.width, viewport.height);
  const { frame, port } = await connectWorker();

  const ready = new Promise((resolve) => {
    const onMessage = (event) => {
      if (event.data && event.data.type === "ready") {
        port.removeEventListener("message", onMessage);
        resolve();
      }
    };
    port.addEventListener("message", onMessage);
  });
  port.postMessage(
    {
      type: "init",
      terrain: allRects,
      spawn,
      stageBounds: {
        minX: 0,
        minY: 0,
        maxX: viewport.width,
        maxY: viewport.height,
      },
      viewport,
      dpr,
    },
  );
  await ready;

  const input = { jump: false, left: false, right: false };
  const baseLeft = allRects[0].left;
  const previous = allRects.map((rect) => ({ ...rect }));
  const samples = [];
  let frameNo = 0;
  let lastTimestamp = 0;
  let pendingResolve = null;

  port.onmessage = (event) => {
    const message = event.data;
    if (!message || message.type !== "state" || !pendingResolve) {
      return;
    }
    const arrival = performance.now();
    const receiveStart = performance.now();
    writeDebugState(host, allRects, message.snapshot);
    const receiveEnd = performance.now();
    const resolve = pendingResolve;
    pendingResolve = null;
    resolve({
      arrival,
      receiveMs: receiveEnd - receiveStart,
      snapshot: message.snapshot,
      workerMs: message.workerMs,
    });
  };

  function nextAnimationFrame() {
    return new Promise((resolve) => requestAnimationFrame(resolve));
  }

  while (samples.length < MEASURE_FRAMES) {
    const timestamp = await nextAnimationFrame();
    const dtMs = lastTimestamp === 0 ? 0 : timestamp - lastTimestamp;
    lastTimestamp = timestamp;
    const currentFrame = frameNo;
    frameNo += 1;
    moveFirstBlock(blocks, allRects, baseLeft, currentFrame);

    const t0 = performance.now();
    const collected = collectTerrain(host);
    const t1 = performance.now();

    const diffs = [];
    for (let i = 0; i < allRects.length; i += 1) {
      const current = allRects[i];
      const previousRect = previous[i];
      if (
        current.left !== previousRect.left ||
        current.top !== previousRect.top ||
        current.width !== previousRect.width ||
        current.height !== previousRect.height
      ) {
        diffs.push({ index: i, rect: { ...current } });
        previous[i] = { ...current };
      }
    }
    const postStart = performance.now();
    port.postMessage({ type: "step", dtMs, input, diffs });
    const postEnd = performance.now();

    const reply = await new Promise((resolve) => {
      pendingResolve = resolve;
    });

    if (currentFrame >= WARMUP_FRAMES) {
      const workerMs = reply.workerMs;
      const workerTotalMs =
        workerMs.terrainMs + workerMs.physicsMs + workerMs.drawMs;
      const roundTripMs = reply.arrival - postEnd;
      samples.push({
        collectRectsMs: round(t1 - t0),
        diffAndPostMs: round(postEnd - t1),
        postCallMs: round(postEnd - postStart),
        receiveStateMs: round(reply.receiveMs),
        mainWorkMs: round(t1 - t0 + (postEnd - t1) + reply.receiveMs),
        roundTripMs: round(roundTripMs),
        workerTerrainMs: round(workerMs.terrainMs),
        workerPhysicsMs: round(workerMs.physicsMs),
        workerDrawMs: round(workerMs.drawMs),
        workerTotalMs: round(workerTotalMs),
        transportMs: round(roundTripMs - workerTotalMs),
        frameIntervalMs: round(dtMs),
        colliders: reply.snapshot.colliders,
        collectedColliders: collected.rects.length,
      });
      if (samples.length >= MEASURE_FRAMES) {
        break;
      }
    }
  }

  port.postMessage({ type: "destroy" });
  frame.remove();
  const last = samples[samples.length - 1];
  return {
    mode: "worker",
    fixtureBlocks: blocks.length,
    collectedColliders: initialCollected,
    simulatedColliders: last.colliders,
    spawn,
    warmupFrames: WARMUP_FRAMES,
    measuredFrames: samples.length,
    phases: {
      collectRects: summarize(samples.map((s) => s.collectRectsMs)),
      diffAndPost: summarize(samples.map((s) => s.diffAndPostMs)),
      postCall: summarize(samples.map((s) => s.postCallMs)),
      receiveState: summarize(samples.map((s) => s.receiveStateMs)),
      mainWork: summarize(samples.map((s) => s.mainWorkMs)),
      roundTrip: summarize(samples.map((s) => s.roundTripMs)),
      workerTerrain: summarize(samples.map((s) => s.workerTerrainMs)),
      workerPhysics: summarize(samples.map((s) => s.workerPhysicsMs)),
      workerDraw: summarize(samples.map((s) => s.workerDrawMs)),
      workerTotal: summarize(samples.map((s) => s.workerTotalMs)),
      transport: summarize(samples.map((s) => s.transportMs)),
      frameInterval: summarize(samples.map((s) => s.frameIntervalMs)),
    },
    samples,
  };
}

async function runBench() {
  const mode = params.get("mode");
  const requestedColliders = Number(params.get("colliders"));
  try {
    const result =
      mode === "worker" ? await runWorker() : await runCurrent();
    publish({
      done: true,
      requestedColliders,
      ...result,
      sampleKeys: Object.keys(result.samples[0] ?? {}),
    });
  } catch (error) {
    publish({
      done: true,
      requestedColliders,
      mode,
      error: {
        name: error && error.name ? error.name : "Error",
        message: error && error.message ? error.message : String(error),
        stack: error && error.stack ? error.stack : null,
      },
    });
  }
}
