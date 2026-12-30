/**
 * Writes the Milestone 1 Tiled maps and the placeholder isometric tiles.
 * Run with `node scripts/generate-maps.mjs`. The committed .tmj/.tsj files
 * and PNGs are the assets the game loads; this script is how they are drawn.
 */
import { crc32, deflateSync } from 'node:zlib';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mapDir = path.join(root, 'content/maps');
const tileDir = path.join(mapDir, 'tiles');
const TILE_W = 64;
const TILE_H = 32;

const paint = {
  grass: [61, 138, 72, 255],
  grassDark: [42, 104, 54, 255],
  dirt: [186, 146, 88, 255],
  dirtDark: [146, 108, 62, 255],
  cobble: [142, 136, 124, 255],
  cobbleDark: [108, 102, 92, 255],
  water: [46, 112, 166, 255],
  waterDeep: [24, 72, 122, 255],
  waterLight: [132, 196, 220, 255],
  stone: [108, 104, 118, 255],
  stoneDark: [68, 64, 80, 255],
  mark: [168, 116, 62, 255],
  leaf: [48, 132, 62, 255],
  leafDark: [26, 88, 42, 255],
  leafLight: [118, 178, 78, 255],
  pine: [24, 92, 72, 255],
  pineDark: [14, 62, 50, 255],
  trunk: [112, 74, 42, 255],
  trunkDark: [74, 48, 28, 255],
  rock: [132, 130, 126, 255],
  rockDark: [84, 82, 80, 255],
  roofRed: [176, 74, 58, 255],
  roofBlue: [58, 92, 142, 255],
  roofBrown: [128, 82, 48, 255],
  wall: [222, 204, 168, 255],
  wallShade: [168, 140, 108, 255],
  cave: [78, 76, 82, 255],
  caveDark: [28, 26, 32, 255],
  robe: [46, 68, 148, 255],
  hero: [188, 86, 52, 255],
  heroDark: [122, 52, 36, 255],
  skin: [228, 184, 146, 255],
  gold: [236, 190, 72, 255],
  ink: [28, 24, 22, 255],
};

function createImage(width, height) {
  return {
    w: width,
    h: height,
    data: new Uint8Array(width * height * 4),
    set(x, y, color) {
      const px = Math.round(x);
      const py = Math.round(y);
      if (px < 0 || py < 0 || px >= width || py >= height) return;
      const index = (py * width + px) * 4;
      const srcA = color[3] / 255;
      if (srcA >= 1 || this.data[index + 3] === 0) {
        this.data[index] = color[0];
        this.data[index + 1] = color[1];
        this.data[index + 2] = color[2];
        this.data[index + 3] = color[3];
        return;
      }
      const dstA = this.data[index + 3] / 255;
      const outA = srcA + dstA * (1 - srcA);
      const mix = (src, dst) => Math.round((src * srcA + dst * dstA * (1 - srcA)) / outA);
      this.data[index] = mix(color[0], this.data[index]);
      this.data[index + 1] = mix(color[1], this.data[index + 1]);
      this.data[index + 2] = mix(color[2], this.data[index + 2]);
      this.data[index + 3] = Math.round(outA * 255);
    },
  };
}

function fillPolygon(img, points, color) {
  const minY = Math.max(0, Math.floor(Math.min(...points.map((point) => point.y))));
  const maxY = Math.min(img.h - 1, Math.ceil(Math.max(...points.map((point) => point.y))));
  for (let y = minY; y <= maxY; y += 1) {
    const xs = [];
    for (let index = 0; index < points.length; index += 1) {
      const start = points[index];
      const end = points[(index + 1) % points.length];
      if ((start.y <= y && end.y > y) || (end.y <= y && start.y > y)) {
        const t = (y - start.y) / (end.y - start.y);
        xs.push(start.x + (end.x - start.x) * t);
      }
    }
    xs.sort((a, b) => a - b);
    for (let index = 0; index + 1 < xs.length; index += 2) {
      const from = Math.max(0, Math.ceil(xs[index]));
      const to = Math.min(img.w - 1, Math.floor(xs[index + 1]));
      for (let x = from; x <= to; x += 1) img.set(x, y, color);
    }
  }
}

function fillEllipse(img, cx, cy, rx, ry, color) {
  const minY = Math.max(0, Math.floor(cy - ry));
  const maxY = Math.min(img.h - 1, Math.ceil(cy + ry));
  const minX = Math.max(0, Math.floor(cx - rx));
  const maxX = Math.min(img.w - 1, Math.ceil(cx + rx));
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) img.set(x, y, color);
    }
  }
}

function hash(x, y) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function shade(color, amount) {
  return [
    clampChannel(color[0] + amount),
    clampChannel(color[1] + amount),
    clampChannel(color[2] + amount),
    color[3],
  ];
}

function clampChannel(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function fillDiamond(img, color, noise = 0) {
  const cx = (img.w - 1) / 2;
  const cy = (img.h - 1) / 2;
  const rx = (img.w - 1) / 2;
  const ry = (img.h - 1) / 2;
  for (let y = 0; y < img.h; y += 1) {
    for (let x = 0; x < img.w; x += 1) {
      const dx = Math.abs(x - cx) / rx;
      const dy = Math.abs(y - cy) / ry;
      const edge = dx + dy;
      if (edge <= 1) {
        const jitter = noise === 0 ? 0 : (hash(x, y) - 0.5) * noise;
        const tone = edge > 0.9 ? shade(color, -28) : shade(color, jitter);
        img.set(x, y, tone);
      }
    }
  }
}

function drawGround(color, noise) {
  const img = createImage(TILE_W, TILE_H);
  fillDiamond(img, color, noise);
  return { img, originX: 0.5, originY: 1 };
}

function drawCamp() {
  const img = createImage(TILE_W, TILE_H);
  fillDiamond(img, [92, 58, 36, 255], 4);
  fillEllipse(img, 32, 16, 16, 8, [176, 52, 40, 255]);
  fillEllipse(img, 32, 16, 7, 3.5, [244, 208, 92, 255]);
  return { img, originX: 0.5, originY: 1 };
}

function drawTree(kind) {
  const img = createImage(108, 156);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 4, 22, 8, [0, 0, 0, 70]);
  const trunkTop = footY - 48;
  fillPolygon(
    img,
    [
      { x: footX - 7, y: footY - 2 },
      { x: footX + 8, y: footY - 2 },
      { x: footX + 6, y: trunkTop },
      { x: footX - 8, y: trunkTop },
    ],
    paint.trunk,
  );
  fillPolygon(
    img,
    [
      { x: footX - 8, y: footY - 2 },
      { x: footX - 1, y: footY - 2 },
      { x: footX - 2, y: trunkTop },
      { x: footX - 9, y: trunkTop },
    ],
    paint.trunkDark,
  );
  if (kind === 'pine') {
    fillPolygon(
      img,
      [
        { x: footX, y: 8 },
        { x: footX + 36, y: footY - 36 },
        { x: footX - 36, y: footY - 36 },
      ],
      paint.pineDark,
    );
    fillPolygon(
      img,
      [
        { x: footX, y: 18 },
        { x: footX + 28, y: footY - 46 },
        { x: footX - 22, y: footY - 46 },
      ],
      paint.pine,
    );
  } else {
    fillEllipse(img, footX - 4, footY - 78, 40, 30, paint.leafDark);
    fillEllipse(img, footX + 10, footY - 88, 32, 26, paint.leaf);
    fillEllipse(img, footX - 8, footY - 98, 22, 16, paint.leafLight);
  }
  return { img, originX: 0.5, originY: 1 };
}

function drawRock() {
  const img = createImage(72, 64);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 6, 24, 10, [0, 0, 0, 60]);
  fillEllipse(img, footX - 2, footY - 22, 26, 18, paint.rockDark);
  fillEllipse(img, footX + 6, footY - 28, 18, 14, paint.rock);
  fillEllipse(img, footX - 8, footY - 30, 10, 8, shade(paint.rock, 24));
  return { img, originX: 0.5, originY: 1 };
}

function drawBush() {
  const img = createImage(64, 48);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 4, 16, 6, [0, 0, 0, 50]);
  fillEllipse(img, footX, footY - 16, 24, 14, paint.leafDark);
  fillEllipse(img, footX + 6, footY - 20, 14, 10, paint.leaf);
  return { img, originX: 0.5, originY: 1 };
}

function drawWell() {
  const img = createImage(64, 72);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 6, 20, 8, [0, 0, 0, 60]);
  fillEllipse(img, footX, footY - 18, 22, 12, paint.stoneDark);
  fillEllipse(img, footX, footY - 24, 16, 8, paint.waterDeep);
  fillEllipse(img, footX, footY - 28, 18, 8, paint.stone);
  fillPolygon(
    img,
    [
      { x: footX - 4, y: footY - 30 },
      { x: footX + 4, y: footY - 30 },
      { x: footX + 10, y: 10 },
      { x: footX + 2, y: 8 },
    ],
    paint.trunk,
  );
  fillPolygon(
    img,
    [
      { x: footX - 16, y: 16 },
      { x: footX + 18, y: 12 },
      { x: footX + 16, y: 18 },
      { x: footX - 14, y: 22 },
    ],
    paint.trunkDark,
  );
  return { img, originX: 0.5, originY: 1 };
}

