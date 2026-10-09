/**
 * Servidor estático mínimo para o palco (módulos ES não carregam de file://).
 * Só escuta em 127.0.0.1; sem cache (a prévia vê a arte nova ao recarregar).
 * Rota extra: GET /__art → lista JSON dos módulos em src/art e src/arte.
 */
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".md": "text/plain; charset=utf-8",
};

/** Caminhos relativos (com "/") dos .js/.mjs de src/art e src/arte. */
export async function listArt(root) {
  const out = [];
  for (const dir of ["src/art", "src/arte"]) {
    try {
      for (const name of await readdir(resolve(root, dir))) if (/\.(m?js)$/i.test(name)) out.push(`${dir}/${name}`);
    } catch {
      // pasta ainda não existe
    }
  }
  return out.sort();
}

export function startServer(root, { port = 0, host = "127.0.0.1" } = {}) {
  const base = resolve(root);
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://x");
      let path = decodeURIComponent(url.pathname);
      if (path === "/") {
        res.writeHead(302, { Location: "/stage.html" });
        res.end();
        return;
      }
      if (path === "/__art") {
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(await listArt(base)));
        return;
      }
      const file = resolve(base, `.${path}`);
      if (file !== base && !file.startsWith(base + sep)) {
        res.writeHead(403);
        res.end();
        return;
      }
      const body = await readFile(file);
      res.writeHead(200, { "Content-Type": MIME[extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
      res.end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("não encontrado");
    }
  });
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(port, host, () => {
      const p = server.address().port;
      done({ url: `http://${host}:${p}`, port: p, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}
