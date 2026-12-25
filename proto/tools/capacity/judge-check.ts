// 容量確認の判定（judge.ts）が、期待と違う記憶域を見逃さないことの試験。1項目ずつ変えて、違いを出すことを見る。
// 実行: node --experimental-strip-types --no-warnings tools/capacity/judge-check.ts
import { KEYS, decodeDive, encodeDive, encodeWorld, openWorld, seal, type DiveSnapshot } from "../../src/save-format.ts";
import type { World } from "../../src/types.ts";
import { AT, deepDive, floorsOf, legacyOf, worldOf } from "./fixture.ts";
import { LEGACY_KEYS, copyDiff, differs, legacyChanged, printOf, type Copy, type Expect } from "./judge.ts";
import { REOPEN, START, STEPS, complete, fillRest, marksOf, nameOf, planOf, probeMark, probeName, reportOf, sizesOf, summarize, tagOf, verdictOf, type Item, type Mark, type Seen, type Size } from "./plan.ts";

const DEPTH = 4;
let pass = 0; const fails: string[] = [];
const ok = (name: string, cond: boolean, extra = "") => { if (cond) pass++; else fails.push(name); console.log(`${cond ? "✅" : "❌"} ${name}${!cond && extra ? "  " + extra : ""}`); };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

const w0 = worldOf(1000, "判定の者", 3), s0 = deepDive(w0, DEPTH);
s0.wanderTurns = 1;
const print = printOf(floorsOf(s0, DEPTH)), id = `${w0.current!.name}/${w0.generation}`;
type Store = Record<string, string>;
const get = (st: Store) => (k: string) => st[k] ?? null;
const build = (w: World, dive: DiveSnapshot | null, portal: DiveSnapshot | null): Store => ({ [KEYS.world]: encodeWorld(w), ...(dive ? { [KEYS.dive]: encodeDive("dive", dive) } : {}), ...(portal ? { [KEYS.portal]: encodeDive("portal", portal) } : {}) });
const rec = { depth: DEPTH, x: AT.x, y: AT.y, floors: DEPTH, print, turns: 1 };

// ---------- 潜行がある・扉が無い（ア・ウの形） ----------
const eDive: Expect = { dive: rec, portal: null, world: { id, dives: 1, portal: null } };
ok("潜行の形: そのままなら違い無し", differs(get(build(w0, s0, null)), eDive, DEPTH).length === 0, differs(get(build(w0, s0, null)), eDive, DEPTH).join("／"));
const caseW = (name: string, f: (w: World) => void, re: RegExp) => { const w = clone(w0); f(w); const d = differs(get(build(w, s0, null)), eDive, DEPTH); ok(`世界: ${name}`, d.some((x) => re.test(x)), d.join("／") || "違い無し"); };
caseW("潜行回数を 1 から 2 にすると違いを出す", (w) => { w.diveCount = 2; }, /潜行回数/);
caseW("名前を変えると違いを出す", (w) => { w.current!.name = "別の者"; }, /識別/);
caseW("世代を変えると違いを出す", (w) => { w.generation += 1; }, /識別/);
caseW("扉の印が付くと違いを出す", (w) => { w.town.returnPortal = { depth: DEPTH }; }, /扉の印/);
const caseS = (name: string, f: (s: DiveSnapshot) => void, re: RegExp) => { const s = clone(s0); f(s); const d = differs(get(build(w0, s, null)), eDive, DEPTH); ok(`潜行: ${name}`, d.some((x) => re.test(x)), d.join("／") || "違い無し"); };
caseS("深度が違うと違いを出す", (s) => { s.depth = DEPTH - 1; }, /深度/);
caseS("位置が1マス違うと違いを出す", (s) => { s.player.y += 1; }, /位置/);
caseS("訪れた階が1つ欠けると違いを出す", (s) => { s.cache.splice(1, 1); }, /訪れた階/);
caseS("ほかの階の地形が1マス違うと違いを出す", (s) => { const f = s.cache[0][1]; f.tiles[0] = f.tiles[0] === 1 ? 0 : 1; }, /指紋/);
caseS("ほかの階の敵が1体減ると違いを出す", (s) => { s.cache[1][1].monsters.pop(); }, /指紋/);
caseS("手番が進んでいないと違いを出す", (s) => { s.wanderTurns = 0; }, /手番/);
caseS("階に主が居ると違いを出す", (s) => { const src = s.cache.flatMap(([, f]) => f.monsters)[0]; s.floor.monsters.push({ ...src, boss: "area" }); }, /主が居る/);
{ const st = build(w0, s0, null); delete st[KEYS.dive]; ok("潜行: 記録が無いと違いを出す", differs(get(st), eDive, DEPTH).some((x) => /潜行の記録が無い/.test(x))); }
{ const st = build(w0, s0, s0); ok("扉: 無いはずの記録があると違いを出す", differs(get(st), eDive, DEPTH).some((x) => /扉の記録がある/.test(x))); }
{ const st = build(w0, s0, null); st[KEYS.dive] = st[KEYS.dive].replace("sekitsui-save 10 dive", "sekitsui-save 10 dove"); ok("潜行: 解けない記録は違いを出す", differs(get(st), eDive, DEPTH).some((x) => /解けない/.test(x))); }
{ const st = build(w0, s0, null); st[KEYS.world] = seal("world", st[KEYS.world].slice(st[KEYS.world].indexOf("{")), 11); ok("世界: 読めない世界は違いを出す", differs(get(st), eDive, DEPTH).some((x) => /世界が読めない/.test(x))); }

