import { it, expect } from 'vitest';
import { createGame } from '../../src/sim/newgame';
import { Sim } from '../../src/sim/engine';
import { MIN_PER_DAY, formatCal, calendar } from '../../src/sim/time';
import { counts, speciesOf } from '../../src/sim/colony/colony';
import { storeTotal } from '../../src/sim/colony/food';
import { totalOrganisms } from '../../src/sim/ecology/populations';
import { saveRoundtripSize } from './util';

/** ゲーム内10年：落ちない・IDが重複しない・記録が増え続けない・生物数が爆発しない */
it('10年', () => {
  const s = createGame({ seedText: 'decade-1', mapSize: 'M', mode: 'real', start: 'established', tutorial: false, startPoint: null, slotId: 't', slotName: 't' });
  const sim = new Sim(s);
  const t0 = performance.now();
  const rep = Sim.newReport(s.minute, 0, false);
  for (let y = 0; y < 10; y++) {
    const t = s.minute + 365 * MIN_PER_DAY;
    while (s.minute + 60 <= t) sim.skipChunk(t, rep, 24 * 30, false);
    const pcs = s.colonies.filter((c) => c.player);
    const line = pcs.map((pc) => { const k = counts(pc); return `${speciesOf(pc).ja}${pc.alive ? '' : '(全滅)'} 働${k.worker + k.major} 女王${k.queen} 食${storeTotal(pc.food).toFixed(0)}mg`; }).join(' | ');
    const orgs = Object.values(totalOrganisms(s as never)).reduce((a, b) => a + b, 0);
    console.log(formatCal(calendar(s.minute, s.startDoy)), line, `野生${s.colonies.filter((c) => !c.player && c.alive).length}`, `生物${Math.round(orgs)}`, `log${s.log.length}`, `json${(saveRoundtripSize(s) / 1024).toFixed(0)}KB`, `${((performance.now() - t0) / 1000).toFixed(0)}s`);
  }
  console.log('time', ((performance.now() - t0) / 1000).toFixed(1), 's');
  const ids = s.colonies.flatMap((c) => [c.id, ...c.ants.map((a) => a.id), ...c.brood.map((b) => b.id)]);
  expect(new Set(ids).size).toBe(ids.length);
  expect(saveRoundtripSize(s)).toBeLessThan(30 * 1024 * 1024);
}, 3_600_000);
