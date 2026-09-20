import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * A IDADE DA ULTIMA POSICAO TROCA DE UNIDADE ANTES DE FICAR ILEGIVEL.
 *
 * FOTO DO DONO, 19/09/2026: as fichas do dock diziam "ultima posicao ha 244
 * min" e "ha 387 min". As duas frases eram VERDADE — e nenhuma das duas
 * informava. Passados uns sessenta minutos o numero vira conta de cabeca, e
 * quem precisa decidir se manda mensagem para alguem nao divide 387 por 60 no
 * meio do turno.
 *
 * O que este arquivo guarda nao e a formatacao: e que o degrau exista, que
 * ele caia para o lado conservador, e que ele nao apareca cedo demais (uma
 * ficha de 45 minutos dizendo "ha 0 h" seria o defeito oposto, e pior).
 */

/*
 * A funcao mora em arquivo proprio (`courier-position-text.ts`) e por isso e
 * importada direta: sem JSX, sem React e sem import de extensao implicita, o
 * type-stripping do Node da conta. O arquivo nasceu separado por exigencia do
 * `react-refresh/only-export-components` — exportar uma funcao de um arquivo
 * que exporta componentes mata o Fast Refresh dele inteiro.
 */
import { lastPositionText } from "../components/delivery/courier-position-text.ts";

/** Dublê de tradutor: devolve a chave e a contagem, sem catálogo no caminho. */
const t = (chave, valores) => `${chave}:${valores.count}`;

test("abaixo de uma hora continua em minutos — o degrau nao chega cedo", () => {
  assert.equal(lastPositionText(0, t), "delivery.routes.courierLastPosition:0");
  assert.equal(lastPositionText(1, t), "delivery.routes.courierLastPosition:1");
  assert.equal(
    lastPositionText(59, t),
    "delivery.routes.courierLastPosition:59",
  );
});

test("a partir de uma hora a unidade vira hora", () => {
  assert.equal(
    lastPositionText(60, t),
    "delivery.routes.courierLastPositionHours:1",
  );
  // As duas fichas da foto do dono, agora legiveis.
  assert.equal(
    lastPositionText(244, t),
    "delivery.routes.courierLastPositionHours:4",
  );
  assert.equal(
    lastPositionText(387, t),
    "delivery.routes.courierLastPositionHours:6",
  );
});

test("a partir de um dia a unidade vira dia: 51 h tem o defeito de 387 min", () => {
  assert.equal(
    lastPositionText(60 * 24, t),
    "delivery.routes.courierLastPositionDays:1",
  );
  assert.equal(
    lastPositionText(60 * 51, t),
    "delivery.routes.courierLastPositionDays:2",
  );
});

/*
 * NADA ARREDONDA PARA CIMA. Uma informacao que envelhece deve ser lida pelo
 * lado conservador: dizer "ha 1 h" com 1h59 no relogio erra menos que dizer
 * "ha 2 h" com 1h01 — o segundo faz o operador desistir de alguem que acabou
 * de dar sinal.
 */
test("o degrau trunca, nunca arredonda para cima", () => {
  assert.equal(
    lastPositionText(119, t),
    "delivery.routes.courierLastPositionHours:1",
  );
  assert.equal(
    lastPositionText(60 * 47, t),
    "delivery.routes.courierLastPositionDays:1",
  );
});

test("as tres chaves existem nos DOIS catalogos, com plural", async () => {
  for (const idioma of ["pt-BR", "en-US"]) {
    const catalogo = await readFile(
      new URL(`../i18n/locales/${idioma}.ts`, import.meta.url),
      "utf8",
    );
    for (const chave of [
      "courierLastPosition",
      "courierLastPositionHours",
      "courierLastPositionDays",
    ]) {
      for (const forma of ["_one", "_other"]) {
        assert.ok(
          catalogo.includes(`${chave}${forma}:`),
          `${idioma} sem ${chave}${forma}`,
        );
      }
    }
  }
});
