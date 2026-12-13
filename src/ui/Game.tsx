/** ゲーム画面：3D表示＋上部の時刻と速度＋下部の5つのメニュー */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, send, onFrame, query, act } from './bridge';
import { generateWorld, type MapSize } from '../sim/world/gen';
import type { Climate } from '../sim/data/types';
import { WorldView, CAM_LABEL, type CamMode, type NestView } from '../render/view';
import { SCREENS, MENUS, type ScreenKey, ScreenHost } from './screens';
import { ORG_BY_ID } from '../sim/data/organisms';
import { formatDuration } from '../sim/time';
import { fmtMg, download } from './util';
import { Tutorial } from './Tutorial';
import { PendingStart } from './PendingStart';
import { Ambience } from '../render/sound';

const SPEED_BTNS: [string, string][] = [['pause', '⏸'], ['x1', '1×'], ['x2', '2×'], ['x5', '5×'], ['x10', '10×'], ['x50', '50×'], ['x100', '100×']];
const CAMS: CamMode[] = ['overview', 'underground', 'free', 'follow', 'anteye', 'macro', 'hunt'];

export interface GameCtx { view: WorldView | null; open: (k: ScreenKey, arg?: unknown) => void; select: (id: number) => void; setCam: (m: CamMode) => void; pickMode: (label: string, cb: (x: number, y: number) => void) => void }

