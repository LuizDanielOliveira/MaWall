import "./substrate.css";
import { useSectionPortalTarget } from "../../lib/section-portals";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateDeliveryQueries } from "../../realtime/delivery-query-invalidation";
import {
  Bike,
  Check,
  ClipboardCopy,
  FileText,
  Loader2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type ChannelDriverRequest,
  type ChannelExternalOrderGap,
  type ChannelShippingQuote,
  type DeliveryDto,
} from "../../lib/api";
import {
  formatBrazilPhone,
  suggestExternalOrderAddress,
  type ExternalOrderForm,
} from "../../lib/external-order-address";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { useDialogClosing } from "../../ui/dialog-presence-context";
import { applyPressOrigin } from "../../ui/press-origin";
import { brl } from "./geo-sim";

/**
 * SOB DEMANDA — chamar um entregador do iFood para uma entrega NOSSA.
 *
 * O pedido nasceu no nosso canal (link publico, balcao, telefone) e o iFood
 * so entra como logistica. Quatro verdades que esta tela nao pode arredondar:
 *
 *  1. COTACAO ANTES DE CONFIRMAR. Preco e prazo aparecem em portugues claro,
 *     com validade — ninguem chama entregador as cegas e descobre a taxa na
 *     fatura. Cotacao vencida NAO pode virar solicitacao: o `quoteId` expira e
 *     o parceiro recusa.
 *  2. REGISTRAR O PEDIDO NAO E TER ENTREGADOR. Uma entrega que nasceu aqui nao
 *     existe do lado do iFood; antes de pedir entregador e preciso CRIAR o
 *     pedido la. Isso e um passo com nome proprio na tela: quando ele acontece
 *     e ninguem pega a corrida, o operador precisa saber que o pedido existe no
 *     iFood mesmo sem motoboy — senao ele registra o MESMO pedido de novo.
 *  3. O 202 NAO E ENTREGADOR. `REQUESTED` significa "procurando"; so o evento
 *     REQUEST_DRIVER_SUCCESS promove para `ASSIGNED`. Pintar o 202 de verde
 *     faria a loja prometer ao cliente um entregador que talvez nao venha.
 *  4. CANCELAR O ENTREGADOR NAO CANCELA O PEDIDO. O texto do botao diz isso,
 *     porque a confusao aqui custa a venda inteira.
 *
 * O link de rastreio existe para ser MANDADO ao cliente — por isso ele e
 * copiavel em um clique, e nao um texto para transcrever no WhatsApp.
 *
 * O FORMULARIO DE ENDERECO nao e burocracia inventada aqui: o parceiro cobra
 * rua, numero, cidade, UF e CEP em campos separados (cada um provado por um 400
 * da sonda) e a entrega guarda uma linha de texto so. Alguem tem de separar, e
 * esse alguem e o dono — a tela sugere a partir da linha livre, ele confere e
 * salva. Adivinhar sem confirmacao mandaria o entregador para o numero errado.
 */

const QUOTE_EXPIRY_TICK_MS = 1_000;

/**
 * Motivos de indisponibilidade que sabemos nomear; o resto sai cru.
 *
 * A LISTA NAO E INVENTADA AQUI: ela e o vocabulario que
 * `ChannelShippingService.quote()` realmente devolve em `{unavailable, reason}`
 * — `ADAPTER_WITHOUT_SHIPPING` do proprio servico, `QUOTE_MALFORMED` /
 * `QUOTE_WITHOUT_ID` / `NO_COVERAGE` / `ORDER_STATUS_INVALID` de
 * `normalizeQuote`, os codigos do adapter (`IFOOD_*`) repassados por
 * `shippingErrorCode`, e `CHANNEL_SHIPPING_PROVIDER_ERROR` como default.
 *
 * Nomear motivo que ninguem emite e pior que nao nomear: hoje o caso mais
 * comum e o 403 do modulo Sob Demanda ainda nao homologado, que chega como
 * `IFOOD_SHIPPING_FORBIDDEN`. Com um mapa desalinhado o operador lia a sigla
 * crua na tela enquanto a explicacao em portugues ficava inalcancavel no
 * catalogo.
 */
const KNOWN_UNAVAILABLE_REASONS = new Set([
  // Servico (channel-shipping.service.ts).
  "ADAPTER_WITHOUT_SHIPPING",
  "CHANNEL_SHIPPING_PROVIDER_ERROR",
  // normalizeQuote (channel-shipping.service.ts).
  "NO_COVERAGE",
  "ORDER_STATUS_INVALID",
  "QUOTE_MALFORMED",
  "QUOTE_WITHOUT_ID",
  // Adapter (ifood.adapter.ts, caminho da cotacao).
  "IFOOD_SHIPPING_FORBIDDEN",
  "IFOOD_QUOTE_INVALID",
  "IFOOD_QUOTE_COORDINATES_INVALID",
  "IFOOD_QUOTE_FAILED",
  "IFOOD_QUOTE_MALFORMED",
  "IFOOD_QUOTE_WITHOUT_ID",
  // Credencial: a cotacao pede token antes de falar com o parceiro.
  "IFOOD_CREDENTIALS_DISABLED",
  "IFOOD_AUTH_FAILED",
  "IFOOD_AUTH_INVALID",
  "IFOOD_SECRET_INVALID",
]);

