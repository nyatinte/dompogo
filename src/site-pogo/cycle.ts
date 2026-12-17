import {
  accumulateAirborneRotation,
  consumeBoostOnLaunch,
  createBoostState,
} from "./boost";
import {
  computeChargeLevel,
  computeCompressionPx,
  safeMinJointLengthPx,
} from "./charge";
import {
  BODY_TO_TIP_PX,
  FIXED_STEP_MS,
  FIXED_STEP_SEC,
  GRAVITY_M_PER_SEC2,
  PHYSICS_SUBSTEPS,
  SAFE_MIN_JOINT_LENGTH_PX,
  SPRING_CHARGE_DAMPING,
  SPRING_CHARGE_STIFFNESS,
  SPRING_LAUNCH_DAMPING,
  SPRING_LAUNCH_STIFFNESS,
  STICK_MASS_KG,
  TIP_RADIUS,
  TORSO_MASS_KG,
} from "./constants";
import {
  alignmentDegrees,
  degToRad,
  metersToPx,
  pxToMeters,
  rapierVelocityToStage,
  stageAngleToRapier,
} from "./coords";
import { resolveContacts, triggerPlantedLeanBonk } from "./contact";
import { computeLaunchDirection, computeLaunchSpeedPxPerSec } from "./launch";
import type { PogoWorld } from "./rapier-world";
import { shouldCountFall, type RespawnReason } from "./respawn";
import { applyStickLock, stepAngularVelocity } from "./rotation";
import type { PogoTunables } from "./tune";
import type { SimulationState } from "./simulate-state";
import type { PogoInputState, PogoSimulationConfig } from "./simulate-types";

const REST_LENGTH_M = pxToMeters(BODY_TO_TIP_PX);
const SAFE_MIN_JOINT_LENGTH_M = pxToMeters(SAFE_MIN_JOINT_LENGTH_PX);
const SUBSTEP_SEC = FIXED_STEP_SEC / PHYSICS_SUBSTEPS;
const TORSO_MASS_RATIO = TORSO_MASS_KG / (TORSO_MASS_KG + STICK_MASS_KG);

