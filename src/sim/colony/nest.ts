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

/**
 * 必要な容積に足りなければ部屋の計画を追加する（自動の巣の設計図）。instant=true なら掘り終えた状態で作る。
 * 地中の巣は、縦に伸びる通路（立坑）と、そこから横に張り出す平たい部屋でできていて、
 * 浅い部屋ほど大きく、深いほど小さい（巣の石膏型の研究で知られる一般的な形。数値はゲーム上の設定）。
 * 掘り終えた部屋は、混んでくると少しずつ横へ広げる。
 */
export function expandPlan(n: Nest, sp: AntSpecies, pop: number, w: World, rng: Rng, instant = false, workers = pop): number {
  if (n.type === 'bivouac') return 0;
  const need = pop * volPerAnt(sp) * 1.25;
  const planned = n.chambers.reduce((s, c) => s + (c.collapsed ? 0 : chamberVolumeCm3(c)), 0);
  const essential = essentialKinds(n, sp, workers);
  if (planned >= need && !essential.length) return 0;
  // 掘りかけの予定がまだ多い間は、次の予定を足さない（一度に少しずつ広げる）
  if (!instant && n.chambers.filter((c) => c.dug < 1 && !c.collapsed).length >= 3) return 0;
  const sign = isArboreal(n.type) || n.type === 'rotten-wood' ? 1 : -1;
  const L = (sp.lengthMm.worker[1]) / 10;
  const bed = w.bedrockCm[patchIndex(w, n.x, n.y)];
  const maxDepth = isUnderground(n.type) ? Math.max(8, Math.min(bed - 5, sp.colony.max > 100000 ? 400 : sp.colony.max > 5000 ? 200 : 80)) : 400;
  const rMax = (k: ChamberKind) => k === 'fungus' ? 18 : 3.6 * Math.max(0.6, L);
  let added = 0;
  // 1) 掘り終えた部屋を横に広げる（実際の巣も、部屋は少しずつ大きくなる）
  if (!instant && planned < need && rng.chance(0.4)) {
    const cand = n.chambers.filter((c) => c.dug >= 1 && !c.collapsed && c.kind !== 'entrance' && c.r < rMax(c.kind));
    if (cand.length) {
      const c = rng.pick(cand);
      const v0 = chamberVolumeCm3(c);
      c.r = Math.min(rMax(c.kind), c.r * 1.15);
      const v1 = chamberVolumeCm3(c);
      c.dug = v0 / v1; c.planned = true; added += v1 - v0;
      if (planned + added >= need) return added;
    }
  }
  const kinds = planned >= need ? essential : [...essential, ...nextKinds(n, sp)];
  let forced = essential.length;
  const live = () => n.chambers.filter((c) => !c.collapsed);
  for (const kind of kinds) {
    if (planned + added >= need && forced <= 0) break;
    forced--;
    const all = live();
    const inner = all.filter((c) => c.kind !== 'entrance');
    if (kind === 'entrance') {
      // 新しい出入口：浅い部屋から地表へ通路を掘り上げる
      const top = inner.length ? inner.reduce((p, c) => (Math.abs(c.z) < Math.abs(p.z) ? c : p)) : all[0];
      const c = addChamber(n, 'entrance', top.x + rng.range(-0.12, 0.12), n.y + rng.range(-0.1, 0.1), 0, Math.max(0.3, L * 0.5), instant ? 1 : 0, top.id);
      added += chamberVolumeCm3(c);
      continue;
    }
    const deepest = (inner.length ? inner : all).reduce((p, c) => (sign < 0 ? (c.z < p.z ? c : p) : (c.z > p.z ? c : p)));
    const depthOf = (c: Chamber) => Math.abs(c.z);
    const queenRoom = inner.find((c) => c.kind === 'queen');
    const shallowest = inner.length ? inner.reduce((p, c) => (depthOf(c) < depthOf(p) ? c : p)) : all[0];
    // 部屋の種類ごとの置き場所（実際の巣の一般的な傾向。ゲーム上の目安）：
    // 卵・小さな幼虫は女王のそば／蛹は乾いて暖かい浅めの部屋／食料・種子は出入口に近い浅い部屋／
    // ごみ（廃棄物）は生活の場から離れた横の奥／それ以外は縦の通路を深くしながら作る
    const near: Partial<Record<ChamberKind, Chamber | undefined>> = { egg: queenRoom, larva: queenRoom, pupa: shallowest, food: shallowest, seed: shallowest, infirmary: undefined, waste: undefined };
    const sideOnly = kind in near && inner.length > 0;
    const down = !sideOnly && (!inner.length || inner.length < 2 || rng.chance(0.45) || kind === 'queen' || kind === 'fungus');
    let parent: Chamber, z: number, x: number, y: number;
    if (sideOnly) {
      parent = near[kind] ?? rng.pick(inner);
      const far = kind === 'waste' || kind === 'infirmary' ? rng.range(2.6, 3.6) : rng.range(1.3, 2.0);
      const side = rng.chance(0.5) ? 1 : -1;
      z = parent.z + sign * (kind === 'waste' ? rng.range(1, 4) : rng.range(-0.5, 1.2)) * Math.max(0.6, L);
      if (sign < 0) z = Math.min(z, -2);
      x = parent.x + side * ((parent.r + 2.5 * Math.max(0.6, L)) / 100) * far;
      y = parent.y + rng.range(-0.01, 0.01);
    } else if (down && depthOf(deepest) < maxDepth - 2) {
      // 立坑を深くする：一番深い部屋の真下近くに次の段を作る
      parent = deepest;
      const step = isUnderground(n.type) ? rng.range(4, 10) * Math.max(0.8, L) : rng.range(1, 6);
      z = parent.z + sign * step;
      x = parent.x + rng.range(-0.015, 0.015); y = parent.y + rng.range(-0.01, 0.01);
    } else {
      // 横穴：今ある部屋から、ほぼ水平に部屋を張り出す
      parent = rng.pick(inner.length ? inner : all);
      z = parent.z + sign * rng.range(0, 1.5) * Math.max(0.6, L);
      const side = rng.chance(0.5) ? 1 : -1;
      x = parent.x + side * ((parent.r + 2.5 * Math.max(0.6, L)) / 100) * rng.range(1.3, 2.2);
      y = parent.y + rng.range(-0.01, 0.01);
    }
    if (n.type === 'leaf-weave') { x = parent.x + rng.range(-0.5, 0.5); y = parent.y + rng.range(-0.5, 0.5); }
    if (sign < 0) z = Math.max(-maxDepth, z); else z = Math.min(maxDepth, z);
    if (kind === 'queen' || kind === 'fungus') z = sign < 0 ? Math.min(z, -Math.min(maxDepth * 0.7, 30)) : z;
    const depthF = isUnderground(n.type) ? Math.max(0.5, 1 - Math.abs(z) / maxDepth * 0.6) : 1;
    const r = kind === 'fungus' ? rng.range(6, 15) : rng.range(1.4, 2.6) * Math.max(0.6, L) * depthF;
    const c = addChamber(n, kind, x, y, z, r, instant ? 1 : 0, parent.id);
    added += chamberVolumeCm3(c);
  }
  return added;
}

