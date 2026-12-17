import type { DebugRenderBuffers, World } from "@dimforge/rapier2d";
import type { ContourResult, Polyline, Vec2 } from "../contour/types";
import { WORLD_HEIGHT, WORLD_WIDTH } from "../contour/types";
import type { PogoSnapshot } from "./pogo";

export type LayerState = {
  image: boolean;
  mask: boolean;
  raw: boolean;
  simplified: boolean;
  debugRender: boolean;
  normals: boolean;
  playerDebug: boolean;
};

export const DEFAULT_LAYERS: LayerState = {
  debugRender: false,
  image: true,
  mask: true,
  normals: false,
  playerDebug: true,
  raw: false,
  simplified: true,
};

export type PlayerElements = {
  root: HTMLElement;
  stick: HTMLElement;
  tip: HTMLElement;
};

export function updatePlayerDom(
  elements: PlayerElements,
  snapshot: PogoSnapshot,
  stickLength: number,
): void {
  const length = Math.max(4, stickLength - snapshot.compression);
  elements.root.style.transform = `translate3d(${snapshot.pos.x}px, ${snapshot.pos.y}px, 0) rotate(${snapshot.angle}rad)`;
  elements.stick.style.transform = `scaleY(${length / stickLength})`;
  elements.tip.style.transform = `translate3d(0, ${length}px, 0)`;
}

export function drawMask(
  canvas: HTMLCanvasElement,
  result: ContourResult,
): void {
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  const { mask, gridWidth, gridHeight } = result;
  const cells = document.createElement("canvas");
  cells.width = gridWidth;
  cells.height = gridHeight;
  const cellContext = cells.getContext("2d");
  if (!cellContext) {
    return;
  }
  const image = cellContext.createImageData(gridWidth, gridHeight);
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i]) {
      continue;
    }
    image.data[i * 4] = 249;
    image.data[i * 4 + 1] = 115;
    image.data[i * 4 + 2] = 22;
    image.data[i * 4 + 3] = 130;
  }
  cellContext.putImageData(image, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = false;
  context.drawImage(cells, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);
}

function strokePolyline(
  context: CanvasRenderingContext2D,
  polyline: Polyline,
  color: string,
  width: number,
): void {
  const points = polyline.points;
  if (points.length < 2) {
    return;
  }
  context.beginPath();
  context.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) {
    context.lineTo(points[i].x, points[i].y);
  }
  if (polyline.closed) {
    context.closePath();
  }
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
}

function drawNormals(
  context: CanvasRenderingContext2D,
  polyline: Polyline,
): void {
  const points = polyline.points;
  const edges = polyline.closed ? points.length : points.length - 1;
  context.strokeStyle = "#eab308";
  context.lineWidth = 1.5;
  context.beginPath();
  for (let i = 0; i < edges; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) {
      continue;
    }
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const nx = dy / length;
    const ny = -dx / length;
    context.moveTo(mx, my);
    context.lineTo(mx + nx * 10, my + ny * 10);
  }
  context.stroke();
}

