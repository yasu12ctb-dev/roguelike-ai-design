// 容量確認のページそのものを、手元の Chromium で通す（設計書 docs/stage-1-foundation-design.md §11.7 の 11 の表）。
//   道具の確認であって、容量の合否ではない。試験ごとに使い捨ての画面（記憶域が空で始まる）を作る。
//   A 正式な回・Chromium の上限のまま／B 正式な回・Safari の数え方をまねた上限（実機で起こるはずの結果の見込み）
//   P1〜P8・並行・落ちる地点 は、壊れ方を試験の側で作って、道具が決まりどおりに止まることを見る。
// 実行: PW_CHROMIUM=<chromium> node --experimental-strip-types --no-warnings tools/capacity/e2e-capacity.mjs [--only A,P2]
import { chromium } from "playwright";
import { start } from "./serve.mjs";
import { abortPut, deadDiveRight, deadWaitKey, dropDoorAt, jumpClock, noLocks, noWrites, pinClock, refuseDiveAfterWait, refuseStartAtMid, safariQuota, townKeys } from "./e2e-lib.mjs";
import { REOPEN, START, STEPS, nameOf, planOf, probeName, sizesOf, tagOf } from "./plan.ts";
import { KEYS, decodeDive, encodeDive, encodeWorld, openWorld } from "../../src/save-format.ts";

const EXEC = process.env.PW_CHROMIUM || process.env.EXEC || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const ONLY = (() => { const i = process.argv.indexOf("--only"); return i < 0 ? null : process.argv[i + 1].split(","); })();
/** 住人が、帰還の扉の升に立って始まる時計の値（find-pin.mjs で探した。扉の隣に自分が居ても居なくても、この値で扉の字が隠れる）。 */
const PIN = 76;
/** 固定試験で、開き直したときに自分が居る升（扉の升 28,30 の真上。find-pin.mjs --at 28,29 で、PIN の値のまま扉の字が隠れることを確かめた）。
 *  住人の置かれ方は、時計と、世界の年代記の行数で決まる。歩く途中で住人にぶつかると年代記が増えるので、毎回同じ記録へ戻してから開き直す（walk.ts の at）。 */
const BESIDE = "28,29";
let pass = 0; const fails = [];
const ok = (name, cond, extra = "") => { if (cond) pass++; else fails.push(name); console.log(`${cond ? "✅" : "❌"} ${name}${!cond && extra ? "\n   " + String(extra).slice(0, 1500) : ""}`); };
const srv = await start();
const browser = await chromium.launch({ headless: true, executablePath: EXEC, args: ["--no-sandbox"] });
const FORMAL = planOf(sizesOf(null));
const Q = (sizes) => `?sizes=${encodeURIComponent(sizes)}`, H = (spec) => `#abort=${encodeURIComponent(JSON.stringify(spec))}`;
const END = ["await-reopen", "done", "halted", "save-failed", "blocked", "error", "stalled", "reopen-blocked", "locked", "old", "idle"];

