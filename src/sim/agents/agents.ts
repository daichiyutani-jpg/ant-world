/**
 * 個体層：プレイヤーの巣の周り（活動範囲）で、個体ごとに自律行動AI（Utility AI＋状態遷移）を計算する。
 * 活動範囲は巣の位置で決まり、カメラや画質では変わらない（結果が見る場所で変わらないように）。
 * 速すぎる速度（10倍速より上）やスキップ中は止め、生態層の統計計算に任せる。
 */
import type { Sim } from '../engine';
import type { AntRecord, Colony, HuntRecord, PlayerOrder, Tactic } from '../state';
import { EXP_I } from '../state';
import { ANT_BY_ID } from '../data/ants';
import { ORG_BY_ID } from '../data/organisms';
import type { AntSpecies, Organism } from '../data/types';
import { PheromoneGrid, PH } from './pheromone';
import { abilities, legsLost, addLog } from '../colony/ant';
import { killAnt, injure, mainNest, speciesOf, activityLevel } from '../colony/colony';
import { addFood } from '../colony/food';
import { combatRound, fighterOf, preyMass, type PreyState, type PreyStage, STAGE_LABEL, conditionsAt } from '../hunt/hunt';
import { speedOf } from '../time';
import { groundAt, G, heightAt } from '../world/gen';
import { trait, T } from '../colony/genetics';

export type AgentState = 'nest' | 'explore' | 'trail' | 'return' | 'hunt' | 'carry' | 'flee' | 'rest' | 'guard' | 'scout' | 'recruit' | 'rescue' | 'clean' | 'order';
export const STATE_LABEL: Record<AgentState, string> = {
  nest: '巣の中', explore: '餌を探している', trail: 'フェロモンの道をたどっている', return: '巣へ戻っている', hunt: '獲物を攻撃している', carry: '獲物を運んでいる',
  flee: '危険から逃げている', rest: '疲れて休んでいる', guard: '巣の入口を守っている', scout: '偵察している', recruit: '仲間を呼びに戻っている', rescue: '仲間を助けている', clean: '死骸・ごみを運び出している', order: '指示に従って移動している',
};

export interface Agent {
  id: number; x: number; y: number; dir: number; state: AgentState; reason: string;
  carry: number; carryKind: string; target: number; tx: number; ty: number; homeX: number; homeY: number;
  timer: number; walked: number; inside: boolean; chamber: number;
}
export interface OrgAgent { id: number; sp: string; stage: PreyStage; patch: number; x: number; y: number; dir: number; hp: number; restrained: number; state: 'wander' | 'flee' | 'fight' | 'dead' | 'carried' | 'hidden'; engaged: number; carriedMg: number }

interface Fight { id: number; prey: OrgAgent; ps: PreyState; rec: HuntRecord; ants: Set<number>; t: number; reinforced: boolean; carriers: Set<number>; order?: number; tactic: Tactic }

/** 細かく計算する時の上限（端末の負荷を抑える）。画質設定で増減 */
const CAP: Record<string, number> = { low: 80, standard: 160, high: 300, ultra: 500, auto: 160 };

export class AgentLayer {
  sim: Sim;
  ants = new Map<number, Agent>();
  orgs: OrgAgent[] = [];
  fights: Fight[] = [];
  grid: PheromoneGrid | null = null;
  colonyId = 0;
  suspended = false;
  logicActive = false;
  private orgSeq = 1;
  private lastSync = -1;
  constructor(sim: Sim) { this.sim = sim; }

  manages(colId: number): boolean { return this.logicActive && colId === this.colonyId && !this.suspended; }
  suspend() { this.suspended = true; }
  resume() { this.suspended = false; }

  /** 活動範囲（巣を中心にした正方形） */
  region(): { x0: number; y0: number; size: number } {
    const c = this.sim.player(); const n = c ? mainNest(c) : undefined; const w = this.sim.w;
    const size = Math.min(w.sizeM, 12);
    const cx = n?.x ?? w.sizeM / 2, cy = n?.y ?? w.sizeM / 2;
    const x0 = Math.max(0, Math.min(w.sizeM - size, cx - size / 2)), y0 = Math.max(0, Math.min(w.sizeM - size, cy - size / 2));
    return { x0, y0, size };
  }

  private ensureGrid() {
    const r = this.region();
    if (!this.grid || Math.abs(this.grid.x0 - r.x0) > 0.01 || Math.abs(this.grid.y0 - r.y0) > 0.01) this.grid = new PheromoneGrid(r.x0, r.y0, r.size);
  }

  /** ゲーム分 gm だけ進める */
  advance(gm: number) {
    const s = this.sim.s;
    const c = this.sim.player();
    const sp = speedOf(s.speed);
    this.logicActive = !!c && !this.suspended && sp <= speedOf('x10') && !s.pendingStart;
    if (!c) { this.clear(); return; } // 全滅後：前のコロニーの個体を残さない
    if (c.id !== this.colonyId) { this.colonyId = c.id; this.ants.clear(); this.orgs = []; this.fights = []; this.grid = null; }
    this.ensureGrid();
    if (this.suspended && sp <= speedOf('x10')) this.suspended = false;
    const hourKey = Math.floor(s.minute / 60);
    if (hourKey !== this.lastSync) { this.sync(c); this.lastSync = hourKey; }
    let sec = gm * 60;
    if (!this.logicActive) { this.visualOnly(c, Math.min(sec, 30)); return; }
    // 1回の呼び出しで行う手数を抑える（実1秒あたり最大120手程度）
    const maxSteps = 6;
    const dt = Math.max(0.5, sec / maxSteps);
    while (sec > 1e-6) { const d = Math.min(dt, sec); this.step(c, d); sec -= d; }
  }

