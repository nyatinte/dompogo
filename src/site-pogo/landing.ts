import {
  BONK_BOUNCE_RESTITUTION,
  BONK_MIN_NORMAL_SPEED,
  BONK_SPIN_DEG_PER_SEC,
  PIXELS_PER_METER,
} from "./constants";
import type { Point2D } from "./coords";

export type ContactPart = "head" | "body" | "stick";
export type LandingOutcome = "clean" | "ouch";

export function classifyLanding(contactPart: ContactPart): LandingOutcome {
  return contactPart === "stick" ? "clean" : "ouch";
}

export type LandingInput = {
  readonly angularVelocityDegPerSec: number;
  readonly bonkBounceRestitution?: number;
  readonly bonkSpinDegPerSec?: number;
  readonly contactOffset: Point2D;
  readonly contactPart: ContactPart;
  readonly normal: Point2D;
  readonly velocity: Point2D;
};

export type LandingResolution = {
  readonly angularVelocityDegPerSec: number;
  readonly outcome: LandingOutcome;
  readonly startBounceCycle: boolean;
  readonly velocity: Point2D;
};

function bonkVelocity(
  velocity: Point2D,
  normal: Point2D,
  restitution = BONK_BOUNCE_RESTITUTION,
): Point2D {
  const normalSpeed = velocity.x * normal.x + velocity.y * normal.y;
  const incoming = Math.min(0, normalSpeed);
  const minNormal = BONK_MIN_NORMAL_SPEED * PIXELS_PER_METER;
  const speed = Math.max(minNormal, -restitution * incoming);
  return {
    x: speed * normal.x,
    y: speed * normal.y,
  };
}

function bonkSpinDegPerSec(input: LandingInput): number {
  const cross =
    input.contactOffset.x * input.normal.y -
    input.contactOffset.y * input.normal.x;
  const torqueSign = Math.sign(cross);
  const spinSign =
    torqueSign !== 0
      ? torqueSign
      : -Math.sign(input.angularVelocityDegPerSec) || 1;
  return spinSign * (input.bonkSpinDegPerSec ?? BONK_SPIN_DEG_PER_SEC);
}

export function resolveLanding(input: LandingInput): LandingResolution {
  const outcome = classifyLanding(input.contactPart);

  if (outcome === "clean") {
    return {
      angularVelocityDegPerSec: input.angularVelocityDegPerSec,
      outcome,
      startBounceCycle: true,
      velocity: input.velocity,
    };
  }

  return {
    angularVelocityDegPerSec: bonkSpinDegPerSec(input),
    outcome,
    startBounceCycle: false,
    velocity: bonkVelocity(
      input.velocity,
      input.normal,
      input.bonkBounceRestitution,
    ),
  };
}
