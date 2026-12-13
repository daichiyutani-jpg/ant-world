import { it } from 'vitest';
import { createGame } from '../../src/sim/newgame';
import { Sim } from '../../src/sim/engine';
import { MIN_PER_DAY, formatCal, calendar } from '../../src/sim/time';
import { counts, speciesOf } from '../../src/sim/colony/colony';
import { storeTotal } from '../../src/sim/colony/food';
it('year', () => {
  for (const seed of ['y1', 'y2', 'y3', 'y4']) {
    const s = createGame({ seedText: seed, mapSize: 'M', mode: 'real', start: 'established', tutorial: false, startPoint: null, slotId: 't', slotName: 't' });
    const sim = new Sim(s);
    const pc = s.colonies.find((c) => c.player)!;
    const t0 = performance.now();
    const rep = Sim.newReport(s.minute, 0, false);
    const out: string[] = [];
    for (let m = 0; m < 12; m++) {
      const t = s.minute + 30 * MIN_PER_DAY;
      while (s.minute + 60 <= t) sim.skipChunk(t, rep, 24 * 30, false);
      const k = counts(pc);
      if (m % 3 === 2) out.push(`${formatCal(calendar(s.minute, s.startDoy))} ${pc.alive ? '' : 'DEAD'} W${k.worker}+${k.major} Q${k.queen} G${k.gyne} M${k.male} brood ${k.eggs}/${k.larvae}/${k.pupae} food ${storeTotal(pc.food).toFixed(0)} hunts ${pc.stats.hunts}/${pc.stats.huntOk}`);
    }
    const wild = s.colonies.filter((c) => !c.player);
    console.log(seed, speciesOf(pc).ja, s.climate, `${((performance.now() - t0) / 1000).toFixed(1)}s`, 'wild', wild.filter((c) => c.alive).length, '/', wild.length, 'nextId', s.nextId, 'log', s.log.length);
    console.log(out.join('\n'));
    console.log('CAUSES', JSON.stringify(pc.stats.deathCauses));
  }
});
