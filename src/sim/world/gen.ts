/**
 * 地形生成。同じシード・同じサイズからは必ず同じ初期地形ができる（指示書§16）。
 * 地形そのものはセーブせず、シードから作り直す。変化した部分（植物・水位など）だけを WorldDyn として保存する。
 */
import { Rng, hashSeed } from '../rng';
import { fbm } from './noise';
import type { Climate, Habitat } from '../data/types';

export type MapSize = 'S' | 'M' | 'L';
export const MAP_SIZES: Record<MapSize, { label: string; m: number; note: string }> = {
  S: { label: '小（12m四方）', m: 12, note: '低性能の端末向け' },
  M: { label: '中（24m四方）', m: 24, note: '標準' },
  L: { label: '大（48m四方）', m: 48, note: '高性能の端末向け' },
};

/** 地表の種類（10cm格子） */
export const G = { Litter: 0, Grass: 1, Water: 2, Sand: 3, Road: 4, Building: 5, Lawn: 6, Field: 7, Bare: 8, Rock: 9 } as const;
export type G = (typeof G)[keyof typeof G];
export const GROUND_LABEL = ['落ち葉の林床', '草地', '水', '砂地', '道路', '建物', '芝生', '畑', '裸地', '岩'];

export type Soil = 'loam' | 'sand' | 'clay' | 'humus' | 'gravel' | 'paved';
export const SOIL_LABEL: Record<Soil, string> = { loam: 'ローム（普通の土）', sand: '砂', clay: '粘土', humus: '腐植土', gravel: '砂利', paved: '舗装' };
/** 掘りにくさ（1=普通）。資料ではなくゲーム上の設定 */
export const SOIL_HARD: Record<Soil, number> = { loam: 1, sand: 0.6, clay: 1.8, humus: 0.7, gravel: 2.5, paved: 99 };

export type TreeKind = 'broadleaf' | 'conifer' | 'palm' | 'tropical' | 'shrub' | 'cactus' | 'street';
export interface Tree { id: number; x: number; y: number; r: number; h: number; kind: TreeKind; hollow: boolean; aphids: number }
export interface Rock { x: number; y: number; r: number }
export interface Log { x: number; y: number; len: number; angle: number; r: number; decay: number }

export interface World {
  seedText: string; seed: number; size: MapSize; sizeM: number;
  res: number;        // 1mあたりの格子数
  n: number;          // 一辺の格子数
  climate: Climate;
  climateNote: string;
  height: Float32Array; // cm
  ground: Uint8Array;
  // 1m区画（生態の単位）
  pn: number;
  habitat: Habitat[];
  soil: Soil[];
  bedrockCm: Float32Array;
  waterTableCm: Float32Array;
  roots: Float32Array;  // 0..1
  trees: Tree[]; rocks: Rock[]; logs: Log[];
  river: { pts: [number, number][]; width: number } | null;
  pond: { x: number; y: number; r: number } | null;
  road: { x0: number; y0: number; x1: number; y1: number } | null;
  house: { x0: number; y0: number; x1: number; y1: number } | null;
  humanLevel: number;   // 0..1 人の活動の多さ
}

const CLIMATE_W: [Climate, number][] = [['temperate', 0.45], ['subtropical', 0.2], ['tropical', 0.2], ['desert', 0.15]];
const CLIMATE_NOTE: Record<Climate, string> = {
  temperate: '四季がはっきりした温帯。冬は氷点下になる日もある。',
  subtropical: '冬も比較的暖かい亜熱帯。夏は高温多湿で台風がある。',
  tropical: '一年中暑く雨の多い熱帯。雨季と乾季がある。',
  desert: '雨が少なく、昼は非常に暑く夜は冷える乾燥地。',
};

