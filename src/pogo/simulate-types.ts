import type { Box2D, Point2D, Pose } from "./coords";

export type PogoInputState = {
  readonly jump: boolean;
  readonly left: boolean;
  readonly right: boolean;
};

export type TerrainRect = {
  readonly angleRad?: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

export type PogoSnapshot = {
  readonly body: Pose;
  readonly boostReady: boolean;
  readonly colliderRects: ReadonlyArray<TerrainRect>;
  readonly colliders: number;
  readonly grounded: boolean;
  readonly ouch: boolean;
  readonly physicsStepCount: number;
  readonly tip: Pose;
};

export type PogoSimulationConfig = {
  readonly spawn: Point2D;
  readonly stageBounds: Box2D;
  readonly terrain: ReadonlyArray<TerrainRect>;
};

export type PogoSimulation = {
  step(dtMs: number, input: PogoInputState): PogoSnapshot;
  setTerrain(terrain: ReadonlyArray<TerrainRect>): void;
  setStageBounds(bounds: Box2D): void;
  setSpawn(spawn: Point2D): void;
  shiftPlayer(dxPx: number, dyPx: number): void;
  respawn(): void;
  destroy(): void;
};
