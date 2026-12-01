import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * OS VAOS HARMONICOS DA CASA (Cardapio "Prato", pacote P1; conceito 4.0 e
 * 4.2, regra 1 do dono: "nenhuma grade deixa 1 ou 2 itens sobrando"). A grade
 * tem 60 colunas; `vaosHarmonicos(n, porLinha)` diz quantas colunas cada item
 * ocupa. Para 1 a 20 itens, com 3, 4 e 5 por fileira:
 *  - toda fileira enche a largura (nada sobra numa fileira que nao enche);
 *  - os irmaos da mesma fileira tem a mesma largura;
 *  - nenhuma fileira passa do maximo por fileira, e o numero de fileiras e o
 *    menor que cabe;
 *  - duas fileiras nunca diferem em mais de um item, as mais cheias primeiro;
 *  - uma fileira de 1 so com 1 item no total, e fileira de 2 so quando nao ha
 *    outro jeito (nao cabe fileira de 3 ou mais em todas).
 * E os casos que a conceito escreve (4 com 3 por fileira; 5 com 4; o modo
 * Fotos com 61 produtos em 4 por fileira).
 *
 * O LADRILHO EM COLUNAS FIXAS (regua unica, E6; decisao 3 do dono, tomada pela
 * recomendacao): no modo Fotos a coluna tem largura fixa, 4 por fileira com a
 * grade de 860 ou mais, 3 com 560 ou mais e 2 abaixo, vao de 16; uma fileira
 * curta deixa vazio a direita. A harmonia so decide ONDE a fileira quebra
 * (`grid-column-start: 1` no primeiro item de cada fileira): e o que
 * `iniciosDasFileiras(quantos, porLinha)` diz. O mapa da regua escreve a
 * resposta como boolean[] (true no primeiro item de cada fileira); o teste
 * aceita tambem a lista dos indices onde cada fileira comeca, e confere as
 * duas pela mesma conta.
 */
registerTsxHooks();
const harmonia = await import("../features/cardapio/casa/movimento/harmonia.ts");
const { COLUNAS_DA_GRADE, estiloDoVao, fileirasHarmonicas, vaosHarmonicos } = harmonia;

/** Agrupa os vaos em fileiras, enchendo cada uma ate 60; uma fileira que nao fecha fica marcada. */
function fileirasDos(vaos) {
  const fileiras = [];
  let atual = [];
  let soma = 0;
  for (const vao of vaos) {
    atual.push(vao);
    soma += vao;
    if (soma >= COLUNAS_DA_GRADE) {
      fileiras.push({ vaos: atual, soma });
      atual = [];
      soma = 0;
    }
  }
  if (atual.length) fileiras.push({ vaos: atual, soma, aberta: true });
  return fileiras;
}

test("a grade tem 60 colunas: cabe 1, 2, 3, 4 e 5 por fileira, todos inteiros", () => {
  assert.equal(COLUNAS_DA_GRADE, 60);
  for (const itens of [1, 2, 3, 4, 5]) assert.ok(Number.isInteger(COLUNAS_DA_GRADE / itens), `${itens} por fileira`);
});

