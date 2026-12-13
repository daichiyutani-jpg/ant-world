/**
 * コロニーの時間経過（生態層）。1時間ごとに、採餌・栄養・産卵・発育・病気・巣・事故を計算し、
 * 1日ごとに個体ごとの加齢・死亡・役割・空腹・記録を更新する。
 * どの速度・スキップでも同じ刻みで計算するので、寿命・繁殖・食料収支がずれない。
 */
import { ANT_BY_ID } from '../data/ants';
import { ORG_BY_ID } from '../data/organisms';
import type { AntSpecies } from '../data/types';
import type { Ctx } from '../ctx';
import { nid } from '../ctx';
import type { AntRecord, BroodCohort, Colony, Role, Caste, Nest } from '../state';
import { emptyStats, EXP_I } from '../state';
import { MIN_PER_DAY } from '../time';
import { soilTemp } from '../world/climate';
import { daughter, son, clone, isDiploidMale, T, traitMul, trait, type Genome } from './genetics';
import { makeAnt, chooseRole, ageDays, addLog, abilities, legsLost } from './ant';
import { addFood, processFood, spoilStep, contamination, storeTotal, storeFill, storeCap, seedFill } from './food';
import { digStep, expandPlan, hasDug, entranceCount, nestVolume, volPerAnt, dugChambers, isUnderground } from './nest';
import { patchIndex } from '../world/gen';
import { statisticalHunt, pickPrey } from '../hunt/hunt';

export function speciesOf(c: Colony): AntSpecies { return ANT_BY_ID[c.sp]; }
export function mainNest(c: Colony): Nest | undefined { return c.nests.find((n) => !n.abandoned) ?? c.nests[0]; }

export interface Counts { worker: number; major: number; queen: number; gyne: number; male: number; gamergate: number; adults: number; eggs: number; larvae: number; pupae: number; brood: number }
export function counts(c: Colony): Counts {
  const k: Counts = { worker: 0, major: 0, queen: 0, gyne: 0, male: 0, gamergate: 0, adults: 0, eggs: 0, larvae: 0, pupae: 0, brood: 0 };
  if (c.detail === 'agg') { k.worker = c.agg.worker; k.major = c.agg.major; k.male = c.agg.male; k.gyne = c.agg.gyne; }
  for (const a of c.ants) k[a.caste]++;
  k.adults = k.worker + k.major + k.queen + k.gyne + k.male + k.gamergate;
  for (const b of c.brood) { if (b.stage === 'egg') k.eggs += b.count; else if (b.stage === 'larva') k.larvae += b.count; else k.pupae += b.count; }
  k.brood = k.eggs + k.larvae + k.pupae;
  return k;
}
export function workersOf(c: Colony): AntRecord[] { return c.ants.filter((a) => a.caste === 'worker' || a.caste === 'major'); }
export function reproductives(c: Colony): AntRecord[] { return c.ants.filter((a) => a.caste === 'queen' || a.caste === 'gamergate'); }

/** 活動のしやすさ 0..1（気温・昼夜・天気・季節） */
export function activityLevel(sp: AntSpecies, ctx: Ctx): number {
  const e = ctx.env; const t = e.tempC;
  if (t < sp.tempC.min || t > sp.tempC.max) return 0;
  const tf = t < sp.tempC.opt ? (t - sp.tempC.min) / Math.max(1, sp.tempC.opt - sp.tempC.min) : 1 - (t - sp.tempC.opt) / Math.max(1, sp.tempC.max - sp.tempC.opt) * 0.7;
  let df = 1;
  if (sp.activity === 'diurnal') df = e.light > 0.05 ? 1 : 0.05;
  else if (sp.activity === 'nocturnal') df = e.light < 0.05 ? 1 : 0.15;
  else if (sp.activity === 'crepuscular') df = Math.abs(e.sunAngle) < 0.35 ? 1 : e.light > 0.6 ? 0.3 : 0.5;
  const w = ctx.s.climateState.weather;
  const wf = w === 'storm' ? 0 : w === 'heavy' ? 0.05 : w === 'rain' ? 0.25 : w === 'snow' ? 0 : w === 'dust' ? 0.1 : 1;
  return Math.max(0, Math.min(1, tf)) * df * wf;
}

/** 巣の温度（育児に最も適した部屋の温度。アリは幼虫・蛹を適温の部屋へ運ぶ） */
export function nestTemp(c: Colony, ctx: Ctx): number {
  const n = mainNest(c); const sp = speciesOf(c);
  if (!n) return ctx.env.tempC;
  if (!isUnderground(n.type)) {
    // 樹上・木材内は外気に近い。塚（アカヤマアリ）は日光で温める
    return ctx.env.tempC * 0.85 + sp.tempC.opt * 0.15;
  }
  let best = ctx.env.tempC, bd = Infinity;
  const depths = [0, ...dugChambers(n).map((ch) => -ch.z)];
  for (const d of depths) {
    let t = soilTemp(ctx.w.climate, ctx.env.tempC, ctx.now, ctx.s.startDoy, Math.max(0, d));
    if (n.type === 'mound') t += ctx.env.light * 4; // 塚は日光で温まる
    const diff = Math.abs(t - sp.tempC.opt);
    if (diff < bd) { bd = diff; best = t; }
  }
  return best;
}

/**
 * 巣の中（子・休んでいる個体）の温度の目安。種のデータの tempC は「外で活動できる温度」なので、
 * 砂漠のアリ（活動の下限40℃など）でも巣の中はもっと低い温度で暮らせる（ゲーム上の設定）。
 */
/** 子の育つ速さの倍率（設定。資料どおりは1） */
export function growthOf(ctx: Ctx): number { const g = ctx.s.settings.growth; return g && g > 0 ? g : 4; }

/** 通路の半径（cm）。働きアリの体長の約3割（ゲーム上の設定） */
export function tunnelRadiusCm(sp: AntSpecies): number { return Math.max(0.05, sp.lengthMm.worker[1] / 10 * 0.3); }

export function nestMinT(sp: AntSpecies): number { return Math.min(sp.tempC.min, 18); }
export function nestMaxT(sp: AntSpecies): number { return Math.min(sp.tempC.max, 40); }

/** 発育の速さの温度補正（その種の最適温度で1。発育の下限温度以下で0） */
function devTempF(sp: AntSpecies, t: number): number {
  const lo = Math.min(20, Math.max(10, nestMinT(sp) - 4));
  const hi = Math.min(32, Math.max(24, sp.tempC.opt));
  if (t <= lo) return 0;
  if (t > nestMaxT(sp)) return Math.max(0, 1.3 - (t - nestMaxT(sp)) * 0.2);
  return Math.min(1.3, (t - lo) / (hi - lo));
}

/**
 * 創設期（働きアリがまだいない）に、最初の働きアリが羽化するまでの目安の日数。
 * いちばん育っている卵・幼虫・蛹から、今の巣の温度で計算する。育てている子がいなければ null、寒さで発育が止まっていれば -1。
 */
export function firstWorkerEta(c: Colony, ctx: Ctx): number | null {
  const k = counts(c);
  if (k.worker + k.major > 0 || !c.brood.length) return null;
  const sp = speciesOf(c);
  const raw = devTempF(sp, nestTemp(c, ctx));
  if (raw < 0.05) return -1; // 寒さで発育が止まっている（冬越し）
  const tf = Math.max(0.3, raw) * growthOf(ctx);
  const order = { egg: 0, larva: 1, pupa: 2 } as const;
  let best = Infinity;
  for (const b of c.brood) {
    if (b.count <= 0 || b.sex === 'M' || b.gyneTarget) continue;
    const st = order[b.stage];
    const left = (st === 0 ? (1 - b.progress) * sp.devDays.egg + sp.devDays.larva + sp.devDays.pupa : st === 1 ? (1 - b.progress) * sp.devDays.larva + sp.devDays.pupa : (1 - b.progress) * sp.devDays.pupa) / tf;
    best = Math.min(best, left);
  }
  return Number.isFinite(best) ? Math.max(1, Math.round(best)) : null;
}