function drawWolf() {
  const img = createImage(56, 72);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 3, 14, 5, [0, 0, 0, 70]);
  fillEllipse(img, footX, footY - 18, 16, 10, [120, 114, 108, 255]);
  fillEllipse(img, footX - 8, footY - 16, 8, 5, [78, 74, 70, 255]);
  fillEllipse(img, footX + 14, footY - 24, 8, 6, [142, 136, 128, 255]);
  fillPolygon(
    img,
    [
      { x: footX + 6, y: footY - 30 },
      { x: footX + 14, y: footY - 42 },
      { x: footX + 18, y: footY - 28 },
    ],
    [92, 86, 82, 255],
  );
  fillPolygon(
    img,
    [
      { x: footX + 12, y: footY - 30 },
      { x: footX + 20, y: footY - 40 },
      { x: footX + 22, y: footY - 28 },
    ],
    [92, 86, 82, 255],
  );
  fillEllipse(img, footX + 16, footY - 24, 1.4, 1.4, paint.ink);
  return img;
}

function drawBoar() {
  const img = createImage(64, 70);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 3, 16, 5, [0, 0, 0, 70]);
  fillEllipse(img, footX, footY - 16, 20, 12, [108, 68, 40, 255]);
  fillEllipse(img, footX + 16, footY - 20, 8, 6, [78, 48, 30, 255]);
  fillPolygon(
    img,
    [
      { x: footX + 18, y: footY - 18 },
      { x: footX + 28, y: footY - 22 },
      { x: footX + 18, y: footY - 14 },
    ],
    [230, 220, 200, 255],
  );
  fillEllipse(img, footX + 18, footY - 22, 1.5, 1.5, paint.ink);
  return img;
}

function drawSlime() {
  const img = createImage(52, 48);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 2, 14, 4, [0, 0, 0, 60]);
  fillEllipse(img, footX, footY - 16, 16, 14, [48, 168, 86, 255]);
  fillEllipse(img, footX - 2, footY - 20, 10, 8, [150, 220, 140, 255]);
  fillEllipse(img, footX - 4, footY - 16, 2, 2.4, paint.ink);
  fillEllipse(img, footX + 4, footY - 16, 2, 2.4, paint.ink);
  return img;
}

/** The dungeon boss: a hulking stone warden with glowing eyes. */
function drawBoss() {
  const img = createImage(112, 132);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 5, 40, 11, [0, 0, 0, 80]);
  fillEllipse(img, footX - 18, footY - 14, 12, 12, paint.stoneDark);
  fillEllipse(img, footX + 18, footY - 14, 12, 12, paint.stoneDark);
  fillEllipse(img, footX, footY - 52, 34, 34, paint.stone);
  fillEllipse(img, footX - 10, footY - 60, 20, 18, shade(paint.stone, 18));
  fillEllipse(img, footX - 38, footY - 50, 12, 22, paint.stoneDark);
  fillEllipse(img, footX + 38, footY - 50, 12, 22, paint.stoneDark);
  fillEllipse(img, footX - 40, footY - 28, 11, 10, shade(paint.stone, -10));
  fillEllipse(img, footX + 40, footY - 28, 11, 10, shade(paint.stone, -10));
  fillEllipse(img, footX, footY - 96, 18, 15, shade(paint.stone, 8));
  fillPolygon(
    img,
    [
      { x: footX - 18, y: footY - 104 },
      { x: footX - 26, y: footY - 124 },
      { x: footX - 8, y: footY - 108 },
    ],
    paint.gold,
  );
  fillPolygon(
    img,
    [
      { x: footX + 18, y: footY - 104 },
      { x: footX + 26, y: footY - 124 },
      { x: footX + 8, y: footY - 108 },
    ],
    paint.gold,
  );
  fillEllipse(img, footX - 7, footY - 96, 3.5, 2.5, [255, 96, 64, 255]);
  fillEllipse(img, footX + 7, footY - 96, 3.5, 2.5, [255, 96, 64, 255]);
  fillEllipse(img, footX, footY - 52, 7, 7, [255, 120, 72, 255]);
  return img;
}

/** A quest herb: a small leafy sprig with a pale flower. */
function drawHerb() {
  // Larger and brighter than the M5 sprite so it reads against grass: a pale
  // glow, silver-mint leaves, and a white flower with a gold heart.
  const img = createImage(48, 48);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 18, 20, 18, [214, 255, 236, 46]);
  fillEllipse(img, footX, footY - 18, 14, 13, [230, 255, 244, 52]);
  fillEllipse(img, footX, footY - 3, 13, 4, [0, 0, 0, 70]);
  fillEllipse(img, footX - 8, footY - 10, 8, 4, [96, 214, 168, 255]);
  fillEllipse(img, footX + 8, footY - 11, 8, 4, [140, 236, 196, 255]);
  fillEllipse(img, footX - 4, footY - 17, 5, 7, [176, 248, 214, 255]);
  fillEllipse(img, footX + 4, footY - 18, 5, 7, [120, 226, 186, 255]);
  fillEllipse(img, footX, footY - 30, 8, 7, [255, 255, 255, 255]);
  fillEllipse(img, footX - 6, footY - 28, 4, 4, [236, 220, 255, 255]);
  fillEllipse(img, footX + 6, footY - 28, 4, 4, [236, 220, 255, 255]);
  fillEllipse(img, footX, footY - 30, 3, 3, [255, 210, 63, 255]);
  return img;
}

function drawPerson(robe, dark, quest) {
  const img = createImage(48, 86);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 3, 12, 5, [0, 0, 0, 70]);
  fillPolygon(
    img,
    [
      { x: footX - 10, y: footY - 4 },
      { x: footX + 10, y: footY - 4 },
      { x: footX + 7, y: footY - 36 },
      { x: footX - 8, y: footY - 40 },
    ],
    robe,
  );
  fillPolygon(
    img,
    [
      { x: footX - 10, y: footY - 4 },
      { x: footX - 1, y: footY - 4 },
      { x: footX - 2, y: footY - 38 },
      { x: footX - 8, y: footY - 40 },
    ],
    dark,
  );
  fillEllipse(img, footX, footY - 48, 8, 8, paint.skin);
  fillEllipse(img, footX, footY - 52, 8, 5, paint.ink);
  if (quest) {
    fillPolygon(
      img,
      [
        { x: footX, y: 4 },
        { x: footX + 7, y: 16 },
        { x: footX, y: 28 },
        { x: footX - 7, y: 16 },
      ],
      paint.gold,
    );
    img.set(footX, 14, paint.ink);
    img.set(footX, 15, paint.ink);
    img.set(footX, 16, paint.ink);
    img.set(footX, 19, paint.ink);
  }
  return { img, originX: 0.5, originY: 1 };
}

function drawBuilding(tilesWide, tilesHigh, rise, roof, wall) {
  const pad = 16;
  const southX = pad + (tilesWide * TILE_W) / 2;
  const southY = pad + (tilesWide + tilesHigh) * (TILE_H / 2) + rise;
  const width = Math.ceil(southX + (tilesHigh * TILE_W) / 2 + pad);
  const height = Math.ceil(southY + 2);
  const img = createImage(width, height);
  const corner = (alongX, alongY, lift) => ({
    x: southX + (alongX - alongY) * (TILE_W / 2),
    y: southY + (alongX + alongY) * (TILE_H / 2) - lift,
  });
  const south = corner(0, 0, 0);
  const east = corner(0, -tilesHigh, 0);
  const west = corner(-tilesWide, 0, 0);
  const north = corner(-tilesWide, -tilesHigh, 0);
  const top = (point) => ({ x: point.x, y: point.y - rise });
  fillPolygon(img, [south, east, top(east), top(south)], shade(wall, 8));
  fillPolygon(img, [south, west, top(west), top(south)], shade(wall, -36));
  const center = {
    x: (top(north).x + top(south).x) / 2,
    y: (top(north).y + top(south).y) / 2,
  };
  const roofPoints = [top(north), top(east), top(south), top(west)].map((point) => ({
    x: center.x + (point.x - center.x) * 1.14,
    y: center.y + (point.y - center.y) * 1.14 - 6,
  }));
  fillPolygon(img, roofPoints, roof);
  fillPolygon(img, [roofPoints[0], roofPoints[1], center], shade(roof, 18));
  const door = [
    { x: south.x + (east.x - south.x) * 0.35, y: south.y + (east.y - south.y) * 0.35 },
    { x: south.x + (east.x - south.x) * 0.62, y: south.y + (east.y - south.y) * 0.62 },
  ];
  fillPolygon(
    img,
    [
      door[0],
      door[1],
      { x: door[1].x, y: door[1].y - rise * 0.55 },
      { x: door[0].x, y: door[0].y - rise * 0.62 },
    ],
    paint.caveDark,
  );
  return {
    img,
    originX: (southX + 0.5) / width,
    originY: (southY + 1) / height,
  };
}

/** M8 QA: the reserved M10 spot used the `sealed` tile, a small house with a
 * dark door that read as a cave entrance. This is a solid boulder with two
 * crossed wooden planks nailed over it: clearly sealed, no opening. */
