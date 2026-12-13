import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { createGame } from '../src/sim/newgame';
import { Sim } from '../src/sim/engine';
import { MIN_PER_DAY } from '../src/sim/time';
import { saveState, loadState, slotRowOf, exportBackup, importBackup, db, listSlots, deleteSlot, checksum } from '../src/save/db';

const mk = (id: string) => createGame({ seedText: 'save-' + id, mapSize: 'S', mode: 'real', start: 'small', tutorial: false, startPoint: null, slotId: id, slotName: 'テスト' + id });

describe('セーブ', () => {
  it('保存して読み込むと同じ状態に戻り、その後の計算も一致する', async () => {
    const s = mk('a');
    const sim = new Sim(s); const rep = Sim.newReport(s.minute, 0, false);
    sim.skipChunk(s.minute + 5 * MIN_PER_DAY, rep, 24 * 10, false);
    await saveState(s, slotRowOf(s, '種', 10, true, 'x'));
    const { state, restoredFromBackup } = await loadState('a');
    expect(restoredFromBackup).toBe(false);
    expect(JSON.stringify(state)).toBe(JSON.stringify(s));
    // 続きの計算が同じ（決定性がセーブをまたいでも保たれる）
    const t = s.minute + 5 * MIN_PER_DAY;
    new Sim(s).skipChunk(t, Sim.newReport(0, 0, false), 24 * 10, false);
    new Sim(state).skipChunk(t, Sim.newReport(0, 0, false), 24 * 10, false);
    expect(state.nextId).toBe(s.nextId);
    expect(JSON.stringify(state.rng)).toBe(JSON.stringify(s.rng));
  });

  it('2世代だけ残し、最新が壊れたら1つ前から復元する', async () => {
    const s = mk('b');
    for (let i = 0; i < 4; i++) { s.minute += 60; await saveState(s, slotRowOf(s, '種', 10, true, 'x')); }
    const snaps = await db().snapshots.where('slotId').equals('b').sortBy('savedReal');
    expect(snaps.length).toBe(2);
    // 最新を壊す
    const latest = snaps[snaps.length - 1];
    await db().snapshots.update(latest.key!, { checksum: 'broken' });
    const r = await loadState('b');
    expect(r.restoredFromBackup).toBe(true);
    expect(r.state.minute).toBe(s.minute - 60);
  });

  it('バックアップを書き出して読み込める（新しいスロットになる）', async () => {
    const s = mk('c');
    await saveState(s, slotRowOf(s, '種', 10, true, 'x'));
    const { blob } = await exportBackup('c');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const st = await importBackup(bytes, 'c2');
    expect(st.slotId).toBe('c2');
    expect(st.colonies.length).toBe(s.colonies.length);
    // 改ざんされたファイルは拒否
    const bad = new TextEncoder().encode(JSON.stringify({ magic: 'ANT-WORLD-BACKUP', checksum: checksum('x'), state: '{"version":1}' }));
    await expect(importBackup(bad, 'c3')).rejects.toThrow();
  });

  it('スロットの一覧と削除', async () => {
    const before = (await listSlots()).length;
    await deleteSlot('a');
    expect((await listSlots()).length).toBe(before - 1);
    expect(await db().snapshots.where('slotId').equals('a').count()).toBe(0);
  });
});
