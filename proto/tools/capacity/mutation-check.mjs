// 容量確認の道具の決まりを、1つずつわざと外して、試験が落ちることを確かめる（設計書 §11.7 の 11）。
//   道具のファイルを一時的に書き換えて試験を走らせ、終わったら元へ戻す（途中で止めたときも戻す）。作業ツリーをほかに触っていないときに使う。
// 実行: PW_CHROMIUM=<chromium> node tools/capacity/mutation-check.mjs [--only P2a,P7a]
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url)), ROOT = join(DIR, "..", "..");
const ONLY = (() => { const i = process.argv.indexOf("--only"); return i < 0 ? null : process.argv[i + 1].split(","); })();
const NODE = ["--experimental-strip-types", "--no-warnings"];
/** id・外す決まり・ファイル・置き換え（前 → 後）・走らせる試験（judge＝judge-check.ts、それ以外は e2e-capacity.mjs の --only）。 */
const M = [
  ["P1a", "記憶域が空でなくても始める", "page.ts", 'if (keysNow().length) return show("blocked", `この配信元の記憶域が空ではありません', 'if (false) return show("blocked", `この配信元の記憶域が空ではありません', "P1"],
  ["P1b", "以前の回の控えがあっても始める（P4）", "page.ts", "if ((await loadRun()) !== undefined || (await loadOld()) !== undefined) return show(", "if (false) return show(", "P4"],
  ["P2a", "開き直したあと、写しと比べない", "page.ts", "diff = copy ? copyDiff(copy, copyNow()) :", "diff = copy ? [] :", "P2-1,P2-3"],
  ["P2b", "値を比べず、キーの名前だけ比べる", "judge.ts", "else if (is.get(k) !== v) out.push(`${k}（値が違う）`);", "", "judge,P2-2"],
  ["P2c", "照合中を控えへ書かずに比べる", "page.ts", 'try { await save(r); } catch (e) { return show("reopen-blocked"', 'try { } catch (e) { return show("reopen-blocked"', "P2-5,P2-6"],
  ["P2d", "違ったときに、記憶域を片付ける", "page.ts", "  if (diff.length) { // 4.", "  if (diff.length) { LS.clear(); // 4.", "P2-1"],
  ["P2e", "違ったあとも、枠を開いて続ける", "page.ts", "    return settle(r, \"halted\");\n  }\n  // 3.", "  }\n  // 3.", "P2-4"],
  ["P3a", "表に無い名前のキーがあっても消して進む", "setup.ts", "if (unknown.length) throw new Foreign(", "if (false) throw new Foreign(", "P3"],
  ["P3b", "名前の表でなく、全部を消す", "setup.ts", "  if (unknown.length) throw new Foreign(", "  if (unknown.length) LS.clear();\n  if (false) throw new Foreign(", "P3"],
  ["P4a", "完了した回の配信元を、始められる表示にする", "page.ts", "    if (ended(r)) return result(r, r.stage);", "    if (ended(r)) { go.disabled = false; return show(\"idle\", \"まだ始めていません。\"); }", "P4"],
  ["P5a", "部分試験を正式として扱う", "page.ts", 'kind: location.search ? "部分" : "正式"', 'kind: "正式"', "P2-6"],
  ["P5b", "項目がそろわなくても合否を出す", "plan.ts", 'const formal = r.kind === "正式" && r.ended && whole;', "const formal = r.ended;", "judge,P5-1"],
  ["P5c", "出発点が入らないとき、残りを不能で埋めない", "page.ts", '  if (why) { skip((n) => STEPS.some((st) => n === nameOf(c.size, route, st)), "出発点が入らないので、実施していない"); return null; }', "  if (why) return null;", "P5-2"],
  ["P5d", "検査の確認が合でなくても、ただし書きを付けない", "plan.ts", '${s.probesOk ? "" : "　※検査の確認が合でないので、関門には使えない"}', "", "judge,P5-4"],
  ["P5e", "検査の確認で、操作が届かなくても否にする", "plan.ts", "  if (!p.reached) return [\"不能\", `操作が届かなかったので、保存が入らないことを確かめられない（${p.note}）`];\n", "", "judge,P5-4"],
  ["P5f", "イ の 3 が合でなくてもウを行う", "page.ts", '  if (b3 === "合") record(c, "ウ", await routeC(c));', '  if (true) record(c, "ウ", await routeC(c));', "P8-1"],
  ["P6a", "閉じる前の操作の記録を、開き直したあとに出さない", "page.ts", "  for (const n of saved.notes) say(n); // 閉じる前の記録", "", "P6"],
  ["P6b", "歩けなかった理由に、経過を入れない", "game.ts", "（送ったキー ${sent}回・最後の14手: ${trace.join(\"／\") || \"なし\"}・閉じた窓 ${closed}回・避けた升 ${[...blocked].join(\" \") || \"なし\"}・場面 ${view().st?.mode}・扉の記録 ${doorRecorded() ? \"有り\" : \"無し\"}${where ? `・止まった所 ${where}` : \"\"}）", "", "P6"],
  ["P6c", "効かなかったときの送り直しを、手に数えず、履歴にも書かない", "game.ts", "      const hit = await send(mv.key);\n", "      const hit = again ? await stepUntil(mv.key, () => false) : await send(mv.key);\n", "P6"],
  ["P6d", "効かなかった手を、履歴に書かない", "game.ts", "      trace.push(`${x},${y}${MARK[name] ?? name}", "      if (hit) trace.push(`${x},${y}${MARK[name] ?? name}", "P6"],
  ["P6e", "履歴に、送る前の升ではなく、送ったあとの升を書く", "game.ts", "      trace.push(`${x},${y}${MARK[name] ?? name}", "      trace.push(`${townAt().join(\",\")}${MARK[name] ?? name}", "P8-4"],
  ["P6f", "離れるための手を、数えず、履歴にも書かない", "game.ts", "if (mv) { await moveOne(mv); away++; continue; }", "if (mv) { await stepUntil(mv.key, () => false, 250); continue; }", "P8-4"],
  ["P6g", "送ったキーを数えない", "game.ts", "      sent++;\n      key(name);\n", "      key(name);\n", "P6"],
  ["P6h", "上限を、着いたかより先に見る（最後に許された手で着いた回を、不能にする）", "game.ts", "        if (doorSheet()) return { door: `${v.head} ${v.text}`, sent, trace: [...trace] }; // 1. 着いたかを、上限より先に見る\n        { const why = over(); if (why) return fail(why, \"周の初め\"); } // 2. 上限に達していれば、新しい入力も待ちも始めない\n", "        { const why = over(); if (why) return fail(why, \"周の初め\"); } // 2. 上限に達していれば、新しい入力も待ちも始めない\n        if (doorSheet()) return { door: `${v.head} ${v.text}`, sent, trace: [...trace] }; // 1. 着いたかを、上限より先に見る\n", "P6-3"],
  ["P6i", "待ちを、残り時間で打ち切らない", "game.ts", "waitMs = Math.min(L.wait, left());", "waitMs = L.wait;", "P6-3"],
  ["P6j", "時間切れのあとに、待ち始める", "game.ts", "        { const why = over(); if (why) return fail(why, \"周の初め\"); } // 2. 上限に達していれば、新しい入力も待ちも始めない\n", "        { const why = leaving ? null : over(); if (why) return fail(why, \"周の初め\"); } // 2. 上限に達していれば、新しい入力も待ちも始めない\n", "P6-3"],
  ["P6k", "窓の釦を押す直前に、上限を見ない", "game.ts", "      { const why = overTime(); if (why) throw new Halt(why, \"窓の釦を押す直前\"); }\n", "", "P6-3"],
  ["P6l", "離れるための手の上限を見ない", "game.ts", "if (!far(...townAt()) && away < L.away) {", "if (!far(...townAt())) {", "P6-3"],
  ["P6m", "「離れた・離れられなかった」を、離れるのをやめた理由で書く", "game.ts", "const isFar = far(...townAt()), waitMs", "const isFar = far(...townAt()) && away < L.away, waitMs", "P6-3"],
  ["P6n", "歩く操作の時間を、壁時計で測る", "game.ts", "    const now = () => performance.now();\n", "    const now = () => Date.now();\n", "P6-3"],
  ["P6o", "確認のページが、URL に書かれた上限を歩く操作へ渡す", "page.ts", "    const w = await game.walkToTownDoor();\n    if (\"fail\" in w) { if (w.fail === \"no-record\")", "    const w = await game.walkToTownDoor({ sends: Number(new URLSearchParams(location.search).get(\"sends\") ?? 260) });\n    if (\"fail\" in w) { if (w.fail === \"no-record\")", "P6-4"],
  ["P7a", "取引の完了を待たず、要求の成功で進む", "page.ts", "t.oncomplete = () => res(q.result);", "q.onsuccess = () => res(q.result);", "P7-1,P7-2"],
  ["P7b", "控えの書き込みに失敗しても進む", "page.ts", 'catch (e) { throw new SaveFail((e as Error)?.message || "書き込めない"); }', "catch (e) { /* 進む */ }", "P7-2,P7-3,P7-4"],
  ["P7c", "完了・中断を書けなくても、書けたものとして表示する", "page.ts", '  try { await save({ ...r, stage }); } catch (e) { return result(r, "save-failed", unsaved((e as Error).message)); }', "  try { await save({ ...r, stage }); } catch (e) { /* 進む */ }", "P7-5,P7-6,P7-7"],
  ["P7d", "控えへ書き終える前に、回を「終わった」ことにする（書けなくても正式な結果が出る）", "page.ts", "  r.notes = lines;\n  try { await save({ ...r, stage }); }", "  r.notes = lines; r.stage = stage;\n  try { await save({ ...r, stage }); }", "P7-6,P7-7"],
  ["P7e", "正式として扱えない回にも、判定を持たせる", "plan.ts", "overall: formal ? verdictOf(r.items) : null,", "overall: verdictOf(r.items),", "judge,P7-6"],
  ["P8a", "扉の記録はあるのに着けないとき、否にする", "page.ts", "throw new Unreached(w.note); }", "return [w.note]; }", "P6"],
  ["P8b", "操作が届かないとき、3 を否にする", "plan.ts", '!o.reached ? ["不能", "操作が届かなかったので、保存の結果を確かめられない"] : !o.before', "!o.before", "judge,P8-1"],
  ["P8c", "扉の記録が無いのに、不能にする", "page.ts", 'if (w.fail === "no-record") return [`街に扉が無い（${w.note}）`]; ', "", "P8-2"],
  ["P8d", "扉の字が見えなければ、扉が無いと決める", "game.ts", 'if (!doorRecorded()) return { fail: "no-record", note: "記憶域に、扉の記録か世界の扉の印が無い" };', 'if (true) return { fail: "no-record", note: "扉の字が見えない" };', "P8-3"],
  ["P8e", "待つ操作が届いたかを見ない（手番が進まなくても、記録で判定する）", "page.ts", '  if (!(await game.waitTurn())) throw new Unreached("1手待つ操作が届かない（ゲームの中の手番が進まない）");', "  await game.waitTurn();", "P8-5"],
  ["P8f", "手番が進んだかを、ゲームの中でなく、記憶域の記録で見る", "game.ts", "const turnsLive = (): number => gw().__hazTest?.wanderState?.().turns ?? -1;", "const turnsLive = (): number => turnsSaved();", "P8-6"],
  ["P8g", "固定試験で、始まりの記録の自分の升を決めない（開始位置の固定を外す）", "walk.ts", "    o.world.town.pos = { x: at[0], y: at[1] };\n", "", "P8-4"],
  ["並行a", "鍵を持たないページでも、釦を押せば始める", "page.ts", "  if (!held) return; // 鍵", "  // 鍵", "並行"],
  ["並行b", "Web Locks が無くても進む", "page.ts", "  if (!locks) return res(false);", "  if (!locks) return res(true);", "並行"],
  ["並行c", "鍵を取れなくても進む", "page.ts", "res(!!l); return l ?", "res(true); return l ?", "並行"],
  ["並行d", "歩く操作の繰り返しのページを、確認のページと同じ配信に載せる", "serve.mjs", '  const [html, src] = walk ? ["walk.html", "walk"] : ["index.html", "page"]; // どちらか一方だけ', '  const [html, src] = walk ? ["walk.html", "walk"] : ["index.html", "page"];\n  { const [h, s] = walk ? ["index.html", "page"] : ["walk.html", "walk"]; cpSync(join(ROOT, "tools", "capacity", h), join(TMP, "capacity", h)); bundle(`tools/capacity/${s}.ts`, join(TMP, "capacity", `${s}.js`)); }', "並行 歩く"],
  ["落a", "実行中・照合中の控えがある配信元で、続きを行う", "page.ts", '    if (r.stage === "await-reopen") return afterReopen(r);', "    if (!ended(r)) return afterReopen(r);", "落ちる地点,P7-4"],
  ["照合a", "同じ名前で値だけ違うキーに気づかない（増えた・無くなっただけを見る）", "judge.ts", "if (!is.has(k)) out.push(`${k}（無くなった）`); else if (is.get(k) !== v) out.push(`${k}（値が違う）`);", "if (!is.has(k)) out.push(`${k}（無くなった）`);", "judge"],
  ["照合b", "増えたキーに気づかない", "judge.ts", "  for (const k of is.keys()) if (!was.has(k)) out.push(`${k}（増えた）`);\n", "", "judge,P2-3"],
];
const run = (what) => what === "judge"
  ? spawnSync("node", [...NODE, "tools/capacity/judge-check.ts"], { cwd: ROOT, encoding: "utf8" })
  : spawnSync("node", [...NODE, "tools/capacity/e2e-capacity.mjs", "--only", what], { cwd: ROOT, encoding: "utf8", env: process.env });