function drawSealedBoulder() {
  const img = createImage(120, 112);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 6, 46, 12, [0, 0, 0, 70]);
  fillEllipse(img, footX, footY - 44, 48, 40, paint.rockDark);
  fillEllipse(img, footX - 4, footY - 50, 42, 34, paint.rock);
  fillEllipse(img, footX - 14, footY - 62, 22, 14, shade(paint.rock, 22));
  const plank = [150, 104, 58, 255];
  const plankDark = [96, 62, 32, 255];
  const nail = [40, 36, 34, 255];
  const bar = (x0, y0, x1, y1, half) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    const nx = (-dy / len) * half;
    const ny = (dx / len) * half;
    fillPolygon(
      img,
      [
        { x: x0 + nx, y: y0 + ny },
        { x: x1 + nx, y: y1 + ny },
        { x: x1 - nx, y: y1 - ny },
        { x: x0 - nx, y: y0 - ny },
      ],
      plank,
    );
    fillPolygon(
      img,
      [
        { x: x0 - nx, y: y0 - ny },
        { x: x1 - nx, y: y1 - ny },
        { x: x1 - nx * 0.55, y: y1 - ny * 0.55 },
        { x: x0 - nx * 0.55, y: y0 - ny * 0.55 },
      ],
      plankDark,
    );
  };
  bar(footX - 36, footY - 70, footX + 36, footY - 22, 6);
  bar(footX - 36, footY - 22, footX + 36, footY - 70, 6);
  for (const [x, y] of [
    [footX - 31, footY - 67],
    [footX + 31, footY - 25],
    [footX - 31, footY - 25],
    [footX + 31, footY - 67],
    [footX, footY - 46],
  ]) {
    fillEllipse(img, x, y, 2.2, 2.2, nail);
  }
  return { img, originX: 0.5, originY: 1 };
}

/** M10: the opened entrance, drawn over the sealed stone once the character opens it. */
function drawHiddenOpen() {
  const img = createImage(120, 112);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 6, 46, 12, [0, 0, 0, 70]);
  fillEllipse(img, footX, footY - 44, 48, 40, paint.rockDark);
  fillEllipse(img, footX - 4, footY - 50, 42, 34, paint.rock);
  fillEllipse(img, footX, footY - 45, 29, 37, [86, 214, 190, 255]);
  fillEllipse(img, footX, footY - 43, 24, 32, [12, 16, 24, 255]);
  fillPolygon(
    img,
    [
      { x: footX - 24, y: footY - 40 },
      { x: footX + 24, y: footY - 40 },
      { x: footX + 27, y: footY - 8 },
      { x: footX - 27, y: footY - 8 },
    ],
    [12, 16, 24, 255],
  );
  for (let i = 0; i < 3; i += 1) {
    const y = footY - 22 + i * 7;
    fillEllipse(img, footX, y, 18 + i * 3, 3, [70 + i * 25, 120 + i * 25, 130 + i * 20, 255]);
  }
  return { img, originX: 0.5, originY: 1 };
}

/** M10: carved cairn near the hollow; walk close to read its clue. */
function drawClueCairn() {
  const img = createImage(48, 58);
  fillEllipse(img, 24, 52, 19, 5, [0, 0, 0, 70]);
  fillEllipse(img, 24, 44, 17, 9, paint.rockDark);
  fillEllipse(img, 24, 42, 15, 7, paint.rock);
  fillPolygon(
    img,
    [
      { x: 14, y: 40 },
      { x: 13, y: 17 },
      { x: 23, y: 7 },
      { x: 34, y: 16 },
      { x: 35, y: 40 },
    ],
    [150, 146, 132, 255],
  );
  fillPolygon(
    img,
    [
      { x: 23, y: 14 },
      { x: 29, y: 23 },
      { x: 25, y: 23 },
      { x: 25, y: 34 },
      { x: 21, y: 34 },
      { x: 21, y: 23 },
      { x: 17, y: 23 },
    ],
    [104, 232, 204, 255],
  );
  return { img, originX: 0.5, originY: 1 };
}

function drawCave() {
  const img = createImage(150, 168);
  const footX = img.w / 2;
  const footY = img.h - 1;
  fillEllipse(img, footX, footY - 8, 48, 16, [0, 0, 0, 70]);
  fillEllipse(img, footX, footY - 62, 62, 48, paint.cave);
  fillEllipse(img, footX - 16, footY - 78, 36, 30, shade(paint.cave, 16));
  fillEllipse(img, footX + 8, footY - 34, 22, 26, paint.caveDark);
  fillEllipse(img, footX + 8, footY - 30, 14, 16, [12, 10, 16, 255]);
  fillPolygon(
    img,
    [
      { x: footX - 28, y: footY - 18 },
      { x: footX + 36, y: footY - 28 },
      { x: footX + 30, y: footY - 16 },
      { x: footX - 22, y: footY - 8 },
    ],
    paint.rockDark,
  );
  return { img, originX: 0.5, originY: 1 };
}

