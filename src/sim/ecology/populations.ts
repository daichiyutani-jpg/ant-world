/**
 * アリ以外の生物の個体群と、植物・食料資源（1m区画ごと）。
 * 個体数は「卵・幼体・成体・休眠」の段階別に持ち、1日ごとに繁殖・成長・死亡・捕食・移動・越冬を計算する。
 * 密度・増え方の係数はゲーム上の設定（体重の大きい種ほど少ない、という一般的な傾向に合わせた）。
 * 環境収容力で上限を設け、異常な増加を防ぐ。
 */
import { ORGANISMS, ORG_BY_ID } from '../data/organisms';
import type { Organism, Habitat } from '../data/types';
import type { Ctx } from '../ctx';
import type { PatchDyn, Visitor } from '../state';
import type { World } from '../world/gen';
import { Rng } from '../rng';
import { monthMeanTemp } from '../world/climate';
import { calendar, MIN_PER_DAY } from '../time';

/** 体重の大きい脊椎動物は区画に住まず、時々訪れる「来訪者」として扱う */
export const isVisitor = (o: Organism) => (o.group === 'bird' || o.group === 'reptile' || o.group === 'amphibian') && o.massMg > 2500;

export function residentSpecies(w: World): Organism[] { return ORGANISMS.filter((o) => o.climates.includes(w.climate) && !isVisitor(o)); }
export function visitorSpecies(w: World): Organism[] { return ORGANISMS.filter((o) => o.climates.includes(w.climate) && isVisitor(o)); }

const PLANT_CAP: Record<Habitat, number> = { forest: 0.8, grassland: 1, riverside: 0.9, desert: 0.2, urban: 0.15, park: 0.7, farmland: 0.9, canopy: 0.8 };

/** 区画1m²あたりの基本密度（成体）。体重の -0.6 乗に比例（ゲーム上の設定） */
export function baseDensity(o: Organism, hab: Habitat): number {
  if (!o.habitats.includes(hab)) return 0;
  let d = 25 * Math.pow(Math.max(0.05, o.massMg), -0.6);
  if (o.shape === 'aphid') d = 30;
  if (o.shape === 'springtail') d = 120;
  if (o.group === 'termite') d = hab === 'forest' || hab === 'urban' ? 40 : 10;
  if (o.shape === 'antlion') d = hab === 'park' || hab === 'urban' ? 0.6 : 0.2;
  if (o.massMg > 1000) d *= 0.4;
  return d;
}
export function capacity(o: Organism, hab: Habitat, plant: number): number {
  const b = baseDensity(o, hab);
  const herb = o.diet === 'herbivore' || o.diet === 'sap' || o.diet === 'nectar';
  return b * 3 * (herb ? 0.3 + plant : 1);
}

export function initPatches(w: World, seedText: string): PatchDyn[] {
  const rng = new Rng(w.seed ^ 0xec0);
  const res = residentSpecies(w);
  const out: PatchDyn[] = [];
  for (let p = 0; p < w.pn * w.pn; p++) {
    const hab = w.habitat[p];
    const plant = PLANT_CAP[hab] * (0.6 + rng.next() * 0.4);
    const pop: PatchDyn['pop'] = {};
    for (const o of res) {
      const d = baseDensity(o, hab);
      if (d <= 0) continue;
      const a = rng.poisson(Math.min(300, d * (0.5 + rng.next())));
      if (a > 0 || rng.chance(Math.min(1, d))) pop[o.id] = { e: 0, j: Math.round(a * 0.8), a };
    }
    out.push({ plant, flowers: hab === 'park' || hab === 'grassland' ? rng.next() * 0.5 : rng.next() * 0.2, seeds: rng.range(0, 50) * plant, litter: hab === 'forest' ? 0.8 : 0.2, carrion: rng.chance(0.05) ? rng.range(5, 200) : 0, nectar: 0, honeydew: 0, water: 0, pop, explored: 0 });
  }
  void seedText;
  return out;
}

