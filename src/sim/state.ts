/** ゲーム状態の型（セーブの中身）。地形は World（シードから再生成）で、ここには入れない。 */
import type { Genome } from './colony/genetics';
import type { ClimateState, DisasterKind } from './world/climate';
import type { MapSize } from './world/gen';
import type { RngState } from './rng';
import type { SpeedKey } from './time';
import type { NestType } from './data/types';

export type Mode = 'real' | 'observe' | 'survival';
export const MODE_LABEL: Record<Mode, string> = { real: 'リアルモード', observe: '観察モード', survival: 'サバイバルモード' };
export const MODE_NOTE: Record<Mode, string> = {
  real: '現実の生態・寿命・繁殖・食性をできるだけ再現する。',
  observe: '操作を最小限にして、アリが自分で暮らす様子を見守る。',
  survival: '食料不足・天敵・病気・災害が多い厳しい条件でコロニーを守る。',
};
export type StartMethod = 'queen' | 'small' | 'established' | 'capture' | 'flight';
export const START_LABEL: Record<StartMethod, string> = {
  queen: '女王アリ1匹から開始', small: '約10匹の小規模コロニーから開始', established: '約100匹の既存コロニーから開始',
  capture: '野生の女王アリを探して捕まえる', flight: '結婚飛行・交尾・着地・営巣から開始',
};

export type Caste = 'worker' | 'major' | 'queen' | 'gyne' | 'male' | 'gamergate';
export const CASTE_LABEL: Record<Caste, string> = { worker: '働きアリ', major: '大型働きアリ・兵隊', queen: '女王', gyne: '新女王（未交尾）', male: '雄アリ', gamergate: '産卵する働きアリ（ゲーマーゲイト）' };
export type Role = 'nurse' | 'forager' | 'hunter' | 'digger' | 'guard' | 'cleaner' | 'scout' | 'farmer' | 'reserve' | 'reproductive';
export const ROLE_LABEL: Record<Role, string> = {
  nurse: '育児', forager: '採集', hunter: '狩猟', digger: '掘削', guard: '防衛', cleaner: '清掃（死骸・廃棄物）', scout: '偵察', farmer: '菌園・アブラムシの世話', reserve: '待機', reproductive: '繁殖',
};
export const EXP_KEYS = ['hunt', 'gather', 'explore', 'dig', 'nurse', 'defend', 'groupHunt', 'terrain', 'avoid', 'team', 'farm'] as const;
export const EXP_LABEL = ['狩猟', '採集', '探索', '掘削', '育児', '防衛', '集団狩猟', '地形への習熟', '危険回避', '仲間との連携', '菌園・アブラムシの世話'];
export type ExpKey = (typeof EXP_KEYS)[number];
export const EXP_I = Object.fromEntries(EXP_KEYS.map((k, i) => [k, i])) as Record<ExpKey, number>;

export type Infection = { kind: 'bacteria' | 'fungus' | 'parasite'; level: number; since: number; agent: string };
export const INFECTION_LABEL = { bacteria: '細菌感染', fungus: '真菌感染', parasite: '寄生生物' };

export interface Injuries {
  legs: number;      // 失った脚のビット（6本）
  antennae: number;  // 失った触角のビット（2本）
  mandible: number;  // 顎の損傷 0..1
  body: number;      // 体の損傷 0..1
}

export interface LifeEvent { t: number; text: string }