function encodePng(img) {
  const raw = Buffer.alloc((img.w * 4 + 1) * img.h);
  for (let y = 0; y < img.h; y += 1) {
    const row = y * (img.w * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < img.w; x += 1) {
      const source = (y * img.w + x) * 4;
      const dest = row + 1 + x * 4;
      raw[dest] = img.data[source];
      raw[dest + 1] = img.data[source + 1];
      raw[dest + 2] = img.data[source + 2];
      raw[dest + 3] = img.data[source + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.w, 0);
  ihdr.writeUInt32BE(img.h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([length, body, crc]);
}

mkdirSync(tileDir, { recursive: true });

const drawn = [];
function addTile(name, art) {
  const id = drawn.length;
  writeFileSync(path.join(tileDir, `${name}.png`), encodePng(art.img));
  drawn.push({
    id,
    image: `tiles/${name}.png`,
    imagewidth: art.img.w,
    imageheight: art.img.h,
    properties: [
      { name: 'originX', type: 'float', value: Number(art.originX.toFixed(6)) },
      { name: 'originY', type: 'float', value: Number(art.originY.toFixed(6)) },
    ],
  });
  return id;
}

const id = {
  grass: addTile('grass', drawGround(paint.grass, 18)),
  grassAlt: addTile('grass-alt', drawGround(shade(paint.grass, -12), 18)),
  path: addTile('path', drawGround(paint.dirt, 14)),
  water: addTile('water', drawGround(paint.water, 10)),
  cobble: addTile('cobble', drawGround(paint.cobble, 12)),
  stone: addTile('stone', drawGround(paint.stone, 10)),
  spawn: addTile('spawn-mark', drawCamp()),
  tree: addTile('tree', drawTree('round')),
  pine: addTile('pine', drawTree('pine')),
  rock: addTile('rock', drawRock()),
  bush: addTile('bush', drawBush()),
  houseRed: addTile('house-red', drawBuilding(3, 2, 54, paint.roofRed, paint.wall)),
  houseBlue: addTile('house-blue', drawBuilding(2, 2, 50, paint.roofBlue, paint.wall)),
  houseBrown: addTile('house-brown', drawBuilding(3, 2, 54, paint.roofBrown, paint.wall)),
  cave: addTile('cave', drawCave()),
  npc: addTile('npc', drawPerson(paint.robe, shade(paint.robe, -30), true)),
  wall: addTile('wall', drawBuilding(1, 1, 46, paint.stone, paint.stoneDark)),
  pillar: addTile('pillar', drawBuilding(1, 1, 70, paint.stone, shade(paint.stone, -10))),
  sealed: addTile('sealed', drawBuilding(2, 1, 58, paint.roofBrown, paint.stoneDark)),
  well: addTile('well', drawWell()),
  sealedRock: addTile('sealed-rock', drawSealedBoulder()),
  hiddenOpen: addTile('hidden-open', drawHiddenOpen()),
  clueCairn: addTile('clue-cairn', drawClueCairn()),
  hiddenFloor: addTile('hidden-floor', drawGround([78, 104, 106, 255], 10)),
  hiddenFloorAlt: addTile('hidden-floor-alt', drawGround([88, 112, 108, 255], 10)),
};
writeFileSync(
  path.join(tileDir, 'hero.png'),
  encodePng(drawPerson(paint.hero, paint.heroDark, false).img),
);
writeFileSync(path.join(tileDir, 'wolf.png'), encodePng(drawWolf()));
writeFileSync(path.join(tileDir, 'boar.png'), encodePng(drawBoar()));
writeFileSync(
  path.join(tileDir, 'bandit.png'),
  encodePng(drawPerson([90, 36, 36, 255], [42, 16, 18, 255], false).img),
);
writeFileSync(path.join(tileDir, 'slime.png'), encodePng(drawSlime()));
writeFileSync(path.join(tileDir, 'boss.png'), encodePng(drawBoss()));
writeFileSync(path.join(tileDir, 'herb.png'), encodePng(drawHerb()));

const tileset = {
  columns: 0,
  margin: 0,
  name: 'journey-iso',
  spacing: 0,
  tilecount: drawn.length,
  tileheight: 32,
  tilewidth: 64,
  type: 'tileset',
  tiles: drawn,
};
writeFileSync(path.join(mapDir, 'journey-iso.tsj'), `${JSON.stringify(tileset, null, 2)}\n`);

function blank(width, height, fill) {
  return Array.from({ length: height }, () => Array.from({ length: width }, () => fill));
}

function inMap(grid, x, y) {
  return y >= 0 && x >= 0 && y < grid.length && x < grid[0].length;
}

function tileToPixel(x, y, rows) {
  const originX = (rows * TILE_W) / 2;
  return {
    x: originX + (x - y) * (TILE_W / 2),
    y: (x + y) * (TILE_H / 2),
  };
}

let objectId = 1;
function polygonObject(name, typeName, points, rows, properties) {
  const pixels = points.map((point) => tileToPixel(point.x, point.y, rows));
  const origin = pixels[0];
  return {
    height: 0,
    id: objectId++,
    name,
    polygon: pixels.map((point) => ({ x: point.x - origin.x, y: point.y - origin.y })),
    properties,
    rotation: 0,
    type: typeName,
    visible: true,
    width: 0,
    x: origin.x,
    y: origin.y,
  };
}

function pointObject(name, typeName, x, y, rows, properties = []) {
  const pixel = tileToPixel(x, y, rows);
  return {
    height: 0,
    id: objectId++,
    name,
    point: true,
    properties,
    rotation: 0,
    type: typeName,
    visible: true,
    width: 0,
    x: pixel.x,
    y: pixel.y,
  };
}

function rectPoints(minX, minY, maxX, maxY) {
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

function circlePoints(cx, cy, radius, steps = 16) {
  const points = [];
  for (let index = 0; index < steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2;
    points.push({ x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
  }
  return points;
}

function layerData(grid, lookup) {
  const height = grid.length;
  const width = grid[0].length;
  const data = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const name = grid[y][x];
      data.push(name ? lookup(name) + 1 : 0);
    }
  }
  return { width, height, data };
}

function tileLayer(name, grid, lookup, extra = {}) {
  const { width, height, data } = layerData(grid, lookup);
  return {
    data,
    height,
    id: extra.id,
    name,
    opacity: 1,
    type: 'tilelayer',
    visible: extra.visible !== false,
    width,
    x: 0,
    y: 0,
    ...(extra.properties ? { properties: extra.properties } : {}),
  };
}

function buildMap(zoneId, ground, props, blocked, objects, extraProperties = []) {
  const height = ground.length;
  const width = ground[0].length;
  const collision = blank(width, height, null);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (blocked[y][x]) collision[y][x] = 'grass';
    }
  }
  objectId = 1;
  return {
    compressionlevel: -1,
    height,
    infinite: false,
    layers: [
      tileLayer('ground', ground, (name) => id[name], { id: 1 }),
      tileLayer('props', props, (name) => id[name], { id: 2 }),
      tileLayer('collision', collision, (name) => id[name], {
        id: 3,
        visible: false,
        properties: [{ name: 'blocks', type: 'bool', value: true }],
      }),
      ...objects(height),
    ],
    nextlayerid: 8,
    nextobjectid: objectId,
    orientation: 'isometric',
    properties: [{ name: 'zoneId', type: 'string', value: zoneId }, ...extraProperties],
    renderorder: 'right-down',
    tiledversion: '1.11.2',
    tileheight: TILE_H,
    tilesets: [{ firstgid: 1, source: 'journey-iso.tsj' }],
    tilewidth: TILE_W,
    type: 'map',
    version: '1.10',
    width,
  };
}

function stampBuilding(props, blocked, col, row, wide, high, tileName) {
  for (let y = row; y < row + high; y += 1) {
    for (let x = col; x < col + wide; x += 1) {
      props[y][x] = null;
      blocked[y][x] = true;
    }
  }
  props[row + high - 1][col + wide - 1] = tileName;
}

function town() {
  const width = 26;
  const height = 22;
  const ground = blank(width, height, 'grass');
  const props = blank(width, height, null);
  const blocked = blank(width, height, false);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (hash(x + 3, y + 9) > 0.55) ground[y][x] = 'grassAlt';
      const border = x <= 1 || y <= 1 || x >= width - 2 || y >= height - 2;
      if (border) {
        props[y][x] = hash(x, y) > 0.45 ? 'pine' : 'tree';
        blocked[y][x] = true;
      }
    }
  }
  for (let y = 14; y <= 16; y += 1) {
    for (let x = width - 4; x < width; x += 1) {
      props[y][x] = null;
      blocked[y][x] = false;
      ground[y][x] = 'path';
    }
  }
  for (let y = 7; y <= 12; y += 1) {
    for (let x = 7; x <= 14; x += 1) ground[y][x] = 'cobble';
  }
  for (let x = 12; x < width - 1; x += 1) {
    ground[15][x] = 'path';
    props[15][x] = null;
    blocked[15][x] = false;
  }
  // M8: the east gate, a road from the square's east side to the east edge,
  // leads to the new region (the Wilds). The west, north and south stay as they were.
  for (let y = 4; y <= 6; y += 1) {
    for (let x = width - 4; x < width; x += 1) {
      props[y][x] = null;
      blocked[y][x] = false;
      // Cobbles, not dirt, so this gate looks different from the overworld gate.
      ground[y][x] = 'cobble';
    }
  }
  for (let y = 5; y <= 7; y += 1) {
    for (let x = 15; x <= width - 3; x += 1) {
      props[y][x] = null;
      blocked[y][x] = false;
      ground[y][x] = 'cobble';
    }
  }
  stampBuilding(props, blocked, 3, 3, 3, 2, 'houseRed');
  stampBuilding(props, blocked, 8, 3, 2, 2, 'houseBlue');
  stampBuilding(props, blocked, 15, 3, 3, 2, 'houseBrown');
  const blocking = [
    [11, 9, 'npc'],
    [8, 10, 'well'],
    [8, 16, 'tree'],
    [5, 12, 'tree'],
    [18, 11, 'pine'],
    [4, 8, 'rock'],
    // Against the south border, so no 1-tile alley is left behind it.
    [20, 19, 'rock'],
    [16, 17, 'bush'],
  ];
  for (const [x, y, name] of blocking) {
    props[y][x] = name;
    blocked[y][x] = true;
  }
  // Close the 1-tile strips behind the houses and along the border. The
  // plaza, the respawn, and the quest giver's surroundings stay open.
  const townKeep = new Set();
  protectRect(townKeep, 9, 8, 15, 13);
  closeAllSqueezes(ground, props, blocked, townKeep);
  const map = buildMap('town', ground, props, blocked, (rows) => [
    {
      draworder: 'topdown',
      id: 4,
      name: 'triggers',
      objects: [
        polygonObject('to-overworld', 'zone-exit', rectPoints(22.2, 14, 26, 17), rows, [
          { name: 'targetZone', type: 'string', value: 'overworld' },
          { name: 'targetSpawn', type: 'string', value: 'from-town' },
        ]),
        polygonObject('to-wilds', 'zone-exit', rectPoints(22.2, 4, 26, 7), rows, [
          { name: 'targetZone', type: 'string', value: 'wilds' },
          { name: 'targetSpawn', type: 'string', value: 'from-town' },
        ]),
      ],
      opacity: 1,
      type: 'objectgroup',
      visible: true,
      x: 0,
      y: 0,
    },
    {
      draworder: 'topdown',
      id: 5,
      name: 'spawns',
      objects: [
        // Two tiles clear of the quest giver so the respawn path is 2+ tiles wide.
        pointObject('default', 'spawn', 13, 11, rows),
        pointObject('from-overworld', 'spawn', 18.5, 15.5, rows),
        pointObject('from-wilds', 'spawn', 18.5, 5.5, rows),
      ],
      opacity: 1,
      type: 'objectgroup',
      visible: true,
      x: 0,
      y: 0,
    },
    {
      draworder: 'topdown',
      id: 6,
      name: 'markers',
      objects: [
        pointObject('sign-to-wilds', 'sign', 21.5, 3.6, rows, [
          { name: 'label', type: 'string', value: 'To the Wilds' },
        ]),
        pointObject('sign-to-overworld', 'sign', 21.5, 13.6, rows, [
          { name: 'label', type: 'string', value: 'To the Overworld' },
        ]),
        pointObject('town-quest-npc', 'quest-npc', 11.5, 9.5, rows, [
          { name: 'label', type: 'string', value: 'Elder Maren' },
        ]),
      ],
      opacity: 1,
      type: 'objectgroup',
      visible: true,
      x: 0,
      y: 0,
    },
  ]);
  writeFileSync(path.join(mapDir, 'town.tmj'), `${JSON.stringify(map, null, 2)}\n`);
}

function carvePath(ground, props, blocked, points) {
  const height = ground.length;
  const width = ground[0].length;
  const cells = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const [x0, y0] = points[index];
    const [x1, y1] = points[index + 1];
    let x = Math.round(x0);
    let y = Math.round(y0);
    const endX = Math.round(x1);
    const endY = Math.round(y1);
    const dx = Math.abs(endX - x);
    const dy = Math.abs(endY - y);
    const sx = x < endX ? 1 : -1;
    const sy = y < endY ? 1 : -1;
    let err = dx - dy;
    for (;;) {
      cells.push([x, y]);
      if (x === endX && y === endY) break;
      const doubled = 2 * err;
      if (doubled > -dy) {
        err -= dy;
        x += sx;
      }
      if (doubled < dx) {
        err += dx;
        y += sy;
      }
    }
  }
  for (const [x, y] of cells) {
    for (let offsetY = -2; offsetY <= 2; offsetY += 1) {
      for (let offsetX = -2; offsetX <= 2; offsetX += 1) {
        const cx = x + offsetX;
        const cy = y + offsetY;
        if (cy < 0 || cx < 0 || cy >= height || cx >= width) continue;
        const distance = Math.max(Math.abs(offsetX), Math.abs(offsetY));
        props[cy][cx] = null;
        blocked[cy][cx] = false;
        if (distance <= 1 && ground[cy][cx] !== 'water') ground[cy][cx] = 'path';
      }
    }
  }
}

function clearArea(ground, props, blocked, minX, minY, maxX, maxY) {
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      if (!inMap(ground, x, y) || ground[y][x] === 'water') continue;
      props[y][x] = null;
      blocked[y][x] = false;
    }
  }
}

/** Clears a walkable trail along the points, without repainting ground.
 * `radius` 1 is three tiles wide; 2 is five, so a slightly diagonal walk still fits. */
function clearTrail(ground, props, blocked, points, radius = 1) {
  for (let index = 0; index < points.length - 1; index += 1) {
    const [x0, y0] = points[index];
    const [x1, y1] = points[index + 1];
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2;
    for (let step = 0; step <= steps; step += 1) {
      const x = Math.round(x0 + ((x1 - x0) * step) / steps);
      const y = Math.round(y0 + ((y1 - y0) * step) / steps);
      clearArea(ground, props, blocked, x - radius, y - radius, x + radius, y + radius);
    }
  }
}

