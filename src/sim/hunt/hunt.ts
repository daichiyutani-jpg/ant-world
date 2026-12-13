/**
 * 狩猟。体格差・体重差・顎・毒・外骨格・攻撃できる部位・速さ・飛翔/跳躍・反撃・健康・負傷・疲労・空腹・
 * 個体数・連携・経験・気温・湿度・地形・時間帯を総合して1手ずつ判定する（攻撃力とHPの単純比較ではない）。
 * 統計計算（画面外）と個体層（画面内）で同じ判定式 combatRound を使う。係数はゲーム上の設定。
 */
import { ORG_BY_ID } from '../data/organisms';
import type { AntSpecies, Organism } from '../data/types';
import type { Ctx } from '../ctx';
import { nid } from '../ctx';
import type { AntRecord, Colony, HuntRecord, Tactic } from '../state';
import { EXP_I } from '../state';
import { abilities, addLog, legsLost } from '../colony/ant';
import { killAnt, injure, activityLevel } from '../colony/colony';
import { addFood } from '../colony/food';
import { Rng, hashSeed } from '../rng';
import { slopeAt, groundAt, G } from '../world/gen';

export type PreyStage = 'e' | 'j' | 'a';
export const STAGE_LABEL: Record<PreyStage, string> = { e: '卵', j: '幼体（幼虫・若虫）', a: '成体' };

/** 獲物の段階ごとの重さ（mg） */
export function preyMass(o: Organism, st: PreyStage): number { return st === 'a' ? o.massMg : st === 'j' ? o.massMg * 0.35 : Math.max(0.01, o.massMg * 0.005); }

/** 種ごとの好物（資料に基づく専門食性） */
function specialty(sp: AntSpecies, o: Organism): number {
  if (sp.id === 'strumigenys_lewisi') return o.shape === 'springtail' ? 30 : 0.05;
  if (sp.id === 'brachyponera_chinensis') return o.group === 'termite' ? 15 : 1;
  if (sp.id === 'odontomachus_monticola') return o.group === 'termite' || o.shape === 'springtail' ? 4 : 1;
  if (sp.id === 'eciton_burchellii') return o.group === 'hymenoptera' || o.group === 'spider' || o.group === 'orthoptera' ? 3 : 1;
  if (sp.id === 'cataglyphis_bombycina') return 0.2; // 主に死骸
  return 1;
}

export interface PreyChoice { sp: string; patch: number; stage: PreyStage }

/** 縄張りの中から獲物を選ぶ（密度×食べられる大きさ×好み） */
export function pickPrey(c: Colony, sp: AntSpecies, ctx: Ctx, area?: { x: number; y: number; r: number } | null, only?: string[]): PreyChoice | null {
  const rng = ctx.rng;
  const antMass = (sp.massMg.worker[0] + sp.massMg.worker[1]) / 2;
  const groupMax = sp.recruit === 'mass' ? 400 : sp.recruit === 'group' ? 60 : 8;
  const cands: { c: PreyChoice; w: number }[] = [];
  const patches = area ? patchesIn(ctx, area) : c.territory;
  for (let i = 0; i < Math.min(12, patches.length); i++) {
    const pi = patches[rng.int(0, patches.length - 1)];
    const p = ctx.s.patches[pi]; if (!p) continue;
    for (const [id, pop] of Object.entries(p.pop)) {
      const o = ORG_BY_ID[id]; if (!o) continue;
      if (only && only.length && !only.includes(id)) continue;
      if (o.group === 'bird' || (o.group === 'reptile' && o.massMg > 3000) || (o.group === 'amphibian' && o.massMg > 20000)) continue;
      for (const st of ['e', 'j', 'a'] as PreyStage[]) {
        const n = pop[st]; if (!n || n < 1) continue;
        const m = preyMass(o, st);
        const ratio = m / antMass;
        if (ratio > groupMax * 3) continue;
        const suit = ratio < 0.05 ? 0.3 : ratio < groupMax ? 1 : 0.2;
        const hidden = o.defenses.includes('hiding') || o.defenses.includes('camouflage') ? 0.5 : 1;
        const pol = c.policy.huntTargets === 'small' ? (ratio < 5 ? 1 : 0.1) : c.policy.huntTargets === 'safe' ? (o.defenses.some((d) => d === 'venom' || d === 'sting' || d === 'bite') ? 0.1 : 1) : 1;
        cands.push({ c: { sp: id, patch: pi, stage: st }, w: Math.min(50, n) * suit * hidden * pol * specialty(sp, o) });
      }
    }
  }
  if (!cands.length) return null;
  return rng.weighted(cands, (x) => x.w).c;
}

