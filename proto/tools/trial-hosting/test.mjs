// 試験版の配信の試験（正本＝docs/trial-hosting-design.md §9）。架空の配信先と偽の CLI だけを使い、外へは何も送らない。
//   実行: cd proto && npm ci && node tools/trial-hosting/test.mjs
//     node tools/trial-hosting/test.mjs --cut 1/3   条件を1つずつ外した写しで、同じ試験が落ちることを確かめる（3つに分けた1つ目。別々に並べて走らせてよい）
//   ブラウザで見る分（G3〜G6）は browser.mjs。
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as verify from "./verify.mjs";
import * as builder from "./build.mjs";
import * as deployer from "./deploy.mjs";
import * as emulator from "./emulator.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), REPO = builder.REPO;
export const TARGET = { projectId: "demo-trial-example", siteId: "demo-trial-example" }; // 架空
const ACCOUNT = "tester@example.com"; // 架空
const git = (dir, ...a) => execFileSync("git", ["-C", dir, "-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** 使い捨てのリポジトリ（origin も手元）。候補 A・B の2つのコミットを作る。 */
export function makeRepo(root) {
  const bare = join(root, "origin.git"), repo = join(root, "repo");
  execFileSync("git", ["clone", "-q", "--bare", "--shared", REPO, bare]); execFileSync("git", ["clone", "-q", "--shared", "--no-checkout", REPO, repo]);
  git(repo, "remote", "set-url", "origin", bare); git(repo, "checkout", "-q", "--detach", git(REPO, "rev-parse", "HEAD"));
  symlinkSync(join(REPO, "proto/node_modules"), join(repo, "proto/node_modules")); writeFileSync(join(repo, ".git/info/exclude"), "node_modules\n");
  const commit = (note) => { writeFileSync(join(repo, "trial-test-note.txt"), note); git(repo, "add", "trial-test-note.txt"); git(repo, "commit", "-qm", note); return git(repo, "rev-parse", "HEAD"); };
  const a = commit("A"), b = commit("B"); git(repo, "push", "-qf", "origin", `HEAD:refs/heads/${builder.BRANCH}`);
  return { repo, a, b };
}

/** 出力フォルダを配る、偽の正規URL。dir が null なら何も配らない。edit で応答を変える。 */
export const serve = (dir, edit = (f, r) => r) => async (url) => {
  const f = new URL(url).pathname.slice(1) || "index.html", p = dir && join(dir, "public", f), head = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };
  const r = edit(f, p && existsSync(p) && !f.endsWith("/") ? { status: 200, body: readFileSync(p), headers: head } : { status: 404, body: "Not Found", headers: head });
  if (r === null) throw new Error("通信断");
  return new Response(r.body, { status: r.status, headers: r.headers });
};

// ---------- 判定の関数だけの試験。V＝調べる verify.mjs（写しも渡せる）。落ちた項目の名前を返す ----------
const hex = (c, n) => c.repeat(n), A = hex("a", 40), B = hex("b", 40), C = hex("c", 40), six = (c, icon = c) => [icon, c, c, c, c, c].map((x) => hex(x, 64)).join("."), PA = six("1"), PB = six("2"), PX = six("2", "3"); // PX＝候補と、アイコン1つだけ違う
/** 指紋どおりに配られている応答。gone＝404 にする項目、lost＝読めない項目。 */
const parts = (print, gone = [], lost = []) => {
  const h = print?.split("."), names = ["icon-180.png", "icon-192.png", "icon.png", "index.html", "manifest.webmanifest"], val = (f, v) => (lost.includes(f) ? null : gone.includes(f) ? "-" : v);
  return { files: Object.fromEntries(["/", ...names].map((f) => [f, val(f, h ? h[names.indexOf(f === "/" ? "index.html" : f)] : "-")])), apps: Object.fromEntries([hex("1", 64), hex("2", 64)].map((a) => [a, val("app", h?.[5] === a ? a : "-")])) };
};
const ALL = ["/", "icon-180.png", "icon-192.png", "icon.png", "index.html", "manifest.webmanifest", "app"], but = (...f) => ALL.filter((x) => !f.includes(x));
const game = (sha, print, sound = true) => ({ kind: "game", sound, sha, print, ...parts(print) }), none = { kind: "none", ...parts(null) }, unread = (print, gone, lost) => ({ kind: "unread", ...parts(print, gone, lost) }), dark = unread(null, [], ALL);
const D = (id, sha) => ({ id, kind: "deploy", message: `trial ${sha}` });
export function pureTests(V) {
  const fails = [], ok = (n, c) => { if (!c) fails.push(n); }, eq = (n, got, want) => ok(`${n}: ${got}（期待 ${want}）`, got === want), H = (rows) => V.readHistory(rows);
  let count = 0; const each = (f) => { count++; f(); };

  // いまの状態：履歴5 × 応答5。期待値は、答えが決まる組だけを書き出したもの。ほかは全部「決まらない」
  const hists = { 空: [], 停止: [{ id: "R9", kind: "disable" }, D("R1", B)], 配信: [D("R1", B)], 差し戻し: [{ id: "R3", kind: "rollback", sha: B }, D("R2", A), D("R1", B)], 読めない: "壊れた写し" };
  const resps = { なし: none, 候補: game(B, PB), 前の版: game(A, PA), 違い: game(B, PX, false), 通信失敗: dark };
  const want = { "空/なし": "未公開", "停止/なし": "停止中:R9", "配信/候補": `公開中:R1:${B}:${PB}`, "差し戻し/候補": `公開中:R3:${B}:${PB}` };
  for (const [h, rows] of Object.entries(hists)) for (const [r, resp] of Object.entries(resps)) each(() => eq(`いまの状態 ${h}/${r}`, V.stateText(V.currentState(H(rows), resp)), want[`${h}/${r}`] ?? "決まらない"));
  ok("履歴: 空と読めないを区別", H([])?.length === 0 && H(null) === null && H(undefined) === null);
  for (const [n, rows] of Object.entries({ "同じIDが2つ": [D("R1", A), D("R1", B)], "知らない種類": [{ id: "R1", kind: "x" }], "IDなし": [{ kind: "deploy" }], "配信の SHA を手で足す": [{ id: "R1", kind: "deploy", sha: A }], "短い SHA": [{ id: "R1", kind: "rollback", sha: "abc" }] })) ok(`履歴: 読めない扱い（${n}）`, H(rows) === null);
  ok("履歴: メッセージが決めた形のときだけ SHA を読む", H([{ id: "R1", kind: "deploy", message: `trial ${A} x` }])[0].sha === null && H([D("R1", A)])[0].sha === A);
  for (const s of [{ kind: "未公開" }, { kind: "停止中", id: "R1" }, { kind: "公開中", id: "R1", sha: A, print: PA }]) ok(`状態の1行が往復する ${s.kind}`, V.stateText(V.parseState(V.stateText(s))) === V.stateText(s));
  for (const s of ["決まらない", "", "公開中:R1", `公開中:R1:${A}:${PA}:x`, "未公開:R1", "停止中:"]) { let t = false; try { V.parseState(s); } catch { t = true; } ok(`状態の1行を断る「${s.slice(0, 12)}」`, t); }

  // 承認前
  const liveA = V.currentState(H([D("R1", A)]), game(A, PA));
  ok("承認前: 最後に承認した操作と同じ", V.beforeApproval(liveA, "R1")); ok("承認前: 承認外の公開は、応答が一致しても異常", !V.beforeApproval(V.currentState(H([D("R2", A), D("R1", A)]), game(A, PA)), "R1"));
  ok("承認前: 未公開は、まだ何も承認していないときだけ", V.beforeApproval({ kind: "未公開" }, null) && !V.beforeApproval({ kind: "未公開" }, "R1") && !V.beforeApproval(liveA, null));
  ok("承認前: 決まらない", !V.beforeApproval(V.UNDECIDED, null) && !V.beforeApproval(V.UNDECIDED, undefined));

  // 同じ入力で照合だけ替える
  const cand = { sha: B, print: PB }, pub = { kind: "未公開" };
  const both = (rows, resp, approved) => [V.beforeSend(V.currentState(H(rows), resp), approved), V.sendResult({ history: H(rows), resp, approved, candidate: cand })];
  { const [s, r] = both([D("R1", A)], game(A, PA), liveA); ok("照合①: 送信直前は通り、結果は異常", s === true && r === "未確定"); }
  { const [s, r] = both([], none, pub); ok("照合②: 送信直前は通り、結果は異常", s === true && r === "未確定"); }
  { const [s, r] = both([D("R2", B), D("R1", A)], game(B, PB), liveA); ok("照合③: 送信直前は異常、結果は反映", s === false && r === "反映"); }
  ok("送信直前: 決まらない同士を同じとしない", !V.beforeSend(V.UNDECIDED, V.UNDECIDED));
  ok("送信直前: リリースIDだけ違う・中身だけ違う", !V.beforeSend({ ...liveA, id: "R0" }, liveA) && !V.beforeSend({ ...liveA, print: PX }, liveA));

  // 送信の結果：承認4 × 先頭の有無2 × 新しい行8 × 応答9（設計書の5つと、一部だけ読めた4つ）＝ 576。期待値は設計書の表を、番号の順に別の書き方で起こしたもの
  const olds = { 未公開: [], 停止中: [{ id: "R1", kind: "disable" }, D("R0", A)], 前の版: [D("R1", A)], 同じSHA: [D("R1", B)] };
  const approvals = { 未公開: pub, 停止中: { kind: "停止中", id: "R1" }, 前の版: liveA, 同じSHA: { kind: "公開中", id: "R1", sha: B, print: PB } };
  const fresh = { 読めない: null, "0件": [], 候補の配信: [D("N1", B)], 候補へ差し戻し: [{ id: "N1", kind: "rollback", sha: B }], 停止: [{ id: "N1", kind: "disable" }], 別SHA: [D("N1", C)], SHAなし: [{ id: "N1", kind: "deploy", message: "" }], "2件": [D("N2", B), D("N1", B)] };
  const answers = { 読めない: dark, "404が1つ・ほかは読めない": unread(null, [], but("icon-180.png")), "前の版が1つ・ほかは読めない": unread(PA, [], but("icon.png")), "候補が1つ・ほかは読めない": unread(PB, [], but("icon.png")), "前の版と候補が1つずつ・ほかは読めない": (() => { const u = unread(PA, [], but("icon.png")); u.files["index.html"] = hex("2", 64); return u; })(), なし: none, 前の版: game(A, PA), 候補: game(B, PB), 違い: game(B, PX) }; // 違い＝SHA は候補のまま、6点のどれかが1バイト違う
  const before = { 未公開: "なし", 停止中: "なし", 前の版: "前の版", 同じSHA: "候補" };
  // 応答ごとに、「何と食い違わないか」を書き出したもの。候補とも承認のときの状態とも食い違えば④
  const fits = { 読めない: ["なし", "前の版", "候補"], "404が1つ・ほかは読めない": ["なし"], "前の版が1つ・ほかは読めない": ["前の版"], "候補が1つ・ほかは読めない": ["候補"], "前の版と候補が1つずつ・ほかは読めない": [], なし: ["なし"], 前の版: ["前の版"], 候補: ["候補"], 違い: [] };
  const tally = {}; let lost = 0;
  for (const p of Object.keys(olds)) for (const top of [true, false]) for (const n of Object.keys(fresh)) for (const r of Object.keys(answers)) each(() => {
    const rows = fresh[n] && [...fresh[n], ...(top ? olds[p] : olds[p].slice(1))];
    const history = H(rows); if (rows && !history) { lost++; return; }
    let w;
    if (n === "読めない") w = ["候補", before[p]].some((x) => fits[r].includes(x)) ? "未確定" : "矛盾";
    else if (!["0件", "候補の配信"].includes(n)) w = "矛盾"; // ①②
    else if (!top && p !== "未公開") w = "矛盾"; // ③
    else if (!["候補", before[p]].some((x) => fits[r].includes(x))) w = "矛盾"; // ④
    else w = n === "候補の配信" && r === "候補" ? "反映" : "未確定";
    const input = { history, resp: answers[r], approved: approvals[p], candidate: cand }, got = V.sendResult(input);
    tally[got] = (tally[got] ?? 0) + 1;
    eq(`送信の結果 ${p}/${top ? "先頭あり" : "先頭なし"}/${n}/${r}`, got, w);
    // 一度「矛盾」になった送信は、どう見えても「矛盾」のまま
    ok(`矛盾のあと ${p}/${n}/${r}`, V.sendResult({ ...input, hadConflict: true }) === "矛盾");
  });
  ok("送信の結果: 組を落としていない", lost === 0);
  ok("送信の結果: 停止のあとに遅れて確定", V.sendResult({ history: H([D("N2", B), { id: "N1", kind: "disable" }, D("R1", A)]), resp: game(B, PB), approved: liveA, candidate: cand }) === "矛盾");
  ok("送信の結果: 同じ SHA が送信前からあるだけ", V.sendResult({ history: H([D("R1", B)]), resp: game(B, PB), approved: approvals.同じSHA, candidate: cand }) === "未確定");
  ok("送信の結果: 応答は候補だが履歴に無い", V.sendResult({ history: H([D("R1", A)]), resp: game(B, PB), approved: liveA, candidate: cand }) === "未確定");
  { const x = { history: H([D("R1", A)]), approved: liveA, candidate: cand }, first = V.sendResult({ ...x, resp: unread(PA, ["icon-180.png"], ["icon-192.png"]) });
    ok("送信の結果: 1つが404で1つが通信断（公開中 A から）→ 矛盾。あとで B がそろっても矛盾", first === "矛盾" && V.sendResult({ ...x, history: H([D("N1", B), D("R1", A)]), resp: game(B, PB), hadConflict: true }) === "矛盾"); }
  ok("送信の結果: そろっていない応答", V.sendResult({ history: H([D("N1", B), D("R1", A)]), resp: game(B, PB, false), approved: liveA, candidate: cand }) === "矛盾");

  // 再開
  const go = { stoppedAt: "送信の結果", hadConflict: false, otherOperation: false, result: "反映" };
  ok("再開: 未確定のあと反映", V.mayResume(go));
  for (const [n, o] of Object.entries({ "まだ未確定": { result: "未確定" }, "矛盾があった": { hadConflict: true }, "別の操作をした": { otherOperation: true }, "公開後検査の不合格": { stoppedAt: "公開後検査" }, "実機確認の不合格": { stoppedAt: "実機確認" }, "送信直前の照合": { stoppedAt: "送信直前" } })) ok(`再開しない: ${n}`, !V.mayResume({ ...go, ...o }));
  return { fails, count, tally };
}

// ---------- 応答の読み取り・公開後の検査 ----------
async function liveTests(V, w) {
  const fails = [], ok = (n, c) => { if (!c) fails.push(n); };
  const kind = async (f, known = []) => { const o = await V.observe(TARGET, { fetcher: f, knownApps: known }); return o.kind === "unread" ? "読めない" : o.kind === "none" ? "なし" : o.sound ? `${o.sha}:${o.print}` : "不完全"; };
  const flip = (name) => (f, r) => { if (f !== name) return r; const b = Buffer.from(r.body); b[b.length - 1] ^= 1; return { ...r, body: b }; };
  ok("応答: A を A と読む", (await kind(serve(w.outA))) === `${w.a}:${w.cA.print}`);
  ok("応答: 何も無い", (await kind(serve(null))) === "なし"); ok("応答: 番号が200でも、中身が6点でなければ「なし」", (await kind(serve(null, (f, r) => ({ ...r, status: 200 })))) === "なし");
  ok("応答: 通信断・5xx・429・転送は読めない", (await Promise.all([serve(w.outA, () => null), ...[500, 429, 302].map((status) => serve(w.outA, (f, r) => ({ ...r, status })))].map((f) => kind(f)))).every((x) => x === "読めない"));
  for (const f of readdirSync(join(w.outA, "public"))) {
    ok(`応答: ${f} だけ通信断`, (await kind(serve(w.outA, (g, r) => (g === f ? null : r)))) === "読めない");
    ok(`応答: ${f} だけ404`, (await kind(serve(w.outA, (g, r) => (g === f ? { ...r, status: 404, body: "x" } : r)))) === "不完全");
    ok(`応答: ${f} が1バイト違う`, (await kind(serve(w.outA, flip(f)))) !== `${w.a}:${w.cA.print}`);
  }
  const only = (keep) => async (url) => { const path = new URL(url).pathname; return keep(path) ? serve(w.outA)(url) : new Response("Not Found", { status: 404 }); };
  ok("応答: / だけ・/index.html だけにゲームが残る", (await kind(only((x) => x === "/"))) === "不完全" && (await kind(only((x) => x === "/index.html"))) === "不完全");
  ok("応答: / と /index.html の中身が違う", (await kind(async (url) => serve(new URL(url).pathname === "/index.html" ? w.outB : w.outA)(url), [w.cB.app])) === "不完全" && (await kind(async (url) => { const r = await serve(w.outA)(url); return new URL(url).pathname === "/index.html" ? new Response((await r.text()) + " ") : r; })) === "不完全");
  ok("応答: 旧い HTML と新しい配信の交差", (await kind(serve(w.outB, (f, r) => (f === "index.html" ? { ...r, body: readFileSync(join(w.outA, "public/index.html")) } : r)), [w.cB.app])) === "不完全");
  ok("応答: 本体の中身が名前のハッシュと違う", (await kind(serve(w.outA, flip(w.cA.app)))) === "不完全");
  ok("応答: 別の版の本体も一緒に配られている", (await kind(serve(w.outA, (f, r) => (f === w.cB.app ? { ...r, status: 200, body: readFileSync(join(w.outB, "public", f)) } : r)), [w.cB.app])) === "不完全");
  ok("応答: HTML だけ消えて本体が残る", (await kind(serve(w.outA, (f, r) => (/^app\./.test(f) ? r : { ...r, status: 404, body: "x" })), [w.cA.app])) === "不完全");
  const live = (f) => V.checkLive(TARGET, w.cA, { fetcher: f });
  ok("公開後の検査: 合格", (await live(serve(w.outA))).length === 0);
  for (const h of ["cache-control", "x-robots-tag"]) ok(`公開後の検査: ${h} の欠落`, (await live(serve(w.outA, (f, r) => ({ ...r, headers: Object.fromEntries(Object.entries(r.headers).filter(([k]) => k !== h)) })))).length > 0);
  for (const f of readdirSync(join(w.outA, "public"))) ok(`公開後の検査: ${f} が1バイト違う`, (await live(serve(w.outA, flip(f)))).length > 0);
  ok("公開後の検査: 別の版", (await live(serve(w.outB))).length > 0);
  for (const g of ["sw.js", "app.js", "mocks/index.html", "no-such-path"]) ok(`公開後の検査: /${g} が配られている`, (await live(serve(w.outA, (f, r) => (f === g ? { ...r, status: 200 } : r)))).length > 0);
  return fails;
}

// ---------- 生成と出力の検査 ----------
async function buildTests(V, w, root) {
  const fails = [], ok = (n, c) => { if (!c) fails.push(n); }, icons = builder.iconsAt(w.repo, w.a);
  const src = execFileSync("git", ["-C", w.repo, "show", `${w.a}:proto/src/web/main.ts`], { encoding: "utf8", maxBuffer: 1 << 26 }), html = readFileSync(join(w.repo, "proto/web/index.html"), "utf8");
  const throws = (f) => { try { f(); return false; } catch { return true; } };
  for (const key of ['export const APP_VERSION = "', 'export const APP_BUILD = "', '$("stVer").textContent = ']) {
    const line = src.split("\n").find((l) => l.startsWith(key));
    ok(`置き換え元が無い: ${key}`, throws(() => builder.patchMain(src.replace(line, ""), w.a))); ok(`置き換え元が2件: ${key}`, throws(() => builder.patchMain(`${src}\n${line}\n`, w.a)));
  }
  ok("HTML の SW スクリプトの形が変わったら止まる", throws(() => builder.patchHtml(html.replace('src="app.js"', 'src="app2.js"'), TARGET, w.cA.app)));
  const again = await builder.build({ sha: w.a, out: join(root, "again"), target: TARGET, repo: w.repo }); ok("同じ SHA から同じ6点ができる", again.print === w.cA.print && again.config === w.cA.config);
  ok("A と B は別の6点", w.cA.print !== w.cB.print);
  const rejected = async (o) => builder.build({ sha: w.a, target: TARGET, repo: w.repo, ...o }).then(() => false, () => true);
  ok("既にある出力先を使わない", await rejected({ out: w.outA })); ok("リポジトリの中へ出さない", (await rejected({ out: join(w.repo, "proto/x") })) && !existsSync(join(w.repo, "proto/x")));
  ok("生成のあと、リポジトリに差分が無い", git(w.repo, "status", "--porcelain") === "" && !existsSync(join(w.repo, "proto/web/app.js")));
  // 出力を1か所ずつ壊す
  const breaks = {
    "余分なファイル": (d) => writeFileSync(join(d, "public/extra.txt"), "x"), "隠しファイル": (d) => writeFileSync(join(d, "public/.x"), "x"), "sw.js": (d) => writeFileSync(join(d, "public/sw.js"), "x"), "mocks": (d) => mkdirSync(join(d, "public/mocks")),
    "ソースマップ": (d) => writeFileSync(join(d, `public/${w.cA.app}.map`), "{}"), "直下の余分": (d) => writeFileSync(join(d, ".firebaserc"), "{}"), "リンク": (d) => { rmSync(join(d, "public/icon.png")); symlinkSync(join(w.outA, "public/icon.png"), join(d, "public/icon.png")); },
    "アイコンの差し替え": (d) => cpSync(join(d, "public/icon-192.png"), join(d, "public/icon.png")), "本体の1バイト": (d) => writeFileSync(join(d, "public", w.cA.app), readFileSync(join(d, "public", w.cA.app), "utf8") + " "),
    ...Object.fromEntries([["title", "<title>深蝕 試験</title>", "<title>深蝕</title>"], ["ホーム追加の名前", 'title" content="深蝕 試験"', 'title" content="深蝕"'], ["noindex", '<meta name="robots" content="noindex, nofollow" />', ""], ["SW 登録", "</body>", '<script>navigator.serviceWorker.register("sw.js")</script></body>'], ["固定名の本体", "</body>", '<script src="app.js"></script></body>'], ["別のホスト", "https://demo-trial-example.web.app", "https://other.web.app"]].map(([n, a, b]) => [n, (d) => { const p = join(d, "public/index.html"), s = readFileSync(p, "utf8"); if (!s.includes(a)) throw new Error(`壊せない: ${n}`); writeFileSync(p, s.replace(a, b)); }])),
    ...Object.fromEntries(["name", "short_name", "start_url", "scope"].map((k) => [`manifest の ${k}`, (d) => { const p = join(d, "public/manifest.webmanifest"); writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, "utf8")), [k]: "x" })); }])),
    ...Object.fromEntries([["別サイト", (c) => { c.hosting.site = "other-site"; }], ["書き換え", (c) => { c.hosting.rewrites = [{ source: "**", destination: "/index.html" }]; }], ["デプロイフック", (c) => { c.hosting.predeploy = "true"; }], ["ヘッダー欠落", (c) => { c.hosting.headers = []; }]].map(([n, f]) => [`設定: ${n}`, (d) => { const p = join(d, "firebase.json"), c = JSON.parse(readFileSync(p, "utf8")); f(c); writeFileSync(p, JSON.stringify(c)); }])),
  };
  ok("出力の検査: 元は合格", V.checkOutput(w.outA, { target: TARGET, sha: w.a, icons }).bad.length === 0);
  ok("出力の検査: SHA 違い", V.checkOutput(w.outA, { target: TARGET, sha: w.b, icons }).bad.length > 0);
  for (const [n, f] of Object.entries(breaks)) { const d = join(root, "broken"); cpSync(w.outA, d, { recursive: true }); f(d); ok(`出力の検査: ${n}`, V.checkOutput(d, { target: TARGET, sha: w.a, icons }).bad.length > 0); rmSync(d, { recursive: true }); }
  return fails;
}