/** 使い捨ての画面。init は差し込む細工（[関数, 引数] の並び）。 */
async function device(init = []) {
  const ctx = await browser.newContext({ viewport: { width: 480, height: 1500 }, serviceWorkers: "block" });
  for (const [fn, arg] of init) await ctx.addInitScript(fn, arg);
  const errors = [], loads = { n: 0 };
  ctx.on("request", (r) => { if (r.url().includes("/new/index.html")) loads.n++; });
  /** ページを開いて、最初の表示が出るまで待つ。 */
  const open = async (tail = "") => { const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(e.message)); await p.goto(srv.url + tail); await p.waitForFunction(() => window.__capacity); return p; };
  return { ctx, errors, loads, open, close: () => ctx.close() };
}
const settled = (p, stages = END.filter((s) => s !== "idle")) => p.waitForFunction((ss) => window.__capacity && ss.includes(window.__capacity.stage), stages, { timeout: 900000 });
/** 記憶域の全部のキーの、長さと指紋（値そのものは大きいので運ばない）。1文字でも変われば変わる。 */
const stored = (p) => p.evaluate(() => { const h = (s) => { let x = 0x811c9dc5; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193); } return `${s.length}:${x >>> 0}`; }; return Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).sort().map((k) => [k, h(localStorage.getItem(k))])); });
/** 控え（IndexedDB）。run はいまの形式、state は旧い形式。写しは大きいので、有無だけ運ぶ。 */
const control = (p) => p.evaluate(() => new Promise((res, rej) => {
  const q = indexedDB.open("capacity-check", 1); q.onupgradeneeded = () => q.result.createObjectStore("kv"); q.onerror = () => rej(q.error);
  q.onsuccess = () => { const s = q.result.transaction("kv", "readonly").objectStore("kv"), a = s.get("run"), b = s.get("state"); b.onsuccess = () => { const r = a.result; q.result.close(); res({ run: r ? { ...r, copy: r.copy ? r.copy.length : undefined } : null, old: b.result ?? null }); }; };
}));
const seen = async (p) => ({ ...(await p.evaluate(() => ({ ...window.__capacity, log: document.querySelector("#log").textContent, frame: document.querySelector("#game").getAttribute("src"), goOff: document.querySelector("#go").disabled }))), ls: await stored(p), ctl: await control(p) });
const start_ = async (d, tail = "", stages) => { const p = await d.open(tail); await p.click("#go"); await settled(p, stages); return p; };
/** アプリを完全に閉じて開き直す（ページを閉じ、同じ画面で開き直す）。 */
const reopen = async (d, p, tail = "") => { await p.close(); const q = await d.open(tail); await settled(q, END); return q; }; // 開いた直後の「まだ始めていません」でも待ち終える
const mk = (s, name) => (s.items ?? []).find((i) => i.name === name)?.mark;
const marks = (s, re) => (s.items ?? []).filter((i) => re.test(i.name)).map((i) => i.mark).join("");
const names = (s, mark) => (s.items ?? []).filter((i) => i.mark === mark).map((i) => `${i.name}${i.detail ? "（" + i.detail.slice(0, 160) + "）" : ""}`);
const whole = (s, plan) => { const ns = (s.items ?? []).map((i) => i.name); return ns.length === plan.length && new Set(ns).size === ns.length && plan.every((n) => ns.includes(n)); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** 歩けなかった理由の文から、道具が書いた「送ったキーの回数」「最後の14手」「閉じた窓の回数」「避けた升」を取り出す。 */
const walkNote = (s) => { const m = /([^:：（]*)（送ったキー (\d+)回・最後の14手: (.*?)・閉じた窓 (\d+)回・避けた升 (.*?)・場面 /.exec(s); return m && { why: m[1].trim(), sent: +m[2], trace: m[3] === "なし" ? [] : m[3].split("／"), closed: +m[4], blocked: m[5] }; };
const KEYMARK = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", y: "↖", u: "↗", b: "↙", n: "↘" };
/** 1回の歩く操作について、道具が書いた回数（sent）・履歴（trace）を、その間に実際に送られたキー（seg）と突き合わせる。合わない点を返す（無ければ空）。
 *  見るのは、回数／履歴の件数／履歴の升とキーが、実際の最後の14個と同じか／履歴の結果（着いた升・×）が、次の手の升とつながるか。 */
const walkBad = (seg, n, tag = "") => {
  const bad = [], real = seg.slice(-14).map((k) => `${k.at}${KEYMARK[k.key] ?? k.key}`), told = n.trace.map((e) => /^(\d+,\d+)(.)(.*)$/u.exec(e) ?? []);
  if (seg.length !== n.sent) bad.push(`${tag}実際に送られたキー ${seg.length}個に対して、道具が書いた回数は ${n.sent}回`);
  if (n.trace.length !== Math.min(14, n.sent)) bad.push(`${tag}送ったキー ${n.sent}回に対して、履歴が ${n.trace.length}件`);
  if (!same(real, told.map((m) => `${m[1]}${m[2]}`))) bad.push(`${tag}履歴 ${n.trace.join(" ")} ／ 実際 ${real.join(" ")}`);
  told.forEach((m, j) => { const next = told[j + 1]?.[1], to = m[3] === "×" ? m[1] : /^\d+,\d+$/.test(m[3]) ? m[3] : null; if (next && to && next !== to) bad.push(`${tag}履歴の ${j + 1}件目（${n.trace[j]}）の結果が、次の手の升（${next}）とつながらない`); });
  return bad;
};
/** notes は、歩けなかった回の理由を、起きた順に並べたもの。歩けた回が混ざらないときにだけ使う（歩けた回の回数は、記録の行に出ない）。 */
const walkMismatch = (notes, keys) => {
  const bad = []; let at = 0;
  notes.forEach((n, i) => { bad.push(...walkBad(keys.slice(at, at + n.sent), n, `${i + 1}回目: `)); at += n.sent; });
  if (!notes.length) bad.push("歩けなかった回の理由が無い");
  if (at !== keys.length) bad.push(`実際に送られたキー ${keys.length}個に対して、道具が書いた回数の合計は ${at}回`);
  return bad;
};
const walkLines = (log) => log.split("\n").filter((l) => /街の扉: .*送ったキー/.test(l)).map(walkNote);
/** 歩く操作の繰り返しのページ（確認のページと別の、使い捨ての配信）を1回通して、結果と、街で実際に送られたキーを返す。 */
const walkRun = async (init, query) => {
  const ws = await start({ walk: true });
  const e = await browser.newContext({ viewport: { width: 480, height: 1500 }, serviceWorkers: "block" }); for (const [fn, arg] of init) await e.addInitScript(fn, arg);
  const w = await e.newPage(); await w.goto(`${ws.url}walk.html?${query}`); await w.waitForFunction(() => ["done", "blocked", "error"].includes(window.__walk?.stage), null, { timeout: 300000 });
  const r = await w.evaluate(() => ({ ...window.__walk, keys: window.__townKeys ?? [], clicks: window.__sheetClicks ?? [], jumpAt: window.__jumpAt ?? null, log: document.querySelector("#log").textContent.split("\n").filter(Boolean) }));
  await e.close(); ws.close(); return r;
};
/** 歩く操作を1回だけ行った walkRun の結果から、その歩く操作の間（始めてから返るまで）に実際に送られたキーと押された窓の釦、理由、記録の行を取り出す。
 *  歩く操作が返ったあとの後処理（残った窓を閉じる）は、時点で除く。 */
const walkOne = (r) => {
  const sp = r.spans?.[0] ?? { from: 0, to: 0 }, inSpan = (e) => e.load >= 2 && e.t >= sp.from && e.t <= sp.to;
  const keys = (r.keys ?? []).filter(inSpan), clicks = (r.clicks ?? []).filter(inSpan), note = r.fails?.[0]?.note ?? "", n = walkNote(note);
  return { keys, seq: keys.map((k) => `${k.at}${KEYMARK[k.key] ?? k.key}`), clicks, clicksAfterJump: r.jumpAt === null ? null : clicks.filter((c) => c.t > r.jumpAt).length, note, n, where: /・止まった所 ([^・）]+)）/.exec(note)?.[1] ?? "", took: sp.to - sp.from, w: r.walks?.[0] ?? null,
    waitLine: (r.log ?? []).find((l) => /秒まで待つ/.test(l)) ?? "", waited: (r.log ?? []).filter((l) => /秒まで待つ|扉の字が出た|待っても扉の字が出ない/.test(l)) };
};
const want = (tag) => !ONLY || ONLY.some((o) => tag.startsWith(o));
const section = async (tag, f) => { if (!want(tag)) return; const t0 = Date.now(); console.log(`── ${tag}`); try { await f(); } catch (e) { ok(`${tag}: 途中で止まった: ${e.message}`, false, e.stack?.split("\n").slice(1, 3).join(" ")); } console.log(`   （${Math.round((Date.now() - t0) / 1000)} 秒）`); };
/** 釦を押して、閉じて開き直すところまで（?sizes=無し の部分試験）。 */
const toReopen = async (d, tail = Q("無し")) => { const p = await start_(d, tail); const s = await seen(p); if (s.stage !== "await-reopen") throw new Error(`開き直し待ちにならない（${s.stage}: ${s.text}）`); return p; };

try {
  // ---------- A・B 正式な回 ----------
  await section("A 正式な回（Chromium の上限）", async () => {
    const d = await device(); let p = await start_(d); const mid = await seen(p);
    ok("A 最後の「無し」のイのあとで止まり、閉じて開き直すのを待つ。控えは開き直し待ちで、写しがある", mid.stage === "await-reopen" && mid.ctl.run?.stage === "await-reopen" && mid.ctl.run.copy > 0 && mid.frame === "about:blank", mid.text);
    p = await reopen(d, p); const a = await seen(p); console.log(a.text.split("\n").map((l) => "   " + l).join("\n"));
    ok("A 最後まで進む。上限は約524万文字", a.stage === "done" && a.limit > 5_000_000 && a.limit < 5_400_000, `${a.stage} ${a.limit}`);
    ok("A 項目の名前が、予定の71件と過不足なく同じ", whole(a, FORMAL) && FORMAL.length === 71 && a.summary.formal, String(a.items?.length));
    ok("A 71件とも合で、全体も4つの状態も合格。検査の確認は2つとも合", a.summary.overall === "合格" && a.summary.bySize.every((b) => b.verdict === "合格") && a.summary.probesOk && /全体 合格/.test(a.text), [...names(a, "否"), ...names(a, "不能")].join("\n   "));
    ok("A ページの例外が無い", d.errors.length === 0, d.errors.join(" / "));
    if (a.items?.some((i) => i.mark !== "合")) console.log("   操作の記録（閉じる前のぶんを含む）:\n" + a.log.split("\n").filter((l) => /街の扉|【否】|【不能】|中断/.test(l)).map((l) => "     " + l).join("\n")); // 失敗の経過
    await d.close();
  });
  await section("B 正式な回（Safari の数え方をまねた上限）", async () => {
    const d = await device([[safariQuota]]); let p = await start_(d); p = await reopen(d, p); const b = await seen(p); console.log(b.text.split("\n").map((l) => "   " + l).join("\n"));
    ok("B 最後まで進む。上限は約262万文字", b.stage === "done" && b.limit > 2_600_000 && b.limit < 2_630_000, `${b.stage} ${b.limit}`);
    ok("B 項目の名前が、予定の71件と過不足なく同じ", whole(b, FORMAL) && b.summary.formal, String(b.items?.length));
    ok("B 検査の確認は2つとも合", b.summary.probesOk, names(b, "不能").join("\n   "));
    ok("B 大は、ア・イ の出発点が否、残りの15件が同じ名前の不能で、不合格", marks(b, /^旧キー大・ア /) === "否" + "不能".repeat(5) && marks(b, /^旧キー大・イ /) === "否" + "不能".repeat(5) && marks(b, /^旧キー大・ウ /) === "不能".repeat(5) && b.summary.bySize[0].verdict === "不合格", marks(b, /^旧キー大・/));
    ok("B 中は、アは全部が合、イ の 3・4 が否、ウ の5件が不能で、不合格", marks(b, /^旧キー中・ア /) === "合合合合合合" && marks(b, /^旧キー中・イ /) === "合合合否否合" && marks(b, /^旧キー中・ウ /) === "不能".repeat(5) && b.summary.bySize[1].verdict === "不合格", marks(b, /^旧キー中・/) + "\n   " + names(b, "否").join("\n   "));
    ok("B 小と無しは全部が合で、合格。全体は不合格", b.summary.bySize[2].verdict === "合格" && b.summary.bySize[3].verdict === "合格" && b.summary.overall === "不合格" && /旧キー無し: 合格/.test(b.text) && /全体 不合格/.test(b.text), JSON.stringify(b.summary.bySize));
    ok("B 合47・否4・不能20（設計書の例と同じ）", same(b.summary.total, { 合: 47, 否: 4, 不能: 20 }), JSON.stringify(b.summary.total));
    console.log("   否: " + names(b, "否").join("\n       "));
    await d.close();
  });

  // ---------- P1・P4 始める条件／以前の結果は許可に使わない ----------
  await section("P1 記憶域が空でない配信元では始めない", async () => {
    for (const [tag, pre] of [["別の世界", { "sekitsui.world.v1": "本物かもしれない世界" }], ["無関係のキー", { unrelated: "ほかの用途の値" }], ["旧い目印と表に無い名前の世界", { "capacity.owner": "1", "sekitsui.world.v2": "次の世代の世界" }]]) {
      const d = await device(); let p = await d.open(); await p.evaluate((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, pre); const before = await stored(p);
      p = await reopen(d, p); const s1 = await seen(p);
      ok(`P1 ${tag}: 開くと「確かめられない記録」と出て、釦が効かない`, s1.stage === "blocked" && s1.goOff, s1.text);
      await p.evaluate(() => { document.querySelector("#go").disabled = false; }); await p.click("#go"); await p.waitForTimeout(500); const s2 = await seen(p);
      ok(`P1 ${tag}: 釦を効くようにして押しても始まらず、値が残り、控えが作られず、ゲームを開かない`, s2.stage === "blocked" && same(s2.ls, before) && s2.ctl.run === null && d.loads.n === 0, JSON.stringify([s2.stage, s2.ls, s2.ctl.run?.stage, d.loads.n]));
      await d.close();
    }
  });
  await section("P4 以前の結果は、何の許可にも使わない", async () => {
    const d = await device(); let p = await start_(d, Q("x")); const done = await seen(p); // 範囲が空の部分試験＝検査の確認だけで完了する
    ok("P4 支度: 検査の確認だけの部分試験が完了する", done.stage === "done" && done.items.length === 2, done.text);
    await p.evaluate(() => { localStorage.clear(); localStorage.setItem("sekitsui.world.v1", "あとから置かれた別の世界"); }); const before = await stored(p); // 試験の支度（道具の外からの書き込み）
    p = await reopen(d, p); const n0 = d.loads.n; const s1 = await seen(p);
    await p.evaluate(() => { document.querySelector("#go").disabled = false; }); await p.click("#go"); await p.waitForTimeout(500); const s2 = await seen(p);
    ok("P4 完了のあと、記憶域に別の世界が置かれても、何も消さず、始めず、ゲームを開かない", s1.stage === "done" && s1.goOff && s2.stage === "blocked" && same(s2.ls, before) && d.loads.n === n0 && s2.ctl.run.stage === "done", JSON.stringify([s1.stage, s2.stage, s2.ls]));
    await p.evaluate(() => localStorage.clear()); p = await reopen(d, p); const s3 = await seen(p);
    await p.evaluate(() => { document.querySelector("#go").disabled = false; }); await p.click("#go"); await p.waitForTimeout(500); const s4 = await seen(p);
    ok("P4 控えだけがある（完了）配信元では、記憶域が空でも始めない", s3.stage === "done" && s4.stage === "blocked" && Object.keys(s4.ls).length === 0 && d.loads.n === n0, JSON.stringify([s3.stage, s4.stage, s4.text]));
    await d.close();
    const e = await device(); p = await e.open();
    await p.evaluate(() => new Promise((res) => { const q = indexedDB.open("capacity-check", 1); q.onupgradeneeded = () => q.result.createObjectStore("kv"); q.onsuccess = () => { const t = q.result.transaction("kv", "readwrite"); t.objectStore("kv").put({ stage: "done", results: [{ name: "旧い結果", ok: true, detail: "" }], limit: 1 }, "state"); t.oncomplete = () => { q.result.close(); res(); }; }; }));
    p = await reopen(e, p); const o1 = await seen(p);
    await p.evaluate(() => { document.querySelector("#go").disabled = false; }); await p.click("#go"); await p.waitForTimeout(500); const o2 = await seen(p);
    ok("P4 旧い形式の結果だけがある配信元では、「旧い形式（合否として扱わない）」と出て、始めない", o1.stage === "old" && o1.goOff && /合否として扱わない/.test(o1.text) && !/合格/.test(o1.text) && o2.stage === "blocked" && o2.ctl.run === null && e.loads.n === 0, JSON.stringify([o1.stage, o1.text, o2.stage]));
    await e.close();
  });

  // ---------- P2 開き直したあとの照合 ----------
  const tampers = [
    ["世界を、潜行回数だけ変えて符号化し直した値へ差し替える", async (p) => { const raw = await p.evaluate((k) => localStorage.getItem(k), KEYS.world), o = openWorld(raw); if (o.state !== "ok") throw new Error("世界が読めない"); o.world.diveCount = (o.world.diveCount ?? 0) + 1; await p.evaluate(([k, v]) => localStorage.setItem(k, v), [KEYS.world, encodeWorld(o.world)]); return raw; }, KEYS.world],
    ["扉の記録の中の1項目（HP）だけ変える", async (p) => { const raw = await p.evaluate((k) => localStorage.getItem(k), KEYS.portal), s = decodeDive("portal", raw); s.hp -= 1; await p.evaluate(([k, v]) => localStorage.setItem(k, v), [KEYS.portal, encodeDive("portal", s)]); return raw; }, KEYS.portal],
    ["キーを1つ足す", async (p) => { await p.evaluate(() => localStorage.setItem("sekitsui.world.v2", "x")); return null; }, "sekitsui.world.v2"],
    ["キーを1つ消す", async (p) => { const raw = await p.evaluate(() => localStorage.getItem("sekitsui.dbg")); await p.evaluate(() => localStorage.removeItem("sekitsui.dbg")); return raw; }, "sekitsui.dbg"],
  ];
  for (const [i, [tag, tamper, key]] of tampers.entries()) await section(`P2-${i + 1} 違いに気づく: ${tag}`, async () => {
    const d = await device(); let p = await toReopen(d); const orig = await stored(p);
    const raw = await tamper(p); const tampered = await stored(p), n0 = d.loads.n;
    ok(`P2-${i + 1} 支度: 記憶域が変わっている`, !same(orig, tampered));
    p = await reopen(d, p); const s = await seen(p);
    ok(`P2-${i + 1} 続けず、控えは中断。記憶域は1文字も変わらず、ゲームを開かない`, s.stage === "halted" && s.ctl.run.stage === "halted" && same(s.ls, tampered) && d.loads.n === n0 && !/new\//.test(s.frame ?? ""), JSON.stringify([s.stage, d.loads.n - n0, s.frame]));
    ok(`P2-${i + 1} 「閉じて開き直しても記憶域が同じ」は否（違ったキーの名前が出る）、そのあとは不能`, mk(s, nameOf("無し", "イ", REOPEN)) === "否" && names(s, "否").join().includes(key) && marks(s, /^旧キー無し・ウ /) === "不能".repeat(5) && !/合格/.test(s.text), names(s, "否").join("\n   ") + "\n   " + marks(s, /^旧キー無し・ウ /));
    if (i < 2) { // 元に戻しても続けない
      await p.evaluate(([k, v]) => localStorage.setItem(k, v), [key, raw]); const back = await stored(p);
      p = await reopen(d, p); const t = await seen(p);
      ok(`P2-${i + 1} 値を元に戻して開き直しても、中断の表示のまま続けず、記憶域は変わらず、ゲームを開かない`, same(back, orig) && t.stage === "halted" && same(t.ls, orig) && d.loads.n === n0 && mk(t, nameOf("無し", "イ", REOPEN)) === "否", JSON.stringify([same(back, orig), t.stage, d.loads.n - n0]));
    }
    await d.close();
  });
  await section("P2-5 中断を控えに書けなかったあと、値を元に戻しても続けない", async () => {
    const d = await device([[abortPut]]); let p = await toReopen(d); const orig = await stored(p), n0 = d.loads.n;
    await p.evaluate(() => localStorage.setItem("sekitsui.dbg", "2")); const tampered = await stored(p);
    p = await reopen(d, p, H({ stage: "halted" })); const s = await seen(p);
    ok("P2-5 中断の書き込みが中止されると、画面に結果と「控えに残せなかった」が出て、控えは照合中のまま。記憶域は変わらない", s.stage === "save-failed" && /控えへの書き込みが終わりませんでした/.test(s.text) && s.ctl.run.stage === "matching" && s.ctl.run.copy === undefined && same(s.ls, tampered) && d.loads.n === n0, JSON.stringify([s.stage, s.ctl.run.stage, s.text]));
    await p.evaluate(() => localStorage.setItem("sekitsui.dbg", "1"));
    p = await reopen(d, p); const t = await seen(p);
    ok("P2-5 値を元に戻して開き直すと「途中で止まった回」で、続けず、合否を出さず、ゲームを開かない", t.stage === "stalled" && /照合の途中/.test(t.text) && t.goOff && same(t.ls, orig) && d.loads.n === n0 && !/合格/.test(t.text), JSON.stringify([t.stage, t.text, d.loads.n - n0]));
    await d.close();
  });
  await section("P2-6 照合中を控えに書けない間は、比べない", async () => {
    const d = await device([[abortPut]]); let p = await toReopen(d); const orig = await stored(p), n0 = d.loads.n;
    p = await reopen(d, p, H({ stage: "matching" })); const s = await seen(p);
    ok("P2-6 照合中の書き込みが中止されると、比べずに止まり、控えは開き直し待ちのまま（写しも残る）。記憶域は変わらず、ゲームを開かない", s.stage === "reopen-blocked" && s.ctl.run.stage === "await-reopen" && s.ctl.run.copy > 0 && same(s.ls, orig) && d.loads.n === n0 && !s.log.includes(REOPEN), JSON.stringify([s.stage, s.ctl.run.stage, s.text]));
    p = await reopen(d, p); const t = await seen(p);
    ok("P2-6 中止をやめて開き直すと、照合へ進み、同じなので続きを行って完了する", t.stage === "done" && mk(t, nameOf("無し", "イ", REOPEN)) === "合" && marks(t, /^旧キー無し・ウ /) === "合".repeat(5) && d.loads.n > n0, t.text);
    ok("P2-6 部分試験の結果には、合格・不合格の語が出ない。項目は予定とそろう", !/合格|不合格/.test(t.text) && /部分試験（合否ではない）/.test(t.text) && whole(t, planOf(sizesOf("無し"))), t.text);
    p = await reopen(d, p, ""); const u = await seen(p); // 指定なしで開き直す
    ok("P5 部分試験の配信元を、指定なしで開き直しても、部分試験の表示のまま", u.stage === "done" && /部分試験（合否ではない）/.test(u.text) && !/合格|不合格/.test(u.text) && u.goOff, u.text);
    ok("P6 閉じる前の操作の記録が、開き直したあとにも表示される", u.log.includes("この端末の上限") && u.log.includes(`【合】${nameOf("無し", "ア", START)}`) && u.log.includes(`【合】${nameOf("無し", "ウ", STEPS[4])}`), u.log.slice(0, 300));
    await d.close();
  });

  // ---------- P3 消すのは決まった名前だけ ----------
  await section("P3 実行中に、表に無い名前のキーが現れる", async () => {
    const d = await device(); const p = await d.open(Q("無し")); await p.click("#go");
    await p.waitForFunction(() => document.querySelector("#log").textContent.includes("── 旧キー"), null, { timeout: 300000 }); // 検査の確認（詰め物で満杯）が済んでから
    await p.evaluate(() => localStorage.setItem("sekitsui.world.v2", "次の世代の世界")); const mine = (await stored(p))["sekitsui.world.v2"]; // 試験の支度（道具の外からの書き込み）
    await settled(p); const s = await seen(p);
    ok("P3 次の支度で止まり（中断）、そのキーの値が残る", s.stage === "halted" && /sekitsui\.world\.v2/.test(s.reason ?? "") && s.ls["sekitsui.world.v2"] === mine && s.frame === "about:blank", JSON.stringify([s.stage, s.reason, s.ls["sekitsui.world.v2"], mine]));
    ok("P3 止まった時点の確認用の記録も消さず、残りの項目は同じ名前の不能で埋まる", Object.keys(s.ls).length > 1 && whole(s, planOf(sizesOf("無し"))) && names(s, "否").length === 0 && s.ctl.run.stage === "halted", JSON.stringify(Object.keys(s.ls)));
    await d.close();
  });

  // ---------- P5 正式な合否は、項目がそろった回にだけ ----------
  await section("P5-1 部分試験（小）", async () => {
    const d = await device(); let p = await toReopen(d, Q("小")); const mid = await seen(p);
    ok("P5-1 開き直しは、指定の最後の状態（小）で1回", mid.stage === "await-reopen" && !/合格|不合格/.test(mid.text));
    p = await reopen(d, p, Q("小")); const s = await seen(p);
    ok("P5-1 ?sizes=小 は最後まで進み、合格・不合格の語が出ない。項目は予定の20件", s.stage === "done" && !/合格|不合格/.test(s.text) && whole(s, planOf(sizesOf("小"))) && s.items.length === 20 && s.items.every((i) => i.mark === "合"), s.text);
    await d.close();
  });
  await section("P5-2 1つの状態の出発点だけが入らない", async () => {
    const d = await device([[refuseStartAtMid]]); let p = await toReopen(d, Q("中,無し")); p = await reopen(d, p); const s = await seen(p);
    ok("P5-2 中は、ア・イ の出発点が否、1〜5 と ウ が同じ名前の不能。無しは全部が合。項目は予定とそろう", s.stage === "done" && marks(s, /^旧キー中・ア /) === "否" + "不能".repeat(5) && marks(s, /^旧キー中・イ /) === "否" + "不能".repeat(5) && marks(s, /^旧キー中・ウ /) === "不能".repeat(5) && /^合+$/.test(marks(s, /^旧キー無し・/)) && whole(s, planOf(sizesOf("中,無し"))), marks(s, /^旧キー中・/) + " " + marks(s, /^旧キー無し・/));
    await d.close();
  });
  await section("P5-3 書き込みを全部断る（正式な回）", async () => {
    const d = await device([[noWrites]]); let p = await start_(d); const mid = await seen(p);
    p = await reopen(d, p); const s = await seen(p);
    ok("P5-3 止まらずに終わり、項目は71件そろい、合格にならない（出発点は否、検査の確認は不能）", mid.stage === "await-reopen" && s.stage === "done" && whole(s, FORMAL) && s.limit === 0 && s.summary.overall === "不合格" && s.summary.bySize.every((b) => b.verdict === "不合格") && !s.summary.probesOk && marks(s, /^検査の確認 /) === "不能不能" && FORMAL.filter((n) => n.endsWith(START)).every((n) => mk(s, n) === "否"), s.text);
    ok("P5-3 検査の確認が合でないので、関門には使えないと添える", (s.text.match(/関門には使えない/g) ?? []).length === 4, s.text);
    await d.close();
  });
  await section("P5-4 検査の確認が不能（正式な回）", async () => {
    const d = await device(); let n = 0;
    await d.ctx.route("**/new/index.html*", (route) => (n++ < 2 ? route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><body></body></html>" }) : route.continue())); // 検査の確認の間だけ、ゲームの読み込みを止める
    let p = await start_(d); p = await reopen(d, p); const s = await seen(p); console.log(s.text.split("\n").slice(0, 6).map((l) => "   " + l).join("\n"));
    ok("P5-4 検査の確認は2つとも不能（操作が届かなかった）。否にはしない", marks(s, /^検査の確認 /) === "不能不能" && (s.items ?? []).filter((i) => /^検査の確認/.test(i.name)).every((i) => /操作が届かなかった/.test(i.detail)), names(s, "不能").join("\n   "));
    ok("P5-4 状態ごとの判定は出るが、「検査の確認が合でないので、関門には使えない」と添える。全体は判定不能", s.stage === "done" && whole(s, FORMAL) && s.summary.bySize.every((b) => b.verdict === "合格") && (s.text.match(/関門には使えない/g) ?? []).length === 4 && s.summary.overall === "判定不能" && /全体 判定不能/.test(s.text), s.text);
    await d.close();
  });

  // ---------- P6・P8 操作が届かないことと、保存の失敗を分ける。経過を残す ----------
  await section("P6 街の扉まで歩けない", async () => {
    const d = await device([[townKeys, { pass: 0 }]]); let p = await toReopen(d); const mid = await seen(p), midKeys = await p.evaluate(() => window.__townKeys ?? []);
    ok("P8 扉の記録はあるのに着けないとき、イ の 4 は不能（否にしない）。3 は合", mk(mid, nameOf("無し", "イ", STEPS[2])) === "合" && mk(mid, nameOf("無し", "イ", STEPS[3])) === "不能" && names(mid, "否").length === 0, names(mid, "不能").join("\n   "));
    const why = mid.items.find((i) => i.name === nameOf("無し", "イ", STEPS[3]))?.detail ?? "";
    ok("P6 不能の理由に、最後の14手・場面・扉の記録の有無が入る", /最後の14手: /.test(why) && /場面 town/.test(why) && /扉の記録 有り/.test(why), why);
    const told = walkNote(why), bad1 = walkMismatch(walkLines(mid.log), midKeys);
    ok("P6 理由に書いた回数は、実際に送られたキーの数と同じ（効かない手が32回続いて止まる）。履歴は14件で、どれも効かなかった手（×）", told?.sent === 32 && told.trace.length === 14 && told.trace.every((e) => /^\d+,\d+[↑↓←→↖↗↙↘]×$/u.test(e)) && midKeys.length >= 32, `${why}\n   実際 ${midKeys.length}個`);
    ok("P6 記録の行ごとに、回数と履歴（升とキー）が、実際に送られたキーと合う", bad1.length === 0 && walkLines(mid.log).some((n) => same(n, { ...told, why: n.why })), bad1.join("\n   "));
    p = await reopen(d, p); const s = await seen(p);
    ok("P6 開き直したあとの表示に、閉じる前の歩く操作の経過が残っている", s.stage === "done" && (s.log.match(/街の扉: キーを32回続けて送っても/g) ?? []).length >= 2 && s.log.indexOf("街の扉: キーを32回続けて送っても") < s.log.indexOf(REOPEN), s.log.split("\n").filter((l) => /街の扉/.test(l)).join("\n   "));
    ok("P8 開き直したあとのウも、着けなければ 2・3・4 が不能で、否は1つも出ない", marks(s, /^旧キー無し・ウ /) === "合不能不能不能合" && names(s, "否").length === 0 && mk(s, nameOf("無し", "イ", REOPEN)) === "合", marks(s, /^旧キー無し・ウ /) + " " + names(s, "否").join());
    const sKeys = await p.evaluate(() => window.__townKeys ?? []), bad2 = walkMismatch(walkLines(s.log).slice(walkLines(mid.log).length), sKeys);
    ok("P6 開き直したあとの歩く操作も、回数と履歴が、実際に送られたキーと合う", bad2.length === 0 && sKeys.length >= 32, bad2.join("\n   ") + `\n   実際 ${sKeys.length}個`);
    await d.close();
  });
  await section("P6-2 離れるための手と送り直しも、1手として数え、履歴に書く（始まりを固定して、キーを途中から届かなくする）", async () => {
    // 始まりは P8-4 と同じ（自分は扉の隣・住人が扉の升）。道具は、まず扉から離れようとする。統合版の1回目の読み込みは支度なので、2回目から細工する
    const q = `n=1&size=${encodeURIComponent("無し")}&at=${BESIDE}`, pin = [pinClock, { v: PIN, from: 2 }];
    // 1手だけ届く: 1升離れたあと、効かない手が32回続いて止まる（33回）。1手も届かない: 周りの8升へ2回ずつ送って離れられず（16回）、待っても扉の字が出ない
    for (const [tag, passN, total, why] of [["最初の1手だけ届く", 1, 33, /^キーを32回続けて送っても、升が変わらず窓も開かない$/], ["1手も届かない", 0, 16, /^扉の候補の升から離れられず、待っても、扉の字が出ない$/]]) {
      const r = await walkRun([pin, [townKeys, { pass: passN, from: 2 }]], q), keys = r.keys.filter((k) => k.load >= 2), n = walkNote(r.fails?.[0]?.note ?? ""), bad = n ? walkMismatch([n], keys) : ["理由が無い"];
      const at = keys[passN]?.at; // 届かなくなってからの、自分の升
      ok(`P6-2 前提（${tag}）: 決めた升から始まり、扉の字は住人に隠れていて、着かなかった`, r.stage === "done" && same(r.starts, [BESIDE]) && r.hidden === 1 && r.stuck === 1 && r.ok === 0 && r.fails.length === 1 && keys[0]?.at === BESIDE, JSON.stringify(r).slice(0, 900));
      ok(`P6-2 ${tag}: 理由に書いた回数は、実際に送られたキーの数と同じ（${total}回）で、止まった理由も合う`, !!n && n.sent === keys.length && n.sent === total && why.test(n.why), `${r.fails?.[0]?.note}\n   実際 ${keys.length}個`);
      ok(`P6-2 ${tag}: 履歴は14件で、升とキーが、実際に送られた最後の14個と同じ。どれも効かなかった手（×）で、升は ${passN ? "1手進んだ先" : "始まりの升"}`, bad.length === 0 && !!n && n.trace.length === 14 && n.trace.every((e) => e.startsWith(at) && e.endsWith("×")) && (passN ? at !== BESIDE : at === BESIDE), bad.join("\n   ") + `\n   ${r.fails?.[0]?.note}`);
    }
  });
  await section("P6-3 歩く操作の順序と上限（始まりを固定し、上限を短くして、同じ経路を通す）", async () => {
    // 始まりは P8-4 と同じ（自分は扉の隣・住人が扉の升）。上限を変えないとき: 2手で離れ、待ち、扉の字が出たら4手で着く（4手目で、扉でない窓が開く）。計6手
    const ROUTE = ["28,29↑", "28,28↑", "28,27↓", "28,28↓", "28,28↙", "27,29↘"], base = `n=1&size=${encodeURIComponent("無し")}&at=${BESIDE}`, pin = [pinClock, { v: PIN, from: 2 }];
    const go = async (q = "", keys = {}, jump = null) => { const r = await walkRun([...(jump ? [[jumpClock, { from: 2, ...jump }]] : []), pin, [townKeys, { from: 2, ...keys }]], base + q); return { r, ...walkOne(r) }; };
    const pre = (x) => x.r.stage === "done" && same(x.r.starts, [BESIDE]) && x.r.hidden === 1 && x.r.stuck === 1 && x.r.spans?.length === 1; // 固定が外れていない
    const arrived = (x, sent) => pre(x) && x.r.ok === 1 && x.w?.sent === sent && x.keys.length === sent && walkBad(x.keys, x.w).length === 0;
    const stopped = (x, sent, why, where) => pre(x) && x.r.ok === 0 && x.n?.sent === sent && x.keys.length === sent && x.n.why === why && x.where === where && walkBad(x.keys, x.n).length === 0;
    const show = (x) => `${x.r.stage} 着いた ${x.r.ok}回 送られたキー ${x.keys.length}個（${x.seq.join(" ")}）釦 ${x.clicks.length}回 止まった所「${x.where}」 ${Math.round(x.took)}ms\n   ${x.note || JSON.stringify(x.w)}\n   ${(x.r.log ?? []).join("\n   ")}`;
    // 同時に4本まで（1本ずつ別の配信元・別の画面）
    const [a6, a5, i7, i6] = await Promise.all([go("&sends=6"), go("&sends=5"), go("&sends=7", { drop: [6] }), go("&sends=6", { drop: [6] })]);
    ok("P6-3 ア 手数の上限が6手なら、固定の経路（2手で離れ、待ち、4手で着く。4手目で扉でない窓が開き、釦を押して閉じる）のとおりに、最後に許された6手目で着く", arrived(a6, 6) && same(a6.seq, ROUTE) && /^28,28↓窓「/.test(a6.w.trace[3]) && /^27,29↘窓「/.test(a6.w.trace[5]) && a6.clicks.length >= 1, show(a6));
    ok("P6-3 ア 手数の上限を5手にすると不能。理由は「5手送っても着かない」で、実際に送られたキーは5個（6個目は送られない）", stopped(a5, 5, "5手送っても着かない", "周の初め") && same(a5.seq, ROUTE.slice(0, 5)), show(a5));
    ok("P6-3 イ 6手目が1回だけ届かないとき、上限が7手なら、送り直しの7手目で着く", arrived(i7, 7) && same(i7.seq, [...ROUTE, ROUTE[5]]) && /^27,29↘×$/.test(i7.w.trace[5]), show(i7));
    ok("P6-3 イ 同じとき、上限が6手なら不能で、実際に送られたキーは6個（送り直しは送られない）", stopped(i6, 6, "6手送っても着かない", "周の初め") && same(i6.seq, ROUTE), show(i6));
    const [u6, u5, ku, ke] = await Promise.all([go("", {}, { key: 6 }), go("", {}, { key: 5 }), go("", {}, { key: 4, when: "press" }), go("", {}, { key: 1, wall: true })]);
    ok("P6-3 ウ 6手目のキーが送られた瞬間に時計を200秒進めても、着く（時間切れより、着いたかが先）", arrived(u6, 6) && u6.r.jumpAt !== null, show(u6));
    ok("P6-3 ウ 5手目で進めると不能。理由は時間で、止まった所は「周の初め」。実際に送られたキーは5個で、進めたあとに窓の釦も押されない（押された釦の回数は、理由に書いた「閉じた窓」の回数と同じ）", stopped(u5, 5, "150秒かけても着かない", "周の初め") && same(u5.seq, ROUTE.slice(0, 5)) && u5.clicks.length >= 1 && u5.clicks.length === u5.n.closed && u5.clicksAfterJump === 0, show(u5));
    ok("P6-3 ク 窓の釦を押す前の待ちの間に時間切れになると、釦を押さずに止まる。止まった所は「窓の釦を押す直前」。歩く操作が返るまでに、釦は1度も押されず、5個目のキーも送られない", stopped(ku, 4, "150秒かけても着かない", "窓の釦を押す直前") && same(ku.seq, ROUTE.slice(0, 4)) && ku.clicks.length === 0 && ku.r.jumpAt !== null && ku.n.closed === 0, show(ku));
    ok("P6-3 ク 歩く操作が返ったあとの後処理（残った窓を閉じる）は、歩く操作の入力に数えていない（後処理の釦は、返ったあとに1回だけ押されている）", ku.r.clicks.filter((c) => c.load >= 2 && c.t > ku.r.spans[0].to).length === 1, JSON.stringify([ku.r.clicks, ku.r.spans]));
    ok("P6-3 ケ 道具のページの壁時計（Date.now）だけを200秒進めても、時間切れにならず、着く", arrived(ke, 6) && ke.r.jumpAt !== null, show(ke));
    const [e12, o16, k1, k2] = await Promise.all([go("&ms=12000", { pass: 0 }), go("", { pass: 0 }, { key: 16 }), go("&away=1"), go("&away=2")]);
    const told = Number(/、([\d.]+)秒まで待つ/.exec(e12.waitLine)?.[1] ?? NaN);
    ok("P6-3 エ キーが1つも届かず、時間の上限が12秒のとき、16手のあと、残り時間だけ待って止まる（始めてから返るまで12秒以上・14秒未満）。記録の行に、待つことにした秒数が出る", stopped(e12, 16, "12秒かけても着かない", "周の初め") && e12.took >= 12000 && e12.took < 14000 && told > 0 && told < 12 && /離れられなかった。いまの升 28,29/.test(e12.waitLine) && e12.waited.length === 2, show(e12));
    ok("P6-3 オ キーが1つも届かず、16手目で時計を進めると、待たずに止まる（記録に、待った行が無い）", stopped(o16, 16, "150秒かけても着かない", "周の初め") && o16.waited.length === 0, show(o16));
    ok("P6-3 カ 離れるための手の上限が1手なら、1手で離れるのをやめて待ちへ移る（2手目の離れる手を送らない）。記録は「離れられなかった。いまの升 28,28」で、不能にせず、そのあと着く", pre(k1) && k1.r.ok === 1 && k1.seq[0] === ROUTE[0] && k1.seq[1] !== ROUTE[1] && /離れられなかった。いまの升 28,28/.test(k1.waitLine) && !k1.waited.some((l) => /離れた升/.test(l)) && walkBad(k1.keys, k1.w).length === 0, show(k1));
    ok("P6-3 カ 上限が2手なら、2手目で離れきり、記録は「離れた升 28,27」（「離れられなかった」と書かない）。3手目の離れる手を送らず、着く", arrived(k2, 6) && same(k2.seq, ROUTE) && /離れた升 28,27/.test(k2.waitLine) && !k2.waited.some((l) => /離れられなかった/.test(l)), show(k2));
  });
  await section("P6-4 確認のページは、URL に書かれた歩く操作の上限を読まない", async () => {
    // P8-3 と同じ固定（住人が扉の升に立って始まる。離れて待つので、1手では着けない）。URL に「手数の上限は1手」と書く
    const d = await device([[pinClock, { v: PIN }]]); const p = await toReopen(d, Q("無し") + "&sends=1"); const mid = await seen(p);
    ok("P6-4 前提: 扉の字が住人に隠れて始まり、離れて待った（固定が外れていない。1手では着けない経路）", /街の扉: 扉の記録はあるのに、扉の字が見えない。離れて待つ/.test(mid.log) && /街の扉: 扉の字が出た/.test(mid.log), mid.log.split("\n").filter((l) => /街の扉/.test(l)).join("\n   ") || "歩く操作の記録が無い");
    ok("P6-4 キ URL の上限は無視され、イ の 4 は合（無視していなければ、1手で止まって不能になる）", mk(mid, nameOf("無し", "イ", STEPS[3])) === "合" && !/1手送っても着かない/.test(mid.log), names(mid, "不能").join("\n   "));
    await d.close();
  });
  await section("P8-1 扉で街へ戻る操作が届かない", async () => {
    const d = await device([[deadDiveRight]]); let p = await toReopen(d); p = await reopen(d, p); const s = await seen(p);
    ok("P8-1 イ の 2・3・4 と ウ の 1〜5 が不能で、否は1つも出ない（扉の記録が作られていないことを、保存の失敗に数えない）", s.stage === "done" && marks(s, /^旧キー無し・イ /) === "合合不能不能不能合合" && marks(s, /^旧キー無し・ウ /) === "不能".repeat(5) && names(s, "否").length === 0, marks(s, /^旧キー無し・イ /) + " " + marks(s, /^旧キー無し・ウ /) + "\n   " + names(s, "否").join("\n   "));
    ok("P8-1 検査の確認のイも不能（否にしない）。アは合", mk(s, probeName("イ")) === "不能" && mk(s, probeName("ア")) === "合", marks(s, /^検査の確認 /));
    await d.close();
  });
  await section("P8-2 開き直す前に、扉が記憶域から無くなる", async () => {
    const d = await device([[dropDoorAt, 8]]); const p = await toReopen(d); const s = await seen(p); // ?sizes=無し では、統合版の8回目の読み込みが イ の開き直し
    ok("P8-2 扉の記録が無ければ、イ の 4 は否（保存の結果）。3 は操作の直後に見ているので合", mk(s, nameOf("無し", "イ", STEPS[2])) === "合" && mk(s, nameOf("無し", "イ", STEPS[3])) === "否" && /街に扉が無い/.test(names(s, "否").join()), marks(s, /^旧キー無し・イ /) + "\n   " + [...names(s, "否"), ...names(s, "不能")].join("\n   "));
    await d.close();
  });
  await section("P8-3 住人が扉の升に立って始まる（固定試験）", async () => {
    const d = await device([[pinClock, { v: PIN }]]); let p = await toReopen(d); const mid = await seen(p);
    ok("P8-3 前提: 扉の字が住人に隠れて始まり、離れて待った（固定が外れていない）", /街の扉: 扉の記録はあるのに、扉の字が見えない。離れて待つ/.test(mid.log) && /街の扉: 扉の字が出た/.test(mid.log), mid.log.split("\n").filter((l) => /街の扉/.test(l)).join("\n   ") || "歩く操作の記録が無い");
    ok("P8-3 離れて待てば扉へ着き、イ の 4 は合", mk(mid, nameOf("無し", "イ", STEPS[3])) === "合", names(mid, "不能").join("\n   "));
    p = await reopen(d, p); const s = await seen(p);
    ok("P8-3 開き直したあとのウも通り、全部が合", s.stage === "done" && s.items.every((i) => i.mark === "合"), [...names(s, "否"), ...names(s, "不能")].join("\n   "));
    await d.close();
  });
  await section("P8-4 自分が扉の隣に居て、住人が扉の升に立って始まる（固定試験）", async () => {
    // 隣に自分が居る間、扉の升の住人は動かない。始まりの記録（自分の升は BESIDE）と時計（PIN）の両方を試験の側で決めて、毎回この条件で始める。
    // 歩く操作の繰り返しのページは、確認のページと別の、使い捨ての配信にだけ載る（統合版の1回目の読み込みは支度なので、2回目から時計を固定する）
    const r = await walkRun([[pinClock, { v: PIN, from: 2 }], [townKeys]], `n=3&size=${encodeURIComponent("無し")}&at=${BESIDE}`);
    ok("P8-4 前提: 3回とも、同じ記録・決めた升（扉の隣）から始まり、扉の字は住人に隠れている（固定が外れていない）", r.stage === "done" && r.prints.length === 1 && same(r.starts, [BESIDE]) && r.hidden === 3 && r.stuck === 3, JSON.stringify(r));
    ok("P8-4 3回とも、離れて待てば扉へ着く", r.stage === "done" && r.ok === 3 && r.fails.length === 0, JSON.stringify(r));
    // 統合版の読み込みは、1回目が支度、2〜4回目が歩く3回。着いた回も、離れるための手を含めて、回数と履歴が実際と合うこと
    const bad = (r.walks ?? []).flatMap((w) => walkBad(r.keys.filter((k) => k.load === w.i + 1), w, `${w.i}回目: `));
    ok("P6 着いた回も、送ったキーの回数と最後の14手（升・キー・結果）が、実際に送られたキーと合う（離れるための手を含む）", r.walks?.length === 3 && bad.length === 0 && r.walks.every((w) => w.sent >= 3 && w.trace.some((e) => /^\d+,\d+.\d+,\d+$/u.test(e)) && /窓「/.test(w.trace.at(-1))), bad.join("\n   ") + "\n   " + JSON.stringify(r.walks));
  });
  await section("P8-5 1手待つ操作が届かない", async () => {
    const d = await device([[deadWaitKey]]); let p = await toReopen(d); const mid = await seen(p); p = await reopen(d, p); const s = await seen(p);
    const a4 = s.items.find((i) => i.name === nameOf("無し", "ア", STEPS[3])), c4 = s.items.find((i) => i.name === nameOf("無し", "ウ", STEPS[3]));
    ok("P8-5 ア の 4 は不能（否にしない）。1〜3 と 5 は合。理由は「ゲームの中の手番が進まない」", marks(mid, /^旧キー無し・ア /) === "合合合合不能合" && /ゲームの中の手番が進まない/.test(a4?.detail ?? ""), marks(mid, /^旧キー無し・ア /) + " " + a4?.detail);
    ok("P8-5 開き直したあとのウの 4 も不能で、否は1つも出ない（待つ操作が届かないことを、保存の失敗に数えない）", s.stage === "done" && marks(s, /^旧キー無し・ウ /) === "合合合不能合" && /ゲームの中の手番が進まない/.test(c4?.detail ?? "") && names(s, "否").length === 0, marks(s, /^旧キー無し・ウ /) + "\n   " + names(s, "否").join("\n   "));
    await d.close();
  });
  await section("P8-6 1手待って手番は進むのに、潜行の記録が書かれない", async () => {
    const d = await device([[refuseDiveAfterWait]]); let p = await toReopen(d); const mid = await seen(p); p = await reopen(d, p); const s = await seen(p);
    const a4 = s.items.find((i) => i.name === nameOf("無し", "ア", STEPS[3])), c4 = s.items.find((i) => i.name === nameOf("無し", "ウ", STEPS[3]));
    ok("P8-6 ア の 4 は否（保存の結果）。理由は「手番は進んだのに、潜行の記録が書き換わらない」", marks(mid, /^旧キー無し・ア /) === "合合合合否合" && /手番は進んだのに、潜行の記録が書き換わらない/.test(a4?.detail ?? ""), marks(mid, /^旧キー無し・ア /) + " " + a4?.detail);
    ok("P8-6 開き直したあとのウの 4 も否で、不能にしない", s.stage === "done" && marks(s, /^旧キー無し・ウ /) === "合合合否合" && /手番は進んだのに、潜行の記録が書き換わらない/.test(c4?.detail ?? ""), marks(s, /^旧キー無し・ウ /) + " " + c4?.detail);
    await d.close();
  });

  // ---------- P7 控えの書き込みが終わるまで、次の変更をしない ----------
  await section("P7-1 開始の控えが書けない", async () => {
    const d = await device([[abortPut]]); const p = await start_(d, Q("無し") + H({ stage: "running", nth: 1 })); const s = await seen(p);
    ok("P7-1 始めず、記憶域に何も書かず、ゲームを開かない。理由が出る", s.stage === "blocked" && /控えに書けないので、始められません/.test(s.text) && Object.keys(s.ls).length === 0 && s.ctl.run === null && d.loads.n === 0, JSON.stringify([s.stage, s.text, s.ls]));
    await d.close();
  });
  await section("P7-2 場面の結果が書けない", async () => {
    const d = await device([[abortPut]]); let p = await start_(d, Q("無し") + H({ stage: "running", nth: 2 })); const s = await seen(p), n0 = d.loads.n;
    await p.waitForTimeout(1500); const later = await seen(p);
    ok("P7-2 次の変更をせずに止まり、理由が出る。控えは1つ前（実行中・結果なし）のまま", s.stage === "save-failed" && /次の変更をせずに止めました/.test(s.text) && s.ctl.run.stage === "running" && s.ctl.run.items.length === 0 && same(later.ls, s.ls) && d.loads.n === n0 && s.frame === "about:blank" && !/合格/.test(s.text), JSON.stringify([s.stage, s.text, s.ctl.run.items.length]));
    p = await reopen(d, p); const t = await seen(p);
    ok("落ちる地点: 開き直すと「途中で止まった回」で、合否を出さず、始めることも続けることもできない", t.stage === "stalled" && t.goOff && !/合格/.test(t.text) && same(t.ls, s.ls) && d.loads.n === n0, t.text);
    await d.close();
  });
  await section("P7-3 写しが書けない", async () => {
    const d = await device([[abortPut]]); let p = await start_(d, Q("無し") + H({ stage: "await-reopen" })); const s = await seen(p), n0 = d.loads.n;
    ok("P7-3 開き直し待ちに移らずに止まる。控えは実行中のまま、写しは無い", s.stage === "save-failed" && s.ctl.run.stage === "running" && s.ctl.run.copy === undefined && /次の変更をせずに止めました/.test(s.text), JSON.stringify([s.stage, s.ctl.run.stage, s.text]));
    p = await reopen(d, p); const t = await seen(p);
    ok("P7-3 開き直すと「途中で止まった回」で、続けない", t.stage === "stalled" && d.loads.n === n0 && same(t.ls, s.ls), t.text);
    await d.close();
  });
  await section("P7-4 照合のあとの「実行中」が書けない", async () => {
    const d = await device([[abortPut]]); let p = await toReopen(d); const orig = await stored(p), n0 = d.loads.n;
    p = await reopen(d, p, H({ stage: "running", item: REOPEN })); const s = await seen(p);
    ok("P7-4 続きを行わずに止まる。控えは照合中のまま。記憶域は変わらず、ゲームを開かない", s.stage === "save-failed" && s.ctl.run.stage === "matching" && same(s.ls, orig) && d.loads.n === n0, JSON.stringify([s.stage, s.ctl.run.stage, d.loads.n - n0]));
    p = await reopen(d, p); const t = await seen(p);
    ok("落ちる地点: 照合中を書いたあとで止まった回は、記憶域が写しと同じでも、開き直すと「途中で止まった回」", t.stage === "stalled" && /照合の途中/.test(t.text) && same(t.ls, orig) && d.loads.n === n0, t.text);
    await d.close();
  });
  await section("P7-5 完了が書けない", async () => {
    const d = await device([[abortPut]]); let p = await toReopen(d);
    p = await reopen(d, p, H({ stage: "done" })); const s = await seen(p), n0 = d.loads.n;
    ok("P7-5 画面には結果と「控えに残せなかった」が出る。控えは実行中のまま。部分試験なので、合格・不合格の語は出ない", s.stage === "save-failed" && /控えへの書き込みが終わりませんでした/.test(s.text) && /部分試験（合否ではない）/.test(s.text) && !/合格|不合格/.test(s.text) && s.ctl.run.stage === "running", s.text);
    p = await reopen(d, p); const t = await seen(p);
    ok("落ちる地点: 完了を書く前に止まった回は、開き直すと「途中で止まった回」で、合否を出さない", t.stage === "stalled" && !/合格/.test(t.text) && d.loads.n === n0, t.text);
    await d.close();
  });

  await section("P7-6 正式な回で、完了が書けない", async () => {
    const d = await device([[abortPut]]); let p = await start_(d);
    p = await reopen(d, p, H({ stage: "done" })); const s = await seen(p), n0 = d.loads.n;
    ok("P7-6 前提: 正式な回で、項目は71件そろい、全部が合（控えに書けていれば「全体 合格」になる回）", s.kind === "正式" && whole(s, FORMAL) && s.items.every((i) => i.mark === "合"), [...names(s, "否"), ...names(s, "不能")].join("\n   "));
    ok("P7-6 完了を控えに書けなければ、正式な結果として扱わない。合格・不合格の語も「全体」も出ず、判定を持たない。控えは実行中のまま", s.stage === "save-failed" && s.summary.formal === false && s.summary.overall === null && s.summary.bySize.every((b) => b.verdict === null) && !/合格|不合格|判定不能|全体/.test(s.text) && /控えに確定できていない回なので、合否を出さない/.test(s.text) && /合否として使えません/.test(s.text) && s.ctl.run.stage === "running", s.text + "\n   " + JSON.stringify(s.summary?.bySize));
    ok("P7-6 項目ごとの結果は出る（合71・否0・不能0）", same(s.summary.total, { 合: 71, 否: 0, 不能: 0 }) && /旧キー無し: 合18・否0・不能0/.test(s.text), s.text);
    p = await reopen(d, p); const t = await seen(p);
    ok("P7-6 開き直すと「途中で止まった回」で、合否を出さず、ゲームを開かない", t.stage === "stalled" && !/合格|不合格/.test(t.text) && t.goOff && d.loads.n === n0, t.text);
    await d.close();
  });
  await section("P7-7 正式な回で、中断が書けない", async () => {
    const d = await device([[abortPut]]); const p = await d.open(H({ stage: "halted" })); await p.click("#go");
    await p.waitForFunction(() => document.querySelector("#log").textContent.includes("── 旧キー"), null, { timeout: 300000 });
    await p.evaluate(() => localStorage.setItem("sekitsui.world.v2", "次の世代の世界")); // 表に無い名前のキー（P3 と同じ壊れ方）で中断させる
    await settled(p); const s = await seen(p), n0 = d.loads.n;
    ok("P7-7 中断を控えに書けなければ、正式な結果として扱わない。項目は71件そろうが、合格・不合格・判定不能の語も「全体」も出ず、判定を持たない。控えは実行中のまま", s.stage === "save-failed" && s.kind === "正式" && whole(s, FORMAL) && s.summary.formal === false && s.summary.overall === null && s.summary.bySize.every((b) => b.verdict === null) && !/合格|不合格|判定不能|全体/.test(s.text) && /合否として使えません/.test(s.text) && /中断: /.test(s.text) && s.ctl.run.stage === "running", s.text);
    const q = await reopen(d, p); const t = await seen(q);
    ok("P7-7 開き直すと「途中で止まった回」で、合否を出さず、ゲームを開かない", t.stage === "stalled" && !/合格|不合格/.test(t.text) && t.goOff && d.loads.n === n0, t.text);
    await d.close();
  });

  // ---------- 並行・落ちる地点 ----------
  await section("並行 歩く操作の繰り返しのページは、確認のページと同じ配信に載らない", async () => {
    const get = async (o, f) => (await fetch(`${o}/capacity/${f}`)).status;
    ok("並行 確認のページの配信には、walk.html も walk.js も無い（404）", (await get(srv.origin, "walk.html")) === 404 && (await get(srv.origin, "walk.js")) === 404 && (await get(srv.origin, "index.html")) === 200 && (await get(srv.origin, "page.js")) === 200);
    const ws = await start({ walk: true });
    ok("並行 歩く操作の繰り返しの配信には、確認のページが無い（404）。配信元も別", (await get(ws.origin, "index.html")) === 404 && (await get(ws.origin, "page.js")) === 404 && (await get(ws.origin, "walk.html")) === 200 && (await get(ws.origin, "walk.js")) === 200 && ws.origin !== srv.origin);
    ws.close();
  });
  await section("並行 同じページを2つ開く・Web Locks が無い", async () => {
    const d = await device(); const p1 = await d.open(); const p2 = await d.open(); const s2 = await seen(p2);
    ok("並行 2つめは「使えません」と出て釦が効かず、記憶域にも控えにも書かない", (await seen(p1)).stage === "idle" && s2.stage === "locked" && s2.goOff && Object.keys(s2.ls).length === 0 && s2.ctl.run === null, JSON.stringify([s2.stage, s2.text]));
    await p2.evaluate(() => { document.querySelector("#go").disabled = false; }); await p2.click("#go"); await p2.waitForTimeout(600); const s2b = await seen(p2);
    ok("並行 2つめの釦を効くようにして押しても始まらない（記憶域も控えも空のまま、ゲームを開かない）", s2b.stage === "locked" && Object.keys(s2b.ls).length === 0 && s2b.ctl.run === null && d.loads.n === 0, JSON.stringify([s2b.stage, s2b.ls, d.loads.n]));
    await p1.click("#go"); await p1.waitForFunction(() => window.__capacity.stage === "running"); const p3 = await d.open(Q("無し")); const s3 = await seen(p3);
    await p3.evaluate(() => { document.querySelector("#go").disabled = false; }); await p3.click("#go"); await p3.waitForTimeout(400);
    ok("並行 1つめが実行中のとき、あとから開いたページは表示だけで、釦を押しても変わらない", s3.stage === "locked" && s3.goOff && (await seen(p3)).stage === "locked" && (await seen(p1)).stage === "running", JSON.stringify([s3.stage, s3.text]));
    await d.close();
    const e = await device([[noLocks]]); const q = await e.open(); const t = await seen(q);
    ok("並行 Web Locks が無い環境では、釦が効かず、記憶域にも控えにも書かない", t.stage === "locked" && t.goOff && Object.keys(t.ls).length === 0 && t.ctl.run === null, JSON.stringify([t.stage, t.text]));
    await e.close();
  });
  await section("落ちる地点 操作の途中でページを閉じる", async () => {
    const d = await device(); let p = await d.open(Q("無し")); await p.click("#go");
    await p.waitForFunction(() => document.querySelector("#log").textContent.includes("── 旧キー"), null, { timeout: 300000 }); await p.waitForTimeout(700);
    await p.close(); const n0 = d.loads.n; p = await d.open(); await settled(p, END); const s = await seen(p);
    ok("落ちる地点: 操作の途中で閉じた回は、開き直すと「途中で止まった回」で、合否を出さず、ゲームを開かない", s.stage === "stalled" && /確認の途中/.test(s.text) && !/合格/.test(s.text) && s.goOff && d.loads.n === n0, s.text);
    const before = s.ls; await p.evaluate(() => { document.querySelector("#go").disabled = false; }); await p.click("#go"); await p.waitForTimeout(500); const t = await seen(p);
    ok("落ちる地点: 釦を効くようにして押しても始まらず、記憶域は変わらない", t.stage === "blocked" && same(t.ls, before) && d.loads.n === n0, JSON.stringify([t.stage, t.text]));
    await d.close();
  });
  await section("落ちる地点 支度の途中・照合中を書いた直後にページを閉じる", async () => {
    const d = await device(); let p = await d.open(Q("無し")); await p.click("#go");
    await p.waitForFunction(() => window.__capacity.stage === "running"); // 控え（実行中）を書き終えて、上限を測っているところ
    await p.close(); let n0 = d.loads.n; p = await d.open(); await settled(p, END); const s = await seen(p);
    ok("落ちる地点: 支度の途中で閉じた回は、開き直すと「途中で止まった回」で、合否を出さず、ゲームを開かない", s.stage === "stalled" && s.goOff && !/合格/.test(s.text) && d.loads.n === n0 && s.ctl.run.items.length === 0, JSON.stringify([s.stage, s.text]));
    await d.close();
    const e = await device(); p = await toReopen(e); await p.close();
    p = await e.open(); await p.waitForFunction((n) => document.querySelector("#log").textContent.includes(`【合】${n}`), nameOf("無し", "イ", REOPEN)); await p.close(); // 開き直して、照合が済んだ直後（続きの途中）に閉じる
    n0 = e.loads.n; p = await e.open(); await settled(p, END); const t = await seen(p);
    ok("落ちる地点: 開き直したあとの手順の途中で閉じた回は、もう一度開くと「途中で止まった回」で、続けない", t.stage === "stalled" && ["matching", "running"].includes(t.ctl.run.stage) && !/合格/.test(t.text) && e.loads.n === n0, JSON.stringify([t.stage, t.ctl.run.stage, t.text]));
    await e.close();
  });
} catch (e) { ok(`途中で止まった: ${e.message}`, false, e.stack?.split("\n")[1]); }
await browser.close(); srv.close();
console.log(`\n=== e2e-capacity：${pass}/${pass + fails.length} pass ===`);
for (const f of fails) console.log("  ❌ " + f);
process.exit(fails.length ? 1 : 0);
