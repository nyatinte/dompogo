import type { SparkParticle } from "./boost-sparks";
import { BOOST_SPARK_COLOR, MODEL_CANVAS_SIZE_PX } from "./constants";
import { parseGlb, type GlbPartRole, type ParsedGlbModel } from "./glb-parser";
import { buildNodeMatrices, type ModelRenderPose } from "./model-transform";
import {
  createRendererEffects,
  SPARK_GLOW_COLOR,
  SPARK_GLOW_SCALE,
  tintForNode,
} from "./renderer-effects";
import type { PogoRenderer3D, Renderer3DOptions } from "./renderer-types";
import { createPogoWebGpuRenderer } from "./renderer-webgpu";
import {
  linkPogoProgram,
  type Canvas3DTarget,
  type GlLike,
} from "./webgl-program";

export type {
  PogoRenderer3D,
  Renderer3DOptions,
  PogoRendererBackend,
} from "./renderer-types";
export type { Canvas3DTarget, GlLike } from "./webgl-program";

type GpuPrimitive = {
  readonly indexBuffer: WebGLBuffer;
  readonly indexCount: number;
  readonly indexType: number;
  readonly materialIndex: number;
  readonly normalBuffer: WebGLBuffer;
  readonly positionBuffer: WebGLBuffer;
};

type GpuNode = {
  readonly primitives: ReadonlyArray<GpuPrimitive>;
  readonly role: GlbPartRole;
};

type SparkMesh = {
  readonly indexBuffer: WebGLBuffer;
  readonly normalBuffer: WebGLBuffer;
  readonly positionBuffer: WebGLBuffer;
};

function uploadSparkMesh(gl: GlLike): SparkMesh | null {
  const positionBuffer = gl.createBuffer();
  const normalBuffer = gl.createBuffer();
  const indexBuffer = gl.createBuffer();
  if (!positionBuffer || !normalBuffer || !indexBuffer) {
    if (positionBuffer) {
      gl.deleteBuffer(positionBuffer);
    }
    if (normalBuffer) {
      gl.deleteBuffer(normalBuffer);
    }
    if (indexBuffer) {
      gl.deleteBuffer(indexBuffer);
    }
    return null;
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([0, 1, 0, 1, 0, 0, 0, -1, 0, -1, 0, 0]),
    gl.STATIC_DRAW,
  );

  gl.bindBuffer(gl.ARRAY_BUFFER, normalBuffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    gl.STATIC_DRAW,
  );

  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(
    gl.ELEMENT_ARRAY_BUFFER,
    new Uint16Array([0, 1, 2, 0, 2, 3]),
    gl.STATIC_DRAW,
  );

  return { indexBuffer, normalBuffer, positionBuffer };
}

function uploadModelNodes(
  gl: GlLike,
  model: ParsedGlbModel,
): {
  readonly buffers: ReadonlyArray<WebGLBuffer>;
  readonly nodes: ReadonlyArray<GpuNode>;
} | null {
  const nodes: Array<GpuNode> = [];
  const buffers: Array<WebGLBuffer> = [];

  for (const node of model.nodes) {
    const primitives: Array<GpuPrimitive> = [];
    for (const prim of node.primitives) {
      const positionBuffer = gl.createBuffer();
      const normalBuffer = gl.createBuffer();
      const indexBuffer = gl.createBuffer();
      if (!positionBuffer || !normalBuffer || !indexBuffer) {
        for (const buf of buffers) {
          gl.deleteBuffer(buf);
        }
        if (positionBuffer) {
          gl.deleteBuffer(positionBuffer);
        }
        if (normalBuffer) {
          gl.deleteBuffer(normalBuffer);
        }
        if (indexBuffer) {
          gl.deleteBuffer(indexBuffer);
        }
        return null;
      }
      buffers.push(positionBuffer, normalBuffer, indexBuffer);

      gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, prim.positions, gl.STATIC_DRAW);

      gl.bindBuffer(gl.ARRAY_BUFFER, normalBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, prim.normals, gl.STATIC_DRAW);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, prim.indices, gl.STATIC_DRAW);

      primitives.push({
        indexBuffer,
        indexCount: prim.indices.length,
        indexType:
          prim.indices.BYTES_PER_ELEMENT === 4
            ? gl.UNSIGNED_INT
            : gl.UNSIGNED_SHORT,
        materialIndex: prim.materialIndex,
        normalBuffer,
        positionBuffer,
      });
    }
    nodes.push({
      primitives,
      role: node.role,
    });
  }

  return { buffers, nodes };
}

