import { randomUUID } from "node:crypto";
import { asSyntheticError, SyntheticMonitorError } from "./errors.mjs";

const STATE_VERSION = 1;
const CUSTOMER_NAME = "MaWall Synthetic Monitor";
const CUSTOMER_PHONE = "11900000000";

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
    await adapter.clearState(config.stateFile);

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
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await adapter.postJson(
        publicPath(config.storeSlug, "orders"),
        state.snapshot,
        { "Idempotency-Key": state.key },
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
     * O QUE ESTA LINHA EXIGIA ATE 27/08/2026: `onlinePayment.pix ===
     * "disabled"`. Ela quebrou em producao, e o motivo vale escrito por
     * inteiro porque a licao nao e sobre Pix.
     *
     * A intencao era boa e continua valendo: este robo faz um pedido DE
     * VERDADE numa loja publicada, e antes de fazer ele precisa saber que
     * nenhum dinheiro pode se mover. Enquanto o Pix online nascia
     * `DISABLED` por padrao, "a loja nao tem trilho online ligado" era a
     * mesma frase que "nenhum dinheiro se move", e a igualdade acima dizia
     * as duas de uma vez.
     *
     * As duas frases se separaram quando o Pix passou a nascer `OFFERED` e
     * uma migration ligou o modo em TODA filial — inclusive nesta. A loja
     * continuava incapaz de cobrar este pedido (ele e `CASH_ON_DELIVERY`, e
     * cobranca so nasce em `PIX_ONLINE`/`CARD_ONLINE`), mas a assercao
     * media o PROXY em vez do fato, e o robo passou a se recusar a rodar a
     * cada ciclo.
     *
     * ENTAO A ASSERCAO PASSA A MEDIR O QUE O ROBO DE FATO DEPENDE:
     *
     *   1. o pre-pagamento nao pode ser EXIGIDO. `required` acima do piso
     *      faz o servidor recusar um pedido em dinheiro com 400, e o robo
     *      pararia — nao por perigo, mas por impossibilidade;
     *   2. a loja precisa aceitar dinheiro na porta, que e a forma que ele
     *      manda. `!== false` e nao `=== true`: uma API anterior ao campo
     *      nao o envia, e naquele mundo a loja aceita as tres formas da
     *      porta. Exigir presenca aqui trocaria um proxy fragil por outro.
     *
     * E A GARANTIA DE DINHEIRO NAO SE PERDEU — ela so deixou de ser medida
     * por procuracao. Quem a mede e `validateAccepted`, sobre a RESPOSTA do
     * pedido real: `value.payment != null` reprova qualquer pedido que
     * tenha nascido com cobranca. Isso e mais forte do que a leitura da
     * vitrine, porque olha o que aconteceu em vez do que a loja anunciava
     * um instante antes.
     */
    value.onlinePayment.pix === "required" ||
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