// ---------- 扉がある・潜行が無い（イの形） ----------
const wB = clone(w0); wB.town.returnPortal = { depth: DEPTH };
const sB = clone(s0); sB.player = { x: AT.x + 2, y: AT.y };
const eDoor: Expect = { dive: null, portal: { depth: DEPTH, x: AT.x + 2, y: AT.y, floors: DEPTH, print }, world: { id, dives: 1, portal: DEPTH } };
ok("扉の形: そのままなら違い無し", differs(get(build(wB, null, sB)), eDoor, DEPTH).length === 0, differs(get(build(wB, null, sB)), eDoor, DEPTH).join("／"));
ok("扉の形: 扉の記録が無いと違いを出す", differs(get(build(wB, null, null)), eDoor, DEPTH).some((x) => /扉の記録が無い/.test(x)));
ok("扉の形: 世界の印が無いと違いを出す", differs(get(build(w0, null, sB)), eDoor, DEPTH).some((x) => /扉の印/.test(x)));
ok("扉の形: 潜行が残っていると違いを出す", differs(get(build(wB, s0, sB)), eDoor, DEPTH).some((x) => /潜行の記録がある/.test(x)));
ok("操作の前の記憶域（潜行の形）は、扉の形の期待と違う", differs(get(build(w0, s0, null)), eDoor, DEPTH).length > 0);

// ---------- 旧キー ----------
const legacy = legacyOf("中");
ok("旧キー: そのままなら変化無し", legacyChanged(get(legacy), legacy).length === 0);
for (const k of LEGACY_KEYS.filter((x) => x in legacy)) {
  ok(`旧キー: ${k} が1文字変わると気づく`, legacyChanged(get({ ...legacy, [k]: legacy[k].slice(0, -1) + "x" }), legacy).join() === k);
  const gone = { ...legacy }; delete gone[k]; ok(`旧キー: ${k} が消えると気づく`, legacyChanged(get(gone), legacy).join() === k);
}
ok("旧キー: 無かったキーが増えると気づく", legacyChanged(get({ ...legacy, "sekitsui.portal.v0": "x" }), legacy).join() === "sekitsui.portal.v0");

// ---------- 「無し」の旧キー ----------
ok("旧キー無し: 入れるものが無い", Object.keys(legacyOf("無し")).length === 0);
ok("旧キー無し: そのままなら変化無し", legacyChanged(get({}), legacyOf("無し")).length === 0);
ok("旧キー無し: 旧キーが現れると気づく", legacyChanged(get({ "sekitsui.dive.v0": "x" }), legacyOf("無し")).join() === "sekitsui.dive.v0");