function landBlocked(ground, blocked, x, y) {
  if (!inMap(ground, x, y)) return true;
  if (ground[y][x] === 'water') return true;
  return blocked[y][x];
}

function plantBlocker(ground, props, blocked, x, y) {
  if (!inMap(ground, x, y) || ground[y][x] === 'water' || ground[y][x] === 'path') return;
  blocked[y][x] = true;
  if (props[y][x] == null) props[y][x] = hash(x + 3, y + 9) > 0.45 ? 'pine' : 'tree';
}

function protectRect(keep, minX, minY, maxX, maxY) {
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) keep.add(`${x},${y}`);
  }
}

function protectTrail(keep, points, radius = 1) {
  for (let index = 0; index < points.length - 1; index += 1) {
    const [x0, y0] = points[index];
    const [x1, y1] = points[index + 1];
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2;
    for (let step = 0; step <= steps; step += 1) {
      const x = Math.round(x0 + ((x1 - x0) * step) / steps);
      const y = Math.round(y0 + ((y1 - y0) * step) / steps);
      protectRect(keep, x - radius, y - radius, x + radius, y + radius);
    }
  }
}

/** Close 1-tile-wide holes in the trees around each camp. A gap is either a
 * 2+ tile exit (the trail, which is protected) or it is planted over. */
function closeCampSqueezes(ground, props, blocked, zones, campTrails) {
  const keep = new Set();
  for (const zone of zones) {
    protectRect(keep, zone.x - 1, zone.y - 1, zone.x + zone.w, zone.y + zone.h);
    protectTrail(keep, campTrails[zone.name], 2);
  }
  const pad = 4;
  for (const zone of zones) {
    const minX = zone.x - pad;
    const minY = zone.y - pad;
    const maxX = zone.x + zone.w + pad - 1;
    const maxY = zone.y + zone.h + pad - 1;
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        if (!inMap(ground, x, y) || keep.has(`${x},${y}`)) continue;
        if (landBlocked(ground, blocked, x, y)) continue;
        const ns = landBlocked(ground, blocked, x - 1, y) && landBlocked(ground, blocked, x + 1, y);
        const ew = landBlocked(ground, blocked, x, y - 1) && landBlocked(ground, blocked, x, y + 1);
        if (ns || ew) plantBlocker(ground, props, blocked, x, y);
      }
    }
  }
}

/** Plants every open 1-tile-wide land tile (blocked on both sides along x or
 * along y) outside `keep`, repeating until nothing changes, so no dead-end
 * alley or hole narrower than two tiles is left anywhere on the map. Path
 * tiles are never planted. */
function closeAllSqueezes(ground, props, blocked, keep) {
  const height = ground.length;
  const width = ground[0].length;
  let changed = true;
  while (changed) {
    changed = false;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (keep.has(`${x},${y}`) || ground[y][x] === 'path') continue;
        if (landBlocked(ground, blocked, x, y)) continue;
        const ns = landBlocked(ground, blocked, x - 1, y) && landBlocked(ground, blocked, x + 1, y);
        const ew = landBlocked(ground, blocked, x, y - 1) && landBlocked(ground, blocked, x, y + 1);
        if (!ns && !ew) continue;
        plantBlocker(ground, props, blocked, x, y);
        changed = true;
      }
    }
  }
}

function fillUnreachableLand(ground, props, blocked, seeds) {
  const height = ground.length;
  const width = ground[0].length;
  const reach = new Set();
  const queue = [];
  for (const [x, y] of seeds) {
    if (landBlocked(ground, blocked, x, y)) continue;
    const id = `${x},${y}`;
    if (reach.has(id)) continue;
    reach.add(id);
    queue.push([x, y]);
  }
  for (let index = 0; index < queue.length; index += 1) {
    const [x, y] = queue[index];
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      const id = `${nx},${ny}`;
      if (reach.has(id) || landBlocked(ground, blocked, nx, ny)) continue;
      reach.add(id);
      queue.push([nx, ny]);
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (ground[y][x] === 'water') continue;
      if (!blocked[y][x] && !reach.has(`${x},${y}`)) plantBlocker(ground, props, blocked, x, y);
    }
  }
}

/** True when this tile and all eight neighbours are open land: a 3x3 clear block. */
function wideOpen(ground, blocked, x, y) {
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (landBlocked(ground, blocked, x + dx, y + dy)) return false;
    }
  }
  return true;
}

/** Tiles reachable from `start` stepping only through wide-open tiles (two-tile clearance). */
function wideReach(ground, blocked, start) {
  const seen = new Set([`${start.x},${start.y}`]);
  const queue = [start];
  for (let index = 0; index < queue.length; index += 1) {
    const { x, y } = queue[index];
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const next = { x: x + dx, y: y + dy };
      const key = `${next.x},${next.y}`;
      if (seen.has(key) || !wideOpen(ground, blocked, next.x, next.y)) continue;
      seen.add(key);
      queue.push(next);
    }
  }
  return seen;
}

/** Quest herbs grow on open grass off the road: every neighbour is open land,
 * away from camps, and at least four tiles from each other. The way in from
 * the road is at least two tiles wide all along (no diagonal squeeze), so the
 * herb is reachable from every spawn with two-tile clearance. Deterministic. */
function pickHerbSpots(ground, blocked, zones, count, roadStart) {
  const height = ground.length;
  const width = ground[0].length;
  const reachable = wideReach(ground, blocked, roadStart);
  const candidates = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if (ground[y][x] === 'path' || ground[y][x] === 'spawn') continue;
      if (!reachable.has(`${x},${y}`)) continue;
      let open = true;
      for (let dy = -1; dy <= 1 && open; dy += 1) {
        for (let dx = -1; dx <= 1 && open; dx += 1) {
          if (landBlocked(ground, blocked, x + dx, y + dy)) open = false;
        }
      }
      if (!open) continue;
      const nearCamp = zones.some(
        (zone) =>
          x >= zone.x - 3 && x < zone.x + zone.w + 3 && y >= zone.y - 3 && y < zone.y + zone.h + 3,
      );
      if (nearCamp || x < 4 || (x >= 31 && y <= 12)) continue;
      candidates.push({ x, y, order: hash(x + 21, y + 13) });
    }
  }
  candidates.sort((a, b) => a.order - b.order);
  const picked = [];
  // Four tiles apart where the open ground allows it, a little closer otherwise.
  for (const spacing of [4, 3.5, 3]) {
    for (const spot of candidates) {
      if (picked.length === count) break;
      if (picked.includes(spot)) continue;
      if (picked.every((other) => Math.hypot(other.x - spot.x, other.y - spot.y) >= spacing)) {
        picked.push(spot);
      }
    }
  }
  if (picked.length < count) throw new Error(`only ${picked.length} herb spots`);
  return picked.map(({ x, y }) => ({ x, y }));
}

