// 試験版の配信：照合（正本＝docs/trial-hosting-design.md §2・§3・§4）。読むだけで、何も送らない。
//   「いまの状態」（currentState）と、承認との3つの照合（beforeApproval・beforeSend・sendResult）は、わざと別々の関数にしている。1つにまとめない。
//   公開履歴は、人がコンソールの Release history を読んで JSON に写す（新しい順）:
//     [{ "id": "リリースID", "kind": "deploy|rollback|disable", "message": "trial <完全なSHA>", "sha": "差し戻しで、元の配信の行から読んだ SHA（任意）" }]
//   実行（読み取りだけ）:
//     node verify.mjs state  --history h.json [--last-approved リリースID|none] [--app app.<ハッシュ>.js]   いまの状態。--last-approved を付けると承認前の照合も行う
//     node verify.mjs result --history h.json --approved "状態" --sha SHA --files 指紋 --had-conflict yes|no   送信の結果
//     node verify.mjs live   --out 出力                              公開後の検査（G2・G4・G5 のうち、応答で見られるもの）
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXED = ["icon-180.png", "icon-192.png", "icon.png", "index.html", "manifest.webmanifest"];
export const ICONS = FIXED.filter((f) => f.endsWith(".png"));
export const APP_NAME = /^app\.([0-9a-f]{64})\.js$/;
export const SHA = /^[0-9a-f]{40}$/;
export const TITLE = "深蝕 試験";
export const sha256 = (b) => createHash("sha256").update(b).digest("hex");
export const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- 配信先（target.json） ----------
/** 配信先はこのファイルだけから決める。引数や環境変数では変えられない。 */
export function readTarget(path = join(HERE, "target.json")) {
  let raw; try { raw = readFileSync(path, "utf8"); } catch { throw new Error("target.json が無い（専用プロジェクトの作成と統合のあとで足す）"); }
  return checkTarget(JSON.parse(raw));
}
export function checkTarget(t) {
  const id = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
  if (!t || !sameJson(Object.keys(t).sort(), ["projectId", "siteId"]) || !id.test(t.projectId) || !id.test(t.siteId)) throw new Error("target.json の形が違う（projectId と siteId だけ）");
  return { projectId: t.projectId, siteId: t.siteId };
}
/** 承認のときに示す、配信先の1行。プロジェクトとサイトを両方とも見せて、両方とも比べる。 */
export const targetText = (t) => `${t.projectId}/${t.siteId}`;
export const hostOf = (t) => `${t.siteId}.web.app`;
export const configOf = (t) => ({ hosting: { site: t.siteId, public: "public", headers: [{ source: "**", headers: [{ key: "Cache-Control", value: "no-store" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }] }] } });

