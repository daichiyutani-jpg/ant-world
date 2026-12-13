/** 管理画面（指示書 21章の26画面）。データはすべて Worker への問い合わせで取る */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { query, act, send, useStore } from './bridge';
import type { GameCtx } from './Game';
import { ANTS, ANT_BY_ID } from '../sim/data/ants';
import { ORGANISMS, ORG_BY_ID } from '../sim/data/organisms';
import { BASIS_LABEL, HABITAT_LABEL, GROUP_LABEL as ORG_GROUP_LABEL, DEFENSE_LABEL } from '../sim/data/types';
import { CLIMATE_LABEL as CL } from './util';
import { ROLE_LABEL, TACTIC_LABEL, CASTE_LABEL, type Role, type Tactic } from '../sim/state';
import { fmtMg, MODE_LABEL } from './util';
import { CAM_LABEL, type CamMode } from '../render/view';
import { HELP } from './help';

export type ScreenKey = 'home' | 'field' | 'nest' | 'ants' | 'ant' | 'favs' | 'naming' | 'tracking' | 'queens' | 'lineage' | 'squads' | 'hunt' | 'food' | 'roles' | 'ecomap' | 'pheromone' | 'stats' | 'antdex' | 'orgdex' | 'log' | 'notices' | 'auto' | 'observe' | 'colonies' | 'graveyard' | 'help' | 'settings';
export const SCREENS: Record<ScreenKey, { label: string; note: string; full?: boolean }> = {
  home: { label: 'ホーム', note: 'コロニーの状態のまとめ' },
  field: { label: '地上フィールド', note: '縄張り・発見・カメラ' },
  nest: { label: '巣の管理', note: '部屋・トンネル・掘削', full: true },
  ants: { label: '個体一覧', note: '全個体を絞り込み・並べ替え', full: true },
  ant: { label: '個体詳細', note: '', full: true },
  favs: { label: 'お気に入り個体', note: '登録した個体' },
  naming: { label: '個体命名', note: '個体に名前を付ける' },
  tracking: { label: '個体追跡', note: '選んだ個体をカメラで追う' },
  queens: { label: '女王アリ管理', note: '女王・新女王・雄・繁殖', full: true },
  lineage: { label: '血統・家系図', note: '親子・世代・血縁', full: true },
  squads: { label: '部隊編成', note: '狩猟部隊を作る' },
  hunt: { label: '狩猟指揮', note: '獲物と範囲・戦術・記録', full: true },
  food: { label: '食料・資源管理', note: '蓄え・栄養・腐敗' },
  roles: { label: '役割分担管理', note: '役割の人数と目標' },
  ecomap: { label: '生態系マップ', note: '獲物・天敵・縄張り', full: true },
  pheromone: { label: 'フェロモンマップ', note: '道しるべ・警報・動員', full: true },
  stats: { label: '統計・分析', note: 'グラフと記録', full: true },
  antdex: { label: 'アリ図鑑', note: '30種', full: true },
  orgdex: { label: '生物図鑑', note: '100種', full: true },
  log: { label: '活動記録・年表', note: '出来事の記録', full: true },
  notices: { label: '通知・警告', note: '重要な知らせ' },
  auto: { label: '自動運営設定', note: '自動化と方針' },
  observe: { label: '観察・撮影モード', note: 'カメラとUI非表示' },
  colonies: { label: '複数コロニー切替', note: '自分のコロニー' },
  graveyard: { label: '死亡個体記録', note: '死んだ個体と追悼', full: true },
  help: { label: 'チュートリアル・ヘルプ', note: '遊び方と用語', full: true },
  settings: { label: '設定・データ', note: '自動停止・不在中・画質・終了' },
};
export const MENUS: { key: string; label: string; icon: string; items: ScreenKey[] }[] = [
  { key: 'nest', label: '巣', icon: '⛰', items: ['home', 'nest', 'queens', 'food', 'roles'] },
  { key: 'field', label: '地上', icon: '🌿', items: ['field', 'ecomap', 'pheromone', 'observe'] },
  { key: 'ants', label: '個体', icon: '🐜', items: ['ants', 'favs', 'naming', 'tracking', 'lineage', 'graveyard'] },
  { key: 'hunt', label: '狩猟', icon: '⚔', items: ['hunt', 'squads'] },
  { key: 'manage', label: '管理', icon: '☰', items: ['stats', 'notices', 'log', 'auto', 'colonies', 'antdex', 'orgdex', 'help', 'settings'] },
];

