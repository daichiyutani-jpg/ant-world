/**
 * 繁殖のできごと：結婚飛行・交尾・精子の貯蔵・新女王の採用（多女王制）・巣分かれ・分巣（グンタイアリ）・
 * ゲーマーゲイト（女王の死後に働きアリが産卵役になる）・女王の処刑（アルゼンチンアリ）・新規コロニー形成。
 * いずれも、その習性が知られている種でだけ起こる。
 */
import type { Ctx } from '../ctx';
import type { AntRecord, Colony } from '../state';
import { counts, speciesOf, mainNest, killAnt, reproductives, workersOf } from './colony';
import { randomGenome, relatedness, type Genome } from './genetics';
import { abilities, addLog, makeAnt } from './ant';
import { createNest, chooseNestType } from './nest';
import { makeWildColony, roomForColony } from '../ecology/wild';
import { groundAt, G } from '../world/gen';
import { ANT_BY_ID } from '../data/ants';

/** 交尾：雄の候補から選ぶ（多回交尾の種は複数）。精子を貯精嚢に蓄える */
export function mate(q: AntRecord, males: { id: number; genome: Genome }[], multi: boolean, ctx: Ctx, chosen?: number[]) {
  const rng = ctx.rng;
  const n = multi ? rng.int(2, 6) : 1;
  let pick = chosen?.length ? males.filter((m) => chosen.includes(m.id)) : [];
  if (!pick.length) {
    // 自然の配偶者選択：血縁の近い雄を避ける傾向（近交回避）
    const sorted = [...males].sort((a, b) => relatedness(q.genome, a.genome) - relatedness(q.genome, b.genome));
    pick = sorted.slice(0, Math.max(1, Math.min(n, sorted.length)));
  }
  if (!pick.length) pick = [{ id: ctx.newId(), genome: randomGenome(rng, false, 12) }];
  q.mates = pick.map((m) => ({ id: m.id, genome: m.genome, share: rng.range(0.5, 1.5) }));
  const qs = ANT_BY_ID[q.sp];
  q.sperm = Math.round(qs.eggsPerDayMax * 365 * Math.max(1, qs.lifespan.queenYears) * 1.2 + 200);
  addLog(q, ctx.now, `${pick.length}匹の雄と交尾し、精子を貯えた`);
}

/** 外から来る雄（同じ地域の別コロニー由来）の候補 */
export function foreignMales(ctx: Ctx, n: number): { id: number; genome: Genome }[] {
  return Array.from({ length: n }, () => ({ id: ctx.newId(), genome: randomGenome(ctx.rng, false, 12) }));
}

