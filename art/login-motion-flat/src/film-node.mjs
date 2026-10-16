/**
 * O lado Node do hospedeiro de filmes: acha o módulo pedido por `--film` (ou pela
 * variável FILM), importa, monta a arte do login quando o filme a usa e diz onde
 * ficam as saídas.
 *
 *   --film (nada)                         o filme do login (padrão; saídas em art/login-motion-flat/render)
 *   --film jornada                        art/site-motions/jornada/film.js
 *   --film art/site-motions/jornada/film.js   caminho relativo à pasta atual, à raiz do repositório
 *                                         ou a art/login-motion-flat (nessa ordem)
 *
 * Saídas: o login escreve em art/login-motion-flat/render (como sempre); um filme
 * `<pasta>/film.js` escreve em `<pasta>/render/` e um `<pasta>/<nome>.js` em
 * `<pasta>/render/<nome>/`. Caminhos relativos passados às ferramentas (--out,
 * --frames, --json) valem a partir de art/login-motion-flat (login) ou da pasta do filme.
 *
 * O palco só serve módulos de art/ (ver src/server.mjs): o filme tem de morar lá.
 */
import { existsSync } from "node:fs";
import { resolve, dirname, basename, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describeFilm, createFilmRenderer, buildFrom } from "./film-host.mjs";
import { listArt, MOTION_REL } from "./server.mjs";
import { loadArt } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art-loader.js";

/** art/login-motion-flat */
export const TOOLS = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO = resolve(TOOLS, "..", "..");
export const LOGIN_FILM = resolve(TOOLS, MOTION_REL, "film.js");
export const SITE_FILMS = resolve(REPO, "art", "site-motions");

const same = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();

/** Valor de `--film` em argv (ou FILM no ambiente); null = o login. */
export function filmArg(argv = process.argv.slice(2)) {
  const i = argv.indexOf("--film");
  if (i >= 0) {
    const v = argv[i + 1];
    if (!v || v.startsWith("--")) throw new Error("--film pede um caminho ou o nome de um filme de art/site-motions");
    return v;
  }
  return process.env.FILM || null;
}

/** argv sem `--film <valor>` (para os analisadores de opção que recusam o desconhecido). */
export function withoutFilm(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--film") i++;
    else out.push(argv[i]);
  }
  return out;
}

/** Caminho absoluto do módulo do filme. */
export function resolveFilm(spec) {
  if (!spec) return LOGIN_FILM;
  const s = String(spec).trim();
  if (/^[\w.-]+$/.test(s) && !/\.m?js$/i.test(s)) {
    const p = resolve(SITE_FILMS, s, "film.js");
    if (existsSync(p)) return p;
    throw new Error(`filme não encontrado: ${s} (procurei ${relative(process.cwd(), p)})`);
  }
  for (const base of [process.cwd(), REPO, TOOLS]) {
    const p = resolve(base, s);
    if (existsSync(p)) return p;
  }
  throw new Error(`filme não encontrado: ${s}`);
}

/** Onde o filme mora e onde escreve. */
export function filmPaths(abs) {
  const isDefault = same(abs, LOGIN_FILM);
  const dir = dirname(abs);
  const stem = basename(abs).replace(/\.m?js$/i, "");
  const name = isDefault ? "login" : stem === "film" ? basename(dir) : stem;
  const base = isDefault ? TOOLS : dir;
  const render = isDefault ? resolve(TOOLS, "render") : stem === "film" ? resolve(dir, "render") : resolve(dir, "render", stem);
  const rel = relative(REPO, abs).split(sep).join("/");
  if (!isDefault && !rel.startsWith("art/")) throw new Error(`o palco só serve filmes dentro de art/: ${rel}`);
  return { abs, isDefault, dir, name, base, render, rel };
}

/**
 * Abre o filme: { mod, meta, paths, art, build(opts), renderer(film, { size }) }.
 * build() devolve o filme pronto (buildFilm com a arte, se ele usa); renderer() o
 * renderizador de quadro inteiro (o do motor para o login).
 */
export async function openFilm(spec = filmArg(), { placeholders = false } = {}) {
  const abs = resolveFilm(spec);
  const paths = filmPaths(abs);
  const mod = await import(pathToFileURL(abs).href);
  if (typeof mod.buildFilm !== "function") throw new Error(`${paths.rel}: o módulo não exporta buildFilm`);
  const meta = describeFilm(mod, { isDefault: paths.isDefault, name: paths.name });
  let art;
  if (meta.usesArtLoader) {
    const list = placeholders ? [] : await listArt(TOOLS);
    art = await loadArt({ list, importer: (r) => import(pathToFileURL(resolve(TOOLS, r)).href), placeholdersOnly: placeholders });
  }
  return {
    mod,
    meta,
    paths,
    art,
    build: (opts = {}) => buildFrom(mod, meta, { art, ...opts }),
    renderer: (film, o = {}) => createFilmRenderer(film, meta, o),
    /** caminho de uma opção: relativo à base do filme (login: art/login-motion-flat) */
    at: (p) => resolve(paths.base, p),
    /** saída padrão dentro de render/ do filme */
    out: (p) => resolve(paths.render, p),
  };
}
