import {
  AIR_DRAG_Y_PER_SEC,
  BOOST_MIN_APEX_M,
  BOOST_REBOUND_HEIGHT_RATIO,
  CHARGED_APEX_PX,
  GRAVITY_PX_PER_SEC2,
  LAUNCH_NORMAL_WEIGHT,
  LAUNCH_STICK_WEIGHT,
  NORMAL_REBOUND_HEIGHT_RATIO,
  REPORT_PX_PER_M,
  UNCHARGED_APEX_PX,
} from "./constants";
import { clamp, type Point2D } from "./coords";

export type LaunchInput = {
  readonly boostMinApexM?: number;
  readonly boosted: boolean;
  readonly chargeLevel: number;
  readonly compressionDeficitPx?: number;
  readonly impactSpeedPxPerSec: number;
  readonly normalReboundHeightRatio?: number;
};

export function apexSpeedPxPerSec(apexPx: number): number {
  const target = Math.max(0, apexPx);
  if (target === 0) {
    return 0;
  }
  const k = AIR_DRAG_Y_PER_SEC;
  const g = GRAVITY_PX_PER_SEC2;
  const heightAt = (speed: number): number =>
    speed / k - (g / (k * k)) * Math.log(1 + (k * speed) / g);
  let low = 0;
  let high = Math.sqrt(2 * g * target);
  while (heightAt(high) < target) {
    high *= 2;
  }
  for (let index = 0; index < 60; index += 1) {
    const mid = (low + high) / 2;
    if (heightAt(mid) < target) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return (low + high) / 2;
}

export function fallHeightPxFromSpeed(impactSpeedPxPerSec: number): number {
  const speed = Math.max(0, impactSpeedPxPerSec);
  if (speed === 0) {
    return 0;
  }
  const k = AIR_DRAG_Y_PER_SEC;
  const g = GRAVITY_PX_PER_SEC2;
  const clamped = Math.min(speed, (g / k) * 0.99);
  return -clamped / k - (g / (k * k)) * Math.log(1 - (k * clamped) / g);
}

export function computeLaunchDirection(
  stickAxis: Point2D,
  contactNormal: Point2D | null,
  stickWeight = LAUNCH_STICK_WEIGHT,
  normalWeight = LAUNCH_NORMAL_WEIGHT,
): Point2D {
  if (!contactNormal) {
    return stickAxis;
  }
  const x = stickWeight * stickAxis.x + normalWeight * contactNormal.x;
  const y = stickWeight * stickAxis.y + normalWeight * contactNormal.y;
  const length = Math.hypot(x, y);
  return { x: x / length, y: y / length };
}

export function computeLaunchSpeedPxPerSec(input: LaunchInput): number {
  const impactHeightPx = fallHeightPxFromSpeed(input.impactSpeedPxPerSec);
  const deficitPx = Math.max(0, input.compressionDeficitPx ?? 0);
  if (input.boosted) {
    const minBoostPx =
      (input.boostMinApexM ?? BOOST_MIN_APEX_M) * REPORT_PX_PER_M;
    return apexSpeedPxPerSec(
      Math.max(minBoostPx, impactHeightPx * BOOST_REBOUND_HEIGHT_RATIO) +
        deficitPx,
    );
  }
  const chargeLevel = clamp(input.chargeLevel, 0, 1);
  if (chargeLevel === 0) {
    return apexSpeedPxPerSec(UNCHARGED_APEX_PX + deficitPx);
  }
  const reboundRatio =
    input.normalReboundHeightRatio ?? NORMAL_REBOUND_HEIGHT_RATIO;
  const normalApexPx = Math.max(CHARGED_APEX_PX, impactHeightPx * reboundRatio);
  const apexPx =
    UNCHARGED_APEX_PX + (normalApexPx - UNCHARGED_APEX_PX) * chargeLevel;
  return apexSpeedPxPerSec(apexPx + deficitPx);
}
