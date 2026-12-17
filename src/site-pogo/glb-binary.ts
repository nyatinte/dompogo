import type { GltfAccessor, GltfBufferView } from "./glb-types";

const COMP_UBYTE = 5121;
const COMP_USHORT = 5123;
const COMP_UINT = 5125;
const COMP_FLOAT = 5126;

export function readVec3Array(
  bin: Uint8Array,
  view: GltfBufferView,
  accessor: GltfAccessor,
): Float32Array {
  if (accessor.componentType !== COMP_FLOAT || accessor.type !== "VEC3") {
    throw new Error("Unsupported vertex attribute format");
  }
  const stride = view.byteStride && view.byteStride > 0 ? view.byteStride : 12;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  if (start + (accessor.count - 1) * stride + 12 > bin.byteLength) {
    throw new Error("GLB attribute out of bounds");
  }
  const out = new Float32Array(accessor.count * 3);
  if (stride === 12 && (bin.byteOffset + start) % 4 === 0) {
    out.set(
      new Float32Array(bin.buffer, bin.byteOffset + start, accessor.count * 3),
    );
    return out;
  }
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < accessor.count; i += 1) {
    const off = start + i * stride;
    out[i * 3] = dv.getFloat32(off, true);
    out[i * 3 + 1] = dv.getFloat32(off + 4, true);
    out[i * 3 + 2] = dv.getFloat32(off + 8, true);
  }
  return out;
}

export function readIndices(
  bin: Uint8Array,
  view: GltfBufferView,
  accessor: GltfAccessor,
  vertexCount: number,
): Uint16Array | Uint32Array {
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const canDowncast = vertexCount <= 65_535;
  if (accessor.componentType === COMP_UBYTE) {
    const out = new Uint16Array(accessor.count);
    for (let i = 0; i < accessor.count; i += 1) {
      out[i] = dv.getUint8(start + i);
    }
    return out;
  }
  if (accessor.componentType === COMP_USHORT) {
    const out = new Uint16Array(accessor.count);
    for (let i = 0; i < accessor.count; i += 1) {
      out[i] = dv.getUint16(start + i * 2, true);
    }
    return out;
  }
  if (accessor.componentType === COMP_UINT) {
    if (canDowncast) {
      const out = new Uint16Array(accessor.count);
      for (let i = 0; i < accessor.count; i += 1) {
        out[i] = dv.getUint32(start + i * 4, true);
      }
      return out;
    }
    const out = new Uint32Array(accessor.count);
    for (let i = 0; i < accessor.count; i += 1) {
      out[i] = dv.getUint32(start + i * 4, true);
    }
    return out;
  }
  throw new Error("Unsupported index component type");
}