export function dailyRepro(c: Colony, ctx: Ctx) {
  if (!c.alive) return;
  const sp = speciesOf(c); const rng = ctx.rng;
  const k = counts(c);
  const queens = reproductives(c);
  // 女王を失った
  if (queens.length === 0 && sp.workerRepro !== 'thelytoky') {
    c.orphanedAt ??= ctx.now;
    // ゲーマーゲイト：最も繁殖能力の高い働きアリが交尾して産卵役になる（トビハリアリ・ディノポネラ）
    if (sp.workerRepro === 'gamergate' && k.worker > 0 && ctx.now - c.orphanedAt > 3 * 1440) {
      const ws = workersOf(c).filter((a) => a.caste === 'worker');
      if (ws.length) {
        const best = ws.reduce((a, b) => (abilities(a, ctx.now, sp).fertility >= abilities(b, ctx.now, sp).fertility ? a : b));
        best.caste = 'gamergate'; best.role = 'reproductive';
        const ms = c.ants.filter((a) => a.caste === 'male').map((m) => ({ id: m.id, genome: m.genome }));
        mate(best, ms.length ? ms : foreignMales(ctx, 3), false, ctx);
        addLog(best, ctx.now, '順位争いに勝ち、交尾して産卵役（ゲーマーゲイト）になった');
        c.orphanedAt = undefined;
        if (c.player) ctx.log({ kind: 'queen', text: `${best.name ?? '個体#' + best.id} が新たな産卵役（ゲーマーゲイト）になりました`, colony: c.id, ant: best.id, important: true });
      }
    }
    // 多女王制の種：巣にいる新女王を採用する
    const gynes = c.ants.filter((a) => a.caste === 'gyne');
    if (gynes.length && (sp.queenSystem === 'polygyne' || sp.queenSystem === 'facultative')) {
      const g = gynes[0];
      const ms = c.ants.filter((a) => a.caste === 'male').map((m) => ({ id: m.id, genome: m.genome }));
      mate(g, ms.length ? ms : foreignMales(ctx, 4), sp.multiMating, ctx);
      g.caste = 'queen'; c.orphanedAt = undefined;
      if (c.player) ctx.log({ kind: 'queen', text: `新女王${g.name ?? '#' + g.id} が巣に残って女王になりました（女王の世代交代）`, colony: c.id, ant: g.id, important: true });
    }
  } else c.orphanedAt = undefined;

  // 巣内交尾・巣分かれの種（アルゼンチンアリ・イエヒメアリ）：新女王はその場で交尾して女王になる
  if ((sp.founding === 'budding') && k.gyne > 0) {
    const ms = c.ants.filter((a) => a.caste === 'male').map((m) => ({ id: m.id, genome: m.genome }));
    for (const g of c.ants.filter((a) => a.caste === 'gyne')) { mate(g, ms.length ? ms : foreignMales(ctx, 2), sp.multiMating, ctx); g.caste = 'queen'; addLog(g, ctx.now, '巣の中で交尾して女王になった'); }
  }
  // アルゼンチンアリは春に女王の多くが働きアリに殺される（資料に基づく）
  if (sp.id === 'linepithema_humile' && ctx.env.month === 5 && queens.length > 4 && rng.chance(0.2)) {
    const victims = queens.slice(1).filter(() => rng.chance(0.3));
    for (const q of victims) killAnt(c, q, '働きアリによる女王の処刑（春）', ctx);
  }
  // 巣分かれ（同じコロニーのまま巣が増える＝複数拠点）
  const nest = mainNest(c);
  if (sp.founding === 'budding' && nest && c.nests.filter((n) => !n.abandoned).length < 6 && k.adults > sp.colony.typical[0] * 0.5 && ctx.env.month >= 4 && ctx.env.month <= 7 && rng.chance(0.03)) {
    const nx = Math.max(0.5, Math.min(ctx.w.sizeM - 0.5, nest.x + rng.range(-1.5, 1.5))), ny = Math.max(0.5, Math.min(ctx.w.sizeM - 0.5, nest.y + rng.range(-1.5, 1.5)));
    if (groundAt(ctx.w, nx, ny) !== G.Water) {
      c.nests.push(createNest(ctx.newId(), sp, chooseNestType(sp, ctx.w, nx, ny, rng), nx, ny, ctx.w, rng, 'established', k.adults * 0.2));
      if (c.player) ctx.log({ kind: 'nest', text: '巣分かれで新しい巣ができました（同じコロニー）', colony: c.id, important: true });
    }
  }
  // 多巣性の種（ツムギアリ・ヒラズオオアリ・アカヤマアリ）：大きくなると別の木・枝にも巣を作る
  if (nest && (sp.id === 'oecophylla_smaragdina' || sp.id === 'colobopsis_nipponica' || sp.id === 'formica_rufa') && c.nests.filter((n) => !n.abandoned).length < 5 && k.adults > sp.colony.typical[0] * 0.3 && rng.chance(0.02)) {
    const tree = ctx.w.trees.filter((t) => Math.hypot(t.x - nest.x, t.y - nest.y) < 5 && !c.nests.some((n) => n.treeId === t.id))[0];
    if (tree) { c.nests.push(createNest(ctx.newId(), sp, chooseNestType(sp, ctx.w, tree.x, tree.y, rng), tree.x, tree.y, ctx.w, rng, 'established', k.adults * 0.15, tree.id)); if (c.player) ctx.log({ kind: 'nest', text: '別の木（枝）にも巣を作りました（複数拠点）', colony: c.id }); }
  }
  // 分巣（グンタイアリ）：新女王が育つと働きアリが2つに分かれる
  if (sp.founding === 'fission' && k.gyne > 0 && k.worker > 2000 && rng.chance(0.1) && roomForColony(ctx.s, ctx.w.sizeM, Math.min(ctx.w.sizeM - 1, (nest?.x ?? 0) + 3), Math.min(ctx.w.sizeM - 1, (nest?.y ?? 0) + 2), 0)) {
    const g = c.ants.find((a) => a.caste === 'gyne')!;
    mate(g, foreignMales(ctx, 8), true, ctx);
    const half = Math.floor(k.worker / 2);
    if (nest) {
      const nc = makeWildColony(sp, Math.min(ctx.w.sizeM - 1, nest.x + 3), Math.min(ctx.w.sizeM - 1, nest.y + 2), ctx, 0, rng);
      nc.agg.worker = half; nc.ants = [{ ...g, col: nc.id, caste: 'queen' }]; nc.parent = c.id;
      c.ants.splice(c.ants.indexOf(g), 1);
      if (c.detail === 'agg') c.agg.worker -= half; else { const ws = workersOf(c).slice(0, half); for (const w of ws) c.ants.splice(c.ants.indexOf(w), 1); }
      ctx.s.colonies.push(nc);
      ctx.log({ kind: 'colony', text: `${c.label} が分巣して新しいコロニーができました`, colony: c.id, important: c.player });
    }
  }
}

