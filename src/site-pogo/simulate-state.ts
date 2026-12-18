import type { BoostState } from "./boost";
import { createBoostState } from "./boost";
import type { Point2D } from "./coords";
import type { BoostSparkEvent } from "./simulate-types";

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
  boostLaunchCount: number;
  boostSpark: BoostSparkEvent | null;
  ouchFlashRemainingMs: number;
  jumpTimerMs: number;
  reachedGoal: boolean;
  respawns: number;
  resetCount: number;
  physicsStepCount: number;
  appliedAngularDegPerSec: number;
  bonkSpinning: boolean;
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
    bonkSpinning: false,
    boostLaunchCount: 0,
    boostSpark: null,
    boostState: createBoostState(),
    chargeMs: 0,
    compressionPx: 0,
    contactRemainingMs: 0,
    groundNormal: null,
    impactSpeedPxPerSec: 0,
    launchOnRelease: false,
    ouchFlashRemainingMs: 0,
    jumpTimerMs: 0,
    phase: "air",
    physicsStepCount: 0,
    pressStartedAtMs: null,
    prevHeld: false,
    reachedGoal: false,
    releasedAtMs: null,
    resetCount: 0,
    respawns: 0,
    simTimeMs: 0,
    tipWasGrounded: false,
    torsoWasTouching: false,
  };
}
