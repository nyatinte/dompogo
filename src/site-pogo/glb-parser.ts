import { readIndices, readVec3Array } from "./glb-binary";
import type {
  GlbMaterial,
  GlbMeshNode,
  GlbPartRole,
  GlbPrimitive,
  GltfJson,
  GltfMaterial,
  ParsedGlbModel,
  Vec3,
} from "./glb-types";

export type {
  GlbMaterial,
  GlbMeshNode,
  GlbPartRole,
  GlbPrimitive,
  ParsedGlbModel,
  Vec3,
} from "./glb-types";

const GLB_MAGIC = 0x46_54_6c_67;
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e_4f_53_4a;
const CHUNK_BIN = 0x00_4e_49_42;

function toUint8Array(input: ArrayBuffer | Uint8Array): Uint8Array {
  return ArrayBuffer.isView(input) ? input : new Uint8Array(input);
}

function defaultMaterials(
  raw: ReadonlyArray<GltfMaterial> | undefined,
): Array<GlbMaterial> {
  if (!raw || raw.length === 0) {
    return [
      {
        baseColor: [0.8, 0.8, 0.8, 1],
        metallicFactor: 0,
        name: "Default",
      },
    ];
  }
  return raw.map((material, index) => {
    const factor = material.pbrMetallicRoughness?.baseColorFactor;
    return {
      baseColor: [
        factor?.[0] ?? 0.8,
        factor?.[1] ?? 0.8,
        factor?.[2] ?? 0.8,
        factor?.[3] ?? 1,
      ],
      metallicFactor: material.pbrMetallicRoughness?.metallicFactor ?? 0,
      name: material.name ?? `Material_${index}`,
    };
  });
}

function resolveRole(name: string, inherited: GlbPartRole): GlbPartRole {
  if (name === "PogoTip") {
    return "tip";
  }
  if (name === "PogoSpring") {
    return "spring";
  }
  if (name === "UpperRig") {
    return "upper";
  }
  return inherited;
}

function computeModelBounds(meshNodes: ReadonlyArray<GlbMeshNode>) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let bodyMinY = Infinity;
  let bodyMaxY = -Infinity;
  const tipMin = [Infinity, Infinity, Infinity];
  const tipMax = [-Infinity, -Infinity, -Infinity];
  let springMinY = Infinity;
  let springMaxY = -Infinity;

  for (const node of meshNodes) {
    const isPenguinBody = node.role === "upper" && node.name !== "PogoShaft";
    for (const prim of node.primitives) {
      const pos = prim.positions;
      for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i] + node.offset[0];
        const y = pos[i + 1] + node.offset[1];
        const z = pos[i + 2] + node.offset[2];
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        if (isPenguinBody) {
          bodyMinY = Math.min(bodyMinY, y);
          bodyMaxY = Math.max(bodyMaxY, y);
        }
        if (node.role === "tip") {
          tipMin[0] = Math.min(tipMin[0], x);
          tipMin[1] = Math.min(tipMin[1], y);
          tipMin[2] = Math.min(tipMin[2], z);
          tipMax[0] = Math.max(tipMax[0], x);
          tipMax[1] = Math.max(tipMax[1], y);
          tipMax[2] = Math.max(tipMax[2], z);
        } else if (node.role === "spring") {
          springMinY = Math.min(springMinY, y);
          springMaxY = Math.max(springMaxY, y);
        }
      }
    }
  }

  const tipAnchor: Vec3 = Number.isFinite(tipMin[0])
    ? [(tipMin[0] + tipMax[0]) / 2, tipMin[1], (tipMin[2] + tipMax[2]) / 2]
    : [0, 0, 0];
  const ySpan = Number.isFinite(minY) ? Math.max(1e-4, maxY - minY) : 1;

  return {
    bodySpanY:
      Number.isFinite(bodyMinY) && Number.isFinite(bodyMaxY)
        ? Math.max(1e-4, bodyMaxY - bodyMinY)
        : ySpan,
    springMinY: Number.isFinite(springMinY) ? springMinY : 0,
    springSpanY:
      Number.isFinite(springMinY) && Number.isFinite(springMaxY)
        ? Math.max(1e-4, springMaxY - springMinY)
        : 1,
    tipAnchor,
    xSpan: Number.isFinite(minX) ? Math.max(1e-4, maxX - minX) : 1,
    ySpan,
  };
}

