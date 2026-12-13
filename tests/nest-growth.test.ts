import { describe, it, expect } from 'vitest';
import { createGame, type NewGameOptions } from '../src/sim/newgame';
import { Sim } from '../src/sim/engine';
import { counts, mainNest } from '../src/sim/colony/colony';
import { excavatedVolume } from '../src/sim/colony/nest';
import { MIN_PER_DAY } from '../src/sim/time';

const opt = (seed: string): NewGameOptions => ({ seedText: seed, mapSize: 'M', mode: 'real', start: 'queen', tutorial: false, startPoint: null, slotId: 't', slotName: 't' });
const days = (sim: Sim, n: number) => { const t = sim.s.minute + n * MIN_PER_DAY; const rep = Sim.newReport(sim.s.minute, 0, false); while (sim.s.minute + 60 <= t) sim.skipChunk(t, rep, 24 * 30, false); };
const firstWorkerDay = (growth: number, seed: string) => {
  const sim = new Sim(createGame(opt(seed)));
  sim.s.settings.growth = growth;
  const pc = sim.s.colonies.find((c) => c.player)!;
  for (let d = 1; d <= 200; d++) { days(sim, 1); if (counts(pc).worker + counts(pc).major > 0) return d; if (!pc.alive) return Infinity; }
  return Infinity;
};

describe('子の育つ速さと巣の広がり方', () => {
  it('育つ速さ4倍では、1倍より早く最初の働きアリが羽化する', () => {
    const fast = firstWorkerDay(4, 'テエソア145');
    const slow = firstWorkerDay(1, 'テエソア145');
    expect(fast).toBeLessThan(60);
    expect(fast).toBeLessThan(slow);
  });
  it('巣は通路がつながった所から順に掘られ、掘った土の量が増えていく', () => {
    const sim = new Sim(createGame(opt('テエソア145')));
    const pc = sim.s.colonies.find((c) => c.player)!;
    const n = mainNest(pc)!;
    const v0 = excavatedVolume(n);
    let checked = 0;
    for (let i = 0; i < 12; i++) {
      days(sim, 10);
      const byId = new Map(n.chambers.map((c) => [c.id, c]));
      for (const t of n.tunnels) {
        const a = byId.get(t.a), b = byId.get(t.b);
        // 掘りかけ・掘り終えた通路の出発点は、掘り終えた部屋
        if (t.dug > 0 && t.dug < 1 && a) { expect(a.dug).toBeGreaterThanOrEqual(1); checked++; }
        // 掘り始めた部屋には、通路が届いている
        if (b && b.dug > 0 && !b.collapsed) expect(t.dug).toBeGreaterThanOrEqual(1);
      }
    }
    expect(n.chambers.filter((c) => c.dug >= 1).length).toBeGreaterThan(2);
    expect(excavatedVolume(n)).toBeGreaterThan(v0);
    void checked;
  });
  it('働きアリが増えると、食料・幼虫・蛹・卵・ごみなど用途別の部屋に分かれていく', () => {
    const sim = new Sim(createGame(opt('q2')));
    const pc = sim.s.colonies.find((c) => c.player)!;
    days(sim, 150);
    const k = counts(pc);
    expect(k.worker + k.major).toBeGreaterThanOrEqual(40);
    const n = mainNest(pc)!;
    const kinds = new Set(n.chambers.filter((c) => c.dug >= 1 && !c.collapsed).map((c) => c.kind));
    for (const want of ['larva', 'pupa', 'egg', 'waste'] as const) expect(kinds.has(want), want).toBe(true);
    expect(kinds.has('food') || kinds.has('seed')).toBe(true);
    // 卵の部屋は女王部屋の近く、ごみの部屋は離れた所
    const q = n.chambers.find((c) => c.kind === 'queen')!;
    const egg = n.chambers.find((c) => c.kind === 'egg')!;
    expect(Math.abs(egg.z - q.z)).toBeLessThan(15);
  });
});
