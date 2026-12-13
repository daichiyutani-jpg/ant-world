/**
 * 巣。部屋（chamber）とトンネル（tunnel）のグラフ。z は地中なら負（cm、深さ）、樹上・木材内なら正（地上からの高さ）。
 * 種ごとに巣の作り方が違う（地中・塚・朽ち木・生木の枝・葉を綴る・ビバーク・菌園・建物・放浪）。
 * 1匹あたりの必要容積・掘る速さは資料の目安からのゲーム上の設定。
 */
import type { AntSpecies, NestType } from '../data/types';
import type { Chamber, ChamberKind, Nest, Tunnel } from '../state';
import type { World } from '../world/gen';
import { patchIndex, SOIL_HARD, groundAt, G } from '../world/gen';
import type { Rng } from '../rng';
import { nid } from '../ctx';

export const isUnderground = (t: NestType) => t === 'soil' || t === 'mound' || t === 'under-stone' || t === 'fungus' || t === 'nomadic';
export const isArboreal = (t: NestType) => t === 'live-wood' || t === 'leaf-weave' || t === 'carton';

/** その種がこの場所に作る巣の型を選ぶ */
export function chooseNestType(sp: AntSpecies, w: World, x: number, y: number, rng: Rng): NestType {
  const g = groundAt(w, x, y);
  const nearTree = w.trees.find((t) => Math.hypot(t.x - x, t.y - y) < 1.2 && t.kind !== 'cactus' && t.kind !== 'shrub');
  const nearLog = w.logs.find((l) => Math.hypot(l.x - x, l.y - y) < 1.2);
  const nearRock = w.rocks.find((r) => Math.hypot(r.x - x, r.y - y) < 0.6);
  const opts = sp.nests.filter((t) => {
    if (t === 'leaf-weave' || t === 'live-wood' || t === 'carton') return !!nearTree;
    if (t === 'rotten-wood') return !!nearLog || !!nearTree;
    if (t === 'under-stone') return !!nearRock;
    if (t === 'building') return g === G.Building || !!w.house;
    return true;
  });
  return opts.length ? rng.pick(opts) : sp.nests[0];
}

/** 部屋は平たい楕円体とみなす（高さは半径の半分） */
export function chamberVolumeCm3(c: Chamber): number { return (4 / 3) * Math.PI * c.r ** 3 * 0.5; }
export function nestVolume(n: Nest): number { return n.chambers.reduce((s, c) => s + chamberVolumeCm3(c) * c.dug, 0); }
/** 1匹が必要とする巣の容積（cm³）。体長の3乗に比例（ゲーム上の設定） */
export function volPerAnt(sp: AntSpecies): number { const L = (sp.lengthMm.worker[0] + sp.lengthMm.worker[1]) / 2; return 0.0015 * L ** 3; }


function addChamber(n: Nest, kind: ChamberKind, x: number, y: number, z: number, r: number, dug: number, parent: number | null): Chamber {
  const c: Chamber = { id: nid(), kind, x, y, z, r, dug, planned: dug < 1, flooded: 0, collapsed: false };
  n.chambers.push(c);
  if (parent !== null) n.tunnels.push({ a: parent, b: c.id, dug, planned: dug < 1 } as Tunnel);
  return c;
}

