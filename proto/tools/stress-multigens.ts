// 多世代ストレス検査（デスクトップ Claude Code 用）。
// 狙い＝実機テストプレイで連続発覚した2つの「world 由来の id／状態が世代に正しくスコープされない」バグクラスを、
//   多世代を実遷移させて機械的に捕捉し、回帰を防ぐ。既存 stress-save（単発移行）では届かない領域。
//   ① クエスト持ち越し：先代の受注が次代のギルドに「受注中」で残らないこと。
//   ② 化石ID衝突：再読込で idCounter が 0 に戻り新規化石がシード化石と衝突しても、
//      migrateWorld の自己修復（selfHealDuplicateIds）が dedup＋参照追従＋継承再導出すること。
// 実行: node --experimental-strip-types tools/stress-multigens.ts
import {
  newWorld, createCharacter, fossilizeCurrent, migrateWorld, retireCurrent,
} from "../src/world.ts";
import { generateOffers } from "../src/quests.ts";
import { equipItem, heirloomOpen, identifyOwned, lordGift, markLordSlain, stowGear, takeHeirAll, takeHeirloom } from "../src/armory.ts";
import { AFFIXES, affixKeysFor, baseList, forgeItem } from "../src/items.ts";
import { encodeWorld } from "../src/save-format.ts";
import { makeRng } from "../src/rng.ts";
import type { World, Character, Fossil, Item, Lineage, Quest } from "../src/types.ts";

let FAIL = 0, CHECKS = 0;
const problems: string[] = [];
function bad(m: string) { FAIL++; if (problems.length < 100) problems.push(m); }
function ok(c: boolean, m: string) { CHECKS++; if (!c) bad(m); }
const clone = (w: World): World => JSON.parse(JSON.stringify(w));

