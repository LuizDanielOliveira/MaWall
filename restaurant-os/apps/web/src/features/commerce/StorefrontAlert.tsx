import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BellOff, ShoppingBag, VolumeX } from "lucide-react";
import {
  api,
  type AwaitingChannelOrder,
  type PublicOrderTicket,
} from "../../lib/api";
import {
  branchDateKey,
  currentBranchDateKey,
  formatCurrency,
  formatDate,
  formatTime,
} from "../../ui/formatters";
import {
  CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS,
  channelAcceptanceDeadlineMs,
  describeChannelAcceptanceSla,
} from "../../components/orders/orders.utils";
import {
  holdScreenAwake,
  onAlarmState,
  prepareAudio,
  startAlarm,
  stopAlarm,
  unlockAudio,
} from "./order-alarm";
import "./storefront-alert.css";
import { useOperationalChangeMotion } from "../../ui/use-operational-change-motion";
import { useBrandLens } from "../../lib/brand-lens";
import {
  acceptanceSlaSecondsOf,
  isMarketplaceOrigin,
} from "../../lib/channel-origin.js";

type Props = {
  token: string | null;
  /** `order.view` + `order.create`: quem nao pode decidir nao deve ser acordado. */
  canReview: boolean;
  /**
   * `order.send_to_kitchen` — aceitar pedido de canal externo promove o pedido
   * e abre comanda, entao exige a mesma permissao de mandar para a cozinha.
   *
   * Separado de `canReview` porque as duas origens nao custam a mesma coisa:
   * quem tem permissao para o link mas nao para o canal veria a chamada do
   * iFood tocar e o botao falhar. Acordar alguem para uma decisao que ele nao
   * pode tomar e pior do que nao acordar.
   */
  canAcceptChannel: boolean;
  onOpenInbox: () => void;
};

const money = formatCurrency;

/**
 * So o primeiro nome.
 *
 * A chamada ocupa a tela inteira do tablet do balcao — ela e MAIS visivel para
 * o salao do que a faixa que existia antes, nao menos. O primeiro nome basta
 * para chamar o cliente e casar com o pedido na retirada; o nome completo, o
 * telefone e o endereco continuam na caixa de entrada, atras de permissao.
 */
function callerName(fullName: string) {
  return fullName.trim().split(/\s+/)[0] ?? fullName;
}

/**
 * Marca do iFood na chamada.
 *
 * Existe por um motivo operacional, nao decorativo: pedido do link e pedido do
 * marketplace tem consequencias diferentes — o do iFood ja foi pago no
 * aplicativo, tem prazo do parceiro correndo e cancela sozinho se ninguem
 * aceitar. Quem atende precisa saber qual e ANTES de ler qualquer texto, e cor
 * e forma chegam antes de palavra.
 *
 * Wordmark em texto, nao imagem: a pagina e servida offline no tablet do balcao
 * e um arquivo externo seria mais uma coisa para faltar.
 */
function IfoodMark() {
  return (
    <span className="sfr__mark-ifood" aria-hidden="true">
      iFood
    </span>
  );
}

/**
 * A chamada, normalizada.
 *
 * As duas origens chegam por endpoints diferentes, com formatos diferentes e
 * acoes de aceite diferentes. Normalizar aqui e o que permite UMA campainha:
 * duas telas concorrendo pela camada de topo dariam duas chamadas simultaneas
 * para o mesmo operador, e a segunda cobriria a primeira.
 */
type IncomingCall = {
  id: string;
  brandName?: string | null;
  source: "PUBLIC_LINK" | "IFOOD";
  /** Nome do marketplace na chamada ("iFood", "99Food"); null no link. */
  partnerLabel: string | null;
  customerName: string;
  totalCents: number;
  createdAt: string;
  note: string | null;
  lines: Array<{ key: string; quantity: number; name: string }>;
  /**
   * Hora combinada com o cliente, quando o pedido e AGENDADO. Null = imediato.
   *
   * A chamada ocupa a tela inteira e some assim que alguem aceita: era a
   * UNICA superficie que o operador via, e ela mostrava um agendado de amanha
   * as 20h com o mesmo cronometro mm:ss de um pedido imediato. Quem atende
   * tratava como imediato — aceitava e mandava produzir.
   */
  scheduledTo: string | null;
  /**
   * Exibicao OBRIGATORIA do iFood na hora de aceitar. `deliveryObservations`
   * e o que o cliente escreveu PARA A ENTREGA ("portao azul", "nao tocar a
   * campainha") — fica em destaque porque a chamada e a unica tela que o
   * operador ve antes de decidir. `displayId` e o numero que o cliente ve no
   * app; `localizer` e o que o entregador digita no 0800 do iFood.
   */
  displayId: string | null;
  localizer: string | null;
  deliveryObservations: string | null;
  /**
   * Limite para aceitar (ms) — contado da CHEGADA, imediato ou agendado
   * (29/08/2026: a homologacao do iFood cobra os 8 min "independente do
   * orderTiming"). Null = sem SLA (link publico nao cancela sozinho).
   *
   * Nao confundir com `scheduledTo` logo acima: aquele e a hora de COMECAR o
   * preparo, o relogio que impede a cozinha de abrir cedo. Os dois convivem
   * na chamada porque dizem coisas diferentes — "aceite agora" e "produza as
   * 20h" — e cada um tem a sua linha.
   */
  acceptanceDeadlineMs: number | null;
};

