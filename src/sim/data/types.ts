/** 生態データの型。図鑑表示とシミュレーションの両方が使う。 */

/** 情報の区別（指示書§26）: 実測・観察 / 資料に基づく推定 / ゲームバランス上の設定 */
export type Basis = 'observed' | 'estimated' | 'game';
export const BASIS_LABEL: Record<Basis, string> = { observed: '実測・観察', estimated: '資料からの推定', game: 'ゲーム上の設定' };

export type Climate = 'temperate' | 'subtropical' | 'tropical' | 'desert';
export const CLIMATE_LABEL: Record<Climate, string> = { temperate: '温帯', subtropical: '亜熱帯', tropical: '熱帯', desert: '乾燥地（砂漠）' };

export type Habitat = 'forest' | 'grassland' | 'riverside' | 'desert' | 'urban' | 'park' | 'farmland' | 'canopy';
export const HABITAT_LABEL: Record<Habitat, string> = {
  forest: '森林', grassland: '草原', riverside: '水辺', desert: '砂地・荒れ地', urban: '住宅周辺・道路', park: '公園', farmland: '農地', canopy: '樹上',
};

export interface Source { title: string; url?: string; kind: '論文' | '書籍' | 'データベース' | '公的機関' | '博物館・大学' }

export type NestType = 'soil' | 'mound' | 'under-stone' | 'rotten-wood' | 'live-wood' | 'leaf-weave' | 'carton' | 'bivouac' | 'fungus' | 'building' | 'nomadic';
export const NEST_LABEL: Record<NestType, string> = {
  soil: '地中', mound: '塚（盛り土・枝葉）', 'under-stone': '石の下', 'rotten-wood': '朽ち木', 'live-wood': '生木の枝の中', 'leaf-weave': '葉を綴った巣',
  carton: '紙状の巣（カートン）', bivouac: '体で作る仮の巣（ビバーク）', fungus: '菌園を持つ巣', building: '建物のすき間', nomadic: '定まった巣を持たない',
};

export type HuntAct = 'solo' | 'group' | 'surround' | 'ambush' | 'track' | 'pursue' | 'restrain' | 'pin' | 'bite' | 'sting' | 'acid' | 'target-part' | 'terrain' | 'recruit' | 'trap-jaw' | 'jump' | 'raid' | 'swarm' | 'scavenge';
export const HUNT_LABEL: Record<HuntAct, string> = {
  solo: '単独狩猟', group: '集団狩猟', surround: '包囲', ambush: '待ち伏せ', track: '追跡', pursue: '追撃', restrain: '拘束', pin: '固定',
  bite: '顎による攻撃', sting: '毒針による攻撃', acid: '蟻酸などの化学攻撃', 'target-part': '部位別攻撃', terrain: '地形の利用', recruit: 'フェロモンによる増援',
  'trap-jaw': '大顎の瞬間閉鎖', jump: '跳躍', raid: '略奪（他種の巣）', swarm: '群れでの掃討', scavenge: '死骸あさり',
};

export type MandibleKind = 'short' | 'long' | 'trap' | 'sickle' | 'serrated' | 'leafcut' | 'crusher';
export type GasterKind = 'round' | 'heart' | 'elongate' | 'replete';

/** 3Dモデルを組み立てる形の数値（ゲーム上の設定。写真や他者のモデルは使わない） */
export interface Morph {
  head: number;        // 頭の幅（胸=1）
  majorHead: number;   // 大型働きアリ・兵隊の頭の倍率（単形なら1）
  mand: MandibleKind;
  mandLen: number;     // 顎の長さ（頭長=1）
  nodes: 1 | 2;        // 腹柄節の数
  spines: number;      // 前伸腹節の棘 0..1
  sting: boolean;
  eye: number;         // 目の大きさ 0..1
  leg: number;         // 脚の長さ（体長=1）
  antenna: number;     // 触角の長さ（体長=1）
  gaster: GasterKind;
  hair: number;        // 毛の多さ 0..1
  sheen: number;       // 光沢 0..1
  color: { head: string; meso: string; gaster: string; leg: string };
}

export type QueenSystem = 'monogyne' | 'polygyne' | 'facultative' | 'queenless';
export type Founding = 'claustral' | 'semi-claustral' | 'temp-parasite' | 'slave-maker' | 'budding' | 'fission' | 'gamergate' | 'parthenogenetic';
export type WorkerRepro = 'none' | 'male-eggs' | 'thelytoky' | 'gamergate';
export type Activity = 'diurnal' | 'nocturnal' | 'crepuscular' | 'any';
export type Recruit = 'mass' | 'group' | 'tandem' | 'solo';