/** 新しい巣（創設時は小さな部屋1つ＝女王の創設室） */
export function createNest(id: number, sp: AntSpecies, type: NestType, x: number, y: number, w: World, rng: Rng, founded: 'founding' | 'established', pop = 1, treeId?: number): Nest {
  const n: Nest = { id, type, x, y, treeId, chambers: [], tunnels: [], co2: 0, tempC: 20, humidity: 60, flood: 0, abandoned: false };
  const L = (sp.lengthMm.queen[1] || sp.lengthMm.worker[1]) / 10; // cm
  const ent = addChamber(n, 'entrance', x, y, 0, Math.max(0.3, L * 0.4), 1, null);
  const sign = isArboreal(type) || type === 'rotten-wood' || type === 'bivouac' ? 1 : -1;
  const baseZ = type === 'leaf-weave' || type === 'live-wood' ? 150 + rng.range(0, 300) : type === 'rotten-wood' ? 5 : type === 'bivouac' ? 5 : 0;
  if (type === 'bivouac') { addChamber(n, 'queen', x, y, baseZ, Math.max(5, Math.cbrt(pop) * 0.6), 1, ent.id); return n; }
  const found = addChamber(n, 'queen', x + rng.range(-0.03, 0.03), y + rng.range(-0.03, 0.03), baseZ + sign * (isUnderground(type) ? 3 + L * 3 : 2), Math.max(0.6, L * 1.2), 1, ent.id);
  if (founded === 'established') expandPlan(n, sp, Math.max(pop, 10), w, rng, true);
  void found;
  return n;
}

/** 必要な容積に足りなければ部屋の計画を追加する（自動の巣の設計図）。instant=true なら掘り終えた状態で作る */
export function expandPlan(n: Nest, sp: AntSpecies, pop: number, w: World, rng: Rng, instant = false): number {
  if (n.type === 'bivouac') return 0;
  const need = pop * volPerAnt(sp) * 1.25;
  const planned = n.chambers.reduce((s, c) => s + chamberVolumeCm3(c), 0);
  if (planned >= need) return 0;
  const sign = isArboreal(n.type) || n.type === 'rotten-wood' ? 1 : -1;
  const L = (sp.lengthMm.worker[1]) / 10;
  const bed = w.bedrockCm[patchIndex(w, n.x, n.y)];
  const maxDepth = isUnderground(n.type) ? Math.min(bed - 5, sp.colony.max > 100000 ? 400 : sp.colony.max > 5000 ? 200 : 80) : 400;
  const kinds = nextKinds(n, sp);
  let added = 0;
  for (const kind of kinds) {
    if (planned + added >= need) break;
    const parent = n.chambers[Math.floor(rng.next() * n.chambers.length)];
    const depthStep = (isUnderground(n.type) ? rng.range(3, 12) * Math.max(1, L) : rng.range(1, 6));
    let z = parent.z + sign * depthStep;
    if (sign < 0) z = Math.max(-maxDepth, z); else z = Math.min(maxDepth, z);
    if (kind === 'entrance') z = 0;
    if (kind === 'queen' || kind === 'fungus') z = sign < 0 ? Math.min(z, -Math.min(maxDepth * 0.7, 30)) : z;
    if (kind === 'waste') z = sign < 0 ? Math.max(z, -maxDepth) : z;
    const spread = n.type === 'leaf-weave' ? 0.5 : 0.12;
    const r = kind === 'fungus' ? rng.range(6, 15) : kind === 'entrance' ? Math.max(0.3, L * 0.5) : rng.range(1.2, 3) * Math.max(0.6, L);
    const ex = kind === 'entrance' ? n.x + rng.range(-0.25, 0.25) : parent.x + rng.range(-spread, spread);
    const ey = kind === 'entrance' ? n.y + rng.range(-0.25, 0.25) : parent.y + rng.range(-spread, spread);
    const c = addChamber(n, kind, ex, ey, z, r, instant ? 1 : 0, kind === 'entrance' ? n.chambers[0].id : parent.id);
    added += chamberVolumeCm3(c);
  }
  return added;
}

