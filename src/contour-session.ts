import {
  captureSource,
  compileContours,
  pickSpawnFromMask,
} from "./contour/contour";
import type { ContourParams, ContourResult, PixelSource } from "./contour/types";
import { createPogoSim, type PogoSim, type PogoSnapshot } from "./contour-demo/pogo";
import { loadRapier } from "./pogo/rapier-load";
import {
  MODEL_CANVAS_SIZE_PX,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  TIP_RADIUS,
} from "./site-pogo/constants";
import {
  mountPogoRenderer3D,
  type PogoRenderer3D,
} from "./site-pogo/renderer-3d";
import type { PogoInputState } from "./site-pogo/simulate-types";

export type ContourView = "site" | "overlay" | "pogo";

const VIEWS: ReadonlyArray<ContourView> = ["site", "overlay", "pogo"];
const VIEW_LABEL: Record<ContourView, string> = {
  overlay: "site + contours",
  pogo: "pogo world",
  site: "rendered site",
};
const CELL_PX = 3;
const MIN_CAPTURE_GAP_MS = 600;
const SCROLL_RESCAN_DELAY_MS = 250;
const SOLID_COLOR = "#16202c";
const AIR_COLOR = "#edf1f6";

export type ContourSession = {
  destroy(): void;
  togglePlacement(): void;
};

type CaptureResponse =
  | { readonly ok: true; readonly dataUrl: string }
  | { readonly ok: false; readonly error: string };

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(",", 2);
  const mime = /data:([^;]+)/.exec(header ?? "")?.[1] ?? "image/png";
  const binary = atob(base64 ?? "");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

function tracePolylines(
  context: CanvasRenderingContext2D,
  result: ContourResult,
): void {
  context.beginPath();
  for (const polyline of result.polylines) {
    const [first, ...rest] = polyline.points;
    if (!first) {
      continue;
    }
    context.moveTo(first.x, first.y);
    for (const point of rest) {
      context.lineTo(point.x, point.y);
    }
    if (polyline.closed) {
      context.closePath();
    }
  }
}