  /** 生態層の記録と個体層を合わせる（死んだ個体を消す・外に出る個体を足す・生物を区画の数に合わせる） */
  sync(c: Colony) {
    const sp = speciesOf(c); const s = this.sim.s; const rng = this.sim.rng;
    const nest = mainNest(c); if (!nest) return;
    const alive = new Map(c.ants.map((a) => [a.id, a]));
    for (const id of [...this.ants.keys()]) if (!alive.has(id)) this.ants.delete(id);
    const cap = CAP[s.settings.quality] ?? 160;
    const act = activityLevel(sp, this.sim.ctx);
    const outside = c.ants.filter((a) => ['forager', 'hunter', 'scout', 'guard', 'cleaner'].includes(a.role) && a.health > 0.15);
    const want = Math.min(cap, Math.round(outside.length * Math.max(0.05, act)));
    let outNow = [...this.ants.values()].filter((g) => !g.inside).length;
    for (const a of outside) {
      if (outNow >= want) break;
      if (this.ants.has(a.id) && !this.ants.get(a.id)!.inside) continue;
      const g = this.makeAgent(a, nest.x, nest.y, false);
      g.state = a.role === 'guard' ? 'guard' : a.role === 'scout' ? 'scout' : a.role === 'cleaner' ? 'clean' : 'explore';
      g.reason = a.role === 'guard' ? '防衛の役割' : a.role === 'scout' ? '偵察の役割' : a.role === 'cleaner' ? '清掃の役割' : (a.hunger < 0.5 ? '空腹のため餌を探す' : 'コロニーの食料を集める');
      this.ants.set(a.id, g); outNow++;
    }
    // 活動できない時は巣へ戻す
    if (act <= 0.02) for (const g of this.ants.values()) if (!g.inside && g.state !== 'carry') { g.state = 'return'; g.reason = '気温・天気・時間帯が活動に向かない'; }
    // 巣の中の個体（地下断面の表示用）
    const insideCap = Math.min(cap, 200);
    let insideNow = [...this.ants.values()].filter((g) => g.inside).length;
    for (const a of c.ants) {
      if (insideNow >= insideCap) break;
      if (this.ants.has(a.id)) continue;
      if (['forager', 'hunter', 'scout'].includes(a.role) && act > 0.1) continue;
      this.ants.set(a.id, this.makeAgent(a, nest.x, nest.y, true)); insideNow++;
    }
    // 生物（区画の個体数から作る。区画の数を超えない）
    const r = this.region();
    const w = this.sim.w;
    const byKey = new Map<string, number>();
    for (const o of this.orgs) if (o.state !== 'dead') byKey.set(`${o.patch}|${o.sp}|${o.stage}`, (byKey.get(`${o.patch}|${o.sp}|${o.stage}`) ?? 0) + 1);
    this.orgs = this.orgs.filter((o) => {
      if (o.state === 'dead' || o.state === 'carried') return o.engaged > 0;
      const pop = s.patches[o.patch]?.pop[o.sp];
      return !!pop && (pop[o.stage] ?? 0) >= 1;
    });
    let total = this.orgs.length;
    for (let py = Math.floor(r.y0); py < Math.min(w.pn, Math.ceil(r.y0 + r.size)); py++) for (let px = Math.floor(r.x0); px < Math.min(w.pn, Math.ceil(r.x0 + r.size)); px++) {
      const pi = py * w.pn + px; const p = s.patches[pi];
      for (const [id, pop] of Object.entries(p.pop)) {
        const o = ORG_BY_ID[id]; if (!o) continue;
        for (const st of ['a', 'j'] as PreyStage[]) {
          const n = Math.min(Math.floor(pop[st] ?? 0), o.massMg < 1 ? 4 : 2);
          const have = byKey.get(`${pi}|${id}|${st}`) ?? 0;
          for (let i = have; i < n && total < 220; i++) {
            const hidden = o.defenses.includes('hiding') && rng.chance(0.5);
            this.orgs.push({ id: this.orgSeq++, sp: id, stage: st, patch: pi, x: px + rng.next(), y: py + rng.next(), dir: rng.range(0, 6.28), hp: 1, restrained: 0, state: hidden ? 'hidden' : 'wander', engaged: 0, carriedMg: 0 });
            total++;
          }
        }
      }
    }
  }

