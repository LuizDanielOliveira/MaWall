import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import test from "node:test";
import { readFileSync } from "../../../../scripts/lib/read-contract-source.mjs";

/**
 * A CATRACA DE CENARIOS DA COBRANCA NA MAQUININHA (nasce no PK-07).
 *
 * A matriz das duas especificacoes tem 236 cenarios (S01-S236), cada um com
 * um pacote dono em `docs/design/maquininha/cenarios.json`. Um cenario que
 * aparece no papel e nunca vira teste e o pior jeito de um caso de dinheiro
 * se perder: ele parece coberto em toda revisao. Por isso esta catraca:
 *
 *  - o `cenarios.json` tem TODOS os ids, uma vez cada, em ordem, cada um com
 *    um dono da lista de pacotes (especificacao-v2.md secao 8.4) ou `PK-SA`
 *    (o SmartApp, fase 2);
 *  - cada pacote fechado cria o SEU arquivo em `pacotes-concluidos/`
 *    (`PK-xx.json`, um por pacote, para dois pacotes em paralelo nunca
 *    escreverem no mesmo arquivo da catraca);
 *  - para cada pacote fechado, o arquivo lista EXATAMENTE os cenarios dele
 *    (nem um a menos, nem um a mais), cada um com os arquivos de prova, e o
 *    `[Sxx]` aparece no NOME de um caso (`it`, `test` ou `ti`) em pelo menos
 *    um desses arquivos. Comentario nao conta: o id tem de estar no teste.
 *
 * Correcao no `cenarios.json` vai num commit de integracao serial, depois do
 * par em paralelo (secao 8.1); nenhum pacote o edita sozinho.
 */

const RAIZ = new URL("../../../../", import.meta.url);
const CENARIOS = new URL("docs/design/maquininha/cenarios.json", RAIZ);
const CONCLUIDOS = new URL("docs/design/maquininha/pacotes-concluidos/", RAIZ);

/** Os pacotes da especificacao-v2.md secao 8.4, e o SmartApp (fase 2). */
const PACOTES = new Set([
  "PK-01", "PK-40", "PK-02", "PK-03", "PK-04", "PK-05", "PK-06", "PK-07",
  "PK-08", "PK-30", "PK-27", "PK-09", "PK-31", "PK-10", "PK-11", "PK-35",
  "PK-22", "PK-23", "PK-24", "PK-29", "PK-25", "PK-41", "PK-42", "PK-43",
  "PK-44", "PK-45", "PK-46", "PK-12", "PK-33", "PK-14", "PK-15", "PK-16",
  "PK-17", "PK-17B", "PK-47", "PK-32", "PK-48", "PK-18", "PK-19", "PK-20",
  "PK-28", "PK-49", "PK-21", "PK-SA",
]);

const ID = /^S(\d{2,3})$/;

function lerJson(url) {
  return JSON.parse(readFileSync(url, "utf8"));
}

function idsEsperados() {
  const ids = [];
  for (let n = 1; n <= 236; n += 1) ids.push(`S${String(n).padStart(2, "0")}`);
  return ids;
}

/**
 * A fonte SEM comentarios (`//` e de bloco), respeitando texto entre aspas:
 * `'https://...'` nao vira comentario. Comentario de bloco vira espaco com as
 * mesmas quebras de linha. Aspa simples ou dupla nao atravessa a linha (JS
 * nao deixa), entao uma aspa dentro de regex estraga no maximo a propria linha.
 */