function genomeOf(c: Colony, id: number): Genome | null {
  const a = c.ants.find((x) => x.id === id); return a ? a.genome : null;
}

export function killAnt(c: Colony, a: AntRecord, cause: string, ctx: Ctx, place = '巣') {
  a.dead = { t: ctx.now, cause, place };
  a.health = 0;
  const i = c.ants.indexOf(a); if (i >= 0) c.ants.splice(i, 1);
  c.stats.deaths++; c.day.deaths++;
  c.stats.deathCauses[cause] = (c.stats.deathCauses[cause] ?? 0) + 1;
  c.day.deathCauses[cause] = (c.day.deathCauses[cause] ?? 0) + 1;
  c.food.corpses++;
  const summary = `${ageDays(a, ctx.now).toFixed(0)}日生きた。狩り${a.hunts.n}回（成功${a.hunts.success}）・採集${a.activity.foodMg.toFixed(1)}mg・掘削${a.activity.dugCm3.toFixed(1)}cm³`;
  ctx.s.graveyard.push({ id: a.id, sp: a.sp, col: c.id, caste: a.caste, name: a.name, fav: a.fav, born: a.born, t: ctx.now, cause, summary });
  if (ctx.s.graveyard.length > 20000) {
    // 古いお気に入り以外の記録から整理（ID は消さずに死亡の事実だけ残す集計へ）
    ctx.s.graveyard.splice(0, ctx.s.graveyard.length - 15000);
  }
  if (a.fav) { addLog(a, ctx.now, `死亡（${cause}）`); ctx.s.memorials.push(a); }
  if (c.player && (a.fav || a.caste === 'queen' || a.caste === 'gamergate' || a.name)) {
    ctx.log({ kind: a.caste === 'queen' ? 'queen' : 'death', text: `${a.name ?? '個体#' + a.id}（${a.caste === 'queen' ? '女王' : a.caste === 'gamergate' ? '産卵する働きアリ' : ''}）が死亡しました：${cause}`, colony: c.id, ant: a.id, important: true });
    ctx.events.push({ kind: a.caste === 'queen' ? 'queenDeath' : 'favDeath', text: `${a.name ?? '個体#' + a.id} が死亡（${cause}）`, colony: c.id });
  }
}

export function injure(c: Colony, a: AntRecord, part: 'leg' | 'antenna' | 'mandible' | 'body', cause: string, ctx: Ctx) {
  let text = '';
  if (part === 'leg') { const free = [0, 1, 2, 3, 4, 5].filter((i) => !(a.injuries.legs & (1 << i))); if (free.length) { const i = ctx.rng.pick(free); a.injuries.legs |= 1 << i; text = `${['左前', '左中', '左後', '右前', '右中', '右後'][i]}脚を失った`; } }
  else if (part === 'antenna') { const free = [0, 1].filter((i) => !(a.injuries.antennae & (1 << i))); if (free.length) { const i = ctx.rng.pick(free); a.injuries.antennae |= 1 << i; text = `${i === 0 ? '左' : '右'}の触角を失った`; } }
  else if (part === 'mandible') { a.injuries.mandible = Math.min(1, a.injuries.mandible + ctx.rng.range(0.2, 0.6)); text = '顎を傷めた'; }
  else { a.injuries.body = Math.min(1, a.injuries.body + ctx.rng.range(0.15, 0.5)); text = '体に傷を負った'; }
  if (!text) return;
  a.health = Math.max(0.05, a.health - 0.15);
  a.injuryLog.push({ t: ctx.now, text: `${text}（${cause}）` }); if (a.injuryLog.length > 30) a.injuryLog.shift();
  addLog(a, ctx.now, `${text}（${cause}）`);
  c.stats.injuries++; c.day.injuries++;
  if (c.player && (a.fav || a.name)) ctx.log({ kind: 'injury', text: `${a.name ?? '個体#' + a.id} が${text}（${cause}）`, colony: c.id, ant: a.id });
}

/** 役割ごとの需要（0..2） */
export function roleNeeds(c: Colony, k: Counts, ctx: Ctx): Record<Role, number> {
  const sp = speciesOf(c);
  const adults = Math.max(1, k.worker + k.major);
  const foodDays = storeTotal(c.food) / Math.max(0.01, adults * avgMass(c) * 0.02);
  const n = mainNest(c);
  const volNeed = (k.adults + k.brood * 0.3) * volPerAnt(sp);
  const vol = n ? nestVolume(n) : 0;
  const pol = c.policy.roleTarget;
  const base: Record<Role, number> = {
    nurse: Math.min(2, (k.brood / adults) * 2 + 0.2),
    forager: foodDays < 3 ? 1.6 : foodDays < 10 ? 1.1 : 0.7,
    hunter: sp.dietMix.prey > 0.3 ? (c.food.protein < k.larvae * 0.05 ? 1.4 : 0.8) : 0.2,
    digger: n && n.type !== 'bivouac' && n.type !== 'nomadic' ? Math.min(2, Math.max(0.1, volNeed / Math.max(1, vol) - 0.6)) : 0,
    guard: 0.4 + (ctx.s.colonies.some((o) => o.alive && o.id !== c.id && o.sp !== c.sp) ? 0.3 : 0),
    cleaner: Math.min(1.5, (c.food.waste / Math.max(1, adults * 2) + c.food.corpses / adults) + 0.1),
    scout: 0.3,
    farmer: sp.nests.includes('fungus') ? 1.2 : sp.tendsAphids && c.aphidTrees.length ? 0.6 : 0,
    reserve: 0.1, reproductive: 0,
  };
  for (const r of Object.keys(pol) as Role[]) if (pol[r] !== undefined) base[r] = pol[r]! * 3;
  return base;
}
function avgMass(c: Colony): number {
  const sp = speciesOf(c); return (sp.massMg.worker[0] + sp.massMg.worker[1]) / 2;
}

