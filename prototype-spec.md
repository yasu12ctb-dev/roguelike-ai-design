# AIローグライク プロトタイプ最小仕様（v0）

> 本書は `design-snapshot.md`（設計合意）を実装に落とす **プロトタイプ v0 の仕様**。
> 思想は snapshot を正とし、本書は「v0 で何をどう作るか」を定める。
> 目的＝**§5 の最小ループが情緒的に刺さるかの検証**。面白さの検証が最優先で、最適化・配布は後。

最終更新: 2026-12-13（§11 を追加）／ 対象: v0（最小ループ一周）

---

## 0. 前提（design-snapshot からの継承）

- **実行時LLMは使わない**（snapshot 4-9）。LLM は制作時の鋳造所のみ。v0 のエンジンは**完全オフライン・決定論的**（乱数はシード固定で再現可能）。
- **提示形態＝ターン制テキスト/ASCII**（snapshot 4-5）。
- 体験の核＝**モデルC（堆積する世界）**。深みは蓄積データと因果還流に宿る（snapshot §3）。

---

## 1. アーキテクチャ

**3つを明確に分離する。**

```
┌─ 鋳造所 (foundry) ─ 制作時・別ツール ────────────┐
│  LLM/人手で断片・文法・予約セットピースを生成     │
│  → content/*.json として書き出し（同梱データ）    │
└──────────────────────────────────────────────────┘
            │ ビルド時に取り込む（静的データ）
            ▼
┌─ エンジン (engine) ─ 実行時・純ロジック ─────────┐
│  TypeScript。UI非依存。入力=状態+コマンド+content │
│  出力=次状態+描画用テキスト。決定論的（seed固定） │
│  ・永続層（セーブ/ロード = JSON）                 │
│  ・変質計算 / トーン選択 / スロット充填 / 痕跡保証 │
└──────────────────────────────────────────────────┘
            │ 状態・テキストを渡す
            ▼
┌─ 表示 (presentation) ─ PWA シェル ───────────────┐
│  ターン制テキスト/ASCII。キー入力→コマンド        │
│  v0 は最小（HTML+canvas or DOM）。iOSは将来       │
└──────────────────────────────────────────────────┘
```

- **言語：** エンジン＋表示＝**TypeScript**、配布＝**PWA**。将来 iPhone は Capacitor 包装 or 移植（データモデルは言語中立JSONなので持ち運べる）。
- **見た目の方向＝「A 発光グリフ」（2026-06-13 実機モック比較で確定）：** 文字グリフを世界の実体としつつ、発光・色・松明の減光・化石の明滅で現代化する（Brogue 系統）。縦持ちを基本レイアウトとする。モック＝ `proto/web/mocks/`。ステータスバーに地図ボタン（踏破範囲の俯瞰）。
- **操作系＝8方向（2026-06-17 確定・PR #98／web）：** プレイヤーも敵・相棒と同じ**8方向**で動く（旧・直交4方向のみは非対称＝プレイヤーだけ斜め回避できず一方的に詰められるため是正）。エンジンは元々8方向で無改修。入力は `dirMove()` に集約。
  - **スワイプ**＝8方向移動（`octant()`＝45°セクタ・tan22.5°≈0.414 で斜め/直交を判定）。**タップ**＝待機（迷宮）／隣接マスへ一歩・斜め含む（街）。**図でタップ**＝そこまで自動移動。
  - **方向パッド（D-pad）＝既定オン・8方向（中央＝待機）。** `≡` メニューからオンオフ・**位置（右下/左下）**を選択し `localStorage` に記憶。body 直下配置で `mapWrap` のタッチ判定と非干渉。**※ 2026-06-13 に一度「D-pad廃止」と確定したが、8方向化に伴い任意表示のオプションとして復活（この項が最新の正）。**
  - **キーボード**：矢印＋WASD（直交）／viキー yubn（斜め）／numpad 1-9（8方向＋5＝待機）／`.`＝待機。
  - 設定（D-pad オンオフ・位置）は localStorage のみでセーブ非依存＝既存セーブ無影響。CLI/デモはテキストメニュー据え置き。
