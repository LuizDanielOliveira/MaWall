import { useQuery, useQueryClient } from "@tanstack/react-query";
import "../../features/commerce/commerce-v2.css";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type Order,
  type OrdersQuery,
  type RestaurantTable,
} from "../../lib/api";
import { Handshake, Plus, Printer } from "lucide-react";
import { usePermissions } from "../../auth/permissions";
import { PrintButton } from "../documents/PrintButton";
import { NewDeliveryModal } from "../delivery/NewDeliveryModal";
import { NewOrderIntakeModal } from "./NewOrderIntakeModal";
import { OrderDetailPanel } from "./OrderDetailPanel";
import { OrdersList } from "./OrdersList";
import { OrdersMetrics } from "./OrdersMetrics";
import { OrdersToolbar } from "./OrdersToolbar";
import type { OrdersFilters } from "./orders.types";
import {
  formatOrderTime,
  getOrderErrorMessage,
  getOrderPeriodRange,
} from "./orders.utils";
import {
  AUTO_PRINT_CLAIM_KEY,
  AUTO_PRINT_CLAIM_TTL_MS,
  AUTO_PRINT_DONE_KEY,
  AUTO_PRINT_DONE_LIMIT,
  AUTO_PRINT_ENABLED_KEY,
  AUTO_PRINT_SINCE_KEY,
  planChannelAutoPrint,
  podeCarimbarImpressao,
  pruneAutoPrintClaims,
  type ChannelAutoPrintJob,
} from "../../lib/channel-auto-print";

const initialFilters: OrdersFilters = {
  status: "ALL",
  origin: "ALL",
  tableId: "ALL",
  period: "today",
  lateOnly: false,
  search: "",
  sort: "recent",
};

/* ========================================================================== */
/* Impressao automatica da comanda do pedido de canal — POR DISPOSITIVO        */
/* ========================================================================== */

/*
 * Por que localStorage e nao configuracao de filial: quem imprime e o
 * NAVEGADOR. A impressora termica esta ligada no PC do caixa; o notebook do
 * dono e o celular do gerente abrem a mesma central com o mesmo usuario e a
 * mesma filial. Uma chave no servidor faria o notebook do dono cuspir um
 * dialogo de impressao a cada pedido do iFood. A filial ja tem
 * `autoPrintKitchenOnOrderSent`, que serve as telas de producao/KDS — este
 * interruptor e do aparelho, e por isso mora aqui.
 */
function readAutoPrintEnabled(): boolean {
  try {
    return window.localStorage.getItem(AUTO_PRINT_ENABLED_KEY) === "1";
  } catch {
    // Navegador anonimo/quota: sem memoria, o padrao seguro e nao imprimir.
    return false;
  }
}

function writeAutoPrintEnabled(value: boolean) {
  try {
    window.localStorage.setItem(AUTO_PRINT_ENABLED_KEY, value ? "1" : "0");
  } catch {
    /* sem persistencia: vale so nesta aba */
  }
}

