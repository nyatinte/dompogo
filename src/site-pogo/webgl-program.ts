export type GlLike = Pick<
  WebGLRenderingContext,
  | "ARRAY_BUFFER"
  | "COLOR_BUFFER_BIT"
  | "COMPILE_STATUS"
  | "CULL_FACE"
  | "DEPTH_BUFFER_BIT"
  | "DEPTH_TEST"
  | "ELEMENT_ARRAY_BUFFER"
  | "FLOAT"
  | "FRAGMENT_SHADER"
  | "LEQUAL"
  | "LINK_STATUS"
  | "STATIC_DRAW"
  | "TRIANGLES"
  | "UNSIGNED_INT"
  | "UNSIGNED_SHORT"
  | "VERTEX_SHADER"
  | "attachShader"
  | "bindBuffer"
  | "bufferData"
  | "clear"
  | "clearColor"
  | "compileShader"
  | "createBuffer"
  | "createProgram"
  | "createShader"
  | "deleteBuffer"
  | "deleteProgram"
  | "deleteShader"
  | "depthFunc"
  | "disable"
  | "drawElements"
  | "enable"
  | "enableVertexAttribArray"
  | "getAttribLocation"
  | "getProgramParameter"
  | "getShaderParameter"
  | "getUniformLocation"
  | "isContextLost"
  | "linkProgram"
  | "shaderSource"
  | "uniform1f"
  | "uniform3fv"
  | "uniform4fv"
  | "uniformMatrix3fv"
  | "uniformMatrix4fv"
  | "useProgram"
  | "vertexAttribPointer"
  | "viewport"
>;

export type Canvas3DTarget = {
  addEventListener(type: string, listener: (event: Event) => void): void;
  getContext(
    contextId: "webgl2" | "webgl",
    options?: WebGLContextAttributes,
  ): GlLike | null;
  height: number;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  width: number;
};

export const VERTEX_SHADER = `
attribute vec3 aPosition;
attribute vec3 aNormal;
uniform mat4 uMvp;
uniform mat3 uNormalMatrix;
varying vec3 vNormal;
void main() {
  vNormal = normalize(uNormalMatrix * aNormal);
  gl_Position = uMvp * vec4(aPosition, 1.0);
}
`;

export const FRAGMENT_SHADER = `
precision mediump float;
varying vec3 vNormal;
uniform vec4 uBaseColor;
uniform float uMetallic;
uniform vec3 uTint;
uniform float uTintMix;
void main() {
  vec3 n = normalize(vNormal);
  vec3 keyDir = normalize(vec3(0.45, 0.72, 0.53));
  vec3 fillDir = normalize(vec3(-0.6, 0.2, 0.4));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  float hemi = n.y * 0.5 + 0.5;
  vec3 ambient = mix(vec3(0.24, 0.27, 0.34), vec3(0.56, 0.62, 0.72), hemi);
  float diffKey = max(dot(n, keyDir), 0.0);
  float diffFill = max(dot(n, fillDir), 0.0);
  vec3 halfVec = normalize(keyDir + viewDir);
  float spec = pow(max(dot(n, halfVec), 0.0), mix(12.0, 36.0, uMetallic));
  vec3 lit = uBaseColor.rgb * (ambient + diffKey * 0.85 + diffFill * 0.28);
  lit += vec3(0.28) * spec * (0.18 + 0.82 * uMetallic);
  lit = mix(lit, uTint, uTintMix);
  vec3 srgb = pow(clamp(lit, 0.0, 1.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(srgb * uBaseColor.a, uBaseColor.a);
}
`;

function compileShader(
  gl: GlLike,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) {
    return null;
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function linkPogoProgram(gl: GlLike): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  if (!vs || !fs) {
    if (vs) {
      gl.deleteShader(vs);
    }
    if (fs) {
      gl.deleteShader(fs);
    }
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}
