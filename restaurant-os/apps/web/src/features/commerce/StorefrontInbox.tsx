import { OrdersDisclosure } from "../../components/orders/OrdersDisclosure";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  api,
  type OrderChannel,
  type PublicOrderInboxQueue,
  type PublicOrderPaymentIntent,
  type PublicOrderTicket,
} from "../../lib/api";
import {
  joinNoticeLines,
  storefrontTrackingUrl,
  whatsAppNoticeHref,
} from "../../components/delivery/customer-notice.js";
import { deriveRemoteDataState } from "../../lib/remote-data-state";
import { useOnlineStatus } from "../../components/remote-data/use-online-status";
import { useAuth } from "../../auth/use-auth";
import { sectionAllowsAction } from "../../lib/section-access.js";
import {
  formatAge,
  formatCurrency,
  formatDateTime,
  formatNumber,
  formatTime,
} from "../../ui/formatters";
import "./storefront-inbox.css";

type Props = {
  /** `null` enquanto a sessao nao resolveu; a consulta fica desligada. */
  token: string | null;
  canReview: boolean;
  /**
   * B4 camada 1 — o endereco publico da loja, quando quem monta a tela o tem.
   *
   * Fica como prop e nao como consulta propria porque `GET /v1/storefront/config`
   * exige `branch.manage`, e quem opera a caixa de entrada costuma ter so a
   * permissao de revisar: uma consulta aqui responderia 403 para o caixa e
   * encheria a tela de erro por causa de um enfeite da mensagem.
   */
  storeSlug?: string | null;
};

/**
 * Origem do app publico — a MESMA regra do painel de configuracao do link.
 * Em desenvolvimento o cardapio roda numa porta propria; em producao vem da
 * variavel de build, porque o admin e a loja publica nao compartilham origem.
 */
const STOREFRONT_ORIGIN =
  (import.meta.env.VITE_STOREFRONT_ORIGIN as string | undefined) ??
  (import.meta.env.DEV ? "http://localhost:5176" : window.location.origin);

/**
 * O token de acompanhamento DESTE ticket, quando existir na resposta.
 *
 * O banco guarda apenas o SHA-256 (`schema.prisma`, `trackingTokenHash`) e o
 * token cru so aparece uma vez, na resposta ao cliente — entao a fila chega
 * com ou sem ele, conforme a versao da API do outro lado. O campo e OPCIONAL
 * no tipo por isso, e a mensagem sai sem link quando ele falta: aviso sem link
 * e melhor que link que abre "pedido nao encontrado".
 */
function trackingTokenOf(ticket: PublicOrderTicket): string | null {
  return ticket.trackingToken ?? null;
}

const money = formatCurrency;

/**
 * O SELO QUE O OPERADOR SO DESCOBRIA DEPOIS DE ACEITAR.
 *
 * Entrega e retirada caem na MESMA fila e mudam tudo depois do aceite: quem
 * leva, se ha taxa, se alguem precisa sair da loja. O servidor manda `channel`
 * desde o primeiro dia; era o cartao que o descartava. Canal ausente (API mais
 * velha que esta aba) nao inventa selo — sem rotulo e melhor que rotulo errado.
 */
const CHANNEL_LABEL: Record<OrderChannel, string> = {
  DELIVERY: "publicOrderCard.channelDelivery",
  TAKEAWAY: "publicOrderCard.channelTakeaway",
  COUNTER: "publicOrderCard.channelCounter",
  DINE_IN: "publicOrderCard.channelDineIn",
};

/**
 * A promessa de pagamento em uma linha.
 *
 * Os dois `_ONLINE` dizem "esse dinheiro ja entrou"; os outros dizem o que
 * ainda precisa acontecer na porta — e maquininha de vale nao e maquininha de
 * cartao para quem monta a sacola do entregador.
 */
const PAYMENT_LABEL: Record<PublicOrderPaymentIntent, string> = {
  CASH_ON_DELIVERY: "publicOrderCard.payCashOnDelivery",
  CARD_ON_DELIVERY: "publicOrderCard.payCardOnDelivery",
  PIX_ON_DELIVERY: "publicOrderCard.payPixOnDelivery",
  VOUCHER_ON_DELIVERY: "publicOrderCard.payVoucherOnDelivery",
  PIX_ONLINE: "publicOrderCard.payPixOnline",
  CARD_ONLINE: "publicOrderCard.payCardOnline",
};

/**
 * Acima disto a coordenada nao acha a casa — no maximo o quarteirao.
 *
 * E o MESMO 120 do servidor (`public-store/address-precision.ts`,
 * `IMPRECISE_ABOVE_METERS`), e o pino confirmado escapa pela mesma razao de
 * la: quando um humano olhou o mapa e apontou a porta, o raio do geocoder nao
 * manda mais. Divergir aqui faria a tela pedir telefonema num endereco que o
 * servidor considera bom — ou calar num que ele considera ruim.
 */
const IMPRECISE_ABOVE_METERS = 120;

