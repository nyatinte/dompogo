import {
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type ContourParams,
  type ContourResult,
  type PixelSource,
  type Polyline,
  type Vec2,
} from "./types";

export type Segment = {
  readonly a: Vec2;
  readonly b: Vec2;
};

const ORIENT_SAMPLES = 12;
const ORIENT_OFFSET_CELLS = 1.5;
const MIN_ALPHA = 16;

function boxBlur(
  lum: Float32Array,
  width: number,
  height: number,
  radius: number,
): Float32Array {
  const windowSize = radius * 2 + 1;
  const horizontal = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let dx = -radius; dx <= radius; dx += 1) {
        const sx = Math.min(width - 1, Math.max(0, x + dx));
        sum += lum[row + sx];
      }
      horizontal[row + x] = sum / windowSize;
    }
  }
  const blurred = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const sy = Math.min(height - 1, Math.max(0, y + dy));
        sum += horizontal[sy * width + x];
      }
      blurred[y * width + x] = sum / windowSize;
    }
  }
  return blurred;
}

function dilate(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const horizontal = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        const sx = Math.min(width - 1, Math.max(0, x + dx));
        if (mask[row + sx]) {
          horizontal[row + x] = 1;
          break;
        }
      }
    }
  }
  const dilated = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        const sy = Math.min(height - 1, Math.max(0, y + dy));
        if (horizontal[sy * width + x]) {
          dilated[y * width + x] = 1;
          break;
        }
      }
    }
  }
  return dilated;
}

function sobelMagnitude(
  lum: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
): number {
  const x0 = Math.max(0, x - 1);
  const x2 = Math.min(width - 1, x + 1);
  const y0 = Math.max(0, y - 1);
  const y2 = Math.min(height - 1, y + 1);
  const tl = lum[y0 * width + x0];
  const tc = lum[y0 * width + x];
  const tr = lum[y0 * width + x2];
  const ml = lum[y * width + x0];
  const mr = lum[y * width + x2];
  const bl = lum[y2 * width + x0];
  const bc = lum[y2 * width + x];
  const br = lum[y2 * width + x2];
  const gx = tr + 2 * mr + br - (tl + 2 * ml + bl);
  const gy = bl + 2 * bc + br - (tl + 2 * tc + tr);
  return Math.hypot(gx, gy);
}

// Page background = most common luminance, so solids are whatever stands out from it.
export function dominantLuminance(lum: Float32Array): number {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < lum.length; i += 1) {
    histogram[Math.max(0, Math.min(255, Math.round(lum[i])))] += 1;
  }
  let best = 0;
  for (let value = 1; value < 256; value += 1) {
    if (histogram[value] > histogram[best]) {
      best = value;
    }
  }
  return best;
}

export function binarize(
  pixels: PixelSource,
  params: ContourParams,
): Uint8Array {
  const width = params.gridWidth;
  const height = params.gridHeight;
  const count = width * height;
  const data = pixels.data;
  let lum: Float32Array = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const offset = i * 4;
    if (data[offset + 3] < MIN_ALPHA) {
      lum[i] = 255;
    } else {
      lum[i] =
        0.2126 * data[offset] +
        0.7152 * data[offset + 1] +
        0.0722 * data[offset + 2];
    }
  }
  if (params.blurRadius > 0) {
    lum = boxBlur(lum, width, height, params.blurRadius);
  }
  const background =
    params.mode === "contrast" ? dominantLuminance(lum) : 0;
  let mask: Uint8Array = new Uint8Array(count);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (data[index * 4 + 3] < MIN_ALPHA) {
        continue;
      }
      const solid =
        params.mode === "sobel"
          ? sobelMagnitude(lum, width, height, x, y) >= params.threshold
          : params.mode === "contrast"
            ? Math.abs(lum[index] - background) >= params.threshold
            : lum[index] < params.threshold;
      mask[index] = (params.invert ? !solid : solid) ? 1 : 0;
    }
  }
  if (params.dilateRadius > 0) {
    mask = dilate(mask, width, height, params.dilateRadius);
    for (let i = 0; i < count; i += 1) {
      if (data[i * 4 + 3] < MIN_ALPHA) {
        mask[i] = 0;
      }
    }
  }
  for (let x = 0; x < width; x += 1) {
    mask[x] = 0;
    mask[(height - 1) * width + x] = 0;
  }
  for (let y = 0; y < height; y += 1) {
    mask[y * width] = 0;
    mask[y * width + width - 1] = 0;
  }
  return mask;
}