/** 1時間の計算 */
export function stepColonyHour(c: Colony, ctx: Ctx) {
  if (!c.alive) return;
  const sp = speciesOf(c);
  const rng = ctx.rng;
  const k = counts(c);
  const nest = mainNest(c);
  const tNest = nestTemp(c, ctx);
  if (nest) { nest.tempC = tNest; nest.humidity = Math.min(100, ctx.env.humidity * 0.5 + 50 + ctx.s.climateState.wetness * 20); }
  const act = activityLevel(sp, ctx);
  const dormant = tNest < nestMinT(sp) + 1 || (ctx.w.climate === 'temperate' && ctx.env.month <= 2 && tNest < 10);
  const workers = k.worker + k.major + (c.slaves ?? 0) + (c.hostWorkers ?? 0);

  // ── 採餌（個体層が担当していない分） ──
  const foragerFrac = c.detail === 'full'
    ? c.ants.filter((a) => a.role === 'forager' || a.role === 'hunter' || a.role === 'scout').length / Math.max(1, k.worker + k.major)
    : 0.3;
  let foragers = Math.round(workers * foragerFrac * act * (dormant ? 0 : 1));
  if (sp.founding === 'slave-maker') foragers = Math.round((c.slaves ?? 0) * 0.35 * act);
  if (ctx.agentManaged(c.id)) foragers = Math.max(0, foragers - 300);
  if (foragers > 0 && c.territory.length) forageHour(c, sp, foragers, ctx);
  // 創設中の女王（半閉鎖的創設）は自分で採餌する
  if (k.worker + k.major < 3 && (sp.founding === 'semi-claustral' || sp.founding === 'gamergate') && act > 0.3 && !dormant) {
    const q = c.ants.find((a) => a.caste === 'queen' || a.caste === 'gamergate');
    // 1日に1回ほど外へ出て小さな獲物を探す（危険を伴う）
    if (q && rng.chance(k.larvae > 0 ? 0.1 : 0.04)) { if (rng.chance(0.6)) addFood(c.food, 'prey', avgMass(c) * rng.range(0.5, 2), '創設女王の狩り', ctx.now); if (rng.chance(0.0008 * ctx.mortalityScale)) killAnt(c, q, '採餌中の捕食', ctx, '巣の外'); /* 創設期の女王の死亡は多いが、遊べる程度に抑える（ゲーム上の設定） */ }
  }

  // ── アブラムシの甘露・菌園 ──
  if (sp.tendsAphids && act > 0 && c.aphidTrees.length) {
    let hd = 0; for (const tid of c.aphidTrees) { const tr = ctx.s.trees.find((t) => t.id === tid); if (tr) hd += tr.aphids * 0.012; }
    const fill = storeFill(c.food, k.adults * avgMass(c), k.larvae * avgMass(c), 0);
    const take = Math.min(hd, workers * 0.01 * act) * (fill.carb >= 1.5 ? 0 : Math.max(0.03, 1 - fill.carb)); // 甘露は需要に応じて集める
    if (take > 0) { addFood(c.food, 'sugar', take, 'アブラムシの甘露', ctx.now); c.stats.foodIn += take; c.day.foodIn += take; }
  }
  if (sp.nests.includes('fungus')) {
    const leaves = c.food.items.filter((i) => i.kind === 'leaf');
    let leafMg = 0; for (const l of leaves) { leafMg += l.mg; l.mg = 0; }
    const gardenCare = c.detail === 'full' ? c.ants.filter((a) => a.role === 'farmer').length : workers * 0.3;
    c.food.fungusGarden = Math.max(0, c.food.fungusGarden + leafMg * 0.35 - c.food.fungusGarden * (gardenCare > 0 ? 0.002 : 0.02));
    const harvest = Math.min(c.food.fungusGarden * 0.004, workers * 0.05 + 1);
    c.food.fungusGarden -= harvest;
    if (harvest > 0) addFood(c.food, 'fungus', harvest, '菌園', ctx.now);
    c.food.waste += leafMg * 0.4;
  }

  // ── 加工・腐敗 ──
  const cleaners = c.detail === 'full' ? c.ants.filter((a) => a.role === 'cleaner').length : workers * 0.05;
  const hygiene = Math.min(1, 0.15 /* 自分での身づくろい */ + cleaners / Math.max(1, workers) * 8 + (sp.acid ? 0.25 : 0) + (nest && hasDug(nest, 'waste') ? 0.2 : 0));
  const processCap = Math.max(1, workers) * avgMass(c) * 0.08 + (k.queen > 0 && k.worker === 0 ? 5 : 0);
  processFood(c.food, processCap, k.larvae * avgMass(c) * 0.02);
    spoilStep(c.food, tNest, nest?.humidity ?? 60, hygiene, storeCap(k.adults * avgMass(c), k.larvae * avgMass(c), sp.dietMix.seeds > 0.3));
  // 掃除：死骸と廃棄物を運び出す
  const clean = cleaners * 0.6 + workers * 0.01;
  const corpsesOut = Math.min(c.food.corpses, Math.floor(clean / 3 + (rng.next() < (clean / 3) % 1 ? 1 : 0)));
  c.food.corpses -= corpsesOut;
  c.food.waste = Math.max(0, c.food.waste - clean * avgMass(c) * 0.2);
  // 汚染された物を捨てる
  for (const it of c.food.items) if (it.contaminated && rng.chance(Math.min(0.8, cleaners * 0.05))) { c.food.waste += it.mg; it.mg = 0; }
  c.food.items = c.food.items.filter((i) => i.mg > 0.001);

  // ── 消費と分配 ──
  feedHour(c, sp, k, tNest, dormant, ctx);

  // ── 産卵 ──
  if (!dormant) layEggs(c, sp, k, tNest, ctx);

  // ── 発育 ──
  developBrood(c, sp, k, tNest, dormant, ctx);

  // ── 病気の広がり ──
  diseaseHour(c, sp, hygiene, ctx);

  // ── 巣（掘削・浸水・換気・崩落） ──
  if (nest) nestHour(c, sp, nest, k, ctx);

  // ── 野外での危険（高温・低温・天敵）は採餌中の個体に ──
  exposureHour(c, sp, foragers, act, ctx);

  if (k.adults === 0 && k.brood === 0) colonyDies(c, ctx, '個体がいなくなった');
}

/** 採餌（統計計算）。縄張りの区画から資源を取り、天敵による損失も計算する */
export function forageHour(c: Colony, sp: AntSpecies, foragers: number, ctx: Ctx) {
  const rng = ctx.rng;
  const mass = avgMass(c);
  const carry = mass * (sp.recruit === 'mass' ? 1.2 : 1) * 0.9; // 1往復あたり運べる量（mg）
  const trips = foragers * 1.5; // 1時間あたりの往復回数（目安）
  let want = trips * carry;
  // 需要に応じた採餌：炭水化物とタンパク質の蓄えをそれぞれ見て、足りない方を多く集める
  const k = counts(c);
  const fill = storeFill(c.food, k.adults * mass, k.larvae * mass, k.queen * (sp.massMg.queen || mass * 4));
  // 蓄えが十分（1.5倍以上）なら、その栄養は集めない
  const needC = fill.carb >= 1.5 ? 0 : Math.max(0.03, 1 - fill.carb), needP = fill.prot >= 1.5 ? 0 : Math.max(0.05, 1 - fill.prot);
  const seedRoom = seedFill(c.food, storeCap(k.adults * mass, k.larvae * mass, sp.dietMix.seeds > 0.3)) < 1;
  const take = (kind: 'sugar' | 'seed' | 'carrion' | 'prey' | 'leaf', mg: number, src: string) => {
    if (mg <= 0) return;
    addFood(c.food, kind, mg, src, ctx.now);
    c.stats.foodIn += mg; c.day.foodIn += mg;
    want -= mg;
    if (c.detail === 'full') {
      const fs = c.ants.filter((a) => a.role === 'forager' || a.role === 'hunter');
      if (fs.length) { const a = fs[rng.int(0, fs.length - 1)]; a.activity.foodMg += mg; a.exp[EXP_I.gather] += 0.5; a.activity.walkM += 2; }
    }
  };
  const terr = c.territory;
  const dm = sp.dietMix;
  for (let i = 0; i < 4 && want > 0.01; i++) {
    const p = ctx.s.patches[terr[rng.int(0, terr.length - 1)]];
    if (!p) continue;
    if (dm.sugar > 0) { const m = Math.min(p.nectar + p.honeydew, want * dm.sugar * 2 * needC); const f = m / Math.max(1e-6, p.nectar + p.honeydew); p.nectar -= p.nectar * f; p.honeydew -= p.honeydew * f; take('sugar', m, p.honeydew > p.nectar ? '甘露' : '花の蜜'); }
    if (dm.seeds > 0 && seedRoom) { const m = Math.min(p.seeds, want * dm.seeds * 2 * Math.max(needC, needP, dm.seeds > 0.3 ? 0.3 : 0)); p.seeds -= m; take('seed', m, '種子'); }
    if (dm.carrion > 0 || dm.prey > 0) { const m = Math.min(p.carrion, want * (dm.carrion + dm.prey * 0.5) * 2 * needP); p.carrion -= m; take('carrion', m, '死骸'); }
    if (sp.nests.includes('fungus')) { const m = Math.min(p.plant * 200, want * 0.9 * Math.max(needC, needP)); p.plant = Math.max(0, p.plant - m / 4000); take('leaf', m, '葉'); }
  }
  // 狩り：獲物を見つける確率は獲物の密度と採餌者数による
  if (dm.prey > 0.05 && rng.chance(Math.min(0.9, foragers * 0.02 * dm.prey + 0.05) * needP)) {
    const prey = pickPrey(c, sp, ctx);
    if (prey) statisticalHunt(c, sp, prey.sp, prey.patch, prey.stage, ctx);
  }
}

