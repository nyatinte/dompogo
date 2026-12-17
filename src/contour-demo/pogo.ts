import type { Collider, RigidBody, World } from "@dimforge/rapier2d";
import type { Polyline, Vec2 } from "../contour/types";
import { WORLD_HEIGHT } from "../contour/types";
import type { RapierApi } from "./rapier";
import { buildTerrain, type TerrainHandle, type TerrainOptions } from "./terrain";

export const FIXED_DT = 1 / 120;
const MAX_FRAME_DT = 0.05;
const MAX_STEPS_PER_FRAME = 8;
const KILL_MARGIN = 200;
const SLIP_DAMPING = 2.5;
const TOPPLE_DRIFT_RATE = 0.8;
const STAND_UP_SPEED = 8;
const TOPPLE_EXTRA_ANGLE_DEG = 30;

export type PogoState =
  | "AIRBORNE"
  | "GROUNDED_CHARGE"
  | "LAUNCH_COOLDOWN"
  | "SLIPPING"
  | "TOPPLING";

export type PogoConfig = {
  gravity: number;
  stickLength: number;
  maxCompression: number;
  tipRadius: number;
  headRadius: number;
  maxAngVel: number;
  angAccel: number;
  angDamping: number;
  maxTilt: number;
  freeRotation: boolean;
  maxGripAngle: number;
  autoCompressTime: number;
  maxChargeTime: number;
  maxHoldExtra: number;
  minJumpSpeed: number;
  maxJumpSpeed: number;
  chargeExponent: number;
  stickDirWeight: number;
  impactCarryRatio: number;
  impactCarryCap: number;
  launchCooldown: number;
  toppleSpeed: number;
  stunDuration: number;
  inputBuffer: number;
  coyote: number;
  maxSpeed: number;
  manualOnly: boolean;
};

export type PogoInput = {
  readonly left: boolean;
  readonly right: boolean;
  readonly jump: boolean;
};

export const NO_POGO_INPUT: PogoInput = {
  jump: false,
  left: false,
  right: false,
};

export type PogoSpawn = {
  readonly x: number;
  readonly y: number;
  readonly angle?: number;
  readonly vx?: number;
  readonly vy?: number;
};

export type PogoSnapshot = {
  readonly pos: Vec2;
  readonly angle: number;
  readonly tip: Vec2;
  readonly compression: number;
  readonly charge: number;
  readonly state: PogoState;
  readonly vel: Vec2;
  readonly groundNormal: Vec2 | null;
};

export type PogoSimOptions = {
  readonly rapier: RapierApi;
  readonly polylines: ReadonlyArray<Polyline>;
  readonly config?: Partial<PogoConfig>;
  readonly spawn?: PogoSpawn;
  readonly terrain?: Partial<TerrainOptions>;
};