// ★実在の術キー（spells.ts SPELLS）で構成する。migrate/applyLineage は spellByKey で死にキーを弾く（術カタログ整理 2026-07-06）ため、
// ここに架空キーを混ぜると継承時にフィルタで落ち、下の継承術数アサートが崩れる（＝正しい防御の副作用）。
const SPELL_POOL = ["warp_strike", "heal", "homeward", "ironscale", "shadow_step", "corrode", "still_eye", "leech"];
function lastCharFossil(w: World): Fossil | undefined {
  return [...w.fossils].reverse().find((f) => f.kind === "character");
}
function dupIds(w: World): boolean {
  const ids = w.fossils.map((f) => f.id);
  return new Set(ids).size !== ids.length;
}
// 化石を指す参照が必ず実在化石へ解決すること（宙ぶらりん参照＝find→undefined の静かな失敗を検出）。
// ★bonds.entityRef は生者アクター/tracked も指しうる（main.ts）ので対象外。化石必須の3種だけ検査。
function assertRefsResolve(w: World, tag: string): void {
  const ids = new Set(w.fossils.map((f) => f.id));
  const ch = w.current;
  if (ch?.lineage && ch.lineage.relation !== "none" && ch.lineage.ancestorFossilId) {
    ok(ids.has(ch.lineage.ancestorFossilId), `${tag}: lineage.ancestorFossilId が宙ぶらりん (${ch.lineage.ancestorFossilId})`);
  }
  for (const t of w.tracked ?? []) {
    if (t.originRef) ok(ids.has(t.originRef), `${tag}: tracked.originRef が宙ぶらりん (${t.id}→${t.originRef})`);
  }
  for (const q of w.quests ?? []) {
    if (q.kind === "reclaim" && q.targetFossilId) ok(ids.has(q.targetFossilId), `${tag}: quest.targetFossilId が宙ぶらりん (${q.id}→${q.targetFossilId})`);
  }
  for (const e of w.echoes ?? []) {
    if (e.fossilId) ok(ids.has(e.fossilId), `${tag}: echo.fossilId が宙ぶらりん (${e.fossilId})`); // 残響の遺灰＝由来化石への逆参照（self-heal 追従の裏取り）
  }
}
// 1世代ぶんの実遷移：継承キャラを作り、術/依頼/絆を持たせ、化石化（世代交代）。
function liveOneGen(w: World, gen: number): void {
  const anc = lastCharFossil(w);
  const lin: Lineage = anc
    ? (gen % 2 === 0
        ? { relation: "pupil", ancestorFossilId: anc.id }
        : { relation: "blood", ancestorFossilId: anc.id, chosenSpells: (anc.spells ?? []).slice(0, 2) })
    : { relation: "none" };
  const ch = createCharacter(w, `世代${gen}`, "wanderer", lin);
  // 継承の正しさ（先代に術がある場合）：blood=min(picks,2)・pupil=min(anc.spells,4)。
  if (anc && (anc.spells?.length ?? 0) > 0) {
    if (lin.relation === "pupil") ok(ch.spells.length === Math.min(anc.spells!.length, 4), `gen${gen}: pupil 継承術数 ${ch.spells.length} != ${Math.min(anc.spells!.length, 4)}`);
    if (lin.relation === "blood") ok(ch.spells.length === Math.min((lin.chosenSpells ?? []).length, 2), `gen${gen}: blood 継承術数 ${ch.spells.length} != ${Math.min((lin.chosenSpells ?? []).length, 2)}`);
    // 先代解決：ancestorFossilId が正しく直近 character 化石に解決すること（シードにすり替わっていない）。
    const resolved = w.fossils.find((f) => f.id === lin.ancestorFossilId);
    ok(resolved?.kind === "character", `gen${gen}: ancestorFossilId が character 化石に解決しない`);
  }
  // 術を持たせる（化石に遺り次代へ滲む）。世代で種類を変えて固定パターンを避ける。
  for (let i = 0; i < 5; i++) { const k = SPELL_POOL[(gen + i) % SPELL_POOL.length]; if (!ch.spells.includes(k)) ch.spells.push(k); }
  ch.level = 8 + (gen % 30);
  // 依頼を当世代で受注（issuedGeneration＝現世代）。
  const q1: Quest = { id: `qtest_${gen}_a`, kind: "descend", title: "到達", desc: "", targetDepth: 12, rewardGold: 50, status: "active", issuedGeneration: w.generation };
  const q2: Quest = { id: `qtest_${gen}_b`, kind: "reclaim", title: "回収", desc: "", targetFossilId: anc?.id, targetDepth: 10, rewardGold: 40, status: "active", issuedGeneration: w.generation };
  (w.quests ??= []).push(q1, q2);
  fossilizeCurrent(w, "combat", { choice: "accept" });
  // 各世代後の不変条件。
  ok(w.quests.every((q) => q.issuedGeneration >= w.generation), `gen${gen}: 旧世代クエストが持ち越されている`); // ①
  ok(!dupIds(w), `gen${gen}: 化石 id に重複`); // ②
  assertRefsResolve(w, `gen${gen}`); // ③ 化石参照の宙ぶらりん検出
}

// ───────── ① N世代の実遷移＋各世代後の不変条件（多 seed） ─────────
for (let seed = 1; seed <= 30; seed++) {
  const w = newWorld(seed);
  for (let gen = 1; gen <= 5; gen++) liveOneGen(w, gen);
  // 移行往復後も不変（途中保存→再開を模す）。
  const w2 = migrateWorld(clone(w));
  ok(!dupIds(w2), `seed${seed}: 移行後に化石 id 重複`);
  ok((w2.quests ?? []).every((q) => q.issuedGeneration >= w2.generation), `seed${seed}: 移行後にクエスト持ち越し`);
  assertRefsResolve(w2, `seed${seed} 移行後`);
}

