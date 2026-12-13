# BIOLOGY_SOURCES（生物データの根拠と確かさ）

## 大事な前提（正直な状態）

- 生物データ（アリ30種：`src/sim/data/ants.ts`、その他の生物100種：`src/sim/data/organisms.ts`）は、開発者（AI）が持つ一般的な生物学の知識から作った。
- 各種に「主な資料」を書いているが、**書いた資料の該当ページ・数値を1件ずつ照らし合わせる作業（照合）はまだ行っていない（未照合）**。資料名は実在するものだけを書いた。
- 数値（体長・寿命・産卵数・発育日数・コロニー規模・適温など）は図鑑レベルの概数。ゲーム内では幅（乱数）をもたせて使う。
- 攻撃性・各能力値・狩りの成功率の係数などは**ゲーム上の設定**であり、科学的に測られた値ではない。
- 照合の結果、誤りが見つかった数値は直す。照合の進み具合はこのファイルの「照合の記録」に書く。

## 区別のしかた

| 区分 | 意味 | どこに表示するか |
|---|---|---|
| 実測・観察（observed） | 資料に測定値・観察記録として載っている種類の値 | アリ図鑑「根拠」欄 |
| 資料からの推定（estimated） | 資料の記述や近縁種から推定した値 | アリ図鑑「根拠」欄 |
| ゲーム上の設定（game） | 資料がない・ゲームのために決めた値 | アリ図鑑「根拠」欄 |

アリは項目ごと（体長・体重・寿命・産卵数・発育・規模・適温・湿度・速さ）に区分を持つ（`basis`）。
確かさの等級：**A**＝複数の資料で一致する一般的な事実、**B**＝資料1つ・概数、**C**＝近縁種からの推定を含む。

| データ | A | B | C |
|---|---|---|---|
| アリ30種 | 11 | 14 | 5 |
| その他の生物100種 | 86 | 13 | 1 |

## アリ30種の資料

各種の `sources` に書いた資料。共通して使う資料：

- AntWiki（各種のページ）https://www.antwiki.org/ — データベース
- AntWeb（各種のページ）https://www.antweb.org/ — データベース
- 日本産アリ類画像データベース（日本蟻類研究会）http://ant.edb.miyakyo-u.ac.jp/ — データベース
- Hölldobler B. & Wilson E.O. (1990) *The Ants*. Belknap Press of Harvard University Press — 書籍
- Hölldobler B. & Wilson E.O. (2009) *The Superorganism*. W.W. Norton — 書籍
- Hölldobler B. & Wilson E.O. (2011) *The Leafcutter Ants*. W.W. Norton — 書籍
- Schmidt J.O. (2016) *The Sting of the Wild*. Johns Hopkins University Press — 書籍
- 環境省「ヒアリに関する諸情報」/「特定外来生物」一覧 — 公的機関
- 国立環境研究所「侵入生物データベース」— 公的機関

種固有の論文（例）：Tsuji (1988) アミメアリの単為生殖、Patek et al. (2006) アギトアリの顎、Rettenmeyer et al. (2011) グンタイアリの共生者、Peeters & Hölldobler (1995) トビハリアリ、Wang et al. (2013) ヒアリの社会染色体、Yanoviak et al. (2005) ナベブタアリの滑空、Monnin & Peeters (1999) ディノポネラ、Gordon (2010) と Julian et al. (2002) アカシュウカクアリ、Shi et al. (2015) サハラギンアリ。正確な書誌は `ants.ts` の各種の `sources`。

対象30種：クロオオアリ、ムネアカオオアリ、クロヤマアリ、トビイロケアリ、アミメアリ、トビイロシワアリ、アシナガアリ、オオハリアリ、アギトアリ、パラポネラ、グンタイアリ、ハキリアリ、ミツツボアリ、ブルドッグアリ、ツムギアリ、トビハリアリ、ヒアリ、アルゼンチンアリ、オオズアリ、トゲアリ、サムライアリ、ハリブトシリアゲアリ、ナベブタアリの一種、イエヒメアリ、ディノポネラ・ギガンテア、アカシュウカクアリ、サハラギンアリ、ヨーロッパアカヤマアリ、ウロコアリ、ヒラズオオアリ。

## その他の生物100種の資料記号

`organisms.ts` の各行の最後から2番目の欄が資料記号（例 `G1 J1`）。

| 記号 | 資料 | 使った種の数 |
|---|---|---|
| G1 | GBIF（地球規模生物多様性情報機構）https://www.gbif.org/ — 学名・分布の確認用 | 100 |
| J1 | 日本の昆虫・動物の図鑑とデータベース類（**書名は未特定・未照合**） | 52 |
| J2 | 都道府県の病害虫防除所などの害虫情報（**未特定・未照合**） | 12 |
| L1 | Eisner T. & Aneshansley D.J. (1999) Spray aiming in the bombardier beetle: photographic evidence. *PNAS* 96:9705–9709（ミイデラゴミムシ） | 1 |
| L2 | Parker A.R. & Lawrence C.R. (2001) Water capture by a desert beetle. *Nature* 414:33–34（キリアツメゴミムシダマシ） | 1 |
| L3 | Hölldobler & Wilson (1990) *The Ants* の好蟻性生物の章（シジミチョウ類・アリヅカコオロギ） | 3 |
| L4 | Feener D.H. & Brown B.V. (1997) Diptera as parasitoids. *Annual Review of Entomology* 42:73–97（ノミバエ） | 1 |
| L5 | Willis E.O. & Oniki Y. (1978) Birds and army ants. *Annual Review of Ecology and Systematics* 9:243–263（アリドリ） | 1 |
| L6 | Saporito R.A. et al. (2004) Formicine ants: an arthropod source for the pumiliotoxin alkaloids of dendrobatid poison frogs. *PNAS* 101:8045–8050（イチゴヤドクガエル） | 1 |
| L7 | Sherbrooke W.C. (2003) *Introduction to Horned Lizards of North America*. Univ. of California Press／Pianka E.R. & Pianka H.D. (1970) The ecology of *Moloch horridus* in Western Australia. *Copeia* 1970:90–103（ツノトカゲ・モロクトカゲ） | 2 |

## 照合の記録

| 日付 | 範囲 | 結果 |
|---|---|---|
| — | まだ行っていない | 全データ未照合 |

照合のしかたの案：AntWiki の各種ページで「体長・コロニー規模・女王制・結婚飛行の時期」を確かめ、違えば `ants.ts` を直してこの表に書く。費用はかからない（公開ページの閲覧のみ）。

## ゲームのための単純化（主なもの）

- 1種のアリの性質は種内の代表値。地域個体群の違いは扱わない。
- 卵・幼虫・蛹は「同じ日に生まれた集まり」で計算する（1匹ずつではない）。成虫は1匹ずつ。
- 遺伝は10個の量的形質＋性決定遺伝子座（相補的性決定）の簡略モデル。
- 「負傷個体の部屋」はゲーム上の場所。実際のアリでは種によって救助・手当て（例：マタベレアリの傷の手当て）があるが、多くの種では明確な部屋はない。
- 野生のアリの種類は**気候だけで選んでいる**ため、温帯の地図に日本の種とヨーロッパの種（ヨーロッパアカヤマアリなど）が同時に出ることがある（KNOWN_ISSUES.md）。