function readAutoPrintDone(): string[] {
  try {
    const raw = window.localStorage.getItem(AUTO_PRINT_DONE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function writeAutoPrintDone(ids: Set<string>) {
  try {
    window.localStorage.setItem(
      AUTO_PRINT_DONE_KEY,
      JSON.stringify([...ids].slice(-AUTO_PRINT_DONE_LIMIT)),
    );
  } catch {
    /* sem persistencia: a dedupe vale so nesta aba */
  }
}

/** Reservas de impressao em andamento, com validade (`id` -> vence em). */
function readAutoPrintClaims(): Map<string, number> {
  const claims = new Map<string, number>();
  try {
    const raw = window.localStorage.getItem(AUTO_PRINT_CLAIM_KEY);
    if (!raw) return claims;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return claims;
    }
    for (const [orderId, expiresAt] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (typeof expiresAt === "number") claims.set(orderId, expiresAt);
    }
  } catch {
    /* rastro ilegivel: a reserva vale so nesta aba */
  }
  return claims;
}

function writeAutoPrintClaims(claims: Map<string, number>) {
  try {
    window.localStorage.setItem(
      AUTO_PRINT_CLAIM_KEY,
      JSON.stringify(Object.fromEntries(claims)),
    );
  } catch {
    /* sem persistencia: a reserva vale so nesta aba */
  }
}

/**
 * Desde quando ESTE aparelho e responsavel por imprimir.
 *
 * Persistido: e o que substitui o antigo carimbo de "primeira leitura", que
 * marcava como impresso — para sempre — tudo o que estava na tela a cada
 * MONTAGEM do componente. Como a central e desmontada a cada troca de aba do
 * painel, bastavam 30s no mapa do salao para tres pedidos do iFood serem
 * dados como impressos sem nunca ter saido papel.
 */
function readAutoPrintSince(): number | null {
  try {
    const raw = window.localStorage.getItem(AUTO_PRINT_SINCE_KEY);
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeAutoPrintSince(value: number) {
  try {
    window.localStorage.setItem(AUTO_PRINT_SINCE_KEY, String(value));
  } catch {
    /* sem persistencia: vale so nesta aba */
  }
}

export function OrdersCenter({
  token,
  tables,
  canView,
  canCreate,
  canCreateDelivery,
  canCancel,
  canReview,
  canSignalReady,
  realtimeActive,
  onOpenTable,
  onGoToFloor,
  onGoToKitchen,
  onGoToBar,
  onGoToBilling,
  onRefreshOperation,
}: {
  token: string | null;
  tables: RestaurantTable[];
  canView: boolean;
  canCreate: boolean;
  canCreateDelivery: boolean;
  canCancel: boolean;
  /** Aceitar pedido de canal externo — mesma permissao de enviar para a cozinha. */
  canReview: boolean;
  /**
   * `order.notify_ready`: avisar o canal que o pedido esta pronto
   * (readyToPickup). Permissao PROPRIA porque quem da o passe e a cozinha, e
   * `order.send_to_kitchen` tambem ACEITA pedido de canal.
   */
  canSignalReady: boolean;
  realtimeActive: boolean;
  onOpenTable: (tableId: string) => void;
  onGoToFloor: () => void;
  onGoToKitchen: () => void;
  onGoToBar: () => void;
  onGoToBilling: () => void;
  onRefreshOperation: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [message, setMessage] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [newOrderStep, setNewOrderStep] = useState<
    "intake" | "delivery" | null
  >(null);
  const [autoPrint, setAutoPrint] = useState(readAutoPrintEnabled);
  const [printQueue, setPrintQueue] = useState<ChannelAutoPrintJob[]>([]);
  /** Pedidos cuja comanda JA saiu neste aparelho (rastro persistido). */
  const printedRef = useRef<Set<string>>(new Set(readAutoPrintDone()));
  /** Pedidos que alguma aba esta imprimindo agora (reserva com validade). */
  const claimsRef = useRef<Map<string, number>>(readAutoPrintClaims());
  /**
   * Desde quando este aparelho imprime. Nasce agora na primeira vez e
   * sobrevive a remontagens — trocar de aba do painel nao pode fazer o
   * aparelho "esquecer" que ja era o responsavel pela impressora.
   */
  const [watchingSince, setWatchingSince] = useState<number>(() => {
    const stored = readAutoPrintSince();
    if (stored !== null) return stored;
    const seed = Date.now();
    writeAutoPrintSince(seed);
    return seed;
  });
  const deferredSearch = useDeferredValue(filters.search.trim());
  const periodRange = useMemo(
    () => getOrderPeriodRange(filters.period),
    [filters.period],
  );

  const listQueryParams = useMemo<OrdersQuery>(
    () => ({
      ...periodRange,
      status: filters.status === "ALL" ? undefined : filters.status,
      origin: filters.origin === "ALL" ? undefined : filters.origin,
      tableId: filters.tableId === "ALL" ? undefined : filters.tableId,
      search: deferredSearch || undefined,
      lateOnly: filters.lateOnly || undefined,
      sort: filters.sort,
      page,
      limit: 30,
    }),
    [deferredSearch, filters, page, periodRange],
  );

  const listQuery = useQuery({
    queryKey: ["orders", "center", listQueryParams],
    queryFn: () => api.orders(token as string, listQueryParams),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? false : 5_000,
  });

  const metricsQuery = useQuery({
    queryKey: ["orders", "metrics", periodRange],
    queryFn: () =>
      api.orders(token as string, {
        ...periodRange,
        page: 1,
        limit: 200,
        sort: "recent",
      }),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? false : 5_000,
  });

  const detailQuery = useQuery({
    queryKey: ["orders", "detail", selectedOrderId],
    queryFn: () => api.order(token as string, selectedOrderId as string),
    enabled: Boolean(token && canView && selectedOrderId),
  });

  // Disputas ABERTAS da Plataforma de Negociacao: tem prazo em minutos e o
  // realtime 'channel.dispute' invalida esta chave — o intervalo e so rede de
  // seguranca para socket caido, porque prazo perdido = iFood decide sozinho.
  const disputesQuery = useQuery({
    queryKey: ["channel-orders", "disputes"],
    queryFn: () => api.channelDisputes(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: 60_000,
  });
  const openDisputes = disputesQuery.data ?? [];
  // Pedidos-alvo de disputa aberta: o guard de selecao NAO pode roubar a
  // selecao deles. Disputa AFTER_DELIVERY mira, por definicao, pedido ja
  // entregue — o mais provavel de estar FORA da pagina corrente da lista, e o
  // badge existe exatamente para abrir esse pedido.
  const disputeOrderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const dispute of disputesQuery.data ?? []) {
      if (dispute.orderId) ids.add(dispute.orderId);
    }
    return ids;
  }, [disputesQuery.data]);
  const nearestDisputeDeadline = useMemo(() => {
    const stamps = (disputesQuery.data ?? [])
      .map((item) => item.expiresAt)
      .filter((value): value is string => Boolean(value))
      .sort();
    return stamps[0] ?? null;
  }, [disputesQuery.data]);

  // Fila de aceite compartilha a MESMA queryKey do StorefrontAlert — um
  // observador a mais, zero requisicao a mais. Daqui sai o chip AGENDADO da
  // fila: pedido com hora marcada nao pode ser tratado como "atrasando".
  const awaitingQuery = useQuery({
    queryKey: ["channel-orders", "awaiting"],
    queryFn: () => api.channelOrdersAwaiting(token as string),
    enabled: Boolean(token && canView && canReview),
    refetchInterval: 30_000,
  });
  const scheduledByOrderId = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const awaiting of awaitingQuery.data ?? []) {
      if (awaiting.orderTiming === "SCHEDULED") {
        map.set(awaiting.id, awaiting.scheduledTo ?? null);
      }
    }
    return map;
  }, [awaitingQuery.data]);

  const orders = listQuery.data?.data ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 30));

  const { can } = usePermissions();
  const canPrintKitchen = can("document.print_kitchen");
  const canPrintBar = can("document.print_bar");
  const canAutoPrint = canPrintKitchen || canPrintBar;
  // Uma previa por vez: `documents.print.css` isola UMA `.print-area` por
  // impressao. Duas abertas juntas sairiam sobrepostas no mesmo papel.
  const printJob = printQueue[0] ?? null;

  useEffect(() => {
    if (!selectedOrderId && !detailClosed && orders[0]) {
      setSelectedOrderId(orders[0].id);
      return;
    }

    if (
      selectedOrderId &&
      orders.length > 0 &&
      !orders.some((order) => order.id === selectedOrderId) &&
      // Selecao vinda do badge de disputa sobrevive fora da pagina corrente:
      // o painel de detalhe carrega por id, nao pela lista — reverter para
      // orders[0] aqui tirava o card de disputa da tela com o prazo correndo.
      !disputeOrderIds.has(selectedOrderId)
    ) {
      setSelectedOrderId(orders[0].id);
    }
  }, [detailClosed, disputeOrderIds, orders, selectedOrderId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  /*
   * Impressao automatica da comanda do pedido de canal.
   *
   * A fonte e a consulta AMPLA que ja alimenta as metricas (200 pedidos do
   * periodo, sem filtro de status nem de origem) — assim um pedido aceito
   * aqui, aceito por outro operador ou aceito sozinho pelo aceite automatico
   * do servidor chega pelo mesmo caminho, e o realtime invalida a chave em
   * todo `order.*`. Usar a lista da esquerda seria pior: ela e paginada e
   * filtrada, e o pedido novo pode nascer fora da pagina que esta na tela.
   */
  useEffect(() => {
    const recent = metricsQuery.data?.data;
    if (!recent || !autoPrint) return;

    const nowTs = Date.now();
    // O rastro do APARELHO e relido a cada passada: uma segunda aba do mesmo
    // navegador pode ter impresso este pedido meio segundo atras, e um Set
    // congelado na montagem so descobriria isso no proximo F5 — duas comandas
    // identicas saindo da mesma impressora termica.
    const done = new Set([...printedRef.current, ...readAutoPrintDone()]);
    printedRef.current = done;
    const claims = pruneAutoPrintClaims(
      new Map([...claimsRef.current, ...readAutoPrintClaims()]),
      nowTs,
    );
    // A fila desta aba renova a propria reserva: enquanto a previa estiver
    // aberta aqui, nenhuma outra aba imprime o mesmo pedido — e se ESTA aba
    // morrer, a reserva vence e a comanda volta para a fila de alguem.
    for (const job of printQueue) {
      claims.set(job.orderId, nowTs + AUTO_PRINT_CLAIM_TTL_MS);
    }

    const fresh = planChannelAutoPrint({
      orders: recent,
      now: nowTs,
      watchingSince,
      done,
      claims,
      canPrintKitchen,
      canPrintBar,
    });
    for (const job of fresh) {
      claims.set(job.orderId, nowTs + AUTO_PRINT_CLAIM_TTL_MS);
    }
    claimsRef.current = claims;
    if (fresh.length > 0 || printQueue.length > 0) {
      writeAutoPrintClaims(claims);
    }
    if (fresh.length > 0) setPrintQueue((queue) => [...queue, ...fresh]);
  }, [
    autoPrint,
    canPrintBar,
    canPrintKitchen,
    metricsQuery.data,
    // O relogio de 30s tambem e o batimento das reservas: sem ele, a comanda
    // perdida num F5 so voltaria a fila quando chegasse dado novo.
    now,
    printQueue,
    watchingSince,
  ]);

  useEffect(() => {
    setPage(1);
    setDetailClosed(false);
  }, [
    filters.status,
    filters.origin,
    filters.tableId,
    filters.period,
    filters.lateOnly,
    filters.sort,
    deferredSearch,
  ]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["orders"] }),
      onRefreshOperation(),
    ]);
  }

  async function acceptChannelOrder() {
    if (!token || !selectedOrderId) return false;
    setReviewing(true);
    setMessage(null);
    try {
      await api.acceptChannelOrder(token, selectedOrderId);
      await refresh();
      setMessage(t("orders.review.acceptSuccess"));
      return true;
    } catch (error) {
      setMessage(getOrderErrorMessage(t, error));
      return false;
    } finally {
      setReviewing(false);
    }
  }

  async function rejectChannelOrder(reason: string, cancellationCode?: string) {
    if (!token || !selectedOrderId) return false;
    setReviewing(true);
    setMessage(null);
    try {
      await api.rejectChannelOrder(token, selectedOrderId, {
        reason,
        cancellationCode,
      });
      await refresh();
      setMessage(t("orders.review.rejectSuccess"));
      return true;
    } catch (error) {
      setMessage(getOrderErrorMessage(t, error));
      return false;
    } finally {
      setReviewing(false);
    }
  }

  async function cancelOrder(reason: string) {
    if (!token || !selectedOrderId) return false;

    setCancelling(true);
    setMessage(null);

    try {
      await api.cancelOrder(token, selectedOrderId, { reason });
      await refresh();
      setMessage(t("orders.center.cancelSuccess"));
      return true;
    } catch (error) {
      setMessage(getOrderErrorMessage(t, error));
      return false;
    } finally {
      setCancelling(false);
    }
  }

  if (!canView) {
    return (
      <section className="commerce-v2 commerce-v2--orders orders-access-state">
        <strong>{t("orders.center.restricted")}</strong>
        <span>{t("orders.center.restrictedBody")}</span>
      </section>
    );
  }

  return (
    <section className="commerce-v2 commerce-v2--orders orders-center">
      <header className="orders-center-header">
        <div>
          <span>{t("orders.center.kicker")}</span>
          <h2>{t("orders.center.title")}</h2>
        </div>
        <div className="orders-head-actions">
          {/* Badge de disputa: cor do iFood de proposito — e uma pendencia DO
              parceiro, com prazo do parceiro. Clicar abre o pedido em disputa
              com o prazo mais curto. */}
          {openDisputes.length > 0 && (
            <button
              className="orders-dispute-badge"
              onClick={() => {
                const target =
                  openDisputes.find((item) => item.orderId) ?? null;
                if (target?.orderId) {
                  setSelectedOrderId(target.orderId);
                  setDetailClosed(false);
                }
              }}
            >
              <Handshake size={14} />
              {t("orders.center.disputes", { count: openDisputes.length })}
              {nearestDisputeDeadline && (
                <span>
                  {t("orders.center.disputeDeadline", {
                    time: formatOrderTime(nearestDisputeDeadline),
                  })}
                </span>
              )}
            </button>
          )}
          {/* Interruptor DO APARELHO: quem imprime e o navegador ligado na
              impressora. Uma chave de filial faria o notebook do dono abrir
              dialogo de impressao a cada pedido do iFood. */}
          {canAutoPrint && (
            <label
              className="orders-autoprint"
              title={t("orders.center.autoPrint.hint")}
            >
              <input
                type="checkbox"
                checked={autoPrint}
                aria-describedby="orders-autoprint-hint"
                onChange={(event) => {
                  const next = event.target.checked;
                  setAutoPrint(next);
                  writeAutoPrintEnabled(next);
                  // Ligar o interruptor recomeca a contagem: o backlog do
                  // turno nao pode virar papel so porque alguem ligou agora.
                  if (next) {
                    const from = Date.now();
                    setWatchingSince(from);
                    writeAutoPrintSince(from);
                  }
                  setMessage(
                    t(
                      next
                        ? "orders.center.autoPrint.enabled"
                        : "orders.center.autoPrint.disabled",
                    ),
                  );
                }}
              />
              <Printer size={14} aria-hidden="true" />
              <span>{t("orders.center.autoPrint.label")}</span>
              {/* O aviso "so neste aparelho" nao cabe no cabecalho, mas
                  precisa existir para quem le a tela por leitor de tela — o
                  `title` sozinho nao e anunciado de forma confiavel. */}
              <span className="sr-only" id="orders-autoprint-hint">
                {t("orders.center.autoPrint.hint")}
              </span>
            </label>
          )}
          {canCreate && (
            <button
              className="orders-new-delivery"
              onClick={() => setNewOrderStep("intake")}
            >
              <Plus size={16} /> {t("orders.center.newOrder")}
            </button>
          )}
          <span
            className={realtimeActive ? "orders-live is-active" : "orders-live"}
          >
            <i />
            {realtimeActive
              ? t("orders.center.liveOn")
              : t("orders.center.liveOff")}
          </span>
        </div>
      </header>

      {/* A previa que abre sozinha precisa se explicar: sem esta faixa o
          operador so ve um dialogo de impressao surgir do nada. A fila anda
          quando a previa fecha — uma comanda por vez. */}
      {printJob && (
        <div className="orders-autoprint-job" role="status">
          <Printer size={14} aria-hidden="true" />
          <span>
            {t("orders.center.autoPrint.printing", {
              count: printQueue.length,
            })}
          </span>
          <PrintButton
            key={printJob.ticketId}
            load={(printToken) =>
              printJob.isBar
                ? api.documents.barTicket(printToken, printJob.ticketId)
                : api.documents.kitchenTicket(printToken, printJob.ticketId)
            }
            escposPath={
              printJob.isBar
                ? `bar-ticket/${printJob.ticketId}`
                : `kitchen-ticket/${printJob.ticketId}`
            }
            reference={{
              type: printJob.isBar ? "bar-ticket" : "kitchen-ticket",
              id: printJob.ticketId,
            }}
            permission={
              printJob.isBar ? "document.print_bar" : "document.print_kitchen"
            }
            autoOpen
            onClosed={({ impresso }) => {
              const remaining = printQueue.slice(1);
              // Carimbo DEPOIS da previa, nunca no enfileiramento: o carimbo
              // antecipado era persistido no mesmo instante em que o trabalho
              // so entrava na fila, entao um F5 (ou uma previa que ninguem
              // fechou) descartava em silencio comandas que nunca sairam.
              //
              // E CARIMBO SO COM PAPEL. Ate 09/08/2026 este bloco rodava em
              // QUALQUER fechamento — Esc, X ou clique no fundo. Fechar a
              // previa sem imprimir gravava `done`, que e permanente, e o
              // planejador nunca mais oferecia aquele pedido NESTE aparelho:
              // comanda de delivery perdida em silencio, com o relogio de SLA
              // do parceiro correndo. O proprio cabecalho de
              // `channel-auto-print.js` descreve esse modo de falha como o que
              // a separacao done/claims existe para impedir — o consumidor e
              // que nao honrava a distincao.
              //
              // Quando NAO imprimiu, nao gravamos nada: nem `done`, nem a
              // baixa do `claim`. O claim tem validade de 2 minutos
              // (AUTO_PRINT_CLAIM_TTL_MS), entao o pedido volta a fila sozinho
              // dentro da janela de 15 minutos — que e exatamente o caminho de
              // recuperacao que aquele modulo desenhou.
              if (
                podeCarimbarImpressao({
                  impresso,
                  aindaNaFila: remaining.some(
                    (next) => next.orderId === printJob.orderId,
                  ),
                })
              ) {
                printedRef.current.add(printJob.orderId);
                writeAutoPrintDone(printedRef.current);
                claimsRef.current.delete(printJob.orderId);
                writeAutoPrintClaims(claimsRef.current);
              }
              setPrintQueue(remaining);
            }}
            label={t("orders.center.autoPrint.open")}
            variant="chip"
          />
        </div>
      )}

      {newOrderStep === "intake" && token && (
        <NewOrderIntakeModal
          token={token}
          onClose={(created) => {
            setNewOrderStep(null);
            if (created) setMessage(t("orders.center.createSuccess"));
          }}
          onOpenFloor={() => {
            setNewOrderStep(null);
            onGoToFloor();
          }}
          canOpenDelivery={canCreateDelivery}
          onOpenDelivery={() => setNewOrderStep("delivery")}
        />
      )}

      {newOrderStep === "delivery" && token && (
        <NewDeliveryModal
          token={token}
          onClose={(created) => {
            setNewOrderStep(null);
            if (created) {
              setMessage(t("orders.center.deliveryCreated"));
            }
          }}
        />
      )}

      <OrdersToolbar
        filters={filters}
        tables={tables}
        refreshing={listQuery.isFetching}
        onChange={(next) => setFilters((current) => ({ ...current, ...next }))}
        onRefresh={() => void refresh()}
      />

      <OrdersMetrics orders={metricsQuery.data?.data ?? []} now={now} />

      <div className="orders-workspace">
        <div className="orders-list-panel">
          <div className="orders-list-heading">
            <strong>{t("orders.center.ordersCount", { count: total })}</strong>
            <span>
              {t("orders.center.pageOf", { page, total: totalPages })}
            </span>
          </div>

          <OrdersList
            orders={orders}
            selectedOrderId={selectedOrderId}
            now={now}
            loading={listQuery.isLoading}
            scheduledByOrderId={scheduledByOrderId}
            onSelect={(orderId) => {
              setSelectedOrderId(orderId);
              setDetailClosed(false);
            }}
          />

          {totalPages > 1 && (
            <div className="orders-pagination">
              <button
                disabled={page <= 1}
                onClick={() => setPage((current) => current - 1)}
              >
                {t("orders.center.previous")}
              </button>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((current) => current + 1)}
              >
                {t("orders.center.next")}
              </button>
            </div>
          )}
        </div>

        <OrderDetailPanel
          token={token}
          order={(detailQuery.data as Order | undefined) ?? null}
          loading={detailQuery.isLoading}
          canCancel={canCancel}
          cancelling={cancelling}
          canReview={canReview}
          canSignalReady={canSignalReady}
          reviewing={reviewing}
          onAccept={acceptChannelOrder}
          onReject={rejectChannelOrder}
          onCancel={cancelOrder}
          onOpenTable={onOpenTable}
          onGoToKitchen={onGoToKitchen}
          onGoToBar={onGoToBar}
          onGoToBilling={onGoToBilling}
          onClose={() => {
            setSelectedOrderId(null);
            setDetailClosed(true);
          }}
        />
      </div>

      {message && (
        <div className="orders-message" role="status">
          {message}
          <button onClick={() => setMessage(null)}>×</button>
        </div>
      )}
    </section>
  );
}
