/**
 * 時間を進める司令塔。生態層は1ゲーム時間ごと、個体層（agents）はその間を細かい刻みで計算する。
 * スキップ・不在中の計算は生態層だけを進め、活動報告を集計する。
 */
import type { GameState, AwayReport, Colony } from './state';
import { generateWorld, type World } from './world/gen';
import { Rng } from './rng';
import type { Ctx } from './ctx';
import { setIdGen, makeLogger } from './ctx';
import { envAt, rollDay, DISASTER_LABEL } from './world/climate';
import { MIN_PER_DAY, speedOf } from './time';
import { stepColonyHour, dailyColony, rollDailyStats, counts, speciesOf, mainNest } from './colony/colony';
import { dailyRepro, maybeNuptialFlight } from './colony/repro';
import { stepWildHour, dailyWild, maybeInvade, territoryAround, foragingRadius } from './ecology/wild';
import { dailyEcology, moveVisitors } from './ecology/populations';
import { modeScale } from './newgame';
import { processOrders } from './orders';
import { AgentLayer } from './agents/agents';
import { storeTotal } from './colony/food';
import { nestVolume } from './colony/nest';

export interface StepResult { stopped?: string; slowdown?: boolean; events: Ctx['events'] }

export class Sim {
  s: GameState;
  w: World;
  rng: Rng;
  agents: AgentLayer;
  private logger: ReturnType<typeof makeLogger>;
  ctx: Ctx;

  constructor(s: GameState, w?: World) {
    this.s = s;
    this.w = w ?? generateWorld(s.seedText, s.mapSize, s.climate as World['climate']);
    this.rng = new Rng(s.rng);
    setIdGen(() => s.nextId++);
    this.logger = makeLogger(s);
    this.ctx = {
      s, w: this.w, rng: this.rng, env: envAt(s.climateState, this.w.climate, s.minute, s.startDoy), now: s.minute, day: Math.floor(s.minute / MIN_PER_DAY),
      newId: () => s.nextId++, log: (e) => this.logger(this.s.minute, e), events: [], agentManaged: (id) => this.agents.manages(id), mortalityScale: modeScale(s.mode),
    };
    this.agents = new AgentLayer(this);
  }

  /** 乱数の状態をセーブ用に書き戻す */
  sync() { this.s.rng = this.rng.state(); }

  player(): Colony | undefined { return this.s.colonies.find((c) => c.id === this.s.activeColony && c.alive) ?? this.s.colonies.find((c) => c.player && c.alive); }

  private refreshCtx() {
    const s = this.s;
    this.ctx.now = s.minute; this.ctx.day = Math.floor(s.minute / MIN_PER_DAY);
    this.ctx.env = envAt(s.climateState, this.w.climate, s.minute, s.startDoy);
    this.ctx.mortalityScale = modeScale(s.mode);
  }

  /** 1ゲーム時間を計算する（s.minute は時の境目にある前提） */
  hour() {
    const s = this.s; const ctx = this.ctx;
    this.refreshCtx();
    const day = ctx.day;
    if (s.climateState.day !== day) {
      if (s.climateState.day >= 0) this.daily();
      const started = rollDay(s.climateState, this.w.climate, day, s.startDoy, this.rng, this.w.humanLevel, this.w.sizeM);
      for (const k of started) {
        const important = k !== 'trampling';
        ctx.log({ kind: 'disaster', text: `${DISASTER_LABEL[k]}が起きました`, important });
        if (important) ctx.events.push({ kind: 'disaster', text: DISASTER_LABEL[k] });
        s.lastDisasters.push({ kind: k, day }); if (s.lastDisasters.length > 50) s.lastDisasters.shift();
      }
      this.refreshCtx();
    }
    for (const c of s.colonies) {
      if (!c.alive) continue;
      if (c.detail === 'full') stepColonyHour(c, ctx); else stepWildHour(c, ctx);
      maybeNuptialFlight(c, ctx);
    }
    maybeInvade(ctx);
    moveVisitors(s.visitors, ctx);
    processOrders(this);
    this.checkPlayerExtinct();
    s.minute += 60;
  }

