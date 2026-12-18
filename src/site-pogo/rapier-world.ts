import type {
  Collider,
  ImpulseJoint,
  PrismaticImpulseJoint,
  RigidBody,
  World,
} from "@dimforge/rapier2d";
import {
  AIR_DRAG_X_PER_SEC,
  AIR_DRAG_Y_PER_SEC,
  BODY_FRICTION,
  BODY_TO_TIP_PX,
  FIXED_STEP_SEC,
  GRAVITY_M_PER_SEC2,
  PHYSICS_SUBSTEPS,
  PLAYER_HEIGHT,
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
import {
  createContactSampler,
  createTerrainColliders,
  type TorsoWorldContact,
  type WorldContact,
} from "./rapier-contacts";
import type { RapierApi } from "./rapier-load";
import type { PogoSimulationConfig } from "./simulate-types";

export type { TorsoWorldContact, WorldContact } from "./rapier-contacts";

export type PogoWorld = {
  readonly world: World;
  readonly torsoBody: RigidBody;
  readonly stickBody: RigidBody;
  readonly torsoCollider: Collider;
  readonly tipCollider: Collider;
  readonly spawnTip: Point2D;
  readonly spawnTorso: Point2D;
  applyAirDrag(): void;
  createPivot(): void;
  hasPivot(): boolean;
  removePivot(): void;
  setMotor(targetLengthM: number, stiffness: number, damping: number): void;
  setKinematics(velocity: Point2D, angularDegPerSec: number): void;
  setAngularVelocity(angularDegPerSec: number): void;
  setAirAngle(angleRad: number): void;
  setChargingAngle(angleRad: number, revertAngleRad: number): boolean;
  jointLengthM(): number;
  torsoPose(): Pose;
  tipPose(): Pose;
  bodyCenterStage(): Point2D;
  contactNormals(): Array<Point2D>;
  tipContact(): WorldContact | null;
  torsoContact(): TorsoWorldContact | null;
  setJointLength(lengthM: number): void;
  reset(): void;
  terrainPolylines(): Array<Array<Point2D>>;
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

export function createPogoWorld(
  api: RapierApi,
  config: PogoSimulationConfig,
): PogoWorld {
  const world = new api.World({ x: 0, y: -GRAVITY_M_PER_SEC2 });
  world.timestep = FIXED_STEP_SEC / PHYSICS_SUBSTEPS;

  const terrainBody = world.createRigidBody(api.RigidBodyDesc.fixed());
  const terrainHandles = createTerrainColliders(
    api,
    world,
    config.terrain,
    terrainBody,
  );

  const spawnTip = stagePointToRapier({
    x: config.spawn.x,
    y: config.spawn.y - TIP_RADIUS,
  });
  const spawnTorso = {
    x: spawnTip.x,
    y: spawnTip.y + pxToMeters(BODY_TO_TIP_PX),
  };
  const restLengthM = pxToMeters(BODY_TO_TIP_PX);

  const torsoBody = world.createRigidBody(
    api.RigidBodyDesc.dynamic()
      .setTranslation(spawnTorso.x, spawnTorso.y)
      .setLinearDamping(0)
      .setAngularDamping(0)
      .setCcdEnabled(true),
  );
  const torsoCollider = world.createCollider(
    api.ColliderDesc.capsule(
      pxToMeters(PLAYER_HEIGHT / 2 - TIP_RADIUS),
      pxToMeters(TIP_RADIUS),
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
  let pivotAnchor: Point2D | null = null;

  function jointLengthM(): number {
    const torso = torsoBody.translation();
    const tip = stickBody.translation();
    return Math.hypot(torso.x - tip.x, torso.y - tip.y);
  }

  const contactSampler = createContactSampler({
    terrainHandles,
    tipCollider,
    torsoBody,
    torsoCollider,
    world,
  });

  function torsoCollides(position: Point2D, rapierAngle: number): boolean {
    const prediction =
      world.integrationParameters.normalizedPredictionDistance *
      world.integrationParameters.lengthUnit;
    for (const handle of terrainHandles) {
      const terrain = world.getCollider(handle);
      if (
        terrain.contactShape(
          torsoCollider.shape,
          position,
          rapierAngle,
          prediction,
        )
      ) {
        return true;
      }
    }
    return false;
  }

  function removePivot(): void {
    torsoBody.setGravityScale(1, true);
    stickBody.setGravityScale(1, true);
    pivotAnchor = null;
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

  const airDragX = Math.exp(-AIR_DRAG_X_PER_SEC * FIXED_STEP_SEC);
  const airDragY = Math.exp(-AIR_DRAG_Y_PER_SEC * FIXED_STEP_SEC);

  return {
    applyAirDrag(): void {
      for (const body of [torsoBody, stickBody]) {
        const velocity = body.linvel();
        body.setLinvel(
          { x: velocity.x * airDragX, y: velocity.y * airDragY },
          true,
        );
      }
    },
    bodyCenterStage(): Point2D {
      const translation = torsoBody.translation();
      return { x: metersToPx(translation.x), y: -metersToPx(translation.y) };
    },
    createPivot(): void {
      if (pivot) {
        return;
      }
      const tip = stickBody.translation();
      pivotAnchor = { x: tip.x, y: tip.y };
      torsoBody.setGravityScale(0, true);
      stickBody.setGravityScale(0, true);
      torsoBody.setLinvel({ x: 0, y: 0 }, true);
      stickBody.setLinvel({ x: 0, y: 0 }, true);
      torsoBody.setAngvel(0, true);
      stickBody.setAngvel(0, true);
      const pivotData = api.JointData.revolute(
        { x: 0, y: 0 },
        { x: pivotAnchor.x, y: pivotAnchor.y },
      );
      pivot = world.createImpulseJoint(pivotData, stickBody, terrainBody, true);
    },
    destroy(): void {
      removePivot();
      world.free();
    },
    contactNormals: contactSampler.contactNormals,
    hasPivot: () => pivot !== null,
    jointLengthM,
    removePivot,
    reset,
    setAngularVelocity(angularDegPerSec: number): void {
      const angvel = stageAngleToRapier(degToRad(angularDegPerSec));
      torsoBody.setAngvel(angvel, true);
      stickBody.setAngvel(angvel, true);
    },
    setAirAngle(angleRad: number): void {
      const rapierAngle = stageAngleToRapier(angleRad);
      const torsoPos = torsoBody.translation();
      if (torsoCollides(torsoPos, rapierAngle)) {
        return;
      }
      const lengthM = jointLengthM();
      torsoBody.setRotation(rapierAngle, true);
      stickBody.setRotation(rapierAngle, true);
      stickBody.setTranslation(
        {
          x: torsoPos.x + Math.sin(rapierAngle) * lengthM,
          y: torsoPos.y - Math.cos(rapierAngle) * lengthM,
        },
        true,
      );
    },
    setChargingAngle(angleRad: number, revertAngleRad: number): boolean {
      const tip = pivotAnchor ?? stickBody.translation();
      const poseAt = (targetAngleRad: number) => {
        const lengthM = jointLengthM();
        const rapierAngle = stageAngleToRapier(targetAngleRad);
        return {
          position: {
            x: tip.x - Math.sin(rapierAngle) * lengthM,
            y: tip.y + Math.cos(rapierAngle) * lengthM,
          },
          rapierAngle,
        };
      };
      const proposed = poseAt(angleRad);
      const collides = torsoCollides(proposed.position, proposed.rapierAngle);
      const applied = collides ? poseAt(revertAngleRad) : proposed;
      if (pivotAnchor) {
        stickBody.setTranslation(pivotAnchor, true);
        stickBody.setLinvel({ x: 0, y: 0 }, true);
      }
      torsoBody.setTranslation(applied.position, true);
      torsoBody.setRotation(applied.rapierAngle, true);
      stickBody.setRotation(applied.rapierAngle, true);
      return collides;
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
    spawnTip,
    spawnTorso,
    stickBody,
    terrainPolylines(): Array<Array<Point2D>> {
      return config.terrain.map((polyline) => [...polyline.points]);
    },
    tipCollider,
    tipContact: contactSampler.tipContact,
    tipPose: () => poseOf(stickBody),
    torsoBody,
    torsoCollider,
    torsoContact: contactSampler.torsoContact,
    torsoPose: () => poseOf(torsoBody),
    world,
  };
}