/** 1日ごとの生態系の更新 */
export function dailyEcology(ctx: Ctx) {
  const { s, w, rng } = ctx;
  const cal = calendar(ctx.now, s.startDoy);
  const mt = monthMeanTemp(w.climate, cal.month);
  const cs = s.climateState;
  const growing = mt > 8 && cs.weather !== 'snow';
  const drought = cs.events.some((e) => e.kind === 'drought' && e.endDay >= ctx.day);
  const autumn = cal.season === 'autumn';
  const flowerSeason = w.climate === 'tropical' ? 0.6 : w.climate === 'desert' ? (cal.month >= 2 && cal.month <= 4 ? 0.8 : 0.1) : cal.season === 'spring' ? 0.9 : cal.season === 'summer' ? 0.6 : autumn ? 0.3 : 0;
  const seedSeason = w.climate === 'tropical' ? 0.4 : (cal.month >= 7 && cal.month <= 10) ? 1 : 0.1;
  const pn = w.pn;
  for (let pi = 0; pi < s.patches.length; pi++) {
    const p = s.patches[pi]; const hab = w.habitat[pi];
    // 植物の成長・枯死（四季）
    const cap = PLANT_CAP[hab];
    if (growing && !drought) p.plant += (cap - p.plant) * 0.03;
    else p.plant -= p.plant * (drought ? 0.03 : 0.01);
    if (autumn && hab !== 'desert' && w.climate !== 'tropical') { p.litter = Math.min(1, p.litter + 0.01); }
    p.litter = Math.max(0, p.litter - 0.003);
    p.flowers = Math.max(0, Math.min(1, p.flowers * 0.8 + flowerSeason * p.plant * 0.2));
    p.nectar = Math.min(200, p.nectar * 0.5 + p.flowers * 15);
    p.seeds = Math.min(3000, p.seeds * 0.995 + seedSeason * p.plant * 25);
    p.carrion *= mt > 20 ? 0.75 : mt > 10 ? 0.85 : 0.95;
    p.water = Math.max(0, p.water * (w.climate === 'desert' ? 0.4 : 0.7) + cs.rainMm * 0.05 * (w.height[Math.floor((Math.floor(pi / pn) + 0.5) * w.res) * w.n + Math.floor(((pi % pn) + 0.5) * w.res)] < 0 ? 1.5 : 0.6));
    // 生物の個体群
    let hd = 0;
    const predDemand: { o: Organism; mg: number }[] = [];
    let preyMassTotal = 0;
    for (const [id, pop] of Object.entries(p.pop)) {
      const o = ORG_BY_ID[id]; if (!o) continue;
      const active = mt > (o.group === 'amphibian' || o.group === 'reptile' ? 12 : 9) || w.climate === 'tropical';
      const K = capacity(o, hab, p.plant) + 0.5;
      const total = pop.e + pop.j + pop.a + (pop.d ?? 0);
      if (!active) {
        // 越冬：決まった段階だけが休眠して残り、ほかは死ぬ
        const keep = o.overwinter;
        const d = (pop.d ?? 0) + (keep === 'egg' ? pop.e : 0) + (keep === 'larva' || keep === 'pupa' ? pop.j : 0) + (keep === 'adult' || keep === 'hibernate' ? pop.a : 0);
        const lost = total - d;
        if (lost > 0) p.carrion += lost * o.massMg * 0.3 * 0.1;
        pop.e = 0; pop.j = 0; pop.a = 0; pop.d = d * 0.995;
        continue;
      }
      if (pop.d) {
        // 春に休眠から覚める
        const wake = pop.d * 0.2;
        pop.d -= wake;
        if (o.overwinter === 'egg') pop.e += wake; else if (o.overwinter === 'larva' || o.overwinter === 'pupa') pop.j += wake; else pop.a += wake;
        if (pop.d < 0.01) delete pop.d;
      }
      const crowd = Math.max(0, total / K - 1);
      const resF = o.diet === 'herbivore' || o.diet === 'sap' ? 0.3 + p.plant : o.diet === 'nectar' ? 0.2 + p.flowers : 1;
      // 繁殖：成体の半分が雌、寿命のうちに clutch 個（季節・資源で増減）
      const live = o.life === 'live';
      const births = pop.a * 0.5 * (o.clutch / Math.max(5, o.lifespanDays)) * resF * Math.max(0, 1 - crowd) * (drought ? 0.5 : 1);
      const eggDays = Math.max(1, o.genDays * 0.12), juvDays = Math.max(2, o.genDays * 0.88);
      const e2j = pop.e / eggDays, j2a = pop.j / juvDays;
      const mA = pop.a / Math.max(3, o.lifespanDays) + pop.a * crowd * 0.05;
      const mJ = pop.j * (0.04 + crowd * 0.05), mE = pop.e * 0.03;
      if (live) pop.j += births; else pop.e += births;
      pop.e += -e2j - mE; pop.j += e2j - j2a - mJ; pop.a += j2a - mA;
      pop.e = Math.max(0, pop.e); pop.j = Math.max(0, pop.j); pop.a = Math.max(0, pop.a);
      p.carrion += (mA * o.massMg + mJ * o.massMg * 0.35) * 0.3; // 死骸の一部が残る
      // 異常増加の防止（上限）
      const cap5 = K * 5; const t2 = pop.e + pop.j + pop.a;
      if (t2 > cap5) { const r = cap5 / t2; pop.e *= r; pop.j *= r; pop.a *= r; }
      if (o.shape === 'aphid' || id === 'ceroplastes') hd += pop.a * 0.3;
      if (o.diet === 'predator' && o.eatsAnts < 1) predDemand.push({ o, mg: pop.a * o.massMg * 0.04 });
      else if (o.diet !== 'predator') preyMassTotal += (pop.a * o.massMg + pop.j * o.massMg * 0.35);
      // 移動（隣の区画へ）
      if (pop.a > 2 && rng.chance(0.3)) {
        const dx = rng.int(-1, 1), dy = rng.int(-1, 1); const qx = (pi % pn) + dx, qy = Math.floor(pi / pn) + dy;
        if (qx >= 0 && qy >= 0 && qx < pn && qy < pn) {
          const q = s.patches[qy * pn + qx]; const mv = pop.a * (o.canFly ? 0.1 : 0.03);
          if (baseDensity(o, w.habitat[qy * pn + qx]) > 0) { pop.a -= mv; (q.pop[id] ??= { e: 0, j: 0, a: 0 }).a += mv; }
        }
      }
      if (pop.e + pop.j + pop.a + (pop.d ?? 0) < 0.001) delete p.pop[id];
    }
    p.honeydew = Math.min(500, p.honeydew * 0.6 + hd);
    // 生物どうしの捕食（食物連鎖）：捕食者の必要量を獲物の生体量から按分して減らす
    const demand = predDemand.reduce((a, b) => a + b.mg, 0);
    if (demand > 0 && preyMassTotal > 0) {
      const frac = Math.min(0.3, demand / preyMassTotal);
      for (const [id, pop] of Object.entries(p.pop)) { const o = ORG_BY_ID[id]; if (o && o.diet !== 'predator') { pop.a *= 1 - frac; pop.j *= 1 - frac; } }
    }
  }
  // 木のアブラムシ（アリが世話をしている木では天敵から守られて増える）
  const tended = new Set(s.colonies.filter((c) => c.alive).flatMap((c) => c.aphidTrees));
  for (const t of s.trees) {
    if (!t.alive) continue;
    if (growing) t.aphids = Math.min(800, t.aphids + (t.aphids * (tended.has(t.id) ? 0.12 : 0.04) + 0.5) * (drought ? 0.5 : 1) - t.aphids * (tended.has(t.id) ? 0.02 : 0.08));
    else t.aphids *= 0.9;
    t.growth = Math.min(1, t.growth + (growing ? 0.0005 : 0));
  }
  dailyVisitors(ctx);
  applyDisasterEffects(ctx);
}

