import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { settlesActiveOrder, stepFromTracked } from "./state/journey.ts";
import { trackedOrderResponseV1 } from "./public-response-schemas.ts";
import { t } from "./strings.ts";
import { to } from "./strings-order.ts";

/**
 * O ESTORNO EM ANDAMENTO, do lado do cliente.
 *
 * `REFUND_PENDING` e o estado imediato de todo pedido pago que a loja recusa
 * ou que expira, e ele chegava numa tela que nao o conhecia: a resposta era
 * rejeitada pelo schema, o acompanhamento contava tres falhas e PARAVA — a
 * tela congelava dizendo "pagamento confirmado" ao lado de um pedido recusado,
 * e quem tinha dinheiro para receber ficava sem nenhuma frase sobre ele.
 *
 * As duas regras que consertam isso sao funcoes puras exportadas pela tela
 * (`stopsTracking` e `paymentNoteFor`) justamente para poderem ser executadas
 * aqui — o contrato de texto do enum e o outro arquivo, e ele nao prova nada
 * sobre a tela continuar viva.
 *
 * Estrategia de ambiente: a mesma do teste comportamental do error boundary —
 * `node --test` puro, sem DOM, e um hook de modulo que transpila `.tsx` com o
 * esbuild que o Vite ja traz.
 */

