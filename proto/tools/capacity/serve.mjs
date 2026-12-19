// 容量確認の手元の配信（設計書 §11.2）。統合版を /new/ に、確認のページを /capacity/ に、同じ配信元で置く。
//   作業ツリーの web/ は変えない（一時フォルダに組み立てる）。sw.js は配らない（確認の間に古い中身を掴ませない）。
// 実行: node tools/capacity/serve.mjs [--lan] [--port 8791]   （--lan は同じ LAN の実機から開くとき。確認が終わったら止める）
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";

const ROOT = decodeURIComponent(new URL("../..", import.meta.url).pathname);
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png" };

export async function start({ port = 8791, lan = false } = {}) {
  const TMP = mkdtempSync(join(tmpdir(), "capacity-"));
  const esbuild = join(ROOT, "node_modules", ".bin", "esbuild");
  const bundle = (entry, out) => execFileSync(esbuild, [entry, "--bundle", "--format=esm", "--charset=utf8", `--outfile=${out}`, "--log-level=error"], { cwd: ROOT });
  cpSync(join(ROOT, "web"), join(TMP, "new"), { recursive: true });
  bundle("src/web/main.ts", join(TMP, "new", "app.js"));
  mkdirSync(join(TMP, "capacity"));
  cpSync(join(ROOT, "tools", "capacity", "index.html"), join(TMP, "capacity", "index.html"));
  bundle("tools/capacity/page.ts", join(TMP, "capacity", "page.js"));
  const server = createServer(async (req, res) => {
    const m = /^\/(new|capacity)\/([^?]*)/.exec(req.url || "");
    try {
      if (!m || m[2] === "sw.js") throw 0;
      const f = normalize(m[2] || "index.html"); if (f.startsWith("..")) throw 0;
      const b = await readFile(join(TMP, m[1], f));
      res.writeHead(200, { "Content-Type": MIME[extname(f)] || "application/octet-stream", "Cache-Control": "no-store" }); res.end(b);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(port, lan ? "0.0.0.0" : "127.0.0.1", r));
  const actual = server.address().port;
  const hosts = ["127.0.0.1", ...(lan ? Object.values(networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address) : [])];
  return { port: actual, urls: hosts.map((h) => `http://${h}:${actual}/capacity/`), close: () => { server.close(); rmSync(TMP, { recursive: true, force: true }); } };
}

if (import.meta.url === `file://${process.argv[1]}` || decodeURIComponent(import.meta.url) === `file://${process.argv[1]}`) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; };
  const s = await start({ port: Number(arg("--port") ?? 8791), lan: process.argv.includes("--lan") });
  console.log("容量確認のページ:\n" + s.urls.map((u) => "  " + u).join("\n") + "\n止めるには Ctrl+C");
  process.on("SIGINT", () => { s.close(); process.exit(0) });
}
