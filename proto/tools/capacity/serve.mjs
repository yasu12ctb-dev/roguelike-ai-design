// 容量確認の手元の配信（設計書 §11.2・§11.7）。統合版を /new/ に、確認のページを /capacity/ に、同じ配信元で置く。
//   作業ツリーの web/ は変えない（一時フォルダに組み立てる）。sw.js は配らない（確認の間に古い中身を掴ませない）。
//   開くのは Mac の手元（127.0.0.1）だけ。起こすたびに空いている番号を選ぶ（番号が違えば配信元が違う＝記憶域が空で始まる）。
//   確認は1つの配信元で1回だけ。やり直すときは、止めて起こし直し、新しい番号で開く。
// 実行: node tools/capacity/serve.mjs   （確認が終わったら Ctrl+C で止める）
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";

const ROOT = decodeURIComponent(new URL("../..", import.meta.url).pathname);
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png" };

export async function start() {
  const TMP = mkdtempSync(join(tmpdir(), "capacity-"));
  const esbuild = join(ROOT, "node_modules", ".bin", "esbuild");
  const bundle = (entry, out) => execFileSync(esbuild, [entry, "--bundle", "--format=esm", "--charset=utf8", `--outfile=${out}`, "--log-level=error"], { cwd: ROOT });
  cpSync(join(ROOT, "web"), join(TMP, "new"), { recursive: true });
  bundle("src/web/main.ts", join(TMP, "new", "app.js"));
  mkdirSync(join(TMP, "capacity"));
  for (const f of ["index.html", "walk.html"]) cpSync(join(ROOT, "tools", "capacity", f), join(TMP, "capacity", f));
  bundle("tools/capacity/page.ts", join(TMP, "capacity", "page.js"));
  bundle("tools/capacity/walk.ts", join(TMP, "capacity", "walk.js"));
  const server = createServer(async (req, res) => {
    const m = /^\/(new|capacity)\/([^?]*)/.exec(req.url || "");
    try {
      if (!m || m[2] === "sw.js") throw 0;
      const f = normalize(m[2] || "index.html"); if (f.startsWith("..")) throw 0;
      const b = await readFile(join(TMP, m[1], f));
      res.writeHead(200, { "Content-Type": MIME[extname(f)] || "application/octet-stream", "Cache-Control": "no-store" }); res.end(b);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r)); // 0 ＝空いている番号
  const port = server.address().port;
  return { port, origin: `http://127.0.0.1:${port}`, url: `http://127.0.0.1:${port}/capacity/`, close: () => { server.close(); server.closeAllConnections?.(); rmSync(TMP, { recursive: true, force: true }); } };
}

if (import.meta.url === `file://${process.argv[1]}` || decodeURIComponent(import.meta.url) === `file://${process.argv[1]}`) {
  const s = await start();
  console.log(`容量確認のページ:\n  ${s.url}\n止めるには Ctrl+C`);
  process.on("SIGINT", () => { s.close(); process.exit(0) });
}