export function marchingSquares(
  mask: Uint8Array,
  width: number,
  height: number,
): Array<Segment> {
  const segments: Array<Segment> = [];
  for (let y = 0; y < height - 1; y += 1) {
    const row = y * width;
    const nextRow = row + width;
    for (let x = 0; x < width - 1; x += 1) {
      const tl = mask[row + x] ? 1 : 0;
      const tr = mask[row + x + 1] ? 1 : 0;
      const br = mask[nextRow + x + 1] ? 1 : 0;
      const bl = mask[nextRow + x] ? 1 : 0;
      const code = tl | (tr << 1) | (br << 2) | (bl << 3);
      if (code === 0 || code === 15) {
        continue;
      }
      const top = { x: x + 0.5, y };
      const right = { x: x + 1, y: y + 0.5 };
      const bottom = { x: x + 0.5, y: y + 1 };
      const left = { x, y: y + 0.5 };
      // Binary corners average 0.5, so saddles connect through a solid center and stay uncrossed.
      switch (code) {
        case 1:
          segments.push({ a: top, b: left });
          break;
        case 2:
          segments.push({ a: right, b: top });
          break;
        case 3:
          segments.push({ a: right, b: left });
          break;
        case 4:
          segments.push({ a: bottom, b: right });
          break;
        case 5:
          segments.push({ a: top, b: right }, { a: bottom, b: left });
          break;
        case 6:
          segments.push({ a: bottom, b: top });
          break;
        case 7:
          segments.push({ a: bottom, b: left });
          break;
        case 8:
          segments.push({ a: left, b: bottom });
          break;
        case 9:
          segments.push({ a: top, b: bottom });
          break;
        case 10:
          segments.push({ a: left, b: top }, { a: right, b: bottom });
          break;
        case 11:
          segments.push({ a: right, b: bottom });
          break;
        case 12:
          segments.push({ a: left, b: right });
          break;
        case 13:
          segments.push({ a: top, b: right });
          break;
        case 14:
          segments.push({ a: left, b: top });
          break;
        default:
          break;
      }
    }
  }
  return segments;
}

function pointKey(point: Vec2): string {
  return `${Math.round(point.x * 2)},${Math.round(point.y * 2)}`;
}

export function chainSegments(
  segments: ReadonlyArray<Segment>,
): Array<Polyline> {
  const incident = new Map<string, Array<number>>();
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    const keys = [pointKey(segment.a), pointKey(segment.b)];
    for (const key of keys) {
      const list = incident.get(key);
      if (list) {
        list.push(i);
      } else {
        incident.set(key, [i]);
      }
    }
  }
  const visited = new Uint8Array(segments.length);
  const nextUnvisited = (key: string): number => {
    const list = incident.get(key);
    if (!list) {
      return -1;
    }
    for (const index of list) {
      if (!visited[index]) {
        return index;
      }
    }
    return -1;
  };
  const polylines: Array<Polyline> = [];
  for (let i = 0; i < segments.length; i += 1) {
    if (visited[i]) {
      continue;
    }
    visited[i] = 1;
    const first = segments[i];
    const points: Array<Vec2> = [first.a, first.b];
    const startKey = pointKey(first.a);
    let closed = false;
    for (;;) {
      const tail = points[points.length - 1];
      const key = pointKey(tail);
      const nextIndex = nextUnvisited(key);
      if (nextIndex < 0) {
        break;
      }
      visited[nextIndex] = 1;
      const segment = segments[nextIndex];
      const other = pointKey(segment.a) === key ? segment.b : segment.a;
      if (pointKey(other) === startKey) {
        closed = true;
        break;
      }
      points.push(other);
    }
    let result = points;
    if (!closed) {
      const front: Array<Vec2> = [];
      let head = points[0];
      for (;;) {
        const key = pointKey(head);
        const nextIndex = nextUnvisited(key);
        if (nextIndex < 0) {
          break;
        }
        visited[nextIndex] = 1;
        const segment = segments[nextIndex];
        const other = pointKey(segment.a) === key ? segment.b : segment.a;
        front.push(other);
        head = other;
      }
      if (front.length > 0) {
        result = front.reverse().concat(points);
      }
    }
    polylines.push({ points: result, closed });
  }
  return polylines;
}

