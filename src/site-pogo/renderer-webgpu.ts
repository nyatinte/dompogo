import type { SparkParticle } from "./boost-sparks";
import {
  BOOST_SPARK_COLOR,
  BOOST_SPARK_COUNT,
  MODEL_CANVAS_SIZE_PX,
} from "./constants";
import type { GlbPartRole, ParsedGlbModel } from "./glb-parser";
import { buildNodeMatrices, type ModelRenderPose } from "./model-transform";
import {
  createRendererEffects,
  SPARK_GLOW_COLOR,
  SPARK_GLOW_SCALE,
  tintForNode,
} from "./renderer-effects";
import type { PogoRenderer3D, Renderer3DOptions } from "./renderer-types";
import type { Canvas3DTarget } from "./webgl-program";
import {
  POGO_WGSL,
  WEBGPU_UNIFORM_BYTES,
  WEBGPU_UNIFORM_FLOATS,
  writePogoUniforms,
} from "./webgpu-program";

const SAMPLE_COUNT = 4;
const DEPTH_FORMAT = "depth24plus" as const;
const BUFFER_USAGE_COPY_DST = 0x00_08;
const BUFFER_USAGE_INDEX = 0x00_10;
const BUFFER_USAGE_VERTEX = 0x00_20;
const BUFFER_USAGE_UNIFORM = 0x00_40;
const SHADER_STAGE_VERTEX = 0x1;
const SHADER_STAGE_FRAGMENT = 0x2;
const TEXTURE_USAGE_RENDER_ATTACHMENT = 0x00_10;
const SPARK_POSITIONS = new Float32Array([
  0, 1, 0, 1, 0, 0, 0, -1, 0, -1, 0, 0,
]);
const SPARK_NORMALS = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
const SPARK_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3]);
const SPARK_BASE_COLOR: readonly [number, number, number, number] = [
  1, 1, 1, 1,
];
const SPARK_NORMAL_MAT = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

type GpuPrimitive = {
  readonly indexBuffer: GPUBuffer;
  readonly indexCount: number;
  readonly indexFormat: GPUIndexFormat;
  readonly materialIndex: number;
  readonly normalBuffer: GPUBuffer;
  readonly positionBuffer: GPUBuffer;
};

type GpuNode = {
  readonly primitives: ReadonlyArray<GpuPrimitive>;
  readonly role: GlbPartRole;
};

function getNavigatorGpu(): GPU | null {
  if (typeof navigator === "undefined") {
    return null;
  }
  return (navigator as Navigator & { readonly gpu?: GPU }).gpu ?? null;
}

function createDataBuffer(
  device: GPUDevice,
  data: Float32Array | Uint16Array | Uint32Array,
  usage: GPUBufferUsageFlags,
): GPUBuffer {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const size = Math.max(4, (bytes.byteLength + 3) & ~3);
  const buffer = device.createBuffer({
    size,
    usage: usage | BUFFER_USAGE_COPY_DST,
  });
  if (size === bytes.byteLength) {
    device.queue.writeBuffer(buffer, 0, bytes);
  } else {
    const padded = new Uint8Array(size);
    padded.set(bytes);
    device.queue.writeBuffer(buffer, 0, padded);
  }
  return buffer;
}

function uploadModelNodes(
  device: GPUDevice,
  model: ParsedGlbModel,
  buffers: Array<GPUBuffer>,
) {
  const nodes: Array<GpuNode> = [];
  let primitiveCount = 0;
  for (const node of model.nodes) {
    const primitives: Array<GpuPrimitive> = [];
    for (const prim of node.primitives) {
      const positionBuffer = createDataBuffer(
        device,
        prim.positions,
        BUFFER_USAGE_VERTEX,
      );
      const normalBuffer = createDataBuffer(
        device,
        prim.normals,
        BUFFER_USAGE_VERTEX,
      );
      const indexBuffer = createDataBuffer(
        device,
        prim.indices,
        BUFFER_USAGE_INDEX,
      );
      buffers.push(positionBuffer, normalBuffer, indexBuffer);
      primitives.push({
        indexBuffer,
        indexCount: prim.indices.length,
        indexFormat: prim.indices.BYTES_PER_ELEMENT === 4 ? "uint32" : "uint16",
        materialIndex: prim.materialIndex,
        normalBuffer,
        positionBuffer,
      });
      primitiveCount += 1;
    }
    nodes.push({ primitives, role: node.role });
  }
  return { nodes, primitiveCount };
}

