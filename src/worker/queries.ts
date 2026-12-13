/**
 * 画面が必要とするデータ（問い合わせ）と、プレイヤーの操作（アクション）。
 * シミュレーションの状態は Worker の中だけにあり、画面はここを通して読む・変える。
 */
import type { Sim } from '../sim/engine';
import type { AntRecord, Colony, PlayerOrder, Role, Tactic, Squad, ChamberKind, ColonyPolicy, Settings } from '../sim/state';
import { CASTE_LABEL, ROLE_LABEL, EXP_LABEL, TACTIC_LABEL } from '../sim/state';
import { ANT_BY_ID } from '../sim/data/ants';
import { ORG_BY_ID, ORGANISMS } from '../sim/data/organisms';
import { counts, speciesOf, mainNest, nestTemp, activityLevel, chamberName, firstWorkerEta, tunnelRadiusCm } from '../sim/colony/colony';
import { abilities, overall, temperament, ageDays, expCap, legsLost, antennaeLost, ABILITY_KEYS, ABILITY_LABEL, addLog } from '../sim/colony/ant';
import { genomeSummary, relatedness, homozygosity, TRAITS, isDiploidMale } from '../sim/colony/genetics';
import { storeTotal, storeFill, FOOD_LABEL } from '../sim/colony/food';
import { nestVolume, volPerAnt, planChamber, chamberVolumeCm3, entranceCount, excavatedVolume } from '../sim/colony/nest';
import { estimateHunt, fighterOf, conditionsAt, preyMass, STAGE_LABEL, type PreyStage } from '../sim/hunt/hunt';
import { totalOrganisms } from '../sim/ecology/populations';
import { WEATHER_LABEL, DISASTER_LABEL } from '../sim/world/climate';
import { calendar, formatCal, SEASON_LABEL } from '../sim/time';
import { foundFromGyne } from '../sim/colony/repro';
import { flightMales, chooseMates, searchCandidate, land } from '../sim/startflow';
import { PH_LABEL } from '../sim/agents/pheromone';
import { STATE_LABEL } from '../sim/agents/agents';
import { hashSeed } from '../sim/rng';
import { patchIndex } from '../sim/world/gen';
import { createPlayerColony, randomPoint } from '../sim/newgame';
import { randomGenome } from '../sim/colony/genetics';
import { suitableSpecies } from '../sim/ecology/wild';

const r1 = (v: number) => Math.round(v * 10) / 10;
const pct = (v: number) => Math.round(v * 100);

function col(sim: Sim, id?: number): Colony | undefined {
  return sim.s.colonies.find((c) => c.id === (id ?? sim.s.activeColony)) ?? sim.player();
}
function antById(sim: Sim, id: number): { a: AntRecord; c: Colony; dead: boolean } | null {
  for (const c of sim.s.colonies) { const a = c.ants.find((x) => x.id === id); if (a) return { a, c, dead: false }; }
  const m = sim.s.memorials.find((x) => x.id === id);
  if (m) { const c = sim.s.colonies.find((x) => x.id === m.col); return c ? { a: m, c, dead: true } : null; }
  return null;
}
function antName(a: AntRecord) { return a.name ?? `${CASTE_LABEL[a.caste].replace(/（.*）/, '')}#${a.id}`; }

/** 画面上部（HUD）に毎秒送る要約 */
export function hud(sim: Sim) {
  const s = sim.s; const c = col(sim);
  const cal = calendar(s.minute, s.startDoy);
  const env = sim.ctx.env;
  const k = c ? counts(c) : null;
  return {
    t: s.minute, cal: formatCal(cal), year: cal.year, month: cal.month, day: cal.day, hour: cal.hour, season: sim.w.climate === 'tropical' ? (cal.month >= 5 && cal.month <= 10 ? '雨季' : '乾季') : SEASON_LABEL[cal.season],
    speed: s.speed, weather: WEATHER_LABEL[s.climateState.weather], tempC: r1(env.tempC), humidity: Math.round(env.humidity), isDay: env.isDay, light: env.light,
    colony: c ? { id: c.id, label: c.label, sp: c.sp, spJa: speciesOf(c).ja, alive: c.alive, ...k!, food: r1(storeTotal(c.food)), nestT: r1(nestTemp(c, sim.ctx)), act: r1(activityLevel(speciesOf(c), sim.ctx)), firstWorkerDays: c.alive ? firstWorkerEta(c, sim.ctx) : null } : null,
    unread: s.notices.filter((n) => !n.read).length, pending: s.pendingStart ? { kind: s.pendingStart.kind, phase: s.pendingStart.phase } : null,
    mode: s.mode, slotName: s.slotName, tutorialStep: s.tutorialStep, settings: s.settings, disasters: s.climateState.events.map((e) => DISASTER_LABEL[e.kind]),
    players: s.colonies.filter((x) => x.player).length,
    alivePlayers: s.colonies.filter((x) => x.player && x.alive).length,
  };
}

