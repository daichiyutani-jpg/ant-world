/** 画面 ⇄ Worker のメッセージ */
import type { AwayReport } from '../sim/state';
import type { hud } from './queries';

export type ToWorker =
  | { t: 'new'; opts: unknown }
  | { t: 'load'; slotId: string }
  | { t: 'import'; bytes: ArrayBuffer; newId: string }
  | { t: 'speed'; speed: string }
  | { t: 'skip'; kind: 'day' | 'week' | 'month' | 'year' | 'until'; target?: number }
  | { t: 'cancelSkip' }
  | { t: 'query'; id: number; name: string; args?: Record<string, unknown> }
  | { t: 'action'; id: number; name: string; args?: Record<string, unknown> }
  | { t: 'save'; reason?: string }
  | { t: 'close' }
  | { t: 'dismissReport' };

export type Hud = ReturnType<typeof hud>;

export interface FrameAnt { id: number; x: number; y: number; z: number; dir: number; st: string; inside: boolean; carry: boolean; caste: string; size: number; legs: number; ant: number; fav: boolean; reason: string }
export interface FrameOrg { id: number; sp: string; stage: string; x: number; y: number; z: number; dir: number; st: string; hp: number }
export interface Frame {
  t: 'frame'; minute: number; speed: string;
  env: { light: number; sunAngle: number; isDay: boolean; weather: string; wetness: number; month: number };
  ants: FrameAnt[]; orgs: FrameOrg[]; fights: { id: number; prey: string; x: number; y: number; n: number; hp: number; dead: boolean }[];
  region: { x0: number; y0: number; size: number }; active: boolean;
}

export type FromWorker =
  | { t: 'ready'; slotId: string; seed: string; mapSize: string; climate: string }
  | { t: 'hud'; hud: Hud }
  | Frame
  | { t: 'event'; kind: string; text: string; speedChanged?: boolean }
  | { t: 'progress'; kind: string; done: number; total: number }
  | { t: 'report'; kind: string; report: AwayReport; stopped?: string }
  | { t: 'saved'; at: number; bytes: number; reason: string }
  | { t: 'reply'; id: number; data: unknown }
  | { t: 'error'; msg: string }
  | { t: 'closed' };