function feedHour(c: Colony, sp: AntSpecies, k: Counts, tNest: number, dormant: boolean, ctx: Ctx) {
  const f = c.food;
  const q10 = Math.pow(2, (tNest - 25) / 10);
  const met = (dormant ? 0.1 : 1) * q10;
  const mass = avgMass(c);
  // 1時間の必要量（mg）。成虫は炭水化物、幼虫と産卵中の女王はタンパク質（ゲーム上の設定）
  const adultsMass = (k.worker + k.major) * mass + k.male * mass * 1.5 + (k.queen + k.gyne + k.gamergate) * (sp.massMg.queen || mass * 4);
  const needCarb = adultsMass * 0.012 / 24 * met + (c.slaves ?? 0) * mass * 0.012 / 24;
  const needProtLarva = k.larvae * mass * 0.03 / 24 * (dormant ? 0.05 : 1);
  const needProtQueen = (k.queen + k.gamergate) * (sp.massMg.queen || mass * 4) * 0.01 / 24 * (dormant ? 0.1 : 1);
  const needWater = adultsMass * 0.01 / 24 * met * (1 + Math.max(0, 60 - ctx.env.humidity) / 60);
  // 炭水化物が足りなければ脂肪・タンパク質で補う。ミツツボアリは貯蔵係から
  let carbGot = Math.min(f.carb, needCarb); f.carb -= carbGot;
  if (carbGot < needCarb && f.repleteMg > 0) { const r = Math.min(f.repleteMg * 0.28, needCarb - carbGot); f.repleteMg -= r / 0.28; carbGot += r; }
  if (carbGot < needCarb) { const r = Math.min(f.fat, (needCarb - carbGot) / 2); f.fat -= r; carbGot += r * 2; }
  if (carbGot < needCarb) { const r = Math.min(f.protein * 0.5, needCarb - carbGot); f.protein -= r; carbGot += r; }
  const queenFirst = c.policy.feedPriority === 'queen-brood';
  let protQ = 0, protL = 0;
  if (queenFirst) { protQ = Math.min(f.protein, needProtQueen); f.protein -= protQ; protL = Math.min(f.protein, needProtLarva); f.protein -= protL; }
  else { const tot = needProtQueen + needProtLarva; const g = Math.min(f.protein, tot); const r = tot > 0 ? g / tot : 0; protQ = needProtQueen * r; protL = needProtLarva * r; f.protein -= g; }
  // 女王は体の蓄え（飛翔筋・脂肪）を持つ。閉鎖的創設では最初の子をこれで育て、最初の働きアリが出た後も足りない分を補う
  const qs = c.ants.filter((a) => a.caste === 'queen');
  const claustral = sp.founding === 'claustral' || sp.founding === 'temp-parasite';
  for (const q of qs) {
    const reserve = q.massMg - (sp.massMg.queen || 1) * 0.35;
    if (reserve <= 0) continue;
    const per = qs.length;
    const shortQ = needProtQueen / per - protQ / per, shortC = (needCarb - carbGot) * (q.massMg / Math.max(1, adultsMass));
    let use = 0;
    if (shortQ > 0) { protQ += shortQ; use += shortQ * 0.1; }
    if (shortC > 0) { carbGot += shortC; use += shortC * 0.1; }
    if (claustral && k.worker + k.major < 3) { const lv = needProtLarva - protL; if (lv > 0) { protL += lv; use += lv * 0.15; /* 最初の働きアリは小型（ナニティック） */ } }
    q.massMg -= Math.min(reserve, use);
  }
  if (claustral && k.worker + k.major === 0 && k.queen > 0 && qs.every((q) => q.massMg <= (sp.massMg.queen || 1) * 0.35)) {
    // 蓄えが尽きた：卵や幼虫の一部を食べてしのぐ（創設女王で知られる行動）
    const b = c.brood.find((x) => (x.stage === 'egg' || x.stage === 'larva') && x.count > 0);
    if (b && ctx.rng.chance(0.04)) { b.count--; b.diedTotal++; f.protein += mass * (b.stage === 'egg' ? 0.05 : 0.4); addLog(qs[0], ctx.now, '蓄えが尽き、卵・幼虫の一部を食べた'); }
  }
  const waterFree = ctx.s.climateState.wetness > 0.15 || ctx.env.humidity > 70 || ctx.w.river || ctx.w.pond;
  let waterGot = Math.min(f.water, needWater); f.water -= waterGot;
  if (waterGot < needWater && (waterFree || k.worker + k.major === 0)) waterGot = needWater; // 創設女王は閉じた部屋の湿った土と体の水分でしのぐ
  // 鉱物は少量でよい
  f.mineral = Math.max(0, f.mineral - adultsMass * 0.0002 / 24);
  const used = carbGot + protQ + protL;
  c.stats.foodOut += used; c.day.foodOut += used;
  const rCarb = needCarb > 0 ? carbGot / needCarb : 1;
  const rWater = needWater > 0 ? waterGot / needWater : 1;
  const rLarva = needProtLarva > 0 ? protL / needProtLarva : 1;
  // 幼虫の栄養を蓄積（1齢あたり）
  for (const b of c.brood) if (b.stage === 'larva') b.nutrition += rLarva / Math.max(1, sp.devDays.larva * 24 / growthOf(ctx)) * 1.0;
  // 個体の満腹度（1時間で目標へ近づける。役割で少し差）
  const rProtQ = needProtQueen > 0 ? protQ / needProtQueen : 1;
  c.agg.health = Math.max(0, Math.min(1, c.agg.health + (rCarb > 0.6 ? 0.002 : -0.01)));
  (c as Colony & { _sat?: { carb: number; water: number; protQ: number; larva: number } })._sat = { carb: rCarb, water: rWater, protQ: rProtQ, larva: rLarva };
  for (const a of c.ants) {
    const target = a.caste === 'queen' || a.caste === 'gamergate' ? (rCarb * 0.5 + rProtQ * 0.5) : rCarb;
    a.hunger += (Math.min(1, target) - a.hunger) * 0.04;
    a.water += (Math.min(1, rWater) - a.water) * 0.05;
  }
}