export interface AntRecord {
  id: number;
  sp: string;
  col: number;
  sex: 'F' | 'M';
  caste: Caste;
  mother: number;     // 0=不明（創始個体）
  father: number;     // 0=なし（未受精卵・単為生殖・不明）
  gen: number;
  born: number;       // 羽化した時刻（分）
  name?: string;
  fav?: boolean;
  sizeMm: number;
  massMg: number;
  genome: Genome;
  larvalNutrition: number;  // 幼虫期の栄養（0..1.2）
  lifespanDays: number;     // 推定寿命
  health: number;    // 0..1
  hunger: number;    // 満腹度 0..1（0=飢え）
  water: number;     // 0..1
  fatigue: number;   // 0..1
  stress: number;    // 0..1（ストレスに相当する状態指標）
  exp: number[];     // EXP_KEYS の順
  expPrey: Record<string, number>;
  injuries: Injuries;
  injuryLog: LifeEvent[];
  infection: Infection | null;
  role: Role;
  roleLocked: boolean;
  policy: 'auto' | 'hunt' | 'gather' | 'nurse' | 'dig' | 'guard';
  hunts: { n: number; success: number; kills: number; contribution: number };
  activity: { walkM: number; foodMg: number; dugCm3: number; brood: number; fights: number };
  log: LifeEvent[];
  history: { t: number; v: number[] }[];   // 能力推移（30日ごと）
  // 繁殖個体
  mates?: { id: number; genome: Genome; share: number }[];
  sperm?: number;
  eggsLaid?: number;
  // 死亡
  dead?: { t: number; cause: string; place: string };
}

export type BroodStage = 'egg' | 'larva' | 'pupa';
export interface BroodCohort {
  id: number;
  stage: BroodStage;
  count: number;
  laid: number;          // 産まれた時刻
  progress: number;      // 現段階の進み 0..1
  mother: number;        // 母の個体ID
  sex: 'F' | 'M';
  fertilized: boolean;
  thelytoky?: boolean;
  nutrition: number;     // 1匹あたりの累積栄養（0..1.2が目安）
  gyneTarget: boolean;   // 新女王として育てる
  diedTotal: number;
}

export interface FoodItem { id: number; kind: 'prey' | 'carrion' | 'seed' | 'sugar' | 'fungus' | 'leaf'; mg: number; protein: number; carb: number; fat: number; water: number; mineral: number; age: number; spoil: number; source: string; contaminated: boolean }
export interface FoodStore {
  protein: number; carb: number; fat: number; water: number; mineral: number; // 貯蔵量 mg（すぐ使える分）
  items: FoodItem[];       // 保管中の食料（腐敗する）
  fungusGarden: number;    // 菌園の量 mg（ハキリアリ等）
  repleteMg: number;       // 貯蔵係の腹にためた蜜（ミツツボアリ）
  waste: number;           // 廃棄物 mg
  corpses: number;         // 巣内の死骸（体）
}

export type ChamberKind = 'queen' | 'egg' | 'larva' | 'pupa' | 'food' | 'rest' | 'infirmary' | 'waste' | 'fungus' | 'entrance' | 'seed' | 'general';
export const CHAMBER_LABEL: Record<ChamberKind, string> = {
  queen: '女王部屋', egg: '卵の育児室', larva: '幼虫の育児室', pupa: '蛹の育児室', food: '食料保管室', rest: '休息室', infirmary: '負傷個体の部屋',
  waste: '廃棄物置き場', fungus: 'キノコ栽培室', entrance: '出入口', seed: '種子の貯蔵室', general: '通路・広間',
};
export interface Chamber { id: number; kind: ChamberKind; x: number; y: number; z: number; r: number; dug: number; planned: boolean; flooded: number; collapsed: boolean }
export interface Tunnel { a: number; b: number; dug: number; planned: boolean }
export interface Nest {
  id: number; type: NestType; x: number; y: number; // 地表の位置（m）
  treeId?: number;
  chambers: Chamber[]; tunnels: Tunnel[];
  co2: number;       // 0..1（換気が悪いと上がる）
  tempC: number; humidity: number;
  flood: number;     // 浸水の程度 0..1
  abandoned: boolean;
}

export interface Squad { id: number; name: string; members: number[]; tactic: Tactic; auto: boolean }
export type Tactic = 'standard' | 'surround' | 'ambush' | 'pursue' | 'cautious' | 'swarm';
export const TACTIC_LABEL: Record<Tactic, string> = { standard: '標準（種の習性どおり）', surround: '包囲', ambush: '待ち伏せ', pursue: '追跡・追撃', cautious: '慎重（危険なら早めに撤退）', swarm: '数で押す' };

