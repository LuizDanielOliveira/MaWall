import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  api,
  newClientRequestId,
  ShopError,
  type Fulfillment,
  type JourneyStep,
  type CardChallenge,
  type OnlineCharge,
  type PaymentStatus,
  type Store,
  type TrackedOrder,
} from "../api";
import { Icon } from "../components/Icon";
import { Sheet } from "../components/Sheet";
import { OfflineBanner, ToastHost } from "../components/Toast";
import {
  hasPublishedPhone,
  StoreContact,
  storeTime,
} from "../components/StoreContact";
import {
  advanceJourney,
  canCancel,
  isBadEnding,
  primaryActionFor,
  isTerminal,
  modalityOf,
  settlesActiveOrder,
  showsPromise,
  stepFromTracked,
  trailFor,
  type TrailKey,
  type TrailRung,
} from "../state/journey";
import { copyText } from "../state/copy-text";
import { scheduledView } from "../state/schedule";
import { startSerialPolling } from "../state/serial-poll";
import { sharedOrderRead } from "../state/shared-order-read";
import type { OrderViewModel } from "../state/order-view";
import { to } from "../strings-order";
import { showToast } from "../state/toasts";
import { money } from "../format";
import { t } from "../strings";

/**
 * Quantas consultas seguidas podem falhar antes de a tela ADMITIR.
 *
 * O acompanhamento engolia toda falha (`.catch(() => undefined)`) e continuava
 * perguntando em intervalo fixo, para sempre. Duas consequencias: a linha
 * "Atualizado as HH:MM" afirmava frescor que nao existia, e token invalido,
 * pedido apagado e "a loja esta demorando" ficavam indistinguiveis. Tres
 * falhas seguidas interrompem o ciclo e expõem uma tentativa manual.
 */
const MAX_TRACK_FAILURES = 3;
const TRACK_INTERVAL_MS = 25_000;

/**
 * CONFIRMACAO E ACOMPANHAMENTO.
 *
 * Esta tela tem DOIS donos e e a mesma para os dois:
 *
 *   - quem acabou de enviar o pedido e chegou aqui com tudo em memoria;
 *   - quem REABRIU o link `/pedir/:slug/p/:token` — de outra aba, de outro
 *     aparelho, no dia seguinte. Esse nao tem memoria nenhuma: o token na URL e
 *     o comprovante inteiro, e a tela nasce buscando o pedido no servidor.
 *
 * A segunda metade e a razao de quase todo `null` nas propriedades abaixo. O
 * caminho honesto quando um dado nao veio e nao mostrar a linha — e nunca
 * inventar: a modalidade vem da allow-list fechada do acompanhamento e passa a
 * ser a autoridade assim que a primeira leitura chega, inclusive depois de F5.
 *
 * A jornada vem do servidor derivada do pedido interno e da corrida. Esta tela
 * nao adivinha nada dela: so escolhe as palavras.
 */

/**
 * O endereco em UMA linha curta para o chip do mapa (Tela 03: "Rua do Porto,
 * 12 — Centro"). O geocoder manda a hierarquia inteira; os dois primeiros
 * segmentos sao rua e numero no formato que ele proprio emite.
 */
function shortPickupAddress(label: string): string {
  const parts = label.split(",").map((part) => part.trim());
  return parts.length > 2 ? `${parts[0]}, ${parts[1]}` : label;
}

/** `1500` vira "25:00". Segundos sempre com dois digitos, ou o relogio pisca. */
function formatCountdown(seconds: number): string {
  const minutos = Math.floor(seconds / 60);
  const resto = seconds % 60;
  return `${minutos}:${String(resto).padStart(2, "0")}`;
}

/**
 * O SELO DE PAGAMENTO CONFIRMADO.
 *
 * O que ele substitui: até aqui, o pagamento aprovado trocava o QR por uma
 * LINHA DE TEXTO no mesmo lugar onde estava o código. Quem acabou de pagar
 * pelo app do banco volta para a aba procurando uma resposta de "deu certo?" —
 * e uma frase entre um título e um relógio não é a resposta que o olho acha.
 *
 * O desenho é o do sistema: o anel de sucesso da loja, o mesmo raio dos outros
 * selos, e o traço do "certo" na cor de fundo do próprio anel. A animação é uma
 * só e curta — o anel cresce, o traço se desenha —, porque o gesto existe para
 * confirmar, não para entreter alguém que já terminou.
 *
 * `aria-hidden`: a frase logo abaixo ("Pagamento confirmado. A loja já foi
 * avisada.") é a versão falada, e ela já existia. Um selo anunciado seria a
 * mesma informação duas vezes para quem ouve.
 */
function PaidSeal() {
  return (
    <span className="shop-paid" aria-hidden="true">
      <svg viewBox="0 0 52 52" focusable="false">
        <circle className="shop-paid__ring" cx="26" cy="26" r="23" />
        <path className="shop-paid__tick" d="M15.5 26.8l7 6.9 14-14.4" />
      </svg>
    </span>
  );
}

/** A palavra de cada degrau. O mapa vive aqui; a ordem, em `state/journey.ts`. */
const TRAIL_LABEL: Record<TrailKey, string> = {
  sent: t.track.trailSent,
  payment: t.track.trailPayment,
  accepted: t.track.trailAccepted,
  preparing: t.track.trailPreparing,
  ready: t.track.trailReady,
  readyPickup: t.track.trailReadyPickup,
  dispatched: t.track.trailDispatched,
  delivered: t.track.trailDelivered,
  pickedUp: t.track.trailPickedUp,
  concluded: t.track.trailConcluded,
};

/** A segunda linha de cada degrau (Tela 03, tl-txt span) — frases ESTATICAS:
    hora por degrau exigiria timestamps por transicao que a API nao manda. */
const TRAIL_HINT: Record<TrailKey, string> = {
  sent: t.track.trailHintSent,
  payment: t.track.trailHintPayment,
  accepted: t.track.trailHintAccepted,
  preparing: t.track.trailHintPreparing,
  ready: t.track.trailHintReady,
  readyPickup: t.track.trailHintReadyPickup,
  dispatched: t.track.trailHintDispatched,
  delivered: t.track.trailHintDelivered,
  pickedUp: t.track.trailHintPickedUp,
  concluded: t.track.trailHintConcluded,
};

/** Receber um pedido ainda nao significa que a loja o aprovou. */
function trailCopy(rung: TrailRung): { label: string; hint: string } {
  if (rung.key === "accepted" && rung.state !== "done") {
    return rung.state === "now"
      ? { label: "Aguardando confirmação", hint: "A loja recebeu e ainda vai avaliar seu pedido." }
      : { label: "Confirmação da loja", hint: "A loja avalia o pedido depois que ele chegar." };
  }
  return { label: TRAIL_LABEL[rung.key], hint: TRAIL_HINT[rung.key] };
}

const COPY: Record<JourneyStep, { title: string; body: string }> = {
  // "Enviado", não "confirmado": o restaurante ainda vai aceitar. Dizer
  // confirmado aqui seria mentir sobre o estado, e a mentira aparece quando o
  // pedido for recusado.
  PENDING_REVIEW: { title: t.track.pendingTitle, body: t.track.pendingBody },
  ACEITO: { title: t.track.acceptedTitle, body: t.track.acceptedBody },
  EM_PREPARO: { title: t.track.preparingTitle, body: t.track.preparingBody },
  PRONTO: { title: t.track.readyTitle, body: t.track.readyBody },
  PRONTO_PARA_RETIRAR: {
    title: t.track.readyPickupTitle,
    body: t.track.readyPickupBody,
  },
  SAIU_PARA_ENTREGA: {
    title: t.track.dispatchedTitle,
    body: t.track.dispatchedBody,
  },
  ENTREGUE: { title: t.track.deliveredTitle, body: t.track.deliveredBody },
  RECUSADO: { title: t.track.rejectedTitle, body: t.track.rejectedBody },
  EXPIRADO: { title: t.track.expiredTitle, body: t.track.expiredBody },
  CANCELADO: { title: t.track.cancelledTitle, body: t.track.cancelledBody },
};

/**
 * A TELA PODE PARAR DE PERGUNTAR?
 *
 * O degrau terminal sozinho nunca decidiu isto: cobranca `PENDING` mantem o
 * ciclo vivo porque o Pix pode entrar depois do desfecho. `REFUND_PENDING` e o
 * mesmo caso pelo lado oposto — o dinheiro esta VOLTANDO, e parar aqui
 * congelaria "estamos devolvendo" na tela ate o cliente ligar para perguntar
 * se recebeu. So `REFUNDED` fecha esse assunto.
 *
 * Fora do componente de proposito: e a regra que decide se a tela fica viva na
 * pior hora do pedido, e regra assim merece teste que a execute.
 */
export function stopsTracking(
  step: JourneyStep | null,
  paymentStatus: PaymentStatus | null,
): boolean {
  // Desfecho ruim com dinheiro JA capturado: o servidor devolve pelo mesmo
  // trilho. Sao duas leituras do mesmo minuto — `PAID` antes de a intencao de
  // estorno existir, `REFUND_PENDING` depois — e as duas mantem o ciclo.
  const awaitingRefund =
    paymentStatus === "REFUND_PENDING" ||
    (step !== null && isBadEnding(step) && paymentStatus === "PAID");
  if (awaitingRefund) return false;
  return step !== null && isTerminal(step) && paymentStatus !== "PENDING";
}