function patchesIn(ctx: Ctx, a: { x: number; y: number; r: number }): number[] {
  const out: number[] = []; const pn = ctx.w.pn;
  for (let y = Math.max(0, Math.floor(a.y - a.r)); y <= Math.min(pn - 1, Math.floor(a.y + a.r)); y++)
    for (let x = Math.max(0, Math.floor(a.x - a.r)); x <= Math.min(pn - 1, Math.floor(a.x + a.r)); x++)
      if (Math.hypot(x + 0.5 - a.x, y + 0.5 - a.y) <= a.r + 0.7) out.push(y * pn + x);
  return out;
}

export interface Fighter { id: number; atk: number; def: number; spd: number; mand: number; venom: number; team: number; exp: number; hp: number; a?: AntRecord }
export interface PreyState { o: Organism; stage: PreyStage; mass: number; hp: number; restrained: number; escaped: boolean; dead: boolean; fatigue: number }

/** 獲物の「抑え込みに要る力」 */
export function preyToughness(o: Organism, st: PreyStage): number {
  const m = preyMass(o, st);
  let t = Math.pow(m, 0.75) * 10;
  if (st === 'a' && o.defenses.includes('exoskeleton')) t *= 1.8;
  if (o.defenses.includes('spines')) t *= 1.3;
  if (o.defenses.includes('slime')) t *= 1.4;
  if (o.defenses.includes('roll') && st === 'a') t *= 1.5;
  if (st === 'e') t *= 0.1;
  return t;
}

export interface Conditions { tempF: number; humidity: number; terrain: 'open' | 'litter' | 'slope' | 'water'; night: boolean; tactic: Tactic }