// ---------- 閉じる前の写しとの照合（P2） ----------
const stB = build(wB, null, sB), copyB: Copy = Object.entries({ ...stB, "sekitsui.dbg": "1" });
const now = (f: (kv: Record<string, string>) => void): Copy => { const kv = Object.fromEntries(copyB); f(kv); return Object.entries(kv); };
ok("写し: そのままなら違い無し", copyDiff(copyB, now(() => {})).length === 0);
ok("写し: キーの並びが違うだけなら違い無し", copyDiff(copyB, [...copyB].reverse()).length === 0);
{ // 潜行回数だけ変えて、符号化し直した世界（名前・世代・種は同じ）。回の番号と材料らしさの照合では通ってしまう差し替え
  const o = openWorld(stB[KEYS.world]); if (o.state !== "ok") throw new Error("世界が読めない");
  o.world.diveCount = (o.world.diveCount ?? 0) + 1;
  const d = copyDiff(copyB, now((kv) => { kv[KEYS.world] = encodeWorld(o.world); }));
  ok("写し: 世界の潜行回数だけ変えた差し替えに気づく", d.join() === `${KEYS.world}（値が違う）`, d.join("／"));
}
{ const s = decodeDive("portal", stB[KEYS.portal])!; s.hp -= 1; const d = copyDiff(copyB, now((kv) => { kv[KEYS.portal] = encodeDive("portal", s); })); ok("写し: 扉の記録の中の1項目だけ変えた差し替えに気づく", d.join() === `${KEYS.portal}（値が違う）`, d.join("／")); }
ok("写し: 値の末尾が1文字違うと気づく", copyDiff(copyB, now((kv) => { kv["sekitsui.dbg"] = "2"; })).join() === "sekitsui.dbg（値が違う）");
ok("写し: キーが1つ増えると気づく", copyDiff(copyB, now((kv) => { kv["sekitsui.world.v2"] = "x"; })).join() === "sekitsui.world.v2（増えた）");
ok("写し: キーが1つ無くなると気づく", copyDiff(copyB, now((kv) => { delete kv[KEYS.portal]; })).join() === `${KEYS.portal}（無くなった）`);
ok("写し: キーの名前だけ変わると、無くなったと増えたの両方を出す", copyDiff(copyB, now((kv) => { kv["sekitsui.dbg2"] = kv["sekitsui.dbg"]; delete kv["sekitsui.dbg"]; })).length === 2);
ok("写し: 空どうしなら違い無し", copyDiff([], []).length === 0);
ok("写し: 空の写しに何か増えると気づく", copyDiff([], [["a", "1"]]).join() === "a（増えた）");
ok("写し: 「__proto__」という名前のキーも見落とさない", copyDiff([["__proto__", "1"]], [["__proto__", "2"]]).join() === "__proto__（値が違う）");

// ---------- 予定の項目の一覧 ----------
const formal = planOf(sizesOf(null));
ok("一覧: 正式な回は71件で、重複が無い", formal.length === 71 && new Set(formal).size === 71, String(formal.length));
ok("一覧: 検査の確認2件・状態ごとに17件・開き直しは最後の「無し」に1件", formal.filter((n) => n.startsWith("検査の確認 ")).length === 2 && (["大", "中", "小"] as Size[]).every((s) => formal.filter((n) => n.startsWith(tagOf(s))).length === 17) && formal.filter((n) => n.startsWith(tagOf("無し"))).length === 18 && formal.filter((n) => n.endsWith(REOPEN)).join() === nameOf("無し", "イ", REOPEN));
ok("一覧: ウに出発点の項目は無い", !formal.some((n) => /ウ 出発点/.test(n)) && formal.filter((n) => n.endsWith(START)).length === 8);
ok("指定: 順番は 大・中・小・無し に直し、知らない名前は捨てる", sizesOf("無し,小").join() === "小,無し" && sizesOf("x").length === 0 && sizesOf("小").join() === "小" && sizesOf("無し").join() === "無し");
ok("一覧: 部分試験は指定した状態だけで、開き直しは指定の最後の状態", planOf(sizesOf("小")).length === 2 + 17 + 1 && planOf(sizesOf("小")).includes(nameOf("小", "イ", REOPEN)) && planOf([]).length === 2);

