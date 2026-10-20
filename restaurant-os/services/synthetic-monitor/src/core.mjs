import { randomUUID } from "node:crypto";
import { asSyntheticError, SyntheticMonitorError } from "./errors.mjs";

const STATE_VERSION = 1;
const CUSTOMER_NAME = "MaWall Synthetic Monitor";
const CUSTOMER_PHONE = "11900000000";
// O nome que a API le em `SYNTHETIC_MONITOR_ADMISSION_HEADER`
// (`services/api/src/antifraud/synthetic-monitor-admission.ts`).
export const SYNTHETIC_ADMISSION_HEADER = "x-synthetic-monitor-admission";

export async function executeSyntheticMonitor({
  config,
  adapter,
  clock = () => new Date(),
  createId = randomUUID,
}) {
  if (!config.enabled) return { status: "DISABLED" };
  const startedAt = clock();
  let stage = "state-recovery";

  try {
    const pending = await adapter.readState(config.stateFile);
    const state = pending
      ? validateState(pending, config)
      : await prepareState({ config, adapter, clock, createId });

    stage = pending ? "replay" : "submit";
    const accepted = await replayCreate(config, adapter, state);
    stage = "tracking";
    const firstTracking = await adapter.getJson(
      publicPath(
        config.storeSlug,
        `t/${encodeURIComponent(accepted.trackingToken)}`,
      ),
    );
    validateTracking(firstTracking, state.totalCents);

    stage = "cancel";
    await cancelAndVerify(config, adapter, state, accepted.trackingToken);
    stage = "state-clear";
    await adapter.clearState(config.stateFile);

    stage = "heartbeat";
    const observedAt = clock().toISOString();
    await adapter.sendHeartbeat({
      source: "synthetic-monitor",
      environment: config.environment,
      observedAt,
      status: "healthy",
      releaseSha: config.releaseSha,
    });
    return {
      status: "HEALTHY",
      observedAt,
      recovered: Boolean(pending),
      durationMs: Math.max(0, clock().getTime() - startedAt.getTime()),
    };
  } catch (error) {
    const safe = asSyntheticError(error);
    safe.stage = stage;
    await adapter
      .sendHeartbeat({
        source: "synthetic-monitor",
        environment: config.environment,
        observedAt: clock().toISOString(),
        status: "failed",
        releaseSha: config.releaseSha,
        code: safe.code,
        stage,
      })
      .catch(() => undefined);
    throw safe;
  }
}

async function prepareState({ config, adapter, clock, createId }) {
  const status = await adapter.getJson(publicPath(config.storeSlug, "status"));
  if (
    !isRecord(status) ||
    status.open !== true ||
    !explicitInstant(status.serverNow) ||
    !explicitInstant(status.staleAfter) ||
    Date.parse(status.staleAfter) <= Date.parse(status.serverNow)
  ) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_STOREFRONT_NOT_OPEN",
      "Synthetic storefront is not authoritatively open.",
    );
  }

  const store = await adapter.getJson(publicPath(config.storeSlug));
  validateStore(store, config);
  const menu = await adapter.getJson(publicPath(config.storeSlug, "menu"));
  const product = findProduct(menu, config.productId);
  if (!product || product.available !== true) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_PRODUCT_UNAVAILABLE",
      "Synthetic product is unavailable.",
    );
  }
  if (
    !Number.isSafeInteger(product.priceCents) ||
    product.priceCents <= 0 ||
    !Array.isArray(product.modifierGroups) ||
    product.modifierGroups.some(
      (group) => isRecord(group) && Number(group.minSelected) > 0,
    )
  ) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_PRODUCT_UNSAFE",
      "Synthetic product must be simple and positively priced.",
    );
  }
  const totalCents = product.priceCents * config.quantity;
  if (
    totalCents < store.minOrderCents ||
    totalCents > config.maxTotalCents ||
    (Number.isSafeInteger(store.maxOrderCents) &&
      totalCents > store.maxOrderCents)
  ) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_TOTAL_OUT_OF_RANGE",
      "Synthetic total is outside the attested sandbox range.",
    );
  }

  const id = createId();
  const cancelKey = createId();
  if (!uuidV4(id) || !uuidV4(cancelKey) || id === cancelKey) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_UUID_INVALID",
      "Synthetic UUID generator failed.",
    );
  }
  const snapshot = JSON.stringify({
    clientRequestId: id,
    customerName: CUSTOMER_NAME,
    customerPhone: CUSTOMER_PHONE,
    items: [{ productId: config.productId, quantity: config.quantity }],
    fulfillment: "PICKUP",
    paymentIntent: "CASH_ON_DELIVERY",
    elapsedMs: 5_000,
  });
  const state = {
    version: STATE_VERSION,
    storeSlug: config.storeSlug,
    key: id,
    cancelKey,
    snapshot,
    totalCents,
    preparedAt: clock().toISOString(),
  };
  await adapter.writeState(config.stateFile, state);
  return state;
}