// ───────── ② 意図的二重id化 → migrateWorld 自己修復の検証（多 seed） ─────────
// 再読込で新規化石がシード化石(fossil_1)と衝突した状態を再現し、migrateWorld が dedup＋継承再導出することを確認。
for (let seed = 1; seed <= 30; seed++) {
  const base = newWorld(seed);
  for (let gen = 1; gen <= 3; gen++) liveOneGen(base, gen);
  // 衝突させるプレイヤー化石（術あり）と、温存されるべきシード化石(fossil_1)。
  const victim = lastCharFossil(base);
  const seedFossil = base.fossils.find((f) => f.kind === "explorer");
  if (!victim || !seedFossil) { bad(`seed${seed}: テスト前提（victim/seed 化石）が無い`); continue; }
  const collideId = seedFossil.id; // 例：fossil_1
  const victimSpells = [...(victim.spells ?? [])];
  ok(victimSpells.length > 0, `seed${seed}: victim に術が無い（テスト前提）`);

  // (b)+(c) fresh 継承キャラのケース：衝突で先代がシードにすり替わり継承が壊れた状態を作る。
  {
    const w = clone(base);
    const v = w.fossils.find((f) => f.id === victim.id)!;
    v.id = collideId; // ★衝突：プレイヤー化石 id をシード化石 id に上書き
    // この victim を指していた参照を collideId に揃える（find が先頭=シードを返す＝バグ再現）。
    const fresh: Character = {
      id: "ch_fresh", name: "継ぐ者", archetype: "wanderer",
      lineage: { relation: "pupil", ancestorFossilId: collideId },
      traits: [], exposure: 0, depth: 0, bonds: [{ entityRef: collideId, value: 2, unfinished: true }], alive: true,
      stats: { body: 2, power: 2, reason: 2, heart: 2 }, level: 1, xp: 0, spells: [], loadout: [],
      equipment: { weapon: null, armor: null, relic: null, bag: null }, gold: 0, inventory: [], gearBag: [],
    };
    w.current = fresh;
    // 残響の遺灰が collided な先代（＝キャラ化石）を指す状態を仕込む：self-heal 後は
    // シード化石にすり替わらず、張替後の character 化石を指し続けねばならない（逆参照の整合）。
    w.echoes = [{ fossilId: collideId, name: "在りし残響", dmg: 12 }];
    ok(w.fossils.find((f) => f.id === collideId)?.kind === "explorer", `seed${seed}: 修復前は find が先頭=シードを返す（前提）`);

    const healed = migrateWorld(clone(w));
    const healedEcho = healed.fossils.find((f) => f.id === healed.echoes![0].fossilId);
    ok(healedEcho?.kind === "character", `seed${seed}: (echo) 残響の fossilId が張替後の character 化石を指していない（シードにすり替わった）`);
    ok(!dupIds(healed), `seed${seed}: (a) 修復後も id 重複`);
    assertRefsResolve(healed, `seed${seed} 修復後`); // dedup が全 fossil-ref を張替＝宙ぶらりんを残さない
    ok(healed.fossils.filter((f) => f.id === collideId).length === 1 && healed.fossils.find((f) => f.id === collideId)?.kind === "explorer", `seed${seed}: (a) シード fossil_1 が温存されていない`);
    const hc = healed.current!;
    const ancNow = healed.fossils.find((f) => f.id === hc.lineage.ancestorFossilId);
    ok(ancNow?.kind === "character", `seed${seed}: (b) ancestorFossilId が character 化石に張替されていない`);
    ok((ancNow?.spells?.length ?? 0) > 0, `seed${seed}: (b) 張替先の先代に術が無い`);
    ok(hc.spells.length === Math.min(victimSpells.length, 4), `seed${seed}: (c) 継承再導出の術数 ${hc.spells.length} != ${Math.min(victimSpells.length, 4)}`);
    ok(hc.bonds.some((b) => b.entityRef === hc.lineage.ancestorFossilId), `seed${seed}: (c) 系譜 bond が張替先を指していない`);
    ok(hc.traits.some((t) => /の教え$/.test(t)), `seed${seed}: (c) 系譜 trait が再付与されていない`);

    // (e) 冪等：もう一度 migrate しても変化なし。
    const twice = migrateWorld(clone(healed));
    ok(JSON.stringify(twice) === JSON.stringify(healed), `seed${seed}: (e) 自己修復が冪等でない`);
  }

  // (d) 進行済みキャラは触らない：同じ衝突でも xp>0 なら継承再導出しない（spells 不変）。
  {
    const w = clone(base);
    const v = w.fossils.find((f) => f.id === victim.id)!;
    v.id = collideId;
    const progressed: Character = {
      id: "ch_prog", name: "歩いた者", archetype: "wanderer",
      lineage: { relation: "pupil", ancestorFossilId: collideId },
      traits: ["誰かの教え"], exposure: 0.5, depth: 9, bonds: [{ entityRef: collideId, value: 2, unfinished: true }], alive: true,
      stats: { body: 5, power: 4, reason: 3, heart: 3 }, level: 9, xp: 5, spells: ["warp_strike"], loadout: ["warp_strike"],
      equipment: { weapon: null, armor: null, relic: null, bag: null }, gold: 0, inventory: [], gearBag: [],
    };
    w.current = progressed;
    const healed = migrateWorld(clone(w));
    ok(!dupIds(healed), `seed${seed}: (d) 進行済みでも id 重複は解消する`);
    assertRefsResolve(healed, `seed${seed} (d) 進行済み修復後`);
    ok(JSON.stringify(healed.current!.spells) === JSON.stringify(["warp_strike"]), `seed${seed}: (d) 進行済みキャラの術が再導出で書き換わった`);
    // 参照追従は進行済みでも行われる（ancestorFossilId はシードでなく character を指す）。
    const ancNow = healed.fossils.find((f) => f.id === healed.current!.lineage.ancestorFossilId);
    ok(ancNow?.kind === "character", `seed${seed}: (d) 進行済みでも ancestorFossilId は character へ張替される`);
  }
}