function layEggs(c: Colony, sp: AntSpecies, k: Counts, tNest: number, ctx: Ctx) {
  const rng = ctx.rng;
  const sat = (c as Colony & { _sat?: { protQ: number } })._sat?.protQ ?? 1;
  const tf = devTempF(sp, tNest);
  if (tf <= 0) return;
  // 繁殖虫（羽アリ）は、創設から半年以上たって十分に大きくなったコロニーだけが育てる（多くの種で最初の羽アリは2年目以降：ゲーム上は短めに設定）
  const mature = k.worker + k.major >= Math.max(40, sp.colony.typical[0] * 0.3) && (ctx.now - c.founded >= 180 * MIN_PER_DAY || k.worker + k.major >= sp.colony.typical[0]);
  const m = ctx.env.month;
  // 繁殖虫を育てる時期：結婚飛行の2〜4か月前（春に飛ぶ種は前年の夏〜秋）
  const fm = sp.flightMonths.length ? sp.flightMonths[0] : 0;
  const sexualSeason = fm ? (((fm - m + 12) % 12) >= 2 && ((fm - m + 12) % 12) <= 4) || (fm <= 6 && (m >= 8 && m <= 10)) : (sp.founding === 'budding' || sp.founding === 'fission') && m >= 3 && m <= 6;
  const wantSexuals = mature && sexualSeason && c.policy.autoBreed !== false && storeTotal(c.food) > (k.worker + k.major) * avgMass(c) * 0.05;
  const layers: AntRecord[] = reproductives(c);
  // アミメアリ：若い働きアリが産卵する
  if (sp.workerRepro === 'thelytoky') {
    const young = c.ants.filter((a) => a.caste === 'worker' && ageDays(a, ctx.now) < a.lifespanDays * 0.35);
    layers.push(...young);
  }
  // 女王を失った巣の働きアリは雄卵を産む（その習性がある種）
  const orphan = layers.length === 0 && sp.workerRepro === 'male-eggs' && k.worker > 0;
  if (orphan) {
    const ws = workersOf(c); const n = Math.min(ws.length, 5);
    for (let i = 0; i < n; i++) layers.push(ws[i]);
  }
  const founding = k.worker + k.major === 0;
  const sizeF = founding ? 0.4 : Math.min(1, 0.15 + (k.worker + k.major) / Math.max(20, sp.colony.typical[0]));
  for (const q of layers) {
    const isQ = q.caste === 'queen' || q.caste === 'gamergate';
    const per = isQ ? sp.eggsPerDayMax * sizeF : sp.workerRepro === 'thelytoky' ? sp.eggsPerDayMax * 0.5 : 0.3;
    const lambda = per / 24 * tf * Math.min(1, sat) * traitMul(q.genome, T.fert) * (q.health > 0.4 ? 1 : 0.3);
    if (lambda <= 0) continue;
    let n = rng.poisson(lambda);
    if (founding && isQ) { const fb = c.brood.reduce((s, b) => s + b.count, 0); const lim = Math.max(4, Math.min(25, Math.round(q.massMg * 0.4 / Math.max(0.01, avgMass(c) * 0.3)))); if (fb >= lim) n = 0; else n = Math.min(n, lim - fb); }
    if (n <= 0) continue;
    // 受精卵か未受精卵か
    let male = 0;
    if (orphan || (q.caste === 'worker' && sp.workerRepro === 'male-eggs')) male = n;
    else if (sp.workerRepro === 'thelytoky' && q.caste === 'worker') male = 0;
    else if (!q.sperm || q.sperm <= 0) male = n;
    else if (wantSexuals) male = rng.binomial(n, 0.25);
    const female = n - male;
    if (q.sperm !== undefined) q.sperm = Math.max(0, q.sperm - female);
    q.eggsLaid = (q.eggsLaid ?? 0) + n;
    if (female > 0) addCohort(c, q, 'F', female, true, wantSexuals && rng.chance(0.35) && sp.queenSystem !== 'queenless', sp.workerRepro === 'thelytoky' && q.caste === 'worker', ctx);
    if (male > 0) addCohort(c, q, 'M', male, false, false, false, ctx);
    c.stats.eggs += n; c.day.eggs += n;
  }
}

function addCohort(c: Colony, mother: AntRecord, sex: 'F' | 'M', n: number, fert: boolean, gyne: boolean, thely: boolean, ctx: Ctx) {
  const day = Math.floor(ctx.now / MIN_PER_DAY);
  const ex = c.brood.find((b) => b.stage === 'egg' && b.mother === mother.id && b.sex === sex && b.gyneTarget === gyne && Math.floor(b.laid / MIN_PER_DAY) === day);
  if (ex) { ex.count += n; return; }
  c.brood.push({ id: nid(), stage: 'egg', count: n, laid: ctx.now, progress: 0, mother: mother.id, sex, fertilized: fert, thelytoky: thely, nutrition: 0, gyneTarget: gyne, diedTotal: 0 });
}

function developBrood(c: Colony, sp: AntSpecies, k: Counts, tNest: number, dormant: boolean, ctx: Ctx) {
  const rng = ctx.rng;
  const tf = devTempF(sp, tNest) * growthOf(ctx);
  const nurses = c.detail === 'full' ? c.ants.filter((a) => a.role === 'nurse').length + (c.slaves ?? 0) * 0.3 + (c.hostWorkers ?? 0) * 0.5 : (k.worker + k.major) * 0.3;
  const queenCare = k.worker + k.major < 10 ? 1 : 0; // 創設期の女王は自分でも世話をする
  const others = (k.worker + k.major) - (c.detail === 'full' ? c.ants.filter((a) => a.role === 'nurse').length : (k.worker + k.major) * 0.3);
  const care = Math.min(1, (nurses + Math.max(0, others) * 0.2 + queenCare * 20) / Math.max(1, k.brood / 8));
  const sat = (c as Colony & { _sat?: { larva: number } })._sat?.larva ?? 1;
  const nest = mainNest(c);
  const flood = nest?.flood ?? 0;
  // 暑すぎ・寒すぎ：限界を超えた度合いに応じて死にやすくなる（働きアリ・女王は子を涼しい・暖かい場所へ運ぶので、少し超えた程度なら影響は小さい）
  const heat = Math.max(0, tNest - (nestMaxT(sp) - 1)), cold = Math.max(0, (nestMinT(sp) - 3) - tNest);
  const tempRisk = 0.0012 * Math.min(4, heat + cold);
  for (const b of c.brood) {
    if (b.count <= 0) continue;
    const days = b.stage === 'egg' ? sp.devDays.egg : b.stage === 'larva' ? sp.devDays.larva : sp.devDays.pupa;
    const slow = b.stage === 'larva' ? Math.max(0.2, Math.min(1, sat * 1.2)) : 1;
    b.progress += (tf * slow * (dormant ? 0 : 1)) / (days * 24);
    // 死亡（1時間）
    let p = (b.stage === 'egg' ? 0.002 : 0.003) / 24 * ctx.mortalityScale;
    if (care < 0.5) p += (0.5 - care) * 0.01;
    if (b.stage === 'larva' && sat < 0.3) p += (0.3 - sat) * 0.02;
    p += tempRisk;
    if (flood > 0.6) p += (flood - 0.6) * 0.004; // 深い部屋の幼虫・蛹は運び上げられるが、間に合わない分
    const died = rng.binomial(b.count, Math.min(0.5, p));
    if (died > 0) { b.count -= died; b.diedTotal += died; c.stats.eggDeaths += died; c.day.eggDeaths += died; }
    // 飢えると卵を食べる（共食い：資料に基づく行動）
    if (b.stage === 'egg' && sat < 0.2 && b.count > 0 && rng.chance(0.1)) { const eat = Math.ceil(b.count * 0.1); b.count -= eat; b.diedTotal += eat; c.food.protein += eat * avgMass(c) * 0.01; c.stats.eggDeaths += eat; c.day.eggDeaths += eat; }
    if (b.progress >= 1 && b.count > 0) {
      b.progress = 0;
      if (b.stage === 'egg') { b.stage = 'larva'; c.stats.hatched += b.count; c.day.hatched += b.count; }
      else if (b.stage === 'larva') {
        if (b.gyneTarget && b.nutrition < 0.9) b.gyneTarget = false; // 栄養が足りないと働きアリになる
        b.stage = 'pupa';
      } else { eclose(c, sp, b, ctx); b.count = 0; }
    }
  }
  c.brood = c.brood.filter((b) => b.count > 0);
}