function semComentarios(fonte) {
  let saida = "";
  let aspas = null;
  let i = 0;
  while (i < fonte.length) {
    const c = fonte[i];
    const proximo = fonte[i + 1];
    if (aspas) {
      saida += c;
      if (c === "\\") {
        saida += proximo ?? "";
        i += 2;
        continue;
      }
      if (c === aspas || (c === "\n" && aspas !== "`")) aspas = null;
      i += 1;
      continue;
    }
    if (c === "/" && proximo === "/") {
      while (i < fonte.length && fonte[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && proximo === "*") {
      const fim = fonte.indexOf("*/", i + 2);
      const ate = fim === -1 ? fonte.length : fim + 2;
      saida += fonte.slice(i, ate).replace(/[^\n]/g, " ");
      i = ate;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") aspas = c;
    saida += c;
    i += 1;
  }
  return saida;
}

/**
 * Os NOMES dos casos de um arquivo de teste: o primeiro argumento texto de
 * `it(`, `test(` e `ti(` (o atalho dos specs de integracao com tenant), em
 * aspas simples, duplas ou crase, inclusive quebrado em varias linhas. Os
 * comentarios saem antes: um `it('[S01] ...')` citado em comentario nao e caso.
 */
function nomesDeCasos(fonte) {
  const nomes = [];
  const chamada = /\b(?:it|test|ti)\s*\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
  for (const achado of semComentarios(fonte).matchAll(chamada)) {
    nomes.push(achado[2]);
  }
  return nomes;
}

const documento = lerJson(CENARIOS);
const cenarios = documento.cenarios;
const donoPorId = new Map(cenarios.map((c) => [c.id, c.dono]));

test("cenarios.json tem S01-S236, uma vez cada e em ordem, cada um com um dono conhecido", () => {
  assert.deepEqual(
    cenarios.map((c) => c.id),
    idsEsperados(),
  );
  for (const cenario of cenarios) {
    assert.match(cenario.id, ID);
    assert.ok(
      PACOTES.has(cenario.dono),
      `${cenario.id}: dono desconhecido ${cenario.dono}`,
    );
    assert.equal(typeof cenario.gatilho, "string");
    assert.ok(cenario.gatilho.trim().length > 0, `${cenario.id}: sem gatilho`);
    assert.ok(Array.isArray(cenario.provas), `${cenario.id}: provas`);
  }
});

test("os donos do PK-07 sao os da linha dele nas duas especificacoes (TOL, TOR e a MAQ do modo fila)", () => {
  const doPk07 = cenarios.filter((c) => c.dono === "PK-07").map((c) => c.id);
  const faixa = (a, b) =>
    idsEsperados().slice(a - 1, b);
  const esperado = [
    ...faixa(1, 7),
    ...faixa(10, 15),
    "S19",
    ...faixa(25, 27),
    "S29",
    "S31",
    "S33",
    "S37",
    ...faixa(39, 50),
    ...faixa(57, 62),
    "S70",
  ];
  assert.deepEqual(doPk07, esperado);
  // O SmartApp so tem os cinco dele, e nenhum pacote de agora os assume.
  assert.deepEqual(
    cenarios.filter((c) => c.dono === "PK-SA").map((c) => c.id),
    ["S212", "S213", "S214", "S215", "S216"],
  );
});

const arquivosConcluidos = existsSync(CONCLUIDOS)
  ? readdirSync(CONCLUIDOS).filter((nome) => nome.endsWith(".json")).sort()
  : [];

test("pacotes-concluidos existe e o PK-07, que cria a catraca, ja esta nele", () => {
  assert.ok(existsSync(CONCLUIDOS), "a pasta pacotes-concluidos/ nasce no PK-07");
  assert.ok(arquivosConcluidos.includes("PK-07.json"));
  // O SmartApp so fecha na fase 2, com o sim do Mercado Pago.
  assert.ok(!arquivosConcluidos.includes("PK-SA.json"));
});

for (const nomeDoArquivo of arquivosConcluidos) {
  test(`${nomeDoArquivo}: cada cenario do pacote tem [Sxx] no nome de um caso de prova`, () => {
    const concluido = lerJson(new URL(nomeDoArquivo, CONCLUIDOS));
    assert.equal(
      `${concluido.pacote}.json`,
      nomeDoArquivo,
      "o arquivo leva o nome do pacote",
    );
    assert.ok(PACOTES.has(concluido.pacote), `pacote desconhecido ${concluido.pacote}`);

    const doPacote = cenarios
      .filter((c) => c.dono === concluido.pacote)
      .map((c) => c.id);
    const declarados = Object.keys(concluido.cenarios ?? {}).sort();
    assert.deepEqual(
      declarados,
      [...doPacote].sort(),
      `${concluido.pacote} declara exatamente os cenarios de que e dono`,
    );

    const nomesPorArquivo = new Map();
    for (const id of doPacote) {
      assert.equal(donoPorId.get(id), concluido.pacote);
      const arquivos = concluido.cenarios[id];
      assert.ok(
        Array.isArray(arquivos) && arquivos.length > 0,
        `${id}: sem arquivo de prova`,
      );
      let coberto = false;
      for (const relativo of arquivos) {
        const url = new URL(relativo, RAIZ);
        assert.ok(existsSync(url), `${id}: ${relativo} nao existe`);
        if (!nomesPorArquivo.has(relativo)) {
          nomesPorArquivo.set(relativo, nomesDeCasos(readFileSync(url, "utf8")));
        }
        if (nomesPorArquivo.get(relativo).some((nome) => nome.includes(`[${id}]`))) {
          coberto = true;
        }
      }
      assert.ok(
        coberto,
        `${id} (${concluido.pacote}) nao tem caso com [${id}] no nome em ${arquivos.join(", ")}`,
      );
    }
  });
}

test("o leitor de nomes so conta o NOME do caso, e nao comentario nem texto solto", () => {
  const fonte = [
    "// [S01] num comentario nao vale",
    "const x = '[S02] numa constante nao vale';",
    "it('[S03] no it vale', () => {});",
    "ti(",
    "  '[S04] no ti quebrado em linhas vale',",
    "  async () => {},",
    ");",
    'test("[S05] com aspas duplas vale", () => {});',
    "describe('[S06] no describe nao vale', () => {});",
    "// ver it('[S07] it dentro de comentario de linha nao vale', () => {});",
    "/* ti('[S08] ti dentro de comentario de bloco nao vale',",
    "   async () => {}); */",
    "const url = 'https://mawall.invalid/x'; it('[S09] depois de // num texto vale', () => {});",
    "const barra = \"/*\"; it('[S10] depois de /* num texto vale', () => {});",
  ].join("\n");
  const nomes = nomesDeCasos(fonte);
  const ids = nomes.flatMap((nome) => [...nome.matchAll(/\[(S\d+)\]/g)].map((m) => m[1]));
  assert.deepEqual(ids, ["S03", "S04", "S05", "S09", "S10"]);
});
