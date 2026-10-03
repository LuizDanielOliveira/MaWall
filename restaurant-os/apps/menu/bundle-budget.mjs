import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

/**
 * A MEDIDA DO ORCAMENTO DE JS, SEM O RUIDO DO SHA (onda R4, 03/10/2026).
 *
 * O build hermetico grava o commit no bundle (`VITE_APP_COMMIT`, lido pela
 * telemetria de erro) e os nomes dos pedacos carregam um hash de 8 caracteres
 * do conteudo. Um muda o outro: o commit mora na entrada, o hash da entrada
 * muda, e todo pedaco que importa da entrada (quase todos) carrega o nome novo
 * dela — e ganha hash novo tambem. Os 40 caracteres do commit e as dezenas de
 * nomes de 8 caracteres sao, para o Brotli, texto aleatorio; cada SHA os
 * sorteia de novo. Medido na R3: a MESMA arvore, construida com 12 SHAs, deu
 * de 247.752 a 247.983 B (amplitude 231 B). Com isso o teto ou ficava folgado
 * (o pior dos 12) ou reprovava o SHA do merge por sorteio — e "refazer o
 * commit ate cair abaixo" nao e medida, e loteria.
 *
 * A CURA E MEDIR A ARVORE, E NAO O SORTEIO: antes do Brotli, o commit vira uma
 * constante e o hash de cada nome de arquivo vira um hash estavel derivado do
 * proprio nome (sem o hash). As duas trocas tem o MESMO comprimento e a MESMA
 * cara de texto aleatorio (hex de 40, base64url de 8) — trocar por zeros
 * faria o Brotli comprimir 40 zeros em dois bytes e o numero mediria MENOS do
 * que o cliente baixa. Assim a mesma arvore mede sempre o mesmo, e o numero
 * continua sendo do tamanho do que viaja.
 *
 * O que NAO muda: o arquivo no `dist` (a troca e so na memoria, para medir) e
 * o que entra na soma — todo `.js` do `dist`, inclusive o portal do motoboy e
 * o `3ds.js`.
 */

const BROTLI = { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } };

/** Hex de 40, fixo: ocupa o lugar do commit com a mesma entropia de um SHA. */
export const BUDGET_COMMIT_STAND_IN = createHash("sha1")
  .update("restaurant-os-menu:orcamento:commit")
  .digest("hex");

/** ISO-8601 fixo, do mesmo comprimento que `new Date().toISOString()`. */
export const BUDGET_BUILT_AT_STAND_IN = "2000-01-01T00:00:00.000Z";

const FULL_SHA = /^[0-9a-f]{40}$/;
/**
 * Nome com hash do Vite/Rolldown: `<nome>-<8 caracteres base64url>.<ext>`.
 * O nome pode ter hifen (`hanken-grotesk-latin-wght-normal-CaVRRdDk.woff2`) e
 * o hash tambem (`index-CRev6eb-.css`); por isso o hash e ancorado no fim.
 */
const HASHED_NAME = /^(.+)-([A-Za-z0-9_-]{8})(\.[A-Za-z0-9]+)$/;

/** Hash estavel de 8 caracteres base64url, derivado do nome sem o hash. */
export function stableHashFor(stem) {
  return createHash("sha256")
    .update(`restaurant-os-menu:orcamento:${stem}`)
    .digest("base64url")
    .slice(0, 8);
}

/**
 * Cada nome com hash do `dist/assets` e o nome estavel que ocupa o lugar dele.
 * Dois arquivos com o mesmo nome-sem-hash (e mesma extensao) cairiam no MESMO
 * nome estavel e a medida deixaria de ser fiel; por isso isso reprova em vez
 * de escolher um dos dois em silencio.
 */
export function stableRenames(assetNames) {
  const renames = new Map();
  const owners = new Map();
  for (const name of assetNames) {
    const match = HASHED_NAME.exec(name);
    if (!match) continue;
    const [, base, , ext] = match;
    const stem = `${base}${ext}`;
    const owner = owners.get(stem);
    if (owner !== undefined && owner !== name) {
      throw new Error(
        `orcamento: "${owner}" e "${name}" tem o mesmo nome sem hash — a medida ` +
          "estavel nao saberia distinguir os dois",
      );
    }
    owners.set(stem, name);
    renames.set(name, `${base}-${stableHashFor(stem)}${ext}`);
  }
  return renames;
}

function replaceAll(text, from, to) {
  return from && text.includes(from) ? text.split(from).join(to) : text;
}

/**
 * O texto de um `.js` com o commit, o instante do build e os nomes com hash
 * trocados pelos substitutos estaveis. Os comprimentos sao iguais aos
 * originais (o teste prende isso): a troca nao pode encolher o arquivo.
 */
export function normalizeForBudget(text, { commit = null, builtAt = null, renames = new Map() } = {}) {
  let out = text;
  if (typeof commit === "string" && FULL_SHA.test(commit)) {
    out = replaceAll(out, commit, BUDGET_COMMIT_STAND_IN);
  }
  if (typeof builtAt === "string" && builtAt.length === BUDGET_BUILT_AT_STAND_IN.length) {
    out = replaceAll(out, builtAt, BUDGET_BUILT_AT_STAND_IN);
  }
  // Os nomes mais longos primeiro: um nome nunca e trecho de outro com hash
  // diferente, mas a ordem fixa torna a troca independente da listagem.
  const names = [...renames.keys()].sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
  for (const name of names) out = replaceAll(out, name, renames.get(name));
  return out;
}

export function brotliSize(bytes) {
  return brotliCompressSync(bytes, BROTLI).byteLength;
}

function filesUnder(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    return entry.isDirectory() ? filesUnder(child) : [child];
  });
}

/**
 * A identidade do build, lida do `version.json` que o proprio build emite.
 * Build fora do hermetico (dev, `vite build` solto) nao tem commit: nada a
 * trocar, e a medida segue a mesma.
 */
function buildIdentity(dist) {
  const manifest = join(dist, "version.json");
  if (!existsSync(manifest)) return { commit: null, builtAt: null };
  try {
    const parsed = JSON.parse(readFileSync(manifest, "utf8"));
    return {
      commit: typeof parsed.commit === "string" ? parsed.commit : null,
      builtAt: typeof parsed.builtAt === "string" ? parsed.builtAt : null,
    };
  } catch {
    return { commit: null, builtAt: null };
  }
}

/**
 * Brotli Q11 de cada `.js` do `dist`, depois da troca. Devolve o mapa
 * caminho -> bytes (a soma e a entrada saem daqui) e o nome estavel de cada
 * arquivo, para quem quiser comparar pedaco a pedaco entre dois builds.
 */
export function measureScripts(dist) {
  const files = filesUnder(dist);
  const assetsDir = join(dist, "assets");
  const renames = stableRenames(
    existsSync(assetsDir) ? readdirSync(assetsDir) : [],
  );
  const identity = buildIdentity(dist);
  const sizes = new Map();
  for (const file of files.filter((path) => extname(path) === ".js")) {
    const text = normalizeForBudget(readFileSync(file, "utf8"), { ...identity, renames });
    sizes.set(file, brotliSize(Buffer.from(text, "utf8")));
  }
  return {
    sizes,
    stableNameOf: (file) => renames.get(basename(file)) ?? basename(file),
  };
}