/** A instrução depende da ação disponível; cartão nunca tem um código Pix. */
export function awaitingPaymentCopy(
  method: "PIX" | "CARD" | null,
  hasCharge: boolean,
): { title: string; body: string } {
  if (method === "CARD") {
    return { title: t.track.awaitingCardTitle, body: t.track.awaitingCardBody };
  }
  if (hasCharge) {
    return { title: t.track.awaitingPaymentTitle, body: t.track.awaitingPaymentBody };
  }
  if (method === "PIX") {
    return { title: t.track.awaitingPixCodeTitle, body: t.track.awaitingPixCodeBody };
  }
  return { title: t.track.awaitingPaymentTitle, body: t.track.awaitingUnknownPaymentBody };
}

/**
 * A FRASE do bloco de pagamento — ou `null` quando o que entra ali nao e frase
 * nenhuma, e sim o copia-e-cola do Pix com relogio e QR.
 *
 * O CARTAO SAI ANTES DA ARVORE DO PIX porque quase nada dela se aplica: nao ha
 * codigo para copiar, nao ha relogio para vencer e nao ha "o codigo nao saiu".
 * Sobram quatro desfechos, e "confirmando" existe porque a captura pode levar
 * alguns segundos depois do 3-D Secure — nesse intervalo o cliente precisa ler
 * que nao e para pagar de novo.
 *
 * O ESTORNO EM ANDAMENTO vem antes de "nao ha codigo nesta aba" e antes do
 * vencimento nos dois ramos: com o dinheiro voltando, qualquer frase sobre
 * pagar (ou sobre "ainda nao confirmado") e a resposta errada.
 */
export function paymentNoteFor(estado: {
  onlineMethod: "PIX" | "CARD" | null;
  paymentStatus: PaymentStatus | null;
  /** Desfecho ruim (`isBadEnding`): o pedido nao vai ser preparado. */
  failed: boolean;
  /** O QR desta sessao esta em maos — ele nao sobrevive ao recarregamento. */
  hasCharge: boolean;
  /** O relogio do codigo chegou a zero nesta aba. */
  codeExpired: boolean;
  awaitingOnlinePayment: boolean;
}): string | null {
  const {
    onlineMethod,
    paymentStatus,
    failed,
    hasCharge,
    codeExpired,
    awaitingOnlinePayment,
  } = estado;
  if (onlineMethod === "CARD") {
    if (paymentStatus === "PAID") return t.track.payCardApproved;
    // O estorno fala o TRILHO REAL. A frase unica dizia "pelo mesmo Pix" nos
    // dois ramos: quem pagou no cartao procurava no extrato um Pix que nunca
    // fez, nao achava, e ligava para a loja por um estorno que estava certo.
    if (paymentStatus === "REFUNDED") return t.track.payRefundedCard;
    if (paymentStatus === "REFUND_PENDING") return t.track.payRefundPending;
    if (failed && paymentStatus === "PENDING") return t.track.payVoidPendingUnknown;
    if (paymentStatus === "EXPIRED") return t.track.payCardExpired;
    return t.track.payCardPending;
  }
  if (paymentStatus === "PAID") return t.track.payPaid;
  /*
   * Aqui `onlineMethod` e `PIX` ou `null`, e os dois desfechos sao diferentes:
   * o Pix pode nomear o trilho, e quem REABRIU o link (sem memoria da forma)
   * so pode dizer "pela mesma forma que voce pagou" — o mesmo cuidado do
   * titulo neutro do bloco.
   */
  if (paymentStatus === "REFUNDED") {
    return onlineMethod === "PIX"
      ? t.track.payRefunded
      : t.track.payRefundedUnknown;
  }
  if (paymentStatus === "REFUND_PENDING") return t.track.payRefundPending;
  // O pedido nao vai andar, mas o codigo desta aba ainda e colavel no app do
  // banco. Oferecer o copia-e-cola aqui seria convidar o cliente a pagar por
  // comida que ninguem vai fazer.
  if (failed && paymentStatus === "PENDING") {
    return onlineMethod === "PIX" ? t.track.payVoidPending : t.track.payVoidPendingUnknown;
  }
  if (!hasCharge) {
    return awaitingOnlinePayment && onlineMethod === "PIX"
      ? t.track.payUnavailable
      : t.track.payPendingNoCode;
  }
  if (paymentStatus === "EXPIRED" || codeExpired) return t.track.payExpired;
  return null;
}