/**
 * `code` tipado do 4xx do backend -> chave de texto.
 *
 * A distincao que este mapa carrega e a unica que evita DOIS motoboys no mesmo
 * endereco: `CHANNEL_SHIPPING_REQUEST_REFUSED` prova que ninguem foi
 * mobilizado (o operador pode despachar a propria equipe), enquanto
 * `CHANNEL_SHIPPING_REQUEST_UNCONFIRMED` significa efeito DESCONHECIDO — o
 * backend deixa a linha em REQUESTED de proposito porque pode haver entregador
 * a caminho. Um texto unico ("nao foi possivel solicitar") afirmaria, no caso
 * UNCONFIRMED, exatamente o contrario da verdade.
 *
 * A mesma separacao vale um degrau antes, no REGISTRO do pedido:
 * `EXTERNAL_ORDER_REFUSED` prova que nenhum pedido foi criado no iFood;
 * `EXTERNAL_ORDER_UNCONFIRMED` significa que PODE existir um pedido la sem que
 * o id tenha chegado aqui — e ai "tentar de novo" duplicaria o cliente na loja.
 */
const SHIPPING_ERROR_KEYS: Record<string, string> = {
  CHANNEL_SHIPPING_REQUEST_UNCONFIRMED: "requestUnconfirmed",
  CHANNEL_SHIPPING_REQUEST_REFUSED: "requestRefused",
  CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE: "requestAlreadyLive",
  CHANNEL_SHIPPING_OWN_COURIER_ASSIGNED: "requestOwnCourier",
  CHANNEL_SHIPPING_QUOTE_EXPIRED: "quoteExpired",
  CHANNEL_SHIPPING_QUOTE_MISMATCH: "requestQuoteMismatch",
  CHANNEL_SHIPPING_QUOTE_REQUIRED: "requestQuoteRequired",
  CHANNEL_SHIPPING_NO_CONNECTION: "requestNoConnection",
  CHANNEL_SHIPPING_DELIVERY_NOT_QUOTABLE: "requestNotQuotable",
  CHANNEL_SHIPPING_EXTERNAL_ORDER_INCOMPLETE: "externalIncomplete",
  CHANNEL_SHIPPING_EXTERNAL_ORDER_INVALID: "externalInvalid",
  CHANNEL_SHIPPING_EXTERNAL_ORDER_REFUSED: "externalRefused",
  CHANNEL_SHIPPING_EXTERNAL_ORDER_UNCONFIRMED: "externalUnconfirmed",
  CHANNEL_SHIPPING_EXTERNAL_ORDER_ALREADY_REGISTERED: "externalAlreadyDone",
  ADAPTER_WITHOUT_SHIPPING: "unavailable.ADAPTER_WITHOUT_SHIPPING",
  ADAPTER_WITHOUT_EXTERNAL_DELIVERY: "requestExternalDeliveryMissing",
};

/**
 * Marcas que `request()` grava em `failureReason` quando o parceiro nao
 * confirmou. Elas sobrevivem ao fechar/reabrir o painel — o estado de erro da
 * mutation nao — e por isso sao elas que decidem o texto do cartao.
 *
 * A do REGISTRO vem primeiro em toda comparacao porque ela COMECA com a outra:
 * testar a generica antes classificaria um registro sem confirmacao como
 * "pedido de entregador sem confirmacao", e o operador leria "aguarde o
 * entregador" quando o correto e "confira no Portal se o pedido foi criado".
 */
const UNCONFIRMED_MARKER = "RESPOSTA_NAO_CONFIRMADA";
const UNCONFIRMED_REGISTER_MARKER = "RESPOSTA_NAO_CONFIRMADA_REGISTRO";

/** Ordem em que os campos aparecem no formulario. */
const FORM_FIELDS: Array<{
  key: keyof ExternalOrderForm;
  gap: ChannelExternalOrderGap | null;
  span?: boolean;
  maxLength: number;
  inputMode?: "text" | "numeric" | "tel";
}> = [
  { key: "postalCode", gap: "POSTAL_CODE", maxLength: 9, inputMode: "numeric" },
  { key: "number", gap: "NUMBER", maxLength: 32 },
  { key: "street", gap: "STREET", span: true, maxLength: 191 },
  { key: "complement", gap: null, maxLength: 191 },
  // Bairro e OBRIGATORIO do lado do iFood e opcional do nosso: e o campo que
  // mais aparece vazio, e o unico que a entrega as vezes ja traz preenchido.
  { key: "district", gap: "DISTRICT", maxLength: 120 },
  { key: "city", gap: "CITY", maxLength: 120 },
  { key: "state", gap: "STATE", maxLength: 2 },
  { key: "phone", gap: "PHONE", span: true, maxLength: 20, inputMode: "tel" },
];

