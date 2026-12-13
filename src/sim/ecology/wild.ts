/**
 * 野生コロニー。プレイヤーと同じ生態系の中で、集団単位（個体数の集計）で自律的に成長・繁殖・採餌・縄張り争い・襲撃・移住・全滅する。
 * 女王などの繁殖個体だけは個体記録を持つ（観察時の情報・遺伝の連続性のため）。
 * 種間の関係（共存・競争・捕食・寄生）は種の生態に合わせて決める。
 */
import { ANTS, ANT_BY_ID } from '../data/ants';
import type { AntSpecies } from '../data/types';
import type { Ctx } from '../ctx';
import { nid } from '../ctx';
import type { Colony, ColonyPolicy } from '../state';
import { emptyStats } from '../state';
import { emptyStore, addFood, storeTotal } from '../colony/food';
import { createNest, chooseNestType } from '../colony/nest';
import { makeAnt } from '../colony/ant';
import { randomGenome } from '../colony/genetics';
import type { World } from '../world/gen';
import { groundAt, G, patchIndex } from '../world/gen';
import type { Rng } from '../rng';
import { counts, speciesOf, mainNest, killAnt, colonyDies, activityLevel, forageHour, stepColonyHour } from '../colony/colony';

export function defaultPolicy(player: boolean): ColonyPolicy {
  return { autoAll: !player, autoDig: true, autoForage: true, autoFeed: true, autoHunt: true, autoBreed: true, huntTargets: 'any', huntList: [], huntArea: null, maxRisk: 0.25, feedPriority: 'queen-brood', roleTarget: {}, orderPriority: 0.7, releaseAlates: true, keepGynes: 0 };
}

/** この地域に合う種（気候と地表） */
export function suitableSpecies(w: World): AntSpecies[] {
  const habs = new Set(w.habitat);
  if (w.trees.length) habs.add('canopy');
  return ANTS.filter((a) => a.climates.includes(w.climate) && a.habitats.some((h) => habs.has(h)));
}

/** 種どうしの関係（資料に基づく代表的な関係。ほかは競争） */
export function relation(a: AntSpecies, b: AntSpecies): 'same' | 'host' | 'parasite' | 'prey' | 'predator' | 'compete' | 'coexist' {
  if (a.id === b.id) return 'same';
  const host: Record<string, string[]> = {
    polyergus_samurai: ['formica_japonica'], polyrhachis_lamellidens: ['camponotus_japonicus', 'camponotus_obscuripes'], formica_rufa: ['formica_japonica'],
  };
  if (host[a.id]?.includes(b.id)) return 'parasite';
  if (host[b.id]?.includes(a.id)) return 'host';
  if (a.id === 'eciton_burchellii') return 'predator';     // 他のアリの幼虫・蛹を襲う
  if (b.id === 'eciton_burchellii') return 'prey';
  const tiny = (s: AntSpecies) => s.lengthMm.worker[1] < 2.5;
  const arb = (s: AntSpecies) => s.arboreal && s.nests.some((n) => n === 'leaf-weave' || n === 'live-wood');
  if (arb(a) !== arb(b) && a.id !== 'oecophylla_smaragdina' && b.id !== 'oecophylla_smaragdina') return 'coexist'; // 樹上と地上で棲み分け
  if (tiny(a) && b.lengthMm.worker[1] > 8 && a.id !== 'linepithema_humile' && a.id !== 'solenopsis_invicta') return 'coexist';
  return 'compete';
}