// ───────── ③ クエストID衝突の根治（再読込で qn が 0 に戻る相当） ─────────
// 現世代の受注中クエストを低採番 id（q_1..）で仕込み、migrateWorld 後に新規発行する id が
// 既存と衝突しないことを確認＝claimQuest の `filter(id !== questId)` 巻き添え削除（報酬なしで消える）を根治。
for (let seed = 1; seed <= 30; seed++) {
  const w = newWorld(seed);
  const ch = createCharacter(w, "受注者", "wanderer", { relation: "none" });
  ch.level = 12;
  const target = w.fossils.find((f) => f.kind === "explorer");
  // 再読込で qn=0 から採番し直された相当の低 id を持つ受注中クエスト（セーブに残る現世代分）。
  w.quests = [
    { id: "q_1", kind: "descend", title: "到達", desc: "", targetDepth: 14, rewardGold: 90, status: "active", issuedGeneration: w.generation },
    { id: "q_2", kind: "reclaim", title: "回収", desc: "", targetFossilId: target?.id, targetDepth: 8, rewardGold: 60, status: "done", issuedGeneration: w.generation },
    { id: "q_3", kind: "descend", title: "到達2", desc: "", targetDepth: 20, rewardGold: 120, status: "active", issuedGeneration: w.generation },
  ];
  const healed = migrateWorld(clone(w));
  const held = new Set((healed.quests ?? []).map((q) => q.id));
  ok(held.size === (healed.quests ?? []).length, `seed${seed}: ③ 既存 quest id に重複`);
  // 新規受注を複数回発行し、既存 id と衝突しないこと（syncQuestCounter のバンプ効果）。
  const rng = makeRng(seed + 777);
  const newIds: string[] = [];
  for (let r = 0; r < 4; r++) {
    const offers = generateOffers(healed, healed.current!, rng, 2);
    for (const o of offers) { newIds.push(o.id); (healed.quests ??= []).push(o); }
  }
  for (const id of newIds) ok(!held.has(id), `seed${seed}: ③ 新規 quest id ${id} が既存（再読込前の受注）と衝突`);
  ok(new Set(newIds).size === newIds.length || newIds.length === 0, `seed${seed}: ③ 新規発行どうしで id 重複`);
}

// ───────── (f) 未破損 world で dedup は完全 no-op（健全セーブを壊さない・冪等） ─────────
// migrateWorld は欠落フィールドのバックフィルを伴うため「未移行 world」との比較は不適切。
// 正しい不変条件＝一度移行した健全 world を再移行しても完全一致（dedup が何も触らない）＋化石 id 不変。
for (let seed = 1; seed <= 30; seed++) {
  const w = newWorld(seed);
  for (let gen = 1; gen <= 3; gen++) liveOneGen(w, gen);
  const baseline = migrateWorld(clone(w)); // 一度移行＝バックフィル済みの健全 world
  const idsBefore = baseline.fossils.map((f) => f.id).join(",");
  const again = migrateWorld(clone(baseline));
  ok(JSON.stringify(again) === JSON.stringify(baseline), `seed${seed}: (f) 健全 world の再移行が冪等でない（dedup が誤動作）`);
  ok(again.fossils.map((f) => f.id).join(",") === idsBefore, `seed${seed}: (f) 健全 world で化石 id が変化`);
  ok(!dupIds(baseline), `seed${seed}: (f) 健全 world に重複 id`);
}