/** 結婚飛行：時期・天気・時刻が合えば、翅のある新女王と雄が飛び立つ */
export function maybeNuptialFlight(c: Colony, ctx: Ctx): boolean {
  if (!c.alive) return false;
  const sp = speciesOf(c);
  if (sp.flightTime === 'none' || !sp.flightMonths.includes(ctx.env.month)) return false;
  const k = counts(c);
  if (k.gyne + k.male === 0) return false;
  const w = ctx.s.climateState.weather;
  if (!(w === 'sunny' || w === 'cloudy')) return false;
  const h = ctx.env.hour;
  const okTime = sp.flightTime === 'day' ? h >= 10 && h < 15 : sp.flightTime === 'evening' ? h >= 17 && h < 20 : h >= 20 || h < 2;
  if (!okTime || ctx.env.tempC < sp.tempC.opt - 8) return false;
  const rng = ctx.rng;
  if (!rng.chance(0.15)) return false;
  if (c.player && !c.policy.releaseAlates) return false;
  // 飛び立つ個体
  let gynes: AntRecord[] = [], males: AntRecord[] = [];
  if (c.detail === 'full') {
    const keep = c.policy.keepGynes;
    gynes = c.ants.filter((a) => a.caste === 'gyne' && !a.fav).slice(keep);
    males = c.ants.filter((a) => a.caste === 'male' && !a.fav);
  }
  const nG = c.detail === 'full' ? gynes.length : c.agg.gyne, nM = c.detail === 'full' ? males.length : c.agg.male;
  if (nG + nM === 0) return false;
  for (const a of [...gynes, ...males]) { const i = c.ants.indexOf(a); if (i >= 0) c.ants.splice(i, 1); a.dead = { t: ctx.now, cause: '結婚飛行で巣立った', place: '空' }; ctx.s.graveyard.push({ id: a.id, sp: a.sp, col: c.id, caste: a.caste, name: a.name, born: a.born, t: ctx.now, cause: '結婚飛行で巣立った（以後は野生）', summary: '' }); }
  if (c.detail === 'agg') { c.agg.gyne = 0; c.agg.male = 0; }
  // 新規コロニーの誕生（ごく一部の女王だけが成功する：鳥・クモ・他のアリに食べられる、営巣に失敗）
  const established = Math.min(3, rng.binomial(nG, 0.03));
  const nest = mainNest(c);
  for (let i = 0; i < established && nest; i++) {
    const x = Math.max(0.5, Math.min(ctx.w.sizeM - 0.5, nest.x + rng.range(-8, 8))), y = Math.max(0.5, Math.min(ctx.w.sizeM - 0.5, nest.y + rng.range(-8, 8)));
    if (groundAt(ctx.w, x, y) === G.Water || !roomForColony(ctx.s, ctx.w.sizeM, x, y)) continue;
    const nc = makeWildColony(sp, x, y, ctx, 0, rng);
    nc.agg.worker = 0; nc.parent = c.id;
    const g = gynes[i];
    if (g && nc.ants[0]) { nc.ants[0] = { ...g, col: nc.id, caste: 'queen', dead: undefined, born: g.born }; mate(nc.ants[0], foreignMales(ctx, 4), sp.multiMating, ctx); }
    ctx.s.colonies.push(nc);
  }
  ctx.log({ kind: 'flight', text: `${c.label} から新女王${nG}匹・雄${nM}匹が結婚飛行に飛び立ちました${established ? `（${established}つの新しいコロニーができた）` : ''}`, colony: c.id, important: c.player });
  if (c.player) ctx.events.push({ kind: 'flight', text: '結婚飛行', colony: c.id });
  return true;
}

/** プレイヤーが選んだ新女王で、新しいコロニーを作る（繁殖個体の選択・新規コロニー形成・複数コロニー） */
export function foundFromGyne(c: Colony, gyneId: number, x: number, y: number, ctx: Ctx, mateIds?: number[]): Colony | null {
  const g = c.ants.find((a) => a.id === gyneId && a.caste === 'gyne'); if (!g) return null;
  const sp = speciesOf(c);
  const ms = c.ants.filter((a) => a.caste === 'male' && (!mateIds || mateIds.includes(a.id))).map((m) => ({ id: m.id, genome: m.genome }));
  const pool = [...(mateIds?.length ? ms : []), ...foreignMales(ctx, 4)];
  mate(g, pool, sp.multiMating, ctx, mateIds);
  c.ants.splice(c.ants.indexOf(g), 1);
  const nc = makeWildColony(sp, x, y, ctx, 0, ctx.rng);
  nc.player = true; nc.detail = 'full'; nc.agg.worker = 0; nc.ants = [{ ...g, col: nc.id, caste: 'queen' }]; nc.parent = c.id;
  nc.label = `${sp.ja}のコロニー${nc.id}`; nc.policy.autoAll = c.policy.autoAll;
  ctx.s.colonies.push(nc);
  ctx.log({ kind: 'colony', text: `新女王${g.name ?? '#' + g.id} が新しいコロニーを作りました（${nc.label}）`, colony: nc.id, important: true });
  return nc;
}

export { makeAnt };