/** `"canal:abc"` -> `["canal", "abc"]`. O id local pode conter `:`; a origem nao. */
function splitCallId(callId: string): [string, string] {
  const at = callId.indexOf(":");
  return [callId.slice(0, at), callId.slice(at + 1)];
}

function fromTicket(ticket: PublicOrderTicket): IncomingCall {
  const lines = ticket.itemsSnapshot ?? [];
  return {
    id: `link:${ticket.id}`,
    source: "PUBLIC_LINK",
    partnerLabel: null,
    brandName: ticket.brandName ?? null,
    customerName: ticket.customerName,
    totalCents: ticket.totalCents,
    createdAt: ticket.createdAt,
    note: ticket.customerNote ?? null,
    /*
     * O LINK PUBLICO AGENDA — e esta linha dizia que nao.
     *
     * Ela nasceu verdadeira e envelheceu mentindo: a loja passou a aceitar
     * pedido marcado para outra hora, o ticket ganhou `scheduledFor`, o
     * servidor ganhou a fila de agendados com promocao automatica — e a
     * campainha continuou zerando o campo aqui. O bilhete promovido tocava
     * SEM a faixa AGENDADO, ou seja, com a mesma cara de um pedido para agora,
     * na unica tela que o operador ve antes de mandar produzir.
     *
     * `?? null` e nao `!` porque uma API mais velha que o agendamento nao
     * manda o campo, e ausencia significa imediato — que e o comportamento de
     * sempre, agora por leitura e nao por decreto.
     */
    scheduledTo: ticket.scheduledFor ?? null,
    displayId: null,
    localizer: null,
    deliveryObservations: null,
    // Link publico nao cancela sozinho: nao ha prazo do parceiro correndo.
    acceptanceDeadlineMs: null,
    // Indice na chave: o mesmo produto aparece em DUAS linhas quando o cliente
    // pede observacoes diferentes, e `productId` repetiria.
    lines: lines.map((line, index) => ({
      key: `${line.productId}:${index}`,
      quantity: line.quantity,
      name: line.name,
    })),
  };
}

function fromChannelOrder(
  order: AwaitingChannelOrder,
  slaSeconds: number,
): IncomingCall {
  // Marketplace (iFood ou 99Food) chama pelo mesmo caminho: e pedido com
  // prazo de aceite do parceiro. O rotulo de quem e vem do selo do pedido.
  const isIfood = isMarketplaceOrigin(order.origin);
  return {
    id: `canal:${order.id}`,
    source: isIfood ? "IFOOD" : "PUBLIC_LINK",
    partnerLabel: !isIfood
      ? null
      : order.origin === "NINETYNINE_FOOD"
        ? "99Food"
        : "iFood",
    brandName: order.brand?.name ?? null,
    // O marketplace nem sempre manda nome; o codigo do pedido identifica tao
    // bem quanto para chamar na cozinha.
    customerName: order.customerName?.trim() || `Pedido ${order.code ?? ""}`,
    totalCents: order.totalCents,
    createdAt: order.createdAt,
    note: null,
    // AGENDADO viaja para a chamada. Sem isto o campo era descartado aqui e a
    // hora marcada so existia na lista da central e no painel de detalhe —
    // que ninguem abre com a chamada tomando a tela.
    scheduledTo:
      (order.orderTiming ?? "").toUpperCase() === "SCHEDULED"
        ? (order.preparationStartAt ?? order.scheduledTo ?? null)
        : null,
    displayId: order.code?.trim() || null,
    localizer: order.customerPhoneLocalizer?.trim() || null,
    deliveryObservations: order.deliveryObservations?.trim() || null,
    // So o iFood cancela por decurso de prazo; o SLA vem do summary da fila
    // (`overdueAfterSeconds`) para bater com o que o backend conta. O helper
    // le apenas `createdAt`/`partnerCreatedAt` — o agendamento do pedido nao
    // adia o aceite (29/08/2026, criterio de homologacao do iFood).
    // O prazo e o DO PARCEIRO: 8 min no iFood, 5 min na 99Food.
    acceptanceDeadlineMs: isIfood
      ? channelAcceptanceDeadlineMs(
          order,
          acceptanceSlaSecondsOf(order.origin, slaSeconds),
        )
      : null,
    lines: order.items.map((item) => ({
      key: item.id,
      quantity: item.quantity,
      name: item.product.name,
    })),
  };
}