/** 一定間隔で問い合わせる */
function usePoll<T>(name: string, args: Record<string, unknown> = {}, ms = 2000): [T | null, () => void] {
  const [d, setD] = useState<T | null>(null);
  const key = JSON.stringify(args);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const pull = async () => { const r = await query<T>(name, JSON.parse(key)); if (alive) setD(r); };
    void pull(); const iv = ms > 0 ? setInterval(pull, ms) : 0;
    return () => { alive = false; if (iv) clearInterval(iv); };
  }, [name, key, ms, n]);
  return [d, () => setN((x) => x + 1)];
}
const Bar = ({ v, color }: { v: number; color?: string }) => <div className="bar"><i style={{ width: `${Math.max(0, Math.min(100, v))}%`, background: color }} /></div>;
const Loading = () => <small>読み込み中…</small>;
function Tabs<T extends string>({ items, value, onChange }: { items: [T, string][]; value: T; onChange: (v: T) => void }) { return <div className="tabs">{items.map(([k, l]) => <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>; }

/** 折れ線グラフ（canvas） */
function Chart({ series, labels }: { series: { name: string; color: string; data: number[] }[]; labels?: string[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current; if (!cv) return; const d = window.devicePixelRatio || 1;
    cv.width = cv.clientWidth * d; cv.height = cv.clientHeight * d; const g = cv.getContext('2d')!;
    g.clearRect(0, 0, cv.width, cv.height);
    const all = series.flatMap((s) => s.data); const max = Math.max(1, ...all); const n = Math.max(2, ...series.map((s) => s.data.length));
    g.strokeStyle = '#3a3428'; g.lineWidth = 1; for (let i = 0; i <= 4; i++) { const y = cv.height - 14 * d - (cv.height - 24 * d) * (i / 4); g.beginPath(); g.moveTo(0, y); g.lineTo(cv.width, y); g.stroke(); }
    g.fillStyle = '#b3a88f'; g.font = `${10 * d}px sans-serif`; g.fillText(String(Math.round(max)), 4 * d, 12 * d);
    for (const s of series) { g.strokeStyle = s.color; g.lineWidth = 2 * d; g.beginPath(); s.data.forEach((v, i) => { const x = (i / (n - 1)) * (cv.width - 8 * d) + 4 * d; const y = cv.height - 14 * d - (cv.height - 24 * d) * (v / max); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); }
    if (labels?.length) { g.fillStyle = '#b3a88f'; g.fillText(labels[0], 4 * d, cv.height - 2 * d); g.textAlign = 'right'; g.fillText(labels[labels.length - 1], cv.width - 4 * d, cv.height - 2 * d); g.textAlign = 'left'; }
  }, [series, labels]);
  return <div><canvas ref={ref} className="chart" /><div className="row">{series.map((s) => <small key={s.name} style={{ color: s.color }}>■ {s.name}</small>)}</div></div>;
}

// ───────────────────────── 巣 ─────────────────────────
type Home = { sp: { ja: string; sci: string }; label: string; alive: boolean; counts: Record<string, number>; slaves: number; hostWorkers: number; food: { total: number; carb: number; prot: number }; nest: { type: string; chambers: number; vol: number; need: number; temp: number; hum: number; flood: number; co2: number } | null; queens: { id: number; name: string; health: number; hunger: number; age: number; eggs: number; sperm: number }[]; today: Record<string, number>; territory: number; log: { text: string; kind: string }[]; hunts: { id: number; prey: string; result: string; n: number }[] };
function HomeS({ ctx }: { ctx: GameCtx }) {
  const [d] = usePoll<Home>('home', {}, 1500);
  if (!d) return <Loading />;
  const k = d.counts;
  return (<div className="col">
    <div className="card"><b>{d.sp.ja}</b> <small><i>{d.sp.sci}</i></small><br /><small>{d.label}{!d.alive && '（全滅）'}</small></div>
    <div className="grid3">{[['働きアリ', k.worker + k.major], ['女王', k.queen + k.gamergate], ['新女王・雄', k.gyne + k.male], ['卵', k.eggs], ['幼虫', k.larvae], ['蛹', k.pupae]].map(([l, v]) => <div key={l as string} className="card" style={{ textAlign: 'center' }}><small>{l}</small><br /><b style={{ fontSize: 20 }}>{v}</b></div>)}</div>
    {(d.slaves > 0 || d.hostWorkers > 0) && <small>同居している他種の働きアリ：{d.slaves || d.hostWorkers}匹（{d.slaves ? '奴隷狩りで連れてきた' : '一時的な社会寄生の宿主'}）</small>}
    <div className="card col"><b>食料 {fmtMg(d.food.total)}</b><small>炭水化物の蓄え</small><Bar v={d.food.carb} /><small>タンパク質の蓄え</small><Bar v={d.food.prot} color="#c9a14a" /></div>
    {d.nest && <div className="card kv"><span>巣</span><span>部屋 {d.nest.chambers}・容積 {d.nest.vol}cm³（必要 {d.nest.need}）</span><span>巣の中</span><span>{d.nest.temp}℃・湿度 {d.nest.hum}%</span><span>浸水 / 空気</span><span>{d.nest.flood}% / CO₂ {d.nest.co2}%</span><span>縄張り</span><span>{d.territory} m²</span></div>}
    {d.queens.map((q) => <div key={q.id} className="item" onClick={() => ctx.open('ant', q.id)}><div className="grow"><b>{q.name}</b><br /><small>健康 {q.health}%・満腹 {q.hunger}%・{q.age}日目・産卵 {q.eggs}・精子 {q.sperm.toLocaleString()}</small></div></div>)}
    <div className="card kv"><span>今日</span><span>産卵 {d.today.eggs}・羽化 {d.today.eclosed}・死亡 {d.today.deaths}・狩り {d.today.huntOk}/{d.today.hunts}</span></div>
    <h3>最近の出来事</h3><div className="list">{d.log.map((l, i) => <small key={i}>・{l.text}</small>)}</div>
  </div>);
}

type NestQ = { sp: string; nestsText: string; need: number; autoDig: boolean; nests: { id: number; type: string; abandoned: boolean; vol: number; temp: number; hum: number; flood: number; co2: number; entrances: number; chambers: { id: number; kind: string; name: string; z: number; r: number; dug: number; flooded: number; collapsed: boolean; vol: number }[] }[]; brood: { stage: string; count: number; progress: number; gyne: boolean; sex: string }[] };
const KINDS: [string, string][] = [['queen', '女王部屋'], ['egg', '卵の育児室'], ['larva', '幼虫の育児室'], ['pupa', '蛹の育児室'], ['food', '食料保管室'], ['seed', '種子の貯蔵室'], ['rest', '休息室'], ['infirmary', '負傷個体の部屋'], ['waste', '廃棄物置き場'], ['fungus', 'キノコ栽培室'], ['entrance', '出入口'], ['general', '広間']];
function NestS({ ctx }: { ctx: GameCtx }) {
  const [d, re] = usePoll<NestQ>('nest', {}, 2500);
  const [kind, setKind] = useState('general'); const [depth, setDepth] = useState(20);
  if (!d) return <Loading />;
  const n = d.nests.find((x) => !x.abandoned) ?? d.nests[0];
  return (<div className="col">
    <div className="row"><button onClick={() => ctx.setCam('underground')}>地下断面で見る</button><label className="row"><input type="checkbox" checked={d.autoDig} onChange={async (e) => { await act('policy', { patch: { autoDig: e.target.checked } }); re(); }} />自動で巣を広げる</label></div>
    <small>{d.sp}の巣：{d.nestsText}</small>
    {n && <div className="card kv"><span>容積</span><span>{n.vol}cm³（必要の目安 {d.need}cm³）</span><span>環境</span><span>{n.temp}℃・湿度{n.hum}%・浸水{n.flood}%・CO₂{n.co2}%・出入口{n.entrances}</span></div>}
    <h3>部屋（設計図）</h3>
    <table><thead><tr><th>部屋</th><th>深さ</th><th>大きさ</th><th>掘削</th><th /></tr></thead><tbody>
      {n?.chambers.map((c) => <tr key={c.id}><td>{c.name}{c.collapsed ? '（崩落）' : ''}{c.flooded > 10 ? `💧${c.flooded}%` : ''}</td><td>{Math.abs(c.z).toFixed(0)}cm</td><td>{c.vol.toFixed(1)}cm³</td><td>{c.dug}%</td><td>{c.dug < 100 && c.kind !== 'entrance' && <button className="sm" onClick={async () => { await act('cancelChamber', { id: c.id }); re(); }}>取消</button>}</td></tr>)}
    </tbody></table>
    <div className="card col"><b>部屋を追加する（自由な巣作り）</b>
      <select value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <div className="row"><span>深さ</span><input type="range" min={2} max={200} value={depth} onChange={(e) => setDepth(Number(e.target.value))} className="grow" /><span>{depth}cm</span></div>
      <button onClick={async () => { await act('planChamber', { kind, depth, nest: n?.id }); re(); }}>設計図に加える</button>
      <small>土の硬さ・木の根・岩盤によって掘る速さが変わります。岩盤より深くは掘れません。</small>
    </div>
    <h3>卵・幼虫・蛹</h3><div className="list">{d.brood.map((b, i) => <small key={i}>{({ egg: '卵', larva: '幼虫', pupa: '蛹' } as Record<string, string>)[b.stage]} {b.count}匹・発育 {b.progress}%{b.sex === 'M' ? '・雄' : b.gyne ? '・新女王候補' : ''}</small>)}</div>
  </div>);
}

type QueensQ = { queenSystem: string; founding: string; multiMating: boolean; flightMonths: number[]; flightTime: string; queens: Row[]; gynes: Row[]; males: Row[]; policy: { releaseAlates: boolean; keepGynes: number; autoBreed: boolean }; orphanedAt: string | null };
type Row = { id: number; name: string; casteJa: string; roleJa: string; age: number; health: number; hunger: number; score: number; fav: boolean; sperm?: number; eggs?: number; mates?: number; fert?: number; injured: boolean; sick: boolean; gen: number; size: number };
function QueensS({ ctx }: { ctx: GameCtx }) {
  const [d, re] = usePoll<QueensQ>('queens', {}, 2500);
  const [gyne, setGyne] = useState<number | null>(null); const [mates, setMates] = useState<number[]>([]);
  if (!d) return <Loading />;
  const SYS: Record<string, string> = { monogyne: '単女王制', polygyne: '多女王制', facultative: '条件により多女王', queenless: '女王なし（働きアリが産卵）' };
  return (<div className="col">
    <div className="card kv"><span>女王制</span><span>{SYS[d.queenSystem]}</span><span>交尾</span><span>{d.multiMating ? '複数の雄と交尾する' : '1匹の雄と交尾する'}</span><span>結婚飛行</span><span>{d.flightMonths.length ? `${d.flightMonths.join('・')}月（${({ day: '昼', evening: '夕方', night: '夜', none: 'なし' } as Record<string, string>)[d.flightTime]}）` : 'しない'}</span></div>
    {d.orphanedAt && <div className="toast warn">女王を失っています（{d.orphanedAt}から）</div>}
    <h3>女王・産卵する個体</h3>{d.queens.map((q) => <div key={q.id} className="item" onClick={() => ctx.open('ant', q.id)}><div className="grow"><b>{q.name}</b><br /><small>健康{q.health}%・{q.age}日目・産卵{q.eggs}・精子{q.sperm?.toLocaleString()}・交尾相手{q.mates}・繁殖力{q.fert}</small></div></div>)}
    <h3>新女王（未交尾）{d.gynes.length}匹</h3>
    {d.gynes.slice(0, 40).map((g) => <div key={g.id} className={'item' + (gyne === g.id ? ' sel' : '')} onClick={() => setGyne(gyne === g.id ? null : g.id)}><div className="grow"><b>{g.name}</b><br /><small>体長{g.size}mm・能力{g.score}・{g.gen}世代</small></div></div>)}
    <h3>雄アリ {d.males.length}匹</h3>
    {gyne && <small>交尾させる雄を選んでください（選ばなければ外から来た雄と交尾します）</small>}
    {d.males.slice(0, 40).map((m) => <div key={m.id} className={'item' + (mates.includes(m.id) ? ' sel' : '')} onClick={() => gyne && setMates(mates.includes(m.id) ? mates.filter((x) => x !== m.id) : [...mates, m.id])}><div className="grow"><b>{m.name}</b><br /><small>体長{m.size}mm・能力{m.score}</small></div></div>)}
    {gyne && <button className="primary" onClick={() => ctx.pickMode('新しいコロニーの場所を選ぶ', async (x, y) => { const r = await act('foundColony', { gyne, x, y, mates }); if (r.ok) useStore.getState().toast('新しいコロニーを作りました（複数コロニー切替で選べます）'); setGyne(null); setMates([]); })}>選んだ新女王で新しいコロニーを作る（場所を選ぶ）</button>}
    <div className="card col">
      <label className="row"><input type="checkbox" checked={d.policy.autoBreed} onChange={async (e) => { await act('policy', { patch: { autoBreed: e.target.checked } }); re(); }} />時期が来たら新女王・雄を育てる</label>
      <label className="row"><input type="checkbox" checked={d.policy.releaseAlates} onChange={async (e) => { await act('policy', { patch: { releaseAlates: e.target.checked } }); re(); }} />結婚飛行に送り出す（オフで巣に残す）</label>
      <div className="row"><span>巣に残す新女王</span><input type="number" min={0} max={50} value={d.policy.keepGynes} onChange={async (e) => { await act('policy', { patch: { keepGynes: Number(e.target.value) } }); re(); }} style={{ width: 80 }} /><small>匹（多女王制の種で女王を増やす）</small></div>
    </div>
  </div>);
}

type FoodQ = { diet: string; dietMix: Record<string, number>; total: number; pools: Record<string, number>; fill: { carb: number; prot: number }; items: { kind: string; mg: number }[]; spoiled: number; fungus: number; replete: number; waste: number; corpses: number; today: { in: number; out: number }; total30: { in: number; out: number }; aphidTrees: number; tendsAphids: boolean; policy: { feedPriority: string; autoForage: boolean; autoFeed: boolean } };
function FoodS() {
  const [d, re] = usePoll<FoodQ>('food', {}, 2000);
  if (!d) return <Loading />;
  return (<div className="col">
    <small>食性：{d.diet}</small>
    <div className="card col"><b>すぐ使える栄養</b><div className="kv">{Object.entries({ protein: 'タンパク質', carb: '炭水化物', fat: '脂質', water: '水分', mineral: 'ミネラル' }).map(([k, l]) => <><span key={k}>{l}</span><span key={k + 'v'}>{fmtMg(d.pools[k])}</span></>)}</div>
      <small>炭水化物の充足</small><Bar v={d.fill.carb} /><small>タンパク質の充足</small><Bar v={d.fill.prot} color="#c9a14a" /></div>
    <div className="card col"><b>保管中の食料（{fmtMg(d.total)}）</b>{d.items.map((i) => <small key={i.kind}>{i.kind}：{fmtMg(i.mg)}</small>)}{d.spoiled > 0 && <small style={{ color: 'var(--danger)' }}>腐敗・汚染：{d.spoiled}件（病気の原因になります）</small>}</div>
    <div className="card kv"><span>今日</span><span>獲得 {fmtMg(d.today.in)}・消費 {fmtMg(d.today.out)}</span><span>30日</span><span>獲得 {fmtMg(d.total30.in)}・消費 {fmtMg(d.total30.out)}</span>{d.fungus > 0 && <><span>菌園</span><span>{fmtMg(d.fungus)}</span></>}{d.replete > 0 && <><span>貯蔵係の蜜</span><span>{fmtMg(d.replete)}</span></>}<span>廃棄物</span><span>{fmtMg(d.waste)}・死骸 {d.corpses}</span>{d.tendsAphids && <><span>アブラムシ</span><span>{d.aphidTrees}本の木で世話</span></>}</div>
    <div className="card col"><b>配り方</b>
      <label className="row"><input type="radio" checked={d.policy.feedPriority === 'queen-brood'} onChange={async () => { await act('policy', { patch: { feedPriority: 'queen-brood' } }); re(); }} />女王と幼虫を優先</label>
      <label className="row"><input type="radio" checked={d.policy.feedPriority === 'even'} onChange={async () => { await act('policy', { patch: { feedPriority: 'even' } }); re(); }} />均等に配る</label>
      <label className="row"><input type="checkbox" checked={d.policy.autoForage} onChange={async (e) => { await act('policy', { patch: { autoForage: e.target.checked } }); re(); }} />自動で採餌する</label>
    </div>
  </div>);
}

type RolesQ = { roles: { role: Role; label: string; n: number; locked: number; target: number | null }[]; total: number };
function RolesS() {
  const [d, re] = usePoll<RolesQ>('roles', {}, 2000);
  if (!d) return <Loading />;
  return (<div className="col">
    <small>アリは年齢とコロニーの必要に応じて自分で役割を変えます（若い個体は巣の中、年を取ると外へ）。目標の割合を決めると、それに近づくように動きます。</small>
    {d.roles.map((r) => <div key={r.role} className="card col"><div className="row"><b className="grow">{r.label}</b><span>{r.n}匹{r.locked ? `（固定${r.locked}）` : ''}</span></div><Bar v={(r.n / Math.max(1, d.total)) * 100} />
      <div className="row"><small>目標</small><input type="range" min={0} max={60} value={Math.round((r.target ?? 0) * 100)} onChange={async (e) => { await act('roleTarget', { role: r.role, value: Number(e.target.value) / 100 }); re(); }} className="grow" /><small>{r.target === null ? '自動' : `${Math.round(r.target * 100)}%`}</small>{r.target !== null && <button className="sm" onClick={async () => { await act('roleTarget', { role: r.role, value: null }); re(); }}>自動</button>}</div></div>)}
  </div>);
}

// ───────────────────────── 地上 ─────────────────────────
function FieldS({ ctx }: { ctx: GameCtx }) {
  const [d] = usePoll<{ discoveries: { id: number; label: string; kind: string; x: number; y: number }[]; colonies: { id: number; player: boolean; sp: string; pop: number; x: number; y: number }[] }>('ecomap', { layer: 'explored' }, 4000);
  const hud = useStore((s) => s.hud);
  return (<div className="col">
    <div className="grid2">{(['overview', 'free', 'macro', 'hunt'] as CamMode[]).map((m) => <button key={m} onClick={() => ctx.setCam(m)}>{CAM_LABEL[m]}</button>)}</div>
    <div className="card kv"><span>天気</span><span>{hud?.weather}・{hud?.tempC}℃・湿度{hud?.humidity}%</span><span>季節</span><span>{hud?.season}</span><span>アリの活動</span><span>{hud?.colony ? `${Math.round(hud.colony.act * 100)}%` : '-'}</span></div>
    <h3>偵察・探索で見つけた場所</h3>
    {!d ? <Loading /> : d.discoveries.length === 0 ? <small>まだありません。「狩猟指揮」から偵察・遠征を指示できます。</small> : <div className="list">{d.discoveries.slice().reverse().slice(0, 40).map((x) => <div key={x.id} className="item" onClick={() => { ctx.view?.focus(x.x, x.y); ctx.setCam('free'); }}><span className="grow">{x.label}</span><small>{x.x.toFixed(1)}, {x.y.toFixed(1)}m</small></div>)}</div>}
    <h3>周りのコロニー</h3>
    {d?.colonies.filter((c) => !c.player).slice(0, 30).map((c) => <div key={c.id} className="item" onClick={() => { ctx.view?.focus(c.x, c.y); ctx.setCam('free'); }}><span className="grow">{c.sp}</span><small>約{c.pop}匹・{c.x.toFixed(1)}, {c.y.toFixed(1)}m</small></div>)}
  </div>);
}

type EcoQ = { pn: number; size: number; val: number[]; owner: number[]; colonies: { id: number; player: boolean; sp: string; x: number; y: number; pop: number }[]; discoveries: { x: number; y: number; label: string; kind: string }[] };
function EcoMapS({ ctx }: { ctx: GameCtx }) {
  const [layer, setLayer] = useState('prey');
  const [d] = usePoll<EcoQ>('ecomap', { layer }, 4000);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current; if (!cv || !d) return; const dpr = window.devicePixelRatio || 1; cv.width = cv.clientWidth * dpr; cv.height = cv.width; const g = cv.getContext('2d')!;
    const k = cv.width / d.pn; const max = Math.max(1e-6, ...d.val);
    const col = layer === 'danger' ? [208, 102, 79] : layer === 'plant' ? [127, 174, 107] : layer === 'water' ? [121, 166, 194] : layer === 'food' ? [217, 164, 65] : layer === 'explored' ? [200, 200, 200] : [201, 161, 74];
    g.fillStyle = '#0f0d0a'; g.fillRect(0, 0, cv.width, cv.height);
    for (let i = 0; i < d.val.length; i++) { const v = Math.sqrt(d.val[i] / max); g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${v})`; g.fillRect((i % d.pn) * k, Math.floor(i / d.pn) * k, k + 0.5, k + 0.5); }
    const owners = new Map(d.colonies.map((c) => [c.id, c]));
    for (let i = 0; i < d.owner.length; i++) { const o = owners.get(d.owner[i]); if (!o) continue; g.strokeStyle = o.player ? '#ffd24a88' : '#ff6a5055'; g.lineWidth = 1; g.strokeRect((i % d.pn) * k + 1, Math.floor(i / d.pn) * k + 1, k - 2, k - 2); }
    for (const c of d.colonies) { const pk = cv.width / d.size; g.fillStyle = c.player ? '#ffd24a' : '#ff8a70'; g.beginPath(); g.arc(c.x * pk, c.y * pk, (c.player ? 6 : 4) * dpr, 0, 6.3); g.fill(); }
  }, [d, layer]);
  return (<div className="col">
    <Tabs items={[['prey', '獲物'], ['danger', '天敵'], ['plant', '植物'], ['food', '食料資源'], ['water', '水'], ['explored', '探索済み']]} value={layer} onChange={setLayer} />
    <canvas ref={ref} className="mapcv" onPointerUp={(e) => { if (!d) return; const r = ref.current!.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width * d.size, y = (e.clientY - r.top) / r.height * d.size; ctx.view?.focus(x, y); ctx.setCam('free'); }} />
    <small>黄色の点と枠＝自分のコロニーと縄張り、赤＝野生のコロニー。地図をタップするとその場所を3Dで見ます。探索していない場所は情報が少なくなります。</small>
  </div>);
}

function PheromoneS() {
  const [ch, setCh] = useState(0);
  const [d] = usePoll<{ size: number; val: number[]; labels: string[]; total: number; region: { x0: number; y0: number; size: number } }>('pheromone', { ch }, 1000);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current; if (!cv || !d || !d.size) return; const dpr = window.devicePixelRatio || 1; cv.width = cv.clientWidth * dpr; cv.height = cv.width; const g = cv.getContext('2d')!;
    const k = cv.width / d.size; const max = Math.max(0.5, ...d.val); const col = [[120, 220, 120], [240, 90, 70], [240, 200, 80], [150, 150, 240]][ch];
    g.fillStyle = '#0f0d0a'; g.fillRect(0, 0, cv.width, cv.height);
    for (let i = 0; i < d.val.length; i++) { if (d.val[i] <= 0) continue; g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${Math.min(1, Math.sqrt(d.val[i] / max))})`; g.fillRect((i % d.size) * k, Math.floor(i / d.size) * k, k + 0.5, k + 0.5); }
  }, [d, ch]);
  return (<div className="col">
    <Tabs items={[[0, '道しるべ'], [1, '警報'], [2, '動員'], [3, '縄張り']].map(([k, l]) => [String(k), l as string]) as [string, string][]} value={String(ch)} onChange={(v) => setCh(Number(v))} />
    <canvas ref={ref} className="mapcv" />
    <small>巣の周り{d?.region.size ?? 12}m四方の、アリが残したにおいの濃さです（{d?.labels[ch]}・合計 {d?.total ?? 0}）。におい（フェロモン）は時間とともに薄れ、広がります。高速で進めている時は細かい計算をしないため変化しません。</small>
  </div>);
}