  private daily() {
    const s = this.s; const ctx = this.ctx;
    dailyEcology(ctx);
    for (const c of s.colonies) {
      if (!c.alive) continue;
      if (c.detail === 'full') dailyColony(c, ctx);
      dailyRepro(c, ctx);
      rollDailyStats(c, ctx);
    }
    dailyWild(ctx);
    // プレイヤーの縄張りは採餌範囲（巣からの距離）で決まる。偵察・探索で広がる
    for (const c of s.colonies.filter((x) => x.player && x.alive)) {
      const n = mainNest(c); if (!n) continue;
      const k = counts(c);
      const r = foragingRadius(speciesOf(c), k.worker + k.major) * (1 + Math.min(1, c.ants.filter((a) => a.role === 'scout').length / 20));
      const own = new Set(c.territory);
      for (const p of territoryAround(this.w, n.x, n.y, r)) { own.add(p); s.patches[p].explored = Math.min(1, s.patches[p].explored + 0.2); }
      c.territory = [...own];
      // 野生コロニーの縄張りと重なる区画は dailyWild で整理済み
    }
    // 死んだ野生コロニーの記録は残し、計算からは外す
    if (s.colonies.length > 80) s.colonies = s.colonies.filter((c) => c.alive || c.player || ctx.now - c.founded < 30 * MIN_PER_DAY);
    s.ecoDay = ctx.day;
  }

  private checkPlayerExtinct() {
    const s = this.s;
    const pl = s.colonies.filter((c) => c.player);
    if (pl.length && !pl.some((c) => c.alive) && !s.pendingStart) {
      if (!this.ctx.events.some((e) => e.kind === 'playerExtinct')) this.ctx.events.push({ kind: 'playerExtinct', text: 'すべてのコロニーが全滅しました' });
    }
    if (!s.colonies.some((c) => c.id === s.activeColony && c.alive)) { const n = s.colonies.find((c) => c.player && c.alive); if (n) s.activeColony = n.id; }
  }

  /**
   * 現実の経過秒だけ進める（速度に応じて）。戻り値は停止すべき出来事など。
   * 個体層は speed が実時間〜10倍速の範囲で細かく計算し、それより速い時は表示用の簡易移動だけにする。
   */
  advanceReal(realSec: number): StepResult {
    const gm = speedOf(this.s.speed) * realSec;
    return this.advanceMinutes(gm, true);
  }

  advanceMinutes(gm: number, withAgents: boolean): StepResult {
    const s = this.s;
    this.ctx.events = [];
    let left = gm;
    let guard = 0;
    while (left > 1e-9 && guard++ < 100000) {
      const toHour = 60 - (s.minute % 60);
      const step = Math.min(left, toHour);
      if (withAgents) this.agents.advance(step);
      s.minute += step; left -= step;
      if (Math.abs(s.minute % 60) < 1e-6 || Math.abs((s.minute % 60) - 60) < 1e-6) {
        s.minute = Math.round(s.minute);
        s.minute -= 60; this.hour();
        if (this.stopRequested()) break;
      }
    }
    this.sync();
    const stop = this.ctx.events.find((e) => s.settings.autoPause[e.kind] !== false && ['queenDeath', 'favDeath', 'invasion', 'flight', 'disaster', 'playerExtinct', 'huntStart', 'disease'].includes(e.kind) && s.settings.autoPause[e.kind]);
    const slow = this.ctx.events.some((e) => e.kind === 'huntStart') && s.settings.huntSlowdown;
    return { stopped: stop?.text, slowdown: slow, events: this.ctx.events };
  }

  private stopRequested(): boolean {
    return this.ctx.events.some((e) => this.s.settings.autoPause[e.kind] && e.kind !== 'huntStart');
  }

