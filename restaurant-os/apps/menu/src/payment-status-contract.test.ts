import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { trackedOrderResponseV1 } from "./public-response-schemas.ts";

/**
 * O CONTRATO DO `paymentStatus` — servidor de um lado, vitrine do outro.
 *
 * O defeito que este arquivo existe para impedir: o servidor passou a emitir
 * `REFUND_PENDING` (todo pedido pago que a loja recusa nasce assim) e o enum
 * desta vitrine continuou com quatro palavras. O schema derruba a resposta
 * INTEIRA quando o valor nao esta na lista — entao nao foi o pagamento que
 * ficou sem frase: foi o acompanhamento que morreu, contou tres falhas e parou
 * de perguntar, justamente no pedido cujo dinheiro estava voltando.
 *
 * Nenhuma das duas pontas tem como notar isso sozinha: os dois lados
 * compilam, os dois lados tem teste verde, e o encontro so acontece em
 * producao. Por isso este teste LE o arquivo do servidor em vez de repetir a
 * lista aqui — uma copia da lista seria mais uma ponta para desatualizar.
 *
 * Ele mede a igualdade nos DOIS sentidos:
 *   - tudo que o servidor sabe emitir, a vitrine aceita (o defeito acima);
 *   - tudo que a vitrine aceita, o servidor sabe emitir (uma palavra que
 *     ninguem manda mais e uma tela pintando um estado que nao existe).
 */

const RASTREIO_DO_SERVIDOR =
  "../../../services/api/src/public-store/public-order-tracking.ts";

/**
 * O codigo do servidor SEM os comentarios — mesma regra do contrato de fontes
 * do cartao. A prosa que explica o `SETTLED` do ledger cita palavras que nao
 * sao estados publicos, e uma varredura crua reprovaria o arquivo por dizer a
 * verdade sobre si mesmo.
 */
function fonteDe(caminho: string): string {
  return readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split("\n")
    .filter((linha) => !/^\s*(?:\/\/|\*)/.test(linha))
    .join("\n");
}

/** As palavras entre aspas de um trecho — os literais do union e dos returns. */
function literais(trecho: string): Set<string> {
  return new Set(
    [...trecho.matchAll(/['"]([A-Z][A-Z_]*)['"]/g)].map((achado) => achado[1]),
  );
}

/** O union publicado pelo servidor: `export type PublicPaymentStatus = ...`. */
function unionDoServidor(): Set<string> {
  const fonte = fonteDe(RASTREIO_DO_SERVIDOR);
  const declaracao = /export type PublicPaymentStatus\s*=([^;]+);/.exec(fonte);
  assert.ok(
    declaracao,
    "PublicPaymentStatus nao foi encontrado no rastreio do servidor: o " +
      "contrato mudou de lugar e este teste precisa reencontrar o arquivo",
  );
  return literais(declaracao[1]);
}

/** O enum que a vitrine aceita, lido da chamada real do schema. */
function enumDaVitrine(): Set<string> {
  const fonte = fonteDe("./public-response-schemas.ts");
  const chamada =
    /enumValue\(\s*tracked\.paymentStatus,\s*\[([^\]]*)\]/.exec(fonte);
  assert.ok(
    chamada,
    "a validacao de trackedOrder.paymentStatus nao foi encontrada no schema",
  );
  return literais(chamada[1]);
}

/** Um corpo de acompanhamento completo e valido, menos o estado do dinheiro. */
function corpoRastreado(paymentStatus: string | null): Record<string, unknown> {
  return {
    journeyStep: "RECUSADO",
    fulfillment: "DELIVERY",
    promisedWindow: null,
    totalCents: 4500,
    placedAt: "2026-08-28T18:00:00.000Z",
    serverNow: "2026-08-28T18:05:00.000Z",
    rejectReason: "Faltou ingrediente do prato principal",
    paymentStatus,
  };
}

test("CONTRATO: a vitrine aceita todo estado de pagamento que o servidor emite", () => {
  const doServidor = unionDoServidor();
  // A leitura precisa ter dado certo ANTES de virar prova: um regex que nao
  // casa devolveria conjunto vazio, e "todo elemento de {} passa" e o tipo de
  // teste que fica verde para sempre sem medir nada.
  assert.ok(
    doServidor.size >= 4 && doServidor.has("PAID") && doServidor.has("PENDING"),
    `union do servidor lido errado: ${[...doServidor].join(", ")}`,
  );
  assert.ok(
    doServidor.has("REFUND_PENDING"),
    "o servidor deixou de emitir REFUND_PENDING: se foi de proposito, esta " +
      "vitrine tem uma frase de estorno sem estado que a alcance",
  );

  // E a aceitacao e MEDIDA no schema de verdade, nao conferida contra outra
  // lista literal: e o `parse` que roda em producao.
  for (const status of doServidor) {
    assert.doesNotThrow(
      () => trackedOrderResponseV1.parse(corpoRastreado(status)),
      `a vitrine rejeita ${status}, que o servidor sabe emitir`,
    );
  }
});

test("CONTRATO: a vitrine nao aceita estado que o servidor nao emite", () => {
  const doServidor = unionDoServidor();
  const daVitrine = enumDaVitrine();
  assert.deepEqual([...daVitrine].sort(), [...doServidor].sort());

  // O contrapeso do teste acima: sem isto, um `enumValue` que aceitasse
  // qualquer coisa passaria nos dois.
  assert.throws(
    () => trackedOrderResponseV1.parse(corpoRastreado("REEMBOLSANDO")),
    /trackedOrder\.paymentStatus:enum/,
  );
});

test("CONTRATO: os estados devolvidos por publicPaymentStatus cabem no union", () => {
  const fonte = fonteDe(RASTREIO_DO_SERVIDOR);
  const inicio = fonte.indexOf("export function publicPaymentStatus(");
  assert.notEqual(inicio, -1, "publicPaymentStatus mudou de nome ou de lugar");
  // O corpo vai ate a primeira chave que fecha na coluna zero — a funcao e a
  // ultima do arquivo, e o `}` sozinho e o fim dela.
  const fim = fonte.indexOf("\n}", inicio);
  assert.notEqual(fim, -1, "corpo de publicPaymentStatus nao delimitado");
  const devolvidos = literais(fonte.slice(inicio, fim));
  assert.ok(devolvidos.size >= 4, "corpo lido errado: nenhum estado achado");

  const doServidor = unionDoServidor();
  for (const status of devolvidos) {
    assert.ok(
      doServidor.has(status),
      `publicPaymentStatus devolve ${status}, que nao esta no proprio union`,
    );
  }
});