function overworld() {
  const width = 40;
  const height = 34;
  let ground = blank(width, height, 'grass');
  let props = blank(width, height, null);
  let blocked = blank(width, height, false);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (hash(x, y) > 0.5) ground[y][x] = 'grassAlt';
      const north = 1 - y / height;
      const chance = 0.28 + north * 0.38;
      const roll = hash(x + 11, y + 5);
      if (roll < chance) {
        props[y][x] = roll < chance * 0.45 ? 'pine' : 'tree';
        blocked[y][x] = true;
      } else if (hash(x + 4, y + 8) > 0.965) {
        props[y][x] = 'rock';
        blocked[y][x] = true;
      } else if (hash(x + 2, y + 6) > 0.97) {
        props[y][x] = 'bush';
        blocked[y][x] = true;
      }
    }
  }
  const lake = { x: 27.5, y: 28.2, r: 3.7 };
  let lakeTiles = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x + 0.5 - lake.x;
      const dy = y + 0.5 - lake.y;
      if (dx * dx + dy * dy <= lake.r * lake.r) {
        ground[y][x] = 'water';
        props[y][x] = null;
        blocked[y][x] = false;
        lakeTiles.push({ x, y });
      }
    }
  }
  const zones = [
    { name: 'wolves', monster: 'wolf', label: 'Wolves', x: 4, y: 22, w: 6, h: 5 },
    { name: 'boars', monster: 'boar', label: 'Boars', x: 30, y: 18, w: 6, h: 5 },
    { name: 'bandits', monster: 'bandit', label: 'Bandits', x: 8, y: 4, w: 6, h: 5 },
    { name: 'slimes', monster: 'slime', label: 'Slimes', x: 16, y: 21, w: 5, h: 4 },
  ];
  for (const zone of zones) {
    for (let y = zone.y; y < zone.y + zone.h; y += 1) {
      for (let x = zone.x; x < zone.x + zone.w; x += 1) {
        if (ground[y][x] === 'water') continue;
        props[y][x] = null;
        blocked[y][x] = false;
        if (ground[y][x] !== 'path') ground[y][x] = 'spawn';
      }
    }
  }
  carvePath(ground, props, blocked, [
    [2, 17],
    [8, 17],
    [14, 15],
    [20, 13],
    [26, 12],
    [32, 10],
    [34, 8],
  ]);
  // Every camp gets a one-tile apron of open ground and a three-tile trail to
  // the road, so no camp is boxed in by trees with only a one-tile gap.
  const campTrails = {
    wolves: [
      [6, 21],
      [6, 17],
    ],
    boars: [
      [32, 17],
      [32, 13],
      [30, 11],
    ],
    bandits: [
      [11, 9],
      [11, 15],
    ],
    slimes: [
      [18, 20],
      [18, 14],
    ],
  };
  // Trails are five tiles wide so a slightly diagonal walk (W or D alone)
  // still leaves the camp; 1-tile holes off the trail stay closed.
  const trailRadius = 2;
  for (const zone of zones) {
    clearArea(ground, props, blocked, zone.x - 1, zone.y - 1, zone.x + zone.w, zone.y + zone.h);
    clearTrail(ground, props, blocked, campTrails[zone.name], trailRadius);
  }
  for (let y = 3; y <= 6; y += 1) {
    for (let x = 32; x <= 37; x += 1) {
      if (!inMap(ground, x, y)) continue;
      props[y][x] = x === 34 && y === 6 ? 'cave' : 'rock';
      blocked[y][x] = true;
      if (ground[y][x] === 'water') ground[y][x] = 'grassAlt';
    }
  }
  for (let x = 33; x <= 35; x += 1) {
    ground[7][x] = 'path';
    props[7][x] = null;
    blocked[7][x] = false;
  }
  // Accidental 1-tile holes in the tree line around a camp are closed.
  // Intended exits stay 3 tiles wide because the trail tiles are protected.
  closeCampSqueezes(ground, props, blocked, zones, campTrails);
  // Unreachable empty forest clearings (south and east of the lake, and
  // scattered pockets in the trees) are planted over so they cannot trap you.
  // Any other 1-tile hole or alley in the forest (QA found ones at
  // (22.5, 9.5) and (24.5, 16.5)) is planted over too. Camps, their aprons and
  // trails, and every spawn keep their ground.
  const worldKeep = new Set();
  for (const zone of zones) {
    protectRect(worldKeep, zone.x - 1, zone.y - 1, zone.x + zone.w, zone.y + zone.h);
    protectTrail(worldKeep, campTrails[zone.name], trailRadius);
  }
  for (const [x, y] of [
    [18, 14],
    [5, 17],
    [30, 11],
    [33, 10],
  ]) {
    protectRect(worldKeep, x - 1, y - 1, x + 1, y + 1);
  }
  closeAllSqueezes(ground, props, blocked, worldKeep);
  fillUnreachableLand(ground, props, blocked, [
    [18, 14],
    [5, 17],
    [30, 11],
    [33, 10],
  ]);
  const herbs = pickHerbSpots(ground, blocked, zones, 8, { x: 18, y: 14 });
  // M8 expansion (east and south). Herbs are picked before it, on the old map.
  const grown = expandOverworld(ground, props, blocked, lakeTiles);
  ground = grown.ground;
  props = grown.props;
  blocked = grown.blocked;
  lakeTiles = grown.lakeTiles;
  const newZones = grown.zones;
  const map = buildMap('overworld', ground, props, blocked, (rows) => [
    {
      draworder: 'topdown',
      id: 4,
      name: 'collision',
      objects: lakeTiles.map((cell) =>
        polygonObject('lake', 'water', rectPoints(cell.x, cell.y, cell.x + 1, cell.y + 1), rows, [
          { name: 'blocks', type: 'bool', value: true },
        ]),
      ),
      opacity: 1,
      type: 'objectgroup',
      visible: true,
      x: 0,
      y: 0,
    },
    {
      draworder: 'topdown',
      id: 5,
      name: 'triggers',
      objects: [
        polygonObject('to-town', 'zone-exit', rectPoints(0, 15.2, 2.4, 19), rows, [
          { name: 'targetZone', type: 'string', value: 'town' },
          { name: 'targetSpawn', type: 'string', value: 'from-overworld' },
        ]),
        polygonObject('to-dungeon', 'zone-exit', rectPoints(32.4, 7.45, 36.2, 9.4), rows, [
          { name: 'targetZone', type: 'string', value: 'dungeon' },
          { name: 'targetSpawn', type: 'string', value: 'default' },
        ]),
        polygonObject('to-wilds', 'zone-exit', rectPoints(45.8, 14, 48, 17), rows, [
          { name: 'targetZone', type: 'string', value: 'wilds' },
          { name: 'targetSpawn', type: 'string', value: 'from-overworld' },
        ]),
      ],
      opacity: 1,
      type: 'objectgroup',
      visible: true,
      x: 0,
      y: 0,
    },
    {
      draworder: 'topdown',
      id: 6,
      name: 'spawns',
      objects: [
        pointObject('default', 'spawn', 18.5, 14.5, rows),
        pointObject('from-wilds', 'spawn', 43.5, 15.5, rows),
        pointObject('from-town', 'spawn', 5.5, 17.5, rows),
        pointObject('from-dungeon', 'spawn', 30.5, 11.5, rows),
        pointObject('dungeon-entrance', 'spawn', 33.2, 10.6, rows),
      ],
      opacity: 1,
      type: 'objectgroup',
      visible: true,
      x: 0,
      y: 0,
    },
    {
      draworder: 'topdown',
      id: 7,
      name: 'markers',
      objects: [
        pointObject('dungeon-entrance', 'dungeon-entrance', 34.5, 6.8, rows),
        ...herbs.map((spot, index) =>
          pointObject(`herb-${index + 1}`, 'herb', spot.x + 0.5, spot.y + 0.5, rows),
        ),
        pointObject('sign-to-wilds', 'sign', 44.5, 14.6, rows, [
          { name: 'label', type: 'string', value: 'To the Wilds' },
        ]),
        pointObject('south-meadow', 'point-of-interest', 8.5, 36.5, rows, [
          { name: 'label', type: 'string', value: 'South Meadow' },
        ]),
        ...[...zones, ...newZones].map((zone) =>
          polygonObject(
            zone.name,
            'monster-spawn',
            rectPoints(zone.x, zone.y, zone.x + zone.w, zone.y + zone.h),
            rows,
            [
              { name: 'monster', type: 'string', value: zone.monster },
              { name: 'label', type: 'string', value: zone.label },
            ],
          ),
        ),
      ],
      opacity: 1,
      type: 'objectgroup',
      visible: true,
      x: 0,
      y: 0,
    },
  ]);
  writeFileSync(path.join(mapDir, 'overworld.tmj'), `${JSON.stringify(map, null, 2)}\n`);
}

/**
 * Dungeon: an entrance hall with a slime camp, a four-tile corridor north,
 * and the boss room. Every opening is at least four tiles wide.
 */
function dungeon() {
  const width = 20;
  const height = 28;
  const ground = blank(width, height, 'stone');
  const props = blank(width, height, null);
  const blocked = blank(width, height, true);
  const open = (minX, minY, maxX, maxY, floor) => {
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        blocked[y][x] = false;
        if (floor) ground[y][x] = floor;
      }
    }
  };
  open(3, 17, 16, 25);
  open(8, 12, 11, 16);
  open(2, 2, 17, 11, 'cobble');
  open(8, 26, 11, 27);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!blocked[y][x]) continue;
      // Only walls that face open floor are drawn; the rest is solid rock.
      let faces = false;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (inMap(blocked, x + dx, y + dy) && !blocked[y + dy][x + dx]) faces = true;
        }
      }
      props[y][x] = faces ? 'wall' : null;
      if (!faces) ground[y][x] = 'stone';
    }
  }
  for (const [x, y] of [
    [5, 19],
    [14, 19],
    [5, 23],
    [14, 23],
    [4, 4],
    [15, 4],
    [4, 9],
    [15, 9],
  ]) {
    props[y][x] = 'pillar';
    blocked[y][x] = true;
  }
  const map = buildMap('dungeon', ground, props, blocked, (rows) => [
    {
      draworder: 'topdown',
      id: 4,
      name: 'triggers',
      objects: [
        polygonObject('to-overworld', 'zone-exit', rectPoints(7.5, 26.4, 12.5, 28), rows, [
          { name: 'targetZone', type: 'string', value: 'overworld' },
          { name: 'targetSpawn', type: 'string', value: 'from-dungeon' },
        ]),
      ],
      opacity: 1,
      type: 'objectgroup',
      visible: true,
      x: 0,
      y: 0,
    },
    {
      draworder: 'topdown',
      id: 5,
      name: 'spawns',
      objects: [
        pointObject('default', 'spawn', 10, 23.5, rows),
        pointObject('boss-room', 'spawn', 10, 11, rows),
      ],
      opacity: 1,
      type: 'objectgroup',
      visible: true,
      x: 0,
      y: 0,
    },
    {
      draworder: 'topdown',
      id: 6,
      name: 'markers',
      objects: [
        polygonObject('cave-slimes', 'monster-spawn', rectPoints(12, 17.5, 16, 21), rows, [
          { name: 'monster', type: 'string', value: 'slime' },
          { name: 'label', type: 'string', value: 'Cave Slimes' },
        ]),
        polygonObject('boss-room', 'boss-room', rectPoints(2, 2, 18, 12), rows, [
          { name: 'label', type: 'string', value: "Warden's Hall" },
        ]),
        pointObject('dungeon-boss', 'boss-spawn', 10, 5, rows, [
          { name: 'boss', type: 'string', value: 'dungeon-boss' },
        ]),
      ],
      opacity: 1,
      type: 'objectgroup',
      visible: true,
      x: 0,
      y: 0,
    },
  ]);
  writeFileSync(path.join(mapDir, 'dungeon.tmj'), `${JSON.stringify(map, null, 2)}\n`);
}

