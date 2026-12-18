import {
  OUCH_GLANCING_LINEAR_KEEP,
  PIXELS_PER_METER,
  REPORT_PX_PER_M,
  TIP_ALIGN_MAX_ANGLE_DEG,
} from "./constants";
import { slopeDegFromUpNormal, type Point2D } from "./coords";
import { defaultTunables, type PogoTunables } from "./tune";

export type ContactPart = "body" | "tip";
export type LandingOutcome = "clean" | "glancing" | "ouch";

export function classifyLanding(
  contactPart: ContactPart,
  alignmentAngleDeg: number,
  tipAlignMaxAngleDeg = TIP_ALIGN_MAX_ANGLE_DEG,
): LandingOutcome {
  if (contactPart === "body") {
    return "ouch";
  }
  if (Math.abs(alignmentAngleDeg) <= tipAlignMaxAngleDeg) {
    return "clean";
  }
  return "glancing";
}

export type LandingInput = {
  readonly alignmentAngleDeg: number;
  readonly angularVelocityDegPerSec: number;
  readonly charged: boolean;
  readonly contactPart: ContactPart;
  readonly normal: Point2D;
  readonly rotationInput: number;
  readonly velocity: Point2D;
};

export type LandingResolution = {
  readonly angularVelocityDegPerSec: number;
  readonly cancelBoost: boolean;
  readonly outcome: LandingOutcome;
  readonly startBounceCycle: boolean;
  readonly velocity: Point2D;
};

function tumbleDirection(input: LandingInput, tangentialSign: number): number {
  const inputSign = Math.sign(input.rotationInput);
  if (inputSign !== 0) {
    return inputSign;
  }
  return tangentialSign === 0 ? 1 : tangentialSign;
}

function failedLandingVelocity(
  velocity: Point2D,
  normal: Point2D,
  linearKeep: number,
  recoilRapierMPerSec: number,
): Point2D {
  const normalSpeed = velocity.x * normal.x + velocity.y * normal.y;
  const tangentX = velocity.x - normal.x * normalSpeed;
  const tangentY = velocity.y - normal.y * normalSpeed;
  const outwardNormalSpeed =
    Math.max(0, normalSpeed) * linearKeep + recoilRapierMPerSec;
  return {
    x: tangentX * linearKeep + normal.x * outwardNormalSpeed,
    y: tangentY * linearKeep + normal.y * outwardNormalSpeed,
  };
}

export function resolveLanding(
  input: LandingInput,
  tune: PogoTunables = defaultTunables(),
): LandingResolution {
  const slopeDeg = slopeDegFromUpNormal(input.normal);
  const alignLimit =
    input.charged && slopeDeg >= tune.chargedSteepSlopeDeg
      ? tune.tipAlignMaxAngleDeg - tune.chargedSteepAlignPenaltyDeg
      : tune.tipAlignMaxAngleDeg;
  const outcome = classifyLanding(
    input.contactPart,
    input.alignmentAngleDeg,
    alignLimit,
  );

  if (outcome === "clean") {
    return {
      angularVelocityDegPerSec: input.angularVelocityDegPerSec,
      cancelBoost: false,
      outcome,
      startBounceCycle: true,
      velocity: input.velocity,
    };
  }

  const isBodyHit = outcome === "ouch";
  const tangentialSign = Math.sign(
    input.velocity.y * input.normal.x - input.velocity.x * input.normal.y,
  );
  const tumble =
    (isBodyHit ? tune.ouchTumbleAngularImpulseDegPerSec : 0) *
    tumbleDirection(input, tangentialSign);
  const linearKeep = isBodyHit
    ? tune.ouchBodyLinearKeep
    : OUCH_GLANCING_LINEAR_KEEP;
  const recoilRapierMPerSec =
    (tune.ouchRecoilSpeedMPerSec * REPORT_PX_PER_M) / PIXELS_PER_METER;
  const velocity = failedLandingVelocity(
    input.velocity,
    input.normal,
    linearKeep,
    recoilRapierMPerSec,
  );

  return {
    angularVelocityDegPerSec: input.angularVelocityDegPerSec + tumble,
    cancelBoost: true,
    outcome,
    startBounceCycle: false,
    velocity,
  };
}