/** ホーム画面 */
function home(sim: Sim) {
  const c = col(sim); if (!c) return null;
  const sp = speciesOf(c); const k = counts(c); const n = mainNest(c);
  const fill = storeFill(c.food, k.adults * (sp.massMg.worker[0] + sp.massMg.worker[1]) / 2, k.larvae * (sp.massMg.worker[0] + sp.massMg.worker[1]) / 2, k.queen * sp.massMg.queen);
  const queens = c.ants.filter((a) => a.caste === 'queen' || a.caste === 'gamergate');
  return {
    sp: { id: sp.id, ja: sp.ja, sci: sp.sci }, label: c.label, alive: c.alive, counts: k, slaves: c.slaves ?? 0, hostWorkers: c.hostWorkers ?? 0,
    food: { total: r1(storeTotal(c.food)), carb: pct(Math.min(1, fill.carb)), prot: pct(Math.min(1, fill.prot)) },
    nest: n ? { type: n.type, chambers: n.chambers.filter((x) => x.dug >= 1 && !x.collapsed).length, vol: r1(nestVolume(n)), need: r1(k.adults * volPerAnt(sp)), temp: r1(n.tempC), hum: Math.round(n.humidity), flood: pct(n.flood), co2: pct(n.co2) } : null,
    queens: queens.map((q) => ({ id: q.id, name: antName(q), health: pct(q.health), hunger: pct(q.hunger), age: Math.round(ageDays(q, sim.s.minute)), eggs: q.eggsLaid ?? 0, sperm: q.sperm ?? 0 })),
    today: c.day, territory: c.territory.length, log: sim.s.log.filter((l) => l.colony === c.id || !l.colony).slice(-12).reverse(),
    hunts: sim.s.hunts.filter((h) => h.colony === c.id).slice(-3).reverse().map((h) => ({ id: h.id, prey: ORG_BY_ID[h.prey]?.ja ?? h.prey, result: h.result, n: h.participants.length })),
  };
}

function antRow(a: AntRecord, now: number) {
  const ab = abilities(a, now);
  return { id: a.id, name: antName(a), named: !!a.name, caste: a.caste, casteJa: CASTE_LABEL[a.caste], role: a.role, roleJa: ROLE_LABEL[a.role], age: Math.round(ageDays(a, now)), health: pct(a.health), hunger: pct(a.hunger), score: Math.round(overall(ab)), fav: !!a.fav, size: r1(a.sizeMm), injured: legsLost(a) + antennaeLost(a) > 0 || a.injuries.body > 0.2, sick: !!a.infection, gen: a.gen, hunts: a.hunts.success };
}

/** 個体一覧（絞り込み・並べ替え・ページ） */
function ants(sim: Sim, q: { colony?: number; caste?: string; role?: string; fav?: boolean; sort?: string; page?: number; per?: number; search?: string }) {
  const c = col(sim, q.colony); if (!c) return { rows: [], total: 0 };
  let list = c.ants;
  if (q.caste) list = list.filter((a) => a.caste === q.caste);
  if (q.role) list = list.filter((a) => a.role === q.role);
  if (q.fav) list = list.filter((a) => a.fav);
  if (q.search) list = list.filter((a) => (a.name ?? '').includes(q.search!) || String(a.id) === q.search);
  const now = sim.s.minute;
  let rows = list.map((a) => antRow(a, now));
  const key = q.sort ?? 'id';
  const dir = key.startsWith('-') ? -1 : 1; const k2 = key.replace('-', '') as keyof ReturnType<typeof antRow>;
  rows.sort((x, y) => ((x[k2] as number) > (y[k2] as number) ? 1 : (x[k2] as number) < (y[k2] as number) ? -1 : 0) * dir);
  const per = q.per ?? 30, page = q.page ?? 0;
  const total = rows.length;
  rows = rows.slice(page * per, page * per + per);
  return { rows, total, page, per };
}