function ObserveS({ ctx }: { ctx: GameCtx }) {
  return (<div className="col">
    <div className="grid2">{(Object.keys(CAM_LABEL) as CamMode[]).map((m) => <button key={m} onClick={() => ctx.setCam(m)}>{CAM_LABEL[m]}</button>)}</div>
    <small>・1本指で回転、2本指で拡大縮小と移動。🐢でスローモーション（実時間・1/4）。📷でUIを消して撮影できます。<br />・「個体追跡」「アリ目線」は、画面のアリをタップして選んでから使います。<br />・「狩猟カメラ」は進行中の狩りを自動で追います。</small>
    <button onClick={() => send({ t: 'speed', speed: 'real' })}>実時間で観察する（スロー）</button>
  </div>);
}

// ───────────────────────── 個体 ─────────────────────────
type AntsQ = { rows: Row[]; total: number; page: number; per: number };
function AntList({ ctx, fav, pickLabel, onPick }: { ctx: GameCtx; fav?: boolean; pickLabel?: string; onPick?: (r: Row) => void }) {
  const [caste, setCaste] = useState(''); const [role, setRole] = useState(''); const [sort, setSort] = useState('-score'); const [page, setPage] = useState(0); const [search, setSearch] = useState('');
  const [d] = usePoll<AntsQ>('ants', { caste, role, sort, page, fav, search, per: 30 }, 3000);
  return (<div className="col">
    <div className="row"><select value={caste} onChange={(e) => { setCaste(e.target.value); setPage(0); }} className="grow" style={{ width: 'auto' }}><option value="">全階級</option>{Object.entries(CASTE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <select value={role} onChange={(e) => { setRole(e.target.value); setPage(0); }} className="grow" style={{ width: 'auto' }}><option value="">全役割</option>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
    <div className="row"><select value={sort} onChange={(e) => setSort(e.target.value)} className="grow" style={{ width: 'auto' }}><option value="-score">能力が高い順</option><option value="score">能力が低い順</option><option value="-age">年上順</option><option value="age">若い順</option><option value="health">健康が低い順</option><option value="-hunts">狩りの成功が多い順</option><option value="-size">体が大きい順</option><option value="id">番号順</option></select>
      <input placeholder="名前・番号" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} style={{ width: 120 }} /></div>
    {!d ? <Loading /> : <>
      <small>{d.total}匹</small>
      <div className="list">{d.rows.map((r) => <div key={r.id} className="item" onClick={() => (onPick ? onPick(r) : ctx.open('ant', r.id))}>
        <div className="grow"><b>{r.fav ? '★ ' : ''}{r.name}</b> <small>{r.casteJa}・{r.roleJa}</small><br /><small>{r.age}日目・体長{r.size}mm・健康{r.health}%・満腹{r.hunger}%{r.injured ? '・負傷' : ''}{r.sick ? '・病気' : ''}</small></div>
        <b>{r.score}</b>{pickLabel && <button className="sm">{pickLabel}</button>}</div>)}</div>
      <div className="row"><button className="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>前へ</button><small className="grow" style={{ textAlign: 'center' }}>{page + 1} / {Math.max(1, Math.ceil(d.total / d.per))}</small><button className="sm" disabled={(page + 1) * d.per >= d.total} onClick={() => setPage(page + 1)}>次へ</button></div>
    </>}
  </div>);
}

type AntQ = { id: number; name: string; named: boolean; fav: boolean; dead: boolean; deadInfo?: { t: number; cause: string; place: string }; sp: string; sci: string; colony: string; caste: string; casteKey: string; sex: string; gen: number; born: string; age: number; lifespan: number; size: number; mass: number; role: Role; roleJa: string; roleLocked: boolean; policy: string; health: number; hunger: number; water: number; fatigue: number; stress: number; nutrition: number; abilities: { key: string; label: string; v: number }[]; overall: number; temperament: string; genome: { label: string; v: number }[]; homo: number; diploidMale: boolean; exp: { label: string; v: number }[]; expCap: number; expPrey: { prey: string; n: number }[]; injuries: { legs: number; legMask: number; antennae: number; mandible: number; body: number }; infection: { kind: string; level: number; agent: string } | null; hunts: { n: number; success: number; kills: number; contribution: number }; activity: Record<string, number>; history: { t: number; v: number[] }[]; log: { text: string; when: string }[]; injuryLog: { text: string; when: string }[]; mother: { id: number; name: string } | null; father: { id: number; name: string } | null; mates?: { id: number; share: number }[]; sperm?: number; eggsLaid?: number; now: { state: string; reason: string } | null };
function AntS({ ctx, id }: { ctx: GameCtx; id: number }) {
  const [d, re] = usePoll<AntQ>('ant', { id }, 2000);
  const [tab, setTab] = useState('state'); const [nm, setNm] = useState<string | null>(null);
  if (!d) return <Loading />;
  return (<div className="col">
    <div className="row"><b style={{ fontSize: 18 }} className="grow">{d.fav ? '★ ' : ''}{d.name}{d.dead ? '（死亡）' : ''}</b>
      {!d.dead && <button className="sm" onClick={async () => { await act('fav', { id, on: !d.fav }); re(); }}>{d.fav ? '★お気に入り解除' : '☆お気に入り'}</button>}</div>
    <small>{d.sp}・{d.caste}・{d.sex}・第{d.gen}世代・{d.colony}</small>
    {d.now && <div className="card"><b>{d.now.state}</b><br /><small>理由：{d.now.reason}</small></div>}
    {d.dead && d.deadInfo && <div className="card">死因：{d.deadInfo.cause}（{d.deadInfo.place}）</div>}
    {nm !== null ? <div className="row"><input value={nm} maxLength={16} onChange={(e) => setNm(e.target.value)} className="grow" /><button onClick={async () => { await act('rename', { id, name: nm }); setNm(null); re(); }}>決定</button></div>
      : <div className="row"><button className="sm" onClick={() => setNm(d.named ? d.name : '')}>名前を付ける</button>{!d.dead && <><button className="sm" onClick={() => { ctx.select(id); ctx.setCam('follow'); }}>追跡カメラ</button><button className="sm" onClick={() => ctx.open('lineage', id)}>家系図</button></>}</div>}
    <Tabs items={[['state', '状態'], ['ability', '能力'], ['gene', '遺伝'], ['exp', '経験'], ['log', '経歴']]} value={tab} onChange={setTab} />
    {tab === 'state' && <div className="col">
      <div className="kv"><span>年齢</span><span>{d.age}日（寿命の目安 {d.lifespan}日）</span><span>体</span><span>体長 {d.size}mm・体重 {d.mass}mg</span><span>幼虫期の栄養</span><span>{d.nutrition}%</span><span>生まれた日</span><span>{d.born}</span></div>
      {[['健康', d.health], ['満腹', d.hunger], ['水分', d.water], ['疲労', d.fatigue], ['ストレス', d.stress]].map(([l, v]) => <div key={l as string}><small>{l} {v}%</small><Bar v={v as number} color={l === '疲労' || l === 'ストレス' ? '#d0664f' : undefined} /></div>)}
      <AntDiagram legMask={d.injuries.legMask} antennae={d.injuries.antennae} />
      <small>負傷：脚の欠損 {d.injuries.legs}本・触角 {d.injuries.antennae}本・顎 {d.injuries.mandible}%・体 {d.injuries.body}%{d.infection ? `・感染：${d.infection.agent}（${Math.round(d.infection.level * 100)}%）` : ''}</small>
      {!d.dead && <div className="card col"><b>役割：{d.roleJa}{d.roleLocked ? '（固定）' : '（自動）'}</b>
        <select value={d.roleLocked ? d.role : ''} onChange={async (e) => { await act('role', { id, role: e.target.value || null }); re(); }}><option value="">自動で決める</option>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}に固定</option>)}</select></div>}
      {!d.dead && d.casteKey !== 'queen' && d.casteKey !== 'male' && <div className="card col"><b>育成方針</b>
        <select value={d.policy} onChange={async (e) => { await act('antPolicy', { id, policy: e.target.value }); re(); }}>{Object.entries(POLICY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <small>選んだ仕事に就きやすくなり、その経験が積まれます。体格や遺伝で決まる上限は変わりません。</small></div>}
      {d.mates && <div className="kv"><span>交尾相手</span><span>{d.mates.length}匹</span><span>貯精嚢の精子</span><span>{d.sperm?.toLocaleString()}</span><span>産んだ卵</span><span>{d.eggsLaid ?? 0}</span></div>}
      <div className="kv"><span>母</span><span>{d.mother ? <a onClick={() => ctx.open('ant', d.mother!.id)} style={{ color: 'var(--accent)' }}>{d.mother.name}</a> : '不明（創始個体）'}</span><span>父</span><span>{d.father?.name ?? 'なし（未受精卵・単為生殖・不明）'}</span></div>
    </div>}
    {tab === 'ability' && <div className="col"><b>総合 {d.overall}</b><small>性格：{d.temperament}</small>
      {d.abilities.map((a) => <div key={a.key}><small>{a.label} {a.v}</small><Bar v={a.v} /></div>)}
      {d.history.length > 1 && <Chart series={[{ name: '攻撃', color: '#d0664f', data: d.history.map((h) => h.v[0]) }, { name: '速さ', color: '#79a6c2', data: d.history.map((h) => h.v[2]) }, { name: '運搬', color: '#7fae6b', data: d.history.map((h) => h.v[4]) }, { name: '育児', color: '#c9a14a', data: d.history.map((h) => h.v[7]) }]} />}
      <small>能力は「遺伝 × 幼虫期の栄養と体の大きさ × 経験 × 健康 × 年齢 × 負傷」で決まります。経験で上がる幅は個体ごとに上限があります。</small></div>}
    {tab === 'gene' && <div className="col">{d.genome.map((g) => <div key={g.label} className="row"><small style={{ width: 110 }}>{g.label}</small><div className="grow"><Bar v={50 + g.v * 25} /></div><small>{g.v > 0 ? '+' : ''}{g.v}</small></div>)}<small>ホモ接合の割合 {d.homo}%{d.diploidMale ? '・二倍体の雄（近親交配のしるし）' : ''}</small><small>アリは半倍数性：雌は両親から、雄は母からだけ遺伝子を受け継ぎます。</small></div>}
    {tab === 'exp' && <div className="col">{d.exp.map((e) => <div key={e.label}><small>{e.label} {e.v}</small><Bar v={Math.min(100, e.v)} /></div>)}<small>経験による伸びの上限：+{d.expCap}%</small>{d.expPrey.length > 0 && <><b>獲物ごとの経験</b>{d.expPrey.map((p) => <small key={p.prey}>{p.prey}：{p.n}回</small>)}</>}
      <div className="kv"><span>狩り</span><span>{d.hunts.n}回・成功{d.hunts.success}・貢献{d.hunts.contribution}</span><span>歩いた距離</span><span>{d.activity.walkM}m</span><span>運んだ食料</span><span>{fmtMg(d.activity.foodMg)}</span><span>掘った量</span><span>{d.activity.dugCm3}cm³</span></div></div>}
    {tab === 'log' && <div className="list">{[...d.injuryLog.map((l) => ({ ...l, inj: true })), ...d.log].map((l, i) => <small key={i} style={{ color: 'inj' in l ? 'var(--danger)' : undefined }}>{l.when}　{l.text}</small>)}</div>}
  </div>);
}