/** 鳥・大型の両生類や爬虫類の来訪 */
function dailyVisitors(ctx: Ctx) {
  const { s, w, rng } = ctx;
  const cal = calendar(ctx.now, s.startDoy);
  const mt = monthMeanTemp(w.climate, cal.month);
  s.visitors = s.visitors.filter((v) => v.until > ctx.now);
  for (const o of visitorSpecies(w)) {
    if (o.overwinter === 'migrate' && mt < 12) continue;
    if ((o.overwinter === 'hibernate') && mt < 10) continue;
    const habOk = w.habitat.some((h) => o.habitats.includes(h));
    if (!habOk) continue;
    const p = o.group === 'bird' ? 0.25 : 0.12;
    if (rng.chance(p)) {
      const hours = rng.range(0.5, 4);
      const startH = o.activity === 'nocturnal' ? rng.range(19, 27) : rng.range(6, 17);
      const at = Math.floor(ctx.now / MIN_PER_DAY) * MIN_PER_DAY + startH * 60;
      s.visitors.push({ id: ctx.newId(), sp: o.id, x: rng.range(0, w.sizeM), y: rng.range(0, w.sizeM), until: at + hours * 60, stage: o.stages[o.stages.length - 1] });
      if (s.visitors.length > 40) s.visitors.shift();
    }
  }
}

/** 災害・人間活動の影響（区画の生物と植物） */
function applyDisasterEffects(ctx: Ctx) {
  const { s, w } = ctx;
  for (const e of s.climateState.events) {
    if (e.startDay !== ctx.day) continue;
    if (e.x === undefined || e.y === undefined || !e.r) continue;
    for (let pi = 0; pi < s.patches.length; pi++) {
      const px = (pi % w.pn) + 0.5, py = Math.floor(pi / w.pn) + 0.5;
      if (Math.hypot(px - e.x, py - e.y) > e.r) continue;
      const p = s.patches[pi];
      if (e.kind === 'mowing') { p.plant *= 0.2; p.flowers = 0; for (const pop of Object.values(p.pop)) { pop.a *= 0.7; pop.j *= 0.6; } }
      if (e.kind === 'pesticide') { for (const pop of Object.values(p.pop)) { pop.a *= 0.2; pop.j *= 0.2; pop.e *= 0.5; } p.carrion += 50; }
      if (e.kind === 'construction') { p.plant = 0; p.litter = 0; for (const k of Object.keys(p.pop)) delete p.pop[k]; }
    }
  }
}

/** 時間ごとの来訪者の移動（表示用・決定論的） */
export function moveVisitors(vs: Visitor[], ctx: Ctx) {
  for (const v of vs) { v.x = Math.max(0, Math.min(ctx.w.sizeM, v.x + ctx.rng.range(-1.5, 1.5))); v.y = Math.max(0, Math.min(ctx.w.sizeM, v.y + ctx.rng.range(-1.5, 1.5))); }
}

export function totalOrganisms(s: { patches: PatchDyn[] }): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of s.patches) for (const [id, pop] of Object.entries(p.pop)) out[id] = (out[id] ?? 0) + pop.e + pop.j + pop.a + (pop.d ?? 0);
  return out;
}
