import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/**
 * CONTRATO DA HONESTIDADE OPERACIONAL DO CANAL.
 *
 * Cada teste aqui prende uma afirmacao que a tela fazia e que NAO era
 * verdade. Todas custaram a mesma coisa: alguem agiu (ou deixou de agir) com
 * base num texto que o sistema nao podia sustentar.
 *
 *  1. AGENDADO virava "Atrasado". O aceite grava `sentAt = agora` mesmo com a
 *     cozinha adiada, e o chip AGENDADO so existia enquanto o pedido estava na
 *     fila de aceite (que so devolve DRAFT). Um pedido de amanha as 20h,
 *     aceito as 10h, aparecia as 10h25 como atraso de 10 horas.
 *  2. A chamada em tela cheia mostrava o mesmo cronometro mm:ss para um
 *     agendado e para um imediato.
 *  3. "Nenhuma pausa ativa." era impresso quando a leitura das pausas FALHOU —
 *     o dono concluia que a loja estava vendendo com ela parada.
 *  4. "Nada pendente com o cliente" era impresso quando o espelho de
 *     avaliacoes nunca recebeu uma linha.
 *  5. Botoes de recusa e de disputa apareciam para quem levaria 403, com o
 *     SLA de 8 minutos correndo.
 *  6. A URL de webhook que o lojista precisa cadastrar no Portal nao existia
 *     em tela nenhuma.
 *  7. O passe do KDS nao tinha como disparar o readyToPickup (obrigatorio em
 *     retirada) — e o papel 'Cozinha' nem tinha permissao para o botao do
 *     painel.
 *
 * Assercoes propositalmente TOLERANTES a fim de linha: a arvore de trabalho
 * no Windows e CRLF e no CI e LF; um `\n` cravado no regex transformaria este
 * contrato num teste de plataforma.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const ordersUtils = read("../components/orders/orders.utils.ts");
const ordersList = read("../components/orders/OrdersList.tsx");
const orderPanel = read("../components/orders/OrderDetailPanel.tsx");
const storefrontAlert = read("../features/commerce/StorefrontAlert.tsx");
const integrationCenter = read(
  "../components/integrations/IntegrationManagementCenter.tsx",
);
const reviewsPanel = read("../components/integrations/ChannelReviewsPanel.tsx");
const reportsCenter = read("../components/reports/ReportsCenter.tsx");
const kdsPass = read("../kds/KdsPassView.tsx");
const kdsApi = read("../kds/kds-api.ts");
// Manifesto canonico de acesso: desde 29/08/2026 e dele que a autoridade do
// KDS sai, entao ele entra neste contrato junto com o adaptador.
const sectionAccess = read("./section-access.js");
const kdsModel = read("../kds/kds-model.ts");
const apiSource = read("./api.ts");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

/** Compara ignorando fim de linha e indentacao no fim das linhas. */
const has = (source, needle) =>
  source.replace(/\r\n/g, "\n").includes(needle.replace(/\r\n/g, "\n"));

test("um pedido AGENDADO nunca conta como atrasado", () => {
  // A hora marcada entra na regra de atraso...
  assert.ok(has(ordersUtils, "export function isOrderScheduledAhead("));
  assert.ok(has(ordersUtils, "!isOrderScheduledAhead(order, now) &&"));
  // ...e o relogio da producao parte do MAIS TARDE entre sentAt e a hora
  // marcada, nunca do sentAt sozinho.
  assert.ok(has(ordersUtils, "const scheduled = getOrderScheduledStart(order);"));
  assert.ok(has(ordersUtils, "Math.max("));
  assert.ok(
    !/const reference = order\.sentAt \?\? order\.createdAt;/.test(ordersUtils),
    "o elapsed nao pode voltar a medir so pelo sentAt",
  );
  // `preparationStartAt` manda; `scheduledTo` so entra quando o parceiro
  // omitiu o primeiro — e SCHEDULED e exigido para o fallback.
  assert.ok(has(ordersUtils, 'if ((link.orderTiming ?? "").toUpperCase() !== "SCHEDULED") return null;'));
});