/** 次に作る部屋の種類（足りない物から） */
function nextKinds(n: Nest, sp: AntSpecies): ChamberKind[] {
  const has = (k: ChamberKind) => n.chambers.filter((c) => c.kind === k).length;
  const out: ChamberKind[] = [];
  const total = n.chambers.length;
  if (!has('egg')) out.push('egg');
  if (!has('larva')) out.push('larva');
  if (!has('pupa')) out.push('pupa');
  if (!has('food')) out.push('food');
  if (sp.nests.includes('fungus') && has('fungus') < 1 + total / 6) out.push('fungus');
  if ((sp.dietMix.seeds > 0.15) && !has('seed')) out.push('seed');
  if (!has('rest')) out.push('rest');
  if (!has('waste') && total > 4) out.push('waste');
  if (!has('infirmary') && total > 6) out.push('infirmary');
  if (has('entrance') < 1 + Math.floor(total / 10)) out.push('entrance');
  for (let i = 0; i < 4; i++) out.push((['larva', 'pupa', 'general', 'food', 'rest', 'egg'] as ChamberKind[])[(total + i) % 6]);
  return out;
}

/** プレイヤーの設計図：指定した種類の部屋を予定に加える（自由掘削） */
export function planChamber(n: Nest, kind: ChamberKind, sp: AntSpecies, rng: Rng, depthCm?: number): Chamber {
  const sign = isArboreal(n.type) || n.type === 'rotten-wood' ? 1 : -1;
  const L = sp.lengthMm.worker[1] / 10;
  const parent = n.chambers[n.chambers.length - 1];
  const z = kind === 'entrance' ? 0 : depthCm !== undefined ? sign * Math.abs(depthCm) : parent.z + sign * rng.range(3, 10);
  const r = kind === 'fungus' ? 8 : kind === 'entrance' ? Math.max(0.3, L * 0.5) : 2 * Math.max(0.6, L);
  return addChamber(n, kind, parent.x + rng.range(-0.1, 0.1), parent.y + rng.range(-0.1, 0.1), z, r, 0, kind === 'entrance' ? n.chambers[0].id : parent.id);
}

/** 掘削：働きアリの掘る量（cm³）を予定の部屋・トンネルに配る。戻り値は掘った量 */
export function digStep(n: Nest, w: World, cm3: number): { dug: number; finished: Chamber[]; blocked: boolean } {
  const soil = w.soil[patchIndex(w, n.x, n.y)];
  const hard = isUnderground(n.type) ? SOIL_HARD[soil] : n.type === 'rotten-wood' ? 1.5 : n.type === 'live-wood' ? 4 : 0.5;
  if (hard > 50) return { dug: 0, finished: [], blocked: true };
  const roots = w.roots[patchIndex(w, n.x, n.y)];
  let budget = cm3 / (hard * (1 + roots * 0.6));
  const finished: Chamber[] = [];
  let dug = 0;
  const bed = w.bedrockCm[patchIndex(w, n.x, n.y)];
  for (const c of n.chambers) {
    if (budget <= 0) break;
    if (c.dug >= 1 || c.collapsed) continue;
    if (isUnderground(n.type) && -c.z > bed) { c.z = -(bed - 3); } // 岩盤より下は掘れない
    const v = chamberVolumeCm3(c);
    const need = v * (1 - c.dug);
    const use = Math.min(need, budget);
    c.dug = Math.min(1, c.dug + use / Math.max(0.001, v));
    budget -= use; dug += use;
    if (c.dug >= 1) { c.planned = false; finished.push(c); }
  }
  for (const t of n.tunnels) if (t.dug < 1) { t.dug = Math.min(1, t.dug + 0.1); if (t.dug >= 1) t.planned = false; }
  return { dug: dug * hard * (1 + roots * 0.6), finished, blocked: false };
}

/** 掘り終えた部屋で一番よい場所の深さ（育児に適した温度を選ぶ） */
export function dugChambers(n: Nest): Chamber[] { return n.chambers.filter((c) => c.dug >= 1 && !c.collapsed); }
export function chamberDepths(n: Nest): number[] { return dugChambers(n).map((c) => c.z); }
export function hasDug(n: Nest, k: ChamberKind): boolean { return n.chambers.some((c) => c.kind === k && c.dug >= 1 && !c.collapsed); }
export function entranceCount(n: Nest): number { return n.chambers.filter((c) => c.kind === 'entrance' && c.dug >= 1 && !c.collapsed).length; }