let good = 0; const bad = [];
for (const [id, what, file, from, to, tests] of M) {
  if (ONLY && !ONLY.includes(id)) continue;
  const path = join(DIR, file), orig = readFileSync(path, "utf8");
  if (orig.split(from).length !== 2) { bad.push(id); console.log(`❌ ${id} ${what}: 置き換える文面が ${file} に${orig.includes(from) ? "2つ以上ある" : "無い"}`); continue; }
  const fell = [];
  try {
    writeFileSync(path, orig.replace(from, to));
    for (const t of tests.split(",")) { // 走らせる試験ごとに、落ちたかを見る（どれも落ちること）
      const r = run(t), out = `${r.stdout}${r.stderr}`, lines = out.split("\n").filter((l) => l.startsWith("❌") || /^not ok|✗/.test(l));
      fell.push({ t, ok: r.status !== 0 && lines.length > 0, first: lines[0] ?? out.trim().split("\n").slice(-1)[0] });
    }
  } finally { writeFileSync(path, orig); }
  const all = fell.every((f) => f.ok);
  if (all) good++; else bad.push(id);
  console.log(`${all ? "✅" : "❌"} ${id} ${what}（${file}）`);
  for (const f of fell) console.log(`     ${f.ok ? "落ちた" : "落ちない"}: ${f.t}  ${String(f.first).slice(0, 110)}`);
}
console.log(`\n=== mutation-check：${good}/${good + bad.length} の決まりで、外すと試験が落ちた ===`);
for (const b of bad) console.log("  ❌ " + b);
process.exit(bad.length ? 1 : 0);
