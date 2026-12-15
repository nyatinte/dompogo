import {
  GRAVITY_PX_PER_SEC2,
  PLAYER_HEIGHT,
  UNCHARGED_APEX_PX,
} from "./constants";
import { clamp } from "./coords";
import { defaultTunables, type PogoTunables } from "./tune";

const CHARGED_APEX_PX = PLAYER_HEIGHT * (5 / 1.5);
const BOOST_APEX_PX = PLAYER_HEIGHT * (7 / 1.5);

export type LaunchInput = {
  readonly boosted: boolean;
  readonly chargeLevel: number;
  readonly impactSpeedPxPerSec: number;
};

export function apexSpeedPxPerSec(apexPx: number): number {
  return Math.sqrt(2 * GRAVITY_PX_PER_SEC2 * Math.max(0, apexPx));
}

export function computeLaunchSpeedPxPerSec(
  input: LaunchInput,
  tune: PogoTunables = defaultTunables(),
): number {
  const idleSpeed = apexSpeedPxPerSec(UNCHARGED_APEX_PX);
  const chargedSpeed = apexSpeedPxPerSec(CHARGED_APEX_PX);
  const boostSpeed = apexSpeedPxPerSec(BOOST_APEX_PX);
  const baseSpeed = input.boosted
    ? boostSpeed
    : idleSpeed + (chargedSpeed - idleSpeed) * clamp(input.chargeLevel, 0, 1);
  const impactRatio = Math.max(
    1,
    Math.max(0, input.impactSpeedPxPerSec) / baseSpeed,
  );
  const surplus =
    tune.impactSurplusGain *
    baseSpeed *
    (Math.pow(impactRatio, tune.impactSurplusExponent) - 1);
  return baseSpeed + surplus;
}