async function replayCreate(config, adapter, state) {
  // So o POST de pedido carrega a admissao: e a unica rota do percurso que o
  // captcha guarda (status, cardapio, tracking e cancelamento nao pedem
  // desafio). O segredo vive so na memoria do processo — nunca no journal,
  // que guarda apenas o snapshot do corpo, e nunca em log ou heartbeat.
  const headers = config.admissionSecret
    ? {
        "Idempotency-Key": state.key,
        [SYNTHETIC_ADMISSION_HEADER]: config.admissionSecret,
      }
    : { "Idempotency-Key": state.key };
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await adapter.postJson(
        publicPath(config.storeSlug, "orders"),
        state.snapshot,
        headers,
      );
      return validateAccepted(response, state.totalCents);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function cancelAndVerify(config, adapter, state, trackingToken) {
  const trackingPath = publicPath(
    config.storeSlug,
    `t/${encodeURIComponent(trackingToken)}`,
  );
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await adapter.postJson(`${trackingPath}/cancel`, null, {
        "Idempotency-Key": state.cancelKey,
      });
    } catch {
      // An unknown POST outcome is resolved by the authoritative GET below.
    }
    const tracked = await adapter.getJson(trackingPath);
    validateTracking(tracked, state.totalCents);
    if (tracked.journeyStep === "CANCELADO") return;
  }
  throw new SyntheticMonitorError(
    "SYNTHETIC_CANCEL_NOT_CONFIRMED",
    "Synthetic cancellation was not confirmed.",
  );
}

function validateStore(value, config) {
  if (
    !isRecord(value) ||
    value.slug !== config.storeSlug ||
    value.name !== config.expectedStoreName ||
    !isRecord(value.fulfillment) ||
    value.fulfillment.pickup !== true ||
    !isRecord(value.onlinePayment) ||
    /*
     * A LOJA DO ROBO NAO PODE COBRAR NINGUEM — e esta e a assercao inteira.
     *
     * Este robo faz um pedido DE VERDADE, a cada ciclo, sem ninguem olhando,
     * numa loja PUBLICADA que qualquer pessoa alcanca pelo link. A unica coisa
     * que torna isso seguro e a loja nao ter como receber dinheiro. Nao e uma
     * conveniencia do teste: e a condicao que separa "sonda" de "caixa aberto
     * na rua".
     *
     * ESTA VERIFICACAO JA FOI AFROUXADA UMA VEZ, EM 27/08/2026, E O AFROUXAMENTO
     * FOI DESFEITO NO MESMO DIA. Vale registrar inteiro, porque o erro e do
     * tipo que se repete.
     *
     * Um backfill meu ligou `publicOrderOnlinePixMode = OFFERED` em TODA
     * filial — inclusive nesta. O robo passou a reprovar a cada ciclo, e a
     * primeira correcao foi trocar a igualdade por "nao pode ser `required`",
     * argumentando que um pedido em DINHEIRO nao cria cobranca de qualquer
     * forma. O argumento e verdadeiro e mesmo assim a correcao estava errada:
     * ela media se o ROBO corria risco, quando o que a linha protege e se a
     * LOJA esta num estado que alguem autorizou. Uma vitrine de teste
     * anunciando Pix real para o publico nao e um detalhe do robo — e uma loja
     * publicada aceitando dinheiro de quem passar.
     *
     * O conserto certo era o estado, nao a regua. A regua volta, e volta mais
     * alta.
     *
     * O CARTAO ENTROU JUNTO, e a ausencia dele era um buraco de verdade: a
     * coluna `publicOrderAcceptsOnlineCard` passou a nascer LIGADA, entao basta
     * esta loja ganhar um vinculo com chave publica para o cartao aparecer na
     * vitrine sem ninguem decidir. A assercao antiga nao olhava para la.
     * `null` e o contrato de "esta API nao tem cartao"; `mode: 'disabled'` e a
     * loja que tem e nao usa. Os dois passam; qualquer outra coisa reprova.
     */
    value.onlinePayment.pix !== "disabled" ||
    (value.onlinePayment.card != null &&
      (!isRecord(value.onlinePayment.card) ||
        value.onlinePayment.card.mode !== "disabled")) ||
    /*
     * E A FORMA QUE O ROBO USA PRECISA ESTAR DE PE.
     *
     * Diferente das duas acima, esta nao e sobre seguranca: e sobre o robo
     * conseguir pedir. `publicOrderAcceptsCashOnDelivery` passou a ser
     * desligavel por filial, e sem dinheiro na porta o servidor recusa o
     * pedido dele com 400. Descobrir isso no envio seria descobrir tarde, com
     * um codigo generico em vez de um que diz o que fazer.
     *
     * `!== false` e nao `=== true`: uma API anterior ao campo nao o envia, e
     * naquele mundo a loja aceita as tres formas da porta. Exigir presenca
     * faria o robo reprovar toda vez que subisse antes da API.
     */
    (isRecord(value.onDeliveryPayment) &&
      value.onDeliveryPayment.cash === false) ||
    !Number.isSafeInteger(value.minOrderCents)
  ) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_STORE_ATTESTATION_FAILED",
      "Synthetic storefront no longer matches its safe contract.",
    );
  }
}

