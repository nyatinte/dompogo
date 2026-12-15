import {
  BOOST_COMPRESSION_PX,
  CHARGED_COMPRESSION_PX,
  CHARGE_FULL_MS,
  GROUND_CONTACT_BASE_MS,
  GROUND_CONTACT_FALL_MS_PER_100_PX_PER_SEC,
  GROUND_CONTACT_MAX_MS,
  JUMP_PRE_LANDING_BUFFER_MS,
  OUCH_BODY_LINEAR_KEEP,
  OUCH_TUMBLE_ANGULAR_IMPULSE_DEG_PER_SEC,
  ROTATION_ACCEL_DEG_PER_SEC2,
  ROTATION_MAX_DEG_PER_SEC,
  ROTATION_RELEASE_DECEL_DEG_PER_SEC2,
  UNCHARGED_COMPRESSION_PX,
} from "./constants";

export type PogoTunables = {
  readonly boostCompressionPx: number;
  readonly chargedCompressionPx: number;
  readonly chargeFullMs: number;
  readonly groundContactBaseMs: number;
  readonly groundContactFallMsPer100PxPerSec: number;
  readonly groundContactMaxMs: number;
  readonly impactSurplusExponent: number;
  readonly impactSurplusGain: number;
  readonly jumpPreLandingBufferMs: number;
  readonly ouchBodyLinearKeep: number;
  readonly ouchBodyRestitution: number;
  readonly ouchTumbleAngularImpulseDegPerSec: number;
  readonly rotationAccelDegPerSec2: number;
  readonly rotationMaxDegPerSec: number;
  readonly rotationReleaseDecelDegPerSec2: number;
  readonly unchargedCompressionPx: number;
};

export function defaultTunables(): PogoTunables {
  return {
    boostCompressionPx: BOOST_COMPRESSION_PX,
    chargedCompressionPx: CHARGED_COMPRESSION_PX,
    chargeFullMs: CHARGE_FULL_MS,
    groundContactBaseMs: GROUND_CONTACT_BASE_MS,
    groundContactFallMsPer100PxPerSec:
      GROUND_CONTACT_FALL_MS_PER_100_PX_PER_SEC,
    groundContactMaxMs: GROUND_CONTACT_MAX_MS,
    impactSurplusExponent: 0.85,
    impactSurplusGain: 0.85,
    jumpPreLandingBufferMs: JUMP_PRE_LANDING_BUFFER_MS,
    ouchBodyLinearKeep: OUCH_BODY_LINEAR_KEEP,
    ouchBodyRestitution: 0,
    ouchTumbleAngularImpulseDegPerSec: OUCH_TUMBLE_ANGULAR_IMPULSE_DEG_PER_SEC,
    rotationAccelDegPerSec2: ROTATION_ACCEL_DEG_PER_SEC2,
    rotationMaxDegPerSec: ROTATION_MAX_DEG_PER_SEC,
    rotationReleaseDecelDegPerSec2: ROTATION_RELEASE_DECEL_DEG_PER_SEC2,
    unchargedCompressionPx: UNCHARGED_COMPRESSION_PX,
  };
}