/** 脚・触角の欠損を図で示す */
const POLICY_LABEL: Record<string, string> = { auto: '適性に応じて自動で育てる', hunt: '狩りを中心に育てる', gather: '採集を中心に育てる', nurse: '育児を中心に育てる', dig: '掘削を中心に育てる', guard: '防衛を中心に育てる' };
function AntDiagram({ legMask, antennae }: { legMask: number; antennae: number }) {
  const legs = [[30, 30, 8, 14], [50, 30, 50, 6], [70, 30, 92, 14], [30, 50, 8, 64], [50, 50, 50, 74], [70, 50, 92, 64]];
  return <svg viewBox="0 0 100 80" style={{ width: 140, height: 112, alignSelf: 'center' }}>
    {legs.map(([x1, y1, x2, y2], i) => <line key={i} x1={y1 === 30 ? 50 : 50} y1={x1 < 50 ? 30 + i % 3 * 5 : 30 + i % 3 * 5} x2={x2} y2={y2} stroke={legMask & (1 << i) ? '#d0664f' : '#c9b58f'} strokeWidth="2" strokeDasharray={legMask & (1 << i) ? '2 2' : undefined} />)}
    <line x1="50" y1="12" x2="38" y2="2" stroke={antennae >= 1 ? '#d0664f' : '#c9b58f'} strokeWidth="1.5" strokeDasharray={antennae >= 1 ? '2 2' : undefined} /><line x1="50" y1="12" x2="62" y2="2" stroke={antennae >= 2 ? '#d0664f' : '#c9b58f'} strokeWidth="1.5" strokeDasharray={antennae >= 2 ? '2 2' : undefined} />
    <ellipse cx="50" cy="16" rx="7" ry="6" fill="#8a7650" /><ellipse cx="50" cy="35" rx="6" ry="10" fill="#8a7650" /><ellipse cx="50" cy="62" rx="10" ry="14" fill="#8a7650" />
  </svg>;
}