  /**
   * スキップ（翌日・1週間・1か月・1年・日時指定）と不在中の計算。生態層だけを1時間刻みで進める。
   * onProgress で進み具合を返す。maxHours で1回の呼び出しの計算量を抑え、続きは次の呼び出しで行う。
   */
  skipChunk(targetMin: number, report: AwayReport, maxHours = 24 * 14, stopOnEvents = true): { done: boolean; stopped?: string } {
    const s = this.s;
    const before = this.snapshotCounters();
    let n = 0;
    this.ctx.events = [];
    this.agents.suspend();
    while (s.minute + 60 <= targetMin + 1e-6 && n < maxHours) {
      s.minute = Math.floor(s.minute / 60) * 60;
      this.hour(); n++;
      for (const e of this.ctx.events) if (e.kind === 'disaster') report.disasters.push(e.text);
      if (stopOnEvents && this.ctx.events.some((e) => e.kind === 'queenDeath' || e.kind === 'playerExtinct')) { this.accumulate(report, before); this.sync(); return { done: true, stopped: this.ctx.events.find((e) => e.kind === 'queenDeath' || e.kind === 'playerExtinct')!.text }; }
      this.ctx.events = this.ctx.events.filter((e) => e.kind !== 'disaster');
    }
    this.accumulate(report, before);
    this.sync();
    return { done: s.minute + 60 > targetMin + 1e-6 };
  }

  private snapshotCounters() {
    const pl = this.s.colonies.filter((c) => c.player);
    const sum = (f: (c: Colony) => number) => pl.reduce((a, c) => a + f(c), 0);
    return {
      eggs: sum((c) => c.stats.eggs), hatched: sum((c) => c.stats.hatched), eclosed: sum((c) => c.stats.eclosed), deaths: sum((c) => c.stats.deaths), injuries: sum((c) => c.stats.injuries),
      hunts: sum((c) => c.stats.hunts), huntOk: sum((c) => c.stats.huntOk), foodIn: sum((c) => c.stats.foodIn), foodOut: sum((c) => c.stats.foodOut),
      vol: sum((c) => c.nests.reduce((a, n) => a + nestVolume(n), 0)), diseases: this.s.log.filter((l) => l.kind === 'disease').length, inv: this.s.log.filter((l) => l.kind === 'danger').length, logLen: this.s.chronicle.length,
    };
  }
  private accumulate(r: AwayReport, b: ReturnType<Sim['snapshotCounters']>) {
    const a = this.snapshotCounters();
    r.eggs += a.eggs - b.eggs; r.hatched += a.hatched - b.hatched; r.eclosed += a.eclosed - b.eclosed; r.deaths += a.deaths - b.deaths; r.injuries += a.injuries - b.injuries;
    r.hunts += a.hunts - b.hunts; r.huntOk += a.huntOk - b.huntOk; r.foodIn += a.foodIn - b.foodIn; r.foodOut += a.foodOut - b.foodOut; r.nestGrowth += a.vol - b.vol;
    r.diseases += Math.max(0, a.diseases - b.diseases); r.invasions += Math.max(0, a.inv - b.inv);
    for (const e of this.s.chronicle.slice(b.logLen)) if (r.events.length < 40) r.events.push(e.text);
    r.toMin = this.s.minute;
    const pc = this.player();
    if (pc) {
      const q = pc.ants.filter((x) => x.caste === 'queen' || x.caste === 'gamergate');
      r.queen = q.length ? q.map((x) => `${x.name ?? '#' + x.id}：健康${Math.round(x.health * 100)}%・満腹${Math.round(x.hunger * 100)}%`).join(' / ') : '女王はいません';
    } else r.queen = 'コロニーがありません';
  }

  static newReport(from: number, realMs: number, limited: boolean): AwayReport {
    return { fromMin: from, toMin: from, realMs, limited, eggs: 0, hatched: 0, eclosed: 0, deaths: 0, injuries: 0, hunts: 0, huntOk: 0, foodIn: 0, foodOut: 0, nestGrowth: 0, diseases: 0, invasions: 0, disasters: [], queen: '', events: [] };
  }

  colonySummary(c: Colony) {
    const k = counts(c);
    return { ...k, food: storeTotal(c.food) };
  }
}