/** 個体の詳細 */
function ant(sim: Sim, id: number) {
  const f = antById(sim, id); if (!f) return null;
  const { a, c, dead } = f; const sp = ANT_BY_ID[a.sp]; const now = dead ? (a.dead?.t ?? sim.s.minute) : sim.s.minute;
  const ab = abilities(a, now, sp);
  const mother = antById(sim, a.mother)?.a;
  const ag = sim.agents.ants.get(a.id);
  return {
    id: a.id, name: antName(a), named: !!a.name, fav: !!a.fav, dead, deadInfo: a.dead, sp: sp.ja, sci: sp.sci, colony: c.label, caste: CASTE_LABEL[a.caste], casteKey: a.caste, sex: a.sex === 'F' ? 'メス' : 'オス',
    gen: a.gen, born: a.born < 0 ? `ゲーム開始の約${Math.round(-a.born / 1440)}日前` : formatCal(calendar(a.born, sim.s.startDoy)), age: r1(ageDays(a, now)), lifespan: Math.round(a.lifespanDays), size: r1(a.sizeMm), mass: r1(a.massMg),
    role: a.role, roleJa: ROLE_LABEL[a.role], roleLocked: a.roleLocked, policy: a.policy,
    health: pct(a.health), hunger: pct(a.hunger), water: pct(a.water), fatigue: pct(a.fatigue), stress: pct(a.stress), nutrition: pct(a.larvalNutrition),
    abilities: ABILITY_KEYS.map((k) => ({ key: k, label: ABILITY_LABEL[k], v: Math.round(ab[k]) })), overall: Math.round(overall(ab)), temperament: temperament(a.genome),
    genome: TRAITS.map((t, i) => ({ label: t, v: r1(genomeSummary(a.genome)[i]) })), homo: pct(homozygosity(a.genome)), diploidMale: isDiploidMale(a.genome),
    exp: EXP_LABEL.map((l, i) => ({ label: l, v: Math.round(a.exp[i]) })), expCap: pct(expCap(a)),
    expPrey: Object.entries(a.expPrey).map(([k, v]) => ({ prey: ORG_BY_ID[k]?.ja ?? k, n: v })).sort((x, y) => y.n - x.n).slice(0, 8),
    injuries: { legs: legsLost(a), legMask: a.injuries.legs, antennae: antennaeLost(a), mandible: pct(a.injuries.mandible), body: pct(a.injuries.body) }, infection: a.infection,
    hunts: a.hunts, activity: { ...a.activity, walkM: r1(a.activity.walkM), foodMg: r1(a.activity.foodMg), dugCm3: r1(a.activity.dugCm3) },
    history: a.history.map((h) => ({ t: h.t, v: h.v })), log: a.log.slice(-40).reverse().map((l) => ({ ...l, when: formatCal(calendar(l.t, sim.s.startDoy)) })),
    injuryLog: a.injuryLog.map((l) => ({ ...l, when: formatCal(calendar(l.t, sim.s.startDoy)) })),
    mother: mother ? { id: mother.id, name: antName(mother) } : a.mother ? { id: a.mother, name: `#${a.mother}` } : null,
    father: a.father ? { id: a.father, name: `雄#${a.father}` } : null,
    mates: a.mates?.map((m) => ({ id: m.id, share: r1(m.share) })), sperm: a.sperm, eggsLaid: a.eggsLaid,
    now: ag ? { state: STATE_LABEL[ag.state], reason: ag.reason, x: r1(ag.x), y: r1(ag.y), inside: ag.inside } : null,
  };
}

/** 女王アリ管理 */
function queens(sim: Sim) {
  const c = col(sim); if (!c) return null;
  const sp = speciesOf(c); const now = sim.s.minute;
  const pick = (cs: string[]) => c.ants.filter((a) => cs.includes(a.caste)).map((a) => ({ ...antRow(a, now), sperm: a.sperm ?? 0, eggs: a.eggsLaid ?? 0, mates: a.mates?.length ?? 0, fert: Math.round(abilities(a, now, sp).fertility) }));
  return {
    queenSystem: sp.queenSystem, founding: sp.founding, multiMating: sp.multiMating, flightMonths: sp.flightMonths, flightTime: sp.flightTime,
    queens: pick(['queen', 'gamergate']), gynes: pick(['gyne']), males: pick(['male']).map((m) => ({ ...m, rel: 0 })), policy: c.policy,
    orphanedAt: c.orphanedAt ? formatCal(calendar(c.orphanedAt, sim.s.startDoy)) : null,
  };
}

/** 血統・家系図：個体の祖先と子孫（記録が残っている範囲） */
function lineage(sim: Sim, id: number) {
  const f = antById(sim, id); if (!f) return null;
  const node = (x: number, depth: number): unknown => {
    if (!x || depth > 3) return null;
    const r = antById(sim, x);
    if (!r) return { id: x, name: `#${x}`, known: false };
    return { id: x, name: antName(r.a), caste: CASTE_LABEL[r.a.caste], dead: r.dead, gen: r.a.gen, mother: node(r.a.mother, depth + 1), father: r.a.father ? { id: r.a.father, name: `雄#${r.a.father}`, known: false } : null };
  };
  const kids = f.c.ants.filter((a) => a.mother === id);
  const g = f.a.genome;
  const sibs = f.c.ants.filter((a) => a.id !== id && a.mother === f.a.mother && a.mother !== 0).slice(0, 200);
  const rel = sibs.length ? sibs.reduce((s, a) => s + relatedness(g, a.genome), 0) / sibs.length : null;
  const byGen: Record<number, { n: number; score: number }> = {};
  for (const a of f.c.ants) { const o = overall(abilities(a, sim.s.minute)); byGen[a.gen] ??= { n: 0, score: 0 }; byGen[a.gen].n++; byGen[a.gen].score += o; }
  return { tree: node(id, 0), children: kids.length, childrenSample: kids.slice(0, 30).map((a) => ({ id: a.id, name: antName(a), caste: CASTE_LABEL[a.caste] })), siblingRelatedness: rel === null ? null : r1(rel), generations: Object.entries(byGen).map(([g2, v]) => ({ gen: Number(g2), n: v.n, avg: Math.round(v.score / v.n) })) };
}

