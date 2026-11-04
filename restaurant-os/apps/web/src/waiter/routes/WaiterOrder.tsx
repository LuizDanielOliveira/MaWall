import { DialogPresence } from "../../ui/dialog-presence";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Minus,
  Plus,
  Search,
  Trash2,
  WifiOff,
  XCircle,
} from "lucide-react";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/use-auth";
import {
  api,
  ApiError,
  type Order,
  type OrderItem,
  type Product,
  type ProductModifierGroup,
  type RestaurantTable,
  type TableSession,
} from "../../lib/api";
import { haptic } from "../../lib/haptics";
import { stationBlocksSale } from "../../lib/product-station-sale";
import { blockingModifierGroups } from "../../lib/waiter-modifier-gate";
import {
  createWaiterDraftCommands,
  rememberWaiterProduct,
  waiterSearchText,
} from "../../lib/waiter-draft-commands";
import { getActiveFormatting } from "../../ui/formatters";
import {
  executeOfflineMutation,
  OFFLINE_QUEUE_NETWORK_MODE,
  isNetworkError,
  offlineQueueSnapshot,
  offlineQueueScopeFor,
  type QueuedMutation,
  useOfflineQueue,
} from "../offline-queue";
import {
  ModifierSheet,
  type ChosenModifier,
} from "../components/ModifierSheet";
import {
  money,
  openSessionOf,
  useSessionDetail,
  useWaiterTables,
} from "../waiter-data";
import { useWaiterDemo } from "../waiter-demo-data";

type QuantityChange = {
  item: OrderItem;
  revision: number;
  next: number;
};