function maskCanvas(
  result: ContourResult,
  solid: readonly [number, number, number, number],
  air: readonly [number, number, number, number],
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = result.gridWidth;
  canvas.height = result.gridHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    return canvas;
  }
  const image = context.createImageData(result.gridWidth, result.gridHeight);
  for (let i = 0; i < result.mask.length; i += 1) {
    const color = result.mask[i] ? solid : air;
    image.data.set(color, i * 4);
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

function renderLayer(
  result: ContourResult,
  width: number,
  height: number,
  dpr: number,
  view: Exclude<ContourView, "site">,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const context = canvas.getContext("2d");
  if (!context) {
    return canvas;
  }
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.lineJoin = "round";
  if (view === "pogo") {
    context.fillStyle = AIR_COLOR;
    context.fillRect(0, 0, width, height);
    context.fillStyle = SOLID_COLOR;
    tracePolylines(context, result);
    context.fill("evenodd");
    context.lineWidth = 2.5;
    context.strokeStyle = "#22d3ee";
  } else {
    context.imageSmoothingEnabled = false;
    context.drawImage(
      maskCanvas(result, [249, 115, 22, 70], [0, 0, 0, 0]),
      0,
      0,
      width,
      height,
    );
    context.lineWidth = 2;
    context.strokeStyle = "rgba(6, 182, 212, 0.95)";
  }
  tracePolylines(context, result);
  context.stroke();
  return canvas;
}

function drawPlayer(
  context: CanvasRenderingContext2D,
  snapshot: PogoSnapshot,
): void {
  const accent = snapshot.ouch
    ? "#ef4444"
    : snapshot.boostReady
      ? "#f59e0b"
      : "#38bdf8";
  context.lineCap = "round";
  context.strokeStyle = "#e2e8f0";
  context.lineWidth = 6;
  context.beginPath();
  context.moveTo(snapshot.pos.x, snapshot.pos.y);
  context.lineTo(snapshot.tip.x, snapshot.tip.y);
  context.stroke();
  context.strokeStyle = accent;
  context.lineWidth = 3;
  context.stroke();
  context.fillStyle = accent;
  context.beginPath();
  context.arc(snapshot.tip.x, snapshot.tip.y, TIP_RADIUS, 0, Math.PI * 2);
  context.fill();
  context.save();
  context.translate(snapshot.pos.x, snapshot.pos.y);
  context.rotate(snapshot.angle);
  context.fillStyle = snapshot.ouch ? "#ef4444" : SOLID_COLOR;
  context.strokeStyle = "#f8fafc";
  context.lineWidth = 2;
  context.beginPath();
  context.roundRect(
    -PLAYER_WIDTH / 2,
    -PLAYER_HEIGHT / 2,
    PLAYER_WIDTH,
    PLAYER_HEIGHT,
    PLAYER_WIDTH / 2,
  );
  context.fill();
  context.stroke();
  context.fillStyle = accent;
  context.fillRect(-PLAYER_WIDTH / 4, -PLAYER_HEIGHT / 2 + 7, PLAYER_WIDTH / 2, 6);
  context.restore();
}

function createHost(): {
  readonly host: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  readonly model: HTMLCanvasElement;
  readonly hud: HTMLDivElement;
} {
  const host = document.createElement("div");
  host.id = "dompogo-contour";
  host.setAttribute("popover", "manual");
  host.style.cssText = [
    "position: fixed",
    "inset: 0",
    "width: 100vw",
    "height: 100vh",
    "margin: 0",
    "padding: 0",
    "border: 0",
    "background: transparent",
    "max-width: none",
    "max-height: none",
    "overflow: hidden",
    "pointer-events: none",
    "z-index: 2147483647",
  ].join(";");
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%;";
  const model = document.createElement("canvas");
  model.width = MODEL_CANVAS_SIZE_PX;
  model.height = MODEL_CANVAS_SIZE_PX;
  model.style.cssText = [
    "position: absolute",
    "left: 0",
    "top: 0",
    `width: ${MODEL_CANVAS_SIZE_PX}px`,
    `height: ${MODEL_CANVAS_SIZE_PX}px`,
    "display: none",
    "will-change: transform",
  ].join(";");
  const hud = document.createElement("div");
  hud.style.cssText = [
    "position: fixed",
    "left: 12px",
    "bottom: 12px",
    "padding: 6px 10px",
    "border-radius: 8px",
    "background: rgba(15, 23, 42, 0.9)",
    "color: #e2e8f0",
    "border: 1px solid rgba(56, 189, 248, 0.55)",
    "font: 600 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace",
    "white-space: pre",
  ].join(";");
  host.append(canvas, model, hud);
  document.documentElement.append(host);
  try {
    host.showPopover();
  } catch {}
  return { canvas, host, hud, model };
}

export function startContourSession(
  debugState: boolean,
  startPlacing = false,
): ContourSession {
  const { canvas, host, hud, model } = createHost();
  let penguin: PogoRenderer3D | null = null;
  void mountPogoRenderer3D(model, {
    modelUrl: chrome.runtime.getURL("pogo-model.glb"),
    onContextLost: () => {
      penguin = null;
      model.style.display = "none";
    },
  }).then((renderer) => {
    if (disposed) {
      renderer?.destroy();
      return;
    }
    penguin = renderer;
  });
  const context = canvas.getContext("2d");
  let disposed = false;
  let rafId = 0;
  let lastTimestamp = 0;
  let view: ContourView = "overlay";
  let sim: PogoSim | null = null;
  let snapshot: PogoSnapshot | null = null;
  let result: ContourResult | null = null;
  let layers: Partial<Record<ContourView, HTMLCanvasElement>> = {};
  let scans = 0;
  let scanMs = 0;
  let message = "scanning rendered page...";
  let scanning = false;
  let lastCaptureAt = 0;
  let scrollTimer = 0;
  let scrollAnchor = { x: window.scrollX, y: window.scrollY };
  let input: PogoInputState = { jump: false, left: false, right: false };
  let placing = false;
  let placedDoc: { x: number; y: number } | null = null;

  function publishState(): void {
    if (!debugState) {
      return;
    }
    host.setAttribute(
      "data-dompogo-contour",
      JSON.stringify({
        contours: result?.polylines.length ?? 0,
        grounded: snapshot?.grounded ?? false,
        message,
        placedX: placedDoc ? Math.round(placedDoc.x - window.scrollX) : null,
        placing,
        scans,
        tipY: snapshot ? Math.round(snapshot.tip.y) : null,
        render: penguin ? penguin.backend : "2d",
        view,
        x: snapshot ? Math.round(snapshot.pos.x) : null,
        y: snapshot ? Math.round(snapshot.pos.y) : null,
      }),
    );
  }

  async function capturePixels(
    width: number,
    height: number,
  ): Promise<PixelSource> {
    const wait = lastCaptureAt + MIN_CAPTURE_GAP_MS - performance.now();
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    host.style.visibility = "hidden";
    await nextFrame();
    await nextFrame();
    try {
      const response = (await chrome.runtime.sendMessage({
        type: "dompogo:capture",
      })) as CaptureResponse | undefined;
      lastCaptureAt = performance.now();
      if (!response?.ok) {
        throw new Error(response?.error ?? "no response from background");
      }
      const bitmap = await createImageBitmap(dataUrlToBlob(response.dataUrl));
      try {
        return captureSource(
          bitmap,
          Math.round(width / CELL_PX),
          Math.round(height / CELL_PX),
        );
      } finally {
        bitmap.close();
      }
    } finally {
      host.style.visibility = "visible";
    }
  }

  async function scan(anchor: { x: number; y: number } | null): Promise<void> {
    if (scanning || disposed) {
      return;
    }
    scanning = true;
    message = "scanning rendered page...";
    try {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const started = performance.now();
      const pixels = await capturePixels(width, height);
      if (disposed) {
        return;
      }
      const params: ContourParams = {
        blurRadius: 1,
        dilateRadius: 1,
        gridHeight: pixels.height,
        gridWidth: pixels.width,
        invert: false,
        minPerimeter: 40,
        minVertices: 4,
        mode: "contrast",
        simplifyEpsilon: 1.5,
        threshold: 40,
        worldHeight: height,
        worldWidth: width,
      };
      const compiled = compileContours(pixels, params);
      const picked =
        pickSpawnFromMask(
          compiled.mask,
          compiled.gridWidth,
          compiled.gridHeight,
          width,
          height,
          PLAYER_HEIGHT * 2,
        ) ?? { x: width / 2, y: height * 0.3 };
      const placed = placedDoc
        ? { x: placedDoc.x - window.scrollX, y: placedDoc.y - window.scrollY }
        : null;
      const spawn =
        anchor && isAir(compiled, anchor, width, height)
          ? anchor
          : placed && isAir(compiled, placed, width, height)
            ? placed
            : picked;
      const rapier = await loadRapier();
      if (disposed) {
        return;
      }
      if (sim) {
        sim.setTerrain(compiled.polylines, true, spawn);
      } else {
        sim = createPogoSim({
          guards: true,
          height,
          polylines: compiled.polylines,
          rapier,
          spawn,
          width,
        });
      }
      snapshot = sim.snapshot();
      result = compiled;
      const dpr = window.devicePixelRatio || 1;
      layers = {
        overlay: renderLayer(compiled, width, height, dpr, "overlay"),
        pogo: renderLayer(compiled, width, height, dpr, "pogo"),
      };
      scans += 1;
      scanMs = performance.now() - started;
      message = "";
    } catch (error) {
      message = `capture failed: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      scanning = false;
      publishState();
    }
  }

  // Lift a click inside a solid up to the surface so the penguin never spawns buried.
  function liftToAir(point: { x: number; y: number }): { x: number; y: number } {
    if (!result) {
      return point;
    }
    const { gridHeight, gridWidth, mask } = result;
    const cellH = window.innerHeight / gridHeight;
    const gx = Math.min(gridWidth - 1, Math.max(0, Math.floor((point.x / window.innerWidth) * gridWidth)));
    let gy = Math.min(gridHeight - 1, Math.max(0, Math.floor(point.y / cellH)));
    if (!mask[gy * gridWidth + gx]) {
      return point;
    }
    while (gy > 0 && mask[gy * gridWidth + gx]) {
      gy -= 1;
    }
    return { x: point.x, y: (gy + 1) * cellH };
  }

  function placeAt(clientX: number, clientY: number): void {
    const spawn = liftToAir({ x: clientX, y: clientY });
    placedDoc = { x: spawn.x + window.scrollX, y: spawn.y + window.scrollY };
    sim?.setSpawn(spawn);
    snapshot = sim?.snapshot() ?? snapshot;
    setPlacing(false);
  }

  function setPlacing(next: boolean): void {
    placing = next;
    host.style.pointerEvents = next ? "auto" : "none";
    host.style.cursor = next ? "crosshair" : "";
    publishState();
  }

  function respawn(): void {
    if (sim && placedDoc) {
      sim.setSpawn({
        x: placedDoc.x - window.scrollX,
        y: placedDoc.y - window.scrollY,
      });
      snapshot = sim.snapshot();
      return;
    }
    sim?.respawn();
  }

  function isAir(
    compiled: ContourResult,
    point: { x: number; y: number },
    width: number,
    height: number,
  ): boolean {
    const gx = Math.floor((point.x / width) * compiled.gridWidth);
    const gy = Math.floor((point.y / height) * compiled.gridHeight);
    if (gx < 0 || gy < 0 || gx >= compiled.gridWidth || gy >= compiled.gridHeight) {
      return false;
    }
    return compiled.mask[gy * compiled.gridWidth + gx] === 0;
  }

  function syncCanvas(): { width: number; height: number; dpr: number } {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return { dpr, height, width };
  }

  let frameDtMs = 0;

  function draw(): void {
    if (!context) {
      return;
    }
    const { dpr } = syncCanvas();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    const layer = view === "site" ? null : layers[view];
    if (layer && !scanning) {
      context.drawImage(layer, 0, 0, canvas.width, canvas.height);
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    const show3d = Boolean(penguin && snapshot && !scanning);
    model.style.display = show3d ? "block" : "none";
    if (show3d && penguin && snapshot) {
      const half = MODEL_CANVAS_SIZE_PX / 2;
      model.style.transform = `translate3d(${(snapshot.tip.x - half).toFixed(2)}px, ${(snapshot.tip.y - half).toFixed(2)}px, 0)`;
      penguin.renderSnapshot(snapshot.raw, frameDtMs);
    } else if (snapshot && !scanning) {
      drawPlayer(context, snapshot);
    }
    const state = snapshot
      ? snapshot.ouch
        ? "BONK"
        : snapshot.grounded
          ? "GROUNDED"
          : "AIR"
      : "-";
    hud.textContent = [
      `dompogo · view: ${VIEW_LABEL[view]}  [V] switch`,
      `${result?.polylines.length ?? 0} contours · ${result?.segmentCount ?? 0} segments · scan ${scanMs.toFixed(0)}ms`,
      placing
        ? "click anywhere to place the penguin · Esc cancel"
        : message ||
          `${state}${snapshot?.boostReady ? " +BOOST" : ""} · A/D tilt · Space jump · P place · R respawn · S rescan`,
    ].join("\n");
  }

  function tick(timestamp: number): void {
    if (disposed) {
      return;
    }
    const dt = lastTimestamp === 0 ? 0 : (timestamp - lastTimestamp) / 1000;
    lastTimestamp = timestamp;
    frameDtMs = Math.min(50, Math.max(0, dt * 1000));
    if (sim && !scanning) {
      snapshot = sim.step(dt, input);
    }
    draw();
    publishState();
    rafId = requestAnimationFrame(tick);
  }

  function setControl(code: string, pressed: boolean): boolean {
    if (code === "KeyA" || code === "ArrowLeft") {
      input = { ...input, left: pressed };
      return true;
    }
    if (code === "KeyD" || code === "ArrowRight") {
      input = { ...input, right: pressed };
      return true;
    }
    if (code === "Space") {
      input = { ...input, jump: pressed };
      return true;
    }
    return false;
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (isEditableTarget(event.target)) {
      return;
    }
    if (setControl(event.code, true)) {
      event.preventDefault();
      return;
    }
    if (event.repeat) {
      return;
    }
    if (event.code === "Escape" && placing) {
      setPlacing(false);
      event.preventDefault();
    } else if (event.code === "KeyP") {
      setPlacing(!placing);
      event.preventDefault();
    } else if (event.code === "KeyV") {
      view = VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length];
      publishState();
      event.preventDefault();
    } else if (event.code === "KeyR") {
      respawn();
      event.preventDefault();
    } else if (event.code === "KeyS") {
      void scan(null);
      event.preventDefault();
    }
  };
  const onPlaceClick = (event: MouseEvent): void => {
    if (!placing) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (sim && !scanning) {
      placeAt(event.clientX, event.clientY);
    }
  };
  const swallowPointer = (event: Event): void => {
    if (placing) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    if (setControl(event.code, false)) {
      event.preventDefault();
    }
  };
  const onBlur = (): void => {
    input = { jump: false, left: false, right: false };
  };
  const onScroll = (): void => {
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => {
      const dx = window.scrollX - scrollAnchor.x;
      const dy = window.scrollY - scrollAnchor.y;
      scrollAnchor = { x: window.scrollX, y: window.scrollY };
      const anchor = snapshot
        ? { x: snapshot.tip.x - dx, y: snapshot.tip.y - dy }
        : null;
      void scan(anchor);
    }, SCROLL_RESCAN_DELAY_MS);
  };
  const onResize = (): void => {
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => void scan(null), SCROLL_RESCAN_DELAY_MS);
  };

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", onBlur);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onResize);
  host.addEventListener("click", onPlaceClick);
  host.addEventListener("pointerdown", swallowPointer);
  host.addEventListener("mousedown", swallowPointer);
  host.addEventListener("contextmenu", swallowPointer);
  rafId = requestAnimationFrame(tick);
  void scan(null);
  if (startPlacing) {
    setPlacing(true);
  }

  return {
    togglePlacement(): void {
      setPlacing(!placing);
    },
    destroy(): void {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.clearTimeout(scrollTimer);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      sim?.destroy();
      sim = null;
      penguin?.destroy();
      penguin = null;
      try {
        host.hidePopover();
      } catch {}
      host.remove();
    },
  };
}
