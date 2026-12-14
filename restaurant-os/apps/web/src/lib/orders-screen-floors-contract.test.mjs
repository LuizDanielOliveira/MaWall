import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * OS PISOS DA TELA DE PEDIDOS — a pagina de operacao nao rola por causa deles.
 *
 * Medido na bancada em 12/09/2026: /app/orders rolava 224 px em 1920x915 com a
 * lista cheia de espaco. Quem segurava a altura nao era conteudo, eram pisos
 * pensados para outro topo: o `min-block-size` da Central (100dvh - 9rem, e o
 * legado 100vh - 130px por baixo), o piso da area de trabalho (100dvh - 24rem)
 * e o detalhe vazio de 28rem. Em Pedidos a altura e a das duas listas medidas
 * em styles.css; o Caixa fica exatamente como estava. A Conta ganhou tela
 * propria em 17/09/2026 ("O Caixa"): o palco dela mede o que sobra da janela
 * na folha `billing-v2.css`, e a Central nao tem piso nenhum.
 *
 * Este contrato prende tres coisas:
 *  1. Pedidos nao tem piso de Central nem de area de trabalho;
 *  2. o detalhe vazio de Pedidos usa a MESMA conta do max-height do detalhe
 *     (vazio, ele nunca e mais alto do que cheio) — mudar uma constante sem a
 *     outra reprova aqui;
 *  3. o piso do Caixa continua o de antes, e o da Conta e o palco medido.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

/** Regras de nivel superior (fora de @media), sem comentarios. */
function topLevelRules(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  let depth = 0;
  let start = 0;
  let selectorStart = 0;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") {
      if (depth === 0) {
        selectorStart = start;
        start = index + 1;
      }
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        const selector = source
          .slice(selectorStart, source.lastIndexOf("{", index))
          .trim();
        const body = source.slice(start, index);
        if (!selector.startsWith("@"))
          rules.push({ selector: selector.replace(/\s+/g, " "), body });
        start = index + 1;
      }
    }
  }
  return rules;
}

const declared = (body, property) => {
  const match = new RegExp(`(?:^|[;{\\s])${property}\\s*:\\s*([^;]+);`).exec(
    body,
  );
  return match ? match[1].trim() : null;
};

const styles = topLevelRules(read("../styles.css"));
const commerce = topLevelRules(read("../features/commerce/commerce-v2.css"));
const inbox = topLevelRules(read("../features/commerce/storefront-inbox.css"));

const only = (rules, selector) =>
  rules.filter((rule) => rule.selector === selector);
const touching = (rules, needle) =>
  rules.filter((rule) =>
    rule.selector.split(",").some((part) => part.includes(needle)),
  );

function offsetOf(value, label) {
  const match = /^calc\(100vh - (\d+)px\)$/.exec(value ?? "");
  assert.ok(match, `${label}: esperado calc(100vh - Npx), veio ${value}`);
  return Number(match[1]);
}

test("a Central e a area de trabalho de Pedidos nao tem piso de altura", () => {
  const center = only(commerce, ".commerce-v2.orders-center");
  assert.equal(center.length, 1, "a regra propria da Central sumiu");
  assert.equal(
    declared(center[0].body, "min-block-size"),
    "0",
    "o 0 explicito vence o piso legado de styles.css",
  );

  for (const rule of touching(commerce, ".orders-center")) {
    const floor = declared(rule.body, "min-block-size");
    if (
      rule.selector
        .split(",")
        .some((part) => part.trim() === ".commerce-v2.orders-center")
    ) {
      assert.ok(
        floor === null || floor === "0",
        `${rule.selector} devolveu piso a Central: ${floor}`,
      );
    }
  }
  for (const rule of touching(commerce, ".orders-workspace")) {
    assert.equal(
      declared(rule.body, "min-block-size"),
      null,
      `${rule.selector} devolveu piso a area de trabalho`,
    );
  }
});

