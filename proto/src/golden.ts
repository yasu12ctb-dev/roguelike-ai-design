// ゴールデンテストベクタ（B柱2・Swift 完全再実装の照合用・4-9/移植）。
//   純粋・決定論エンジン（src/*.ts）を固定 seed で叩き、状態遷移を language-portable な
//   指紋（FNV-1a・english キー＋整数のみ）に畳んで checked-in 期待値と照合する。
//   Swift 版が同じシナリオで同じ指紋を出せば「同 seed 同結果」＝移植の正しさを機械保証できる。
//   実行: node --experimental-strip-types src/golden.ts   （npm run check 同梱）
//   指紋の再生成: node --experimental-strip-types src/golden.ts --print  （EXPECTED を貼り替え）
import { makeRng } from "./rng.ts";
import { newWorld, createCharacter, fossilizeCurrent, advanceArcs } from "./world.ts";
import { genFloor, planMonsters, resolveMonsters } from "./dungeon.ts";
import { xpToNext, xpForKill, maxHp } from "./progression.ts";
import { equipItem, heirloomOpen, markLordSlain, takeHeirloom } from "./armory.ts";
import { forgeItem, rollItem, visibleValue, dropTableNames, affixTableRows, uniqueTableRows } from "./items.ts";
import { rollBossGear, rollChest, rollKillGear, type GearTrail } from "./loot.ts";
import { SPELLS, warpDamage } from "./spells.ts";
import { depthBand, exposureGain } from "./variation.ts";
import type { Character } from "./types.ts";

// --- FNV-1a 32bit（ASCII 文字列専用。指紋入力は english キー＋整数のみ＝言語非依存・Swift で同実装可）---
function fnv1a(s: string): string {
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return (h >>> 0).toString(16).padStart(8, "0");
}
// レコーダ：値を「|」区切りで貯め、最後に指紋化。数値は整数前提（float は round して入れる）。
class Rec { parts: string[] = []; add(...xs: (string | number)[]) { for (const x of xs) this.parts.push(String(x)); return this; } hash() { return fnv1a(this.parts.join("|")); } }

// ---------- シナリオ（純粋エンジンの port-critical 面）----------

/** ① RNG（mulberry32）：最も基礎の移植照合。seed→int 列。 */
function gRng(): string {
  const r = new Rec();
  for (const seed of [1, 42, 20260612, 0xdeadbeef]) {
    const rng = makeRng(seed >>> 0);
    for (let i = 0; i < 32; i++) r.add(rng.int(100000));
  }
  return r.hash();
}

/** ② 進行の純粋数式：xpToNext / xpForKill / maxHp（全て整数出力）。 */
function gProgression(): string {
  const r = new Rec();
  for (let lv = 1; lv <= 50; lv++) r.add(xpToNext(lv));
  for (let hp = 1; hp <= 120; hp += 7) r.add(xpForKill(hp));
  for (let body = 2; body <= 24; body++) {
    const ch = { stats: { body, power: 0, reason: 0, heart: 0 }, equipment: {} } as unknown as Character;
    r.add(maxHp(ch));
  }
  return r.hash();
}

/** ③ フロア生成：寸法・床数・階段・敵配置（x,y,種key,hp）を seed×depth で固定。 */
function gGenFloor(): string {
  const r = new Rec();
  for (const seed of [1, 20260612, 777]) {
    for (const depth of [1, 4, 9, 18, 27, 42]) { // 主と関所の階（5の倍数）は gSegments が固定する＝避ける
      const w = newWorld(seed >>> 0);
      createCharacter(w, "T", "delver", { relation: "none" });
      const f = genFloor(w, depth);
      const floorTiles = f.tiles.reduce<number>((a, t) => a + (t === 1 ? 1 : 0), 0);
      r.add("F", depth, f.w, f.h, floorTiles, f.stairsUp.x, f.stairsUp.y, f.stairsDown.x, f.stairsDown.y, f.monsters.length);
      for (const m of f.monsters) r.add(m.x, m.y, m.kind.key, m.hp);
    }
  }
  return r.hash();
}

