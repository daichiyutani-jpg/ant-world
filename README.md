# 蟻界 - ANT WORLD

実在するアリ30種と生物100種の生態をもとにした、スマートフォン・タブレット向けの3D生態系シミュレーション（オフラインで遊べるPWA）。

- アリは一匹ずつ、遺伝・幼虫期の栄養・経験・負傷・年齢をもち、効用AIとフェロモンで自分で判断して動く。
- 巣の掘削、食料と栄養、狩猟（集団での狩り・撤退・解体・運搬）、病気と負傷、結婚飛行と世代交代、野生コロニーとの争い。
- 保存は端末の中だけ（IndexedDB）。ログイン・クラウド保存・課金・外部API・生成AIは使わない。

## 起動のしかた（PC・開発用）

PowerShell では `npm` が動かない環境のため、`npm.cmd` を使う。

```powershell
cd ant-world
```
```powershell
npm.cmd install
```
```powershell
npm.cmd run dev
```

ブラウザで `http://localhost:5173` を開く。`--host` 付きなので、同じWi-Fiのスマートフォンから `http://<PCのIPアドレス>:5173` でも開ける（開発用。オフライン機能は本番ビルドのみ）。

本番と同じ形で確かめる場合：

```powershell
npm.cmd run build
```
```powershell
npm.cmd run preview
```

## スマートフォンで遊ぶ

1. 配信先（DEPLOYMENT_GUIDE.md）に置いたURLを、iPhoneはSafari、AndroidはChromeで開く。
2. 「新しいゲーム」→ モードと開始方法 → 世界の大きさとシード → 巣の場所 → 確認 → 始める。
3. 1本指で回転、2本指で拡大縮小と移動。アリをタップすると「今何をしていて、なぜそうするか」が出る。
4. 上の ⏸ 1× … 100× で速さ、⏭ でスキップ。下の5つのメニュー（巣・地上・個体・狩猟・管理）から全26画面へ。

## PWAとしてホーム画面に追加する

- iPhone / iPad：Safari の共有ボタン →「ホーム画面に追加」。
- Android：Chrome のメニュー →「アプリをインストール」または「ホーム画面に追加」。
- 一度開いた後は、通信がなくても起動して遊べる（必要なファイルをすべて端末に保存する）。

## 公開

これまでのゲームと同じく GitHub Pages で公開する（`https://daichiyutani-jpg.github.io/ant-world/`）。main に push すると自動でテスト→ビルド→公開。URLを知っていれば誰でも開ける。詳しくは DEPLOYMENT_GUIDE.md。

## バックアップ

- 保存は自動（60秒ごと・大事な出来事・操作の数秒後・画面を閉じた時）。各セーブは直前の2回分を持ち、壊れていたら1つ前から読み込む。
- タイトル画面の「バックアップを書き出す」で `.antworld` ファイルを保存する。別の端末やブラウザでは「バックアップから復元」で読み込む（新しいセーブとして追加される）。
- ブラウザのデータ削除や、iPhoneで長期間開かなかった場合に端末内の保存が消えることがあるため、ときどき書き出しておく。タイトル画面の「消されにくくする」も押しておく。

## テスト

```powershell
npm.cmd test
```
```powershell
npm.cmd run balance
```

`npm.cmd test` は通常のテスト（決定性・ID・保存・画面の問い合わせ）。`npm.cmd run balance` は1年×4シードと10年の長時間テスト（数十秒〜数分）。結果は TEST_REPORT.md。

## 資料

| ファイル | 内容 |
|---|---|
| SPECIFICATION.md | 仕様（指示書の全項目） |
| ARCHITECTURE.md | 作りの説明 |
| IMPLEMENTATION_CHECKLIST.md | 全項目の実装状況（自動生成。状態は docs/checklist-status.json） |
| DEVELOPMENT_PROGRESS.md | 進捗と再開のしかた |
| BIOLOGY_SOURCES.md | 生物データの根拠と確かさ |
| TEST_REPORT.md | テスト結果 |
| KNOWN_ISSUES.md | 既知の問題・未対応 |
| CHANGELOG.md | 変更履歴 |
| LICENSES.md | ライブラリと素材のライセンス |
| DEPLOYMENT_GUIDE.md | 公開のしかた |