/** 羽化：蛹から成虫の個体記録を作る（ここで個体IDが付く） */
function eclose(c: Colony, sp: AntSpecies, b: BroodCohort, ctx: Ctx) {
  const rng = ctx.rng;
  const mother = c.ants.find((a) => a.id === b.mother) ?? ctx.s.memorials.find((a) => a.id === b.mother);
  const mg: Genome | null = mother ? mother.genome : genomeOf(c, b.mother);
  c.stats.eclosed += b.count; c.day.eclosed += b.count; c.stats.births += b.count; c.day.births += b.count;
  if (c.detail === 'agg') {
    if (b.sex === 'M') c.agg.male += b.count; else if (b.gyneTarget) c.agg.gyne += b.count; else c.agg.worker += b.count;
    return;
  }
  const majorP = sp.soldier || sp.morph.majorHead >= 1.4 ? (sp.id === 'pheidole_noda' ? 0.15 : sp.id === 'colobopsis_nipponica' ? 0.15 : sp.id === 'cephalotes_atratus' ? 0.2 : 0.1) : 0;
  for (let i = 0; i < b.count; i++) {
    let caste: Caste; let genome: Genome; let father = 0;
    const nut = Math.min(1.2, b.nutrition + rng.normal(0, 0.07));
    if (!mg) { genome = { a: new Array(10).fill(0), b: b.sex === 'F' ? new Array(10).fill(0) : null, sex: [1, 2], marks: [1, 2, 3, 4, 5, 6, 7, 8] }; }
    else if (b.thelytoky) genome = clone(mg, rng);
    else if (b.sex === 'M' || !b.fertilized) genome = son(mg, rng);
    else {
      const mates = mother?.mates ?? [];
      if (mates.length) {
        const m = rng.weighted(mates, (x) => x.share);
        genome = daughter(mg, m.genome, rng); father = m.id;
      } else genome = son(mg, rng);
    }
    const dip = isDiploidMale(genome);
    if (b.sex === 'M' || !b.fertilized || genome.b === null) caste = 'male';
    else if (dip) caste = 'male';
    else if (b.gyneTarget && nut >= 0.9) caste = 'gyne';
    else if (majorP > 0 && nut > 0.85 && rng.chance(majorP * 1.6)) caste = 'major';
    else caste = 'worker';
    const a = makeAnt({ id: ctx.newId(), sp, col: c.id, caste, sex: caste === 'male' ? 'M' : 'F', mother: b.mother, father, gen: (mother?.gen ?? 0) + 1, born: ctx.now, genome, nutrition: nut, rng });
    if (dip) addLog(a, ctx.now, '2倍体の雄として羽化（近親交配の影響）');
    addLog(a, ctx.now, `羽化（${a.sizeMm.toFixed(1)}mm）`);
    c.ants.push(a);
  }
}

function diseaseHour(c: Colony, sp: AntSpecies, hygiene: number, ctx: Ctx) {
  const rng = ctx.rng;
  const hum = mainNest(c)?.humidity ?? 60;
  const dirt = (c.food.waste + contamination(c.food)) / Math.max(1, c.ants.length * avgMass(c)) + c.food.corpses / Math.max(1, c.ants.length);
  const base = 0.00002 * (hum > 80 ? 2 : 1) * (1 + Math.min(2, dirt) * 2) * (1 - hygiene * 0.7) * ctx.mortalityScale;
  const infected = c.ants.filter((a) => a.infection);
  const spread = infected.length / Math.max(1, c.ants.length) * 0.002 * (1 - hygiene * 0.6);
  if (c.detail === 'agg') return;
  for (const a of c.ants) {
    const imm = trait(a.genome, T.immune);
    if (!a.infection) {
      if (rng.chance((base + spread) * (1 - imm * 0.15))) {
        const kind = rng.weighted(['fungus', 'bacteria', 'parasite'] as const, (k) => k === 'fungus' ? (hum > 75 ? 3 : 1) : k === 'parasite' ? (sp.id === 'solenopsis_invicta' && ctx.s.patches.some((p) => p.pop.pseudacteon?.a) ? 2 : 0.4) : 1);
        const agent = kind === 'fungus' ? '昆虫病原性の糸状菌（ボーベリア属など）' : kind === 'bacteria' ? '病原性の細菌' : sp.id === 'solenopsis_invicta' ? 'ノミバエ（Pseudacteon属）の幼虫' : '寄生性の線虫';
        a.infection = { kind, level: 0.05, since: ctx.now, agent };
        addLog(a, ctx.now, `${agent}に感染`);
        if (c.player) ctx.log({ kind: 'disease', text: `${a.name ?? '個体#' + a.id} が${kind === 'fungus' ? '真菌' : kind === 'bacteria' ? '細菌' : '寄生生物'}に感染しました`, colony: c.id, ant: a.id });
      }
    } else {
      // 進行と回復（仲間のグルーミングで真菌の胞子が減る：資料に基づく）
      const groom = a.infection.kind === 'fungus' ? hygiene * 0.004 : 0;
      // 健康な個体は自然に回復しやすく、弱った個体では進行する（ゲーム上の設定）
      a.infection.level += 0.003 * (1 - imm * 0.2) - 0.0034 * a.health - groom;
      if (a.infection.level <= 0) { addLog(a, ctx.now, '感染から回復'); a.infection = null; continue; }
      a.health = Math.max(0, a.health - a.infection.level * 0.002);
      // 感染した働きアリは巣から離れる（社会免疫）
      if (a.infection.level > 0.5 && a.caste === 'worker' && !a.roleLocked) a.role = 'reserve';
      if (a.infection.level >= 1) killAnt(c, a, a.infection.kind === 'fungus' ? '真菌感染' : a.infection.kind === 'bacteria' ? '細菌感染' : '寄生生物', ctx);
    }
  }
}

function nestHour(c: Colony, sp: AntSpecies, n: Nest, k: Counts, ctx: Ctx) {
  const rng = ctx.rng; const w = ctx.w;
  const diggers = c.detail === 'full' ? c.ants.filter((a) => a.role === 'digger') : [];
  const digPow = (c.detail === 'full' ? diggers.length : (k.worker + k.major) * 0.1) * Math.pow(avgMass(c), 0.7) * 0.02;
  if (c.policy.autoDig || c.policy.autoAll) expandPlan(n, sp, k.adults + k.brood * 0.3, w, rng, false, k.worker + k.major);
  if (digPow > 0 && activityLevel(sp, ctx) > 0) {
    const r = digStep(n, w, digPow, tunnelRadiusCm(sp));
    if (r.dug > 0 && diggers.length) { const per = r.dug / diggers.length; for (const d of diggers) { d.activity.dugCm3 += per; d.exp[EXP_I.dig] += 0.05; } }
    for (const ch of r.finished) if (c.player) ctx.log({ kind: 'nest', text: `巣に新しい部屋ができました（${chamberName(ch.kind)}）`, colony: c.id });
  }
  // 浸水：大雨で地下水位が上がり、深い部屋から水が入る。排水は土の種類による
  if (isUnderground(n.type)) {
    const p = patchIndex(w, n.x, n.y);
    const soil = w.soil[p];
    const drain = soil === 'sand' ? 0.08 : soil === 'clay' ? 0.01 : soil === 'gravel' ? 0.1 : 0.04;
    const rain = ctx.s.climateState.rainMm / 24;
    const flooding = ctx.s.climateState.events.some((e) => e.kind === 'flood' && e.endDay >= ctx.day);
    const low = w.waterTableCm[p] < 60 ? 1.5 : 1;
    n.flood = Math.max(0, Math.min(1, n.flood + (rain * 0.004 + (flooding ? 0.05 : 0)) * low - drain));
    for (const ch of n.chambers) ch.flooded = n.flood > 0.2 ? Math.min(1, n.flood * (1 + -ch.z / 50)) : 0;
    if (n.flood > 0.6 && c.player && rng.chance(0.05)) ctx.log({ kind: 'disaster', text: '巣が浸水しています。深い部屋の幼虫・蛹が危険です', colony: c.id });
    // 崩落：濡れた砂地の大きな部屋
    if (soil === 'sand' && ctx.s.climateState.wetness > 0.6) for (const ch of n.chambers) if (!ch.collapsed && ch.dug >= 1 && ch.r > 3 && rng.chance(0.0005)) {
      ch.collapsed = true; ch.dug = 0;
      if (c.player) ctx.log({ kind: 'disaster', text: `巣の${chamberName(ch.kind)}が崩落しました`, colony: c.id, important: true });
      const victims = Math.min(c.ants.length, rng.int(0, 3));
      for (let i = 0; i < victims; i++) { const a = c.ants[rng.int(0, c.ants.length - 1)]; if (a && a.caste !== 'queen') killAnt(c, a, '巣の崩落', ctx); }
    }
  }
  // 換気・酸素：個体数に対して巣が狭い、出入口が少ないとCO2が高くなる
  const vol = Math.max(1, nestVolume(n));
  const load = (k.adults * avgMass(c) + k.brood * avgMass(c) * 0.3) / 1000; // g
  const ent = Math.max(1, entranceCount(n));
  // 目安：巣の容積1cm³あたりアリ0.5gまでは問題なし（ゲーム上の設定）
  n.co2 = Math.max(0, Math.min(1, n.co2 * 0.9 + 0.1 * Math.min(1, load / (vol * 0.5) / (0.6 + ent * 0.4)) + (n.flood > 0.5 ? 0.05 : 0)));
  if (n.co2 > 0.95 && c.ants.length && rng.chance(0.005 * ctx.mortalityScale)) { const a = c.ants[rng.int(0, c.ants.length - 1)]; if (a.caste !== 'queen') killAnt(c, a, '酸欠', ctx); }
  // アリは水没に数時間耐えられ、女王や幼虫は上の部屋へ運ばれるため、溺死は長く深い浸水の時だけ
  if (n.flood > 0.9 && c.ants.length > 0 && rng.chance(0.01 * ctx.mortalityScale)) { const a = c.ants[rng.int(0, c.ants.length - 1)]; if (a.caste !== 'queen' || rng.chance(0.01)) killAnt(c, a, '浸水による溺死', ctx); }
}

