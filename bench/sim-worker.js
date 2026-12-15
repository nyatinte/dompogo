import { createPogoSimulation } from "../src/pogo/simulate";
import {
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  TIP_RADIUS,
} from "../src/pogo/constants";

if (!globalThis.chrome?.runtime?.getURL) {
  globalThis.chrome = {
    runtime: {
      getURL: (resourcePath) =>
        new URL(resourcePath, self.location.href).href,
    },
  };
}

let port = null;
let simulation = null;
let terrain = [];
let ctx = null;
let viewport = null;
let dpr = 1;

function draw(snapshot) {
  if (!ctx || !viewport) {
    return;
  }
  const width = viewport.width;
  const height = viewport.height;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(56, 189, 248, 0.28)";
  ctx.fillStyle = "rgba(56, 189, 248, 0.06)";
  for (const rect of terrain) {
    ctx.fillRect(rect.left, rect.top, rect.width, rect.height);
    ctx.strokeRect(rect.left, rect.top, rect.width, rect.height);
  }
  const { body, tip } = snapshot;
  ctx.strokeStyle = snapshot.ouch
    ? "#ef4444"
    : snapshot.boostReady
      ? "#f59e0b"
      : "#e2e8f0";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(body.x, body.y);
  ctx.lineTo(tip.x, tip.y);
  ctx.stroke();
  ctx.fillStyle = snapshot.boostReady ? "#fbbf24" : "#38bdf8";
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, TIP_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.translate(body.x, body.y);
  ctx.rotate(body.angleRad);
  ctx.fillStyle = snapshot.ouch
    ? "#ef4444"
    : snapshot.boostReady
      ? "#f59e0b"
      : "#0f172a";
  ctx.strokeStyle = "#f8fafc";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(
    -PLAYER_WIDTH / 2,
    -PLAYER_HEIGHT / 2,
    PLAYER_WIDTH,
    PLAYER_HEIGHT,
    5,
  );
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(-PLAYER_WIDTH / 4, -PLAYER_HEIGHT / 2 + 6, PLAYER_WIDTH / 2, 6);
  ctx.restore();
}

async function handleMessage(message) {
  if (message.type === "init") {
    terrain = message.terrain;
    viewport = message.viewport;
    dpr = message.dpr;
    const offscreen = new OffscreenCanvas(
      Math.round(message.viewport.width * message.dpr),
      Math.round(message.viewport.height * message.dpr),
    );
    ctx = offscreen.getContext("2d");
    simulation = await createPogoSimulation({
      spawn: message.spawn,
      stageBounds: message.stageBounds,
      terrain,
    });
    port.postMessage({ type: "ready" });
    return;
  }
  if (message.type === "step") {
    const terrainStart = performance.now();
    if (message.diffs.length > 0) {
      for (const diff of message.diffs) {
        terrain[diff.index] = diff.rect;
      }
      simulation.setTerrain(terrain);
    }
    const terrainEnd = performance.now();
    const snapshot = simulation.step(message.dtMs, message.input);
    const physicsEnd = performance.now();
    draw(snapshot);
    const drawEnd = performance.now();
    port.postMessage({
      type: "state",
      snapshot: {
        body: snapshot.body,
        boostReady: snapshot.boostReady,
        colliders: snapshot.colliders,
        grounded: snapshot.grounded,
        ouch: snapshot.ouch,
        physicsStepCount: snapshot.physicsStepCount,
        tip: snapshot.tip,
      },
      workerMs: {
        terrainMs: terrainEnd - terrainStart,
        physicsMs: physicsEnd - terrainEnd,
        drawMs: drawEnd - physicsEnd,
      },
    });
    return;
  }
  if (message.type === "destroy") {
    simulation?.destroy();
  }
}

self.onmessage = (event) => {
  if (!event.data || event.data.type !== "connect") {
    return;
  }
  port = event.data.port;
  port.onmessage = (messageEvent) => {
    void handleMessage(messageEvent.data);
  };
  port.start();
  self.postMessage({ type: "frame-ready" });
};
