# LICENSES

## 使用ライブラリ（実行時に配布物へ含まれるもの）

| ライブラリ | 版 | ライセンス |
|---|---|---|
| react / react-dom | 19.3.1 | MIT |
| three（Three.js） | 0.187.0 | MIT |
| zustand | 5.1.0 | MIT |
| dexie（Dexie.js） | 4.4.7 | Apache-2.0 |

MIT と Apache-2.0 は、著作権表示とライセンス文を残せば個人利用・配布に使える。ビルド後のファイルには各ライブラリの著作権表示コメントが残る（Vite の既定）。

## 開発時だけ使うもの（配布物に含まれない）

TypeScript 7.0.2（Apache-2.0）、Vite 8.4.2（MIT）、Vitest 5.1.2（MIT）、@vitejs/plugin-react 6.3.1（MIT）、fake-indexeddb 6.2.9（Apache-2.0）、@types/*（MIT）。

## 素材

- **3Dモデル**：すべてプログラムで形を組み立てている（`src/render/models.ts`）。外部のモデル・写真・画像は使っていない。
- **地面・土の模様**：プログラムで描いている（`src/render/view.ts` の groundDetail / soilTexture）。
- **アイコン**（public/icon*.png, icon.svg）：この開発で作成したもの。
- **音**：録音素材は使わず、Web Audio でその場で合成している（`src/render/sound.ts`）。
- **フォント**：端末に入っているものを使う（同梱なし）。
- **文章**：図鑑の説明はこの開発で書いた要約。資料の文章をそのまま写していない。
- 生物の名前（和名・学名・英名）は事実情報として記載している。

外部の有料API・生成AI・画像生成サービスは使っていない。