export function chamberName(k: string): string {
  return ({ queen: '女王部屋', egg: '卵の育児室', larva: '幼虫の育児室', pupa: '蛹の育児室', food: '食料保管室', rest: '休息室', infirmary: '負傷個体の部屋', waste: '廃棄物置き場', fungus: 'キノコ栽培室', entrance: '出入口', seed: '種子の貯蔵室', general: '広間' } as Record<string, string>)[k] ?? k;
}

/** 外にいる個体の危険（高温・低温・天敵）。期待値から人数を決め、該当する役割の個体から選ぶ */
function exposureHour(c: Colony, sp: AntSpecies, foragers: number, act: number, ctx: Ctx) {
  if (foragers <= 0) return;
  const rng = ctx.rng; const t = ctx.env.tempC;
  let pHeat = 0;
  if (t > sp.tempC.max) pHeat = Math.min(0.3, (t - sp.tempC.max) * 0.02);
  if (t < sp.tempC.min - 3) pHeat = Math.min(0.2, (sp.tempC.min - 3 - t) * 0.01);
  // 天敵：縄張りにいるアリを食べる生物の密度
  let pred = 0; let predName = '';
  for (let i = 0; i < 3 && c.territory.length; i++) {
    const p = ctx.s.patches[c.territory[rng.int(0, c.territory.length - 1)]];
    for (const [id, pop] of Object.entries(p.pop)) {
      const o = ORG_BY_ID[id]; if (!o || o.eatsAnts <= 0 || pop.a <= 0) continue;
      const v = pop.a * o.eatsAnts * (o.lengthMm > 50 ? 3 : 1);
      if (v > pred) { pred = v; predName = o.ja; }
    }
  }
  for (const v of ctx.s.visitors) { const o = ORG_BY_ID[v.sp]; if (o && o.eatsAnts > 0.3) { pred += o.eatsAnts * 5; predName = o.ja; } }
  // 採餌者の死亡率は1日数%程度が目安（ゲーム上の設定）。1時間あたり最大0.3%
  const pPred = Math.min(0.003, pred * 0.00004 * act) * ctx.mortalityScale;
  const nHeat = rng.binomial(foragers, pHeat * 0.05 * ctx.mortalityScale);
  const nPred = rng.binomial(foragers, pPred);
  if (c.detail === 'agg') { c.agg.worker = Math.max(0, c.agg.worker - nHeat - nPred); c.stats.deaths += nHeat + nPred; return; }
  const pool = c.ants.filter((a) => a.role === 'forager' || a.role === 'hunter' || a.role === 'scout');
  for (let i = 0; i < nHeat && pool.length; i++) { const a = pool.splice(rng.int(0, pool.length - 1), 1)[0]; killAnt(c, a, t > sp.tempC.max ? '高温による死亡' : '低温による死亡', ctx, '巣の外'); }
  for (let i = 0; i < nPred && pool.length; i++) {
    const a = pool.splice(rng.int(0, pool.length - 1), 1)[0];
    // 危険回避の経験が多いと逃げ切れることがある
    if (rng.chance(Math.min(0.6, a.exp[EXP_I.avoid] / 100 + legsLost(a) * -0.05 + 0.1))) { a.exp[EXP_I.avoid] += 2; addLog(a, ctx.now, `${predName}から逃げ切った`); continue; }
    if (rng.chance(0.25)) { injure(c, a, rng.pick(['leg', 'antenna', 'body'] as const), `${predName}に襲われた`, ctx); a.exp[EXP_I.avoid] += 3; continue; }
    killAnt(c, a, `捕食（${predName}）`, ctx, '巣の外');
  }
}

export function colonyDies(c: Colony, ctx: Ctx, why: string) {
  if (!c.alive) return;
  c.alive = false;
  ctx.log({ kind: 'colony', text: `${c.label} が全滅しました（${why}）`, colony: c.id, important: true });
  ctx.events.push({ kind: c.player ? 'playerExtinct' : 'wildExtinct', text: `${c.label} が全滅`, colony: c.id });
  for (const a of [...c.ants]) killAnt(c, a, why, ctx);
}

