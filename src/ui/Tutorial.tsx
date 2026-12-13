/** はじめての案内（設定でいつでも消せる・出せる） */
const STEPS = [
  { t: 'ようこそ「蟻界」へ', b: 'ここはアリの生態系です。アリはあなたの命令を待たず、空腹・危険・巣の必要を見て自分で動きます。あなたはコロニーの方針を決め、観察し、時には狩りを指揮します。' },
  { t: '時間の進め方', b: '上の ⏸ 1× 2× … 100× で速さを変えます。⏭ で翌朝・1週間・1か月・1年を一気に進められます。女王の死亡や外敵の侵入などの大事な時は自動で止まります。' },
  { t: '見る・選ぶ', b: '1本指で回転、2本指で拡大と移動。アリをタップすると「今何をしていて、なぜそうするか」が見えます。🎥でカメラを地下断面・アリ目線などに切り替えられます。' },
  { t: '5つのメニュー', b: '巣（巣の形・女王・食料・役割）、地上（地図・におい）、個体（一覧・家系図）、狩猟（狩りの指揮・部隊）、管理（統計・図鑑・設定）。' },
  { t: '最初の目標', b: '女王が最初の働きアリを育てるまでが一番危ない時期です。食料と巣の環境を見守りましょう。保存は自動です（手動保存はありません）。' },
];
export function Tutorial({ step, onStep }: { step: number; onStep: (n: number) => void }) {
  const s = STEPS[step]; if (!s) return null;
  return (
    <div className="modal-bg"><div className="modal">
      <small>案内 {step + 1}/{STEPS.length}</small><h2>{s.t}</h2><p style={{ lineHeight: 1.7, margin: 0 }}>{s.b}</p>
      <div className="row"><button className="ghost" onClick={() => onStep(-1)}>案内を閉じる</button><button className="primary grow" onClick={() => onStep(step + 1 >= STEPS.length ? -1 : step + 1)}>{step + 1 >= STEPS.length ? 'はじめる' : '次へ'}</button></div>
    </div></div>
  );
}
