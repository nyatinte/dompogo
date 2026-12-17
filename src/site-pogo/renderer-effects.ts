import {
  spawnBoostSparks,
  stepBoostSparks,
  type SparkParticle,
} from "./boost-sparks";
import type { GlbPartRole } from "./glb-parser";
import {
  computeCompressionRatio,
  type ModelRenderPose,
} from "./model-transform";
import type { PogoSnapshot } from "./simulate-types";

export const SPARK_GLOW_COLOR: readonly [number, number, number] = [
  1, 0.78, 0.14,
];
export const SPARK_GLOW_SCALE = 1.65;

export type NodeTint = {
  readonly color: readonly [number, number, number];
  readonly mix: number;
};

export function tintForNode(
  role: GlbPartRole,
  pose: ModelRenderPose,
): NodeTint {
  if (pose.ouch) {
    return { color: [0.95, 0.22, 0.22], mix: 0.45 };
  }
  if (pose.boostReady && (role === "tip" || role === "spring")) {
    return { color: [0.99, 0.82, 0.12], mix: 0.7 };
  }
  return { color: [0, 0, 0], mix: 0 };
}

export type RendererEffects = {
  readonly render: (pose: ModelRenderPose) => void;
  readonly renderSnapshot: (snapshot: PogoSnapshot, dtMs?: number) => void;
};

export function createRendererEffects(
  draw: (pose: ModelRenderPose, sparks: ReadonlyArray<SparkParticle>) => void,
): RendererEffects {
  let sparks: Array<SparkParticle> = [];
  let lastBoostSparkId = 0;
  let lastResetCount: number | null = null;

  const render = (pose: ModelRenderPose): void => {
    draw(pose, sparks);
  };

  const renderSnapshot = (snapshot: PogoSnapshot, dtMs = 0): void => {
    if (lastResetCount !== null && snapshot.resetCount !== lastResetCount) {
      sparks = [];
    }
    lastResetCount = snapshot.resetCount;
    if (dtMs > 0 && sparks.length > 0) {
      sparks = stepBoostSparks(sparks, dtMs);
    }
    if (snapshot.boostSpark && snapshot.boostSpark.id !== lastBoostSparkId) {
      lastBoostSparkId = snapshot.boostSpark.id;
      sparks = [...sparks, ...spawnBoostSparks(snapshot.boostSpark)];
    }
    render({
      angleRad: snapshot.body.angleRad,
      boostReady: snapshot.boostReady,
      compressionRatio: computeCompressionRatio(snapshot.body, snapshot.tip),
      ouch: snapshot.ouch,
      tipX: snapshot.tip.x,
      tipY: snapshot.tip.y,
    });
  };

  return { render, renderSnapshot };
}
