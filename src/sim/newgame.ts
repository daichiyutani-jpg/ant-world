/**
 * 新しいゲームを作る。種類・女王の能力・遺伝・健康・開始季節はシードから決まる（同じシードなら同じ。再抽選の機能はない）。
 * 開始方法によっては、その習性を持つ種だけが選ばれる（例：結婚飛行をしない種は「結婚飛行から開始」に選ばれない）。
 */
import type { AntSpecies } from './data/types';
import { ANT_BY_ID } from './data/ants';
import type { Colony, GameState, Mode, StartMethod, Settings, PendingStart } from './state';
import { SAVE_VERSION, emptyStats } from './state';
import { generateWorld, type MapSize, type World, groundAt, G, patchIndex } from './world/gen';
import { newClimateState, envAt, rollDay } from './world/climate';
import { Rng, hashSeed } from './rng';
import { initPatches } from './ecology/populations';
import { suitableSpecies, defaultPolicy, seedWildColonies, territoryAround, foragingRadius } from './ecology/wild';
import { randomGenome } from './colony/genetics';
import { makeAnt } from './colony/ant';
import { createNest, chooseNestType } from './colony/nest';
import { emptyStore, addFood } from './colony/food';
import { mate, foreignMales } from './colony/repro';
import type { Ctx } from './ctx';
import { setIdGen, makeLogger } from './ctx';
import { MIN_PER_DAY } from './time';

export interface NewGameOptions {
  seedText: string; mapSize: MapSize; mode: Mode; start: StartMethod; tutorial: boolean;
  startPoint: { x: number; y: number } | null; slotId: string; slotName: string;
}

/** 開始方法ごとに選べる種（実際にその始まり方をする種だけ） */
export function compatible(sp: AntSpecies, start: StartMethod): boolean {
  const indep = sp.founding === 'claustral' || sp.founding === 'semi-claustral';
  if (start === 'queen' || start === 'capture') return indep || (sp.founding === 'gamergate' && sp.queenSystem !== 'queenless');
  if (start === 'flight') return sp.flightTime !== 'none' && (indep || sp.founding === 'gamergate') && sp.queenSystem !== 'queenless';
  return true;
}

export function defaultSettings(tutorial: boolean): Settings {
  return {
    autoPause: { queenDeath: true, favDeath: true, invasion: true, flight: true, disaster: true, playerExtinct: true, huntStart: false, disease: false },
    huntSlowdown: true, realtimeLink: true, awayMaxDays: 30, awayProgress: 'limited', quality: 'auto', sound: true, tutorial, growth: 4,
  };
}

export interface Preview { world: World; species: AntSpecies; queen: { sizeMm: number; health: number; traits: number[]; lifespanYears: number }; startDoy: number; season: string; point: { x: number; y: number }; note: string }

function pickSpecies(w: World, start: StartMethod, rng: Rng): AntSpecies {
  const spp = suitableSpecies(w).filter((s) => compatible(s, start));
  const all = spp.length ? spp : suitableSpecies(w);
  return rng.pick(all.length ? all : [ANT_BY_ID.lasius_japonicus]);
}

function validPoint(w: World, sp: AntSpecies, x: number, y: number): boolean {
  if (x < 0.3 || y < 0.3 || x > w.sizeM - 0.3 || y > w.sizeM - 0.3) return false;
  const g = groundAt(w, x, y);
  if (g === G.Water) return false;
  if ((g === G.Road || g === G.Building) && !sp.nests.includes('building')) return false;
  return true;
}
export function randomPoint(w: World, sp: AntSpecies, rng: Rng): { x: number; y: number } {
  for (let i = 0; i < 300; i++) {
    const x = rng.range(1, w.sizeM - 1), y = rng.range(1, w.sizeM - 1);
    const hab = w.habitat[patchIndex(w, x, y)];
    if (validPoint(w, sp, x, y) && (sp.habitats.includes(hab) || i > 200)) return { x, y };
  }
  return { x: w.sizeM / 2, y: w.sizeM / 2 };
}

