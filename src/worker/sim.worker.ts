/// <reference lib="webworker" />
/**
 * シミュレーション用の Web Worker。ゲームの状態はここだけが持つ（画面の処理を重くしないため）。
 * - 時間を進める（速度・自動停止・狩猟時の減速）
 * - スキップと不在中の計算（計算量を区切って進捗を返す）
 * - 自動保存（60秒ごと・重要な出来事・画面が隠れた時）
 * - 画面からの問い合わせと操作
 */
import { Sim } from '../sim/engine';
import { createGame, type NewGameOptions } from '../sim/newgame';
import type { GameState, AwayReport } from '../sim/state';
import { speedOf, MIN_PER_DAY, type SpeedKey } from '../sim/time';
import { saveState, loadState, slotRowOf, importBackup } from '../save/db';
import { counts, speciesOf } from '../sim/colony/colony';
import { query, action, hud } from './queries';
import type { ToWorker, FromWorker } from './protocol';

declare const self: DedicatedWorkerGlobalScope;
const post = (m: FromWorker, tr?: Transferable[]) => self.postMessage(m, tr ?? []);

let sim: Sim | null = null;
let last = 0;
let lastSave = 0;
let lastHud = 0;
let lastFrame = 0;
let skipping: { target: number; report: AwayReport; kind: string; started: number } | null = null;
let dirtyImportant = false;
let saving = false;
const AUTOSAVE_MS = 60_000;

async function save(reason: string) {
  if (!sim || saving) return;
  saving = true;
  try {
    sim.sync();
    const s = sim.s;
    const pc = s.colonies.find((c) => c.id === s.activeColony) ?? s.colonies.find((c) => c.player);
    const pop = s.colonies.filter((c) => c.player && c.alive).reduce((a, c) => a + counts(c).adults, 0);
    const r = await saveState(s, slotRowOf(s, pc ? speciesOf(pc).ja : '（開始前）', pop, s.colonies.some((c) => c.player && c.alive) || !!s.pendingStart, pc?.sp ?? ''));
    lastSave = performance.now();
    post({ t: 'saved', at: Date.now(), bytes: r.bytes, reason });
  } catch (e) {
    post({ t: 'error', msg: `自動保存に失敗しました：${(e as Error).message}` });
  } finally { saving = false; }
}

function start(s: GameState) {
  sim = new Sim(s);
  sim.sync(); // 読み込み直後から、巣の周りのアリを表示できるようにする
  last = performance.now(); lastSave = last;
  post({ t: 'ready', slotId: s.slotId, seed: s.seedText, mapSize: s.mapSize, climate: s.climate });
  post({ t: 'hud', hud: hud(sim) });
}

/** 不在中の時間を計算する。現実時間連動がオンなら、閉じていた時間を通常速度で進めた分だけ進む */
function awayTarget(s: GameState): { target: number; limited: boolean; realMs: number } | null {
  if (!s.settings.realtimeLink || s.settings.awayProgress === 'none') return null;
  const realMs = Math.max(0, Date.now() - s.savedReal);
  if (realMs < 30_000) return null;
  let gm = (realMs / 1000) * speedOf('x1');
  let limited = false;
  const cap = (s.settings.awayProgress === 'full' ? 365 : Math.max(1, s.settings.awayMaxDays)) * MIN_PER_DAY;
  if (gm > cap) { gm = cap; limited = true; }
  return { target: s.minute + gm, limited, realMs };
}

function beginSkip(target: number, kind: string, report?: AwayReport) {
  if (!sim) return;
  skipping = { target, report: report ?? Sim.newReport(sim.s.minute, 0, false), kind, started: sim.s.minute };
  post({ t: 'progress', kind, done: 0, total: target - sim.s.minute });
}

function stepSkip() {
  if (!sim || !skipping) return;
  const t0 = performance.now();
  let res: { done: boolean; stopped?: string } = { done: false };
  // 1回あたり約40msまで計算して、画面が固まらないようにする
  while (performance.now() - t0 < 40) {
    res = sim.skipChunk(skipping.target, skipping.report, 24, true);
    if (res.done || res.stopped) break;
  }
  post({ t: 'progress', kind: skipping.kind, done: sim.s.minute - skipping.started, total: skipping.target - skipping.started });
  if (res.done || res.stopped) {
    const rep = skipping.report; rep.toMin = sim.s.minute;
    const kind = skipping.kind;
    skipping = null;
    sim.agents.resume();
    sim.s.speed = 'pause';
    if (kind === 'away') sim.s.awayReport = rep;
    post({ t: 'report', kind, report: rep, stopped: res.stopped });
    post({ t: 'hud', hud: hud(sim) });
    void save(kind === 'away' ? '不在中の計算' : 'スキップ');
  }
}

