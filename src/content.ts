import { startContourSession, type ContourSession } from "./contour-session";
import { createOverlay, type Overlay } from "./overlay";
import { clamp, type Point2D } from "./pogo/coords";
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
  SPAWN_CLEARANCE_PX,
  type TerrainExtractionMode,
  type TerrainWatcher,
} from "./terrain";

type ActiveSession = {
  destroy(): void;
  togglePlacement(): void;
};

type SpawnState =
  | { readonly kind: "auto" }
  | {
      readonly kind: "placed";
      readonly element: Element;
      readonly offsetX: number;
      readonly offsetY: number;
    }
  | {
      readonly kind: "placed";
      readonly element: null;
      readonly docX: number;
      readonly docY: number;
    };

const SWALLOWED_MOUSE_EVENTS = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "auxclick",
  "contextmenu",
] as const;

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

function resolveSpawn(
  state: SpawnState,
  rects: ReadonlyArray<TerrainRect>,
): { state: SpawnState; point: Point2D } {
  if (state.kind === "placed") {
    if (state.element === null) {
      return {
        point: {
          x: state.docX - window.scrollX,
          y: state.docY - window.scrollY,
        },
        state,
      };
    }
    if (state.element.isConnected) {
      const rect = state.element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return {
          point: {
            x: rect.left + clamp(state.offsetX, 0, rect.width),
            y: rect.top + state.offsetY,
          },
          state,
        };
      }
    }
  }
  return {
    point: pickSpawnPoint(rects, window.innerWidth, window.innerHeight),
    state: { kind: "auto" },
  };
}

