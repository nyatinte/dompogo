import type { ColliderDesc, RigidBody, World } from "@dimforge/rapier2d";
import type { Polyline } from "../contour/types";
import { WORLD_HEIGHT, WORLD_WIDTH } from "../contour/types";
import type { RapierApi } from "./rapier";

export type TerrainOptions = {
  readonly oriented: boolean;
  readonly guards: boolean;
};

export type TerrainHandle = {
  readonly body: RigidBody;
  readonly colliderCount: number;
  destroy(): void;
};

const GUARD_SIZE = 60;
const GUARD_SPAN = 720;

function polylineDesc(
  rapier: RapierApi,
  polyline: Polyline,
  oriented: boolean,
): ColliderDesc | null {
  const count = polyline.points.length;
  if (count < 2) {
    return null;
  }
  const vertices = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    vertices[i * 2] = polyline.points[i].x;
    vertices[i * 2 + 1] = polyline.points[i].y;
  }
  const edges = polyline.closed ? count : count - 1;
  const indices = new Uint32Array(edges * 2);
  for (let i = 0; i < edges; i += 1) {
    indices[i * 2] = i;
    indices[i * 2 + 1] = (i + 1) % count;
  }
  // why: contour polylines are exact one-sided surfaces; convexDecomposition fallback is unnecessary unless a polyline fails to build.
  return rapier.ColliderDesc.polyline(
    vertices,
    indices,
    oriented ? rapier.PolylineFlags.ORIENTED : undefined,
  );
}

function addGuards(rapier: RapierApi, world: World, body: RigidBody): number {
  const guards: Array<[number, number, number, number]> = [
    [-GUARD_SIZE, WORLD_HEIGHT / 2, GUARD_SIZE, GUARD_SPAN],
    [WORLD_WIDTH + GUARD_SIZE, WORLD_HEIGHT / 2, GUARD_SIZE, GUARD_SPAN],
    [
      WORLD_WIDTH / 2,
      WORLD_HEIGHT + GUARD_SIZE,
      WORLD_WIDTH / 2 + GUARD_SIZE,
      GUARD_SIZE,
    ],
  ];
  for (const [cx, cy, hx, hy] of guards) {
    world.createCollider(
      rapier.ColliderDesc.cuboid(hx, hy).setTranslation(cx, cy),
      body,
    );
  }
  return guards.length;
}

export function buildTerrain(
  world: World,
  rapier: RapierApi,
  polylines: ReadonlyArray<Polyline>,
  options: TerrainOptions,
): TerrainHandle {
  const body = world.createRigidBody(rapier.RigidBodyDesc.fixed());
  let colliderCount = 0;
  for (const polyline of polylines) {
    const desc = polylineDesc(rapier, polyline, options.oriented);
    if (!desc) {
      continue;
    }
    world.createCollider(desc, body);
    colliderCount += 1;
  }
  if (options.guards) {
    colliderCount += addGuards(rapier, world, body);
  }
  let destroyed = false;
  return {
    body,
    colliderCount,
    destroy(): void {
      if (destroyed) {
        return;
      }
      destroyed = true;
      world.removeRigidBody(body);
    },
  };
}
