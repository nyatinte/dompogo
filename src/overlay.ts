import {
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  TIP_RADIUS,
} from "./pogo/constants";
import type { Point2D } from "./pogo/coords";
import type { PogoSnapshot, TerrainRect } from "./pogo/simulate-types";
import type { TerrainExtractionMode } from "./terrain";

export type SpawnDebugInfo = {
  readonly placement: boolean;
  readonly spawn: Point2D;
  readonly spawnKind: "auto" | "placed";
};

export type OverlayDebugView = {
  readonly mode: TerrainExtractionMode;
  readonly showAabb: boolean;
};

export type DompogoDebugState = {
  readonly wasm: "ready" | "error";
  readonly grounded: boolean;
  readonly playerX: number;
  readonly playerY: number;
  readonly colliderRects: ReadonlyArray<TerrainRect>;
  readonly colliders: number;
  readonly scrollY: number;
  readonly topLayer: boolean;
  readonly placement: boolean;
  readonly spawn: Point2D;
  readonly spawnKind: "auto" | "placed";
};

export type Overlay = {
  readonly host: HTMLDivElement;
  promoteTopLayer(): boolean;
  isTopLayer(): boolean;
  setPlacementMode(active: boolean): void;
  render(
    snapshot: PogoSnapshot,
    terrain: ReadonlyArray<TerrainRect>,
    wasm: "ready" | "error",
    spawnDebug: SpawnDebugInfo,
    debugView?: OverlayDebugView,
  ): void;
  setDebugState(state: DompogoDebugState): void;
  destroy(): void;
};

export type OverlayOptions = {
  readonly debugState?: boolean;
};