function NamingS({ ctx }: { ctx: GameCtx }) {
  const [t, setT] = useState<Row | null>(null); const [nm, setNm] = useState('');
  if (t) return (<div className="col"><b>{t.name} に名前を付ける</b><input value={nm} maxLength={16} onChange={(e) => setNm(e.target.value)} placeholder="名前（16文字まで）" /><div className="row"><button onClick={() => setT(null)}>戻る</button><button className="primary grow" onClick={async () => { await act('rename', { id: t.id, name: nm }); useStore.getState().toast(`「${nm}」と名付けました`); setT(null); }}>決定</button></div></div>);
  return <AntList ctx={ctx} pickLabel="命名" onPick={(r) => { setT(r); setNm(''); }} />;
}
function TrackingS({ ctx }: { ctx: GameCtx }) {
  return (<div className="col"><small>追跡する個体を選ぶと、カメラがその個体を追います（巣の外にいない個体は、出てくるまで見えないことがあります）。</small>
    <AntList ctx={ctx} pickLabel="追跡" onPick={(r) => { ctx.select(r.id); setTimeout(() => ctx.setCam('follow'), 50); }} /></div>);
}

type LinQ = { tree: TreeNode | null; children: number; childrenSample: { id: number; name: string; caste: string }[]; siblingRelatedness: number | null; generations: { gen: number; n: number; avg: number }[] };
type TreeNode = { id: number; name: string; caste?: string; dead?: boolean; gen?: number; known?: boolean; mother?: TreeNode | null; father?: TreeNode | null };
function LineageS({ ctx, id }: { ctx: GameCtx; id?: number }) {
  const [cur, setCur] = useState<number | undefined>(id);
  const [d] = usePoll<LinQ>('lineage', { id: cur ?? 0 }, 0);
  if (!cur) return <AntList ctx={ctx} pickLabel="家系図" onPick={(r) => setCur(r.id)} />;
  if (!d) return <Loading />;
  const Node = ({ n, depth }: { n: TreeNode | null | undefined; depth: number }): ReactNode => !n ? null : (
    <div style={{ marginLeft: depth * 14, borderLeft: depth ? '1px solid var(--line)' : undefined, paddingLeft: 6 }}>
      <div className="item" onClick={() => n.known !== false && setCur(n.id)}><small>{depth === 0 ? '本人' : n.caste === '女王' ? '母（女王）' : ''}</small><b>{n.name}</b><small>{n.caste ?? ''}{n.dead ? '・死亡' : ''}{n.gen !== undefined ? `・第${n.gen}世代` : ''}</small></div>
      {n.father && <div style={{ marginLeft: 14 }}><small>父：{n.father.name}</small></div>}
      <Node n={n.mother} depth={depth + 1} />
    </div>);
  return (<div className="col">
    <button className="sm" onClick={() => setCur(undefined)}>別の個体を選ぶ</button>
    <Node n={d.tree} depth={0} />
    <div className="card kv"><span>子の数</span><span>{d.children}</span><span>姉妹との平均血縁度</span><span>{d.siblingRelatedness ?? '-'}</span></div>
    {d.childrenSample.length > 0 && <><h3>子</h3><div className="list">{d.childrenSample.map((c) => <div key={c.id} className="item" onClick={() => setCur(c.id)}><b className="grow">{c.name}</b><small>{c.caste}</small></div>)}</div></>}
    <h3>世代ごとの能力</h3><table><thead><tr><th>世代</th><th>個体数</th><th>平均能力</th></tr></thead><tbody>{d.generations.map((g) => <tr key={g.gen}><td>第{g.gen}世代</td><td>{g.n}</td><td>{g.avg}</td></tr>)}</tbody></table>
    <small>半倍数性のため、同じ父をもつ姉妹の血縁度は約0.75、母子は0.5です。</small>
  </div>);
}

type GraveQ = { total: number; rows: { id: number; name?: string; casteJa: string; spJa: string; when: string; cause: string; fav?: boolean }[]; memorials: { id: number; name: string; caste: string; cause?: string; when: string }[]; causes: [string, number][] };
function GraveS({ ctx }: { ctx: GameCtx }) {
  const [page, setPage] = useState(0);
  const [d] = usePoll<GraveQ>('graveyard', { page }, 5000);
  if (!d) return <Loading />;
  return (<div className="col">
    {d.memorials.length > 0 && <><h3>追悼（お気に入り・名前のある個体）</h3>{d.memorials.map((m) => <div key={m.id} className="item" onClick={() => ctx.open('ant', m.id)}><div className="grow"><b>{m.name}</b> <small>{m.caste}</small><br /><small>{m.when}・{m.cause}</small></div></div>)}</>}
    <h3>主な死因</h3><div className="list">{d.causes.slice(0, 8).map(([c, n]) => <div key={c} className="row"><small className="grow">{c}</small><small>{n}</small></div>)}</div>
    <h3>死亡記録（{d.total}件）</h3>
    <div className="list">{d.rows.map((r, i) => <small key={i}>{r.when}　{r.name ?? `#${r.id}`}（{r.casteJa}）{r.cause}</small>)}</div>
    <div className="row"><button className="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>新しい方へ</button><button className="sm" disabled={(page + 1) * 40 >= d.total} onClick={() => setPage(page + 1)}>古い方へ</button></div>
    <small>死亡記録は直近の分を残し、古い分は数（死因の集計）だけを残します。お気に入りと名前のある個体は全記録を残します。</small>
  </div>);
}