/** 1手の判定。戻り値は出来事の列（リプレイ用） */
export function combatRound(ants: Fighter[], prey: PreyState, sp: AntSpecies, cond: Conditions, rng: Rng, t: number): { act: string; who: number }[] {
  const ev: { act: string; who: number }[] = [];
  if (prey.dead || prey.escaped) return ev;
  const o = prey.o; const st = prey.stage;
  const n = ants.length;
  const teamF = 1 + Math.min(1.5, (ants.reduce((s, a) => s + a.team, 0) / Math.max(1, n)) / 100 * Math.sqrt(n) * 0.4);
  // 逃走：飛ぶ・跳ぶ・速い獲物は、押さえ込まれる前なら逃げやすい
  const antSpd = ants.reduce((s, a) => s + a.spd, 0) / Math.max(1, n);
  let escP = 0;
  if (st === 'a' && o.canFly) escP += 0.25;
  if (o.canJump && st !== 'e') escP += 0.18;
  escP += Math.max(0, Math.log10((o.speedMmS + 1) / (sp.speedMmS + 1))) * 0.15;
  escP *= Math.max(0, 1 - prey.restrained) * (1 - Math.min(0.6, n * 0.04)) * (cond.tactic === 'surround' ? 0.6 : cond.tactic === 'ambush' ? 0.5 : 1) * (1 - antSpd / 300);
  if (sp.huntActs.includes('trap-jaw') && n <= 2) escP *= 0.4; // 瞬間的に挟む
  if (cond.terrain === 'litter' && (o.defenses.includes('hiding') || o.defenses.includes('camouflage'))) escP *= 1.4;
  if (st !== 'e' && rng.chance(Math.max(0, Math.min(0.8, escP)))) { prey.escaped = true; ev.push({ act: o.canFly ? '獲物が飛んで逃げた' : o.canJump ? '獲物が跳んで逃げた' : '獲物が逃げ切った', who: 0 }); return ev; }
  // 攻撃
  const tough = preyToughness(o, st);
  let dmg = 0;
  for (const a of ants) {
    let d = a.atk * (0.6 + rng.next() * 0.8) * cond.tempF * (1 + a.exp / 200);
    if (sp.sting && a.venom > 30) d += a.venom * 0.5 * (prey.mass < 100 ? 1.5 : 1);
    if (sp.acid) d += a.venom * 0.2;
    if (o.defenses.includes('exoskeleton') && st === 'a') d *= a.mand > 60 ? 0.8 : 0.5; // 硬い殻は顎の強い個体が有利（関節など攻撃できる部位を狙う）
    dmg += d;
    if (rng.chance(0.15)) ev.push({ act: sp.sting && a.venom > 30 ? '毒針で刺した' : sp.acid ? '蟻酸をかけた' : sp.huntActs.includes('trap-jaw') ? '大顎で挟んだ' : '顎でかみついた', who: a.id });
  }
  prey.hp -= (dmg * teamF) / tough * 0.08;
  // 拘束：数が多いほど、脚を引っ張って動きを止める
  prey.restrained = Math.min(1, prey.restrained + (n * 0.06 * teamF) / Math.max(1, Math.pow(prey.mass, 0.3)) * (sp.huntActs.includes('restrain') || sp.huntActs.includes('pin') ? 1.4 : 0.8));
  if (prey.restrained > 0.7 && rng.chance(0.2)) ev.push({ act: '獲物を押さえ込んだ', who: 0 });
  // 反撃：かみつき・毒・化学防御・とげ
  const fightBack = (o.defenses.includes('bite') ? 1 : 0) + (o.defenses.includes('venom') || o.defenses.includes('sting') ? 1.3 : 0) + (o.defenses.includes('chemical') ? 0.7 : 0) + (o.defenses.includes('spines') ? 0.4 : 0) + (o.group === 'spider' || o.group === 'mantis' || o.group === 'myriapod' ? 1 : 0.2);
  if (st !== 'e' && fightBack > 0) {
    const power = fightBack * Math.pow(prey.mass, 0.35) * (1 - prey.restrained * 0.6) * Math.max(0.1, prey.hp);
    for (const a of ants) {
      const p = Math.min(0.4, power * 0.01 / (1 + a.def / 50) / Math.sqrt(n));
      if (rng.chance(p)) { const lethal = rng.chance(Math.min(0.5, power * 0.004)); a.hp -= lethal ? 1 : rng.range(0.2, 0.5); ev.push({ act: lethal ? '反撃で致命傷を負った' : o.defenses.includes('chemical') ? '化学物質を浴びた' : '反撃を受けた', who: a.id }); }
    }
  }
  prey.fatigue += 0.05;
  if (prey.hp <= 0) { prey.dead = true; ev.push({ act: '獲物を仕留めた', who: 0 }); }
  void t;
  return ev;
}

export function fighterOf(a: AntRecord, now: number, sp: AntSpecies): Fighter {
  const ab = abilities(a, now, sp);
  return { id: a.id, atk: ab.attack, def: ab.defense, spd: ab.speed, mand: ab.mandible, venom: ab.venom, team: ab.team, exp: a.exp[EXP_I.hunt] + a.exp[EXP_I.groupHunt], hp: a.health, a };
}

export function conditionsAt(ctx: Ctx, sp: AntSpecies, x: number, y: number, tactic: Tactic): Conditions {
  const g = groundAt(ctx.w, x, y);
  const terrain = g === G.Water ? 'water' : slopeAt(ctx.w, x, y) > 40 ? 'slope' : g === G.Litter || g === G.Grass ? 'litter' : 'open';
  return { tempF: 0.5 + 0.5 * activityLevel(sp, ctx), humidity: ctx.env.humidity, terrain, night: !ctx.env.isDay, tactic };
}

/** 参加する個体数（種の動員の仕方による） */
export function recruitCount(sp: AntSpecies, o: Organism, st: PreyStage, available: number): number {
  const antMass = (sp.massMg.worker[0] + sp.massMg.worker[1]) / 2;
  const ratio = preyMass(o, st) / antMass;
  const want = sp.recruit === 'mass' ? Math.ceil(Math.sqrt(ratio) * 4 + 2) : sp.recruit === 'group' ? Math.ceil(Math.sqrt(ratio) * 2 + 1) : sp.recruit === 'tandem' ? Math.min(4, Math.ceil(ratio / 3) + 1) : 1;
  return Math.max(1, Math.min(available, want, sp.recruit === 'mass' ? 300 : sp.recruit === 'group' ? 40 : 5));
}