/**
 * As tres pausas que a operacao usa de verdade.
 *
 * Numeros redondos e curtos porque a pausa de emergencia e um gesto de
 * segundos: quem esta afogando nao digita minutos num campo. O teto do DTO e
 * 480 min — acima disso nao e pausa, e excecao por data, e essa mora em
 * Configuracoes junto com a grade da semana.
 */
const PAUSE_MINUTES = [15, 30, 60] as const;

function addressIsShaky(ticket: PublicOrderTicket) {
  if (ticket.precisionSource === "PIN_CONFIRMED") return false;
  const meters = ticket.precisionMeters;
  return typeof meters === "number" && meters > IMPRECISE_ABOVE_METERS;
}

/**
 * Quantas vezes este cliente ja apareceu na ultima hora.
 *
 * O MAIOR dos dois sinais que o servidor conta: quem troca de rede mantem o
 * telefone, quem troca de telefone mantem a rede. MARCA, nao barra — familia,
 * escritorio e wi-fi compartilhado caem no mesmo balde, e recusar por isto
 * puniria cliente honesto de forma invisivel.
 */
function repeatCount(ticket: PublicOrderTicket) {
  return Math.max(ticket.repeatFromSender ?? 0, ticket.repeatFromPhone ?? 0);
}

/**
 * A linha do troco — e a diferenca entre `null` e `0` que ela carrega.
 *
 * `cashTenderedCents` nulo e "levo contado", promessa diferente de "nao
 * informou": o entregador pode sair sem trocado de proposito. E o troco vem
 * CONGELADO do servidor em vez de recalculado aqui porque o que o entregador
 * precisa levar e o que foi PROMETIDO ao cliente, nao um numero novo.
 */
function cashLineOf(ticket: PublicOrderTicket, t: TFunction): string | null {
  if (ticket.paymentIntent !== "CASH_ON_DELIVERY") return null;
  const tendered = ticket.cashTenderedCents;
  if (typeof tendered !== "number") return t("publicOrderCard.noChange");
  const change = ticket.cashChangeCents;
  return typeof change === "number"
    ? t("publicOrderCard.change", {
        tendered: money(tendered),
        change: money(change),
      })
    : t("publicOrderCard.changeNoAmount", { tendered: money(tendered) });
}

/**
 * Taxa e distancia, so quando dizem alguma coisa.
 *
 * "Estimada" nao e enfeite: significa que a taxa saiu de linha reta e nao da
 * rota real, entao o entregador pode rodar mais do que o cliente pagou.
 */