/**
 * "hoje as 19:30" / "amanha as 20:00" / "12/08 as 20:00".
 *
 * Dia relativo + hora local comunica mais rapido que uma data completa, e a
 * data explicita volta a partir de depois de amanha porque "sexta" ambiguo
 * custa um preparo no dia errado.
 */
function scheduleLabel(iso: string, nowMs: number) {
  try {
    const atKey = branchDateKey(iso);
    const todayKey = currentBranchDateKey(new Date(nowMs));
    const tomorrow = new Date(`${todayKey}T12:00:00.000Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const tomorrowKey = tomorrow.toISOString().slice(0, 10);
    const time = formatTime(iso);
    if (atKey === todayKey) return `hoje às ${time}`;
    if (atKey === tomorrowKey) return `amanhã às ${time}`;
    return `${formatDate(iso)} às ${time}`;
  } catch {
    return null;
  }
}

/** mm:ss — o cliente do outro lado conta em segundos, nao em "ha pouco". */
function elapsedLabel(fromIso: string, nowMs: number) {
  const seconds = Math.max(0, Math.floor((nowMs - Date.parse(fromIso)) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * O CRONOMETRO DO AGENDADO — contado da JANELA, nunca da criacao.
 *
 * O defeito: um agendado promovido tocava com `elapsedLabel(createdAt)`, o
 * mesmo relogio do pedido imediato. Um pedido feito ontem para hoje as 20h
 * subia na tela como "1440:00" e era lido como atraso monstruoso; um feito
 * cinco minutos antes da janela mostrava "05:00" e parecia folgado. Nos dois
 * casos o numero media a coisa errada — o tempo desde que o CLIENTE comprou,
 * que nao e uma informacao acionavel para quem decide produzir agora.
 *
 * O que importa e a distancia ate a hora combinada, com sinal: falta tanto,
 * ou ja passou tanto. Acima de uma hora o formato muda para `2h05`, porque
 * `125:00` em mm:ss e lido como duas horas e cinco MINUTOS ao contrario.
 *
 * ISO invalido devolve `null` e a chamada cai no relogio de sempre — data
 * quebrada nao pode apagar o cronometro da tela.
 */
function scheduleCountdown(iso: string, nowMs: number) {
  const target = Date.parse(iso);
  if (Number.isNaN(target)) return null;
  const delta = target - nowMs;
  const seconds = Math.floor(Math.abs(delta) / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return {
    state: delta < 0 ? ("late" as const) : ("ahead" as const),
    clock:
      hours > 0
        ? `${hours}h${String(minutes % 60).padStart(2, "0")}`
        : `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`,
  };
}

/**
 * Chamada de pedido novo — o link publico tocando na operacao.
 *
 * A metafora e um telefone, e ela decide tudo o que esta aqui:
 *
 * 1. TOCA POR CIMA DE TUDO. E um `<dialog>` com `showModal()`, o que coloca o
 *    elemento na *top layer* do navegador — acima de qualquer `z-index`,
 *    inclusive dos 9999 que ja existem no sistema. Empilhar `z-index` seria uma
 *    corrida que a proxima tela em tela cheia venceria. `Esc` NAO fecha: uma
 *    chamada se atende ou se recusa, nao se dispensa sem querer.
 *
 * 2. QUEM ESTA CHAMANDO VEM PRIMEIRO. O nome do cliente e o maior elemento da
 *    tela, como o identificador de chamadas — e o que o operador vai gritar
 *    para a cozinha. O telefone NAO aparece: este modal fica de frente para o
 *    salao, e a caixa de entrada ja mostra o contato para quem tem permissao.
 *
 * 3. ATENDER PARA A CAMPAINHA, MAS NAO O PEDIDO. Depois de "Aceitar" ou "Ver
 *    pedidos", este bilhete para de tocar para sempre; um bilhete NOVO toca de
 *    novo. Sem isso, ir para a caixa de entrada com tres pedidos abertos
 *    deixaria a campainha presa em cima de quem esta justamente resolvendo.
 *
 * 4. SOM BLOQUEADO CONTINUA SENDO DITO EM VOZ ALTA. O navegador recusa audio em
 *    aba sem gesto previo — exatamente o tablet do balcao, ligado o dia todo.
 *    Um alarme mudo que ninguem sabe que esta mudo e pior que nenhum alarme.
 */
export function StorefrontAlert({
  token,
  canReview,
  canAcceptChannel,
  onOpenInbox,
}: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [sound, setSound] = useState({ audible: false, blocked: false });
  const [answered, setAnswered] = useState<string[]>([]);
  /**
   * ENTREGA ACEITA SEM CORRIDA (A1) — o aviso que esta tela jogava fora.
   *
   * `POST accept` responde `deliveryCreated` desde a frente A1, e as DUAS
   * telas que aceitam pelo link descartavam a resposta inteira (aqui, o
   * comentario dizia literalmente "retorno descartado"). O que restava era o
   * alerta operacional `PUBLIC_LINK_DELIVERY_WITHOUT_RUN`, com dez minutos de
   * carencia: dez minutos de comida sendo preparada sem entregador designado,
   * comecando pelo pedido que alguem acabou de aceitar apertando um botao em
   * tela cheia e voltando para o salao.
   *
   * O aviso SOBREVIVE ao fim da chamada porque o bilhete some no instante do
   * aceite: um aviso que morresse junto nao seria lido por ninguem.
   */
  const [deliveryGap, setDeliveryGap] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const releaseWakeLock = useRef<(() => void) | null>(null);
  const reviewAuthorityRef = useRef(canReview);
  const channelAcceptAuthorityRef = useRef(canAcceptChannel);
  reviewAuthorityRef.current = canReview;
  channelAcceptAuthorityRef.current = canAcceptChannel;

  const {
    data,
    // P0-08: a falha desta fonte precisa aparecer — antes ela virava `data`
    // indefinido, a chamada devolvia `null` e a campainha simplesmente sumia,
    // indistinguivel de "fila vazia".
    isError: linkQueryFailed,
    refetch: refetchLink,
  } = useQuery({
    queryKey: ["storefront-inbox"],
    queryFn: () => api.storefront.inbox(token as string),
    enabled: Boolean(token) && canReview,
    // Rede de seguranca apenas: o roteador de realtime invalida esta chave em
    // `public_order.*`, entao na pratica o pedido chega antes deste intervalo.
    refetchInterval: 30_000,
  });

  const {
    data: channelData,
    isError: channelQueryFailed,
    refetch: refetchChannel,
  } = useQuery({
    queryKey: ["channel-orders", "awaiting", "cursor-v1", "oldest", 100],
    queryFn: () =>
      api.channelOrdersAwaitingCursor(token as string, {
        limit: 100,
        sort: "oldest",
      }),
    enabled: Boolean(token) && canReview && canAcceptChannel,
    // Mesma rede de seguranca do link: a materializacao emite `order.created`
    // e o roteador de realtime invalida `orders`, mas o marketplace cancela
    // sozinho por decurso de prazo — perder o aviso aqui custa a venda.
    refetchInterval: 30_000,
  });

  // Desligar o observer preserva o cache. A campainha precisa esquecer no
  // mesmo render a origem cuja autoridade foi revogada.
  const storefrontTickets = canReview ? (data ?? []) : [];
  /*
   * O bilhete inteiro, alcancavel pelo id normalizado.
   *
   * A chamada normaliza tudo para `IncomingCall` e joga o resto fora — de
   * proposito, porque duas origens com formatos diferentes precisam de UMA
   * fila. Mas o aceite precisa de dois campos que so existem no ticket cru
   * (`channel` e `customerName`) para saber se a falta de corrida importa e
   * de quem e o pedido. Um mapa e mais barato que carregar os dois campos por
   * toda a normalizacao para usa-los uma vez.
   */
  const linkTicketById = new Map(
    storefrontTickets.map((ticket) => [ticket.id, ticket] as const),
  );
  const awaitingChannelOrders =
    canReview && canAcceptChannel ? (channelData?.items ?? []) : [];
  /**
   * P0-08 — autoridade POR FONTE.
   *
   * A campainha le duas origens independentes (link publico e canais/iFood).
   * A falha de uma nao pode nem silenciar a outra — a fila normalizada acima
   * segue tocando com o que a fonte saudavel devolveu — nem sumir da tela:
   * fila vazia e fila INVISIVEL sao estados diferentes, e confundi-los ja
   * cegou o dono durante um incidente real. O gate pela mesma permissao que
   * habilita a consulta impede que um erro antigo de fonte revogada continue
   * gritando depois que a autoridade caiu.
   */
  const linkSourceDown = canReview && linkQueryFailed;
  const channelSourceDown = canReview && canAcceptChannel && channelQueryFailed;
  const degradedMessages = [
    ...(linkSourceDown ? [t("orders.storefrontAlert.linkDown")] : []),
    ...(channelSourceDown ? [t("orders.storefrontAlert.channelDown")] : []),
  ];
  // O SLA de aceite vem do backend (summary.overdueAfterSeconds); a constante
  // local so cobre a primeira resposta, antes do summary chegar.
  const acceptanceSlaSeconds =
    channelData?.summary.overdueAfterSeconds ??
    CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS;
  const pending: IncomingCall[] = [
    ...storefrontTickets.map(fromTicket),
    ...awaitingChannelOrders.map((order) =>
      fromChannelOrder(order, acceptanceSlaSeconds),
    ),
  ]
    // Mais antigo primeiro: quem espera ha mais tempo e quem esta mais perto de
    // ser cancelado pelo parceiro.
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const pendingIds = pending.map((call) => call.id).join(",");
  const waiting = pending.filter((call) => !answered.includes(call.id));
  const current = waiting[0] ?? null;
  const callMotionRef = useOperationalChangeMotion<HTMLDivElement>(
    "incoming-order",
    current?.id ?? "",
    ".sfr__who",
  );
  const pendingTotal =
    storefrontTickets.length +
    (canReview && canAcceptChannel
      ? (channelData?.summary.total ?? awaitingChannelOrders.length)
      : 0);
  const answeredPending = pending.filter((call) =>
    answered.includes(call.id),
  ).length;
  const queued = Math.max(
    0,
    pendingTotal - answeredPending - (current ? 1 : 0),
  );

  // Poda: lembrar de bilhete que ja saiu da fila so faria a lista crescer sem
  // fim numa tela que fica aberta o dia inteiro.
  useEffect(() => {
    const alive = new Set(pendingIds ? pendingIds.split(",") : []);
    setAnswered((previous) => {
      const next = previous.filter((id) => alive.has(id));
      return next.length === previous.length ? previous : next;
    });
  }, [pendingIds]);

  useEffect(() => onAlarmState(setSound), []);

  // Desmontar com a campainha tocando (logout, troca de rota) deixaria o
  // `setInterval` do alarme vivo sem nenhuma tela capaz de para-lo: som sem
  // origem visivel ate fechar a aba. Efeito proprio, sem dependencias, porque
  // isto precisa rodar SO no desmonte — no efeito abaixo ele cortaria o toque
  // a cada troca de bilhete.
  useEffect(() => () => stopAlarm(), []);

  // Qualquer gesto do usuario serve para destravar o audio, e tentamos a cada
  // um: a permissao nao e vitalicia e o navegador nao avisa quando cai. O
  // contexto nasce antes, na tela ociosa (`prepareAudio`): criar e caro e nao
  // pode cair no quadro do primeiro toque; o gesto so retoma (V3-PER01).
  useEffect(() => {
    const cancelPrepare = prepareAudio();
    const unlock = () => void unlockAudio();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      cancelPrepare();
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const ringingId = current?.id ?? null;

  useEffect(() => {
    if (!ringingId) {
      stopAlarm();
      releaseWakeLock.current?.();
      releaseWakeLock.current = null;
      return;
    }
    startAlarm();
    void holdScreenAwake().then((release) => {
      releaseWakeLock.current = release;
    });
    return () => {
      releaseWakeLock.current?.();
      releaseWakeLock.current = null;
    };
  }, [ringingId]);

  useEffect(() => {
    if (!ringingId) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [ringingId]);

  // O titulo da aba e o unico canal que alcanca quem esta em OUTRA aba — e
  // funciona mesmo com o som bloqueado.
  useEffect(() => {
    if (waiting.length === 0) return;
    const original = document.title;
    let on = false;
    const timer = setInterval(() => {
      on = !on;
      document.title = on ? `(${waiting.length}) PEDIDO NOVO` : original;
    }, 1_000);
    return () => {
      clearInterval(timer);
      document.title = original;
    };
  }, [waiting.length]);

  // Uma mutacao para as duas origens: o id normalizado carrega de onde veio,
  // entao quem chama nao precisa saber qual endpoint usar — e nao ha como
  // aceitar um pedido de canal pela rota do link, que falharia em silencio.
  const accept = useMutation({
    /*
     * O retorno do canal continua descartado (a chamada nao usa nada dele); o
     * do LINK nao: `deliveryCreated: false` num ticket de ENTREGA e a unica
     * chance de dizer, no segundo do clique, que a comida foi para a cozinha
     * sem corrida nenhuma. Retirada nao entra (nao ha corrida a criar) e
     * `undefined` nao entra (API mais velha que a A1 — ausencia de campo nao
     * e prova de ausencia de corrida).
     */
    mutationFn: async (callId: string): Promise<{ noRunFor: string | null }> => {
      if (!token || !reviewAuthorityRef.current) {
        throw new Error("FORBIDDEN");
      }
      const [origem, realId] = splitCallId(callId);
      if (origem === "canal") {
        if (!channelAcceptAuthorityRef.current) throw new Error("FORBIDDEN");
        await api.acceptChannelOrder(token, realId);
        return { noRunFor: null };
      }
      const aceito = await api.storefront.accept(token, realId);
      const ticket = linkTicketById.get(realId);
      return {
        noRunFor:
          ticket?.channel === "DELIVERY" && aceito.deliveryCreated === false
            ? ticket.customerName
            : null,
      };
    },
    onSuccess: ({ noRunFor }) => {
      if (noRunFor !== null) setDeliveryGap(noRunFor);
      void queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] });
      void queryClient.invalidateQueries({ queryKey: ["channel-orders"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  /** Silencia TUDO o que esta na fila agora — nao so o bilhete visivel. */
  const answerAll = useCallback(() => {
    setAnswered((previous) => [...previous, ...waiting.map((call) => call.id)]);
  }, [waiting]);

  // A chamada toca para qualquer marca, mas a lista segue a marca ativa: sem sair
  // dela, "Ver pedidos" abria uma lista em que o pedido chamado nao aparece.
  const { activeBrandId, selectBrand } = useBrandLens();
  const openInbox = useCallback(() => {
    void unlockAudio();
    answerAll();
    if (activeBrandId) selectBrand(null);
    onOpenInbox();
  }, [activeBrandId, answerAll, onOpenInbox, selectBrand]);

  // So as fontes que FALHARAM: repetir a saudavel de graca e inocuo, mas
  // esconderia no log de rede qual das duas estava fora do ar.
  const retryDegradedSources = useCallback(() => {
    if (linkSourceDown) void refetchLink();
    if (channelSourceDown) void refetchChannel();
  }, [linkSourceDown, channelSourceDown, refetchLink, refetchChannel]);

  // A campainha nasce aberta: `showModal` no ref de montagem entra na top layer
  // no mesmo quadro em que o elemento existe, sem um piscar em que ele esta no
  // fluxo normal e ainda coberto pelo resto da tela.
  const mountDialog = useCallback((node: HTMLDialogElement | null) => {
    if (node && !node.open) node.showModal();
  }, []);

  if (!canReview) return null;

  // P0-08: sem chamada tocando E com fonte fora do ar, a campainha NAO devolve
  // `null` — ela aparece em estado degradado, no tom de aviso, dizendo qual
  // consulta falhou e com o caminho de volta. O refetchInterval segue rodando
  // por tras ("tentando de novo" e literal). Portal com o mesmo par de
  // atributos do dialog: os tokens `--ros-*` vivem sob `[data-ui-version="2"]`
  // e o `body` fica fora dessa arvore.
  if (!current) {
    /*
     * A ENTREGA SEM CORRIDA SOBREVIVE AO FIM DA CHAMADA.
     *
     * O bilhete some no instante do aceite, entao o aviso precisa de um lugar
     * FORA dele — senao a unica tela que sabe da falta de corrida desaparece
     * junto com o motivo de ela existir. A faixa fica ate alguem dispensar,
     * pelo mesmo motivo do som: quem aceitou pode ja estar de costas.
     *
     * Ela vem ANTES do `return null` de sempre, e nao no lugar dele: a linha
     * abaixo continua sendo a regra ("sumir so e permitido quando nenhuma
     * fonte esta fora do ar"), com uma segunda razao para nao sumir.
     */
    if (deliveryGap !== null) {
      return createPortal(
        <div
          className="sfr-degraded sfr-degraded--gap"
          data-ui-version="2"
          data-ui-scope="portal"
          role="alert"
        >
          <span className="sfr-degraded__bell" aria-hidden="true">
            <BellOff size={18} />
          </span>
          <span className="sfr-degraded__text">
            <strong>{t("orders.storefrontAlert.noRunTitle")}</strong>{" "}
            {t("orders.storefrontAlert.noRunBody", { name: deliveryGap })}
            {degradedMessages.length > 0
              ? ` · ${degradedMessages.join(" · ")}`
              : null}
          </span>
          <button
            type="button"
            className="sfr-degraded__retry"
            onClick={() => setDeliveryGap(null)}
          >
            {t("orders.storefrontAlert.noRunDismiss")}
          </button>
        </div>,
        document.body,
      );
    }
    if (degradedMessages.length === 0) return null;
    const degradedLabel = degradedMessages.join(" · ");
    return createPortal(
      <div
        className="sfr-degraded"
        data-ui-version="2"
        data-ui-scope="portal"
        role="alert"
        title={degradedLabel}
      >
        <span className="sfr-degraded__bell" aria-hidden="true">
          <BellOff size={18} />
        </span>
        <span className="sfr-degraded__text">{degradedLabel}</span>
        <button
          type="button"
          className="sfr-degraded__retry"
          onClick={retryDegradedSources}
        >
          {t("orders.storefrontAlert.retry")}
        </button>
      </div>,
      document.body,
    );
  }

  const lines = current.lines;
  const shown = lines.slice(0, 3);
  const hidden = lines.length - shown.length;
  const isIfood = current.source === "IFOOD";
  const schedule = current.scheduledTo
    ? scheduleLabel(current.scheduledTo, now)
    : null;
  // O relogio do agendado mede a DISTANCIA ate a hora combinada. Ver
  // `scheduleCountdown`: contar da criacao era medir a coisa errada.
  const scheduleClock = current.scheduledTo
    ? scheduleCountdown(current.scheduledTo, now)
    : null;
  // Cronometro do SLA de aceite (8 min do iFood): 'vencendo' abaixo de 2 min
  // e 'vencido' depois do prazo — o parceiro cancela sozinho a partir dali.
  const sla =
    current.acceptanceDeadlineMs !== null
      ? describeChannelAcceptanceSla(current.acceptanceDeadlineMs, now)
      : null;

  return createPortal(
    <dialog
      ref={mountDialog}
      className={`sfr ${sound.blocked ? "sfr--muted" : ""} ${
        isIfood ? "sfr--ifood" : ""
      }`}
      // TODOS os tokens `--ros-*` vivem sob `[data-ui-version="2"]`, nunca em
      // `:root`. Portal vai para o `body`, fora da arvore que carrega esse
      // atributo — sem repeti-lo aqui, cada `var(--ros-*)` deste arquivo
      // resolveria para nada e a chamada apareceria sem estilo nenhum. E a
      // mesma dupla de atributos que os outros modais em portal declaram.
      data-ui-version="2"
      data-ui-scope="portal"
      aria-labelledby="sfr-title"
      // Um pedido esperando nao se dispensa com a tecla que fecha qualquer
      // outra coisa. Sai por decisao, e a decisao esta nos botoes.
      onCancel={(event) => event.preventDefault()}
    >
      <div className="sfr__card" ref={callMotionRef}>
        <div className="sfr__halo" aria-hidden="true">
          <span className="sfr__ring" />
          <span className="sfr__ring sfr__ring--late" />
          <span className="sfr__avatar">
            {/* Som bloqueado ganha do resto: um alarme mudo que ninguem sabe
                que esta mudo e o pior estado possivel, e o icone e o unico
                aviso que sobra. */}
            {sound.blocked ? (
              <VolumeX size={30} />
            ) : isIfood && current.partnerLabel === "iFood" ? (
              <IfoodMark />
            ) : (
              <ShoppingBag size={30} />
            )}
          </span>
        </div>

        <p className="sfr__kicker" id="sfr-title">
          {isIfood
            ? `Pedido novo do ${current.partnerLabel ?? "iFood"}`
            : "Pedido novo pelo link"}
          {current.brandName ? ` · ${current.brandName}` : ""}
        </p>
        <h2 className="sfr__who">{callerName(current.customerName)}</h2>

        {/* Numero do app e localizador: e por eles que o entregador e o
            cliente falam do pedido. O localizador vai no 0800 do iFood. */}
        {isIfood && (current.displayId || current.localizer) ? (
          <p className="sfr__ids">
            {current.displayId ? (
              <span>
                {current.partnerLabel ?? "iFood"}{" "}
                <code className="sfr__code">#{current.displayId}</code>
              </span>
            ) : null}
            {current.localizer ? (
              <span
                title={`O entregador digita este número no 0800 do ${current.partnerLabel ?? "iFood"} para falar com o cliente`}
              >
                Localizador{" "}
                <code className="sfr__code">{current.localizer}</code>
              </span>
            ) : null}
          </p>
        ) : null}

        <p className="sfr__amount">
          {money(current.totalCents)}
          <span className="sfr__amount-sub">
            {lines.length === 1 ? " · 1 item" : ` · ${lines.length} itens`}
          </span>
        </p>

        <ul className="sfr__lines">
          {/* Indice como chave: o mesmo produto aparece em DUAS linhas quando o
              cliente pede observacoes diferentes, e `productId` repetiria. */}
          {shown.map((line) => (
            <li key={line.key}>
              <span className="sfr__qty">{line.quantity}×</span>
              {line.name}
            </li>
          ))}
          {hidden > 0 ? <li className="sfr__more">e mais {hidden}</li> : null}
        </ul>

        {current.note ? <p className="sfr__note">“{current.note}”</p> : null}

        {/* OBSERVACOES DA ENTREGA em destaque: e o que o cliente escreveu para
            o entregador ("portao azul", "nao tocar a campainha"). Exibicao
            obrigatoria da homologacao — e a chamada e a unica tela que o
            operador ve antes de aceitar. `pre-line` preserva as linhas. */}
        {current.deliveryObservations ? (
          <div className="sfr__delivery-obs" role="status">
            <span className="sfr__delivery-obs-label">
              {t("orders.storefrontAlert.deliveryNotes")}
            </span>
            <p className="sfr__delivery-obs-text">
              {current.deliveryObservations}
            </p>
          </div>
        ) : null}

        {/* AGENDADO vem ANTES do cronometro e com destaque proprio: sem a
            faixa, o mm:ss subindo e lido como "esta atrasando" e alguem manda
            produzir um pedido prometido para amanha. */}
        {schedule ? (
          <p className="sfr__scheduled" role="status">
            {t("orders.storefrontAlert.scheduled", { when: schedule })}
          </p>
        ) : null}

        {/* O CRONOMETRO DO AGENDADO CONTA DA JANELA, NAO DA CRIACAO.
            `elapsedLabel(createdAt)` so aparece no ramo IMEDIATO: num pedido
            marcado ele media o tempo desde a compra do cliente, que sobe
            para as centenas de minutos e e lido como atraso. Ver
            `scheduleCountdown`. */}
        {scheduleClock ? (
          <p className={`sfr__timer is-${scheduleClock.state}`} role="status">
            {scheduleClock.state === "late"
              ? t("orders.storefrontAlert.scheduleLate", {
                  clock: scheduleClock.clock,
                })
              : t("orders.storefrontAlert.scheduleAhead", {
                  clock: scheduleClock.clock,
                })}
            {queued > 0 ? (
              <span className="sfr__queued">+{queued} na fila</span>
            ) : null}
          </p>
        ) : (
          <p className="sfr__timer">
            {"esperando há "}
            <strong>{elapsedLabel(current.createdAt, now)}</strong>
            {queued > 0 ? (
              <span className="sfr__queued">+{queued} na fila</span>
            ) : null}
          </p>
        )}

        {/* SLA de aceite do iFood: contagem REGRESSIVA, com estado proprio
            para 'vencendo' (< 2 min) e 'vencido' — depois do prazo o parceiro
            cancela sozinho e a venda ja foi. */}
        {sla ? (
          <p
            className={`sfr__sla is-${sla.state}`}
            role={sla.state === "ok" ? undefined : "status"}
          >
            {sla.state === "overdue"
              ? "Prazo de aceite vencido há "
              : sla.state === "warning"
                ? "Vencendo: aceite em "
                : "Aceitar em "}
            <strong>{sla.clock}</strong>
            {sla.state === "overdue"
              ? ` — o ${current.partnerLabel ?? "iFood"} pode cancelar`
              : null}
          </p>
        ) : null}

        {sound.blocked ? (
          <p className="sfr__blocked">
            {t("orders.storefrontAlert.soundBlocked")}
          </p>
        ) : null}

        {/* P0-08: a chamada de UMA fonte nao pode mascarar a cegueira da
            OUTRA. Enquanto o operador atende este pedido, a nota diz que ha
            uma consulta falhando — pode existir fila que ninguem esta vendo. */}
        {degradedMessages.length > 0 ? (
          <p className="sfr__degraded-note" role="status">
            {degradedMessages.join(" · ")}
          </p>
        ) : null}

        {/* O aviso do aceite ANTERIOR nao pode ser enterrado pelo bilhete
            seguinte: numa fila cheia o operador aceita tres pedidos seguidos, e
            o que ficou sem corrida foi o primeiro. */}
        {deliveryGap !== null ? (
          <p className="sfr__gap-note" role="alert">
            {t("orders.storefrontAlert.noRunBody", { name: deliveryGap })}
          </p>
        ) : null}

        {/* Comparar com `variables` amarra o erro ao bilhete que falhou. Sem
            isso a falha de um pedido ficaria pendurada na tela do PROXIMO, que
            ainda nem foi tentado — e o operador recusaria um pedido bom. */}
        {accept.isError && accept.variables === current.id ? (
          <p className="sfr__error" role="status">
            {t("orders.storefrontAlert.acceptFailed")}
          </p>
        ) : null}

        <div className="sfr__actions">
          <button
            type="button"
            className="sfr__btn sfr__btn--ghost"
            onClick={openInbox}
          >
            {t("orders.storefrontAlert.viewOrders")}
          </button>
          <button
            type="button"
            className="sfr__btn sfr__btn--accept"
            disabled={accept.isPending}
            onClick={() => accept.mutate(current.id)}
          >
            {accept.isPending ? "Aceitando…" : "Aceitar"}
          </button>
        </div>

        <p className="sfr__hint">
          {t("orders.storefrontAlert.rejectHint")}
        </p>
      </div>
    </dialog>,
    document.body,
  );
}
