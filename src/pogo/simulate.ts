import {
  FIXED_STEP_MS,
  KILL_PLANE_MARGIN,
  MAX_FRAME_DT_MS,
  MAX_PHYSICS_STEPS_PER_FRAME,
} from "./constants";
import {
  isOutsideKillBounds,
  lerpPose,
  type Box2D,
  type Point2D,
  type Pose,
} from "./coords";
import { resetPogo, stepPogo } from "./cycle";
import { createPogoWorld } from "./rapier-world";
import { loadRapier } from "./rapier-load";
import { createSimulationState } from "./simulate-state";
import type {
  PogoInputState,
  PogoSimulation,
  PogoSimulationConfig,
  PogoSnapshot,
  TerrainRect,
} from "./simulate-types";
import { defaultTunables } from "./tune";

const REST_POSE: Pose = { angleRad: 0, x: 0, y: 0 };

export async function createPogoSimulation(
  config: PogoSimulationConfig,
): Promise<PogoSimulation> {
  const rig = createPogoWorld(await loadRapier(), config);
  const state = createSimulationState();
  const tunables = defaultTunables();
  let stageBounds = config.stageBounds;
  let currentInput: PogoInputState = { jump: false, left: false, right: false };
  let accumulatorMs = 0;
  let prevBodyPose: Pose = REST_POSE;
  let currBodyPose: Pose = REST_POSE;
  let prevTipPose: Pose = REST_POSE;
  let currTipPose: Pose = REST_POSE;

  function measurePoses(): void {
    currBodyPose = rig.torsoPose();
    currTipPose = rig.tipPose();
  }

  function syncPoses(): void {
    measurePoses();
    prevBodyPose = currBodyPose;
    prevTipPose = currTipPose;
  }

  syncPoses();

  function respawn(countAsFall = false): void {
    resetPogo(rig, state, currentInput, countAsFall);
    accumulatorMs = 0;
    syncPoses();
  }

  function stepFixed(): void {
    prevBodyPose = currBodyPose;
    prevTipPose = currTipPose;
    stepPogo(rig, state, currentInput, tunables);
    measurePoses();

    if (
      isOutsideKillBounds(
        rig.bodyCenterStage(),
        stageBounds,
        KILL_PLANE_MARGIN,
      )
    ) {
      respawn(true);
    }
  }

  return {
    destroy(): void {
      rig.destroy();
    },
    respawn(): void {
      respawn(false);
    },
    setSpawn(spawn: Point2D): void {
      rig.setSpawn(spawn);
    },
    setStageBounds(bounds: Box2D): void {
      stageBounds = bounds;
    },
    setTerrain(terrain: ReadonlyArray<TerrainRect>): void {
      rig.setTerrain(terrain);
    },
    shiftPlayer(dxPx: number, dyPx: number): void {
      rig.shiftBodies(dxPx, dyPx);
      prevBodyPose = {
        ...prevBodyPose,
        x: prevBodyPose.x + dxPx,
        y: prevBodyPose.y + dyPx,
      };
      prevTipPose = {
        ...prevTipPose,
        x: prevTipPose.x + dxPx,
        y: prevTipPose.y + dyPx,
      };
      measurePoses();
    },
    step(dtMs: number, nextInput: PogoInputState): PogoSnapshot {
      currentInput = nextInput;
      accumulatorMs += Math.min(Math.max(dtMs, 0), MAX_FRAME_DT_MS);

      let steps = 0;
      while (
        accumulatorMs >= FIXED_STEP_MS &&
        steps < MAX_PHYSICS_STEPS_PER_FRAME
      ) {
        accumulatorMs -= FIXED_STEP_MS;
        stepFixed();
        steps += 1;
      }
      accumulatorMs = Math.min(accumulatorMs, FIXED_STEP_MS);

      const alpha = Math.min(1, Math.max(0, accumulatorMs / FIXED_STEP_MS));
      return {
        body: lerpPose(prevBodyPose, currBodyPose, alpha),
        boostReady: state.boostState.ready,
        colliderRects: rig.colliderRects(),
        colliders: rig.colliderCount(),
        grounded: state.phase !== "air",
        ouch: state.ouchFlashRemainingMs > 0,
        physicsStepCount: state.physicsStepCount,
        tip: lerpPose(prevTipPose, currTipPose, alpha),
      };
    },
  };
}
