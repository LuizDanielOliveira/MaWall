import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { registerTsxHooks, staticMarkup } from "./testing/mount-tsx.mjs";

/*
 * NUMEROS VIVOS — as tres provas que faltavam em 07/09/2026.
 *
 * O RollingNumber quebra o valor em palavras e cada palavra em colunas de
 * caractere. Essa mecanica tem duas bordas que ninguem media, e as duas
 * apareceram na tela do dono no mesmo dia:
 *
 *  1. O ESPACO entre as palavras estava DENTRO da palavra, que e um
 *     `inline-flex`. Item anonimo so de espaco em branco nao e gerado num
 *     container flex: "Caixa fechado" virou "Caixafechado" e "R$ 88,00" virou
 *     "R$88,00" em toda tela que usa dinheiro.
 *  2. A COLUNA tem a largura do avanco do caractere, e o avanco encolhe com
 *     tracking negativo. O "%" da ocupacao (-0.06em) passava do proprio
 *     retangulo e o `overflow: hidden` cortava a direita do glifo.
 *
 * E a terceira, que nao e do componente mas o desfigura: uma regra de tela
 * escrita como DESCENDENTE (`... .cash-metric span`) alcanca os spans internos
 * do rolo. No cartao lider do caixa, cuja superficie e invertida, o valor
 * herdava a tinta apagada do tema normal e ficava com contraste 1:1 — pintado
 * na cor do proprio fundo, nos dois temas.
 *
 * As tres provas ficam juntas porque a causa e uma so: o rolo tem estrutura
 * interna, e quem estiver por perto nao pode assumir que ela nao existe.
 */

registerTsxHooks();

const { createElement } = await import("react");
const { RollingNumber } = await import("../ui/components/RollingNumber.tsx");

const lib = dirname(fileURLToPath(import.meta.url));
const src = join(lib, "..");
const read = (relativePath) =>
  readFileSync(join(src, relativePath), "utf8").replace(/\r\n/g, "\n");

test("o espaco entre as palavras sobrevive: 'R$ 88,00' nao vira 'R$88,00'", async () => {
  const markup = await staticMarkup(
    createElement(RollingNumber, { value: "R$ 88,00" }),
  );

  // O texto acessivel carrega o valor inteiro, com o espaco.
  assert.match(
    markup,
    /R\$ 88,00/,
    "o texto para leitor de tela mantem o espaco",
  );

  // E o espaco VISIVEL fica ENTRE as duas palavras, fora do `inline-flex`.
  const palavras = markup.split('class="ros-roll-word"');
  assert.equal(palavras.length, 3, "duas palavras: 'R$' e '88,00'");
  const entrePalavras = palavras[1].slice(
    palavras[1].lastIndexOf("</span>") + 7,
  );
  assert.ok(
    /\s|&#x20;|&nbsp;/.test(entrePalavras),
    `esperava um espaco entre as palavras, veio ${JSON.stringify(entrePalavras)}`,
  );

  // Um valor de uma palavra so nao ganha espaco nenhum.
  const umaPalavra = await staticMarkup(
    createElement(RollingNumber, { value: "63%" }),
  );
  assert.equal(
    umaPalavra.split('class="ros-roll-word"').length,
    2,
    "'63%' e uma palavra so",
  );
});

test("a coluna do caractere tem folga de recorte, e a folga nao move o layout", () => {
  const css = read("ui/components/rolling-number.css");
  const bloco = css.slice(css.indexOf(".ros-roll-col {"));
  const coluna = bloco.slice(0, bloco.indexOf("}"));

  assert.match(
    coluna,
    /overflow: hidden/,
    "o recorte vertical faz a pilha rolar",
  );

  const padding = coluna.match(/padding-inline-end:\s*([\d.]+)em/);
  const margem = coluna.match(/margin-inline-end:\s*-([\d.]+)em/);
  assert.ok(
    padding,
    "a coluna precisa de folga para o glifo que passa do avanco",
  );
  assert.ok(margem, "a folga precisa sair como margem negativa");
  assert.equal(
    padding[1],
    margem[1],
    "folga e compensacao tem de ser iguais, senao o numero anda na tela",
  );
});

test("nenhuma tela alcanca os spans internos do rolo por descendencia", () => {
  const alvos = [
    "orders-metric",
    "billing-metric",
    "cash-metric",
    "ros-overview-fact-value",
    "sell-bar-total",
  ];
  const folhas = [
    "features/commerce/commerce-v2.css",
    "features/overview/overview-v2.css",
    "components/sell/sell.css",
    "styles.css",
  ];

  for (const folha of folhas) {
    const css = read(folha);
    for (const seletor of css
      .split("{")
      .map((parte) => parte.split("}").pop())) {
      const linha = seletor.replace(/\s+/g, " ").trim();
      if (!linha || linha.startsWith("@") || linha.startsWith("/*")) continue;
      if (!/(^|[\s,])span\s*$/.test(linha)) continue;
      for (const alvo of alvos) {
        if (!linha.includes(alvo)) continue;
        // `> span` mira o rotulo, que e filho direto do cartao. Descendencia
        // solta desce para dentro do <strong> e repinta o numero vivo.
        assert.match(
          linha,
          />\s*span\s*$/,
          `${folha}: "${linha}" alcanca os spans do RollingNumber; use "> span"`,
        );
      }
    }
  }
});