// ── 品の数え方（段階2d・G15）：生きている人物の装備と荷物・保管庫・亡骸の遺品。
const allItems = (w: World): Item[] => [
  ...Object.values(w.current?.equipment ?? {}), ...(w.current?.gearBag ?? []), ...(w.stashGear ?? []), ...w.fossils.flatMap((f) => f.heirlooms ?? []),
].filter((it): it is Item => !!it);
/** 品の中身（銘・強化・来歴・刻銘の印を含む全項目）。並びは見ない。 */
const stamps = (items: Item[]): string => items.map((it) => JSON.stringify(it)).sort().join("\n");
/** 退隠した先代を襲名する（web の characterCreation と同じ順）。 */
function succeed(w: World, name: string, anc: Fossil): void {
  createCharacter(w, name, "wanderer", { relation: "heir", ancestorFossilId: anc.id });
  for (const it of takeHeirAll(w, anc.id)) if (!equipItem(w, it).ok) stowGear(w, it);
}
/** 亡骸から取り戻す（web の reclaimHeirloom の確定の区間と同じ順）。drop＝満杯の入れ替えで置く品。置いた数を返す。 */
function reclaim(w: World, f: Fossil, how: "wear" | "stow" | "leave", drop: Item | null): number {
  const got = takeHeirloom(w, f.id, how !== "leave"), ch = w.current!;
  if (!got) return 0;
  let dropped = 0;
  for (const it of got) {
    const back = how === "wear" ? equipItem(w, it).prev : it;
    if (!back) continue;
    if (drop && ch.gearBag!.includes(drop)) { ch.gearBag = ch.gearBag!.filter((x) => x !== drop); dropped++; }
    stowGear(w, back);
  }
  return dropped;
}

// ───────── ④ 主の名品（段階2c・G14・G21）：主を越える・受け取る・見送る・置く・預ける・装備する・死ぬ・退隠する・保存を往復する、の総当たり ─────────
// どの順でも、世界の中の同じ名品は1つ以下で、名品があれば印がある。印は消えない。印があれば、もう出ない。
let taken = 0, lost = 0;
for (let seed = 1; seed <= 200; seed++) {
  let w = newWorld(seed);
  const rng = makeRng(seed * 101 + 7);
  let marked = false;
  createCharacter(w, "初代", "wanderer", { relation: "none" });
  for (let step = 0; step < 60; step++) {
    const ch = w.current!, bag = (ch.gearBag ??= []), mine = bag.find((it) => it.unique === "mw_pick");
    switch (rng.int(10)) {
      case 0: case 1: { // 主を越える → 半分は見送る
        const g = lordGift(w, 1);
        ok(!g === marked, `seed${seed}: ④ 印の有無と、提示の有無が合わない`);
        if (g && rng.int(2)) { stowGear(w, g); taken++; marked = true; }
        break;
      }
      case 2: if (mine && rng.int(3) === 0) { ch.gearBag = bag.filter((it) => it !== mine); lost++; } break;                                   // 置く・売る
      case 3: if (mine) { ch.gearBag = bag.filter((it) => it !== mine); (w.stashGear ??= []).push(mine); } break;                              // 預ける
      case 4: { const s = (w.stashGear ?? []).find((it) => it.unique === "mw_pick"); if (s) { stowGear(w, s); w.stashGear = w.stashGear!.filter((it) => it !== s); } break; } // 引き出す
      case 5: if (mine) { identifyOwned(w, mine); const r = equipItem(w, mine); if (r.ok) { ch.gearBag = bag.filter((it) => it !== mine); if (r.prev) stowGear(w, r.prev); } } break; // 鑑定して装備
      case 6: fossilizeCurrent(w, "anonymous", { choice: "accept" }); createCharacter(w, `次代${step}`, "wanderer", { relation: "none" }); break;
      case 7: if (rng.int(3) === 0) { const anc = retireCurrent(w); if (rng.int(2)) succeed(w, `継ぐ者${step}`, anc); else createCharacter(w, `継ぐ者${step}`, "wanderer", { relation: "none" }); } break;
      case 8: { const f = rng.pick(w.fossils); reclaim(w, f, rng.pick(["wear", "stow", "leave"] as const), null); break; }                               // 亡骸から取り戻す（2d）
      default: w = migrateWorld(clone(w));                                                                                                        // 保存して読み直す
    }
    const n = allItems(w).filter((it) => it.unique === "mw_pick").length; // 亡骸の遺品も数える（名前からの作り直しで増えない。2d）
    ok(n <= 1, `seed${seed}: ④ 同じ名品が${n}つある`);
    ok(n === 0 || (w.lordGifts ?? []).includes("mw_pick"), `seed${seed}: ④ 名品があるのに、受け取りの印が無い`);
    ok((w.lordGifts ?? []).filter((id) => id === "mw_pick").length === (marked ? 1 : 0), `seed${seed}: ④ 受け取りの印が消えた・増えた（G21）`);
  }
}
ok(taken > 150 && taken <= 200 && lost > 10, `④ 総当たりが、受け取りと喪失の両方を踏んでいない（受け取り ${taken}・置いた ${lost}）`);