  private makeAgent(a: AntRecord, nx: number, ny: number, inside: boolean): Agent {
    const rng = this.sim.rng;
    const c = this.sim.player()!; const nest = mainNest(c)!;
    const ch = inside ? this.chamberFor(a, nest) : 0;
    const chObj = nest.chambers.find((x) => x.id === ch);
    return { id: a.id, x: chObj ? chObj.x + rng.range(-0.02, 0.02) : nx + rng.range(-0.05, 0.05), y: chObj ? chObj.y + rng.range(-0.02, 0.02) : ny + rng.range(-0.05, 0.05), dir: rng.range(0, 6.28), state: inside ? 'nest' : 'explore', reason: inside ? roleReason(a) : '', carry: 0, carryKind: '', target: 0, tx: 0, ty: 0, homeX: nx, homeY: ny, timer: 0, walked: 0, inside, chamber: ch };
  }
  private chamberFor(a: AntRecord, nest: NonNullable<ReturnType<typeof mainNest>>): number {
    const want = a.caste === 'queen' || a.caste === 'gamergate' ? 'queen' : a.role === 'nurse' ? (['egg', 'larva', 'pupa'] as const)[a.id % 3] : a.role === 'farmer' ? 'fungus' : a.role === 'digger' ? 'general' : a.health < 0.5 ? 'infirmary' : 'rest';
    const chs = nest.chambers.filter((c) => c.dug >= 1 && !c.collapsed);
    const m = chs.find((c) => c.kind === want) ?? chs.find((c) => c.kind === 'queen') ?? chs[0];
    return m?.id ?? 0;
  }

  /** 1手（dt 秒） */
  private step(c: Colony, dt: number) {
    const sp = speciesOf(c); const rng = this.sim.rng; const grid = this.grid!; const ctx = this.sim.ctx; const w = this.sim.w;
    const nest = mainNest(c); if (!nest) return;
    const recs = new Map(c.ants.map((a) => [a.id, a]));
    const act = activityLevel(sp, ctx);
    const r = this.region();
    for (const g of this.ants.values()) {
      const a = recs.get(g.id); if (!a) continue;
      if (g.inside) { this.insideMove(g, nest, dt); continue; }
      const ab = abilities(a, ctx.now, sp);
      const v = (sp.speedMmS / 1000) * (ab.speed / Math.max(1, Math.log10(sp.speedMmS + 1) * 30)) * (0.5 + 0.5 * act + 0.2) * (1 - legsLost(a) * 0.1);
      const sense = 0.04 + (sp.morph.eye * 0.3 + ab.sense / 200) * 0.25 * ((sp.lengthMm.worker[1]) / 8);
      const toNest = Math.hypot(nest.x - g.x, nest.y - g.y);
      // ── Utility AI：行動の点数を比べる ──
      const alarm = grid.get(PH.alarm, g.x, g.y);
      const bold = trait(a.genome, T.bold);
      if (g.state !== 'hunt' && g.state !== 'carry' && alarm > 3 && bold < 0.5 && rng.chance(0.3)) { g.state = 'flee'; g.reason = '警報フェロモンを感じた'; g.timer = 20; }
      if (g.state === 'explore' || g.state === 'trail' || g.state === 'scout') {
        if (a.fatigue > 0.85) { g.state = 'return'; g.reason = '疲れたので休みに戻る'; }
        else if (a.hunger < 0.2) { g.state = 'return'; g.reason = '空腹で巣へ戻る（仲間から餌をもらう）'; }
        const prey = this.findPrey(g, sense, sp);
        if (prey && sp.huntActs.length > 1 && sp.dietMix.prey + sp.dietMix.carrion > 0.1 && a.role !== 'guard') { this.engage(c, sp, g, a, prey); }
        // 他種の危険な生物
        const danger = this.orgs.find((o) => o.state !== 'dead' && o.state !== 'hidden' && ORG_BY_ID[o.sp].eatsAnts > 0.3 && Math.hypot(o.x - g.x, o.y - g.y) < sense * 1.5);
        if (danger && (g.state as AgentState) !== 'hunt') { g.state = 'flee'; g.reason = `天敵（${ORG_BY_ID[danger.sp].ja}）を避ける`; g.timer = 15; g.dir = Math.atan2(g.y - danger.y, g.x - danger.x); a.exp[EXP_I.avoid] += 0.2; grid.add(PH.alarm, g.x, g.y, 5); }
      }
      switch (g.state) {
        case 'explore': case 'scout': {
          const gr = grid.gradient(PH.trail, g.x, g.y, 0.1);
          if (gr && g.state === 'explore' && rng.chance(0.7)) { g.dir = Math.atan2(gr.dy, gr.dx) + rng.normal(0, 0.3); g.reason = 'フェロモンの道をたどる'; }
          const rec = grid.gradient(PH.recruit, g.x, g.y, 0.15);
          if (rec && (a.role === 'hunter' || a.role === 'forager') && sp.recruit !== 'solo') { g.dir = Math.atan2(rec.dy, rec.dx); g.reason = '動員フェロモンに呼ばれた'; }
          g.dir += rng.normal(0, 0.35) * Math.sqrt(dt);
          // 範囲の外や水には出ない
          const nx = g.x + Math.cos(g.dir) * v * dt, ny = g.y + Math.sin(g.dir) * v * dt;
          if (nx < r.x0 || ny < r.y0 || nx > r.x0 + r.size || ny > r.y0 + r.size || groundAt(w, nx, ny) === G.Water) g.dir += Math.PI * (0.5 + rng.next());
          else { g.x = nx; g.y = ny; g.walked += v * dt; }
          if (g.state === 'scout') a.exp[EXP_I.explore] += 0.002 * dt;
          if (toNest > 3 + ab.stamina / 20 && rng.chance(0.002 * dt)) { g.state = 'return'; g.reason = '遠くまで来たので戻る'; }
          // 死骸・種子・甘露を見つけたら持ち帰る
          if (rng.chance(0.003 * dt)) this.tryPickup(c, sp, g, a);
          break;
        }
        case 'return': case 'recruit': case 'carry': {
          const slow = g.state === 'carry' ? Math.max(0.2, 1 - g.carry / Math.max(0.1, a.massMg * 8)) : 1;
          g.dir = Math.atan2(nest.y - g.y, nest.x - g.x) + rng.normal(0, 0.15);
          g.x += Math.cos(g.dir) * v * slow * dt; g.y += Math.sin(g.dir) * v * slow * dt; g.walked += v * slow * dt;
          if (g.carry > 0) grid.add(PH.trail, g.x, g.y, 2 * (sp.recruit === 'mass' ? 2 : 1)); // 餌を持って帰る時に道しるべを残す
          if (g.state === 'recruit') grid.add(PH.recruit, g.x, g.y, 3);
          if (toNest < 0.06) {
            if (g.carry > 0) {
              addFood(c.food, g.carryKind === 'sugar' ? 'sugar' : g.carryKind === 'seed' ? 'seed' : g.carryKind === 'carrion' ? 'carrion' : 'prey', g.carry, g.carryKind === 'prey' ? '狩りの獲物' : '採集', ctx.now);
              c.stats.foodIn += g.carry; c.day.foodIn += g.carry; a.activity.foodMg += g.carry; a.exp[EXP_I.gather] += 0.3;
              g.carry = 0;
            }
            if (g.state === 'recruit') { this.recruitFromNest(c, g, sp); }
            a.fatigue = Math.max(0, a.fatigue - 0.2);
            g.state = a.fatigue > 0.7 || act < 0.05 ? 'rest' : 'explore'; g.reason = g.state === 'rest' ? '巣で休む' : '再び餌を探しに出る';
            if (g.state === 'rest') { g.inside = true; const nest2 = mainNest(c)!; g.chamber = this.chamberFor(a, nest2); }
          }
          break;
        }
        case 'flee': {
          g.x += Math.cos(g.dir) * v * 1.3 * dt; g.y += Math.sin(g.dir) * v * 1.3 * dt;
          g.timer -= dt; if (g.timer <= 0) { g.state = 'return'; g.reason = '逃げたあと巣へ戻る'; }
          break;
        }
        case 'guard': {
          const ang = rng.range(0, 6.28); const rr = 0.03 + rng.next() * 0.08;
          g.x += (nest.x + Math.cos(ang) * rr - g.x) * 0.1; g.y += (nest.y + Math.sin(ang) * rr - g.y) * 0.1;
          const intr = this.orgs.find((o) => o.state === 'wander' && Math.hypot(o.x - nest.x, o.y - nest.y) < 0.2);
          if (intr) this.engage(c, sp, g, a, intr);
          break;
        }
        case 'clean': {
          if (g.carry <= 0 && c.food.corpses > 0) { c.food.corpses--; g.carry = 0.01; g.carryKind = 'corpse'; g.tx = nest.x + rng.range(-0.6, 0.6); g.ty = nest.y + rng.range(-0.6, 0.6); g.reason = '死骸を巣の外へ運ぶ（衛生）'; }
          if (g.carry > 0) {
            g.dir = Math.atan2(g.ty - g.y, g.tx - g.x); g.x += Math.cos(g.dir) * v * dt; g.y += Math.sin(g.dir) * v * dt;
            if (Math.hypot(g.tx - g.x, g.ty - g.y) < 0.03) { g.carry = 0; g.state = 'return'; g.reason = '片付けを終えて戻る'; a.exp[EXP_I.nurse] += 0.05; }
          } else { g.state = 'explore'; }
          break;
        }
        case 'order': {
          g.dir = Math.atan2(g.ty - g.y, g.tx - g.x); g.x += Math.cos(g.dir) * v * dt; g.y += Math.sin(g.dir) * v * dt;
          if (Math.hypot(g.tx - g.x, g.ty - g.y) < 0.15) { g.state = 'scout'; g.reason = '指示された場所を探索する'; }
          break;
        }
        case 'hunt': case 'rescue': break; // 戦闘処理で動かす
        case 'rest': case 'nest': break;
      }
      a.fatigue = Math.min(1, a.fatigue + 0.00015 * dt * (g.state === 'carry' ? 2 : 1));
      a.activity.walkM += 0;
    }
    this.stepOrgs(dt, sp);
    this.stepFights(c, sp, dt);
    grid.step(dt);
    // 縄張りのにおい（巣の周り）
    grid.add(PH.territory, nest.x, nest.y, 0.5 * dt);
  }

