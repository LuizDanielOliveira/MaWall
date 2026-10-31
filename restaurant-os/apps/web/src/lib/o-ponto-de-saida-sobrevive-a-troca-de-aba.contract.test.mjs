import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * O PONTO DE SAIDA SOBREVIVE A TROCA DE ABA (31/10/2026).
 *
 * Configuracoes > Entregas > Ponto de saida tem duas abas (Endereco, Ponto no
 * mapa) e UM cartao que muda de etapa com elas. O `KitTabsFrame` punha o
 * conteudo num `div` com a `key` da aba: localizar o endereco abria a aba do
 * mapa, o React desmontava o cartao e montava outro do zero, e o ponto achado
 * sumia. Conta nova via o centro padrao de Sao Paulo sem pino; conta antiga
 * voltava ao ponto salvo e "nao conseguia mudar". Reproduzido no painel local
 * com o Mapbox real antes da correcao.
 */
const kit = readFileSync(
  new URL("../components/settings/kit/kit-fields.tsx", import.meta.url),
  "utf8",
);
const general = readFileSync(
  new URL("../components/settings/general/GeneralPanels.tsx", import.meta.url),
  "utf8",
);

test("o painel ativo do KitTabsFrame persistente tem identidade fixa entre as abas", () => {
  assert.match(kit, /persistent\s*=\s*false/);
  assert.match(kit, /key=\{persistent \? "kit-persistent-tabpanel" : tab\}/);
});

test("o ponto de saida usa o quadro persistente", () => {
  assert.match(
    general,
    /<KitTabsFrame tabs=\{split \? SAIDA_TABS : \["endereco"\]\} persistent>/,
  );
});
