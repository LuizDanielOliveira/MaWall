import assert from "node:assert/strict";
import { readFileSync } from "../../../../scripts/lib/read-contract-source.mjs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * A VENDER PASSOU A TER PROVA DE TELA (17/09/2026).
 *
 * A trava de viewport (lib/viewport-gate.js) libera abaixo de ADMIN_MIN_WIDTH
 * exatamente as secoes com `mobile: "allow"` em lib/section-access.js. Sao
 * quatro: `sell`, `customers`, `reports` e `settings`. Tres delas estavam na
 * matriz do portao do navegador com `consultation: true`. A Vender, nao — e a
 * Vender e a unica das quatro que RECEBE DINHEIRO com o cliente na frente.
 *
 * O custo disso nao foi hipotetico. Sem nenhum viewport auditando a tela, o
 * unico controle do balcao abaixo do piso de toque de 44px (WCAG 2.5.8) passou
 * despercebido: `.sell-cart-controls button` media 2,4rem (38,4px). Sao o
 * mais, o menos e a LIXEIRA — que substitui o menos quando a quantidade chega
 * a 1. Errar o toque ali apaga uma linha da sacola na frente do cliente.
 *
 * Cada assercao abaixo reprova sozinha.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const raiz = join(lib, "..", "..", "..", "..");
const semComentarios = (texto) =>
  texto
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");

const portao = semComentarios(
  readFileSync(join(raiz, "scripts", "check-web-browser-quality.mjs"), "utf8"),
);
const provas = readFileSync(
  join(raiz, "scripts", "lib", "web-browser-quality-evidence.mjs"),
  "utf8",
);
const verificador = readFileSync(
  join(raiz, "scripts", "lib", "go-promotion-github.mjs"),
  "utf8",
);
const folha = readFileSync(
  join(lib, "..", "components", "sell", "sell.css"),
  "utf8",
);
const acesso = readFileSync(join(lib, "section-access.js"), "utf8");

test("a Vender esta na matriz do portao, no mesmo recorte das outras secoes de celular", () => {
  assert.match(
    acesso,
    /sell: section\(\{[\s\S]*?mobile: "allow"/,
    "a premissa do teste caiu: `sell` deixou de ser secao liberada no celular",
  );
  assert.match(
    portao,
    /\{\s*path: "\/app\/sell",\s*readySelector: "\.sell-page",\s*consultation: true\s*\}/,
    "/app/sell precisa da entrada com `consultation`, senao o celular — a largura para a qual a tela nasceu — fica sem auditoria",
  );
  /*
   * `.sell-page` e a raiz que o componente aplica DENTRO do RemoteDataBoundary
   * (SellCenter.tsx). Um seletor que tambem casasse com o cartao de acesso
   * negado deixaria o portao verde auditando um aviso — foi o falso-verde que
   * /app/orders, /app/billing e /app/cash ja pagaram.
   */
  const tela = readFileSync(
    join(lib, "..", "components", "sell", "SellCenter.tsx"),
    "utf8",
  );
  assert.match(tela, /className="sell-page/);
});

test("as duas contagens de caso sobem juntas e batem com 7 casos por tema", () => {
  const porTema = Number(
    /WEB_BROWSER_CASES_PER_THEME = (\d+)/.exec(provas)?.[1],
  );
  const total = Number(/WEB_BROWSER_TOTAL_CASES = (\d+)/.exec(provas)?.[1]);
  assert.equal(total, porTema * 2, "sao dois temas: total e sempre o dobro");

  /*
   * O verificador de promocao duplica os numeros DE PROPOSITO: conferir uma
   * prova com a constante que a propria prova exporta nao confere nada. O que
   * este contrato impede e o outro defeito — os dois se separarem em silencio,
   * que reprovaria a promocao com uma mensagem sobre contagem de casos muito
   * depois de quem mexeu na matriz ter fechado o assunto.
   */
  assert.equal(
    Number(/const WEB_BROWSER_CASES_PER_THEME = (\d+)/.exec(verificador)?.[1]),
    porTema,
  );
  assert.equal(
    Number(/const WEB_BROWSER_TOTAL_CASES = (\d+)/.exec(verificador)?.[1]),
    total,
  );
});

test("a sacola respeita o piso de 44px, e o portao mede o pixel e nao a folha", () => {
  const controles = /\.sell-cart-controls button \{([^}]*)\}/.exec(folha)?.[1];
  assert.ok(controles, "o bloco dos controles de quantidade sumiu da folha");
  for (const eixo of ["inline-size", "block-size"]) {
    const rem = Number(
      new RegExp(`${eixo}: ([\\d.]+)rem`).exec(controles)?.[1],
    );
    assert.ok(
      rem >= 2.75,
      `${eixo} dos controles da sacola esta em ${rem}rem, abaixo do piso de 2,75rem (44px) numa tela que cobra`,
    );
  }
  assert.match(
    portao,
    /sell bag control below the 44px touch floor/,
    "a medicao no pixel renderizado e o que pega um piso correto vencido por gap ou flex",
  );
  assert.match(
    portao,
    /name: "sell-counter-bag-is-operable"/,
    "sem a checagem de interacao, a metade da tela onde o dinheiro e contado nunca e tocada",
  );
});

test("a checagem de interacao cobre o que a tela parada nao mostra", () => {
  const bloco = /if \(pathname === "\/app\/sell"\) \{[\s\S]*?\n  \}\n/.exec(
    portao,
  )?.[0];
  assert.ok(bloco, "o bloco de interacao de /app/sell sumiu do portao");
  for (const [alvo, porque] of [
    [
      /touching a product tile does not fill the sell bag/,
      "o toque no ladrilho precisa virar linha na sacola",
    ],
    [
      /sell total does not follow the bag/,
      "o total e o numero que a pessoa com dinheiro na mao le",
    ],
    [
      /sell tile shows no quantity badge/,
      "o selo diz o que ja entrou sem obrigar a olhar a sacola",
    ],
    [
      /sell confirm button does not unlock exactly when the bag has items/,
      "o botao destravado com sacola vazia e um POST sem venda",
    ],
  ]) {
    assert.match(bloco, alvo, porque);
  }
});
