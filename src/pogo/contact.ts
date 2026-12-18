import { cancelBoost, handleContactBoost } from "./boost";
import {
  BODY_TO_TIP_PX,
  GRAVITY_M_PER_SEC2,
  OUCH_FLASH_MS,
  SPRING_CHARGE_DAMPING,
  SPRING_CHARGE_STIFFNESS,
  STICK_MASS_KG,
  TORSO_MASS_KG,
} from "./constants";
import {
  computeChargeLevel,
  computeCompressionPx,
  computeContactChargeMs,
  computeContactDurationMs,
} from "./charge";
import {
  alignmentDegrees,
  degToRad,
  metersToPx,
  normalImpactSpeed,
  pxToMeters,
  slopeDegFromUpNormal,
  type Point2D,
} from "./coords";
import { resolveLanding, type LandingResolution } from "./landing";
import { evaluateTipPivot, estimatePivotLateralForceN } from "./pivot";
import type { PogoWorld } from "./rapier-world";
import type { SimulationState } from "./simulate-state";
import type { PogoInputState } from "./simulate-types";
import type { PogoTunables } from "./tune";

const REST_LENGTH_M = pxToMeters(BODY_TO_TIP_PX);
const TOTAL_MASS_KG = TORSO_MASS_KG + STICK_MASS_KG;
const COM_FROM_TIP_M =
  (pxToMeters(BODY_TO_TIP_PX) * TORSO_MASS_KG) / TOTAL_MASS_KG;

function rotationInput(input: PogoInputState): number {
  return (input.right ? 1 : 0) - (input.left ? 1 : 0);
}

export function updatePivot(
  rig: PogoWorld,
  state: SimulationState,
  accelDegPerSec2: number,
): void {
  if (!state.groundNormal) {
    rig.removePivot();
    return;
  }
  const slopeDeg = slopeDegFromUpNormal(state.groundNormal);
  const decision = evaluateTipPivot({
    grounded: true,
    lateralForceN: estimatePivotLateralForceN({
      angularAccelRadPerSec2: degToRad(accelDegPerSec2),
      centerOfMassDistanceM: COM_FROM_TIP_M,
      gravityMPerSec2: GRAVITY_M_PER_SEC2,
      slopeRad: degToRad(slopeDeg),
      totalMassKg: TOTAL_MASS_KG,
    }),
    slopeDeg,
  });
  if (decision.lock) {
    rig.createPivot();
  } else {
    rig.removePivot();
  }
}

function applyLandingResolution(
  rig: PogoWorld,
  state: SimulationState,
  resolution: LandingResolution,
): void {
  rig.setKinematics(resolution.velocity, resolution.angularVelocityDegPerSec);
  state.appliedAngularDegPerSec = resolution.angularVelocityDegPerSec;
  if (resolution.cancelBoost) {
    state.boostState = cancelBoost();
    state.previousLaunchBoosted = false;
  }
  rig.removePivot();
  state.phase = "air";
  state.chargeMs = 0;
  state.compressionPx = 0;
  state.ouchFlashRemainingMs = OUCH_FLASH_MS;
}

function startCharge(
  rig: PogoWorld,
  state: SimulationState,
  input: PogoInputState,
  normal: Point2D,
  previousStickVelocity: Point2D,
  accelDegPerSec2: number,
  tune: PogoTunables,
  wasTorsoOnFloor: boolean,
): void {
  const normalImpactSpeedPxPerSec = metersToPx(
    normalImpactSpeed(previousStickVelocity, normal),
  );
  state.impactSpeedPxPerSec = metersToPx(
    Math.hypot(previousStickVelocity.x, previousStickVelocity.y),
  );
  const resolution = resolveLanding(
    {
      alignmentAngleDeg: alignmentDegrees(rig.torsoBody.rotation(), normal),
      angularVelocityDegPerSec: state.appliedAngularDegPerSec,
      charged: input.jump,
      contactPart: "tip",
      normal,
      rotationInput: rotationInput(input),
      velocity: previousStickVelocity,
    },
    tune,
  );
  if (resolution.outcome !== "clean") {
    applyLandingResolution(rig, state, resolution);
    return;
  }
  if (wasTorsoOnFloor) {
    state.appliedAngularDegPerSec = 0;
  }

  state.chargeMs = computeContactChargeMs(
    {
      held: input.jump,
      pressStartedAtMs: state.pressStartedAtMs,
      releasedAtMs: state.releasedAtMs,
    },
    state.simTimeMs,
    tune,
  );
  state.launchOnRelease = input.jump;
  state.contactRemainingMs = computeContactDurationMs(
    normalImpactSpeedPxPerSec,
    input.jump,
    tune,
  );
  state.boostState = handleContactBoost(state.boostState, {
    isTipContact: true,
    jumpHeld: input.jump,
  });
  if (!input.jump) {
    state.previousLaunchBoosted = false;
  }
  state.compressionPx = computeCompressionPx(
    computeChargeLevel(state.chargeMs, tune),
    state.boostState.ready && input.jump,
    tune,
  );
  state.ouchFlashRemainingMs = 0;
  state.phase = "charging";
  state.groundNormal = normal;
  rig.setMotor(
    REST_LENGTH_M - pxToMeters(state.compressionPx),
    SPRING_CHARGE_STIFFNESS,
    SPRING_CHARGE_DAMPING,
  );
  updatePivot(rig, state, accelDegPerSec2);
}

export function resolveContacts(
  rig: PogoWorld,
  state: SimulationState,
  input: PogoInputState,
  previousStickVelocity: Point2D,
  accelDegPerSec2: number,
  tune: PogoTunables,
): void {
  const normal = rig.tipNormal();
  const torsoNormal = rig.torsoNormal();
  const torsoTouching = torsoNormal !== null;
  let failedThisStep = false;

  if (torsoTouching && !state.torsoWasTouching) {
    applyLandingResolution(
      rig,
      state,
      resolveLanding(
        {
          alignmentAngleDeg: 90,
          angularVelocityDegPerSec: state.appliedAngularDegPerSec,
          charged: input.jump,
          contactPart: "body",
          normal: torsoNormal ?? { x: 0, y: 1 },
          rotationInput: rotationInput(input),
          velocity: previousStickVelocity,
        },
        tune,
      ),
    );
    failedThisStep = true;
  }
  const wasTorsoOnFloor = state.torsoWasTouching;
  state.torsoWasTouching = torsoTouching;

  if (normal && !state.tipWasGrounded && !failedThisStep && !torsoTouching) {
    startCharge(
      rig,
      state,
      input,
      normal,
      previousStickVelocity,
      accelDegPerSec2,
      tune,
      wasTorsoOnFloor,
    );
  } else if (!normal && state.phase !== "air") {
    rig.removePivot();
    state.phase = "air";
    state.chargeMs = 0;
    state.compressionPx = 0;
    state.groundNormal = null;
  }
  state.tipWasGrounded = normal !== null && !torsoTouching;
}
