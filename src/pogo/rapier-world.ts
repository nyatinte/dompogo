import type {
  Collider,
  ImpulseJoint,
  PrismaticImpulseJoint,
  RigidBody,
  World,
} from "@dimforge/rapier2d";
import {
  BODY_FRICTION,
  BODY_TO_TIP_PX,
  FIXED_STEP_SEC,
  GRAVITY_M_PER_SEC2,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  SAFE_MIN_JOINT_LENGTH_PX,
  SPRING_LAUNCH_DAMPING,
  SPRING_LAUNCH_STIFFNESS,
  SPRING_MOTOR_MAX_FORCE,
  STICK_MASS_KG,
  TIP_FRICTION,
  TIP_RADIUS,
  TORSO_MASS_KG,
} from "./constants";
import {
  degToRad,
  metersToPx,
  pxToMeters,
  rapierAngleToStage,
  stageAngleToRapier,
  stagePointToRapier,
  type Point2D,
  type Pose,
} from "./coords";
import type { RapierApi } from "./rapier-load";
import type { PogoSimulationConfig, TerrainRect } from "./simulate-types";

export type PogoWorld = {
  readonly world: World;
  readonly torsoBody: RigidBody;
  readonly stickBody: RigidBody;
  readonly torsoCollider: Collider;
  readonly tipCollider: Collider;
  createPivot(): void;
  hasPivot(): boolean;
  removePivot(): void;
  setMotor(targetLengthM: number, stiffness: number, damping: number): void;
  setKinematics(velocity: Point2D, angularDegPerSec: number): void;
  setAngularVelocity(angularDegPerSec: number): void;
  jointLengthM(): number;
  torsoPose(): Pose;
  tipPose(): Pose;
  bodyCenterStage(): Point2D;
  contactNormals(): Array<Point2D>;
  tipNormal(): Point2D | null;
  torsoNormal(): Point2D | null;
  setJointLength(lengthM: number): void;
  setTerrain(rects: ReadonlyArray<TerrainRect>): void;
  colliderCount(): number;
  colliderRects(): ReadonlyArray<TerrainRect>;
  setSpawn(spawn: Point2D): void;
  shiftBodies(dxPx: number, dyPx: number): void;
  reset(): void;
  destroy(): void;
};

function poseOf(body: RigidBody): Pose {
  const translation = body.translation();
  return {
    angleRad: rapierAngleToStage(body.rotation()),
    x: metersToPx(translation.x),
    y: -metersToPx(translation.y),
  };
}

function computeSpawnBodies(spawn: Point2D): {
  tip: Point2D;
  torso: Point2D;
} {
  const tip = stagePointToRapier({
    x: spawn.x,
    y: spawn.y - TIP_RADIUS,
  });
  return {
    tip,
    torso: {
      x: tip.x,
      y: tip.y + pxToMeters(BODY_TO_TIP_PX),
    },
  };
}

