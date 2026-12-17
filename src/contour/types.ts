export type Vec2 = { readonly x: number; readonly y: number };

export type BinarizeMode = "luminance" | "sobel" | "contrast";

export type ContourParams = {
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly mode: BinarizeMode;
  readonly threshold: number;
  readonly invert: boolean;
  readonly blurRadius: number;
  readonly dilateRadius: number;
  readonly simplifyEpsilon: number;
  readonly minPerimeter: number;
  readonly minVertices: number;
  readonly worldWidth?: number;
  readonly worldHeight?: number;
};

export const WORLD_WIDTH = 1280;
export const WORLD_HEIGHT = 720;

export const DEFAULT_CONTOUR_PARAMS: ContourParams = {
  blurRadius: 1,
  dilateRadius: 0,
  gridHeight: 360,
  gridWidth: 640,
  invert: false,
  minPerimeter: 24,
  minVertices: 4,
  mode: "luminance",
  simplifyEpsilon: 2,
  threshold: 140,
};

export type PixelSource = {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
};

// World px, Y down. Oriented polylines: for each segment a->b the outward
// normal (dy, -dx)/len points into air (mask 0). This matches Rapier's
// PolylineFlags.ORIENTED rule (outward = right of segment direction in the
// numeric coordinates Rapier sees).
export type Polyline = {
  readonly points: ReadonlyArray<Vec2>;
  readonly closed: boolean;
};

export type ContourTimings = {
  readonly binarizeMs: number;
  readonly marchingMs: number;
  readonly chainMs: number;
  readonly simplifyMs: number;
};

export type ContourResult = {
  readonly mask: Uint8Array;
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly rawPolylines: ReadonlyArray<Polyline>;
  readonly polylines: ReadonlyArray<Polyline>;
  readonly segmentCount: number;
  readonly timings: ContourTimings;
};