function findTerrainElementAt(
  x: number,
  y: number,
  ignoreRoot: Element,
  terrainElements: ReadonlySet<Element>,
): Element | null {
  for (const hit of document.elementsFromPoint(x, y)) {
    if (hit === ignoreRoot || ignoreRoot.contains(hit)) {
      continue;
    }
    let current: Element | null = hit;
    while (current) {
      if (terrainElements.has(current)) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }
  return null;
}

function createPlacedSpawn(
  clientX: number,
  clientY: number,
  ignoreRoot: Element,
  terrainElements: ReadonlySet<Element>,
): { state: SpawnState; point: Point2D } {
  const target = findTerrainElementAt(
    clientX,
    clientY,
    ignoreRoot,
    terrainElements,
  );
  if (target) {
    const rect = target.getBoundingClientRect();
    const x = clamp(clientX, rect.left, rect.right);
    const y = rect.top - SPAWN_CLEARANCE_PX;
    return {
      point: { x, y },
      state: {
        element: target,
        kind: "placed",
        offsetX: x - rect.left,
        offsetY: y - rect.top,
      },
    };
  }
  return {
    point: { x: clientX, y: clientY },
    state: {
      docX: clientX + window.scrollX,
      docY: clientY + window.scrollY,
      element: null,
      kind: "placed",
    },
  };
}

async function startSession(
  debugState: boolean,
  initialPlacement = false,
): Promise<void> {
  const myToken = ++sessionToken;
  let disposed = false;
  let rafId = 0;
  let lastTimestamp = 0;
  let inputState: PogoInputState = idlePogoInputState();
  let simulation: PogoSimulation | null = null;
  let terrainWatcher: TerrainWatcher | null = null;
  let placementRequested = initialPlacement;
  let placementMode = false;
  let spawnState: SpawnState = { kind: "auto" };
  let currentSpawn: Point2D = { x: 0, y: 0 };

  const overlay: Overlay = createOverlay({ debugState });
  let currentTerrain: Array<TerrainRect> = [];
  let currentTerrainElements: Set<Element> = new Set();
  let terrainMode: TerrainExtractionMode = "obb";
  let showAabbDebug = true;

  function setTerrainMode(mode: TerrainExtractionMode): void {
    if (terrainMode === mode) {
      return;
    }
    terrainMode = mode;
    terrainWatcher?.rebuild();
  }

  const swallowMouseEvent = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  };

  function placeAt(clientX: number, clientY: number): void {
    if (!simulation) {
      return;
    }
    const next = createPlacedSpawn(
      clientX,
      clientY,
      overlay.host,
      currentTerrainElements,
    );
    spawnState = next.state;
    currentSpawn = next.point;
    simulation.setSpawn(currentSpawn);
    simulation.respawn();
  }

  const onPlacementClick = (event: MouseEvent): void => {
    swallowMouseEvent(event);
    if (event.detail === 0 && event.clientX === 0 && event.clientY === 0) {
      return;
    }
    setPlacementMode(false);
    placeAt(event.clientX, event.clientY);
  };

  const onPlacementKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== "Escape" && event.key !== "Escape") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    setPlacementMode(false);
  };

  function setPlacementMode(active: boolean): void {
    placementRequested = active;
    if (placementMode === active) {
      return;
    }
    placementMode = active;
    overlay.setPlacementMode(active);
    if (active) {
      for (const type of SWALLOWED_MOUSE_EVENTS) {
        window.addEventListener(type, swallowMouseEvent, true);
      }
      window.addEventListener("click", onPlacementClick, true);
      window.addEventListener("keydown", onPlacementKeyDown, true);
    } else {
      for (const type of SWALLOWED_MOUSE_EVENTS) {
        window.removeEventListener(type, swallowMouseEvent, true);
      }
      window.removeEventListener("click", onPlacementClick, true);
      window.removeEventListener("keydown", onPlacementKeyDown, true);
    }
  }

  function togglePlacement(): void {
    if (!simulation) {
      placementRequested = !placementRequested;
      return;
    }
    setPlacementMode(!placementMode);
  }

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
    if (pressed && event.code === "KeyP" && !event.repeat && simulation) {
      event.preventDefault();
      setPlacementMode(!placementMode);
      return;
    }
    if (pressed && !event.repeat && simulation) {
      if (event.code === "Digit1") {
        event.preventDefault();
        setTerrainMode("aabb");
        return;
      }
      if (event.code === "Digit2") {
        event.preventDefault();
        setTerrainMode("obb");
        return;
      }
      if (event.code === "Digit3") {
        event.preventDefault();
        showAabbDebug = !showAabbDebug;
        return;
      }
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
    setPlacementMode(false);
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

  activeSession = { destroy, togglePlacement };

  try {
    await loadRapier();
    if (disposed || myToken !== sessionToken) {
      return;
    }
    const initialTerrain = collectTerrain(overlay.host, terrainMode);
    currentTerrain = initialTerrain.rects;
    currentTerrainElements = new Set(initialTerrain.elements);
    currentSpawn = pickSpawnPoint(
      currentTerrain,
      window.innerWidth,
      window.innerHeight,
    );
    const sim = await createPogoSimulation({
      spawn: currentSpawn,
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
      getMode: () => terrainMode,
      onDialogOpen: () => {
        overlay.promoteTopLayer();
      },
      onRebuild: (rects, elements) => {
        currentTerrain = rects;
        currentTerrainElements = new Set(elements);
        const resolved = resolveSpawn(spawnState, rects);
        spawnState = resolved.state;
        currentSpawn = resolved.point;
        sim.setStageBounds(viewportBounds());
        sim.setSpawn(currentSpawn);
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

    const renderDebug = () => ({
      placement: placementMode,
      spawn: currentSpawn,
      spawnKind: spawnState.kind,
    });

    const tick = (timestamp: number): void => {
      if (disposed || myToken !== sessionToken) {
        return;
      }
      terrainWatcher?.flush();
      const dtMs = lastTimestamp === 0 ? 0 : timestamp - lastTimestamp;
      lastTimestamp = timestamp;
      const snapshot = sim.step(dtMs, inputState);
      overlay.render(snapshot, currentTerrain, "ready", renderDebug(), {
        mode: terrainMode,
        showAabb: showAabbDebug,
      });
      rafId = requestAnimationFrame(tick);
    };

    const initialSnapshot = sim.step(0, inputState);
    overlay.render(initialSnapshot, currentTerrain, "ready", renderDebug(), {
      mode: terrainMode,
      showAabb: showAabbDebug,
    });
    rafId = requestAnimationFrame(tick);
    if (placementRequested) {
      setPlacementMode(true);
    }
  } catch {
    setPlacementMode(false);
    if (!disposed && myToken === sessionToken) {
      overlay.setDebugState({
        colliderRects: [],
        colliders: 0,
        grounded: false,
        placement: false,
        playerX: 0,
        playerY: 0,
        scrollY: window.scrollY,
        spawn: { x: 0, y: 0 },
        spawnKind: "auto",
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

function handlePlaceMessage(): void {
  if (activeSession) {
    activeSession.togglePlacement();
    return;
  }
  void startSession(false, true);
}

let contourSession: ContourSession | null = null;

function toggleContour(debugState: boolean, startPlacing = false): void {
  if (contourSession) {
    contourSession.destroy();
    contourSession = null;
    return;
  }
  if (activeSession) {
    sessionToken += 1;
    activeSession.destroy();
    activeSession = null;
  }
  contourSession = startContourSession(debugState, startPlacing);
}

function shouldAutoStart(): boolean {
  const params = new URLSearchParams(window.location.search);
  return (
    params.get("dompogo") === "1" ||
    document.documentElement.dataset.dompogo === "1"
  );
}

chrome.runtime.onMessage.addListener((message: unknown) => {
  if (typeof message !== "object" || message === null) {
    return;
  }
  const type = (message as { type?: unknown }).type;
  if (type === "dompogo:toggle") {
    toggle();
  } else if (type === "dompogo:place") {
    handlePlaceMessage();
  } else if (type === "dompogo:contour") {
    toggleContour(false);
  } else if (type === "dompogo:contour-place") {
    if (contourSession) {
      contourSession.togglePlacement();
    } else {
      toggleContour(false, true);
    }
  }
});

if (new URLSearchParams(window.location.search).get("dompogo") === "contour") {
  toggleContour(true);
} else if (shouldAutoStart()) {
  void startSession(true);
}