/** 1日ごとの個体の更新：加齢による死亡、空腹・脱水の害、回復、役割の見直し、記録 */
export function dailyColony(c: Colony, ctx: Ctx) {
  if (!c.alive) return;
  const sp = speciesOf(c); const rng = ctx.rng;
  const k = counts(c);
  const needs = roleNeeds(c, k, ctx);
  const tNest = nestTemp(c, ctx);
  const winter = tNest < nestMinT(sp) + 1;
  const snapshot = Math.floor(ctx.now / MIN_PER_DAY) % 30 === 0;
  for (const a of [...c.ants]) {
    const age = ageDays(a, ctx.now);
    // 加齢（ワイブル型。冬眠中は老化が遅い）
    const lam = a.lifespanDays * (winter ? 1.3 : 1);
    const kW = 3;
    const h = (kW / lam) * Math.pow(Math.max(0.1, age) / lam, kW - 1);
    let p = h * (1 + (1 - a.health) * 2) * (a.fav ? 0.9 : 1);
    if (age > a.lifespanDays * 1.6) p = 1;
    if (rng.chance(Math.min(1, p))) { killAnt(c, a, '老衰（自然死）', ctx); continue; }
    // 飢え・脱水
    if (a.hunger < 0.15) { a.health -= 0.08; a.stress = Math.min(1, a.stress + 0.1); }
    if (a.water < 0.15) { a.health -= 0.12; }
    if (a.health <= 0) { killAnt(c, a, a.water < a.hunger ? '脱水死' : '飢餓死', ctx); continue; }
    // 回復（負傷は脚・触角は戻らない＝後遺症。顎と体の傷は少し治る）
    if (a.hunger > 0.5 && a.water > 0.5) a.health = Math.min(1 - a.injuries.body * 0.3, a.health + 0.05);
    a.injuries.mandible = Math.max(0, a.injuries.mandible - 0.01);
    a.injuries.body = Math.max(a.injuries.body * 0.5, a.injuries.body - 0.01);
    a.fatigue = Math.max(0, a.fatigue - 0.3);
    a.stress = Math.max(0, Math.min(1, a.stress * 0.8 + (a.hunger < 0.3 ? 0.1 : 0) + (a.injuries.body > 0.3 ? 0.05 : 0) + (c.nests[0]?.flood ?? 0) * 0.2));
    // 役割の見直し（完全自動または自動の個体）
    const autoWorker = (a.caste === 'worker' || a.caste === 'major') && !a.roleLocked && a.policy === 'auto';
    const nr = autoWorker ? a.role : chooseRole(a, sp, ctx.now, needs); // 自動の働きアリは後でまとめて割り振る
    if (nr !== a.role) { if (a.fav) addLog(a, ctx.now, `役割が変わった：${roleText(a.role)}→${roleText(nr)}`); a.role = nr; }
    // 仕事による経験（統計計算分）
    if (a.role === 'nurse') { a.exp[EXP_I.nurse] += 0.5; a.activity.brood += k.brood > 0 ? 1 : 0; }
    if (a.role === 'farmer') a.exp[EXP_I.farm] += 0.5;
    if (a.role === 'scout') { a.exp[EXP_I.explore] += 0.5; a.exp[EXP_I.terrain] += 0.3; a.activity.walkM += 5; }
    if (a.role === 'guard') a.exp[EXP_I.defend] += 0.3;
    if (a.role === 'forager' || a.role === 'hunter') { a.exp[EXP_I.terrain] += 0.2; a.exp[EXP_I.team] += 0.1; a.activity.walkM += 3; }
    if (snapshot) {
      const ab = abilities(a, ctx.now, sp);
      a.history.push({ t: ctx.now, v: [ab.attack, ab.defense, ab.speed, ab.stamina, ab.carry, ab.dig, ab.sense, ab.nursing] });
      if (a.history.length > 60) a.history.shift();
    }
  }
  assignRoleQuotas(c, sp, k, needs, ctx);
  // 精子の枯渇した女王（産雄のみ）を記録
  for (const q of reproductives(c)) if (q.sperm !== undefined && q.sperm <= 0 && q.mates?.length && c.player && rng.chance(0.05)) ctx.log({ kind: 'queen', text: `${q.name ?? '女王#' + q.id} の貯精嚢の精子が尽きかけています`, colony: c.id });
  void k;
}
/**
 * 役割の割り振り：必要の大きさに比例した人数を、年齢の順（若い＝巣の中、年長＝外）に配る（年齢多型）。
 * 1匹ずつ一番よい役割を選ぶと全員が同じ仕事になるため、コロニー全体で人数を分ける（割合はゲーム上の設定）。
 * 小さなコロニーでは、最初の働きアリ（ナニティック）の約4割がすぐ外へ餌を取りに出る。
 */
function assignRoleQuotas(c: Colony, sp: AntSpecies, k: Counts, needs: Record<Role, number>, ctx: Ctx) {
  const ws = c.ants.filter((a) => (a.caste === 'worker' || a.caste === 'major') && !a.roleLocked && a.policy === 'auto' && !(a.infection && a.infection.level > 0.5));
  if (!ws.length) return;
  const canHunt = sp.huntActs.length > 2 && sp.dietMix.prey >= 0.05;
  const w: Partial<Record<Role, number>> = {
    nurse: k.brood > 0 ? needs.nurse : 0.05, digger: needs.digger, cleaner: needs.cleaner * 0.5, farmer: needs.farmer,
    guard: needs.guard * 0.6, scout: needs.scout * 0.5, hunter: canHunt ? needs.hunter : 0, forager: needs.forager, reserve: needs.reserve * 0.5,
  };
  const wn = k.worker + k.major;
  const outside = (w.forager ?? 0) + (w.hunter ?? 0);
  let total = Object.values(w).reduce((s, v) => s + (v ?? 0), 0);
  if (wn <= 30 && total > 0 && outside / total < 0.4) { const add = (0.4 * total - outside) / 0.6; w.forager = (w.forager ?? 0) + add; total += add; }
  const quota: Partial<Record<Role, number>> = {};
  for (const r of Object.keys(w) as Role[]) quota[r] = Math.round(((w[r] ?? 0) / Math.max(0.001, total)) * ws.length);
  // 大型の兵隊は先に防衛へ
  const pool = [...ws].sort((x, y) => ageDays(x, ctx.now) / x.lifespanDays - ageDays(y, ctx.now) / y.lifespanDays); // 若い順
  const out: AntRecord[] = [];
  const take = (role: Role, from: 'young' | 'old', filter?: (a: AntRecord) => boolean) => {
    let n = quota[role] ?? 0;
    while (n > 0 && pool.length) {
      const i = from === 'young' ? pool.findIndex((a) => !filter || filter(a)) : (() => { for (let j = pool.length - 1; j >= 0; j--) if (!filter || filter(pool[j])) return j; return -1; })();
      if (i < 0) break;
      const a = pool.splice(i, 1)[0]; setRole(a, role); out.push(a); n--;
    }
    quota[role] = n;
  };
  const setRole = (a: AntRecord, r: Role) => { if (a.role !== r) { if (a.fav) addLog(a, ctx.now, `役割が変わった：${roleText(a.role)}→${roleText(r)}`); a.role = r; } };
  take('guard', 'young', (a) => a.caste === 'major');
  if (sp.morph.mand === 'crusher' || sp.morph.mand === 'leafcut') take('forager', 'young', (a) => a.caste === 'major');
  take('nurse', 'young', (a) => a.caste !== 'major');
  take('farmer', 'young'); take('nurse', 'young');
  take('cleaner', 'young'); take('digger', 'young');
  take('hunter', 'old'); take('forager', 'old'); take('scout', 'old'); take('guard', 'old'); take('reserve', 'old');
  for (const a of pool) setRole(a, canHunt && sp.dietMix.prey > 0.5 ? 'hunter' : 'forager');
  void out;
}
function roleText(r: Role): string { return ({ nurse: '育児', forager: '採集', hunter: '狩猟', digger: '掘削', guard: '防衛', cleaner: '清掃', scout: '偵察', farmer: '世話', reserve: '待機', reproductive: '繁殖' } as const)[r]; }

/** 1日分の集計を記録へ（直近400日。古い物は月ごとの集計へまとめる） */
export function rollDailyStats(c: Colony, ctx: Ctx) {
  const k = counts(c);
  c.daily.push({ t: ctx.now, pop: k.adults, brood: k.brood, food: storeTotal(c.food), workers: k.worker, majors: k.major, queens: k.queen + k.gamergate, males: k.male, gynes: k.gyne, foodIn: c.day.foodIn, foodOut: c.day.foodOut, deaths: c.day.deaths, births: c.day.births, huntOk: c.day.huntOk, hunts: c.day.hunts, nut: c.ants.length ? c.ants.reduce((s, a) => s + a.hunger, 0) / c.ants.length : c.agg.health, territory: c.territory.length });
  if (c.daily.length > 400) {
    const old = c.daily.splice(0, 30);
    c.monthly.push({ t: old[0].t, pop: Math.round(old.reduce((s, d) => s + d.pop, 0) / old.length), births: old.reduce((s, d) => s + d.births, 0), deaths: old.reduce((s, d) => s + d.deaths, 0), foodIn: old.reduce((s, d) => s + d.foodIn, 0), foodOut: old.reduce((s, d) => s + d.foodOut, 0), hunts: old.reduce((s, d) => s + d.hunts, 0), huntOk: old.reduce((s, d) => s + d.huntOk, 0), eggs: 0 });
    if (c.monthly.length > 600) c.monthly.splice(0, 100);
  }
  c.day = emptyStats();
}
