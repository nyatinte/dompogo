import {
  BONK_BOUNCE_RESTITUTION,
  BONK_SPIN_DEG_PER_SEC,
  BOOST_COMPRESSION_PX,
  BOOST_MIN_APEX_M,
  CHARGED_COMPRESSION_PX,
  CHARGE_FULL_MS,
  GROUND_CONTACT_BASE_MS,
  GROUND_CONTACT_FALL_MS_PER_100_PX_PER_SEC,
  GROUND_CONTACT_MAX_MS,
  JUMP_PRE_LANDING_BUFFER_MS,
  MAX_COMPRESSION_PX,
  LAUNCH_NORMAL_WEIGHT,
  LAUNCH_STICK_WEIGHT,
  NORMAL_REBOUND_HEIGHT_RATIO,
  PLANTED_LEAN_MAX_DEG,
  ROTATION_MAX_DEG_PER_SEC,
  UNCHARGED_COMPRESSION_PX,
} from "./constants";

export type PogoTunables = {
  readonly bonkBounceRestitution: number;
  readonly bonkSpinDegPerSec: number;
  readonly boostCompressionPx: number;
  readonly boostMinApexM: number;
  readonly chargedCompressionPx: number;
  readonly chargeFullMs: number;
  readonly groundContactBaseMs: number;
  readonly groundContactFallMsPer100PxPerSec: number;
  readonly groundContactMaxMs: number;
  readonly jumpPreLandingBufferMs: number;
  readonly launchNormalWeight: number;
  readonly launchStickWeight: number;
  readonly normalReboundHeightRatio: number;
  readonly plantedLeanMaxDeg: number;
  readonly rotationMaxDegPerSec: number;
  readonly unchargedCompressionPx: number;
};

export type PogoTuneOverrides = Partial<PogoTunables>;

export type PogoTuneField = {
  readonly key: keyof PogoTunables;
  readonly label: string;
  readonly max: number;
  readonly min: number;
  readonly step: number;
  readonly unit: string;
};

export const POGO_TUNE_FIELDS: ReadonlyArray<PogoTuneField> = [
  {
    key: "chargeFullMs",
    label: "チャージ完了時間",
    max: 200,
    min: 10,
    step: 0.5,
    unit: "ms",
  },
  {
    key: "unchargedCompressionPx",
    label: "無チャージ圧縮",
    max: MAX_COMPRESSION_PX,
    min: 2,
    step: 0.5,
    unit: "px",
  },
  {
    key: "chargedCompressionPx",
    label: "チャージ圧縮",
    max: MAX_COMPRESSION_PX,
    min: 4,
    step: 0.5,
    unit: "px",
  },
  {
    key: "boostCompressionPx",
    label: "ブースト圧縮",
    max: MAX_COMPRESSION_PX,
    min: 8,
    step: 0.5,
    unit: "px",
  },
  {
    key: "rotationMaxDegPerSec",
    label: "回転速度",
    max: 600,
    min: 60,
    step: 10,
    unit: "deg/s",
  },
  {
    key: "bonkSpinDegPerSec",
    label: "ボンク回転速度",
    max: 640,
    min: 0,
    step: 10,
    unit: "deg/s",
  },
  {
    key: "bonkBounceRestitution",
    label: "ボンク反発係数",
    max: 1,
    min: 0,
    step: 0.05,
    unit: "",
  },
  {
    key: "plantedLeanMaxDeg",
    label: "接地中の傾き上限",
    max: 90,
    min: 30,
    step: 1,
    unit: "°",
  },
  {
    key: "launchStickWeight",
    label: "発射の機体軸の重み",
    max: 1,
    min: 0,
    step: 0.01,
    unit: "",
  },
  {
    key: "launchNormalWeight",
    label: "発射の法線の重み",
    max: 1,
    min: 0,
    step: 0.01,
    unit: "",
  },
  {
    key: "jumpPreLandingBufferMs",
    label: "着地前入力バッファ",
    max: 400,
    min: 0,
    step: 5,
    unit: "ms",
  },
  {
    key: "boostMinApexM",
    label: "ブースト最小到達高",
    max: 20,
    min: 5,
    step: 0.5,
    unit: "m",
  },
  {
    key: "normalReboundHeightRatio",
    label: "通常落下反発比",
    max: 1,
    min: 0.1,
    step: 0.05,
    unit: "",
  },
  {
    key: "groundContactBaseMs",
    label: "接地時間（基本）",
    max: 400,
    min: 10,
    step: 5,
    unit: "ms",
  },
  {
    key: "groundContactFallMsPer100PxPerSec",
    label: "接地時間（落下 100px/s あたり）",
    max: 40,
    min: 0,
    step: 0.5,
    unit: "ms",
  },
  {
    key: "groundContactMaxMs",
    label: "接地時間（上限）",
    max: 600,
    min: 50,
    step: 10,
    unit: "ms",
  },
];

export function defaultTunables(): PogoTunables {
  return {
    bonkBounceRestitution: BONK_BOUNCE_RESTITUTION,
    bonkSpinDegPerSec: BONK_SPIN_DEG_PER_SEC,
    boostCompressionPx: BOOST_COMPRESSION_PX,
    boostMinApexM: BOOST_MIN_APEX_M,
    chargedCompressionPx: CHARGED_COMPRESSION_PX,
    chargeFullMs: CHARGE_FULL_MS,
    groundContactBaseMs: GROUND_CONTACT_BASE_MS,
    groundContactFallMsPer100PxPerSec:
      GROUND_CONTACT_FALL_MS_PER_100_PX_PER_SEC,
    groundContactMaxMs: GROUND_CONTACT_MAX_MS,
    jumpPreLandingBufferMs: JUMP_PRE_LANDING_BUFFER_MS,
    launchNormalWeight: LAUNCH_NORMAL_WEIGHT,
    launchStickWeight: LAUNCH_STICK_WEIGHT,
    normalReboundHeightRatio: NORMAL_REBOUND_HEIGHT_RATIO,
    plantedLeanMaxDeg: PLANTED_LEAN_MAX_DEG,
    rotationMaxDegPerSec: ROTATION_MAX_DEG_PER_SEC,
    unchargedCompressionPx: UNCHARGED_COMPRESSION_PX,
  };
}

export function mergeTune(overrides: PogoTuneOverrides = {}): PogoTunables {
  return {
    ...defaultTunables(),
    ...overrides,
  };
}

export function patchTuneOverrides(
  overrides: PogoTuneOverrides,
  key: keyof PogoTunables,
  value: number,
): PogoTuneOverrides {
  return { ...overrides, [key]: value };
}
