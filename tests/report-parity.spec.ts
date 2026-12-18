import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import {
  BOOST_POWER_MAX,
  BOOST_POWER_NORMAL_FLOOR,
  BOOST_ROTATION_DEGREES,
  BOOST_BP_BONUS,
  BP_APEX_TABLE_M,
  BODY_TO_TIP_PX,
  CONSECUTIVE_BOOST_BP_BONUS,
  FIXED_STEP_MS,
  GROUND_CONTACT_BASE_MS,
  GROUND_CONTACT_HOLD_EXTENSION_MS,
  GROUND_CONTACT_MAX_MS,
  LAUNCH_NORMAL_WEIGHT,
  LAUNCH_STICK_WEIGHT,
  OUCH_RECOIL_SPEED_M_PER_SEC,
  PIXELS_PER_METER,
  REPORT_GRAVITY_M_PER_SEC2,
  REPORT_PX_PER_M,
  ROTATION_ACCEL_DEG_PER_SEC2,
  ROTATION_MAX_DEG_PER_SEC,
  ROTATION_RAMP_SEC,
  ROTATION_RELEASE_COAST_SEC,
  ROTATION_RELEASE_DECEL_DEG_PER_SEC2,
  TIP_ALIGN_MAX_ANGLE_DEG,
  TIP_RADIUS,
} from "../src/pogo/constants";
import {
  accumulateAirborneRotation,
  cancelBoost,
  consumeBoostOnLaunch,
  createBoostState,
  handleContactBoost,
} from "../src/pogo/boost";
import { computeContactDurationMs } from "../src/pogo/charge";
import type { Point2D } from "../src/pogo/coords";
import {
  apexHeightMFromBp,
  apexPxFromBp,
  computeBoostPower,
  computeLaunchBp,
  computeLaunchDirection,
} from "../src/pogo/launch";
import { resolveLanding } from "../src/pogo/landing";
import {
  applyStickLock,
  stepAngularVelocity,
  type RotationModel,
} from "../src/pogo/rotation";
import type {
  PogoInputState,
  PogoSimulation,
  PogoSimulationConfig,
} from "../src/pogo/simulate-types";

const PAD_Y = 300;
const PAD_BODY_Y = PAD_Y - TIP_RADIUS - BODY_TO_TIP_PX;
const SPAWN = { x: 200, y: PAD_Y };
const KEYBOARD_SPAWN = { x: 0, y: PAD_Y };
const PAD = { height: 48, left: 0, top: PAD_Y, width: 800 };
const KEYBOARD_PAD = { height: 48, left: -3000, top: PAD_Y, width: 6000 };
const STAGE_BOUNDS = {
  maxX: 10000,
  maxY: 10000,
  minX: -10000,
  minY: -10000,
};
const KEYBOARD_STAGE_BOUNDS = {
  maxX: 4000,
  maxY: 1980,
  minX: -4000,
  minY: -4000,
};
const ROTATION_LEAD_MS = 200;
const ROTATION_HOLD_AFTER_TAKEOFF_MS = 933.3333333333334;
const MIN_ROTATION_MARGIN = 0.15;
const NONE: PogoInputState = { jump: false, left: false, right: false };
const HOLD: PogoInputState = { jump: true, left: false, right: false };
const HOLD_RIGHT: PogoInputState = { jump: true, left: false, right: true };
const HOLD_LEFT: PogoInputState = { jump: true, left: true, right: false };

const MODEL: RotationModel = {
  accelDegPerSec2: ROTATION_ACCEL_DEG_PER_SEC2,
  maxDegPerSec: ROTATION_MAX_DEG_PER_SEC,
  releaseDecelDegPerSec2: ROTATION_RELEASE_DECEL_DEG_PER_SEC2,
};

function config(spawn: Point2D = SPAWN): PogoSimulationConfig {
  return {
    spawn,
    stageBounds: STAGE_BOUNDS,
    terrain: [PAD],
  };
}

function keyboardConfig(): PogoSimulationConfig {
  return {
    spawn: KEYBOARD_SPAWN,
    stageBounds: KEYBOARD_STAGE_BOUNDS,
    terrain: [KEYBOARD_PAD],
  };
}

function fallDropPxForBp(bp: number): number {
  if (bp <= 90) {
    return 0;
  }
  const fallM = 75 * Math.pow(bp / BOOST_POWER_MAX, 2 / 0.925);
  return fallM * REPORT_PX_PER_M;
}

function firstContactMs(
  sim: PogoSimulation,
  input: PogoInputState = NONE,
): number {
  let sawGround = false;
  let contactMs = 0;
  for (let step = 0; step < 2000; step += 1) {
    const snapshot = sim.step(FIXED_STEP_MS, input);
    if (snapshot.grounded) {
      sawGround = true;
      contactMs += FIXED_STEP_MS;
      continue;
    }
    if (sawGround && contactMs > 0) {
      return contactMs;
    }
  }
  return Number.NaN;
}