test("de 1 a 20 itens, com 3, 4 e 5 por fileira: toda fileira enche, sem 1 ou 2 sobrando", () => {
  const erros = [];
  for (const porLinha of [3, 4, 5]) {
    for (let quantos = 1; quantos <= 20; quantos++) {
      const vaos = vaosHarmonicos(quantos, porLinha);
      const onde = `${quantos} itens, ${porLinha} por fileira (${vaos.join(" ")})`;
      if (vaos.length !== quantos) erros.push(`${onde}: ${vaos.length} vaos`);
      const fileiras = fileirasDos(vaos);
      if (fileiras.some((fileira) => fileira.aberta || fileira.soma !== COLUNAS_DA_GRADE)) erros.push(`${onde}: fileira que nao enche`);
      const itensPorFileira = fileiras.map((fileira) => fileira.vaos.length);
      if (fileiras.some((fileira) => new Set(fileira.vaos).size !== 1)) erros.push(`${onde}: irmaos de larguras diferentes`);
      if (itensPorFileira.some((itens) => itens > porLinha)) erros.push(`${onde}: fileira com mais de ${porLinha}`);
      if (fileiras.length !== Math.ceil(quantos / porLinha)) erros.push(`${onde}: ${fileiras.length} fileiras, nao o menor numero`);
      if (Math.max(...itensPorFileira) - Math.min(...itensPorFileira) > 1) erros.push(`${onde}: fileiras desiguais (${itensPorFileira.join(", ")})`);
      if (itensPorFileira.some((itens, indice) => indice > 0 && itens > itensPorFileira[indice - 1])) erros.push(`${onde}: a mais cheia nao vem primeiro`);
      if (quantos > 1 && itensPorFileira.includes(1)) erros.push(`${onde}: um item sozinho numa fileira`);
      /* Fileira de 2 so quando nenhuma divisao em fileiras de 3 ou mais cabe. */
      const cabeSemDois = 3 * fileiras.length <= quantos;
      if (quantos > 2 && cabeSemDois && itensPorFileira.some((itens) => itens < 3)) erros.push(`${onde}: fileira de 2 que dava para evitar`);
      const contas = fileirasHarmonicas(quantos, porLinha);
      if (contas.join(",") !== itensPorFileira.join(",")) erros.push(`${onde}: fileirasHarmonicas diz ${contas.join(",")}`);
    }
  }
  assert.deepEqual(erros, []);
});

test("os casos que a conceito escreve", () => {
  // 4 itens com 3 por fileira: 2 e 2 (e nao 3 e 1).
  assert.deepEqual(fileirasHarmonicas(4, 3), [2, 2]);
  assert.deepEqual(vaosHarmonicos(4, 3), [30, 30, 30, 30]);
  // 5 com 4 por fileira: 3 e 2.
  assert.deepEqual(fileirasHarmonicas(5, 4), [3, 2]);
  // 12 com 5 por fileira: 4, 4 e 4 (nao 5, 4 e 3).
  assert.deepEqual(fileirasHarmonicas(12, 5), [4, 4, 4]);
  // Os 6 cartoes de "Novo grupo" em 3 por fileira: 3 e 3.
  assert.deepEqual(fileirasHarmonicas(6, 3), [3, 3]);
  // O modo Fotos com 61 produtos, 4 por fileira: nenhuma fileira de 1 ou 2.
  const fotos = fileirasHarmonicas(61, 4);
  assert.equal(fotos.reduce((soma, itens) => soma + itens, 0), 61);
  assert.ok(fotos.every((itens) => itens === 3 || itens === 4), fotos.join(","));
  // Ate o maximo por fileira, uma fileira so, enchendo a largura.
  assert.deepEqual(vaosHarmonicos(1, 5), [60]);
  assert.deepEqual(vaosHarmonicos(3, 5), [20, 20, 20]);
});

/* ---------- o ladrilho em colunas fixas: onde cada fileira comeca ---------- */

/* A regra da largura (regua unica, E6) vem do codigo: colunasDoLadrilho em movimento/harmonia.ts. */
const porLinhaDaGrade = (largura) => {
  assert.equal(typeof harmonia.colunasDoLadrilho, "function", "movimento/harmonia.ts exporta colunasDoLadrilho (regua unica, E6)");
  return harmonia.colunasDoLadrilho(largura);
};

/** Os indices onde cada fileira comeca, aceitando boolean[] (o mapa) ou number[]. */
function indicesDosInicios(resposta, quantos) {
  assert.ok(Array.isArray(resposta), "iniciosDasFileiras devolve uma lista");
  if (resposta.every((item) => typeof item === "boolean")) {
    assert.equal(resposta.length, Math.max(0, Math.floor(quantos) || 0), "um booleano por item");
    return resposta.flatMap((comeca, indice) => (comeca ? [indice] : []));
  }
  assert.ok(resposta.every((item) => Number.isInteger(item)), `indices inteiros: ${resposta.join(",")}`);
  return resposta;
}

