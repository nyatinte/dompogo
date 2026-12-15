import {
  accumulateAirborneRotation,
  consumeBoostOnLaunch,
  createBoostState,
} from "./boost";
import { computeChargeLevel, computeCompressionPx } from "./charge";
import {
  BOUNCE_ANGULAR_KEEP,
  BODY_TO_TIP_PX,
  FIXED_STEP_MS,
  FIXED_STEP_SEC,
  SAFE_MIN_JOINT_LENGTH_PX,
  SPRING_CHARGE_DAMPING,
  SPRING_CHARGE_STIFFNESS,
  SPRING_LAUNCH_DAMPING,
  SPRING_LAUNCH_STIFFNESS,
} from "./constants";
import { pxToMeters } from "./coords";
import { resolveContacts, updatePivot } from "./contact";
import { computeLaunchDirection, computeLaunchSpeedPxPerSec } from "./launch";
import type { PogoWorld } from "./rapier-world";
import { applyStickLock, stepAngularVelocity } from "./rotation";
import type { PogoTunables } from "./tune";
import type { SimulationState } from "./simulate-state";
import type { PogoInputState } from "./simulate-types";

const REST_LENGTH_M = pxToMeters(BODY_TO_TIP_PX);
const SAFE_MIN_JOINT_LENGTH_M = pxToMeters(SAFE_MIN_JOINT_LENGTH_PX);

function clampJointClosingSpeed(rig: PogoWorld): void {
  const rot = rig.torsoBody.rotation();
  const axis = { x: -Math.sin(rot), y: Math.cos(rot) };
  const torsoVel = rig.torsoBody.linvel();
  const stickVel = rig.stickBody.linvel();
  const relAxisVel =
    (torsoVel.x - stickVel.x) * axis.x + (torsoVel.y - stickVel.y) * axis.y;
  const clearanceM = Math.max(0, rig.jointLengthM() - SAFE_MIN_JOINT_LENGTH_M);
  const minAxisVel = -clearanceM / FIXED_STEP_SEC;
  if (relAxisVel >= minAxisVel) {
    return;
  }
  const delta = minAxisVel - relAxisVel;
  rig.torsoBody.setLinvel(
    {
      x: torsoVel.x + delta * axis.x,
      y: torsoVel.y + delta * axis.y,
    },
    true,
  );
}

function rotationInput(input: PogoInputState): number {
  return (input.right ? 1 : 0) - (input.left ? 1 : 0);
}

function launch(
  rig: PogoWorld,
  state: SimulationState,
  input: PogoInputState,
  tune: PogoTunables,
): void {
  const launchBoost = consumeBoostOnLaunch(state.boostState, input.jump);
  state.boostState = launchBoost.nextState;
  const consecutiveBoost = launchBoost.boosted && state.previousLaunchBoosted;
  const speedPxPerSec = computeLaunchSpeedPxPerSec({
    boosted: launchBoost.boosted,
    chargeLevel: computeChargeLevel(state.chargeMs, tune),
    consecutiveBoost,
    impactSpeedPxPerSec: state.impactSpeedPxPerSec,
  });
  state.previousLaunchBoosted = launchBoost.boosted;
  const rot = rig.torsoBody.rotation();
  const axis = { x: -Math.sin(rot), y: Math.cos(rot) };
  const launchDirection = computeLaunchDirection(
    axis,
    state.groundNormal,
    tune.launchStickWeight,
    tune.launchNormalWeight,
  );
  const velocity = rig.stickBody.linvel();
  const directionSpeed =
    velocity.x * launchDirection.x + velocity.y * launchDirection.y;
  const launchSpeedM = pxToMeters(speedPxPerSec);
  state.appliedAngularDegPerSec *= BOUNCE_ANGULAR_KEEP;
  rig.setJointLength(REST_LENGTH_M);
  rig.setMotor(REST_LENGTH_M, SPRING_LAUNCH_STIFFNESS, SPRING_LAUNCH_DAMPING);
  rig.setKinematics(
    {
      x: velocity.x + (launchSpeedM - directionSpeed) * launchDirection.x,
      y: velocity.y + (launchSpeedM - directionSpeed) * launchDirection.y,
    },
    state.appliedAngularDegPerSec,
  );
  rig.removePivot();
  state.phase = "air";
  state.chargeMs = 0;
  state.compressionPx = 0;
  state.groundNormal = null;
}