/** 巣の管理 */
function nest(sim: Sim) {
  const c = col(sim); if (!c) return null;
  const sp = speciesOf(c); const k = counts(c);
  return {
    sp: sp.ja, tunnelRcm: tunnelRadiusCm(sp), foodMg: r1(storeTotal(c.food)), wasteMg: r1(c.food.waste), seedy: sp.dietMix.seeds > 0.15, nestsText: sp.nesting, need: r1(k.adults * volPerAnt(sp)), autoDig: c.policy.autoDig,
    nests: c.nests.map((n) => ({
      id: n.id, type: n.type, spoil: r1(excavatedVolume(n, tunnelRadiusCm(sp))), abandoned: !!n.abandoned, x: n.x, y: n.y, vol: r1(nestVolume(n)), temp: r1(n.tempC), hum: Math.round(n.humidity), flood: pct(n.flood), co2: pct(n.co2), entrances: entranceCount(n),
      chambers: n.chambers.map((ch) => ({ id: ch.id, kind: ch.kind, name: chamberName(ch.kind), x: ch.x, y: ch.y, z: r1(ch.z), r: r1(ch.r), dug: pct(Math.min(1, ch.dug)), flooded: pct(ch.flooded ?? 0), collapsed: !!ch.collapsed, vol: r1(chamberVolumeCm3(ch)) })),
      tunnels: n.tunnels.map((t) => ({ a: t.a, b: t.b, dug: pct(Math.min(1, t.dug)) })),
    })),
    brood: c.brood.map((b) => ({ stage: b.stage, count: b.count, progress: pct(b.progress), gyne: b.gyneTarget, sex: b.sex })),
  };
}

/** 食料・資源 */
function food(sim: Sim) {
  const c = col(sim); if (!c) return null;
  const f = c.food; const sp = speciesOf(c); const k = counts(c);
  const m = (sp.massMg.worker[0] + sp.massMg.worker[1]) / 2;
  const fill = storeFill(f, k.adults * m, k.larvae * m, k.queen * sp.massMg.queen);
  const byKind: Record<string, number> = {};
  for (const it of f.items) byKind[it.kind] = (byKind[it.kind] ?? 0) + it.mg;
  return {
    diet: sp.diet, dietMix: sp.dietMix, total: r1(storeTotal(f)), pools: { protein: r1(f.protein), carb: r1(f.carb), fat: r1(f.fat), water: r1(f.water), mineral: r1(f.mineral) },
    fill: { carb: pct(Math.min(1, fill.carb)), prot: pct(Math.min(1, fill.prot)) }, items: Object.entries(byKind).map(([kk, mg]) => ({ kind: FOOD_LABEL[kk as keyof typeof FOOD_LABEL] ?? kk, mg: r1(mg) })),
    spoiled: f.items.filter((i) => i.contaminated).length, fungus: r1(f.fungusGarden), replete: r1(f.repleteMg), waste: r1(f.waste), corpses: f.corpses,
    today: { in: r1(c.day.foodIn), out: r1(c.day.foodOut) }, total30: c.daily.slice(-30).reduce((s, d) => ({ in: s.in + d.foodIn, out: s.out + d.foodOut }), { in: 0, out: 0 }),
    aphidTrees: c.aphidTrees.length, tendsAphids: sp.tendsAphids, policy: c.policy,
  };
}

/** 役割分担 */
function roles(sim: Sim) {
  const c = col(sim); if (!c) return null;
  const by: Record<string, { n: number; locked: number }> = {};
  for (const a of c.ants) { by[a.role] ??= { n: 0, locked: 0 }; by[a.role].n++; if (a.roleLocked) by[a.role].locked++; }
  return { roles: (Object.keys(ROLE_LABEL) as Role[]).map((r) => ({ role: r, label: ROLE_LABEL[r], n: by[r]?.n ?? 0, locked: by[r]?.locked ?? 0, target: c.policy.roleTarget[r] ?? null })), total: c.ants.length };
}

