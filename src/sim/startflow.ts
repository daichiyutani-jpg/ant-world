/**
 * 「野生の女王アリを捕まえて開始」「結婚飛行から開始」の進行。
 * 捕獲：候補地点を調べる（1回1時間）。見つかればその場所に巣を作る。
 * 結婚飛行：交尾の相手を選ぶ → 着地する場所を選ぶ → 翅を落として巣作り開始。
 */
import type { Sim } from './engine';
import { ANT_BY_ID } from './data/ants';
import { createPlayerColony } from './newgame';
import { randomGenome, genomeSummary, type Genome } from './colony/genetics';
import { groundAt, G } from './world/gen';
import { Rng, hashSeed } from './rng';

interface PendQueen { genome: Genome; health: number; sp: string }
type Pend = NonNullable<Sim['s']['pendingStart']> & { queen?: PendQueen; males?: { id: number; genome: Genome }[]; chosen?: number[] };

function pend(sim: Sim): Pend | null { return (sim.s.pendingStart as Pend) ?? null; }

/** 結婚飛行で出会う雄の候補（シードで決まる） */
export function flightMales(sim: Sim): { id: number; summary: number[]; traits: number[] }[] {
  const p = pend(sim); if (!p || p.kind !== 'flight') return [];
  if (!p.males) {
    const r = new Rng(hashSeed(sim.s.seedText + '|males'));
    p.males = Array.from({ length: 6 }, () => ({ id: sim.ctx.newId(), genome: randomGenome(r, false, 12) }));
  }
  return p.males.map((m) => ({ id: m.id, summary: genomeSummary(m.genome), traits: m.genome.a.slice() }));
}

export function chooseMates(sim: Sim, ids: number[]): string {
  const p = pend(sim); if (!p || p.kind !== 'flight') return '結婚飛行中ではありません';
  const sp = ANT_BY_ID[p.queen!.sp];
  const max = sp.multiMating ? 6 : 1;
  if (!ids.length) return '相手を1匹以上選んでください';
  if (ids.length > max) return sp.multiMating ? `最大${max}匹までです` : 'この種は1回だけ交尾します（1匹を選んでください）';
  p.chosen = ids.slice(0, max); p.phase = 'landing';
  sim.ctx.log({ kind: 'flight', text: `${ids.length}匹の雄と交尾しました。着地する場所を選んでください。`, important: true });
  return '';
}

/** 捕獲：候補地点を調べる。見つかる確率は地点ごとにシードで決まる */
export function searchCandidate(sim: Sim, i: number): string {
  const p = pend(sim); if (!p || p.kind !== 'capture' || !p.queenCandidates?.[i]) return '';
  const c = p.queenCandidates[i];
  if (c.found) return 'この地点はもう調べました';
  sim.advanceMinutes(60, false);
  const r = new Rng(hashSeed(`${sim.s.seedText}|cand|${i}`));
  const tried = p.queenCandidates.filter((x) => x.found).length;
  c.found = true;
  // 最後の候補では必ず見つかる（開始できなくならないように）
  if (r.chance(0.45) || tried >= p.queenCandidates.length - 1) {
    finish(sim, c.x, c.y, undefined, '石の下で翅を落とした女王アリを見つけ、捕まえました');
    return '';
  }
  sim.ctx.log({ kind: 'player', text: 'この場所には女王アリはいませんでした' });
  return 'この場所には女王アリはいませんでした';
}

/** 着地：場所を選んで巣作りを始める */
export function land(sim: Sim, x: number, y: number): string {
  const p = pend(sim); if (!p || p.kind !== 'flight' || p.phase !== 'landing') return '';
  const w = sim.w;
  if (x < 0.3 || y < 0.3 || x > w.sizeM - 0.3 || y > w.sizeM - 0.3) return '地図の内側を選んでください';
  const g = groundAt(w, x, y);
  const sp = ANT_BY_ID[p.queen!.sp];
  if (g === G.Water) return '水の上には着地できません';
  if ((g === G.Road || g === G.Building) && !sp.nests.includes('building')) return 'この種は舗装面に巣を作れません';
  const mates = (p.males ?? []).filter((m) => p.chosen?.includes(m.id));
  finish(sim, x, y, mates, '着地して翅を落とし（脱翅）、巣を掘り始めました');
  return '';
}

function finish(sim: Sim, x: number, y: number, mates: { id: number; genome: Genome }[] | undefined, text: string) {
  const p = pend(sim)!;
  const q = p.queen!;
  const sp = ANT_BY_ID[q.sp];
  const c = createPlayerColony(sim.ctx, sp, p.kind, { x, y }, q.genome, q.health, mates);
  sim.s.activeColony = c.id;
  sim.s.pendingStart = undefined;
  sim.ctx.log({ kind: 'queen', text, colony: c.id, important: true });
  sim.sync();
}