function chargedCycleMs(): Promise<{ contactMs: number; totalMs: number }> {
  return createPogoSimulation(config()).then((sim) => {
    try {
      let prev = true;
      let landings = 0;
      let contactStart = 0;
      let takeoff = 0;
      for (let step = 0; step < 600; step += 1) {
        const snapshot = sim.step(FIXED_STEP_MS, HOLD);
        if (snapshot.grounded && !prev) {
          landings += 1;
          if (landings === 2) {
            contactStart = (step + 1) * FIXED_STEP_MS;
          }
          if (landings === 3) {
            return {
              contactMs: takeoff - contactStart,
              totalMs: (step + 1) * FIXED_STEP_MS - contactStart,
            };
          }
        } else if (!snapshot.grounded && prev && landings === 2) {
          takeoff = (step + 1) * FIXED_STEP_MS;
        }
        prev = snapshot.grounded;
      }
      throw new Error("charged hop did not complete");
    } finally {
      sim.destroy();
    }
  });
}

function angleDeltaDeg(fromRad: number, toRad: number): number {
  let delta = toRad - fromRad;
  while (delta > Math.PI) {
    delta -= 2 * Math.PI;
  }
  while (delta < -Math.PI) {
    delta += 2 * Math.PI;
  }
  return (delta * 180) / Math.PI;
}

function timeTo285Ms(sim: PogoSimulation): number {
  let prev = true;
  let landings = 0;
  let rotating = false;
  let startMs = 0;
  let prevAngle = 0;
  let accumulatedDeg = 0;
  for (let step = 0; step < 600; step += 1) {
    const input = rotating ? HOLD_RIGHT : HOLD;
    const snapshot = sim.step(FIXED_STEP_MS, input);
    if (snapshot.grounded && !prev) {
      landings += 1;
      if (landings === 2) {
        rotating = true;
        startMs = (step + 1) * FIXED_STEP_MS;
        prevAngle = snapshot.body.angleRad;
        accumulatedDeg = 0;
      }
    }
    if (rotating) {
      accumulatedDeg += angleDeltaDeg(prevAngle, snapshot.body.angleRad);
      prevAngle = snapshot.body.angleRad;
      if (Math.abs(accumulatedDeg) >= 285) {
        return (step + 1) * FIXED_STEP_MS - startMs;
      }
    }
    prev = snapshot.grounded;
  }
  return Number.NaN;
}