export async function createPogoWebGpuRenderer(
  canvas: Canvas3DTarget,
  model: ParsedGlbModel,
  options?: Renderer3DOptions,
): Promise<PogoRenderer3D | null> {
  const gpu = getNavigatorGpu();
  if (!gpu) {
    return null;
  }
  let device: GPUDevice;
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) {
      return null;
    }
    device = await adapter.requestDevice();
  } catch {
    return null;
  }

  let configuredContext: GPUCanvasContext | null = null;
  try {
    const format = gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: POGO_WGSL });
    const bindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: SHADER_STAGE_VERTEX | SHADER_STAGE_FRAGMENT,
          buffer: {
            hasDynamicOffset: true,
            minBindingSize: WEBGPU_UNIFORM_BYTES,
            type: "uniform",
          },
        },
      ],
    });
    const pipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [bindGroupLayout],
    });

    device.pushErrorScope("validation");
    const pipeline = device.createRenderPipeline({
      depthStencil: {
        depthCompare: "less-equal",
        depthWriteEnabled: true,
        format: DEPTH_FORMAT,
      },
      fragment: {
        entryPoint: "fs_main",
        module,
        targets: [
          {
            blend: {
              alpha: {
                dstFactor: "one-minus-src-alpha",
                operation: "add",
                srcFactor: "one",
              },
              color: {
                dstFactor: "one-minus-src-alpha",
                operation: "add",
                srcFactor: "one",
              },
            },
            format,
          },
        ],
      },
      layout: pipelineLayout,
      multisample: { count: SAMPLE_COUNT },
      primitive: {
        cullMode: "none",
        topology: "triangle-list",
      },
      vertex: {
        buffers: [
          {
            arrayStride: 12,
            attributes: [{ format: "float32x3", offset: 0, shaderLocation: 0 }],
          },
          {
            arrayStride: 12,
            attributes: [{ format: "float32x3", offset: 0, shaderLocation: 1 }],
          },
        ],
        entryPoint: "vs_main",
        module,
      },
    });

    const dataBuffers: Array<GPUBuffer> = [];
    const sparkMesh = [
      createDataBuffer(device, SPARK_POSITIONS, BUFFER_USAGE_VERTEX),
      createDataBuffer(device, SPARK_NORMALS, BUFFER_USAGE_VERTEX),
      createDataBuffer(device, SPARK_INDICES, BUFFER_USAGE_INDEX),
    ];
    dataBuffers.push(...sparkMesh);
    const { nodes, primitiveCount } = uploadModelNodes(
      device,
      model,
      dataBuffers,
    );

    const uniformScratch = new Float32Array(WEBGPU_UNIFORM_FLOATS);
    const uniformStride = Math.max(
      256,
      device.limits.minUniformBufferOffsetAlignment,
    );
    let uniformCapacity = Math.max(8, primitiveCount + BOOST_SPARK_COUNT * 8);
    let uniformBuffer = device.createBuffer({
      size: uniformStride * uniformCapacity,
      usage: BUFFER_USAGE_UNIFORM | BUFFER_USAGE_COPY_DST,
    });
    const createBindGroup = (buffer: GPUBuffer): GPUBindGroup =>
      device.createBindGroup({
        entries: [
          {
            binding: 0,
            resource: {
              buffer,
              offset: 0,
              size: WEBGPU_UNIFORM_BYTES,
            },
          },
        ],
        layout: bindGroupLayout,
      });
    let uniformBindGroup = createBindGroup(uniformBuffer);

    const validationError = await device.popErrorScope();
    if (validationError) {
      device.destroy();
      return null;
    }

    const context = (
      canvas as Canvas3DTarget & {
        getContext(contextId: "webgpu"): GPUCanvasContext | null;
      }
    ).getContext("webgpu");
    if (!context) {
      device.destroy();
      return null;
    }
    const activeContext = context;
    activeContext.configure({
      alphaMode: "premultiplied",
      device,
      format,
    });
    configuredContext = activeContext;

    const sparkPositionBuffer = sparkMesh[0]!;
    const sparkNormalBuffer = sparkMesh[1]!;
    const sparkIndexBuffer = sparkMesh[2]!;
    const sparkMvp = new Float32Array(16);
    let lost = false;
    let destroyed = false;
    let attachmentKey = "";
    let depthTexture: GPUTexture | null = null;
    let msaaTexture: GPUTexture | null = null;

    void device.lost.then(() => {
      if (destroyed || lost) {
        return;
      }
      lost = true;
      options?.onContextLost?.();
    });

    function syncCanvasSize(): void {
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      const size = Math.max(1, Math.round(MODEL_CANVAS_SIZE_PX * dpr));
      if (canvas.width !== size || canvas.height !== size) {
        canvas.width = size;
        canvas.height = size;
      }
    }

    function ensureAttachments() {
      const key = `${canvas.width}x${canvas.height}`;
      if (!depthTexture || !msaaTexture || attachmentKey !== key) {
        depthTexture?.destroy();
        msaaTexture?.destroy();
        depthTexture = device.createTexture({
          format: DEPTH_FORMAT,
          sampleCount: SAMPLE_COUNT,
          size: [canvas.width, canvas.height, 1],
          usage: TEXTURE_USAGE_RENDER_ATTACHMENT,
        });
        msaaTexture = device.createTexture({
          format,
          sampleCount: SAMPLE_COUNT,
          size: [canvas.width, canvas.height, 1],
          usage: TEXTURE_USAGE_RENDER_ATTACHMENT,
        });
        attachmentKey = key;
      }
      return {
        colorView: msaaTexture.createView(),
        depthView: depthTexture.createView(),
      };
    }

    function ensureUniformCapacity(needed: number): void {
      if (needed <= uniformCapacity) {
        return;
      }
      let next = uniformCapacity;
      while (next < needed) {
        next *= 2;
      }
      const nextBuffer = device.createBuffer({
        size: uniformStride * next,
        usage: BUFFER_USAGE_UNIFORM | BUFFER_USAGE_COPY_DST,
      });
      const nextBindGroup = createBindGroup(nextBuffer);
      uniformBuffer.destroy();
      uniformBuffer = nextBuffer;
      uniformBindGroup = nextBindGroup;
      uniformCapacity = next;
    }

    function writeUniform(
      slot: number,
      input: Parameters<typeof writePogoUniforms>[1],
    ): void {
      writePogoUniforms(uniformScratch, input);
      device.queue.writeBuffer(
        uniformBuffer,
        slot * uniformStride,
        uniformScratch,
      );
    }

    function drawSpark(
      pass: GPURenderPassEncoder,
      spark: SparkParticle,
      pose: ModelRenderPose,
      canvasHalfPx: number,
      slot: number,
      color: ReadonlyArray<number>,
      scale: number,
      z: number,
    ): void {
      const faded = 1 - spark.ageMs / spark.lifetimeMs;
      const scaleClip = (spark.sizePx * faded * scale) / canvasHalfPx;
      sparkMvp.fill(0);
      sparkMvp[0] = scaleClip;
      sparkMvp[5] = scaleClip;
      sparkMvp[10] = 1;
      sparkMvp[12] = (spark.x - pose.tipX) / canvasHalfPx;
      sparkMvp[13] = -(spark.y - pose.tipY) / canvasHalfPx;
      sparkMvp[14] = z;
      sparkMvp[15] = 1;
      writeUniform(slot, {
        baseColor: SPARK_BASE_COLOR,
        metallic: 0,
        mvp: sparkMvp,
        normalMat: SPARK_NORMAL_MAT,
        tint: color,
        tintMix: 1,
      });
      pass.setBindGroup(0, uniformBindGroup, [slot * uniformStride]);
      pass.setVertexBuffer(0, sparkPositionBuffer);
      pass.setVertexBuffer(1, sparkNormalBuffer);
      pass.setIndexBuffer(sparkIndexBuffer, "uint16");
      pass.drawIndexed(SPARK_INDICES.length);
    }

    function draw(
      pose: ModelRenderPose,
      sparks: ReadonlyArray<SparkParticle>,
    ): void {
      if (lost || destroyed) {
        return;
      }
      syncCanvasSize();
      const { colorView, depthView } = ensureAttachments();
      ensureUniformCapacity(Math.max(1, primitiveCount + sparks.length * 2));
      const canvasHalfPx = MODEL_CANVAS_SIZE_PX / 2;
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            clearValue: { a: 0, b: 0, g: 0, r: 0 },
            loadOp: "clear",
            resolveTarget: activeContext.getCurrentTexture().createView(),
            storeOp: "discard",
            view: colorView,
          },
        ],
        depthStencilAttachment: {
          depthClearValue: 1,
          depthLoadOp: "clear",
          depthStoreOp: "discard",
          view: depthView,
        },
      });
      pass.setPipeline(pipeline);

      let slot = 0;
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index]!;
        const modelNode = model.nodes[index];
        if (!modelNode) {
          continue;
        }
        const matrices = buildNodeMatrices(
          model,
          modelNode,
          pose,
          canvasHalfPx,
        );
        const tint = tintForNode(node.role, pose);
        for (const prim of node.primitives) {
          const material =
            model.materials[prim.materialIndex] ?? model.materials[0];
          if (!material) {
            continue;
          }
          writeUniform(slot, {
            baseColor: material.baseColor,
            metallic: material.metallicFactor,
            mvp: matrices.mvp,
            normalMat: matrices.normalMat,
            tint: tint.color,
            tintMix: tint.mix,
          });
          pass.setBindGroup(0, uniformBindGroup, [slot * uniformStride]);
          pass.setVertexBuffer(0, prim.positionBuffer);
          pass.setVertexBuffer(1, prim.normalBuffer);
          pass.setIndexBuffer(prim.indexBuffer, prim.indexFormat);
          pass.drawIndexed(prim.indexCount);
          slot += 1;
        }
      }

      for (const spark of sparks) {
        drawSpark(
          pass,
          spark,
          pose,
          canvasHalfPx,
          slot,
          SPARK_GLOW_COLOR,
          SPARK_GLOW_SCALE,
          -0.45,
        );
        slot += 1;
        drawSpark(
          pass,
          spark,
          pose,
          canvasHalfPx,
          slot,
          BOOST_SPARK_COLOR,
          1,
          -0.55,
        );
        slot += 1;
      }

      pass.end();
      device.queue.submit([encoder.finish()]);
    }

    const effects = createRendererEffects(draw);

    return {
      backend: "webgpu",
      destroy(): void {
        if (destroyed) {
          return;
        }
        destroyed = true;
        for (const buffer of dataBuffers) {
          buffer.destroy();
        }
        uniformBuffer.destroy();
        depthTexture?.destroy();
        msaaTexture?.destroy();
        activeContext.unconfigure();
        device.destroy();
      },
      isLost: () => lost,
      render: effects.render,
      renderSnapshot: effects.renderSnapshot,
    };
  } catch {
    configuredContext?.unconfigure();
    device.destroy();
    return null;
  }
}
