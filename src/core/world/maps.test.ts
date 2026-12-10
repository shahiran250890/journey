import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Simulation } from '../simulation.ts';
import { circleHitsAny, circleHitsShape } from './collision.ts';
import { parseTiledMap, parseTileset } from './tiled.ts';
import type { Shape, Vec, ZoneMap, ZoneTrigger } from './types.ts';

const RADIUS = 0.28;
const SPEED = 0.15;

function loadMaps(): {
  maps: ZoneMap[];
  tilesetImages: { image: string; width: number; height: number }[];
} {
  const tilesetJson = JSON.parse(readFileSync('content/maps/journey-iso.tsj', 'utf8')) as unknown;
  const tileset = parseTileset(tilesetJson);
  const maps = ['town', 'overworld', 'dungeon'].map((name) => {
    const json = JSON.parse(readFileSync(`content/maps/${name}.tmj`, 'utf8')) as unknown;
    return parseTiledMap(json, { 'journey-iso.tsj': tilesetJson });
  });
  return {
    maps,
    tilesetImages: tileset.tiles.map((tile) => ({
      image: tile.image,
      width: tile.imageWidth,
      height: tile.imageHeight,
    })),
  };
}

function simulation(maps: readonly ZoneMap[], zoneId: string, spawnId: string): Simulation {
  return new Simulation({
    seed: 1,
    moveSpeedPerTick: SPEED,
    spawn: { x: 0, y: 0 },
    zones: maps,
    startingZone: zoneId,
    startingSpawn: spawnId,
    bodyRadius: RADIUS,
    transitionLockTicks: 15,
  });
}

function readPng(file: string): { width: number; height: number; pixels: Buffer } {
  const buffer = readFileSync(file);
  let offset = 8;
  let width = 0;
  let height = 0;
  const chunks: Buffer[] = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
    } else if (type === 'IDAT') chunks.push(data);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const pixels = Buffer.alloc(width * height * 4);
  const stride = width * 4 + 1;
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    if (raw[row] !== 0) throw new Error(`${file} uses a PNG filter`);
    raw.copy(pixels, y * width * 4, row + 1, row + 1 + width * 4);
  }
  return { width, height, pixels };
}

function pixel(
  image: { width: number; pixels: Buffer },
  x: number,
  y: number,
): [number, number, number, number] {
  const index = (y * image.width + x) * 4;
  return [
    image.pixels[index] ?? 0,
    image.pixels[index + 1] ?? 0,
    image.pixels[index + 2] ?? 0,
    image.pixels[index + 3] ?? 0,
  ];
}

function hits(point: Vec, shapes: readonly Shape[]): boolean {
  return (
    circleHitsAny(point, RADIUS, shapes) ||
    point.x < RADIUS ||
    point.y < RADIUS ||
    point.x > 10_000 ||
    point.y > 10_000
  );
}

function insideMap(point: Vec, map: ZoneMap): boolean {
  return (
    point.x >= RADIUS &&
    point.y >= RADIUS &&
    point.x <= map.width - RADIUS &&
    point.y <= map.height - RADIUS
  );
}

function tileOpen(map: ZoneMap, column: number, row: number, clearance = RADIUS): boolean {
  if (column < 0 || row < 0 || column >= map.width || row >= map.height) return false;
  const center = { x: column + 0.5, y: row + 0.5 };
  return insideMap(center, map) && !circleHitsAny(center, clearance, map.blockers);
}