// ---------- 6点 ----------
/** 6点の指紋＝FIXED の順のハッシュ5つと、本体のハッシュを「.」でつないだもの。一部しか読めないときも、1つずつ比べられる。 */
export const filesPrint = (files, app) => [...FIXED.map((f) => files[f] ?? "-"), files[app] ?? "-"].join(".");
export const PRINT = /^[0-9a-f]{64}(\.[0-9a-f]{64}){5}$/;
export const appOf = (print) => `app.${print.split(".")[5]}.js`;
/** 本体に埋めた完全な SHA。版の表示（…-trial.<先頭12桁>）と、同じ先頭を持つ40桁が、それぞれ1種類だけのときに読めたとする。 */
export function shaInApp(js) {
  const heads = new Set([...js.matchAll(/\d+\.\d+\.\d+-trial\.([0-9a-f]{12})(?![0-9a-f])/g)].map((m) => m[1]));
  if (heads.size !== 1) return null;
  const [head] = heads, full = new Set([...js.matchAll(/(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/g)].map((m) => m[0]).filter((s) => s.startsWith(head)));
  return full.size === 1 ? [...full][0] : null;
}

/** 出力の検査。悪い所を全部並べて返す（空なら合格）。icons＝承認したコミットのアイコン（名前→ハッシュ）。 */
export function checkOutput(dir, { target, sha, icons }) {
  const bad = [], need = (ok, why) => { if (!ok) bad.push(why); };
  const files = {};
  let top, pub;
  try { top = readdirSync(dir).sort(); pub = readdirSync(join(dir, "public")).sort(); } catch { return { bad: ["出力が読めない"], files, print: null, config: null, app: null }; }
  need(sameJson(top, ["firebase.json", "public"]), `出力の直下が firebase.json と public だけでない: ${top.join(" ")}`);
  need(lstatSync(dir).isDirectory() && lstatSync(join(dir, "public")).isDirectory(), "出力か public がリンク");
  const apps = pub.filter((f) => APP_NAME.test(f)), app = apps.length === 1 ? apps[0] : null;
  need(app !== null, "本体（app.<ハッシュ>.js）が1つでない");
  need(sameJson(pub, [...FIXED, ...apps].sort()), `public が6点だけでない: ${pub.join(" ")}`);
  for (const f of pub) { if (!lstatSync(join(dir, "public", f)).isFile()) { need(false, `ふつうのファイルでない: ${f}`); continue; } files[f] = sha256(readFileSync(join(dir, "public", f))); }
  const text = (f) => (files[f] ? readFileSync(join(dir, "public", f), "utf8") : "");
  if (app) {
    const js = text(app);
    need(files[app] === APP_NAME.exec(app)[1], "本体の名前と中身のハッシュが違う");
    need(shaInApp(js) === sha, "本体に埋めた SHA が違う");
    need(js.includes(`https://${hostOf(target)}`), "本体に正規のホストの照合が無い");
    need(!/sourceMappingURL/.test(js), "本体にソースマップの参照がある");
    need(!/serviceWorker/.test(js), "本体に SW の処理がある");
  }
  for (const f of ICONS) need(files[f] && files[f] === icons[f], `アイコンが承認したコミットと違う: ${f}`);
  const html = text("index.html");
  need(html.includes(`<title>${TITLE}</title>`), "HTML の title が違う");
  need(html.includes(`<meta name="apple-mobile-web-app-title" content="${TITLE}" />`), "HTML の apple-mobile-web-app-title が違う");
  need(html.includes(`<meta name="robots" content="noindex, nofollow" />`), "HTML に noindex が無い");
  need(!/serviceWorker|sw\.js/.test(html), "HTML に SW の処理がある");
  need(!/["'/]app\.js/.test(html), "HTML に固定名の app.js がある");
  need(app !== null && html.split(app).length === 2, "HTML が本体を1回だけ参照していない");
  need(html.includes(`"https://${hostOf(target)}"`), "HTML に正規のホストの照合が無い");
  let man = {}; try { man = JSON.parse(text("manifest.webmanifest")); } catch { need(false, "manifest が読めない"); }
  need(man.name === TITLE && man.short_name === TITLE, "manifest の名前が違う");
  need(man.start_url === "/" && man.scope === "/", "manifest の start_url・scope がルートでない");
  let config = null;
  try { const raw = readFileSync(join(dir, "firebase.json")); config = sha256(raw); need(sameJson(JSON.parse(raw), configOf(target)), "firebase.json が決めた形と違う"); } catch { need(false, "firebase.json が読めない"); }
  return { bad, files, print: filesPrint(files, app), config, app };
}

// ---------- 公開履歴（人が写したもの） ----------
/** 読めなければ null（空の履歴 [] とは区別する）。 */
export function readHistory(rows) {
  if (!Array.isArray(rows)) return null;
  const seen = new Set(), out = [];
  for (const r of rows) {
    if (!r || typeof r.id !== "string" || !/^\S+$/.test(r.id) || seen.has(r.id) || !["deploy", "rollback", "disable"].includes(r.kind)) return null;
    if ((r.message !== undefined && typeof r.message !== "string") || (r.sha !== undefined && !SHA.test(r.sha))) return null;
    seen.add(r.id);
    const inMessage = /^trial ([0-9a-f]{40})$/.exec(r.message ?? "")?.[1] ?? null;
    if (r.kind === "deploy" && r.sha !== undefined) return null; // 配信の SHA はメッセージからだけ読む
    out.push({ id: r.id, kind: r.kind, sha: r.kind === "disable" ? null : inMessage ?? r.sha ?? null });
  }
  return out;
}

// ---------- 正規URLの応答 ----------
/** 1つ取る。通信の失敗・5xx・429・転送は null（「配られていない」証拠にしない）。 */
async function get(fetcher, url) {
  try {
    const r = await fetcher(url, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(30_000) });
    if (r.status >= 500 || r.status === 429 || (r.status >= 300 && r.status < 400)) return null;
    return { status: r.status, headers: r.headers, body: Buffer.from(await r.arrayBuffer()) };
  } catch { return null; }
}
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
/** ゲームのファイルとして配られているか。応答の番号ではなく中身で見る。 */
const isGame = {
  "index.html": (b) => { const s = b.toString("utf8"); return s.includes(`<title>${TITLE}</title>`) || /app\.[0-9a-f]{64}\.js/.test(s); },
  "manifest.webmanifest": (b) => { try { return /深蝕/.test(JSON.parse(b.toString("utf8")).name); } catch { return false; } },
  png: (b) => b.subarray(0, 4).equals(PNG),
  app: (b) => shaInApp(b.toString("utf8")) !== null,
};
/** 正規URLの応答をまとめる。1つずつ、ハッシュ／"-"（ゲームとして配られていない）／null（読めない）で残す。「/」と「/index.html」は別々に見る。
 *  kind: "unread"＝読めないものがある／"none"＝何も配られていない／"game"＝何か配られている。
 *  sound＝6点がそろい、2つの入口が同じ中身で、本体の名前と中身のハッシュが同じで、埋めた SHA が読める。knownApps＝HTML から分からなくても見に行く本体の名前（候補と、承認のときの版）。 */
export async function observe(target, { fetcher = fetch, knownApps = [] } = {}) {
  const base = `https://${hostOf(target)}/`, files = {}, apps = {}, html = {}, js = {};
  await Promise.all(["/", ...FIXED].map(async (f) => {
    const r = await get(fetcher, f === "/" ? base : base + f), name = f === "/" ? "index.html" : f;
    files[f] = !r ? null : (isGame[name] ?? isGame.png)(r.body) ? sha256(r.body) : "-";
    if (r && name === "index.html") html[f] = r.body.toString("utf8");
  }));
  const named = [...new Set(Object.values(html).flatMap((s) => s.match(/app\.[0-9a-f]{64}\.js/g) ?? []))];
  await Promise.all([...new Set([...named, ...knownApps])].map(async (f) => {
    const r = await get(fetcher, base + f), h = APP_NAME.exec(f)[1];
    apps[h] = !r ? null : isGame.app(r.body) || sha256(r.body) === h ? sha256(r.body) : "-";
    if (r) js[h] = r.body.toString("utf8");
  }));
  const all = [...Object.values(files), ...Object.values(apps)], seen = { files, apps };
  if (all.includes(null)) return { kind: "unread", ...seen };
  if (all.every((v) => v === "-")) return { kind: "none", ...seen };
  const app = named.length === 1 ? APP_NAME.exec(named[0])[1] : null, sha = app && apps[app] === app ? shaInApp(js[app]) : null;
  const sound = Object.values(files).every((v) => v !== "-") && files["/"] === files["index.html"] && sha !== null && Object.values(apps).filter((v) => v !== "-").length === 1;
  return { kind: "game", sound, sha, print: [...FIXED.map((f) => files[f]), app ? apps[app] : "-"].join("."), ...seen };
}
/** 読めた分だけで、応答が want（6点の指紋。null＝何も配られていない）と違うと言えるか。読めないものは、違う証拠にも同じ証拠にもしない。 */
export function differs(resp, want) {
  const w = want?.split("."), app = w?.[5], at = (f) => (w ? w[FIXED.indexOf(f === "/" ? "index.html" : f)] : "-");
  return Object.entries(resp.files).some(([f, v]) => v !== null && v !== at(f)) || Object.entries(resp.apps).some(([h, v]) => v !== null && v !== (h === app ? app : "-"));
}

// ---------- いまの状態（§2）。承認の内容も、送信の前か後かも見ない ----------
export const UNDECIDED = { kind: "決まらない" };
export function currentState(history, resp) {
  if (!history || resp.kind === "unread") return UNDECIDED;
  const head = history[0];
  if (!head) return resp.kind === "none" ? { kind: "未公開" } : UNDECIDED;
  if (head.kind === "disable") return resp.kind === "none" ? { kind: "停止中", id: head.id } : UNDECIDED;
  if (resp.kind !== "game" || !resp.sound || !head.sha || resp.sha !== head.sha) return UNDECIDED;
  return { kind: "公開中", id: head.id, sha: head.sha, print: resp.print };
}
/** 承認のときに示す1行。そのまま引数で渡し戻す。 */
export const stateText = (s) => [s.kind, s.id, s.sha, s.print].filter(Boolean).join(":");
export function parseState(text) {
  const [kind, id, sha, print, ...rest] = String(text).split(":"), n = String(text).split(":").length;
  if (!rest.length) {
    if (kind === "未公開" && n === 1) return { kind };
    if (kind === "停止中" && n === 2 && id) return { kind, id };
    if (kind === "公開中" && id && SHA.test(sha) && PRINT.test(print ?? "")) return { kind, id, sha, print };
  }
  throw new Error("承認のときの状態の書き方が違う");
}

// ---------- 照合1：承認前 ----------
/** lastApproved＝最後に承認された操作のリリースID（まだ何も承認していなければ null）。 */
export const beforeApproval = (state, lastApproved) => state.kind === "未公開" ? lastApproved === null : state.kind !== "決まらない" && lastApproved !== null && state.id === lastApproved;

// ---------- 照合2：送信直前 ----------
export const beforeSend = (state, approved) => state.kind !== "決まらない" && stateText(state) === stateText(approved);

// ---------- 照合3：送信の結果。上から順に見て、最初に当たったもの ----------
/** candidate＝{sha, print}。hadConflict＝この送信が、前に一度でも「矛盾」になったか（人が作業記録を見て答える）。 */
export function sendResult({ history, resp, approved, candidate, hadConflict = false }) {
  const headAt = !history ? -1 : approved.kind === "未公開" ? history.length : history.findIndex((r) => r.id === approved.id);
  const fresh = !history ? null : headAt < 0 ? history : history.slice(0, headAt);
  const before = approved.kind === "公開中" ? approved.print : null;
  const isCandidate = resp.kind === "game" && resp.sound && resp.sha === candidate.sha && resp.print === candidate.print;
  const isBefore = before ? resp.kind === "game" && resp.sound && resp.sha === approved.sha && resp.print === before : resp.kind === "none";
  // 一部しか読めないときは、読めた分だけで、候補とも承認のときの状態とも違うと言えるかを見る
  const isOther = resp.kind === "unread" ? differs(resp, candidate.print) && differs(resp, before) : !isCandidate && !isBefore;
  // 1. 矛盾
  if (hadConflict) return "矛盾";
  if (fresh && fresh.length >= 2) return "矛盾";
  if (fresh && fresh.length === 1 && (fresh[0].kind !== "deploy" || fresh[0].sha !== candidate.sha)) return "矛盾";
  if (history && headAt < 0) return "矛盾";
  if (isOther) return "矛盾";
  // 2. 反映
  const now = currentState(history, resp);
  if (fresh?.length === 1 && now.kind === "公開中" && now.id === fresh[0].id && now.sha === candidate.sha && isCandidate) return "反映";
  // 3. 未確定
  return "未確定";
}

/** 異常で止まったあと、読み直しだけで再開してよいか（§5「異常のとき」の5・6）。
 *  stoppedAt＝止まった所。送信の結果のほかは、状態が合って見えても、ユーザーが終わりと決めるまで再開しない。 */
export const mayResume = ({ stoppedAt, hadConflict, otherOperation, result }) => stoppedAt === "送信の結果" && !hadConflict && !otherOperation && result === "反映";

// ---------- 公開後の検査 ----------
/** 応答で見られるもの。悪い所を並べて返す。 */
export async function checkLive(target, { files, app }, { fetcher = fetch } = {}) {
  const bad = [], host = hostOf(target), base = `https://${host}/`, other = `https://${target.siteId}.firebaseapp.com/`;
  const heads = (r, where) => {
    if (!/(^|,)\s*no-store\s*(,|$)/i.test(r.headers.get("cache-control") ?? "")) bad.push(`no-store が無い: ${where}`);
    const x = r.headers.get("x-robots-tag") ?? ""; if (!/noindex/i.test(x) || !/nofollow/i.test(x)) bad.push(`X-Robots-Tag が無い: ${where}`);
  };
  for (const origin of [base, other]) for (const f of ["", ...FIXED, app]) {
    const r = await get(fetcher, origin + f), name = f || "index.html";
    if (!r || r.status !== 200) { bad.push(`取れない: ${origin}${f}`); continue; }
    if (sha256(r.body) !== files[name]) bad.push(`中身が違う: ${origin}${f}`);
    heads(r, origin + f);
  }
  for (const f of ["sw.js", "app.js", "mocks/", "mocks/index.html", "no-such-path"]) { const r = await get(fetcher, base + f); if (r?.status !== 404) bad.push(`404 でない: /${f}`); }
  return bad;
}

// ---------- 引数 ----------
/** 決めた名前だけを、1回ずつ、値つきで受け取る。それ以外は止まる。 */
export function readArgs(argv, required, optional = []) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i].replace(/^--/, "");
    if (!argv[i].startsWith("--") || ![...required, ...optional].includes(k) || k in out || argv[i + 1] === undefined || argv[i + 1].startsWith("--")) throw new Error(`受け付けない引数: ${/^--[a-z-]+$/.test(argv[i]) ? argv[i] : "（名前の無い値）"}`);
    out[k] = argv[i + 1];
  }
  const miss = required.filter((k) => !(k in out)); if (miss.length) throw new Error(`引数が足りない: ${miss.map((k) => "--" + k).join(" ")}`);
  return out;
}
/** 写した公開履歴のファイル。無い・壊れているは「読めない」。 */
export const loadHistory = (path) => { try { return readHistory(JSON.parse(readFileSync(path, "utf8"))); } catch { return null; } };
export const isMain = (url) => { try { return !!process.argv[1] && realpathSync(fileURLToPath(url)) === realpathSync(process.argv[1]); } catch { return false; } };