// ───────────────────────── 狩猟 ─────────────────────────
type HuntsQ = { summary: { n: number; ok: number; loss: number }; orders: { id: number; kind: string; status: string; note?: string; target?: string }[]; records: { id: number; preyJa: string; preyStage: string; when: string; result: string; participants: number[]; died: number[]; injured: number[]; foodMg: number; mode: string; events: { t: number; who: number; act: string }[] }[]; squads: { id: number; name: string; members: number[]; tactic: Tactic }[]; live: { id: number; prey: string; n: number; hp: number }[] };
type PlanQ = { members: number; cands: { id: string; ja: string; stage: string; stageJa: string; n: number; massMg: number; danger: number; success: number; loss: number; injured: number }[]; explored: number };
function HuntS({ ctx }: { ctx: GameCtx }) {
  const [d, re] = usePoll<HuntsQ>('hunts', {}, 2000);
  const [area, setArea] = useState<{ x: number; y: number } | null>(null);
  const [r, setR] = useState(1.5); const [squad, setSquad] = useState<number | ''>(''); const [count, setCount] = useState(10); const [tactic, setTactic] = useState<Tactic>('standard');
  const [plan, setPlan] = useState<PlanQ | null>(null); const [rec, setRec] = useState<number | null>(null);
  useEffect(() => { if (!area) return; void query<PlanQ>('huntPlan', { x: area.x, y: area.y, r, squad: squad || undefined, count, tactic }).then(setPlan); }, [area, r, squad, count, tactic]);
  const order = async (kind: string, target?: string) => { if (!area) return; await act('order', { kind, x: area.x, y: area.y, r, target, squad: squad || undefined, count, tactic }); useStore.getState().toast('指示を出しました'); re(); };
  if (!d) return <Loading />;
  const R = d.records.find((x) => x.id === rec);
  if (R) return (<div className="col"><button className="sm" onClick={() => setRec(null)}>← 記録一覧</button><b>{R.preyJa}（{R.preyStage}）{R.when}</b><small>結果：{({ success: '成功', fail: '失敗', escaped: '逃げられた', retreat: '撤退', ongoing: '進行中' } as Record<string, string>)[R.result] ?? R.result}・参加{R.participants.length}・死亡{R.died.length}・負傷{R.injured.length}・獲得{fmtMg(R.foodMg)}・{R.mode === 'agent' ? '個体ごとの計算' : '統計計算'}</small><h3>経過（リプレイ）</h3><div className="list">{R.events.map((e, i) => <small key={i}>{e.t.toFixed(0)}秒　{e.who > 0 ? <a style={{ color: 'var(--accent)' }} onClick={() => ctx.open('ant', e.who)}>#{e.who}</a> : ''} {e.act}</small>)}</div></div>);
  return (<div className="col">
    <div className="card kv"><span>これまで</span><span>{d.summary.n}回・成功{d.summary.ok}（{d.summary.n ? Math.round(d.summary.ok / d.summary.n * 100) : 0}%）・犠牲{d.summary.loss}匹</span></div>
    {d.live.length > 0 && <div className="card"><b>進行中の狩り</b>{d.live.map((f) => <div key={f.id} className="row"><small className="grow">{ORG_BY_ID[f.prey]?.ja}：{f.n}匹で攻撃中・獲物の体力{Math.round(f.hp * 100)}%</small></div>)}<div className="row"><button className="sm" onClick={() => ctx.setCam('hunt')}>狩猟カメラ</button><button className="sm" onClick={() => order('reinforce')}>増援</button><button className="sm danger" onClick={() => order('retreat')}>撤退</button></div></div>}
    <div className="card col"><b>狩りの指示</b>
      <button onClick={() => ctx.pickMode('狩りをする場所を選ぶ', (x, y) => { setArea({ x, y }); ctx.open('hunt'); })}>{area ? `場所：${area.x.toFixed(1)}m, ${area.y.toFixed(1)}m（選び直す）` : '場所を選ぶ'}</button>
      <div className="row"><small>範囲</small><input type="range" min={0.3} max={6} step={0.1} value={r} onChange={(e) => setR(Number(e.target.value))} className="grow" /><small>{r}m</small></div>
      <div className="row"><select value={squad} onChange={(e) => setSquad(e.target.value ? Number(e.target.value) : '')} className="grow" style={{ width: 'auto' }}><option value="">部隊を使わない</option>{d.squads.map((s) => <option key={s.id} value={s.id}>{s.name}（{s.members.length}匹）</option>)}</select>{!squad && <><small>人数</small><input type="number" min={1} max={500} value={count} onChange={(e) => setCount(Number(e.target.value))} style={{ width: 80 }} /></>}</div>
      <select value={tactic} onChange={(e) => setTactic(e.target.value as Tactic)}>{Object.entries(TACTIC_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      {area && <div className="grid2"><button onClick={() => order('scout')}>偵察</button><button onClick={() => order('expedition')}>遠征</button><button onClick={() => order('carry')}>死骸の運搬</button><button onClick={() => order('rescue')}>負傷個体の救助</button></div>}
    </div>
    {plan && <><h3>見つかっている獲物（参加{plan.members}匹での推定）</h3>{plan.explored < 30 && <small>この辺りはまだよく探索していません。偵察すると獲物の情報が増えます。</small>}
      <div className="list">{plan.cands.map((c) => <div key={c.id + c.stage} className="item"><div className="grow"><b>{c.ja}</b> <small>{c.stageJa}・約{c.n}匹・{fmtMg(c.massMg)}{c.danger > 0.3 ? '・アリを食べる' : ''}</small><br /><small>成功率 {c.success}%・推定被害 死亡{c.loss}・負傷{c.injured}</small></div><button className="sm" onClick={() => order('hunt', c.id)}>狩る</button></div>)}</div>
      <small>推定は同じ条件で何度か試した平均です。実際の結果は変わります。危険が大きすぎる指示はアリが拒否することがあります。</small></>}
    <h3>指示</h3><div className="list">{d.orders.slice(0, 10).map((o) => <div key={o.id} className="row"><small className="grow">{o.kind}{o.target ? `（${ORG_BY_ID[o.target]?.ja}）` : ''}：{({ active: '実行中', done: '完了', refused: '拒否', cancelled: '取消' } as Record<string, string>)[o.status]}{o.note ? `・${o.note}` : ''}</small>{o.status === 'active' && <button className="sm" onClick={async () => { await act('cancelOrder', { id: o.id }); re(); }}>取消</button>}</div>)}</div>
    <h3>狩猟の記録</h3><div className="list">{d.records.slice(0, 30).map((h) => <div key={h.id} className="item" onClick={() => setRec(h.id)}><div className="grow"><b>{h.preyJa}</b> <small>{h.when}</small><br /><small>{({ success: '成功', fail: '失敗', escaped: '逃げられた', retreat: '撤退', ongoing: '進行中' } as Record<string, string>)[h.result]}・参加{h.participants.length}・死亡{h.died.length}</small></div></div>)}</div>
  </div>);
}

function SquadsS({ ctx }: { ctx: GameCtx }) {
  const [d, re] = usePoll<HuntsQ>('hunts', {}, 3000);
  const [name, setName] = useState(''); const [adding, setAdding] = useState<number | null>(null);
  if (!d) return <Loading />;
  if (adding) return (<div className="col"><button className="sm" onClick={() => setAdding(null)}>← 部隊へ戻る</button><AntList ctx={ctx} pickLabel="加える" onPick={async (r) => { const s = d.squads.find((x) => x.id === adding)!; await act('squad', { op: 'update', id: adding, patch: { members: [...new Set([...s.members, r.id])] } }); re(); useStore.getState().toast(`${r.name}を加えました`); }} /></div>);
  return (<div className="col">
    <div className="row"><input placeholder="部隊の名前" value={name} onChange={(e) => setName(e.target.value)} className="grow" /><button onClick={async () => { await act('squad', { op: 'create', name }); setName(''); re(); }}>作る</button></div>
    {d.squads.length === 0 && <small>部隊はまだありません。狩りに強い個体を集めて部隊にすると、狩猟指揮で使えます。</small>}
    {d.squads.map((s) => <div key={s.id} className="card col"><div className="row"><b className="grow">{s.name}</b><small>{s.members.length}匹</small></div>
      <select value={s.tactic} onChange={async (e) => { await act('squad', { op: 'update', id: s.id, patch: { tactic: e.target.value } }); re(); }}>{Object.entries(TACTIC_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <div className="row"><button className="sm" onClick={() => setAdding(s.id)}>個体を加える</button><button className="sm" onClick={async () => { await act('squad', { op: 'fill', id: s.id, n: 10 }); re(); }}>能力の高い順に10匹まで</button><button className="sm" onClick={async () => { await act('squad', { op: 'update', id: s.id, patch: { members: [] } }); re(); }}>空にする</button><button className="sm danger" onClick={async () => { await act('squad', { op: 'delete', id: s.id }); re(); }}>解散</button></div></div>)}
  </div>);
}

// ───────────────────────── 管理 ─────────────────────────
type StatsQ = { counts: Record<string, number>; totals: Record<string, number>; hatchRate: number | null; ecloseRate: number | null; huntRate: number | null; causes: [string, number][]; daily: { t: number; pop: number; brood: number; food: number; foodIn: number; foodOut: number; deaths: number; births: number; nut: number; territory: number }[]; monthly: { t: number; pop: number; births: number; deaths: number }[]; nutrition: number | null; territory: number; nestVol: number; gens: { gen: number; n: number; avg: number; max: number }[]; top: { id: number; name: string; walk: number; food: number; dug: number }[]; wild: { id: string; ja: string; n: number }[]; founded: string };
function StatsS({ ctx }: { ctx: GameCtx }) {
  const [d] = usePoll<StatsQ>('stats', {}, 5000);
  const [tab, setTab] = useState('pop');
  if (!d) return <Loading />;
  const days = d.daily;
  return (<div className="col">
    <Tabs items={[['pop', '個体数'], ['food', '食料'], ['death', '死亡'], ['hunt', '狩猟'], ['gen', '世代'], ['wild', '野生生物'], ['hist', '歴史']]} value={tab} onChange={setTab} />
    {tab === 'pop' && <><Chart series={[{ name: '成虫', color: '#c9a14a', data: days.map((x) => x.pop) }, { name: '卵・幼虫・蛹', color: '#79a6c2', data: days.map((x) => x.brood) }]} labels={['過去', '今']} />
      <div className="kv"><span>総個体数</span><span>{d.counts.adults}（働きアリ{d.counts.worker}・大型{d.counts.major}・女王{d.counts.queen}・新女王{d.counts.gyne}・雄{d.counts.male}）</span><span>出生（羽化）</span><span>{d.totals.eclosed}</span><span>死亡</span><span>{d.totals.deaths}</span><span>産卵</span><span>{d.totals.eggs}</span><span>孵化率</span><span>{d.hatchRate ?? '-'}%</span><span>羽化率</span><span>{d.ecloseRate ?? '-'}%</span><span>巣の規模</span><span>{d.nestVol}cm³</span><span>縄張り</span><span>{d.territory}m²</span></div></>}
    {tab === 'food' && <><Chart series={[{ name: '獲得', color: '#7fae6b', data: days.map((x) => x.foodIn) }, { name: '消費', color: '#d0664f', data: days.map((x) => x.foodOut) }]} /><Chart series={[{ name: '栄養状態（%）', color: '#c9a14a', data: days.map((x) => x.nut * 100) }]} /><div className="kv"><span>累計</span><span>獲得 {fmtMg(d.totals.foodIn)}・消費 {fmtMg(d.totals.foodOut)}</span></div></>}
    {tab === 'death' && <><Chart series={[{ name: '死亡', color: '#d0664f', data: days.map((x) => x.deaths) }, { name: '羽化', color: '#7fae6b', data: days.map((x) => x.births) }]} /><table><tbody>{d.causes.map(([c, n]) => <tr key={c}><td>{c}</td><td>{n}</td></tr>)}</tbody></table></>}
    {tab === 'hunt' && <div className="kv"><span>狩り</span><span>{d.totals.hunts}回</span><span>成功率</span><span>{d.huntRate ?? '-'}%</span><span>狩猟の被害</span><span>{d.totals.huntLoss}匹</span><span>負傷</span><span>{d.totals.injuries}</span></div>}
    {tab === 'gen' && <><table><thead><tr><th>世代</th><th>数</th><th>平均能力</th><th>最高</th></tr></thead><tbody>{d.gens.map((g) => <tr key={g.gen}><td>第{g.gen}世代</td><td>{g.n}</td><td>{g.avg}</td><td>{g.max}</td></tr>)}</tbody></table>
      <h3>よく働く個体</h3>{d.top.map((t) => <div key={t.id} className="item" onClick={() => ctx.open('ant', t.id)}><b className="grow">{t.name}</b><small>{t.walk}m・{fmtMg(t.food)}・{t.dug}cm³</small></div>)}</>}
    {tab === 'wild' && <table><tbody>{d.wild.map((w) => <tr key={w.id}><td>{w.ja}</td><td>約{w.n.toLocaleString()}</td></tr>)}</tbody></table>}
    {tab === 'hist' && <><small>創設：{d.founded}</small><Chart series={[{ name: '月ごとの個体数', color: '#c9a14a', data: d.monthly.map((m) => m.pop) }]} /><small>日ごとの記録は直近400日分。それより古い記録は月ごとの集計にまとめ、記録が増え続けないようにしています。</small></>}
  </div>);
}

const BASIS_FIELD: Record<string, string> = { length: '体長', mass: '体重', lifespan: '寿命', eggs: '産卵数', dev: '発育日数', colony: 'コロニー規模', temp: '適温', humidity: '湿度', speed: '速さ' };
function DexAnts({ sel }: { sel?: string }) {
  const [id, setId] = useState<string | null>(sel ?? null);
  const s = id ? ANT_BY_ID[id] : null;
  if (s) return (<div className="col"><button className="sm" onClick={() => setId(null)}>← 一覧</button>
    <b style={{ fontSize: 18 }}>{s.ja}</b><small><i>{s.sci}</i>・{s.en}・{s.subfamily}</small>
    <div className="kv"><span>分布</span><span>{s.region}</span><span>すみか</span><span>{s.habitatText}</span><span>体長</span><span>働きアリ {s.lengthMm.worker.join('〜')}mm・女王 {s.lengthMm.queen.join('〜')}mm・雄 {s.lengthMm.male.join('〜')}mm</span><span>外見</span><span>{s.appearance}</span><span>女王</span><span>{s.queen}</span><span>働きアリ</span><span>{s.worker}</span><span>雄</span><span>{s.male}</span><span>階級</span><span>{s.castes}</span><span>寿命</span><span>女王 約{s.lifespan.queenYears}年・働きアリ 約{s.lifespan.workerDays}日・雄 約{s.lifespan.maleDays}日</span><span>繁殖</span><span>{s.reproduction}</span><span>食性</span><span>{s.diet}</span><span>狩り</span><span>{s.hunting}</span><span>武器</span><span>{[s.mandible, s.venom, s.sting ? '針' : '', s.acid ? '蟻酸' : ''].filter(Boolean).join('・')}</span><span>移動</span><span>{s.mobility}</span><span>社会性</span><span>{s.social}</span><span>巣</span><span>{s.nesting}</span><span>適温</span><span>{s.tempC.min}〜{s.tempC.max}℃（最適{s.tempC.opt}℃）</span><span>規模</span><span>{s.colony.typical.join('〜')}匹（最大{s.colony.max.toLocaleString()}）</span><span>特徴的な行動</span><span>{s.behaviors.join('・')}</span></div>
    <div className="card col"><b>根拠</b><small>確かさ{s.confidence}（A=複数の資料で一致・B=資料1つや概数・C=近縁種からの推定を含む）</small><small>{Object.entries(s.basis).map(([k, v]) => `${BASIS_FIELD[k] ?? k}：${BASIS_LABEL[v!]}`).join('・')}</small>{s.sources.map((x, i) => <small key={i}>・{x.title}{x.url ? `（${x.url}）` : ''}</small>)}<small>数値の一部はゲームのための推定・設定を含みます（BIOLOGY_SOURCES.md）。</small></div>
  </div>);
  return <div className="list">{ANTS.map((a) => <div key={a.id} className="item" onClick={() => setId(a.id)}><div className="grow"><b>{a.ja}</b><br /><small><i>{a.sci}</i>・{a.climates.map((c) => CL[c]).join('・')}</small></div></div>)}</div>;
}

const DIET: Record<string, string> = { predator: '肉食（捕食）', herbivore: '植物食', omnivore: '雑食', detritivore: '落ち葉・腐植を食べる', nectar: '花の蜜', sap: '植物の汁', blood: '吸血', fungus: '菌類' };
const OVERW: Record<string, string> = { egg: '卵で越冬', larva: '幼虫で越冬', pupa: '蛹で越冬', adult: '成体で越冬', migrate: '渡り・移動', hibernate: '冬眠', none: '越冬しない（通年活動）' };
const REL: Record<string, string> = { prey: 'アリの獲物', predator: 'アリを食べる天敵', mutualist: '共生（アリと助け合う）', competitor: '餌の競争相手', parasite: '寄生者', neutral: 'ほとんど関わらない', danger: '危険（アリが避ける）' };
function DexOrgs({ sel }: { sel?: string }) {
  const [id, setId] = useState<string | null>(sel ?? null); const [grp, setGrp] = useState('');
  const [d] = usePoll<{ orgs: Record<string, number> }>('bestiary', {}, 0);
  const o = id ? ORG_BY_ID[id] : null;
  if (o) return (<div className="col"><button className="sm" onClick={() => setId(null)}>← 一覧</button><b style={{ fontSize: 18 }}>{o.ja}</b><small><i>{o.sci}</i>・{o.en}・{ORG_GROUP_LABEL[o.group]}</small>
    <div className="kv"><span>この世界に</span><span>約{(d?.orgs[o.id] ?? 0).toLocaleString()}</span><span>大きさ</span><span>{o.lengthMm}mm・{fmtMg(o.massMg)}</span><span>環境</span><span>{o.climates.map((c) => CL[c]).join('・')}／{o.habitats.map((h) => HABITAT_LABEL[h]).join('・')}</span><span>成長段階</span><span>{o.stages.join(' → ')}</span><span>寿命</span><span>約{o.lifespanDays}日</span><span>活動</span><span>{({ diurnal: '昼行性', nocturnal: '夜行性', crepuscular: '薄明薄暮性', any: '昼夜' } as Record<string, string>)[o.activity] ?? o.activity}</span><span>食べ物</span><span>{DIET[o.diet]}</span><span>アリを食べるか</span><span>{o.eatsAnts > 0.6 ? 'よく食べる' : o.eatsAnts > 0.2 ? '食べることがある' : 'ほとんど食べない'}</span><span>身の守り</span><span>{o.defenses.map((x) => DEFENSE_LABEL[x]).join('・') || '-'}</span><span>越冬・休眠</span><span>{OVERW[o.overwinter]}</span><span>アリとの関係</span><span>{REL[o.antRelation]}</span></div>
    <small>{o.note}</small><small>確かさ{o.confidence}・出典 {o.source}（BIOLOGY_SOURCES.md）</small></div>);
  const groups = [...new Set(ORGANISMS.map((x) => x.group))];
  return (<div className="col"><div className="tabs"><button className={grp === '' ? 'on' : ''} onClick={() => setGrp('')}>すべて</button>{groups.map((g) => <button key={g} className={grp === g ? 'on' : ''} onClick={() => setGrp(g)}>{ORG_GROUP_LABEL[g]}</button>)}</div>
    <div className="list">{ORGANISMS.filter((x) => !grp || x.group === grp).map((x) => <div key={x.id} className="item" onClick={() => setId(x.id)}><div className="grow"><b>{x.ja}</b><br /><small><i>{x.sci}</i></small></div><small>{(d?.orgs[x.id] ?? 0) > 0 ? `約${d!.orgs[x.id].toLocaleString()}` : '見られない'}</small></div>)}</div></div>);
}

function LogS() {
  const [kind, setKind] = useState<'log' | 'chronicle'>('chronicle');
  const [d] = usePoll<{ when: string; text: string; kind: string }[]>(kind, {}, 4000);
  return (<div className="col"><Tabs items={[['chronicle', '年表（重要）'], ['log', '活動記録（すべて）']]} value={kind} onChange={setKind} />
    {!d ? <Loading /> : <div className="list">{d.map((l, i) => <small key={i}>{l.when}　{l.text}</small>)}</div>}</div>);
}
function NoticesS({ ctx }: { ctx: GameCtx }) {
  const [d, re] = usePoll<{ id: number; when: string; text: string; read: boolean; kind: string; ant?: number }[]>('notices', {}, 3000);
  return (<div className="col"><button className="sm" onClick={async () => { await act('readNotices', {}); re(); }}>すべて既読にする</button>
    {!d ? <Loading /> : d.length === 0 ? <small>通知はありません。</small> : <div className="list">{d.slice(0, 120).map((n) => <div key={n.id} className="item" style={{ opacity: n.read ? 0.6 : 1 }} onClick={async () => { await act('readNotices', { id: n.id }); if (n.ant) ctx.open('ant', n.ant); else re(); }}><div className="grow"><small>{n.when}</small><br />{n.text}</div></div>)}</div>}</div>);
}

type PolicyQ = { policy: { autoAll: boolean; autoDig: boolean; autoForage: boolean; autoFeed: boolean; autoHunt: boolean; autoBreed: boolean; huntTargets: string; maxRisk: number; orderPriority: number }; settings: { autoPause: Record<string, boolean>; huntSlowdown: boolean; realtimeLink: boolean; awayMaxDays: number; awayProgress: string; quality: string; sound: boolean; tutorial: boolean; growth?: number }; mode: string };
function AutoS() {
  const [d, re] = usePoll<PolicyQ>('policy', {}, 0);
  if (!d) return <Loading />;
  const P = (k: keyof PolicyQ['policy'], l: string) => <label className="row"><input type="checkbox" checked={!!d.policy[k]} onChange={async (e) => { await act('policy', { patch: { [k]: e.target.checked } }); re(); }} />{l}</label>;
  return (<div className="col">
    <div className="card col">{P('autoAll', '完全自動で運営する（方針をすべてアリに任せる）')}{P('autoDig', '巣を自動で広げる')}{P('autoForage', '自動で採餌する')}{P('autoFeed', '自動で配る')}{P('autoHunt', '自動で狩りをする')}{P('autoBreed', '時期が来たら繁殖個体を育てる')}</div>
    <div className="card col"><b>自動の狩りで狙う獲物</b><select value={d.policy.huntTargets} onChange={async (e) => { await act('policy', { patch: { huntTargets: e.target.value } }); re(); }}><option value="any">何でも</option><option value="small">小さい獲物だけ</option><option value="safe">危険の少ない獲物だけ</option></select>
      <div className="row"><small>許せる危険</small><input type="range" min={0} max={100} value={Math.round(d.policy.maxRisk * 100)} onChange={async (e) => { await act('policy', { patch: { maxRisk: Number(e.target.value) / 100 } }); re(); }} className="grow" /><small>{Math.round(d.policy.maxRisk * 100)}%</small></div>
      <div className="row"><small>指示の優先度</small><input type="range" min={0} max={100} value={Math.round(d.policy.orderPriority * 100)} onChange={async (e) => { await act('policy', { patch: { orderPriority: Number(e.target.value) / 100 } }); re(); }} className="grow" /><small>{Math.round(d.policy.orderPriority * 100)}%</small></div>
      <small>優先度が低いほど、アリは自分の判断（空腹・危険・疲労）を優先します。どの設定でも、全滅しそうな指示は拒否することがあります。</small></div>
  </div>);
}

function ColoniesS() {
  const [d, re] = usePoll<{ id: number; label: string; sp: string; alive: boolean; adults: number; brood: number; active: boolean; founded: string }[]>('colonies', {}, 3000);
  if (!d) return <Loading />;
  return (<div className="list">{d.map((c) => <div key={c.id} className={'item' + (c.active ? ' sel' : '')}><div className="grow"><b>{c.label}</b><br /><small>{c.sp}・{c.alive ? `成虫${c.adults}・幼虫など${c.brood}` : '全滅'}・{c.founded}から</small></div>{c.alive && !c.active && <button className="sm" onClick={async () => { await act('activeColony', { id: c.id }); re(); }}>切り替える</button>}</div>)}
    <small>新しいコロニーは「女王アリ管理」で新女王を選んで作れます。</small></div>);
}

const PAUSE_LABEL: Record<string, string> = { queenDeath: '女王の死亡', favDeath: 'お気に入り個体の死亡', invasion: '外敵の侵入・襲撃', flight: '結婚飛行', disaster: '自然災害', playerExtinct: 'コロニーの全滅', huntStart: '狩りの開始', disease: '病気の発生' };
function SettingsS() {
  const [d, re] = usePoll<PolicyQ>('policy', {}, 0);
  const savedAt = useStore((s) => s.savedAt);
  if (!d) return <Loading />;
  const S = (patch: Record<string, unknown>) => act('settings', { patch }).then(re);
  return (<div className="col">
    <div className="card col"><b>自動で一時停止する出来事</b>{Object.entries(PAUSE_LABEL).map(([k, l]) => <label key={k} className="row"><input type="checkbox" checked={!!d.settings.autoPause[k]} onChange={(e) => S({ autoPause: { [k]: e.target.checked } })} />{l}</label>)}
      <label className="row"><input type="checkbox" checked={d.settings.huntSlowdown} onChange={(e) => S({ huntSlowdown: e.target.checked })} />狩りが始まったら通常速度に落とす</label></div>
    <div className="card col"><b>閉じている間</b>
      <label className="row"><input type="checkbox" checked={d.settings.realtimeLink} onChange={(e) => S({ realtimeLink: e.target.checked })} />現実の時間と連動して進める（次に開いた時にまとめて計算）</label>
      <select value={d.settings.awayProgress} onChange={(e) => S({ awayProgress: e.target.value })}><option value="limited">上限まで進める</option><option value="full">最大1年まで進める</option><option value="none">進めない</option></select>
      <div className="row"><small>上限</small><input type="number" min={1} max={365} value={d.settings.awayMaxDays} onChange={(e) => S({ awayMaxDays: Math.max(1, Math.min(365, Number(e.target.value))) })} style={{ width: 90 }} /><small>日（ゲーム内）</small></div></div>
    <div className="card col"><b>子（卵・幼虫・蛹）の育つ速さ</b><select value={String(d.settings.growth ?? 4)} onChange={(e) => S({ growth: Number(e.target.value) })}><option value="1">1倍（資料どおりの日数。最初の働きアリまで2〜4か月）</option><option value="2">2倍</option><option value="4">4倍（おすすめ）</option><option value="8">8倍（すぐ増える）</option></select><small>ゲーム内の日数だけが短くなります。1倍以外はゲーム向けの設定です。</small></div>
    <div className="card col"><b>画質</b><select value={d.settings.quality} onChange={(e) => S({ quality: e.target.value })}><option value="auto">自動</option><option value="low">低（軽い）</option><option value="standard">標準</option><option value="high">高</option><option value="ultra">最高</option></select><small>画質を変えても計算の結果は変わりません。次にゲームを開いた時に反映されます。</small>
      <label className="row"><input type="checkbox" checked={d.settings.sound} onChange={(e) => S({ sound: e.target.checked })} />自然環境音（風・雨・虫・鳥。端末の中で合成）</label>
      <label className="row"><input type="checkbox" checked={d.settings.tutorial} onChange={(e) => { void S({ tutorial: e.target.checked }); void act('tutorial', { step: e.target.checked ? 0 : -1 }); }} />はじめての案内を表示する</label></div>
    <div className="card col"><b>モード</b><small>{MODE_LABEL[d.mode]}（途中で変えられます）</small><select value={d.mode} onChange={async (e) => { await act('mode', { mode: e.target.value }); re(); }}>{Object.entries(MODE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
    <div className="card col"><b>データ</b><small>自動保存：{savedAt ? new Date(savedAt).toLocaleTimeString() : '-'}（60秒ごと・重要な出来事・画面を閉じた時）。バックアップの書き出しはタイトル画面から行えます。</small>
      <button onClick={() => send({ t: 'close' })}>保存してタイトルへ戻る</button></div>
  </div>);
}

function HelpS() {
  const [i, setI] = useState(0);
  return (<div className="col"><div className="tabs">{HELP.map((h, k) => <button key={k} className={i === k ? 'on' : ''} onClick={() => setI(k)}>{h.title}</button>)}</div><div className="card col">{HELP[i].body.map((p, k) => <p key={k} style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>{p}</p>)}</div></div>);
}

export function ScreenHost({ k, arg, ctx }: { k: ScreenKey; arg?: unknown; ctx: GameCtx }) {
  switch (k) {
    case 'home': return <HomeS ctx={ctx} />;
    case 'field': return <FieldS ctx={ctx} />;
    case 'nest': return <NestS ctx={ctx} />;
    case 'ants': return <AntList ctx={ctx} />;
    case 'ant': return <AntS ctx={ctx} id={Number(arg)} key={String(arg)} />;
    case 'favs': return <AntList ctx={ctx} fav />;
    case 'naming': return <NamingS ctx={ctx} />;
    case 'tracking': return <TrackingS ctx={ctx} />;
    case 'queens': return <QueensS ctx={ctx} />;
    case 'lineage': return <LineageS ctx={ctx} id={arg ? Number(arg) : undefined} />;
    case 'squads': return <SquadsS ctx={ctx} />;
    case 'hunt': return <HuntS ctx={ctx} />;
    case 'food': return <FoodS />;
    case 'roles': return <RolesS />;
    case 'ecomap': return <EcoMapS ctx={ctx} />;
    case 'pheromone': return <PheromoneS />;
    case 'stats': return <StatsS ctx={ctx} />;
    case 'antdex': return <DexAnts sel={arg as string | undefined} />;
    case 'orgdex': return <DexOrgs sel={arg as string | undefined} />;
    case 'log': return <LogS />;
    case 'notices': return <NoticesS ctx={ctx} />;
    case 'auto': return <AutoS />;
    case 'observe': return <ObserveS ctx={ctx} />;
    case 'colonies': return <ColoniesS />;
    case 'graveyard': return <GraveS ctx={ctx} />;
    case 'help': return <HelpS />;
    case 'settings': return <SettingsS />;
  }
}