/**
 * M8: modest overworld expansion, 40x34 -> 48x40 (proposed). The original
 * 40x34 tiles stay exactly as they were (the map only grows east and south,
 * so no tile coordinate moves). The new east strip carries the old east-edge
 * gap on as the East Road to the Wilds; the new south strip is the South
 * Meadow, reached from the south end of the wolf camp.
 */
function expandOverworld(ground, props, blocked, lakeTiles) {
  const oldWidth = ground[0].length;
  const oldHeight = ground.length;
  const width = 48;
  const height = 40;
  const grow = (grid, fill) => {
    const next = blank(width, height, fill);
    for (let y = 0; y < oldHeight; y += 1) {
      for (let x = 0; x < oldWidth; x += 1) next[y][x] = grid[y][x];
    }
    return next;
  };
  ground = grow(ground, 'grass');
  props = grow(props, null);
  blocked = grow(blocked, false);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x < oldWidth && y < oldHeight) continue;
      if (hash(x, y) > 0.5) ground[y][x] = 'grassAlt';
      const north = 1 - y / height;
      const chance = 0.28 + north * 0.38;
      const roll = hash(x + 11, y + 5);
      if (roll < chance) {
        props[y][x] = roll < chance * 0.45 ? 'pine' : 'tree';
        blocked[y][x] = true;
      } else if (hash(x + 4, y + 8) > 0.965) {
        props[y][x] = 'rock';
        blocked[y][x] = true;
      } else if (hash(x + 2, y + 6) > 0.97) {
        props[y][x] = 'bush';
        blocked[y][x] = true;
      }
    }
  }
  // Solid tree border on the new outer edges.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x < oldWidth && y < oldHeight) continue;
      if (x >= width - 2 || y >= height - 2 || y <= 1) {
        props[y][x] = hash(x, y) > 0.45 ? 'pine' : 'tree';
        blocked[y][x] = true;
      }
    }
  }
  // East Road: the gap in the old east edge (rows 15-16) runs on to the east
  // gate of the Wilds.
  for (let y = 14; y <= 17; y += 1) {
    for (let x = oldWidth; x < width; x += 1) {
      props[y][x] = null;
      blocked[y][x] = false;
      if (y === 15 || y === 16) ground[y][x] = 'path';
    }
  }
  // M8 passages, opened two tiles wider so both new areas join the old map
  // with two-tile clearance (a 3x3 open block at every step). Each clears old
  // trees only; the ground tile itself is kept.
  const openOld = (x, y) => {
    props[y][x] = null;
    blocked[y][x] = false;
  };
  // East Road: the old east-edge gap (rows 15-16) plus rows 14 and 17.
  for (const [x, y] of [
    [36, 14],
    [37, 14],
    [38, 14],
    [39, 14],
    [36, 15],
    [37, 15],
    [36, 16],
    [37, 17],
    [38, 17],
  ]) {
    openOld(x, y);
  }
  // South Meadow: the wolf camp's south end (rows 28-33, columns 3-7).
  for (const [x, y] of [
    [4, 28],
    [4, 29],
    [4, 30],
    [5, 30],
    [7, 31],
    [7, 32],
    [7, 33],
  ]) {
    openOld(x, y);
  }
  // South Meadow: a trail south from the wolf camp's south end, then a wide
  // meadow with a small pond.
  for (let y = oldHeight - 1; y <= 37; y += 1) {
    for (let x = 3; x <= 6; x += 1) {
      if (y < oldHeight) continue;
      props[y][x] = null;
      blocked[y][x] = false;
      if (x === 4 || x === 5) ground[y][x] = 'path';
    }
  }
  clearArea(ground, props, blocked, 3, 34, 27, 37);
  // Keep the meadow open down to the tree line, so the trail, the camp and
  // the pond are joined with two-tile clearance.
  clearArea(ground, props, blocked, 3, 33, 20, 37);
  const pondTiles = [];
  for (let y = 35; y <= 36; y += 1) {
    for (let x = 21; x <= 23; x += 1) {
      if (x === 23 && y === 35) continue;
      ground[y][x] = 'water';
      props[y][x] = null;
      blocked[y][x] = false;
      pondTiles.push({ x, y });
    }
  }
  for (const [x, y, name] of [
    [16, 37, 'bush'],
    [26, 35, 'rock'],
  ]) {
    props[y][x] = name;
    blocked[y][x] = true;
  }
  const zones = [
    { name: 'z-meadow-slimes', monster: 'slime', label: 'Meadow Slimes', x: 12, y: 35, w: 5, h: 3 },
  ];
  for (const zone of zones) {
    for (let y = zone.y; y < zone.y + zone.h; y += 1) {
      for (let x = zone.x; x < zone.x + zone.w; x += 1) {
        props[y][x] = null;
        blocked[y][x] = false;
        if (ground[y][x] !== 'path') ground[y][x] = 'spawn';
      }
    }
  }
  const keep = new Set();
  protectRect(keep, 3, 32, 6, 38);
  protectRect(keep, 11, 34, 17, 38);
  protectRect(keep, oldWidth - 3, 14, width - 1, 17);
  closeAllSqueezes(ground, props, blocked, keep);
  fillUnreachableLand(ground, props, blocked, [
    [18, 14],
    [4, 36],
    [45, 15],
  ]);
  return { ground, props, blocked, lakeTiles: [...lakeTiles, ...pondTiles], zones };
}

/**
 * M8: the Wilds, a new 40x34 (proposed) overworld-style region. Reached from
 * the town's east gate (west edge) and from the overworld's East Road (south
 * edge). Roads cross at a signpost clearing. Four camps reuse the four
 * monster types, and the north-east hollow is kept clear for the M10 hidden
 * dungeon entrance (a marker only; nothing is built there yet).
 */
