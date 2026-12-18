import type { World } from "@dimforge/rapier2d";
import type { Polyline, Vec2 } from "../contour/types";
import { WORLD_HEIGHT, WORLD_WIDTH } from "../contour/types";
import { BODY_TO_TIP_PX, MAX_COMPRESSION_PX } from "../site-pogo/constants";
import { createPogoSimulationWith } from "../site-pogo/simulate";
import type {
  PogoInputState,
  PogoSimulation,
  TerrainPolyline,
} from "../site-pogo/simulate-types";
import type { PogoTuneOverrides } from "../site-pogo/tune";
import type { RapierApi } from "./rapier";

export type PogoInput = PogoInputState;

export type PogoSnapshot = {
  readonly pos: Vec2;
  readonly angle: number;
  readonly tip: Vec2;
  readonly compression: number;
  readonly boostReady: boolean;
  readonly grounded: boolean;
  readonly ouch: boolean;
  readonly state: string;
  readonly vel: Vec2;
  readonly raw: ReturnType<PogoSimulation["step"]>;
};

export type PogoSimOptions = {
  readonly rapier: RapierApi;
  readonly polylines: ReadonlyArray<Polyline>;
  readonly spawn: Vec2;
  readonly guards: boolean;
  readonly width?: number;
  readonly height?: number;
};

export type PogoSim = {
  readonly world: World;
  step(frameDt: number, input: PogoInput): PogoSnapshot;
  snapshot(): PogoSnapshot;
  respawn(): void;
  setSpawn(spawn: Vec2): void;
  setTerrain(
    polylines: ReadonlyArray<Polyline>,
    guards: boolean,
    spawn?: Vec2,
  ): void;
  setTune(overrides: PogoTuneOverrides): void;
  destroy(): void;
};

const NO_GOAL = { maxX: -1, maxY: -1, minX: 0, minY: 0 };
const IDLE: PogoInput = { jump: false, left: false, right: false };

function guardPolyline(width: number, height: number): TerrainPolyline {
  return {
    closed: false,
    points: [
      { x: 2, y: -height },
      { x: 2, y: height - 2 },
      { x: width - 2, y: height - 2 },
      { x: width - 2, y: -height },
    ],
  };
}

function toTerrain(
  polylines: ReadonlyArray<Polyline>,
  guards: boolean,
  width: number,
  height: number,
): Array<TerrainPolyline> {
  const terrain = polylines.map((polyline) => ({
    closed: polyline.closed,
    points: polyline.points.map((point) => ({ x: point.x, y: point.y })),
  }));
  return guards ? [...terrain, guardPolyline(width, height)] : terrain;
}

function stateLabel(grounded: boolean, ouch: boolean, boost: boolean): string {
  const base = ouch ? "BONK" : grounded ? "GROUNDED" : "AIR";
  return boost ? `${base} +BOOST` : base;
}

export function createPogoSim(options: PogoSimOptions): PogoSim {
  const { rapier } = options;
  const width = options.width ?? WORLD_WIDTH;
  const height = options.height ?? WORLD_HEIGHT;
  let spawn = options.spawn;
  let tune: PogoTuneOverrides = {};
  let polylines = options.polylines;
  let guards = options.guards;
  let sim: PogoSimulation = build(polylines, guards);
  let current = sample(sim.step(0, IDLE), 0, null);

  function build(
    terrain: ReadonlyArray<Polyline>,
    withGuards: boolean,
  ): PogoSimulation {
    const next = createPogoSimulationWith(rapier, {
      goalZone: NO_GOAL,
      spawn,
      stageBounds: { maxX: width, maxY: height, minX: 0, minY: -height },
      terrain: toTerrain(terrain, withGuards, width, height),
    });
    next.setTune(tune);
    return next;
  }

  function sample(
    raw: ReturnType<PogoSimulation["step"]>,
    frameDt: number,
    previous: PogoSnapshot | null,
  ): PogoSnapshot {
    const pos = { x: raw.body.x, y: raw.body.y };
    const length = Math.hypot(raw.tip.x - pos.x, raw.tip.y - pos.y);
    const vel =
      previous && frameDt > 0
        ? {
            x: (pos.x - previous.pos.x) / frameDt,
            y: (pos.y - previous.pos.y) / frameDt,
          }
        : { x: 0, y: 0 };
    return {
      angle: raw.body.angleRad,
      boostReady: raw.boostReady,
      compression: Math.min(
        MAX_COMPRESSION_PX,
        Math.max(0, BODY_TO_TIP_PX - length),
      ),
      grounded: raw.grounded,
      ouch: raw.ouch,
      pos,
      raw,
      state: stateLabel(raw.grounded, raw.ouch, raw.boostReady),
      tip: { x: raw.tip.x, y: raw.tip.y },
      vel,
    };
  }

  return {
    destroy(): void {
      sim.destroy();
    },
    respawn(): void {
      sim.respawn("manual");
      current = sample(sim.step(0, IDLE), 0, null);
    },
    setSpawn(nextSpawn): void {
      spawn = nextSpawn;
      sim.destroy();
      sim = build(polylines, guards);
      current = sample(sim.step(0, IDLE), 0, null);
    },
    setTerrain(nextPolylines, nextGuards, nextSpawn): void {
      spawn = nextSpawn ?? spawn;
      polylines = nextPolylines;
      guards = nextGuards;
      sim.destroy();
      sim = build(polylines, guards);
      current = sample(sim.step(0, IDLE), 0, null);
    },
    setTune(overrides): void {
      tune = overrides;
      sim.setTune(tune);
    },
    snapshot: () => current,
    step(frameDt, input): PogoSnapshot {
      current = sample(sim.step(frameDt * 1000, input), frameDt, current);
      return current;
    },
    get world(): World {
      return sim.world;
    },
  };
}