export function Game() {
  const ready = useStore((s) => s.ready)!;
  const hud = useStore((s) => s.hud);
  const toasts = useStore((s) => s.toasts);
  const progress = useStore((s) => s.progress);
  const report = useStore((s) => s.report);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<WorldView | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [screen, setScreen] = useState<{ k: ScreenKey; arg?: unknown } | null>(null);
  const [cam, setCam] = useState<CamMode>('overview');
  const [sel, setSel] = useState<number>(0);
  const [selInfo, setSelInfo] = useState<{ name: string; state?: string; reason?: string; role: string } | null>(null);
  const [orgInfo, setOrgInfo] = useState<string | null>(null);
  const [photo, setPhoto] = useState(false);
  const [skipMenu, setSkipMenu] = useState(false);
  const [picking, setPicking] = useState<{ label: string; cb: (x: number, y: number) => void } | null>(null);
  const world = useMemo(() => generateWorld(ready.seed, ready.mapSize as MapSize, ready.climate as Climate), [ready.seed, ready.mapSize, ready.climate]);
  const pickRef = useRef(picking); pickRef.current = picking;
  const ambRef = useRef<Ambience | null>(null);
  const [extinctSeen, setExtinctSeen] = useState(false);
  useEffect(() => { ambRef.current?.setEnabled(hud?.settings.sound ?? true); }, [hud?.settings.sound]);

  // 3D表示の作成と破棄
  useEffect(() => {
    const v = new WorldView(cvRef.current!, world, hud?.settings.quality ?? 'auto');
    viewRef.current = v;
    (window as unknown as { __aw?: WorldView }).__aw = v; // 動作確認用
    const amb = new Ambience(ready.climate); ambRef.current = amb;
    amb.setEnabled(useStore.getState().hud?.settings.sound ?? true);
    const unlock = () => amb.unlock(); window.addEventListener('pointerdown', unlock);
    const off = onFrame((f) => { v.setFrame(f); amb.setEnv(f.env); });
    v.onPick = (p) => {
      if (pickRef.current) { pickRef.current.cb(p.x, p.y); setPicking(null); return; }
      if (p.kind === 'ant' && p.id) { setSel(p.id); setOrgInfo(null); }
      else if (p.kind === 'org' && p.id) { const sp = v.orgSpecies(p.id); if (sp) setOrgInfo(sp); }
      else { setOrgInfo(null); }
    };
    const sp0 = useStore.getState().hud?.colony?.sp; if (sp0) v.setSpecies(sp0);
    // 最初は自分の巣の上から見る
    void query<NestView | null>('nest').then((nv) => { const n = nv?.nests.find((x) => !x.abandoned); if (n && viewRef.current === v) v.setMode('overview', { x: n.x, y: n.y }); });
    return () => { off(); v.dispose(); viewRef.current = null; window.removeEventListener('pointerdown', unlock); amb.dispose(); ambRef.current = null; };
  }, [world]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (hud?.colony?.sp) viewRef.current?.setSpecies(hud.colony.sp); }, [hud?.colony?.sp]);

  /** 全滅後の再出発：新しい巣へカメラを移し、通常速度で進める */
  const restart = async (sameSpecies: boolean) => {
    const r = await act('restart', { sameSpecies });
    if (!r?.ok) { useStore.getState().toast(r?.msg ?? '再出発できませんでした', 'error'); return; }
    setExtinctSeen(false); setSel(0); setScreen(null); setMenu(null);
    const nv = await query<NestView | null>('nest');
    const n = nv?.nests.find((x) => !x.abandoned);
    if (n) { setCam('overview'); viewRef.current?.setMode('overview', { x: n.x, y: n.y }); }
    send({ t: 'speed', speed: 'x1' });
    useStore.getState().toast('新しい女王アリの巣へ移動しました');
  };

  // 地下断面の時は巣の形を取り寄せる
  useEffect(() => {
    if (cam !== 'underground') { viewRef.current?.setNest(null); return; }
    let alive = true;
    const pull = async () => { const nv = await query<NestView>('nest'); if (alive && nv) viewRef.current?.setNest(nv); };
    void pull(); const iv = setInterval(pull, 3000);
    return () => { alive = false; clearInterval(iv); };
  }, [cam]);

  // 選んだ個体の様子
  useEffect(() => {
    if (!sel) { setSelInfo(null); return; }
    let alive = true;
    const pull = async () => { const a = await query<{ name: string; roleJa: string; now: { state: string; reason: string } | null } | null>('ant', { id: sel }); if (!alive) return; if (!a) { setSel(0); return; } setSelInfo({ name: a.name, role: a.roleJa, state: a.now?.state, reason: a.now?.reason }); };
    void pull(); const iv = setInterval(pull, 1000);
    return () => { alive = false; clearInterval(iv); };
  }, [sel]);

  const changeCam = (m: CamMode) => {
    const v = viewRef.current; if (!v) return;
    if ((m === 'follow' || m === 'anteye') && !sel) { useStore.getState().toast('追跡する個体を画面でタップして選んでください', 'warn'); return; }
    v.followId = sel; v.setMode(m); setCam(m);
  };
  const ctx: GameCtx = {
    view: viewRef.current,
    open: (k, arg) => { setScreen({ k, arg }); setMenu(null); },
    select: (id) => { setSel(id); },
    setCam: changeCam,
    pickMode: (label, cb) => { setPicking({ label, cb }); setScreen(null); setMenu(null); },
  };
  const setSpeed = (s: string) => send({ t: 'speed', speed: s });
  const skip = (kind: 'day' | 'week' | 'month' | 'year') => { send({ t: 'skip', kind }); setSkipMenu(false); };
  const takePhoto = async () => { const b = await viewRef.current?.snapshot(); if (b) download(b, `antworld-${Date.now()}.png`); };

  const c = hud?.colony;
  return (
    <div className={'game' + (photo ? ' photo-hide' : '')}>
      <canvas ref={cvRef} className="view" />
      <div className="hud">
        <div className="clock grow">
          <b>{hud?.cal ?? '…'}</b>　{hud?.season}・{hud?.weather} {hud?.tempC}℃ 湿度{hud?.humidity}%{hud?.disasters.length ? ` ⚠${hud.disasters.join('・')}` : ''}<br />
          {c ? <span>{c.spJa}：成虫 {c.adults}（働き{c.worker + c.major}）卵{c.eggs} 幼虫{c.larvae} 蛹{c.pupae}・食料 {fmtMg(c.food)}{!c.alive ? '・全滅' : ''}{c.firstWorkerDays ? <><br /><span className="eta">{c.firstWorkerDays < 0 ? '寒さで子の発育が止まっています（暖かくなると再開）' : `最初の働きアリまで あと約${c.firstWorkerDays}日（⏭で早送り可）`}</span></> : null}</span> : <span>{hud?.pending ? '開始の準備中' : ''}</span>}
        </div>
        <div className="speeds">
          {SPEED_BTNS.map(([k, l]) => <button key={k} className={hud?.speed === k ? 'on' : ''} onClick={() => setSpeed(k)} aria-label={`速度 ${l}`}>{l}</button>)}
          <button className={hud?.speed === 'real' || hud?.speed === 'slow' ? 'on' : ''} onClick={() => setSpeed(hud?.speed === 'real' ? 'slow' : hud?.speed === 'slow' ? 'x1' : 'real')} title="スローモーション（狩りの観察用）">🐢{hud?.speed === 'slow' ? '½' : ''}</button>
          <button onClick={() => setSkipMenu(true)} aria-label="スキップ">⏭</button>
        </div>
      </div>
      <div className="camtools">
        <button onClick={() => { const i = CAMS.indexOf(cam); changeCam(CAMS[(i + 1) % CAMS.length]); }} title="カメラ切替">🎥<br />{CAM_LABEL[cam].slice(0, 4)}</button>
        <button onClick={() => viewRef.current?.zoom(0.7)} aria-label="拡大">＋</button>
        <button onClick={() => viewRef.current?.zoom(1.4)} aria-label="縮小">－</button>
        <button onClick={() => setPhoto(true)} title="UIを隠す（撮影）">📷</button>
      </div>
      {photo && <div style={{ position: 'absolute', right: 12, bottom: 18, display: 'flex', gap: 8 }}><button onClick={takePhoto}>撮影する</button><button onClick={() => setPhoto(false)}>UIを戻す</button></div>}
      {picking && <div className="watch" style={{ bottom: 'auto', top: 80, left: '50%', transform: 'translateX(-50%)' }}><b>{picking.label}</b><br /><small>地図（地面）をタップしてください</small> <button className="sm" onClick={() => setPicking(null)}>やめる</button></div>}
      {sel > 0 && selInfo && !screen && (
        <div className="watch">
          <b>{selInfo.name}</b>（{selInfo.role}）<br />{selInfo.state ? <>{selInfo.state}<br /><small>理由：{selInfo.reason}</small></> : <small>画面の外または巣の奥にいます</small>}
          <div className="row" style={{ marginTop: 4 }}>
            <button className="sm" onClick={() => ctx.open('ant', sel)}>詳しく</button>
            <button className="sm" onClick={() => changeCam('follow')}>追跡</button>
            <button className="sm" onClick={() => changeCam('anteye')}>アリ目線</button>
            <button className="sm ghost" onClick={() => { setSel(0); if (cam === 'follow' || cam === 'anteye') changeCam('overview'); }}>×</button>
          </div>
        </div>
      )}
      {orgInfo && !screen && (
        <div className="watch"><b>{ORG_BY_ID[orgInfo].ja}</b><br /><small>{ORG_BY_ID[orgInfo].note}</small>
          <div className="row" style={{ marginTop: 4 }}><button className="sm" onClick={() => ctx.open('orgdex', orgInfo)}>図鑑</button><button className="sm ghost" onClick={() => setOrgInfo(null)}>×</button></div></div>
      )}
      <div className="toasts">{toasts.map((t) => <div key={t.id} className={'toast ' + t.kind}>{t.text}</div>)}</div>

      {menu && !screen && (
        <div className="sheet">
          <div className="head"><h2>{MENUS.find((m) => m.key === menu)?.label}</h2><button className="sm" onClick={() => setMenu(null)}>閉じる</button></div>
          <div className="body scroll"><div className="menu-grid">
            {MENUS.find((m) => m.key === menu)!.items.map((k) => <button key={k} onClick={() => ctx.open(k)}><b>{SCREENS[k].label}</b><small>{SCREENS[k].note}</small></button>)}
          </div></div>
        </div>
      )}
      {screen && (
        <div className={'sheet' + (SCREENS[screen.k].full ? ' full' : '')}>
          <div className="head"><button className="sm" onClick={() => { setScreen(null); }}>←</button><h2>{SCREENS[screen.k].label}</h2></div>
          <div className="body scroll"><ScreenHost k={screen.k} arg={screen.arg} ctx={ctx} /></div>
        </div>
      )}
      <div className="nav">
        {MENUS.map((m) => (
          <button key={m.key} className={menu === m.key || (screen && m.items.includes(screen.k)) ? 'on' : ''} onClick={() => { setScreen(null); setMenu(menu === m.key ? null : m.key); }}>
            <span className="ic">{m.icon}</span><span>{m.label}{m.key === 'manage' && hud?.unread ? <span className="badge">{hud.unread}</span> : null}</span>
          </button>
        ))}
      </div>

      {skipMenu && (
        <div className="modal-bg" onClick={() => setSkipMenu(false)}><div className="modal" onClick={(e) => e.stopPropagation()}>
          <h2>時間を進める（スキップ）</h2>
          <small>スキップ中は生態系の計算だけを行い、終わったら活動報告を表示します。女王の死亡・全滅の時は途中で止まります。</small>
          <div className="grid2"><button onClick={() => skip('day')}>翌日の朝まで</button><button onClick={() => skip('week')}>1週間</button><button onClick={() => skip('month')}>1か月</button><button onClick={() => skip('year')}>1年</button></div>
          <SkipUntil onGo={(min) => { send({ t: 'skip', kind: 'until', target: min }); setSkipMenu(false); }} now={hud?.t ?? 0} />
          <button onClick={() => setSkipMenu(false)}>閉じる</button>
        </div></div>
      )}
      {progress && (
        <div className="modal-bg"><div className="modal">
          <b>{progress.kind === 'away' ? '閉じていた間の出来事を計算しています…' : '時間を進めています…'}</b>
          <div className="bar"><i style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} /></div>
          <small>{formatDuration(progress.done)} / {formatDuration(progress.total)}</small>
          <button onClick={() => send({ t: 'cancelSkip' })}>ここで止める</button>
        </div></div>
      )}
      {report && <Report r={report} onClose={() => { useStore.getState().set({ report: null }); send({ t: 'dismissReport' }); }} />}
      {hud?.pending && <PendingStart ctx={ctx} world={world} />}
      {hud && !hud.pending && hud.alivePlayers === 0 && !extinctSeen && !report && !progress && (
        <div className="modal-bg"><div className="modal">
          <h2>コロニーが全滅しました</h2>
          <small>これまでの記録（年表・死亡記録・統計）は残っています。同じ世界で、新しい女王アリ1匹から再出発できます。</small>
          <button className="primary" onClick={() => void restart(true)}>同じ種類の新しい女王で再出発</button>
          <button onClick={() => void restart(false)}>この環境に合う別の種類で再出発</button>
          <button onClick={() => setExtinctSeen(true)}>記録を見る（あとで再出発）</button>
          <button className="ghost" onClick={() => send({ t: 'close' })}>保存してタイトルへ</button>
        </div></div>
      )}
      {hud && !hud.pending && hud.alivePlayers === 0 && extinctSeen && <button style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', top: 120 }} onClick={() => setExtinctSeen(false)}>再出発する</button>}
      {hud && hud.tutorialStep >= 0 && !hud.pending && !report && !progress && <Tutorial step={hud.tutorialStep} onStep={(n) => void act('tutorial', { step: n })} />}
    </div>
  );
}