/** 狩猟指揮：範囲内の獲物候補と推定 */
function huntPlan(sim: Sim, q: { x: number; y: number; r: number; squad?: number; count?: number; tactic?: Tactic }) {
  const c = col(sim); if (!c) return null;
  const sp = speciesOf(c); const w = sim.w;
  const members = q.squad ? c.ants.filter((a) => c.squads.find((s) => s.id === q.squad)?.members.includes(a.id)) : c.ants.filter((a) => a.role === 'hunter' || a.role === 'forager').slice(0, q.count ?? 10);
  const fighters = members.map((a) => fighterOf(a, sim.s.minute, sp));
  const found: Record<string, { n: number; stage: PreyStage }> = {};
  for (let py = Math.max(0, Math.floor(q.y - q.r)); py <= Math.min(w.pn - 1, Math.floor(q.y + q.r)); py++) for (let px = Math.max(0, Math.floor(q.x - q.r)); px <= Math.min(w.pn - 1, Math.floor(q.x + q.r)); px++) {
    const p = sim.s.patches[py * w.pn + px];
    if (p.explored < 0.3) continue; // 探索していない場所の獲物は分からない
    for (const [id, pop] of Object.entries(p.pop)) for (const st of ['a', 'j'] as PreyStage[]) if ((pop[st] ?? 0) >= 1) { const key = id + '|' + st; found[key] ??= { n: 0, stage: st }; found[key].n += pop[st]; }
  }
  const cond = conditionsAt(sim.ctx, sp, q.x, q.y, q.tactic ?? 'standard');
  const cands = Object.entries(found).map(([key, v]) => {
    const id = key.split('|')[0]; const o = ORG_BY_ID[id];
    const est = fighters.length ? estimateHunt(fighters, o, v.stage, sp, cond, hashSeed(key + sim.s.minute), 12) : { success: 0, loss: 0, injured: 0, timeSec: 0 };
    return { id, ja: o.ja, stage: v.stage, stageJa: STAGE_LABEL[v.stage], n: Math.round(v.n), massMg: r1(preyMass(o, v.stage)), danger: o.eatsAnts, defenses: o.defenses, success: pct(est.success), loss: r1(est.loss), injured: r1((est as { injured?: number }).injured ?? 0) };
  }).sort((a, b) => b.success - a.success).slice(0, 30);
  return { members: members.length, cands, explored: pct(sim.s.patches[patchIndex(w, q.x, q.y)].explored) };
}

function hunts(sim: Sim) {
  const c = col(sim); if (!c) return null;
  return {
    summary: { n: c.stats.hunts, ok: c.stats.huntOk, loss: c.stats.huntLoss }, orders: sim.s.orders.filter((o) => o.colony === c.id).slice(-30).reverse(),
    records: sim.s.hunts.filter((h) => h.colony === c.id).slice().reverse().map((h) => ({ ...h, preyJa: ORG_BY_ID[h.prey]?.ja ?? h.prey, when: formatCal(calendar(h.t, sim.s.startDoy)) })),
    squads: c.squads, tactics: TACTIC_LABEL, live: sim.agents.snapshot().fights,
  };
}

/** 生態系マップ（1m区画ごと） */
function ecomap(sim: Sim, layer: string) {
  const s = sim.s; const w = sim.w;
  const val = new Float32Array(w.pn * w.pn);
  for (let i = 0; i < s.patches.length; i++) {
    const p = s.patches[i];
    if (layer === 'plant') val[i] = p.plant;
    else if (layer === 'prey') val[i] = Object.entries(p.pop).reduce((a, [id, v]) => a + (ORG_BY_ID[id]?.eatsAnts ? 0 : (v.a + v.j) * Math.min(1, (ORG_BY_ID[id]?.massMg ?? 1) / 50)), 0);
    else if (layer === 'danger') val[i] = Object.entries(p.pop).reduce((a, [id, v]) => a + (ORG_BY_ID[id]?.eatsAnts ?? 0) * v.a, 0);
    else if (layer === 'food') val[i] = p.carrion + p.nectar + p.honeydew + p.seeds * 0.01;
    else if (layer === 'water') val[i] = p.water;
    else if (layer === 'explored') val[i] = p.explored;
  }
  const owner = new Int32Array(w.pn * w.pn);
  for (const c of s.colonies) if (c.alive) for (const p of c.territory) owner[p] = c.id;
  const colonies = s.colonies.filter((c) => c.alive).map((c) => { const n = mainNest(c); return { id: c.id, player: c.player, sp: speciesOf(c).ja, x: n?.x ?? 0, y: n?.y ?? 0, pop: counts(c).adults }; });
  return { pn: w.pn, size: w.sizeM, val: Array.from(val), owner: Array.from(owner), colonies, discoveries: s.discoveries.slice(-80), climate: w.climate, river: w.river, pond: w.pond };
}

function pheromone(sim: Sim, ch: number) {
  const g = sim.agents.grid; if (!g) return { size: 0, val: [], region: sim.agents.region(), labels: PH_LABEL };
  const size = Math.min(120, g.n);
  return { size, val: Array.from(g.downsample(ch, size)), region: sim.agents.region(), labels: PH_LABEL, total: r1(g.total(ch)) };
}