/**
 * コロニーの大きさに応じて、なければ作る部屋（容積が足りていても作る）。
 * 創設室1つから始まり、働きアリが増えるにつれて食料・幼虫・蛹・卵・ごみ・休息・負傷個体の部屋に分かれていく
 * （部屋の使い分けは資料で知られる一般的な傾向。何匹で作るかはゲーム上の目安）。
 */
function essentialKinds(n: Nest, sp: AntSpecies, workers: number): ChamberKind[] {
  if (n.type === 'nomadic' || n.type === 'leaf-weave') return [];
  const has = (k: ChamberKind) => n.chambers.some((c) => c.kind === k && !c.collapsed);
  const seeds = sp.dietMix.seeds > 0.15;
  const out: ChamberKind[] = [];
  if (sp.nests.includes('fungus') && workers >= 5 && !has('fungus')) out.push('fungus');
  if (workers >= 3 && !has(seeds ? 'seed' : 'food')) out.push(seeds ? 'seed' : 'food');
  if (workers >= 8 && !has('larva')) out.push('larva');
  if (workers >= 15 && !has('pupa')) out.push('pupa');
  if (workers >= 25 && !has('egg')) out.push('egg');
  if (workers >= 40 && !has('waste')) out.push('waste');
  if (workers >= 40 && seeds && !has('food')) out.push('food');
  if (workers >= 60 && !has('rest')) out.push('rest');
  if (workers >= 120 && !has('infirmary')) out.push('infirmary');
  return out;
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

/**
 * 掘削：働きアリの掘る量（cm³）を配る。実際の巣と同じく、つながっている所から順に掘り進む：
 * まず掘り終えた部屋から通路を伸ばし、通路が届いた部屋を少しずつ広げる。
 * tunnelRcm は通路の半径（cm、体の大きさから）。戻り値は掘った土の量。
 */
export function digStep(n: Nest, w: World, cm3: number, tunnelRcm = 0.15): { dug: number; finished: Chamber[]; blocked: boolean } {
  const soil = w.soil[patchIndex(w, n.x, n.y)];
  const hard = isUnderground(n.type) ? SOIL_HARD[soil] : n.type === 'rotten-wood' ? 1.5 : n.type === 'live-wood' ? 4 : 0.5;
  if (hard > 50) return { dug: 0, finished: [], blocked: true };
  const roots = w.roots[patchIndex(w, n.x, n.y)];
  let budget = cm3 / (hard * (1 + roots * 0.6));
  const finished: Chamber[] = [];
  let dug = 0;
  const bed = w.bedrockCm[patchIndex(w, n.x, n.y)];
  const byId = new Map(n.chambers.map((c) => [c.id, c]));
  const open = (c: Chamber | undefined) => !!c && c.dug >= 1 && !c.collapsed;
  const tunnelTo = new Map<number, Tunnel>();
  for (const t of n.tunnels) tunnelTo.set(t.b, t);
  const tunnelVol = (t: Tunnel) => {
    const a = byId.get(t.a), b = byId.get(t.b); if (!a || !b) return 0;
    const len = Math.hypot((a.x - b.x) * 100, (a.y - b.y) * 100, a.z - b.z); // cm
    return Math.max(0.05, len * Math.PI * tunnelRcm * tunnelRcm);
  };
  // 1) 通路：掘り終えた部屋から伸びる通路だけ掘り進める（同時に掘る通路は2本まで）
  let fronts = 0;
  for (const t of n.tunnels) {
    if (budget <= 0 || fronts >= 2) break;
    if (t.dug >= 1) continue;
    const from = byId.get(t.a);
    if (!open(from)) continue;
    fronts++;
    const v = tunnelVol(t);
    const use = Math.min(v * (1 - t.dug), budget * 0.6);
    t.dug = Math.min(1, t.dug + use / v);
    budget -= use; dug += use;
    if (t.dug >= 1) t.planned = false;
  }
  // 2) 部屋：通路が届いた部屋を広げる
  for (const c of n.chambers) {
    if (budget <= 0) break;
    if (c.dug >= 1) continue;
    const t = tunnelTo.get(c.id);
    if (t && t.dug < 1) continue; // まだ通路が届いていない
    if (c.collapsed) { c.collapsed = false; c.dug = 0; c.planned = true; } // 崩れた部屋は掘り直す
    if (isUnderground(n.type) && -c.z > bed) { c.z = -(bed - 3); } // 岩盤より下は掘れない
    const v = chamberVolumeCm3(c);
    const use = Math.min(v * (1 - c.dug), budget);
    c.dug = Math.min(1, c.dug + use / Math.max(0.001, v));
    budget -= use; dug += use;
    if (c.dug >= 1) { c.dug = 1; c.planned = false; finished.push(c); }
  }
  return { dug: dug * hard * (1 + roots * 0.6), finished, blocked: false };
}

/** 巣から掘り出した土の量（cm³）。出入口のまわりの土の山（排土）の大きさに使う */
export function excavatedVolume(n: Nest, tunnelRcm = 0.15): number {
  const byId = new Map(n.chambers.map((c) => [c.id, c]));
  let v = 0;
  for (const c of n.chambers) if (c.kind !== 'entrance') v += chamberVolumeCm3(c) * Math.min(1, c.dug);
  for (const t of n.tunnels) { const a = byId.get(t.a), b = byId.get(t.b); if (a && b) v += Math.hypot((a.x - b.x) * 100, (a.y - b.y) * 100, a.z - b.z) * Math.PI * tunnelRcm ** 2 * Math.min(1, t.dug); }
  return v;
}

/** 掘り終えた部屋で一番よい場所の深さ（育児に適した温度を選ぶ） */
export function dugChambers(n: Nest): Chamber[] { return n.chambers.filter((c) => c.dug >= 1 && !c.collapsed); }
export function chamberDepths(n: Nest): number[] { return dugChambers(n).map((c) => c.z); }
export function hasDug(n: Nest, k: ChamberKind): boolean { return n.chambers.some((c) => c.kind === k && c.dug >= 1 && !c.collapsed); }
export function entranceCount(n: Nest): number { return n.chambers.filter((c) => c.kind === 'entrance' && c.dug >= 1 && !c.collapsed).length; }