/** 野生コロニーを作る（集団単位） */
export function makeWildColony(sp: AntSpecies, x: number, y: number, ctx: Ctx, size: number, rng: Rng): Colony {
  const id = nid();
  const type = chooseNestType(sp, ctx.w, x, y, rng);
  const nest = createNest(ctx.newId(), sp, type, x, y, ctx.w, rng, size > 20 ? 'established' : 'founding', size);
  const c: Colony = {
    id, sp: sp.id, player: false, label: `${sp.ja}の野生コロニー${id}`, founded: ctx.now, alive: true, detail: 'agg', ants: [],
    agg: { worker: Math.round(size * (sp.soldier ? 0.9 : 1)), major: sp.soldier ? Math.round(size * 0.1) : 0, male: 0, gyne: 0, ageMeanDays: 60, health: 0.9 },
    brood: [], food: emptyStore(), nests: [nest], territory: [], aphidTrees: [], policy: defaultPolicy(false), squads: [],
    stats: emptyStats(), day: emptyStats(), daily: [], monthly: [], lastHuntAt: 0,
  };
  // 女王（繁殖個体の記録）
  if (sp.queenSystem !== 'queenless') {
    const nq = sp.queenSystem === 'polygyne' ? rng.int(2, 8) : sp.queenSystem === 'facultative' && rng.chance(0.3) ? rng.int(2, 3) : 1;
    for (let i = 0; i < nq; i++) {
      const g = randomGenome(rng, true, 12);
      const q = makeAnt({ id: ctx.newId(), sp, col: id, caste: 'queen', sex: 'F', mother: 0, father: 0, gen: 0, born: ctx.now, genome: g, nutrition: 1, rng, ageDays: rng.range(30, 600) });
      q.mates = [{ id: ctx.newId(), genome: randomGenome(rng, false, 12), share: 1 }]; q.sperm = 1e6;
      c.ants.push(q);
    }
  } else if (sp.workerRepro === 'gamergate') {
    const g = randomGenome(rng, true, 12);
    const q = makeAnt({ id: ctx.newId(), sp, col: id, caste: 'gamergate', sex: 'F', mother: 0, father: 0, gen: 0, born: ctx.now, genome: g, nutrition: 1, rng, ageDays: 60 });
    q.mates = [{ id: ctx.newId(), genome: randomGenome(rng, false, 12), share: 1 }]; q.sperm = 1e5; c.ants.push(q);
  }
  addFood(c.food, 'sugar', size * 2, '初期', ctx.now);
  addFood(c.food, 'prey', size * 1, '初期', ctx.now);
  c.territory = territoryAround(ctx.w, x, y, foragingRadius(sp, size));
  return c;
}

/** 採餌範囲（m）。体の大きさとコロニーの規模から（ゲーム上の設定） */
export function foragingRadius(sp: AntSpecies, pop: number): number {
  const L = (sp.lengthMm.worker[0] + sp.lengthMm.worker[1]) / 2;
  return Math.max(0.8, Math.min(30, 0.25 * L * Math.pow(Math.max(1, pop), 0.22) * (sp.id === 'cataglyphis_bombycina' ? 3 : sp.id === 'eciton_burchellii' ? 4 : 1)));
}
export function territoryAround(w: World, x: number, y: number, r: number): number[] {
  const out: number[] = [];
  for (let py = Math.max(0, Math.floor(y - r)); py <= Math.min(w.pn - 1, Math.floor(y + r)); py++)
    for (let px = Math.max(0, Math.floor(x - r)); px <= Math.min(w.pn - 1, Math.floor(x + r)); px++)
      if (Math.hypot(px + 0.5 - x, py + 0.5 - y) <= r) out.push(py * w.pn + px);
  return out.length ? out : [patchIndex(w, x, y)];
}

/** 開始時に野生コロニーを配置する */
/** 地図が養える野生コロニーの上限（初期の約3倍）。巣の密度は餌と場所で頭打ちになる（ゲーム上の設定） */
export function wildCapacity(sizeM: number): number { return Math.max(6, Math.round(sizeM * sizeM / 20)); }

/** その場所に新しい巣を作れるか：上限に達していない・近く（種の大きさで決まる距離）に他の巣がない */
export function roomForColony(s: { colonies: Colony[] }, sizeM: number, x: number, y: number, minDist = 0.6): boolean {
  let n = 0;
  for (const c of s.colonies) {
    if (!c.alive || c.player) continue;
    n++;
    for (const ne of c.nests) if (!ne.abandoned && Math.hypot(ne.x - x, ne.y - y) < minDist) return false;
  }
  return n < wildCapacity(sizeM);
}

