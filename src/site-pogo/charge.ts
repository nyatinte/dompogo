import {
  BODY_TO_TIP_PX,
  MAX_COMPRESSION_PX,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  SAFE_MIN_JOINT_LENGTH_PX,
  TIP_RADIUS,
  TORSO_GROUND_CLEARANCE_PX,
} from "./constants";
import { clamp, degToRad } from "./coords";
import type { PogoTunables } from "./tune";
import { defaultTunables } from "./tune";

export type JumpTiming = {
  readonly held: boolean;
  readonly pressStartedAtMs: number | null;
  readonly releasedAtMs: number | null;
};

export function computeContactDurationMs(
  impactSpeedPxPerSec: number,
  tune: PogoTunables = defaultTunables(),
): number {
  const impact = Math.max(0, impactSpeedPxPerSec);
  const scaled = (impact / 100) * tune.groundContactFallMsPer100PxPerSec;
  return Math.min(tune.groundContactMaxMs, tune.groundContactBaseMs + scaled);
}

export function computeContactChargeMs(
  timing: JumpTiming,
  contactStartMs: number,
  tune: PogoTunables = defaultTunables(),
): number {
  if (timing.pressStartedAtMs === null) {
    return 0;
  }
  if (timing.held) {
    return Math.max(0, contactStartMs - timing.pressStartedAtMs);
  }
  if (timing.releasedAtMs === null) {
    return 0;
  }
  if (timing.releasedAtMs < contactStartMs - tune.jumpPreLandingBufferMs) {
    return 0;
  }
  return Math.max(0, timing.releasedAtMs - timing.pressStartedAtMs);
}

export function computeChargeLevel(
  chargeMs: number,
  tune: PogoTunables = defaultTunables(),
): number {
  return Math.min(1, Math.max(0, chargeMs / tune.chargeFullMs));
}

export function computeCompressionPx(
  level: number,
  boosted: boolean,
  tune: PogoTunables = defaultTunables(),
): number {
  const target = boosted
    ? tune.boostCompressionPx
    : tune.unchargedCompressionPx +
      (tune.chargedCompressionPx - tune.unchargedCompressionPx) *
        clamp(level, 0, 1);
  return clamp(target, 0, MAX_COMPRESSION_PX);
}

export function safeMinJointLengthPx(alignDeg: number): number {
  const alignRad = degToRad(Math.abs(alignDeg));
  const cosA = Math.cos(alignRad);
  if (cosA <= 0.1) {
    return BODY_TO_TIP_PX;
  }
  const required =
    PLAYER_HEIGHT / 2 +
    ((PLAYER_WIDTH / 2) * Math.sin(alignRad) +
      TORSO_GROUND_CLEARANCE_PX -
      TIP_RADIUS) /
      cosA;
  return clamp(required, SAFE_MIN_JOINT_LENGTH_PX, BODY_TO_TIP_PX);
}
