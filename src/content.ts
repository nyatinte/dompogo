import { createOverlay, type Overlay } from "./overlay";
import {
  applyPogoControl,
  controlFromKeyboard,
  idlePogoInputState,
} from "./pogo/input";
import { loadRapier } from "./pogo/rapier-load";
import { createPogoSimulation } from "./pogo/simulate";
import type {
  PogoInputState,
  PogoSimulation,
  TerrainRect,
} from "./pogo/simulate-types";
import {
  collectTerrain,
  createTerrainWatcher,
  pickSpawnPoint,
  type TerrainWatcher,
} from "./terrain";

type ActiveSession = {
  destroy(): void;
};

let activeSession: ActiveSession | null = null;
let sessionToken = 0;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function viewportBounds() {
  return {
    maxX: window.innerWidth,
    maxY: window.innerHeight,
    minX: 0,
    minY: 0,
  };
}

async function startSession(debugState: boolean): Promise<void> {
  const myToken = ++sessionToken;
  let disposed = false;
  let rafId = 0;
  let lastTimestamp = 0;
  let inputState: PogoInputState = idlePogoInputState();
  let simulation: PogoSimulation | null = null;
  let terrainWatcher: TerrainWatcher | null = null;

  const overlay: Overlay = createOverlay({ debugState });
  let currentTerrain: Array<TerrainRect> = [];

  function handleKey(event: KeyboardEvent, pressed: boolean): void {
    if (pressed && (event.ctrlKey || event.metaKey || event.altKey)) {
      return;
    }
    if (pressed && isEditableTarget(event.target)) {
      return;
    }
    if (event.code === "Space") {
      event.preventDefault();
    }
    if (pressed && event.code === "KeyR" && !event.repeat && simulation) {
      simulation.respawn();
      return;
    }
    const control = controlFromKeyboard(event.code);
    if (control) {
      inputState = applyPogoControl(inputState, control, pressed);
    }
  }

  const onKeyDown = (event: KeyboardEvent): void => handleKey(event, true);
  const onKeyUp = (event: KeyboardEvent): void => handleKey(event, false);
  const onBlur = (): void => {
    inputState = idlePogoInputState();
  };
  const onToggleEvent = (event: Event): void => {
    if (event.target === overlay.host) {
      return;
    }
    if ((event as { newState?: string }).newState === "open") {
      overlay.promoteTopLayer();
    }
  };

  function destroy(): void {
    disposed = true;
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    document.removeEventListener("toggle", onToggleEvent, true);
    terrainWatcher?.destroy();
    terrainWatcher = null;
    simulation?.destroy();
    simulation = null;
    overlay.destroy();
  }

  activeSession = { destroy };

  try {
    await loadRapier();
    if (disposed || myToken !== sessionToken) {
      return;
    }
    const initialTerrain = collectTerrain(overlay.host);
    currentTerrain = initialTerrain.rects;
    const initialSpawn = pickSpawnPoint(
      currentTerrain,
      window.innerWidth,
      window.innerHeight,
    );
    const sim = await createPogoSimulation({
      spawn: initialSpawn,
      stageBounds: viewportBounds(),
      terrain: currentTerrain,
    });
    if (disposed || myToken !== sessionToken) {
      sim.destroy();
      return;
    }
    simulation = sim;

    terrainWatcher = createTerrainWatcher({
      ignoreRoot: overlay.host,
      initialElements: initialTerrain.elements,
      onDialogOpen: () => {
        overlay.promoteTopLayer();
      },
      onRebuild: (rects) => {
        currentTerrain = rects;
        sim.setStageBounds(viewportBounds());
        sim.setSpawn(
          pickSpawnPoint(rects, window.innerWidth, window.innerHeight),
        );
        sim.setTerrain(rects);
      },
      onScrollDelta: (dxPx, dyPx) => {
        sim.shiftPlayer(dxPx, dyPx);
      },
    });

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    document.addEventListener("toggle", onToggleEvent, true);

    const tick = (timestamp: number): void => {
      if (disposed || myToken !== sessionToken) {
        return;
      }
      terrainWatcher?.flush();
      const dtMs = lastTimestamp === 0 ? 0 : timestamp - lastTimestamp;
      lastTimestamp = timestamp;
      const snapshot = sim.step(dtMs, inputState);
      overlay.render(snapshot, currentTerrain, "ready");
      rafId = requestAnimationFrame(tick);
    };

    const initialSnapshot = sim.step(0, inputState);
    overlay.render(initialSnapshot, currentTerrain, "ready");
    rafId = requestAnimationFrame(tick);
  } catch {
    if (!disposed && myToken === sessionToken) {
      overlay.setDebugState({
        colliderRects: [],
        colliders: 0,
        grounded: false,
        playerX: 0,
        playerY: 0,
        scrollY: window.scrollY,
        topLayer: overlay.isTopLayer(),
        wasm: "error",
      });
    }
  }
}

function toggle(): void {
  if (activeSession) {
    sessionToken += 1;
    activeSession.destroy();
    activeSession = null;
    return;
  }
  void startSession(false);
}

function shouldAutoStart(): boolean {
  const params = new URLSearchParams(window.location.search);
  return (
    params.get("dompogo") === "1" ||
    document.documentElement.dataset.dompogo === "1"
  );
}

chrome.runtime.onMessage.addListener((message: unknown) => {
  if (
    typeof message === "object" &&
    message !== null &&
    (message as { type?: unknown }).type === "dompogo:toggle"
  ) {
    toggle();
  }
});

if (shouldAutoStart()) {
  void startSession(true);
}