/** ③′ 区切りの個体：主と関所の階、奉献の深度50（4-16B・段階1の 1b で追加）。省略できない個体の種類・位置・強さと、通常敵の印の数を固定。 */
function gSegments(): string {
  const r = new Rec();
  for (const seed of [1, 20260612, 777]) {
    for (const [depth, abyss] of [[5, 0], [10, 0], [15, 0], [20, 0], [50, 0], [50, 1]]) {
      const w = newWorld(seed >>> 0);
      createCharacter(w, "T", "delver", { relation: "none" });
      const f = genFloor(w, depth, abyss ? { abyss: true } : undefined);
      r.add("S", depth, abyss, f.w, f.h, f.stairsDown.x, f.stairsDown.y, f.monsters.length, f.spawned ?? -1);
      for (const m of f.monsters) if (m.boss) r.add(m.boss, m.kind.key, m.x, m.y, m.hp, m.kind.dmg, m.kind.tier);
    }
  }
  return r.hash();
}

/** ④ 敵AI：plan/resolve を固定プレイヤー経路で N 手回し、intent/位置/hp/被弾を固定（能力含む）。 */
function gMonsterAI(): string {
  const r = new Rec();
  for (const seed of [20260612, 13]) {
    for (const depth of [9, 27, 42]) { // 主と関所の階を避ける
      const w = newWorld(seed >>> 0);
      createCharacter(w, "T", "delver", { relation: "none" });
      // A｜群れ増量（v0.123.0）は genFloor に fodder を足す＝この AI 照合は「AI アルゴリズム」を測る器なので
      // fodderMul:0 に固定＝fodder 追加前の基準フロアで従来どおり検査（monsterAI 指紋は不変を死守）。
      // fodder 自体は tier<=2 の通常雑魚＝新しい AI 経路は無い（配置の網羅は gGenFloor が担う）。
      const f = genFloor(w, depth, { fodderMul: 0 });
      const rng = makeRng((seed ^ (depth * 2654435761)) >>> 0);
      let p = { x: f.stairsUp.x, y: f.stairsUp.y };
      for (let turn = 0; turn < 24; turn++) {
        planMonsters(f, p, rng);
        const res = resolveMonsters(f, p);
        r.add("T", turn, res.hits.length, res.dodges.length);
        for (const h of res.hits) r.add(h.target === "player" ? 0 : 1, h.dmg, h.effect ?? "-");
        // プレイヤーを決定論で動かす（rng は使わず turn 由来＝言語非依存）
        const dx = (turn % 3) - 1, dy = ((turn >> 1) % 3) - 1;
        const nx = p.x + dx, ny = p.y + dy;
        if (nx >= 0 && ny >= 0 && nx < f.w && ny < f.h && f.tiles[ny * f.w + nx] === 1) p = { x: nx, y: ny };
        r.add(p.x, p.y);
      }
      // フロア終局の敵状態（増殖含む総数）
      const alive = f.monsters.filter((m) => m.hp > 0);
      r.add("END", f.monsters.length, alive.length);
      for (const m of f.monsters) r.add(m.x, m.y, m.kind.key, m.hp);
    }
  }
  return r.hash();
}

/** ⑤ アイテム抽選：基名×slot×銘のキー×enchant×未鑑定×名品の id×価値（整数）を固定 seed で。
 *  段階2の 2a で作り直した（docs/stage-2-items-design.md §9.7）＝銘が数字から挙動へ変わり、未鑑定で出るのは銘つきだけになった。
 *  (a) 抽選した品ごとの基・銘・強化・未鑑定・名品 (b) 銘の表（キー・名・類・対象・出はじめ・重み・深蝕）(c) ドロップ表そのもの。
 *  (c) が要る理由＝抽選の標本だけでは minDepth の変更を取り逃がす（v0.175.0 の実測）。
 *  (d) 名品の表（id・基・枠・数字・区切り・入手先。2c で追加）。 */
function gItems(): string {
  const r = new Rec();
  for (const seed of [20260612, 5]) {
    const rng = makeRng(seed >>> 0);
    for (const depth of [1, 12, 28, 44]) {
      for (let i = 0; i < 8; i++) {
        const it = rollItem(depth, rng, i % 5 === 0 ? { boss: true } : {});
        r.add(it.baseName, it.slot, it.affix ?? "-", it.enchant ?? 0, it.unidentified ? 1 : 0, it.unique ?? "-", Math.round(visibleValue(it)));
      }
      const odd = rollItem(depth, rng, { boss: true, affixed: true }); // 奇物堂の棚（必ず銘つき）
      r.add("odd", odd.baseName, odd.affix ?? "-", odd.enchant ?? 0, odd.unidentified ? 1 : 0);
    }
  }
  for (const row of affixTableRows()) r.add(row);
  for (const row of uniqueTableRows()) r.add(row);
  for (let depth = 1; depth <= 50; depth++) {
    r.add(depth, dropTableNames(depth).join(","), dropTableNames(depth, { boss: true }).join(","));
  }
  return r.hash();
}

