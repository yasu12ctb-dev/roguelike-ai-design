// 試験版の配信：試験用の出力を作る（正本＝docs/trial-hosting-design.md §3・§4 の手順1）。何も送らない。
//   承認したコミットの中身だけを一時の場所へ取り出し、そこで加工して束ねる。追跡しているファイルと proto/web/app.js には触れない。
//   実行: 対象SHAの新しい detached worktree の proto で npm ci・npm run check のあと
//     node tools/trial-hosting/build.mjs --sha 完全なSHA --out リポジトリの外の、まだ無いフォルダ
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ICONS, SHA, TITLE, checkOutput, configOf, hostOf, isMain, readArgs, readTarget, sha256, targetText } from "./verify.mjs";

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const BRANCH = "redesign/stage-2";
const git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 });
/** GitHub にある配信元のブランチの、いまの先端。 */
export const remoteTip = (repo = REPO) => git(repo, "ls-remote", "origin", `refs/heads/${BRANCH}`).split(/\s/)[0] || null;

/** 道具と候補が、同じ承認済みコミットであること（§4 の手順1）。悪ければ止まる。 */
export function checkSource(sha, { repo = REPO, tip = remoteTip } = {}) {
  if (!SHA.test(sha)) throw new Error("SHA は完全な40桁で渡す");
  if (git(repo, "rev-parse", "HEAD").trim() !== sha) throw new Error("この worktree の HEAD が対象SHAと違う");
  if (git(repo, "rev-parse", "--abbrev-ref", "HEAD").trim() !== "HEAD") throw new Error("detached の worktree でない");
  if (git(repo, "status", "--porcelain", "--untracked-files=all").trim()) throw new Error("worktree に差分か、追跡していないファイルがある");
  if (tip(repo) !== sha) throw new Error(`origin/${BRANCH} の先端が対象SHAと違う`);
  const want = readFileSync(join(repo, ".nvmrc"), "utf8").trim().replace(/^v/, "");
  if (process.versions.node.split(".")[0] !== want.split(".")[0]) throw new Error(`Node の版が .nvmrc（${want}）と違う`);
}
/** 承認したコミットのアイコンのハッシュ。 */
export const iconsAt = (repo, sha) => Object.fromEntries(ICONS.map((f) => [f, sha256(execFileSync("git", ["-C", repo, "show", `${sha}:proto/web/${f}`], { maxBuffer: 1 << 26 }))]));

/** ちょうど1件だけ置き換える。0件や2件以上なら止まる。 */
export function once(text, from, to, what) {
  const n = typeof from === "string" ? text.split(from).length - 1 : [...text.matchAll(new RegExp(from.source, from.flags.replace("g", "") + "g"))].length;
  if (n !== 1) throw new Error(`置き換え元が1件でない（${n}件）: ${what}`);
  return text.replace(from, () => to);
}
export function patchMain(src, sha) {
  const base = /^export const APP_VERSION = "(\d+\.\d+\.\d+)";$/m.exec(src)?.[1];
  let s = once(src, /^export const APP_VERSION = "[^"\n]*";$/m, `export const APP_VERSION = "${base}-trial.${sha.slice(0, 12)}";`, "APP_VERSION");
  if (!base) throw new Error("基準版が読めない");
  s = once(s, /^export const APP_BUILD = "[^"\n]*";$/m, `export const APP_BUILD = "${sha}";`, "APP_BUILD");
  return once(s, `$("stVer").textContent = "v" + APP_VERSION;`, `$("stVer").textContent = "試験 ${sha.slice(0, 7)}";`, "stVer の代入");
}
/** 正規の配信元でないとき・読み込めないときの案内。ゲームは読み込まない。 */
const guide = (msg, link) => `document.body.innerHTML='<p id="trialGuide" style="margin:30vh 24px 0;text-align:center;line-height:2;color:#e8dcc0">${msg}${link ? `<br><a style="color:#e8c66a" href="${link}">${link}</a>` : ""}</p>'`;
export function patchHtml(html, target, app) {
  const origin = `https://${hostOf(target)}`;
  let s = once(html, /<title>[^<]*<\/title>/, `<title>${TITLE}</title>\n  <meta name="robots" content="noindex, nofollow" />`, "title");
  s = once(s, /<meta name="apple-mobile-web-app-title" content="[^"]*" \/>/, `<meta name="apple-mobile-web-app-title" content="${TITLE}" />`, "apple-mobile-web-app-title");
  s = once(s, "</style>", `  /* 試験版：長い版と SHA を折り返す */\n    #titleVer, #sheetHeadSub { white-space: normal; overflow: visible; overflow-wrap: anywhere; }\n  </style>`, "</style>");
  // SW の登録・更新のスクリプトを、固定名の本体の参照ごと丸ごと外す
  return once(s, /  <script type="module" src="app\.js"><\/script>\n  <script>\n(?:(?!<\/script>)[\s\S])*serviceWorker(?:(?!<\/script>)[\s\S])*<\/script>/, `  <script type="module">
    if (location.origin === "${origin}") import("/${app}").catch(() => { ${guide("読み込めませんでした。<br>いったん閉じて、もう一度開いてください。")}; });
    else ${guide("ここは試験版の入口ではありません。<br>次の場所から開いてください。", origin + "/")};
  </script>`, "本体の参照と SW のスクリプト");
}
export function patchManifest(raw) {
  const m = JSON.parse(raw);
  return JSON.stringify({ ...m, name: TITLE, short_name: TITLE, start_url: "/", scope: "/" }, null, 2) + "\n";
}

