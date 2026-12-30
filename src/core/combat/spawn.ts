import { circleHitsAny, circleHitsShape } from '../world/collision.ts';
import type { Shape, Vec, ZoneMap } from '../world/types.ts';
import { SeededRng } from '../rng.ts';
import { monsterForZone, type ZoneMonsterScaling } from '../hiddenDungeon.ts';
import { actorFromDef, type CampSite, type MonsterActor, type MonsterDef } from './types.ts';

export function spawnCampMonsters(
  defs: readonly MonsterDef[],
  camps: readonly CampSite[],
  zones: ReadonlyMap<string, ZoneMap>,
  seed: number,
  spawnSalt: number,
  gridStep: number,
  zoneScaling?: Readonly<Record<string, ZoneMonsterScaling>>,
): MonsterActor[] {
  const byId = new Map(defs.map((def) => [def.id, def]));
  const rng = new SeededRng((seed + spawnSalt) >>> 0);
  const actors: MonsterActor[] = [];
  // Scaled M10 zones spawn last, so existing zones keep their monster positions.
  const scaled = (camp: CampSite): number => (zoneScaling?.[camp.zoneId] ? 1 : 0);
  const ordered = [...camps].sort(
    (a, b) => scaled(a) - scaled(b) || (a.zoneId + ':' + a.id).localeCompare(b.zoneId + ':' + b.id),
  );
  for (const camp of ordered) {
    const base = byId.get(camp.monsterId);
    const def = base ? monsterForZone(base, zoneScaling?.[camp.zoneId], camp) : undefined;
    if (!def) throw new Error(`camp ${camp.id} uses unknown monster ${camp.monsterId}`);
    const zone = zones.get(camp.zoneId);
    if (!zone) throw new Error(`camp ${camp.id} is in unknown zone ${camp.zoneId}`);
    const spots = openSpots(camp.shape, zone, def.bodyRadius, gridStep);
    for (let index = 0; index < def.count; index += 1) {
      const point = spots.length > 0 ? takeSpot(spots, rng) : fallbackPoint(camp.shape, index);
      actors.push(actorFromDef(def, `${def.id}-${camp.id}-${index + 1}`, camp.zoneId, point));
    }
  }
  return actors;
}

function openSpots(shape: Shape, zone: ZoneMap, radius: number, step: number): Vec[] {
  const spots: Vec[] = [];
  if (!(step > 0)) throw new Error('spawn grid step must be positive');
  for (let y = radius; y <= zone.height - radius; y += step) {
    for (let x = radius; x <= zone.width - radius; x += step) {
      const point = { x, y };
      if (!circleHitsShape(point, 0, shape)) continue;
      if (circleHitsAny(point, radius, zone.blockers)) continue;
      spots.push(point);
    }
  }
  return spots;
}

function takeSpot(spots: Vec[], rng: SeededRng): Vec {
  const index = rng.nextInt(0, spots.length);
  const point = spots[index];
  if (!point) throw new Error('spawn spot missing');
  spots.splice(index, 1);
  return point;
}

function fallbackPoint(shape: Shape, index: number): Vec {
  const center = centroid(shape);
  return { x: center.x + index * 0.05, y: center.y };
}

function centroid(shape: Shape): Vec {
  if (shape.kind === 'aabb') {
    return { x: (shape.minX + shape.maxX) / 2, y: (shape.minY + shape.maxY) / 2 };
  }
  if (shape.kind === 'circle') return { x: shape.x, y: shape.y };
  const x = shape.points.reduce((sum, point) => sum + point.x, 0) / shape.points.length;
  const y = shape.points.reduce((sum, point) => sum + point.y, 0) / shape.points.length;
  return { x, y };
}
