import { captureSource, compileContours } from "../contour/contour";
import {
  DEFAULT_CONTOUR_PARAMS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type ContourParams,
  type ContourResult,
  type PixelSource,
} from "../contour/types";
import {
  createPanel,
  type Panel,
  type PanelState,
  type ScanStats,
  type TerrainToggles,
} from "./panel";
import {
  createPogoSim,
  defaultPogoConfig,
  type PogoConfig,
  type PogoSim,
  type PogoSnapshot,
} from "./pogo";
import { loadRapier, type RapierApi } from "./rapier";
import {
  DEFAULT_LAYERS,
  drawDebug,
  drawMask,
  updatePlayerDom,
  type LayerState,
  type PlayerElements,
} from "./render";
import {
  captureScreenFrame,
  drawBuiltinStage,
  drawSourceToStage,
  loadImageFile,
  type SourceKind,
} from "./stage-source";

const SPAWN = { x: 70, y: 580 };

type WindowApi = {
  scanCount: number;
  state(): string;
  snapshot(): PogoSnapshot | null;
};

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Missing element #${id}`);
  }
  return node as T;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fitStage(stage: HTMLElement): void {
  const scale = Math.min(
    window.innerWidth / WORLD_WIDTH,
    window.innerHeight / WORLD_HEIGHT,
  );
  const offsetX = (window.innerWidth - WORLD_WIDTH * scale) / 2;
  const offsetY = (window.innerHeight - WORLD_HEIGHT * scale) / 2;
  stage.style.transform = `translate3d(${offsetX}px, ${offsetY}px, 0) scale(${scale})`;
}

function editableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "SELECT" ||
    tag === "TEXTAREA" ||
    tag === "BUTTON" ||
    target.isContentEditable
  );
}

