import { expect, test } from "@playwright/test";
import {
  binarize,
  compileContours,
  marchingSquares,
  orientPolylines,
  simplifyPolyline,
} from "../src/contour/contour";
import type { ContourParams, PixelSource, Polyline, Vec2 } from "../src/contour/types";

type Rgba = readonly [number, number, number, number?];

const LIGHT: Rgba = [235, 235, 235, 255];
const DARK: Rgba = [20, 20, 20, 255];
const CLEAR_DARK: Rgba = [10, 10, 10, 0];
const GRID_CELL_WORLD = 20;

function makePixels(
  width: number,
  height: number,
  fill: (x: number, y: number) => Rgba,
): PixelSource {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a = 255] = fill(x, y);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }
  return { data, width, height };
}

function makeParams(overrides: Partial<ContourParams>): ContourParams {
  return {
    gridWidth: 64,
    gridHeight: 36,
    mode: "luminance",
    threshold: 140,
    invert: false,
    blurRadius: 0,
    dilateRadius: 0,
    simplifyEpsilon: 1,
    minPerimeter: 24,
    minVertices: 4,
    ...overrides,
  };
}

function makeRectanglePixels(
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): PixelSource {
  return makePixels(width, height, (x, y) =>
    x >= x0 && x <= x1 && y >= y0 && y <= y1 ? DARK : LIGHT,
  );
}

function polylineSegments(polyline: Polyline): Array<{ a: Vec2; b: Vec2 }> {
  const points = polyline.points;
  const count = polyline.closed ? points.length : points.length - 1;
  const segments: Array<{ a: Vec2; b: Vec2 }> = [];
  for (let i = 0; i < count; i += 1) {
    segments.push({ a: points[i], b: points[(i + 1) % points.length] });
  }
  return segments;
}

function topEdgeNormalY(polyline: Polyline): number {
  const minY = Math.min(...polyline.points.map((point) => point.y));
  let best: { length: number; normalY: number } = {
    length: 0,
    normalY: Number.NaN,
  };
  for (const segment of polylineSegments(polyline)) {
    if (
      Math.abs(segment.a.y - minY) > 1 ||
      Math.abs(segment.b.y - minY) > 1
    ) {
      continue;
    }
    const dx = segment.b.x - segment.a.x;
    const dy = segment.b.y - segment.a.y;
    const length = Math.hypot(dx, dy);
    if (length > best.length) {
      best = { length, normalY: -dx / length };
    }
  }
  return best.normalY;
}