const requireFromApp = createRequire(import.meta.url);
const esbuild = createRequire(requireFromApp.resolve("vite/package.json"))(
  "esbuild",
);

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith("./") || specifier.startsWith("../")) {
        for (const extension of [".ts", ".tsx"]) {
          try {
            return nextResolve(`${specifier}${extension}`, context);
          } catch {
            // tenta a próxima extensão
          }
        }
      }
      throw error;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith(".css")) return { format: "module", source: "export {};", shortCircuit: true };
    if (url.endsWith(".tsx")) {
      const file = fileURLToPath(url);
      const { code } = esbuild.transformSync(readFileSync(file, "utf8"), {
        loader: "tsx",
        format: "esm",
        jsx: "automatic",
        sourcefile: file,
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { paymentNoteFor, stopsTracking, awaitingPaymentCopy } = await import(
  "./screens/DoneScreen.tsx"
);

test("Pix sem QR acompanha o pedido salvo sem prometer preparo nem código inexistente", () => {
  const copy = awaitingPaymentCopy("PIX", false);
  assert.match(copy.title, /Pix indisponível/);
  assert.match(copy.body, /ainda não foi enviado para preparo/);
  assert.match(copy.body, /cancelar este pedido/);
  assert.doesNotMatch(copy.body, /Pague pelo código/);
  assert.equal(awaitingPaymentCopy("PIX", true).body, t.track.awaitingPaymentBody);
  assert.doesNotMatch(awaitingPaymentCopy("CARD", false).body, /código/);
  assert.doesNotMatch(awaitingPaymentCopy(null, false).body, /código/);
});

test("cartão encerrado deixa de afirmar confirmação bancária em andamento", () => {
  assert.equal(paymentNoteFor(bloco({ onlineMethod: "CARD", paymentStatus: "EXPIRED" })), t.track.payCardExpired);
  assert.equal(paymentNoteFor(bloco({ onlineMethod: "CARD", paymentStatus: "PENDING", failed: true })), t.track.payVoidPendingUnknown);
});

test("cancelamento sem pagamento confirmado continua verificando sem prometer estorno", () => {
  for (const onlineMethod of ["CARD", "PIX", null] as const) {
    const note = paymentNoteFor(bloco({
      onlineMethod, paymentStatus: "PENDING", failed: true, hasCharge: false,
    }));
    assert.equal(stopsTracking("CANCELADO", "PENDING"), false);
    assert.notEqual(note, t.track.payRefundPending);
    assert.doesNotMatch(note ?? "", /estamos devolvendo|há uma devolução pendente|foi (devolvido|estornado)/i);
    assert.match(note ?? "", /se (houve cobrança|você já pagou)/i);
  }
});

test("pagamento tardio mantém acompanhamento até confirmação da devolução", () => {
  const note = (paymentStatus: "PENDING" | "REFUND_PENDING" | "REFUNDED") =>
    paymentNoteFor(bloco({ onlineMethod: "CARD", paymentStatus, failed: true, hasCharge: false }));
  assert.equal(note("PENDING"), t.track.payVoidPendingUnknown);
  assert.equal(stopsTracking("CANCELADO", "PENDING"), false);
  assert.equal(note("REFUND_PENDING"), t.track.payRefundPending);
  assert.match(note("REFUND_PENDING") ?? "", /devolução pendente/);
  assert.doesNotMatch(note("REFUND_PENDING") ?? "", /estamos devolvendo|não é preciso fazer nada|foi estornado/i);
  assert.equal(stopsTracking("CANCELADO", "REFUND_PENDING"), false);
  assert.equal(note("REFUNDED"), t.track.payRefundedCard);
  assert.equal(stopsTracking("CANCELADO", "REFUNDED"), true);
});

/** O bloco de pagamento com tudo neutro; cada teste muda so o que mede. */
function bloco(
  ajustes: Partial<Parameters<typeof paymentNoteFor>[0]> = {},
): Parameters<typeof paymentNoteFor>[0] {
  return {
    onlineMethod: "PIX",
    paymentStatus: "PENDING",
    failed: false,
    hasCharge: true,
    codeExpired: false,
    awaitingOnlinePayment: true,
    ...ajustes,
  };
}

test("o acompanhamento NAO para enquanto o estorno esta em andamento", () => {
  // O caso do defeito: pedido recusado, dinheiro voltando. A tela precisa
  // continuar perguntando ate o servidor dizer REFUNDED.
  assert.equal(stopsTracking("RECUSADO", "REFUND_PENDING"), false);
  assert.equal(stopsTracking("EXPIRADO", "REFUND_PENDING"), false);
  assert.equal(stopsTracking("CANCELADO", "REFUND_PENDING"), false);
  // Estorno de pedido que chegou ao fim bom (a loja devolveu por outro
  // motivo): o degrau terminal nao decide sozinho enquanto ha dinheiro andando.
  assert.equal(stopsTracking("ENTREGUE", "REFUND_PENDING"), false);

  // E o fim honesto do assunto — o unico.
  assert.equal(stopsTracking("RECUSADO", "REFUNDED"), true);
});

test("o resto da regra de parada continua como era", () => {
  // Desfecho ruim com dinheiro capturado e o estorno ainda nao aberto.
  assert.equal(stopsTracking("RECUSADO", "PAID"), false);
  // Cobranca pendente mantem o ciclo: o Pix pode entrar depois do desfecho.
  assert.equal(stopsTracking("RECUSADO", "PENDING"), false);
  assert.equal(stopsTracking("ENTREGUE", "PENDING"), false);
  // Fim de jornada sem nada em transito: para.
  assert.equal(stopsTracking("ENTREGUE", "PAID"), true);
  assert.equal(stopsTracking("ENTREGUE", null), true);
  assert.equal(stopsTracking("EXPIRADO", null), true);
  // Degrau que ainda anda nunca para, com ou sem pagamento.
  assert.equal(stopsTracking("PENDING_REVIEW", null), false);
  assert.equal(stopsTracking("EM_PREPARO", "PAID"), false);
  // Sem degrau nenhum (a tela nasceu do link e ainda nao sabe de nada).
  assert.equal(stopsTracking(null, null), false);
});

test("o estorno em andamento tem frase propria, e nao a de estorno concluido", () => {
  const frase = t.track.payRefundPending;
  assert.equal(typeof frase, "string");
  assert.ok(frase.length > 0);
  // Dizer "foi devolvido" antes de o provedor devolver manda o cliente
  // conferir o extrato e ligar quando nao achar nada.
  assert.notEqual(frase, t.track.payRefunded);

  assert.equal(
    paymentNoteFor(bloco({ paymentStatus: "REFUND_PENDING", failed: true })),
    frase,
  );
  // Sem o QR em maos (reabriu o link): a frase do estorno vence o "pagamento
  // ainda nao confirmado", que aqui seria a resposta errada.
  assert.equal(
    paymentNoteFor(
      bloco({
        paymentStatus: "REFUND_PENDING",
        hasCharge: false,
        failed: true,
      }),
    ),
    frase,
  );
  // Codigo vencido no relogio desta aba nao muda o assunto: o dinheiro entrou
  // e esta voltando.
  assert.equal(
    paymentNoteFor(bloco({ paymentStatus: "REFUND_PENDING", codeExpired: true })),
    frase,
  );
  // No cartao a mesma frase, em vez de "estamos confirmando com o banco".
  assert.equal(
    paymentNoteFor(
      bloco({ onlineMethod: "CARD", paymentStatus: "REFUND_PENDING" }),
    ),
    frase,
  );
  // E para quem reabriu o link sem saber a forma de pagamento.
  assert.equal(
    paymentNoteFor(
      bloco({ onlineMethod: null, paymentStatus: "REFUND_PENDING" }),
    ),
    frase,
  );
});

test("o estorno CONCLUIDO fala o trilho real, e nao sempre o Pix", () => {
  /*
   * O defeito media assim: `payRefunded` diz "pelo mesmo Pix" e era devolvida
   * TAMBEM no ramo do cartao. Quem pagou no cartao lia que o dinheiro tinha
   * voltado por um Pix que ele nunca fez, procurava no extrato, nao achava —
   * e ligava para a loja por um estorno que ja estava certo.
   */
  assert.equal(
    paymentNoteFor(bloco({ onlineMethod: "CARD", paymentStatus: "REFUNDED" })),
    t.track.payRefundedCard,
  );
  assert.notEqual(t.track.payRefundedCard, t.track.payRefunded);
  // O cartao precisa dizer QUANDO, e nao so que voltou: no Pix o dinheiro
  // volta em minutos e no cartao ele volta na fatura.
  assert.match(t.track.payRefundedCard, /fatura/);

  // Quem REABRIU o link nao tem a forma na memoria (ver `payUnknownTitle`):
  // afirmar um trilho ali e chutar em metade dos pedidos.
  assert.equal(
    paymentNoteFor(bloco({ onlineMethod: null, paymentStatus: "REFUNDED" })),
    t.track.payRefundedUnknown,
  );
  assert.doesNotMatch(t.track.payRefundedUnknown, /Pix|cartão/i);
});

test("as outras frases do bloco de pagamento continuam onde estavam", () => {
  assert.equal(
    paymentNoteFor(bloco({ paymentStatus: "PAID" })),
    t.track.payPaid,
  );
  assert.equal(
    paymentNoteFor(bloco({ onlineMethod: "CARD", paymentStatus: "PAID" })),
    t.track.payCardApproved,
  );
  assert.equal(
    paymentNoteFor(bloco({ onlineMethod: "CARD", paymentStatus: "PENDING" })),
    t.track.payCardPending,
  );
  assert.equal(
    paymentNoteFor(bloco({ paymentStatus: "REFUNDED" })),
    t.track.payRefunded,
  );
  assert.equal(
    paymentNoteFor(bloco({ paymentStatus: "PENDING", failed: true })),
    t.track.payVoidPending,
  );
  assert.equal(
    paymentNoteFor(bloco({ hasCharge: false })),
    t.track.payUnavailable,
  );
  assert.equal(
    paymentNoteFor(bloco({ hasCharge: false, awaitingOnlinePayment: false })),
    t.track.payPendingNoCode,
  );
  assert.equal(
    paymentNoteFor(bloco({ paymentStatus: "EXPIRED" })),
    t.track.payExpired,
  );
  assert.equal(paymentNoteFor(bloco({ codeExpired: true })), t.track.payExpired);
  // `null` e o unico caso em que o bloco mostra o codigo em vez de uma frase —
  // e ele exige a cobranca em maos.
  assert.equal(paymentNoteFor(bloco()), null);
});

test("a faixa de pedido ativo sobrevive ao mesmo status", () => {
  /*
   * O caminho que `ActiveOrders` percorre: `api.track` valida com este schema
   * e entrega o corpo a `stepFromTracked`. Era o schema que derrubava a faixa
   * junto com a tela — a faixa pergunta UMA vez por montagem, entao a resposta
   * rejeitada a deixava com a frase neutra ate alguem recarregar o cardapio.
   */
  const corpo = {
    journeyStep: "RECUSADO",
    fulfillment: "PICKUP",
    promisedWindow: null,
    totalCents: 3200,
    placedAt: "2026-08-28T18:00:00.000Z",
    serverNow: "2026-08-28T18:05:00.000Z",
    rejectReason: "Cozinha fechada",
    paymentStatus: "REFUND_PENDING",
  };
  const validado = trackedOrderResponseV1.parse(corpo);
  const degrau = stepFromTracked(validado);
  assert.equal(degrau, "RECUSADO");
  assert.equal(settlesActiveOrder(degrau!), true);
});

test("cartão recusado (R4) não diz que o prazo terminou, em nenhuma forma de abrir o link", () => {
  // Quem acabou de pagar (CARD) e quem reabriu o link sem saber a forma (null)
  // leem a mesma frase curta; o "prazo terminou" do EXPIRED era falso aqui.
  for (const onlineMethod of ["CARD", "PIX", null] as const) {
    const note = paymentNoteFor(bloco({ onlineMethod, paymentStatus: "CARD_REFUSED", failed: true, hasCharge: false }));
    assert.equal(note, "Cartão recusado. Nada foi cobrado.");
    assert.doesNotMatch(note ?? "", /prazo/);
  }
  // O acompanhamento para no desfecho: nada a cobrar nem a devolver.
  assert.equal(stopsTracking("RECUSADO", "CARD_REFUSED"), true);
});

/*
 * O BLOCO DE PAGAMENTO NUM DESFECHO RUIM (09/10/2026): toda combinacao de
 * desfecho x estado do pagamento x trilho. "Pagamento confirmado. A loja ja foi
 * avisada." aparecia num pedido RECUSADO/EXPIRADO ainda `PAID` — a loja nao
 * aceitou, e a devolucao e aberta pelo servidor na mesma transacao da recusa e
 * da expiracao. E nenhum desfecho pode devolver `null`, que e o que abre o
 * copia-e-cola: codigo pagavel num pedido morto convida a pagar por nada.
 */
const RAILS = ["PIX", "CARD", null] as const;
const VIVO = new Set([
  t.track.payPaid,
  t.track.payCardApproved,
  t.track.payCardPending,
  t.track.payCardExpired,
  t.track.payUnavailable,
  t.track.payPendingNoCode,
  t.track.payExpired,
]);

test("desfecho ruim: o bloco de pagamento diz a verdade em todo estado e nunca abre o codigo", () => {
  for (const ending of ["RECUSADO", "EXPIRADO", "CANCELADO"] as const) {
    for (const onlineMethod of RAILS) {
      for (const paymentStatus of [null, "PENDING", "PAID", "EXPIRED", "REFUND_PENDING", "REFUNDED", "CARD_REFUSED"] as const) {
        for (const hasCharge of [true, false]) {
          for (const codeExpired of [false, true]) {
            const label = `${ending} ${onlineMethod} ${paymentStatus} charge=${hasCharge} expired=${codeExpired}`;
            const note = paymentNoteFor(bloco({
              onlineMethod, paymentStatus, failed: true,
              hasCharge, codeExpired, awaitingOnlinePayment: false,
            }), ending === "CANCELADO");
            assert.notEqual(note, null, `${label}: null abriria o copia-e-cola`);
            // Nenhuma frase de pedido vivo: confirmado, confirmando, "combine
            // o pagamento", "cancele antes", "pague pelo codigo".
            assert.ok(!VIVO.has(note!), `${label}: "${note}"`);
            if (paymentStatus === "PAID") {
              assert.equal(
                note,
                ending === "CANCELADO" ? to.tracking.paidCancelledNote : t.track.payRefundPending,
                label,
              );
            }
            if (paymentStatus === "EXPIRED" || paymentStatus === null) {
              assert.equal(note, to.tracking.unpaidVoidNote, label);
            }
          }
        }
      }
    }
  }
});

test("as frases novas do desfecho cabem no bloco e nao afirmam o que o servidor nao faz", () => {
  // O cancelado pago nao promete devolucao automatica: manda falar com a loja.
  assert.match(to.tracking.paidCancelledNote, /Fale com o restaurante/);
  assert.doesNotMatch(to.tracking.paidCancelledNote, /será devolvid|volta pela/);
  // Nada capturado: nem "nada foi cobrado" de novo (o titulo ja diz), nem
  // convite a pagar.
  assert.doesNotMatch(to.tracking.unpaidVoidNote, /nada foi cobrado|pague|código/i);
  // Curtas como as outras frases do bloco (a de estorno pendente tem 62).
  for (const frase of [to.tracking.paidCancelledNote, to.tracking.unpaidVoidNote]) {
    assert.ok(frase.length <= t.track.payRefundPending.length, frase);
  }
});