export function generateWorld(seedText: string, size: MapSize, forceClimate?: Climate): World {
  const seed = hashSeed(seedText);
  const rng = new Rng(seed);
  const sizeM = MAP_SIZES[size].m;
  const res = 10;
  const n = sizeM * res;
  const climate = forceClimate ?? rng.weighted(CLIMATE_W, ([, w]) => w)[0];
  const height = new Float32Array(n * n);
  const ground = new Uint8Array(n * n);

  // 1) 起伏（cm）
  const relief = climate === 'desert' ? 160 : climate === 'tropical' ? 110 : 140;
  const cliffSeed = seed ^ 0x51ed;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i / res, y = j / res;
    let h = (fbm(seed, x / 9, y / 9, 4) - 0.5) * relief;
    if (climate === 'desert') h += Math.sin((x + fbm(seed + 7, x / 5, y / 5) * 6) / 2.2) * 25; // 砂丘の波
    const c = fbm(cliffSeed, x / 14, y / 14, 3);
    if (c > 0.62) h += 70; // 段差（崖）
    else if (c > 0.58) h += (c - 0.58) / 0.04 * 70; // 崖の斜面
    if (c < 0.3) h -= (0.3 - c) * 120; // 窪地
    height[j * n + i] = h;
  }

  // 2) 川・池
  let river: World['river'] = null;
  if (rng.chance(climate === 'desert' ? 0.4 : 0.7) && sizeM >= 12) {
    const width = rng.range(0.6, 1.4);
    const y0 = rng.range(sizeM * 0.25, sizeM * 0.75);
    const amp = rng.range(1, sizeM * 0.12), lam = rng.range(4, 9), ph = rng.range(0, 6.28);
    const pts: [number, number][] = [];
    for (let x = -1; x <= sizeM + 1; x += 0.5) pts.push([x, y0 + amp * Math.sin(x / lam + ph) + (fbm(seed + 3, x / 4, 0) - 0.5) * 2]);
    river = { pts, width };
  }
  let pond: World['pond'] = null;
  if (climate !== 'desert' && rng.chance(0.5)) pond = { x: rng.range(2, sizeM - 2), y: rng.range(2, sizeM - 2), r: rng.range(1, Math.min(3, sizeM / 8)) };

  // 3) 人の生活圏（道路・家・公園・畑）
  const humanP: Record<Climate, number> = { temperate: 0.75, subtropical: 0.65, tropical: 0.4, desert: 0.4 };
  let road: World['road'] = null, house: World['house'] = null;
  const hasHuman = rng.chance(humanP[climate]);
  let parkZone: [number, number, number, number] | null = null, farmZone: [number, number, number, number] | null = null;
  if (hasHuman) {
    const rw = Math.min(3, sizeM * 0.15);
    const vertical = rng.chance(0.5);
    const off = rng.chance(0.5) ? rng.range(0.5, sizeM * 0.15) : sizeM - rw - rng.range(0.5, sizeM * 0.15);
    road = vertical ? { x0: off, y0: 0, x1: off + rw, y1: sizeM } : { x0: 0, y0: off, x1: sizeM, y1: off + rw };
    const hw = Math.min(7, sizeM * 0.3), hh = Math.min(6, sizeM * 0.25);
    if (vertical) {
      const side = off < sizeM / 2 ? 1 : -1;
      const hx = side > 0 ? road.x1 + 1 : road.x0 - 1 - hw;
      const hy = rng.range(1, sizeM - hh - 1);
      house = { x0: hx, y0: hy, x1: hx + hw, y1: hy + hh };
    } else {
      const side = off < sizeM / 2 ? 1 : -1;
      const hy = side > 0 ? road.y1 + 1 : road.y0 - 1 - hh;
      const hx = rng.range(1, sizeM - hw - 1);
      house = { x0: hx, y0: hy, x1: hx + hw, y1: hy + hh };
    }
    const pz = rng.range(0, 1);
    const zw = sizeM * 0.35;
    const zx = rng.range(0, sizeM - zw), zy = rng.range(0, sizeM - zw);
    if (pz < 0.5) parkZone = [zx, zy, zx + zw, zy + zw];
    else if (climate !== 'desert' || pz < 0.7) farmZone = [zx, zy, zx + zw, zy + zw];
  }

  // 4) 地表の種類
  const forestSeed = seed ^ 0xf0e57;
  const forestT: Record<Climate, number> = { temperate: 0.5, subtropical: 0.45, tropical: 0.3, desert: 0.8 };
  const inRect = (x: number, y: number, r: { x0: number; y0: number; x1: number; y1: number } | null) => !!r && x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1;
  const inZone = (x: number, y: number, z: [number, number, number, number] | null) => !!z && x >= z[0] && x < z[2] && y >= z[1] && y < z[3];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i + 0.5) / res, y = (j + 0.5) / res, k = j * n + i;
    let g: G;
    const f = fbm(forestSeed, x / 7, y / 7, 3);
    if (climate === 'desert') g = f > forestT.desert ? G.Grass : f < 0.25 ? G.Rock : G.Sand;
    else g = f > forestT[climate] ? G.Litter : G.Grass;
    if (climate !== 'desert' && fbm(seed ^ 0xbad, x / 3, y / 3, 2) > 0.78) g = G.Bare;
    if (inZone(x, y, parkZone)) g = G.Lawn;
    if (inZone(x, y, farmZone)) g = (Math.floor(y * 2) % 3 === 0) ? G.Bare : G.Field;
    if (inRect(x, y, road)) g = G.Road;
    if (inRect(x, y, house)) g = G.Building;
    if (river) {
      const d = distToPolyline(x, y, river.pts);
      if (d < river.width / 2) { g = climate === 'desert' ? G.Sand : G.Water; height[k] = Math.min(height[k], height[k] - 35 * (1 - d / (river.width / 2)) - 10); }
    }
    if (pond) {
      const d = Math.hypot(x - pond.x, y - pond.y);
      if (d < pond.r) { g = G.Water; height[k] -= 45 * (1 - (d / pond.r) ** 2) + 5; }
    }
    if (g === G.Road || g === G.Building) height[k] = Math.round(height[k] / 20) * 20; // 平らにならす
    ground[k] = g;
  }

  // 5) 1m区画の情報
  const pn = sizeM;
  const habitat: Habitat[] = new Array(pn * pn);
  const soil: Soil[] = new Array(pn * pn);
  const bedrockCm = new Float32Array(pn * pn);
  const waterTableCm = new Float32Array(pn * pn);
  const roots = new Float32Array(pn * pn);
  for (let py = 0; py < pn; py++) for (let px = 0; px < pn; px++) {
    const counts = new Array(10).fill(0);
    for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) counts[ground[(py * res + j) * n + px * res + i]]++;
    const dom = counts.indexOf(Math.max(...counts)) as G;
    const nearWater = counts[G.Water] > 0 || (river && distToPolyline(px + 0.5, py + 0.5, river.pts) < river.width / 2 + 1.2);
    let hab: Habitat;
    switch (dom) {
      case G.Litter: hab = 'forest'; break;
      case G.Grass: case G.Bare: hab = climate === 'desert' ? 'desert' : 'grassland'; break;
      case G.Water: hab = 'riverside'; break;
      case G.Sand: case G.Rock: hab = 'desert'; break;
      case G.Road: case G.Building: hab = 'urban'; break;
      case G.Lawn: hab = 'park'; break;
      case G.Field: hab = 'farmland'; break;
      default: hab = 'grassland';
    }
    if (nearWater && hab !== 'urban') hab = 'riverside';
    if (house && hab !== 'urban' && Math.hypot(px + 0.5 - (house.x0 + house.x1) / 2, py + 0.5 - (house.y0 + house.y1) / 2) < 6) hab = hab === 'forest' ? 'forest' : 'urban';
    const p = py * pn + px;
    habitat[p] = hab;
    const sn = fbm(seed ^ 0x5011, px / 6, py / 6, 2);
    soil[p] = dom === G.Road || dom === G.Building ? 'paved'
      : climate === 'desert' || dom === G.Sand ? (sn > 0.7 ? 'gravel' : 'sand')
      : hab === 'forest' ? (sn > 0.6 ? 'clay' : 'humus')
      : hab === 'riverside' ? (sn > 0.5 ? 'sand' : 'clay')
      : sn > 0.75 ? 'gravel' : sn > 0.55 ? 'clay' : 'loam';
    bedrockCm[p] = 60 + fbm(seed ^ 0xbed, px / 10, py / 10, 3) * 300;
    const wt = river ? Math.max(20, distToPolyline(px + 0.5, py + 0.5, river.pts) * 25) : 200;
    waterTableCm[p] = Math.min(climate === 'desert' ? 600 : 300, wt + fbm(seed ^ 0x3a7e, px / 8, py / 8, 2) * 100);
  }

  // 6) 樹木・石・倒木
  const trees: Tree[] = []; const rocks: Rock[] = []; const logs: Log[] = [];
  const treeKind = (hab: Habitat): TreeKind | null => {
    if (hab === 'forest') return climate === 'tropical' ? (rng.chance(0.2) ? 'palm' : 'tropical') : climate === 'subtropical' ? 'broadleaf' : rng.chance(0.3) ? 'conifer' : 'broadleaf';
    if (hab === 'park' || hab === 'urban') return rng.chance(0.5) ? 'street' : 'shrub';
    if (hab === 'desert') return rng.chance(0.4) ? 'cactus' : 'shrub';
    if (hab === 'riverside') return climate === 'desert' ? 'shrub' : 'broadleaf';
    if (hab === 'grassland') return 'shrub';
    return null;
  };
  const density: Partial<Record<Habitat, number>> = { forest: 0.16, park: 0.03, urban: 0.01, desert: 0.03, riverside: 0.04, grassland: 0.02, farmland: 0.004 };
  let tid = 1;
  for (let py = 0; py < pn; py++) for (let px = 0; px < pn; px++) {
    const p = py * pn + px; const hab = habitat[p];
    const x = px + rng.next(), y = py + rng.next();
    const gk = ground[Math.floor(y * res) * n + Math.floor(x * res)];
    if (gk === G.Water || gk === G.Road || gk === G.Building) { rng.next(); continue; }
    if (rng.chance(density[hab] ?? 0)) {
      const kind = treeKind(hab); if (!kind) continue;
      const big = kind === 'shrub' || kind === 'cactus' ? 0.3 : 1;
      trees.push({ id: tid++, x, y, r: rng.range(0.08, 0.35) * big + 0.04, h: rng.range(3, 14) * big + 0.5, kind, hollow: rng.chance(0.15), aphids: 0 });
    }
    if (rng.chance(hab === 'desert' ? 0.12 : hab === 'forest' ? 0.08 : 0.04)) rocks.push({ x: px + rng.next(), y: py + rng.next(), r: rng.range(0.05, 0.4) });
    if (hab === 'forest' && rng.chance(0.03)) logs.push({ x: px + rng.next(), y: py + rng.next(), len: rng.range(0.8, 3), angle: rng.range(0, Math.PI), r: rng.range(0.08, 0.25), decay: rng.next() });
  }
  for (const t of trees) {
    const R = Math.max(1, Math.ceil(t.r * 6));
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const px = Math.floor(t.x) + dx, py = Math.floor(t.y) + dy; if (px < 0 || py < 0 || px >= pn || py >= pn) continue;
      roots[py * pn + px] = Math.min(1, roots[py * pn + px] + 0.3 * Math.max(0, 1 - Math.hypot(dx, dy) / (R + 1)));
    }
  }

  const humanLevel = hasHuman ? (parkZone ? 0.5 : 0.35) + (house ? 0.3 : 0) : 0.05;
  return { seedText, seed, size, sizeM, res, n, climate, climateNote: CLIMATE_NOTE[climate], height, ground, pn, habitat, soil, bedrockCm, waterTableCm, roots, trees, rocks, logs, river, pond, road, house, humanLevel };
}

