/**
 * Servidor estático mínimo para o palco (módulos ES não carregam de file://).
 * Só escuta em 127.0.0.1; sem cache (a prévia vê a arte nova ao recarregar).
 *
 * O motor e a arte moram no app do login (restaurant-os/apps/web/src/auth/brand-motion,
 * fonte única: o login os roda num worker). O servidor responde na raiz do
 * repositório, mas só entrega arquivos de três pastas — esta, a do motor e a dos
 * filmes do site (art/site-motions, que o palco abre com ?film=…) —, então o mesmo
 * caminho relativo ("../../restaurant-os/…") vale no Node e no navegador.
 * `url` aponta para esta pasta: `${url}/stage.html` continua sendo o palco.
 * Rota extra: GET <url>/__art → lista JSON dos módulos de arte (caminhos relativos a esta pasta).
 */
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { resolve, extname, relative, sep } from "node:path";

/** O motor e a arte, relativos a art/login-motion-flat (fonte única no app). */
export const MOTION_REL = "../../restaurant-os/apps/web/src/auth/brand-motion";
/** Os filmes das seções do site, relativos a art/login-motion-flat. */
export const SITE_FILMS_REL = "../site-motions";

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

/** Caminhos relativos a `root` (com "/") dos .js/.mjs da arte, no app. */
export async function listArt(root) {
  const out = [];
  try {
    for (const name of await readdir(resolve(root, MOTION_REL, "art"))) if (/\.(m?js)$/i.test(name)) out.push(`${MOTION_REL}/art/${name}`);
  } catch {
    // pasta ainda não existe
  }
  return out.sort();
}

export function startServer(root, { port = 0, host = "127.0.0.1" } = {}) {
  const art = resolve(root);
  const repo = resolve(art, "..", "..");
  const prefix = `/${relative(repo, art).split(sep).join("/")}`;
  const allowed = [art, resolve(art, MOTION_REL), resolve(art, SITE_FILMS_REL)];
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://x");
      const path = decodeURIComponent(url.pathname);
      if (path === "/" || path === prefix || path === `${prefix}/`) {
        res.writeHead(302, { Location: `${prefix}/stage.html` });
        res.end();
        return;
      }
      if (path === `${prefix}/__art`) {
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
        res.end(JSON.stringify(await listArt(art)));
        return;
      }
      const file = resolve(repo, `.${path}`);
      if (!allowed.some((dir) => file.startsWith(dir + sep))) {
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
      done({ url: `http://${host}:${p}${prefix}`, origin: `http://${host}:${p}`, port: p, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}