/** 開始前の確認用（世界・種・女王の情報）。createGame と同じ乱数の順で作るので結果は一致する */
export function preview(o: NewGameOptions): Preview {
  const w = generateWorld(o.seedText, o.mapSize);
  const rng = new Rng(hashSeed(o.seedText + '|start|' + o.start));
  const sp = pickSpecies(w, o.start, rng);
  const startDoy = rng.int(0, 364);
  const qg = randomGenome(rng, true, 12);
  const health = rng.range(0.7, 1);
  const pr = new Rng(hashSeed(o.seedText + '|point'));
  const point = o.startPoint && validPoint(w, sp, o.startPoint.x, o.startPoint.y) ? o.startPoint : randomPoint(w, sp, pr);
  const q = makeAnt({ id: 0, sp, col: 0, caste: 'queen', sex: 'F', mother: 0, father: 0, gen: 0, born: 0, genome: qg, nutrition: 1, rng: new Rng(1) });
  const mo = ['冬', '冬', '春', '春', '春', '夏', '夏', '夏', '秋', '秋', '秋', '冬'];
  const month = Math.floor(startDoy / 30.5);
  return { world: w, species: sp, queen: { sizeMm: q.sizeMm, health, traits: qg.a.map((v, i) => (v + qg.b![i]) / 2), lifespanYears: sp.lifespan.queenYears }, startDoy, season: mo[Math.min(11, month)], point, note: sp.queenSystem === 'queenless' ? 'この種には女王がいません。働きアリが産卵します。' : '' };
}

export function createGame(o: NewGameOptions): GameState {
  const pv = preview(o);
  const w = pv.world; const sp = pv.species;
  const rng = new Rng(hashSeed(o.seedText + '|start|' + o.start));
  // preview と同じ順に乱数を進める
  pickSpecies(w, o.start, rng); rng.int(0, 364);
  const qg = randomGenome(rng, true, 12); const health = rng.range(0.7, 1);
  const s: GameState = {
    version: SAVE_VERSION, slotId: o.slotId, slotName: o.slotName, createdReal: Date.now(), savedReal: Date.now(),
    seedText: o.seedText, mapSize: o.mapSize, climate: w.climate, mode: o.mode, start: o.start, startDoy: pv.startDoy,
    minute: 8 * 60, speed: 'x1', rng: rng.state(), nextId: 1, climateState: newClimateState(), colonies: [], activeColony: 0,
    patches: initPatches(w, o.seedText), visitors: [], trees: w.trees.map((t) => ({ id: t.id, aphids: Math.round(rng.range(0, 60)), alive: true, growth: 0.5 })),
    graveyard: [], memorials: [], hunts: [], huntSummary: { n: 0, ok: 0 }, log: [], chronicle: [], notices: [], discoveries: [], orders: [],
    settings: defaultSettings(o.tutorial), tutorialStep: o.tutorial ? 0 : -1, awayReport: null, lastDisasters: [], ecoDay: 0, wildSeq: 0, extinctions: 0,
  };
  setIdGen(() => s.nextId++);
  const logger = makeLogger(s);
  const ctx: Ctx = {
    s, w, rng, env: envAt(s.climateState, w.climate, s.minute, s.startDoy), now: s.minute, day: 0, newId: () => s.nextId++,
    log: (e) => logger(s.minute, e), events: [], agentManaged: () => false, mortalityScale: modeScale(o.mode),
  };
  rollDay(s.climateState, w.climate, 0, s.startDoy, rng, w.humanLevel, w.sizeM);
  ctx.env = envAt(s.climateState, w.climate, s.minute, s.startDoy);
  seedWildColonies(ctx, rng, sp.id, pv.point);
  if (o.start === 'capture' || o.start === 'flight') {
    s.pendingStart = makePending(o.start, w, pv.point, rng, s.minute);
    // 女王の情報は保持しておき、完了時にプレイヤーのコロニーを作る
    (s.pendingStart as PendingStart & { queen?: unknown }).queen = { genome: qg, health, sp: sp.id };
    ctx.log({ kind: 'player', text: o.start === 'capture' ? '野生の女王アリを探しています。地図の候補地点を調べてください。' : '結婚飛行が始まりました。交尾の相手を選び、着地する場所を決めてください。', important: true });
  } else {
    const c = createPlayerColony(ctx, sp, o.start, pv.point, qg, health);
    s.activeColony = c.id;
  }
  s.rng = rng.state();
  return s;
}