function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) {
    return Math.hypot(point.x - a.x, point.y - a.y);
  }
  const t = Math.max(
    0,
    Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq),
  );
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function simplifyOpen(
  points: ReadonlyArray<Vec2>,
  epsilon: number,
): Array<Vec2> {
  const count = points.length;
  if (count <= 2) {
    return points.slice();
  }
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const stack: Array<[number, number]> = [[0, count - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop() as [number, number];
    let maxDistance = -1;
    let maxIndex = -1;
    const a = points[start];
    const b = points[end];
    for (let i = start + 1; i < end; i += 1) {
      const distance = distanceToSegment(points[i], a, b);
      if (distance > maxDistance) {
        maxDistance = distance;
        maxIndex = i;
      }
    }
    if (maxIndex >= 0 && maxDistance > epsilon) {
      keep[maxIndex] = 1;
      stack.push([start, maxIndex], [maxIndex, end]);
    }
  }
  const out: Array<Vec2> = [];
  for (let i = 0; i < count; i += 1) {
    if (keep[i]) {
      out.push(points[i]);
    }
  }
  return out;
}

export function simplifyPolyline(
  points: ReadonlyArray<Vec2>,
  epsilon: number,
  closed: boolean,
): Array<Vec2> {
  if (points.length <= 2) {
    return points.slice();
  }
  if (!closed) {
    return simplifyOpen(points, epsilon);
  }
  let farA = 0;
  let farB = 1;
  let maxDistanceSq = -1;
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const dx = points[i].x - points[j].x;
      const dy = points[i].y - points[j].y;
      const distanceSq = dx * dx + dy * dy;
      if (distanceSq > maxDistanceSq) {
        maxDistanceSq = distanceSq;
        farA = i;
        farB = j;
      }
    }
  }
  if (maxDistanceSq <= 0) {
    return points.slice();
  }
  const chainOne: Array<Vec2> = [];
  for (let i = farA; i <= farB; i += 1) {
    chainOne.push(points[i]);
  }
  const chainTwo: Array<Vec2> = [];
  for (let i = farB; i < points.length; i += 1) {
    chainTwo.push(points[i]);
  }
  for (let i = 0; i <= farA; i += 1) {
    chainTwo.push(points[i]);
  }
  const simplifiedOne = simplifyOpen(chainOne, epsilon);
  const simplifiedTwo = simplifyOpen(chainTwo, epsilon);
  return simplifiedOne.slice(0, -1).concat(simplifiedTwo.slice(0, -1));
}

function pointToGrid(
  point: Vec2,
  gridWidth: number,
  gridHeight: number,
  worldWidth: number,
  worldHeight: number,
): Vec2 {
  return {
    x: (point.x * gridWidth) / worldWidth,
    y: (point.y * gridHeight) / worldHeight,
  };
}

function readMask(
  mask: Uint8Array,
  width: number,
  height: number,
  gx: number,
  gy: number,
): number {
  const x = Math.round(gx);
  const y = Math.round(gy);
  if (x < 0 || y < 0 || x >= width || y >= height) {
    return 0;
  }
  return mask[y * width + x] ? 1 : 0;
}

export function orientPolylines(
  polylines: ReadonlyArray<Polyline>,
  mask: Uint8Array,
  gridWidth: number,
  gridHeight: number,
  worldWidth: number = WORLD_WIDTH,
  worldHeight: number = WORLD_HEIGHT,
): Array<Polyline> {
  const oriented: Array<Polyline> = [];
  for (const polyline of polylines) {
    const gridPoints = polyline.points.map((point) =>
      pointToGrid(point, gridWidth, gridHeight, worldWidth, worldHeight),
    );
    const count = gridPoints.length;
    const segmentCount = polyline.closed ? count : count - 1;
    let airVotes = 0;
    let solidVotes = 0;
    if (segmentCount > 0) {
      const step = Math.max(1, Math.ceil(segmentCount / ORIENT_SAMPLES));
      for (let i = 0; i < segmentCount; i += step) {
        const a = gridPoints[i];
        const b = gridPoints[(i + 1) % count];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        if (length === 0) {
          continue;
        }
        const sampleX = (a.x + b.x) / 2 + (dy / length) * ORIENT_OFFSET_CELLS;
        const sampleY = (a.y + b.y) / 2 + (-dx / length) * ORIENT_OFFSET_CELLS;
        if (readMask(mask, gridWidth, gridHeight, sampleX, sampleY) === 0) {
          airVotes += 1;
        } else {
          solidVotes += 1;
        }
      }
    }
    if (solidVotes > airVotes) {
      oriented.push({
        points: polyline.points.slice().reverse(),
        closed: polyline.closed,
      });
    } else {
      oriented.push(polyline);
    }
  }
  return oriented;
}