function findProduct(value, productId) {
  // A Loja V2 (17/08) envelopou o cardapio em `{ etag, categories: [...] }`;
  // o contrato antigo (array puro) nao existe mais em producao. Validar o
  // contrato ATUAL, estrito — medido ao vivo em 21/08: o primeiro run real
  // reprovou aqui com SYNTHETIC_MENU_INVALID por ler o envelope como array.
  const categories = isRecord(value) ? value.categories : null;
  if (!Array.isArray(categories)) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_MENU_INVALID",
      "Synthetic menu response is invalid.",
    );
  }
  for (const category of categories) {
    if (!isRecord(category) || !Array.isArray(category.items)) continue;
    const match = category.items.find(
      (item) => isRecord(item) && item.id === productId,
    );
    if (match) return match;
  }
  return null;
}

function validateAccepted(value, totalCents) {
  if (
    !isRecord(value) ||
    value.status !== "PENDING_REVIEW" ||
    value.totalCents !== totalCents ||
    typeof value.trackingToken !== "string" ||
    value.trackingToken.length < 32 ||
    value.payment != null
  ) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_ORDER_RESPONSE_INVALID",
      "Synthetic order response is invalid.",
    );
  }
  return value;
}

function validateTracking(value, totalCents) {
  const allowedSteps = new Set(["PENDING_REVIEW", "CANCELADO"]);
  if (
    !isRecord(value) ||
    !allowedSteps.has(value.journeyStep) ||
    value.fulfillment !== "PICKUP" ||
    value.totalCents !== totalCents ||
    !explicitInstant(value.serverNow) ||
    !explicitInstant(value.placedAt)
  ) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_TRACKING_INVALID",
      "Synthetic tracking response is invalid.",
    );
  }
}

function validateState(value, config) {
  if (
    !isRecord(value) ||
    Object.keys(value).sort().join(",") !==
      "cancelKey,key,preparedAt,snapshot,storeSlug,totalCents,version" ||
    value.version !== STATE_VERSION ||
    value.storeSlug !== config.storeSlug ||
    !uuidV4(value.key) ||
    !uuidV4(value.cancelKey) ||
    typeof value.snapshot !== "string" ||
    value.snapshot.length > 8_192 ||
    !Number.isSafeInteger(value.totalCents) ||
    value.totalCents < 1 ||
    value.totalCents > config.maxTotalCents ||
    !explicitInstant(value.preparedAt)
  ) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_STATE_INVALID",
      "Synthetic recovery state is invalid.",
    );
  }
  let payload;
  try {
    payload = JSON.parse(value.snapshot);
  } catch {
    throw new SyntheticMonitorError(
      "SYNTHETIC_STATE_INVALID",
      "Synthetic recovery snapshot is invalid.",
    );
  }
  if (
    !isRecord(payload) ||
    payload.clientRequestId !== value.key ||
    payload.customerName !== CUSTOMER_NAME ||
    payload.customerPhone !== CUSTOMER_PHONE ||
    payload.fulfillment !== "PICKUP" ||
    payload.paymentIntent !== "CASH_ON_DELIVERY" ||
    !Array.isArray(payload.items) ||
    payload.items.length !== 1 ||
    !isRecord(payload.items[0]) ||
    payload.items[0].productId !== config.productId ||
    payload.items[0].quantity !== config.quantity
  ) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_STATE_INVALID",
      "Synthetic recovery snapshot does not match config.",
    );
  }
  return value;
}

function publicPath(slug, suffix = "") {
  const base = `/api/public/v1/s/${encodeURIComponent(slug)}`;
  return suffix ? `${base}/${suffix}` : base;
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function explicitInstant(value) {
  return (
    typeof value === "string" &&
    /(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function uuidV4(value) {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}