test("o detalhe vazio de Pedidos usa a mesma conta do max-height do detalhe", () => {
  const list = only(styles, ".orders-list");
  const detail = only(styles, ".order-detail-panel").filter((rule) =>
    declared(rule.body, "max-height"),
  );
  assert.equal(list.length, 1);
  assert.equal(detail.length, 1);
  const listOffset = offsetOf(
    declared(list[0].body, "max-height"),
    ".orders-list",
  );
  const detailOffset = offsetOf(
    declared(detail[0].body, "max-height"),
    ".order-detail-panel",
  );
  assert.ok(
    listOffset > detailOffset,
    "a lista tem cabecalho proprio: a conta dela desconta mais",
  );

  const empty = only(
    commerce,
    ".commerce-v2 :where(.order-detail-panel).is-empty",
  );
  assert.equal(empty.length, 1, "a regra do detalhe vazio de Pedidos sumiu");
  assert.equal(
    declared(empty[0].body, "min-block-size"),
    `min(28rem, calc(100vh - ${detailOffset}px))`,
    "o piso do detalhe vazio precisa acompanhar o max-height do detalhe",
  );
});

test("o Caixa continua com o piso de antes, e a Conta mede o palco", () => {
  const shared = only(commerce, ".commerce-v2.cash-center");
  assert.ok(
    shared.some(
      (rule) => declared(rule.body, "min-block-size") === "calc(100dvh - 9rem)",
    ),
    "o piso do Caixa mudou",
  );
  /*
   * A Conta saiu da folha compartilhada: nenhuma regra de `commerce-v2.css`
   * fala mais de `.billing-*`/`.bill-*` fora dos formularios que a Vender
   * tambem usa. O piso dela e o palco de `billing-v2.css`, medido pelo
   * `ResizeObserver` de `BillingCenter` (`--bil-workspace-top`).
   */
  assert.equal(
    commerce.filter((rule) =>
      /\.billing-(?:center|workspace)|\.bill-detail-panel/.test(rule.selector),
    ).length,
    0,
    "a Conta voltou a ter piso na folha compartilhada",
  );
  const billing = topLevelRules(read("../components/billing/billing-v2.css"));
  const central = only(billing, ".commerce-v2.billing-center");
  assert.equal(
    declared(central[0]?.body ?? "", "min-block-size"),
    "0",
    "a Central da Conta nao tem piso",
  );
  const stage = only(billing, ".bil-stage");
  assert.match(
    declared(stage[0]?.body ?? "", "block-size") ?? "",
    /100dvh - var\(--bil-workspace-top, 10rem\) -\s*var\(--bil-content-bottom, 2\.25rem\)/,
    "o palco da Conta mede o que sobra da janela",
  );
  /*
   * A medida entra seca. Com movimento reduzido o shell da
   * `transition-duration: 0.01ms !important` a todo `*`; sem
   * `transition-property: none`, a troca da altura de reserva pela medida
   * vira transicao de `block-size` e o primeiro quadro pinta a reserva (o
   * rodape do livro saltava 49 px em 1366 x 768 a cada carga).
   */
  assert.equal(
    declared(stage[0]?.body ?? "", "transition-property"),
    "none",
    "a altura medida do palco da Conta nao pode ser interpolada",
  );
});

test("a linha quieta dos pedidos do link quebra em vez de cortar", () => {
  const quiet = only(inbox, ".sfi--quiet");
  assert.equal(quiet.length, 1);
  assert.equal(declared(quiet[0].body, "display"), "flex");
  assert.equal(
    declared(quiet[0].body, "flex-wrap"),
    "wrap",
    "sem wrap a pausa longa cortaria a linha",
  );
  assert.equal(declared(quiet[0].body, "overflow"), null);
  for (const rule of inbox.filter((candidate) =>
    candidate.selector.includes(".sfi--quiet"),
  )) {
    for (const property of [
      "overflow",
      "text-overflow",
      "white-space",
      "max-height",
      "height",
    ]) {
      assert.equal(
        declared(rule.body, property),
        null,
        `${rule.selector} declara ${property}`,
      );
    }
  }
});