function pathBetween(map: ZoneMap, from: Vec, to: Vec, clearance = RADIUS): Vec[] | null {
  const start = { x: Math.floor(from.x), y: Math.floor(from.y) };
  const goal = { x: Math.floor(to.x), y: Math.floor(to.y) };
  const key = (x: number, y: number) => `${x},${y}`;
  const previous = new Map<string, string | null>();
  const queue = [start];
  previous.set(key(start.x, start.y), null);
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    if (!current) break;
    if (current.x === goal.x && current.y === goal.y) break;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const next = { x: current.x + dx, y: current.y + dy };
      const id = key(next.x, next.y);
      if (previous.has(id) || !tileOpen(map, next.x, next.y, clearance)) continue;
      previous.set(id, key(current.x, current.y));
      queue.push(next);
    }
  }
  const goalKey = key(goal.x, goal.y);
  if (!previous.has(goalKey)) return null;
  const points: Vec[] = [];
  let cursor: string | null = goalKey;
  while (cursor) {
    const [x, y] = cursor.split(',').map(Number);
    points.push({ x: (x ?? 0) + 0.5, y: (y ?? 0) + 0.5 });
    cursor = previous.get(cursor) ?? null;
  }
  points.reverse();
  return points;
}

function triggerPoint(map: ZoneMap, trigger: ZoneTrigger): Vec {
  for (let row = 0; row < map.height; row += 1) {
    for (let column = 0; column < map.width; column += 1) {
      const center = { x: column + 0.5, y: row + 0.5 };
      if (tileOpen(map, column, row) && circleHitsShape(center, 0.05, trigger.shape)) return center;
    }
  }
  throw new Error(`${map.id} trigger ${trigger.id} has no open tile`);
}

function walkToZone(
  sim: Simulation,
  map: ZoneMap,
  trigger: ZoneTrigger,
  destination: string,
): void {
  const goal = triggerPoint(map, trigger);
  const route = pathBetween(map, sim.getState().player, goal);
  expect(route, `${map.id} route to ${trigger.id}`).not.toBeNull();
  if (!route) return;
  let step = 0;
  let stuck = 0;
  let previous = sim.getState().player;
  for (let tick = 0; tick < 6000; tick += 1) {
    if (sim.getState().zoneId === destination) return;
    const target = route[Math.min(step, route.length - 1)];
    if (!target) break;
    const position = sim.getState().player;
    if (Math.hypot(target.x - position.x, target.y - position.y) < 0.45) step += 1;
    sim.enqueue({ type: 'move', x: target.x - position.x, y: target.y - position.y });
    sim.tick();
    if (sim.getState().zoneId === destination) return;
    const next = sim.getState().player;
    if (Math.hypot(next.x - previous.x, next.y - previous.y) < 0.0001) stuck += 1;
    else stuck = 0;
    previous = next;
    if (stuck > 45) {
      throw new Error(
        `stuck in ${sim.getState().zoneId} at ${next.x.toFixed(2)},${next.y.toFixed(2)} going to ${trigger.id}`,
      );
    }
  }
  throw new Error(`did not enter ${destination} from ${map.id}`);
}

