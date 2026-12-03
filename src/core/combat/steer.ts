import { resolveCircleMove } from '../world/collision.ts';
import type { Aabb, Shape, Vec } from '../world/types.ts';

const LOOKAHEAD = 24;

/**
 * Step toward a point and slide along blockers. If the direct step does not
 * get closer, probe both wall-follow directions and take the one whose
 * lookahead ends nearer the target.
 */
export function steerTowards(
  position: Vec,
  target: Vec,
  speed: number,
  radius: number,
  blockers: readonly Shape[],
  bounds: Aabb,
): Vec {
  const dx = target.x - position.x;
  const dy = target.y - position.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6 || speed <= 0) return { x: position.x, y: position.y };
  const step = Math.min(speed, length);
  const desired = { x: (dx / length) * step, y: (dy / length) * step };
  const direct = resolveCircleMove(position, desired, radius, blockers, bounds);
  const movedX = direct.x - position.x;
  const movedY = direct.y - position.y;
  const progress = (movedX * desired.x + movedY * desired.y) / (step * step);
  if (progress >= 0.8) return direct;
  const left = { x: -desired.y, y: desired.x };
  const right = { x: desired.y, y: -desired.x };
  const leftScore = probe(position, left, target, step, radius, blockers, bounds);
  const rightScore = probe(position, right, target, step, radius, blockers, bounds);
  const along = leftScore <= rightScore ? left : right;
  const followed = resolveCircleMove(position, along, radius, blockers, bounds);
  if (Math.hypot(followed.x - position.x, followed.y - position.y) > 1e-4) return followed;
  return direct;
}

/** Greedy walk that keeps a tangent when the straight step does not close in. */
function probe(
  position: Vec,
  tangent: Vec,
  target: Vec,
  stepLength: number,
  radius: number,
  blockers: readonly Shape[],
  bounds: Aabb,
): number {
  let point = position;
  const tangentLength = Math.hypot(tangent.x, tangent.y) || 1;
  for (let hop = 0; hop < LOOKAHEAD; hop += 1) {
    const dx = target.x - point.x;
    const dy = target.y - point.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.2) break;
    const step = Math.min(stepLength, length);
    const desired = { x: (dx / length) * step, y: (dy / length) * step };
    const straight = resolveCircleMove(point, desired, radius, blockers, bounds);
    const movedX = straight.x - point.x;
    const movedY = straight.y - point.y;
    const progress = (movedX * desired.x + movedY * desired.y) / (step * step);
    const scale = step / tangentLength;
    const next =
      progress >= 0.8
        ? straight
        : resolveCircleMove(
            point,
            { x: tangent.x * scale, y: tangent.y * scale },
            radius,
            blockers,
            bounds,
          );
    if (Math.hypot(next.x - point.x, next.y - point.y) < 1e-4) break;
    point = next;
  }
  return Math.hypot(target.x - point.x, target.y - point.y);
}
