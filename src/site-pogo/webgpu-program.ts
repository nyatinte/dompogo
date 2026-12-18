export const POGO_WGSL = `
struct PogoUniforms {
  mvp: mat4x4<f32>,
  normalMatrix: mat4x4<f32>,
  baseColor: vec4<f32>,
  tint: vec4<f32>,
  params: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: PogoUniforms;

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) normal: vec3<f32>,
};

@vertex
fn vs_main(
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
) -> VertexOutput {
  var out: VertexOutput;
  let clip = u.mvp * vec4<f32>(position, 1.0);
  out.position = vec4<f32>(clip.x, clip.y, clip.z * 0.5 + clip.w * 0.5, clip.w);
  out.normal = (u.normalMatrix * vec4<f32>(normal, 0.0)).xyz;
  return out;
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
  let n = normalize(input.normal);
  let keyDir = normalize(vec3<f32>(0.45, 0.72, 0.53));
  let fillDir = normalize(vec3<f32>(-0.6, 0.2, 0.4));
  let viewDir = vec3<f32>(0.0, 0.0, 1.0);
  let hemi = n.y * 0.5 + 0.5;
  let ambient = mix(
    vec3<f32>(0.24, 0.27, 0.34),
    vec3<f32>(0.56, 0.62, 0.72),
    vec3<f32>(hemi, hemi, hemi),
  );
  let diffKey = max(dot(n, keyDir), 0.0);
  let diffFill = max(dot(n, fillDir), 0.0);
  let halfVec = normalize(keyDir + viewDir);
  let spec = pow(max(dot(n, halfVec), 0.0), mix(12.0, 36.0, u.params.x));
  var lit = u.baseColor.rgb * (ambient + vec3<f32>(diffKey * 0.85 + diffFill * 0.28));
  lit = lit + vec3<f32>(0.28 * spec * (0.18 + 0.82 * u.params.x));
  lit = mix(lit, u.tint.rgb, vec3<f32>(u.tint.w, u.tint.w, u.tint.w));
  let srgb = pow(clamp(lit, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb * u.baseColor.a, u.baseColor.a);
}
`;

export const WEBGPU_UNIFORM_FLOATS = 44;
export const WEBGPU_UNIFORM_BYTES = WEBGPU_UNIFORM_FLOATS * 4;

export type PogoUniformInput = {
  readonly mvp: Float32Array;
  readonly normalMat: Float32Array;
  readonly baseColor: ReadonlyArray<number>;
  readonly tint: ReadonlyArray<number>;
  readonly tintMix: number;
  readonly metallic: number;
};

export function writePogoUniforms(
  target: Float32Array,
  input: PogoUniformInput,
): void {
  target.set(input.mvp, 0);
  const normal = input.normalMat;
  target[16] = normal[0];
  target[17] = normal[1];
  target[18] = normal[2];
  target[19] = 0;
  target[20] = normal[3];
  target[21] = normal[4];
  target[22] = normal[5];
  target[23] = 0;
  target[24] = normal[6];
  target[25] = normal[7];
  target[26] = normal[8];
  target[27] = 0;
  target[28] = 0;
  target[29] = 0;
  target[30] = 0;
  target[31] = 1;
  target[32] = input.baseColor[0] ?? 0;
  target[33] = input.baseColor[1] ?? 0;
  target[34] = input.baseColor[2] ?? 0;
  target[35] = input.baseColor[3] ?? 1;
  target[36] = input.tint[0] ?? 0;
  target[37] = input.tint[1] ?? 0;
  target[38] = input.tint[2] ?? 0;
  target[39] = input.tintMix;
  target[40] = input.metallic;
  target[41] = 0;
  target[42] = 0;
  target[43] = 0;
}