export interface HuntRecord {
  id: number; t: number; colony: number; prey: string; preyStage: string; preyMassMg: number;
  x: number; y: number;
  estSuccess: number; estLoss: number;
  participants: number[]; survived: number[]; injured: number[]; died: number[];
  result: 'success' | 'fail' | 'retreat' | 'escaped' | 'ongoing';
  foodMg: number; contrib: Record<number, number>;
  events: { t: number; who: number; act: string; x?: number; y?: number }[]; // リプレイ用
  mode: 'agent' | 'statistical';
}

export interface ColonyPolicy {
  autoAll: boolean;          // 完全自動
  autoDig: boolean; autoForage: boolean; autoFeed: boolean; autoHunt: boolean; autoBreed: boolean;
  huntTargets: 'any' | 'small' | 'safe' | 'list';
  huntList: string[];
  huntArea: { x: number; y: number; r: number } | null;
  maxRisk: number;           // 0..1 これを超える狩りは避ける
  feedPriority: 'queen-brood' | 'even';
  roleTarget: Partial<Record<Role, number>>; // 役割の目標割合（空なら自動）
  orderPriority: number;     // プレイヤー指示の優先度 0..1
  releaseAlates: boolean;    // 繁殖個体を放出する
  keepGynes: number;         // 巣に残す新女王（多女王制の種のみ）
}

export interface ColonyStats {
  births: number; deaths: number; eggs: number; hatched: number; eclosed: number; eggDeaths: number;
  foodIn: number; foodOut: number; hunts: number; huntOk: number; huntLoss: number; injuries: number;
  deathCauses: Record<string, number>;
}
export const emptyStats = (): ColonyStats => ({ births: 0, deaths: 0, eggs: 0, hatched: 0, eclosed: 0, eggDeaths: 0, foodIn: 0, foodOut: 0, hunts: 0, huntOk: 0, huntLoss: 0, injuries: 0, deathCauses: {} });

export interface Colony {
  id: number;
  sp: string;
  player: boolean;
  label: string;          // 表示名（自動：種名＋番号。指示書により開始時の命名機能はない）
  founded: number;
  alive: boolean;
  detail: 'full' | 'agg';
  ants: AntRecord[];      // 生きている個体（full）。agg では繁殖個体のみ
  agg: { worker: number; major: number; male: number; gyne: number; ageMeanDays: number; health: number };
  brood: BroodCohort[];
  food: FoodStore;
  nests: Nest[];
  territory: number[];    // 1m区画の番号
  aphidTrees: number[];   // 世話をしているアブラムシのいる木
  policy: ColonyPolicy;
  squads: Squad[];
  hostSp?: string;        // 社会寄生の宿主（同居している別種）
  slaves?: number;        // 奴隷（宿主種の働きアリ）の数（サムライアリ）
  hostWorkers?: number;   // 一時寄生中の宿主働きアリ（トゲアリ等）
  orphanedAt?: number;    // 女王を失った時刻
  nomadPhase?: { phase: 'statary' | 'nomadic'; since: number }; // グンタイアリ
  parent?: number;        // 分かれた元のコロニー
  stats: ColonyStats;     // 累計
  day: ColonyStats;       // 今日
  daily: { t: number; pop: number; brood: number; food: number; workers: number; majors: number; queens: number; males: number; gynes: number; foodIn: number; foodOut: number; deaths: number; births: number; huntOk: number; hunts: number; nut: number; territory: number }[]; // 日ごとの集計（最大400件、古い物は月平均へ）
  monthly: ColonyStatsMonth[];
  lastHuntAt: number;
}
export interface ColonyStatsMonth { t: number; pop: number; births: number; deaths: number; foodIn: number; foodOut: number; hunts: number; huntOk: number; eggs: number }

export interface OrgPop { e: number; j: number; a: number; d?: number } // 卵・幼体・成体・休眠中
export interface PatchDyn {
  plant: number;    // 植物量 0..1
  flowers: number;  // 花 0..1
  seeds: number;    // 種子 mg
  litter: number;   // 落ち葉 0..1
  carrion: number;  // 死骸 mg
  nectar: number;   // 蜜 mg
  honeydew: number; // 甘露 mg
  water: number;    // 水たまり cm
  pop: Record<string, OrgPop>;
  explored: number; // 探索済み 0..1（プレイヤー）
}