/** 配信する出力そのものを試験へ渡す口（browser.mjs の --candidate も同じ関数を通る）。 */
function candidateTests(Bd, w, root) {
  const fails = [], base = { out: w.outA, sha: w.a, files: w.cA.print, config: w.cA.config, target: TARGET, targetLine: verify.targetText(TARGET), repo: w.repo }, passes = (o) => { try { Bd.checkCandidate({ ...base, ...o }); return true; } catch { return false; } };
  if (!passes({})) fails.push("候補: 同じ出力を断った");
  const d = join(root, "cand"); cpSync(w.outA, d, { recursive: true }); writeFileSync(join(d, "public/index.html"), readFileSync(join(d, "public/index.html"), "utf8") + " ");
  for (const [n, o] of Object.entries({ "別の版の出力": { out: w.outB }, "SHA 違い": { sha: w.b }, "6点の指紋違い": { files: w.cB.print }, "設定のハッシュ違い": { config: "x" }, "承認した配信先の違い": { targetLine: `other-project/${TARGET.siteId}` }, "1バイト違い": { out: d }, "サイト違い": { target: { ...TARGET, siteId: "other-site" }, targetLine: `${TARGET.projectId}/other-site` } })) if (passes(o)) fails.push(`候補: 断らない（${n}）`);
  rmSync(d, { recursive: true }); return fails;
}

