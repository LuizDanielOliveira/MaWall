/*
 * A instancia PADRAO do i18next, e nao `../../i18n`: o painel inicializa
 * exatamente essa instancia (`i18n/index.ts`), entao registrar nela e o mesmo
 * que registrar no catalogo -- a tecnica de `features/tudo/tudo-locale.ts`.
 */
import i18n from "i18next";
import ptBR from "../../i18n/locales/parts/pt-BR.ordersQueue";
import enUS from "../../i18n/locales/parts/en-US.ordersQueue";
import { NEXT_ACTION_PARTNER_LABEL_KEYS } from "./orders-next-action";

/**
 * O TEXTO DA SITUACAO NA LINHA DA FILA viaja DENTRO do chunk de Pedidos
 * (Onda 2, 11/11/2026).
 *
 * Uma parte em `LOCALE_PARTS` custaria carregador no fecho de ENTRADA, que
 * mora a centimos do teto. Aqui o import e estatico: quando a linha chega, o
 * texto ja chegou com ela. Os dois idiomas de uma vez.
 *
 * DIFERENTE da Tela de Tudo num ponto: a linha tambem e montada em teste e
 * por modulo carregado antes do catalogo iniciar. `addResourceBundle` antes do
 * `init` nao existe na instancia (medido: "is not a function" no i18next 26),
 * entao, sem catalogo ainda, o registro espera o `initialized` -- e nunca
 * derruba quem importou a linha.
 */
function register() {
  if (typeof i18n.addResourceBundle !== "function") return;
  i18n.addResourceBundle("pt-BR", "translation", ptBR, true, true);
  i18n.addResourceBundle("en-US", "translation", enUS, true, true);
}

if (i18n.isInitialized) register();
else if (typeof i18n.on === "function") i18n.on("initialized", register);

export const ORDERS_QUEUE_LOCALE_READY = true;

/**
 * O AVISO AO PARCEIRO COM O ARTIGO DELE (15/11/2026).
 *
 * O detalhe do pedido diz os textos de canal pelo `partnerTranslator`
 * (`lib/channel-origin.js`), que so troca o nome: num pedido da 99Food o
 * aviso saia com o artigo do iFood (masculino), e o dono quer sempre "a
 * 99Food" ("Avisando a 99Food", "99Food avisada"). As frases do pronto e da
 * saida para entrega ganham chave propria da 99Food na parte `ordersQueue`,
 * no mesmo caminho da chave do nucleo debaixo de `orders.ninetyNineFood`
 * (`orders.channelReady.done` -> `orders.ninetyNineFood.channelReady.done`),
 * e o tradutor abaixo troca a CHAVE antes de traduzir.
 *
 * Mora aqui, e nao no nucleo nem em `channel-origin.js`, porque esses dois
 * pesam no fecho de entrada; esta parte so viaja no chunk de Pedidos, que ja
 * registra o texto ao carregar.
 *
 * O RESTO DO DETALHE (16/11/2026). O mesmo artigo errado saia em todo texto
 * de canal do detalhe que cita o iFood: recusa e cancelamento no parceiro,
 * disputa, pedido de cancelamento do cliente, logistica, eventos, taxas
 * ("pelo 99Food", "do 99Food", "o 99Food negou"). Cada um ganhou a chave da
 * 99Food no mesmo molde. Os selos de cancelamento e de conclusao e o rotulo
 * da linha da fila (`orders-next-action.ts`) dizem o parceiro pelo `t`
 * proprio, sem o tradutor de parceiro: com esta lista eles trocam a chave
 * pela origem e deixam de dizer "iFood" num pedido da 99Food.
 *
 * Fica de fora, de proposito, o que so aparece no pedido do iFood: o
 * subtitulo do aceite (`order.origin === "IFOOD"`), o cupom do iFood
 * (`sponsor === "IFOOD"`) e o rastreio do entregador (`deliveredBy ===
 * "IFOOD"`). Fica de fora tambem a dica do localizador
 * (`orders.channelLogistics.localizerHint`): o contrato da homologacao exige
 * "0800" em toda dica do localizador do catalogo, e na 99Food o localizador
 * e o ramal do telefone intermediado (`ninetynine-food.adapter.ts`), sem
 * prova de 0800; a frase dela espera o dono. A varredura de
 * `lib/aviso-parceiro-artigo.contract.test.mjs` reprova texto novo de canal
 * com o artigo do iFood que nao esteja aqui nem nessa lista de excecoes.
 */