export function createPogoWorld(
  api: RapierApi,
  config: PogoSimulationConfig,
): PogoWorld {
  const world = new api.World({ x: 0, y: -GRAVITY_M_PER_SEC2 });
  world.timestep = FIXED_STEP_SEC;

  const terrainBody = world.createRigidBody(api.RigidBodyDesc.fixed());
  const terrainHandles = new Set<number>();
  const terrainColliders: Array<Collider> = [];
  let currentTerrainRects: Array<TerrainRect> = [];

  function setTerrain(rects: ReadonlyArray<TerrainRect>): void {
    for (const existing of terrainColliders) {
      world.removeCollider(existing, true);
    }
    terrainColliders.length = 0;
    terrainHandles.clear();

    const nextRects: Array<TerrainRect> = [];
    for (const rect of rects) {
      const w = Math.max(4, rect.width);
      const h = Math.max(4, rect.height);
      const center = stagePointToRapier({
        x: rect.left + w / 2,
        y: rect.top + h / 2,
      });
      const angleRad = rect.angleRad ?? 0;
      const colliderDesc = api.ColliderDesc.cuboid(
        pxToMeters(w / 2),
        pxToMeters(h / 2),
      ).setTranslation(center.x, center.y);
      if (angleRad !== 0) {
        colliderDesc.setRotation(stageAngleToRapier(angleRad));
      }
      const collider = world.createCollider(colliderDesc, terrainBody);
      terrainColliders.push(collider);
      terrainHandles.add(collider.handle);
      nextRects.push({
        ...(angleRad !== 0 ? { angleRad } : {}),
        height: h,
        left: rect.left,
        top: rect.top,
        width: w,
      });
    }
    currentTerrainRects = nextRects;
  }

  setTerrain(config.terrain);

  let { tip: spawnTip, torso: spawnTorso } = computeSpawnBodies(config.spawn);
  const restLengthM = pxToMeters(BODY_TO_TIP_PX);

  const torsoBody = world.createRigidBody(
    api.RigidBodyDesc.dynamic()
      .setTranslation(spawnTorso.x, spawnTorso.y)
      .setLinearDamping(0)
      .setAngularDamping(0),
  );
  const torsoCollider = world.createCollider(
    api.ColliderDesc.cuboid(
      pxToMeters(PLAYER_WIDTH / 2),
      pxToMeters(PLAYER_HEIGHT / 2),
    )
      .setMass(TORSO_MASS_KG)
      .setFriction(BODY_FRICTION),
    torsoBody,
  );

  const stickBody = world.createRigidBody(
    api.RigidBodyDesc.dynamic()
      .setTranslation(spawnTip.x, spawnTip.y)
      .setLinearDamping(0)
      .setAngularDamping(0)
      .setCcdEnabled(true),
  );
  const tipCollider = world.createCollider(
    api.ColliderDesc.ball(pxToMeters(TIP_RADIUS))
      .setMass(STICK_MASS_KG)
      .setFriction(TIP_FRICTION),
    stickBody,
  );

  const jointData = api.JointData.prismatic(
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: -1 },
  );
  jointData.limitsEnabled = true;
  jointData.limits = [
    pxToMeters(SAFE_MIN_JOINT_LENGTH_PX),
    pxToMeters(BODY_TO_TIP_PX),
  ];
  const joint = world.createImpulseJoint(
    jointData,
    torsoBody,
    stickBody,
    true,
  ) as PrismaticImpulseJoint;
  joint.setContactsEnabled(false);
  joint.configureMotorModel(api.MotorModel.ForceBased);
  joint.setMotorMaxForce(SPRING_MOTOR_MAX_FORCE);
  joint.configureMotorPosition(
    restLengthM,
    SPRING_LAUNCH_STIFFNESS,
    SPRING_LAUNCH_DAMPING,
  );

  let pivot: ImpulseJoint | null = null;

  function jointLengthM(): number {
    const torso = torsoBody.translation();
    const tip = stickBody.translation();
    return Math.hypot(torso.x - tip.x, torso.y - tip.y);
  }

  function findTerrainContacts(collider: Collider): Array<Point2D> {
    const contacts: Array<Collider> = [];
    world.contactPairsWith(collider, (other) => {
      if (terrainHandles.has(other.handle)) {
        contacts.push(other);
      }
    });
    const normals: Array<Point2D> = [];
    for (const other of contacts) {
      world.contactPair(collider, other, (manifold, flipped) => {
        if (manifold.numContacts() === 0) {
          return;
        }
        const vector = manifold.normal();
        if (vector.x === 0 && vector.y === 0) {
          return;
        }
        const sign = flipped ? 1 : -1;
        normals.push({ x: vector.x * sign, y: vector.y * sign });
      });
    }
    return normals;
  }

  function findTerrainContact(collider: Collider): Point2D | null {
    return findTerrainContacts(collider)[0] ?? null;
  }

  function createPivot(): void {
    if (pivot) {
      return;
    }
    const tip = stickBody.translation();
    const pivotData = api.JointData.revolute(
      { x: 0, y: 0 },
      { x: tip.x, y: tip.y },
    );
    pivot = world.createImpulseJoint(pivotData, stickBody, terrainBody, true);
  }

  function removePivot(): void {
    if (!pivot) {
      return;
    }
    world.removeImpulseJoint(pivot, true);
    pivot = null;
  }

  function reset(): void {
    removePivot();
    torsoBody.setTranslation(spawnTorso, true);
    torsoBody.setRotation(0, true);
    torsoBody.setLinvel({ x: 0, y: 0 }, true);
    torsoBody.setAngvel(0, true);
    stickBody.setTranslation(spawnTip, true);
    stickBody.setRotation(0, true);
    stickBody.setLinvel({ x: 0, y: 0 }, true);
    stickBody.setAngvel(0, true);
    joint.configureMotorPosition(
      restLengthM,
      SPRING_LAUNCH_STIFFNESS,
      SPRING_LAUNCH_DAMPING,
    );
  }

  return {
    bodyCenterStage(): Point2D {
      const translation = torsoBody.translation();
      return { x: metersToPx(translation.x), y: -metersToPx(translation.y) };
    },
    colliderCount: () => terrainColliders.length,
    colliderRects: () => currentTerrainRects,
    contactNormals: () => [
      ...findTerrainContacts(tipCollider),
      ...findTerrainContacts(torsoCollider),
    ],
    createPivot,
    destroy(): void {
      removePivot();
      world.free();
    },
    hasPivot: () => pivot !== null,
    jointLengthM,
    removePivot,
    reset,
    setAngularVelocity(angularDegPerSec: number): void {
      const angvel = stageAngleToRapier(degToRad(angularDegPerSec));
      torsoBody.setAngvel(angvel, true);
      stickBody.setAngvel(angvel, true);
    },
    setJointLength(lengthM: number): void {
      const tip = stickBody.translation();
      const angle = torsoBody.rotation();
      torsoBody.setTranslation(
        {
          x: tip.x - Math.sin(angle) * lengthM,
          y: tip.y + Math.cos(angle) * lengthM,
        },
        true,
      );
    },
    setKinematics(velocity: Point2D, angularDegPerSec: number): void {
      const angvel = stageAngleToRapier(degToRad(angularDegPerSec));
      torsoBody.setLinvel(velocity, true);
      stickBody.setLinvel(velocity, true);
      torsoBody.setAngvel(angvel, true);
      stickBody.setAngvel(angvel, true);
    },
    setMotor(targetLengthM: number, stiffness: number, damping: number): void {
      joint.configureMotorPosition(targetLengthM, stiffness, damping);
    },
    setSpawn(spawn: Point2D): void {
      const next = computeSpawnBodies(spawn);
      spawnTip = next.tip;
      spawnTorso = next.torso;
    },
    setTerrain,
    shiftBodies(dxPx: number, dyPx: number): void {
      const dxM = pxToMeters(dxPx);
      const dyM = -pxToMeters(dyPx);
      const torsoPos = torsoBody.translation();
      const stickPos = stickBody.translation();
      torsoBody.setTranslation({ x: torsoPos.x + dxM, y: torsoPos.y + dyM }, true);
      stickBody.setTranslation({ x: stickPos.x + dxM, y: stickPos.y + dyM }, true);
      if (pivot !== null) {
        removePivot();
        createPivot();
      }
    },
    stickBody,
    tipCollider,
    tipNormal: () => findTerrainContact(tipCollider),
    tipPose: () => poseOf(stickBody),
    torsoBody,
    torsoCollider,
    torsoNormal: () => findTerrainContact(torsoCollider),
    torsoPose: () => poseOf(torsoBody),
    world,
  };
}