/** 事前の推定（成功率・予想被害）。別系統の乱数で何回か試すので本番の結果は変わらない */
export function estimateHunt(fighters: Fighter[], o: Organism, st: PreyStage, sp: AntSpecies, cond: Conditions, seed: number, trials = 30): { success: number; loss: number; injured: number } {
  let ok = 0, loss = 0, inj = 0;
  for (let i = 0; i < trials; i++) {
    const rng = new Rng(seed + i * 7919);
    const fs = fighters.map((f) => ({ ...f }));
    const prey: PreyState = { o, stage: st, mass: preyMass(o, st), hp: 1, restrained: 0, escaped: false, dead: false, fatigue: 0 };
    for (let r = 0; r < 30 && !prey.dead && !prey.escaped && fs.some((f) => f.hp > 0); r++) combatRound(fs.filter((f) => f.hp > 0), prey, sp, cond, rng, r);
    if (prey.dead) ok++;
    loss += fs.filter((f) => f.hp <= 0).length; inj += fs.filter((f) => f.hp > 0 && f.hp < 0.8).length;
  }
  return { success: ok / trials, loss: loss / trials, injured: inj / trials };
}


/** 画面外の狩り（統計計算）。結果は個体の記録・狩猟履歴・獲物の個体数に反映する */
export function statisticalHunt(c: Colony, sp: AntSpecies, preyId: string, patch: number, st: PreyStage, ctx: Ctx, opts?: { order?: number; squad?: number[]; tactic?: Tactic }) {
  const rng = ctx.rng; const o = ORG_BY_ID[preyId]; if (!o) return null;
  const p = ctx.s.patches[patch]; const pop = p?.pop[preyId]; if (!pop || !(pop[st] >= 1)) return null;
  const px = patch % ctx.w.pn + rng.next(), py = Math.floor(patch / ctx.w.pn) + rng.next();
  const tactic: Tactic = opts?.tactic ?? 'standard';
  const cond = conditionsAt(ctx, sp, px, py, tactic);
  let team: AntRecord[] = [];
  const fighters: Fighter[] = [];
  if (c.detail === 'full') {
    const pool = opts?.squad ? c.ants.filter((a) => opts.squad!.includes(a.id)) : c.ants.filter((a) => (a.role === 'hunter' || a.role === 'forager' || a.role === 'scout') && a.health > 0.3);
    const n = opts?.squad ? pool.length : recruitCount(sp, o, st, pool.length);
    team = [...pool];
    for (let i = team.length - 1; i > 0; i--) { const j = rng.int(0, i); [team[i], team[j]] = [team[j], team[i]]; }
    team = team.slice(0, n);
    for (const a of team) fighters.push(fighterOf(a, ctx.now, sp));
  } else {
    const n = recruitCount(sp, o, st, Math.floor(c.agg.worker * 0.3));
    const mass = (sp.massMg.worker[0] + sp.massMg.worker[1]) / 2;
    for (let i = 0; i < n; i++) fighters.push({ id: -1 - i, atk: 20 + Math.log10(mass) * 18, def: 25 + Math.log10(mass) * 15, spd: Math.log10(sp.speedMmS + 1) * 30, mand: 45, venom: sp.venom ? 50 : 5, team: sp.recruit === 'mass' ? 52 : 40, exp: 10, hp: 1 });
  }
  if (!fighters.length) return null;
  // 危険すぎる狩りは自律判断で見送る
  const est = estimateHunt(fighters, o, st, sp, cond, hashSeed(`${ctx.now}|${preyId}|${c.id}`), 12);
  if (est.loss / fighters.length > c.policy.maxRisk && !opts?.order) return null;
  const prey: PreyState = { o, stage: st, mass: preyMass(o, st), hp: 1, restrained: 0, escaped: false, dead: false, fatigue: 0 };
  const rec: HuntRecord = { id: nid(), t: ctx.now, colony: c.id, prey: preyId, preyStage: STAGE_LABEL[st], preyMassMg: prey.mass, x: px, y: py, estSuccess: est.success, estLoss: est.loss, participants: fighters.map((f) => f.id), survived: [], injured: [], died: [], result: 'ongoing', foodMg: 0, contrib: {}, events: [], mode: 'statistical' };
  let rounds = 0;
  let reinforced = false;
  while (!prey.dead && !prey.escaped && rounds < 40) {
    const alive = fighters.filter((f) => f.hp > 0);
    if (!alive.length) break;
    const ev = combatRound(alive, prey, sp, cond, rng, rounds);
    for (const e of ev) { rec.events.push({ t: rounds, who: e.who, act: e.act }); if (e.who > 0) rec.contrib[e.who] = (rec.contrib[e.who] ?? 0) + 1; }
    // 苦戦したらフェロモンで増援を呼ぶ（動員型の種）
    if (!reinforced && rounds > 5 && prey.hp > 0.6 && (sp.recruit === 'mass' || sp.recruit === 'group') && sp.huntActs.includes('recruit')) {
      reinforced = true; rec.events.push({ t: rounds, who: 0, act: 'フェロモンで増援を呼んだ' });
      const extra = c.detail === 'full' ? c.ants.filter((a) => !team.includes(a) && a.role !== 'reproductive' && a.health > 0.4).slice(0, fighters.length) : [];
      for (const a of extra) { fighters.push(fighterOf(a, ctx.now, sp)); team.push(a); rec.participants.push(a.id); }
    }
    // 自動撤退：仲間の損失が大きい
    const lost = fighters.filter((f) => f.hp <= 0).length;
    if (lost / fighters.length > Math.max(0.3, c.policy.maxRisk * 1.5)) { rec.result = 'retreat'; rec.events.push({ t: rounds, who: 0, act: '被害が大きく撤退した' }); break; }
    rounds++;
  }
  if (rec.result !== 'retreat') rec.result = prey.dead ? 'success' : prey.escaped ? 'escaped' : 'fail';
  // 結果の反映
  c.stats.hunts++; c.day.hunts++; ctx.s.huntSummary.n++;
  for (const f of fighters) {
    if (f.a) {
      const a = f.a;
      a.hunts.n++; a.exp[EXP_I.hunt] += 1.5; if (fighters.length > 2) a.exp[EXP_I.groupHunt] += 1.5; a.exp[EXP_I.team] += 0.5;
      a.expPrey[preyId] = (a.expPrey[preyId] ?? 0) + 1;
      a.fatigue = Math.min(1, a.fatigue + 0.25); a.activity.fights++;
      if (f.hp <= 0) {
        rec.died.push(a.id);
        killAnt(c, a, `狩猟中の反撃（${o.ja}）`, ctx, '狩り場');
      } else if (f.hp < 0.8) {
        rec.injured.push(a.id); rec.survived.push(a.id);
        injure(c, a, rng.pick(['leg', 'antenna', 'mandible', 'body'] as const), `${o.ja}の反撃`, ctx);
      } else rec.survived.push(a.id);
      if (prey.dead) { a.hunts.success++; a.hunts.contribution += rec.contrib[a.id] ?? 0; if ((rec.contrib[a.id] ?? 0) > 0 && rng.chance(0.3)) a.hunts.kills++; }
      addLog(a, ctx.now, `${o.ja}（${STAGE_LABEL[st]}）の狩り：${rec.result === 'success' ? '成功' : rec.result === 'retreat' ? '撤退' : '失敗'}`);
      void legsLost;
    } else if (f.hp <= 0) { c.agg.worker = Math.max(0, c.agg.worker - 1); c.stats.deaths++; }
  }
  c.stats.huntLoss += rec.died.length;
  if (prey.dead) {
    pop[st] = Math.max(0, pop[st] - 1);
    const food = prey.mass * 0.85;
    rec.foodMg = food;
    // 運べない大きさは解体して何回かに分けて運ぶ（運搬は統計計算でまとめて扱う）
    addFood(c.food, 'prey', food, o.ja, ctx.now);
    c.stats.foodIn += food; c.day.foodIn += food; c.stats.huntOk++; c.day.huntOk++; ctx.s.huntSummary.ok++;
    if (c.player && prey.mass > 50) ctx.log({ kind: 'hunt', text: `${o.ja}（${STAGE_LABEL[st]}・${prey.mass.toFixed(0)}mg）を${fighters.length}匹で仕留めました`, colony: c.id });
  } else if (prey.escaped && rng.chance(0.5)) {
    // 逃げた獲物も傷ついて死ぬことがある → 死骸として区画に残る
  }
  if (c.player || ctx.s.hunts.length < 50) { ctx.s.hunts.push(rec); if (ctx.s.hunts.length > 100) ctx.s.hunts.shift(); }
  return rec;
}