// ---------- 送信 ----------
async function deployTests(D0, V, w, root) {
  const fails = [], ok = (n, c) => { if (!c) fails.push(n); };
  const box = mkdtempSync(join(root, "send-")), out = join(box, "out"), hist = join(box, "h.json"), calls = join(box, "calls.jsonl");
  const cli = { script: join(HERE, "fake-cli.mjs"), version: "偽" }, env = { HOME: box, PATH: process.env.PATH, LANG: "ja_JP.UTF-8", SECRET_THING: "x", XDG_CONFIG_HOME: "/x" };
  const liveA = { kind: "公開中", id: "R1", sha: w.a, print: w.cA.print }, R1 = D("R1", w.a);
  const n = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").length : 0);
  /** 1回動かす。返り値＝終了コード・CLI の起動が増えた数・表示。 */
  const run = async (o = {}) => {
    rmSync(out, { recursive: true, force: true }); cpSync(w.outB, out, { recursive: true }); o.damage?.(out);
    writeFileSync(hist, o.rawHistory ?? JSON.stringify(o.rows ?? [R1])); writeFileSync(join(box, "mode.txt"), o.mode ?? "ok");
    const args = { sha: w.b, out, files: w.cB.print, config: w.cB.config, target: verify.targetText(TARGET), approved: V.stateText(o.approved ?? liveA), history: hist, account: ACCOUNT, previous: "reflected", ...o.args };
    let said = ""; const was = n();
    const code = await D0.deploy([...Object.entries(args).filter(([, v]) => v !== null).flatMap(([k, v]) => ["--" + k, v]), ...(o.extra ?? [])], { target: o.target ?? TARGET, repo: w.repo, env: { ...env, ...o.env }, fetcher: o.fetcher ?? serve(w.outA), cli, loggedIn: o.loggedIn ?? (() => true), say: (s) => { said += s + "\n"; }, ...(o.tip ? { tip: o.tip } : {}) });
    return { code, calls: n() - was, said };
  };
  const sent = (name, r, code) => ok(`${name}: 起動1回・終わり方${code}（${r.calls}・${r.code}）${r.calls ? "" : r.said}`, r.calls === 1 && r.code === code && /結果は、まだ決まっていない/.test(r.said) && !/起動する前に止めた/.test(r.said));
  const stopped = (name, r, code = 2) => ok(`${name}: 起動0回・終わり方${code}（${r.calls}・${r.code}）`, r.calls === 0 && r.code === code && /CLI を起動する前に止めた/.test(r.said) && !r.said.includes("CLI を起動した"));

  sent("公開中から", await run(), 0);
  const last = JSON.parse(readFileSync(calls, "utf8").trim().split("\n").at(-1));
  ok("CLI の引数が決めたとおり", JSON.stringify(last.args) === JSON.stringify(["deploy", "--only", "hosting", "--project", TARGET.projectId, "--config", "firebase.json", "--account", ACCOUNT, "--message", `trial ${w.b}`]));
  ok(`CLI へ渡す環境変数: ${last.env.join(" ")}`, last.env.every((k) => ["HOME", "PATH", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "__CF_USER_TEXT_ENCODING"].includes(k)));
  ok("CLI を動かす場所", last.cwd.endsWith("/out"));
  sent("未公開から", await run({ approved: { kind: "未公開" }, rows: [], fetcher: serve(null), args: { previous: "none" } }), 0);
  sent("停止中から", await run({ approved: { kind: "停止中", id: "R2" }, rows: [{ id: "R2", kind: "disable" }, R1], fetcher: serve(null) }), 0);
  sent("CLI が失敗で終わる", await run({ mode: "fail" }), 4); sent("CLI が途中で切れる", await run({ mode: "killed" }), 4);

  // 異常（公開の状態が違う・前の送信が終わっていない）
  stopped("前の送信が終わっていない", await run({ args: { previous: "unknown" } }), 3);
  stopped("もう候補が公開されている", await run({ rows: [D("R2", w.b), R1], fetcher: serve(w.outB) }), 3);
  stopped("新しい行が増えている", await run({ rows: [D("R2", w.a), R1] }), 3);
  stopped("履歴を読めない", await run({ rawHistory: "{" }), 3); stopped("通信断", await run({ fetcher: serve(w.outA, () => null) }), 3);
  stopped("停止中で通信断", await run({ approved: { kind: "停止中", id: "R2" }, rows: [{ id: "R2", kind: "disable" }], fetcher: serve(null, () => null) }), 3);
  stopped("未公開のはずが配られている", await run({ approved: { kind: "未公開" }, rows: [] }), 3);
  for (const path of ["/", "/index.html"]) stopped(`未公開のはずが、${path} だけに残っている`, await run({ approved: { kind: "未公開" }, rows: [], fetcher: async (url) => (new URL(url).pathname === path ? serve(w.outA)(url) : new Response("x", { status: 404 })) }), 3);
  for (const [name, damage] of Object.entries({ "6点の1バイト": () => { const q = join(out, "public/index.html"); writeFileSync(q, readFileSync(q, "utf8") + " "); }, "設定": () => writeFileSync(join(out, "firebase.json"), "{}"), "余分なファイル": () => writeFileSync(join(out, "public/x"), "x") })) { let hit = false; stopped(`応答を待つ間の変更: ${name}`, await run({ fetcher: async (url) => { if (!hit) { hit = true; damage(); } return serve(w.outA)(url); } })); }
  stopped("応答が1バイト違う", await run({ fetcher: serve(w.outA, (f, r) => (f === "icon.png" ? { ...r, body: Buffer.concat([r.body, Buffer.from([0])]) } : r)) }), 3);
  // ほかの違い
  for (const k of ["FIREBASE_TOKEN", "GOOGLE_APPLICATION_CREDENTIALS", "CLOUDSDK_CONFIG", "GCLOUD_PROJECT", "FIREBASE_HOSTING_API_URL"]) { const r = await run({ env: { [k]: "himitsu-value" } }); stopped(`環境変数 ${k}`, r); ok(`${k} の値を出さない`, r.said.includes(k) && !r.said.includes("himitsu-value")); }
  stopped("未ログイン", await run({ loggedIn: () => false }));
  stopped("main の SHA", await run({ args: { sha: w.a } })); stopped("短い SHA", await run({ args: { sha: w.b.slice(0, 12) } })); stopped("先端が動いた", await run({ tip: () => w.a }));
  stopped("6点が承認と違う", await run({ args: { files: w.cA.print } })); stopped("設定が承認と違う", await run({ args: { config: w.cA.print } }));
  stopped("検査後の1バイト変更", await run({ damage: (d) => { const p = join(d, "public/index.html"); writeFileSync(p, readFileSync(p, "utf8") + " "); } }));
  stopped("余分なファイル", await run({ damage: (d) => writeFileSync(join(d, "public/x"), "x") })); stopped("設定に別サイト", await run({ damage: (d) => { const p = join(d, "firebase.json"); writeFileSync(p, readFileSync(p, "utf8").replaceAll(TARGET.siteId, "other-site")); } }));
  for (const [name, o] of Object.entries({ 両方: { projectId: "other-project", siteId: "other-site" }, プロジェクトだけ: { ...TARGET, projectId: "other-project" }, サイトだけ: { ...TARGET, siteId: "other-site" } })) { stopped(`配信先の指定が違う（${name}）`, await run({ target: o, fetcher: (url, x) => serve(w.outA)(url, x) })); stopped(`承認した配信先が違う（${name}）`, await run({ args: { target: verify.targetText(o) } })); }
  for (const [name, extra] of Object.entries({ "--token": ["--token", "x"], "--project": ["--project", "other"], "--only": ["--only", "functions"], "同じ引数を2回": ["--sha", w.b], "名前の無い値": ["x", "y"], "値の無い引数": ["--force"] })) stopped(`余分な引数 ${name}`, await run({ extra }));
  for (const k of ["target", "account", "approved", "previous", "history", "files", "config"]) stopped(`引数の不足 --${k}`, await run({ args: { [k]: null } }));
  { writeFileSync(join(w.repo, "stray.txt"), "x"); stopped("追跡していないファイル", await run()); rmSync(join(w.repo, "stray.txt")); }
  { git(w.repo, "checkout", "-q", "-b", "tmp-branch"); stopped("detached でない", await run()); git(w.repo, "checkout", "-q", "--detach"); git(w.repo, "branch", "-qD", "tmp-branch"); }

  // 応答の消失から反映まで：1回の承認につき、起動は1回だけ
  for (const [name, approved, old, was] of [["未公開", { kind: "未公開" }, [], null], ["停止中", { kind: "停止中", id: "R2" }, [{ id: "R2", kind: "disable" }, R1], null], ["公開中", liveA, [R1], w.outA]]) {
    let launches = 0; const site = { rows: old, dir: was }, look = async () => V.sendResult({ history: V.readHistory(site.rows), resp: await V.observe(TARGET, { fetcher: serve(site.dir), knownApps: [w.cB.app] }), approved, candidate: { sha: w.b, print: w.cB.print } });
    const first = await run({ approved, rows: site.rows, fetcher: serve(site.dir), mode: "killed" }); launches += first.calls;
    const r1 = await look(); site.rows = [D("N1", w.b), ...old]; const r2 = await look(); site.dir = w.outB; const r3 = await look();
    ok(`応答の消失（${name}）: 未確定 → 未確定 → 反映（${r1}・${r2}・${r3}）`, r1 === "未確定" && r2 === "未確定" && r3 === "反映" && V.mayResume({ stoppedAt: "送信の結果", hadConflict: false, otherOperation: false, result: r3 }));
    const again = await run({ approved, rows: site.rows, fetcher: serve(site.dir) }); launches += again.calls;
    ok(`同じ承認でもう一度動かしても送らない（${name}・計${launches}回）`, again.code === 3 && launches === 1);
  }
  // 端末の設定の読み取り（架空の設定）
  mkdirSync(join(box, ".config/configstore"), { recursive: true }); writeFileSync(join(box, ".config/configstore/firebase-tools.json"), JSON.stringify({ user: { email: "a@example.com" }, tokens: { refresh_token: "x" }, additionalAccounts: [{ user: { email: "b@example.com" }, tokens: { refresh_token: "x" } }, { user: { email: "c@example.com" }, tokens: {} }] }));
  ok("ログイン済みの判定", ["a", "b"].every((x) => D0.isLoggedIn(`${x}@example.com`, { HOME: box })) && !["c", "d"].some((x) => D0.isLoggedIn(`${x}@example.com`, { HOME: box })) && !D0.isLoggedIn("a@example.com", { HOME: join(box, "none") }));
  return fails;
}

