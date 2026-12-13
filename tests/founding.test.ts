import { describe, it, expect } from 'vitest';
import { createGame, type NewGameOptions } from '../src/sim/newgame';
import { Sim } from '../src/sim/engine';
import { action, hud } from '../src/worker/queries';
import { counts, killAnt, firstWorkerEta } from '../src/sim/colony/colony';
import { findable } from '../src/sim/ecology/wild';
import { MIN_PER_DAY } from '../src/sim/time';

const opt = (seed: string): NewGameOptions => ({ seedText: seed, mapSize: 'M', mode: 'real', start: 'queen', tutorial: false, startPoint: null, slotId: 't', slotName: 't' });
const days = (sim: Sim, n: number) => { const t = sim.s.minute + n * MIN_PER_DAY; const rep = Sim.newReport(sim.s.minute, 0, false); while (sim.s.minute + 60 <= t) sim.skipChunk(t, rep, 24 * 30, false); };

describe('女王1匹からの開始（創設期）', () => {
  it('働きアリのいない創設中の巣は、他のコロニーに見つからない', () => {
    const sim = new Sim(createGame(opt('found-1')));
    const pc = sim.s.colonies.find((c) => c.player)!;
    expect(counts(pc).worker).toBe(0);
    expect(findable(pc)).toBe(0);
  });
  it('最初の働きアリまでの目安が出て、実際に羽化する（熱帯のナベブタアリ・亜熱帯のオオハリアリ）', () => {
    for (const seed of ['テエソア145', 'q5']) {
      const sim = new Sim(createGame(opt(seed)));
      const pc = sim.s.colonies.find((c) => c.player)!;
      days(sim, 20);
      const eta = firstWorkerEta(pc, sim.ctx);
      expect(eta === null || eta === -1 || eta > 0, seed).toBe(true);
      expect(hud(sim).colony?.firstWorkerDays, seed).toBe(eta);
      days(sim, 160);
      expect(pc.alive, seed).toBe(true);
      expect(pc.stats.eclosed, seed).toBeGreaterThan(0);
    }
  });
  it('全滅したあと・再出発したあとも、画面用のデータ作りでエラーにならない', () => {
    const sim = new Sim(createGame(opt('found-3')));
    for (let i = 0; i < 60; i++) sim.advanceMinutes(10, true);
    expect(sim.agents.snapshot().ants.length).toBeGreaterThan(0);
    for (const c of sim.s.colonies.filter((x) => x.player)) { for (const a of [...c.ants]) killAnt(c, a, 'テスト', sim.ctx); c.brood = []; }
    // 全滅を検出する前（前のコロニーの個体が残っている）でも、検出した後でも落ちない
    expect(() => sim.agents.snapshot()).not.toThrow();
    for (let i = 0; i < 12; i++) { sim.advanceMinutes(10, true); expect(() => sim.agents.snapshot()).not.toThrow(); }
    expect(hud(sim).alivePlayers).toBe(0);
    expect(sim.agents.snapshot().ants.length).toBe(0);
    expect(action(sim, 'restart', { sameSpecies: false }).ok).toBe(true);
    for (let i = 0; i < 60; i++) { sim.advanceMinutes(10, true); sim.agents.snapshot(); }
    expect(hud(sim).alivePlayers).toBe(1);
  });
});