function polylinePerimeter(polyline: Polyline): number {
  const points = polyline.points;
  if (points.length < 2) {
    return 0;
  }
  const edges = polyline.closed ? points.length : points.length - 1;
  let total = 0;
  for (let i = 0; i < edges; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

export function compileContours(
  pixels: PixelSource,
  params: ContourParams,
): ContourResult {
  const binarizeStart = performance.now();
  const mask = binarize(pixels, params);
  const binarizeEnd = performance.now();

  const segments = marchingSquares(mask, params.gridWidth, params.gridHeight);
  const marchingEnd = performance.now();

  const worldWidth = params.worldWidth ?? WORLD_WIDTH;
  const worldHeight = params.worldHeight ?? WORLD_HEIGHT;
  const scaleX = worldWidth / params.gridWidth;
  const scaleY = worldHeight / params.gridHeight;
  const rawPolylines: Array<Polyline> = chainSegments(segments).map(
    (polyline) => ({
      points: polyline.points.map((point) => ({
        x: point.x * scaleX,
        y: point.y * scaleY,
      })),
      closed: polyline.closed,
    }),
  );

  const kept = rawPolylines.filter(
    (polyline) =>
      polyline.points.length >= params.minVertices &&
      polylinePerimeter(polyline) >= params.minPerimeter,
  );
  const chainEnd = performance.now();

  const simplified: Array<Polyline> = [];
  for (const polyline of kept) {
    const points = simplifyPolyline(
      polyline.points,
      params.simplifyEpsilon,
      polyline.closed,
    );
    const minPoints = polyline.closed ? 3 : 2;
    if (points.length >= minPoints) {
      simplified.push({ points, closed: polyline.closed });
    }
  }
  const polylines = orientPolylines(
    simplified,
    mask,
    params.gridWidth,
    params.gridHeight,
    worldWidth,
    worldHeight,
  );
  const simplifyEnd = performance.now();

  let segmentCount = 0;
  for (const polyline of polylines) {
    segmentCount += polyline.closed
      ? polyline.points.length
      : Math.max(0, polyline.points.length - 1);
  }

  return {
    mask,
    gridWidth: params.gridWidth,
    gridHeight: params.gridHeight,
    rawPolylines,
    polylines,
    segmentCount,
    timings: {
      binarizeMs: binarizeEnd - binarizeStart,
      marchingMs: marchingEnd - binarizeEnd,
      chainMs: chainEnd - marchingEnd,
      simplifyMs: simplifyEnd - chainEnd,
    },
  };
}

export function captureSource(
  source: CanvasImageSource,
  gridWidth: number,
  gridHeight: number,
): PixelSource {
  let context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(gridWidth, gridHeight);
    context = canvas.getContext("2d");
  } else {
    const canvas = document.createElement("canvas");
    canvas.width = gridWidth;
    canvas.height = gridHeight;
    context = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!context) {
    throw new Error("2d canvas context unavailable");
  }
  context.drawImage(source, 0, 0, gridWidth, gridHeight);
  const image = context.getImageData(0, 0, gridWidth, gridHeight);
  return { data: image.data, width: gridWidth, height: gridHeight };
}

// Leftmost column (from 12% width) whose first solid cell has enough clear air above it.
export function pickSpawnFromMask(
  mask: Uint8Array,
  gridWidth: number,
  gridHeight: number,
  worldWidth: number,
  worldHeight: number,
  headroom: number,
): Vec2 | null {
  const cellW = worldWidth / gridWidth;
  const cellH = worldHeight / gridHeight;
  const minRow = Math.ceil(headroom / cellH);
  for (let gx = Math.floor(gridWidth * 0.12); gx < gridWidth - 2; gx += 2) {
    for (let gy = 0; gy < gridHeight; gy += 1) {
      if (!mask[gy * gridWidth + gx]) {
        continue;
      }
      if (gy >= minRow) {
        return { x: (gx + 0.5) * cellW, y: gy * cellH };
      }
      break;
    }
  }
  return null;
}