function clampJointClosingSpeed(rig: PogoWorld): void {
  const rot = rig.torsoBody.rotation();
  const axis = { x: -Math.sin(rot), y: Math.cos(rot) };
  const torsoVel = rig.torsoBody.linvel();
  const stickVel = rig.stickBody.linvel();
  const relAxisVel =
    (torsoVel.x - stickVel.x) * axis.x + (torsoVel.y - stickVel.y) * axis.y;
  const clearanceM = Math.max(0, rig.jointLengthM() - SAFE_MIN_JOINT_LENGTH_M);
  const minAxisVel = Math.min(
    0,
    -clearanceM / SUBSTEP_SEC + GRAVITY_M_PER_SEC2 * SUBSTEP_SEC,
  );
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
  if (launchBoost.boosted) {
    state.boostLaunchCount += 1;
    const tip = rig.tipPose();
    state.boostSpark = {
      id: state.boostLaunchCount,
      x: tip.x - Math.sin(tip.angleRad) * TIP_RADIUS,
      y: tip.y + Math.cos(tip.angleRad) * TIP_RADIUS,
    };
  }
  const currentCompressionPx = Math.max(
    0,
    BODY_TO_TIP_PX - metersToPx(rig.jointLengthM()),
  );
  const speedPxPerSec = computeLaunchSpeedPxPerSec({
    boostMinApexM: tune.boostMinApexM,
    boosted: launchBoost.boosted,
    chargeLevel: computeChargeLevel(state.chargeMs, tune),
    compressionDeficitPx: currentCompressionPx * TORSO_MASS_RATIO,
    impactSpeedPxPerSec: state.impactSpeedPxPerSec,
    normalReboundHeightRatio: tune.normalReboundHeightRatio,
  });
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
  config: PogoSimulationConfig,
  state: SimulationState,
  input: PogoInputState,
  tune: PogoTunables,
): void {
  state.simTimeMs += FIXED_STEP_MS;
  state.jumpTimerMs = Math.max(0, state.jumpTimerMs - FIXED_STEP_MS);
  if (input.jump && !state.prevHeld) {
    state.pressStartedAtMs = state.simTimeMs;
    state.releasedAtMs = null;
  } else if (!input.jump && state.prevHeld) {
    state.releasedAtMs = state.simTimeMs;
  }
  state.prevHeld = input.jump;

  const stickVelocity = rig.stickBody.linvel();
  const torsoVelocity = rig.torsoBody.linvel();
  const wallNormals = rig
    .contactNormals()
    .filter(
      (normal) => normal.y > 0 || Math.abs(normal.x) > Math.abs(normal.y),
    );
  const inputDir = rotationInput(input);
  const locked = applyStickLock(
    state.appliedAngularDegPerSec,
    inputDir,
    rapierVelocityToStage(torsoVelocity),
    wallNormals,
  );
  if (inputDir !== 0 || locked.angularDegPerSec === 0) {
    state.bonkSpinning = false;
  }
  const nextDegPerSec =
    state.bonkSpinning && locked.inputDir === 0
      ? locked.angularDegPerSec
      : stepAngularVelocity(locked.inputDir, tune.rotationMaxDegPerSec);
  state.appliedAngularDegPerSec = nextDegPerSec;
  if (inputDir !== 0) {
    state.boostState = accumulateAirborneRotation(
      state.boostState,
      nextDegPerSec * FIXED_STEP_SEC,
    );
  }

  if (state.phase === "charging") {
    if (state.launchOnRelease && !input.jump && state.jumpTimerMs <= 1e-6) {
      launch(rig, state, input, tune);
    } else {
      if (input.jump) {
        state.chargeMs += FIXED_STEP_MS;
      }
      state.compressionPx = computeCompressionPx(
        computeChargeLevel(state.chargeMs, tune),
        state.boostState.ready && input.jump,
        tune,
      );
      const alignDeg = state.groundNormal
        ? alignmentDegrees(rig.torsoBody.rotation(), state.groundNormal)
        : 0;
      const minLengthPx = safeMinJointLengthPx(alignDeg);
      const targetLengthPx = Math.max(
        minLengthPx,
        BODY_TO_TIP_PX - state.compressionPx,
      );
      rig.setMotor(
        pxToMeters(targetLengthPx),
        SPRING_CHARGE_STIFFNESS,
        SPRING_CHARGE_DAMPING,
      );
      state.contactRemainingMs -= FIXED_STEP_MS;
      if (state.contactRemainingMs <= 1e-6 && state.jumpTimerMs <= 1e-6) {
        launch(rig, state, input, tune);
      }
    }
  }

  rig.setAngularVelocity(
    state.phase === "charging" ? 0 : state.appliedAngularDegPerSec,
  );
  if (state.phase === "air") {
    rig.applyAirDrag();
  }
  const preStepAngleRad = rig.torsoPose().angleRad;
  for (let sub = 0; sub < PHYSICS_SUBSTEPS; sub += 1) {
    clampJointClosingSpeed(rig);
    rig.world.step();
  }
  if (
    state.phase === "air" &&
    rig.torsoContact() === null &&
    (inputDir === 0 || rig.tipContact() === null)
  ) {
    rig.setAirAngle(preStepAngleRad + degToRad(nextDegPerSec * FIXED_STEP_SEC));
  }
  let leanBonked = false;
  if (state.phase === "charging") {
    const proposedAngleRad =
      preStepAngleRad + degToRad(nextDegPerSec * FIXED_STEP_SEC);
    const prevAlignDeg = state.groundNormal
      ? alignmentDegrees(
          stageAngleToRapier(preStepAngleRad),
          state.groundNormal,
        )
      : 0;
    const proposedAlignDeg = state.groundNormal
      ? alignmentDegrees(
          stageAngleToRapier(proposedAngleRad),
          state.groundNormal,
        )
      : 0;
    if (
      state.groundNormal &&
      proposedAlignDeg > tune.plantedLeanMaxDeg &&
      proposedAlignDeg > prevAlignDeg + 1e-6
    ) {
      rig.setChargingAngle(proposedAngleRad, proposedAngleRad);
      triggerPlantedLeanBonk(rig, state, tune);
      leanBonked = true;
    } else {
      const reverted = rig.setChargingAngle(proposedAngleRad, preStepAngleRad);
      if (reverted) {
        state.appliedAngularDegPerSec = 0;
        rig.setAngularVelocity(0);
      }
    }
  }
  state.physicsStepCount += 1;

  if (!leanBonked) {
    resolveContacts(
      rig,
      config,
      state,
      input,
      stickVelocity,
      torsoVelocity,
      tune,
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
): void {
  rig.reset();
  state.phase = "air";
  state.chargeMs = 0;
  state.compressionPx = 0;
  state.contactRemainingMs = 0;
  state.impactSpeedPxPerSec = 0;
  state.launchOnRelease = false;
  state.boostState = createBoostState();
  state.boostSpark = null;
  state.ouchFlashRemainingMs = 0;
  state.jumpTimerMs = 0;
  state.reachedGoal = false;
  state.appliedAngularDegPerSec = 0;
  state.bonkSpinning = false;
  state.groundNormal = null;
  state.tipWasGrounded = false;
  state.torsoWasTouching = false;
  state.prevHeld = input.jump;
  state.pressStartedAtMs = input.jump ? state.simTimeMs : null;
  state.releasedAtMs = null;
  state.resetCount += 1;
}

export function respawnPogo(
  rig: PogoWorld,
  state: SimulationState,
  input: PogoInputState,
  reason: RespawnReason,
): void {
  if (shouldCountFall(reason)) {
    state.respawns += 1;
  }
  resetPogo(rig, state, input);
}
