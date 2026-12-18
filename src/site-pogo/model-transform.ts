import {
  BODY_TO_TIP_PX,
  MAX_COMPRESSION_PX,
  MODEL_MAX_COMPRESSION_OFFSET,
  MODEL_YAW_RAD,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  TIP_RADIUS,
} from "./constants";
import { clamp, type Pose } from "./coords";
import type {
  GlbMeshNode,
  GlbPartRole,
  ParsedGlbModel,
  Vec3,
} from "./glb-parser";

export type ModelRenderPose = {
  readonly angleRad: number;
  readonly boostReady: boolean;
  readonly compressionRatio: number;
  readonly ouch: boolean;
  readonly tipX: number;
  readonly tipY: number;
};

export type NodeMatrices = {
  readonly mvp: Float32Array;
  readonly normalMat: Float32Array;
};

export function computeCompressionRatio(body: Pose, tip: Pose): number {
  const distancePx = Math.hypot(tip.x - body.x, tip.y - body.y);
  return clamp((BODY_TO_TIP_PX - distancePx) / MAX_COMPRESSION_PX, 0, 1);
}

export function computeModelScale(model: ParsedGlbModel): number {
  return PLAYER_HEIGHT / model.bodySpanY;
}

export function computeModelScaleXZ(model: ParsedGlbModel): number {
  return Math.min(computeModelScale(model), PLAYER_WIDTH / model.xSpan);
}

export function computeTipAnchorModel(model: ParsedGlbModel): Vec3 {
  const scale = computeModelScale(model);
  return [
    model.tipAnchor[0],
    model.tipAnchor[1] + TIP_RADIUS / scale,
    model.tipAnchor[2],
  ];
}

export function nodeCompressionOffsetY(
  role: GlbPartRole,
  compressionRatio: number,
): number {
  if (role !== "upper") {
    return 0;
  }
  return -clamp(compressionRatio, 0, 1) * MODEL_MAX_COMPRESSION_OFFSET;
}

export function springScaleY(
  model: ParsedGlbModel,
  compressionRatio: number,
): number {
  const ratio = clamp(compressionRatio, 0, 1);
  return Math.max(
    0.15,
    (model.springSpanY - ratio * MODEL_MAX_COMPRESSION_OFFSET) /
      model.springSpanY,
  );
}

function mulMat4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col += 1) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function translateMat4(x: number, y: number, z: number): Float32Array {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
}

function scaleMat4(x: number, y: number, z: number): Float32Array {
  return new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]);
}

function rotYMat4(rad: number): Float32Array {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
}

function rotZMat4(rad: number): Float32Array {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

export function buildNodeMatrices(
  model: ParsedGlbModel,
  node: GlbMeshNode,
  pose: ModelRenderPose,
  canvasHalfPx: number,
): NodeMatrices {
  const scaleY = computeModelScale(model);
  const scaleXZ = computeModelScaleXZ(model);
  const anchor = computeTipAnchorModel(model);
  const sy =
    node.role === "spring" ? springScaleY(model, pose.compressionRatio) : 1;
  const nodeOffsetY =
    node.offset[1] + nodeCompressionOffsetY(node.role, pose.compressionRatio);

  let localToWorld: Float32Array;
  if (node.role === "spring") {
    localToWorld = mulMat4(
      translateMat4(0, model.springMinY, 0),
      mulMat4(
        scaleMat4(1, sy, 1),
        translateMat4(
          node.offset[0],
          node.offset[1] - model.springMinY,
          node.offset[2],
        ),
      ),
    );
  } else {
    localToWorld = translateMat4(node.offset[0], nodeOffsetY, node.offset[2]);
  }

  const toAnchor = translateMat4(-anchor[0], -anchor[1], -anchor[2]);
  const yaw = rotYMat4(MODEL_YAW_RAD);
  const toStagePx = scaleMat4(scaleXZ, scaleY, scaleXZ);
  const tilt = rotZMat4(-pose.angleRad);
  const ortho = scaleMat4(
    1 / canvasHalfPx,
    1 / canvasHalfPx,
    -1 / canvasHalfPx,
  );

  const worldAnchored = mulMat4(toAnchor, localToWorld);
  const viewLinear = mulMat4(tilt, mulMat4(toStagePx, yaw));
  const mvp = mulMat4(ortho, mulMat4(viewLinear, worldAnchored));

  const rotNormal = mulMat4(
    rotZMat4(-pose.angleRad),
    mulMat4(yaw, scaleMat4(1, scaleXZ / (scaleY * sy), 1)),
  );
  const normalMat = new Float32Array([
    rotNormal[0],
    rotNormal[1],
    rotNormal[2],
    rotNormal[4],
    rotNormal[5],
    rotNormal[6],
    rotNormal[8],
    rotNormal[9],
    rotNormal[10],
  ]);

  return { mvp, normalMat };
}

export function projectModelPointToStage(
  model: ParsedGlbModel,
  point: Vec3,
  role: GlbPartRole,
  offset: Vec3,
  pose: ModelRenderPose,
  canvasHalfPx: number,
): readonly [number, number] {
  const { mvp } = buildNodeMatrices(
    model,
    { name: role, offset, primitives: [], role },
    pose,
    canvasHalfPx,
  );
  const [x, y, z] = point;
  const clipX = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
  const clipY = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
  return [pose.tipX + clipX * canvasHalfPx, pose.tipY - clipY * canvasHalfPx];
}