function tick() {
  const now = performance.now();
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (!sim) return;
  if (skipping) { stepSkip(); return; }
  const s = sim.s;
  if (s.speed !== 'pause' && !s.pendingStart) {
    const r = sim.advanceReal(dt);
    if (r.slowdown && speedOf(s.speed) > speedOf('x1')) { s.speed = 'x1'; post({ t: 'event', kind: 'huntStart', text: '狩りが始まったので通常速度にしました', speedChanged: true }); }
    for (const e of r.events) if (['queenDeath', 'favDeath', 'invasion', 'flight', 'disaster', 'playerExtinct'].includes(e.kind)) dirtyImportant = true;
    if (r.stopped) { s.speed = 'pause'; post({ t: 'event', kind: 'autoPause', text: r.stopped, speedChanged: true }); }
    else for (const e of r.events) if (e.kind !== 'huntStart' && e.kind !== 'wildExtinct') post({ t: 'event', kind: e.kind, text: e.text });
  }
  if (now - lastFrame > 90) {
    lastFrame = now;
    const snap = sim.agents.snapshot();
    post({ t: 'frame', minute: s.minute, speed: s.speed, env: { light: sim.ctx.env.light, sunAngle: sim.ctx.env.sunAngle, isDay: sim.ctx.env.isDay, weather: s.climateState.weather, wetness: s.climateState.wetness, month: sim.ctx.env.month }, ...snap });
  }
  if (now - lastHud > 800) { lastHud = now; post({ t: 'hud', hud: hud(sim) }); }
  if (dirtyImportant || now - lastSave > AUTOSAVE_MS) { const why = dirtyImportant ? '重要な出来事' : '定期'; dirtyImportant = false; lastSave = now; void save(why); }
}

// 計算中の思わぬエラーで止まらないようにする（同じエラーは画面に何度も出さない）
let lastErr = ''; let lastErrAt = 0;
setInterval(() => {
  try { tick(); }
  catch (e) {
    console.error(e);
    const msg = (e as Error).message; const now = performance.now();
    if (msg !== lastErr || now - lastErrAt > 60_000) { lastErr = msg; lastErrAt = now; post({ t: 'error', msg: `計算処理でエラーが起きました：${msg}` }); }
  }
}, 33);

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  try {
    switch (m.t) {
      case 'new': {
        const s = createGame(m.opts as NewGameOptions);
        start(s);
        await save('新規作成');
        break;
      }
      case 'load': {
        const r = await loadState(m.slotId);
        start(r.state);
        if (r.restoredFromBackup) post({ t: 'event', kind: 'restored', text: `最新の保存が壊れていたため、1つ前の保存から復元しました（${r.problem}）` });
        const away = awayTarget(r.state);
        if (away && sim) beginSkip(away.target, 'away', Sim.newReport(r.state.minute, away.realMs, away.limited));
        break;
      }
      case 'import': {
        const s = await importBackup(new Uint8Array(m.bytes), m.newId);
        start(s);
        await save('バックアップから復元');
        break;
      }
      case 'speed': if (sim && !skipping) { sim.s.speed = m.speed as SpeedKey; last = performance.now(); post({ t: 'hud', hud: hud(sim) }); } break;
      case 'skip': {
        if (!sim || skipping) break;
        const days = m.kind === 'day' ? 1 : m.kind === 'week' ? 7 : m.kind === 'month' ? 30 : m.kind === 'year' ? 365 : 0;
        let target = m.kind === 'until' ? Number(m.target) : sim.s.minute + days * MIN_PER_DAY;
        if (m.kind === 'day') target = (Math.floor(sim.s.minute / MIN_PER_DAY) + 1) * MIN_PER_DAY + 6 * 60; // 翌日の朝6時
        if (target <= sim.s.minute) { post({ t: 'error', msg: '過去の日時へは進めません' }); break; }
        beginSkip(target, m.kind);
        break;
      }
      case 'cancelSkip': if (skipping) { skipping.target = sim!.s.minute; } break;
      case 'query': if (sim) post({ t: 'reply', id: m.id, data: query(sim, m.name, m.args) }); else post({ t: 'reply', id: m.id, data: null }); break;
      case 'action': {
        if (!sim) { post({ t: 'reply', id: m.id, data: { ok: false, msg: 'ゲームが始まっていません' } }); break; }
        const r = action(sim, m.name, m.args ?? {});
        post({ t: 'reply', id: m.id, data: r });
        post({ t: 'hud', hud: hud(sim) });
        // 操作した内容（名前・方針・設定など）は数秒以内に保存する
        lastSave = Math.min(lastSave, performance.now() - AUTOSAVE_MS + 3000);
        if (['foundColony', 'land', 'search', 'mates', 'rename-slot', 'settings', 'restart'].includes(m.name)) void save('操作');
        break;
      }
      case 'save': await save(m.reason ?? '画面の状態変化'); break;
      case 'close': if (sim) { await save('終了'); sim = null; skipping = null; } post({ t: 'closed' }); break;
      case 'dismissReport': if (sim) sim.s.awayReport = null; break;
    }
  } catch (e) {
    console.error(e);
    post({ t: 'error', msg: (e as Error).message });
    if (m.t === 'query' || m.t === 'action') post({ t: 'reply', id: m.id, data: null });
  }
};