export interface AntSpecies {
  id: string;
  ja: string; en: string; sci: string; subfamily: string;
  region: string;            // 生息地域
  habitatText: string;       // 生息環境
  climates: Climate[];
  habitats: Habitat[];
  lengthMm: { worker: [number, number]; queen: [number, number]; male: [number, number] };
  massMg: { worker: [number, number]; queen: number };
  appearance: string;
  queen: string; worker: string; male: string;
  castes: string;
  polymorphism: 'mono' | 'di' | 'poly';
  soldier: boolean;
  lifespan: { queenYears: number; workerDays: number; maleDays: number };
  reproduction: string;
  queenSystem: QueenSystem;
  founding: Founding;
  workerRepro: WorkerRepro;
  multiMating: boolean;      // 女王が複数回交尾するか
  flightMonths: number[];    // 結婚飛行の月（北半球基準。南半球種は現地季節を北半球へ読み替え）
  flightTime: 'day' | 'evening' | 'night' | 'none';
  eggsPerDayMax: number;
  devDays: { egg: number; larva: number; pupa: number }; // 25℃前後での目安
  cocoon: boolean;
  diet: string;
  dietMix: { prey: number; carrion: number; sugar: number; seeds: number; fungus: number }; // 合計1
  tendsAphids: boolean;
  hunting: string;
  huntActs: HuntAct[];
  mandible: string;
  venom: boolean; sting: boolean; acid: boolean;
  mobility: string;
  speedMmS: number;          // 働きアリの歩行速度の目安
  canJump: boolean; arboreal: boolean;
  social: string;
  nesting: string;
  nests: NestType[];
  tempC: { min: number; opt: number; max: number }; // 活動できる気温
  humidity: { min: number; max: number };           // 好む相対湿度（%）
  colony: { typical: [number, number]; max: number };
  activity: Activity;
  recruit: Recruit;
  aggression: number;        // 0..1 ゲーム上の設定
  behaviors: string[];       // 固有の行動
  morph: Morph;
  sources: Source[];
  basis: Partial<Record<'length' | 'mass' | 'lifespan' | 'eggs' | 'dev' | 'colony' | 'temp' | 'humidity' | 'speed', Basis>>;
  confidence: 'A' | 'B' | 'C'; // A=複数の資料で一致 B=資料1つ・概数 C=近縁種からの推定を含む
}

export type OrgGroup = 'beetle' | 'lepidoptera' | 'orthoptera' | 'diptera' | 'hymenoptera' | 'hemiptera' | 'cockroach' | 'mantis' | 'spider' | 'myriapod' | 'worm' | 'bird' | 'amphibian' | 'reptile' | 'other-invert' | 'termite';
export const GROUP_LABEL: Record<OrgGroup, string> = {
  beetle: '甲虫類', lepidoptera: 'チョウ・ガ類', orthoptera: 'バッタ・コオロギ類', diptera: 'ハエ・カ類', hymenoptera: 'ハチ類', hemiptera: 'カメムシ・アブラムシ類',
  cockroach: 'ゴキブリ類', mantis: 'カマキリ類', spider: 'クモ類', myriapod: 'ムカデ・ヤスデ類', worm: 'ミミズ等', bird: '鳥類', amphibian: '両生類', reptile: '爬虫類',
  'other-invert': 'その他の無脊椎動物', termite: 'シロアリ類',
};

export type Defense = 'exoskeleton' | 'venom' | 'chemical' | 'mimicry' | 'camouflage' | 'hiding' | 'group' | 'bite' | 'flight' | 'jump' | 'speed' | 'spines' | 'autotomy' | 'roll' | 'slime' | 'sting';
export const DEFENSE_LABEL: Record<Defense, string> = {
  exoskeleton: '硬い外骨格', venom: '毒', chemical: '化学防御（悪臭・刺激物）', mimicry: '擬態', camouflage: '保護色', hiding: '隠れる', group: '集団防衛',
  bite: 'かみつき', flight: '飛んで逃げる', jump: '跳んで逃げる', speed: '速く走る', spines: 'とげ・毛', autotomy: '自切', roll: '丸まる', slime: '粘液', sting: '毒針',
};

export type Life = 'complete' | 'incomplete' | 'ametabolous' | 'vertebrate-egg' | 'live';
export interface Organism {
  id: string;
  ja: string; en: string; sci: string;
  group: OrgGroup;
  climates: Climate[];
  habitats: Habitat[];
  lengthMm: number;          // 成体の体長の目安
  massMg: number;            // 成体の体重の目安
  life: Life;                // 成長段階の型
  stages: string[];          // 表示用の成長段階
  lifespanDays: number;      // 成体の寿命の目安
  genDays: number;           // 卵から成体までの日数の目安
  clutch: number;            // 1回の産卵数（産子数）の目安
  activity: Activity;
  diet: 'predator' | 'herbivore' | 'omnivore' | 'detritivore' | 'nectar' | 'sap' | 'blood' | 'fungus';
  eatsAnts: number;          // アリを食べる度合い 0..1
  defenses: Defense[];
  canFly: boolean; canJump: boolean;
  speedMmS: number;
  overwinter: 'egg' | 'larva' | 'pupa' | 'adult' | 'migrate' | 'hibernate' | 'none';
  dormancy: boolean;         // 休眠・夏眠を含む
  antRelation: 'prey' | 'predator' | 'mutualist' | 'competitor' | 'parasite' | 'neutral' | 'danger';
  note: string;              // 図鑑の一言（生態）
  shape: 'beetle' | 'caterpillar' | 'moth' | 'butterfly' | 'grasshopper' | 'cricket' | 'fly' | 'mosquito' | 'wasp' | 'bee' | 'bug' | 'aphid' | 'cicada' | 'roach' | 'mantis' | 'spider' | 'centipede' | 'millipede' | 'worm' | 'snail' | 'slug' | 'bird' | 'frog' | 'salamander' | 'lizard' | 'snake' | 'termite' | 'woodlouse' | 'springtail' | 'larva' | 'earwig' | 'scorpion' | 'antlion' | 'mite' | 'toad';
  color: string; color2: string;
  confidence: 'A' | 'B' | 'C';
  source: string;            // 主な資料（BIOLOGY_SOURCES.md の記号）
}