function segmentsIntersect(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2,
): boolean {
  const cross = (p: Vec2, q: Vec2, r: Vec2): number =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(b1, b2, a1);
  const d2 = cross(b1, b2, a2);
  const d3 = cross(a1, a2, b1);
  const d4 = cross(a1, a2, b2);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

test("binarize applies luminance threshold, alpha air, invert, and border", () => {
  const width = 16;
  const height = 12;
  const pixels = makePixels(width, height, (x, y) => {
    if (x === 0) {
      return DARK;
    }
    if (x >= 4 && x <= 9 && y >= 3 && y <= 7) {
      return [40, 40, 40, 255];
    }
    if (x === 12 && y === 2) {
      return CLEAR_DARK;
    }
    return LIGHT;
  });
  const base = makeParams({ gridWidth: width, gridHeight: height });
  const mask = binarize(pixels, base);
  expect(mask[4 * width + 5]).toBe(1);
  expect(mask[1 * width + 1]).toBe(0);
  expect(mask[2 * width + 12]).toBe(0);
  expect(mask[5 * width + 0]).toBe(0);

  const inverted = binarize(pixels, { ...base, invert: true });
  expect(inverted[4 * width + 5]).toBe(0);
  expect(inverted[1 * width + 1]).toBe(1);
  expect(inverted[2 * width + 12]).toBe(0);
  expect(inverted[5 * width + 0]).toBe(0);
});

test("filled rectangle yields one closed loop with matching world bounding box", () => {
  const pixels = makeRectanglePixels(64, 36, 10, 8, 30, 22);
  const result = compileContours(pixels, makeParams({}));
  expect(result.rawPolylines).toHaveLength(1);
  expect(result.rawPolylines[0].closed).toBe(true);
  expect(result.polylines).toHaveLength(1);
  const loop = result.polylines[0];
  expect(loop.closed).toBe(true);
  expect(result.segmentCount).toBe(loop.points.length);

  const xs = loop.points.map((point) => point.x);
  const ys = loop.points.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const tolerance = GRID_CELL_WORLD;
  expect(Math.abs(minX - (10 - 0.5) * GRID_CELL_WORLD)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(maxX - (30 + 0.5) * GRID_CELL_WORLD)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(minY - (8 - 0.5) * GRID_CELL_WORLD)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(maxY - (22 + 0.5) * GRID_CELL_WORLD)).toBeLessThanOrEqual(tolerance);
});

test("orientPolylines points the rectangle top edge normal into air", () => {
  const pixels = makeRectanglePixels(64, 36, 10, 8, 30, 22);
  const result = compileContours(pixels, makeParams({}));
  expect(result.polylines).toHaveLength(1);
  expect(topEdgeNormalY(result.polylines[0])).toBeLessThan(-0.9);

  const reversed = result.rawPolylines.map((polyline) => ({
    points: polyline.points.slice().reverse(),
    closed: polyline.closed,
  }));
  const oriented = orientPolylines(reversed, result.mask, 64, 36);
  expect(oriented).toHaveLength(1);
  expect(topEdgeNormalY(oriented[0])).toBeLessThan(-0.9);
});

test("a single-pixel speck is dropped by minPerimeter", () => {
  const pixels = makePixels(64, 36, (x, y) =>
    x === 20 && y === 18 ? DARK : LIGHT,
  );
  const result = compileContours(
    pixels,
    makeParams({ minPerimeter: 80, minVertices: 4 }),
  );
  expect(result.rawPolylines).toHaveLength(1);
  expect(result.polylines).toHaveLength(0);
});

test("simplifyPolyline reduces a staircase diagonal to few points", () => {
  const staircase: Array<Vec2> = [{ x: 0, y: 0 }];
  for (let i = 0; i < 10; i += 1) {
    staircase.push({ x: i + 1, y: i });
    staircase.push({ x: i + 1, y: i + 1 });
  }
  const simplified = simplifyPolyline(staircase, 0.8, false);
  expect(simplified.length).toBeLessThanOrEqual(4);
  expect(simplified[0]).toEqual({ x: 0, y: 0 });
  expect(simplified[simplified.length - 1]).toEqual({ x: 10, y: 10 });
});

test("saddle checkerboard cells do not self-intersect", () => {
  const patterns = [
    new Uint8Array([1, 0, 0, 1]),
    new Uint8Array([0, 1, 1, 0]),
  ];
  for (const mask of patterns) {
    const segments = marchingSquares(mask, 2, 2);
    expect(segments).toHaveLength(2);
    expect(
      segmentsIntersect(
        segments[0].a,
        segments[0].b,
        segments[1].a,
        segments[1].b,
      ),
    ).toBe(false);
  }
});

test("a ramp yields a sloped top segment facing air", () => {
  const pixels = makePixels(64, 36, (x, y) => {
    if (x < 10 || x > 44) {
      return LIGHT;
    }
    const top = Math.round(28 - (x - 10) * 0.5);
    return y >= top && y <= 32 ? DARK : LIGHT;
  });
  const result = compileContours(
    pixels,
    makeParams({ simplifyEpsilon: 12, minPerimeter: 24 }),
  );
  expect(result.polylines).toHaveLength(1);
  const sloped = polylineSegments(result.polylines[0]).find((segment) => {
    const dx = segment.b.x - segment.a.x;
    const dy = segment.b.y - segment.a.y;
    const length = Math.hypot(dx, dy);
    return dx > 40 && dy < -10 && -dx / length < -0.5;
  });
  expect(sloped).toBeDefined();
});
