/** シミュレーションの各処理に渡す共通の道具（状態・地形・乱数・記録） */
import type { GameState, LogEntry, Notice } from './state';
import type { World } from './world/gen';
import type { Rng } from './rng';
import type { Env } from './world/climate';

export interface Ctx {
  s: GameState;
  w: World;
  rng: Rng;
  env: Env;
  now: number;
  day: number;
  newId(): number;
  log(e: Omit<LogEntry, 't'>): void;
  /** 停止条件の判定などに使う「重要な出来事」 */
  events: { kind: string; text: string; colony?: number; x?: number; y?: number }[];
  /** 個体層がこのコロニーの採餌を担当しているか */
  agentManaged(colId: number): boolean;
  mortalityScale: number;  // モードによる死亡リスクの調整
}

export function makeLogger(s: GameState) {
  let noticeSeq = s.notices.length ? Math.max(...s.notices.map((n) => n.id)) + 1 : 1;
  return (t: number, e: Omit<LogEntry, 't'>) => {
    const entry: LogEntry = { t, ...e };
    s.log.push(entry);
    if (s.log.length > 1500) s.log.splice(0, s.log.length - 1200);
    if (e.important) {
      s.chronicle.push(entry);
      if (s.chronicle.length > 3000) s.chronicle.splice(0, s.chronicle.length - 2500);
    }
    if (e.important || e.kind === 'danger' || e.kind === 'disease' || e.kind === 'injury' || e.kind === 'disaster' || e.kind === 'queen') {
      const n: Notice = { ...entry, id: noticeSeq++, read: false };
      s.notices.push(n);
      if (s.notices.length > 300) s.notices.splice(0, s.notices.length - 250);
    }
  };
}

/** 全ての ID（個体・卵の群れ・巣・部屋・食料・狩り・コロニー）をこの1つの連番から出す。セーブの nextId が正本 */
let idgen: () => number = () => { throw new Error('ID生成器が未設定'); };
export function setIdGen(f: () => number) { idgen = f; }
export function nid(): number { return idgen(); }