describe('shipped isometric maps', () => {
  const { maps, tilesetImages } = loadMaps();
  const byId = new Map(maps.map((map) => [map.id, map]));

  it('ships a tileset whose images exist and match the declared size', () => {
    expect(tilesetImages.length).toBeGreaterThan(0);
    for (const tile of tilesetImages) {
      const file = path.join('content/maps', tile.image);
      expect(existsSync(file), tile.image).toBe(true);
      const header = readFileSync(file);
      expect(header.readUInt32BE(16)).toBe(tile.width);
      expect(header.readUInt32BE(20)).toBe(tile.height);
    }
    expect(existsSync('content/maps/tiles/hero.png')).toBe(true);
  });

  it('places the quest giver, the dungeon mouth, and four monster camps', () => {
    const town = byId.get('town');
    const overworld = byId.get('overworld');
    const dungeon = byId.get('dungeon');
    expect(town?.markers.map((marker) => marker.kind)).toContain('quest-npc');
    expect(overworld?.markers.map((marker) => marker.kind)).toContain('dungeon-entrance');
    const camps = overworld?.markers.filter((marker) => marker.kind === 'monster-spawn') ?? [];
    expect(camps.map((camp) => camp.properties.monster).sort()).toEqual([
      'bandit',
      'boar',
      'slime',
      'wolf',
    ]);
    expect(
      camps
        .map((camp) => [camp.properties.monster, camp.properties.label])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['bandit', 'Bandits'],
      ['boar', 'Boars'],
      ['slime', 'Slimes'],
      ['wolf', 'Wolves'],
    ]);
    // Milestone 5 opened the dungeon: a boss room and the boss's spawn mark.
    expect(dungeon?.markers.find((marker) => marker.kind === 'sealed-door')).toBeUndefined();
    expect(dungeon?.markers.find((marker) => marker.kind === 'boss-room')?.shape).not.toBeNull();
    expect(dungeon?.markers.find((marker) => marker.kind === 'boss-spawn')?.properties.boss).toBe(
      'dungeon-boss',
    );
    expect(dungeon?.spawns.map((spawn) => spawn.id).sort()).toEqual(['boss-room', 'default']);
    const raw = JSON.parse(readFileSync('content/maps/dungeon.tmj', 'utf8')) as {
      properties: { name: string; value: string }[];
    };
    expect(raw.properties.find((property) => property.name === 'status')).toBeUndefined();
  });

  it('blocks the north edge of the lake tile the coarse circle used to miss', () => {
    const overworld = byId.get('overworld');
    if (!overworld) throw new Error('missing overworld');
    for (const point of [
      { x: 27.2, y: 24.2 },
      { x: 27.8, y: 24.2 },
      { x: 27.5, y: 28.2 },
    ]) {
      expect(circleHitsAny(point, 0, overworld.blockers), `${point.x},${point.y}`).toBe(true);
    }
  });

  it('paints camp ground in a color that is not a shade of grass', () => {
    const camp = readPng('content/maps/tiles/spawn-mark.png');
    const grass = readPng('content/maps/tiles/grass-alt.png');
    const campPixel = pixel(camp, 32, 16);
    const grassPixel = pixel(grass, 32, 16);
    expect(grassPixel[1]).toBeGreaterThan(grassPixel[0]);
    expect(campPixel[0]).toBeGreaterThan(campPixel[1]);
    const distance = Math.hypot(
      campPixel[0] - grassPixel[0],
      campPixel[1] - grassPixel[1],
      campPixel[2] - grassPixel[2],
    );
    expect(distance).toBeGreaterThan(80);
    for (const fileName of ['wolf.png', 'boar.png', 'bandit.png', 'slime.png']) {
      expect(existsSync(path.join('content/maps/tiles', fileName)), fileName).toBe(true);
    }
  });

  it('keeps every spawn on open ground and outside same-map triggers', () => {
    for (const map of maps) {
      expect(map.spawns.length).toBeGreaterThan(0);
      for (const spawn of map.spawns) {
        const point = { x: spawn.x, y: spawn.y };
        expect(insideMap(point, map), `${map.id}:${spawn.id} outside`).toBe(true);
        expect(hits(point, map.blockers), `${map.id}:${spawn.id} blocked`).toBe(false);
        for (const trigger of map.triggers) {
          expect(circleHitsShape(point, RADIUS, trigger.shape), `${map.id}:${spawn.id}`).toBe(
            false,
          );
        }
      }
    }
  });

  it('walks from town through the overworld and into the dungeon', () => {
    const sim = simulation(maps, 'town', 'default');
    const town = byId.get('town');
    const overworld = byId.get('overworld');
    const dungeon = byId.get('dungeon');
    if (!town || !overworld || !dungeon) throw new Error('missing zone');
    const leaveTown = town.triggers.find((trigger) => trigger.targetZone === 'overworld');
    const enterDungeon = overworld.triggers.find((trigger) => trigger.targetZone === 'dungeon');
    const leaveDungeon = dungeon.triggers.find((trigger) => trigger.targetZone === 'overworld');
    if (!leaveTown || !enterDungeon || !leaveDungeon) throw new Error('missing trigger');
    walkToZone(sim, town, leaveTown, 'overworld');
    expect(sim.getState().zoneId).toBe('overworld');
    expect(sim.getState().player).toMatchObject({
      x: expect.closeTo(5.5, 1),
      y: expect.any(Number),
    });
    walkToZone(sim, overworld, enterDungeon, 'dungeon');
    expect(sim.getState().zoneId).toBe('dungeon');
    walkToZone(sim, dungeon, leaveDungeon, 'overworld');
    expect(sim.getState().zoneId).toBe('overworld');
    expect(circleHitsAny(sim.getState().player, RADIUS, overworld.blockers)).toBe(false);
  });

  it('gives every monster camp an exit at least two tiles wide to the road', () => {
    const overworld = byId.get('overworld');
    if (!overworld) throw new Error('missing overworld');
    const road = overworld.spawns.find((spawn) => spawn.id === 'default');
    if (!road) throw new Error('missing default spawn');
    const camps = overworld.markers.filter((marker) => marker.kind === 'monster-spawn');
    expect(camps).toHaveLength(4);
    for (const camp of camps) {
      // A 0.95 clearance circle at each tile center fits only where the open
      // corridor is about two tiles wide, well past the 0.28 player radius.
      const route = pathBetween(overworld, camp, road, 0.95);
      expect(route, `${String(camp.properties.monster)} camp is boxed in`).not.toBeNull();
    }
  });

  it('walks the player out of the slime camp through its north exit', () => {
    const overworld = byId.get('overworld');
    if (!overworld) throw new Error('missing overworld');
    const sim = simulation(maps, 'overworld', 'default');
    sim.enqueue({ type: 'teleport', zoneId: 'overworld', x: 18.5, y: 23 });
    sim.tick();
    const start = sim.getState().player;
    expect(start).toMatchObject({ x: expect.closeTo(18.5, 1), y: expect.closeTo(23, 1) });
    let previous = start;
    let stuck = 0;
    for (let tick = 0; tick < 400 && sim.getState().player.y > 15; tick += 1) {
      sim.enqueue({ type: 'move', x: 0, y: -1 });
      sim.tick();
      const next = sim.getState().player;
      stuck = Math.hypot(next.x - previous.x, next.y - previous.y) < 0.0001 ? stuck + 1 : 0;
      previous = next;
      expect(stuck, `stuck at ${next.x.toFixed(2)},${next.y.toFixed(2)}`).toBeLessThan(10);
    }
    expect(sim.getState().player.y).toBeLessThanOrEqual(15);
    expect(sim.getState().player.x).toBeCloseTo(18.5, 1);
  });

  it('lets W alone and the QA stuck spot both leave the slime camp', () => {
    const run = (from: Vec, move: Vec, ticks: number) => {
      const sim = simulation(maps, 'overworld', 'default');
      sim.enqueue({ type: 'teleport', zoneId: 'overworld', x: from.x, y: from.y });
      sim.tick();
      for (let tick = 0; tick < ticks; tick += 1) {
        sim.enqueue({ type: 'move', x: move.x, y: move.y });
        sim.tick();
      }
      return sim.getState().player;
    };
    // W is up-left on screen: x and y both shrink. It used to grind at the gap mouth.
    const viaW = run({ x: 18.5, y: 23 }, { x: -1, y: -1 }, 60);
    expect(viaW.y).toBeLessThan(18);
    expect(Math.hypot(viaW.x - 18.5, viaW.y - 23)).toBeGreaterThan(5);
    // QA stuck at (19.0, 20.3) on the old map going north.
    const fromGap = run({ x: 19, y: 20.3 }, { x: 0, y: -1 }, 40);
    expect(fromGap.y).toBeLessThan(16);
  });

  it('reaches every camp from every overworld spawn with two-tile clearance', () => {
    const overworld = byId.get('overworld');
    const town = byId.get('town');
    if (!overworld || !town) throw new Error('missing zone');
    const camps = overworld.markers.filter((marker) => marker.kind === 'monster-spawn');
    expect(camps).toHaveLength(4);
    expect(overworld.spawns.map((spawn) => spawn.id).sort()).toEqual(
      ['default', 'dungeon-entrance', 'from-dungeon', 'from-town'].sort(),
    );
    const clearance = 0.95;
    for (const spawn of overworld.spawns) {
      for (const camp of camps) {
        const route = pathBetween(overworld, spawn, camp, clearance);
        expect(
          route,
          `${spawn.id} cannot reach the ${String(camp.properties.monster)} camp with two-tile clearance`,
        ).not.toBeNull();
      }
    }
    // Town respawn is in town; the player walks to the overworld exit and
    // arrives at from-town, which already reaches every camp above.
    const leaveTown = town.triggers.find((trigger) => trigger.targetZone === 'overworld');
    if (!leaveTown) throw new Error('missing town exit');
    const townSpawn = town.spawns.find((spawn) => spawn.id === 'default');
    if (!townSpawn) throw new Error('missing town respawn');
    expect(pathBetween(town, townSpawn, triggerPoint(town, leaveTown), RADIUS)).not.toBeNull();
  });

  it('closes or widens the 1-tile camp gaps from the path audit', () => {
    const overworld = byId.get('overworld');
    if (!overworld) throw new Error('missing overworld');
    // The slime south hole stays planted. The NE 1-tile gap at (21.5, 19.5)
    // was widened into the five-tile north trail instead of closed.
    const closed = [{ x: 18.5, y: 26.5 }];
    for (const point of closed) {
      expect(
        circleHitsAny(point, RADIUS, overworld.blockers),
        `${point.x},${point.y} still open`,
      ).toBe(true);
    }
    const wide = [
      { x: 18.5, y: 19.5 },
      { x: 16.5, y: 18.5 },
      { x: 12, y: 11.5 },
      { x: 6, y: 20.5 },
      { x: 33, y: 17.5 },
    ];
    for (const point of wide) {
      expect(
        circleHitsAny(point, 0.95, overworld.blockers),
        `${point.x},${point.y} is narrower than 2 tiles`,
      ).toBe(false);
    }
  });

  it('closes the Milestone 4 QA holes and leaves no 1-tile squeeze in town or the overworld', () => {
    const overworld = byId.get('overworld');
    const town = byId.get('town');
    if (!overworld || !town) throw new Error('missing zone');
    for (const point of [
      { x: 22.5, y: 9.5 },
      { x: 24.5, y: 16.5 },
    ]) {
      expect(
        circleHitsAny(point, RADIUS, overworld.blockers),
        `overworld ${point.x},${point.y}`,
      ).toBe(true);
    }
    expect(circleHitsAny({ x: 20.5, y: 19.5 }, RADIUS, town.blockers), 'town alley').toBe(true);
    for (const map of [town, overworld]) {
      const squeezes: string[] = [];
      for (let row = 0; row < map.height; row += 1) {
        for (let column = 0; column < map.width; column += 1) {
          if (!tileOpen(map, column, row)) continue;
          const pinchedX = !tileOpen(map, column - 1, row) && !tileOpen(map, column + 1, row);
          const pinchedY = !tileOpen(map, column, row - 1) && !tileOpen(map, column, row + 1);
          const edge =
            column === 0 || row === 0 || column === map.width - 1 || row === map.height - 1;
          if ((pinchedX || pinchedY) && !edge) squeezes.push(`${column},${row}`);
        }
      }
      expect(squeezes, `${map.id} 1-tile squeezes`).toEqual([]);
    }
  });

  it('walks two tiles wide from the town respawn to the exit and to Elder Maren', () => {
    const town = byId.get('town');
    if (!town) throw new Error('missing town');
    const spawn = town.spawns.find((candidate) => candidate.id === 'default');
    const giver = town.markers.find((marker) => marker.kind === 'quest-npc');
    const exit = town.triggers.find((trigger) => trigger.targetZone === 'overworld');
    if (!spawn || !giver || !exit) throw new Error('missing town features');
    expect(giver.properties.label).toBe('Elder Maren');
    const clearance = 0.95;
    expect(pathBetween(town, spawn, triggerPoint(town, exit), clearance)).not.toBeNull();
    // Any tile within talking range of the giver will do.
    let reached = false;
    for (let row = 0; row < town.height && !reached; row += 1) {
      for (let column = 0; column < town.width && !reached; column += 1) {
        const center = { x: column + 0.5, y: row + 0.5 };
        if (Math.hypot(center.x - giver.x, center.y - giver.y) > 2.5) continue;
        if (!tileOpen(town, column, row, clearance)) continue;
        reached = pathBetween(town, spawn, center, clearance) !== null;
      }
    }
    expect(reached, 'town respawn reaches talk range of the quest giver').toBe(true);
  });

  it('walks two tiles wide from the dungeon mouth into the boss room', () => {
    const dungeon = byId.get('dungeon');
    if (!dungeon) throw new Error('missing dungeon');
    const room = dungeon.markers.find((marker) => marker.kind === 'boss-room');
    const boss = dungeon.markers.find((marker) => marker.kind === 'boss-spawn');
    if (!room || !boss) throw new Error('missing boss room');
    const clearance = 0.95;
    for (const spawn of dungeon.spawns) {
      const route = pathBetween(dungeon, spawn, { x: boss.x, y: boss.y + 2 }, clearance);
      expect(route, `${spawn.id} cannot reach the boss with two-tile clearance`).not.toBeNull();
    }
    const bossRoomSpawn = dungeon.spawns.find((spawn) => spawn.id === 'boss-room');
    if (!bossRoomSpawn || !room.shape) throw new Error('missing boss-room spawn');
    expect(circleHitsShape(bossRoomSpawn, 0.05, room.shape)).toBe(true);
    expect(circleHitsAny(boss, 0.6, dungeon.blockers)).toBe(false);
  });

  it('places herbs on open ground the player can reach', () => {
    const overworld = byId.get('overworld');
    if (!overworld) throw new Error('missing overworld');
    const herbs = overworld.markers.filter((marker) => marker.kind === 'herb');
    expect(herbs).toHaveLength(8);
    const from = overworld.spawns.find((spawn) => spawn.id === 'from-town');
    if (!from) throw new Error('missing from-town');
    for (const herb of herbs) {
      expect(circleHitsAny(herb, RADIUS, overworld.blockers), herb.id).toBe(false);
      expect(pathBetween(overworld, from, herb), `${herb.id} unreachable`).not.toBeNull();
    }
  });

  it('keeps the herb ids and game positions listed in docs/tuning.md (M6 QA L3)', () => {
    const overworld = byId.get('overworld');
    if (!overworld) throw new Error('missing overworld');
    const herbs = overworld.markers
      .filter((marker) => marker.kind === 'herb')
      .map((marker) => [marker.id, marker.x, marker.y]);
    expect(herbs).toEqual([
      ['herb-1', 12.5, 12.5],
      ['herb-2', 17.5, 16.5],
      ['herb-3', 32.5, 14.5],
      ['herb-4', 30.5, 8.5],
      ['herb-5', 25.5, 14.5],
      ['herb-6', 17.5, 12.5],
      ['herb-7', 26.5, 10.5],
      ['herb-8', 29.5, 13.5],
    ]);
  });

  it('reaches every herb from every overworld spawn with two-tile clearance', () => {
    const overworld = byId.get('overworld');
    if (!overworld) throw new Error('missing overworld');
    const herbs = overworld.markers.filter((marker) => marker.kind === 'herb');
    expect(herbs).toHaveLength(8);
    // As for the camps: a 0.95 circle at every tile center on the route fits
    // only where the way in is about two tiles wide, so no herb sits behind a
    // diagonal squeeze or a one-tile gap.
    const clearance = 0.95;
    for (const herb of herbs) {
      expect(circleHitsAny(herb, clearance, overworld.blockers), `${herb.id} is hemmed in`).toBe(
        false,
      );
      for (const spawn of overworld.spawns) {
        expect(
          pathBetween(overworld, spawn, herb, clearance),
          `${spawn.id} cannot reach ${herb.id} with two-tile clearance`,
        ).not.toBeNull();
      }
    }
  });
});