const inicios = (quantos, porLinha) => {
  assert.equal(typeof harmonia.iniciosDasFileiras, "function", "movimento/harmonia.ts exporta iniciosDasFileiras (regua unica, E6)");
  return indicesDosInicios(harmonia.iniciosDasFileiras(quantos, porLinha), quantos);
};

test("a largura da grade escolhe 4, 3 ou 2 por fileira (860 e 560 sao os limiares)", () => {
  assert.equal(porLinhaDaGrade(928), 4, "1920: a grade de 928");
  assert.equal(porLinhaDaGrade(926), 4, "1366 com a coluna recolhida");
  assert.equal(porLinhaDaGrade(860), 4, "no limiar");
  assert.equal(porLinhaDaGrade(859), 3);
  assert.equal(porLinhaDaGrade(642), 3, "1366 com a coluna aberta");
  assert.equal(porLinhaDaGrade(560), 3);
  assert.equal(porLinhaDaGrade(559), 2);
  assert.equal(porLinhaDaGrade(328), 2, "celular");
});

test("iniciosDasFileiras: o primeiro item de cada fileira, pela conta de fileirasHarmonicas", () => {
  const erros = [];
  for (const porLinha of [2, 3, 4]) {
    for (let quantos = 1; quantos <= 20; quantos++) {
      const achados = inicios(quantos, porLinha);
      const onde = `${quantos} itens, ${porLinha} por fileira (${achados.join(" ")})`;
      let esperado = 0;
      const esperados = fileirasHarmonicas(quantos, porLinha).map((itens) => {
        const inicio = esperado;
        esperado += itens;
        return inicio;
      });
      if (achados.join(",") !== esperados.join(",")) erros.push(`${onde}: esperava ${esperados.join(",")}`);
      if (achados[0] !== 0) erros.push(`${onde}: a primeira fileira nao comeca no item 0`);
      if (achados.length !== Math.ceil(quantos / porLinha)) erros.push(`${onde}: ${achados.length} fileiras, nao o menor numero`);
      const tamanhos = achados.map((inicio, indice) => (achados[indice + 1] ?? quantos) - inicio);
      if (tamanhos.some((itens) => itens < 1 || itens > porLinha)) erros.push(`${onde}: fileira de ${tamanhos.join(",")}`);
    }
  }
  assert.deepEqual(erros, []);
});

test("iniciosDasFileiras: os casos do modo Fotos", () => {
  // 5 produtos a 1920 (4 por fileira): 3 e 2, a segunda fileira comeca no 4o item.
  assert.deepEqual(inicios(5, porLinhaDaGrade(928)), [0, 3]);
  // 4 produtos a 1366 aberta (3 por fileira): 2 e 2.
  assert.deepEqual(inicios(4, porLinhaDaGrade(642)), [0, 2]);
  // 2 produtos a 1920: uma fileira so, e as duas casas da direita ficam vazias (nao esticam).
  assert.deepEqual(inicios(2, porLinhaDaGrade(928)), [0]);
  // 1 produto: uma fileira.
  assert.deepEqual(inicios(1, 4), [0]);
  // 7 no celular (2 por fileira): 2, 2, 2 e 1.
  assert.deepEqual(inicios(7, porLinhaDaGrade(328)), [0, 2, 4, 6]);
  // 61 produtos a 1920: 16 fileiras, cada uma com 3 ou 4.
  const fileiras = inicios(61, 4);
  assert.equal(fileiras.length, 16);
  const tamanhos = fileiras.map((inicio, indice) => (fileiras[indice + 1] ?? 61) - inicio);
  assert.ok(tamanhos.every((itens) => itens === 3 || itens === 4), tamanhos.join(","));
  // Nada para dividir: nenhuma fileira.
  assert.deepEqual(inicios(0, 4), []);
});

test("nada para dividir devolve nada; o estilo e o vao da grade", () => {
  assert.deepEqual(vaosHarmonicos(0, 3), []);
  assert.deepEqual(vaosHarmonicos(-2, 4), []);
  assert.deepEqual(vaosHarmonicos(Number.NaN, 5), []);
  assert.deepEqual(estiloDoVao(15), { gridColumn: "span 15" });
});
