/** 画面側から Worker を使うための窓口と、画面全体で共有する状態（Zustand） */
import { create } from 'zustand';
import type { FromWorker, ToWorker, Hud, Frame } from '../worker/protocol';
import type { AwayReport } from '../sim/state';

let worker: Worker | null = null;
let reqId = 1;
const waiting = new Map<number, (v: unknown) => void>();
let frameListeners: ((f: Frame) => void)[] = [];
export let lastFrame: Frame | null = null;

export interface Toast { id: number; text: string; kind: string }
interface Store {
  screen: 'title' | 'newgame' | 'game';
  hud: Hud | null;
  ready: { slotId: string; seed: string; mapSize: string; climate: string } | null;
  progress: { kind: string; done: number; total: number } | null;
  report: { kind: string; report: AwayReport; stopped?: string } | null;
  toasts: Toast[];
  savedAt: number;
  error: string | null;
  set: (p: Partial<Store>) => void;
  toast: (text: string, kind?: string) => void;
}
let toastSeq = 1;
export const useStore = create<Store>((set, get) => ({
  screen: 'title', hud: null, ready: null, progress: null, report: null, toasts: [], savedAt: 0, error: null,
  set: (p) => set(p),
  toast: (text, kind = 'info') => {
    const t = { id: toastSeq++, text, kind };
    set({ toasts: [...get().toasts.slice(-3), t] });
    setTimeout(() => set({ toasts: get().toasts.filter((x) => x.id !== t.id) }), kind === 'autoPause' ? 7000 : 4000);
  },
}));

function onMessage(ev: MessageEvent<FromWorker>) {
  const m = ev.data; const st = useStore.getState();
  switch (m.t) {
    case 'frame': lastFrame = m; for (const f of frameListeners) f(m); break;
    case 'hud': st.set({ hud: m.hud }); break;
    case 'ready': sessionStorage.removeItem('aw-reload'); st.set({ ready: m, screen: 'game', report: null }); break;
    case 'progress': st.set({ progress: m.done >= m.total ? null : m }); break;
    case 'report': st.set({ progress: null, report: { kind: m.kind, report: m.report, stopped: m.stopped } }); break;
    case 'event': st.toast(m.text, m.kind); break;
    case 'saved': st.set({ savedAt: m.at }); break;
    case 'error': st.set({ error: m.msg }); st.toast(m.msg, 'error'); break;
    case 'reply': { const f = waiting.get(m.id); waiting.delete(m.id); f?.(m.data); break; }
    case 'closed': st.set({ ready: null, hud: null, screen: 'title' }); break;
  }
}

export function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = onMessage;
    worker.onerror = (e) => {
      // 読み込みに失敗した（古い画面のまま新しい版に更新された等）：1回だけ読み込み直す
      if (!e.message) {
        e.preventDefault();
        if (!sessionStorage.getItem('aw-reload')) { sessionStorage.setItem('aw-reload', '1'); useStore.getState().toast('新しい版に更新するため、読み込み直します', 'info'); setTimeout(() => location.reload(), 800); return; }
        useStore.getState().toast('計算処理を読み込めませんでした。ページを閉じて開き直してください', 'error'); return;
      }
      useStore.getState().toast(`計算処理でエラーが起きました：${e.message}`, 'error');
    };
  }
  return worker;
}
export function send(m: ToWorker, tr?: Transferable[]) { getWorker().postMessage(m, tr ?? []); }

export function query<T = unknown>(name: string, args?: Record<string, unknown>): Promise<T> {
  const id = reqId++;
  return new Promise((res) => { waiting.set(id, res as (v: unknown) => void); send({ t: 'query', id, name, args }); });
}
export async function act(name: string, args?: Record<string, unknown>): Promise<{ ok: boolean; msg?: string; data?: unknown }> {
  const id = reqId++;
  const r = await new Promise<unknown>((res) => { waiting.set(id, res); send({ t: 'action', id, name, args }); });
  const out = (r ?? { ok: false }) as { ok: boolean; msg?: string; data?: unknown };
  if (!out.ok && out.msg) useStore.getState().toast(out.msg, 'warn');
  return out;
}
export function onFrame(f: (fr: Frame) => void): () => void { frameListeners.push(f); return () => { frameListeners = frameListeners.filter((x) => x !== f); }; }

/** 画面が隠れた・閉じられる時に保存（自動保存の一部） */
export function installLifecycleSave() {
  const saveNow = (reason: string) => { if (worker && useStore.getState().ready) send({ t: 'save', reason }); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow('画面が隠れた'); });
  window.addEventListener('pagehide', () => saveNow('ページを閉じた'));
}