export function seedWildColonies(ctx: Ctx, rng: Rng, exclude: string | null, near: { x: number; y: number } | null) {
  const w = ctx.w;
  const spp = suitableSpecies(w);
  const n = Math.max(2, Math.round(w.sizeM * w.sizeM / 60));
  for (let i = 0; i < n; i++) {
    const sp = rng.pick(spp);
    let x = 0, y = 0, ok = false;
    for (let tries = 0; tries < 20 && !ok; tries++) {
      x = rng.range(0.5, w.sizeM - 0.5); y = rng.range(0.5, w.sizeM - 0.5);
      const g = groundAt(w, x, y);
      ok = g !== G.Water && (g !== G.Road || sp.nests.includes('building')) && sp.habitats.includes(w.habitat[patchIndex(w, x, y)] === 'canopy' ? 'forest' : w.habitat[patchIndex(w, x, y)]);
      if (near && Math.hypot(x - near.x, y - near.y) < 2.5) ok = false;
    }
    if (!ok) continue;
    if (exclude && sp.id === exclude && rng.chance(0.5)) continue;
    const size = Math.round(Math.min(sp.colony.typical[1], Math.max(10, sp.colony.typical[0] * rng.range(0.1, 0.6))));
    const c = makeWildColony(sp, x, y, ctx, Math.min(size, 3000), rng);
    ctx.s.colonies.push(c);
  }
}

/** 野生コロニーの1時間（集団計算）。採餌・産卵・発育はコロニー共通の処理を使い、個体の加齢は平均で扱う */
export function stepWildHour(c: Colony, ctx: Ctx) {
  if (!c.alive) return;
  stepColonyHour(c, ctx);
  if (!c.alive) return;
  const sp = speciesOf(c);
  // 平均的な死亡（集団）
  const k = counts(c);
  const lifeH = sp.lifespan.workerDays * 24;
  const sat = (c as Colony & { _sat?: { carb: number } })._sat?.carb ?? 1;
  const dieP = 1 / lifeH * (sat < 0.3 ? 4 : 1);
  const d = ctx.rng.binomial(c.agg.worker, Math.min(0.5, dieP));
  c.agg.worker -= d; c.stats.deaths += d;
  if (c.agg.major > 0) { const dm = ctx.rng.binomial(c.agg.major, Math.min(0.5, dieP)); c.agg.major -= dm; }
  if (c.agg.male > 0) { const dm = ctx.rng.binomial(c.agg.male, Math.min(0.5, 1 / (sp.lifespan.maleDays * 24))); c.agg.male -= dm; }
  // 技術上の上限（集団計算でも記録を膨らませない）
  const cap = Math.min(sp.colony.max, 200000);
  if (c.agg.worker > cap) c.agg.worker = cap;
  if (k.adults === 0 && k.brood === 0) colonyDies(c, ctx, '個体がいなくなった');
}