export function stepPogo(
  rig: PogoWorld,
  state: SimulationState,
  input: PogoInputState,
  tune: PogoTunables,
): void {
  state.simTimeMs += FIXED_STEP_MS;
  if (input.jump && !state.prevHeld) {
    state.pressStartedAtMs = state.simTimeMs;
    state.releasedAtMs = null;
  } else if (!input.jump && state.prevHeld) {
    state.releasedAtMs = state.simTimeMs;
  }
  state.prevHeld = input.jump;

  const stickVelocity = rig.stickBody.linvel();
  const wallNormals = rig
    .contactNormals()
    .filter((normal) => Math.abs(normal.x) > normal.y);
  const locked = applyStickLock(
    state.appliedAngularDegPerSec,
    rotationInput(input),
    wallNormals,
  );
  state.appliedAngularDegPerSec = locked.angularDegPerSec;
  const previousDegPerSec = state.appliedAngularDegPerSec;
  const nextDegPerSec = stepAngularVelocity(
    previousDegPerSec,
    locked.inputDir,
    FIXED_STEP_SEC,
    {
      accelDegPerSec2: tune.rotationMaxDegPerSec / tune.rotationRampSec,
      maxDegPerSec: tune.rotationMaxDegPerSec,
      releaseDecelDegPerSec2:
        tune.rotationMaxDegPerSec / tune.rotationReleaseCoastSec,
    },
  );
  state.appliedAngularDegPerSec = nextDegPerSec;
  const accelDegPerSec2 = (nextDegPerSec - previousDegPerSec) / FIXED_STEP_SEC;

  let launched = false;
  if (state.phase === "charging") {
    updatePivot(rig, state, accelDegPerSec2);
    if (state.launchOnRelease && !input.jump) {
      launch(rig, state, input, tune);
      launched = true;
    } else {
      if (input.jump) {
        state.chargeMs += FIXED_STEP_MS;
      }
      state.compressionPx = computeCompressionPx(
        computeChargeLevel(state.chargeMs, tune),
        state.boostState.ready && input.jump,
        tune,
      );
      rig.setMotor(
        REST_LENGTH_M - pxToMeters(state.compressionPx),
        SPRING_CHARGE_STIFFNESS,
        SPRING_CHARGE_DAMPING,
      );
      state.contactRemainingMs -= FIXED_STEP_MS;
      if (state.contactRemainingMs <= 0) {
        launch(rig, state, input, tune);
        launched = true;
      }
    }
  }

  rig.setAngularVelocity(
    launched ? state.appliedAngularDegPerSec : nextDegPerSec,
  );
  clampJointClosingSpeed(rig);
  rig.world.step();
  state.physicsStepCount += 1;

  resolveContacts(
    rig,
    state,
    input,
    stickVelocity,
    accelDegPerSec2,
    tune,
  );

  if (
    state.phase === "air" &&
    rotationInput(input) !== 0 &&
    !state.tipWasGrounded
  ) {
    state.boostState = accumulateAirborneRotation(
      state.boostState,
      nextDegPerSec * FIXED_STEP_SEC,
    );
  }

  if (state.ouchFlashRemainingMs > 0) {
    state.ouchFlashRemainingMs = Math.max(
      0,
      state.ouchFlashRemainingMs - FIXED_STEP_MS,
    );
  }
}

export function resetPogo(
  rig: PogoWorld,
  state: SimulationState,
  input: PogoInputState,
  countAsFall: boolean,
): void {
  if (countAsFall) {
    state.respawns += 1;
  }
  rig.reset();
  state.phase = "air";
  state.chargeMs = 0;
  state.compressionPx = 0;
  state.contactRemainingMs = 0;
  state.impactSpeedPxPerSec = 0;
  state.launchOnRelease = false;
  state.boostState = createBoostState();
  state.previousLaunchBoosted = false;
  state.ouchFlashRemainingMs = 0;
  state.appliedAngularDegPerSec = 0;
  state.groundNormal = null;
  state.tipWasGrounded = false;
  state.torsoWasTouching = false;
  state.prevHeld = input.jump;
  state.pressStartedAtMs = input.jump ? state.simTimeMs : null;
  state.releasedAtMs = null;
  state.resetCount += 1;
}
