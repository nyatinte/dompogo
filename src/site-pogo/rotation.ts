import { ROTATION_MAX_DEG_PER_SEC } from "./constants";

export function stepAngularVelocity(
  inputDir: number,
  maxDegPerSec = ROTATION_MAX_DEG_PER_SEC,
): number {
  return Math.max(-1, Math.min(1, inputDir)) * maxDegPerSec;
}

export type StickLockResult = {
  readonly angularDegPerSec: number;
  readonly inputDir: number;
};

export function applyStickLock(
  angularDegPerSec: number,
  inputDir: number,
  velocity: { readonly x: number; readonly y: number },
  wallNormals: ReadonlyArray<{ readonly x: number; readonly y: number }>,
): StickLockResult {
  if (wallNormals.length === 0) {
    return { angularDegPerSec, inputDir };
  }
  const activeNormals = wallNormals.filter(
    (normal) => velocity.x * normal.x + velocity.y * normal.y < 0,
  );
  if (activeNormals.length === 0) {
    return { angularDegPerSec, inputDir };
  }
  const suppressInput = activeNormals.some(
    (normal) => normal.y > Math.abs(normal.x) || inputDir * normal.x < 0,
  );
  return {
    angularDegPerSec: 0,
    inputDir: suppressInput ? 0 : inputDir,
  };
}
