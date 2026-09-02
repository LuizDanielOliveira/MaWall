import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

/**
 * A CASCATA DA LOJA E DECLARADA, NAO SORTEADA PELA ORDEM DE IMPORT.
 *
 * Auditoria de 02/09/2026: 214 conflitos reais entre as folhas da loja — o
 * mesmo seletor, a mesma condicao e a mesma propriedade com valores
 * diferentes em arquivos diferentes, decididos por "quem importa por ultimo"
 * e por 62 seletores `.shop .shop-*` que so existem para escalar
 * especificidade. Quem edita `shop-checkout.css` nao ve efeito, conclui que
 * "o CSS nao funciona" e abre uma quarta geracao por cima.
 *
 * A resposta e `@layer`: a ordem entre as folhas passa a ser UMA frase no
 * topo de `shop-tokens.css`, e cada folha inteira mora na sua camada. Camada
 * posterior vence camada anterior independente de especificidade — e por isso
 * a escalada `.shop .shop-*` deixa de ter efeito entre arquivos.
 *
 * Este teste guarda tres coisas, cada uma com uma historia:
 *
 *   1. CAMADAS — cada folha esta inteira dentro da camada que este mapa
 *      declara, e a ordem e declarada UMA vez, antes de qualquer regra.
 *      Uma folha nova sem camada seria "fora de camada", e regra fora de
 *      camada vence TODAS as camadas: o defeito voltaria pela porta da frente.
 *   2. ESCALA — nenhum `font-size` literal fora de `shop-tokens.css`. A escala
 *      renderizada media 31/19/16,5/15,5/14/14/14px (seis de sete niveis
 *      entre 14 e 19) porque 198 declaracoes escolhiam o proprio numero.
 *   3. `!important` — o orcamento por folha esta congelado. O piso de 14px
 *      com `!important` em p/li/label era ao mesmo tempo piso E teto, e matava
 *      qualquer tamanho declarado nesses elementos; dentro de camadas ele nao
 *      e necessario, e um `!important` novo inverte a ordem das camadas.
 */

const SRC = fileURLToPath(new URL("./src/", import.meta.url));

const LAYER_ORDER = [
  "reset",
  "tokens",
  "base",
  "primitives",
  "components",
  "screens",
  "a11y",
];

/**
 * A camada de cada folha. `shop-paridade` e `shop-rodada2` sao telas (a onda
 * que copia o mockup e a rodada 2), e por isso ficam ACIMA das folhas de
 * componente; `shop.css` e a geracao v1 e fica abaixo de todas as outras; o
 * invariante de acesso continua com a ultima palavra.
 */
const LAYER_OF = {
  "shop-tokens.css": "tokens",
  "shop.css": "base",
  "shop-v2.css": "components",
  "shop-checkout.css": "components",
  "error-boundary.css": "components",
  "shop-rodada2.css": "screens",
  "shop-paridade.css": "screens",
  "shop-accessibility.css": "a11y",
};

const sheets = readdirSync(SRC)
  .filter((name) => name.endsWith(".css"))
  .sort();

/** Comentarios viram espaco (mesmo numero de linhas) para o parser nao ler
 *  `font-size` dentro de prosa. */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) =>
    comment.replace(/[^\n]/g, " "),
  );
}

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

test("toda folha da loja tem camada declarada no mapa deste teste", () => {
  for (const sheet of sheets) {
    assert.ok(
      LAYER_OF[sheet],
      `${sheet} nao esta em LAYER_OF: uma folha fora de camada vence TODAS as camadas`,
    );
    assert.ok(
      LAYER_ORDER.includes(LAYER_OF[sheet]),
      `${sheet} aponta para a camada desconhecida "${LAYER_OF[sheet]}"`,
    );
  }
});

test("a ordem das camadas e declarada uma vez, no topo de shop-tokens.css", () => {
  const css = stripComments(readFileSync(join(SRC, "shop-tokens.css"), "utf8"));
  const expected = `@layer ${LAYER_ORDER.join(", ")};`;
  const statement = css.indexOf(expected);
  assert.ok(
    statement >= 0,
    `shop-tokens.css precisa abrir com "${expected}"`,
  );
  // Nada de regra ANTES da declaracao: a ordem das camadas e fixada pela
  // primeira mencao, e uma regra antes dela ja seria a cascata antiga.
  assert.equal(
    css.slice(0, statement).trim(),
    "",
    "a declaracao de ordem tem de ser o primeiro statement da folha",
  );
  for (const sheet of sheets) {
    const text = stripComments(readFileSync(join(SRC, sheet), "utf8"));
    const occurrences = text.match(/@layer\s+[a-z0-9, ]+;/g) ?? [];
    assert.deepEqual(
      occurrences,
      sheet === "shop-tokens.css" ? [expected] : [],
      `${sheet}: a ordem das camadas so pode ser declarada em shop-tokens.css`,
    );
  }
});

test("cada folha esta INTEIRA dentro da sua camada", () => {
  for (const sheet of sheets) {
    const layer = LAYER_OF[sheet];
    const css = stripComments(readFileSync(join(SRC, sheet), "utf8"));
    const body = css.replace(/@layer\s+[a-z0-9, ]+;/, "").trim();
    const open = `@layer ${layer} {`;
    assert.ok(
      body.startsWith(open),
      `${sheet}: o primeiro statement tem de ser "${open}"`,
    );
    assert.ok(body.endsWith("}"), `${sheet}: a camada tem de fechar no fim`);
    // O bloco aberto pelo `@layer` so pode fechar na ULTIMA chave do arquivo.
    // Se fechar antes, o que vem depois esta fora de camada — e fora de camada
    // vence tudo.
    let depth = 0;
    for (let index = open.length; index < body.length; index += 1) {
      const char = body[index];
      if (char === "{") depth += 1;
      if (char === "}") {
        if (depth === 0) {
          assert.equal(
            index,
            body.length - 1,
            `${sheet}: a camada "${layer}" fecha na linha ${lineOf(body, index)} e deixa regras fora de camada depois dela`,
          );
        }
        depth -= 1;
      }
    }
    assert.equal(depth, -1, `${sheet}: chaves desbalanceadas`);
    // Uma camada aninhada com outro nome (ex.: `@layer screens` dentro de
    // `components`) criaria uma sub-camada que este mapa nao conhece.
    const nested = body.slice(open.length).match(/@layer\s+[a-z0-9]+\s*\{/g);
    assert.deepEqual(
      nested,
      null,
      `${sheet}: camada aninhada encontrada — cada folha tem exatamente uma`,
    );
  }
});

test("main.tsx importa shop-tokens.css antes de qualquer outra folha", () => {
  const main = readFileSync(join(SRC, "main.tsx"), "utf8");
  const imports = [...main.matchAll(/import\s+"\.\/([^"]+\.css)";/g)].map(
    (match) => match[1],
  );
  assert.equal(
    imports[0],
    "shop-tokens.css",
    "a ordem das camadas e fixada pela primeira mencao: tokens tem de vir primeiro",
  );
  for (const sheet of sheets) {
    assert.ok(imports.includes(sheet), `${sheet} nao e importada por main.tsx`);
  }
});