export function modeScale(m: Mode): number { return m === 'survival' ? 1.8 : m === 'observe' ? 0.7 : 1; }

function makePending(kind: 'capture' | 'flight', w: World, p: { x: number; y: number }, rng: Rng, t: number): PendingStart {
  if (kind === 'capture') {
    const queenCandidates = Array.from({ length: 4 }, () => ({ x: Math.max(0.5, Math.min(w.sizeM - 0.5, p.x + rng.range(-4, 4))), y: Math.max(0.5, Math.min(w.sizeM - 0.5, p.y + rng.range(-4, 4))), found: false }));
    return { kind, phase: 'search', queenCandidates, x: p.x, y: p.y, sinceMin: t };
  }
  return { kind, phase: 'flight', x: p.x, y: p.y, sinceMin: t };
}

/** プレイヤーのコロニーを作る（開始方法に応じた規模・齢・食料） */
export function createPlayerColony(ctx: Ctx, sp: AntSpecies, start: StartMethod, p: { x: number; y: number }, qg: ReturnType<typeof randomGenome>, health: number, chosenMates?: { id: number; genome: ReturnType<typeof randomGenome> }[]): Colony {
  const { s, w, rng } = ctx;
  const id = ctx.newId();
  const size = start === 'established' ? 100 : start === 'small' ? 10 : 0;
  const type = chooseNestType(sp, w, p.x, p.y, rng);
  const tree = w.trees.find((t) => Math.hypot(t.x - p.x, t.y - p.y) < 1.2);
  const nest = createNest(ctx.newId(), sp, type, p.x, p.y, w, rng, size >= 10 ? 'established' : 'founding', Math.max(1, size), type === 'leaf-weave' || type === 'live-wood' ? tree?.id : undefined);
  const c: Colony = {
    id, sp: sp.id, player: true, label: `${sp.ja}のコロニー`, founded: s.minute, alive: true, detail: 'full', ants: [],
    agg: { worker: 0, major: 0, male: 0, gyne: 0, ageMeanDays: 0, health: 1 }, brood: [], food: emptyStore(), nests: [nest], territory: [],
    aphidTrees: [], policy: defaultPolicy(true), squads: [], stats: emptyStats(), day: emptyStats(), daily: [], monthly: [], lastHuntAt: 0,
  };
  if (s.mode === 'observe') c.policy.autoAll = true;
  const queenAge = start === 'flight' ? 0 : start === 'queen' || start === 'capture' ? 1 : start === 'small' ? 90 : 400;
  if (sp.queenSystem === 'queenless' && sp.workerRepro === 'thelytoky') {
    // アミメアリ：女王はいない。働きアリだけで始まる
  } else {
    const caste = sp.queenSystem === 'queenless' ? 'gamergate' : 'queen';
    const q = makeAnt({ id: ctx.newId(), sp, col: id, caste, sex: 'F', mother: 0, father: 0, gen: 0, born: s.minute, genome: qg, nutrition: 1, rng, ageDays: queenAge });
    q.health = health;
    mate(q, chosenMates?.length ? chosenMates : foreignMales(ctx, sp.multiMating ? 6 : 2), sp.multiMating, ctx, chosenMates?.map((m) => m.id));
    if (start === 'flight' || start === 'queen' || start === 'capture') q.massMg *= 1.0; // 創設期の蓄え
    c.ants.push(q);
    if (sp.queenSystem === 'polygyne' && size >= 10) {
      for (let i = 0; i < (size >= 100 ? 4 : 1); i++) { const q2 = makeAnt({ id: ctx.newId(), sp, col: id, caste: 'queen', sex: 'F', mother: 0, father: 0, gen: 0, born: s.minute, genome: randomGenome(rng, true, 12), nutrition: 1, rng, ageDays: rng.range(30, 300) }); mate(q2, foreignMales(ctx, 2), sp.multiMating, ctx); c.ants.push(q2); }
    }
  }
  const nWorkers = sp.queenSystem === 'queenless' && start !== 'small' && start !== 'established' ? 8 : size;
  const mother = c.ants[0];
  for (let i = 0; i < nWorkers; i++) {
    const g = mother?.mates?.length ? (() => { const m = mother.mates![0]; const a = randomGenome(rng, true, 12); a.marks = [...mother.genome.marks.slice(0, 4), ...m.genome.marks.slice(0, 4)]; return a; })() : randomGenome(rng, true, 12);
    const major = sp.soldier && rng.chance(0.12);
    const a = makeAnt({ id: ctx.newId(), sp, col: id, caste: major ? 'major' : 'worker', sex: 'F', mother: mother?.id ?? 0, father: mother?.mates?.[0]?.id ?? 0, gen: 1, born: s.minute, genome: g, nutrition: rng.range(0.6, 1), rng, ageDays: rng.range(1, Math.min(200, sp.lifespan.workerDays * 0.6)) });
    a.role = rng.pick(['nurse', 'forager', 'digger', 'forager', 'cleaner', 'scout'] as const);
    if (sp.huntActs.length > 2 && sp.dietMix.prey > 0.3 && rng.chance(0.3)) a.role = 'hunter';
    c.ants.push(a);
  }
  if (sp.founding === 'slave-maker' && size > 0) c.slaves = Math.round(size * 2.5);
  if (sp.founding === 'temp-parasite' && size > 0 && size < 100) c.hostWorkers = Math.round(size * 1.5);
  if (sp.founding === 'temp-parasite' && size === 0) c.hostWorkers = 15; // 宿主の巣に入り込んだ直後の状態から始まる
  if (size > 0) {
    addFood(c.food, 'sugar', size * 3, '初期の蓄え', s.minute);
    addFood(c.food, 'prey', size * 1.5, '初期の蓄え', s.minute);
    if (sp.dietMix.seeds > 0.3) addFood(c.food, 'seed', size * 5, '初期の蓄え', s.minute);
    if (sp.nests.includes('fungus')) c.food.fungusGarden = size * 20;
    // 卵・幼虫・蛹
    for (const st of ['egg', 'larva', 'pupa'] as const) c.brood.push({ id: ctx.newId(), stage: st, count: Math.round(size * (st === 'egg' ? 0.3 : 0.25)), laid: s.minute - (st === 'egg' ? 2 : st === 'larva' ? 15 : 30) * MIN_PER_DAY, progress: ctx.rng.range(0, 0.6), mother: mother?.id ?? 0, sex: 'F', fertilized: true, nutrition: st === 'pupa' ? 0.9 : st === 'larva' ? 0.4 : 0, gyneTarget: false, diedTotal: 0 });
  } else if (sp.founding === 'temp-parasite') {
    addFood(c.food, 'sugar', 20, '宿主の蓄え', s.minute);
  }
  c.territory = territoryAround(w, p.x, p.y, foragingRadius(sp, Math.max(5, size)));
  c.aphidTrees = sp.tendsAphids ? w.trees.filter((t) => Math.hypot(t.x - p.x, t.y - p.y) < foragingRadius(sp, Math.max(5, size)) + 1).slice(0, 3).map((t) => t.id) : [];
  for (const pi of c.territory) s.patches[pi].explored = Math.max(s.patches[pi].explored, 0.6);
  s.colonies.push(c);
  ctx.log({ kind: 'colony', text: `${sp.ja}（${sp.sci}）の${startText(start)}。場所：${w.habitat[patchIndex(w, p.x, p.y)]}`, colony: c.id, important: true });
  return c;
}

function startText(st: StartMethod): string {
  return ({ queen: '女王アリ1匹から始まりました', small: '小さなコロニー（約10匹）から始まりました', established: 'コロニー（約100匹）から始まりました', capture: '捕まえた女王アリから始まりました', flight: '結婚飛行を終えた女王アリが巣作りを始めました' } as const)[st];
}

export { hashSeed };
