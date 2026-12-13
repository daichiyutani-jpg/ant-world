/**
 * 新しいゲーム：モード → 開始方法 → 世界（シード・大きさ）→ 開始地点 → 確認。
 * 種類・女王の能力・開始季節はシードから決まる（指示書により再抽選はできない）。開始時の命名もない。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { send, useStore } from './bridge';
import { preview, type NewGameOptions, compatible } from '../sim/newgame';
import { MAP_SIZES, type MapSize } from '../sim/world/gen';
import { ANTS } from '../sim/data/ants';
import { TRAITS } from '../sim/colony/genetics';
import type { Mode, StartMethod } from '../sim/state';
import { drawWorld, marker, pickPos } from './mapdraw';
import { MODE_LABEL, START_LABEL, CLIMATE_LABEL, uid } from './util';
import { calendar } from '../sim/time';

const MODE_NOTE: Record<Mode, string> = {
  real: '実際の生態に近い難しさ。プレイヤーは方針を指示し、アリは自分で判断して動く。',
  observe: '自動運営が基本。災害や天敵の被害が少し穏やかで、じっくり観察できる。',
  survival: '天敵・病気・災害・侵攻が厳しい。コロニーを生き残らせることが目標。',
};
const START_NOTE: Record<StartMethod, string> = {
  queen: '交尾を終えた女王アリ1匹が巣を作るところから。最初の働きアリが生まれるまで時間がかかる。',
  small: '女王と働きアリ約10匹、卵・幼虫・蛹が少し。',
  established: '女王と働きアリ約100匹。巣も少し広がっている。',
  capture: '地図の候補地点を調べて、翅を落とした女王アリを探して捕まえる。',
  flight: '結婚飛行の最中から。交尾の相手を選び、着地する場所を決める。',
};

function randomSeed() { const a = 'アイウエオカキクケコサシスセソタチツテトナニヌネノ'; let s = ''; for (let i = 0; i < 4; i++) s += a[Math.floor(Math.random() * a.length)]; return s + Math.floor(Math.random() * 1000); }

export function NewGame() {
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<Mode>('real');
  const [start, setStart] = useState<StartMethod>('queen');
  const [size, setSize] = useState<MapSize>('M');
  const [seed, setSeed] = useState(randomSeed());
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const [tutorial, setTutorial] = useState(true);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const opts: NewGameOptions = { seedText: seed, mapSize: size, mode, start, tutorial, startPoint: point, slotId: '', slotName: '' };
  const pv = useMemo(() => (step >= 2 ? preview({ ...opts, startPoint: point }) : null), [step, seed, size, start, point]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const cv = cvRef.current; if (!cv || !pv) return;
    const k = drawWorld(cv, pv.world);
    marker(cv, k, pv.point.x, pv.point.y, '#ffcf4a', 10, start === 'capture' ? '探し始める場所' : start === 'flight' ? '飛び立つ場所' : '巣の場所');
  }, [pv, step, start]);

  const go = () => {
    const id = uid();
    const name = `${pv?.species.ja ?? ''}・${seed}`;
    send({ t: 'new', opts: { ...opts, startPoint: pv?.point ?? point, slotId: id, slotName: name } });
  };
  const nCompat = ANTS.filter((a) => compatible(a, start)).length;
  const cal = pv ? calendar(0, pv.startDoy) : null;

  return (
    <div className="screen">
      <div className="row"><button className="sm" onClick={() => (step === 0 ? useStore.getState().set({ screen: 'title' }) : setStep(step - 1))}>← 戻る</button><h2 className="grow" style={{ margin: 0 }}>新しいゲーム（{step + 1}/4）</h2></div>
      <div className="scroll grow col">
        {step === 0 && (<>
          <h3>プレイモード</h3>
          {(['real', 'observe', 'survival'] as Mode[]).map((m) => (
            <label key={m} className={'item' + (mode === m ? ' sel' : '')}><input type="radio" checked={mode === m} onChange={() => setMode(m)} /><div><b>{MODE_LABEL[m]}</b><br /><small>{MODE_NOTE[m]}</small></div></label>
          ))}
          <h3>開始方法</h3>
          {(['queen', 'small', 'established', 'capture', 'flight'] as StartMethod[]).map((s) => (
            <label key={s} className={'item' + (start === s ? ' sel' : '')}><input type="radio" checked={start === s} onChange={() => setStart(s)} /><div><b>{START_LABEL[s]}</b><br /><small>{START_NOTE[s]}</small></div></label>
          ))}
          <small>選んだ開始方法に合う種（{nCompat}種）の中から、その土地に住める種がランダムに選ばれます。</small>
        </>)}
        {step === 1 && (<>
          <h3>世界の大きさ</h3>
          {(Object.keys(MAP_SIZES) as MapSize[]).map((k) => (
            <label key={k} className={'item' + (size === k ? ' sel' : '')}><input type="radio" checked={size === k} onChange={() => setSize(k)} /><div><b>{MAP_SIZES[k].label}</b><br /><small>{MAP_SIZES[k].note}</small></div></label>
          ))}
          <h3>シード値（同じシードなら同じ世界と同じ種になります）</h3>
          <div className="row"><input className="grow" value={seed} maxLength={24} onChange={(e) => { setSeed(e.target.value); setPoint(null); }} /><button onClick={() => { setSeed(randomSeed()); setPoint(null); }}>ランダム</button></div>
          <label className="item"><input type="checkbox" checked={tutorial} onChange={(e) => setTutorial(e.target.checked)} /><div><b>はじめての案内を表示する</b><br /><small>操作のしかたを順に案内します（あとで切り替えられます）。</small></div></label>
        </>)}
        {step === 2 && pv && (<>
          <h3>{start === 'capture' ? '探し始める場所' : start === 'flight' ? '飛び立つ場所' : '巣を作る場所'}（地図をタップ／そのままならランダム）</h3>
          <canvas ref={cvRef} className="mapcv" style={{ maxWidth: 520, alignSelf: 'center' }} onPointerUp={(e) => setPoint(pickPos(cvRef.current!, pv.world, e))} />
          <small>{CLIMATE_LABEL[pv.world.climate]}：{pv.world.climateNote}{pv.world.river ? '・川あり' : ''}{pv.world.pond ? '・池あり' : ''}{pv.world.road ? '・道路と人家あり' : ''}</small>
          {point && <button className="sm" onClick={() => setPoint(null)}>ランダムな場所に戻す</button>}
        </>)}
        {step === 3 && pv && cal && (<>
          <h3>この内容で始めます</h3>
          <div className="card kv">
            <span>モード</span><span>{MODE_LABEL[mode]}</span>
            <span>開始方法</span><span>{START_LABEL[start]}</span>
            <span>種類</span><span><b>{pv.species.ja}</b><br /><small><i>{pv.species.sci}</i>（{pv.species.subfamily}）</small></span>
            <span>分布</span><span><small>{pv.species.region}</small></span>
            <span>世界</span><span>{CLIMATE_LABEL[pv.world.climate]}・{MAP_SIZES[size].label}・シード「{seed}」</span>
            <span>開始の季節</span><span>{cal.month}月{cal.day}日（{pv.season}）</span>
            {pv.species.queenSystem !== 'queenless' ? <>
              <span>女王</span><span>体長 {pv.queen.sizeMm.toFixed(1)}mm・健康 {Math.round(pv.queen.health * 100)}%・寿命の目安 {pv.queen.lifespanYears}年</span>
              <span>女王の遺伝的な傾向</span><span><small>{pv.queen.traits.map((v, i) => (Math.abs(v) > 0.5 ? `${TRAITS[i]}${v > 0 ? '＋' : '－'}` : null)).filter(Boolean).join('・') || '平均的'}</small></span>
            </> : <><span>注意</span><span>{pv.note}</span></>}
          </div>
          <div className="card"><small>{pv.species.appearance}</small></div>
          <small>種類・女王の能力・開始時期はシードで決まり、選び直しはできません（別のシードを使えば別の結果になります）。個体の名前は始めた後に付けられます。</small>
        </>)}
      </div>
      <div className="row">
        {step < 3 && <button className="primary grow" onClick={() => setStep(step + 1)}>次へ</button>}
        {step === 3 && <button className="primary grow" onClick={go}>始める</button>}
      </div>
    </div>
  );
}
