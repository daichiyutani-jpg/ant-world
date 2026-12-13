import { describe, it, expect } from 'vitest';
import { createGame, type NewGameOptions } from '../src/sim/newgame';
import { Sim } from '../src/sim/engine';
import { generateWorld } from '../src/sim/world/gen';
import { MIN_PER_DAY } from '../src/sim/time';
import type { GameState } from '../src/sim/state';

const opt = (seed: string, start: NewGameOptions['start'] = 'established'): NewGameOptions => ({ seedText: seed, mapSize: 'S', mode: 'real', start, tutorial: false, startPoint: null, slotId: 't', slotName: 't' });

function run(s: GameState, days: number) {
  const sim = new Sim(s);
  const target = s.minute + days * MIN_PER_DAY;
  const rep = Sim.newReport(s.minute, 0, false);
  while (s.minute + 60 <= target) sim.skipChunk(target, rep, 24 * 30, false);
  return { sim, rep };
}

function allIds(s: GameState): number[] {
  const ids: number[] = [];
  for (const c of s.colonies) { ids.push(c.id); for (const a of c.ants) ids.push(a.id); for (const b of c.brood) ids.push(b.id); for (const n of c.nests) { ids.push(n.id); for (const ch of n.chambers) ids.push(ch.id); } }
  return ids;
}

describe('世界の生成', () => {
  it('同じシードなら同じ地形', () => {
    const a = generateWorld('abc', 'S'), b = generateWorld('abc', 'S');
    expect(a.climate).toBe(b.climate);
    expect(Array.from(a.height.slice(0, 500))).toEqual(Array.from(b.height.slice(0, 500)));
    expect(a.trees.length).toBe(b.trees.length);
  });
  it('違うシードなら違う地形', () => {
    const a = generateWorld('abc', 'S'), b = generateWorld('xyz', 'S');
    expect(Array.from(a.height.slice(0, 500))).not.toEqual(Array.from(b.height.slice(0, 500)));
  });
});

describe('コロニーの計算', () => {
  it('新規ゲームが作れて、プレイヤーのコロニーがある', () => {
    const s = createGame(opt('seed-1'));
    const pc = s.colonies.find((c) => c.player)!;
    expect(pc).toBeTruthy();
    expect(pc.ants.length).toBeGreaterThan(50);
  });

  it('同じシード・同じ操作なら30日後の結果が同じ（決定性）', () => {
    const a = createGame(opt('det')); run(a, 30);
    const b = createGame(opt('det')); run(b, 30);
    const pa = a.colonies.find((c) => c.player)!, pb = b.colonies.find((c) => c.player)!;
    expect(pa.ants.length).toBe(pb.ants.length);
    expect(pa.stats.eggs).toBe(pb.stats.eggs);
    expect(a.nextId).toBe(b.nextId);
    expect(JSON.stringify(a.rng)).toBe(JSON.stringify(b.rng));
  });

  it('IDは重複しない・死んだ個体は生き返らない', () => {
    const s = createGame(opt('ids'));
    run(s, 60);
    const ids = allIds(s);
    expect(new Set(ids).size).toBe(ids.length);
    const dead = new Set(s.graveyard.map((g) => g.id));
    for (const c of s.colonies) for (const a of c.ants) expect(dead.has(a.id)).toBe(false);
  });

  it('開始方法5種すべてで作れる', () => {
    for (const st of ['queen', 'small', 'established', 'capture', 'flight'] as const) {
      const s = createGame(opt('m-' + st, st));
      expect(s.colonies.length).toBeGreaterThan(0);
    }
  });

  it('女王1匹から始めて90日で働きアリが生まれる（大半のシード）', () => {
    let ok = 0;
    for (const seed of ['q1', 'q2', 'q3', 'q4']) {
      const s = createGame(opt(seed, 'queen'));
      run(s, 90);
      const pc = s.colonies.find((c) => c.player)!;
      if (pc.stats.eclosed > 0) ok++;
    }
    expect(ok).toBeGreaterThanOrEqual(2);
  });
});