/** 1日ごと：縄張り・争い・襲撃・社会寄生・移住・結婚飛行による新コロニー */
export function dailyWild(ctx: Ctx) {
  const { s, rng, w } = ctx;
  const alive = s.colonies.filter((c) => c.alive);
  // 縄張りの更新（規模に応じた範囲。重なりは強い方が取る）
  const owner = new Map<number, { col: number; power: number }>();
  for (const c of alive) {
    const sp = speciesOf(c); const n = mainNest(c); if (!n) continue;
    const k = counts(c);
    const r = foragingRadius(sp, k.worker + k.major);
    const terr = territoryAround(w, n.x, n.y, r);
    const power = (k.worker + k.major * 2) * Math.pow((sp.massMg.worker[0] + sp.massMg.worker[1]) / 2, 0.5) * (0.5 + sp.aggression);
    for (const p of terr) {
      const d = Math.hypot((p % w.pn) + 0.5 - n.x, Math.floor(p / w.pn) + 0.5 - n.y);
      const pw = power / (1 + d * d);
      const cur = owner.get(p);
      const other = cur ? s.colonies.find((x) => x.id === cur.col) : undefined;
      const rel = other ? relation(sp, speciesOf(other)) : 'compete';
      if (!cur || (rel === 'compete' && pw > cur.power) || rel === 'predator') owner.set(p, { col: c.id, power: pw });
    }
  }
  for (const c of alive) { const n = mainNest(c); c.territory = [...owner.entries()].filter(([, v]) => v.col === c.id).map(([p]) => p); if (!c.territory.length && n) c.territory = [patchIndex(w, n.x, n.y)]; }
  // 縄張りの境界での争い（競争関係の種）
  for (let i = 0; i < alive.length; i++) for (let j = i + 1; j < alive.length; j++) {
    const a = alive[i], b = alive[j];
    const sa = speciesOf(a), sb = speciesOf(b);
    const rel = relation(sa, sb);
    const na = mainNest(a), nb = mainNest(b); if (!na || !nb) continue;
    const dist = Math.hypot(na.x - nb.x, na.y - nb.y);
    const ra = foragingRadius(sa, counts(a).worker), rb = foragingRadius(sb, counts(b).worker);
    if (dist > ra + rb) continue;
    if (rel === 'compete' && rng.chance(0.1 * (sa.aggression + sb.aggression) / 2)) skirmish(a, b, ctx, false);
    if (rel === 'predator' && rng.chance(0.2 * findable(b))) raidBrood(a, b, ctx);
    if (rel === 'prey' && rng.chance(0.2 * findable(a))) raidBrood(b, a, ctx);
    // 奴隷狩り：サムライアリは夏の午後にクロヤマアリを襲う
    if (sa.id === 'polyergus_samurai' && sb.id === 'formica_japonica' && ctx.env.month >= 6 && ctx.env.month <= 8 && rng.chance(0.3)) slaveRaid(a, b, ctx);
    if (sb.id === 'polyergus_samurai' && sa.id === 'formica_japonica' && ctx.env.month >= 6 && ctx.env.month <= 8 && rng.chance(0.3)) slaveRaid(b, a, ctx);
  }
  // 移住（巣が浸水・食料不足）
  for (const c of alive) {
    const n = mainNest(c); if (!n || c.player) continue;
    const sp = speciesOf(c);
    const starving = storeTotal(c.food) < counts(c).adults * 0.05;
    if ((n.flood > 0.7 || (starving && rng.chance(0.05)) || (sp.id === 'pristomyrmex_punctatus' && rng.chance(0.1)) || (sp.id === 'eciton_burchellii' && c.nomadPhase?.phase === 'nomadic')) && rng.chance(0.5)) {
      const nx = Math.max(0.5, Math.min(w.sizeM - 0.5, n.x + rng.range(-3, 3))), ny = Math.max(0.5, Math.min(w.sizeM - 0.5, n.y + rng.range(-3, 3)));
      if (groundAt(w, nx, ny) !== G.Water) {
        n.abandoned = true;
        c.nests = [createNest(ctx.newId(), sp, chooseNestType(sp, w, nx, ny, rng), nx, ny, w, rng, 'established', counts(c).adults)];
        ctx.log({ kind: 'colony', text: `${c.label} が巣を移しました`, colony: c.id });
      }
    }
    // グンタイアリの定住期・移動期（約20日・15日）
    if (sp.id === 'eciton_burchellii') {
      c.nomadPhase ??= { phase: 'statary', since: ctx.now };
      const days = (ctx.now - c.nomadPhase.since) / 1440;
      if (c.nomadPhase.phase === 'statary' && days > 20) c.nomadPhase = { phase: 'nomadic', since: ctx.now };
      else if (c.nomadPhase.phase === 'nomadic' && days > 15) c.nomadPhase = { phase: 'statary', since: ctx.now };
    }
  }
  // 自然な新コロニー（周囲からの結婚飛行で女王が飛来）
  if (rng.chance(0.02 * (w.sizeM / 24)) && alive.filter((c) => !c.player).length < wildCapacity(w.sizeM)) {
    const spp = suitableSpecies(w); const sp = rng.pick(spp);
    if (sp.flightTime !== 'none') {
      const x = rng.range(0.5, w.sizeM - 0.5), y = rng.range(0.5, w.sizeM - 0.5);
      if (groundAt(w, x, y) !== G.Water && roomForColony(s, w.sizeM, x, y)) { const c = makeWildColony(sp, x, y, ctx, 0, rng); c.agg.worker = 0; s.colonies.push(c); }
    }
  }
}