function wilds() {
  const width = 40;
  const height = 34;
  const ground = blank(width, height, 'grass');
  const props = blank(width, height, null);
  const blocked = blank(width, height, false);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (hash(x + 7, y + 3) > 0.5) ground[y][x] = 'grassAlt';
      const roll = hash(x + 17, y + 9);
      const chance = 0.34;
      if (roll < chance) {
        props[y][x] = roll < chance * 0.5 ? 'pine' : 'tree';
        blocked[y][x] = true;
      } else if (hash(x + 6, y + 2) > 0.96) {
        props[y][x] = 'rock';
        blocked[y][x] = true;
      } else if (hash(x + 9, y + 1) > 0.965) {
        props[y][x] = 'bush';
        blocked[y][x] = true;
      }
      const border = x <= 1 || y <= 1 || x >= width - 2 || y >= height - 2;
      if (border) {
        props[y][x] = hash(x + 1, y) > 0.45 ? 'pine' : 'tree';
        blocked[y][x] = true;
      }
    }
  }
  const lake = { x: 27.5, y: 24.5, r: 3.2 };
  const lakeTiles = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x + 0.5 - lake.x;
      const dy = y + 0.5 - lake.y;
      if (dx * dx + dy * dy <= lake.r * lake.r) {
        ground[y][x] = 'water';
        props[y][x] = null;
        blocked[y][x] = false;
        lakeTiles.push({ x, y });
      }
    }
  }
  const zones = [
    { name: 'wilds-wolves', monster: 'wolf', label: 'Wilds Wolves', x: 5, y: 6, w: 6, h: 5 },
    { name: 'wilds-bandits', monster: 'bandit', label: 'Wilds Bandits', x: 22, y: 4, w: 6, h: 5 },
    { name: 'wilds-boars', monster: 'boar', label: 'Wilds Boars', x: 30, y: 13, w: 6, h: 5 },
    { name: 'wilds-slimes', monster: 'slime', label: 'Wilds Slimes', x: 11, y: 23, w: 5, h: 4 },
  ];
  for (const zone of zones) {
    for (let y = zone.y; y < zone.y + zone.h; y += 1) {
      for (let x = zone.x; x < zone.x + zone.w; x += 1) {
        if (ground[y][x] === 'water') continue;
        props[y][x] = null;
        blocked[y][x] = false;
        if (ground[y][x] !== 'path') ground[y][x] = 'spawn';
      }
    }
  }
  // West road from the town gate, south road to the overworld, north road to
  // the bandit camp and the reserved hollow.
  carvePath(ground, props, blocked, [
    [1, 15],
    [19, 15],
  ]);
  carvePath(ground, props, blocked, [
    [19, 15],
    [19, 32],
  ]);
  carvePath(ground, props, blocked, [
    [19, 15],
    [19, 9],
    [30, 9],
    [34, 6],
  ]);
  // West gate (town) and south gate (overworld) openings in the border.
  for (let y = 14; y <= 16; y += 1) {
    for (let x = 0; x <= 1; x += 1) {
      props[y][x] = null;
      blocked[y][x] = false;
      ground[y][x] = 'path';
    }
  }
  for (let x = 18; x <= 20; x += 1) {
    for (let y = height - 2; y < height; y += 1) {
      props[y][x] = null;
      blocked[y][x] = false;
      ground[y][x] = 'path';
    }
  }
  const campTrails = {
    'wilds-wolves': [
      [8, 11],
      [8, 15],
    ],
    'wilds-bandits': [
      [25, 9],
      [25, 9],
    ],
    'wilds-boars': [
      [30, 15],
      [21, 15],
    ],
    'wilds-slimes': [
      [16, 25],
      [19, 25],
    ],
  };
  const trailRadius = 2;
  for (const zone of zones) {
    clearArea(ground, props, blocked, zone.x - 1, zone.y - 1, zone.x + zone.w, zone.y + zone.h);
    clearTrail(ground, props, blocked, campTrails[zone.name], trailRadius);
  }
  // Crossroads signpost clearing.
  clearArea(ground, props, blocked, 16, 12, 22, 18);
  for (const [x, y] of [
    [16, 12],
    [22, 18],
  ]) {
    props[y][x] = 'rock';
    blocked[y][x] = true;
  }
  // North-east hollow reserved for the M10 hidden dungeon entrance: a rock
  // ring open to the south, with a sealed stone at its back.
  clearArea(ground, props, blocked, 32, 3, 37, 8);
  for (let x = 32; x <= 37; x += 1) {
    props[3][x] = 'rock';
    blocked[3][x] = true;
  }
  for (let y = 3; y <= 6; y += 1) {
    for (const x of [32, 37]) {
      props[y][x] = 'rock';
      blocked[y][x] = true;
    }
  }
  props[4][34] = 'sealedRock';
  blocked[4][34] = true;
  props[4][35] = 'rock';
  blocked[4][35] = true;
  // No 1-tile pocket between the sealed stone and the west rock wall.
  props[4][33] = 'rock';
  blocked[4][33] = true;
  ground[4][34] = 'grassAlt';
  ground[4][35] = 'grassAlt';
  props[4][35] = null;
  blocked[4][35] = false;
  // M10: a non-blocking carved cairn just south-west of the hollow.
  props[9][32] = 'clueCairn';
  blocked[9][32] = false;
  clearTrail(
    ground,
    props,
    blocked,
    [
      [34, 8],
      [34, 9],
    ],
    1,
  );
  closeCampSqueezes(ground, props, blocked, zones, campTrails);
  const keep = new Set();
  for (const zone of zones) {
    protectRect(keep, zone.x - 1, zone.y - 1, zone.x + zone.w, zone.y + zone.h);
    protectTrail(keep, campTrails[zone.name], trailRadius);
  }
  protectRect(keep, 31, 2, 38, 9);
  protectRect(keep, 16, 12, 22, 18);
  for (const [x, y] of [
    [3, 15],
    [19, 31],
  ]) {
    protectRect(keep, x - 1, y - 1, x + 1, y + 1);
  }
  closeAllSqueezes(ground, props, blocked, keep);
  fillUnreachableLand(ground, props, blocked, [
    [3, 15],
    [19, 31],
  ]);
  const map = buildMap(
    'wilds',
    ground,
    props,
    blocked,
    (rows) => [
      {
        draworder: 'topdown',
        id: 4,
        name: 'collision',
        objects: lakeTiles.map((cell) =>
          polygonObject('lake', 'water', rectPoints(cell.x, cell.y, cell.x + 1, cell.y + 1), rows, [
            { name: 'blocks', type: 'bool', value: true },
          ]),
        ),
        opacity: 1,
        type: 'objectgroup',
        visible: true,
        x: 0,
        y: 0,
      },
      {
        draworder: 'topdown',
        id: 5,
        name: 'triggers',
        objects: [
          polygonObject('to-town', 'zone-exit', rectPoints(0, 14, 2.2, 17), rows, [
            { name: 'targetZone', type: 'string', value: 'town' },
            { name: 'targetSpawn', type: 'string', value: 'from-wilds' },
          ]),
          polygonObject('to-overworld', 'zone-exit', rectPoints(18, 31.8, 21, 34), rows, [
            { name: 'targetZone', type: 'string', value: 'overworld' },
            { name: 'targetSpawn', type: 'string', value: 'from-wilds' },
          ]),
          polygonObject('to-hidden-dungeon', 'zone-exit', rectPoints(33.3, 5, 35.7, 5.6), rows, [
            { name: 'targetZone', type: 'string', value: 'hidden-dungeon' },
            { name: 'targetSpawn', type: 'string', value: 'default' },
          ]),
        ],
        opacity: 1,
        type: 'objectgroup',
        visible: true,
        x: 0,
        y: 0,
      },
      {
        draworder: 'topdown',
        id: 6,
        name: 'spawns',
        objects: [
          pointObject('default', 'spawn', 4.5, 15.5, rows),
          pointObject('from-town', 'spawn', 4.5, 15.5, rows),
          pointObject('from-overworld', 'spawn', 19.5, 29.5, rows),
          pointObject('from-hidden-dungeon', 'spawn', 35, 7.3, rows),
        ],
        opacity: 1,
        type: 'objectgroup',
        visible: true,
        x: 0,
        y: 0,
      },
      {
        draworder: 'topdown',
        id: 7,
        name: 'markers',
        objects: [
          polygonObject('hidden-dungeon-site', 'reserved-site', rectPoints(33, 4, 37, 8), rows, [
            { name: 'label', type: 'string', value: 'Hidden dungeon entrance (M10)' },
            { name: 'status', type: 'string', value: 'proposed' },
          ]),
          pointObject('hidden-dungeon-entrance', 'hidden-entrance', 34.5, 5, rows, [
            { name: 'tileX', type: 'int', value: 34 },
            { name: 'tileY', type: 'int', value: 4 },
          ]),
          pointObject('hidden-dungeon-clue', 'hidden-clue', 32.5, 9.5, rows, [
            { name: 'label', type: 'string', value: 'Scratched cairn' },
          ]),
          pointObject('sign-to-town', 'sign', 3.5, 13.6, rows, [
            { name: 'label', type: 'string', value: 'To Town' },
          ]),
          pointObject('sign-to-overworld', 'sign', 18.5, 30.0, rows, [
            { name: 'label', type: 'string', value: 'To the Overworld' },
          ]),
          pointObject('crossroads', 'point-of-interest', 19.5, 15.5, rows, [
            { name: 'label', type: 'string', value: 'Wilds Crossroads' },
          ]),
          ...zones.map((zone) =>
            polygonObject(
              zone.name,
              'monster-spawn',
              rectPoints(zone.x, zone.y, zone.x + zone.w, zone.y + zone.h),
              rows,
              [
                { name: 'monster', type: 'string', value: zone.monster },
                { name: 'label', type: 'string', value: zone.label },
              ],
            ),
          ),
        ],
        opacity: 1,
        type: 'objectgroup',
        visible: true,
        x: 0,
        y: 0,
      },
    ],
    [{ name: 'status', type: 'string', value: 'proposed' }],
  );
  writeFileSync(path.join(mapDir, 'wilds.tmj'), `${JSON.stringify(map, null, 2)}\n`);
}

/** M10: Whispering Hollow, a modest two-chamber dungeon with no boss (proposed size). */
function hiddenDungeon() {
  const hiddenSize = JSON.parse(
    readFileSync(path.join(root, 'content', 'hidden-dungeon.json'), 'utf8'),
  ).zone;
  const width = hiddenSize.width;
  const height = hiddenSize.height;
  const ground = blank(width, height, 'hiddenFloor');
  const props = blank(width, height, null);
  const blocked = blank(width, height, true);
  const open = (minX, minY, maxX, maxY) => {
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        blocked[y][x] = false;
        if (hash(x + 3, y + 11) > 0.55) ground[y][x] = 'hiddenFloorAlt';
      }
    }
  };
  open(3, 12, 14, 19);
  open(7, 10, 10, 11);
  open(2, 2, 15, 9);
  open(8, 20, 9, 21);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!blocked[y][x]) continue;
      let faces = false;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (inMap(blocked, x + dx, y + dy) && !blocked[y + dy][x + dx]) faces = true;
        }
      }
      props[y][x] = faces ? 'rock' : null;
    }
  }
  for (const [x, y] of [
    [3, 12],
    [14, 12],
    [2, 2],
    [15, 2],
    [9, 3],
  ]) {
    props[y][x] = 'pillar';
    blocked[y][x] = true;
  }
  const objectLayer = (layerId, name, objects) => ({
    draworder: 'topdown',
    id: layerId,
    name,
    objects,
    opacity: 1,
    type: 'objectgroup',
    visible: true,
    x: 0,
    y: 0,
  });
  const camp = (name, monster, label, rect, rows) =>
    polygonObject(name, 'monster-spawn', rectPoints(...rect), rows, [
      { name: 'monster', type: 'string', value: monster },
      { name: 'label', type: 'string', value: label },
    ]);
  const map = buildMap(
    'hidden-dungeon',
    ground,
    props,
    blocked,
    (rows) => [
      objectLayer(4, 'triggers', [
        polygonObject('to-wilds', 'zone-exit', rectPoints(7.5, 20.5, 10.5, 22), rows, [
          { name: 'targetZone', type: 'string', value: 'wilds' },
          { name: 'targetSpawn', type: 'string', value: 'from-hidden-dungeon' },
        ]),
      ]),
      objectLayer(5, 'spawns', [pointObject('default', 'spawn', 9, 18.8, rows)]),
      objectLayer(6, 'markers', [
        pointObject('sign-to-wilds', 'sign', 7.5, 19.6, rows, [
          { name: 'label', type: 'string', value: 'To the Wilds' },
        ]),
        camp('hollow-slimes', 'slime', 'Hollow Slimes', [4, 13, 7, 15], rows),
        camp('hollow-wolves', 'wolf', 'Hollow Wolves', [11, 13, 14, 15], rows),
        camp('hollow-bandits', 'bandit', 'Hollow Bandits', [3, 4, 7, 7], rows),
        camp('hollow-boars', 'boar', 'Hollow Boars', [11, 4, 15, 7], rows),
      ]),
    ],
    [{ name: 'status', type: 'string', value: 'proposed' }],
  );
  writeFileSync(path.join(mapDir, 'hidden-dungeon.tmj'), JSON.stringify(map, null, 2) + '\n');
}

town();
overworld();
dungeon();
wilds();
hiddenDungeon();
console.log(`wrote ${drawn.length} tiles and 5 maps`);