export function createOverlay(options: OverlayOptions = {}): Overlay {
  const debugState = options.debugState === true;
  const host = document.createElement("div");
  host.id = "dompogo-overlay";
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
  canvas.style.cssText =
    "display: block; width: 100%; height: 100%; pointer-events: none;";
  host.appendChild(canvas);

  const badge = document.createElement("div");
  badge.textContent = "dompogo: click to place (Esc to cancel)";
  badge.style.cssText = [
    "display: none",
    "position: fixed",
    "top: 12px",
    "left: 50%",
    "transform: translateX(-50%)",
    "padding: 6px 12px",
    "border-radius: 999px",
    "background: rgba(15, 23, 42, 0.92)",
    "color: #f8fafc",
    "border: 1px solid rgba(56, 189, 248, 0.7)",
    "font: 600 12px/1.2 system-ui, -apple-system, sans-serif",
    "letter-spacing: 0.01em",
    "box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35)",
    "pointer-events: none",
  ].join(";");
  host.appendChild(badge);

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
    "font: 600 12px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace",
    "letter-spacing: 0.01em",
    "pointer-events: none",
    "white-space: nowrap",
  ].join(";");
  host.appendChild(hud);

  const mountTarget = document.documentElement;
  mountTarget.appendChild(host);

  const ctx = canvas.getContext("2d");

  function syncCanvasSize(): { width: number; height: number } {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.max(1, Math.round(width * dpr));
    const targetH = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return { width, height };
  }

  function isTopLayer(): boolean {
    try {
      return host.matches(":popover-open");
    } catch {
      return false;
    }
  }

  function promoteTopLayer(): boolean {
    try {
      if (isTopLayer()) {
        host.hidePopover();
      }
      host.showPopover();
    } catch {
      return false;
    }
    return isTopLayer();
  }

  function setPlacementMode(active: boolean): void {
    badge.style.display = active ? "block" : "none";
    host.style.pointerEvents = active ? "auto" : "none";
    host.style.cursor = active ? "crosshair" : "";
  }

  function setDebugState(state: DompogoDebugState): void {
    if (!debugState) {
      return;
    }
    host.setAttribute("data-dompogo-state", JSON.stringify(state));
  }

  let lastFrameAt = 0;
  let smoothedFps = 60;
  let lastHudAt = 0;

  function render(
    snapshot: PogoSnapshot,
    terrain: ReadonlyArray<TerrainRect>,
    wasm: "ready" | "error",
    spawnDebug: SpawnDebugInfo,
    debugView?: OverlayDebugView,
  ): void {
    const { width, height } = syncCanvasSize();
    const now = performance.now();
    if (lastFrameAt > 0 && now > lastFrameAt) {
      const instantFps = 1000 / (now - lastFrameAt);
      smoothedFps = smoothedFps * 0.9 + instantFps * 0.1;
    }
    lastFrameAt = now;
    if (now - lastHudAt >= 100) {
      lastHudAt = now;
      const modeText = debugView?.mode === "aabb" ? "AABB (naive)" : "OBB";
      const fpsText = Math.round(smoothedFps);
      hud.textContent = `dompogo | ${modeText} | ${terrain.length} colliders | ${snapshot.grounded ? "grounded" : "air"} | ${fpsText} fps | [1] AABB [2] OBB [3] debug`;
    }
    const highlight = debugView?.showAabb === true;
    if (ctx) {
      ctx.clearRect(0, 0, width, height);

      ctx.lineWidth = highlight ? 1.5 : 1;
      for (const rect of terrain) {
        const angle = rect.angleRad ?? 0;
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        ctx.save();
        ctx.translate(centerX, centerY);
        if (angle !== 0) {
          ctx.rotate(angle);
        }
        ctx.setLineDash([]);
        ctx.strokeStyle = highlight
          ? "rgba(56, 189, 248, 0.8)"
          : "rgba(56, 189, 248, 0.28)";
        ctx.fillStyle = highlight
          ? "rgba(56, 189, 248, 0.12)"
          : "rgba(56, 189, 248, 0.06)";
        ctx.fillRect(-rect.width / 2, -rect.height / 2, rect.width, rect.height);
        ctx.strokeRect(-rect.width / 2, -rect.height / 2, rect.width, rect.height);
        if (highlight && angle !== 0) {
          ctx.strokeStyle = "#fbbf24";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(0, -rect.height / 2 - 12);
          ctx.stroke();
        }
        ctx.restore();
        if (highlight && angle !== 0) {
          const absSin = Math.abs(Math.sin(angle));
          const absCos = Math.abs(Math.cos(angle));
          const halfW = (rect.width * absCos + rect.height * absSin) / 2;
          const halfH = (rect.width * absSin + rect.height * absCos) / 2;
          ctx.save();
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = "rgba(239, 68, 68, 0.95)";
          ctx.lineWidth = 1.5;
          ctx.strokeRect(
            centerX - halfW,
            centerY - halfH,
            halfW * 2,
            halfH * 2,
          );
          ctx.restore();
        }
      }
      ctx.setLineDash([]);
      ctx.lineWidth = 1;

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

    setDebugState({
      colliderRects: snapshot.colliderRects,
      colliders: snapshot.colliders,
      grounded: snapshot.grounded,
      placement: spawnDebug.placement,
      playerX: Math.round(snapshot.body.x * 100) / 100,
      playerY: Math.round(snapshot.body.y * 100) / 100,
      scrollY: window.scrollY,
      spawn: {
        x: Math.round(spawnDebug.spawn.x * 100) / 100,
        y: Math.round(spawnDebug.spawn.y * 100) / 100,
      },
      spawnKind: spawnDebug.spawnKind,
      topLayer: isTopLayer(),
      wasm,
    });
  }

  promoteTopLayer();

  return {
    destroy(): void {
      setPlacementMode(false);
      try {
        if (isTopLayer()) {
          host.hidePopover();
        }
      } catch {
      }
      host.remove();
    },
    host,
    isTopLayer,
    promoteTopLayer,
    render,
    setDebugState,
    setPlacementMode,
  };
}