/** ⑤' 量の抽選（loot.ts）：討伐・宝箱・主と関所と中ボスが、何を落とすか（出たか・基と銘と強化）を固定 seed で。
 *  2a で新設（設計書 §9.7）。items は品の中身、こちらは「落ちるかどうか」まで含めた量の式を固定する。 */
function gLoot(): string {
  const r = new Rec();
  const gear = (it: { baseName: string; affix?: string; enchant?: number; unidentified?: boolean; unique?: string } | null) =>
    it ? [it.baseName, it.affix ?? "-", it.enchant ?? 0, it.unidentified ? 1 : 0, ...(it.unique ? [it.unique] : [])].join("/") : "-";
  for (const seed of [20260612, 5]) {
    const rng = makeRng(seed >>> 0);
    for (const depth of [1, 7, 12, 24, 33, 47]) {
      const trail: GearTrail = { floors: 0 };
      for (let i = 0; i < 12; i++) r.add("K", depth, gear(rollKillGear({ depth, spawned: 12 }, { native: true }, rng, trail)), trail.floors);
      for (const boss of ["area", "gate", "elite"] as const) {
        const got = rollBossGear(depth, boss, rng, trail);
        r.add("B", depth, boss, gear(got.gear), gear(got.artifact));
      }
      for (let i = 0; i < 12; i++) {
        trail.floors = i % 6 === 5 ? 3 : 0; // 空振りの救済（武具の無い階が続いた）も踏む
        const c = rollChest<string, string>(depth, rng, trail, { keepsake: () => (i % 3 ? "k" : null), story: () => (i % 4 ? "s" : null) });
        r.add("C", depth, c.kind, c.kind === "gear" || c.kind === "artifact" ? gear(c.item) : c.kind === "gold" ? c.gold : "-", trail.floors);
      }
    }
  }
  return r.hash();
}

/** ⑥ 世界の生死サイクル：世代交代・弧ビート・年代記・化石の堆積を固定。 */
function gWorldLifecycle(): string {
  const r = new Rec();
  const w = newWorld(20260612);
  for (let gen = 0; gen < 8; gen++) {
    const ch = createCharacter(w, "C" + gen, "delver", { relation: "none" });
    ch.depth = 6 + gen * 2;
    // 亡骸の遺品・来歴と刻銘・図鑑（段階2d）：偶数世代は武器を持って主を討ち、斃れる。次の世代が取り戻す
    const back = w.fossils.filter((f) => heirloomOpen(w, f.id)).flatMap((f) => takeHeirloom(w, f.id, gen % 3 !== 0) ?? []);
    for (const it of back) r.add("H", it.name, it.engraved ? 1 : 0, (it.history ?? []).length);
    if (gen % 2 === 0) { equipItem(w, forgeItem("短刀", null, gen)!); w.diveCount = gen; markLordSlain(w, 1, "C"); }
    fossilizeCurrent(w, "anonymous", { choice: "accept" });
    advanceArcs(w);
    r.add("L", ...(w.fossils.filter((f) => f.kind === "character").at(-1)?.heirlooms ?? []).map((it) => it.name), w.armory?.bases.length ?? 0, w.armory?.affixes.length ?? 0, w.armory?.uniques.length ?? 0);
    r.add("G", w.generation, w.fossils.length, (w.chronicle ?? []).length, (w.tracked ?? []).length);
    for (const t of w.tracked ?? []) r.add(t.arcType, t.beat, t.terminal ? 1 : 0);
  }
  return r.hash();
}

/** ⑦ 術カタログ＋warpDamage：Swift が同じ術表・同じ威力式を持つことの照合（english キー＋整数）。 */
function gSpells(): string {
  const r = new Rec();
  for (const s of SPELLS) r.add(s.key, Math.round(s.cost * 1000), s.minLevel ?? 0);
  for (let reason = 0; reason <= 20; reason++) r.add(warpDamage(reason));
  return r.hash();
}

/** ⑧ 変質の純粋スカラ：depthBand（english）／exposureGain（×1000 整数化）を深度で固定。 */
function gVariation(): string {
  const r = new Rec();
  for (let d = 1; d <= 52; d++) r.add(depthBand(d), Math.round(exposureGain(d) * 1000));
  return r.hash();
}

const SCENARIOS: Record<string, () => string> = {
  rng: gRng, progression: gProgression, genFloor: gGenFloor, segments: gSegments,
  monsterAI: gMonsterAI, items: gItems, loot: gLoot, worldLifecycle: gWorldLifecycle,
  spells: gSpells, variation: gVariation,
};

