# DEPLOYMENT_GUIDE（公開のしかた）

## 方針（2026-12-13 本人の指示で変更）

指示書では「個人・身内限定公開（配信先のアクセス制限で実現）」だったが、本人の指示により**これまでのゲーム（深淵の川・IRON CROWN・ルミナリア・テイル など）と同じ GitHub Pages 方式**にする。

- 公開URL（予定）：`https://daichiyutani-jpg.github.io/ant-world/`
- GitHub Pages は**URLを知っていれば誰でも開ける**（検索に出ることもある）。ログインやパスワードはない。
- ゲームは端末の中だけにデータを保存し、外へ送らない。公開しても、遊んだ人どうしのデータは見えない。
- 身内限定に戻したくなった時は、下の「限定公開にする場合」を使う。

## しくみ

- リポジトリ `daichiyutani-jpg/ant-world` の main ブランチに push すると、GitHub Actions（`.github/workflows/deploy.yml`）が **テスト → ビルド → GitHub Pages へ公開** まで自動で行う。テストが落ちると公開されない。
- `base: './'`（相対パス）なので、リポジトリ名が変わっても修正は要らない。
- 同じ `daichiyutani-jpg.github.io` に他のゲームも同居している。このゲームは キャッシュ名 `ant-world-…`・データベース名 `ant-world` だけを使い、他のゲームのデータに触れない。

## 更新のしかた

1. 変更して `npm.cmd test` と `npm.cmd run build` が通ることを確かめる。
2. `git commit` → `git push`。数分で公開URLに反映される。
3. 端末側は、次に開いた時に新しい版を取り込む（Service Worker が新版のファイルを全部そろえてから切り替える。セーブデータは IndexedDB にあり、更新で消えない。データ形式の版が上がった時は読み込み時に移行する）。

## 限定公開にする場合（参考）

| 方法 | 費用 | 内容 |
|---|---|---|
| Cloudflare Pages ＋ Cloudflare Access | 無料枠あり（申し込み時に料金を確認） | 登録したメールアドレスの人だけが、メールに届くコードで入れる |
| 自宅PC＋Tailscale | 個人利用は無料 | 同じ Tailscale ネットワークの端末だけ |

GitHub Pages から切り替える時は、リポジトリの Pages を止めてから上のどちらかに置く。

## 確認していないこと

- iPhone / Android 実機でのインストールとオフライン起動は**未確認**（PCのブラウザで、サーバーを止めた状態からの再読み込みと続きのプレイは確認済み）。