/**
 * Lacunas que o FORMULARIO resolve.
 *
 * As outras (`COORDINATES`, `ITEMS`, `ITEM_PRICE`, `MERCHANT_FEE`,
 * `CUSTOMER_NAME`) vem da entrega e do pedido interno — nao ha campo aqui que
 * as conserte, e oferecer um daria a impressao de que digitar resolve. Elas
 * aparecem como aviso com a instrucao real (corrigir a entrega, configurar o
 * endereco da loja).
 */
const FORM_GAPS = new Set<ChannelExternalOrderGap>([
  "STREET",
  "NUMBER",
  "DISTRICT",
  "CITY",
  "STATE",
  "POSTAL_CODE",
  "PHONE",
]);

function errorPayload(error: unknown): {
  code?: unknown;
  reason?: unknown;
  invalid?: unknown;
} | null {
  return error instanceof ApiError &&
    error.payload &&
    typeof error.payload === "object" &&
    !Array.isArray(error.payload)
    ? (error.payload as { code?: unknown; reason?: unknown; invalid?: unknown })
    : null;
}

/**
 * Os campos que o backend recusou por FORMATO ("SPP" no estado, telefone sem
 * DDD). Diferente de `missing`: aqui o dono digitou alguma coisa e ela nao
 * serve. Sem esta lista, o unico sinal seria o campo voltar sozinho ao valor
 * antigo — e ninguem le isso como "o que eu digitei foi recusado".
 */
function invalidGapsOf(error: unknown): ChannelExternalOrderGap[] {
  const invalid = errorPayload(error)?.invalid;
  return Array.isArray(invalid)
    ? invalid.filter(
        (gap): gap is ChannelExternalOrderGap => typeof gap === "string",
      )
    : [];
}

/** Chave completa do texto de erro, com o generico so como ultimo recurso. */
function shippingErrorKey(error: unknown, fallback: string): string {
  const payload = errorPayload(error);
  const code = typeof payload?.code === "string" ? payload.code : null;
  const mapped = code ? SHIPPING_ERROR_KEYS[code] : undefined;
  return `delivery.ifoodDriver.${mapped ?? fallback}`;
}

/**
 * O motivo CRU que o parceiro deu, quando o 4xx carrega um.
 *
 * O texto traduzido diz o que aconteceu ("o iFood recusou o registro"); o
 * motivo diz POR QUE ("ServiceAreaMismatch"). Engolir o segundo transformaria
 * um endereco fora de area em um mistero que so o suporte resolve.
 */
function shippingErrorReason(error: unknown): string | null {
  const reason = errorPayload(error)?.reason;
  return typeof reason === "string" && reason.trim() ? reason.trim() : null;
}

function quoteExpiryMs(quote: ChannelShippingQuote | null): number | null {
  if (!quote || quote.unavailable === true) return null;
  if (!quote.expiresAt) return null;
  const parsed = Date.parse(quote.expiresAt);
  return Number.isNaN(parsed) ? null : parsed;
}

/** O que sai do formulario para o backend: vazio volta a ser `null`. */
function draftPayload(form: ExternalOrderForm) {
  const entries = Object.entries(form) as Array<
    [keyof ExternalOrderForm, string]
  >;
  return Object.fromEntries(
    entries.map(([key, value]) => [key, value.trim() ? value.trim() : null]),
  ) as Record<keyof ExternalOrderForm, string | null>;
}