test("o chip AGENDADO sobrevive ao aceite (a fila so devolve DRAFT)", () => {
  assert.ok(has(ordersList, "function resolveScheduledChip("));
  assert.ok(has(ordersList, "const link = order.channelLink;"));
  // O vinculo do PROPRIO pedido vem antes da fila de aceite.
  const chip = ordersList.slice(ordersList.indexOf("function resolveScheduledChip("));
  assert.ok(
    chip.indexOf("order.channelLink") < chip.indexOf("scheduledByOrderId?.has"),
    "o agendamento do pedido tem prioridade sobre a fila de aceite",
  );
  // E o tipo carrega o agendamento ate a lista.
  assert.ok(has(apiSource, "export type OrderChannelSchedule = {"));
  assert.ok(has(apiSource, "channelLink?: OrderChannelSchedule | null;"));
});

test("a chamada em tela cheia marca o AGENDADO, em vez de so contar minutos", () => {
  assert.ok(has(storefrontAlert, "scheduledTo: string | null;"));
  // O campo e LIDO do pedido de canal — antes era descartado no normalizador.
  assert.ok(has(storefrontAlert, '(order.orderTiming ?? "").toUpperCase() === "SCHEDULED"'));
  assert.ok(has(storefrontAlert, "function scheduleLabel("));
  assert.ok(has(storefrontAlert, 'className="sfr__scheduled"'));

  /*
   * A FAIXA E O RELOGIO DAS DUAS ORIGENS — re-expressao de 29/08/2026.
   *
   * A prova original travava a copy exata do cronometro
   * (`schedule ? "na fila há " : "esperando há "`). Ela cobria a intencao
   * certa — agendado nao promete urgencia — mas prendia uma implementacao que
   * era, ela mesma, defeituosa: os DOIS ramos contavam de `createdAt`, e num
   * pedido marcado isso mede o tempo desde a compra do cliente. Um agendado
   * feito ontem para hoje as 20h subia como "1440:00".
   *
   * A afirmacao aqui e mais forte que a antiga e nao mais fraca: alem de
   * exigir a distincao, ela prende ONDE cada relogio pode aparecer.
   */

  // 1. O LINK PUBLICO TAMBEM AGENDA. A linha que zerava o campo ("Link publico
  //    nao agenda") era verdadeira quando foi escrita e envelheceu mentindo: o
  //    bilhete promovido tocava sem faixa nenhuma.
  assert.ok(
    has(storefrontAlert, "scheduledTo: ticket.scheduledFor ?? null,"),
    "o agendamento do link precisa chegar na chamada",
  );
  assert.ok(
    !has(storefrontAlert, "// Link publico nao agenda"),
    "a afirmacao de que o link nao agenda nao pode voltar",
  );

  // 2. O CRONOMETRO DO AGENDADO MEDE A JANELA, nao a criacao.
  assert.ok(has(storefrontAlert, "function scheduleCountdown("));
  assert.ok(
    has(storefrontAlert, "scheduleCountdown(current.scheduledTo, now)"),
    "o relogio do agendado precisa nascer da hora combinada",
  );
  assert.ok(has(storefrontAlert, 't("orders.storefrontAlert.scheduleAhead"'));
  assert.ok(has(storefrontAlert, 't("orders.storefrontAlert.scheduleLate"'));

  // 3. E `elapsedLabel(createdAt)` SOBROU SO no ramo imediato: uma unica
  //    ocorrencia, depois da abertura do ternario do agendado.
  const clockGate = storefrontAlert.indexOf("{scheduleClock ? (");
  const elapsed = storefrontAlert.indexOf("elapsedLabel(current.createdAt, now)");
  assert.ok(clockGate > -1, "falta o ramo do relogio agendado");
  assert.ok(clockGate < elapsed, "o relogio de criacao precisa ficar no ramo imediato");
  assert.equal(
    storefrontAlert.split("elapsedLabel(current.createdAt, now)").length - 1,
    1,
    "o relogio contado da criacao so pode existir uma vez, no pedido imediato",
  );
});