// ---------- 結果の当てはめ方 ----------
const seen = (o: Partial<Seen>): Seen => ({ before: true, reached: true, note: "", d3: [], d4: { diff: [] }, d5: [], ...o });
const ms = (o: Partial<Seen>) => marksOf(seen(o)).map(([m]) => m).join("");
ok("当てはめ: 全部期待どおりなら 5つとも合", ms({}) === "合合合合合");
ok("当てはめ: 操作は届いたのに記録が期待と違えば、3 は否", ms({ d3: ["扉の記録が無い"] }) === "合合否合合");
ok("当てはめ: 操作が届かなければ 2・3・4 は不能（記録が無くても否にしない）", ms({ reached: false, note: "扉で街へ戻れない", d3: ["扉の記録が無い"], d4: { diff: ["街に扉が無い"] } }) === "合不能不能不能合");
ok("当てはめ: 操作が届かなくても、旧キーが変われば 5 は否", ms({ reached: false, d5: ["sekitsui.world.v0"] }) === "合不能不能不能否");
ok("当てはめ: 操作の前から期待どおりなら 1・3 は不能（否にしない）", ms({ before: false }) === "不能合不能合合" && ms({ before: false, d3: ["x"] }) === "不能合不能合合");
ok("当てはめ: 開き直した画面が期待と違えば 4 は否、確かめられなければ不能", ms({ d4: { diff: ["街に扉が無い"] } }) === "合合合否合" && ms({ d4: { diff: [], unable: "街の扉へ行けない" } }) === "合合合不能合");
ok("当てはめ: 不能の理由に、操作の経過が入る", marksOf(seen({ reached: false, note: "最後の14手: 28,29" }))[1][1].includes("最後の14手"));
const pm = (p: Partial<Parameters<typeof probeMark>[0]>) => probeMark({ start: null, pad: 100, reached: true, note: "", d3: ["潜行の記録が無い"], kept: "潜行の記録は無くなった", ...p })[0];
ok("検査の確認: 詰め物が入り、操作が届き、3 が否を出せば合", pm({}) === "合");
ok("検査の確認: 操作は届いたのに 3 が否を出さなければ否", pm({ d3: [] }) === "否");
ok("検査の確認: 詰め物が1文字も入らなければ、操作が届いていても不能（3 が否を出さなくても否にしない）", pm({ pad: 0 }) === "不能" && pm({ pad: 0, d3: [] }) === "不能");
ok("検査の確認: 出発点が入らない・操作が届かないは不能", pm({ start: "出発点の記録が入らない" }) === "不能" && pm({ reached: false }) === "不能" && pm({ reached: false, d3: [] }) === "不能");