// checked-in 期待値（--print で再生成して貼り替え）。Swift 移植はこの値を再現すべき正解データ。
const EXPECTED: Record<string, string> = {
  rng: "05bda7cc", progression: "cfe0c82f", genFloor: "e44517c3", segments: "5a25e979",
  monsterAI: "bb245059", items: "b66a974b", loot: "27a55676", worldLifecycle: "16384fa8",
  spells: "19f291e8", variation: "54d9a151",
};
// 注：worldLifecycle は 4-14 初期シード化石 2→12 体で更新（純エンジンの決定論変化＝意図的）。
// 注：genFloor は A｜群れ増量（fodder・v0.123.0・FODDER_MUL=0.2）で再生成（1857a403→f3486769）＝設計変更＝Swift 照合の新基準。
// 注：genFloor は 部屋クラスタ配置（案C・v0.140.0＝fodder 総数は不変・一部を部屋中心に固める）で再生成（f3486769→c448d215）＝配置の形の変更＝Swift 照合の新基準（monsterAI＝fodderMul:0 固定で不変・他6指紋も byte 一致を裏取り）。
// 注：genFloor＋monsterAI は 突進する敵〈突貫獣/鉄蹄の兵・ability:charge〉追加（フェーズ1・v0.141.0＝槍カイト封じ）で再生成（genFloor c448d215→ee9324b1／monsterAI 51d3744d→c2d84c16）＝新エネミー＋新AI経路＝Swift 照合の新基準（他6指紋は byte 一致を裏取り＝charge は engine の plan/resolve に閉じる）。
// 注：genFloor＋monsterAI は 長柄の敵〈刺突鬼/長柄鬼・reach:2〉追加（フェーズ2・v0.142.0＝射程2で突く＝押し出しの読み合い④）で再生成（genFloor ee9324b1→e8e1a978／monsterAI c2d84c16→d6fddf2a）＝新エネミー＋遠間攻撃AI＝Swift 照合の新基準（他6指紋は byte 一致を裏取り＝押し出しキャンセル③は web 側）。
// 注：genFloor＋monsterAI は 形つき予告の一般敵〈旋刃鬼(arc)/震地鬼(slam)/射抜きの眼(beam)〉追加（PR1・v0.145.0＝逃げマスを消す複数マス確定範囲）で再生成（genFloor e8e1a978→2511c84a／monsterAI d6fddf2a→b70559dc）＝新エネミー3種＋形つき plan/resolve（cells）AI＝Swift 照合の新基準（他6指紋は byte 一致を裏取り＝cells 集合判定は既存 area ボス配管の一般化・web 描画は tele-shape）。spawn 重み付け（SHAPED_WEIGHT=4＝総配置数は不変で通常敵を形つき敵に置換）は normal/hard 限定＝golden（easy 基準）は重み1の自然頻度で指紋化。
// 注：items は武器クラス〈槍〉（v0.124.0・reach:2 の新基5種〔木槍/長槍/十文字槍/大身槍/淵穿ち〕＋刺突槍/萎えの槍へ reach 付与・萎えの槍 dmg 3→2）で再生成（f1e0de5d→d9a8e31b）＝設計変更＝Swift 照合の新基準（他7指紋は byte 一致を裏取り）。
//     monsterAI は fodderMul:0 固定で fodder 追加前の基準フロアを検査＝指紋不変（他6指紋とも byte 一致を裏取り）。
// 注：items は武器クラス〈薙刀〉（v0.127.0・sweep:true の新基4種〔薙鎌/薙刀/大薙刀/夜叉薙〕）で再生成（d9a8e31b→3758573a）＝設計変更＝Swift 照合の新基準（他7指紋は byte 一致を裏取り）。
// 注：spells は術カタログの整理（v0.129.0・削除4〔万象斬/微睡/霞足/廻刃〕＝36→32／haste 0.25→0.40・condemn 0.50→0.40 のコスト是正）で再生成（0e91b2dc→14cdc14b）＝設計変更＝Swift 照合の新基準（他7指紋は byte 一致を裏取り）。
// 注：spells は魔法カタログ拡充（v0.130.0・新5種〔業火床/凍霧/弾き/先見/崩落を実地形化〕＝32→37／崩落の desc 更新）で再生成（14cdc14b→19f291e8）＝設計変更＝Swift 照合の新基準（他7指紋は byte 一致を裏取り＝地形変異/弾きは web 限定・engine 非改変）。
// 注：items は ①ボス早期解禁の武器クラスゲート（v0.175.0＝#412 の穴の是正）②指紋の母集合の拡張 で再生成（3758573a→92e07f67）＝ユーザー承認済みの意図的更新＝Swift 照合の新基準（他7指紋は byte 一致を裏取り＝変更は rollItem の候補選定に閉じる）。
//     母集合を2つ広げた＝(a) 抽選標本へ基名（baseName）を追加（旧 (slot,enchant,価値) では基の取り違えが見えない）(b) ドロップ表そのもの（D1〜D50 × 通常/boss の候補基名列）を追加。
//     (b) が要る理由＝実測で、薙鎌の minDepth を 8↔3 に振っても 64 回の抽選標本では指紋が動かなかった。標本だけでは minDepth 変更を取り逃がす＝Swift 移植がドロップ表を取り違えても気づけない。
// 注：genFloor＋monsterAI は 四本柱の大幅改修・段階1の 1b（主を10階ごと・5階目に関所・寸法を深度24で頭打ち）で再生成（2511c84a→e44517c3／b70559dc→bb245059）＝対象の深度も主と関所の階を避けて入れ替えた。
//     segments は新設（主・関所・奉献の深度50を固定）。他7指紋は byte 一致。深度1〜24 のうち主と関所の増減に関わらない階は、盤面そのものが変更前と同一（実測）。
// 注：items は 四本柱の大幅改修・段階2の 2a（銘を数字から挙動へ・落ちる武器と防具は必ず銘か強化・未鑑定は銘つきだけ・武具屋は無銘の基だけ）で作り直した（92e07f67→3a9f1c05）＝§10 の案 M でユーザー承認済み。
//     指紋の母集合も広げた＝抽選した品ごとの銘のキー・未鑑定・名品の id・奇物堂の棚の抽選／銘の表（キー・名・類・対象・出はじめ・重み・深蝕）。ドロップ表（基名列）は段階1から不変（基の表は変えていない）。
//     loot は新設（04841915）＝討伐・宝箱・主と関所と中ボスの量の抽選（出たか・基と銘と強化）。他8指紋は byte 一致。
//     items は 2a の初回の実装検収の修正でもう一度動いた（3a9f1c05→b8da7bd6）＝未鑑定の品の評価に 0.7 倍の買い叩きを戻した（奇物堂で買って売ると得をする穴の是正）。
//     差は未鑑定の品の評価の列だけ＝倍率を 1 にすると 3a9f1c05 に戻る（実測）。loot と他8指紋は byte 一致。
// 注：worldLifecycle は 四本柱の大幅改修・段階2の 2d（亡骸の遺品・来歴と刻銘・武具図鑑）で作り直した＝§10 の案 M でユーザー承認済み。
//     指紋の母集合を広げた＝武器を持って主を討つ・亡骸に残る品・取り戻しと見送り・図鑑の数。engine の変更だけ（この筋を広げる前）では、変更前の値 741659d6 のまま（実測）。
// 注：items と loot は 段階2の 2b（基の整理＝§10 の案 E）で作り直した（items b8da7bd6→fcb1d5dc／loot 04841915→42463c58）＝§10 の案 M でユーザー承認済み。
//     銘と同じ働きの基3つ（萎えの槍・棘鎧・清めの鎧）を基の表から外し、基「受けの鎧」を「堅守の鎧」へ改名した＝ドロップ表（基名列）が動く。
//     原因は基の表だけ＝この4行を元へ戻した写しでは、両方とも 2a の値（b8da7bd6・04841915）に戻る（実測）。銘の挙動（gear-effects.ts）と説明文は指紋に入らない。他8指紋は byte 一致。

const printMode = process.argv.includes("--print");
let fail = 0;
const got: Record<string, string> = {};
for (const [name, fn] of Object.entries(SCENARIOS)) {
  const h = fn();
  got[name] = h;
  if (printMode) { console.log(`  ${name}: "${h}",`); continue; }
  const exp = EXPECTED[name];
  if (h === exp) console.log(`  ✅ ${name}: ${h}`);
  else { console.log(`  ✖ ${name}: 期待 ${exp} ≠ 実際 ${h}`); fail++; }
}
if (printMode) { console.log("== golden 指紋（EXPECTED へ貼り替え）=="); console.log(JSON.stringify(got, null, 2)); }
else {
  console.log(`== ゴールデンテスト：${Object.keys(SCENARIOS).length - fail}/${Object.keys(SCENARIOS).length} pass ==`);
  if (fail > 0) { console.log("❌ ゴールデン不一致（純粋エンジンの決定論が変化＝Swift 照合の正解データを要更新）"); process.exit(1); }
}
