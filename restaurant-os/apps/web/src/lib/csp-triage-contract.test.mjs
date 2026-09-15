import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

const readFile = async (alvo) => {
  const bruto = await bytesDoArquivoAsync(alvo, "utf8");
  return bruto.replace(/\r\n/g, "\n");
};

/*
 * A TRIAGEM DO ZAP SE APOIA EM FATOS DO CODIGO — ESTE ARQUIVO PRENDE OS FATOS.
 *
 * `docs/security/zap-triage.md` decide quatro alertas Medium de CSP do baseline
 * de 02/09/2026 (run 33600973930). Duas dessas decisoes nao sao opiniao: elas
 * AFIRMAM algo sobre a `<meta>` que `apps/web/vite.config.ts` emite.
 *
 *   - `10055-5` (script-src unsafe-inline) e FALSO POSITIVO porque a `<meta>`
 *     declara `script-src` SEM `'unsafe-inline'`. No dia em que alguem
 *     acrescentar `'unsafe-inline'` ali — para destravar um script de terceiro,
 *     por exemplo — o alerta vira verdadeiro e a triagem passa a mentir, em
 *     silencio, ate a proxima varredura manual.
 *   - `10055-4` (wildcard) e `10055-6` (style-src unsafe-inline) sao ACEITOS
 *     com escopo NOMEADO: o curinga vive em `img-src`, `media-src` e `connect-src`, e o
 *     `'unsafe-inline'` vive em `style-src`. Aceitacao sem escopo preso nao e
 *     aceitacao — e permissao para crescer.
 *
 * Uma triagem cuja premissa nao esta presa envelhece calada, que e o mesmo
 * defeito que a catraca `check-zap-triage.mjs` veio corrigir do lado do
 * relatorio. Aqui ela e presa do lado do codigo.
 *
 * A leitura e do TEXTO de `vite.config.ts` porque `buildCsp` nao e exportado e
 * o arquivo e TypeScript com dependencias de build; o mesmo caminho que
 * `spa-headers-contract.test.mjs` usa para o `Caddyfile`.
 */

const CONFIG = new URL("../../vite.config.ts", import.meta.url);

/** Recorta a lista de diretivas literais de `buildCsp`. */
async function diretivas() {
  const fonte = await readFile(CONFIG);
  const corpo = /function buildCsp\([\s\S]*?\n\}/.exec(fonte)?.[0];
  assert.ok(corpo, "vite.config.ts precisa continuar declarando buildCsp");

  const encontradas = new Map();
  // Sem os comentarios: eles explicam as diretivas e citariam nomes de
  // diretiva dentro de aspas.
  const semComentarios = corpo
    .split("\n")
    .filter((linha) => !/^\s*(\/\/|\*|\/\*)/.test(linha))
    .join("\n");

  // TODA entrada literal, sem lista de nomes conhecidos: uma lista deixaria
  // uma diretiva NOVA (e o curinga dela) passar sem triagem, que e exatamente
  // o buraco que este arquivo existe para fechar. As entradas sao strings de
  // ASPAS DUPLAS e os valores carregam aspas SIMPLES (`'self'`), entao o
  // recorte tem de ser pela aspa dupla.
  for (const [, literal] of semComentarios.matchAll(/"([a-z-]+ [^"]*)"/g)) {
    const [diretiva, ...resto] = literal.split(" ");
    encontradas.set(diretiva, resto.join(" "));
  }
  assert.ok(
    encontradas.has("script-src") && encontradas.has("img-src"),
    "o recorte das diretivas parou de funcionar — conserte o contrato, nao o pule",
  );
  // `connect-src` e montado por interpolacao (`connectSources`), entao o valor
  // literal nao existe; o teste dele le a funcao.
  return { corpo, encontradas };
}

test("a <meta> nao libera script inline nem eval — a base do falso positivo 10055-5", async () => {
  const { encontradas } = await diretivas();
  const scriptSrc = encontradas.get("script-src");
  assert.ok(scriptSrc, "buildCsp precisa continuar declarando script-src");
  assert.doesNotMatch(scriptSrc, /'unsafe-inline'/);
  // `'wasm-unsafe-eval'` NAO e `'unsafe-eval'`: libera compilar WebAssembly
  // (exigido pelo mapbox-gl v3) e continua proibindo eval() sobre string.
  assert.doesNotMatch(scriptSrc, /'unsafe-eval'/);
  assert.match(scriptSrc, /'self'/);
});

test("'unsafe-inline' so existe em style-src — o escopo aceito no 10055-6", async () => {
  const { encontradas } = await diretivas();
  const comInline = [...encontradas]
    .filter(([, valor]) => valor.includes("'unsafe-inline'"))
    .map(([diretiva]) => diretiva);
  assert.deepEqual(
    comInline,
    ["style-src"],
    "a triagem aceita 'unsafe-inline' apenas em style-src; qualquer outra " +
      "diretiva exige RE-TRIAGEM do alerta 10055-6 antes de entrar",
  );
});

test("o curinga de esquema fica limitado a fotos, vídeos de produto e conexões nomeadas", async () => {
  const { encontradas } = await diretivas();
  // O que o ZAP chama de curinga: `*` ou um esquema solto (`https:`, `wss:`).
  // `data:`/`blob:` nao entram nessa conta — o `font-src 'self' data:` do
  // painel nao foi apontado por nenhuma das quatro ocorrencias do 10055-4.
  const CURINGA = /(?:^|\s)(\*|https?:|wss?:)(?:\s|$)/;
  const comCuringa = [...encontradas]
    .filter(([, valor]) => CURINGA.test(valor))
    .map(([diretiva]) => diretiva);
  assert.deepEqual(
    comCuringa,
    ["img-src", "media-src"],
    "fotos e vídeos de produto aceitam arquivos HTTPS; scripts e objetos continuam restritos",
  );
  assert.equal(encontradas.get("media-src"), "'self' https:");
});

test("connect-src carrega o curinga que a triagem nomeou, e nada alem dele", async () => {
  const fonte = await readFile(CONFIG);
  const corpo = /function connectSources\([\s\S]*?\n\}/.exec(fonte)?.[0];
  assert.ok(
    corpo,
    "vite.config.ts precisa continuar declarando connectSources",
  );
  const semente = /new Set<string>\(\[([^\]]*)\]\)/.exec(corpo)?.[1];
  assert.ok(semente, "connectSources precisa continuar partindo de um Set");
  // Exatamente o que a secao 10055-4 do documento de triagem descreve como
  // real e aceito ate 2026-12-15. Um esquema novo aqui (por exemplo `http:`)
  // amplia o aceite sem passar por triagem nenhuma.
  assert.deepEqual(
    semente
      .split(",")
      .map((parte) => parte.trim().replace(/^["'`]|["'`]$/g, ""))
      .filter(Boolean),
    ["'self'", "https:", "wss:"],
  );
});