// ───────── ⑤ 亡骸の遺品（段階2d・G15・G19・G21）：取り戻す・見送る・襲名する、の前後で、品の数と中身が変わらない ─────────
// 数える3つ＝総数（世界の中の品）・置いた数（満杯の入れ替え）・作った数（世界に無かった品）。
const BASES = baseList().filter((b) => !b.exclusive && !b.granted && b.slot !== "bag");
const seenHeir = { wear: 0, stow: 0, leave: 0, shut: 0, heir: 0, again: 0, dropped: 0 };
for (let seed = 1; seed <= 150; seed++) {
  let w = newWorld(seed);
  const rng = makeRng(seed * 131 + 11);
  createCharacter(w, "初代", "wanderer", { relation: "none" });
  const heirs: string[] = []; // 退隠した先代（同じ先代を何度も襲名する）
  for (let step = 0; step < 60; step++) {
    const ch = w.current!, bag = (ch.gearBag ??= []), book = JSON.stringify(w.armory), gifts = (w.lordGifts ?? []).length;
    const before = allItems(w), ids = new Set(before.map((it) => it.id)), was = stamps(before);
    let dropped = 0, moves = false;
    switch (rng.int(8)) {
      case 0: case 1: { // 拾って装備する（銘・強化つき）
        const b = rng.pick(BASES), keys = affixKeysFor(b.name), it = forgeItem(b.name, keys.length && rng.int(2) ? rng.pick(keys) : null, rng.int(4))!;
        const r = equipItem(w, it); if (r.prev) stowGear(w, r.prev); break;
      }
      case 2: w.diveCount = (w.diveCount ?? 0) + 1; markLordSlain(w, 1, "ガレス"); break;
      case 3: fossilizeCurrent(w, "anonymous", { choice: "guard_relic" }); createCharacter(w, `次代${step}`, "wanderer", { relation: "none" }); break;
      case 4: { // 退隠 → 襲名（ときどき、前にも襲名された先代をもう一度）
        const old = heirs.length && rng.int(2) ? w.fossils.find((f) => f.id === rng.pick(heirs))! : null;
        const mine = retireCurrent(w), anc = old ?? mine, kept = stamps(anc.heirlooms ?? []); heirs.push(mine.id);
        const world0 = stamps(allItems(w)), n = anc.heirlooms?.length ?? 0;
        succeed(w, `継ぐ者${step}`, anc);
        ok(stamps(allItems(w)) === world0, `seed${seed}: ⑤ 襲名の前後で、品の総数か中身が変わった`);
        ok(stamps(Object.values(w.current!.equipment).filter((x): x is Item => !!x)) === kept && anc.heirlooms!.length === 0, `seed${seed}: ⑤ 襲名した人物の装備が、先代の遺品と違う`);
        if (n) seenHeir.heir++; else if (old) seenHeir.again++;
        break;
      }
      case 5: case 6: { // 亡骸から取り戻す・見送る
        const mine = w.fossils.filter((x) => x.kind === "character" && !x.retired), f = rng.pick(mine.length && rng.int(6) ? mine.slice(-3) : w.fossils.filter((x) => !x.retired)), how = rng.pick(["wear", "stow", "leave"] as const), open = heirloomOpen(w, f.id), left = f.heirlooms?.length ?? 0, rows = f.interventions.length, bagWas = bag.length;
        dropped = reclaim(w, f, how, bag.length && rng.int(4) ? rng.pick(bag) : null); moves = true;
        if (!open) { seenHeir.shut++; ok(stamps(allItems(w)) === was && f.interventions.length === rows && bag.length === bagWas, `seed${seed}: ⑤ 受け取れない亡骸なのに、何かが変わった`); }
        else {
          seenHeir[how]++; seenHeir.dropped += dropped;
          ok(!heirloomOpen(w, f.id) && (f.heirlooms?.length ?? 0) === (how === "leave" ? left : 0), `seed${seed}: ⑤ 受け取った・見送ったあとの、亡骸の遺品が違う（${how}）`);
        }
        break;
      }
      default: { const kept = w; w = migrateWorld(clone(w)); ok(stamps(allItems(w)) === stamps(allItems(kept)), `seed${seed}: ⑤ 保存の往復で、品が変わった（G21）`); }
    }
    const after = allItems(w);
    ok(new Set(after.map((it) => it.id)).size === after.length, `seed${seed}: ⑤ 同じ品が2つある`);
    if (moves) {
      const made = after.filter((it) => !ids.has(it.id)).length;
      ok(made === 0 && after.length + dropped === before.length, `seed${seed}: ⑤ 総数 ${before.length} → ${after.length}・置いた ${dropped}・作った ${made}`);
      const now = new Set(after.map((it) => JSON.stringify(it))); // 残った品は、1項目も変わっていない（銘・強化・来歴・刻銘の印）
      ok(before.filter((it) => !now.has(JSON.stringify(it))).length === dropped, `seed${seed}: ⑤ 取り戻しで、品の中身が変わった（G19）`);
    }
    const a = w.armory!, b = JSON.parse(book!) as typeof a;
    ok((["bases", "affixes", "uniques"] as const).every((k) => b[k].every((x) => a[k].includes(x))) && (w.lordGifts ?? []).length >= gifts, `seed${seed}: ⑤ 図鑑か受け取りの印が減った（G20・G21）`);
  }
}
ok(Object.entries(seenHeir).every(([k, n]) => n >= (k === "dropped" ? 10 : 50)), `⑤ 総当たりが、どれかの筋を踏んでいない: ${JSON.stringify(seenHeir)}`);