/** 縄張り争い。双方に死傷者。プレイヤーの巣が関わる場合は個体の記録に残す */
export function skirmish(a: Colony, b: Colony, ctx: Ctx, invasion: boolean) {
  const rng = ctx.rng;
  const sa = speciesOf(a), sb = speciesOf(b);
  const pa = Math.max(1, (counts(a).worker + counts(a).major * 3) * Math.pow((sa.massMg.worker[0] + sa.massMg.worker[1]) / 2, 0.6) * (0.5 + sa.aggression) * (sa.sting ? 1.2 : 1));
  const pb = Math.max(1, (counts(b).worker + counts(b).major * 3) * Math.pow((sb.massMg.worker[0] + sb.massMg.worker[1]) / 2, 0.6) * (0.5 + sb.aggression) * (sb.sting ? 1.2 : 1) * (invasion ? 1.3 : 1)); // 防衛側は有利
  // 境界での小競り合い。多くは威嚇で終わり、死者は少数（ゲーム上の設定）
  const scale = Math.min(counts(a).worker, counts(b).worker) * rng.range(0.0005, 0.006);
  const lossA = Math.round(scale * pb / (pa + pb) * 2), lossB = Math.round(scale * pa / (pa + pb) * 2);
  takeLosses(a, lossA, `縄張り争い（${sb.ja}）`, ctx);
  takeLosses(b, lossB, `縄張り争い（${sa.ja}）`, ctx);
  // 勝った側は相手の死骸を食料として持ち帰る
  addFood(a.food, 'carrion', lossB * (sb.massMg.worker[0] + sb.massMg.worker[1]) / 2 * 0.5, `${sb.ja}の死骸`, ctx.now);
  addFood(b.food, 'carrion', lossA * (sa.massMg.worker[0] + sa.massMg.worker[1]) / 2 * 0.5, `${sa.ja}の死骸`, ctx.now);
  if ((a.player || b.player) && (lossA + lossB) > 0) {
    const pl = a.player ? a : b; const other = a.player ? b : a;
    ctx.log({ kind: 'danger', text: `${speciesOf(other).ja}と${invasion ? '巣の防衛戦' : '縄張り争い'}：味方${a.player ? lossA : lossB}匹・相手${a.player ? lossB : lossA}匹が死亡`, colony: pl.id, important: invasion });
    ctx.events.push({ kind: 'invasion', text: `${speciesOf(other).ja}との戦い`, colony: pl.id });
  }
}

export function takeLosses(c: Colony, n: number, cause: string, ctx: Ctx) {
  if (n <= 0) return;
  if (c.detail === 'agg') { const d = Math.min(c.agg.worker, n); c.agg.worker -= d; c.stats.deaths += d; c.stats.deathCauses[cause] = (c.stats.deathCauses[cause] ?? 0) + d; return; }
  const pool = c.ants.filter((a) => a.role === 'guard' || a.role === 'forager' || a.role === 'hunter' || a.role === 'scout');
  for (let i = 0; i < n && pool.length; i++) { const a = pool.splice(ctx.rng.int(0, pool.length - 1), 1)[0]; killAnt(c, a, cause, ctx, '縄張りの境界'); }
}

/**
 * 他のコロニーに見つかりやすさ（0〜1）。働きアリのいない創設中の巣（閉じた部屋や木の穴に女王だけ）は見つからない。
 * 外を歩く働きアリが少ない小さな巣ほど見つかりにくい（ゲーム上の設定）。
 */
