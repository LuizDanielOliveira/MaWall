/*
 * O RECORTE DA FILA DO SERVIDOR (`view=open|done`), para os servidores de
 * mentira dos testes da Central de Pedidos.
 *
 * Espelha o contrato do PR de servidor da Onda 2 (`order-queue-view.ts` em
 * services/api): `done` e a negacao de `open`; o resto da regra e a do
 * agrupador do painel. Tambem recusa como o servidor: `view` sem `from` e
 * `view` com cursor respondem 400 com o codigo do servidor.
 */

const ACTIVE_AFTER_ACCEPT = new Set(["SENT", "IN_PREPARATION", "PARTIALLY_READY", "READY"]);
const PARTNER_CONCLUDED = new Set(["CONCLUDED", "CON"]);
const PARTNER_CLOSED = new Set(["CONCLUDED", "CON", "CANCELLED", "CAN"]);
const CANCELLATION_PROBLEMS = new Set([
  "REFUSED_BY_PARTNER",
  "UNCONFIRMED_BY_PARTNER",
  "NOT_DELIVERED_TO_PARTNER",
]);

/**
 * Disputa ABERTA e dentro do prazo (regra 4 do contrato). O pedido da lista
 * nao traz a disputa; o teste a declara em `channelDisputes` (o nome da
 * relacao no schema), e o servidor de mentira so le, nunca devolve outra.
 */
function hasOpenDispute(row, now = Date.now()) {
  return (row.channelDisputes ?? []).some(
    (dispute) =>
      dispute.status === "OPEN" &&
      (!dispute.expiresAt || Date.parse(dispute.expiresAt) > now),
  );
}

/** O pedido esta no recorte `open` do servidor? */
export function inOpenView(row) {
  const external = row.channelLink?.externalStatus ?? null;
  if (row.channelLink?.consumerCancellation?.pending === true) return true;
  if (hasOpenDispute(row)) return true;
  if (row.status === "DRAFT") return true;
  if (ACTIVE_AFTER_ACCEPT.has(row.status)) return !PARTNER_CONCLUDED.has(external);
  if (row.status === "DELIVERED") {
    // Sem vinculo tambem: o servidor so tira o que o parceiro ENCERROU.
    return row.origin === "IFOOD" && row.channel === "DELIVERY" && !PARTNER_CLOSED.has(external);
  }
  if (row.status === "CANCELLED") {
    return (
      CANCELLATION_PROBLEMS.has(row.channelLink?.cancellation ?? "") &&
      !PARTNER_CLOSED.has(external)
    );
  }
  return false;
}

/** O pedido passa no `view` pedido (ausente = sem recorte)? */
export function inQueueView(view) {
  return (row) => (view === "open" ? inOpenView(row) : view === "done" ? !inOpenView(row) : true);
}

function badRequest(payload) {
  return Object.assign(new Error(String(payload.message)), { status: 400, payload });
}

/** As recusas do servidor novo para `view` (lanca o 400 dele). */
export function assertViewAccepted(query) {
  if (!query.view) return;
  if (query.pagination === "cursor") {
    throw badRequest({ code: "ORDER_CURSOR_VIEW_UNSUPPORTED", message: "cursor + view" });
  }
  if (!query.from) {
    throw badRequest({ code: "ORDER_VIEW_REQUIRES_FROM", message: "view sem from" });
  }
}

/** O 400 da API ANTIGA (ValidationPipe com `forbidNonWhitelisted`), byte a byte. */
export function legacyViewRejection() {
  return badRequest({
    statusCode: 400,
    message: ["property view should not exist"],
    error: "Bad Request",
  });
}

/** Um 400 do servidor NOVO por outra causa (o corpo tem `code`). */
export function otherViewRejection() {
  return badRequest({ code: "ORDER_VIEW_REQUIRES_FROM", message: "O recorte view exige o inicio do periodo (from)." });
}