/** 出力を作る。out は、リポジトリの外の、まだ無いフォルダ。途中で失敗したら、作りかけを残さない。 */
export async function build({ sha, out, target, repo = REPO }) {
  out = resolve(out);
  if (existsSync(out)) throw new Error("出力先が既にある（作りかけや前の出力を使い回さない）");
  const parent = realpathSync(dirname(out)), top = realpathSync(repo);
  if (parent === top || parent.startsWith(top + sep)) throw new Error("出力先がリポジトリの中");
  const tmp = mkdtempSync(join(tmpdir(), "trial-build-"));
  try {
    // いったんファイルに書く。標準入力で渡すと、tar が終端を読んで先に閉じたときに EPIPE で落ちることがある
    const tar = join(tmp, "src.tar"); execFileSync("git", ["-C", repo, "archive", "--format=tar", "-o", tar, sha, "proto"]); execFileSync("tar", ["-xf", tar, "-C", tmp]); rmSync(tar);
    const P = join(tmp, "proto"), read = (f) => readFileSync(join(P, f), "utf8");
    writeFileSync(join(P, "src/web/main.ts"), patchMain(read("src/web/main.ts"), sha));
    // 照合のあとにだけゲームを読み込む入口。1つのファイルに束ねる
    writeFileSync(join(P, "src/web/trial-entry.ts"), `if (location.origin === "https://${hostOf(target)}") await import("./main.ts");\n`);
    const esbuild = createRequire(join(repo, "proto/package.json"))("esbuild"); // proto の npm ci で入れたもの。公開版の build:web と同じ指定で束ねる
    const r = await esbuild.build({ absWorkingDir: P, entryPoints: ["src/web/trial-entry.ts"], bundle: true, format: "esm", charset: "utf8", minify: true, sourcemap: false, write: false, logLevel: "silent" });
    if (r.outputFiles.length !== 1) throw new Error("本体が1つのファイルにならない");
    const js = r.outputFiles[0].contents, app = `app.${sha256(js)}.js`, pub = join(tmp, "out", "public");
    mkdirSync(pub, { recursive: true });
    writeFileSync(join(pub, app), js);
    writeFileSync(join(pub, "index.html"), patchHtml(read("web/index.html"), target, app));
    writeFileSync(join(pub, "manifest.webmanifest"), patchManifest(read("web/manifest.webmanifest")));
    for (const f of ICONS) cpSync(join(P, "web", f), join(pub, f));
    writeFileSync(join(tmp, "out", "firebase.json"), JSON.stringify(configOf(target), null, 2) + "\n");
    const c = checkOutput(join(tmp, "out"), { target, sha, icons: iconsAt(repo, sha) });
    if (c.bad.length) throw new Error(`出力の検査に通らない:\n${c.bad.join("\n")}`);
    cpSync(join(tmp, "out"), out, { recursive: true, errorOnExist: true, force: false });
    return c;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** 作ってある出力が、承認に出すもの（SHA・6点・設定・配信先）と同じことを確かめる。作り直さない。違えば止まる。 */
export function checkCandidate({ out, sha, files, config, target, targetLine, repo = REPO }) {
  if (targetLine !== targetText(target)) throw new Error("配信先が、承認したものと違う");
  const c = checkOutput(resolve(out), { target, sha, icons: iconsAt(repo, sha) });
  if (c.bad.length) throw new Error(`出力の検査に通らない:\n${c.bad.join("\n")}`);
  if (c.print !== files) throw new Error("6点が、承認したものと違う");
  if (c.config !== config) throw new Error("設定が、承認したものと違う");
  return c;
}

async function main(argv) {
  const a = readArgs(argv, ["sha", "out"]), target = readTarget();
  checkSource(a.sha);
  const c = await build({ sha: a.sha, out: a.out, target });
  console.log(`配信先: ${hostOf(target)}（プロジェクト ${target.projectId}）\n対象: ${a.sha}\nNode: ${process.version}`);
  for (const [f, h] of Object.entries(c.files)) console.log(`  ${h}  ${f}`);
  console.log(`配信先の指定（--target）: ${targetText(target)}\n6点の指紋（--files）: ${c.print}\n設定のハッシュ（--config）: ${c.config}`);
}
if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => { console.error(`止めた: ${e.message}`); process.exitCode = 2; });