export const NINETYNINE_FOOD_NOTICE_KEYS = [
  "orders.channelReady.sending",
  "orders.channelReady.done",
  "orders.channelReady.error",
  "orders.channelCard.readyHintCourier",
  "orders.channelCard.readyHintCustomer",
  "orders.channelDispatch.sending",
  "orders.channelDispatch.done",
  "orders.channelDispatch.hint",
  "orders.channelDispatch.error",
  "orders.channelDispatch.alreadyConcluded",
  // Recusa e cancelamento no parceiro (motivos e cota).
  "orders.review.reasonsLoading",
  "orders.review.reasonsError",
  "orders.review.reasonsEmpty",
  "orders.review.reasonPick",
  "orders.review.quotaWarning",
  "orders.review.quotaExhausted",
  "orders.review.quotaExhaustedNoDate",
  "orders.review.quotaAlert",
  "orders.review.cancelOnPartner",
  "orders.review.cancelOnPartnerTitle",
  "orders.review.cancelOnPartnerSubtitle",
  // O rotulo do proximo passo (linha da fila): as chaves vem da propria
  // tabela, a unica que escreve chave de proximo passo.
  ...NEXT_ACTION_PARTNER_LABEL_KEYS,
  // Entrega e logistica.
  "orders.channelCard.modeIfood",
  "orders.channelCard.events_one",
  "orders.channelCard.events_other",
  "orders.channelLogistics.courierFallback",
  "orders.channelLogistics.events.assignDriver",
  "orders.channelLogistics.events.cancellationRequestFailed",
  "orders.channelLogistics.events.cancellationRequested",
  "orders.channelLogistics.events.deliveryCancellationRequested",
  "orders.channelLogistics.events.cancelled",
  "orders.channelLogistics.sourcePartner",
  "orders.channelLogistics.dropValid",
  "orders.channelLogistics.dropUnavailable",
  "orders.channelSchedule.dontStartBefore",
  // Disputa (a "negociacao" do parceiro).
  "orders.channelDispute.title",
  "orders.channelDispute.scenario.preparationTime",
  "orders.channelDispute.scenario.unknown",
  "orders.channelDispute.expired",
  "orders.channelDispute.acceptReasonLabel",
  "orders.channelDispute.timeoutAccept",
  "orders.channelDispute.timeoutReject",
  "orders.channelDispute.timeoutUnknown",
  "orders.channelDispute.rejectReasonLabel",
  "orders.channelDispute.responded",
  "orders.channelDispute.respondError",
  "orders.channelDispute.refundMax",
  "orders.channelDispute.refundAllowed",
  "orders.channelDispute.minutesAllowed",
  "orders.channelDispute.unsupportedAlternatives",
  // Pedido de cancelamento do cliente.
  "orders.consumerCancel.sending",
  "orders.consumerCancel.decisionSent",
  "orders.consumerCancel.decisionRefused",
  "orders.consumerCancel.accepted",
  "orders.consumerCancel.expired",
  // Selos (conclusao e cancelamento) e o estado do cancelamento no detalhe.
  "orders.channelConclusion.chip.concluded",
  "orders.channelCancel.chip.requested",
  "orders.channelCancel.chip.cancelledByPartner",
  "orders.channelCancel.chip.refused",
  "orders.channelCancel.chip.unconfirmed",
  "orders.channelCancel.chip.notDelivered",
  "orders.channelCancel.refusedTitle",
  "orders.channelCancel.refusedBody",
  "orders.channelCancel.requestedBody",
  "orders.channelCancel.cancelledByPartnerBody",
  "orders.channelCancel.notDeliveredBody",
  "orders.channelCancel.partnerReason",
  "orders.channelCancel.reopenHint",
  // Pagamento.
  "orders.channelPayment.partnerFees",
  "orders.channelPayment.divergence",
] as const;

/**
 * A chave plural chega SEM o sufixo (`t("orders.channelCard.events", {
 * count })`): o i18next escolhe `_one`/`_other` depois da troca. Por isso a
 * raiz de cada chave plural da lista tambem troca.
 */
const PLURAL_SUFFIX = /_(?:zero|one|two|few|many|other)$/;

const NINETYNINE_FOOD_NOTICE = new Set<string>([
  ...NINETYNINE_FOOD_NOTICE_KEYS,
  ...NINETYNINE_FOOD_NOTICE_KEYS.map((key) => key.replace(PLURAL_SUFFIX, "")),
]);

/**
 * As frases do iFood que moram SO nesta parte, e nao no nucleo: o rotulo curto
 * da linha da fila (`orders.queueRow.*`) e o passo do caminho do pedido
 * (`orders.detailAction.path.*`). A frase da 99Food fica no mesmo caminho
 * debaixo de `orders.ninetyNineFoodQueue`
 * (`orders.queueRow.cancelRefused` ->
 * `orders.ninetyNineFoodQueue.queueRow.cancelRefused`): o ramo
 * `orders.ninetyNineFood` espelha so chaves do nucleo.
 */
export const NINETYNINE_FOOD_QUEUE_KEYS = [
  "orders.queueRow.cancelRefused",
  "orders.queueRow.cancelNotDelivered",
  "orders.queueRow.cancelPending",
  "orders.detailAction.path.cancelledByPartner",
] as const;

const NINETYNINE_FOOD_QUEUE = new Set<string>(NINETYNINE_FOOD_QUEUE_KEYS);

/** A chave que o pedido desta origem le no lugar de `key`. */
export function partnerNoticeKey(
  key: string,
  origin: string | null | undefined,
): string {
  if (origin !== "NINETYNINE_FOOD") return key;
  const path = key.slice("orders.".length);
  if (NINETYNINE_FOOD_NOTICE.has(key)) return `orders.ninetyNineFood.${path}`;
  if (NINETYNINE_FOOD_QUEUE.has(key)) {
    return `orders.ninetyNineFoodQueue.${path}`;
  }
  return key;
}

/**
 * O `t` do detalhe com as chaves do aviso da origem. Fora da 99Food devolve o
 * PROPRIO `t`, intocado: o pedido do iFood le exatamente as frases de sempre.
 */
export function partnerNoticeTranslator<T>(
  t: T,
  origin: string | null | undefined,
): T {
  if (origin !== "NINETYNINE_FOOD") return t;
  const translate = t as unknown as (
    key: unknown,
    ...rest: unknown[]
  ) => unknown;
  return ((key: unknown, ...rest: unknown[]) =>
    translate(
      typeof key === "string" ? partnerNoticeKey(key, origin) : key,
      ...rest,
    )) as unknown as T;
}