export function parseGlb(buffer: ArrayBuffer | Uint8Array): ParsedGlbModel {
  const bytes = toUint8Array(buffer);
  if (bytes.byteLength < 20) {
    throw new Error("Invalid GLB: header too short");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) {
    throw new Error("Invalid GLB: bad magic");
  }
  if (view.getUint32(4, true) !== GLB_VERSION) {
    throw new Error("Unsupported GLB version");
  }
  const totalLength = view.getUint32(8, true);
  if (totalLength > bytes.byteLength) {
    throw new Error("Invalid GLB: truncated payload");
  }

  let jsonText = "";
  let binChunk: Uint8Array | null = null;
  let offset = 12;
  while (offset + 8 <= totalLength) {
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkLen;
    if (chunkEnd > totalLength) {
      throw new Error("Invalid GLB: chunk out of bounds");
    }
    if (chunkType === CHUNK_JSON) {
      jsonText = new TextDecoder().decode(bytes.subarray(chunkStart, chunkEnd));
    } else if (chunkType === CHUNK_BIN) {
      binChunk = bytes.subarray(chunkStart, chunkEnd);
    }
    offset = chunkEnd;
  }

  if (!jsonText || !binChunk) {
    throw new Error("Invalid GLB: missing JSON or BIN chunk");
  }

  const json = JSON.parse(jsonText) as GltfJson;
  const accessors = json.accessors ?? [];
  const bufferViews = json.bufferViews ?? [];
  const meshes = json.meshes ?? [];
  const rawNodes = json.nodes ?? [];
  const materials = defaultMaterials(json.materials);

  const meshNodes: Array<GlbMeshNode> = [];

  function visitNode(
    nodeIndex: number,
    parentOffset: Vec3,
    inheritedRole: GlbPartRole,
  ): void {
    const node = rawNodes[nodeIndex];
    if (!node) {
      return;
    }
    const name = node.name ?? `Node_${nodeIndex}`;
    const t = node.translation ?? [0, 0, 0];
    const worldOffset: Vec3 = [
      parentOffset[0] + (t[0] ?? 0),
      parentOffset[1] + (t[1] ?? 0),
      parentOffset[2] + (t[2] ?? 0),
    ];
    const role = resolveRole(name, inheritedRole);
    if (node.mesh !== undefined) {
      const mesh = meshes[node.mesh];
      if (mesh) {
        const primitives: Array<GlbPrimitive> = [];
        for (const prim of mesh.primitives) {
          if (prim.mode !== undefined && prim.mode !== 4) {
            throw new Error("Unsupported primitive topology");
          }
          const posIdx = prim.attributes.POSITION;
          const normIdx = prim.attributes.NORMAL;
          if (
            posIdx === undefined ||
            normIdx === undefined ||
            prim.indices === undefined
          ) {
            throw new Error("Missing required primitive attributes");
          }
          const posAcc = accessors[posIdx];
          const normAcc = accessors[normIdx];
          const idxAcc = accessors[prim.indices];
          const posBv = posAcc
            ? bufferViews[posAcc.bufferView ?? -1]
            : undefined;
          const normBv = normAcc
            ? bufferViews[normAcc.bufferView ?? -1]
            : undefined;
          const idxBv = idxAcc
            ? bufferViews[idxAcc.bufferView ?? -1]
            : undefined;
          if (!posAcc || !normAcc || !idxAcc || !posBv || !normBv || !idxBv) {
            throw new Error("Missing accessor or bufferView");
          }
          primitives.push({
            indices: readIndices(binChunk!, idxBv, idxAcc, posAcc.count),
            materialIndex: prim.material ?? 0,
            normals: readVec3Array(binChunk!, normBv, normAcc),
            positions: readVec3Array(binChunk!, posBv, posAcc),
          });
        }
        meshNodes.push({ name, offset: worldOffset, primitives, role });
      }
    }
    for (const childIndex of node.children ?? []) {
      visitNode(childIndex, worldOffset, role);
    }
  }

  const scene = json.scenes?.[json.scene ?? 0];
  const rootIndices = scene?.nodes ?? rawNodes.map((_, index) => index);
  for (const rootIndex of rootIndices) {
    visitNode(rootIndex, [0, 0, 0], "other");
  }

  return {
    ...computeModelBounds(meshNodes),
    materials,
    nodes: meshNodes,
  };
}