export function distToPolyline(x: number, y: number, pts: [number, number][]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const dx = bx - ax, dy = by - ay; const L = dx * dx + dy * dy;
    const t = L > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
    const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
    if (d < best) best = d;
  }
  return best;
}

/** 地面の高さ（cm）を双線形補間で返す。x,y は m */
export function heightAt(w: World, x: number, y: number): number {
  const fx = Math.max(0, Math.min(w.n - 1.001, x * w.res - 0.5)), fy = Math.max(0, Math.min(w.n - 1.001, y * w.res - 0.5));
  const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
  const h = w.height, n = w.n;
  return h[j * n + i] * (1 - u) * (1 - v) + h[j * n + i + 1] * u * (1 - v) + h[(j + 1) * n + i] * (1 - u) * v + h[(j + 1) * n + i + 1] * u * v;
}
export function groundAt(w: World, x: number, y: number): G {
  const i = Math.max(0, Math.min(w.n - 1, Math.floor(x * w.res))), j = Math.max(0, Math.min(w.n - 1, Math.floor(y * w.res)));
  return w.ground[j * w.n + i] as G;
}
export function patchIndex(w: World, x: number, y: number): number {
  const px = Math.max(0, Math.min(w.pn - 1, Math.floor(x))), py = Math.max(0, Math.min(w.pn - 1, Math.floor(y)));
  return py * w.pn + px;
}
/** その場所の傾き（cm/m）。崖の判定などに使う */
export function slopeAt(w: World, x: number, y: number): number {
  const d = 0.1;
  return Math.hypot(heightAt(w, x + d, y) - heightAt(w, x - d, y), heightAt(w, x, y + d) - heightAt(w, x, y - d)) / (2 * d);
}
