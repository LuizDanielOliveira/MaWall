import assert from "node:assert/strict";
import {
  readFileSync as bytesDoArquivo,
  mkdtempSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

/**
 * OS DOIS RELOGIOS DO PEDIDO DE CANAL — prova de COMPORTAMENTO.
 *
 * O criterio de homologacao do iFood (guides/modules/order/homologation,
 * "Confirmacao de pedidos") exige confirmar DELIVERY e TAKEOUT em ate 8
 * minutos "independente do orderTiming (imediato ou agendado)".
 *
 * O defeito que este arquivo prende: `channelAcceptanceDeadlineMs` contava o
 * prazo do AGENDADO a partir de `preparationStartAt`. Um pedido que chegava
 * agora para amanha as 20h nascia com prazo para amanha — sem cronometro, sem
 * chip de "vencendo", fora de qualquer leitura de vencido. O avaliador cria um
 * agendado, espera 8 minutos, e ninguem na loja e avisado.
 *
 * A correcao NAO troca um relogio pelo outro. Sao dois, e os dois continuam
 * certos no que medem:
 *   - ACEITE (`channelAcceptanceDeadlineMs`) conta da CHEGADA, sempre;
 *   - COMECAR O PREPARO (`getOrderScheduledStart`/`isOrderScheduledAhead`/
 *     `getOrderElapsedMinutes`) conta de `preparationStartAt`, e e ele que
 *     impede a cozinha de abrir horas antes.
 * Metade dos testes daqui existe justamente para provar que o SEGUNDO relogio
 * nao se mexeu.
 */

const FONTE = new URL("../components/orders/orders.utils.ts", import.meta.url);

/**
 * Carrega `orders.utils.ts` DE VERDADE dentro do Node, sem o grafo de
 * apresentacao.
 *
 * O modulo importa `../../ui/formatters`, que puxa o i18n inteiro e o
 * money-core: nada disso e resolvivel pelo `node --test` (imports sem
 * extensao) e nada disso participa dos relogios. Este carregador remove as
 * linhas de import e injeta stubs que EXPLODEM se alguem chamar uma delas —
 * assim o teste continua medindo o codigo publicado, e nao uma copia dele.
 * O que roda aqui e o arquivo de producao, byte a byte, menos os imports.
 */
async function carregarRelogios() {
  const original = bytesDoArquivo(FONTE, "utf8").replace(/\r\n/g, "\n");
  const stubs = [];
  const semImports = original.replace(
    /^import\s+(type\s+)?([\s\S]*?)\s*from\s+"[^"]+";/gm,
    (_tudo, ehTipo, clausula) => {
      if (ehTipo) return "";
      for (const nome of clausula
        .replace(/[{}]/g, " ")
        .split(",")
        .map((parte) => parte.trim().split(/\s+as\s+/).pop().trim())
        .filter(Boolean)) {
        stubs.push(
          `const ${nome} = () => { throw new Error("apresentacao fora do relogio: ${nome}"); };`,
        );
      }
      return "";
    },
  );
  assert.ok(
    !/^import\s/m.test(semImports),
    "sobrou import no modulo de relogios: o carregador precisa ser revisto",
  );
  const destino = join(
    mkdtempSync(join(tmpdir(), "orders-sla-clock-")),
    "orders.utils.ts",
  );
  writeFileSync(destino, `${stubs.join("\n")}\n${semImports}`, "utf8");
  return import(pathToFileURL(destino).href);
}

const {
  CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS,
  channelAcceptanceDeadlineMs,
  channelReceivedAt,
  describeChannelAcceptanceSla,
  getOrderElapsedMinutes,
  isOrderCritical,
  isOrderLate,
  isOrderScheduledAhead,
} = await carregarRelogios();

const CHEGADA = "2026-08-29T15:00:00.000Z";
const CHEGOU_MS = Date.parse(CHEGADA);
const SLA_MS = CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS * 1_000;
/** Amanha as 20h: a hora de COMECAR o preparo de um agendado. */
const PREPARO_AMANHA = "2026-08-30T23:00:00.000Z";

/** Pedido de canal como o card e a chamada o entregam ao helper. */
const agendado = (extra = {}) => ({
  createdAt: CHEGADA,
  orderTiming: "SCHEDULED",
  preparationStartAt: PREPARO_AMANHA,
  ...extra,
});

test("o prazo de aceite do AGENDADO conta da chegada, como o do imediato", () => {
  // Antes: `preparationStartAt + 8 min` — prazo para amanha, cronometro morto.
  assert.equal(channelAcceptanceDeadlineMs(agendado()), CHEGOU_MS + SLA_MS);
  // E e exatamente o mesmo numero do pedido imediato que chegou junto.
  assert.equal(
    channelAcceptanceDeadlineMs({ createdAt: CHEGADA }),
    channelAcceptanceDeadlineMs(agendado()),
  );
});

test("agendado sem aceite em 8 minutos VENCE, e avisa 2 minutos antes", () => {
  const prazo = channelAcceptanceDeadlineMs(agendado());

  // 6 min de chegada: faltam 2 — a janela de aviso do card e da chamada.
  assert.equal(
    describeChannelAcceptanceSla(prazo, CHEGOU_MS + 6 * 60_000).state,
    "warning",
  );
  // 8 min e um segundo: vencido. Daqui o iFood cancela sozinho.
  const vencido = describeChannelAcceptanceSla(prazo, CHEGOU_MS + SLA_MS + 1_000);
  assert.equal(vencido.state, "overdue");
  assert.equal(vencido.clock, "00:01");
  // E o cronometro e mm:ss, nao "20h 05min" contra a hora do preparo.
  assert.match(
    describeChannelAcceptanceSla(prazo, CHEGOU_MS).clock,
    /^0[0-9]:[0-5][0-9]$/,
  );
});