export function IfoodDriverModal({
  token,
  delivery,
  onClose,
  onState,
}: {
  token: string;
  delivery: DeliveryDto;
  onClose: () => void;
  onState: (status: ChannelDriverRequest["status"] | null) => void;
}) {
  const portalTarget = useSectionPortalTarget();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closing = useDialogClosing();
  useDialogLifecycle(dialogRef, onClose);
  // ORIGEM (Movimento Brasa): antes do primeiro quadro, o dialogo descobre
  // onde foi o toque que o abriu e escala a partir dali (a folha le
  // `--ros-origin-x/y`; sem toque recente, nasce do centro).
  useLayoutEffect(() => {
    if (dialogRef.current) applyPressOrigin(dialogRef.current);
  }, []);
  const [quote, setQuote] = useState<ChannelShippingQuote | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [editingAddress, setEditingAddress] = useState(false);

  const stateQuery = useQuery({
    queryKey: ["channel-shipping", "request", delivery.id],
    queryFn: () => api.channelDriverRequest(token, delivery.id),
    enabled: Boolean(token) && !closing,
  });
  const state = stateQuery.data ?? null;

  /**
   * O que falta para REGISTRAR o pedido no iFood.
   *
   * Leitura propria, feita ao ABRIR o painel: o buraco precisa aparecer antes
   * do clique em confirmar. Descobrir que falta o CEP dentro da mensagem de
   * erro do confirmar transforma um preenchimento de dez segundos em uma
   * tentativa frustrada com o cliente na linha.
   */
  const externalQuery = useQuery({
    queryKey: ["channel-shipping", "external-order", delivery.id],
    queryFn: () => api.channelExternalOrder(token, delivery.id),
    enabled: Boolean(token) && !closing,
  });
  const requirement = externalQuery.data ?? null;

  // `refetch` e estavel no react-query v5; usar `stateQuery` inteiro na lista
  // de dependencias recriaria o intervalo a cada render (o objeto da query
  // muda de identidade sempre) e a sondagem viraria uma rajada.
  const refetchState = stateQuery.refetch;
  const refetchExternal = externalQuery.refetch;
  // `REQUESTED` e o unico estado que muda sozinho (o parceiro responde por
  // evento). Sondar os outros seria bater na API para reler o que ja sabemos.
  const searching = state?.status === "REQUESTED";
  useEffect(() => {
    if (!searching || closing) return;
    const timer = setInterval(() => void refetchState(), 15_000);
    return () => clearInterval(timer);
  }, [searching, refetchState, closing]);

  // O pai guarda o ultimo estado conhecido para pintar a pilula na linha. O
  // ref evita depender da identidade do callback (que o pai recria a cada
  // render): sem ele o efeito reexecutaria em loop com o proprio setState.
  const reportedStatus = useRef<ChannelDriverRequest["status"] | null>(null);
  const onStateRef = useRef(onState);
  onStateRef.current = onState;
  const status = state?.status ?? null;
  useEffect(() => {
    if (closing || reportedStatus.current === status) return;
    reportedStatus.current = status;
    onStateRef.current(status);
  }, [status, closing]);

  const expiresMs = quoteExpiryMs(quote);
  useEffect(() => {
    if (expiresMs === null || closing) return;
    const timer = setInterval(() => setNowTs(Date.now()), QUOTE_EXPIRY_TICK_MS);
    return () => clearInterval(timer);
  }, [expiresMs, closing]);
  const quoteExpired = expiresMs !== null && expiresMs <= nowTs;

  /**
   * O formulario nasce do que ESTA GRAVADO e so entao da sugestao lida da linha
   * livre. A ordem importa: invertida, uma releitura da linha desfaria a
   * correcao que o operador ja tinha feito a mao.
   */
  const [form, setForm] = useState<ExternalOrderForm | null>(null);
  const draftKey = requirement ? JSON.stringify(requirement.draft) : "";
  useEffect(() => {
    if (!requirement) return;
    setForm(
      suggestExternalOrderAddress(requirement.addressLine, requirement.draft),
    );
    // Depende do CONTEUDO do rascunho, nao do objeto: a query devolve um objeto
    // novo a cada refetch e a dependencia por identidade apagaria o que o
    // operador estivesse digitando a cada revalidacao.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, requirement?.addressLine]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["channel-shipping"] });
    void invalidateDeliveryQueries(queryClient);
  };

  const quoteMut = useMutation({
    mutationFn: () => api.requestChannelShippingQuote(token, delivery.id),
    onSuccess: (result) => {
      setQuote(result);
      setNowTs(Date.now());
      // A cotacao CRIA a linha do pedido de entregador — e e ela que guarda o
      // rascunho do endereco. Sem reler, o formulario continuaria dizendo
      // "cote primeiro" logo depois de a cotacao ter chegado.
      void refetchState();
      void refetchExternal();
    },
    // 409 de cotacao quase sempre significa que o estado desta entrega mudou
    // em outro tablet (ja tem pedido vivo, ja ganhou entregador da casa): reler
    // o estado e o que faz a tela parar de oferecer o que nao cabe mais.
    onError: () => {
      void refetchState();
    },
  });

  const saveMut = useMutation({
    mutationFn: (payload: Record<string, string | null>) =>
      api.saveChannelExternalOrder(token, delivery.id, payload),
    onSuccess: (result) => {
      queryClient.setQueryData(
        ["channel-shipping", "external-order", delivery.id],
        result,
      );
      setEditingAddress(false);
    },
  });

  const requestMut = useMutation({
    mutationFn: (quoteId: string) =>
      api.requestChannelDriver(token, {
        deliveryOrderId: delivery.id,
        quoteId,
      }),
    onSuccess: () => {
      setQuote(null);
      invalidate();
      void refetchState();
      void refetchExternal();
    },
    // O ERRO TAMBEM MUDA O MUNDO. No caso UNCONFIRMED o backend deixa a linha
    // em REQUESTED porque pode haver entregador a caminho; sem reler o estado
    // aqui, `quotable` continuaria calculado sobre o estado velho e o botao
    // "Confirmar" seguiria na tela convidando a um SEGUNDO pedido. E quando o
    // registro do pedido externo passou e so o entregador falhou, o
    // `externalOrderId` novo precisa chegar na tela — senao ela ofereceria
    // registrar de novo o pedido que ja existe no iFood.
    onError: () => {
      invalidate();
      void refetchState();
      void refetchExternal();
    },
  });

  const cancelMut = useMutation({
    mutationFn: (id: string) => api.cancelChannelDriverRequest(token, id),
    onSuccess: () => {
      setConfirmingCancel(false);
      invalidate();
      void refetchState();
      void refetchExternal();
    },
  });

  const busy =
    quoteMut.isPending ||
    requestMut.isPending ||
    cancelMut.isPending ||
    saveMut.isPending;
  const trackingUrl = state?.trackingUrl ?? null;

  async function copyTracking() {
    if (!trackingUrl) return;
    try {
      await navigator.clipboard.writeText(trackingUrl);
      setCopied(true);
    } catch {
      // Navegador bloqueou a area de transferencia: o link segue visivel e
      // selecionavel na tela — o operador copia a mao em vez de ficar sem.
      setCopied(false);
    }
  }

  const quotable =
    state === null ||
    state.status === "CANCELLED" ||
    state.status === "FAILED" ||
    state.status === "QUOTED";

  // REQUESTED com a marca de resposta nao confirmada NAO e "procurando
  // entregador": e "ninguem sabe se pediu". Os dois casos param na mesma linha
  // do banco de proposito (o lado seguro), entao e aqui que a tela precisa
  // separar — dizer "o iFood aceitou e esta procurando" para um pedido que
  // talvez nunca tenha chegado la e a mentira que faz a loja esperar de graca.
  const failureReason = state?.failureReason ?? "";
  const unconfirmedRegister =
    state?.status === "REQUESTED" &&
    failureReason.startsWith(UNCONFIRMED_REGISTER_MARKER);
  const unconfirmed =
    state?.status === "REQUESTED" &&
    !unconfirmedRegister &&
    failureReason.startsWith(UNCONFIRMED_MARKER);

  // Registrar NAO e ter entregador. Quando o pedido ja existe no iFood mas a
  // corrida acabou (FAILED/CANCELLED) ou nunca saiu, a tela precisa dizer isso
  // com todas as letras: sem esta linha o operador acha que precisa registrar
  // de novo e o cliente aparece duas vezes na loja do parceiro.
  const registeredWithoutDriver =
    Boolean(state?.externalOrderId) &&
    state?.status !== "REQUESTED" &&
    state?.status !== "ASSIGNED";

  const needsExternalOrder = requirement?.required === true;
  const missing = requirement?.missing ?? [];
  const saveInvalid = saveMut.isError ? invalidGapsOf(saveMut.error) : [];
  const formGaps = missing.filter((gap) => FORM_GAPS.has(gap));
  const otherGaps = missing.filter((gap) => !FORM_GAPS.has(gap));
  // Sem linha gravada nao ha onde guardar o rascunho: a cotacao e que cria a
  // linha. A tela diz isso em vez de oferecer um formulario que falharia ao
  // salvar.
  const canSaveAddress = state !== null && !state.externalOrderId;
  const blockedByMissingData = needsExternalOrder && missing.length > 0;
  const showAddressForm =
    needsExternalOrder && (editingAddress || formGaps.length > 0);

  function updateField(key: keyof ExternalOrderForm, value: string) {
    setForm((current) => (current ? { ...current, [key]: value } : current));
  }

  if (!portalTarget) return null;
  return createPortal(
    <div
      className="rd-modal-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      role="presentation"
      onMouseDown={onClose}
    >
      <div
        ref={dialogRef}
        className="rd-ifood-driver"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rd-ifood-driver-title"
        aria-describedby="rd-ifood-driver-description"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <span>{t("delivery.ifoodDriver.kicker")}</span>
            <h2 id="rd-ifood-driver-title">
              {delivery.code} · {delivery.customerName}
            </h2>
            <p id="rd-ifood-driver-description">{delivery.addressLine}</p>
          </div>
          <button
            type="button"
            aria-label={t("delivery.ifoodDriver.closeAria")}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>

        <div className="rd-ifood-body">
          {stateQuery.isLoading ? (
            <p role="status">{t("delivery.ifoodDriver.loading")}</p>
          ) : stateQuery.isError ? (
            <div className="rd-ifood-alert" role="alert">
              <TriangleAlert size={15} aria-hidden="true" />
              <span>{t("delivery.ifoodDriver.loadError")}</span>
              <button
                type="button"
                onClick={() => void refetchState()}
                data-autofocus
              >
                {t("delivery.ifoodDriver.retry")}
              </button>
            </div>
          ) : (
            <>
              {state && state.status === "REQUESTED" && (
                <div
                  className="rd-ifood-state is-searching"
                  role={unconfirmed || unconfirmedRegister ? "alert" : "status"}
                >
                  <Loader2 size={16} aria-hidden="true" />
                  <div>
                    <strong>
                      {t(
                        unconfirmedRegister
                          ? "delivery.ifoodDriver.unconfirmedRegisterTitle"
                          : unconfirmed
                            ? "delivery.ifoodDriver.unconfirmedTitle"
                            : "delivery.ifoodDriver.searchingTitle",
                      )}
                    </strong>
                    <p>
                      {t(
                        unconfirmedRegister
                          ? "delivery.ifoodDriver.externalUnconfirmed"
                          : unconfirmed
                            ? "delivery.ifoodDriver.requestUnconfirmed"
                            : "delivery.ifoodDriver.searchingBody",
                      )}
                    </p>
                  </div>
                </div>
              )}
              {state && state.status === "ASSIGNED" && (
                <div className="rd-ifood-state is-assigned" role="status">
                  <Check size={16} aria-hidden="true" />
                  <div>
                    <strong>{t("delivery.ifoodDriver.assignedTitle")}</strong>
                    <p>{t("delivery.ifoodDriver.assignedBody")}</p>
                  </div>
                </div>
              )}
              {state && state.status === "FAILED" && (
                <div className="rd-ifood-state is-failed" role="alert">
                  <TriangleAlert size={16} aria-hidden="true" />
                  <div>
                    <strong>{t("delivery.ifoodDriver.failedTitle")}</strong>
                    {/* Motivo CRU do parceiro quando existe: traduzir por
                        adivinhacao esconderia a causa real do suporte. */}
                    <p>
                      {state.failureReason ??
                        t("delivery.ifoodDriver.failedNoReason")}
                    </p>
                  </div>
                </div>
              )}
              {state && state.status === "CANCELLED" && (
                <div className="rd-ifood-state is-cancelled" role="status">
                  <X size={16} aria-hidden="true" />
                  <div>
                    <strong>{t("delivery.ifoodDriver.cancelledTitle")}</strong>
                    <p>{t("delivery.ifoodDriver.cancelledBody")}</p>
                  </div>
                </div>
              )}

              {/* REGISTRADO SEM ENTREGADOR — o estado que a tela nao pode calar.
                  O pedido existe no iFood; a corrida, nao. Sem esta linha o
                  operador tenta registrar de novo e o cliente vira dois pedidos
                  la dentro. */}
              {registeredWithoutDriver && (
                <div className="rd-ifood-state is-registered" role="status">
                  <FileText size={16} aria-hidden="true" />
                  <div>
                    <strong>{t("delivery.ifoodDriver.registeredTitle")}</strong>
                    <p>{t("delivery.ifoodDriver.registeredBody")}</p>
                  </div>
                </div>
              )}

              {/* FORA do cartao de cotacao de proposito. O erro da solicitacao
                  muda o estado (UNCONFIRMED deixa a linha em REQUESTED), e o
                  cartao de cotacao some junto — o aviso renderizado dentro dele
                  desapareceria no mesmo instante em que passa a ser a unica
                  coisa que o operador precisa ler. Fica calado quando o cartao
                  de estado acima ja diz a mesma frase. */}
              {requestMut.isError && !unconfirmed && !unconfirmedRegister && (
                <p className="rd-ifood-error" role="alert">
                  {t(shippingErrorKey(requestMut.error, "requestError"))}{" "}
                  {shippingErrorReason(requestMut.error) &&
                    t("delivery.ifoodDriver.errorReason", {
                      reason: shippingErrorReason(requestMut.error),
                    })}
                </p>
              )}

              {state && (
                <dl className="rd-ifood-facts">
                  <div>
                    <dt>{t("delivery.ifoodDriver.feeLabel")}</dt>
                    <dd>
                      {typeof state.feeCents === "number"
                        ? brl(state.feeCents)
                        : t("delivery.ifoodDriver.feeUnknown")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("delivery.ifoodDriver.etaLabel")}</dt>
                    <dd>
                      {typeof state.etaMinutes === "number"
                        ? t("delivery.ifoodDriver.etaValue", {
                            minutes: state.etaMinutes,
                          })
                        : t("delivery.ifoodDriver.etaUnknown")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("delivery.ifoodDriver.safeLabel")}</dt>
                    <dd>
                      {typeof state.safeDeliveryScore === "number"
                        ? String(state.safeDeliveryScore)
                        : t("delivery.ifoodDriver.safeUnknown")}
                    </dd>
                  </div>
                </dl>
              )}

              {trackingUrl && (
                <div className="rd-ifood-tracking">
                  <span>{t("delivery.ifoodDriver.trackingLabel")}</span>
                  <code>{trackingUrl}</code>
                  <button type="button" onClick={() => void copyTracking()}>
                    <ClipboardCopy size={14} aria-hidden="true" />{" "}
                    {copied
                      ? t("delivery.ifoodDriver.trackingCopied")
                      : t("delivery.ifoodDriver.trackingCopy")}
                  </button>
                  <small>{t("delivery.ifoodDriver.trackingHint")}</small>
                </div>
              )}

              {/* ================= PEDIDO NO iFOOD =================
                  Uma entrega que nasceu aqui nao existe do lado de la. Este
                  bloco e o passo com nome proprio: sem ele, "chamar entregador"
                  falharia com uma sigla e o dono nao teria onde corrigir. */}
              {quotable && needsExternalOrder && form && (
                <section className="rd-ifood-external">
                  <header>
                    <strong>{t("delivery.ifoodDriver.externalTitle")}</strong>
                    <p>{t("delivery.ifoodDriver.externalIntro")}</p>
                  </header>

                  {/* A linha livre da entrega fica a vista: e contra ELA que o
                      operador confere os campos sugeridos. */}
                  <p className="rd-ifood-external-source">
                    {t("delivery.ifoodDriver.externalReference", {
                      address: requirement?.addressLine ?? delivery.addressLine,
                    })}
                  </p>

                  {/* Lacunas que NENHUM campo desta tela resolve: dizer qual e
                      e o que transforma "pedido incompleto" em uma acao. */}
                  {otherGaps.length > 0 && (
                    <ul className="rd-ifood-gaps" role="alert">
                      {otherGaps.map((gap) => (
                        <li key={gap}>
                          <TriangleAlert size={13} aria-hidden="true" />
                          <span>{t(`delivery.ifoodDriver.gap.${gap}`)}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {showAddressForm ? (
                    <>
                      <div className="rd-ifood-form">
                        {FORM_FIELDS.map((field) => {
                          const invalid =
                            field.gap !== null &&
                            (missing.includes(field.gap) ||
                              saveInvalid.includes(field.gap));
                          return (
                            <label
                              key={field.key}
                              className={field.span ? "is-wide" : undefined}
                              data-invalid={invalid ? "true" : undefined}
                            >
                              <span>
                                {t(`delivery.ifoodDriver.field.${field.key}`)}
                              </span>
                              <input
                                type="text"
                                value={form[field.key]}
                                maxLength={field.maxLength}
                                inputMode={field.inputMode}
                                aria-invalid={invalid || undefined}
                                disabled={!canSaveAddress || busy}
                                onChange={(event) =>
                                  updateField(field.key, event.target.value)
                                }
                              />
                            </label>
                          );
                        })}
                      </div>
                      {canSaveAddress ? (
                        <div className="rd-ifood-actions">
                          <button
                            type="button"
                            className="rd-btn rd-btn-primary"
                            disabled={busy}
                            onClick={() => saveMut.mutate(draftPayload(form))}
                          >
                            {saveMut.isPending
                              ? t("delivery.ifoodDriver.externalSaving")
                              : t("delivery.ifoodDriver.externalSave")}
                          </button>
                        </div>
                      ) : (
                        // Sem linha gravada nao ha onde guardar: a cotacao e que
                        // a cria. Dizer isso e melhor que um botao que falha.
                        <p className="rd-ifood-validity">
                          {t("delivery.ifoodDriver.externalNeedQuote")}
                        </p>
                      )}
                      {saveMut.isError && (
                        <p className="rd-ifood-error" role="alert">
                          {t(
                            shippingErrorKey(
                              saveMut.error,
                              "externalSaveError",
                            ),
                          )}{" "}
                          {saveInvalid
                            .map((gap) => t(`delivery.ifoodDriver.gap.${gap}`))
                            .join(" ")}
                        </p>
                      )}
                    </>
                  ) : (
                    // Tudo preenchido: um resumo do que sera enviado, e nao um
                    // formulario aberto ocupando a tela na hora do aperto.
                    <div className="rd-ifood-external-ready">
                      <p>
                        <Check size={14} aria-hidden="true" />{" "}
                        {t("delivery.ifoodDriver.externalReady", {
                          address: [
                            form.street,
                            form.number,
                            form.city,
                            form.state,
                          ]
                            .filter(Boolean)
                            .join(", "),
                          phone: formatBrazilPhone(form.phone),
                        })}
                      </p>
                      <button
                        type="button"
                        disabled={busy || !canSaveAddress}
                        onClick={() => setEditingAddress(true)}
                      >
                        {t("delivery.ifoodDriver.externalEdit")}
                      </button>
                    </div>
                  )}
                </section>
              )}

              {quotable && (
                <div className="rd-ifood-quote">
                  {quote === null ? (
                    <>
                      <p>{t("delivery.ifoodDriver.quoteIntro")}</p>
                      <button
                        type="button"
                        className="rd-btn rd-btn-primary"
                        data-autofocus
                        disabled={busy}
                        onClick={() => quoteMut.mutate()}
                      >
                        <Bike size={15} aria-hidden="true" />{" "}
                        {quoteMut.isPending
                          ? t("delivery.ifoodDriver.quoting")
                          : t("delivery.ifoodDriver.quoteCta")}
                      </button>
                      {quoteMut.isError && (
                        <p className="rd-ifood-error" role="alert">
                          {t(shippingErrorKey(quoteMut.error, "quoteError"))}
                        </p>
                      )}
                    </>
                  ) : quote.unavailable === true ? (
                    // Sem cobertura / fora de horario / modulo desabilitado:
                    // ESTADO com motivo, nunca um erro engolido nem um botao
                    // que tentaria de novo por conta propria.
                    <div className="rd-ifood-alert" role="status">
                      <TriangleAlert size={15} aria-hidden="true" />
                      <span>
                        {KNOWN_UNAVAILABLE_REASONS.has(quote.reason)
                          ? t(
                              `delivery.ifoodDriver.unavailable.${quote.reason}`,
                            )
                          : t("delivery.ifoodDriver.unavailableOther", {
                              reason: quote.reason,
                            })}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => quoteMut.mutate()}
                      >
                        {t("delivery.ifoodDriver.quoteAgain")}
                      </button>
                    </div>
                  ) : (
                    <>
                      <dl className="rd-ifood-facts is-quote">
                        <div>
                          <dt>{t("delivery.ifoodDriver.quoteFee")}</dt>
                          <dd>
                            {typeof quote.feeCents === "number"
                              ? brl(quote.feeCents)
                              : t("delivery.ifoodDriver.feeUnknown")}
                          </dd>
                        </div>
                        <div>
                          <dt>{t("delivery.ifoodDriver.quoteEta")}</dt>
                          <dd>
                            {typeof quote.etaMinutes === "number"
                              ? t("delivery.ifoodDriver.etaValue", {
                                  minutes: quote.etaMinutes,
                                })
                              : t("delivery.ifoodDriver.etaUnknown")}
                          </dd>
                        </div>
                      </dl>
                      {quoteExpired ? (
                        <p className="rd-ifood-error" role="status">
                          {t("delivery.ifoodDriver.quoteExpired")}
                        </p>
                      ) : (
                        <p className="rd-ifood-validity">
                          {expiresMs === null
                            ? t("delivery.ifoodDriver.quoteNoExpiry")
                            : t("delivery.ifoodDriver.quoteValidFor", {
                                seconds: Math.max(
                                  0,
                                  Math.floor((expiresMs - nowTs) / 1000),
                                ),
                              })}
                        </p>
                      )}
                      {/* O motivo do botao desligado fica ao lado dele. Um
                          "Confirmar" cinza sem explicacao vira chamado de
                          suporte; com a frase, o dono ja sabe o que fazer. */}
                      {blockedByMissingData && (
                        <p className="rd-ifood-validity" role="status">
                          {t("delivery.ifoodDriver.externalBlocked")}
                        </p>
                      )}
                      <div className="rd-ifood-actions">
                        <button
                          type="button"
                          className="rd-btn"
                          disabled={busy}
                          onClick={() => quoteMut.mutate()}
                        >
                          {t("delivery.ifoodDriver.quoteAgain")}
                        </button>
                        <button
                          type="button"
                          className="rd-btn rd-btn-primary"
                          data-autofocus
                          disabled={
                            busy || quoteExpired || blockedByMissingData
                          }
                          onClick={() => requestMut.mutate(quote.quoteId)}
                        >
                          <Bike size={15} aria-hidden="true" />{" "}
                          {requestMut.isPending
                            ? t("delivery.ifoodDriver.requesting")
                            : needsExternalOrder
                              ? t("delivery.ifoodDriver.registerAndConfirmCta")
                              : t("delivery.ifoodDriver.confirmCta")}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {state &&
                (state.status === "REQUESTED" ||
                  state.status === "ASSIGNED") && (
                  <div className="rd-ifood-cancel">
                    {confirmingCancel ? (
                      <>
                        <p>{t("delivery.ifoodDriver.cancelConfirmBody")}</p>
                        <div className="rd-ifood-actions">
                          <button
                            type="button"
                            className="rd-btn"
                            disabled={busy}
                            onClick={() => setConfirmingCancel(false)}
                          >
                            {t("delivery.ifoodDriver.cancelBack")}
                          </button>
                          <button
                            type="button"
                            className="rd-btn rd-btn-danger"
                            disabled={busy}
                            onClick={() => cancelMut.mutate(state.id)}
                          >
                            {cancelMut.isPending
                              ? t("delivery.ifoodDriver.cancelling")
                              : t("delivery.ifoodDriver.cancelConfirmCta")}
                          </button>
                        </div>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="rd-btn rd-btn-danger"
                        disabled={busy}
                        onClick={() => setConfirmingCancel(true)}
                      >
                        {t("delivery.ifoodDriver.cancelCta")}
                      </button>
                    )}
                    {cancelMut.isError && (
                      <p className="rd-ifood-error" role="alert">
                        {t("delivery.ifoodDriver.cancelError")}
                      </p>
                    )}
                  </div>
                )}
            </>
          )}
        </div>
      </div>
    </div>,
    portalTarget,
  );
}