- **鋳造所：** 言語自由（v0 は手書きJSON＋少量のLLM呼び出しで可）。**エンジンは content/*.json しか知らない**（鋳造所の実装に依存しない）。
- **決定論：** 同じ seed＋同じ操作列＝同じ世界。デバッグ・検証・再現に必須。乱数は seeded PRNG を一本通す。

---

## 2. データモデル（永続層スキーマ）

セーブデータ＝1つの `World`（プレイヤーごとに独立した宇宙）。型は TS インターフェイスで示すが、永続化は JSON。

```ts
// ---- 世界（セーブの最上位） ----
interface World {
  seed: number;                 // 決定論の種
  generation: number;           // 現在の世代番号（化石化のたびに+1）
  current: Character | null;    // 操作中のキャラ（潜行中）
  fossils: Fossil[];            // 恒久史に昇格した記録
  tracked: TrackedEntity[];     // 追跡対象（運命の弧を持つ少数）
  chronicle: ChronicleEntry[];  // 年代記（4-10A）
  town: TownState;
}

// ---- 操作キャラ ----
interface Character {
  id: string;
  name: string;
  archetype: string;            // 鋳造所のタグ語彙と一致
  lineage: Lineage;             // 系譜（4-10D）
  traits: string[];
  exposure: number;             // 深蝕量（4-10C。旧称:被曝。コード識別子は exposure のまま） 0..∞、深層滞在で増加
  depth: number;                // 現在深度
  bonds: Bond[];                // 関与した相手への絆/因縁
  alive: boolean;
}

interface Lineage {
  relation: "blood" | "pupil" | "none";  // 先代との関係
  ancestorFossilId?: string;              // 継いだ化石
}

interface Bond {
  entityRef: string;            // FossilId or TrackedId or 一時NPCの種ID
  value: number;                // 関与度（深く長いほど大）
  unfinished: boolean;          // 未完の因縁フラグ（4-7 最重視因子）
}

// ---- 化石（恒久史の一件） ----
interface Fossil {
  id: string;
  kind: "character" | "explorer" | "relic";
  origin: {                     // 痕跡保持の素材。再発見時に必ず差し込む
    name: string;
    archetype: string;
    gearTags: string[];         // 例: ["長剣","錆"]
    catchphrase?: string;
    epithet?: string;
  };
  death: {
    manner: DeathManner;        // 死に様（極の決定に寄与）
    finalAct: FinalAct;         // 死の瞬間の一手（4-10B）
    depth: number;
    generationCreated: number;
  };
  exposureAtDeath: number;      // 生前の深蝕（初期変質強度に加算：4-10C）
  bondAtDeath: number;          // プレイヤーの関与度（濃さブースト）
  tonePole: TonePole;           // loss | myth | grudge（finalAct+manner から確定）
  interventions: Intervention[];// 鎮魂/継承/供養の履歴
  lastTouchedGeneration: number;// 変質クロックの起点（干渉でリセット：4-1C）
  laidDepth: number;            // 出やすい場所（≒death.depth、場所性：4-7D）
}

type DeathManner = "noble" | "grievous" | "betrayed" | "peaceful" | "anonymous";
type TonePole = "loss" | "myth" | "grudge";

interface FinalAct {            // 4-10B：死亡時にプレイヤーが選ぶ
  choice: "guard_relic" | "curse_dungeon" | "leave_will" | "accept" ;
  // guard_relic→myth寄り / curse_dungeon→grudge寄り / leave_will→継承の種 / accept→loss寄り
  note?: string;
}

interface Intervention { type: "requiem" | "inherit" | "memorial"; generation: number; }

// ---- 追跡対象（運命の弧） ----
interface TrackedEntity {
  id: string;
  name: string;
  source: "seeded" | "player_legend" | "nemesis";
  arcType: "retire" | "doom" | "fall" | "lore_drift";
  beat: number;                 // 弧の進行度（世代をビートに進む）
  lastObservedGeneration: number;
  originRef?: string;           // player_legend なら元の FossilId
}

// ---- 年代記（4-10A） ----
interface ChronicleEntry {
  generation: number;
  kind: "birth" | "death" | "rediscovery" | "intervention" | "legend" | "rumor";
  text: string;                 // エンジンが生成した一行（後で読み返せる）
  refs: string[];               // 関連 Fossil/Tracked id
}

interface TownState {
  witnessNpcId: string;         // 長命の証人（4-10F）
  safety: number;               // 英雄数＝街の安全度（4-4D・当面フレーバー）
  memorials: string[];          // 慰霊碑など見た目の差分（4-6C）
}
```

> **設計注：** スキーマは snapshot の各確定事項を直接反映している——深蝕（4-10C）／死の一手（4-10B）／系譜（4-10D）／干渉でクロックリセット（4-1C）／痕跡保持の origin（4-2）／場所性 laidDepth（4-7D）。

---

## 3. 鋳造所コンテンツ・スキーマ（content/*.json）

エンジンが読む静的データ。v0 は各カテゴリ**少量**でよい（検証目的）。

```ts
// 断片：スロットを持つ文法テキスト。タグで適合する組み合わせだけ許す
interface Fragment {
  id: string;
  slotType: FragmentSlot;       // この断片がどの穴を埋めるか
  tags: {
    tone?: TonePole;            // loss|myth|grudge
    stage?: VariationStage;     // weathered|twisting|alien
    depthBand?: "shallow" | "mid" | "deep";
    archetype?: string;
  };
  text: string;                 // 例: "#origin.gear# を握った#ghost# が #behavior#"
}

type FragmentSlot =
  | "rediscovery_frame"   // 再発見の地の文（最上位テンプレ）
  | "ghost_noun"          // 亡霊/異物/守護者…の呼称
  | "behavior"            // 徘徊/呟き/襲撃…
  | "recognition"         // プレイヤーへの反応
  | "epithet" | "rumor" | "gear_desc" | "death_line" | "exposure_quirk";

type VariationStage = "weathered" | "twisting" | "alien";

// ストーリーレット：世界状態で発火するイベント断片
interface Storylet {
  id: string;
  prerequisites: Prereq[];      // 深度/世代差/化石の有無/絆 など
  weight: number;               // 4-7 の重みに乗る基礎値
  frameFragmentId: string;      // 本文の文法
  effects: Effect[];            // 絆+ / 因縁解消 / 干渉可能化 など
}

// 予約セットピース（山場用の高品質手作り。4-9C）
interface SetPiece {
  id: string;
  type: "legend_return" | "grudge_hunt" | "inheritance" | "echo_summon";
  prerequisites: Prereq[];
  frame: string;                // 作家が書いた高品質文法。スロットは origin から充填
}
```

**v0 で用意する最小コンテンツ（例数）：**
- `rediscovery_frame` … トーン3極 × ステージ3 = 9 種
- `ghost_noun` / `behavior` / `recognition` … 各極あたり 3〜5
- `death_line`（finalAct 4種に対応）… 4〜8
- `exposure_quirk`（深蝕の奇癖）… 5〜8
- `SetPiece` … `legend_return` と `grudge_hunt` の2型を各1（手作り）
- 街の `rumor` … 6〜10

---

## 4. プロセダルエンジン（中核ロジック）

### 4.1 変質の計算（snapshot 4-1 / 4-2 / 4-10C を一式に）

再発見時（lazy）に呼ぶ。**※係数は全て調整前提の初期値。**

```
入力: fossil, world.generation
gens   = world.generation - fossil.lastTouchedGeneration   // 干渉でリセット済み起点
depthC = min(fossil.death.depth / 50, 1.0)                 // 深度係数 0..1
// 朽ち（時間のみ・浅くても進む）
decay     = clamp(gens * 0.15, 0, 1)
// 歪み（深度×時間 ＋ 生前深蝕の加算：4-10C）
distort   = clamp(depthC * gens * 0.20 + fossil.exposureAtDeath * 0.05, 0, 1)
// ステージ
stage = distort < 0.34 ? "weathered" : distort < 0.67 ? "twisting" : "alien"
// トーン極は死の一手＋死に様で確定済み（fossil.tonePole）
// 関与度ブースト：濃さ・名指し度（描画の強調に使う）
intensity = clamp(distort + fossil.bondAtDeath * 0.05, 0, 1.2)
```

- **朽ち vs 歪み：** 浅層は `distort≈0` のまま `decay` だけ進む＝「ただ朽ちて読める」。深層は `distort` が伸び「別物」へ。snapshot 4-2 の二系統を再現。
- トーン極は生成時に `finalAct + manner` から確定し保存（再発見ごとにブレない）。

### 4.2 死の一手 → トーン極（4-10B）

```
guard_relic  → myth   （守護者・聖遺物寄り）
curse_dungeon→ grudge （怨霊・敵性化寄り）
leave_will   → myth or loss（継承の種を残す。関与が濃ければ myth）
accept       → loss   （静かな喪失）
manner=betrayed/grievous は grudge へ引っ張る補正、noble は myth へ補正
```

### 4.3 深蝕の蓄積（4-10C／web は深蝕リワーク v2・2026-06-19）

```
CLI/demo（旧モデル・据え置き）:
  毎ターン or 階層移動時: character.exposure += depthBand係数
    shallow:0  mid:+0.02  deep:+0.06
  深層滞在が長いほど蓄積。

web（v2＝じっくり攻略を罰しない）:
  受動累積なし（探索・移動・降下では増えない）。蓄積源は3つだけ:
    ① 術使用     character.exposure += spell.cost × 心係数   （castSpell）
    ② 異物装備   character.exposure += equipExposure × ODDITY_DESCENT_MULT(10) × 心係数（降下1階ごと・呪いの代償・滞在ターン非依存）
    ③ 聖遺物携行 character.exposure += RELIC_EXPOSURE_PER_TURN(0.015) × 心係数（帰還の試練・毎手）
  牙（即時HPドレイン）: exposure≥1.5 で毎手 −1（+2.0ごとに+1・上限 −2/手）
  回復ノード（Shrine・一度使用で消える）: 回復の泉=HP回復 / 安息所=深蝕 −0.8
  帰還方法（3経路）: 上り階段直帰 / 帰還の詠唱(homeward・数手チャネル) /
    帰還の扉(エリアボス撃破で出現→くぐると街へ・あの階の盤面を駐機。街の慰霊碑の傍に一度だけ開く帰還の扉から同じ盤面へ復帰＝World.town.returnPortal で永続・リロード耐性・farm根絶)

共通: 閾値超過で奇癖（exposure_quirk 断片を付与）。死亡時 fossil.exposureAtDeath = character.exposure
```

### 4.4 スロット充填と痕跡保証（4-2 必須制約）

```
renderRediscovery(fossil, stage):
  frame = pickByTags(rediscovery_frame, {tone:fossil.tonePole, stage})
  text  = fillSlots(frame, {
            ghost: pickByTags(ghost_noun, {tone, stage}),
            behavior: pickByTags(behavior, {tone, stage}),
            recognition: pickByTags(recognition, {tone}),
            "origin.gear": fossil.origin.gearTags へ言い換え,
            "origin.name": fossil.origin.name,
            "origin.catchphrase": fossil.origin.catchphrase
          })
  ASSERT: text が origin の痕跡（gear or name or catchphrase）を最低1つ含む
          含まなければ別 frame で再試行（破綻防止）
  return text
```

- **痕跡保証は ASSERT で機構化**：差し込み元が必ず本文に出る。出自不明のランダム文は出ない（snapshot 4-2／信頼の構造的担保）。

### 4.5 再会の重み（4-7）

```
weight(entity) = base
  + 3.0 * (bond.unfinished ? 1 : 0)        // 未完の因縁＝最重視
  + 1.0 * bondValue
  + 1.5 * depthProximity(currentDepth, entity.laidDepth)
  + 0.5 * (generation - lastObserved)       // 不在の長さ
クールダウン: 直近観測した相手は一定世代/階層は重み激減
保証: 高 bond/unfinished は一定回数内に必ず番が回る
```

---

## 5. 最小ループ仕様（v0 の一周）

snapshot §5：**潜行 → 深蝕 → 死（最後の一手）→ 化石化 → 世代交代（系譜選択）→ 再発見 → 干渉 → 年代記**。

各ステップの I/O と状態遷移：

| # | ステップ | 入力 | 状態変化 | 表示 |
|---|---------|------|---------|------|
| 1 | キャラ生成 | 系譜選択(4-10D) | `current` 生成、lineage 反映 | 作成画面 |
| 2 | 潜行 | 移動コマンド | `depth↑`、`exposure +=`(4.3) | マップ＋ステータス |
| 3 | 遭遇 | 重み抽選(4.5) | 化石/追跡対象を配置、bond 更新 | 再発見テキスト(4.4) |
| 4 | 干渉(任意) | 鎮魂/継承/供養 | fossil.lastTouched=gen、因縁解消 | 干渉結果＋年代記追記 |
| 5 | 死 | （HP0等）→ 最後の一手(4-10B) | finalAct 確定 | 死亡画面（選択肢4つ） |
| 6 | 化石化 | finalAct+manner | Fossil 生成（tonePole/exposureAtDeath/bond）、`generation++` | 墓碑＋年代記追記 |
| 7 | 世代交代 | → 2へ（系譜選択） | 新 `current` | — |
| 8 | 年代記閲覧(任意) | コマンド | なし（読むだけ） | 歴史一覧(4-10A) |

**画面スケッチ（ASCII・イメージ）：**

```
[潜行]                          深度 12  世代 3  深蝕 ▓▓░░░
##########################
#........@.......#........#     探索者 アリア(2代目)
#...####.........k.......#     HP 18/22  気力 安定
#...#  #....§....#........#
##########################     > 北へ進む  > 調べる  > 引き返す

[再発見：怨念極/別物]
淀んだ水辺に、錆びた長剣を握った亡霊が佇んでいる。
生前の口癖『……まだ、足りない』を絶え間なく呟いている。
お前を認めると、その名を呼んで襲いかかってきた。
  ── かつての探索者 X（深度40で非業の死）
> 戦う  > 鎮魂を試みる(継承可)  > 退く

[死：最後の一手]
アリア(2代目) は深度12 で力尽きた。
最後に、何を為す？
  1) 遺品を抱いて守る        3) 後継へ遺言を遺す
  2) 迷宮を呪う              4) 静かに受け入れる

[年代記]
世代1  生  カイ、迷宮へ降りた
世代1  死  カイ、深度8で斃れる ─ 迷宮を呪った（怨念へ）
世代2  再  カイの亡骸を、アリアが発見した
世代2  干  アリアがカイを鎮魂した（因縁を閉じた）
世代3  ...
```

---

## 6. v0 スコープ（含む / 含まない）

**含む（最小ループに必須）：**
- 永続層スキーマ／セーブ・ロード（JSON）
- 変質計算（4.1）・トーン極（4.2）・深蝕（4.3）・スロット充填と痕跡保証（4.4）
- 再会重み（4.5）の基本形
- 死の一手（4-10B）／系譜選択（4-10D）／年代記（4-10A）／長命の証人NPC（4-10F・最小：年代記の語り部）
- 鋳造所コンテンツ最小セット（§3）と SetPiece 2型

**含まない（v1 以降）：**
- 戦闘の作り込み（v0 は最小の HP 判定でよい）
- 街の経済・回収業（4-10G）・残響召喚（4-10I）・ペーシングディレクター（4-10H）
- 追跡対象の運命の弧フル実装（v0 は seeded 数体＋弧の最小ビート進行のみ）
- モデルD、配布・課金、最適化

---

## 7. 次の一手（実装着手の順）

1. **content/*.json の最小セット**を鋳造所で作る（手書き＋少量LLM）
2. **エンジンのコア**：型定義 → 変質計算 → スロット充填(痕跡ASSERT) → 永続化
3. **最小ループの結線**（§5 の 1〜8）を CLI で一周（PWA 化はその後）
4. **情緒検証**：一周遊んで「刺さるか」。刺されば設計の核は正しい

---

## 8. 戦闘設計の参照（snapshot 4-11）

戦闘は snapshot **4-11「読める盤面 × 深蝕との取引」** に従い段階実装する：
①テレグラフ＋決定論戦闘 → ②ステ4種（体/力/理/心）＋レベル選択成長（職業廃止） → ③深蝕魔法・スキル → ④装備（武器/防具/遺物・異物＝未鑑定）→ ⑤鎮め筋。
死亡時の装備は化石 origin.gearTags に刻む（装備＝痕跡素材）。各段階の詳細仕様は実装PRで確定する。

**①テレグラフ＋決定論戦闘（実装済み・PR #10）：** 敵の手番を「予告（plan）→実行（resolve）」の2段に分割（`dungeon.ts` の `planMonsters`/`resolveMonsters`）。通常攻撃は確定命中・確定ダメージ（miss無し）、攻撃は予告マスに確定するので退けば空振り＝見切り。Web の予告表示は刷新：**移動＝行き先マスの背景ハイライト／攻撃＝自分の @ が赤く明滅**（旧・枠/点は廃止）。

**②ステ4種＋撃破XPでレベル選択成長（実装済み）：** 派生値は `progression.ts`。`Character.stats{body,power,reason,heart}`（初期値2）＋`level`＋`xp`。**最大HP=6+体×3**（体2→12）／**近接ダメージ=力+1**（力2→3）／**心**は毎ターンの passive 深蝕に係数 `max(0.3,1−(心−2)×0.12)` を掛けて低減（イベント由来の深蝕には不適用）／**理**は③の素養として保持。敵撃破でXP（堅さぶん）、必要量 `6+lv×6`、昇級でステ1つを+1（術習得は③で追加）。職業（流儀）はUI撤去・`archetype="wanderer"` 据え置き。セーブ `version=2`＋`migrateWorld` で旧セーブを補完（横断D）。キャラシートは ≡ メニュー。CLI は抽象戦闘ゆえXPを潜行/被弾で代替付与。

**③深蝕魔法・スキル（第1弾・実装済み・Web）：** 燃料＝深蝕（`spells.ts`／`Character.spells: string[]`）。**歪撃**（最寄り可視敵を確定討伐・威力 `理×2+2`・深蝕+0.15）／**静止の眼**（可視敵を2手停止・`Monster.stunned`・深蝕+0.20）／**影渡り**（敵から最遠の可視床へ瞬間移動＝逃走・深蝕+0.12）。**習得**＝レベルアップ選択肢に「術を識る」（ステ+1と二者択一）。**詠唱**＝「術」ボタン→術一覧→自動対象で発動、`endTurn()` に合流（＝1手消費）。手動ターゲットは未実装（自動対象で状態を増やさない方針）。理崩し/反転は次バッチ。CLIはステ成長のみ（`spells` は空で保持）。**セーブ version=3**＝`migrateWorld` は版数に関わらず欠落フィールド（stats/level/xp/spells）を常に補完する（版数判定だけに頼ると v2 セーブで `spells` 未補完→`includes` 例外でフリーズした不具合を修正）。Web には未捕捉例外で入力ロックが残らないよう `error`/`unhandledrejection` のセーフティ網も追加。術には**専用SE＋エリア点滅エフェクト**（`#fx`）。**シートはデバウンス**（表示後300ms以内のクリック無効＝直前のタップが出たてのシートを貫通して誤選択するのを防ぐ）。ランダム環境音（水滴等）は不評につき停止（ROADMAP横断Gで再設計）。

---

## 9. 遭遇イベント／ストーリーレット駆動の参照（snapshot 4-12）

化石／追跡対象との遭遇を、平坦な「再発見テキスト＋固定3動詞」から **ストーリーレット駆動のイベントノード** へ昇格させる（snapshot **4-12**）。中核ループは三段：

1. **状況の抽選** … 化石の{極/変質段階/死の一手/origin} × プレイヤーの{絆・未完・深蝕・系譜・所持品・深度} を prereq に、重み付き（§4.5／4-7）で `Storylet` を選ぶ。
2. **文脈依存の動詞** … 常設：鎮魂／継承／立ち去る。状況で追加：調べる／捜索／依頼／戦う。
3. **effects の還流** … 選択が世界状態を書き換える（化石/追跡対象/依頼/宝・異物/深蝕/絆/年代記/次の伏線）。次のプレイの遭遇が変わる＝モデルC の駆動。

**屋台骨は §3 の既存スキーマ** … `Storylet { prerequisites, weight, frameFragmentId, effects }`／`SetPiece`／`Fragment`／`Effect`。v0 はスキーマのみで未結線だったものを、本ループの中核として正式採用する。実行時LLMゼロ（4-9）：多様性は「ストーリーレット × 蓄積状態」の組み合わせで出し、痕跡保証 ASSERT（§4.4）を通す。**`Effect` の語彙（型）と係数、新動詞の I/O は実装PR（遭-①〜④）で確定する。**

**実装状況（2026-06-13）：** 遭-①（〈調べる〉＋effects還流・PR #13）／遭-②（〈捜索〉＋伏線フラグ→後続 prereq・PR #15）まで結線済み。`Storylet` は `investigate`/`search` の動詞分岐、`Prereq` は `flag`/`notFlag`（化石スコープ）、`Effect` は `plant` を持つ。`World.flags` に伏線を永続。

**イベント拡充の土台（snapshot 4-12 (F)(G)(H)）：** イベントは**コンテキスト別に型を切る**（遭遇 encounter／ダンジョン dungeon／街 town／依頼 quest）。各コンテキストはアンカー（スロット源）と動詞集合が異なるため、無区別の1プールにはしない。「ランダムに近い」は**コンテキスト内の大量プール × アンカー × 蓄積状態**で出す。NPC は**化石 `origin` を一般化した「アクター記述子」**に統合し、生者NPC＝鋳造所断片でその記述子を埋める（化石/生者を問わず同じスロット機構）。実装順＝(H)：①化石遭遇の厚みづけ＋ダンジョン文脈（NPC不要）→ ②アクター記述子 → ③街/依頼/生者。`Storylet` への `context` 付与とアンカー抽象は拡充の実装PRで導入する。

## 10. UI仕様（Swift ミラー基準・2026-06-26）

> **位置づけ：** 配布物は Swift 完全再実装（案B）。web の CSS/HTML は移植されず、Swift（SwiftUI/AVFoundation）が**この §10 をミラー**する。ここが UI の「正」。現行 web 実装（`proto/web/index.html`＋`src/web/main.ts`）が参照実装。**盤面**は**方向A＝発光グリフ**（公開済み・確定）を正典化したもの＝全テーマ不変。
>
> **★横断F 美術ビジョン＝方向①「静謐な写本」（墨と朱）確定（2026-07-02・v0.96.0・PR #282/#283 のモックでユーザー選定）。** 盤面（発光グリフ）と状態色（HP/深蝕/金/バフ/警告・敵tier・術学派）は正典＝不変のまま、**周辺のクロム（HUD/シート/ログ/タブバー/D-pad/タイトル）を「写本・年代記」のメタファーで刷新**＝暖かい墨紙の面に細い罫、角を立て（2-3px）、朱をひとさし（印・見出し罫・進める動詞）、金泥のL字角飾り。ゲージは発光を捨てた静かな墨線。H&S/ローグライク先行UI（Wizardry・不思議のダンジョン・SPD・Hoplite）の「良い面」を表示層で取り込む（下記 10.2b・10.5・10.10）。装飾はすべて gradient/border/shadow のみ＝SwiftUI modifier で再現可能・画像アセットゼロ。

### 10.1 画面・オーバーレイ一覧
- **タイトル**（`titleScreen`）：起動で必ず一枚挟む。続きから／新しい物語／設定。途中潜行は `resumeDive` 経由。**音声ゲート**＝ブラウザ autoplay 制限でコールド起動時は音が出せないため、音声未解禁かつ BGM 有効時のみ「画面に触れて、はじまり」を一枚挟み（`titleGate`）、その一手で AudioContext を起こして④追憶（`setBgm("title")`）を立ち上げてからメニューを出す。2回目以降（解禁済み）はゲート無しで即メニュー＋BGM。Swift では autoplay 制限が無いので起動直後から再生でよい（このゲートは web 固有）。
- **キャラクター作成**（`characterCreation`）：新世界/世代交代で。名・初期ステ。開始時に強制説明イベント（`maybeIntro`・初回のみ）。
- **余白の三注記＝初回体験のオンボーディング**（`showGuideOnce(flag,text)`・v0.153.0・PR4）：モーダルを増やさず、状況が起きた時に一度だけ**ログ cue** で最小語彙を教える（Apple のゲーム向けオンボーディング指針＝コアループを一段ずつ・必要時に文脈補助）。**入力・手番・RNG・盤面を一切消費しない**（`log` と `world.flags` のみ）。`guide_active`（`maybeIntro` 末で新規ワールドのみ立つ）が無ければ何も出さない＝既存セーブ/veteran には出ない。4トリガー＝A `guide_town_seen`（初回の街＝記号 @ と操作）／B `guide_intent_seen`（FOV内に初の攻撃予告＝退けば見切り・踏み込めば攻撃）／C-1 `guide_dodge_seen`（初の見切り成功＝反撃の好機）／C-2 `guide_kill_seen`（初の非ボス撃破＝地図で > を探す）。各注記は個別 flag で一度きり（リロード/次世代で再表示せず・ワールドリセットで再表示）。Swift も同じ4トリガー＋一度きり flag をミラー。
- **街**（`townLoop`・固定マップ歩行）＋**屋内**（`buildInterior`・店ごと固定レイアウト＋固定NPC）。
- **迷宮**（dive・`draw()` 毎手）＋**地図/照準モード**（読めるサイズで表示＝収まらなければ @ 中心のカメラ窓をドラッグでパン・v0.109.0／タップ→最寄り到達床へマーカー→微調整→確定 autoTravel）。
- **遭遇系オーバーレイ**：化石（`fossilScene`＝調べる/捜索/干渉/山場）／宝箱（`chestScene`）／ボス決着（`handleBossResolve`＝討つ/鎮める/名を呼ぶ）／レベルアップ／昇格（`rankUpScene`）。
- **シート（≡/ステータスから）**：設定（`settingsSheet`）／あそびかた（`helpSheet` 2頁＝流れ・凡例）／ステータス本体（`charScreen`）→ 記憶（`memoriesSheet`）／装備・持ち物（`gearSheet`）／術（構え `manageLoadout`・図鑑 `spellCodex`）／進行中（依頼・因縁・印 `eventsScreen`）／人物と年代記（`chronicleScene`）／敵図鑑（`bestiaryScreen`）。
- **共通UI**：選択肢シート `sheet({text, sections?, meta, options})`（全対話の基本単位）。**三層構造（横断F ①・v0.96.0）＝①ヘッダ帯（`#sheetHead`＝題〔朱の左罫〕＋副題＋✕。`meta` を最初の `" ── "` で題／副題に分割）／②本文 `#sheetText`（自由文）＋任意の構造化リスト `#sheetList`（kv 行・セクション見出し）／③役割つきボタン列 `#sheetButtons`。** Swift も「ナビゲーション題（`.topBarTrailing` dismiss）＋本文/セクション＋ボタン列」を基本コンポーネントにする。
  - **詰め版（`sheet({compact:true})`・横断F ②・v0.171.0／満載状態への対応は v0.172.0）：** 情報量が多く一画面に収まらない画面だけの変種（CSS `#sheet.compact`）。**基準＝375×812（実機相当の最小）で一画面に収まること。★「最も節と選択肢が増える状態」で満たすこと**＝ステータスなら相棒を雇用中かつ記憶ありの世界（`tools/e2e-ui-prefs.ts` が〈標準／満載〉×〈375×812／480×900〉の4通りで実測固定。**最短ケースだけで測って「収まった」ことにしない**）。内容＝①kv 行と選択肢の余白を詰める ②**短い選択肢を2列**に並べる ③補助の淡色行（`kvtext.dim`）は**出さない**（全文は詳細画面で読める）。**`min-height 48px`（タッチ最小）は不変。** 全幅になるのは **`cancel`／設定見出し／`wide` を付けた選択肢**の3種。**物語の選択肢（長文）には掛けない**＝現在の採用は**ステータス（`charScreen`）のみ**。`chooseGrid`（カード一覧）は必ず詰め版を外す。ステータス側は行そのものも集約する（HP/攻撃→能力行／荷物＝枠数と中身を自分の節の1行／**相棒＝名＋絆の1行**〔等級・偉業は「相棒を見る」で読む〕／**記憶は行も節も作らない**〔件数は「記憶を見る（N）」ボタンが出す＝同じ数字を二度出さない〕）＝**節の見出しは「装備」「術」の2つだけ**＋**装備の値は銘・+N までの短名（`itemShort`）**＝性能説明（攻＋5・薙ぎ払い…）は詳細（`gearSheet`）で読む（性能つき `itemLabel` を要約に出すと装備行が数行に伸びる＝375px 実測 +86px。未鑑定の伏せ方は `itemLabel` と同じ）。**Swift ＝ 行 inset を詰めた Form ＋ 2 列 LazyVGrid のボタン列。**
    - **`wide`（選択肢）＝2列組みで1つだけ全幅にする。** 長いラベルは半幅に収まらず折り返して**行の高さを押し上げる**（2列 grid は行内で高さが揃うため、隣の短いラベルまで巻き込む）。375px 実測で「進行中（依頼・因縁・印）」が 66px → `wide` で 48px。通常シート（1列）では no-op。
    - **`cols2`（節）＝その節の kv 行を2列に並べる（詰め版のみ有効）。** 同型の枠が並ぶ節にだけ使う（現＝装備の武器/防具/遺物/鞄）。**本文の数値行には使わない**（値の位置が左右にぶれて視線が散るため）。2列の先頭行は左右とも上罫を出さない（`.first` は先頭1つにしか付かないので左右非対称になる）。**Swift ＝ `LazyVGrid(columns: 2)` の Section。**
  - **構造化リスト（`sheet({sections})`・横断F ①）：** ラベル/値の整列表（Wizardry 流）。`SheetSection{header?, rows}`／kv 行 `{label,value,note?,cls?}`（ラベル淡・値強＋右寄せ `tabular-nums`）／自由文行 `{text,dim?}`。セクション見出しは朱の左罫。**Swift ＝ `Section(header:)` ＋ `LabeledContent`（kv）／`Text`（自由文）に 1:1**＝画面を書き直さず移植できる。採用画面＝ステータス（`charScreen`）・バフ説明（`buffSheet`）・系譜の間の当主詳細（`lineageHallScene`・v0.105.2）・**（v0.106.0 で横展開＝文字羅列FB対応）進行中の事ども（`eventsScreen`）・等級/英雄譜（`heroRoll`）・年代記（`chronicleScene`）・慰霊碑（`memorialScene`）・奉献の像（`monumentScene`）・自宅の物入れ（`homeView`）・系譜をたどる（`lineageScene`）・記憶（`memoriesSheet`）・敵図鑑の詳細（`bestiaryScreen` 詳細）**。他画面も順次オプトイン可。
  - **カード一覧→詳細の二層（`chooseGrid` cols:1）：** 多数の項目は「カード一覧（名＋色分けglyph＋1行サブ）→タップで詳細（sections）」の二層で見せる。採用画面＝敵図鑑（`bestiaryScreen`）・**系譜の間＝家系図（`lineageHallScene`・v0.105.2）**＝歴代当主カード（★=退いた伝説〔金〕／†=斃れた〔極の色：神話=金泥・喪失=青緑・怨念=赤〕・新しい代が上）→当主詳細（最期／いま〔変質〕／遺品／言葉）。**（v0.106.0 で横展開）依頼板（`questBoard`＝ギルド/酒場/謁見）＝受取可(✓)／受注可／受注中(◦)を色分けカードで一覧→タップで受取/受注、受注中は条件・進捗の詳細**／**術の構え（`manageLoadout`＝学派チップ＋構え印カード・図鑑 `spellCodex` と同じ見た目）**も採用。**Swift ＝ List（カード）＋ NavigationLink 詳細に 1:1。**
  - **ボタン役割：** `primary`（朱罫＋微光＝先へ進む動詞）／通常（塗りなし1px罫）／`cancel`（罫なし中央＝閉じる・立ち去る）／`danger`（warn 罫＝取り返しのつかない操作）。`gap` で動詞グループ間に間隔。役割は明示指定 or 自動判定（末尾の「閉じる/戻る」＝cancel／「やり直す」を含む＝danger）。min-height 48px（タッチ最小）。**Swift ＝ `ButtonRole`（.cancel/.destructive）＋ buttonStyle。**
  - **上部固定の「✕ 閉じる」（v0.76.0→v0.96.0 でヘッダ帯へ統合）：** メニュー系シート（ステータス/設定/図鑑/装備・荷物/進行中/記憶 等）で、ヘッダ帯右端に sticky の専用「✕ 閉じる」を出す。**出す条件＝末尾の選択肢（or `chooseGrid` のキャンセル）が厳密に「閉じる」「戻る」かつ内容がはみ出ているときだけ。** 物語シーン（内容語）／強制選択（討つ/鎮める）／action 中断（「やめる」）には出さない。動作＝末尾の閉じる選択肢と同一。**Swift ＝ sheet のツールバー dismiss（`.topBarTrailing`）にミラー。**

### 10.1b 意味論的スクリーンモデル（Swift ミラー用・画面モデル仕様・RFC UI Swift-ready v3 由来）
オーバーレイ画面（シート／カード一覧／設定）は **「データ（ID付きの項目配列）」として宣言し、レンダラ（web は DOM／Swift は SwiftUI）が描く。web・Swift は同じモデル型をミラーする。** 現 web の `chooseGrid`（生HTML文字列）・`settingsSheet`（表示ラベルの `includes` 分岐）を将来この意味論モデルへ置換する（着手は別承認＝U1/U2）。以下は言語非依存の型仕様（TS 表記）。

```ts
type Screen = { id: string; title: string; subtitle?: string; sections: Section[] };
type Section = { id: string; header?: string; rows: Row[] };
// 現 SheetRow（main.ts）の kv 行と自由文行を info / text に忠実分離。双方に意味色 tone?。
type Row =
  | { kind: "info"; id: string; label: string; value?: string; note?: string; tone?: SemTone }  // kv 行
  | { kind: "text"; id: string; text: string; dim?: boolean; tone?: SemTone }                    // 自由文行（label なし）
  | { kind: "action"; id: string; label: string; role?: Role; icon?: IconId; badge?: Badge }     // 押すと action(id) 発火
  | { kind: "toggle"; id: string; label: string; on: boolean }                                   // オン/オフ
  | { kind: "picker"; id: string; label: string; options: {id:string;label:string}[]; selected: string } // 循環/選択
  | ({ kind: "input"; id: string; label: string; required?: boolean; placeholder?: string; value?: string } & InputKind) // 自由入力
  | { kind: "card"; id: string; title: string; sub?: string; glyph?: Glyph; badge?: Badge; role?: Role };  // 一覧カード→詳細
type InputKind =
  | { inputType: "text";   multiline?: boolean }                        // 名前・最期の言葉・セーブ貼付（現 web は単行／複数行は Swift 改善案）
  | { inputType: "number"; min?: number; max?: number; step?: number }; // テスト用レベル/深度（multiline 不可）
type Role  = "primary" | "cancel" | "danger" | "normal";  // 10.1「ボタン役割」と一致
type Badge = { text: string; tone: SemTone };  // ✓受取可・◦受注中 等の状態章
type Glyph = { char: string; tone: SemTone };  // グリフ 1字＋意味トーン（CSS クラス名でなく意味キー）
// SemTone / IconId は 10.2e の正典一覧から生成する有限 ID 集合（表に無い値は 10.12 (1a) で拒否）。
// 実体（2026-07-27 現在・出所＝10.2e。追加時は 10.2e を先に更新する）：
type SemTone =
  | "hp" | "exp" | "gold" | "buff" | "warn"                                  // 状態（10.2）
  | "strong" | "dim" | "meta" | "faint" | "acc"                              // 文字強調（10.2）
  | "player" | "player-danger" | "player-heavy"                              // グリフ役割（10.3）
  | "companion" | "companion-danger" | "companion-erratic"
  | "delver" | "downed" | "summon" | "stairs-down" | "stairs-up" | "wall" | "floor"
  | "mon-t1" | "mon-t2" | "mon-t3" | "mon-t4" | "mon-t5" | "elite" | "boss"  // 敵ティア（10.2）
  | "fossil" | "fossil-quiet" | "chest" | "chest-open" | "spring" | "rest" | "door"  // 物・ノード（10.3）
  | "atk" | "ctl" | "mov" | "sup" | "lore" | "sum"                           // 術学派（10.2）
  | "loss" | "myth" | "grudge";                                              // 残響の極（4-11A）
type IconId =
  | "spell" | "bag" | "stat" | "map" | "hub" | "cog"                         // タブ/ハブ（10.10③）
  | "help" | "save-export" | "save-import" | "reset";                        // 設定行
```

- **ルーティングは `id`（安定キー）**＝表示ラベルはローカライズ／A11y 自由。設定の `includes` 分岐は `row.id`（`"bgm-volume"` 等）に置換。
- **`SemTone` は意味トーンの完全集合＝画面モデルが参照する「前景の意味トークン」の単一集合。列挙の出所は 10.2e の正典一覧ただ一つ**（状態／文字強調／グリフ役割／敵ティア／物・ノード／術学派／残響の極）。**背景・面（`bg-*`）などクロムのトークンは含まない。** 型に曖昧な別名を混ぜず正典 token 名に揃える。**色の hex は 10.2/10.3 が持ち、10.2e・本節は ID だけを扱う**（二重管理をしない）。web は `tone`→`.c-exp`/`.g-mon-t3` 等のクラス、Swift は `tone`→`Color` に解決。生 CSS クラス名はモデルに持たせない。`IconId` も同様に 10.2e の有限一覧から生成し、**表に無い値は 10.12 (1a) で拒否**。
- **`kind:"input"` は `text`（`multiline` 可）と `number`（`min/max/step`・`multiline` 不可）の判別 union**＝矛盾状態（number+multiline 等）を構造検査で拒否できる。実使用は5経路のみ＝①名前 ②最期の言葉（任意）③セーブ読込の貼付（現 web は単行）④テスト用レベル（number）⑤テスト用深度（number）。Swift ＝ `TextField`／`TextEditor`／`.keyboardType(.numberPad)`。
- **現 web → モデルの対応（移植マッピング）：**

  | 現 web | 目標モデル | Swift |
  |---|---|---|
  | `SheetRow` kv 行 `{label,value,note?,cls?}` | `Row.info{tone?}` | `LabeledContent` |
  | `SheetRow` 自由文行 `{text,dim?,cls?}` | `Row.text{dim?,tone?}` | `Text` |
  | `sheet` のボタン列（role 付） | `Row.action{role}` | `Button(role:)` |
  | `chooseGrid(cells:{html})`（生HTML） | `Row.card{glyph,badge,role}` | `List`＋`NavigationLink` |
  | `sheet({input})`（5経路） | `Row.input`（text/number 判別 union） | `TextField`（number=`.numberPad`） |
  | `settingsSheet` toggle | `Row.toggle{id,on}` | `Toggle` in `Form` |
  | `settingsSheet` 循環（小中大/位置） | `Row.picker{id,options,selected}` | `Picker` |
  | `settingsSheet` action（書出/読込/やり直す） | `Row.action{id,role}` | `Button(role:.destructive)` |

### 10.2 デザイントークン（配色・正典＝方向①「静謐な写本」v0.96.0）
背景・面（① 墨紙）：`bg-app #0e0c09`／`bg-panel #14110c`／`bg-void #07090c`（未踏暗部＝盤面・不変）／`bg-wall #11151c`（盤面・不変）／`bg-sheet #17130e`／`bg-input #201a12`／`bg-btn #1d1812`／`bg-btn-active #2a2318`。罫線：`#372f23`/`#4a3f2e`。
アクセント（①）：**朱 `--acc #c2452f`（活性 `--acc-2 #d9573c`）／金泥 `--gold-leaf #c9a75a`**。
文字（①）：本文 `#d8d0c0`／強 `#efe6d3`／淡 `#a1957f`／メタ `#857a66`／極淡 `#6b6250`／ログ(セリフ) `#d8cfba`。
**ステータス色（正典＝不変）**：HP `#e06c5a`／深蝕(XP) `#9d8fd8`／金貨 `#d9b34a`／バフ `#8fd0c0`／警告 `#d98c7a`。
**敵ティア色（記号=種別・色=tier・正典＝不変）**：t1 `#c4ccd4`／t2 `#e0c46a`／t3 `#e58a45`／t4 `#e0564a`／t5 `#c071ff`(脈動)／エリート `#ffcf4a`(脈動)／エリアボス `#ff5cf0`(脈動)。
**術学派色（正典＝不変）**：攻 `#e0756a`／制 `#6fa8d8`／移 `#6fc7c0`／援 `#7fcf97`／識 `#c4abe6`／召 `#e0c46a`。
※盤面の各グリフは発光（text-shadow 二段＋一部 pulse/flash アニメ）。Swift では glow を `shadow`/blur で近似。**盤面（`bg-void`/`bg-wall`/`.g-*`）と上記「正典＝不変」ブロックは全テーマで共通。** 旧・寒色トークン（`#0c0f14` 系・2026-06-26〜v0.95.0）は方向①採用で置換。

### 10.2b 様式（方向①「静謐な写本」・v0.96.0）
角・罫：角丸トークン `--r-btn/--r-card 3px`・`--r-chip 2px`（角を立てる）。シート上辺＝`3px double` の子持罫＋**金泥のL字角飾り**（四隅、`rgba(201,167,90,.45)`・Swift は小 Path overlay）。
セクション/見出し：**朱の左罫**（`border-left:3px solid --acc`）＋セリフ。**見出しは `font-weight:700`・色は本文色 `--tx-2`**（v0.171.0＝10.2c「見出しは700」に実装を合わせた。以前は淡色 `--tx-dim`＋字間だけで示していた）。ログ・シート・タイトルはセリフ主体（`"Hiragino Mincho ProN","Yu Mincho","Noto Serif CJK JP",serif`）、メタ/ラベルはサンセリフ可。
ゲージ（HUD）：発光/グラデを捨てた**静かな墨線**（高さ `--gauge-h 5px`・角 `--gauge-r 0`・薄い墨地 `#0b0906`）。**深蝕ゲージに「牙の閾 1.5」の朱目盛**（50% 位置に朱 1px＝HPドレインが始まる前に読める）。fill は正典色（HP `--c-hp`／深蝕 `--c-exp`）。
バフ：**ピルチップ**（`⟡名N`・朱ではなくバフ色の細罫）。**タップで説明ポップ**（名前／残り手数／1行説明の kv・SPD 流／`buffSheet`）。
ボタン役割（10.1 参照）：primary＝朱罫＋微光／通常＝塗りなし1px罫／cancel＝罫なし中央／danger＝warn 罫。min-height 48px。
拾得物のシジル（Wizardry/シレン流の1字圧縮）：装備中＝★（金泥）／未鑑定＝？（淡）／発動効果（proc）＝〔薙/止/裂/萎/受/棘/清/威/怯〕（朱）。名前に前置/後置。
タイトル：墨黒地・最小限の光の題字（`#efe6d3`）＋**朱の落款「蝕」**。**落款の下＝世界の来歴（`#titleLore`・v0.171.0）**＝金泥の細罫（66×1px・`rgba(201,167,90,.4)`）＋淡色 `--tx-faint` の三行（`この深みに 眠る者 {化石数}人`／`最も深く 眠るのは 深度 {最深の化石}`／`捧げられた印 {n}／5`。後二行は該当が無ければ出さない）。**新しいセーブ項目は足さない＝既存 World から導出**（化石が1件も無ければ丸ごと出さないが、新規世界にも種化石が居るので通常は初回から出る）。**「還った」でなく「眠る者」**＝副題の「まだ誰も、ここへは潜っていない」（＝プレイヤーの系譜の話）と食い違わないため。残り火（embers）は①では出さない（DOM は残し CSS で隠す＝別テーマ復帰用）。primary メニュー＝朱の塗り。theme-color＝`#14110c`（`--bg-panel`＝タブバー/ホームインジケータ帯と連続）。
※すべて gradient/border/shadow/text-shadow のみ＝**SwiftUI modifier（stroke/cornerRadius/shadow/tracking/小 Path overlay）で表現可能・画像アセットゼロ**。

### 10.2e 前景意味トークン ID の正典一覧（`SemTone` の生成元）
**画面モデル（10.1b）が参照できる意味トークンの有限な正典。`SemTone` はこの表の ID 集合そのもの**（＝ここから機械生成する）。**背景・面（`bg-app`/`bg-panel`/`bg-sheet`/`bg-input`/`bg-btn`/`bg-void`/`bg-wall`）・罫線などクロムのトークンは含まない**（画面モデルは前景の意味だけを宣言する）。**色の実値（hex）はここに書かず 10.2／10.3 を参照する**（二重管理をしない）。web は ID→CSS クラス、Swift は ID→`Color` に解決する。

| 群 | トークン ID | 色の出所 | web クラス（解決先の例） |
|---|---|---|---|
| 状態 | `hp` / `exp` / `gold` / `buff` / `warn` | 10.2「ステータス色」 | `--c-hp`／`--c-exp`／`--c-gold`／`--c-buff`／`--c-warn` |
| 文字強調 | `strong` / `dim` / `meta` / `faint` / `acc` | 10.2「文字」「アクセント」 | `--tx-strong`／`--tx-dim`／`--tx-meta`／`--tx-faint`／`--acc` |
| グリフ役割 | `player` / `player-danger` / `player-heavy` / `companion` / `companion-danger` / `companion-erratic` / `delver` / `downed` / `summon` / `stairs-down` / `stairs-up` / `wall` / `floor` | 10.3 | `.g-player`／`.g-player-danger`／`.g-player-heavy`／`.g-companion`／`.g-companion-danger`／`.g-companion-erratic`／`.g-delver`／`.g-downed`／`.g-summon`／`.g-down`／`.g-up`／`.g-wall`／`.g-floor` |
| 敵ティア | `mon-t1` / `mon-t2` / `mon-t3` / `mon-t4` / `mon-t5` / `elite` / `boss` | 10.2「敵ティア色」 | `.g-mon-t1`…`.g-mon-t5`／`.g-elite`／`.g-boss` |
| 物・ノード | `fossil` / `fossil-quiet` / `chest` / `chest-open` / `spring` / `rest` / `door` | 10.3 | `.g-fossil`／`.g-fossil-quiet`／`.g-chest`／`.g-chest-open`／`.g-spring`／`.g-rest`／`.g-door` |
| 術学派 | `atk` / `ctl` / `mov` / `sup` / `lore` / `sum` | 10.2「術学派色」 | `.c-atk`／`.c-ctl`／`.c-mov`／`.c-sup`／`.c-lore`／`.c-sum` |
| 残響の極 | `loss` / `myth` / `grudge` | 4-11A（残響オーラ） | `.cell.echo-loss`／`.echo-myth`／`.echo-grudge` |

**拡張の規律：** 新しい意味トーンが要るときは**まず本表に ID を足す**（web/Swift の実装より先）。**表に無い ID はモデル検査（10.12 (1a)）で拒否する**。

**`IconId` の正典一覧（10.10③ の SF Symbols 対応表と対）：** 現在の有限集合＝**`spell`／`bag`／`stat`／`map`／`hub`／`cog`**（web の線画 SVG `ICONS` のキー）＋設定行で使う **`help`／`save-export`／`save-import`／`reset`**。**登録表に無い値は拒否**（`SemTone` と同じ規律＝追加時は本項と 10.10③ を同時に更新する）。

### 10.2c タイポグラフィ基準（字体・サイズ・ウェイト・行間）
三系統の字体で「声」を分ける（design-spec §3 由来・現行実装の実値）。

| 役 | スタック（web） | 用途 | Swift |
|---|---|---|---|
| serif（明朝） | `"Hiragino Mincho ProN","Yu Mincho","Noto Serif CJK JP",serif` | **物語・ログ・シート本文・タイトル**（静かな語り） | ヒラギノ明朝 / New York |
| sans | `"Hiragino Sans", system-ui, sans-serif` | ステータス・メタ・ラベル | SF Pro / system |
| mono | `"Menlo","Consolas",monospace` | 盤面グリフ（等幅・字形の安定） | SF Mono / Menlo |

サイズ（基準・px）：盤面HUD 12／シート本文 14.5／ログ 15（設定で 13/15/17＝小中大＝`logSize`）／ボタン 14.5／メタ 11／**版数 10**（HUD 右上 `#stVer`・タイトル `#title .ver`）／**シート副題 10.5**（`#sheetHeadSub`）。ウェイト：グリフと見出しは 700・本文は標準。行間：ログ 1.8・シート 1.95。**Swift ＝ サイズは Dynamic Type スケールに対応づけ（10.11）。**

### 10.2d アニメーション（keyframes の意味論・Reduce Motion 分類）
「常時うるさく光らせない・静と動のコントラストで情報を立てる」。各アニメの**意味**を固定する（見た目でなく役割の仕様）。**周期は現行実装（`web/index.html` の `@keyframes`／`animation`）の実値。**

**★本表は抜粋ではなく網羅的な正典（`@keyframes` 全 29 件）＝実装を正典にしない**（U1c の教訓＝宣言を正典に置き、実装との差は機械検査で落とす）。**`@keyframes` を足す／消す／分類を変えるときは本表を先に更新する。**

`tools/a11y-check.ts`（**`npm run check` 同梱**）は、**単位の異なる 2 つの 1:1 突合を独立に**行う（混ぜない）：
1. **keyframe 集合**＝`web/index.html` の `@keyframes` **29 件** ↔ 上の意味論表の ID **29 件**（両方向・件数もアサート）。
2. **個別セレクタ集合**＝`animation` 宣言のセレクタリストを**カンマで分解**し、**`@keyframes` を参照するものだけ**を採った **48 件** ↔ 下の RM 分類表の **48 件**（両方向・件数もアサート）。**`animation: none` のみで keyframe を参照しないセレクタ（`#light.town`）は対象外。1 セレクタが複数 keyframe を使っても 1 件**（`#floats .fl-crit` は `floatup`＋`critpop` で 1 件）。

片側にしか無い ID／セレクタ、または件数の不一致があれば **fail**（＝表に無いアニメは追加できず、表の行を消しても両側から同時に消える事故を件数で捕まえる）。

| keyframe | 周期（実値） | 意味・対象 |
|---|---|---|
| `pulse` | 1.05–2.8s（対象ごと） | 重要物の「呼吸」＝化石・泉・安息所・扉・召喚・敵 t5（2s）・エリート（1.4s）・エリアボス（1.05s）・erratic 相棒（1.1s）等 |
| `abyssair` | 6s | 深淵帯の菫ヴィネット脈動（10.3b） |
| `torchflick` | 4.2s | 松明のゆらぎ（10.3b） |
| `echoaura` | 3.4s | 最期の残響のトーン色オーラ（4-11A） |
| `hzfire` / `hzvenom` / `hzmiasma` / `hzfrost` | 1.3s / 2.2s / 2.6s / 2.4s | 地形ハザード（業火床・毒沼・蝕の霧・凍霧） |
| `danger` | .55s（ボス大技の被予告は .4s） | 被攻撃予告の自分/相棒が赤く脈打つ |
| `monatk` | .5s | 敵の攻撃予告（ティア色のまま強く明滅＝「来る」） |
| `bossheavy` | .42s | ボスの渾身の一撃（溜め大技）の予告 |
| `tele` | .55s | 討たれるマスの赤枠（`.cell.tele-atk::after`） |
| `teleboss` / `teleshape` / `telecharge` / `telereach` | .5s / .5s / .45s / .5s | 形つき確定範囲（ボス）／形つき敵（arc・slam・beam）／突進ライン／長柄の突き線（4-11A） |
| `throwaim` | .7s | 投擲の照準マス（到達可否の判断材料） |
| `hzcrack` | .5s | 崩れ床が軋む＝**次に落ちる**警告（他ハザードと違い状態遷移の予告） |
| `lungeGlow` | 1.1s | 踏み込みの**構え中**というモード表示（`#lungeBtn.stance`） |
| `floatup` | .55–.8s | FloatFx の浮上フェード（与ダメ/被ダメ/回復/見切り/撃破） |
| `critpop` | .28s | 会心数字の字送り＋輝度 |
| `shakecrit` | .14s | 会心時の盤面マイクロシェイク（±2px） |
| `fxready` / `fxslash` / `fxpressL` / `fxpressR` | .45s / .3s / .26s / .26s | 位置取り演出（見切り波紋・会心斬光・挟撃の楔・10.3） |
| `fxflash` | .4–.55s | 術の全域点滅（warp 菫／still 青／blink 青菫） |
| `peekin` | .16s | 「調べる」ポップの出現 |
| `bannerfade` | 1.5s | フロア進入バナー（10.3b） |

**★Reduce Motion 分類は keyframe ではなく「適用セレクタ」に与える。** 同じ keyframe を共有していても**用途が違えば分類は異なる**（`pulse` が典型＝場所ノードの装飾と、化石の未鎮め表示の両方に使われている）。分類の判定規則は次の一文：

> **既定モードで区別できていた組が、アニメ停止によって区別できなくなるなら B。**（＝**アニメの有無が識別に寄与しているか**。単に「重要な物」かどうかではない）

- **A＝装飾**：情報を担わない雰囲気、またはグリフ字形が一意で停止しても識別が落ちないもの。**停止**。
- **B＝状態・予告**：情報を担う。**動きは止めるが、静的な代替表現（枠・塗り・発光の固定）を必ず用意する**＝「来る」「これは何か」が読めなくなってはならない。**予告が読めない＝難易度低下ではなく理不尽化**（守るゲーム原則「予告・地形・位置取りで戦う」）。
- **C＝単発フィードバック**：短命の結果通知。**移動・拡縮・回転・振動は停止**（前庭刺激）。**表示自体は残す**。
- **免除**：**不透明度だけを動かす keyframe**（`bannerfade`／`fxflash`）は前庭刺激が無く、消すと情報表示そのものが消えるため**そのまま残す**。

**★B の静的代替を選ぶ一般則（チャネルを重ねない）。** 静的代替は、**既に他の恒常表示が使っているチャネルを重ねて使わない**。発光（`text-shadow`／`filter`）が別の常時表示と競合する場合は、**形（下線・輪郭）など別のチャネル**で代替する。**レイアウトを動かさない手段を選ぶ**（`text-decoration`／`outline` は可、`border`／`padding` は不可）。**現行の実例**＝`.g-mon-t5`／`.g-elite`／`.g-boss` は Reduce Motion 時に静的な強発光で固定されるため、攻撃予告の `.g-mon-atk` が同じ発光チャネルでは区別できない。そこで `.g-mon-atk` は発光に加えて **`text-decoration: underline`** を併用し、**同じ敵の「通常時」と「攻撃予告中」が静的に区別できる**ようにする（`.cell.tele-atk` は被弾先を示すが攻撃元は示さないため、この区別は代替できない）。**Swift でも同じ原則＝チャネルの競合を避ける**（下線は `.underline()` 等でミラー）。

**★数える単位は「個別セレクタ」＝セレクタリストは分解して数える。CSS のルール数・`animation` 宣言数とは一致しない**（例＝`.cell.echo-loss::after, .cell.echo-myth::after, .cell.echo-grudge::after` は 1 ルールだが **3 件**）。**総数 48 ＝ A 17／B 18／C 9／免除 4。** 現行実装の実測との対応＝`@keyframes` 29 定義／`animation` 宣言 47（うち 1 件は `#light.town { animation: none }` で keyframe を参照しない＝**対象外**）／**keyframe を使う個別セレクタ 48**（宣言 46 に対し echo の 1 宣言が 3 セレクタを持つため +2）。

| RM | セレクタ（＝分類の単位） | 根拠 |
|---|---|---|
| **A** | `.g-downed`／`.g-summon`／`.g-delver`／`.g-spring`／`.g-rest`／`.g-door`／`.g-aurel`／`.g-laila` | 字形が一意（`&`・`ψ/‡/Ψ`・`泉`・`安`・`扉`・`痕`・`境`）または色が静的に一意（`.g-delver` の緑）。停止しても識別は落ちない |
| **A** | `#mapWrap.band-abyss::after`／`#light`／`.cell.echo-loss::after`／`.cell.echo-myth::after`／`.cell.echo-grudge::after`／`.cell.hz-fire`／`.cell.hz-venom`／`.cell.hz-miasma`／`.cell.hz-frost` | 雰囲気。ハザードの**所在は静的な背景色**が担う |
| **B** | `.g-fossil` | `†` を `.g-fossil-quiet`（静的）と共有＝**アニメの有無が「まだ鎮めていない」の識別そのもの**（`quiet` の命名が示すとおり） |
| **B** | `.g-companion-erratic` | `@` を player／companion と共有。奇癖＝「何かおかしい」の合図が脈動 |
| **B** | `.g-mon-t5`／`.g-elite`／`.g-boss` | 同種の格上は**記号が同一**で、既定では脈動も差になっている |
| **B** | `.g-player-danger`／`.g-companion-danger`／`.g-player-heavy`／`.g-mon-atk`／`.g-boss-heavy` | 被攻撃・敵の攻撃・渾身の一撃の予告 |
| **B** | `.cell.tele-atk::after`／`.cell.tele-boss::before`／`.cell.tele-shape::before`／`.cell.tele-charge::before`／`.cell.tele-reach::before` | 確定範囲・突進ライン・突き線の予告 |
| **B** | `.cell.throw-aim::after`／`.cell.hz-crumble.hz-cracked`／`#lungeBtn.stance` | 投擲の照準／次に落ちる床／踏み込みの構え中 |
| **C** | `#peek`／`#floats .fl`／`#floats .fl-kill`／`#floats .fl-crit`／`.tfx-ready`／`.tfx-slash`／`.tfx-press::before`／`.tfx-press::after`／`.shake-crit` | 単発。**`.shake-crit` は前庭刺激が最も強く完全停止** |
| **免除** | `#floorBanner.show`／`#fx.warp`／`#fx.still`／`#fx.blink` | 不透明度のみ（`bannerfade`／`fxflash`）＝情報表示そのもの |

**★非 keyframe motion（`transition`）の正典＝現在 1 件。** 画面に動きを生む経路は `@keyframes` だけではない。**`transition` も Reduce Motion の対象**であり、本表がその閉集合。**新しい `transition` を書くときは、まず本表に足す**（表に無い `transition` セレクタは `tools/a11y-check.ts` が fail させる。`transition-property` 等の個別プロパティ・1 ルール内の二重宣言・値の `var()` は未対応構文として拒否）。

| セレクタ | 通常 | Reduce Motion | 静的代替 |
|---|---|---|---|
| `#stBars .gauge .fill` | `transition: width .18s ease`（HP／深蝕ゲージの伸縮） | **`transition: none`** | **不要**＝最終的な幅は静的に残り、情報は失われない（動きだけを止める） |

**★アニメでないもの（誤解防止）：** **踏み込み先/敵の移動予告 `tele-move` は静的な琥珀背景**（`background: rgba(224,140,72,.34)`＋inset shadow）＝keyframe を持たない。**盤面の床の濃淡・壁の彫り込みも静的**（10.3）。**＝移動予告は Reduce Motion の影響を受けない**（もともと静的表現で「来る」を担保している好例）。

Swift ＝ `withAnimation(.easeInOut.repeatForever())` 等でミラー。**Reduce Motion（`.accessibilityReduceMotion`）時は上のセレクタ単位の分類表に従う**＝A/C は停止、**B は静的表現へ置換**、不透明度のみは免除（10.11）。

### 10.2f 高コントラスト（`prefers-contrast: more` / iOS *Increase Contrast*）
**方針＝配色を総取り替えしない。** 実測（WCAG 2.x 相対輝度・対象別基準は 10.11）で、**前景トークンの大半（52 件中 45 件）は既定のまま基準を満たす**。**満たさない 7 件だけを、色相・彩度を保ったまま明度で持ち上げる**＝役割の対応（自分=金系・深蝕=菫系・敵ティアの段・術学派の別）と「静謐な写本」の空気を壊さない。

| トークン | 既定 | 実測 | 高コントラスト値 | 実測 | 必要 | 想定背景 |
|---|---|---|---|---|---|---|
| `--tx-meta` | `#857a66` | 4.38:1 | **`#988d79`** | 5.67:1 | 4.5:1（文字） | `bg-sheet` |
| `--tx-faint` | `#6b6250` | 3.07:1 | **`#897d66`** | 4.57:1 | 4.5:1（文字） | `bg-sheet` |
| `--line` | `#372f23` | 1.40:1 | **`#716048`** | 3.06:1 | 3:1（非テキスト） | `bg-sheet`/`bg-panel` |
| `--line-2` | `#4a3f2e` | 1.80:1 | **`#8b7656`** | 4.26:1 | 3:1（非テキスト） | 同上 |
| `--line-3` | `#4a3f2e` | 1.80:1 | **`#8b7656`** | 4.26:1 | 3:1（非テキスト） | 同上（`--line-2` と同値の別名） |
| `--g-wall` | `#39434f` | 1.82:1 | **`#708298`** | 4.66:1 | 3:1（非テキスト） | `bg-void`/`bg-wall` |
| `--g-floor` | `#2c333d` | 1.44:1 | **`#576578`** | 3.07:1 | 3:1（非テキスト） | 同上 |

- **段差（階層）を潰さない**＝同じ群のトークンは基準ぎりぎりで揃えず、**既定と同じ明暗の順序を保つ**（`tx-meta` > `tx-faint`／`line-2` > `line`／`g-wall` > `g-floor`）。壁と床が同じ明るさになると盤面の構造が読めなくなり、10.11「色を唯一の識別手段にしない」に反する。
- **既定テーマの値は変えない**（雰囲気優先＝OS 設定 ON のときだけ差し替わる）。**設定シートに手動トグルは置かない**（OS 設定に一本化＝10.7 の 17 項目・保存キー・U1a の凍結 oracle・U1c fixture はいずれも無改変）。

**★閾値と判定面の規則（閉じた表＝全前景トークンがちょうど1行に当たる）。** 閾値は「その群の代表用途」ではなく **実際の使用箇所のうち最も厳しい役割**を採る。判定面も**実際に載る面のうち最も明るいもの**を採る。**`:root` の色変数がどの行にも当たらない／複数行に当たる場合は検査 fail**（＝トークンを足して閾値の割り当てを忘れられない）。

| 群 | 判定面（実使用のうち最も明るい面） | 閾値 | 最も厳しい用途の実例 |
|---|---|---|---|
| `bg-*` | — | **対象外** | 面そのもの |
| `tx` / `tx-strong` / `tx-2` / `tx-dim` / `tx-status` / `tx-log` / `tx-log-dim` / `tx-meta` | `bg-sheet` `#17130e` | 4.5:1（文字） | シート本文・ログ・`#sheetHeadSub` 10.5px |
| `tx-faint` | **`bg-wall` `#11151c`** | 4.5:1（文字） | **`.fl-miss`（盤面に出る 12px の「見切」）**＝盤面テキストゆえ面が `bg-wall` |
| `line` / `line-2` / `line-3` | `bg-sheet` `#17130e` | 3:1（非テキスト） | 罫線・ゲージ枠のみ（文字色に使わない） |
| `acc` | `bg-sheet` `#17130e` | 3:1（非テキスト） | 見出しの左罫・primary ボタンの枠のみ（文字は literal 色） |
| `acc-2` | `bg-sheet` `#17130e` | **4.5:1（文字）** | `.selgrid .nm .mark` 12px の文字 |
| `gold-leaf` | **`bg-wall` `#11151c`** | **4.5:1（文字）** | `.fl-dmg`（盤面 15px の与ダメ数字）・`#stBuff .bf.lunge` 11px |
| `c-hp` / `c-exp` / `c-gold` / `c-buff` / `c-warn` | `bg-sheet` `#17130e`（`c-hp` は `bg-wall`） | **4.5:1（文字）** | ゲージだけでなく **`#stGold`・`#stBuff` 11px・`#log .warn/.cue`・`b-danger` ボタン文字**、`c-hp` は `.fl-hurt`（盤面 16px） |
| `c-atk` / `c-ctl` / `c-mov` / `c-sup` / `c-lore` / `c-sum`（術学派） | `bg-sheet` `#17130e` | 4.5:1（文字） | 術名・学派ラベルの文字 |
| `g-*`（盤面グリフ・`g-wall`/`g-floor` を含む） | `bg-void` と `bg-wall` の**両方**（最悪＝`bg-wall`） | 3:1（**非テキスト＝下の根拠**） | 迷宮グリフ |

**面の明るさ順（相対輝度・実測）**＝`bg-void .0027` < `bg-app .0038` < `bg-panel .0058` < `bg-sheet .0068` < **`bg-wall .0074`** < `bg-btn .0096` < `bg-input .0109` < `bg-btn-active .0176`。**盤面の壁はシートより明るい**ため、盤面に出る文字（FloatFx）は最も条件が厳しい。

**★盤面グリフを「非テキスト（3:1）」として扱う根拠（明記）。** 実装の字サイズは `セル幅 × 0.62`＝**縦持ち 480px で 9〜14px（bold）**であり、**WCAG の「大きな文字」（14pt bold ＝ 18.66px bold）には該当しない**。それでも 4.5:1 ではなく **1.4.11 Non-text Contrast の graphical object として 3:1** を採るのは次の理由による。①迷宮グリフは**読解する散文ではなく地図上の記号**で、弁別（どこに何があるか）が目的である。②**同じ情報がテキストとして別経路で提供される**＝盤面タップの「調べる」（`#peek`・10.3）が名前・傷語・状態異常・能力ヒントを文字で読ませる（U2 では VoiceOver の盤面要約＝10.11(a) も担う）。③記号＝種別／色＝tier の**二重符号化**（10.11）でグリフ単独に依存しない。**残存リスクの自認**＝10px 級の記号は 3:1 でも弱視のプレイヤーには厳しい。緩和は上記②の経路であり、**盤面を一律に明るくする方向は採らない**（雰囲気の破壊と、暗所＝未踏部の情報設計が壊れるため）。

**正典＝本節の 2 表**（差分表と規則表）。`tools/a11y-check.ts` が、①`:root` の全色変数を列挙して規則表のどの行に当たるかを解決（当たらない／曖昧なら fail）②**検査に使う閾値表を本規則表から生成**（ツール側にハードコードしない）③既定値・高コントラスト値の双方を実 CSS から読み **WCAG 比を毎回再計算**（基準未達なら fail）④差分表と CSS の値が食い違えば fail、を行う。

### 10.2g ルール内ハードコード前景色の判定面（閉じた表）

**なぜ要るか＝10.2f の閉包は `:root` の色変数についてのみ閉じている。** CSS ルールの中へ直接書いた前景色（`color`／`border-color` のリテラル hex）は母集合の外にあり、**基準未達でも誰も気づかない**。実際に v0.171.0 まで `#title .seal`（落款の「蝕」）が 4.18:1、`#title .menu button.primary` の文字が同 4.18:1（グラデ上端に対して）で 4.5:1 を割っていた。**本節はその母集合を閉じる。**

**母集合の定義**＝`web/index.html` の `<style>` 内で、**`color`／`border-color`／`border`・`border-top/right/bottom/left`・`outline` の各ショートハンドに、トークン（`var(--x)`）でない色を書いた宣言**（`@keyframes` の途中フレーム・`@media` ブロック内も含む。実測 **55 宣言**）。**`background`／`box-shadow`／`text-shadow` の `rgba` は 10.2 が装飾派生として明示許容＝対象外**（発光・影は形の補助であって判読の主体ではない）。

**★プロパティ名の分類も閉じる（v0.173.0 再検収で是正）。** 罫の一族（`border-*`／`outline-*`）と、名前が `-color` で終わるものは、次の3集合のいずれかに必ず属さなければならず、**どれにも当たらなければ fail**（`grammar-color-prop`）。

1. **本検査が扱う**＝`color`／`outline-color`／`border-color`／各辺 `border-{top,right,bottom,left}-color`／**論理 `border-{inline,block}[-{start,end}]-color`**、およびショートハンド `border`／`outline`／各辺／**論理 `border-{inline,block}[-{start,end}]`**
2. **色を運ばないと分かっている**＝`border-width`／`border-style`／`border-radius`（各隅・論理を含む）／`border-collapse`／`border-spacing`／`border-image*`／`outline-width`／`outline-style`／`outline-offset` ほか
3. **理由つきで対象外**＝`background-color`（面であって前景ではない）／`-webkit-tap-highlight-color`（iOS のタップ時ハイライト＝装飾）

これにより **`border-inline` のような論理プロパティや将来の新プロパティが「列挙に無いから素通り」になる経路を構造的に塞ぐ。**

**抽出は宣言単位で全件**を採る。**★重複は「値の形によらず全宣言を数える」**（v0.173.0 再検収で是正）＝同じ面（セレクタ）へ同じプロパティが2回以上宣言されたら fail。リテラルだけを数えていると、**既存のリテラルの後に `color: var(--tx)` を別ルールで足したとき、後勝ちで無効になった古いリテラルを検査し続ける**。**`border` と `border-color` の併記も同じ理由で fail。**

**前景の値の文法も閉じる。** 受け付けるのは **不透明の 3/6 桁 hex** と **`rgb()`／`rgba()`**（後者は面へアルファ合成してから比を採る）だけ。**4/8 桁 hex・`hsl()`・色名は未対応構文として fail**（alpha を黙って無視すると半透明の色を過大評価して未達を見逃す）。`var(--x)`・`transparent`・`none`・`inherit`・`currentcolor` は面を作らない値として母集合に入れない。

**★ショートハンドからの色の取り出しは「色らしさ」で判定しない（v0.173.0 再検収で是正）。** 罫のショートハンドは `<line-width> || <line-style> || <color>` なので、**色でないほうが有限**＝線種（`solid`/`dashed`/… の10語）・幅（`thin`/`medium`/`thick` と長さ）・CSS グローバル値（`inherit`/`initial`/`unset`/`revert`）を列挙し、**残りは全て色候補**として値の文法にかける。色名を列挙する方式だと、列挙外の色名（例＝`papayawhip`）が色として拾われず母集合から黙って消える。色候補が2つ以上あっても fail。

**判定面の書き方は次の4形態だけ**（doc に色を書き写さず**必ず実ソースから読む**＝二重管理を作らない）。表に無い宣言、表にあって実ソースに無い行は fail。

- `` `bg-void` `` … `:root` の色トークン名（`bg-*` 以外も可。例＝`acc`）。
- `` `on:<セレクタ>` `` … そのセレクタの `background` を CSS から読む。**不透明 hex／`var(--x)`／`linear-gradient`** のいずれか。**gradient は全 stop を解析できた場合だけ受理**し、読めない stop が1つでもあれば fail（hex stop だけ拾うと `white 50%` のような stop が黙って母集合から消える）。解析できた全 stop が面になる＝最悪値を採る。
- `` `on:<セレクタ>` `over:<トークン>` `` … `background` が半透明のとき。直前の `on:` を指定トークンへ**アルファ合成**して面にする。`over:` が無ければ fail。
- `` `js:MAP_BG.<キー>` `` … 面が CSS でなく `src/web/main.ts` にある場合のみ（地図の照準色）。

**判定の向き**＝`color` は**載りうる全ての面で閾値を満たすこと**（最悪面で判定）。**罫（`border` 系）は行ごとに `any`／`all` を明示する**＝閾値セルに書く（省略・両方併記・`color` への誤記はいずれも fail）。**「罫は常に any」という一般則は置かない**＝フォーカス・状態・区切りの唯一の指標である罫は必要な隣接面が変わるため。現在 `any` は `#title .menu button.primary` の枠 1 行だけで、根拠は「文字と塗りで部品を識別でき、枠が唯一の識別情報ではない」こと。盤面の予告・マーカーは周囲のマスに対して見えることが要件なので `all`。

**免除は理由を必ず書く。** 現在の 18 件は3種類しかない。①**点滅の谷**（`@keyframes … 50%` の罫色）＝判定対象は静止状態であり、base と Reduce Motion で固定される値（10.2d B 分類）が満たしていれば足りる。②**囲みが唯一の指標でないもの**（`#stBuff .bf*`）＝内側の文字色と文言で二重符号化されている（10.11）。③**純装飾**（金泥のL字角飾り `#sheet::before/after`・`#sheetCorners::*`、および `display:none` で死蔵の `#title .embers span`）。

| 宣言 | プロパティ | 判定面 | 閾値 | 根拠・用途 |
|---|---|---|---|---|
| `#aimBar #aimGo` | `color` | `on:#aimBar` `over:bg-void` | 4.5:1（文字） | 射線バーの「撃つ」 |
| `#throwBar #throwGo` | `color` | `on:#throwBar` `over:bg-void` | 4.5:1（文字） | 投擲バーの「投げる」 |
| `.g-aim` | `color` | `js:MAP_BG.aimOk` `js:MAP_BG.aimNg` `bg-void` | 4.5:1（文字） | 地図の照準記号と凡例 |
| `#floorBanner.abyss` | `color` | `bg-void` `bg-wall` | 4.5:1（文字） | 深淵帯の帯文言 |
| `#floats .fl-kill` | `color` | `bg-void` `bg-wall` | 4.5:1（文字） | 盤面の撃破表示 |
| `#floats .fl-crit` | `color` | `bg-void` `bg-wall` | 4.5:1（文字） | 盤面の会心数字 21px |
| `@keyframes danger 50%` | `color` | `bg-void` `bg-wall` | 4.5:1（文字） | 危機の点滅（@・相棒・大技） |
| `.g-boss-heavy` | `color` | `bg-void` `bg-wall` | 3:1（非テキスト） | 盤面グリフ（根拠は 10.2f 末尾と同じ） |
| `.g-player-heavy` | `color` | `bg-void` `bg-wall` | 3:1（非テキスト） | 同上 |
| `.cell.throw-aim::after` | `color` | `on:.cell.throw-aim::after` `over:bg-wall` | 4.5:1（文字） | 投擲候補マスの記号 |
| `#tabbar #spellBtn` | `color` | `bg-panel` | 4.5:1（文字） | タブのラベル |
| `#tabbar #mapBtn` | `color` | `bg-panel` | 4.5:1（文字） | タブのラベル |
| `#lungeBtn` | `color` | `on:#lungeBtn` `over:bg-app` | 4.5:1（文字） | 踏み込みボタン |
| `#lungeBtn.stance` | `color` | `on:#lungeBtn.stance` | 4.5:1（文字） | 構え中の踏み込みボタン |
| `#guardBtn` | `color` | `on:#guardBtn` `over:bg-app` | 4.5:1（文字） | 受け流しボタン |
| `#dpad button` | `color` | `on:#dpad button` `over:bg-app` | 4.5:1（文字） | 方向キー |
| `#dpad button:active` | `color` | `on:#dpad button:active` `over:bg-app` | 4.5:1（文字） | 方向キー押下 |
| `#dpad button.center` | `color` | `on:#dpad button` `over:bg-app` `on:#dpad button:active` `over:bg-app` | 4.5:1（文字） | 中央キー（押下面にも載る） |
| `.selgrid .cost` | `color` | `bg-sheet` `bg-btn-active` | 4.5:1（文字） | カードの消費表示 |
| `.selgrid .mc .icn` | `color` | `bg-sheet` `bg-btn-active` | 4.5:1（文字） | カードのシジル |
| `#sheetButtons button.b-primary` | `color` | `bg-sheet` `bg-btn-active` | 4.5:1（文字） | primary ボタンの文字 |
| `#title .embers span` | `color` | — | **免除** | `display:none` の死蔵（別テーマ復帰用に DOM/CSS を残している・10.2b） |
| `#title .name` | `color` | `bg-app` | 4.5:1（文字） | 題字 |
| `#title .seal` | `color` | `on:#title .seal` | 4.5:1（文字） | 落款「蝕」。**`16px/700` は WCAG の大きな文字（bold 18.66px）に届かない**＝4.5:1 が要る |
| `#title .menu button.primary` | `color` | `on:#title .menu button.primary` | 4.5:1（文字） | 朱塗りボタンの文字。**面はグラデ＝上端 `#c2452f` が最悪** |
| `#title .menu button.primary` | `border-color` | `on:#title .menu button.primary` `bg-app` | 3:1（非テキスト・any） | 朱塗りボタンの枠。文字と塗りで部品を識別できる＝枠は唯一の指標ではないので**外側（`bg-app`）で成立**すれば可 |
| `.cell.tele-atk::after` | `border` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | 敵の攻撃予告（赤の実線枠） |
| `.cell.tele-boss::before` | `border` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | ボスの予告（橙の枠） |
| `.cell.tele-shape::before` | `border` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | 形状攻撃の予告（朱橙の枠） |
| `.cell.tele-charge::before` | `border` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | 溜めの予告（金の破線枠） |
| `.cell.threat-src::after` | `border` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | 殴れる敵タイル（赤の破線枠）。**v0.173.0 で alpha .60→.66**（2.70→3.02:1） |
| `.cell.throw-blast::after` | `border` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | 投擲の着弾3×3（琥珀の枠）。**v0.173.0 で alpha .50→.52**（2.89→3.03:1） |
| `.cell.throw-aim::after` | `border` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | 投擲の照準（琥珀の強い枠） |
| `@media (prefers-reduced-motion: reduce) .cell.tele-atk::after` | `border-color` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | Reduce Motion の静的代替（10.2d B 分類） |
| `@media (prefers-reduced-motion: reduce) .cell.tele-boss::before` | `border-color` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | 同上 |
| `@media (prefers-reduced-motion: reduce) .cell.tele-shape::before` | `border-color` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | 同上 |
| `@media (prefers-reduced-motion: reduce) .cell.tele-charge::before` | `border-color` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | 同上 |
| `@media (prefers-reduced-motion: reduce) .cell.throw-aim::after` | `border-color` | `bg-void` `bg-wall` | 3:1（非テキスト・all） | 同上 |
| `@keyframes tele 50%` | `border-color` | — | **免除** | 点滅の谷。判定対象は静止状態＝`.cell.tele-atk::after` の base と、Reduce Motion で固定される値（10.2d B 分類） |
| `@keyframes teleboss 50%` | `border-color` | — | **免除** | 点滅の谷。判定対象は `.cell.tele-boss::before` の base と RM 固定値 |
| `@keyframes teleshape 50%` | `border-color` | — | **免除** | 点滅の谷。判定対象は `.cell.tele-shape::before` の base と RM 固定値 |
| `@keyframes telecharge 50%` | `border-color` | — | **免除** | 点滅の谷。判定対象は `.cell.tele-charge::before` の base と RM 固定値 |
| `@keyframes throwaim 50%` | `border-color` | — | **免除** | 点滅の谷。判定対象は `.cell.throw-aim::after` の base と RM 固定値 |
| `#stBuff .bf` | `border` | — | **免除** | 囲みは容器。情報は内側の文字（`--c-buff` 等・10.2f で判定済み）と文言が担う |
| `#stBuff .bf.threat-safe` | `border-color` | — | **免除** | 同上。枠色に加えて文字色 `--c-sup`＋700 で二重符号化（10.11） |
| `#stBuff .bf.threat-warn` | `border-color` | — | **免除** | 同上。文字色 `--g-danger`＋700 で二重符号化 |
| `#stBuff .bf.lunge` | `border-color` | — | **免除** | 同上。文字色 `--gold-leaf`＋700 で二重符号化 |
| `#sheet::before` | `border-left` | — | **免除** | 金泥のL字角飾り＝写本の縁飾り（10.2b）。情報を担わない純装飾 |
| `#sheet::before` | `border-top` | — | **免除** | 同上 |
| `#sheet::after` | `border-right` | — | **免除** | 同上 |
| `#sheet::after` | `border-top` | — | **免除** | 同上 |
| `#sheetCorners::before` | `border-left` | — | **免除** | 同上 |
| `#sheetCorners::before` | `border-bottom` | — | **免除** | 同上 |
| `#sheetCorners::after` | `border-right` | — | **免除** | 同上 |
| `#sheetCorners::after` | `border-bottom` | — | **免除** | 同上 |


**朱の上に置く文字は `#fffaf5`（v0.173.0・2026-07-31）。** `--acc #c2452f` に対し 4.84:1、グラデ下端 `#9c3423` に対し 6.91:1。旧値 `#f6e8dc` は 4.18:1 で未達だった。**純白 `#ffffff`（5.02:1）ではなく暖色寄りの白**を採るのは「静謐な写本」の地色（`--tx-strong #efe6d3` 系）と揃えるため。

**正典＝本節の表。** `tools/a11y-check.ts` が①実 CSS から母集合を抽出して表と 1:1 突合（欠け・余り・重複は fail）②判定面を上の 4 形態の文法だけ受け付けて解決（当たらない書き方は fail）③実ソースの色で WCAG 比を毎回再計算（未達は fail）を行う。**新しいハードコード前景色を書きたくなったら、先に本表へ行を足す。**

### 10.3 グリフ凡例（迷宮）
プレイヤー `@`金 `#ffd87a`／相棒 `@`青 `#6fc7ff`（erratic時 菫 `#b58bff`脈動）／すれ違う冒険者 `@`緑 `#79d39b`／召喚 `ψ/‡/Ψ`菫 `#c79bff`／手負い `&`琥珀 `#d8a24a`／敵 記号×tier色（10.2）／エリアボス `Ω`／中ボス(エリート)色 `#ffcf4a`／化石 `†`青緑 `#9fd8cf`（鎮め済 `#6f9a93`）／宝箱 `▭`金（開封 `#7a6a44`）／階段 `›`/`‹` `#6fb3c8`／回復の泉 `泉` `#5fd2d8`／安息所 `安` `#8fdf9a`／帰還の扉 `扉`金 `#ffd24a`／壁 `▒` `#39434f`／床 `·` `#2c333d`／照準 `⊕`（到達=緑/不可=赤）。
**テレグラフ**：被攻撃＝自マス赤明滅(`g-player-danger`)／ボス渾身の一撃＝橙白(`g-player-heavy`＋ボス `g-boss-heavy`)／敵攻撃予告＝記号明滅(`g-mon-atk`)／敵移動先＝床を琥珀背景(`tele-move rgba(224,140,72,.34)`)。順序＝resolve(前手予告を実行)→plan(次手を予告表示)。
**盤面の質感（v0.99.0・①）**：壁 `▒` は彫られた石（inset 上ハイライト/下シェード・box-shadow のみ）／床 `·` は座標決定論 `(x*7+y*13)%3` の濃淡3段（opacity .55/.78/1・rng 非使用）。glyph・正典色は不変。
**FloatFx（盤上フロート・v0.99.0／v0.118.0 で術・召喚・継続ダメへ拡張）**：与ダメ＝金泥の数字（`fl-dmg`）＋命中マスに白グリフの一瞬フラッシュ（`fl-flash`）／被ダメ＝赤（`fl-hurt`）／回復＝緑（`fl-heal`＝泉・薬・癒し術・吸命）／見切り＝「見切」（`fl-miss`）／撃破＝白＋金泥の「＊」（`fl-kill`）。**★与ダメ数字は近接だけでなく攻撃術（歪撃/裂界/雷霆/崩落/氷棺/断罪/痩身/万象斬/迫り/吸命 等）・召喚（蝕兵/廻刃/残響）・継続ダメ（腐喰/毒）にも出す（v0.118.0＝近接と揃え「術の当たった感」を担保）。** 単体術のログは対象名を必ず含む（「断罪が◯◯を灼く（N）」）。多体術は「N体・各M」表記＋各敵に数字ポップ。召喚/毒の毎手ダメはログを出さず数字ポップのみ（ログ氾濫回避）。0.7s 浮上フェード・上限8ノード・純表示（engine 非依存・raid も同じ）。Swift ＝ 短命の重ねラベル＋spring アニメでミラー。
**位置取り演出（v0.115.0・タイル演出レイヤ `tileFx`）**：挟撃/見切り反撃（snapshot 4-11A「位置取りの通貨」）の専用エフェクト。頻度に合わせた強度＝**挟撃（高頻度）＝控えめ／会心（希少）＝派手**。①見切り成立＝@ に金の波紋リング（`tfx-ready`・0.45s 拡散）②会心の反撃＝敵タイルに金白の斬光（`tfx-slash`・0.3s）＋**特大の会心数字**（`fl-crit`＝21px 白金・critpop）＋盤面マイクロシェイク（`shake-crit`＝±2px・0.14s・mapWrap）③挟撃＝敵タイルを両側から閉じるティールの楔（`tfx-press`・0.26s・`--c-mov`）。全て純CSS 200〜450ms・入力非ブロック（pointer-events:none）・**グリフを覆わない**（命中フラッシュ廃止の教訓＝FB 2026-07-03 を踏襲）。Swift＝短命オーバーレイでミラー＋会心シェイクは haptic 併用候補。
**⚠ web 実装上の注意（v0.169.0 で是正）＝FloatFx の種別セレクタは基底 `#floats .fl`（詳細度 (1,1,0)）と詳細度を揃えること。** class 単独 (0,1,0) で書くと基底が宣言する `font-size`／`text-shadow`／`animation` に負けて**無効化される**（v0.167.0 まで会心の 21px・critpop・金グロー、撃破の金グロー、`.fl-miss` 12px、`.fl-hurt` 16px がいずれも効かず全て 15px・黒影・`floatup .7s` に潰れていた）。**Swift には詳細度の概念が無い＝本注意は web 固有で、移植先は本節の宣言値（21px 等）をそのまま実装する。**
**調べる（タップ＝NetHack「;」の現代化・v0.99.0）**：盤面タップでそのマスを上帯にポップ（`#peek`＝手番非消費・入力非ブロック）。敵は**傷を数値で出さず「傷語」**で語る（`hp/kind.hp`：≥1 無傷／≥0.75 浅手／≥0.5 手負い／≥0.25 深手／>0 瀕死）＋状態異常（静止/鈍り/畏れ/惑乱/縛鎖/衰弱/腐喰）＋boss/覚醒＋〔能力〕タグ＋対処ヒント（`ABILITY_INFO`）。敵情報は**視界内のみ**。化石は固有名を伏せる（対面演出を保護）。4s 自動で畳む／移動・場面・地図で即畳む。Swift ＝ tap で軽量 popover。

### 10.3b 雰囲気（松明の色調・フロア進入・深淵の空気・v0.99.0）
- **松明の色調が深度帯で変わる**（`#mapWrap` の band クラス→`--torch-rgb`）：浅層(<9)＝暖 `255,190,110`／中層(≥9)＝`224,200,150`／深層(≥25)＝冷 `168,182,204`／深淵＝菫 `178,150,222`。減光カーブ（`.5/78%`）は不変。**松明はごく僅かに揺らぐ**（`torchflick` opacity 1→.94・4.2s）。
- **フロア進入バナー**（`#floorBanner`）：入った瞬間に一瞬「深度 12 ─ 中層」（深淵は「深淵 ─ 試練」・菫）。1.5s フェード・pointer-events なし。帯名は `depthBandLabel`。
- **深淵の空気**：`band-abyss` 時、盤面の縁がゆっくり脈動する極薄の菫ヴィネット（`abyssair` 6s・見づらくしない）。
- Swift ＝ 松明色は深度で lerp、バナーは overlay の一瞬表示でミラー。

### 10.4 グリフ凡例（街）
看板＝漢字（武/防/道/組/酒/記/教/異/弔/薬/戸/宅/番）。群衆＝ラテン（c 一般人/$ 商人/n 貴族/t 悪人/f 冒険者）。景物＝漢字（碑/井/木）。プレイヤー `@`金。門＝`>`（迷宮へ降下）/`<`（屋内→街）。色は town.json の各 keeper/crowd 定義に従う（看板は施設色・群衆は素性色）。
**街のヴィネット（v0.99.0・①）**：街は全面可視のまま、プレイヤー中心の**柔らかい暖光**（`#light.town`＝最暗 0.16・何も隠さない）で「灯る街」の空気を出す。屋内はヴィネットなし。

### 10.5 HUD（上部ステータスバー・① 静謐な写本）
- 1段目：氏名（強調・省略可）／`Lv N`／`深度 N`／(右)`◇ 金貨`（金色）／`vX.Y.Z`（極淡・最新判定用）。
- 2段目：HP ゲージ（`hp/max`）／深蝕ゲージ（`%`・満点基準 3.0）。①＝**フラットな墨線**（発光/グラデなし・5px・角0）。**深蝕ゲージは 50% に朱の牙目盛（閾 1.5）**。
- 3段目（潜行中のみ）：バフ/状態＝**ピルチップ** `⟡名N`（例 `⟡硬鱗3 ⟡疾走5 ⟡毒4 ⟡召2`）。空なら非表示。**タップで説明**（`buffSheet`＝名前/残数/1行説明）。

### 10.6 操作系（8方向・spec §45 と整合）
- 8方向＝スワイプ（中心からの角度を8分割 octant）／キー（矢印・WASD・viキー yubn・numpad1-9・`.`=待機）／**D-pad**（既定オン・3×3・中央=待機「待」）。
- **盤面タップ＝そのマスを調べる（v0.99.0）**＝手番を消費しない情報表示（10.3「調べる」）。**待機はパッド中央「待」／「.」キー**（旧「タップ＝待機」は廃止＝誤タップの1手消費事故を解消）。座標変換は共通 `hitCell()`＝グリッド中央寄せの左オフセット＋非整数 cellSize を補正（街/地図/迷宮タップで統一）。
- D-pad 設定：オン/オフ・位置（右下/左下/中央）・大きさ（大/中/小）＝localStorage 永続。
- **地図はパン可能（v0.109.0）**：フロアを**読めるサイズ（1タイル ≥ `MAP_CELL_MIN`=13px）で固定**し、地図エリアに収まりきらなければ **@ 中心のカメラ窓**（`mapCam`/`mapCols`×`mapRows`）で切り出す＝**ドラッグでスクロール**（`layoutMapView`/`centerMapOn`/`ensureMapVisible`・タッチ `touchmove` で `mapCam` を指と逆に移動）。収まる浅いフロアは全体表示（グリッド＝フロア寸法）。深層でフロアが広がっても潰れず読める（旧＝フロア全体を固定枠に縮小＝深層で1タイル数pxに潰れる問題への対応）。パン可能時は凡例に「◧ ドラッグでスクロール」（`#mapPanHint`）。**全体図トグル（`#mapOverviewBtn`・右下・v0.110.0）**＝「全体図」でフロア全体を1画面に収める（`mapOverview`＝`cell=fitCell`・パン無し）／「拡大」で読めるサイズ+パンへ戻る（@ 中心へ再センタリング）。地図を開くたび既定は拡大（パン）表示。
- **地図の照準モード**：地図タップ→`nearestReachable`（`mapCam` 補正で窓内タップをワールド座標へ）で最寄り到達床にマーカー→D-pad/矢印で1マス微調整（画面外へ動けばカメラが追う `ensureMapVisible`）→中央(待機) or「移動」で確定 `autoTravel`／到達不能は赤・不活性／「やめる」で解除。**照準までの経路を金泥の点で描く（`aimPath`・v0.99.0）**。地図モード中は**地図の外＝真下の専用行に凡例**（`#mapLegend`＝階段/宝/化石/泉/安/扉/照準＝v0.109.0 で盤面を覆うオーバーレイから移設＝下端の視認性改善）。地図パレットは①暖墨（`MAP_BG`＝未踏 `#080604`・床 `#332b1e`・壁 `#161310`）＋**機能色相据え置き**（階段 teal／泉 青緑／安 緑／扉・宝 金／照準 緑・赤）。未対面の化石・未開封の宝は一段明るく強調。照準バー（`#aimBar`）も①テーマへ移行（墨地・朱の「移動」）。
- Swift も「即時8方向入力＋任意の到達点タップ移動＋タップ調べる」を再現。

### 10.7 設定項目（`settingsSheet`・① 4グループ見出し）
**4グループの見出し（朱の左罫）＝あそびかた／音／操作・表示／データ**（Swift ＝ `Section`）。
- あそびかた：凡例2頁（`helpSheet`）。
- 音：全体ミュート／BGM オンオフ／BGM 音量(小0.35・中0.6・大0.85)／効果音 音量(同)。
- 操作・表示：方向パッド オンオフ・位置・大きさ・長押し連続移動／**踏み込みボタン表示（`lungeShow`・既定オン）／受け流しボタン表示（剣・`guardShow`・既定オン）**／ログ文字サイズ(小中大)。
- データ：セーブ書き出し(クリップボード/ファイル)／読み込み(貼付→`migrateWorld`検証→二重確認→reload)／(開発)テスト／**世界をやり直す**(danger 役割・二重確認)。
バージョン＋build 日はヘッダ帯の副題に表示。※音量・D-pad・文字サイズ・ミュートは **World セーブと別の localStorage キー**（世界リセットでも保持）＝Swift では UserDefaults 相当。

### 10.8 レイアウト・safe-area（iOS PWA 確定解／Swift では SwiftUI safeArea で自然対応）
縦持ち固定。`viewport-fit=cover`＋`theme-color #14110c`（① `--bg-panel`）。body 高さ＝既定 `100dvh`／standalone 時 `100vh`。下部タブバー＝`fixed bottom:0 z-index:10`＋`padding-bottom: max(8px, env(safe-area-inset-bottom)-12px)`、`body.has-tabbar` で本文に下余白。ホームインジケータ帯はバー色に統一。グリッドのセル寸法＝`min(幅/列, (高-4)/行)` 正方・字 `cell×0.62`。
（この節は web 固有の回避策。**Swift では SwiftUI の安全領域 API で代替**＝「縦持ち・下部操作帯・全画面暗背景」という要件のみ満たせばよい。）

### 10.9 Swift 移植の指針（UI）
- `content/*.json` は Codable でそのまま流用（移植不要）。**§10 の色/グリフ/配置は Swift 側の定数（Color/文字種/レイアウト）として再定義**＝唯一の視覚仕様。
- 描画＝グリフグリッド（等幅・発光）＋オーバーレイシート（テキスト＋ボタン列）の2系統で全画面を構成できる（web もこの2系統）。
- 音＝`audio.ts` のプロシージャル合成レシピを AVFoundation で再現（別途 §音 仕様）。
- **美術ビジョン（横断F）が確定したら、本節の配色トークン表に追補して差分管理する**（実装でなく仕様で持つ）。→ **方向①「静謐な写本」で確定（10.2/10.2b・v0.96.0）。**

### 10.10 Swift 移植で「より良くする」提案（PWA 側で仕込み済みの布石＋Swift 専用の上乗せ）
横断F ①の実装（v0.96.0）は、移植時に無駄が出ないよう以下を**PWA 側で先に仕込んだ**。Swift はこれを素直に写すだけで、SwiftUI 標準部品と機能に直結する。
- **① 構造化シートAPI**（`sheet({sections})`／kv 行・セクション）＝**SwiftUI `List`/`Section`/`LabeledContent` に 1:1**。ステータス等はデータ（行の配列）を渡すだけ＝画面を書き直さない。
- **② ボタン役割の意味論**（primary/cancel/danger）＝**SwiftUI `ButtonRole`（.cancel/.destructive）＋ buttonStyle**。破壊的操作の確認ダイアログも標準化できる。
- **③ アイコン ↔ SF Symbols 対応表**（Swift で置換）：術＝`wand.and.stars`／品（袋）＝`bag`／地図＝`map`／ステータス（人）＝`person.crop.circle`／設定＝`slider.horizontal.3`／ハブ＝`book.closed`。PWA は線画 SVG（`ICONS`）、Swift は SF Symbols へ差し替え（意味は同じ）。
- **④ 触覚フィードバック対応表**（PWA は no-op・Swift で有効化）：`sfx()` イベント ↔ `UIImpactFeedbackGenerator`＝攻撃/被弾＝medium／会心・撃破・levelup・印＝heavy（`UINotificationFeedbackGenerator.success`）／deny＝rigid（`.error`）／拾得・購入＝light。効果音と同じトリガ点で発火。
- **⑤ 文字サイズ設定 → Dynamic Type**：現 小/中/大（`logSize`）を型スケールトークンとして持つ＝Swift は Dynamic Type（`.dynamicTypeSize`）に接続し OS 設定にも追従。
- **⑥ Swift ネイティブ部品への具体化（RFC UI Swift-ready v3 §4 由来・Swift フェーズ）：**
  - **タブバー＝SF Symbol＋可視ラベル**（現 web はアイコンのみ）。対応表（③）の各 SF Symbol に**短い可視ラベル**を併記（学習性・VoiceOver）。ラベル文言は未確定（Swift フェーズで確定）。
  - **設定＝`Form` + `Toggle`/`Picker`/`Button(role:)`**＝10.1b の `toggle`/`picker`/`action` を SwiftUI 標準部品へ 1:1。破壊的操作（世界をやり直す）は `.destructive`＋確認ダイアログ。
  - **D-pad のヒット領域 ≥ 44pt**（Apple HIG）＝視覚サイズ（大/中/小）と独立にタップ領域を最小 44pt 保証（`contentShape`）。**8方向＋中央の待機（3×3 の全9ボタン）**すべて。
  - **版数を設定フッタへ**＝現 web は HUD 右上（`#stVer`・PWA キャッシュ粘着対策の最新判定用＝web 固有）。Swift は HUD を情報密度優先で整理し、版数（`APP_VERSION`＋build 日）は**設定画面フッタ**へ移す（App Store 配信ゆえ最新判定は不要）。
- **Swift 専用の上乗せ（PWA では作らない・提案のみ）：** iCloud セーブ同期＋複数スロット（現 `exportSave`/`importSave` の上位互換）／iPad 向け「ライブ探索表示」型の詳細HUDトグル（不思議のダンジョン シレン6 流＝要約HUD⇄詳細HUD）／SF Symbols のリッチ表現。これらは移植の後工程で検討する。

### 10.11 アクセシビリティ（RFC UI Swift-ready v3 §5 由来）
**原則：雰囲気を壊さず OS 設定に連動する。通常テーマの盤面を一律に明るくしない。**

**★実装状況（U1b・2026-07-28）：高コントラストと Reduce Motion は web に実装済み＝Swift が鏡にする「実行可能な仕様」。** 値と分類の正典は **10.2f（高コントラストのトークン差分表＋閾値・判定面の規則表）** と **10.2d（keyframe の意味論表＋セレクタ単位の RM 分類表）**、機械検査は `tools/a11y-check.ts`（**`npm run check` 同梱**＝keyframe 29 と個別セレクタ 48 の 1:1 突合／RM 被覆と免除／B の静的代替／規則表から生成した閾値での WCAG 再計算）。**Dynamic Type と VoiceOver は Swift フェーズ（U2）**＝web の DOM では等価物を持てないため。

- **Dynamic Type**：`logSize`（小/中/大）を型スケールトークンとして持ち、Swift は `.dynamicTypeSize` で OS 設定に追従。盤面グリフは等幅維持のため上限クランプ（レイアウト崩壊防止）、シート/ログは全域追従。
- **高コントラスト**（`@media (prefers-contrast: more)` / Swift `.accessibilityShowButtonShapes`・`legibilityWeight`・`UIAccessibility.isDarkerSystemColorsEnabled`）**＝具体値は 10.2f が正典**：**不変に保つのは「色の役割の対応（自分=金系・深蝕=菫系・敵ティアの段・術学派の別）と互いに識別可能であること」であって各役割色の RGB 値そのものではない。** 背景・罫線を変えてコントラスト比を割るなら**役割色の明度/彩度を調整してよい**（意味と相対関係は保つ）。**コントラスト基準は対象別（WCAG AA）＝①通常文字 4.5:1／②大きな文字（18pt 以上、または 14pt 以上の太字）3:1／③主要な非テキスト UI（ゲージ・アイコン・枠・状態表示）3:1**。既定（雰囲気優先）と高コントラストの2系統をトークンで分岐（高コントラストは OS 設定 ON 時のみ）。
- **色を唯一の識別手段にしない**：敵ティア・術学派・状態は**色＋別の手掛かり**で二重符号化（敵は記号字形が種別・色が tier／状態・バフはピルの**ラベル文字＋アイコン**／テレグラフは**枠・形＋点滅**）。色覚特性・高コントラスト時も情報が落ちない。
- **Reduce Motion**（`prefers-reduced-motion: reduce` / `.accessibilityReduceMotion`）**＝分類は 10.2d の「セレクタ単位の RM 分類表」が正典**（A=装飾は停止／**B=状態・予告は静的表現へ置換**／C=単発は移動・拡縮・回転・振動を停止し表示は残す／不透明度のみのフェードは免除）。**分類は keyframe でなくセレクタに与える**（同じ keyframe でも用途が違えば分類が異なる）。**テレグラフ（B）を「消す」実装は禁止**＝「来る」が読めなくなるのは難易度低下ではなく理不尽化。
- **VoiceOver（盤面の表現が核・要約＋結果通知＋フォーカス管理）：**
  - **(a) 盤面は「セル群」でなく要約された単一の accessibility 要素**（数十マスを個別読み上げさせない）。例＝「深度12・中層。周囲に敵3体（うち攻撃予告1）。北に階段。HP 68%・深蝕 42%」。
  - **(b) 選択（調べる/照準）したマスは個別説明**＝`#peek`（傷語・状態異常・能力ヒント・10.3）を accessibility 説明として読む。
  - **(c) アクション結果の能動通知**（単一要素化だけでは自動読上げされない）＝1手ごとの結果を accessibility announcement で能動的に読ませる＝移動（方向＋新たに視界に入った脅威）／攻撃（対象＋与ダメ or 撃破）／被弾（被ダメ＋残HP）／見切り・撃破・拒否（不可の理由）／深度移動・レベルアップ・遭遇。ログ1行と同トリガ・差分を短く。**連続手番で読み上げ queue を詰まらせない＝同種通知は coalesce／重複抑制（連続移動は最新1件）、被弾・拒否・深度移動・レベルアップ等の重要通知は優先。Swift は `AttributedString.accessibilitySpeechAnnouncementPriority = .high` を使う**（擬似記法でなく実 API）。
  - **(d) フォーカス管理**＝VoiceOver カーソルを 盤面（要約要素）↔ D-pad（8方向＋待機の全ボタン）↔ シート（開いたら先頭へ・閉じたら元へ戻す）で明示制御。シート表示中は背後の盤面を `accessibilityHidden`。照準モードは D-pad 微調整と「移動/やめる」にフォーカスを保つ。
  - シート/カード/設定は 10.1b モデルの `label`/`value`/`badge`/`role` を accessibility ラベル・trait（`.isButton`/`.isSelected`）へ機械変換。触覚（10.10④）と併用。

### 10.12 画面状態 fixture（移植受理ゲート・RFC UI Swift-ready v3 §6 由来）
**固定状態（seed・world・画面種を固定した決定論スナップショット）を列挙し、共有するのは画像でなく「seed＋画面状態＋意味論的な期待値（10.1b モデルの中身）」。** 検査は検証手段の要否で層別する。

| 検査 | 内容 | 手段 | `npm run check` 同梱 |
|---|---|---|---|
| **(1a) schema/fixture validator** | fixture 定義自体が妥当か＝各 Screen/Row が ID を持つ・必須欄が揃う・`tone`/`role`/`inputType` が既知値・矛盾なし（number+multiline を拒否）。**実装不要** | 純データ検査 | **○ 同梱可** |
| **(1b) conformance（実装済み subset のみ）** | ある画面のモデル adapter が出力した Screen が fixture 期待値に一致するか＝**adapter を実装した画面だけが対象** | 各 platform で「モデル出力→照合」 | **○ 同梱可（対象＝実装済み画面）** |
| **(2) レイアウト** | overflow / safe-area / 44pt ヒット領域 | **レイアウトエンジン必須**＝web はブラウザ E2E、Swift は XCUITest | **× 非同梱** |
| **(3) 画像回帰** | 見た目の退行（PIL で領域別明度・要素位置） | ブラウザ/シミュレータ撮影 | **× 非同梱・platform 別 baseline** |

- **移植受理ゲートの本体＝〈共有 fixture schema〔(1a)〕＋各 platform の conformance test〔(1b)〕〉**（実装のない (1a) 単独ではない）。web は Screen モデルを出す画面だけ (1b) 対象（大方針「web は原則モデル化しない」と両立）。**全画面 conformance は Swift（全画面がモデルから描かれる）で有効化＝移植受理の本丸。**
- **画像は web と Swift で直接同一比較しない**（別レンダラゆえ必ずズレる）＝**画像 baseline は platform 別**。共有するのは fixture 定義だけ。
- **必須の寸法・条件**＝375×812（実機基準）**に加え最小対応幅（例 320pt）と Accessibility Dynamic Type（最大サイズ）を必須 fixture に**（レイアウト崩壊が最も出やすい）。＋高コントラスト・Reduce Motion 適用時／極端な状態（長い化石名・最大ステ・満杯の荷物）。
- fixture 列挙（案）＝タイトル／街／屋内／迷宮（浅・深・深淵）／地図（パン・全体図）／照準／HUD（バフ満杯・深蝕高・HP瀕死）／ステータス／装備・荷物（満杯）／術（構え・図鑑）／進行中／設定／各遭遇オーバーレイ（化石/宝箱/ボス決着/レベルアップ/昇格）／死の選択／入力系（名前・最期の言葉・セーブ貼付）。
- 現 `tools/visual-check.ts`（480×900・輝度分散中心・`npm run check` 非同梱）はこの受理ゲートには不足＝将来 375×812＋最小幅＋Dynamic Type＋fixture 列挙へ拡張 or 新ツール化（実装は別承認）。

---

## 11. 四本柱の大幅改修の参照（snapshot 4-16・2026-12-13・未実装）

snapshot **4-16** が確定事項、`rfc-redesign.md` が順番と判定点の正。本書の既存の節は現行実装の記録で、4-16 と食い違う箇所は 4-16 が優先する。実装仕様（データモデル・式・UI）は、**各段階の着手時に本節へ書き足す**。現時点で本書に効く点だけを挙げる。

- **§2 データモデル**＝既存セーブは引き継がない。新しいセーブ形式は段階1の設計書（設計先行 T1）で定める。増える見込みの項目＝野営地の状態（標・備蓄箱・街からの道の解禁）／武具図鑑／装備の来歴／冒険者への貸し／階の相。
- **§4 プロセダルエンジン**＝主の周期は8階から10階へ（`isBossDepth`）。5階目に関所。階の寸法は深度24（60×66）で止め、通常敵の配置数は寸法から切り離す。区切りごとに地形の作りを変える。影響箇所の一覧は `rfc-redesign.md` §3.1、深度50の移行順は §3.2。周期・関所・寸法・敵の数は段階1の 1b で実装（統合ブランチ・未公開。式は `docs/stage-1-foundation-design.md` §9）。
- **武具の落ちる量**＝`src/loot.ts`（段階1の 1c で実装）。討伐と宝箱は「1階あたりの量」を敵の数・箱の平均数で割って決め、階の生成時に置かれた敵だけが落とす。値と作りは段階1の設計書 §10。**空振りの救済**（1d）＝最後に武具が出てから初めて入った階の数を潜行ごとに1つ持ち（`main.ts gearTrail`・保存は `DiveSnapshot.dryFloors?`・無い記録は 0）、`DRY_FLOORS_MAX = 2` を超えていたら、次に開けた宝箱が秘宝の抽選のあと必ず武具を返す。数を 0 に戻すのは品を返した `loot.ts` の抽選自身（`rollKillGear`・`rollBossGear`・`rollChest` が入れ物を引数で受け取る）。Swift へ移すときは入れ物を値型で渡さない（参照型か `inout`）。正本は `docs/stage-1d-dry-floors-design.md`。
- **§8 戦闘**＝主は型（区切りごとに固定）と宿る者（`pickBossSource` の系譜）を分ける。敵の対処法を5区切りへ配り直す。
- **§10 UI**＝盤面の記号表示は変えない。未鑑定の品は鑑定するまで装備できない（装備の確認シート・荷物・奇物堂・野営地の行商人に効く）。武具図鑑の画面を足す。
- **受理ゲート**＝段階1で golden の正解データを作り直す。8階前提の検査（`tools/hardcap-check.ts`・`tools/stress-engine.ts`・`src/golden.ts`）を10階仕様へ改める。