// ---------- 候補の試験では Firebase CLI を起動しない ----------
export async function sceneTests(E, root) {
  const fails = [], ok = (name, cond) => { if (!cond) fails.push(name); }, cli = { script: join(HERE, "fake-cli.mjs") };
  /** browser.mjs と同じ選び方で場面を動かし、偽の CLI の起動を数える。 */
  const run = async (o, projectId) => {
    const box = mkdtempSync(join(root, "scene-")), cwd = join(box, "emu"), ran = []; mkdirSync(cwd);
    const jobs = { G3: async () => { ran.push("G3"); }, "G6②": async () => { ran.push("G6②"); }, [E.EMULATOR]: async () => { ran.push(E.EMULATOR); const p = E.startEmulator({ projectId, cwd, home: box, cli }); await new Promise((r) => p.once("close", r)); } };
    let stopped = false; for (const n of E.scenesOf(Object.keys(jobs), o)) await jobs[n]().catch(() => { stopped = true; });
    const calls = existsSync(join(box, "calls.jsonl")) ? readFileSync(join(box, "calls.jsonl"), "utf8").trim().split("\n").map((x) => JSON.parse(x)) : [];
    return { ran: ran.join(" "), calls, stopped };
  };
  const all = `G3 G6② ${E.EMULATOR}`, s = await run({ candidate: null }, TARGET.projectId);
  ok("見本: 全部の場面を動かし、架空のIDで1回だけ起動する", s.ran === all && !s.stopped && s.calls.length === 1 && JSON.stringify(s.calls[0].args) === JSON.stringify(["emulators:start", "--only", "hosting", "--project", "demo-trial-example", "--config", "firebase.json"]));
  ok("見本: 名指しで動かせる", (await run({ candidate: null, only: E.EMULATOR }, TARGET.projectId)).calls.length === 1);
  for (const id of ["trial-example", "demo-cand-example"]) for (const only of ["", E.EMULATOR]) { const r = await run({ candidate: { sha: "x" }, only }, id); ok(`候補（${id}${only && "・名指し"}）: 起動0回で、ほかの場面は減らない（${r.calls.length}回・${r.ran}）`, r.calls.length === 0 && !r.stopped && r.ran === (only ? "" : "G3 G6②")); }
  for (const id of ["trial-example", "x-demo-example"]) { const r = await run({ candidate: null }, id); ok(`demo- でないID（${id}）は、起動する前に断る`, r.calls.length === 0 && r.stopped); }
  const src = readFileSync(join(HERE, "browser.mjs"), "utf8"); ok("browser.mjs は、CLI の起動と場面の選び方を emulator.mjs だけに任せる", !src.includes("child_process") && src.includes("scenesOf(Object.keys(jobs), { candidate, only })") && src.includes("startEmulator({ projectId: SAMPLE.projectId,"));
  return fails;
}

