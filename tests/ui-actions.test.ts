import { describe, it, expect } from 'vitest';
import { createGame, type NewGameOptions } from '../src/sim/newgame';
import { Sim } from '../src/sim/engine';
import { query, action } from '../src/worker/queries';
import { MIN_PER_DAY } from '../src/sim/time';

const opt = (seed: string): NewGameOptions => ({ seedText: seed, mapSize: 'S', mode: 'real', start: 'established', tutorial: false, startPoint: null, slotId: 't', slotName: 't' });

describe('画面からの問い合わせと操作', () => {
  it('全画面の問い合わせがエラーなく値を返す', () => {
    const sim = new Sim(createGame(opt('q-1'))); sim.sync();
    const id = sim.s.colonies.find((c) => c.player)!.ants[0].id;
    for (const [n, a] of [['hud', {}], ['home', {}], ['ants', { per: 20 }], ['ant', { id }], ['queens', {}], ['lineage', { id }], ['nest', {}], ['food', {}], ['roles', {}], ['huntPlan', { x: 5, y: 5, r: 2, count: 10, tactic: 'standard' }], ['hunts', {}], ['ecomap', { layer: 'prey' }], ['pheromone', { ch: 0 }], ['stats', {}], ['bestiary', {}], ['log', {}], ['chronicle', {}], ['notices', {}], ['colonies', {}], ['graveyard', {}], ['policy', {}], ['world', {}]] as const) {
      expect(query(sim, n, a as Record<string, unknown>), n).not.toBeUndefined();
    }
  });
  it('命名・役割固定・育成方針が個体に反映される', () => {
    const sim = new Sim(createGame(opt('q-2')));
    const a = sim.s.colonies.find((c) => c.player)!.ants.find((x) => x.caste === 'worker')!;
    expect(action(sim, 'rename', { id: a.id, name: 'ハナ' }).ok).toBe(true);
    expect(a.name).toBe('ハナ');
    action(sim, 'role', { id: a.id, role: 'guard' }); expect(a.role).toBe('guard'); expect(a.roleLocked).toBe(true);
    action(sim, 'antPolicy', { id: a.id, policy: 'hunt' }); expect(a.policy).toBe('hunt');
  });
  it('全滅後に再出発でき、IDが重複しない', () => {
    const sim = new Sim(createGame(opt('q-3')));
    for (const c of sim.s.colonies) if (c.player) c.alive = false;
    expect(action(sim, 'restart', { sameSpecies: true }).ok).toBe(true);
    const alive = sim.s.colonies.filter((c) => c.player && c.alive);
    expect(alive.length).toBe(1);
    expect(alive[0].ants.some((a) => a.caste === 'queen')).toBe(true);
    const ids = sim.s.colonies.flatMap((c) => [c.id, ...c.ants.map((a) => a.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(action(sim, 'restart', {}).ok).toBe(false); // 生きているコロニーがある時は不可
  });
  it('3つのプレイモードで新規作成でき、30日進められる', () => {
    const res: Record<string, number> = {};
    for (const mode of ['real', 'observe', 'survival'] as const) {
      const sim = new Sim(createGame({ ...opt('mode-1'), mode }));
      const t = sim.s.minute + 30 * MIN_PER_DAY; const rep = Sim.newReport(sim.s.minute, 0, false);
      while (sim.s.minute + 60 <= t) sim.skipChunk(t, rep, 24 * 30, false);
      expect(sim.s.mode).toBe(mode);
      res[mode] = sim.s.colonies.filter((c) => c.player && c.alive).length;
    }
    expect(Object.keys(res).length).toBe(3);
  });
});
