/** 「野生の女王を捕まえる」「結婚飛行」で始めた時の、巣を作るまでの画面 */
import { useEffect, useRef, useState } from 'react';
import { query, act } from './bridge';
import type { World } from '../sim/world/gen';
import { drawWorld, marker, pickPos } from './mapdraw';
import type { GameCtx } from './Game';

type P = { kind: 'capture' | 'flight'; phase: string; candidates: { x: number; y: number; found: boolean }[]; x: number; y: number; sp: string; multi: boolean; males: { id: number; summary: number[] }[]; traits: string[] };

export function PendingStart({ world }: { ctx: GameCtx; world: World }) {
  const [p, setP] = useState<P | null>(null); const [sel, setSel] = useState<number[]>([]); const [spot, setSpot] = useState<{ x: number; y: number } | null>(null); const [busy, setBusy] = useState(false);
  const cv = useRef<HTMLCanvasElement>(null);
  const reload = async () => setP(await query<P>('pending'));
  useEffect(() => { void reload(); }, []);
  useEffect(() => {
    const c = cv.current; if (!c || !p) return;
    const k = drawWorld(c, world, 0.85);
    if (p.kind === 'capture') p.candidates.forEach((q, i) => marker(c, k, q.x, q.y, q.found ? '#777' : '#ffd24a', 9, String(i + 1)));
    else marker(c, k, p.x, p.y, '#79a6c2', 7);
    if (spot) marker(c, k, spot.x, spot.y, '#ff8a70', 9);
  }, [p, spot, world]);
  if (!p) return null;
  const doAct = async (name: string, args: Record<string, unknown>) => { setBusy(true); await act(name, args); setBusy(false); await reload(); };
  return (
    <div className="modal-bg"><div className="modal">
      {p.kind === 'capture' ? <>
        <h2>女王アリを探す（{p.sp}）</h2>
        <small>結婚飛行のあと、翅を落とした女王アリが隠れていそうな場所です。番号を押すと1時間かけて調べます。</small>
        <canvas ref={cv} className="mapcv" />
        <div className="grid3">{p.candidates.map((c, i) => <button key={i} disabled={c.found || busy} onClick={() => doAct('search', { i })}>{i + 1}{c.found ? '（調査済み）' : 'を調べる'}</button>)}</div>
      </> : p.phase === 'flight' ? <>
        <h2>結婚飛行：交尾する雄を選ぶ（{p.sp}）</h2>
        <small>{p.multi ? 'この種の女王は複数の雄と交尾します（最大6匹）。' : 'この種の女王は1匹の雄とだけ交尾します。'}数字は遺伝的な傾向（0が平均）です。</small>
        <div className="list scroll" style={{ maxHeight: '45vh' }}>{p.males.map((m, i) => <div key={m.id} className={'item' + (sel.includes(m.id) ? ' sel' : '')} onClick={() => setSel(sel.includes(m.id) ? sel.filter((x) => x !== m.id) : p.multi ? [...sel, m.id] : [m.id])}>
          <div className="grow"><b>雄 {i + 1}</b><br /><small>{m.summary.map((v, k) => `${p.traits[k]}${v > 0 ? '+' : ''}${v.toFixed(1)}`).join('　')}</small></div></div>)}</div>
        <button className="primary" disabled={!sel.length || busy} onClick={() => doAct('mates', { ids: sel })}>この雄と交尾する</button>
      </> : <>
        <h2>着地する場所を選ぶ</h2>
        <small>地図をタップして場所を選びます。水の上には降りられません。土・落ち葉・石の下などが巣作りに向きます。</small>
        <canvas ref={cv} className="mapcv" onPointerUp={(e) => setSpot(pickPos(cv.current!, world, e))} />
        <button className="primary" disabled={!spot || busy} onClick={() => spot && doAct('land', spot)}>{spot ? `ここに着地する（${spot.x.toFixed(1)}m, ${spot.y.toFixed(1)}m）` : '場所を選んでください'}</button>
      </>}
    </div></div>
  );
}