test("recusar e responder disputa pedem a permissao que o backend cobra", () => {
  // O backend exige `order.item.cancel` em reject, cancellation-reasons e
  // disputes/:id/respond. `canReview` (order.send_to_kitchen) nao basta.
  assert.ok(has(orderPanel, "canCancel: boolean;"));
  assert.ok(
    has(
      orderPanel,
      "Boolean(token && orderId) && usesPartnerReasons && showReject && canCancel,",
    ),
    "a lista de motivos nao pode ser pedida por quem levaria 403",
  );
  // A recusa existe para todo marketplace: a 99Food tambem tem lista de
  // motivos (fixa no adapter, porque ela nao expoe uma por API). Na 99Food,
  // "Outro motivo" (1080) so segue com texto.
  assert.ok(has(orderPanel, "{canCancel && ("));
  assert.ok(!has(orderPanel, "partnerRejectUnsupported"));
  assert.ok(
    has(
      orderPanel,
      'order?.origin === "NINETYNINE_FOOD" && rejectCode === "1080";',
    ),
  );
  assert.ok(has(orderPanel, "{!canCancel ? ("));
  assert.ok(has(orderPanel, 't("orders.channelDispute.locked")'));
});

test("o sinal de PRONTO tem permissao propria, e o passe do KDS o dispara", () => {
  // Painel: `canSignalReady`, nunca mais `canReview`.
  assert.ok(has(orderPanel, "canSignalReady: boolean;"));
  assert.ok(has(orderPanel, "canSignalReady &&"));
  // KDS: permissao do manifesto e botao no passe.
  //
  // Ate 29/08/2026 esta linha grepava o espelho a mao no `kds-api.ts`
  // (`canSignalReady: granted.includes("order.notify_ready"),`). Esse espelho
  // deixou de existir: a autoridade do KDS passou a ser DERIVADA de
  // `section-access.js`, que ja declarava a mesma permissao nas acoes
  // `kitchen-notify`/`bar-notify` das secoes `kitchen` e `bar`.
  //
  // A afirmacao aqui nao afrouxou — ficou mais forte. Antes ela provava que
  // UMA linha de UM arquivo estava escrita de um jeito; agora prova que a
  // permissao vive na fonte canonica, a mesma que o dashboard usa, e que o
  // adaptador do KDS le de la. `productionQueueAuthority` tem prova de
  // COMPORTAMENTO em `section-access.test.mjs` (inclusive a das duas filas
  // exigindo `order.notify_ready`), que e o que este grep nunca conseguiu ser.
  assert.ok(has(kdsApi, "productionQueueAuthority(kind, { permissions: granted })"));
  assert.ok(has(sectionAccess, 'action("kitchen-notify", { allOf: ["order.notify_ready"] })'));
  assert.ok(has(sectionAccess, 'action("bar-notify", { allOf: ["order.notify_ready"] })'));
  assert.ok(has(kdsModel, "export function needsChannelReadySignal("));
  // QUEM pode receber o aviso deixou de ser um grep neste arquivo: a regra
  // mora em `channelReadySignalApplies` (kds-pass-release.ts) e e AVALIADA,
  // nas tres telas ao mesmo tempo, em `channel-ready-signal-contract.test.mjs`.
  // O grep antigo (`if (order.origin !== "IFOOD") return false;`) provava a
  // forma de UMA linha de UM arquivo, e continuava verde enquanto o detalhe e
  // a Central escreviam versoes diferentes da mesma regra.
  assert.ok(has(kdsModel, "channelReadySignalApplies({"));
  assert.ok(has(kdsPass, "{order.channelReady && canSignalReady && ("));
  // O texto sai pela FONTE do pedido: na 99Food a chave propria
  // (`kds.pass.ninetyNineFood.*`, "Avisar a 99Food" / "99Food avisada"), no
  // iFood a de sempre. Ate 15/11/2026 esta linha grepava
  // `kdsPartnerTranslator(t, order.source)("kds.pass.channelReady")`: esse
  // tradutor so trocava "iFood" por "99Food" e deixava o artigo do iFood
  // ("Avisar o 99Food"). O grep segue a forma nova e o botao montado (passe e
  // foco, as duas fontes, os tres estados) e provado em
  // `aviso-parceiro-artigo.contract.test.mjs`.
  assert.ok(has(kdsPass, 't(passNoticeKey(order.source, "channelReady"))'));
  assert.ok(has(kdsPass, 't(passNoticeKey(order.source, "channelReadyDone"))'));
  assert.ok(has(kdsPass, 'return source === "ninetyNineFood"'));
  assert.ok(has(kdsPass, "? `kds.pass.ninetyNineFood.${key}`"));
});

