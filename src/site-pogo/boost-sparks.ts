import { BOOST_SPARK_COUNT, BOOST_SPARK_LIFETIME_MS } from "./constants";
import type { Point2D } from "./coords";

export type SparkParticle = {
  readonly ageMs: number;
  readonly lifetimeMs: number;
  readonly sizePx: number;
  readonly vx: number;
  readonly vy: number;
  readonly x: number;
  readonly y: number;
};

const SPARK_GRAVITY_PX_PER_SEC2 = 300;
const SPARK_BASE_SPEED_PX_PER_SEC = 95;
const SPARK_SPEED_STEP_PX_PER_SEC = 40;
const SPARK_BASE_SIZE_PX = 3.8;
const SPARK_SIZE_STEP_PX = 1.4;

export function spawnBoostSparks(origin: Point2D): Array<SparkParticle> {
  const particles: Array<SparkParticle> = [];
  for (let i = 0; i < BOOST_SPARK_COUNT; i += 1) {
    const t = BOOST_SPARK_COUNT > 1 ? i / (BOOST_SPARK_COUNT - 1) : 0.5;
    const angle = -Math.PI * (0.94 - 0.88 * t);
    const speed =
      SPARK_BASE_SPEED_PX_PER_SEC + (i % 4) * SPARK_SPEED_STEP_PX_PER_SEC;
    particles.push({
      ageMs: 0,
      lifetimeMs: BOOST_SPARK_LIFETIME_MS,
      sizePx: SPARK_BASE_SIZE_PX + (i % 3) * SPARK_SIZE_STEP_PX,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      x: origin.x,
      y: origin.y,
    });
  }
  return particles;
}

export function stepBoostSparks(
  particles: ReadonlyArray<SparkParticle>,
  dtMs: number,
): Array<SparkParticle> {
  if (dtMs <= 0 || particles.length === 0) {
    return particles.length === 0 ? [] : [...particles];
  }
  const dtSec = dtMs / 1000;
  const next: Array<SparkParticle> = [];
  for (const particle of particles) {
    const ageMs = particle.ageMs + dtMs;
    if (ageMs >= particle.lifetimeMs) {
      continue;
    }
    const vy = particle.vy + SPARK_GRAVITY_PX_PER_SEC2 * dtSec;
    next.push({
      ageMs,
      lifetimeMs: particle.lifetimeMs,
      sizePx: particle.sizePx,
      vx: particle.vx,
      vy,
      x: particle.x + particle.vx * dtSec,
      y: particle.y + vy * dtSec,
    });
  }
  return next;
}