async function main([cmd, ...argv]) {
  const target = readTarget();
  if (cmd === "state") {
    const a = readArgs(argv, ["history"], ["last-approved", "app"]);
    const s = currentState(loadHistory(a.history), await observe(target, { knownApps: a.app ? [a.app] : [] }));
    console.log(`いまの状態: ${stateText(s)}`);
    if (a["last-approved"] === undefined) return s.kind === "決まらない" ? 3 : 0;
    const ok = beforeApproval(s, a["last-approved"] === "none" ? null : a["last-approved"]);
    console.log(`承認前の照合: ${ok ? "通った" : "異常（設計書 §5。何もせず報告する）"}`); return ok ? 0 : 3;
  }
  if (cmd === "result") {
    const a = readArgs(argv, ["history", "approved", "sha", "files", "had-conflict"]);
    if (!SHA.test(a.sha) || !PRINT.test(a.files) || !["yes", "no"].includes(a["had-conflict"])) throw new Error("引数の書き方が違う");
    const approved = parseState(a.approved), knownApps = [a.files, approved.print].filter(Boolean).map(appOf);
    const r = sendResult({ history: loadHistory(a.history), resp: await observe(target, { knownApps }), approved, candidate: { sha: a.sha, print: a.files }, hadConflict: a["had-conflict"] === "yes" });
    console.log(`送信の結果: ${r}${r === "反映" ? "" : "（異常。設計書 §5。再送しない。見た時刻と中身を作業記録に書く）"}`); return r === "反映" ? 0 : 3;
  }
  if (cmd === "live") {
    const a = readArgs(argv, ["out"]), pub = join(a.out, "public"), files = Object.fromEntries(readdirSync(pub).map((f) => [f, sha256(readFileSync(join(pub, f)))]));
    const bad = await checkLive(target, { files, app: Object.keys(files).find((f) => APP_NAME.test(f)) });
    console.log(bad.length ? `公開後の検査: 不合格（設計書 §5）\n${bad.join("\n")}` : "公開後の検査（応答）: 合格"); return bad.length ? 3 : 0;
  }
  throw new Error("使い方: state・result・live のどれか");
}
if (isMain(import.meta.url)) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(`止めた: ${e.message}`); process.exitCode = 2; });
