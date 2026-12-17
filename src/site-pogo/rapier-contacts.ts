import type { Collider, RigidBody, World } from "@dimforge/rapier2d";
import { TERRAIN_MIN_EDGE_PX } from "./constants";
import {
  metersToPx,
  rapierPointToStage,
  stagePointToRapier,
  type Point2D,
} from "./coords";
import { buildPolylineGeometry, toRapierPolyline } from "./polyline";
import type { RapierApi } from "./rapier-load";
import type { TerrainPolyline } from "./simulate-types";

export type WorldContact = {
  readonly normal: Point2D;
  readonly offset: Point2D;
};

export type TorsoWorldContact = WorldContact & {
  readonly part: "head" | "body";
};

export type ContactSamplerDeps = {
  readonly terrainHandles: ReadonlySet<number>;
  readonly tipCollider: Collider;
  readonly torsoBody: RigidBody;
  readonly torsoCollider: Collider;
  readonly world: World;
};

export type ContactSampler = {
  contactNormals(): Array<Point2D>;
  tipContact(): WorldContact | null;
  torsoContact(): TorsoWorldContact | null;
};

export function createTerrainColliders(
  api: RapierApi,
  world: World,
  terrain: ReadonlyArray<TerrainPolyline>,
  body: RigidBody,
): Set<number> {
  const handles = new Set<number>();
  for (const polyline of terrain) {
    const geometry = buildPolylineGeometry(
      polyline.points,
      polyline.closed,
      TERRAIN_MIN_EDGE_PX,
    );
    if (!geometry) {
      continue;
    }
    const converted = toRapierPolyline(geometry, stagePointToRapier);
    const collider = world.createCollider(
      api.ColliderDesc.polyline(converted.vertices, converted.indices),
      body,
    );
    handles.add(collider.handle);
  }
  return handles;
}

export function createContactSampler(deps: ContactSamplerDeps): ContactSampler {
  const { terrainHandles, tipCollider, torsoBody, torsoCollider, world } = deps;

  function findTerrainSamples(
    collider: Collider,
  ): Array<{ readonly normal: Point2D; readonly point: Point2D }> {
    const contacts: Array<Collider> = [];
    world.contactPairsWith(collider, (other) => {
      if (terrainHandles.has(other.handle)) {
        contacts.push(other);
      }
    });
    const samples: Array<{
      readonly normal: Point2D;
      readonly point: Point2D;
    }> = [];
    for (const other of contacts) {
      world.contactPair(collider, other, (manifold, _flipped) => {
        const contactCount = manifold.numSolverContacts();
        if (contactCount === 0) {
          return;
        }
        let sumX = 0;
        let sumY = 0;
        let validCount = 0;
        for (let i = 0; i < contactCount; i += 1) {
          const point = manifold.solverContactPoint(i);
          if (!point) {
            continue;
          }
          sumX += point.x;
          sumY += point.y;
          validCount += 1;
        }
        if (validCount === 0) {
          return;
        }
        const vector = manifold.normal();
        samples.push({
          normal: { x: vector.x, y: -vector.y },
          point: rapierPointToStage({
            x: sumX / validCount,
            y: sumY / validCount,
          }),
        });
      });
    }
    return samples;
  }

  function contactFromSample(sample: {
    readonly normal: Point2D;
    readonly point: Point2D;
  }): WorldContact {
    const center = torsoBody.translation();
    return {
      normal: sample.normal,
      offset: {
        x: sample.point.x - metersToPx(center.x),
        y: sample.point.y + metersToPx(center.y),
      },
    };
  }

  return {
    contactNormals: () => [
      ...findTerrainSamples(tipCollider).map((sample) => sample.normal),
      ...findTerrainSamples(torsoCollider).map((sample) => sample.normal),
    ],
    tipContact(): WorldContact | null {
      const sample = findTerrainSamples(tipCollider)[0];
      return sample ? contactFromSample(sample) : null;
    },
    torsoContact(): TorsoWorldContact | null {
      const sample = findTerrainSamples(torsoCollider)[0];
      if (!sample) {
        return null;
      }
      const center = torsoBody.translation();
      const rotation = torsoBody.rotation();
      const point = stagePointToRapier(sample.point);
      const offsetX = point.x - center.x;
      const offsetY = point.y - center.y;
      const along =
        offsetX * -Math.sin(rotation) + offsetY * Math.cos(rotation);
      return {
        ...contactFromSample(sample),
        part: along > 0 ? "head" : "body",
      };
    },
  };
}