// ---------- 条件を1つずつ外す ----------
const VERIFY_CUTS = [
  ["いまの状態: 停止中の応答を見ない", 'resp.kind === "none" ? { kind: "停止中", id: head.id } : UNDECIDED', '{ kind: "停止中", id: head.id }'],
  ["いまの状態: 未公開の応答を見ない", 'return resp.kind === "none" ? { kind: "未公開" } : UNDECIDED', 'return { kind: "未公開" }'],
  ["いまの状態: 読めない応答を「なし」とする", 'if (!history || resp.kind === "unread") return UNDECIDED;', 'if (!history) return UNDECIDED; if (resp.kind === "unread") resp = { kind: "none" };'],
  ["いまの状態: 読めない履歴を空とする", "if (!Array.isArray(rows)) return null;", "if (!Array.isArray(rows)) return [];"],
  ["いまの状態: 履歴と応答の SHA を比べない", " || resp.sha !== head.sha) return UNDECIDED", ") return UNDECIDED"],
  ["いまの状態: 中身の不一致を見ない", 'resp.kind !== "game" || !resp.sound || !head.sha', 'resp.kind !== "game" || !head.sha'],
  ["承認前: リリースIDを見ない", "&& state.id === lastApproved;", ";"],
  ["承認前: 未公開で承認の有無を見ない", "? lastApproved === null :", "? true :"],
  ["送信直前: 決まらないを通す", 'state.kind !== "決まらない" && stateText', "stateText"],
  ["送信直前: 種類だけを比べる", "stateText(state) === stateText(approved)", "state.kind === approved.kind"],
  ["結果: 前の矛盾を忘れる", 'if (hadConflict) return "矛盾";', ""],
  ["結果①: 2件以上を見ない", 'if (fresh && fresh.length >= 2) return "矛盾";', ""],
  ["結果②: 配信かどうかを見ない", 'fresh[0].kind !== "deploy" || ', ""],
  ["結果②: メッセージの SHA を見ない", " || fresh[0].sha !== candidate.sha)) return", ")) return"],
  ["結果③: 先頭の消失を見ない", 'if (history && headAt < 0) return "矛盾";', ""],
  ["結果④: 応答の食い違いを見ない", 'if (isOther) return "矛盾";', ""],
  ["結果④: 一部だけ読めた応答の食い違いを捨てる", 'resp.kind === "unread" ? differs(resp, candidate.print) && differs(resp, before)', 'resp.kind === "unread" ? false'], ["結果④: 片方と違うだけで矛盾とする", "differs(resp, candidate.print) && differs(resp, before)", "differs(resp, candidate.print) || differs(resp, before)"],
  ["結果: 6点の指紋を比べない", "resp.sha === candidate.sha && resp.print === candidate.print", "resp.sha === candidate.sha"],
  ["結果: 反映を矛盾より先に見る", "// 1. 矛盾\n", 'if (history?.[0]?.sha === candidate.sha && isCandidate) return "反映";\n'],
  ["結果: 未確定を反映とする", '// 3. 未確定\n  return "未確定";', 'return "反映";'],
  ["再開: 止まった所を見ない", 'stoppedAt === "送信の結果" && ', ""], ["再開: 矛盾を見ない", "!hadConflict && !otherOperation", "!otherOperation"], ["再開: 別の操作を見ない", " && !otherOperation && result", " && result"],
  ["履歴: ID の重複を見ない", " || seen.has(r.id)", ""], ["履歴: 配信の SHA を手で足せる", 'if (r.kind === "deploy" && r.sha !== undefined) return null;', ""],
];
const CANDIDATE_CUTS = [["候補: 6点を比べない", "if (c.print !== files) throw", "if (false) throw"], ["候補: 設定を比べない", "if (c.config !== config) throw", "if (false) throw"], ["候補: 配信先を比べない", "if (targetLine !== targetText(target)) throw", "if (false) throw"], ["候補: 出力を検査しない", "if (c.bad.length) throw new Error(`出力の検査に通らない:\\n${c.bad.join(\"\\n\")}`);\n  if (c.print", "if (c.print"]];
const SWAPS = { "照合の入れ替え: 送信直前に結果の条件": (V) => ({ ...V, beforeSend: (s, a) => s.kind === "公開中" && V.stateText(s) !== V.stateText(a) }), "照合の入れ替え: 結果に送信直前の条件": (V) => ({ ...V, sendResult: (x) => (V.beforeSend(V.currentState(x.history, x.resp), x.approved) ? "反映" : "未確定") }), "照合の入れ替え: 承認前に送信直前の条件": (V) => ({ ...V, beforeApproval: (s) => V.beforeSend(s, s) }) };
const LIVE_CUTS = [
  ["応答: 5xx を読めたとする", "r.status >= 500 || ", ""], ["応答: 本体の名前とハッシュを比べない", "app && apps[app] === app ?", "app ?"], ["応答: 別の版の本体を見ない", " && Object.values(apps).filter((v) => v !== \"-\").length === 1", ""], ["応答: 2つの入口を比べない", ' && files["/"] === files["index.html"]', ""],
  ["公開後: no-store を見ない", "bad.push(`no-store が無い: ${where}`)", "void 0"], ["公開後: X-Robots-Tag を見ない", "bad.push(`X-Robots-Tag が無い: ${where}`)", "void 0"], ["公開後: 404 を見ない", "bad.push(`404 でない: /${f}`)", "void 0"], ["公開後: 中身を比べない", "bad.push(`中身が違う: ${origin}${f}`)", "void 0"],
];
const SCENE_CUTS = [["場面: 候補でもエミュレータを動かす", " && !(candidate && n === EMULATOR)", ""], ["場面: demo- でないIDを断らない", "if (!/^demo-/.test(projectId)) throw", "if (false) throw"], ["場面: demo- を途中でもよいとする", "/^demo-/", "/demo-/"]];
const DEPLOY_CUTS = [
  ["送信直前の照合をしない", "if (!beforeSend(now, approved)) throw", "if (false) throw"], ["環境変数を見ない", "if (vars.length) throw", "if (false) throw"], ["環境変数を全部渡す", "env: childEnv(env) }", "env }"], ["前の送信を見ない", 'if (!["none", "reflected", "closed"].includes(a.previous)) throw', "if (false) throw"],
  ["出力を起動の直前に見ない", "checkCandidate({ out, sha", "void ({ out, sha"], ["コミットと先端を見ない", "checkSource(a.sha, {", "void ({"], ["出力を、応答を待つ前に見る", "const approved = parseState(a.approved), ", "checkCandidate({ out, sha: a.sha, files: a.files, config: a.config, target, targetLine: a.target, repo }); const approved = parseState(a.approved), ", "    checkCandidate({ out, sha: a.sha, files: a.files, config: a.config, target, targetLine: a.target, repo });\n    say(", "    say("],
  ["ログインを見ない", "if (!loggedIn(a.account, env)) throw", "if (false) throw"],
  ["2回送る", "p.once(\"close\", (n) => done(n));", "p.once(\"close\", (n) => { const q = spawn(process.execPath, [run.script, ...run.args], { cwd: run.cwd, env: run.env, stdio: \"ignore\" }); q.once(\"close\", () => done(n)); });"],
];
let serial = 0;
/** 道具の写しを作り、1か所だけ変えて読み込む。 */
async function cut(root, file, ...pairs) {
  const dir = join(root, `cut-${serial++}`); mkdirSync(dir); for (const f of ["verify.mjs", "build.mjs", "deploy.mjs", "emulator.mjs"]) cpSync(join(HERE, f), join(dir, f));
  let src = readFileSync(join(dir, file), "utf8");
  for (let i = 0; i < pairs.length; i += 2) { if (src.split(pairs[i]).length !== 2) throw new Error(`外す条件が1件でない: ${pairs[i].slice(0, 60)}`); src = src.replace(pairs[i], () => pairs[i + 1]); }
  writeFileSync(join(dir, file), src); return import(pathToFileURL(join(dir, file)).href);
}