function SkipUntil({ onGo, now }: { onGo: (min: number) => void; now: number }) {
  const [days, setDays] = useState(3); const [hour, setHour] = useState(6);
  const dayStart = Math.floor(now / 1440) * 1440;
  return (
    <div className="card col">
      <b>日時を指定</b>
      <div className="row"><span>今日から</span><input type="number" min={0} max={3650} value={days} onChange={(e) => setDays(Math.max(0, Number(e.target.value)))} style={{ width: 90 }} /><span>日後の</span><input type="number" min={0} max={23} value={hour} onChange={(e) => setHour(Math.max(0, Math.min(23, Number(e.target.value))))} style={{ width: 70 }} /><span>時</span></div>
      <button onClick={() => onGo(dayStart + days * 1440 + hour * 60)}>この日時まで進める</button>
    </div>
  );
}

function Report({ r, onClose }: { r: NonNullable<ReturnType<typeof useStore.getState>['report']>; onClose: () => void }) {
  const x = r.report;
  return (
    <div className="modal-bg"><div className="modal">
      <h2>{r.kind === 'away' ? '閉じていた間の活動報告' : '活動報告'}</h2>
      {r.stopped && <div className="toast autoPause">途中で止まりました：{r.stopped}</div>}
      <div className="scroll" style={{ maxHeight: '60vh' }}>
        <div className="kv">
          <span>経過時間</span><span>ゲーム内 {formatDuration(x.toMin - x.fromMin)}{x.realMs ? `（現実 ${formatDuration(x.realMs / 60000)}）` : ''}{x.limited ? '・上限で打ち切り' : ''}</span>
          <span>産卵</span><span>{x.eggs}</span><span>孵化</span><span>{x.hatched}</span><span>羽化</span><span>{x.eclosed}</span>
          <span>死亡</span><span>{x.deaths}</span><span>負傷</span><span>{x.injuries}</span>
          <span>狩り</span><span>{x.hunts}回（成功 {x.huntOk}）</span>
          <span>食料</span><span>獲得 {fmtMg(x.foodIn)}・消費 {fmtMg(x.foodOut)}</span>
          <span>巣の拡張</span><span>{x.nestGrowth > 0 ? `+${x.nestGrowth.toFixed(1)} cm³` : 'なし'}</span>
          <span>病気</span><span>{x.diseases}件</span><span>外敵の侵攻</span><span>{x.invasions}件</span>
          <span>自然災害</span><span>{x.disasters.length ? [...new Set(x.disasters)].join('・') : 'なし'}</span>
          <span>女王</span><span>{x.queen}</span>
        </div>
        {x.events.length > 0 && <><h3 style={{ marginTop: 10 }}>主な出来事</h3><div className="list">{x.events.slice(0, 30).map((e, i) => <small key={i}>・{e}</small>)}</div></>}
      </div>
      <button className="primary" onClick={onClose}>閉じる</button>
    </div></div>
  );
}