function drawPlayerDebug(
  context: CanvasRenderingContext2D,
  snapshot: PogoSnapshot,
  config: { maxGripAngle: number; headRadius: number; tipRadius: number; stickLength: number },
): void {
  const { pos, tip, angle, groundNormal } = snapshot;
  const up = { x: Math.sin(angle), y: -Math.cos(angle) };
  context.lineWidth = 1.5;
  context.strokeStyle = "#d946ef";
  context.beginPath();
  context.arc(tip.x, tip.y, config.tipRadius, 0, Math.PI * 2);
  context.stroke();
  context.strokeStyle = "#2563eb";
  context.beginPath();
  context.arc(pos.x, pos.y, config.headRadius, 0, Math.PI * 2);
  context.stroke();
  context.strokeStyle = "#16a34a";
  context.beginPath();
  context.moveTo(pos.x, pos.y);
  context.lineTo(pos.x + up.x * config.stickLength, pos.y + up.y * config.stickLength);
  context.stroke();
  if (!groundNormal) {
    return;
  }
  const normalOrigin: Vec2 = { x: tip.x, y: tip.y };
  context.strokeStyle = "#2563eb";
  context.beginPath();
  context.moveTo(normalOrigin.x, normalOrigin.y);
  context.lineTo(
    normalOrigin.x + groundNormal.x * 42,
    normalOrigin.y + groundNormal.y * 42,
  );
  context.stroke();
  context.strokeStyle = "#f97316";
  context.beginPath();
  for (const sign of [-1, 1]) {
    const fan = config.maxGripAngle * sign;
    const cos = Math.cos(fan);
    const sin = Math.sin(fan);
    const rx = groundNormal.x * cos - groundNormal.y * sin;
    const ry = groundNormal.x * sin + groundNormal.y * cos;
    context.moveTo(normalOrigin.x, normalOrigin.y);
    context.lineTo(normalOrigin.x + rx * 34, normalOrigin.y + ry * 34);
  }
  context.stroke();
}

export type DebugDrawInput = {
  readonly canvas: HTMLCanvasElement;
  readonly contours: ContourResult | null;
  readonly snapshot: PogoSnapshot | null;
  readonly world: World | null;
  readonly layers: LayerState;
  readonly fps: number;
  readonly config: {
    maxGripAngle: number;
    headRadius: number;
    tipRadius: number;
    stickLength: number;
  };
};

export function drawDebug(input: DebugDrawInput): void {
  const context = input.canvas.getContext("2d");
  if (!context) {
    return;
  }
  context.clearRect(0, 0, input.canvas.width, input.canvas.height);
  const contours = input.contours;
  if (contours) {
    if (input.layers.raw) {
      for (const polyline of contours.rawPolylines) {
        strokePolyline(context, polyline, "#94a3b8", 1);
      }
    }
    if (input.layers.simplified) {
      context.lineWidth = 2;
      for (const polyline of contours.polylines) {
        strokePolyline(context, polyline, "#06b6d4", 2);
      }
    }
    if (input.layers.normals) {
      for (const polyline of contours.polylines) {
        drawNormals(context, polyline);
      }
    }
  }
  if (input.layers.debugRender && input.world) {
    const buffers: DebugRenderBuffers = input.world.debugRender();
    const vertices = buffers.vertices;
    context.strokeStyle = "#ef4444";
    context.lineWidth = 1.5;
    context.beginPath();
    for (let i = 0; i + 3 < vertices.length; i += 4) {
      context.moveTo(vertices[i], vertices[i + 1]);
      context.lineTo(vertices[i + 2], vertices[i + 3]);
    }
    context.stroke();
  }
  const snapshot = input.snapshot;
  if (input.layers.playerDebug && snapshot) {
    drawPlayerDebug(context, snapshot, input.config);
  }
  const lines = snapshot
    ? [
        `state ${snapshot.state}`,
        `charge ${(snapshot.charge * 100).toFixed(0)}%  compression ${snapshot.compression.toFixed(1)}`,
        `vel ${snapshot.vel.x.toFixed(0)}, ${snapshot.vel.y.toFixed(0)}`,
        `angle ${((snapshot.angle * 180) / Math.PI).toFixed(1)}deg  fps ${input.fps.toFixed(0)}`,
      ]
    : ["loading..."];
  context.font = "14px ui-monospace, SFMono-Regular, Menlo, monospace";
  context.fillStyle = "rgba(255,255,255,0.78)";
  context.fillRect(8, WORLD_HEIGHT - 8 - lines.length * 18 - 8, 330, lines.length * 18 + 8);
  context.fillStyle = "#0f172a";
  lines.forEach((line, index) => {
    context.fillText(line, 16, WORLD_HEIGHT - 8 - (lines.length - index) * 18 + 4);
  });
}