export function findable(c: Colony): number {
  const k = counts(c); const w = k.worker + k.major;
  if (w === 0) return 0;
  return Math.min(1, 0.1 + w / 40);
}

/** 幼虫・蛹の略奪 */
export function raidBrood(raider: Colony, victim: Colony, ctx: Ctx) {
  const k = counts(victim); if (k.larvae + k.pupae === 0) return;
  const take = Math.round((k.larvae + k.pupae) * ctx.rng.range(0.05, 0.3));
  let left = take;
  const vs = speciesOf(victim);
  for (const b of victim.brood) if (b.stage !== 'egg' && left > 0) { const t = Math.min(b.count, left); b.count -= t; b.diedTotal += t; left -= t; victim.stats.eggDeaths += t; victim.day.eggDeaths += t; }
  victim.brood = victim.brood.filter((b) => b.count > 0);
  addFood(raider.food, 'prey', take * (vs.massMg.worker[0] + vs.massMg.worker[1]) / 2 * 0.5, `${vs.ja}の幼虫・蛹`, ctx.now);
  takeLosses(victim, Math.round(take * 0.1), `${speciesOf(raider).ja}の襲撃`, ctx);
  if (victim.player) { ctx.log({ kind: 'danger', text: `${speciesOf(raider).ja}に巣を襲われ、幼虫・蛹${take}匹が奪われました`, colony: victim.id, important: true }); ctx.events.push({ kind: 'invasion', text: '巣が襲われた', colony: victim.id }); }
}

/** 奴隷狩り（サムライアリ）：蛹を奪い、羽化した個体が奴隷として働く */
function slaveRaid(raider: Colony, victim: Colony, ctx: Ctx) {
  const k = counts(victim); if (k.pupae === 0) return;
  const take = Math.round(k.pupae * ctx.rng.range(0.2, 0.6));
  let left = take;
  for (const b of victim.brood) if (b.stage === 'pupa' && left > 0) { const t = Math.min(b.count, left); b.count -= t; left -= t; }
  victim.brood = victim.brood.filter((b) => b.count > 0);
  raider.slaves = (raider.slaves ?? 0) + Math.round(take * 0.8);
  if (victim.player || raider.player) ctx.log({ kind: 'danger', text: `サムライアリがクロヤマアリの巣を襲い、蛹${take}匹を奪いました`, colony: victim.player ? victim.id : raider.id, important: true });
}

/** 野生コロニーがプレイヤーの巣へ侵攻する（攻撃的な種・食料不足） */
export function maybeInvade(ctx: Ctx) {
  const { s, rng } = ctx;
  const players = s.colonies.filter((c) => c.player && c.alive);
  for (const p of players) {
    const pn = mainNest(p); if (!pn) continue;
    for (const c of s.colonies) {
      if (!c.alive || c.player) continue;
      const rel = relation(speciesOf(c), speciesOf(p));
      if (rel === 'coexist' || rel === 'same') continue;
      const n = mainNest(c); if (!n) continue;
      const d = Math.hypot(n.x - pn.x, n.y - pn.y);
      const sp = speciesOf(c);
      if (d > foragingRadius(sp, counts(c).worker) * 1.2) continue;
      if (activityLevel(sp, ctx) < 0.3) continue;
      const pw = counts(p).worker + counts(p).major;
      const found = findable(p);
      if (found <= 0) continue;
      const pInv = 0.002 * sp.aggression * Math.min(3, counts(c).worker / Math.max(10, pw)) * found * (ctx.s.mode === 'survival' ? 3 : ctx.s.mode === 'observe' ? 0.5 : 1);
      if (!rng.chance(Math.min(0.05, pInv))) continue;
      if (rel === 'predator' || sp.id === 'eciton_burchellii') raidBrood(c, p, ctx);
      else if (rel === 'parasite' && sp.id === 'polyergus_samurai') slaveRaid(c, p, ctx);
      else skirmish(c, p, ctx, true);
    }
  }
  void forageHour;
}

export { ANT_BY_ID };