export interface Visitor { id: number; sp: string; x: number; y: number; until: number; stage: string }

export interface LogEntry { t: number; kind: 'info' | 'birth' | 'death' | 'hunt' | 'danger' | 'disaster' | 'queen' | 'nest' | 'colony' | 'disease' | 'injury' | 'flight' | 'player'; text: string; colony?: number; ant?: number; important?: boolean }
export interface Notice extends LogEntry { id: number; read: boolean }

export interface Discovery { id: number; t: number; x: number; y: number; label: string; kind: 'food' | 'aphid' | 'danger' | 'nestsite' | 'colony' | 'organism' | 'water' | 'player' }

export interface Settings {
  autoPause: Record<string, boolean>;   // イベント別の自動停止
  huntSlowdown: boolean;                // 狩猟開始時の自動減速
  realtimeLink: boolean;                // 現実時間連動（閉じている間も進む）
  awayMaxDays: number;                  // 不在中に進める上限（日）
  awayProgress: 'full' | 'limited' | 'none';
  quality: 'low' | 'standard' | 'high' | 'ultra' | 'auto';
  sound: boolean;
  tutorial: boolean;
  /** 子（卵・幼虫・蛹）の育つ速さ。1=資料どおりの日数、4=4倍速（ゲーム向け。古いセーブは未設定→4） */
  growth?: number;
}

export interface GameState {
  version: number;
  slotId: string;
  slotName: string;
  createdReal: number;
  savedReal: number;
  seedText: string;
  mapSize: MapSize;
  climate: string;
  mode: Mode;
  start: StartMethod;
  startDoy: number;
  minute: number;
  speed: SpeedKey;
  rng: RngState;
  nextId: number;
  climateState: ClimateState;
  colonies: Colony[];
  activeColony: number;      // プレイヤーが見ているコロニー
  patches: PatchDyn[];
  visitors: Visitor[];
  trees: { id: number; aphids: number; alive: boolean; growth: number }[]; // 木の変化
  graveyard: { id: number; sp: string; col: number; caste: Caste; name?: string; fav?: boolean; born: number; t: number; cause: string; summary: string }[];
  memorials: AntRecord[];    // お気に入り個体の追悼（全記録を残す）
  hunts: HuntRecord[];       // 狩猟履歴（詳細は直近100件）
  huntSummary: { n: number; ok: number };
  log: LogEntry[];           // 活動記録（直近）
  chronicle: LogEntry[];     // 年表（重要な出来事のみ）
  notices: Notice[];
  discoveries: Discovery[];
  orders: PlayerOrder[];
  settings: Settings;
  tutorialStep: number;
  pendingStart?: PendingStart; // 捕獲・結婚飛行の開始中
  awayReport?: AwayReport | null;
  lastDisasters: { kind: DisasterKind; day: number }[];
  ecoDay: number;            // 生態の日次更新を済ませた日
  wildSeq: number;
  extinctions: number;       // 全滅した回数（プレイヤー）
}

export interface PendingStart { kind: 'capture' | 'flight'; phase: string; queenCandidates?: { x: number; y: number; found: boolean }[]; x: number; y: number; sinceMin: number }

export type OrderKind = 'hunt' | 'scout' | 'reinforce' | 'retreat' | 'carry' | 'rescue' | 'dig' | 'move-nest' | 'expedition' | 'attack';
export interface PlayerOrder { id: number; kind: OrderKind; colony: number; t: number; x: number; y: number; r: number; target?: string; squad?: number; ants?: number[]; count?: number; tactic?: Tactic; status: 'active' | 'done' | 'refused' | 'cancelled'; note?: string }

export interface AwayReport {
  fromMin: number; toMin: number; realMs: number; limited: boolean;
  eggs: number; hatched: number; eclosed: number; deaths: number; injuries: number; hunts: number; huntOk: number;
  foodIn: number; foodOut: number; nestGrowth: number; diseases: number; invasions: number; disasters: string[];
  queen: string; events: string[];
}

export const SAVE_VERSION = 1;