// ───────── ⑥ 世界の大きさ（設計書 §2.2）：100世代。遺品が増やす量を、遺品を除いた同じ世界と比べる ─────────
if (process.argv.includes("--size")) for (const slain of [false, true]) {
  const w = newWorld(7), all = AFFIXES.length;
  for (let gen = 1; gen <= 100; gen++) {
    const ch = createCharacter(w, `測る者${gen}`, "wanderer", { relation: "none" });
    ch.level = 8 + (gen % 30); ch.depth = 5 + (gen % 40); ch.spells = SPELL_POOL.slice(0, 5);
    const b = BASES.filter((x) => x.slot === "weapon")[gen % 8]; equipItem(w, forgeItem(b.name, slain ? null : affixKeysFor(b.name)[gen % 5], 3)!);
    if (slain) for (let d = 0; d < 8; d++) { w.diveCount = gen * 10 + d; markLordSlain(w, 1, "沈黙のヴァイス"); }
    fossilizeCurrent(w, "combat", { choice: "accept" });
  }
  const bare = clone(w); for (const f of bare.fossils) delete f.heirlooms;
  const held = w.fossils.filter((f) => f.heirlooms?.length).length;
  console.log(`  大きさ（${slain ? "来歴8行の武器" : "銘つき・来歴なし"}）：${encodeWorld(w).length} 文字・遺品を除くと ${encodeWorld(bare).length} 文字（遺品のある亡骸 ${held}・1つあたり ${Math.round((encodeWorld(w).length - encodeWorld(bare).length) / held)} 文字・図鑑 ${JSON.stringify(w.armory).length} 文字・銘は全部で ${all}）`);
}

console.log(`== stress-multigens : ${CHECKS} checks ==`);
if (FAIL > 0) {
  console.error(`❌ ${FAIL} 件の不変条件違反`);
  for (const p of problems) console.error("  - " + p);
  process.exit(1);
}
console.log("✅ 多世代の不変条件（クエスト非持ち越し・ID衝突 dedup・継承再導出・化石参照の整合）すべて満たす");