export type PogoSim = {
  readonly world: World;
  step(frameDt: number, input?: PogoInput): PogoSnapshot;
  snapshot(): PogoSnapshot;
  respawn(): void;
  setConfig(patch: Partial<PogoConfig>): void;
  setTerrain(
    polylines: ReadonlyArray<Polyline>,
    options?: Partial<TerrainOptions>,
  ): void;
  destroy(): void;
};

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function defaultPogoConfig(): PogoConfig {
  return {
    angAccel: 45,
    angDamping: 20,
    autoCompressTime: 0.09,
    chargeExponent: 0.85,
    coyote: 0.05,
    freeRotation: false,
    gravity: 1100,
    headRadius: 14,
    impactCarryCap: 220,
    impactCarryRatio: 0.35,
    inputBuffer: 0.08,
    launchCooldown: 0.08,
    manualOnly: false,
    maxAngVel: 4.5,
    maxChargeTime: 0.55,
    maxCompression: 18,
    maxGripAngle: degToRad(55),
    maxHoldExtra: 0.25,
    maxJumpSpeed: 860,
    maxSpeed: 1400,
    maxTilt: degToRad(75),
    minJumpSpeed: 430,
    stickDirWeight: 0.85,
    stickLength: 48,
    stunDuration: 0.45,
    tipRadius: 5,
    toppleSpeed: 180,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeAngle(angle: number): number {
  let next = angle;
  while (next > Math.PI) {
    next -= Math.PI * 2;
  }
  while (next <= -Math.PI) {
    next += Math.PI * 2;
  }
  return next;
}

function stickUpOf(angle: number): Vec2 {
  return { x: Math.sin(angle), y: -Math.cos(angle) };
}

function stickDownOf(angle: number): Vec2 {
  return { x: -Math.sin(angle), y: Math.cos(angle) };
}

type TipHit = {
  readonly point: Vec2;
  readonly normal: Vec2;
  readonly penetrating: boolean;
};

export function createPogoSim(options: PogoSimOptions): PogoSim {
  const rapier = options.rapier;
  const cfg: PogoConfig = { ...defaultPogoConfig(), ...options.config };
  const terrainOptions: TerrainOptions = {
    guards: false,
    oriented: true,
    ...options.terrain,
  };
  const spawn: Required<PogoSpawn> = {
    angle: 0,
    vx: 0,
    vy: 0,
    x: 180,
    y: 560,
    ...options.spawn,
  };

  const world = new rapier.World({ x: 0, y: cfg.gravity });
  world.lengthUnit = 72;
  world.timestep = FIXED_DT;

  let terrain: TerrainHandle = buildTerrain(
    world,
    rapier,
    options.polylines,
    terrainOptions,
  );

  const body: RigidBody = world.createRigidBody(
    rapier.RigidBodyDesc.dynamic()
      .setTranslation(spawn.x, spawn.y)
      .setLinvel(spawn.vx, spawn.vy)
      .setCcdEnabled(true)
      .lockRotations()
      .setCanSleep(false),
  );
  let headCollider: Collider = world.createCollider(
    rapier.ColliderDesc.ball(cfg.headRadius).setFriction(0.2),
    body,
  );
  let tipBall = new rapier.Ball(cfg.tipRadius);

  let state: PogoState = "AIRBORNE";
  let angle = spawn.angle;
  let angularVel = 0;
  let pos: Vec2 = { x: spawn.x, y: spawn.y };
  let vel: Vec2 = { x: spawn.vx, y: spawn.vy };
  let lastTip: Vec2 = { x: spawn.x, y: spawn.y };
  let compression = 0;
  let compressionFrac = 0;
  let charge = 0;
  let chargeTime = 0;
  let chargeHeld = false;
  let cooldown = 0;
  let elapsed = 0;
  let lastGroundedAt = Number.NEGATIVE_INFINITY;
  let jumpBufferUntil = Number.NEGATIVE_INFINITY;
  let prevJump = false;
  let groundNormal: Vec2 | null = null;
  let contact: { center: Vec2; normal: Vec2 } | null = null;
  let impactSpeed = 0;
  let toppleTimer = 0;
  let toppleSign = 1;
  let topplePhase: "stun" | "stand" = "stun";
  let standDir: Vec2 = { x: 0, y: -1 };
  let standLiftPerRad = 0;
  let accumulator = 0;

  function tipPosAt(point: Vec2, a: number, comp: number): Vec2 {
    const down = stickDownOf(a);
    const length = cfg.stickLength - comp;
    return { x: point.x + down.x * length, y: point.y + down.y * length };
  }

  lastTip = tipPosAt(pos, angle, 0);

  function readBody(): void {
    const translation = body.translation();
    const linear = body.linvel();
    pos = { x: translation.x, y: translation.y };
    vel = { x: linear.x, y: linear.y };
  }

  function clampVelocity(): void {
    const speed = Math.hypot(vel.x, vel.y);
    if (speed > cfg.maxSpeed) {
      const scale = cfg.maxSpeed / speed;
      vel = { x: vel.x * scale, y: vel.y * scale };
      body.setLinvel(vel, true);
    }
  }

  function respawn(): void {
    angle = spawn.angle;
    angularVel = 0;
    body.setTranslation({ x: spawn.x, y: spawn.y }, true);
    body.setRotation(0, true);
    body.setLinvel({ x: spawn.vx, y: spawn.vy }, true);
    body.setAngvel(0, true);
    pos = { x: spawn.x, y: spawn.y };
    vel = { x: spawn.vx, y: spawn.vy };
    state = "AIRBORNE";
    compression = 0;
    compressionFrac = 0;
    charge = 0;
    chargeTime = 0;
    chargeHeld = false;
    cooldown = 0;
    elapsed = 0;
    lastGroundedAt = Number.NEGATIVE_INFINITY;
    jumpBufferUntil = Number.NEGATIVE_INFINITY;
    prevJump = false;
    groundNormal = null;
    contact = null;
    impactSpeed = 0;
    toppleTimer = 0;
    accumulator = 0;
    lastTip = tipPosAt(pos, angle, 0);
  }

  function queryTip(from: Vec2, to: Vec2): TipHit | null {
    const shapeVel = { x: to.x - from.x, y: to.y - from.y };
    const hit = world.castShape(
      from,
      0,
      shapeVel,
      tipBall,
      0,
      1,
      true,
      undefined,
      undefined,
      undefined,
      body,
    );
    if (hit) {
      const toi = clamp(hit.time_of_impact, 0, 1);
      const center = {
        x: from.x + shapeVel.x * toi,
        y: from.y + shapeVel.y * toi,
      };
      const face = hit.collider;
      const shapeContact = tipBall.contactShape(
        center,
        0,
        face.shape,
        face.translation(),
        face.rotation(),
        cfg.tipRadius,
      );
      if (shapeContact) {
        return {
          normal: { x: shapeContact.normal2.x, y: shapeContact.normal2.y },
          penetrating: hit.time_of_impact <= 0,
          point: { x: shapeContact.point2.x, y: shapeContact.point2.y },
        };
      }
      return {
        normal: { x: hit.normal1.x, y: hit.normal1.y },
        penetrating: hit.time_of_impact <= 0,
        point: { x: hit.witness1.x, y: hit.witness1.y },
      };
    }
    const hits: Array<Collider> = [];
    world.intersectionsWithShape(
      to,
      0,
      tipBall,
      (collider) => {
        hits.push(collider);
        return false;
      },
      undefined,
      undefined,
      undefined,
      body,
    );
    if (hits.length === 0) {
      return null;
    }
    const fallback = hits[0];
    const shapeContact = tipBall.contactShape(
      to,
      0,
      fallback.shape,
      fallback.translation(),
      fallback.rotation(),
      cfg.tipRadius,
    );
    if (!shapeContact) {
      return null;
    }
    return {
      normal: { x: shapeContact.normal2.x, y: shapeContact.normal2.y },
      penetrating: true,
      point: { x: shapeContact.point2.x, y: shapeContact.point2.y },
    };
  }

  function orientedNormal(hit: TipHit, toward: Vec2): Vec2 {
    const dx = toward.x - hit.point.x;
    const dy = toward.y - hit.point.y;
    const flip = hit.normal.x * dx + hit.normal.y * dy < 0;
    const nx = flip ? -hit.normal.x : hit.normal.x;
    const ny = flip ? -hit.normal.y : hit.normal.y;
    const length = Math.hypot(nx, ny) || 1;
    return { x: nx / length, y: ny / length };
  }

  function headImpactSpeed(preVel: Vec2): number {
    let max = 0;
    world.contactPairsWith(headCollider, (other) => {
      world.contactPair(headCollider, other, (manifold) => {
        if (manifold.numContacts() === 0) {
          return;
        }
        const normal = manifold.normal();
        const length = Math.hypot(normal.x, normal.y);
        if (length === 0) {
          return;
        }
        const impact = Math.abs(
          (preVel.x * normal.x + preVel.y * normal.y) / length,
        );
        if (impact > max) {
          max = impact;
        }
      });
    });
    return max;
  }

  function headContactNormal(): Vec2 | null {
    const normals: Array<Vec2> = [];
    world.contactPairsWith(headCollider, (other) => {
      world.contactPair(headCollider, other, (manifold, flipped) => {
        if (normals.length > 0 || manifold.numContacts() === 0) {
          return;
        }
        const normal = manifold.normal();
        const length = Math.hypot(normal.x, normal.y);
        if (length === 0) {
          return;
        }
        const sign = flipped ? 1 : -1;
        normals.push({
          x: (normal.x / length) * sign,
          y: (normal.y / length) * sign,
        });
      });
    });
    return normals[0] ?? null;
  }

  function enterToppling(fallSign: number): void {
    state = "TOPPLING";
    toppleTimer = 0;
    topplePhase = "stun";
    standLiftPerRad = 0;
    toppleSign = fallSign >= 0 ? 1 : -1;
    angularVel = 0;
    compression = 0;
    compressionFrac = 0;
    charge = 0;
    chargeTime = 0;
    chargeHeld = false;
    contact = null;
    groundNormal = null;
  }

  function launch(jumpCharge: number): void {
    if (!contact) {
      return;
    }
    const normal = contact.normal;
    const up = stickUpOf(angle);
    const rawX =
      normal.x * (1 - cfg.stickDirWeight) + up.x * cfg.stickDirWeight;
    const rawY =
      normal.y * (1 - cfg.stickDirWeight) + up.y * cfg.stickDirWeight;
    const rawLength = Math.hypot(rawX, rawY) || 1;
    const dir = { x: rawX / rawLength, y: rawY / rawLength };
    let speed =
      cfg.minJumpSpeed +
      (cfg.maxJumpSpeed - cfg.minJumpSpeed) *
        Math.pow(clamp(jumpCharge, 0, 1), cfg.chargeExponent);
    speed += Math.min(cfg.impactCarryCap, impactSpeed * cfg.impactCarryRatio);
    const down = stickDownOf(angle);
    const bodyPos = {
      x: contact.center.x - down.x * cfg.stickLength,
      y: contact.center.y - down.y * cfg.stickLength,
    };
    const launchVel = { x: dir.x * speed, y: dir.y * speed };
    body.setTranslation(bodyPos, true);
    body.setLinvel(launchVel, true);
    pos = bodyPos;
    vel = launchVel;
    compression = 0;
    compressionFrac = 0;
    charge = 0;
    chargeTime = 0;
    chargeHeld = false;
    impactSpeed = 0;
    state = "LAUNCH_COOLDOWN";
    cooldown = cfg.launchCooldown;
    lastGroundedAt = elapsed;
    lastTip = tipPosAt(pos, angle, 0);
  }

  function snapGrounded(): void {
    if (!contact) {
      return;
    }
    const down = stickDownOf(angle);
    const length = cfg.stickLength - compression;
    const bodyPos = {
      x: contact.center.x - down.x * length,
      y: contact.center.y - down.y * length,
    };
    body.setTranslation(bodyPos, true);
    body.setLinvel({ x: 0, y: 0 }, true);
    pos = bodyPos;
    vel = { x: 0, y: 0 };
    lastTip = tipPosAt(pos, angle, compression);
  }

  function integrateTilt(tilt: number): void {
    if (tilt !== 0) {
      angularVel = clamp(
        angularVel + tilt * cfg.angAccel * FIXED_DT,
        -cfg.maxAngVel,
        cfg.maxAngVel,
      );
    } else {
      angularVel *= Math.exp(-cfg.angDamping * FIXED_DT);
    }
    angle += angularVel * FIXED_DT;
    if (cfg.freeRotation) {
      angle = normalizeAngle(angle);
    } else {
      angle = clamp(angle, -cfg.maxTilt, cfg.maxTilt);
    }
  }

  function handleTipHit(hit: TipHit): boolean {
    const normal = orientedNormal(hit, lastTip);
    groundNormal = normal;
    const up = stickUpOf(angle);
    const theta = Math.acos(clamp(up.x * normal.x + up.y * normal.y, -1, 1));
    const intoGround = vel.x * normal.x + vel.y * normal.y;
    if (theta > cfg.maxGripAngle + degToRad(TOPPLE_EXTRA_ANGLE_DEG)) {
      enterToppling(angle >= 0 ? 1 : -1);
      return false;
    }
    if (theta <= cfg.maxGripAngle) {
      if (intoGround >= 0 && !hit.penetrating) {
        return false;
      }
      contact = {
        center: {
          x: hit.point.x + normal.x * cfg.tipRadius,
          y: hit.point.y + normal.y * cfg.tipRadius,
        },
        normal,
      };
      lastGroundedAt = elapsed;
      impactSpeed = Math.max(0, -intoGround);
      state = "GROUNDED_CHARGE";
      chargeTime = 0;
      charge = 0;
      chargeHeld = false;
      compressionFrac = 0;
      compression = 0;
      angularVel = 0;
      snapGrounded();
      return true;
    }
    state = "SLIPPING";
    lastGroundedAt = elapsed;
    compression = 0;
    contact = null;
    return false;
  }

  function stepGroundedCharge(input: PogoInput, buffered: boolean): void {
    lastGroundedAt = elapsed;
    compression = cfg.maxCompression * compressionFrac;
    snapGrounded();
    const pressing = input.jump || buffered;
    if (!chargeHeld && pressing) {
      chargeHeld = true;
      chargeTime = 0;
    }
    if (chargeHeld) {
      chargeTime += FIXED_DT;
      charge = clamp(chargeTime / cfg.maxChargeTime, 0, 1);
      compressionFrac = charge;
      const released = !input.jump;
      const timedOut = chargeTime >= cfg.maxChargeTime + cfg.maxHoldExtra;
      if (released || timedOut) {
        launch(charge);
        return;
      }
    } else if (!cfg.manualOnly) {
      chargeTime += FIXED_DT;
      charge = 0;
      compressionFrac = clamp(chargeTime / cfg.autoCompressTime, 0, 1);
      if (chargeTime >= cfg.autoCompressTime) {
        launch(0);
        return;
      }
    } else {
      charge = 0;
      compressionFrac = 0;
    }
    compression = cfg.maxCompression * compressionFrac;
    snapGrounded();
  }

  function stepToppling(): void {
    world.step();
    readBody();
    clampVelocity();
    if (topplePhase === "stun") {
      toppleTimer += FIXED_DT;
      angle += toppleSign * TOPPLE_DRIFT_RATE * FIXED_DT;
      if (!cfg.freeRotation) {
        angle = clamp(angle, -cfg.maxTilt, cfg.maxTilt);
      }
      if (toppleTimer >= cfg.stunDuration) {
        topplePhase = "stand";
        const normal = headContactNormal();
        const lift = cfg.stickLength + cfg.tipRadius - cfg.headRadius;
        if (normal && Math.abs(angle) > 0.01) {
          standDir = normal;
          standLiftPerRad = lift / Math.abs(angle);
        } else {
          standLiftPerRad = 0;
        }
      }
    } else {
      vel = { x: 0, y: 0 };
      body.setLinvel(vel, true);
      const remaining = -angle;
      const step =
        Math.sign(remaining) *
        Math.min(Math.abs(remaining), STAND_UP_SPEED * FIXED_DT);
      angle += step;
      angularVel = 0;
      if (standLiftPerRad > 0) {
        const lift = standLiftPerRad * Math.abs(step);
        pos = {
          x: pos.x + standDir.x * lift,
          y: pos.y + standDir.y * lift,
        };
        body.setTranslation(pos, true);
      }
      if (Math.abs(angle) < 0.01) {
        angle = 0;
        state = "AIRBORNE";
        cooldown = 0;
        groundNormal = null;
        lastGroundedAt = Number.NEGATIVE_INFINITY;
        lastTip = tipPosAt(pos, angle, 0);
        return;
      }
    }
    compression = 0;
    lastTip = tipPosAt(pos, angle, 0);
  }

  function stepAirborne(tilt: number, jumpPressed: boolean): void {
    if (
      state === "AIRBORNE" &&
      jumpPressed &&
      cooldown <= 0 &&
      groundNormal !== null &&
      elapsed - lastGroundedAt <= cfg.coyote
    ) {
      // why: coyote grace lets a fresh jump press still fire right after the tip leaves ground.
      const normal = groundNormal;
      const up = stickUpOf(angle);
      const rawX =
        normal.x * (1 - cfg.stickDirWeight) + up.x * cfg.stickDirWeight;
      const rawY =
        normal.y * (1 - cfg.stickDirWeight) + up.y * cfg.stickDirWeight;
      const rawLength = Math.hypot(rawX, rawY) || 1;
      const hop = {
        x: (rawX / rawLength) * cfg.minJumpSpeed,
        y: (rawY / rawLength) * cfg.minJumpSpeed,
      };
      body.setLinvel(hop, true);
      vel = hop;
      state = "LAUNCH_COOLDOWN";
      cooldown = cfg.launchCooldown;
      lastTip = tipPosAt(pos, angle, 0);
      return;
    }
    integrateTilt(tilt);
    const preVel = body.linvel();
    world.step();
    readBody();
    clampVelocity();
    if (
      (state === "AIRBORNE" || state === "SLIPPING") &&
      headImpactSpeed(preVel) >= cfg.toppleSpeed &&
      // why: a ceiling bonk should bounce off, not freeze the player mid-air under it.
      (headContactNormal()?.y ?? -1) <= 0.3
    ) {
      enterToppling(angle >= 0 ? 1 : -1);
      lastTip = tipPosAt(pos, angle, 0);
      return;
    }
    const currentTip = tipPosAt(pos, angle, 0);
    if (state === "LAUNCH_COOLDOWN") {
      cooldown -= FIXED_DT;
      if (cooldown <= 0) {
        cooldown = 0;
        state = "AIRBORNE";
      }
      groundNormal = null;
      lastTip = currentTip;
      return;
    }
    if (state === "AIRBORNE") {
      if (cooldown > 0) {
        cooldown -= FIXED_DT;
        groundNormal = null;
        lastTip = currentTip;
        return;
      }
      const hit = queryTip(lastTip, currentTip);
      let snapped = false;
      if (hit) {
        snapped = handleTipHit(hit);
      } else {
        groundNormal = null;
      }
      if (!snapped) {
        lastTip = currentTip;
      }
      return;
    }
    if (state === "SLIPPING") {
      const hit = queryTip(lastTip, currentTip);
      if (!hit) {
        state = "AIRBORNE";
        groundNormal = null;
        lastTip = currentTip;
        return;
      }
      lastGroundedAt = elapsed;
      const normal = orientedNormal(hit, lastTip);
      groundNormal = normal;
      const up = stickUpOf(angle);
      const theta = Math.acos(clamp(up.x * normal.x + up.y * normal.y, -1, 1));
      if (theta > cfg.maxGripAngle + degToRad(TOPPLE_EXTRA_ANGLE_DEG)) {
        enterToppling(angle >= 0 ? 1 : -1);
        lastTip = currentTip;
        return;
      }
      if (theta <= cfg.maxGripAngle) {
        state = "AIRBORNE";
        lastTip = currentTip;
        return;
      }
      const intoGround = vel.x * normal.x + vel.y * normal.y;
      const tx = vel.x - intoGround * normal.x;
      const ty = vel.y - intoGround * normal.y;
      const damping = Math.exp(-SLIP_DAMPING * FIXED_DT);
      vel = {
        x: normal.x * intoGround + tx * damping,
        y: normal.y * intoGround + ty * damping,
      };
      body.setLinvel(vel, true);
      lastTip = currentTip;
      return;
    }
    lastTip = currentTip;
  }

  function stepFixed(input: PogoInput): void {
    elapsed += FIXED_DT;
    const jumpPressed = input.jump && !prevJump;
    prevJump = input.jump;
    if (jumpPressed) {
      jumpBufferUntil = elapsed + cfg.inputBuffer;
    }
    const buffered = elapsed < jumpBufferUntil;
    const tilt = (input.right ? 1 : 0) - (input.left ? 1 : 0);

    if (state === "TOPPLING") {
      stepToppling();
    } else if (state === "GROUNDED_CHARGE") {
      integrateTilt(tilt);
      stepGroundedCharge(input, buffered);
    } else {
      stepAirborne(tilt, jumpPressed);
    }

    if (pos.y > WORLD_HEIGHT + KILL_MARGIN) {
      respawn();
    }
  }

  function snapshot(): PogoSnapshot {
    return {
      angle,
      charge,
      compression,
      groundNormal: groundNormal ? { x: groundNormal.x, y: groundNormal.y } : null,
      pos: { x: pos.x, y: pos.y },
      state,
      tip: tipPosAt(pos, angle, compression),
      vel: { x: vel.x, y: vel.y },
    };
  }

  return {
    destroy(): void {
      terrain.destroy();
      world.free();
    },
    respawn,
    setConfig(patch: Partial<PogoConfig>): void {
      const prevTipRadius = cfg.tipRadius;
      const prevHeadRadius = cfg.headRadius;
      const prevGravity = cfg.gravity;
      Object.assign(cfg, patch);
      if (cfg.gravity !== prevGravity) {
        world.gravity = { x: 0, y: cfg.gravity };
      }
      if (cfg.tipRadius !== prevTipRadius) {
        tipBall = new rapier.Ball(cfg.tipRadius);
      }
      if (cfg.headRadius !== prevHeadRadius) {
        headCollider.setShape(new rapier.Ball(cfg.headRadius));
      }
    },
    setTerrain(
      polylines: ReadonlyArray<Polyline>,
      nextOptions?: Partial<TerrainOptions>,
    ): void {
      terrain.destroy();
      Object.assign(terrainOptions, nextOptions);
      terrain = buildTerrain(world, rapier, polylines, terrainOptions);
      respawn();
    },
    snapshot,
    step(frameDt: number, input: PogoInput = NO_POGO_INPUT): PogoSnapshot {
      accumulator += Math.min(Math.max(frameDt, 0), MAX_FRAME_DT);
      let steps = 0;
      while (accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
        accumulator -= FIXED_DT;
        stepFixed(input);
        steps += 1;
      }
      if (steps === MAX_STEPS_PER_FRAME) {
        accumulator = 0;
      }
      return snapshot();
    },
    world,
  };
}
