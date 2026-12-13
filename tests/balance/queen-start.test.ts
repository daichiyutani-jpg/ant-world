// 女王1匹から始めた時の創設期の推移（最初の働きアリが羽化するか・全滅しないか）。npm run balance で表示する
import { it } from 'vitest';
import { createGame } from '../../src/sim/newgame';
import { Sim } from '../../src/sim/engine';
import { MIN_PER_DAY } from '../../src/sim/time';
import { counts, speciesOf } from '../../src/sim/colony/colony';
import { storeTotal } from '../../src/sim/colony/food';
it('女王1匹から開始：180日の推移（12シード）', () => {
  for (const seed of ['テエソア145', 'q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10', 'q11']) {
    const s = createGame({ seedText: seed, mapSize: 'M', mode: 'real', start: 'queen', tutorial: false, startPoint: null, slotId: 't', slotName: 't' });
    const sim = new Sim(s);
    const pc = s.colonies.find((c) => c.player)!;
    const out: string[] = [];
    for (let d = 0; d < 180; d++) {
      // 前半は普通に遊ぶ（個体層あり）・後半はスキップ
      if (d < 2) { for (let i = 0; i < 24 * 6; i++) sim.advanceMinutes(10, true); }
      else { const t = s.minute + MIN_PER_DAY; const rep = Sim.newReport(s.minute, 0, false); while (s.minute + 60 <= t) sim.skipChunk(t, rep, 24, false); }
      const k = counts(pc); const q = pc.ants.find((a) => a.caste === 'queen');
      if (d % 20 === 19 || !pc.alive) out.push(`d${d + 1} ${pc.alive ? '' : 'DEAD'} W${k.worker} Q${k.queen} brood ${k.eggs}/${k.larvae}/${k.pupae} food ${storeTotal(pc.food).toFixed(1)} q:h${q ? q.health.toFixed(2) : '-'} hu${q ? q.hunger.toFixed(2) : '-'} ecl${pc.stats.eclosed} hat${pc.stats.hatched}`);
      if (!pc.alive) break;
    }
    console.log(seed, speciesOf(pc).ja, s.climate);
    console.log(out.join('\n'));
    console.log('CAUSES', JSON.stringify(pc.stats.deathCauses));
  }
}, 600000);