function deliveryMetaOf(ticket: PublicOrderTicket): string | null {
  const parts: string[] = [];
  const fee = ticket.deliveryFeeCents;
  if (typeof fee === "number" && fee > 0) {
    parts.push(
      ticket.deliveryFeeEstimated
        ? `Taxa ${money(fee)} (estimada)`
        : `Taxa ${money(fee)}`,
    );
  }
  const meters = ticket.distanceMeters;
  if (typeof meters === "number" && meters > 0) {
    parts.push(
      meters < 1000
        ? `${meters} m`
        : `${formatNumber(meters / 1000, { maximumFractionDigits: 1 })} km`,
    );
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** "ha 3 min" — quanto tempo o cliente esta esperando sem saber de nada. */
function waitingFor(iso: string) {
  return formatAge(iso);
}

/**
 * Caixa de entrada do link publico.
 *
 * O pedido que chega aqui AINDA NAO existe como pedido: nao ha comanda, conta
 * nem baixa de estoque. Um humano decide. Enquanto ninguem decide, tem um
 * cliente esperando sem saber — por isso a espera aparece em cada cartao e a
 * fila e ordenada pelo mais antigo.
 */
export function StorefrontInbox({ token, canReview, storeSlug }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [queue, setQueue] = useState<PublicOrderInboxQueue>("now");
  const [pauseReasonOpen, setPauseReasonOpen] = useState(false);
  /**
   * O AVISO DE ENTREGA SEM CORRIDA (A1) — o que os dois chamadores do aceite
   * jogavam fora.
   *
   * `POST accept` responde `deliveryCreated` desde a frente A1, e as duas
   * telas que aceitam (esta e a campainha) descartavam a resposta inteira. O
   * que sobrava era o alerta operacional `PUBLIC_LINK_DELIVERY_WITHOUT_RUN`,
   * que so acende depois de 10 minutos de carencia: dez minutos em que a
   * comida esta sendo preparada e nao ha entregador nenhum designado.
   *
   * Fica no ESTADO da tela, e nao num toast que passa: quem clicou pode estar
   * de costas para o monitor no segundo seguinte. Sai por decisao (`Entendi`).
   */
  const [noRun, setNoRun] = useState<string | null>(null);
  const reviewAuthorityRef = useRef(canReview);
  reviewAuthorityRef.current = canReview;
  const { user } = useAuth();
  const canPauseRef = useRef(false);
  /**
   * PAUSA DE EMERGENCIA — mesma permissao que o servidor cobra, derivada do
   * manifesto e nao redigitada aqui (`SECTION_ACCESS.orders`,
   * acao `storefront-pause`). Ver o comentario no manifesto: `branch.manage`
   * e o que `PUT /v1/storefront/config/pause` exige, entao um gate mais frouxo
   * so produziria um botao que responde 403.
   */
  const canPause = sectionAllowsAction("orders", "storefront-pause", {
    permissions: user?.permissions ?? [],
  });
  canPauseRef.current = canPause;

  const inbox = useQuery({
    queryKey: ["storefront-inbox"],
    queryFn: () => api.storefront.inbox(token as string),
    enabled: Boolean(token) && canReview,
    // A espera do cliente e contada em minutos na tela; sem atualizar, o
    // numero congela e o operador subestima o atraso.
    refetchInterval: 30_000,
    // Contrato de cadencia UI-01: em aba oculta o poll pausa e o focus
    // refetch cobre o retorno. Quem precisa ouvir em segundo plano e a
    // CAMPAINHA (StorefrontAlert), que tem observer proprio da mesma chave.
    refetchIntervalInBackground: false,
  });
  const { data } = inbox;
  const online = useOnlineStatus();

  /**
   * A SEGUNDA FILA — o pedido agendado, que sai da fila de agora no servidor.
   *
   * Chave DERIVADA da chave de agora (`["storefront-inbox", "scheduled"]`) de
   * proposito: `invalidateQueries({ queryKey: ["storefront-inbox"] })` casa por
   * prefixo, entao todo lugar que ja invalidava a fila — o aceite, a recusa, o
   * roteador de realtime em `public_order.*` — passa a atualizar as duas sem
   * aprender uma chave nova. Uma chave irma teria deixado a aba de agendados
   * congelada ate o proximo poll.
   *
   * Ela roda mesmo com a aba fechada porque o CONTADOR e metade do valor: o
   * defeito era o agendado ser invisivel, e uma aba sem numero continua
   * invisivel para quem nao clica nela.
   */
  const scheduledInbox = useQuery({
    queryKey: ["storefront-inbox", "scheduled"],
    queryFn: () =>
      api.storefront.inbox(token as string, undefined, "scheduled"),
    enabled: Boolean(token) && canReview,
    // Mais lento que a fila de agora, de proposito: um agendado nao muda de
    // minuto a minuto, e a espera do cliente nao esta correndo aqui.
    refetchInterval: 120_000,
    refetchIntervalInBackground: false,
  });

  /**
   * A resposta do aceite deixa de ser descartada.
   *
   * `deliveryCreated === false` so significa alguma coisa num ticket de
   * ENTREGA: numa retirada `false` e o normal (nao ha corrida a criar), e
   * acender o aviso ali treinaria o operador a ignora-lo. E `undefined` (API
   * mais velha que a A1) nao acende nada — ausencia de campo nao e prova de
   * ausencia de corrida.
   */
  const accept = useMutation({
    mutationFn: async (ticket: PublicOrderTicket) => {
      if (!token || !reviewAuthorityRef.current) throw new Error("FORBIDDEN");
      const result = await api.storefront.accept(token, ticket.id);
      return { result, ticket };
    },
    onSuccess: ({ result, ticket }) => {
      // O pedido entrou, mas a comanda saiu em outra praca: o aviso fica aqui,
      // no lugar da decisao, com a frase que o servidor montou.
      setFailure(result.stationNotice ?? null);
      if (ticket.channel === "DELIVERY" && result.deliveryCreated === false) {
        setNoRun(ticket.customerName);
      }
      void queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] });
      // O pedido virou Order de verdade: a cozinha e a lista de pedidos
      // precisam refletir isso sem F5.
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["kitchen"] });
    },
    onError: (error: unknown) => {
      setFailure(
        error instanceof Error
          ? error.message
          : "Nao foi possivel aceitar o pedido.",
      );
    },
  });

  const reject = useMutation({
    mutationFn: (input: { ticketId: string; reason: string }) => {
      if (!token || !reviewAuthorityRef.current) throw new Error("FORBIDDEN");
      return api.storefront.reject(token, input.ticketId, input.reason);
    },
    onSuccess: () => {
      setRejecting(null);
      setReason("");
      setFailure(null);
      void queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] });
    },
  });

  const tickets = useMemo(
    () => (canReview ? (data ?? []) : []),
    [canReview, data],
  );
  const scheduledTickets = useMemo(
    () => (canReview ? (scheduledInbox.data ?? []) : []),
    [canReview, scheduledInbox.data],
  );

  /**
   * O ESTADO VIGENTE DA PAUSA — lido, nunca costurado.
   *
   * A tela nao guarda "eu cliquei em pausar": ela mostra o que o servidor
   * respondeu (`pause: { until, reason }`). As mutacoes devolvem o retrato
   * completo do GET, entao despausar e pausar de novo nunca deixam a tela
   * discordando da loja publica que o cliente esta vendo.
   *
   * A consulta so monta com `branch.manage`: sem a permissao ela responderia
   * 403 e encheria a fila de erro por causa de um controle que nem aparece.
   */
  const storeHours = useQuery({
    queryKey: ["storefront-opening-hours"],
    queryFn: () => api.storefront.openingHours(token as string),
    enabled: Boolean(token) && canReview && canPause,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const pausedUntil = storeHours.data?.pause?.until ?? null;
  const pausedReason = storeHours.data?.pause?.reason ?? null;

  const pause = useMutation({
    mutationFn: (minutes: number) => {
      // Mesma disciplina do aceite e da recusa: a autoridade e reconferida no
      // instante da chamada, e nao so quando a tela foi desenhada.
      if (!token || !canPauseRef.current) throw new Error("FORBIDDEN");
      return api.storefront.pause(
        token,
        minutes,
        minutes > 0 ? t("orders.storefrontInbox.pauseReason") : undefined,
      );
    },
    onSuccess: (fresh) => {
      setFailure(null);
      // O servidor devolveu o retrato inteiro: grava-lo direto evita a janela
      // em que a tela mostra o estado antigo esperando o refetch.
      queryClient.setQueryData(["storefront-opening-hours"], fresh);
      void queryClient.invalidateQueries({
        queryKey: ["storefront-opening-hours"],
      });
    },
    onError: () => setFailure(t("orders.storefrontInbox.pauseFailed")),
  });

  /**
   * P0-08 — autoridade da fila pelo kernel da casa (`remote-data-state`).
   *
   * Esta fila e de pedidos JA PAGOS pelo link publico. Antes, qualquer falha
   * de rede virava `data ?? []` e a tela imprimia "Nenhum pedido aguardando"
   * — um vazio inventado, com autoridade, em cima de erro. Foi exatamente
   * isso que cegou o dono durante um incidente real.
   *
   * A janela de 45s cobre o proprio `refetchInterval` de 30s: um poll de
   * fundo saudavel nao rebaixa a fila para "stale" a cada volta, mas dado
   * mais velho que a janela (aba suspensa, rede caida) deixa de sustentar a
   * afirmacao de fila vazia.
   */
  const remoteState = deriveRemoteDataState({
    signals: [inbox],
    hasData: data !== undefined,
    isEmpty: tickets.length === 0,
    online,
    staleAfterMs: 45_000,
  });
  // Hora da ultima lista BOA: e o que separa "nao sei desde 14:32" de um
  // "nao sei" sem chao nenhum.
  const lastSyncAt = inbox.dataUpdatedAt;
  const failedHard =
    remoteState === "failed" ||
    remoteState === "unavailable" ||
    remoteState === "forbidden";
  // Cache vivo + falha de disponibilidade (ou aba offline): a lista anterior
  // continua util, mas a tela diz que ela e passado — nunca a finge fresca.
  const degraded =
    !failedHard &&
    data !== undefined &&
    (remoteState === "stale-refetch" || remoteState === "offline-stale");

  /**
   * A aba de agendados passa pelo MESMO kernel de autoridade da fila de agora.
   *
   * Ela nasceria com o defeito que a fila de agora acabou de perder: "nenhum
   * pedido agendado" e uma afirmacao, e uma falha de rede a transformaria em
   * verdade inventada — pior aqui do que la, porque um agendado invisivel nao
   * tem cliente ligando para lembrar a loja de que ele existe.
   *
   * A janela e 180s porque o poll desta fila e de 120s: apertar em 45s faria
   * cada volta saudavel rebaixar a aba para "passado" sem nada ter acontecido.
   */
  const scheduledState = deriveRemoteDataState({
    signals: [scheduledInbox],
    hasData: scheduledInbox.data !== undefined,
    isEmpty: scheduledTickets.length === 0,
    online,
    staleAfterMs: 180_000,
  });
  const scheduledFailedHard =
    scheduledState === "failed" ||
    scheduledState === "unavailable" ||
    scheduledState === "forbidden";
  const scheduledDegraded =
    scheduledState === "stale-refetch" || scheduledState === "offline-stale";

  /**
   * A FILA QUIETA VIRA UMA LINHA (12/09/2026).
   *
   * Vazia, a caixa era um cartao de 190 px no alto da tela de Pedidos, e era
   * ele que fazia a pagina rolar: a lista de verdade ficava cortada no pe da
   * janela para mostrar "nenhum pedido aguardando". Quieta, ela vira UMA
   * linha com tudo o que o cartao tinha: titulo, as duas abas com as
   * contagens (um agendado continua a um toque), a pausa e o vazio curto.
   *
   * Quieta so quando NADA espera AGORA e nada pede leitura: pedido na fila de
   * agora, falha dura, faixa degradada, aviso de corrida e erro de acao abrem
   * o cartao inteiro — e a aba de agendados aberta com pedido (ou com falha)
   * tambem. A decisao nao le "ready-empty": carregando, a linha fica quieta
   * e SEM a frase do vazio, que continua atras do sucesso fresco.
   */
  const nothingWaitingNow = tickets.length === 0 && !failedHard && !degraded;
  const openTabQuiet =
    queue === "now" ||
    (!scheduledFailedHard &&
      !scheduledDegraded &&
      scheduledTickets.length === 0);
  const quiet =
    noRun === null && failure === null && nothingWaitingNow && openTabQuiet;

  useEffect(() => {
    if (canReview) return;
    setRejecting(null);
    setReason("");
    setFailure(null);
  }, [canReview]);

  const submitRejection = useCallback(
    (ticketId: string) => {
      if (!reviewAuthorityRef.current) return;
      if (reason.trim().length < 3) return;
      reject.mutate({ ticketId, reason: reason.trim() });
    },
    [reason, reject],
  );

  /**
   * B4 camada 1 — "avisar cliente" em um clique, sem credencial nenhuma.
   *
   * Quem pede pelo link fecha a aba e fica no escuro: nao ha um unico envio de
   * WhatsApp/SMS/e-mail no servidor. Aqui o sistema so MONTA a mensagem e abre
   * o `wa.me`; quem envia e o operador, do aparelho dele, com o gesto dele.
   * Sem telefone utilizavel o botao nao aparece — nao ha versao "quase certa"
   * de mandar mensagem para um numero.
   */
  const noticeHrefFor = useCallback(
    (ticket: PublicOrderTicket) => {
      const trackingUrl = storefrontTrackingUrl({
        origin: STOREFRONT_ORIGIN,
        slug: ticket.brandSlug ?? storeSlug,
        token: trackingTokenOf(ticket),
      });
      return whatsAppNoticeHref({
        phone: ticket.customerPhone,
        message: joinNoticeLines([
          t("orders.storefrontInbox.noticeHello", {
            name: ticket.customerName,
          }),
          t("orders.storefrontInbox.noticeReceived", {
            total: money(ticket.totalCents),
          }),
          trackingUrl
            ? t("orders.storefrontInbox.noticeTrack", { url: trackingUrl })
            : t("orders.storefrontInbox.noticeSoon"),
        ]),
      });
    },
    [storeSlug, t],
  );

  if (!canReview) return null;

  /**
   * O CARTAO DA FILA — o MESMO nas duas abas.
   *
   * `locked` e o agendado que ainda nao entrou na janela de preparo. O aceite
   * dele nao e uma escolha da tela: o servidor recusa com 409 ("Este pedido e
   * agendado e ainda nao entrou na fila de preparo",
   * `public-order-inbox.service.ts`), porque aceitar hoje um pedido de sabado
   * abriria comanda e baixaria estoque com um dia de antecedencia. Um botao
   * habilitado ali seria um botao que so sabe falhar.
   *
   * A RECUSA CONTINUA LIGADA no agendado, e de proposito: e antes da janela
   * que ainda da tempo de avisar o cliente que a loja nao vai conseguir.
   */
  function renderTicket(ticket: PublicOrderTicket, locked: boolean) {
    const noticeHref = noticeHrefFor(ticket);
    /*
     * A ORDEM DAQUI E A ORDEM DA DECISAO, e ela nao e a ordem do banco.
     * Sob pressao o operador pergunta, nesta sequencia: e para agora? e
     * entrega ou retirada? quem e? para onde vai? como paga? o que e?
     * Tudo isto ja vinha na resposta e morria antes do primeiro pixel.
     */
    const channelLabel = ticket.channel
      ? t(CHANNEL_LABEL[ticket.channel])
      : null;
    const paymentLabel = ticket.paymentIntent
      ? t(PAYMENT_LABEL[ticket.paymentIntent])
      : null;
    const cashLine = cashLineOf(ticket, t);
    const deliveryMeta = deliveryMetaOf(ticket);
    const repeats = repeatCount(ticket);
    const shakyAddress = addressIsShaky(ticket);
    return (
      <li key={ticket.id} className="sfi__card">
        {/* Faixa e nao selo: um pedido para outra hora no meio da fila de
          agora e o que faz a cozinha produzir cedo demais. */}
        {ticket.scheduledFor ? (
          <p className="sfi__scheduled">
            <span className="sfi__scheduled-tag">Agendado</span>
            {formatDateTime(ticket.scheduledFor)}
          </p>
        ) : null}

        {channelLabel || repeats > 1 ? (
          <div className="sfi__flags">
            {channelLabel ? (
              <span
                className={
                  ticket.channel === "DELIVERY"
                    ? "sfi__chip sfi__chip--delivery"
                    : "sfi__chip sfi__chip--pickup"
                }
              >
                {channelLabel}
              </span>
            ) : null}
            {/* Reincidencia MARCA: e contexto para quem decide, nunca um
              veredito — o cartao nao recusa ninguem sozinho. */}
            {repeats > 1 ? (
              <span className="sfi__chip sfi__chip--repeat">
                {t("publicOrderCard.repeatCustomer", { count: repeats })}
              </span>
            ) : null}
          </div>
        ) : null}

        <div className="sfi__row">
          <div>
            {ticket.brandName ? (
              <p className="sfi__brand">{ticket.brandName}</p>
            ) : null}
            <p className="sfi__customer">{ticket.customerName}</p>
            <p className="sfi__meta">
              {ticket.customerPhone} · esperando {waitingFor(ticket.createdAt)}
            </p>
          </div>
          <strong className="sfi__total">{money(ticket.totalCents)}</strong>
        </div>

        {ticket.addressLabel ? (
          <div className="sfi__address">
            <p className="sfi__address-line">{ticket.addressLabel}</p>
            {ticket.addressReference ? (
              <p className="sfi__address-ref">{ticket.addressReference}</p>
            ) : null}
            {deliveryMeta ? (
              <p className="sfi__address-ref">{deliveryMeta}</p>
            ) : null}
            {/* O aviso NAO bloqueia: bloquear puniria o cliente por um
              endereco que o geocoder nao conhece. Ele so diz a quem
              decide que vale um telefonema antes de o entregador sair. */}
            {shakyAddress ? (
              <p className="sfi__address-warn">
                {t("publicOrderCard.impreciseAddress", {
                  meters: ticket.precisionMeters,
                })}
              </p>
            ) : null}
          </div>
        ) : null}

        {paymentLabel || cashLine || ticket.paymentIntentNote ? (
          <p className="sfi__payment">
            {paymentLabel ? <span>{paymentLabel}</span> : null}
            {cashLine ? (
              <span className="sfi__payment-change">{cashLine}</span>
            ) : null}
            {ticket.paymentIntentNote ? (
              <span className="sfi__note">{ticket.paymentIntentNote}</span>
            ) : null}
          </p>
        ) : null}

        <ul className="sfi__items">
          {ticket.itemsSnapshot.map((line, index) => (
            <li key={`${line.productId}-${index}`}>
              <span className="sfi__qty">{line.quantity}×</span> {line.name}
              {line.note ? (
                <span className="sfi__note"> — {line.note}</span>
              ) : null}
            </li>
          ))}
        </ul>

        {ticket.customerNote ? (
          <p className="sfi__customer-note">{ticket.customerNote}</p>
        ) : null}

        {rejecting === ticket.id ? (
          <div className="sfi__reject">
            <label className="sfi__field">
              <span>{t("orders.storefrontInbox.rejectReason")}</span>
              <input
                type="text"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Ex.: item em falta hoje"
                autoFocus
              />
            </label>
            <div className="sfi__actions">
              <button
                type="button"
                className="sfi__btn sfi__btn--ghost"
                onClick={() => {
                  setRejecting(null);
                  setReason("");
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="sfi__btn sfi__btn--danger"
                disabled={reason.trim().length < 3 || reject.isPending}
                onClick={() => submitRejection(ticket.id)}
              >
                {t("orders.storefrontInbox.confirmReject")}
              </button>
            </div>
          </div>
        ) : (
          <div className="sfi__actions">
            <button
              type="button"
              className="sfi__btn sfi__btn--ghost"
              onClick={() => setRejecting(ticket.id)}
            >
              Recusar
            </button>
            {/* Link e nao botao: o destino e outro aplicativo, e o operador
              precisa poder abrir sem perder a fila de vista. Sem telefone
              utilizavel o link nao aparece — nao ha meio-termo entre
              mandar para o cliente certo e mandar para um estranho. */}
            {noticeHref ? (
              <a
                className="sfi__btn sfi__btn--notice"
                href={noticeHref}
                target="_blank"
                rel="noopener noreferrer"
                title={t("orders.storefrontInbox.noticeTitle")}
              >
                {t("orders.storefrontInbox.notice")}
              </a>
            ) : null}
            {/* O agendado nao ganha botao desabilitado: ganha a FRASE que diz
              por que ele nao precisa de clique nenhum. Botao cinza sem
              explicacao vira ticket de suporte. */}
            {locked ? (
              <p className="sfi__locked">
                {t("orders.storefrontInbox.scheduledLocked")}
              </p>
            ) : (
              <button
                type="button"
                className="sfi__btn sfi__btn--primary"
                disabled={accept.isPending}
                onClick={() => accept.mutate(ticket)}
              >
                {t("publicOrderCard.accept")}
              </button>
            )}
          </div>
        )}
      </li>
    );
  }

  /**
   * O corpo da fila de AGORA: falha, vazio com autoridade, ou a lista.
   *
   * A ordem destes tres casos e a garantia P0-08 e nao pode ser trocada — a
   * falha decide antes do vazio, e o vazio so existe depois do sucesso fresco.
   */
  function nowQueueBody() {
    // Falha sem lista aproveitavel (rede/servidor sem cache, ou um veredito
    // autoritativo como 401/403, que revoga o cache): a falha aparece COMO
    // falha, com o caminho de volta. Nunca como fila vazia.
    if (failedHard) {
      return (
        <div className="sfi__load-failed" role="alert">
          <p className="sfi__load-failed-title">
            {t("orders.storefrontInbox.loadFailed")}
          </p>
          <p className="sfi__load-failed-body">
            {t("orders.storefrontInbox.loadFailedBody")}
          </p>
          {lastSyncAt > 0 ? (
            <p className="sfi__load-failed-sync">
              {t("orders.storefrontInbox.lastSync", {
                timestamp: formatDateTime(lastSyncAt),
              })}
            </p>
          ) : null}
          <button
            type="button"
            className="sfi__btn sfi__btn--retry"
            disabled={inbox.isFetching}
            onClick={() => void inbox.refetch()}
          >
            {t("orders.storefrontInbox.retry")}
          </button>
        </div>
      );
    }

    // "Nenhum pedido aguardando" e uma afirmacao com autoridade: so sai depois
    // de um sucesso FRESCO do servidor (ready-empty), nunca por cache ausente,
    // falha engolida ou dado vencido.
    // Na linha quieta sai a frase curta; a explicacao inteira fica no `title`
    // dela e volta a aparecer escrita quando o cartao abre.
    if (remoteState === "ready-empty") {
      return quiet ? (
        <p className="sfi__empty" title={t("orders.storefrontInbox.empty")}>
          {t("orders.storefrontInbox.emptyShort")}
        </p>
      ) : (
        <p className="sfi__empty">{t("orders.storefrontInbox.empty")}</p>
      );
    }

    return (
      <>
        {degraded ? (
          <div className="sfi__degraded" role="alert">
            <p className="sfi__degraded-text">
              {t("orders.storefrontInbox.staleWarn")}
              {lastSyncAt > 0
                ? ` ${t("orders.storefrontInbox.lastSync", {
                    timestamp: formatDateTime(lastSyncAt),
                  })}`
                : null}
            </p>
            <button
              type="button"
              className="sfi__btn sfi__btn--retry"
              disabled={inbox.isFetching}
              onClick={() => void inbox.refetch()}
            >
              {t("orders.storefrontInbox.retry")}
            </button>
          </div>
        ) : null}

        <ul className="sfi__list">
          {tickets.map((ticket: PublicOrderTicket) =>
            renderTicket(ticket, false),
          )}
        </ul>
      </>
    );
  }

  /**
   * O corpo da aba de AGENDADOS — a mesma disciplina de autoridade da fila de
   * agora, e nao um `data ?? []` que transforma rede caida em "nao ha nenhum".
   */
  function scheduledQueueBody() {
    if (scheduledFailedHard) {
      return (
        <div className="sfi__load-failed" role="alert">
          <p className="sfi__load-failed-title">
            {t("orders.storefrontInbox.loadFailed")}
          </p>
          <p className="sfi__load-failed-body">
            {t("orders.storefrontInbox.loadFailedBody")}
          </p>
          <button
            type="button"
            className="sfi__btn sfi__btn--retry"
            disabled={scheduledInbox.isFetching}
            onClick={() => void scheduledInbox.refetch()}
          >
            {t("orders.storefrontInbox.retry")}
          </button>
        </div>
      );
    }

    if (scheduledState === "ready-empty") {
      return quiet ? (
        <p
          className="sfi__empty"
          title={t("orders.storefrontInbox.scheduledEmpty")}
        >
          {t("orders.storefrontInbox.scheduledEmptyShort")}
        </p>
      ) : (
        <p className="sfi__empty">
          {t("orders.storefrontInbox.scheduledEmpty")}
        </p>
      );
    }

    // Quieta, a aba nao tem pedido: a frase que explica "estes pedidos" nao
    // teria a que se referir.
    return (
      <>
        {scheduledDegraded ? (
          <div className="sfi__degraded" role="alert">
            <p className="sfi__degraded-text">
              {t("orders.storefrontInbox.staleWarn")}
              {scheduledInbox.dataUpdatedAt > 0
                ? ` ${t("orders.storefrontInbox.lastSync", {
                    timestamp: formatDateTime(scheduledInbox.dataUpdatedAt),
                  })}`
                : null}
            </p>
            <button
              type="button"
              className="sfi__btn sfi__btn--retry"
              disabled={scheduledInbox.isFetching}
              onClick={() => void scheduledInbox.refetch()}
            >
              {t("orders.storefrontInbox.retry")}
            </button>
          </div>
        ) : null}
        {quiet ? null : (
          <p className="sfi__lead">
            {t("orders.storefrontInbox.scheduledLead")}
          </p>
        )}
        <ul className="sfi__list">
          {scheduledTickets.map((ticket: PublicOrderTicket) =>
            renderTicket(ticket, true),
          )}
        </ul>
      </>
    );
  }

  /*
    A PAUSA DE EMERGENCIA, NA TELA EM QUE O TURNO ACONTECE.
    Ela existia so em Configuracoes > Loja online: quatro cliques e uma
    troca de secao no exato momento em que a cozinha esta afogando. Aqui
    ela fica encostada na fila que esta transbordando. O estado vem do
    servidor (`pause.until`), nunca de um booleano local — a tela do
    gerente e a loja que o cliente ve precisam contar a mesma historia.
    Um elemento so, em dois lugares: no cabecalho do cartao aberto e no fim
    da linha quieta — a ordem do DOM e a ordem que o olho le nos dois.
  */
  const pauseSlot = (
    <>
      {canPause ? (
        <div
          className="sfi__pause"
          role="group"
          aria-label={t("orders.storefrontInbox.pauseGroup")}
        >
          {pausedUntil ? (
            <>
              <span className="sfi__pause-state" role="status">
                {t("orders.storefrontInbox.paused", {
                  time: formatTime(pausedUntil),
                })}
                {pausedReason && !quiet
                  ? ` ${t("orders.storefrontInbox.pausedReason", {
                      reason: pausedReason,
                    })}`
                  : null}
              </span>
              {/*
                Na linha quieta o motivo (ate 140 caracteres) quebrava a faixa
                em duas ou tres linhas e a pagina voltava a rolar. Ele fica a
                um toque, anunciado por um botao, e so ocupa linha quando
                alguem pede para ver.
              */}
              {pausedReason && quiet ? (
                <button
                  type="button"
                  className="sfi__btn sfi__btn--ghost sfi__pause-why"
                  aria-expanded={pauseReasonOpen}
                  aria-controls="sfi-pause-reason"
                  onClick={() => setPauseReasonOpen((open) => !open)}
                >
                  {t("orders.storefrontInbox.pauseWhy")}
                </button>
              ) : null}
              <button
                type="button"
                className="sfi__btn sfi__btn--resume"
                disabled={pause.isPending}
                onClick={() => {
                  setPauseReasonOpen(false);
                  pause.mutate(0);
                }}
              >
                {pause.isPending
                  ? t("orders.storefrontInbox.pauseBusy")
                  : t("orders.storefrontInbox.resume")}
              </button>
            </>
          ) : (
            <>
              <OrdersDisclosure
                className="sfi__pause-options"
                label={t("orders.workbench.pauseOptions")}
              >
                <span className="sfi__pause-label">
                  {t("orders.storefrontInbox.pauseAction")}
                </span>
                {PAUSE_MINUTES.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className="sfi__btn sfi__btn--pause"
                    disabled={pause.isPending}
                    title={t("orders.storefrontInbox.pauseTitle")}
                    onClick={() => pause.mutate(minutes)}
                  >
                    {t("orders.storefrontInbox.pauseFor", { minutes })}
                  </button>
                ))}
              </OrdersDisclosure>
            </>
          )}
        </div>
      ) : null}
    </>
  );

  const body = queue === "now" ? nowQueueBody() : scheduledQueueBody();

  /*
    As abas ficam no MESMO lugar da arvore nos dois desenhos: tocar em
    "Agendados" na linha quieta abre o cartao sem o botao perder o foco.
  */
  return (
    <section className={quiet ? "sfi sfi--quiet" : "sfi"}>
      <header className="sfi__head">
        <h3 className="sfi__title">{t("orders.storefrontInbox.title")}</h3>
        {tickets.length > 0 ? (
          <span className="sfi__badge">{tickets.length}</span>
        ) : null}
      </header>

      {/*
        AS DUAS FILAS. A aba nao e enfeite de organizacao: o agendado SAI da
        fila de agora no servidor, entao sem ela um pedido pago para sabado
        nao aparece em lugar nenhum do admin ate a janela de preparo.
      */}
      <div className="sfi__tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={queue === "now"}
          className={queue === "now" ? "sfi__tab is-active" : "sfi__tab"}
          onClick={() => setQueue("now")}
        >
          {t("orders.storefrontInbox.queueNow")}
          {tickets.length > 0 ? (
            <span className="sfi__tab-count">{tickets.length}</span>
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={queue === "scheduled"}
          className={queue === "scheduled" ? "sfi__tab is-active" : "sfi__tab"}
          onClick={() => setQueue("scheduled")}
        >
          {t("orders.storefrontInbox.queueScheduled")}
          {scheduledTickets.length > 0 ? (
            <span className="sfi__tab-count">{scheduledTickets.length}</span>
          ) : null}
        </button>
      </div>

      {/*
        `deliveryCreated: false` — o aviso IMEDIATO, onde a decisao aconteceu.
        Sem ele a unica notica de que a comida esta sendo feita sem entregador
        era o alerta operacional, dez minutos depois.
      */}
      <div className={quiet ? "sfi__quiet-body" : "sfi__queue-body"}>
        {noRun ? (
          <div className="sfi__norun" role="alert">
            <p className="sfi__norun-title">
              {t("orders.storefrontInbox.noRunTitle")}
            </p>
            <p className="sfi__norun-body">
              {t("orders.storefrontInbox.noRunBody", { name: noRun })}
            </p>
            <button
              type="button"
              className="sfi__btn sfi__btn--ghost"
              onClick={() => setNoRun(null)}
            >
              {t("orders.storefrontInbox.noRunDismiss")}
            </button>
          </div>
        ) : null}

        {failure ? (
          <p className="sfi__failure" role="alert">
            {failure}
          </p>
        ) : null}

        {body}
      </div>
      {pauseSlot}
      {quiet && canPause && pausedUntil && pausedReason && pauseReasonOpen ? (
        <p id="sfi-pause-reason" className="sfi__pause-reason">
          {t("orders.storefrontInbox.pausedReason", { reason: pausedReason })}
        </p>
      ) : null}
    </section>
  );
}