export function WaiterOrder() {
  const { t } = useTranslation();
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const locale = getActiveFormatting().locale;
  const { demoMode } = useWaiterDemo();
  const canCreateOrder = Boolean(user?.permissions.includes("order.create"));
  const canAddItem = Boolean(user?.permissions.includes("order.item.add"));
  const canCancelItem = Boolean(
    user?.permissions.includes("order.item.cancel"),
  );
  const canSendOrder = Boolean(
    user?.permissions.includes("order.send_to_kitchen"),
  );
  const offlineScope = useMemo(() => offlineQueueScopeFor(user), [user]);
  const offline = useOfflineQueue(offlineScope);
  const queryClient = useQueryClient();

  const {
    data: tables,
    isPending: tablesPending,
    isFetching: tablesFetching,
    isError: tablesError,
    refetch: refetchTables,
  } = useWaiterTables();
  const table = (tables ?? []).find((candidate) => candidate.id === tableId);
  const session = table ? openSessionOf(table) : null;
  const {
    data: detail,
    dataUpdatedAt: detailUpdatedAt,
    isLoading: detailLoading,
    refetch: refetchDetail,
  } = useSessionDetail(session?.id);
  const retiredDraftsRef = useRef(new Set<string>());
  const draftOrder =
    detail?.orders?.find(
      (order) =>
        order.status === "DRAFT" && !retiredDraftsRef.current.has(order.id),
    ) ?? null;
  const compactDraftOrder =
    session?.orders?.find(
      (order) =>
        order.status === "DRAFT" && !retiredDraftsRef.current.has(order.id),
    ) ?? null;
  // O rascunho criado nesta tela precisa continuar sendo um alvo conhecido
  // mesmo se a rede cair logo depois: sem ele, um item que ENTROU na fila fica
  // sem painel, sem contador e sem faixa — o garcom nao ve sinal nenhum e
  // relanca o pedido. O servidor volta a mandar a verdade no primeiro refetch.
  const [createdDraftId, setCreatedDraftId] = useState<string | null>(null);
  const draftOrderId =
    draftOrder?.id ?? compactDraftOrder?.id ?? createdDraftId;
  const draftItems = useMemo(
    () => (draftOrder?.items ?? []).filter((item) => item.status === "DRAFT"),
    [draftOrder?.items],
  );

  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const cartRef = useRef<HTMLDetailsElement>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [productErrors, setProductErrors] = useState<Record<string, string>>(
    {},
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [sendReceipt, setSendReceipt] = useState<{
    orderId: string;
    queued: boolean;
    stations: string[];
  } | null>(null);
  /** Id capturado no DISPARO do envio; `onSuccess` nunca re-deriva o alvo. */
  const sendTargetRef = useRef("");
  const verifyingQueuedSendRef = useRef<string | null>(null);
  const [recentProductIds, setRecentProductIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const parsed = JSON.parse(
        window.localStorage.getItem("ros-waiter-recent-products") ?? "[]",
      );
      return Array.isArray(parsed)
        ? parsed
            .filter((id): id is string => typeof id === "string")
            .slice(0, 8)
        : [];
    } catch {
      return [];
    }
  });
  const requestedProductsRef = useRef(new Set<string>());
  const [requestedProducts, setRequestedProducts] = useState<Set<string>>(
    new Set(),
  );
  const modifierLoadingRef = useRef(false);
  const [loadingModifiers, setLoadingModifiers] = useState(false);
  const draftTargetRef = useRef<string | null>(draftOrderId);
  draftTargetRef.current = draftOrderId;
  const [commandState, setCommandState] = useState({
    pending: 0,
    exclusive: false,
  });
  const commandsRef = useRef<ReturnType<
    typeof createWaiterDraftCommands
  > | null>(null);
  commandsRef.current ??= createWaiterDraftCommands(setCommandState);
  const commands = commandsRef.current;
  const [quantityShadow, setQuantityShadow] = useState<Record<string, number>>(
    {},
  );
  const quantityShadowRef = useRef<Record<string, number>>({});
  const quantityRevisionRef = useRef(0);
  const pendingQuantityRef = useRef(new Map<string, number>());
  // PATCH usa quantidade absoluta. Serializar por tela preserva 1->2->3 tanto
  // online (respostas fora de ordem) quanto offline (ordem de enfileiramento).
  const [pending, setPending] = useState<{
    product: Product;
    groups: ProductModifierGroup[];
  } | null>(null);

  const {
    data: categories,
    isError: categoriesError,
    refetch: refetchCategories,
  } = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.categories(token ?? ""),
    enabled: Boolean(token && !demoMode),
  });
  const {
    data: products,
    isLoading,
    isError: productsError,
    isSuccess: productsLoaded,
    refetch: refetchProducts,
  } = useQuery({
    queryKey: ["products"],
    queryFn: () => api.products(token ?? "", { isActive: true }),
    enabled: Boolean(token && !demoMode),
  });

  const refreshOrder = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["tables"] });
    void queryClient.invalidateQueries({
      queryKey: ["table-session-detail", session?.id],
    });
    void queryClient.invalidateQueries({
      queryKey: ["bill", "session", session?.id],
    });
  }, [queryClient, session?.id]);

  const seedConfirmedOrder = (order: Order) => {
    const merge = <T extends { id: string }>(orders: T[] = []) =>
      orders.some((current) => current.id === order.id)
        ? orders.map((current) => (current.id === order.id ? order : current))
        : [...orders, order];
    queryClient.setQueryData<TableSession>(
      ["table-session-detail", session?.id],
      (current) =>
        current ? { ...current, orders: merge(current.orders) } : current,
    );
    queryClient.setQueryData<RestaurantTable[]>(["tables"], (current) =>
      current?.map((candidate) =>
        candidate.id === tableId
          ? {
              ...candidate,
              sessions: candidate.sessions?.map((active) =>
                active.id === session?.id
                  ? { ...active, orders: merge(active.orders) }
                  : active,
              ),
            }
          : candidate,
      ),
    );
  };

  const commitQuantityShadow = useCallback((next: Record<string, number>) => {
    quantityShadowRef.current = next;
    setQuantityShadow(next);
  }, []);

  // Mantem a intencao local enquanto o servidor ainda mostra a quantidade
  // anterior. Quando a consulta alcanca a intencao (ou remove o item), a
  // sombra deixa de ser necessaria.
  useEffect(() => {
    const next = { ...quantityShadowRef.current };
    let changed = false;
    for (const [itemId, intendedQuantity] of Object.entries(next)) {
      if (pendingQuantityRef.current.has(itemId)) continue;
      const serverItem = draftItems.find((item) => item.id === itemId);
      if (!serverItem || serverItem.quantity === intendedQuantity) {
        delete next[itemId];
        changed = true;
      }
    }
    if (changed) commitQuantityShadow(next);
  }, [commitQuantityShadow, draftItems]);

  const pendingDraftMutationCount = useMemo(() => {
    if (!draftOrderId) return 0;
    const prefix = `/orders/${draftOrderId}/`;
    return offline.pending.filter((entry) => entry.spec.path.startsWith(prefix))
      .length;
  }, [draftOrderId, offline.pending]);
  const queuedQuantities = useMemo(
    () =>
      projectQueuedQuantities(
        offline.pending,
        draftOrderId,
        draftItems.map((item) => item.id),
      ),
    [draftItems, draftOrderId, offline.pending],
  );
  /**
   * Linhas OTIMISTAS das adicoes que estao na fila.
   *
   * O carrinho e montado de `draftItems` (verdade do servidor) e
   * `projectQueuedQuantities` so projeta paths de item que JA existe. A rota de
   * adicao nao tem itemId, entao um item lancado sem rede ficava invisivel: o
   * garcom via a lista igual, achava que o toque nao pegou e tocava de novo —
   * nova chave de idempotencia, item duplicado na conta do cliente.
   *
   * A chave de render e o id da ENTRADA na fila, nao um id de item. Nome e
   * preco saem do catalogo ja carregado; produto fora do cache cai em texto
   * generico e preco zero, nunca num `find(...)!`.
   */
  const queuedAddLines = useMemo(() => {
    if (!draftOrderId) return [];
    const addPath = `/orders/${draftOrderId}/items`;
    return offline.pending
      .filter(
        (entry) => entry.spec.method === "POST" && entry.spec.path === addPath,
      )
      .map((entry) => {
        const body = entry.spec.body;
        const productId =
          body &&
          typeof body === "object" &&
          "productId" in body &&
          typeof body.productId === "string"
            ? body.productId
            : null;
        const product = productId
          ? (products ?? []).find((candidate) => candidate.id === productId)
          : undefined;
        return {
          entryId: entry.id,
          name: product?.name ?? t("waiter.common.itemFallback"),
          priceCents: product?.priceCents ?? 0,
        };
      });
  }, [draftOrderId, offline.pending, products, t]);
  const sessionOrderIds = useMemo(
    () =>
      Array.from(
        new Set(
          [...(session?.orders ?? []), ...(detail?.orders ?? [])].map(
            (order) => order.id,
          ),
        ),
      ),
    [detail?.orders, session?.orders],
  );
  const queuedSendOrderId = findQueuedSend(offline.pending, [
    ...sessionOrderIds,
    draftOrderId,
    sendReceipt?.orderId,
    sendTargetRef.current || null,
  ]);
  const [sendQueueFenceOrderId, setSendQueueFenceOrderId] = useState<
    string | null
  >(() => queuedSendOrderId);
  const sendQueueFenceRef = useRef(sendQueueFenceOrderId);
  if (queuedSendOrderId) sendQueueFenceRef.current = queuedSendOrderId;
  const previousPendingDraftCount = useRef(pendingDraftMutationCount);
  const sendQueuedForSession = Boolean(
    queuedSendOrderId || sendQueueFenceOrderId || sendQueueFenceRef.current,
  );
  const queuedSendPending = Boolean(
    sendReceipt?.queued &&
    offline.pending.some(
      (entry) =>
        entry.spec.path === `/orders/${sendReceipt.orderId}/send` &&
        entry.spec.method === "PATCH",
    ),
  );

  /**
   * Le a fila no instante do gesto, nao o snapshot do ultimo render.
   *
   * O kernel persiste a entrada de `/send` antes de resolver a mutacao. Entre
   * essa resolucao e o proximo paint, os handlers do DOM ainda podem carregar
   * o render anterior, com botoes aparentemente ativos. Consultar o store aqui
   * fecha essa janela; `sendQueuedForSession` continua sendo a fonte reativa
   * que bloqueia e explica os controles, inclusive depois de um reload. A
   * cerca so cai depois de uma leitura canonica; se essa leitura falhar, uma
   * revalidacao posterior (`dataUpdatedAt`) tenta a confirmacao novamente.
   */
  const currentSessionHasQueuedSend = () =>
    Boolean(sendQueueFenceRef.current) ||
    hasQueuedSend(offlineQueueSnapshot(offlineScope).pending, [
      ...sessionOrderIds,
      draftTargetRef.current,
      sendTargetRef.current || null,
    ]);

  useEffect(() => {
    const previous = previousPendingDraftCount.current;
    previousPendingDraftCount.current = pendingDraftMutationCount;
    if (previous > 0 && pendingDraftMutationCount === 0) {
      // Replay concluido ou enviado a dead-letter: abandona a previsao e le a
      // verdade do servidor antes de permitir novos calculos relativos.
      commitQuantityShadow({});
      refreshOrder();
    }
  }, [commitQuantityShadow, pendingDraftMutationCount, refreshOrder]);

  useEffect(() => {
    if (!queuedSendOrderId) return;
    sendQueueFenceRef.current = queuedSendOrderId;
    setSendQueueFenceOrderId((current) =>
      current === queuedSendOrderId ? current : queuedSendOrderId,
    );
  }, [queuedSendOrderId]);

  useEffect(() => {
    const orderId = sendQueueFenceOrderId ?? sendQueueFenceRef.current;
    if (
      !orderId ||
      queuedSendPending ||
      queuedSendOrderId ||
      offline.flushing ||
      verifyingQueuedSendRef.current === orderId
    ) {
      return;
    }

    // A remocao da fila pode significar aplicacao ou rejeicao. Somente o
    // estado canonico da sessao decide qual recibo a interface deve mostrar.
    verifyingQueuedSendRef.current = orderId;
    void refetchDetail()
      .then((result) => {
        if (result.isError || !result.data) return;

        const replayedOrder = result.data.orders?.find(
          (order) => order.id === orderId,
        );
        if (
          !replayedOrder ||
          replayedOrder.status === "DRAFT" ||
          replayedOrder.status === "CANCELLED"
        ) {
          haptic("error");
          setNotice(null);
          setSendReceipt((current) =>
            current?.orderId === orderId ? null : current,
          );
          setError(t("waiter.order.errors.sendReplayRejected"));
        } else {
          const stations = Array.from(
            new Set(
              (replayedOrder.kitchenTickets ?? [])
                .map((ticket) => ticket.kitchenStation?.name)
                .filter((name): name is string => Boolean(name)),
            ),
          );
          haptic("success");
          setError(null);
          setNotice(null);
          setSendReceipt({ orderId, queued: false, stations });
        }
        sendQueueFenceRef.current = null;
        setSendQueueFenceOrderId(null);
      })
      .finally(() => {
        verifyingQueuedSendRef.current = null;
      });
  }, [
    offline.flushing,
    detailUpdatedAt,
    queuedSendOrderId,
    queuedSendPending,
    refetchDetail,
    sendQueueFenceOrderId,
    t,
  ]);

  const mutationError = (fallback: string) => (err: unknown) => {
    haptic("error");
    setError(
      err &&
        typeof err === "object" &&
        "code" in err &&
        err.code === "WAITER_DRAFT_BUSY"
        ? t("waiter.order.savingChanges")
        : err instanceof ApiError
          ? err.message
          : fallback,
    );
  };

  /**
   * Alvo obrigatorio das mutacoes do rascunho.
   *
   * Aqui morava `draftOrder!.id`. Com o painel renderizado tambem durante
   * `detailLoading`, um toque em "Cancelar pedido" antes de o detalhe chegar
   * avaliava a assercao sobre null: TypeError sincrono, capturado pelo
   * react-query e traduzido para "Nao foi possivel cancelar" — a causa real
   * (ainda carregando) nunca era dita e o operador repetia o toque. Falhar com
   * a mensagem VERDADEIRA e o minimo; `mutationError` ja prefere `err.message`
   * quando o erro e ApiError.
   */
  const requireDraftOrderId = (): string => {
    if (!draftOrderId) {
      throw new ApiError(t("waiter.order.loadingDraft"), 0, null);
    }
    return draftOrderId;
  };

  const addItem = useMutation({
    networkMode: OFFLINE_QUEUE_NETWORK_MODE,
    mutationFn: async (input: {
      productId: string;
      modifiers?: ChosenModifier[];
      notes?: string;
    }) =>
      commands.run(async () => {
        let orderId = draftTargetRef.current;
        if (!orderId) {
          try {
            // Criar um pedido offline exigiria um ID gerado no cliente e um
            // protocolo de reconciliacao. Sem isso, falhamos de forma explicita
            // em vez de fingir que um recurso sem alvo entrou na fila.
            const created = await api.createOrder(token ?? "", session!.id);
            orderId = created.id;
            draftTargetRef.current = created.id;
            setCreatedDraftId(created.id);
          } catch (err) {
            if (isNetworkError(err)) {
              throw new ApiError(
                t("waiter.order.errors.startDraftOnline"),
                0,
                null,
              );
            }
            throw err;
          }
        }

        // O resumo e o que o garcom LE se o servidor recusar o item no replay
        // (produto esgotado enquanto a fila esperava rede): "1x Picanha · Mesa
        // 12", em vez de um contador anonimo. Nunca leva observacao do cliente.
        //
        // E NUNCA LEVA IDENTIFICADOR CRU. Ate 03/09/2026 o fallback era
        // `input.productId`: com o cardapio local ainda nao carregado, um UUID
        // ia para a faixa do garcom — contra o invariante do proprio kernel, que
        // recusa dado bruto no resumo. Rotulo generico diz menos e nao mente.
        const produto = (products ?? []).find(
          (candidate) => candidate.id === input.productId,
        );
        const result = await executeOfflineMutation<Order>(
          token ?? "",
          offlineScope,
          "waiter.offline.addItem",
          {
            path: `/orders/${orderId}/items`,
            method: "POST",
            body: {
              productId: input.productId,
              quantity: 1,
              modifiers: input.modifiers,
              notes: input.notes,
            },
          },
          {
            summary: t("waiter.offline.summary.addItem", {
              product:
                produto?.name ?? t("waiter.offline.summary.unknownProduct"),
              table: table?.name ?? table?.code ?? "",
            }),
          },
        );
        if (!result.queued) seedConfirmedOrder(result.value);
        return result;
      }),
    onSuccess: (result, variables) => {
      haptic("confirm");
      setError(null);
      setProductErrors((current) => {
        const next = { ...current };
        delete next[variables.productId];
        return next;
      });
      setPending((current) =>
        current?.product.id === variables.productId ? null : current,
      );
      // A adicao era a UNICA das cinco mutacoes da tela que nao olhava
      // `result.queued`. Sem nomear o evento no momento do toque, o unico
      // sinal era um contador anonimo mais abaixo — e o garcom tocava de novo.
      setNotice(result.queued ? t("waiter.order.addQueued") : null);
      const productId = variables.productId;
      if (productId) {
        setRecentProductIds((current) =>
          rememberWaiterProduct(current, productId, {
            setItem: (key, value) => window.localStorage.setItem(key, value),
          }),
        );
      }
      refreshOrder();
    },
    onError: (err, input) => {
      mutationError(t("waiter.order.errors.add"))(err);
      setProductErrors((current) => ({
        ...current,
        [input.productId]:
          err instanceof ApiError ? err.message : t("waiter.order.errors.add"),
      }));
    },
  });

  async function onTapProduct(product: Product) {
    if (
      requestedProductsRef.current.has(product.id) ||
      commands.snapshot().exclusive ||
      modifierLoadingRef.current ||
      currentSessionHasQueuedSend()
    )
      return;
    setError(null);
    setProductErrors((current) => {
      const next = { ...current };
      delete next[product.id];
      return next;
    });
    if (demoMode) {
      haptic("warning");
      setNotice(t("waiter.demo.readOnly"));
      return;
    }
    requestedProductsRef.current.add(product.id);
    setRequestedProducts(new Set(requestedProductsRef.current));
    let hasModifierLookup = false;
    try {
      if (product.modifierGroups?.length === 0) {
        await addItem.mutateAsync({ productId: product.id });
        return;
      }
      hasModifierLookup = true;
      modifierLoadingRef.current = true;
      setLoadingModifiers(true);
      const groups = (
        await queryClient.fetchQuery({
          queryKey: ["product-modifier-groups", product.id],
          queryFn: () => api.productModifierGroups(token ?? "", product.id),
          staleTime: 5 * 60_000,
          // Sem cache, a falta de rede deve recusar este produto e liberar o
          // rascunho; uma consulta pausada manteria todos os botoes bloqueados.
          networkMode: "always",
          retry: false,
        })
      )
        .filter((g) => g.modifierGroup.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      modifierLoadingRef.current = false;
      setLoadingModifiers(false);
      hasModifierLookup = false;
      // A resposta do toque JA traz as opcoes de cada grupo, entao da para
      // decidir aqui, sem nenhuma requisicao nova, se este produto e
      // vendavel. Abrir a folha com um grupo obrigatorio sem opcao ativa
      // entregava um "Adicionar" desabilitado para sempre e nenhuma
      // explicacao: o produto simplesmente nao saia, e o garcom nao sabia por
      // que. Nomear o grupo transforma o beco num recado para o gerente.
      const blocked = blockingModifierGroups(groups);
      if (blocked.length > 0) {
        haptic("warning");
        setNotice(
          t("waiter.order.modifierGroupEmpty", { name: blocked.join(", ") }),
        );
        return;
      }
      if (groups.length === 0) {
        await addItem.mutateAsync({ productId: product.id });
      } else {
        setPending({ product, groups });
      }
    } catch (err) {
      mutationError(
        t(
          hasModifierLookup
            ? "waiter.order.errors.modifiers"
            : "waiter.order.errors.add",
        ),
      )(err);
    } finally {
      if (hasModifierLookup) {
        modifierLoadingRef.current = false;
        setLoadingModifiers(false);
      }
      requestedProductsRef.current.delete(product.id);
      setRequestedProducts(new Set(requestedProductsRef.current));
    }
  }

  const sendOrder = useMutation({
    networkMode: OFFLINE_QUEUE_NETWORK_MODE,
    mutationFn: () => {
      if (modifierLoadingRef.current)
        return Promise.reject(new Error(t("waiter.order.loadingOptions")));
      return commands.finish(async () => {
        const orderId = requireDraftOrderId();
        // `onSuccess` roda com as options do render MAIS RECENTE. Se o detalhe
        // revalidar e o rascunho sumir entre o toque e a resposta, ler
        // `draftOrder!.id` la dentro lancaria — e o react-query reportaria um
        // envio BEM-SUCEDIDO como "Falha ao enviar", fazendo o garcom reenviar.
        sendTargetRef.current = orderId;
        const result = await executeOfflineMutation<Order>(
          token ?? "",
          offlineScope,
          "waiter.offline.sendOrder",
          {
            path: `/orders/${orderId}/send`,
            method: "PATCH",
            body: { note: t("waiter.reasons.orderSent") },
          },
          {
            summary: t("waiter.offline.summary.sendOrder", {
              table: table?.name ?? table?.code ?? "",
            }),
          },
        );
        if (!result.queued) {
          retiredDraftsRef.current.add(orderId);
          seedConfirmedOrder(result.value);
          draftTargetRef.current = null;
          setCreatedDraftId(null);
        }
        return result;
      });
    },
    onSuccess: (result) => {
      setError(null);
      if (result.queued) {
        haptic("confirm");
        setNotice(t("waiter.order.sendQueued"));
        setSendReceipt({
          orderId: sendTargetRef.current,
          queued: true,
          stations: [],
        });
        refreshOrder();
        return;
      }
      haptic("success");
      const stations = Array.from(
        new Set(
          (result.value.kitchenTickets ?? [])
            .map((ticket) => ticket.kitchenStation?.name)
            .filter((name): name is string => Boolean(name)),
        ),
      );
      setNotice(null);
      setSendReceipt({
        orderId: result.value.id,
        queued: false,
        stations,
      });
      refreshOrder();
    },
    onError: mutationError(t("waiter.order.errors.send")),
  });

  const cancelOrder = useMutation({
    networkMode: OFFLINE_QUEUE_NETWORK_MODE,
    mutationFn: () => {
      if (modifierLoadingRef.current)
        return Promise.reject(new Error(t("waiter.order.loadingOptions")));
      return commands.finish(() =>
        executeOfflineMutation<Order>(
          token ?? "",
          offlineScope,
          "waiter.offline.cancelOrder",
          {
            path: `/orders/${requireDraftOrderId()}/cancel`,
            method: "PATCH",
            body: { reason: t("waiter.reasons.draftCancelled") },
          },
        ),
      );
    },
    onSuccess: (result) => {
      if (result.queued) {
        haptic("confirm");
        setError(null);
        setNotice(t("waiter.order.cancelQueued"));
        refreshOrder();
        return;
      }
      refreshOrder();
      navigate(`/tables/${tableId}`);
    },
    onError: mutationError(t("waiter.order.errors.cancel")),
  });

  const changeQuantity = useMutation({
    networkMode: OFFLINE_QUEUE_NETWORK_MODE,
    mutationFn: ({ item, next }: QuantityChange) => {
      const orderId = requireDraftOrderId();
      return commands.run(async () => {
        const result = await executeOfflineMutation<Order>(
          token ?? "",
          offlineScope,
          next <= 0 ? "waiter.offline.cancelItem" : "waiter.offline.updateItem",
          next <= 0
            ? {
                path: `/orders/${orderId}/items/${item.id}/cancel`,
                method: "PATCH",
                body: { reason: t("waiter.reasons.itemRemoved") },
              }
            : {
                path: `/orders/${orderId}/items/${item.id}`,
                method: "PATCH",
                body: { quantity: next },
              },
        );
        if (!result.queued) seedConfirmedOrder(result.value);
        return result;
      });
    },
    onSuccess: refreshOrder,
    onError: (err, change) => {
      mutationError(
        t(
          change.next <= 0
            ? "waiter.order.errors.removeItem"
            : "waiter.order.errors.quantity",
        ),
      )(err);
    },
    onSettled: (_result, _error, change) => {
      if (pendingQuantityRef.current.get(change.item.id) !== change.revision)
        return;
      pendingQuantityRef.current.delete(change.item.id);
      // A previous tap may also have failed. Restore confirmed/queued data,
      // never an earlier optimistic intention, and retain newer taps in flight.
      const shadow = { ...quantityShadowRef.current };
      delete shadow[change.item.id];
      commitQuantityShadow(shadow);
    },
  });

  // A verdade do servidor manda assim que ela chega: o id local so existe para
  // cobrir a janela entre criar o rascunho e o primeiro refetch.
  useEffect(() => {
    if (draftOrder?.id || compactDraftOrder?.id) setCreatedDraftId(null);
  }, [compactDraftOrder?.id, draftOrder?.id]);

  /**
   * O recibo fala de UMA rodada.
   *
   * Enviada a primeira rodada, o cliente pede mais uma cerveja e o garcom toca
   * no produto sem sair da tela: o item entra num rascunho NOVO e aparece no
   * painel, mas a barra "Enviar para preparo" nao existia mais, porque
   * `sendReceipt` continuava preenchido. A cozinha nunca recebia a segunda
   * rodada e nada na tela dizia que era preciso voltar para a mesa e reentrar.
   *
   * Quando o servidor abre outro rascunho, o recibo deixou de ser verdade: nem
   * pode esconder o envio da rodada seguinte, nem pode dizer "enviado" sobre
   * itens que ninguem recebeu. A fila offline e a EXCECAO — la o rascunho ainda
   * e o mesmo pedido, e apagar o recibo enfileirado derrubaria
   * `queuedSendPending` e mataria a reconciliacao canonica, escondendo uma
   * rejeicao do replay. Por isso o recibo em fila so morre na reconciliacao.
   */
  useEffect(() => {
    if (!sendReceipt || sendReceipt.queued) return;
    if (draftOrderId && draftOrderId !== sendReceipt.orderId) {
      setSendReceipt(null);
      setNotice(t("waiter.order.nextRoundOpen"));
    }
  }, [draftOrderId, sendReceipt, t]);

  const quantityFor = (item: OrderItem) =>
    quantityShadow[item.id] ?? queuedQuantities[item.id] ?? item.quantity;
  const cartItems = draftItems.filter((item) => quantityFor(item) > 0);
  const cartCount =
    cartItems.reduce((sum, item) => sum + quantityFor(item), 0) +
    queuedAddLines.length;
  const cartTotal =
    cartItems.reduce(
      (sum, item) => sum + itemTotal(item, quantityFor(item)),
      0,
    ) + queuedAddLines.reduce((sum, line) => sum + line.priceCents, 0);
  const cancelQueued = Boolean(
    draftOrderId &&
    offline.pending.some(
      (entry) => entry.spec.path === `/orders/${draftOrderId}/cancel`,
    ),
  );

  const queueQuantityChange = (item: OrderItem, delta: number) => {
    if (commands.snapshot().exclusive || currentSessionHasQueuedSend()) return;
    const previous =
      quantityShadowRef.current[item.id] ??
      queuedQuantities[item.id] ??
      item.quantity;
    const next = Math.max(0, previous + delta);
    if (next === previous) return;
    const revision = ++quantityRevisionRef.current;
    pendingQuantityRef.current.set(item.id, revision);
    commitQuantityShadow({
      ...quantityShadowRef.current,
      [item.id]: next,
    });
    changeQuantity.mutate({ item, revision, next });
  };

  const visibleProducts = useMemo(() => {
    const term = waiterSearchText(deferredSearch);
    const catalog: Product[] = demoMode
      ? [
          {
            id: "demo-product-1",
            tenantId: "demo",
            branchId: "demo",
            categoryId: null,
            kitchenStationId: null,
            type: "SIMPLE",
            sku: null,
            name: t("waiter.demo.productMain"),
            description: t("waiter.demo.productMainDetail"),
            imageUrl: null,
            priceCents: 3490,
            costCents: 0,
            preparationTimeMinutes: 18,
            isActive: true,
            isAvailable: true,
            // Ordem da vitrine: a demo lista os tres na sequencia escrita aqui,
            // e nao em ordem alfabetica — o mesmo criterio do link publico.
            sortOrder: 0,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
          {
            id: "demo-product-2",
            tenantId: "demo",
            branchId: "demo",
            categoryId: null,
            kitchenStationId: null,
            type: "SIMPLE",
            sku: null,
            name: t("waiter.demo.productDrink"),
            description: null,
            imageUrl: null,
            priceCents: 890,
            costCents: 0,
            preparationTimeMinutes: 2,
            isActive: true,
            isAvailable: true,
            sortOrder: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
          {
            id: "demo-product-3",
            tenantId: "demo",
            branchId: "demo",
            categoryId: null,
            kitchenStationId: null,
            type: "SIMPLE",
            sku: null,
            name: t("waiter.demo.productSoldOut"),
            description: null,
            imageUrl: null,
            priceCents: 2290,
            costCents: 0,
            preparationTimeMinutes: 12,
            isActive: true,
            isAvailable: false,
            sortOrder: 2,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ]
      : (products ?? []);
    return catalog
      .filter((p) => !categoryId || p.categoryId === categoryId)
      .filter((p) => !term || waiterSearchText(p.name).includes(term))
      .sort(
        (a, b) =>
          Number(isSoldOut(a)) - Number(isSoldOut(b)) ||
          a.name.localeCompare(b.name, locale),
      );
  }, [products, categoryId, deferredSearch, demoMode, locale, t]);

  const recentProducts = useMemo(
    () =>
      recentProductIds
        .map((id) => visibleProducts.find((product) => product.id === id))
        .filter((product): product is Product => Boolean(product))
        .slice(0, 4),
    [recentProductIds, visibleProducts],
  );

  /**
   * UM motivo para a vitrine inteira estar cinza, com PRECEDENCIA.
   *
   * O `disabled` do botao de produto acumulava seis causas sem relacao entre
   * si, e nenhuma delas chegava ao garcom: ele via todos os produtos cinzas,
   * concluia que o app travou e ligava para o suporte. Uma faixa unica dizendo
   * "sem permissao" seria pior que o silencio quando a causa real e o detalhe
   * ainda carregando ou um cancelamento na fila — mentira e defeito de classe
   * 2. Por isso a ordem aqui e explicita (fila > carregando > permissao) e o
   * `disabled` de cada botao passa a DERIVAR deste motivo, nunca o contrario.
   *
   * `detailLoading` NAO ganha faixa: ele dura um frame e uma caixa que nasce e
   * morre acima do cardapio e exatamente o deslocamento que o orcamento de CLS
   * documentado mais abaixo pagou para matar. Esse caso ja e dito, sem custo de
   * layout, dentro da caixa de altura fixa do painel do rascunho.
   *
   * Esgotado fica de fora de proposito: e por produto, e o proprio card ja diz.
   */
  const catalogBlockReason = commandState.exclusive
    ? t("waiter.order.finishingDraft")
    : sendQueuedForSession
      ? t(
          queuedSendOrderId
            ? "waiter.order.queuedBody"
            : "waiter.order.loadingDraft",
        )
      : cancelQueued
        ? t("waiter.order.blocked.cancelQueued")
        : detailLoading
          ? null
          : !canAddItem
            ? t("waiter.order.blocked.noPermission")
            : !draftOrderId && !canCreateOrder
              ? t("waiter.order.blocked.noOrderPermission")
              : null;
  const catalogBlocked =
    commandState.exclusive ||
    loadingModifiers ||
    sendQueuedForSession ||
    cancelQueued ||
    detailLoading ||
    !canAddItem ||
    (!draftOrderId && !canCreateOrder);

  /**
   * TRES portas, nao uma.
   *
   * O guard antigo era `tablesLoading && !table` seguido de `!session`, e
   * conflacia "ainda nao carregou" com "mesa sem sessao". Logo depois de abrir
   * a mesa o garcom era levado para ca antes de a lista voltar do servidor, lia
   * o cache antigo e recebia "Abra a mesa antes de lancar pedidos" — o oposto
   * do que ele acabara de fazer. Pior: com `isLoading && !data` (que em
   * react-query v5 nunca dispara em refetch de fundo) uma falha de leitura
   * tambem virava a mesma frase, sem nenhum caminho de volta.
   *
   * Agora: carregando diz que esta carregando; falha de leitura diz que falhou
   * e oferece nova tentativa; e so o silencio confirmado do servidor autoriza
   * afirmar que a mesa nao tem atendimento aberto.
   */
  if (!session && (tablesPending || tablesFetching)) {
    return (
      <div className="wt-page">
        <div className="wt-empty" role="status">
          {t("waiter.tables.loading")}
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="wt-page">
        <div className="wt-backbar">
          <button
            className="wt-iconbtn"
            aria-label={t("waiter.detail.backAria")}
            onClick={() => navigate(`/tables/${tableId}`)}
          >
            <ArrowLeft size={20} />
          </button>
          <h1>{t("waiter.order.title")}</h1>
        </div>
        {tablesError ? (
          <div className="wt-empty wt-empty-error" role="alert">
            <span>{t("waiter.order.tablesUnavailable")}</span>
            <button
              type="button"
              className="wt-btn"
              onClick={() => void refetchTables()}
            >
              {t("waiter.shell.retry")}
            </button>
          </div>
        ) : (
          <div className="wt-empty">{t("waiter.order.openFirst")}</div>
        )}
      </div>
    );
  }

  return (
    <div className="wt-page wt-page-cart">
      <div className="wt-order-toolbar">
        <div className="wt-backbar">
          <button
            className="wt-iconbtn"
            aria-label={t("waiter.detail.backAria")}
            onClick={() => navigate(`/tables/${tableId}`)}
          >
            <ArrowLeft size={20} />
          </button>
          <h1>{t("waiter.order.header", { code: table?.code })}</h1>
        </div>

        <div className="wt-search">
          <Search size={18} />
          <input
            inputMode="search"
            aria-label={t("waiter.order.searchAria")}
            placeholder={t("waiter.order.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="wt-chips">
          <button
            type="button"
            className={`wt-chip ${categoryId === null ? "is-active" : ""}`}
            aria-pressed={categoryId === null}
            onClick={() => setCategoryId(null)}
          >
            {t("waiter.order.allCategories")}
          </button>
          {(categories ?? [])
            .filter((c) => c.isActive)
            .map((c) => (
              <button
                key={c.id}
                type="button"
                className={`wt-chip ${categoryId === c.id ? "is-active" : ""}`}
                aria-pressed={categoryId === c.id}
                onClick={() => setCategoryId(c.id)}
              >
                {c.name}
              </button>
            ))}
        </div>
      </div>

      {error && (
        <div className="wt-toast-error" role="alert" aria-live="assertive">
          {error}
        </div>
      )}
      {notice && (
        <div className="wt-toast-info" role="status">
          {(sendReceipt?.queued || cancelQueued) && <WifiOff size={16} />}
          {notice}
        </div>
      )}
      {pendingDraftMutationCount > 0 && (
        <div className="wt-order-sync-note" role="status">
          <WifiOff size={15} />
          {t("waiter.order.pendingSync", {
            count: pendingDraftMutationCount,
          })}
        </div>
      )}
      {/*
        AQUI MORAVA UMA FAIXA "Sincronizando o rascunho da mesa...", e ela era o
        deslocamento que sobrava nesta tela.

        A correcao anterior (711def0c, na tela de MESAS) reservou o painel do
        rascunho para ele nao empurrar o cardapio — ver o comentario logo abaixo.
        Mas esqueceu o que ficava ACIMA do painel: esta faixa de ~38px nascia
        dentro do root JA PRONTO (`.wt-page-cart`), num frame, e morria no
        seguinte, quando o detalhe da sessao chegava. Ao morrer ela puxava para
        cima o painel do rascunho E a lista inteira de produtos.

        Ela nao virou CSS (`display:none` em `.wt-order-sync-note`) de proposito:
        a MESMA classe carrega o aviso da fila offline, oito linhas acima, que
        precisa continuar visivel.

        Medido em waiter-360, seis rodadas por braco: COM a faixa 0,0833 /
        0,0649 / 0,0833 / 0,0693 / 0,0649 / 0,0833; SEM ela 0,0292 / 0,0228 /
        0,0292. E bimodal, nao deterministico — o mesmo carregamento cai em dois
        regimes conforme a segunda onda de rede chegue antes ou depois da
        primeira pintura. Nos dois regimes o teto de 0,1 ja estava sendo
        cumprido: isto e FOLGA, nao desbloqueio. A folga importa porque 0,0833 e
        83% do orcamento, e uma linha a mais no cardapio reprovaria.

        A informacao fica dentro da revisao do rascunho, cuja abertura agora e
        explicita. Atualizacoes de rede nao expandem o painel sobre o cardapio.
      */}
      {isLoading && (
        <div className="wt-empty">{t("waiter.order.loadingMenu")}</div>
      )}

      {/*
        O painel do rascunho aparece assim que a tela abre, e nao so quando o
        pedido chega da rede: ele fica ACIMA do cardapio, entao nascer depois
        empurrava a lista inteira de produtos para baixo com o dedo do garcom ja
        a caminho do botao. E deslocamento de layout nao pedido — o que o
        orcamento de CLS mede.
      */}
      <details
        className="wt-panel wt-cart-panel wt-cart-review"
        ref={cartRef}
        id="wt-current-order"
        onToggle={(event) => setCartOpen(event.currentTarget.open)}
      >
        <summary>
          <strong>{t("waiter.order.reviewDraft")}</strong>
          <span>
            {t("waiter.common.items", { count: cartCount })} ·{" "}
            {money(cartTotal)}
          </span>
          <ChevronDown size={17} aria-hidden="true" />
        </summary>
        <div className="wt-cart-review-body">
          {cartItems.length === 0 && queuedAddLines.length === 0 ? (
            /*
              O estado de sincronizacao permanece dentro da revisao. O resumo
              do rascunho ocupa o mesmo espaco enquanto os itens carregam.

              `role="status"` NAO esta preservando um anuncio antigo: a faixa que
              saiu daqui nascia com o texto ja dentro dela, e leitor de tela so
              anuncia live region quando o texto MUDA depois de a regiao existir.
              Ou seja, aquele anuncio provavelmente nunca aconteceu. O que esta
              caixa faz e novo e melhor: ela nasce dizendo "sincronizando" e
              TROCA para "rascunho vazio" quando o pedido chega — e essa troca e
              a chegada do rascunho, que e exatamente o que vale anunciar.
            */
            <p className="wt-hint" role="status">
              {detailLoading
                ? t("waiter.order.loadingDraft")
                : t("waiter.order.draftEmpty")}
            </p>
          ) : (
            <div className="wt-cart-list">
              {cartItems.map((item) => {
                const displayedQuantity = quantityFor(item);
                return (
                  <div key={item.id} className="wt-cart-item">
                    <div>
                      <strong>
                        {displayedQuantity}x{" "}
                        {item.product?.name ?? t("waiter.common.itemFallback")}
                      </strong>
                      <span>{money(itemTotal(item, displayedQuantity))}</span>
                    </div>
                    <div className="wt-cart-quantity">
                      <button
                        type="button"
                        disabled={
                          sendQueuedForSession ||
                          cancelQueued ||
                          commandState.exclusive ||
                          (displayedQuantity <= 1
                            ? !canCancelItem
                            : !canAddItem)
                        }
                        onClick={() => queueQuantityChange(item, -1)}
                        aria-label={t("waiter.order.decreaseAria", {
                          name:
                            item.product?.name ??
                            t("waiter.common.itemFallback"),
                        })}
                      >
                        <Minus size={14} />
                      </button>
                      <strong>{displayedQuantity}</strong>
                      <button
                        type="button"
                        disabled={
                          sendQueuedForSession ||
                          cancelQueued ||
                          commandState.exclusive ||
                          !canAddItem
                        }
                        onClick={() => queueQuantityChange(item, 1)}
                        aria-label={t("waiter.order.increaseAria", {
                          name:
                            item.product?.name ??
                            t("waiter.common.itemFallback"),
                        })}
                      >
                        <Plus size={14} />
                      </button>
                      <button
                        type="button"
                        className="is-remove"
                        disabled={
                          sendQueuedForSession ||
                          cancelQueued ||
                          commandState.exclusive ||
                          !canCancelItem
                        }
                        onClick={() =>
                          queueQuantityChange(item, -displayedQuantity)
                        }
                        aria-label={t("waiter.order.removeAria")}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
              {/*
                Adicoes que estao na FILA. Elas nao tem itemId no servidor,
                entao os controles de quantidade e a lixeira ficam fora: um
                PATCH sobre id inexistente viraria dead-letter no flush. A
                linha existe para o garcom VER que o toque pegou — nada mais.
              */}
              {queuedAddLines.map((line) => (
                <div
                  key={line.entryId}
                  className="wt-cart-item is-queued"
                  data-queued="true"
                >
                  <div>
                    <strong>1x {line.name}</strong>
                    <span>{money(line.priceCents)}</span>
                  </div>
                  <span className="wt-cart-queued-tag">
                    <WifiOff size={14} />
                    {t("waiter.order.itemQueued")}
                  </span>
                </div>
              ))}
            </div>
          )}
          {canCancelItem && (
            <button
              type="button"
              className="wt-link-danger"
              disabled={
                !draftOrderId ||
                detailLoading ||
                commandState.pending > 0 ||
                loadingModifiers ||
                cancelOrder.isPending ||
                sendQueuedForSession ||
                cancelQueued
              }
              onClick={() => {
                if (
                  commands.snapshot().pending > 0 ||
                  modifierLoadingRef.current ||
                  currentSessionHasQueuedSend()
                ) {
                  return;
                }
                if (window.confirm(t("waiter.order.cancelConfirm"))) {
                  cancelOrder.mutate();
                }
              }}
            >
              <XCircle size={17} />
              {cancelOrder.isPending
                ? t("waiter.order.cancellingOrder")
                : t("waiter.order.cancelOrder")}
            </button>
          )}
        </div>
      </details>

      <div className="wt-order-save-status" role="status" aria-live="polite">
        {commandState.pending > 0 || loadingModifiers ? (
          <>
            <Loader2
              size={14}
              className="wt-saving-spinner"
              aria-hidden="true"
            />
            {t(
              loadingModifiers
                ? "waiter.order.loadingOptions"
                : "waiter.order.savingChanges",
            )}
          </>
        ) : null}
      </div>

      {recentProducts.length > 0 && !search && categoryId === null && (
        <section className="wt-recent-products">
          <div className="wt-section-title">
            <strong>{t("waiter.order.recent")}</strong>
            <span>{t("waiter.order.recentDetail")}</span>
          </div>
          <div>
            {recentProducts.map((product) => (
              <button
                key={product.id}
                type="button"
                disabled={
                  isSoldOut(product) ||
                  requestedProducts.has(product.id) ||
                  catalogBlocked
                }
                onClick={() => onTapProduct(product)}
              >
                <Plus size={15} />
                <span>{product.name}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/*
        QUATRO estados, nao um `.map` mudo. Tenant recem-provisionado (200 com
        lista vazia) e /products falhando produziam a MESMA area em branco:
        busca, chips e nada abaixo. Os estados vivem DENTRO da lista de
        produtos, e nao numa caixa nova acima dela, porque um bloco que nasce e
        morre entre frames acima do cardapio e exatamente o deslocamento que o
        comentario de orcamento de CLS logo acima pagou para matar.

        A ordem importa: erro primeiro (a query pode falhar com cache antigo),
        depois "filial sem cardapio" — que so pode ser afirmado com
        `isSuccess`, porque com a query DESABILITADA (token ainda nulo, ou modo
        demonstracao) `isLoading` e `isError` sao ambos false e `data` e
        undefined; o par negado mentiria "sem produtos cadastrados" para uma
        requisicao que nunca correu. Por fim, o filtro sem resultado.
      */}
      {catalogBlockReason && (
        <p className="wt-blocked-reason" role="status">
          {catalogBlockReason}
        </p>
      )}

      <div
        className="wt-products wt-product-list"
        aria-busy={search !== deferredSearch}
      >
        {!demoMode && (productsError || categoriesError) && (
          <div className="wt-empty wt-empty-error" role="alert">
            <span>{t("waiter.order.catalogError")}</span>
            <button
              type="button"
              className="wt-btn"
              onClick={() => {
                void refetchProducts();
                void refetchCategories();
              }}
            >
              {t("waiter.shell.retry")}
            </button>
          </div>
        )}
        {!demoMode &&
          !productsError &&
          productsLoaded &&
          (products ?? []).length === 0 && (
            <div className="wt-empty" role="status">
              {t("waiter.order.catalogEmpty")}
            </div>
          )}
        {/* A requisicao ainda nao correu (sem token) — nunca "sem produtos". */}
        {!demoMode && !productsError && !productsLoaded && !isLoading && (
          <div className="wt-empty" role="status">
            {t("waiter.order.loadingMenu")}
          </div>
        )}
        {visibleProducts.length === 0 &&
          (demoMode || (productsLoaded && (products ?? []).length > 0)) && (
            <div className="wt-empty wt-empty-action" role="status">
              <span>{t("waiter.order.noResults")}</span>
              <button
                type="button"
                className="wt-btn"
                onClick={() => {
                  setSearch("");
                  setCategoryId(null);
                }}
              >
                {t("waiter.order.clearFilters")}
              </button>
            </div>
          )}
        {visibleProducts.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`wt-product ${isSoldOut(p) ? "is-sold-out" : ""}`}
            disabled={
              isSoldOut(p) || requestedProducts.has(p.id) || catalogBlocked
            }
            onClick={() => onTapProduct(p)}
          >
            {p.imageUrl && (
              <span className="wt-product-media" aria-hidden="true">
                <img src={p.imageUrl} alt="" loading="lazy" />
              </span>
            )}
            <span className="wt-product-copy">
              <strong className="wt-product-name">{p.name}</strong>
              {p.description && <small>{p.description}</small>}
              <span>{money(p.priceCents)}</span>
              {productErrors[p.id] && (
                <small className="wt-product-error" role="status">
                  {productErrors[p.id]}
                </small>
              )}
            </span>
            <span className="wt-product-add">
              {isSoldOut(p) ? (
                t("waiter.order.soldOut")
              ) : requestedProducts.has(p.id) ? (
                <Loader2
                  className="wt-saving-spinner"
                  size={18}
                  aria-label={t("waiter.order.savingChanges")}
                />
              ) : (
                <Plus size={18} />
              )}
            </span>
          </button>
        ))}
      </div>

      {sendReceipt && (
        <section
          className={`wt-order-receipt ${
            sendReceipt.queued ? "is-queued" : "is-sent"
          }`}
          role="status"
          aria-live="polite"
        >
          {sendReceipt.queued ? (
            <WifiOff size={24} />
          ) : (
            <CheckCircle2 size={24} />
          )}
          <div>
            <strong>
              {sendReceipt.queued
                ? t("waiter.order.queuedTitle")
                : t("waiter.order.sentTitle")}
            </strong>
            <span>
              {sendReceipt.queued
                ? t("waiter.order.queuedBody")
                : sendReceipt.stations.length > 0
                  ? t("waiter.order.sentStations", {
                      stations: sendReceipt.stations.join(" · "),
                    })
                  : t("waiter.order.sentBody")}
            </span>
          </div>
          <button type="button" onClick={() => navigate(`/tables/${tableId}`)}>
            {t("waiter.order.backToTable")}
          </button>
        </section>
      )}

      {/*
        Cinto e suspensorio do recibo de rodada: protege a janela entre a
        chegada do rascunho novo e o efeito acima, e mantem o bloqueio de duplo
        envio enquanto a fila roda (no caso enfileirado o recibo aponta para o
        MESMO rascunho, entao a barra continua escondida). `cartCount > 0`
        implica rascunho existente, entao a condicao nova nunca abre um envio
        sem alvo.
      */}
      {cartCount > 0 &&
        (!sendReceipt || sendReceipt.orderId !== draftOrderId) && (
          <div className="wt-cartbar">
            <button
              type="button"
              className="wt-cartbar-info"
              aria-expanded={cartOpen}
              aria-controls="wt-current-order"
              onClick={() => {
                if (!cartRef.current) return;
                cartRef.current.open = true;
                cartRef.current.scrollIntoView({
                  block: "start",
                  behavior: window.matchMedia(
                    "(prefers-reduced-motion: reduce)",
                  ).matches
                    ? "instant"
                    : "smooth",
                });
                cartRef.current
                  .querySelector("summary")
                  ?.focus({ preventScroll: true });
              }}
            >
              <span>
                {/*
                O botao ja fica bloqueado enquanto ha alteracao na fila — e
                isso esta certo, envio offline nao existe. O que faltava era
                DIZER por que. Barra sem explicacao vira "o app travou".
              */}
                {pendingDraftMutationCount > 0
                  ? t("waiter.order.sendWaitingSync", {
                      count: pendingDraftMutationCount,
                    })
                  : commandState.pending > 0
                    ? t("waiter.order.savingChanges")
                    : t("waiter.order.reviewDraft")}
              </span>
              <strong>
                {t("waiter.common.items", { count: cartCount })} ·{" "}
                {money(cartTotal)}
              </strong>
            </button>
            <button
              type="button"
              className="wt-btn wt-btn-primary"
              disabled={
                sendOrder.isPending ||
                loadingModifiers ||
                commandState.pending > 0 ||
                pendingDraftMutationCount > 0 ||
                demoMode ||
                !canSendOrder
              }
              onClick={() => sendOrder.mutate()}
            >
              {sendOrder.isPending
                ? t("waiter.order.sending")
                : t("waiter.order.send")}
            </button>
          </div>
        )}

      <DialogPresence>{pending && (
        <ModifierSheet
          product={pending.product}
          groups={pending.groups}
          busy={
            commandState.exclusive ||
            sendQueuedForSession ||
            requestedProducts.has(pending.product.id)
          }
          /*
            O erro do "Adicionar" precisa nascer DENTRO da folha.
            Encaminha-lo ao toast da pagina (ou ao toast global do design
            system, cujo z-index e 120) o enterra sob o backdrop do modal: a
            folha continuava aberta, o botao voltava a habilitar e nenhuma
            mensagem aparecia. O erro e associado ao produto desta folha;
            outra inclusao ou alteracao de quantidade nao pode sobrescreve-lo.
          */
          error={productErrors[pending.product.id] ?? null}
          onClose={() => setPending(null)}
          onConfirm={(mods, notes) => {
            const productId = pending.product.id;
            if (
              requestedProductsRef.current.has(productId) ||
              commands.snapshot().exclusive ||
              currentSessionHasQueuedSend()
            )
              return;
            requestedProductsRef.current.add(productId);
            setRequestedProducts(new Set(requestedProductsRef.current));
            void addItem
              .mutateAsync({ productId, modifiers: mods, notes })
              .catch(() => {
                /* onError keeps the sheet and its actionable error visible. */
              })
              .finally(() => {
                requestedProductsRef.current.delete(productId);
                setRequestedProducts(new Set(requestedProductsRef.current));
              });
          }}
        />
      )}</DialogPresence>
    </div>
  );
}

/** Esgotado no toque do garcom: pausado, ou a praca nao deixa vender. */
function isSoldOut(product: Product) {
  return !product.isAvailable || stationBlocksSale(product);
}

function itemTotal(item: OrderItem, quantity = item.quantity) {
  const currentTotal = item.totalCents ?? item.unitPriceCents * item.quantity;
  if (item.quantity <= 0) return item.unitPriceCents * quantity;
  return Math.round((currentTotal / item.quantity) * quantity);
}

function hasQueuedSend(
  queue: readonly QueuedMutation[],
  orderIds: readonly (string | null | undefined)[],
) {
  return Boolean(findQueuedSend(queue, orderIds));
}

function findQueuedSend(
  queue: readonly QueuedMutation[],
  orderIds: readonly (string | null | undefined)[],
) {
  const targets = new Set(
    orderIds.filter((orderId): orderId is string => Boolean(orderId)),
  );
  if (targets.size === 0) return null;
  for (const entry of queue) {
    if (entry.spec.method !== "PATCH") continue;
    for (const orderId of targets) {
      if (entry.spec.path === `/orders/${orderId}/send`) return orderId;
    }
  }
  return null;
}

function projectQueuedQuantities(
  queue: readonly QueuedMutation[],
  orderId: string | null,
  itemIds: readonly string[],
): Record<string, number> {
  if (!orderId) return {};
  const projected: Record<string, number> = {};

  // Percorre na ordem de replay: a ultima intencao valida para cada item e a
  // quantidade que deve alimentar o proximo delta, inclusive apos reload.
  for (const entry of queue) {
    for (const itemId of itemIds) {
      const itemPath = `/orders/${orderId}/items/${itemId}`;
      if (entry.spec.path === `${itemPath}/cancel`) {
        projected[itemId] = 0;
        continue;
      }
      if (entry.spec.path !== itemPath) continue;
      const body = entry.spec.body;
      if (
        body &&
        typeof body === "object" &&
        "quantity" in body &&
        typeof body.quantity === "number" &&
        Number.isInteger(body.quantity) &&
        body.quantity >= 0
      ) {
        projected[itemId] = body.quantity;
      }
    }
  }

  return projected;
}
