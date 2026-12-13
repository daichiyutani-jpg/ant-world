/** タイトル画面：セーブデータの一覧（続きから・命名・複製・削除・バックアップ）と新しいゲーム */
import { useEffect, useRef, useState } from 'react';
import { listSlots, deleteSlot, renameSlot, duplicateSlot, exportBackup, storageEstimate, requestPersist, type SlotRow } from '../save/db';
import { send, useStore } from './bridge';
import { fmtDate, fmtBytes, uid, download, MODE_LABEL, CLIMATE_LABEL } from './util';
import { calendar } from '../sim/time';

export function Title() {
  const [slots, setSlots] = useState<SlotRow[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [est, setEst] = useState<{ usage: number; quota: number } | null>(null);
  const [persist, setPersist] = useState<boolean | null>(null);
  const [confirmDel, setConfirmDel] = useState<SlotRow | null>(null);
  const [renaming, setRenaming] = useState<SlotRow | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useStore((s) => s.toast);
  const progress = useStore((s) => s.progress);

  const refresh = async () => { setSlots(await listSlots()); setEst(await storageEstimate()); };
  useEffect(() => { void refresh(); if (navigator.storage?.persisted) navigator.storage.persisted().then(setPersist); }, []);

  const cont = (id: string) => { setBusy('読み込み中…'); send({ t: 'load', slotId: id }); };
  const onImport = async (f: File) => {
    setBusy('バックアップを読み込み中…');
    const buf = await f.arrayBuffer();
    send({ t: 'import', bytes: buf, newId: uid() }, [buf]);
  };
  const doExport = async (s: SlotRow) => {
    try { const { blob, filename } = await exportBackup(s.id); download(blob, filename); toast(`バックアップを書き出しました：${filename}`); }
    catch (e) { toast(`書き出せませんでした：${(e as Error).message}`, 'error'); }
  };

  return (
    <div className="screen">
      <div className="title-hero">
        <h1>蟻界</h1>
        <p>ANT WORLD ― 実在するアリの生態系シミュレーション</p>
      </div>
      <div className="row">
        <button className="primary grow" onClick={() => useStore.getState().set({ screen: 'newgame' })}>新しいゲーム</button>
        <button onClick={() => fileRef.current?.click()}>バックアップから復元</button>
        <input ref={fileRef} type="file" accept=".antworld,application/gzip,application/octet-stream" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImport(f); e.target.value = ''; }} />
      </div>
      <h3>セーブデータ（自動保存）</h3>
      <div className="scroll grow list">
        {slots === null && <small>読み込み中…</small>}
        {slots?.length === 0 && <div className="card muted">まだセーブデータはありません。「新しいゲーム」から始めてください。</div>}
        {slots?.map((s) => {
          const cal = calendar(s.minute, s.startDoy);
          return (
            <div key={s.id} className={'item' + (sel === s.id ? ' sel' : '')} onClick={() => setSel(sel === s.id ? null : s.id)} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div className="row">
                <b className="grow">{s.name}</b>
                <span className="tag">{MODE_LABEL[s.mode]}</span>
              </div>
              <small>{s.speciesJa || '（開始前）'}・{CLIMATE_LABEL[s.climate] ?? s.climate}・{cal.year}年目 {cal.month}月{cal.day}日・{s.alive ? `成虫${s.population}匹` : '全滅'}</small>
              <small>最終保存 {fmtDate(s.savedReal)}</small>
              {sel === s.id && (
                <div className="row" onClick={(e) => e.stopPropagation()}>
                  <button className="primary" onClick={() => cont(s.id)}>続きから</button>
                  <button className="sm" onClick={() => { setRenaming(s); setName(s.name); }}>名前を変える</button>
                  <button className="sm" onClick={async () => { await duplicateSlot(s.id, uid(), s.name + 'の複製'); void refresh(); }}>複製</button>
                  <button className="sm" onClick={() => void doExport(s)}>バックアップを書き出す</button>
                  <button className="sm danger" onClick={() => setConfirmDel(s)}>削除</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="card col" style={{ fontSize: 12 }}>
        <small>セーブはこの端末の中だけに自動で保存されます（ログイン・クラウド保存はありません）。ブラウザのデータ削除で消えることがあるため、ときどき「バックアップを書き出す」で保存しておいてください。</small>
        <div className="row">
          {est && <small>使用量 {fmtBytes(est.usage)} / 上限の目安 {fmtBytes(est.quota)}</small>}
          {persist === false && <button className="sm" onClick={async () => setPersist(await requestPersist())}>消されにくくする</button>}
          {persist && <small>保存は「消されにくい」設定です</small>}
          <small className="grow" style={{ textAlign: 'right' }}>版 {__APP_VERSION__}</small>
        </div>
      </div>
      {(busy || progress) && (
        <div className="modal-bg"><div className="modal">
          <b>{busy || '計算中…'}</b>
          {progress && <><small>{progress.kind === 'away' ? '閉じていた間の出来事を計算しています' : 'ゲームを進めています'}</small><div className="bar"><i style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} /></div></>}
        </div></div>
      )}
      {confirmDel && (
        <div className="modal-bg"><div className="modal">
          <h2>セーブデータを削除しますか？</h2>
          <p>「{confirmDel.name}」を削除します。<b>元に戻せません。</b>必要なら先にバックアップを書き出してください。</p>
          <div className="row"><button className="grow" onClick={() => setConfirmDel(null)}>やめる</button><button className="danger grow" onClick={async () => { await deleteSlot(confirmDel.id); setConfirmDel(null); setSel(null); void refresh(); }}>削除する</button></div>
        </div></div>
      )}
      {renaming && (
        <div className="modal-bg"><div className="modal">
          <h2>セーブデータの名前</h2>
          <input value={name} maxLength={24} onChange={(e) => setName(e.target.value)} />
          <div className="row"><button className="grow" onClick={() => setRenaming(null)}>やめる</button><button className="primary grow" onClick={async () => { await renameSlot(renaming.id, name.trim() || renaming.name); setRenaming(null); void refresh(); }}>決定</button></div>
        </div></div>
      )}
    </div>
  );
}