async function start(): Promise<void> {
  const stage = byId<HTMLDivElement>("stage");
  const imageCanvas = byId<HTMLCanvasElement>("layer-image");
  const maskCanvas = byId<HTMLCanvasElement>("layer-mask");
  const debugCanvas = byId<HTMLCanvasElement>("layer-debug");
  const playerRoot = byId<HTMLDivElement>("player");
  const playerStick = byId<HTMLDivElement>("player-stick");
  const playerTip = byId<HTMLDivElement>("player-tip");
  const hud = byId<HTMLDivElement>("hud");
  const panelRoot = byId<HTMLElement>("panel");
  const fileInput = byId<HTMLInputElement>("file-input");

  let params: ContourParams = { ...DEFAULT_CONTOUR_PARAMS };
  let pogoConfig: PogoConfig = defaultPogoConfig();
  let terrainToggles: TerrainToggles = { guards: true, oriented: true };
  let layers: LayerState = { ...DEFAULT_LAYERS };
  let debugVisible = true;
  let scanCount = 0;
  let ready = false;
  let rapier: RapierApi | null = null;
  let sim: PogoSim | null = null;
  let contours: ContourResult | null = null;
  let snapshot: PogoSnapshot | null = null;
  let panel: Panel | null = null;
  let api: WindowApi | null = null;
  let fps = 60;

  const playerElements: PlayerElements = {
    root: playerRoot,
    stick: playerStick,
    tip: playerTip,
  };

  drawBuiltinStage(imageCanvas);

  function hasDebugLayers(): boolean {
    return (
      layers.raw ||
      layers.simplified ||
      layers.debugRender ||
      layers.normals ||
      layers.playerDebug
    );
  }

  function applyLayers(): void {
    imageCanvas.style.visibility = layers.image ? "visible" : "hidden";
    playerRoot.style.display = ready ? "block" : "none";
    maskCanvas.style.display = ready && layers.mask ? "block" : "none";
    debugCanvas.style.display =
      ready && debugVisible && hasDebugLayers() ? "block" : "none";
  }

  playerTip.style.width = `${pogoConfig.tipRadius * 2}px`;
  playerTip.style.height = `${pogoConfig.tipRadius * 2}px`;
  playerTip.style.marginLeft = `${-pogoConfig.tipRadius}px`;
  playerTip.style.marginTop = `${-pogoConfig.tipRadius}px`;
  playerStick.style.height = `${pogoConfig.stickLength}px`;

  function runScan(): void {
    if (!rapier) {
      return;
    }
    const captureStart = performance.now();
    let pixels: PixelSource;
    try {
      pixels = captureSource(imageCanvas, params.gridWidth, params.gridHeight);
    } catch (error) {
      panel?.setMessage(
        `Cannot read stage pixels (tainted canvas?): ${errorText(error)}`,
        true,
      );
      return;
    }
    const captureMs = performance.now() - captureStart;
    const result = compileContours(pixels, params);
    contours = result;
    drawMask(maskCanvas, result);
    const rapierStart = performance.now();
    if (sim) {
      sim.setTerrain(result.polylines, terrainToggles);
    } else {
      sim = createPogoSim({
        config: { ...pogoConfig },
        polylines: result.polylines,
        rapier,
        spawn: SPAWN,
        terrain: terrainToggles,
      });
    }
    const rapierMs = performance.now() - rapierStart;
    scanCount += 1;
    const stats: ScanStats = {
      binarizeMs: result.timings.binarizeMs,
      captureMs,
      chainMs: result.timings.chainMs,
      contourCount: result.polylines.length,
      marchingMs: result.timings.marchingMs,
      rapierMs,
      segmentCount: result.segmentCount,
      simplifyMs: result.timings.simplifyMs,
    };
    panel?.updateStats(stats);
    panel?.setMessage(
      `scanned ${result.polylines.length} contours / ${result.segmentCount} segments`,
      false,
    );
    snapshot = sim.snapshot();
    if (!ready) {
      ready = true;
      api = {
        scanCount,
        snapshot: () => snapshot,
        state: () => snapshot?.state ?? "AIRBORNE",
      };
      (window as unknown as { __contourPogo?: WindowApi }).__contourPogo = api;
      applyLayers();
    } else if (api) {
      api.scanCount = scanCount;
    }
  }

  const inputState = { jump: false, left: false, right: false };

  async function useImageFile(file: File): Promise<void> {
    const result = await loadImageFile(file);
    if (!result.ok) {
      panel?.setMessage(result.message, true);
      return;
    }
    drawSourceToStage(imageCanvas, result.source);
    panel?.setMessage(`loaded image ${file.name}`, false);
    runScan();
  }

  async function useScreenSnapshot(): Promise<void> {
    panel?.setMessage("waiting for screen capture...", false);
    const result = await captureScreenFrame();
    if (!result.ok) {
      panel?.setMessage(result.message, true);
      return;
    }
    drawSourceToStage(imageCanvas, result.source);
    panel?.setMessage("screen snapshot captured", false);
    runScan();
  }

  const initialState: PanelState = {
    layers,
    params,
    pogo: pogoConfig,
    source: "builtin",
    terrain: terrainToggles,
  };

  panel = createPanel(panelRoot, initialState, {
    onLayers(patch): void {
      layers = { ...layers, ...patch };
      applyLayers();
    },
    onParams(patch): void {
      params = { ...params, ...patch };
      runScan();
    },
    onPogo(patch): void {
      pogoConfig = { ...pogoConfig, ...patch };
      sim?.setConfig(patch);
    },
    onRescan(): void {
      runScan();
    },
    onSource(kind: SourceKind): void {
      if (kind === "builtin") {
        drawBuiltinStage(imageCanvas);
        runScan();
        return;
      }
      if (kind === "image") {
        fileInput.click();
        return;
      }
      void useScreenSnapshot();
    },
    onTerrain(patch): void {
      terrainToggles = { ...terrainToggles, ...patch };
      runScan();
    },
  });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) {
      void useImageFile(file);
    }
  });
  fileInput.addEventListener("cancel", () => {
    panel?.setMessage("image selection cancelled", false);
  });

  window.addEventListener("dragover", (event) => {
    event.preventDefault();
  });
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void useImageFile(file);
    }
  });

  window.addEventListener("keydown", (event) => {
    if (event.code === "Backquote" || event.code === "F3") {
      if (editableTarget(event.target)) {
        return;
      }
      event.preventDefault();
      debugVisible = !debugVisible;
      applyLayers();
      return;
    }
    if (event.code === "KeyR") {
      if (editableTarget(event.target)) {
        return;
      }
      sim?.respawn();
      return;
    }
    if (!editableTarget(event.target)) {
      if (event.code === "Space" || event.code.startsWith("Arrow")) {
        event.preventDefault();
      }
      if (event.code === "KeyA" || event.code === "ArrowLeft") {
        inputState.left = true;
      }
      if (event.code === "KeyD" || event.code === "ArrowRight") {
        inputState.right = true;
      }
      if (event.code === "Space") {
        inputState.jump = true;
      }
    }
  });
  window.addEventListener("keyup", (event) => {
    if (event.code === "KeyA" || event.code === "ArrowLeft") {
      inputState.left = false;
    }
    if (event.code === "KeyD" || event.code === "ArrowRight") {
      inputState.right = false;
    }
    if (event.code === "Space") {
      inputState.jump = false;
    }
  });
  window.addEventListener("blur", () => {
    inputState.jump = false;
    inputState.left = false;
    inputState.right = false;
  });

  fitStage(stage);
  window.addEventListener("resize", () => fitStage(stage));
  applyLayers();

  let lastFrame = performance.now();
  function frame(now: number): void {
    const frameDt = Math.min(Math.max((now - lastFrame) / 1000, 0), 0.05);
    lastFrame = now;
    if (frameDt > 0) {
      fps = fps * 0.9 + (1 / frameDt) * 0.1;
    }
    if (sim) {
      snapshot = sim.step(frameDt, inputState);
      updatePlayerDom(playerElements, snapshot, pogoConfig.stickLength);
      if (debugVisible && hasDebugLayers()) {
        drawDebug({
          canvas: debugCanvas,
          config: {
            headRadius: pogoConfig.headRadius,
            maxGripAngle: pogoConfig.maxGripAngle,
            stickLength: pogoConfig.stickLength,
            tipRadius: pogoConfig.tipRadius,
          },
          contours,
          fps,
          layers,
          snapshot,
          world: sim.world,
        });
      }
      hud.textContent = `scan ${scanCount} · ${snapshot.state} · charge ${Math.round(snapshot.charge * 100)}% · ${fps.toFixed(0)} fps`;
    } else {
      hud.textContent = "loading rapier + first scan...";
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  try {
    rapier = await loadRapier("./rapier_wasm2d_bg.wasm");
  } catch (error) {
    panel?.setMessage(`Failed to load rapier wasm: ${errorText(error)}`, true);
    return;
  }
  runScan();
}

void start();
