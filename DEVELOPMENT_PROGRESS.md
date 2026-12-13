# DEVELOPMENT_PROGRESS（進捗と再開のしかた）

## 今の状態（2026-12-13）

| 段階 | 内容 | 状態 |
|---|---|---|
| P0 | 指示書の整理（SPECIFICATION.md）・全項目のチェックリスト・設計 | 済 |
| P1 | 生物データ（アリ30種・生物100種）・世界の生成・気候・時間 | 済（データは未照合） |
| P2 | コロニーの計算（個体・遺伝・栄養・巣・病気・死亡・繁殖） | 済 |
| P3 | 狩猟・野生コロニー・生態系・指示・個体ごとのAIとフェロモン | 済 |
| P4 | 保存（IndexedDB・2世代・バックアップ・移行）・Worker・不在中の計算 | 済 |
| P5 | 3D表示・26画面・開始の流れ・音・PWA | 済（アニメーションは歩行のみ） |
| P6 | テスト・ブラウザ確認・資料 | 済（実機は未検証） |

全項目の状態は IMPLEMENTATION_CHECKLIST.md（820項目）。

## 再開のしかた

1. このファイルと KNOWN_ISSUES.md を読む。
2. `npm.cmd install` → `npm.cmd test`（15件が通ること）→ `npm.cmd run dev`。
3. チェックリストの状態を変えたら `docs/checklist-status.json` を直し、`npm.cmd run checklist` で IMPLEMENTATION_CHECKLIST.md を作り直す。

## 次にやるとよいこと（優先順）

1. 実機（iPhone・Android）で動作・操作・FPSを確かめる。
2. 限定公開の方法を本人が決め、公開する（DEPLOYMENT_GUIDE.md）。
3. 生物データの照合（AntWiki で30種の主要な数値）。
4. 野生のアリの種類を地域でそろえる。
5. 触角・顎・狩り・産卵などのアニメーション。

## ファイルの場所

- 計算：`src/sim/`（`engine.ts` が中心、`colony/` `hunt/` `ecology/` `agents/` `world/` `data/`）
- 画面との橋渡し：`src/worker/`（`sim.worker.ts`・`queries.ts`・`protocol.ts`）
- 保存：`src/save/db.ts`
- 3D：`src/render/`（`view.ts`・`models.ts`・`sound.ts`）
- 画面：`src/ui/`（`Game.tsx`・`screens.tsx` に26画面）
- テスト：`tests/`（通常）、`tests/balance/`（長時間）
