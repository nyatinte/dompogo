import {
  BOOST_COMPRESSION_PX,
  CHARGED_COMPRESSION_PX,
  CHARGED_STEEP_ALIGN_PENALTY_DEG,
  CHARGED_STEEP_SLOPE_DEG,
  CHARGE_FULL_MS,
  GROUND_CONTACT_BASE_MS,
  GROUND_CONTACT_FALL_MS_PER_100_PX_PER_SEC,
  GROUND_CONTACT_HOLD_EXTENSION_MS,
  GROUND_CONTACT_MAX_MS,
  JUMP_PRE_LANDING_BUFFER_MS,
  LAUNCH_NORMAL_WEIGHT,
  LAUNCH_STICK_WEIGHT,
  OUCH_BODY_LINEAR_KEEP,
  OUCH_RECOIL_SPEED_M_PER_SEC,
  OUCH_TUMBLE_ANGULAR_IMPULSE_DEG_PER_SEC,
  ROTATION_ACCEL_DEG_PER_SEC2,
  ROTATION_MAX_DEG_PER_SEC,
  ROTATION_RAMP_SEC,
  ROTATION_RELEASE_COAST_SEC,
  ROTATION_RELEASE_DECEL_DEG_PER_SEC2,
  TIP_ALIGN_MAX_ANGLE_DEG,
  UNCHARGED_COMPRESSION_PX,
} from "./constants";

export type PogoTunables = {
  readonly boostCompressionPx: number;
  readonly chargedCompressionPx: number;
  readonly chargeFullMs: number;
  readonly chargedSteepAlignPenaltyDeg: number;
  readonly chargedSteepSlopeDeg: number;
  readonly groundContactBaseMs: number;
  readonly groundContactFallMsPer100PxPerSec: number;
  readonly groundContactHoldExtensionMs: number;
  readonly groundContactMaxMs: number;
  readonly impactSurplusExponent: number;
  readonly impactSurplusGain: number;
  readonly jumpPreLandingBufferMs: number;
  readonly launchNormalWeight: number;
  readonly launchStickWeight: number;
  readonly ouchBodyLinearKeep: number;
  readonly ouchBodyRestitution: number;
  readonly ouchRecoilSpeedMPerSec: number;
  readonly ouchTumbleAngularImpulseDegPerSec: number;
  readonly rotationAccelDegPerSec2: number;
  readonly rotationMaxDegPerSec: number;
  readonly rotationRampSec: number;
  readonly rotationReleaseCoastSec: number;
  readonly rotationReleaseDecelDegPerSec2: number;
  readonly tipAlignMaxAngleDeg: number;
  readonly unchargedCompressionPx: number;
};

export function defaultTunables(): PogoTunables {
  return {
    boostCompressionPx: BOOST_COMPRESSION_PX,
    chargedCompressionPx: CHARGED_COMPRESSION_PX,
    chargeFullMs: CHARGE_FULL_MS,
    chargedSteepAlignPenaltyDeg: CHARGED_STEEP_ALIGN_PENALTY_DEG,
    chargedSteepSlopeDeg: CHARGED_STEEP_SLOPE_DEG,
    groundContactBaseMs: GROUND_CONTACT_BASE_MS,
    groundContactFallMsPer100PxPerSec:
      GROUND_CONTACT_FALL_MS_PER_100_PX_PER_SEC,
    groundContactHoldExtensionMs: GROUND_CONTACT_HOLD_EXTENSION_MS,
    groundContactMaxMs: GROUND_CONTACT_MAX_MS,
    impactSurplusExponent: 0.85,
    impactSurplusGain: 0.85,
    jumpPreLandingBufferMs: JUMP_PRE_LANDING_BUFFER_MS,
    launchNormalWeight: LAUNCH_NORMAL_WEIGHT,
    launchStickWeight: LAUNCH_STICK_WEIGHT,
    ouchBodyLinearKeep: OUCH_BODY_LINEAR_KEEP,
    ouchBodyRestitution: 0,
    ouchRecoilSpeedMPerSec: OUCH_RECOIL_SPEED_M_PER_SEC,
    ouchTumbleAngularImpulseDegPerSec: OUCH_TUMBLE_ANGULAR_IMPULSE_DEG_PER_SEC,
    rotationAccelDegPerSec2: ROTATION_ACCEL_DEG_PER_SEC2,
    rotationMaxDegPerSec: ROTATION_MAX_DEG_PER_SEC,
    rotationRampSec: ROTATION_RAMP_SEC,
    rotationReleaseCoastSec: ROTATION_RELEASE_COAST_SEC,
    rotationReleaseDecelDegPerSec2: ROTATION_RELEASE_DECEL_DEG_PER_SEC2,
    tipAlignMaxAngleDeg: TIP_ALIGN_MAX_ANGLE_DEG,
    unchargedCompressionPx: UNCHARGED_COMPRESSION_PX,
  };
}