/** 統計・分析 */
function stats(sim: Sim) {
  const c = col(sim); if (!c) return null;
  const now = sim.s.minute; const k = counts(c);
  const terrM2 = c.territory.length;
  const st = c.stats;
  const byGen: Record<number, number[]> = {};
  for (const a of c.ants) { (byGen[a.gen] ??= []).push(overall(abilities(a, now))); }
  const top = c.ants.slice().sort((x, y) => (y.activity.walkM + y.activity.foodMg) - (x.activity.walkM + x.activity.foodMg)).slice(0, 10).map((a) => ({ id: a.id, name: antName(a), walk: r1(a.activity.walkM), food: r1(a.activity.foodMg), dug: r1(a.activity.dugCm3) }));
  const wild = totalOrganisms(sim.s);
  return {
    counts: k, totals: st, hatchRate: st.eggs ? pct(st.hatched / st.eggs) : null, ecloseRate: st.hatched ? pct(st.eclosed / st.hatched) : null, huntRate: st.hunts ? pct(st.huntOk / st.hunts) : null,
    causes: Object.entries(st.deathCauses).sort((a, b) => b[1] - a[1]), daily: c.daily, monthly: c.monthly,
    nutrition: c.daily.slice(-1)[0]?.nut ?? null, territory: terrM2, nestVol: r1(c.nests.reduce((s2, n) => s2 + nestVolume(n), 0)),
    gens: Object.entries(byGen).map(([g, v]) => ({ gen: Number(g), n: v.length, avg: Math.round(v.reduce((a, b) => a + b, 0) / v.length), max: Math.round(Math.max(...v)) })),
    top, wild: Object.entries(wild).map(([id, n]) => ({ id, ja: ORG_BY_ID[id]?.ja ?? id, n: Math.round(n) })).sort((a, b) => b.n - a.n).slice(0, 40),
    colonies: sim.s.colonies.filter((x) => x.alive).length, founded: formatCal(calendar(c.founded, sim.s.startDoy)),
  };
}

/** 生物図鑑の観察数 */
function bestiary(sim: Sim) {
  const tot = totalOrganisms(sim.s);
  const seenAnts = new Set(sim.s.colonies.map((c) => c.sp));
  return { orgs: Object.fromEntries(ORGANISMS.map((o) => [o.id, Math.round(tot[o.id] ?? 0)])), ants: [...seenAnts] };
}

function chronicle(sim: Sim, kind: 'log' | 'chronicle') {
  const list = kind === 'log' ? sim.s.log : sim.s.chronicle;
  return list.slice(-300).reverse().map((l) => ({ ...l, when: formatCal(calendar(l.t, sim.s.startDoy)) }));
}
function notices(sim: Sim) { return sim.s.notices.slice().reverse().map((n) => ({ ...n, when: formatCal(calendar(n.t, sim.s.startDoy)) })); }

function colonies(sim: Sim) {
  return sim.s.colonies.filter((c) => c.player).map((c) => { const k = counts(c); const n = mainNest(c); return { id: c.id, label: c.label, sp: speciesOf(c).ja, alive: c.alive, adults: k.adults, brood: k.brood, active: c.id === sim.s.activeColony, x: n?.x, y: n?.y, founded: formatCal(calendar(c.founded, sim.s.startDoy)), parent: c.parent }; });
}

