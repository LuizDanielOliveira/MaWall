import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * V2-M13 — O DINHEIRO DO BOTAO E O VALOR FINAL, NUNCA UM NUMERO NO CAMINHO
 * (Entregas V3 5.8).
 *
 * O botao de recolher e um compromisso: "Recolher R$ 120,00" e o que o
 * operador aceita com um toque. Um numero rolando (`RollingNumber`) mostraria
 * valores intermediarios — "R$ 87,40" por um quadro — exatamente no CTA
 * financeiro. O contador da linha de contexto pode rolar; o botao, nao.
 *
 * A prova de comportamento (o texto exato do botao com o valor do servidor)
 * esta em `delivery-run-dock.behavior.test.mjs` ("U05: o botao diz o
 * compromisso e o valor final do servidor…"). Aqui a trava e na FONTE: o
 * cartao de corrida nao importa animacao de numero, e o rotulo do botao e
 * texto formatado de uma vez.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const card = read("../components/delivery/RunCard.tsx");

test("o cartao de corrida nao importa numero animado", () => {
  assert.doesNotMatch(card, /RollingNumber|rolling-number|useCountUp|AnimatedNumber/);
});

test("o rotulo do botao de recolher e texto formatado de uma vez, com o valor do servidor", () => {
  const button = card.slice(
    card.lastIndexOf("<button", card.indexOf("rd-collect-cta")),
    card.indexOf("</button>", card.indexOf("rd-collect-cta")),
  );
  assert.match(button, /className="rd-btn rd-btn-primary rd-collect-cta"/);
  // O conteudo do botao e o `label` e nada mais: nenhum componente dentro.
  assert.match(button, />\s*\{label\}\s*$/);
  // E o `label` com dinheiro sai de `formatCurrency` sobre os centavos do
  // servidor (`cta.cents`), numa chamada so.
  assert.match(
    card,
    /label = t\("delivery\.collect\.cta", \{ amount: formatCurrency\(cta\.cents\) \}\);/,
  );
});

test("o numero rolante continua so onde e contexto: o valor pendente da linha da doca", () => {
  const central = read("../components/delivery/RoutesDeliveries.tsx");
  const uses = [...central.matchAll(/<RollingNumber value=\{([^}]+\})\s*\/>/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(uses, ["brl(stats.pendingValueCents)}"]);
});
