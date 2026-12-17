import type { ModelRenderPose } from "./model-transform";
import type { PogoSnapshot } from "./simulate-types";

export type PogoRendererBackend = "webgl" | "webgpu";

export type PogoRenderer3D = {
  readonly backend: PogoRendererBackend;
  destroy(): void;
  isLost(): boolean;
  render(pose: ModelRenderPose): void;
  renderSnapshot(snapshot: PogoSnapshot, dtMs?: number): void;
};

export type Renderer3DOptions = {
  readonly fetchImpl?: typeof fetch;
  readonly modelUrl?: string;
  readonly onContextLost?: () => void;
};