test("o relogio do PARCEIRO continua vencendo o local — tambem no agendado", () => {
  // A-06: o iFood conta os 8 min de quando o cliente fechou o pedido; o nosso
  // `createdAt` nasce ate 30 s depois, no polling.
  const prazo = channelAcceptanceDeadlineMs(
    agendado({
      createdAt: "2026-08-29T15:00:30.000Z",
      partnerCreatedAt: CHEGADA,
    }),
  );
  assert.equal(prazo, CHEGOU_MS + SLA_MS);
  assert.equal(
    channelReceivedAt({
      createdAt: "2026-08-29T15:00:30.000Z",
      partnerCreatedAt: CHEGADA,
    }),
    CHEGADA,
  );
});

test("data ilegivel devolve null: sem prazo inventado", () => {
  assert.equal(channelAcceptanceDeadlineMs({ createdAt: "nao e data" }), null);
  // Relogio do parceiro quebrado cai no local, nao apaga o prazo.
  assert.equal(
    channelAcceptanceDeadlineMs({
      createdAt: CHEGADA,
      partnerCreatedAt: "quebrado",
    }),
    CHEGOU_MS + SLA_MS,
  );
});

test("o SLA do backend (summary.overdueAfterSeconds) manda no prazo", () => {
  assert.equal(CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS, 8 * 60);
  assert.equal(
    channelAcceptanceDeadlineMs(agendado(), 5 * 60),
    CHEGOU_MS + 5 * 60_000,
  );
});

/* ====================================================================
 * O SEGUNDO RELOGIO — o que impede a cozinha de abrir cedo — NAO MUDOU.
 * ================================================================== */

test("o relogio da PRODUCAO segue no preparationStartAt: agendado nao e atraso", () => {
  const pedido = {
    status: "SENT",
    createdAt: CHEGADA,
    sentAt: CHEGADA,
    channelLink: {
      orderTiming: "SCHEDULED",
      preparationStartAt: PREPARO_AMANHA,
      scheduledTo: PREPARO_AMANHA,
    },
  };
  // Meia hora depois do aceite, com a janela ainda para amanha:
  const agora = CHEGOU_MS + 30 * 60_000;
  assert.equal(isOrderScheduledAhead(pedido, agora), true);
  assert.equal(getOrderElapsedMinutes(pedido, agora), 0);
  assert.equal(isOrderLate(pedido, agora), false);
  assert.equal(isOrderCritical(pedido, agora), false);

  // ...e no MESMO instante o relogio do aceite ja venceu. Sao dois relogios,
  // e e por isso que a correcao nao podia ser trocar um pelo outro.
  assert.equal(
    describeChannelAcceptanceSla(channelAcceptanceDeadlineMs(agendado()), agora)
      .state,
    "overdue",
  );
});

test("agendado que ja passou da hora do preparo nao acende DOIS avisos de atraso", () => {
  // Enquanto o pedido esta DRAFT (na fila de aceite) quem fala e o SLA; o
  // atraso de PRODUCAO nao existe para DRAFT, entao os relogios nunca somam.
  const preparoPassado = new Date(CHEGOU_MS - 60 * 60_000).toISOString();
  const naFila = {
    status: "DRAFT",
    createdAt: CHEGADA,
    sentAt: CHEGADA,
    channelLink: {
      orderTiming: "SCHEDULED",
      preparationStartAt: preparoPassado,
      scheduledTo: preparoPassado,
    },
  };
  const agora = CHEGOU_MS + 30 * 60_000;

  assert.equal(isOrderScheduledAhead(naFila, agora), false);
  assert.equal(isOrderLate(naFila, agora), false, "DRAFT nunca conta atraso");
  assert.equal(isOrderCritical(naFila, agora), false);
  assert.equal(
    describeChannelAcceptanceSla(
      channelAcceptanceDeadlineMs({
        createdAt: CHEGADA,
        orderTiming: "SCHEDULED",
        preparationStartAt: preparoPassado,
      }),
      agora,
    ).state,
    "overdue",
  );
});

test("o card da lista da UM chip so: o de aceite ganha a vaga do de atraso", () => {
  const card = bytesDoArquivo(
    new URL("../components/orders/OrderCard.tsx", import.meta.url),
    "utf8",
  ).replace(/\r\n/g, "\n");
  // Um unico rodape, um unico ternario: SLA -> decisao de dinheiro com prazo
  // (disputa, cancelamento do cliente; Onda 2) -> critico -> atrasado -> nada.
  assert.match(
    card,
    /\{acceptanceSla \? \([\s\S]*?\) : moneyDecision \? \([\s\S]*?\) : showCritical \? \([\s\S]*?\) : showLate \? \([\s\S]*?\) : null\}/,
    "o rodape do card precisa continuar excludente entre aceite e atraso",
  );
  // O critico e o atrasado da palavra sao os do pedido, menos quando a
  // situacao diz o que falta ("Sem corrida", "Falta despachar", "pronto ha")
  // ou ja saiu: ai ela fala. Desde a Onda 3 quem decide e a regra unica da
  // linha (`rowSaysLate`, sobre `delaySpeechOf`), a mesma da cor da linha.
  assert.match(card, /const showLate = rowSaysLate\(nextInput\);/);
  assert.match(card, /const showCritical = critical && showLate;/);
  // E o cronometro de aceite so existe enquanto o pedido esta em DRAFT.
  // Desde 13/11/2026 a pergunta e "e de marketplace?" (iFood ou 99Food); que
  // o iFood continua dentro dela esta AVALIADO em `channel-origin.test.mjs`.
  assert.match(
    card,
    /isMarketplaceOrigin\(order\.origin\) && order\.status === "DRAFT"/,
  );
});