export function DoneScreen({
  slug,
  store,
  token,
  initialStep,
  initialTotalCents,
  fulfillment,
  paymentLabel,
  charge: chargeDaSessao,
  cardChallenge,
  scheduledFor = null,
  awaitingOnlinePayment,
  onlineMethod = null,
  newOrderBlocked,
  onTrackingConfirmed,
  onOrderSettled,
  onNewOrder,
  onViewMenu,
  renderView,
  onRate,
  onBackFromRate,
  onReviewed,
}: {
  slug: string;
  store: Store;
  token: string;
  /** `null` = a tela nasceu do link, sem memoria: pergunta ao servidor. */
  initialStep: JourneyStep | null;
  initialTotalCents: number | null;
  /** So quem acabou de pedir sabe; o link nao carrega isso. */
  fulfillment: Fulfillment | null;
  paymentLabel: string | null;
  /**
   * O QR emitido no envio. Vive SO nesta sessao de proposito: nada de pagamento
   * vai para o `localStorage`, e recarregar a pagina deixa o cliente com o
   * ESTADO do pagamento (que vem do servidor) em vez do codigo.
   */
  charge: OnlineCharge | null;
  /**
   * O DESAFIO DO BANCO EMISSOR (3-D Secure), quando ele pede um.
   *
   * `null` no caso comum — a maioria esmagadora dos cartoes nao abre desafio —
   * e tambem depois de um recarregamento, porque o `creq` e de uso unico e nao
   * sobrevive de proposito. Ver `placed.cardChallenge` em `App.tsx`.
   */
  cardChallenge: CardChallenge | null;
  /**
   * PARA QUANDO o pedido foi agendado, em ISO com fuso — como o SERVIDOR o
   * devolveu no envio. `null` e o pedido de sempre, para agora.
   *
   * SEMENTE, e nao mais a unica fonte (29/08). Quem acabou de enviar tem esta
   * prop; quem REABRIU o link nao tem memoria de sessao nenhuma — e para esse
   * o acompanhamento passou a devolver `scheduledFor`, que sobrescreve daqui.
   * Sem nenhum dos dois a tela nao diz nada sobre horario: nunca chuta um.
   */
  scheduledFor?: string | null;
  /** O cliente escolheu pagar agora — mesmo que o QR nao tenha saido. */
  awaitingOnlinePayment: boolean;
  /**
   * QUAL pagamento online — e `null` quando esta tela não tem como saber.
   *
   * O cartão não tem código para copiar, não tem prazo para vencer e não pede
   * nada do cliente depois do envio: ele muda o título e reduz o bloco a três
   * desfechos. Reaproveitar as frases de Pix aqui faria a confirmação de um
   * cartão aprovado mandar a pessoa abrir o app do banco.
   *
   * `null` é o caso de quem REABRIU o link: a forma de pagamento vive só na
   * memória de quem acabou de enviar, e o acompanhamento não a devolve (o
   * link circula em grupo de família, e o corpo dele é uma lista fechada de
   * oito campos). Aí o título fica neutro — chutar "Pix" afirmaria a forma
   * errada para metade dos pedidos.
   */
  onlineMethod?: 'PIX' | 'CARD' | null;
  /** Resultado ainda incerto: outra UUID permanece proibida. */
  newOrderBlocked: boolean;
  /** O tracking resolveu o POST antes incerto e pode liberar outro pedido. */
  onTrackingConfirmed: (trackingToken: string) => void;
  /**
   * O pedido TERMINOU (entregue/retirado/cancelado) ou o token morreu (Onda
   * 5): quem recebe da baixa no tombstone e a faixa do cardapio some. A
   * descoberta pode acontecer aqui — o acompanhamento desta tela e uma das
   * duas fontes de verdade da baixa (a outra e a propria faixa).
   */
  onOrderSettled: (trackingToken: string) => void;
  onNewOrder: () => void;
  /** O circulo de voltar do ck-head (Tela 03): so navega ao cardapio. */
  onViewMenu: () => void;
  renderView?: (view: OrderViewModel) => ReactNode;
  onRate?: () => void;
  onBackFromRate?: () => void;
  onReviewed?: () => void;
}) {
  const [step, setStep] = useState<JourneyStep | null>(initialStep);
  const [tracked, setTracked] = useState<TrackedOrder | null>(null);
  const [checking, setChecking] = useState(false);
  const refreshQuery = useRef<(() => Promise<void>) | null>(null);
  const [pixCopied, setPixCopied] = useState(false);
  const [totalCents, setTotalCents] = useState<number | null>(
    initialTotalCents,
  );
  const [placedAt, setPlacedAt] = useState<number | null>(null);
  /** O numero do balcao (Tela 03, "Pedido #2534") — chega pelo tracking. */
  const [displayCode, setDisplayCode] = useState<string | null>(null);
  /**
   * O CODIGO DA PORTA — o numero que o cliente dita ao entregador.
   *
   * Estado e nao prop: ele nasce no DESPACHO, muito depois do envio, entao
   * nenhuma sessao pode te-lo na memoria. Quem abre o link no celular do
   * marido, com o motoboy na portaria, precisa ve-lo igual.
   */
  const [doorCode, setDoorCode] = useState<string | null>(null);
  /**
   * A HORA AGENDADA, semeada pela sessao e confirmada pelo servidor.
   *
   * Estado, e nao a prop direto: quem reabre o link noutro aparelho nasce sem
   * memoria nenhuma, e e o tracking que traz a hora. Ver o `!== undefined` no
   * `ask()` — ele e o que separa "API antiga" de "para agora".
   */
  const [scheduledAt, setScheduledAt] = useState<string | null>(scheduledFor);
  const [trackedFulfillment, setTrackedFulfillment] =
    useState<Fulfillment | null>(fulfillment);
  const [rejectReason, setRejectReason] = useState<string | null>(null);
  const [promised, setPromised] = useState<{ from: number; to: number } | null>(
    null,
  );
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [serverClock, setServerClock] = useState<{
    serverAt: number;
    monotonicAt: number;
  } | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [visible, setVisible] = useState(
    () => document.visibilityState !== "hidden",
  );
  /**
   * SO A FALHA vira estado (B-02): o sucesso do copiar agora e um toast
   * (`showToast`), que confirma e sai da frente — o rotulo do botao nao muda
   * mais. A falha continua INLINE e persistente de proposito: ela carrega uma
   * instrucao ("selecione o codigo e copie manualmente") que precisa ficar na
   * tela enquanto a pessoa a executa.
   */
  const [copyError, setCopyError] = useState<"link" | "pix" | null>(null);
  const [journeyAnnouncement, setJourneyAnnouncement] = useState("");
  const [pixAnnouncement, setPixAnnouncement] = useState("");
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus | null>(
    awaitingOnlinePayment ? "PENDING" : null,
  );
  /**
   * A LOJA JA RECEBEU ESTE PEDIDO?
   *
   * Comeca em `awaitingOnlinePayment` porque quem acabou de escolher pagar
   * agora ainda nao tem resposta de tracking nenhuma, e a primeira pintura e
   * justamente onde a frase errada aparece. O servidor corrige em seguida.
   */
  const [awaitingPayment, setAwaitingPayment] = useState(awaitingOnlinePayment);
  /*
   * O QR PASSOU A TER DUAS FONTES, e a segunda e a que salva o pedido.
   *
   * A prop e a memoria DESTA aba — ela existe so para quem acabou de enviar, e
   * some no F5. O acompanhamento traz a mesma coisa do SERVIDOR enquanto ainda
   * houver o que pagar, entao quem reabre o link noutro aparelho tambem
   * consegue pagar.
   *
   * A REGRA DE NAO PERSISTIR PAGAMENTO NO APARELHO CONTINUA DE PE: isto e
   * estado de componente, nao `localStorage`. O que mudou e que existe uma
   * fonte melhor que a memoria da aba, e ela e o servidor.
   */
  const [charge, setCharge] = useState<{
    qrCodeText: string;
    qrCodeImageUrl: string | null;
    expiresAt: string;
  } | null>(chargeDaSessao);
  /** Segundos que faltam para o codigo vencer. Conta de verdade, e para em 0. */
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  useEffect(() => { setPixCopied(false); }, [charge?.qrCodeText]);

  /** `gone` = o servidor não conhece mais este token; `stale` = rede. */
  const [trackError, setTrackError] = useState<"gone" | "stale" | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const failures = useRef(0);
  const announcedPixMilestones = useRef(new Set<number>());
  const previousStep = useRef<JourneyStep | null>(initialStep);

  /*
   * CANCELAR O PEDIDO — duas etapas, sem `window.confirm`.
   *
   * O gesto só existe em `PENDING_REVIEW` (ver `canCancel`): é a janela em que
   * o servidor ainda aceita a desistência por CAS. A confirmação abre na mesma
   * camada (`Sheet`) do resto do app, e a chave idempotente nasce UMA vez por
   * intenção: o "tentar de novo" depois de uma falha de rede colide no mesmo
   * comando em vez de virar uma segunda transição.
   */
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<"conflict" | "failed" | null>(
    null,
  );
  const cancelKey = useRef<string | null>(null);

  /*
   * O ACOMPANHAMENTO SEGUE A JORNADA, e não morre no aceite.
   *
   * A versão anterior parava de perguntar assim que o estado saía de
   * `PENDING_REVIEW`: dois segundos depois de a loja aceitar, a tela congelava
   * — e "já saiu para entrega?" continuava sem resposta, que é a pergunta que
   * faz o cliente ligar. Agora ele para nos estados TERMINAIS (ver
   * `isTerminal`), e não no primeiro que muda.
   */
  useEffect(() => {
    // A regra de quando o ciclo acaba mora em `stopsTracking` — inclusive o
    // estorno em andamento, que e o motivo de a tela continuar viva depois de
    // um desfecho ruim: parar ali deixaria "pagamento confirmado" ao lado de
    // um pedido cancelado, e o cliente ligando para perguntar do dinheiro.
    // The query exists even at a terminal step for an explicit receipt read.
    // Only the established stopsTracking rule decides recurring polling.
    let cancelled = false;
    let controller: AbortController | null = null;

    const read = sharedOrderRead(async () => {
      setChecking(true);
      controller?.abort();
      controller = new AbortController();
      await api
        .track(slug, token, { signal: controller.signal })
        .then((result) => {
          if (cancelled) return;
          failures.current = 0;
          setTrackError(null);
          setTracked(result);
          const next = stepFromTracked(result);
          // O schema exige o degrau da allowlist antes de entregar a resposta.
          if (next) setStep((current) => advanceJourney(current, next));
          // Pedido que TERMINOU da baixa no tombstone (Onda 5): a faixa do
          // cardapio nao pode continuar prometendo um acompanhamento que
          // acabou. Esta tela segue aberta normalmente — so a lista muda.
          if (next && settlesActiveOrder(next)) onOrderSettled(token);
          setTotalCents(result.totalCents);
          setPlacedAt(Date.parse(result.placedAt));
          setDisplayCode(result.displayCode ?? null);
          /*
           * `!== undefined` E A REGRA INTEIRA, e um `?? null` aqui apagaria o
           * agendamento de quem acabou de pedir.
           *
           * Ausente = API anterior ao campo: ela nao esta afirmando nada, e a
           * memoria da sessao continua valendo. `null` = o servidor afirmando
           * "para agora". Colapsar os dois faria toda tela conversando com uma
           * API antiga perder a hora marcada no primeiro poll — quinze segundos
           * depois de a pessoa te-la escolhido.
           */
          if (result.scheduledFor !== undefined) {
            setScheduledAt(result.scheduledFor);
          }
          setTrackedFulfillment(result.fulfillment);
          const serverAt = Date.parse(result.serverNow);
          if (Number.isFinite(serverAt)) {
            setUpdatedAt(serverAt);
            setServerClock({ serverAt, monotonicAt: performance.now() });
          }
          setRejectReason(result.rejectReason ?? null);
          // O mesmo token que o POST idempotente devolveu agora resolveu no
          // tracking. Só então outra UUID pode ser criada.
          onTrackingConfirmed(token);
          // O ESTADO do pagamento vem do servidor, e nao do relogio desta aba:
          // o cliente pode ter pago pelo app do banco em outro aparelho, e e o
          // provedor quem sabe.
          setPaymentStatus(result.paymentStatus);
          // `?? false` e nao `?? awaitingPayment`: uma API anterior a este
          // campo nao esta escondendo o pedido de ninguem, e herdar o valor
          // anterior manteria a frase de "pague primeiro" para sempre contra
          // ela.
          setAwaitingPayment(result.awaitingPayment ?? false);
          /*
           * `!== undefined` e nao `?? null`, pela mesma razao de
           * `scheduledFor`: `undefined` e uma API anterior a este campo, e ali
           * apagar o QR que a sessao ja tem tiraria da mao do cliente a unica
           * forma de pagar — quinze segundos depois de ele ter pedido. `null` e
           * o servidor afirmando que nao ha mais o que pagar (pago, vencido,
           * decidido), e ali apagar e a coisa certa: um QR que sobrevive ao
           * desfecho convida a pagar duas vezes.
           */
          if (result.paymentAction !== undefined) {
            setCharge(result.paymentAction);
          }
          /*
           * `!== undefined` pela mesma regra das outras tres formas da porta,
           * e aqui o `null` importa MAIS que nos outros campos: ele e o
           * servidor dizendo que o codigo foi gasto — conferido pelo motoboy
           * ou liberado pela loja. Herdar o valor anterior deixaria na tela um
           * numero que o servidor ja recusa, e o cliente o ditaria na porta
           * achando que o sistema quebrou.
           */
          if (result.deliveryCode !== undefined) {
            setDoorCode(result.deliveryCode);
          }
          setPromised(
            result.promisedWindow
              ? {
                  from: Date.parse(result.promisedWindow.from),
                  to: Date.parse(result.promisedWindow.to),
                }
              : null,
          );
        })
        .catch((caught: unknown) => {
          if (cancelled) throw caught;
          if (
            caught instanceof ShopError &&
            caught.code === "request_aborted"
          ) {
            throw caught;
          }
          // 404 é o mesmo 404 uniforme de qualquer token desconhecido, e
          // insistir nele não muda nada: para na primeira, sem gastar mais três
          // tentativas para dar a mesma resposta. O tombstone morre junto: uma
          // faixa que reabre um 404 promete um comprovante que não existe.
          if (caught instanceof ShopError && caught.status === 404) {
            onOrderSettled(token);
            setTrackError("gone");
            throw caught;
          }
          failures.current += 1;
          if (failures.current >= MAX_TRACK_FAILURES) setTrackError("stale");
          throw caught;
        })
        .finally(() => { if (!cancelled) setChecking(false); });
    });
    // Polling preserves its established error classification/backoff, while a
    // manual gesture receives the rejection of its own shared request.
    const ask = async () => { await read().catch(() => undefined); };
    const manualRead = read;
    refreshQuery.current = manualRead;

    // Consulta IMEDIATA quando a tela ainda não sabe de nada — é o caso de quem
    // abriu o link: esperar um ciclo olhando "carregando" seria a tela fingindo que
    // não sabe o que fazer. Quem acabou de enviar já recebeu o estado junto com
    // a resposta do envio, e perguntar de novo no mesmo segundo seria uma
    // requisição por nada.
    // Sempre imediata: alem do estado, traz serverNow para relogio e Pix. As
    // proximas so nascem 25 s DEPOIS de a anterior assentar.
    const stopPolling = !online || !visible || stopsTracking(step, paymentStatus) || trackError
      ? () => undefined
      : startSerialPolling(
          ask,
          () => Math.min(120_000, TRACK_INTERVAL_MS * 2 ** failures.current),
        );
    return () => {
      cancelled = true;
      stopPolling();
      controller?.abort();
      if (refreshQuery.current === manualRead) refreshQuery.current = null;
    };
  }, [
    slug,
    token,
    step,
    paymentStatus,
    online,
    visible,
    trackError,
    retryTick,
    onTrackingConfirmed,
    onOrderSettled,
  ]);

  /*
   * O RELOGIO DO PIX conta o tempo que o codigo ainda tem.
   *
   * Um "expira em 30 minutos" fixo mente a partir do segundo seguinte, e o
   * cliente que volta meia hora depois copia um codigo morto e leva erro no app
   * do banco sem entender por que. Chegando a zero, a tela deixa de oferecer o
   * copia-e-cola em vez de continuar sugerindo um pagamento impossivel.
   */
  useEffect(() => {
    if (!charge || !serverClock) return;
    const deadline = Date.parse(charge.expiresAt);
    // Data que nao da para entender: mostra o codigo SEM relogio, em vez de um
    // "NaN:NaN" ao lado de uma cobranca legitima. O codigo continua valendo; o
    // que falta e so a contagem.
    if (!Number.isFinite(deadline)) return;
    const tick = () => {
      const serverNow =
        serverClock.serverAt + (performance.now() - serverClock.monotonicAt);
      const left = Math.max(0, Math.floor((deadline - serverNow) / 1000));
      setSecondsLeft(left);
      const milestone = left === 0 ? 0 : left <= 60 ? 60 : left <= 300 ? 300 : null;
      if (milestone !== null && !announcedPixMilestones.current.has(milestone)) {
        announcedPixMilestones.current.add(milestone);
        setPixAnnouncement(
          milestone === 0
            ? t.track.pixExpiredAnnouncement
            : milestone === 60
              ? t.track.pixOneMinute
              : t.track.pixFiveMinutes,
        );
      }
      return left;
    };
    if (tick() === 0) return;
    const timer = setInterval(() => {
      if (tick() === 0) clearInterval(timer);
    }, 1_000);
    return () => clearInterval(timer);
  }, [charge, serverClock]);

  // Offline: a tela continua mostrando o ultimo estado CONHECIDO e diz que e o
  // ultimo conhecido. Um spinner eterno faria o cliente achar que travou.
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    if (!step) return;
    const titulo =
      awaitingPayment && step === 'PENDING_REVIEW'
        ? awaitingPaymentCopy(onlineMethod, Boolean(charge)).title
        : COPY[step].title;
    document.title = `${titulo} · ${store.name}`;
    if (previousStep.current && previousStep.current !== step) {
      setJourneyAnnouncement(t.track.statusChanged(titulo));
    }
    previousStep.current = step;
  }, [awaitingPayment, onlineMethod, charge, step, store.name]);

  // Reabriu o link e a primeira resposta ainda não chegou. Enquanto isso a tela
  // diz o que está fazendo — em vez de piscar uma confirmação sem pedido.
  if (step === null) {
    return (
      <main
        className={online ? "shop" : "shop is-offline"}
        id="conteudo-principal"
      >
        {!online ? <OfflineBanner /> : null}
        <div className="shop-done2">
          <h1
            className="shop-done2__title"
            data-step-title="done"
            tabIndex={-1}
          >
            {trackError === "gone" ? t.track.goneTitle : t.track.loadingTitle}
          </h1>
          <p className="shop-done2__body">
            {trackError === "gone" ? t.track.goneHint : t.track.loadingBody}
          </p>
          {trackError ? <StoreContact store={store} /> : null}
        </div>
      </main>
    );
  }

  /*
   * A FRASE MUDA QUANDO A LOJA AINDA NAO RECEBEU O PEDIDO.
   *
   * `COPY.PENDING_REVIEW` diz "aguardando a confirmacao da loja" e "assim que a
   * cozinha aceitar, seu pedido entra na fila". Numa filial que exige pagamento
   * antes isso e falso nas duas linhas: a loja nao tem o pedido, a cozinha nao
   * vai aceitar nada, e ninguem la sabe que ele existe. Quem le aquela frase
   * espera — e esperar e exatamente o que nao resolve.
   *
   * A substituicao acontece so no degrau de revisao: nos desfechos e depois do
   * aceite o pedido ja andou, e `awaitingPayment` do servidor tambem ja e
   * falso ali. As duas condicoes concordam de proposito — uma resposta atrasada
   * nao pode fazer a tela voltar a pedir pagamento de um pedido em preparo.
   */
  const copy =
    awaitingPayment && step === 'PENDING_REVIEW'
      ? awaitingPaymentCopy(onlineMethod, Boolean(charge))
      : COPY[step];
  const failed = isBadEnding(step);
  /**
   * Qual é A ação desta tela, agora.
   *
   * `hasPickupAddress` só é verdade em RETIRADA: mandar quem espera entrega
   * "como chegar" até o restaurante seria o conselho oposto ao certo. Quando a
   * modalidade não veio (a tela nasceu do link colado, sem memória da sessão),
   * `fulfillment` é `null` e o endereço não conta — errar para o lado de não
   * oferecer é mais barato que mandar o cliente sair de casa.
   */
  const primary = primaryActionFor(step, {
    hasContact: hasPublishedPhone(store),
    hasPickupAddress: fulfillment === 'PICKUP' && Boolean(store.addressLabel),
  });
  const modality = modalityOf(step, trackedFulfillment);
  // A escada precisa saber da retencao pelo mesmo motivo que o titulo: sem
  // isso ela marca "Confirmado pela loja" como o degrau de agora num pedido
  // que a loja nem recebeu.
  const steps = trailFor(step, trackedFulfillment, awaitingPayment);
  /** Havia cobrança online? Decide a frase extra da confirmação de cancelar. */
  const hasOnlinePayment = awaitingOnlinePayment || paymentStatus !== null;
  /** A frase do bloco de pagamento; `null` = quem entra ali é o código. */
  const paymentNote = paymentNoteFor({
    onlineMethod,
    paymentStatus,
    failed,
    hasCharge: Boolean(charge),
    codeExpired: secondsLeft === 0,
    awaitingOnlinePayment: awaitingPayment,
  });

  /*
   * O ETA PROTAGONISTA (Onda 5). "Quando fica pronto?" e a pergunta desta
   * tela, e ela morava numa linha de tabela. Sobe para Display hero — a faixa
   * RELATIVA ("Pronto em 20–40 min") em cima, a hora ABSOLUTA da janela
   * prometida como legenda embaixo.
   *
   * A relativa e recontada do RELOGIO DO SERVIDOR (o mesmo `serverClock` do
   * Pix): a faixa fixa de preparo recomecava a cada abertura da tela — uma
   * hora depois ainda prometia os mesmos 40 minutos. Sem janela prometida, a
   * faixa de preparo da loja continua sendo o unico numero honesto; sem
   * relogio do servidor, a janela absoluta assume o posto de hero em vez de
   * uma conta com o relogio do aparelho, que pode estar em qualquer fuso.
   *
   * `showsPromise` decide se ALGUMA previsao ainda responde alguma coisa —
   * entregue, pronto-para-retirar e desfechos ruins nao ganham promessa.
   */
  const serverNowMs =
    serverClock === null
      ? null
      : serverClock.serverAt + (performance.now() - serverClock.monotonicAt);
  /*
   * O AGENDAMENTO, resolvido uma vez para os dois lugares que o dizem: o ETA
   * hero e a linha de fatos. O relogio da conta e o do SERVIDOR quando ele ja
   * respondeu — "hoje" e "amanha" viram a data errada perto da meia-noite se
   * calculados no relogio do aparelho, que pode estar em qualquer fuso.
   */
  const scheduleNowMs = serverNowMs ?? Date.now();
  const scheduled = scheduledAt
    ? scheduledView(scheduledAt, scheduleNowMs, store.locale, store.timezone)
    : null;

  /*
   * A ANATOMIA DA TELA 03 (Onda Paridade): kicker uppercase em cima, o
   * NUMERO gigante no meio, legenda embaixo. Com janela prometida e relogio
   * do servidor, o numero e a HORA em que fica pronto ("20:05") com o
   * "~ N min" menor ao lado — o desenho literal do mockup. A honestidade das
   * ondas anteriores continua: janela vencida nunca mostra hora do passado
   * ("a qualquer momento" assume), e sem relogio do servidor a janela
   * absoluta sobe de posto em vez de uma conta com o relogio do aparelho.
   */
  let etaKicker: string | null = null;
  let etaHero: string | null = null;
  let etaSmall: string | null = null;
  let etaLegend: string | null = null;
  let etaClock = false;
  if (!awaitingPayment && scheduled && showsPromise(step)) {
    /*
     * O PEDIDO AGENDADO TOMA O HERO — e ele vem ANTES da janela prometida de
     * proposito. Num pedido para amanha as 20h, "Pronto em 20-40 min" e a
     * unica frase da tela que a pessoa vai lembrar, e ela e falsa: a cozinha
     * so comeca no dia marcado. O dia sobe para o kicker e a HORA fica sendo
     * o numero gigante, que e a mesma anatomia do "Pronto por volta de".
     */
    etaKicker = t.schedule.scheduledDay(scheduled.day);
    etaClock = true;
    etaHero = scheduled.time;
  } else if (!awaitingPayment && showsPromise(step)) {
    if (promised) {
      etaLegend = t.track.promisedRange(
        storeTime(promised.from, store),
        storeTime(promised.to, store),
      );
      if (serverNowMs !== null) {
        const minutesFrom = Math.max(
          0,
          Math.floor((promised.from - serverNowMs) / 60_000),
        );
        const minutesTo = Math.max(
          minutesFrom,
          Math.ceil((promised.to - serverNowMs) / 60_000),
        );
        if (minutesTo <= 0) {
          etaHero = t.track.etaAnyMoment;
        } else {
          etaKicker = t.track.etaKicker;
          etaClock = true;
          etaHero = storeTime(promised.to, store);
          etaSmall = t.track.etaAbout(minutesTo);
        }
      } else {
        etaKicker = t.track.etaKicker;
        etaHero = etaLegend;
        etaLegend = null;
      }
    } else {
      etaKicker = t.track.etaKickerPrep;
      etaHero = t.track.etaRange(
        store.prepMinutes.min,
        store.prepMinutes.max,
      );
    }
  }

  /**
   * A chegada POS-ENVIO ganha o desenho do sucesso (Onda 5): circulo em
   * spring, check tracado, titulo entrando 80ms depois. So quem acabou de
   * enviar (`initialStep` em memoria) — quem reabriu o link nao acabou de
   * conquistar nada, e a coreografia mentiria a comemoracao. Sob movimento
   * reduzido nada disso existe: as animacoes moram inteiras num bloco
   * `no-preference` e o estado base e o final.
   */
  const arrival = initialStep !== null && !failed && !awaitingPayment;

  const confirmCancel = async () => {
    if (cancelBusy) return;
    setCancelBusy(true);
    setCancelError(null);
    try {
      // A MESMA chave em toda tentativa desta intenção: um "tentar de novo"
      // depois do timeout colide no comando já executado em vez de abrir uma
      // segunda transição no servidor.
      const key = (cancelKey.current ??= newClientRequestId());
      const result = await api.cancel(slug, token, key);
      // O 200 só devolve desfechos (`CANCELADO`/`RECUSADO`/`EXPIRADO`), e
      // `advanceJourney` garante que resposta atrasada não regride a tela.
      setStep((current) => advanceJourney(current, result.status));
      // Todo desfecho do cancelamento TERMINA o pedido: baixa no tombstone,
      // pela mesma regra do acompanhamento (`settlesActiveOrder`).
      if (settlesActiveOrder(result.status)) onOrderSettled(token);
      setCancelOpen(false);
    } catch (caught) {
      if (caught instanceof ShopError && caught.status === 409) {
        // O aceite venceu a corrida. A frase explica que agora é com a loja —
        // e a leitura imediata abaixo traz o degrau verdadeiro (ACEITO) para
        // trás da camada, em vez de deixar "aguardando confirmação" na tela.
        setCancelError("conflict");
        failures.current = 0;
        setRetryTick((current) => current + 1);
      } else {
        setCancelError("failed");
      }
    } finally {
      setCancelBusy(false);
    }
  };

  const refresh = async () => {
    if (!online || !refreshQuery.current) throw new ShopError(0, "network_failure");
    await refreshQuery.current();
  };
  const paymentContent = (awaitingOnlinePayment || paymentStatus !== null ? (
          // O BLOCO DO PAGAMENTO AGRUPADO (B-09): titulo, instrucao, codigo,
          // botao, QR e relogio num cartao proprio — antes cada pedaco
          // flutuava solto na coluna e o codigo parecia prosa.
          //
          // PAGO veste o bloco inteiro de verde e troca o codigo pelo selo
          // (`is-paid`): o cliente que acabou de pagar precisa VER que
          // terminou, e nao ler uma linha de texto entre um QR e um relogio.
          <div
            className={
              paymentStatus === 'PAID' ? 'shop-pix is-paid' : 'shop-pix'
            }
            role="note"
          >
            {/*
              O SELO DE CONFIRMADO, desenhado e nao escrito: um anel que
              cresce e um "certo" que se desenha da esquerda para a direita.
              Aparece SO com o pagamento confirmado — em qualquer trilho
              online (Pix imediato, Pix de pedido agendado, cartao), porque a
              pergunta que ele responde e a mesma nos tres: "deu certo?".
              Quem pediu `prefers-reduced-motion` recebe o selo pronto, sem
              o traco correndo (a folha cuida disso).
            */}
            {paymentStatus === 'PAID' ? <PaidSeal /> : null}
            <strong>
              {onlineMethod === "CARD"
                ? t.track.payCardTitle
                : onlineMethod === "PIX"
                  ? t.track.payTitle
                  : t.track.payUnknownTitle}
            </strong>
            {/*
              A ARVORE DE FRASES saiu daqui para `paymentNoteFor` — cartao e
              Pix, os desfechos e o estorno em andamento. O que sobra no JSX e
              a unica bifurcacao visual que existe: uma frase, ou o bloco do
              copia-e-cola.

              O `paymentNote === null` so acontece com cobranca em maos (a
              propria funcao devolve frase quando nao ha `charge`); o `: null`
              final e para o compilador, que nao tem como saber disso.
            */}
            {paymentNote !== null ? (
              <div>{paymentNote}</div>
            ) : charge ? (
              <>
                <div>{t.track.payHowTo}</div>
                {/* O COPIA-E-COLA primeiro, e a imagem depois: quem está no
                    celular não consegue fotografar a própria tela, e é ele a
                    maioria de quem abre o link. */}
                <code className="shop-pix__code">{charge.qrCodeText}</code>
                <div>
                  <button
                    type="button"
                    className="shop-btn shop-btn--primary"
                    onClick={async () => {
                      setCopyError(null);
                      const ok = await copyText(charge.qrCodeText);
                      if (ok) showToast("ok", t.track.payCopied);
                      else setCopyError("pix");
                    }}
                  >
                    <Icon name="copy" />
                    {t.track.payCopy}
                  </button>
                </div>
                {copyError === "pix" ? (
                  <p className="shop-field__error" role="alert">
                    {t.track.payCopyFailed}
                  </p>
                ) : null}
                {charge.qrCodeImageUrl ? (
                  <img
                    className="shop-pix__qr"
                    src={charge.qrCodeImageUrl}
                    alt={t.track.payQrAlt}
                    width={256}
                    height={256}
                    decoding="async"
                    referrerPolicy="no-referrer"
                  />
                ) : null}
                {secondsLeft !== null ? (
                  // O relogio com papel proprio (B-09/D10): aviso em warning,
                  // numero tabular — os digitos trocam sem a linha tremer.
                  <div className="shop-pix__clock">
                    <Icon name="clock" />
                    <span>
                      {t.track.payExpiresIn(formatCountdown(secondsLeft))}
                    </span>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null);
  const challengeContent = (cardChallenge ? (
          <div className="shop-note is-action" role="alert">
            <strong>{t.track.challengeTitle}</strong>
            <p>{t.track.challengeBody}</p>
            <button
              type="button"
              className="shop-btn"
              onClick={() => {
                /*
                 * O ENDERECO NAO VIAJA NO LINK — so uma chave opaca.
                 *
                 * Ate 01/09/2026 o `url` do emissor ia no proprio fragmento, e
                 * `3ds.html` o abria depois de conferir apenas o esquema. Isso
                 * tornava a pagina uma moldura para qualquer site: bastava
                 * mandar a alguem `.../3ds.html#u=https://site-do-atacante` e a
                 * vitima via um dominio da loja, com cadeado, sob o titulo
                 * "Confirmacao do seu banco".
                 *
                 * Agora o destino e gravado num registro de uso unico no
                 * armazenamento DESTE navegador e o link leva so a chave. Um
                 * link montado por terceiro chega la sem registro e e recusado
                 * — ninguem escreve no `localStorage` do dominio da loja no
                 * aparelho de outra pessoa.
                 *
                 * A chave continua no FRAGMENTO, e nao na query, pelo motivo de
                 * sempre: fragmento nao viaja no pedido HTTP, entao nao entra
                 * em log de servidor nem em `Referer`.
                 */
                const chave = Array.from(
                  crypto.getRandomValues(new Uint8Array(16)),
                  (byte) => byte.toString(16).padStart(2, '0'),
                ).join('');
                try {
                  localStorage.setItem(
                    `mawall.3ds.${chave}`,
                    JSON.stringify({
                      u: cardChallenge.url,
                      c: cardChallenge.creq ?? null,
                      // DEZ MINUTOS. O desafio do emissor e uma acao com prazo
                      // e o `creq` e de uso unico: um registro que sobrevivesse
                      // a sessao so serviria para reabrir, amanha, um desafio
                      // que o banco ja consumiu.
                      exp: Date.now() + 10 * 60_000,
                    }),
                  );
                } catch {
                  // Armazenamento bloqueado (aba anonima, ajuste do
                  // navegador). A aba abre e recusa com a frase certa, que e
                  // melhor que um botao que nao faz nada.
                }
                // A confirmacao vive em /pedir/:slug/p/:token; o documento
                // estatico do desafio vive na raiz, independentemente da rota.
                window.open(`/3ds.html#k=${chave}`, '_blank');
              }}
            >
              {t.track.challengeAction}
            </button>
          </div>
        ) : null);
  const cancelDialog = (cancelOpen ? (
          <Sheet
            title={t.track.cancelConfirmTitle}
            onClose={() => {
              if (!cancelBusy) setCancelOpen(false);
            }}
            footer={
              <div className="shop-done2__actions">
                <button
                  type="button"
                  className="shop-btn shop-btn--primary"
                  disabled={cancelBusy || cancelError === "conflict"}
                  onClick={() => void confirmCancel()}
                >
                  {cancelBusy ? t.track.cancelling : t.track.cancelConfirm}
                </button>
                <button
                  type="button"
                  className="shop-btn shop-btn--ghost"
                  disabled={cancelBusy}
                  onClick={() => setCancelOpen(false)}
                >
                  {t.track.cancelKeep}
                </button>
              </div>
            }
          >
            <p>{t.track.cancelConfirmBody}</p>
            {/* Quem já mandou (ou está mandando) dinheiro decide OUTRA coisa:
                a frase do estorno entra antes da decisão, não depois. */}
            {hasOnlinePayment ? <p>{t.track.cancelRefundNote}</p> : null}
            {cancelError ? (
              <div role="alert">
                <p className="shop-field__error">
                  {cancelError === "conflict"
                    ? t.track.cancelConflict
                    : t.track.cancelFailed}
                </p>
                {cancelError === "conflict" ? (
                  <StoreContact store={store} />
                ) : null}
              </div>
            ) : null}
          </Sheet>
        ) : null);
  const shareActions = (<>
          <button
            type="button"
            className="shop-btn shop-btn--ghost"
             onClick={async () => {
              // O link E o comprovante, e agora ele carrega o TOKEN: copiar a
              // barra de enderecos antes desta frente entregava `/pedir/:slug`
              // — quem colasse abria o cardapio, nao o pedido.
               setCopyError(null);
               const ok = await copyText(window.location.href);
               // Sucesso vira toast (B-02): confirma e sai da frente, sem o
               // botao trocar de nome embaixo do dedo.
               if (ok) showToast("ok", t.track.linkCopied);
               else setCopyError("link");
            }}
          >
            <Icon name="copy" />
            {t.track.copyLink}
          </button>
          {typeof navigator.share === "function" ? (
            <button
              type="button"
              className="shop-btn shop-btn--ghost"
              onClick={async () => {
                setCopyError(null);
                try {
                  await navigator.share({
                    title: t.track.shareTitle,
                    url: window.location.href,
                  });
                } catch (caught) {
                  if (!(caught instanceof DOMException && caught.name === "AbortError")) {
                    // Falha TRANSITORIA sem instrucao longa: o toast de falha
                    // (B-02) diz a saida — copiar o link, que esta ao lado.
                    showToast("bad", t.track.shareFailed);
                  }
                }
              }}
            >
              <Icon name="share" />
              {t.track.shareLink}
            </button>
          ) : null}

  </>);
  const pixCode = charge && paymentNote === null ? (
    <div className="shop-pix">
      {charge.qrCodeImageUrl ? <img className="shop-pix__qr" src={charge.qrCodeImageUrl}
        alt={t.track.payQrAlt} width={256} height={256} decoding="async" referrerPolicy="no-referrer"
        aria-hidden={secondsLeft === 0 ? true : undefined} /> : null}
      <code className="shop-pix__code">{charge.qrCodeText}</code>
      <button type="button" className="shop-btn shop-btn--primary" disabled={secondsLeft === 0}
        onClick={async () => {
          setCopyError(null);
          const ok = await copyText(charge.qrCodeText);
          if (ok) { setPixCopied(true); showToast("ok", t.track.payCopied); }
          else setCopyError("pix");
        }}><Icon name="copy" />{pixCopied ? to.pix.copied : to.pix.copy}</button>
      {copyError === "pix" ? <p className="shop-field__error" role="alert">{t.track.payCopyFailed}</p> : null}
    </div>
  ) : null;

  if (renderView) return <>
    {renderView({ slug, token, store, tracked, step, fulfillment: trackedFulfillment, totalCents,
      displayCode, placedAt: placedAt === null ? null : new Date(placedAt).toISOString(), scheduledAt,
      paymentStatus, onlineMethod, awaitingPayment, secondsLeft, online, checking, trackError, updatedAt,
      serverNowMs, title: copy.title, body: copy.body, financialNote: paymentNote, paymentLabel,
      pixCode, paymentContent, challengeContent, cancelDialog,
      shareActions: <div className="shop-done2__actions shop-order__share">{shareActions}
        {copyError === "link" ? <p className="shop-field__error" role="alert">{t.track.copyFailed}</p> : null}
        <p className="shop-done2__save">{t.track.saveLink}</p>
      </div>,
      canCancel: canCancel(step), newOrderBlocked, refresh, onHome: onViewMenu, onNewOrder,
      onOpenCancel: () => { setCancelError(null); setCancelOpen(true); },
      onRate: onRate ?? onViewMenu, onBackFromRate: onBackFromRate ?? onViewMenu,
      onReviewed: () => { void refresh().catch(() => undefined); onReviewed?.(); },
    })}
    <p className="shop-sr" aria-live="polite" aria-atomic="true">{journeyAnnouncement}</p>
    <p className="shop-sr" aria-live="polite" aria-atomic="true">{pixAnnouncement}</p>
    <ToastHost />
  </>;

  return (
    <main
      className={online ? "shop" : "shop is-offline"}
      id="conteudo-principal"
    >
      {/* A faixa offline global (B-01): esta tela vive fora da arvore do
          cardapio e monta a propria faixa — o estado de conexao ela ja tinha. */}
      {!online ? <OfflineBanner /> : null}
      {/*
        DUAS COLUNAS NO DESKTOP (B-07): a historia do pedido (marca, titulo,
        ETA, trilha) a esquerda; os fatos e as acoes a direita. No celular os
        dois grupos empilham na mesma ordem de leitura. `data-arrival` fica
        como ESTADO da chegada pos-envio: a faixa da marca atras do check e o
        titulo-heroi continuam dizendo "deu certo" depois de a animacao
        acabar — quem reabriu o link nao acabou de conquistar nada e nao a ve.
      */}
      <div className="shop-done2" data-arrival={arrival ? "" : undefined}>
        <p className="shop-sr" aria-live="polite" aria-atomic="true">
          {journeyAnnouncement}
        </p>
        <p className="shop-sr" aria-live="polite" aria-atomic="true">
          {pixAnnouncement}
        </p>
        <div className="shop-done2__main">
        {/* A marca so nas EXCECOES que a Tela 03 nao cobre: o desfecho ruim
            (X) e a celebracao unica da chegada. No estado corrente o
            cabecalho e a fileira compacta do mockup. */}
        {failed || arrival ? (
          <div
            className={
              failed ? "shop-done2__mark is-bad" : "shop-done2__mark is-arrival"
            }
            aria-hidden="true"
          >
            {failed ? (
              <svg viewBox="0 0 24 24">
                <path d="M8 8l8 8M16 8l-8 8" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24">
                {/* `pathLength=1` normaliza o traçado: o desenho do check anima
                    dashoffset 1→0 sem ninguém medir o comprimento real. */}
                <path d="M4 12.5l5 5L20 7" pathLength={1} />
              </svg>
            )}
          </div>
        ) : null}

        {/* A FILEIRA DO CABECALHO (Tela 03, ck-head): o circulo de voltar, o
            titulo "Pedido #N" com a loja embaixo, e o okchip do pagamento na
            PONTA — no celular estreito empilha (CSS). */}
        <div className="shop-done2__head">
          <button
            type="button"
            className="shop-co__back"
            onClick={onViewMenu}
            aria-label={t.track.backToMenu}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M14.4 4.8l-7.2 7.2 7.2 7.2" />
            </svg>
          </button>
          <div className="shop-done2__id">
            <h1
              className="shop-done2__title"
              data-step-title="done"
              tabIndex={-1}
            >
              {/* O numero do balcao quando o tracking ja o trouxe; o titulo
                  de estado cobre o resto (antes do aceite, API antiga). */}
              {displayCode && !awaitingPayment && !failed ? t.track.orderNumber(displayCode) : copy.title}
            </h1>
            <p className="shop-done2__sub">{store.name}</p>
          </div>
          {/* O CHIP DO PAGAMENTO QUE ENTROU (mockup .okchip): a prova visivel
              de "ja paguei", na palavra da forma REAL — quem reabriu o link
              sem memoria da forma le o neutro. */}
          {paymentStatus === "PAID" && !failed ? (
            <p className="shop-okchip">
              <Icon name="check" />
              {onlineMethod === "CARD"
                ? t.track.paidChipCard
                : onlineMethod === "PIX"
                  ? t.track.paidChipPix
                  : t.track.paidChip}
            </p>
          ) : null}
        </div>
        <p className="shop-done2__body">{copy.body}</p>

        {etaHero ? (
          <p className="shop-eta">
            {etaKicker ? (
              <span className="shop-eta__kicker">{etaKicker}</span>
            ) : null}
            <strong
              className={
                etaClock ? "shop-eta__hero is-clock" : "shop-eta__hero"
              }
            >
              {etaHero}
              {etaSmall ? (
                <span className="shop-eta__small">{etaSmall}</span>
              ) : null}
            </strong>
            {etaLegend ? (
              <span className="shop-eta__legend">{etaLegend}</span>
            ) : null}
          </p>
        ) : null}

        {/*
          O CODIGO DA PORTA.

          QUEM DECIDE SE ELE APARECE E O SERVIDOR, e por isso nao ha um
          `step === "SAIU_PARA_ENTREGA"` aqui: a janela (saiu e ainda nao foi
          conferido) e regra de negocio, mora na projecao publica e tem teste
          proprio. Repeti-la aqui criaria uma segunda regra que precisa ser
          mantida junto — e no dia em que a loja decidir revelar o codigo mais
          cedo, a tela esconderia em silencio o que o servidor mandou.

          `tabular-nums` e o agrupamento de tres em tres nao sao enfeite: o
          numero e lido em voz alta, muitas vezes por interfone, e um bloco de
          seis digitos numa fonte proporcional e lido errado.
        */}
        {doorCode ? (
          <div className="shop-doorcode" role="note">
            <span className="shop-doorcode__label">{t.track.doorCodeLabel}</span>
            <strong
              className="shop-doorcode__value"
              aria-label={t.track.doorCodeAria(doorCode)}
            >
              <span aria-hidden="true">
                {doorCode.replace(/(\d{3})(?=\d)/g, "$1 ")}
              </span>
            </strong>
            <span className="shop-doorcode__hint">{t.track.doorCodeHint}</span>
          </div>
        ) : null}

        {/* O MOTIVO da recusa, escrito pelo restaurante PARA o cliente. Ele já
            era exigido do operador (mínimo de 3 caracteres) e gravado — e
            nunca chegava a quem foi recusado, que ficava esperando comida que
            ninguém ia fazer. */}
        {failed && rejectReason ? (
          // `is-reject` (B-10): a nota de desfecho ruim deixa de vestir a
          // mesma roupa neutra das notas informativas.
          <div className="shop-note is-reject" role="note">
            <strong>
              <Icon name="info" />
              {t.track.rejectReasonLabel}
            </strong>
            <div>{rejectReason}</div>
          </div>
        ) : null}

        {/*
          O PAGAMENTO POR PIX — o código, o relógio e os finais possíveis.

          Aparece para quem escolheu pagar agora E para quem REABRIU o link de
          um pedido que tem cobrança: o estado vem do servidor, o código não —
          ele nasceu no envio e não é guardado no aparelho. Por isso as duas
          frases sem código são diferentes: "não saiu" (o provedor caiu no
          envio, e o pedido entrou assim mesmo) e "ainda não confirmado" (o
          código existe, só não está nesta aba).

          "Pago" encerra o assunto; "venceu" manda combinar na entrega; e
          "devolvendo" existe porque quem pagou e foi recusado precisa saber
          que o dinheiro está voltando antes de ligar para a loja.
        */}
        {paymentContent}

        {/*
          O DESAFIO DO BANCO — o unico bloco desta tela que pede uma acao com
          prazo, e por isso ele vem ANTES da trilha.

          Nao abre sozinho. Um `window.open` sem gesto do usuario e bloqueado
          como popup pelos navegadores, e o bloqueio e SILENCIOSO: a pessoa
          ficaria numa tela que diz "confirme com o banco" sem nada ter aberto.
          O botao tambem e a unica forma de ela reabrir se fechar a aba por
          engano — enquanto o `creq` estiver vivo nesta sessao.

          O desafio abre em OUTRA ABA e nao aqui dentro: a CSP desta loja proibe
          enquadrar o dominio do emissor, e afrouxa-la custaria a protecao que
          impede um XSS de exfiltrar carrinho e endereco. A aba nova e
          `3ds.html`, um documento nosso com politica propria — ver
          `public/3ds.js`.
        */}
        {challengeContent}

        {steps ? (
          /* A trilha veste a anatomia de BLOCO da Tela 03 ("Onde esta seu
             pedido"): cartao com o titulo de traco — o mesmo bloco do
             checkout, porque as duas telas falam a mesma lingua. */
          <section className="shop-co__block shop-trackblk">
            <h2 className="shop-co__blocktitle">{t.track.timelineLabel}</h2>
          <ol className="shop-track" aria-label={t.track.timelineLabel}>
            {steps.map((rung) => (
              <li
                key={rung.key}
                className={`is-${rung.state}`}
                aria-current={rung.state === "now" ? "step" : undefined}
              >
                <span className="shop-track__dot" aria-hidden="true">
                  {/* O degrau ATIVO leva a panela (mockup tl-dot ativo); o
                      check do concluido ja e desenhado pelo CSS. */}
                  {rung.state === "now" ? <Icon name="prep" /> : null}
                </span>
                <span className="shop-track__label">
                  {trailCopy(rung).label}
                  {rung.state === "now" ? <em>{t.track.stepNow}</em> : null}
                  {/* A frase do degrau (tl-txt span do mockup). */}
                  <span className="shop-track__hint">
                    {trailCopy(rung).hint}
                  </span>
                </span>
                {/*
                  A HORA HONESTA (B-14): o acompanhamento publico traz UM
                  timestamp de evento — `placedAt` — e ele pertence ao degrau
                  do envio. Hora nos demais degraus exige timestamps por
                  transicao que a API ainda nao manda (C-02); inventa-los a
                  partir do relogio desta aba seria a trilha afirmando horas
                  que nao aconteceram.
                */}
                {rung.key === "sent" && placedAt !== null ? (
                  <span className="shop-track__time">
                    {storeTime(placedAt, store)}
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
          </section>
        ) : null}

        {/*
          O MAPA DA RETIRADA (Tela 03, .map): um desenho DECORATIVO de ruas —
          o proprio mockup usa geografia falsa — com o pino da loja e o chip
          de endereco por cima, que e um link para o mapa de verdade. So na
          retirada e so com endereco publicado: sem endereco nao ha o que
          apontar, e na entrega quem viaja e o pedido, nao o cliente.
        */}
        {steps && modality === "PICKUP" && store.addressLabel ? (
          <section className="shop-co__block shop-trkmap__blk">
            <div className="shop-trkmap">
              <svg
                className="shop-trkmap__streets"
                viewBox="0 0 358 190"
                fill="none"
                preserveAspectRatio="xMidYMid slice"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M-10 150 Q 90 120 180 138 T 380 122"
                  stroke="rgba(101,142,152,.4)"
                  strokeWidth="26"
                  strokeLinecap="round"
                />
                <path d="M0 46 H 358" stroke="var(--store-surface)" strokeWidth="13" />
                <path d="M0 104 H 358" stroke="var(--store-surface)" strokeWidth="9" />
                <path d="M84 0 V 190" stroke="var(--store-surface)" strokeWidth="9" />
                <path d="M212 0 V 190" stroke="var(--store-surface)" strokeWidth="13" />
                <path d="M296 0 V 130" stroke="var(--store-surface)" strokeWidth="7" />
                <rect x="20" y="60" width="46" height="30" rx="5" fill="var(--store-chip)" />
                <rect x="104" y="14" width="88" height="18" rx="5" fill="var(--store-chip)" />
                <rect x="104" y="60" width="88" height="30" rx="5" fill="var(--store-chip)" />
                <rect x="232" y="60" width="46" height="30" rx="5" fill="var(--store-chip)" />
                <rect x="232" y="14" width="46" height="18" rx="5" fill="var(--store-chip)" />
                <path
                  d="M20 170 Q 120 148 212 160"
                  stroke="var(--ros-brand)"
                  strokeWidth="3"
                  strokeDasharray="1 8"
                  strokeLinecap="round"
                />
              </svg>
              <span className="shop-trkmap__pin" aria-hidden="true">
                <b>{store.name.trim().charAt(0).toUpperCase() || "•"}</b>
              </span>
              <a
                className="shop-trkmap__where"
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  store.addressLabel,
                )}`}
                target="_blank"
                rel="noreferrer noopener"
              >
                <Icon name="pin" />
                {shortPickupAddress(store.addressLabel)}
              </a>
            </div>
          </section>
        ) : null}

        {/*
          A linha de frescor só afirma o que é verdade. Enquanto o
          acompanhamento falhava em silêncio ela dizia "Atualizado às HH:MM"
          com a hora da última tentativa BEM-SUCEDIDA, que podia ser de dez
          minutos atrás — a tela mentia sobre estar acompanhando.
        */}
        {trackError ? (
          <div className="shop-note is-stale" role="alert">
            <strong>
              {trackError === "gone" ? t.track.goneTitle : t.track.staleTitle}
            </strong>{" "}
            {trackError === "gone" ? t.track.goneHint : t.track.staleHint}
            {trackError === "stale" ? (
              <div>
                <button
                  type="button"
                  className="shop-btn shop-btn--ghost shop-mt-3"
                  onClick={() => {
                    failures.current = 0;
                    setTrackError(null);
                    setRetryTick((current) => current + 1);
                  }}
                >
                  {t.track.staleRetry}
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="shop-done2__meta">
            {/* A hora é a da FILIAL, e não a do aparelho. Quem pede viajando
                — ou com o relógio do celular em outro fuso — lia um horário
                que nunca existiu na cozinha, ao lado de um prazo de preparo
                que só faz sentido no relógio de lá. */}
            {online
              ? updatedAt === null
                ? t.track.waitingFreshness
                : t.track.updatedAt(storeTime(updatedAt, store))
              : t.track.offline(copy.title)}
          </p>
        )}
        </div>

        <div className="shop-done2__side">
        {/* O que o cliente vai querer conferir depois: loja, prazo, como paga e
            quanto deu. Sem isso ele volta ao WhatsApp para perguntar. */}
        <dl className="shop-done2__facts">
          <div>
            <dt>{t.track.factStore}</dt>
            <dd>{store.name}</dd>
          </div>
          {/* A modalidade só aparece depois da autoridade do tracking (ou na
              primeira pintura do POST); nunca nasce de um padrão local. */}
          {modality ? (
            <div>
              <dt>{t.track.factHow}</dt>
              <dd>
                {modality === "DELIVERY"
                  ? t.fulfillment.delivery
                  : t.store.pickupOnly}
              </dd>
            </div>
          ) : null}
          {/* ONDE retirar. A tela dizia "Retirada no balcão" e o cliente
              terminava o pedido para depois procurar o restaurante no Google —
              com o nome que ele leu no topo e mais nada. */}
          {modality === "PICKUP" && store.addressLabel ? (
            <div>
              <dt>{t.track.factWhere}</dt>
              <dd>{store.addressLabel}</dd>
            </div>
          ) : null}
          {/* A "Previsão" saiu desta tabela (Onda 5): ela virou o ETA hero
              logo abaixo do título — protagonista, não linha de rodapé. E o
              hero é mais honesto que a linha era: `showsPromise` cala a
              previsão em entregue/pronto-para-retirar, onde esta linha ainda
              prometia minutos que não respondiam mais nada. */}
          {placedAt ? (
            <div>
              <dt>{t.track.factPlacedAt}</dt>
              <dd>{storeTime(placedAt, store)}</dd>
            </div>
          ) : null}
          {/* O agendamento TAMBEM aqui, e nao so no hero: o hero cala nos
              desfechos (`showsPromise`), e e justamente no pedido recusado
              que a pessoa volta para conferir que horario tinha marcado. */}
          {scheduled ? (
            <div>
              <dt>{t.track.factScheduled}</dt>
              <dd>
                <strong>{t.schedule.when(scheduled.day, scheduled.time)}</strong>
              </dd>
            </div>
          ) : null}
          {paymentLabel ? (
            <div>
              <dt>{t.track.factPayment}</dt>
              <dd>{paymentLabel}</dd>
            </div>
          ) : null}
          {totalCents !== null ? (
            <div>
              <dt>{t.track.factTotal}</dt>
              <dd>
                <strong>{money(totalCents, store)}</strong>
              </dd>
            </div>
          ) : null}
        </dl>

        <div className="shop-done2__actions">
          {/*
            UMA AÇÃO PRIMÁRIA, E ELA DEPENDE DO ESTADO REAL DO PEDIDO.
            ========================================================
            Antes eram quatro botões `ghost` em fileira — cancelar, copiar,
            compartilhar e fazer outro pedido — todos com o mesmo peso visual.
            Numa tela que a pessoa abre ansiosa ("cadê minha comida?"), quatro
            opções equivalentes é o mesmo que nenhuma orientação.

            A decisão já existia em `primaryActionFor` e a tela simplesmente
            NUNCA a chamava. Ela cobre os casos que importam: pronto para
            retirar com endereço → como chegar; concluído ou expirado → pedir
            de novo; qualquer outro com telefone → falar com a loja; e, sem
            telefone, atualizar — mas só em degrau não-terminal, porque num
            terminal o acompanhamento já parou de perguntar e o botão não
            atualizaria nada.
          */}
          {/* "Falar com a loja" saiu da malha (Onda Paridade): ele virou o CTA
              cheio do rodape fixo, como manda a Tela 03 — um so lugar para o
              gesto mais ansioso da tela. */}
          {primary === 'directions' && store.addressLabel ? (
            <a
              className="shop-btn shop-btn--primary"
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                store.addressLabel,
              )}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              <Icon name="navigation" />
              {t.store.directions}
            </a>
          ) : null}

          {primary === 'refresh' ? (
            <button
              type="button"
              className="shop-btn shop-btn--primary"
              onClick={() => {
                failures.current = 0;
                setTrackError(null);
                setRetryTick((current) => current + 1);
              }}
            >
              <Icon name="refresh" />
              {t.track.staleRetry}
            </button>
          ) : null}

          {/* "Falar com a loja" e o cancelamento moram no rodape fixo (Tela
              03); a malha fica com as acoes de comprovante. */}
          {shareActions}
          <button
            type="button"
            className={
              primary === 'again'
                ? 'shop-btn shop-btn--primary'
                : 'shop-btn shop-btn--ghost'
            }
            disabled={newOrderBlocked}
            onClick={onNewOrder}
          >
            <Icon name="plus" />
            {t.track.newOrder}
          </button>
        </div>

        {copyError === "link" ? (
          <p className="shop-field__error" role="alert">
            {t.track.copyFailed}
          </p>
        ) : null}

        {newOrderBlocked ? (
          <p className="shop-done2__save" role="status">
            {t.track.resolveBeforeNew}
          </p>
        ) : null}
        <p className="shop-done2__save">{t.track.saveLink}</p>
        </div>

        {/* Os toasts desta tela (link copiado, codigo copiado, falha do
            compartilhar) montam AQUI: a confirmacao vive fora da arvore do
            cardapio e precisa do proprio anfitriao. */}
        <ToastHost />

        {/*
          A CONFIRMAÇÃO DO CANCELAMENTO — a segunda etapa do gesto.

          `Sheet` e não `window.confirm`: a camada do app tem foco preso,
          Escape e leitor de tela; o confirm nativo não tem a frase do Pix nem
          o caminho para a loja quando o 409 chega. O erro mora DENTRO da
          camada porque é aqui que o cliente está olhando quando ele acontece.
        */}
        {cancelDialog}
      </div>

      {/*
        O RODAPE FIXO DA TELA 03 (.trk-footer): "Falar com a loja" como CTA
        cheio no arco do polegar e o convite discreto de cancelar embaixo —
        que abre a MESMA confirmacao em duas etapas de sempre. So existe
        quando ha o que oferecer: telefone publicado ou a janela de
        cancelamento ainda aberta.
      */}
      {hasPublishedPhone(store) || canCancel(step) ? (
        <div className="shop-trkfooter">
          {hasPublishedPhone(store) ? (
            <StoreContact
              store={store}
              className="shop-btn shop-btn--primary shop-trkfooter__cta"
              // O balao do mockup (paybtn da Tela 03) — opt-in so aqui.
              icon="chat"
            />
          ) : null}
          {canCancel(step) ? (
            <button
              type="button"
              className="shop-trkfooter__ghost"
              onClick={() => {
                setCancelError(null);
                setCancelOpen(true);
              }}
            >
              {t.track.cancelLink}
            </button>
          ) : null}
        </div>
      ) : null}
    </main>
  );
}