test("falha ao ler as pausas NAO vira 'Nenhuma pausa ativa.'", () => {
  const block = integrationCenter.slice(
    integrationCenter.indexOf("{interruptions.isLoading ? ("),
  );
  assert.ok(block.length > 0, "o bloco de pausas precisa tratar isLoading");
  // A ordem importa: carregando e falha ANTES da afirmacao positiva.
  const loadingAt = block.indexOf("interruptions.isLoading");
  const errorAt = block.indexOf("interruptions.isError");
  const noneAt = block.indexOf("merchant.pause.none");
  assert.ok(loadingAt > -1 && errorAt > -1 && noneAt > -1);
  assert.ok(loadingAt < noneAt, "carregando vem antes de 'nenhuma pausa'");
  assert.ok(errorAt < noneAt, "falha vem antes de 'nenhuma pausa'");
  assert.ok(has(integrationCenter, "merchant.pause.listFailed"));
  assert.ok(has(integrationCenter, "void interruptions.refetch()"));
});

test("a URL de webhook aparece em tela, com o publicId da conexao", () => {
  assert.ok(has(integrationCenter, "function ChannelWebhookUrlCard("));
  assert.ok(
    has(
      integrationCenter,
      "`${config.apiUrl}/webhooks/providers/${encodeURIComponent(provider)}/${encodeURIComponent(publicId)}`",
    ),
    "a URL precisa usar o provider e o publicId da mesma rota generica do controller",
  );
  assert.match(
    integrationCenter,
    /<ChannelWebhookUrlCard\s+provider=\{selected\.provider\}\s+publicId=\{selected\.publicId\}\s*\/>/,
  );
  assert.ok(has(integrationCenter, "navigator.clipboard.writeText(url)"));
});

test("espelho de avaliacoes parado nao vira 'nada pendente'", () => {
  assert.ok(has(apiSource, "export type ChannelReviewMirrorState = {"));
  assert.ok(has(reviewsPanel, "const mirrorOk = mirror === null ? true : mirror.ok;"));
  assert.ok(has(reviewsPanel, "items.length === 0 && !mirrorOk ?"));
  assert.ok(has(reviewsPanel, 'integrations.center.reviews.mirrorDown'));
  // E o resumo para de garantir que "a lista abaixo continua valida".
  assert.ok(has(reviewsPanel, "summaryUnavailableMirrorDown"));
  assert.ok(has(reviewsPanel, "mirrorOk: boolean;"));
});

test("quem tem so report.view alcanca as avaliacoes por Relatorios > Canais", () => {
  // A aba Integracoes inteira exige settings.manage (early-return), entao ler
  // a nota da loja exigia justamente o poder que a separacao de permissoes
  // existe para nao conceder.
  assert.ok(
    has(
      reportsCenter,
      'import { ChannelReviewsPanel } from "../integrations/ChannelReviewsPanel";',
    ),
  );
  assert.ok(has(reportsCenter, "{token && <ChannelReviewsPanel token={token} />}"));
});

test("toda string nova existe nos DOIS catalogos", () => {
  const keys = [
    "channelReady:",
    "channelReadySending:",
    "channelReadyDone:",
    "locked:",
    "listFailed:",
    "summaryUnavailableMirrorDown:",
    "mirrorDown:",
    "webhookUrl: {",
  ];
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const key of keys) {
      assert.ok(has(catalogue, key), `${name} sem a chave ${key}`);
    }
  }
});