  private insideMove(g: Agent, nest: NonNullable<ReturnType<typeof mainNest>>, dt: number) {
    const ch = nest.chambers.find((c) => c.id === g.chamber);
    if (!ch) return;
    const rng = this.sim.rng;
    const r = ch.r / 100 * 0.8;
    g.dir += rng.normal(0, 0.6) * Math.sqrt(dt);
    const nx = g.x + Math.cos(g.dir) * 0.002 * dt, ny = g.y + Math.sin(g.dir) * 0.002 * dt;
    if (Math.hypot(nx - ch.x, ny - ch.y) < r) { g.x = nx; g.y = ny; } else g.dir += Math.PI;
  }

  private findPrey(g: Agent, sense: number, sp: AntSpecies): OrgAgent | null {
    let best: OrgAgent | null = null, bd = sense;
    const antMass = (sp.massMg.worker[0] + sp.massMg.worker[1]) / 2;
    const maxRatio = sp.recruit === 'mass' ? 1200 : sp.recruit === 'group' ? 180 : 25;
    for (const o of this.orgs) {
      if (o.state !== 'wander' && o.state !== 'flee') continue;
      const og = ORG_BY_ID[o.sp];
      if (og.group === 'bird' || og.eatsAnts > 0.5) continue;
      if (preyMass(og, o.stage) / antMass > maxRatio) continue;
      if (sp.id === 'strumigenys_lewisi' && og.shape !== 'springtail') continue;
      const d = Math.hypot(o.x - g.x, o.y - g.y);
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  }

  /** 獲物を見つけた：攻撃を始め、必要なら仲間を呼ぶ */
  private engage(c: Colony, sp: AntSpecies, g: Agent, a: AntRecord, o: OrgAgent) {
    const ctx = this.sim.ctx; const og = ORG_BY_ID[o.sp];
    let f = this.fights.find((x) => x.prey === o);
    if (!f) {
      const ps: PreyState = { o: og, stage: o.stage, mass: preyMass(og, o.stage), hp: o.hp, restrained: 0, escaped: false, dead: false, fatigue: 0 };
      const cond = conditionsAt(ctx, sp, o.x, o.y, 'standard');
      const rec: HuntRecord = { id: ctx.newId(), t: ctx.now, colony: c.id, prey: o.sp, preyStage: STAGE_LABEL[o.stage], preyMassMg: ps.mass, x: o.x, y: o.y, estSuccess: 0, estLoss: 0, participants: [], survived: [], injured: [], died: [], result: 'ongoing', foodMg: 0, contrib: {}, events: [], mode: 'agent' };
      void cond;
      f = { id: rec.id, prey: o, ps, rec, ants: new Set(), t: 0, reinforced: false, carriers: new Set(), tactic: 'standard' };
      this.fights.push(f);
      o.state = 'fight'; o.engaged = f.id;
      rec.events.push({ t: 0, who: a.id, act: `${og.ja}を発見`, x: o.x, y: o.y });
      const big = ps.mass > ((sp.massMg.worker[0] + sp.massMg.worker[1]) / 2) * 5;
      if (big) {
        ctx.events.push({ kind: 'huntStart', text: `${og.ja}の狩りが始まった`, colony: c.id, x: o.x, y: o.y });
        // 大きな獲物：動員型の種は巣へ仲間を呼びに戻る（フェロモンによる情報伝達）
        if (sp.recruit === 'mass' || sp.recruit === 'group' || sp.recruit === 'tandem') { rec.events.push({ t: 0, who: a.id, act: 'フェロモンで仲間に知らせた', x: g.x, y: g.y }); this.sim.agents.grid?.add(PH.recruit, o.x, o.y, 30); }
      }
    }
    f.ants.add(a.id); if (!f.rec.participants.includes(a.id)) f.rec.participants.push(a.id);
    g.state = 'hunt'; g.target = f.id; g.reason = `${og.ja}（${STAGE_LABEL[o.stage]}）を狩る`;
  }

  private recruitFromNest(c: Colony, g: Agent, sp: AntSpecies) {
    const f = this.fights.find((x) => x.id === g.target); if (!f) return;
    const n = sp.recruit === 'mass' ? 12 : sp.recruit === 'group' ? 5 : 1;
    const cands = c.ants.filter((a) => (a.role === 'forager' || a.role === 'hunter') && a.health > 0.4 && !f.ants.has(a.id)).slice(0, n);
    const nest = mainNest(c)!;
    for (const a of cands) {
      let ag = this.ants.get(a.id);
      if (!ag) { ag = this.makeAgent(a, nest.x, nest.y, false); this.ants.set(a.id, ag); }
      ag.inside = false; ag.state = 'order'; ag.tx = f.prey.x; ag.ty = f.prey.y; ag.reason = '動員されて狩り場へ向かう'; ag.target = f.id;
    }
    f.rec.events.push({ t: f.t, who: g.id, act: `${cands.length}匹の仲間を連れてきた` });
  }

  private tryPickup(c: Colony, sp: AntSpecies, g: Agent, a: AntRecord) {
    const s = this.sim.s; const w = this.sim.w;
    const pi = Math.min(w.pn - 1, Math.max(0, Math.floor(g.y))) * w.pn + Math.min(w.pn - 1, Math.max(0, Math.floor(g.x)));
    const p = s.patches[pi]; if (!p) return;
    const cap = a.massMg * (sp.morph.mand === 'leafcut' ? 4 : 1.5);
    const dm = sp.dietMix;
    if (dm.sugar > 0.2 && p.honeydew + p.nectar > 1) { const m = Math.min(cap * 0.5, p.honeydew + p.nectar); const fr = m / (p.honeydew + p.nectar); p.honeydew -= p.honeydew * fr; p.nectar -= p.nectar * fr; g.carry = m; g.carryKind = 'sugar'; g.reason = '甘露・蜜をそのうにためて運ぶ'; }
    else if (dm.seeds > 0.2 && p.seeds > 1) { const m = Math.min(cap, p.seeds); p.seeds -= m; g.carry = m; g.carryKind = 'seed'; g.reason = '種子を運ぶ'; }
    else if (p.carrion > 1 && dm.carrion + dm.prey > 0.2) { const m = Math.min(cap, p.carrion); p.carrion -= m; g.carry = m; g.carryKind = 'carrion'; g.reason = '死骸を運ぶ'; }
    else return;
    g.state = 'carry';
    void c;
  }

  private stepOrgs(dt: number, sp: AntSpecies) {
    const rng = this.sim.rng; const r = this.region();
    for (const o of this.orgs) {
      if (o.state === 'dead' || o.state === 'carried' || o.state === 'hidden') { if (o.state === 'hidden' && rng.chance(0.001 * dt)) o.state = 'wander'; continue; }
      const og = ORG_BY_ID[o.sp];
      const v = (og.speedMmS / 1000) * (o.stage === 'j' ? 0.5 : 1) * (1 - o.restrained) * (og.activity === 'nocturnal' && this.sim.ctx.env.isDay ? 0.1 : og.activity === 'diurnal' && !this.sim.ctx.env.isDay ? 0.1 : 1);
      if (o.state === 'fight') { o.x += rng.normal(0, 0.002); o.y += rng.normal(0, 0.002); continue; }
      o.dir += rng.normal(0, 0.5) * Math.sqrt(dt);
      const step = Math.min(v * dt, 0.3) * (rng.chance(0.3) ? 1 : 0.2);
      o.x = Math.max(r.x0, Math.min(r.x0 + r.size, o.x + Math.cos(o.dir) * step)); o.y = Math.max(r.y0, Math.min(r.y0 + r.size, o.y + Math.sin(o.dir) * step));
      o.patch = Math.floor(o.y) * this.sim.w.pn + Math.floor(o.x);
    }
    void sp;
  }

  /** 戦闘・解体・運搬 */
  private stepFights(c: Colony, sp: AntSpecies, dt: number) {
    const ctx = this.sim.ctx; const rng = this.sim.rng; const s = this.sim.s;
    const recs = new Map(c.ants.map((a) => [a.id, a]));
    const nest = mainNest(c)!;
    for (const f of [...this.fights]) {
      f.t += dt;
      const o = f.prey;
      // 参加個体を獲物へ寄せる
      const fighters = [] as ReturnType<typeof fighterOf>[];
      for (const id of [...f.ants]) {
        const g = this.ants.get(id); const a = recs.get(id);
        if (!g || !a) { f.ants.delete(id); continue; }
        if (g.state === 'order' && Math.hypot(o.x - g.x, o.y - g.y) < 0.2) g.state = 'hunt';
        if (g.state !== 'hunt' && g.state !== 'carry') continue;
        const d = Math.hypot(o.x - g.x, o.y - g.y);
        const v = sp.speedMmS / 1000;
        if (d > 0.01) { const ang = Math.atan2(o.y - g.y, o.x - g.x); g.dir = ang; const st = Math.min(d - 0.005, v * dt); g.x += Math.cos(ang) * st; g.y += Math.sin(ang) * st; }
        if (d < 0.03 + Math.cbrt(f.ps.mass) * 0.003) fighters.push(fighterOf(a, ctx.now, sp));
      }
      // 動員中の個体も参加者に数える
      for (const g of this.ants.values()) if (g.state === 'order' && g.target === f.id) f.ants.add(g.id);
      if (!f.ps.dead && !f.ps.escaped) {
        if (fighters.length && f.t % 1 < dt + 1e-6) {
          const cond = conditionsAt(ctx, sp, o.x, o.y, f.tactic);
          const ev = combatRound(fighters, f.ps, sp, cond, rng, f.t);
          for (const e of ev) { f.rec.events.push({ t: f.t, who: e.who, act: e.act, x: o.x, y: o.y }); if (e.who > 0) f.rec.contrib[e.who] = (f.rec.contrib[e.who] ?? 0) + 1; }
          o.restrained = f.ps.restrained; o.hp = f.ps.hp;
          for (const ft of fighters) {
            const a = recs.get(ft.id)!;
            if (ft.hp <= 0) { f.rec.died.push(a.id); f.ants.delete(a.id); this.ants.delete(a.id); killAnt(c, a, `狩猟中の反撃（${f.ps.o.ja}）`, ctx, '狩り場'); this.grid?.add(PH.alarm, o.x, o.y, 20); }
            else if (ft.hp < a.health - 0.15) { injure(c, a, rng.pick(['leg', 'antenna', 'mandible', 'body'] as const), `${f.ps.o.ja}の反撃`, ctx); if (!f.rec.injured.includes(a.id)) f.rec.injured.push(a.id); }
          }
          // 苦戦：増援を呼ぶ
          if (!f.reinforced && f.t > 20 && f.ps.hp > 0.5 && sp.huntActs.includes('recruit')) {
            f.reinforced = true; this.grid?.add(PH.recruit, o.x, o.y, 50);
            const g0 = this.ants.get([...f.ants][0]); if (g0) { g0.state = 'recruit'; g0.reason = '増援を呼びに巣へ戻る'; }
            f.rec.events.push({ t: f.t, who: 0, act: 'フェロモンで増援を要請した', x: o.x, y: o.y });
          }
          // 自動撤退
          const lost = f.rec.died.length;
          if (lost >= Math.max(2, f.rec.participants.length * Math.max(0.3, c.policy.maxRisk * 1.5))) { f.rec.result = 'retreat'; f.rec.events.push({ t: f.t, who: 0, act: '被害が大きく撤退した' }); this.endFight(c, f, false); continue; }
        }
        // 獲物の逃走（押さえ込まれていなければ動く）
        if (f.ps.escaped) { f.rec.result = 'escaped'; o.state = 'flee'; o.engaged = 0; this.endFight(c, f, false); continue; }
        if (!fighters.length && f.t > 60) { f.rec.result = 'fail'; o.state = 'wander'; o.engaged = 0; this.endFight(c, f, false); continue; }
      } else if (f.ps.dead) {
        // 仕留めた → 解体・運搬（大きい獲物は複数で運ぶ）
        if (o.state !== 'carried') {
          o.state = 'carried'; o.carriedMg = f.ps.mass * 0.85;
          f.rec.events.push({ t: f.t, who: 0, act: f.ps.mass > 30 ? '獲物を解体して運び始めた' : '獲物を運び始めた', x: o.x, y: o.y });
          const pop = s.patches[o.patch]?.pop[o.sp]; if (pop) pop[o.stage] = Math.max(0, pop[o.stage] - 1);
        }
        const carriers = [...f.ants].map((id) => this.ants.get(id)).filter((g): g is Agent => !!g);
        const capSum = carriers.reduce((s2, g) => s2 + (recs.get(g.id)?.massMg ?? 1) * 6, 0);
        const v = (sp.speedMmS / 1000) * Math.min(1, capSum / Math.max(0.01, o.carriedMg)) * 0.6;
        const ang = Math.atan2(nest.y - o.y, nest.x - o.x);
        o.x += Math.cos(ang) * v * dt; o.y += Math.sin(ang) * v * dt;
        for (const g of carriers) { g.state = 'carry'; g.reason = '仲間と獲物を巣へ運ぶ'; g.x = o.x + Math.cos(g.id) * 0.01; g.y = o.y + Math.sin(g.id) * 0.01; this.grid?.add(PH.trail, g.x, g.y, 1); }
        if (Math.hypot(nest.x - o.x, nest.y - o.y) < 0.08 || f.t > 3600) {
          addFood(c.food, 'prey', o.carriedMg, f.ps.o.ja, ctx.now);
          c.stats.foodIn += o.carriedMg; c.day.foodIn += o.carriedMg; f.rec.foodMg = o.carriedMg;
          f.rec.result = 'success'; f.rec.events.push({ t: f.t, who: 0, act: '巣へ搬入し、仲間に分配した', x: nest.x, y: nest.y });
          this.endFight(c, f, true);
        }
      }
    }
  }

  private endFight(c: Colony, f: Fight, ok: boolean) {
    const ctx = this.sim.ctx; const s = this.sim.s;
    const recs = new Map(c.ants.map((a) => [a.id, a]));
    this.fights.splice(this.fights.indexOf(f), 1);
    f.prey.engaged = 0;
    if (ok) f.prey.state = 'dead';
    c.stats.hunts++; c.day.hunts++; s.huntSummary.n++;
    if (ok) { c.stats.huntOk++; c.day.huntOk++; s.huntSummary.ok++; }
    c.stats.huntLoss += f.rec.died.length;
    for (const id of f.rec.participants) {
      const a = recs.get(id); if (!a) continue;
      if (!f.rec.survived.includes(id)) f.rec.survived.push(id);
      a.hunts.n++; if (ok) { a.hunts.success++; a.hunts.contribution += f.rec.contrib[id] ?? 0; }
      a.exp[EXP_I.hunt] += 2; if (f.rec.participants.length > 2) a.exp[EXP_I.groupHunt] += 2; a.exp[EXP_I.team] += 0.5;
      a.expPrey[f.prey.sp] = (a.expPrey[f.prey.sp] ?? 0) + 1;
      addLog(a, ctx.now, `${f.ps.o.ja}の狩り：${ok ? '成功' : f.rec.result === 'retreat' ? '撤退' : '失敗'}`);
      const g = this.ants.get(id); if (g) { g.state = ok ? 'return' : 'explore'; g.reason = ok ? '狩りを終えて戻る' : '狩りに失敗し、また探す'; }
    }
    s.hunts.push(f.rec); if (s.hunts.length > 100) s.hunts.shift();
    if (f.ps.mass > 20) ctx.log({ kind: 'hunt', text: `${f.ps.o.ja}（${f.rec.preyStage}）の狩り：${ok ? `成功（${f.rec.foodMg.toFixed(0)}mg）` : f.rec.result === 'retreat' ? '撤退' : '失敗'}・参加${f.rec.participants.length}匹`, colony: c.id });
  }

  /** 表示だけの簡易移動（高速時） */
  private visualOnly(c: Colony, sec: number) {
    const rng = this.sim.rng; const nest = mainNest(c); if (!nest) return;
    for (const g of this.ants.values()) {
      if (g.inside) continue;
      g.dir += rng.normal(0, 0.5);
      g.x += Math.cos(g.dir) * 0.01 * sec; g.y += Math.sin(g.dir) * 0.01 * sec;
      if (Math.hypot(g.x - nest.x, g.y - nest.y) > 3) g.dir = Math.atan2(nest.y - g.y, nest.x - g.x);
    }
  }

  /** 指示を個体層で扱えるか（範囲内なら扱う） */
  handlesOrder(o: PlayerOrder): boolean {
    if (!this.manages(o.colony)) return false;
    const r = this.region();
    if (o.x < r.x0 || o.y < r.y0 || o.x > r.x0 + r.size || o.y > r.y0 + r.size) return false;
    const c = this.sim.player(); if (!c) return false;
    const sp = speciesOf(c);
    if (o.kind === 'scout' || o.kind === 'expedition' || o.kind === 'hunt' || o.kind === 'attack') {
      if ((o as PlayerOrder & { _started?: boolean })._started) {
        // 指示した個体がみな戻れば完了
        const busy = [...this.ants.values()].some((g) => g.target === -o.id && (g.state === 'order' || g.state === 'scout'));
        if (!busy || this.sim.s.minute - o.t > 6 * 60) { o.status = 'done'; o.note ??= '指示を実行した'; }
        return true;
      }
      (o as PlayerOrder & { _started?: boolean })._started = true;
      const members = o.squad ? c.squads.find((q) => q.id === o.squad)?.members ?? [] : o.ants ?? [];
      const pool = members.length ? c.ants.filter((a) => members.includes(a.id)) : c.ants.filter((a) => a.role === (o.kind === 'scout' || o.kind === 'expedition' ? 'scout' : 'hunter') || a.role === 'forager').slice(0, o.count ?? 6);
      const nest = mainNest(c)!;
      for (const a of pool) {
        let g = this.ants.get(a.id); if (!g) { g = this.makeAgent(a, nest.x, nest.y, false); this.ants.set(a.id, g); }
        g.inside = false; g.state = 'order'; g.tx = o.x; g.ty = o.y; g.target = -o.id; g.reason = o.kind === 'scout' ? '偵察の指示' : '狩猟の指示で狩り場へ向かう';
      }
      if (o.kind === 'hunt' || o.kind === 'attack') {
        const tgt = this.orgs.find((x) => (x.state === 'wander' || x.state === 'hidden') && (!o.target || x.sp === o.target) && Math.hypot(x.x - o.x, x.y - o.y) < o.r);
        if (tgt && pool[0]) { this.engage(c, sp, this.ants.get(pool[0].id)!, pool[0], tgt); const f = this.fights.find((x) => x.prey === tgt); if (f) { f.order = o.id; f.tactic = o.tactic ?? 'standard'; for (const a of pool) { f.ants.add(a.id); f.rec.participants.includes(a.id) || f.rec.participants.push(a.id); const g = this.ants.get(a.id)!; g.target = f.id; } } }
      }
      return true;
    }
    if (o.kind === 'retreat') { for (const g of this.ants.values()) if (!g.inside && g.state !== 'carry') { g.state = 'return'; g.reason = '撤退の指示'; } for (const f of [...this.fights]) if (!f.ps.dead) { f.rec.result = 'retreat'; this.endFight(c, f, false); } o.status = 'done'; return true; }
    if (o.kind === 'reinforce') { for (const f of this.fights) { this.grid?.add(PH.recruit, f.prey.x, f.prey.y, 50); const g = this.ants.get([...f.ants][0] ?? -1); if (g) { g.state = 'recruit'; } } o.status = 'done'; o.note = this.fights.length ? '狩り場へ増援を送った' : '進行中の狩りがない'; return true; }
    return false;
  }

  /** 個体層を空にする（全滅・再出発の時） */
  clear() { this.colonyId = -1; this.ants.clear(); this.orgs = []; this.fights = []; this.grid = null; }

  /** 描画・画面に送るデータ */
  snapshot() {
    const c = this.sim.player();
    if (!c && this.ants.size) this.clear();
    const nest = c ? mainNest(c) : undefined;
    const recs = new Map((c?.ants ?? []).map((a) => [a.id, a]));
    const ants = [...this.ants.values()].map((g) => {
      const a = recs.get(g.id);
      return { id: g.id, x: g.x, y: g.y, z: g.inside ? (nest?.chambers.find((ch) => ch.id === g.chamber)?.z ?? 0) / 100 : heightAt(this.sim.w, g.x, g.y) / 100, dir: g.dir, st: g.state, inside: g.inside, carry: g.carry > 0, caste: a?.caste ?? 'worker', size: a?.sizeMm ?? 3, legs: a?.injuries.legs ?? 0, ant: a?.injuries.antennae ?? 0, fav: !!a?.fav, reason: g.reason };
    });
    const orgs = this.orgs.filter((o) => o.state !== 'dead' && o.state !== 'hidden').map((o) => ({ id: o.id, sp: o.sp, stage: o.stage, x: o.x, y: o.y, z: heightAt(this.sim.w, o.x, o.y) / 100, dir: o.dir, st: o.state, hp: o.hp }));
    return { ants, orgs, fights: this.fights.map((f) => ({ id: f.id, prey: f.prey.sp, x: f.prey.x, y: f.prey.y, n: f.ants.size, hp: f.ps.hp, dead: f.ps.dead })), region: this.region(), active: this.logicActive };
  }
}

function roleReason(a: AntRecord): string {
  return ({ nurse: '卵・幼虫・蛹の世話をする', forager: '巣で休んでいる', hunter: '巣で休んでいる', digger: '巣を掘り広げる', guard: '巣を守る', cleaner: '巣の掃除をする', scout: '巣で休んでいる', farmer: '菌園・アブラムシの世話をする', reserve: '待機している', reproductive: a.caste === 'queen' ? '産卵する' : '巣にとどまる' } as const)[a.role];
}

export { ANT_BY_ID, type Organism };
