export type Vec3 = readonly [number, number, number];

export type GlbMaterial = {
  readonly baseColor: readonly [number, number, number, number];
  readonly metallicFactor: number;
  readonly name: string;
};

export type GlbPrimitive = {
  readonly indices: Uint16Array | Uint32Array;
  readonly materialIndex: number;
  readonly normals: Float32Array;
  readonly positions: Float32Array;
};

export type GlbPartRole = "tip" | "spring" | "upper" | "other";

export type GlbMeshNode = {
  readonly name: string;
  readonly offset: Vec3;
  readonly primitives: ReadonlyArray<GlbPrimitive>;
  readonly role: GlbPartRole;
};

export type ParsedGlbModel = {
  readonly bodySpanY: number;
  readonly materials: ReadonlyArray<GlbMaterial>;
  readonly nodes: ReadonlyArray<GlbMeshNode>;
  readonly springMinY: number;
  readonly springSpanY: number;
  readonly tipAnchor: Vec3;
  readonly xSpan: number;
  readonly ySpan: number;
};

export type GltfAccessor = {
  readonly bufferView?: number;
  readonly byteOffset?: number;
  readonly componentType: number;
  readonly count: number;
  readonly max?: ReadonlyArray<number>;
  readonly min?: ReadonlyArray<number>;
  readonly type: string;
};

export type GltfBufferView = {
  readonly byteLength: number;
  readonly byteOffset?: number;
  readonly byteStride?: number;
};

export type GltfPrimitive = {
  readonly attributes: Readonly<Record<string, number>>;
  readonly indices?: number;
  readonly material?: number;
  readonly mode?: number;
};

export type GltfMesh = {
  readonly name?: string;
  readonly primitives: ReadonlyArray<GltfPrimitive>;
};

export type GltfNode = {
  readonly children?: ReadonlyArray<number>;
  readonly mesh?: number;
  readonly name?: string;
  readonly translation?: ReadonlyArray<number>;
};

export type GltfMaterial = {
  readonly name?: string;
  readonly pbrMetallicRoughness?: {
    readonly baseColorFactor?: ReadonlyArray<number>;
    readonly metallicFactor?: number;
  };
};

export type GltfJson = {
  readonly accessors?: ReadonlyArray<GltfAccessor>;
  readonly bufferViews?: ReadonlyArray<GltfBufferView>;
  readonly materials?: ReadonlyArray<GltfMaterial>;
  readonly meshes?: ReadonlyArray<GltfMesh>;
  readonly nodes?: ReadonlyArray<GltfNode>;
  readonly scene?: number;
  readonly scenes?: ReadonlyArray<{ readonly nodes?: ReadonlyArray<number> }>;
};