/** target・candidate を渡すと、A は渡された候補の出力そのもの（作り直さない）、B だけを同じ配信先で作る。 */
export async function prepare(root, target = TARGET, candidate = null) {
  const w = makeRepo(root); if (candidate) { w.b = w.a; w.a = candidate.sha; w.outA = candidate.out; w.cA = candidate.c; w.outB = join(root, "out-b"); w.cB = await builder.build({ sha: w.b, out: w.outB, target, repo: w.repo }); return w; }
  w.outA = join(root, "out-a"); w.outB = join(root, "out-b");
  w.cA = await builder.build({ sha: w.a, out: w.outA, target, repo: w.repo }); w.cB = await builder.build({ sha: w.b, out: w.outB, target, repo: w.repo });
  return w;
}
async function main() {
  const root = mkdtempSync(join(tmpdir(), "trial-test-")); let bad = 0;
  const say = (name, fails, note = "") => { console.log(`${fails.length ? "❌" : "✅"} ${name}${note}`); for (const f of fails.slice(0, 12)) console.log(`   - ${f}`); bad += fails.length; };
  try {
    const at = process.argv.indexOf("--cut");
    if (at < 0) {
      const p = pureTests(verify); say("判定の関数（G7）", p.fails, `  組み合わせ ${p.count}・送信の結果 ${JSON.stringify(p.tally)}`);
      const noTarget = []; try { verify.readTarget(join(root, "none.json")); noTarget.push("target.json が無くても進む"); } catch { /* 止まる */ }
      for (const t of [{ projectId: "abcdef" }, { projectId: "abcdef", siteId: "ABC" }, { projectId: "abcdef", siteId: "abcdef", x: 1 }]) { try { verify.checkTarget(t); noTarget.push(`断らない: ${JSON.stringify(t)}`); } catch { /* 止まる */ } }
      say("配信先の指定（G1）", noTarget);
      const w = await prepare(root);
      say("生成と出力の検査（G2・G3・G5）", await buildTests(verify, w, root)); say("候補の出力の受け取り（G2）", candidateTests(builder, w, root)); say("応答の読み取りと公開後の検査（G2・G4・G5）", await liveTests(verify, w)); say("候補の試験では CLI を起動しない（§9。偽の CLI）", await sceneTests(emulator, root)); say("送信（G1・G2・G7。偽の CLI）", await deployTests(deployer, verify, w, root));
    } else {
      const [i, n] = (process.argv[at + 1] ?? "").split("/").map(Number); if (!(n >= 1 && i >= 1 && i <= n)) throw new Error("--cut は 1/3 の形で渡す");
      const w = await prepare(root), jobs = [
        ...VERIFY_CUTS.map(([name, a, b]) => [name, async () => pureTests(await cut(root, "verify.mjs", a, b)).fails]), ...Object.entries(SWAPS).map(([name, f]) => [name, async () => pureTests(f(verify)).fails]),
        ...LIVE_CUTS.map(([name, a, b]) => [name, async () => liveTests(await cut(root, "verify.mjs", a, b), w)]), ...CANDIDATE_CUTS.map(([name, a, b]) => [name, async () => candidateTests(await cut(root, "build.mjs", a, b), w, root)]), ...SCENE_CUTS.map(([name, a, b]) => [name, async () => sceneTests(await cut(root, "emulator.mjs", a, b), root)]), ...DEPLOY_CUTS.map(([name, ...x]) => [name, async () => deployTests(await cut(root, "deploy.mjs", ...x), verify, w, root)]),
      ], mine = jobs.filter((_, k) => k % n === i - 1), alive = [];
      for (const [name, f] of mine) if (!(await f()).length) alive.push(`外しても落ちない: ${name}`);
      say(`条件を1つずつ外すと落ちる（${i}/${n}）`, alive, `  ${mine.length}通り（全部で ${jobs.length}）`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
  console.log(bad ? `不合格 ${bad}件` : "全部合格"); process.exitCode = bad ? 1 : 0;
}
if (verify.isMain(import.meta.url)) await main();
