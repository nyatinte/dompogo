import type { BoostState } from "./boost";
import { createBoostState } from "./boost";
import type { Point2D } from "./coords";

export type Phase = "air" | "charging";

export type SimulationState = {
  phase: Phase;
  simTimeMs: number;
  chargeMs: number;
  compressionPx: number;
  contactRemainingMs: number;
  impactSpeedPxPerSec: number;
  launchOnRelease: boolean;
  boostState: BoostState;
  previousLaunchBoosted: boolean;
  ouchFlashRemainingMs: number;
  respawns: number;
  resetCount: number;
  physicsStepCount: number;
  appliedAngularDegPerSec: number;
  groundNormal: Point2D | null;
  prevHeld: boolean;
  pressStartedAtMs: number | null;
  releasedAtMs: number | null;
  tipWasGrounded: boolean;
  torsoWasTouching: boolean;
};

export function createSimulationState(): SimulationState {
  return {
    appliedAngularDegPerSec: 0,
    boostState: createBoostState(),
    chargeMs: 0,
    compressionPx: 0,
    contactRemainingMs: 0,
    groundNormal: null,
    impactSpeedPxPerSec: 0,
    launchOnRelease: false,
    ouchFlashRemainingMs: 0,
    phase: "air",
    physicsStepCount: 0,
    previousLaunchBoosted: false,
    pressStartedAtMs: null,
    prevHeld: false,
    releasedAtMs: null,
    resetCount: 0,
    respawns: 0,
    simTimeMs: 0,
    tipWasGrounded: false,
    torsoWasTouching: false,
  };
}