export function createPogoRenderer3D(
  canvas: Canvas3DTarget,
  model: ParsedGlbModel,
  options?: Renderer3DOptions,
): PogoRenderer3D | null {
  const contextOptions: WebGLContextAttributes = {
    alpha: true,
    antialias: true,
    depth: true,
    premultipliedAlpha: true,
  };
  const maybeGl =
    canvas.getContext("webgl2", contextOptions) ??
    canvas.getContext("webgl", contextOptions);
  if (!maybeGl) {
    return null;
  }
  const gl = maybeGl;

  const program = linkPogoProgram(gl);
  if (!program) {
    return null;
  }

  const aPosition = gl.getAttribLocation(program, "aPosition");
  const aNormal = gl.getAttribLocation(program, "aNormal");
  const uMvp = gl.getUniformLocation(program, "uMvp");
  const uNormalMatrix = gl.getUniformLocation(program, "uNormalMatrix");
  const uBaseColor = gl.getUniformLocation(program, "uBaseColor");
  const uMetallic = gl.getUniformLocation(program, "uMetallic");
  const uTint = gl.getUniformLocation(program, "uTint");
  const uTintMix = gl.getUniformLocation(program, "uTintMix");

  if (aPosition < 0 || aNormal < 0 || !uMvp || !uNormalMatrix || !uBaseColor) {
    gl.deleteProgram(program);
    return null;
  }

  const uploaded = uploadModelNodes(gl, model);
  if (!uploaded) {
    gl.deleteProgram(program);
    return null;
  }

  const maybeSparkMesh = uploadSparkMesh(gl);
  if (!maybeSparkMesh) {
    for (const buf of uploaded.buffers) {
      gl.deleteBuffer(buf);
    }
    gl.deleteProgram(program);
    return null;
  }
  const sparkMesh: SparkMesh = maybeSparkMesh;

  const sparkNormalMat = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const sparkBaseColor = new Float32Array([1, 1, 1, 1]);
  const sparkMvp = new Float32Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -0.5, 1,
  ]);

  let lost = false;
  let destroyed = false;

  const handleContextLost = (event: Event): void => {
    event.preventDefault();
    if (lost) {
      return;
    }
    lost = true;
    options?.onContextLost?.();
  };
  canvas.addEventListener("webglcontextlost", handleContextLost);

  function syncViewport(): void {
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const targetSize = Math.round(MODEL_CANVAS_SIZE_PX * dpr);
    if (canvas.width !== targetSize || canvas.height !== targetSize) {
      canvas.width = targetSize;
      canvas.height = targetSize;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  function render(
    pose: ModelRenderPose,
    sparks: ReadonlyArray<SparkParticle>,
  ): void {
    if (lost || destroyed) {
      return;
    }
    if (gl.isContextLost()) {
      lost = true;
      options?.onContextLost?.();
      return;
    }
    syncViewport();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(program);
    gl.enableVertexAttribArray(aPosition);
    gl.enableVertexAttribArray(aNormal);

    const canvasHalfPx = MODEL_CANVAS_SIZE_PX / 2;
    for (let i = 0; i < uploaded!.nodes.length; i += 1) {
      const gpuNode = uploaded!.nodes[i];
      const modelNode = model.nodes[i];
      const matrices = buildNodeMatrices(model, modelNode, pose, canvasHalfPx);
      gl.uniformMatrix4fv(uMvp, false, matrices.mvp);
      gl.uniformMatrix3fv(uNormalMatrix, false, matrices.normalMat);
      const tint = tintForNode(gpuNode.role, pose);
      if (uTint) {
        gl.uniform3fv(uTint, tint.color);
      }
      if (uTintMix) {
        gl.uniform1f(uTintMix, tint.mix);
      }

      for (const prim of gpuNode.primitives) {
        const mat = model.materials[prim.materialIndex] ?? model.materials[0];
        gl.uniform4fv(uBaseColor, mat.baseColor);
        if (uMetallic) {
          gl.uniform1f(uMetallic, mat.metallicFactor);
        }

        gl.bindBuffer(gl.ARRAY_BUFFER, prim.positionBuffer);
        gl.vertexAttribPointer(aPosition, 3, gl.FLOAT, false, 0, 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, prim.normalBuffer);
        gl.vertexAttribPointer(aNormal, 3, gl.FLOAT, false, 0, 0);

        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, prim.indexBuffer);
        gl.drawElements(gl.TRIANGLES, prim.indexCount, prim.indexType, 0);
      }
    }

    if (sparks.length > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, sparkMesh.positionBuffer);
      gl.vertexAttribPointer(aPosition, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, sparkMesh.normalBuffer);
      gl.vertexAttribPointer(aNormal, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sparkMesh.indexBuffer);
      gl.uniformMatrix3fv(uNormalMatrix, false, sparkNormalMat);
      gl.uniform4fv(uBaseColor, sparkBaseColor);
      if (uMetallic) {
        gl.uniform1f(uMetallic, 0);
      }
      if (uTintMix) {
        gl.uniform1f(uTintMix, 1);
      }

      for (const spark of sparks) {
        const scaleClip =
          (spark.sizePx * (1 - spark.ageMs / spark.lifetimeMs)) / canvasHalfPx;
        sparkMvp[12] = (spark.x - pose.tipX) / canvasHalfPx;
        sparkMvp[13] = -(spark.y - pose.tipY) / canvasHalfPx;

        if (uTint) {
          gl.uniform3fv(uTint, SPARK_GLOW_COLOR);
        }
        sparkMvp[0] = scaleClip * SPARK_GLOW_SCALE;
        sparkMvp[5] = scaleClip * SPARK_GLOW_SCALE;
        sparkMvp[14] = -0.45;
        gl.uniformMatrix4fv(uMvp, false, sparkMvp);
        gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);

        if (uTint) {
          gl.uniform3fv(uTint, BOOST_SPARK_COLOR);
        }
        sparkMvp[0] = scaleClip;
        sparkMvp[5] = scaleClip;
        sparkMvp[14] = -0.55;
        gl.uniformMatrix4fv(uMvp, false, sparkMvp);
        gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
      }
    }
  }

  const effects = createRendererEffects(render);

  return {
    backend: "webgl",
    destroy(): void {
      if (destroyed) {
        return;
      }
      destroyed = true;
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      for (const buf of uploaded.buffers) {
        gl.deleteBuffer(buf);
      }
      gl.deleteBuffer(sparkMesh.positionBuffer);
      gl.deleteBuffer(sparkMesh.normalBuffer);
      gl.deleteBuffer(sparkMesh.indexBuffer);
      gl.deleteProgram(program);
    },
    isLost: () => lost,
    render: effects.render,
    renderSnapshot: effects.renderSnapshot,
  };
}

export async function mountPogoRenderer3D(
  canvas: Canvas3DTarget,
  options?: Renderer3DOptions,
): Promise<PogoRenderer3D | null> {
  try {
    const fetchFn = options?.fetchImpl ?? globalThis.fetch;
    const response = await fetchFn(options?.modelUrl ?? "/pogo/pogo-model.glb");
    if (!response.ok) {
      return null;
    }
    const model = parseGlb(await response.arrayBuffer());
    const webGpu = await createPogoWebGpuRenderer(canvas, model, options);
    if (webGpu) {
      return webGpu;
    }
    return createPogoRenderer3D(canvas, model, options);
  } catch {
    return null;
  }
}