function graveyard(sim: Sim, q: { colony?: number; page?: number }) {
  const list = sim.s.graveyard.filter((g) => !q.colony || g.col === q.colony).slice().reverse();
  const per = 40, page = q.page ?? 0;
  return { total: list.length, rows: list.slice(page * per, page * per + per).map((g) => ({ ...g, when: formatCal(calendar(g.t, sim.s.startDoy)), casteJa: CASTE_LABEL[g.caste], spJa: ANT_BY_ID[g.sp]?.ja })), memorials: sim.s.memorials.map((m) => ({ id: m.id, name: antName(m), caste: CASTE_LABEL[m.caste], cause: m.dead?.cause, when: m.dead ? formatCal(calendar(m.dead.t, sim.s.startDoy)) : '' })), causes: Object.entries(sim.s.graveyard.reduce((a: Record<string, number>, g) => { a[g.cause] = (a[g.cause] ?? 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 20) };
}

function pending(sim: Sim) {
  const p = sim.s.pendingStart; if (!p) return null;
  const q = (p as unknown as { queen?: { sp: string; health: number } }).queen;
  return { kind: p.kind, phase: p.phase, candidates: p.queenCandidates ?? [], x: p.x, y: p.y, sp: q ? ANT_BY_ID[q.sp].ja : '', multi: q ? ANT_BY_ID[q.sp].multiMating : false, males: p.kind === 'flight' ? flightMales(sim) : [], traits: TRAITS };
}

export function query(sim: Sim, name: string, args: Record<string, unknown> = {}): unknown {
  switch (name) {
    case 'hud': return hud(sim);
    case 'home': return home(sim);
    case 'ants': return ants(sim, args as never);
    case 'ant': return ant(sim, Number(args.id));
    case 'queens': return queens(sim);
    case 'lineage': return lineage(sim, Number(args.id));
    case 'nest': return nest(sim);
    case 'food': return food(sim);
    case 'roles': return roles(sim);
    case 'huntPlan': return huntPlan(sim, args as never);
    case 'hunts': return hunts(sim);
    case 'ecomap': return ecomap(sim, String(args.layer ?? 'prey'));
    case 'pheromone': return pheromone(sim, Number(args.ch ?? 0));
    case 'stats': return stats(sim);
    case 'bestiary': return bestiary(sim);
    case 'log': return chronicle(sim, 'log');
    case 'chronicle': return chronicle(sim, 'chronicle');
    case 'notices': return notices(sim);
    case 'colonies': return colonies(sim);
    case 'graveyard': return graveyard(sim, args as never);
    case 'pending': return pending(sim);
    case 'policy': return { policy: col(sim)?.policy, settings: sim.s.settings, mode: sim.s.mode };
    case 'world': return worldInfo(sim);
  }
  return null;
}

function worldInfo(sim: Sim) {
  const w = sim.w;
  return { seed: sim.s.seedText, size: w.sizeM, climate: w.climate, river: w.river, pond: w.pond, humanLevel: w.humanLevel, trees: w.trees.length, start: sim.s.start, mode: sim.s.mode, startDoy: sim.s.startDoy };
}

// ─────────────────────────── アクション ───────────────────────────

export function action(sim: Sim, name: string, a: Record<string, unknown>): { ok: boolean; msg?: string; data?: unknown } {
  const s = sim.s; const c = col(sim);
  const findAnt = (id: unknown) => c?.ants.find((x) => x.id === Number(id));
  switch (name) {
    case 'rename': { const f = antById(sim, Number(a.id)); if (!f) return { ok: false, msg: '個体が見つかりません' }; const nm = String(a.name ?? '').trim().slice(0, 16); f.a.name = nm || undefined; if (nm) addLog(f.a, s.minute, `「${nm}」と名付けられた`); return { ok: true }; }
    case 'fav': { const x = findAnt(a.id); if (!x) return { ok: false }; x.fav = !!a.on; return { ok: true }; }
    case 'role': { const x = findAnt(a.id); if (!x) return { ok: false }; if (a.role) { x.role = a.role as Role; x.roleLocked = true; } else x.roleLocked = false; return { ok: true }; }
    case 'antPolicy': { const x = findAnt(a.id); if (!x) return { ok: false }; x.policy = a.policy as AntRecord['policy']; return { ok: true }; }
    case 'policy': { if (!c) return { ok: false }; Object.assign(c.policy, a.patch as Partial<ColonyPolicy>); return { ok: true }; }
    case 'roleTarget': { if (!c) return { ok: false }; const r = a.role as Role; if (a.value === null) delete c.policy.roleTarget[r]; else c.policy.roleTarget[r] = Number(a.value); return { ok: true }; }
    case 'settings': { Object.assign(s.settings, a.patch as Partial<Settings>); if ((a.patch as Partial<Settings>).autoPause) s.settings.autoPause = { ...s.settings.autoPause, ...(a.patch as Settings).autoPause }; return { ok: true }; }
    case 'order': {
      if (!c) return { ok: false, msg: 'コロニーがありません' };
      const o: PlayerOrder = { id: sim.ctx.newId(), kind: a.kind as PlayerOrder['kind'], colony: c.id, t: s.minute, x: Number(a.x), y: Number(a.y), r: Number(a.r ?? 1), target: a.target as string | undefined, squad: a.squad as number | undefined, ants: a.ants as number[] | undefined, count: a.count as number | undefined, tactic: a.tactic as Tactic | undefined, status: 'active' };
      s.orders.push(o);
      sim.ctx.log({ kind: 'player', text: `指示：${orderText(o)}`, colony: c.id });
      return { ok: true, data: o.id };
    }
    case 'cancelOrder': { const o = s.orders.find((x) => x.id === Number(a.id)); if (o && o.status === 'active') { o.status = 'cancelled'; o.note = '取り消し'; } return { ok: true }; }
    case 'squad': {
      if (!c) return { ok: false };
      if (a.op === 'create') { const sq: Squad = { id: sim.ctx.newId(), name: String(a.name || `部隊${c.squads.length + 1}`).slice(0, 16), members: (a.members as number[]) ?? [], tactic: (a.tactic as Tactic) ?? 'standard', auto: false }; c.squads.push(sq); return { ok: true, data: sq.id }; }
      const sq = c.squads.find((x) => x.id === Number(a.id)); if (!sq) return { ok: false };
      if (a.op === 'delete') c.squads.splice(c.squads.indexOf(sq), 1);
      if (a.op === 'update') Object.assign(sq, a.patch);
      if (a.op === 'fill') { const want = Number(a.n ?? 10); const pool = c.ants.filter((x) => (x.caste === 'worker' || x.caste === 'major') && !sq.members.includes(x.id)).sort((x, y) => overall(abilities(y, s.minute)) - overall(abilities(x, s.minute))); sq.members.push(...pool.slice(0, Math.max(0, want - sq.members.length)).map((x) => x.id)); }
      sq.members = sq.members.filter((id) => c.ants.some((x) => x.id === id));
      return { ok: true };
    }
    case 'planChamber': {
      if (!c) return { ok: false }; const n = c.nests.find((x) => x.id === Number(a.nest)) ?? mainNest(c); if (!n) return { ok: false };
      planChamber(n, a.kind as ChamberKind, speciesOf(c), sim.rng, a.depth as number | undefined);
      sim.ctx.log({ kind: 'player', text: `巣の設計：${chamberName(String(a.kind))}を掘る予定に追加`, colony: c.id });
      return { ok: true };
    }
    case 'cancelChamber': { if (!c) return { ok: false }; for (const n of c.nests) { const ch = n.chambers.find((x) => x.id === Number(a.id)); if (ch && ch.dug < 1 && ch.kind !== 'entrance') { n.chambers.splice(n.chambers.indexOf(ch), 1); n.tunnels = n.tunnels.filter((t) => t.a !== ch.id && t.b !== ch.id); return { ok: true }; } } return { ok: false, msg: '掘り終えた部屋は取り消せません' }; }
    case 'foundColony': { if (!c) return { ok: false }; const nc = foundFromGyne(c, Number(a.gyne), Number(a.x), Number(a.y), sim.ctx, a.mates as number[] | undefined); return nc ? { ok: true, data: nc.id } : { ok: false, msg: '新女王が見つかりません' }; }
    case 'activeColony': { const x = s.colonies.find((cc) => cc.id === Number(a.id) && cc.player && cc.alive); if (!x) return { ok: false }; s.activeColony = x.id; return { ok: true }; }
    case 'readNotices': { for (const n of s.notices) if (!a.id || n.id === a.id) n.read = true; return { ok: true }; }
    case 'tutorial': { s.tutorialStep = Number(a.step); return { ok: true }; }
    case 'rename-slot': { s.slotName = String(a.name).slice(0, 24) || s.slotName; return { ok: true }; }
    case 'restart': {
      // 全滅後の再出発：同じ世界に、新しい女王1匹から始める（前のコロニーの記録は残る）
      if (s.colonies.some((cc) => cc.player && cc.alive)) return { ok: false, msg: 'まだ生きているコロニーがあります' };
      const prev = [...s.colonies].reverse().find((cc) => cc.player);
      const spp = suitableSpecies(sim.w);
      const sp = a.sameSpecies !== false && prev ? ANT_BY_ID[prev.sp] : spp[Math.floor(sim.rng.next() * spp.length)] ?? ANT_BY_ID[prev!.sp];
      const p = randomPoint(sim.w, sp, sim.rng);
      const nc = createPlayerColony(sim.ctx, sp, 'queen', p, randomGenome(sim.rng, true, 12), sim.rng.range(0.7, 1));
      s.activeColony = nc.id;
      sim.ctx.log({ kind: 'queen', text: `新しい女王アリ（${sp.ja}）で再出発しました`, colony: nc.id, important: true });
      sim.sync();
      return { ok: true };
    }
    case 'mode': { s.mode = a.mode as typeof s.mode; return { ok: true }; }
    case 'search': { const m = searchCandidate(sim, Number(a.i)); return { ok: !m, msg: m }; }
    case 'mates': { const m = chooseMates(sim, (a.ids as number[]) ?? []); return { ok: !m, msg: m }; }
    case 'land': { const m = land(sim, Number(a.x), Number(a.y)); return { ok: !m, msg: m }; }
  }
  return { ok: false, msg: '不明な操作' };
}

function orderText(o: PlayerOrder): string {
  const k = ({ hunt: '狩猟', scout: '偵察', reinforce: '増援', retreat: '撤退', carry: '運搬', rescue: '負傷個体の救助', dig: '掘削', 'move-nest': '巣の移転', expedition: '遠征', attack: '攻撃' } as const)[o.kind];
  return `${k}（${o.x.toFixed(1)}m, ${o.y.toFixed(1)}m${o.target ? '・' + (ORG_BY_ID[o.target]?.ja ?? o.target) : ''}）`;
}