function signedAngleDeg(angleRad: number): number {
  const deg = (angleRad * 180) / Math.PI;
  const wrapped = ((deg % 360) + 360) % 360;
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

function keyboardInput(
  direction: "left" | "right",
  rotating: boolean,
): PogoInputState {
  return {
    jump: true,
    left: direction === "left" && rotating,
    right: direction === "right" && rotating,
  };
}

async function measureContactTakeoffStep(): Promise<number> {
  const sim = await createPogoSimulation(keyboardConfig());
  try {
    let phase: "start" | "air" | "landed" = "start";
    for (let step = 0; step < 400; step += 1) {
      const snapshot = sim.step(FIXED_STEP_MS, HOLD);
      if (!snapshot.grounded) {
        if (phase === "landed") {
          return step;
        }
        phase = "air";
      } else if (phase === "air") {
        phase = "landed";
      }
    }
    throw new Error("contact takeoff not found");
  } finally {
    sim.destroy();
  }
}

type KeyboardBoostResult = {
  readonly apexPx: number;
  readonly boostedLaunch: boolean;
  readonly boostReadyAfterLaunch: boolean;
  readonly contactOuch: boolean;
  readonly landingAlignDeg: number;
  readonly landingMs: number;
  readonly landingReady: boolean;
  readonly landingStep: number;
  readonly ouchBeforeLaunch: boolean;
  readonly readyMs: number;
  readonly releaseStep: number;
  readonly rotationStartMs: number;
};

async function runKeyboardBoost(
  direction: "left" | "right",
): Promise<KeyboardBoostResult> {
  const takeoffStep = await measureContactTakeoffStep();
  const rotationStartStep =
    takeoffStep - Math.round(ROTATION_LEAD_MS / FIXED_STEP_MS);
  const releaseStep =
    takeoffStep + Math.round(ROTATION_HOLD_AFTER_TAKEOFF_MS / FIXED_STEP_MS);
  const sim = await createPogoSimulation(keyboardConfig());
  try {
    let prevGrounded = true;
    let landings = 0;
    let tookOff = false;
    let contactOuch = false;
    let ouchBeforeLaunch = false;
    let readyMs = Number.NaN;
    let prevReady = false;
    let readyBeforeLaunch = false;
    let landingStep = -1;
    let landingMs = Number.NaN;
    let landingAlignDeg = Number.NaN;
    let landingReady = false;
    let launchMs = Number.NaN;
    let boostedLaunch = false;
    let boostReadyAfterLaunch = false;
    let minY = Number.POSITIVE_INFINITY;
    for (let step = 0; step < 700; step += 1) {
      const elapsedMs = (step + 1) * FIXED_STEP_MS;
      const rotating = step >= rotationStartStep && step <= releaseStep;
      const snapshot = sim.step(
        FIXED_STEP_MS,
        keyboardInput(direction, rotating),
      );
      if (snapshot.ouch) {
        if (!tookOff) {
          contactOuch = true;
        }
        if (!boostedLaunch) {
          ouchBeforeLaunch = true;
        }
      }
      if (snapshot.boostReady && !prevReady && Number.isNaN(readyMs)) {
        readyMs = elapsedMs;
      }
      if (snapshot.boostReady) {
        readyBeforeLaunch = true;
      }
      prevReady = snapshot.boostReady;
      if (snapshot.grounded && !prevGrounded) {
        landings += 1;
        if (tookOff && landingStep < 0) {
          landingStep = step;
          landingMs = elapsedMs;
          landingAlignDeg = signedAngleDeg(snapshot.body.angleRad);
          landingReady = snapshot.boostReady;
        } else if (boostedLaunch) {
          break;
        }
      } else if (!snapshot.grounded && prevGrounded) {
        if (!tookOff) {
          if (landings === 1) {
            tookOff = true;
          }
        } else if (landingStep >= 0 && !boostedLaunch) {
          boostedLaunch =
            readyBeforeLaunch &&
            !snapshot.boostReady &&
            !snapshot.ouch &&
            step - landingStep >= 24;
          boostReadyAfterLaunch = snapshot.boostReady;
          launchMs = elapsedMs;
          minY = snapshot.body.y;
        }
      }
      if (boostedLaunch) {
        minY = Math.min(minY, snapshot.body.y);
      }
      prevGrounded = snapshot.grounded;
    }
    expect(Number.isFinite(landingMs), direction).toBe(true);
    expect(Number.isFinite(launchMs), direction).toBe(true);
    return {
      apexPx: PAD_BODY_Y - minY,
      boostedLaunch,
      boostReadyAfterLaunch,
      contactOuch,
      landingAlignDeg,
      landingMs,
      landingReady,
      landingStep,
      ouchBeforeLaunch,
      readyMs,
      releaseStep,
      rotationStartMs: (rotationStartStep + 1) * FIXED_STEP_MS,
    };
  } finally {
    sim.destroy();
  }
}

async function recoverFromBonk(bonkInput: PogoInputState): Promise<void> {
  const sim = await createPogoSimulation(config());
  try {
    let bonked = false;
    let flatAtMs = Number.NaN;
    let flatAngleRad = 0;
    let prevOuch = false;
    for (let step = 0; step < 300; step += 1) {
      const snapshot = sim.step(FIXED_STEP_MS, bonkInput);
      if (snapshot.ouch && !prevOuch) {
        bonked = true;
      }
      if (
        bonked &&
        !snapshot.ouch &&
        !snapshot.grounded &&
        Math.abs(Math.abs(snapshot.body.angleRad) - Math.PI / 2) < 0.02
      ) {
        flatAtMs = (step + 1) * FIXED_STEP_MS;
        flatAngleRad = snapshot.body.angleRad;
        break;
      }
      prevOuch = snapshot.ouch;
    }
    expect(Number.isFinite(flatAtMs)).toBe(true);

    const recoveryInput = flatAngleRad > 0 ? HOLD_LEFT : HOLD_RIGHT;
    let wasGrounded = false;
    let ouchSeen = false;
    let uprightMs = Number.NaN;
    let hopMs = Number.NaN;
    let hopAngleRad = Number.NaN;
    for (let step = 0; step < 240; step += 1) {
      const input = Number.isNaN(uprightMs) ? recoveryInput : HOLD;
      const snapshot = sim.step(FIXED_STEP_MS, input);
      const elapsedMs = (step + 1) * FIXED_STEP_MS;
      if (snapshot.ouch) {
        ouchSeen = true;
      }
      if (Number.isNaN(uprightMs) && Math.abs(snapshot.body.angleRad) <= 0.1) {
        uprightMs = elapsedMs;
      }
      if (!snapshot.grounded && wasGrounded && !snapshot.ouch) {
        hopMs = elapsedMs;
        hopAngleRad = snapshot.body.angleRad;
        break;
      }
      wasGrounded = snapshot.grounded;
    }
    expect(ouchSeen).toBe(false);
    expect(uprightMs).toBeLessThanOrEqual(1000);
    expect(hopMs).toBeLessThanOrEqual(1500);
    expect(Math.abs((hopAngleRad * 180) / Math.PI)).toBeLessThanOrEqual(
      TIP_ALIGN_MAX_ANGLE_DEG,
    );
  } finally {
    sim.destroy();
  }
}

const wasmBase64 = readFileSync(
  new URL(
    "../node_modules/@dimforge/rapier2d/rapier_wasm2d_bg.wasm",
    import.meta.url,
  ),
).toString("base64");

type SimulationModule = {
  createPogoSimulation(config: PogoSimulationConfig): Promise<PogoSimulation>;
  loadRapier(): Promise<unknown>;
};

let simulationModule: SimulationModule;
let bundleDir = "";
let createPogoSimulation: SimulationModule["createPogoSimulation"];

test.beforeAll(async () => {
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      getURL: () => `data:application/wasm;base64,${wasmBase64}`,
    },
  };
  const result = await build({
    bundle: true,
    format: "esm",
    platform: "node",
    plugins: [
      {
        name: "rapier-wasm-stub",
        setup(pluginBuild) {
          pluginBuild.onResolve(
            { filter: /rapier_wasm2d_bg\.wasm$/ },
            () => ({
              namespace: "rapier-wasm-stub",
              path: "rapier_wasm2d_bg.wasm",
            }),
          );
          pluginBuild.onLoad(
            { filter: /.*/, namespace: "rapier-wasm-stub" },
            () => ({ contents: "export default {};", loader: "js" }),
          );
        },
      },
    ],
    stdin: {
      contents:
        'export { loadRapier } from "./src/pogo/rapier-load"; export { createPogoSimulation } from "./src/pogo/simulate";',
      loader: "ts",
      resolveDir: process.cwd(),
    },
    target: "node26",
    write: false,
  });
  const output = result.outputFiles[0];
  bundleDir = await mkdtemp(path.join(tmpdir(), "dompogo-physics-"));
  const bundlePath = path.join(bundleDir, "physics.mjs");
  await writeFile(bundlePath, output.contents);
  simulationModule = (await import(
    pathToFileURL(bundlePath).href
  )) as SimulationModule;
  createPogoSimulation = simulationModule.createPogoSimulation;
  await simulationModule.loadRapier();
});