// ---------- 判定 ----------
const items = (f: (name: string) => Mark): Item[] => formal.map((name) => ({ name, mark: f(name), detail: "" }));
const allOk = items(() => "合");
ok("判定: 全部が合なら合格。否が1つでもあれば不合格。否が無く不能があれば判定不能", verdictOf(allOk) === "合格" && verdictOf(items((n) => (n === formal[5] ? "否" : n === formal[6] ? "不能" : "合"))) === "不合格" && verdictOf(items((n) => (n === formal[6] ? "不能" : "合"))) === "判定不能" && verdictOf([]) === "判定不能");
ok("判定: 名前が予定と過不足なく同じときだけ、そろっている", complete(formal, allOk) && !complete(formal, allOk.slice(1)) && !complete(formal, [...allOk, allOk[0]]) && !complete(formal, [...allOk.slice(1), { name: "旧キー大・ア 出発点の別名", mark: "否", detail: "" }]));
{ // 設計書の例（Safari の数え方をまねた上限の見込み）: 大は出発点が否で残りが不能、中は イ の 3・4 が否で ウ が不能、小と無しは全部が合
  const ex = items((n) => (n.startsWith(tagOf("大")) ? (n.endsWith(START) ? "否" : "不能") : n.startsWith(tagOf("中")) ? (/イ [34] /.test(n) ? "否" : / ウ |・ウ /.test(n) ? "不能" : "合") : "合"));
  const s = summarize({ kind: "正式", ended: true, sizes: sizesOf(null), plan: formal, items: ex });
  ok("例: 71件そろい、合47・否4・不能20。大と中は不合格、小と無しは合格、全体は不合格", s.formal && s.total.合 === 47 && s.total.否 === 4 && s.total.不能 === 20 && s.bySize.map((b) => b.verdict).join() === "不合格,不合格,合格,合格" && s.overall === "不合格" && s.probesOk, JSON.stringify([s.total, s.bySize.map((b) => b.verdict)]));
  const text = reportOf({ kind: "正式", ended: true, sizes: sizesOf(null), plan: formal, items: ex });
  ok("例: 結果の文に、全体と状態ごとの判定が出る", /全体 不合格/.test(text) && /旧キー無し: 合格/.test(text) && /旧キー大: 不合格/.test(text) && !/関門には使えない/.test(text), text);
}
{ // 検査の確認が合でない回
  const ex = items((n) => (n === probeName("ア") ? "不能" : "合")), r = { kind: "正式" as const, ended: true, sizes: sizesOf(null), plan: formal, items: ex };
  ok("検査の確認が不能: 状態ごとの判定は出るが、関門には使えないと添える。全体は判定不能", !summarize(r).probesOk && summarize(r).overall === "判定不能" && summarize(r).bySize.every((b) => b.verdict === "合格") && (reportOf(r).match(/関門には使えない/g) ?? []).length === 4, reportOf(r));
}
{ // 中断した回: 残りを同じ名前の不能で埋めると、一覧はそろう
  const some = allOk.slice(0, 30), filled = fillRest(formal, some, "表に無い名前のキーがある"), r = { kind: "正式" as const, ended: true, sizes: sizesOf(null), plan: formal, items: filled, reason: "表に無い名前のキーがある" };
  ok("中断: 残りを不能で埋めると71件そろい、合格にはならない", complete(formal, filled) && filled.filter((i) => i.mark === "不能").length === 41 && summarize(r).overall === "判定不能" && /中断: /.test(reportOf(r)));
  ok("中断: 経路を1つだけ埋めることもできる", fillRest(formal, some, "x", (n) => n.startsWith(`${tagOf("無し")}ウ `)).length === 35);
}
{ // 正式として扱わない回には、合格・不合格の語を使わない
  const part = planOf(sizesOf("無し")), pi = part.map((name) => ({ name, mark: "合" as Mark, detail: "" }));
  const t1 = reportOf({ kind: "部分", ended: true, sizes: sizesOf("無し"), plan: part, items: pi });
  const t2 = reportOf({ kind: "部分", ended: true, sizes: sizesOf("無し"), plan: part, items: pi.map((i, k) => (k === 3 ? { ...i, mark: "否" as Mark } : i)) });
  const t3 = reportOf({ kind: "正式", ended: true, sizes: sizesOf(null), plan: formal, items: allOk.slice(1) });
  const t4 = reportOf({ kind: "正式", ended: false, sizes: sizesOf(null), plan: formal, items: allOk });
  ok("部分試験: 全部が合でも否があっても、合格・不合格の語が出ない", [t1, t2].every((t) => !/合格|不合格/.test(t) && /部分試験（合否ではない）/.test(t)), t1 + "\n" + t2);
  ok("正式でも、項目が欠けた回と終わっていない回には、合格・不合格の語が出ない", [t3, t4].every((t) => !/合格|不合格/.test(t)), t3 + "\n" + t4);
  { // 終わったことを控えに確定できていない回は、71件が全部合でも、判定を持たない（画面にも __capacity にも出さない）
    const s = summarize({ kind: "正式", ended: false, sizes: sizesOf(null), plan: formal, items: allOk });
    ok("正式で全部が合でも、終わっていない回は、判定を持たない（全体も状態ごとも null）", !s.formal && s.complete && s.overall === null && s.bySize.every((b) => b.verdict === null) && s.total.合 === 71 && /控えに確定できていない/.test(t4), JSON.stringify(s.bySize) + "\n" + t4);
    const p = summarize({ kind: "部分", ended: true, sizes: sizesOf("無し"), plan: part, items: pi });
    ok("部分試験も、判定を持たない", p.overall === null && p.bySize.every((b) => b.verdict === null));
  }
  ok("正式で全部が合なら、全体も状態ごとも合格", /全体 合格/.test(reportOf({ kind: "正式", ended: true, sizes: sizesOf(null), plan: formal, items: allOk })));
}
ok("名前: 経路の5項目は §11.2 の番号どおり", STEPS.map((s) => s[0]).join("") === "12345");

console.log(`\n=== judge-check：${pass}/${pass + fails.length} pass ===`);
process.exit(fails.length ? 1 : 0);