test.afterAll(async () => {
  if (bundleDir) {
    await rm(bundleDir, { force: true, recursive: true });
  }
});

test.describe("R1-R7 定理数契約", () => {
  test("R1-R7 定理数契約 constants.ts にimportとコメントがない", () => {
    const source = readFileSync(
      new URL("../src/pogo/constants.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(/^import\s/m);
    expect(source).not.toMatch(/\/\//);
    expect(source).not.toMatch(/\/\*/);
    expect(source).not.toMatch(/\bclass\s/);
  });
});

test.describe("R1 射出角", () => {
  const UP = { x: 0, y: 1 };
  const STICK_AXIS = { x: 0, y: 1 };

  test("R1 射出角 平地で傾けた機体軸を法線側へ寄せる", () => {
    const tilted = { x: 0.6, y: 0.8 };
    const direction = computeLaunchDirection(tilted, UP);
    const raw = {
      x: LAUNCH_STICK_WEIGHT * tilted.x + LAUNCH_NORMAL_WEIGHT * UP.x,
      y: LAUNCH_STICK_WEIGHT * tilted.y + LAUNCH_NORMAL_WEIGHT * UP.y,
    };
    const length = Math.hypot(raw.x, raw.y);
    expect(direction.x).toBeCloseTo(raw.x / length, 9);
    expect(direction.y).toBeCloseTo(raw.y / length, 9);
    expect(direction.x).toBeLessThan(tilted.x);
  });

  test("R1 射出角 45度斜面で垂直の機体軸が8.0度押される", () => {
    const slopeNormal = { x: Math.SQRT1_2, y: Math.SQRT1_2 };
    const direction = computeLaunchDirection(STICK_AXIS, slopeNormal);
    const pushedDeg = (Math.atan2(direction.x, direction.y) * 180) / Math.PI;
    const formulaDeg =
      (Math.atan(
        (LAUNCH_NORMAL_WEIGHT * Math.SQRT1_2) /
          (LAUNCH_STICK_WEIGHT + LAUNCH_NORMAL_WEIGHT * Math.SQRT1_2),
      ) *
        180) /
      Math.PI;
    expect(pushedDeg).toBeCloseTo(formulaDeg, 6);
    expect(Math.abs(pushedDeg - 8.0)).toBeLessThan(0.05);
    expect(direction.x).toBeGreaterThan(0);
    expect(Math.hypot(direction.x, direction.y)).toBeCloseTo(1, 9);
  });

  test("R1 射出角 壁と天井にも同じ合成式を使う", () => {
    const wallNormal = { x: 1, y: 0 };
    const ceilingNormal = { x: 0, y: -1 };
    const wall = computeLaunchDirection(STICK_AXIS, wallNormal);
    const wallRaw = {
      x: LAUNCH_STICK_WEIGHT * STICK_AXIS.x + LAUNCH_NORMAL_WEIGHT,
      y: LAUNCH_STICK_WEIGHT * STICK_AXIS.y,
    };
    const wallLength = Math.hypot(wallRaw.x, wallRaw.y);
    expect(wall.x).toBeCloseTo(wallRaw.x / wallLength, 9);
    expect(wall.y).toBeCloseTo(wallRaw.y / wallLength, 9);

    const tilted = { x: 0.6, y: 0.8 };
    const ceiling = computeLaunchDirection(tilted, ceilingNormal);
    const ceilingRaw = {
      x: LAUNCH_STICK_WEIGHT * tilted.x,
      y: LAUNCH_STICK_WEIGHT * tilted.y - LAUNCH_NORMAL_WEIGHT,
    };
    const ceilingLength = Math.hypot(ceilingRaw.x, ceilingRaw.y);
    expect(ceiling.x).toBeCloseTo(ceilingRaw.x / ceilingLength, 9);
    expect(ceiling.y).toBeCloseTo(ceilingRaw.y / ceilingLength, 9);
    expect(ceiling.y).toBeLessThan(tilted.y);
  });

  test("R1 射出角 平地で真上なら機体軸のまま", () => {
    const direction = computeLaunchDirection(STICK_AXIS, UP);
    expect(direction.x).toBeCloseTo(0, 9);
    expect(direction.y).toBeCloseTo(1, 9);
  });
});

test.describe("R2 ブースト発動角", () => {
  test("R2 ブースト発動角 285度未満では発動せず285度で発動する", () => {
    expect(
      accumulateAirborneRotation(
        createBoostState(),
        BOOST_ROTATION_DEGREES - 1,
      ).ready,
    ).toBe(false);
    expect(
      accumulateAirborneRotation(
        createBoostState(),
        BOOST_ROTATION_DEGREES,
      ).ready,
    ).toBe(true);
  });

  test("R2 ブースト発動角 先端接地中にジャンプを離すと解除される", () => {
    const armed = accumulateAirborneRotation(
      createBoostState(),
      BOOST_ROTATION_DEGREES,
    );
    expect(
      handleContactBoost(armed, { isTipContact: true, jumpHeld: false }),
    ).toEqual(cancelBoost());
  });

  test("R2 ブースト発動角 先端着地では蓄積を0にして発動状態だけを保持する", () => {
    const armed = accumulateAirborneRotation(
      createBoostState(),
      BOOST_ROTATION_DEGREES,
    );
    const held = handleContactBoost(armed, {
      isTipContact: true,
      jumpHeld: true,
    });
    expect(held.ready).toBe(true);
    expect(held.accumulatedDeg).toBe(0);
  });

  test("R2 ブースト発動角 ジャンプ保持の離陸で発動状態だけを消費する", () => {
    const armed = accumulateAirborneRotation(
      createBoostState(),
      BOOST_ROTATION_DEGREES,
    );
    const { boosted, nextState } = consumeBoostOnLaunch(armed, true);
    expect(boosted).toBe(true);
    expect(nextState).toEqual({
      accumulatedDeg: BOOST_ROTATION_DEGREES,
      ready: false,
    });
  });
});

test.describe("R3 非線形ブースト数式", () => {
  const fallSpeedPxPerSec = (meters: number): number =>
    Math.sqrt(2 * REPORT_GRAVITY_M_PER_SEC2 * meters) * REPORT_PX_PER_M;

  test("R3 非線形ブースト数式 75m落下の合成速度でBP300ちょうどになる", () => {
    const bp = computeBoostPower(fallSpeedPxPerSec(75));
    expect(bp).toBeCloseTo(BOOST_POWER_MAX, 6);
  });

  test("R3 非線形ブースト数式 5m落下は約90BPになる", () => {
    const bp = computeBoostPower(fallSpeedPxPerSec(5));
    expect(Math.abs(bp - 90)).toBeLessThanOrEqual(6);
  });

  test("R3 非線形ブースト数式 水平速度を加えた2D合成速度でBPが上がる", () => {
    const verticalPxPerSec = fallSpeedPxPerSec(5);
    const vertical = computeBoostPower(verticalPxPerSec);
    const diagonal = computeBoostPower(
      Math.hypot(verticalPxPerSec, verticalPxPerSec),
    );
    expect(diagonal).toBeGreaterThan(vertical);
  });

  test("R3 非線形ブースト数式 通常90BPと単発120BPと連続135BPの床を持つ", () => {
    const input = { consecutiveBoost: false, impactSpeedPxPerSec: 0 };
    expect(computeLaunchBp({ ...input, boosted: false })).toBe(
      BOOST_POWER_NORMAL_FLOOR,
    );
    expect(computeLaunchBp({ ...input, boosted: true })).toBe(
      BOOST_POWER_NORMAL_FLOOR + BOOST_BP_BONUS,
    );
    expect(
      computeLaunchBp({ ...input, boosted: true, consecutiveBoost: true }),
    ).toBe(BOOST_POWER_NORMAL_FLOOR + CONSECUTIVE_BOOST_BP_BONUS);
  });

  test("R3 非線形ブースト数式 落下のBPが床を超えれば床より優先する", () => {
    const impactSpeedPxPerSec = fallSpeedPxPerSec(75);
    const bp = computeLaunchBp({
      boosted: true,
      consecutiveBoost: true,
      impactSpeedPxPerSec,
    });
    expect(bp).toBeCloseTo(BOOST_POWER_MAX, 6);
  });

  test("R3 非線形ブースト数式 到達高テーブルの6点をそのまま返し間を線形補間する", () => {
    for (const [bp, heightM] of BP_APEX_TABLE_M) {
      expect(apexHeightMFromBp(bp)).toBeCloseTo(heightM, 9);
    }
    expect(apexHeightMFromBp(105)).toBeCloseTo(6, 9);
    expect(apexHeightMFromBp(300)).toBeCloseTo(57, 9);
  });

  for (const [bp, heightM] of BP_APEX_TABLE_M) {
    test(`R3 非線形ブースト数式 ${bp}BPの到達高が${heightM}mテーブルに5%以内で一致する`, async () => {
      const dropPx = fallDropPxForBp(bp);
      const sim = await createPogoSimulation(
        config({ x: 200, y: PAD_Y - dropPx }),
      );
      try {
        const groundBodyY = PAD_Y - TIP_RADIUS - BODY_TO_TIP_PX;
        let sawGround = false;
        let leftGround = false;
        let minBodyY = Number.POSITIVE_INFINITY;
        for (let step = 0; step < 2400; step += 1) {
          const snapshot = sim.step(FIXED_STEP_MS, HOLD);
          if (snapshot.grounded) {
            if (leftGround) {
              break;
            }
            sawGround = true;
            continue;
          }
          if (sawGround) {
            leftGround = true;
            minBodyY = Math.min(minBodyY, snapshot.body.y);
          }
        }
        expect(leftGround).toBe(true);
        const apexM = (groundBodyY - minBodyY) / REPORT_PX_PER_M;
        const error = Math.abs(apexM - heightM) / heightM;
        expect(error, `apex=${apexM}m target=${heightM}m`).toBeLessThanOrEqual(
          0.05,
        );
      } finally {
        sim.destroy();
      }
    });
  }
});

test.describe("R4 4G重力", () => {
  test("R4 4G重力 57m落下の時間が1.7秒になる", async () => {
    const dropPx = 57 * REPORT_PX_PER_M;
    const sim = await createPogoSimulation(
      config({ x: 200, y: PAD_Y - dropPx }),
    );
    try {
      let elapsedMs = 0;
      for (let step = 0; step < 400; step += 1) {
        const snapshot = sim.step(FIXED_STEP_MS, NONE);
        elapsedMs += FIXED_STEP_MS;
        if (snapshot.grounded) {
          break;
        }
      }
      const expectedMs = 1700;
      expect(Math.abs(elapsedMs - expectedMs) / expectedMs).toBeLessThanOrEqual(
        0.02,
      );
      expect(REPORT_GRAVITY_M_PER_SEC2).toBeCloseTo(39.446, 3);
    } finally {
      sim.destroy();
    }
  });
});

test.describe("R5 接地圧縮フェーズ", () => {
  test("R5 接地圧縮フェーズ 無保持の平地は基準300ms", () => {
    expect(computeContactDurationMs(0, false)).toBe(GROUND_CONTACT_BASE_MS);
  });

  test("R5 接地圧縮フェーズ 保持した平地は480ms", () => {
    expect(computeContactDurationMs(0, true)).toBe(
      GROUND_CONTACT_BASE_MS + GROUND_CONTACT_HOLD_EXTENSION_MS,
    );
    expect(computeContactDurationMs(0, true)).toBe(480);
  });

  test("R5 接地圧縮フェーズ 深い落下ほど長く上限600msで切る", () => {
    expect(computeContactDurationMs(800, true)).toBeGreaterThan(
      computeContactDurationMs(200, true),
    );
    expect(computeContactDurationMs(100_000, true)).toBe(
      GROUND_CONTACT_MAX_MS,
    );
    expect(GROUND_CONTACT_MAX_MS).toBe(600);
  });

  test("R5 接地圧縮フェーズ 実シミュレーション 無保持の平地は300ms", async () => {
    const sim = await createPogoSimulation(config());
    try {
      const contactMs = firstContactMs(sim, NONE);
      expect(Math.abs(contactMs - GROUND_CONTACT_BASE_MS)).toBeLessThanOrEqual(
        FIXED_STEP_MS,
      );
    } finally {
      sim.destroy();
    }
  });

  test("R5 接地圧縮フェーズ 実シミュレーション 保持した平地は480ms", async () => {
    const sim = await createPogoSimulation(config());
    try {
      const contactMs = firstContactMs(sim, HOLD);
      const held = GROUND_CONTACT_BASE_MS + GROUND_CONTACT_HOLD_EXTENSION_MS;
      expect(Math.abs(contactMs - held)).toBeLessThanOrEqual(FIXED_STEP_MS);
    } finally {
      sim.destroy();
    }
  });

  test("R5 接地圧縮フェーズ 実シミュレーション 深い落下ほど長く上限600msに収まる", async () => {
    const shallow = await createPogoSimulation(
      config({ x: SPAWN.x, y: PAD_Y - 300 }),
    );
    const deep = await createPogoSimulation(
      config({ x: SPAWN.x, y: PAD_Y - 1600 }),
    );
    try {
      const shallowMs = firstContactMs(shallow, HOLD);
      const deepMs = firstContactMs(deep, HOLD);
      expect(deepMs).toBeGreaterThan(shallowMs);
      expect(shallowMs).toBeGreaterThanOrEqual(GROUND_CONTACT_BASE_MS);
      expect(deepMs).toBeLessThanOrEqual(GROUND_CONTACT_MAX_MS + FIXED_STEP_MS);
      expect(GROUND_CONTACT_MAX_MS).toBe(600);
    } finally {
      shallow.destroy();
      deep.destroy();
    }
  });
});

test.describe("R6 回転慣性", () => {
  test("R6 回転慣性 0.18秒の立ち上がりで最大角速度に達しそこで止まる", () => {
    let degPerSec = 0;
    const dtSec = 0.01;
    const rampSteps = Math.ceil(ROTATION_RAMP_SEC / dtSec);
    for (let i = 0; i < rampSteps; i += 1) {
      degPerSec = stepAngularVelocity(degPerSec, 1, dtSec, MODEL);
    }
    expect(degPerSec).toBeCloseTo(ROTATION_MAX_DEG_PER_SEC, 6);

    for (let i = 0; i < 10; i += 1) {
      degPerSec = stepAngularVelocity(degPerSec, 1, dtSec, MODEL);
    }
    expect(degPerSec).toBe(ROTATION_MAX_DEG_PER_SEC);
  });

  test("R6 回転慣性 離鍵後は0.12秒で減速して静止し行き過ぎない", () => {
    let degPerSec = ROTATION_MAX_DEG_PER_SEC;
    const dtSec = 0.01;
    const releaseSteps = Math.ceil(
      ROTATION_MAX_DEG_PER_SEC / (ROTATION_RELEASE_DECEL_DEG_PER_SEC2 * dtSec),
    );
    for (let i = 0; i < releaseSteps; i += 1) {
      degPerSec = stepAngularVelocity(degPerSec, 0, dtSec, MODEL);
    }
    expect(degPerSec).toBeCloseTo(0, 6);

    degPerSec = stepAngularVelocity(0, 0, 0.1, MODEL);
    expect(degPerSec).toBe(0);
  });

  test("R6 回転慣性 逆入力でゼロを越えて反転する", () => {
    const dtSec = ROTATION_RAMP_SEC / 2;
    let degPerSec = ROTATION_MAX_DEG_PER_SEC;
    for (let i = 0; i < 2; i += 1) {
      degPerSec = stepAngularVelocity(degPerSec, -1, dtSec, MODEL);
    }
    expect(degPerSec).toBeCloseTo(0, 6);

    for (let i = 0; i < 2; i += 1) {
      degPerSec = stepAngularVelocity(degPerSec, -1, dtSec, MODEL);
    }
    expect(degPerSec).toBeCloseTo(-ROTATION_MAX_DEG_PER_SEC, 6);
  });

  test("R6 回転慣性 アナログ入力に比例した目標速度になる", () => {
    let degPerSec = 0;
    const dtSec = 0.01;
    const steps = Math.ceil(ROTATION_RAMP_SEC / dtSec) + 10;
    for (let i = 0; i < steps; i += 1) {
      degPerSec = stepAngularVelocity(degPerSec, 0.5, dtSec, MODEL);
    }
    expect(degPerSec).toBeCloseTo(ROTATION_MAX_DEG_PER_SEC / 2, 6);
  });

  test("R6 回転慣性 最大超過の回転は目標へ戻る", () => {
    const fast = ROTATION_MAX_DEG_PER_SEC * 2;
    const eased = stepAngularVelocity(fast, 0, 0.01, MODEL);
    expect(eased).toBeGreaterThan(ROTATION_MAX_DEG_PER_SEC);
    expect(eased).toBe(fast - ROTATION_RELEASE_DECEL_DEG_PER_SEC2 * 0.01);

    const towardMax = stepAngularVelocity(fast, 1, 0.01, MODEL);
    expect(towardMax).toBeLessThan(fast);
    expect(towardMax).toBeGreaterThan(ROTATION_MAX_DEG_PER_SEC);
  });

  test("R6 回転慣性 立ち上がり0.18秒と慣性0.12秒と最大328度毎秒を持つ", () => {
    expect(ROTATION_RAMP_SEC).toBe(0.18);
    expect(ROTATION_RELEASE_COAST_SEC).toBe(0.12);
    expect(ROTATION_MAX_DEG_PER_SEC).toBe(328);
    expect(ROTATION_ACCEL_DEG_PER_SEC2).toBeCloseTo(
      ROTATION_MAX_DEG_PER_SEC / 0.18,
      9,
    );
    expect(ROTATION_RELEASE_DECEL_DEG_PER_SEC2).toBeCloseTo(
      ROTATION_MAX_DEG_PER_SEC / 0.12,
      9,
    );
  });

  test("R6 回転慣性 平地保持ホップが285度を15%以上の余裕で完了する", async () => {
    const cycle = await chargedCycleMs();
    const sim = await createPogoSimulation(config());
    try {
      const currentMs = timeTo285Ms(sim);
      expect(currentMs).toBeLessThanOrEqual(cycle.totalMs * 0.85);
    } finally {
      sim.destroy();
    }
  });
});

test.describe("R7 ボンク", () => {
  const UP = { x: 0, y: 1 };

  test("R7 ボンク 体ヒットと浅すぎる先端接地をボンクにする", () => {
    const base = {
      alignmentAngleDeg: 0,
      angularVelocityDegPerSec: 0,
      charged: false,
      normal: UP,
      rotationInput: 0,
      velocity: { x: 0, y: 0 },
    };
    expect(
      resolveLanding({ ...base, contactPart: "body" }).outcome,
    ).toBe("ouch");
    expect(
      resolveLanding({
        ...base,
        alignmentAngleDeg: TIP_ALIGN_MAX_ANGLE_DEG + 1,
        contactPart: "tip",
      }).outcome,
    ).toBe("glancing");
    expect(
      resolveLanding({
        ...base,
        alignmentAngleDeg: TIP_ALIGN_MAX_ANGLE_DEG,
        contactPart: "tip",
      }).outcome,
    ).toBe("clean");
  });

  test("R7 ボンク 急斜面ではチャージ時の角度許容が10度厳しくなる", () => {
    const steepNormal = {
      x: Math.sin((35 * Math.PI) / 180),
      y: Math.cos((35 * Math.PI) / 180),
    };
    const base = {
      alignmentAngleDeg: 45,
      angularVelocityDegPerSec: 0,
      contactPart: "tip" as const,
      normal: steepNormal,
      rotationInput: 0,
      velocity: { x: 0, y: 0 },
    };
    expect(resolveLanding({ ...base, charged: false }).outcome).toBe("clean");
    expect(resolveLanding({ ...base, charged: true }).outcome).toBe(
      "glancing",
    );
  });

  test("R7 ボンク ボンクは速度を0にして法線方向へ弱いリコイルだけを残す", () => {
    const velocity = { x: 3, y: -8 };
    const resolution = resolveLanding({
      alignmentAngleDeg: 90,
      angularVelocityDegPerSec: 0,
      charged: false,
      contactPart: "body",
      normal: UP,
      rotationInput: 0,
      velocity,
    });
    const expectedRecoil =
      (OUCH_RECOIL_SPEED_M_PER_SEC * REPORT_PX_PER_M) / PIXELS_PER_METER;
    expect(resolution.cancelBoost).toBe(true);
    expect(Math.abs(resolution.velocity.x)).toBeLessThan(1e-9);
    expect(resolution.velocity.y).toBeCloseTo(expectedRecoil, 9);
  });

  test("R7 ボンク 壁に接したまま壁へ押す回転は角速度を0にして入力を無視する", () => {
    const rightWall = [{ x: -1, y: 0 }];
    const locked = applyStickLock(180, 1, rightWall);
    expect(locked.angularDegPerSec).toBe(0);
    expect(locked.inputDir).toBe(0);
    expect(applyStickLock(0, 1, rightWall)).toEqual({
      angularDegPerSec: 0,
      inputDir: 0,
    });
  });

  test("R7 ボンク 壁から離れる回転は許可する", () => {
    const rightWall = [{ x: -1, y: 0 }];
    const leftWall = [{ x: 1, y: 0 }];
    expect(applyStickLock(0, -1, rightWall)).toEqual({
      angularDegPerSec: 0,
      inputDir: -1,
    });
    expect(applyStickLock(0, 1, leftWall)).toEqual({
      angularDegPerSec: 0,
      inputDir: 1,
    });
  });

  test("R7 ボンク 倒れた後も回転キーを保持して1秒以内に起き上がり直後に再ホップする", async () => {
    await recoverFromBonk(HOLD_RIGHT);
    await recoverFromBonk(HOLD_LEFT);
  });
});

test.describe("R2 キーボードブースト", () => {
  test("R2 キーボードでブーストできる", async () => {
    for (const direction of ["right", "left"] as const) {
      const result = await runKeyboardBoost(direction);
      expect(result.contactOuch, direction).toBe(false);
      expect(result.ouchBeforeLaunch, direction).toBe(false);
      expect(result.releaseStep, direction).toBeLessThan(result.landingStep);
      expect(result.landingReady, direction).toBe(true);
      expect(Math.abs(result.landingAlignDeg), direction).toBeLessThanOrEqual(
        TIP_ALIGN_MAX_ANGLE_DEG,
      );
      expect(result.boostedLaunch, direction).toBe(true);
      expect(result.boostReadyAfterLaunch, direction).toBe(false);
      const rotationElapsedMs = result.readyMs - result.rotationStartMs;
      const rotationBudgetMs = result.landingMs - result.rotationStartMs;
      expect(rotationElapsedMs, direction).toBeLessThanOrEqual(
        rotationBudgetMs * (1 - MIN_ROTATION_MARGIN),
      );
      expect(result.apexPx, direction).toBeGreaterThan(
        apexPxFromBp(BOOST_POWER_NORMAL_FLOOR),
      );
    }
  });
});
