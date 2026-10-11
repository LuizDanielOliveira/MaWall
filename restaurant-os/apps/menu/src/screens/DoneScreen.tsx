import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  api,
  newClientRequestId,
  ShopError,
  type Fulfillment,
  type JourneyStep,
  type CardChallenge,
  type OnlineCharge,
  type Store,
  type TrackedOrder,
  type TrackedPaymentStatus,
} from "../api";
import { BankConfirmation } from "../components/BankConfirmation";
import { Icon } from "../components/Icon";
import { Sheet } from "../components/Sheet";
import { OfflineBanner, ToastHost } from "../components/Toast";
import { StoreContact } from "../components/StoreContact";
import {
  advanceJourney,
  canCancel,
  isBadEnding,
  isTerminal,
  nothingCharged,
  settlesActiveOrder,
  stepFromTracked,
} from "../state/journey";
import { copyText } from "../state/copy-text";
import { startSerialPolling } from "../state/serial-poll";
import { sharedOrderRead } from "../state/shared-order-read";
import type { OrderViewModel } from "../state/order-view";
import { to } from "../strings-order";
import { showToast } from "../state/toasts";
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
 * O TITULO E O CORPO DE CADA DEGRAU — e o corpo do recusado e do expirado
 * depende do DINHEIRO (N1 da revisao de pagamento da R5).
 *
 * `rejectedBody` e `expiredBody` comecam por "Nada foi cobrado", e isso so vale
 * quando o acompanhamento prova que nada foi capturado (`nothingCharged`). O
 * ticket pago que a loja recusa ou que expira ganha a devolucao, e ali o corpo
 * aponta para o bloco de pagamento, que diz o trilho e o andamento — em vez de
 * negar uma cobranca que o proprio bloco, logo abaixo, manda acompanhar.
 */
export function stepCopy(
  step: JourneyStep,
  paymentStatus: TrackedPaymentStatus | null,
): { title: string; body: string } {
  const copy = COPY[step];
  if ((step !== "RECUSADO" && step !== "EXPIRADO") || nothingCharged(paymentStatus)) {
    return copy;
  }
  return {
    title: copy.title,
    body: paymentStatus === "PENDING" ? to.tracking.endedUnsureBody : to.tracking.endedRefundBody,
  };
}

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
  paymentStatus: TrackedPaymentStatus | null,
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
 * Sobram tres desfechos, e "confirmando" existe porque a captura pode levar
 * alguns segundos depois do 3-D Secure — nesse intervalo o cliente precisa ler
 * que nao e para pagar de novo.
 *
 * O ESTORNO vem antes das duas arvores, e fala o TRILHO REAL: a frase unica
 * dizia "pelo mesmo Pix" nos dois ramos, e quem pagou no cartao procurava no
 * extrato um Pix que nunca fez. Com o dinheiro voltando, qualquer frase sobre
 * pagar (ou sobre "ainda nao confirmado") e a resposta errada.
 *
 * O DESFECHO RUIM TEM ARVORE PROPRIA (09/10/2026) e nunca devolve `null` —
 * `null` e o que abre o copia-e-cola, e codigo pagavel num pedido recusado,
 * expirado ou cancelado convida a pagar por comida que ninguem vai fazer.
 * Ela so diz o que o servidor garante:
 *   - `PAID` em recusado/expirado: a recusa e a expiracao abrem a devolucao
 *     na mesma transacao (`createForPublicOrderWithin`); e o minuto antes de
 *     `REFUND_PENDING`, e a frase e a dele ("Pagamento confirmado. A loja ja
 *     foi avisada." era falso ali: a loja nao aceitou).
 *   - `PAID` em cancelado: quando o cancelamento abre a devolucao sozinho
 *     (entrega paga por uma cobranca online so), o estado ja e
 *     `REFUND_PENDING`; `PAID` e devolucao que passa pelo caixa da loja, e a
 *     frase manda falar com ela.
 *   - `PENDING`: a devolucao preventiva ja existe; "se voce ja pagou, volta".
 *   - nada capturado (`EXPIRED`, `null`): o pagamento nao foi concluido e nao
 *     vale mais — e nao "o codigo venceu, combine o pagamento", nem "Pix
 *     indisponivel, cancele antes", nem "confirmando com o banco": nao ha
 *     pedido a pagar. "Nada foi cobrado" fica com o titulo do desfecho.
 */
export function paymentNoteFor(estado: {
  onlineMethod: "PIX" | "CARD" | null;
  paymentStatus: TrackedPaymentStatus | null;
  /** Desfecho ruim (`isBadEnding`): o pedido nao vai ser preparado. */
  failed: boolean;
  /** O QR desta sessao esta em maos — ele nao sobrevive ao recarregamento. */
  hasCharge: boolean;
  /** O relogio do codigo chegou a zero nesta aba. */
  codeExpired: boolean;
  awaitingOnlinePayment: boolean;
},
/**
 * O desfecho e `CANCELADO` (a devolucao do pago nao e automatica). Argumento
 * posicional, e nao chave do objeto: a chave viajaria inteira no bundle.
 */
cancelled = false): string | null {
  const {
    onlineMethod,
    paymentStatus,
    failed,
    hasCharge,
    codeExpired,
    awaitingOnlinePayment,
  } = estado;
  // O CARTAO RECUSADO (R4) vem antes das duas arvores: vale para quem acabou
  // de pagar e para quem reabriu o link sem saber a forma, e "o prazo
  // terminou" (o `EXPIRED` de antes) era falso — nada venceu, nada foi cobrado.
  if (paymentStatus === "CARD_REFUSED") return to.tracking.refusedNote;
  /*
   * `onlineMethod` `null` e quem REABRIU o link (sem memoria da forma): so
   * pode dizer "pela mesma forma que voce pagou" — o mesmo cuidado do titulo
   * neutro do bloco.
   */
  if (paymentStatus === "REFUNDED") {
    return onlineMethod === "CARD"
      ? t.track.payRefundedCard
      : onlineMethod === "PIX"
        ? t.track.payRefunded
        : t.track.payRefundedUnknown;
  }
  if (paymentStatus === "REFUND_PENDING") return t.track.payRefundPending;
  if (failed) {
    if (paymentStatus === "PAID") {
      return cancelled ? to.tracking.paidCancelledNote : t.track.payRefundPending;
    }
    // O codigo desta aba ainda seria colavel no app do banco: a frase manda
    // NAO pagar, e diz o que acontece com quem ja pagou.
    if (paymentStatus === "PENDING") {
      return onlineMethod === "PIX" ? t.track.payVoidPending : t.track.payVoidPendingUnknown;
    }
    return to.tracking.unpaidVoidNote;
  }
  if (onlineMethod === "CARD") {
    if (paymentStatus === "PAID") return t.track.payCardApproved;
    if (paymentStatus === "EXPIRED") return t.track.payCardExpired;
    return t.track.payCardPending;
  }
  if (paymentStatus === "PAID") return t.track.payPaid;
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
  onReorder = null,
  pixOnline = false,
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
  /** Cartao recusado (R4): pedido novo com os mesmos itens (ver `OrderViewModel`). */
  onReorder?: (() => void) | null;
  /**
   * A filial recebe Pix online? Decide a frase do cartao recusado: prometer
   * Pix a quem nao o oferece era a mentira que a R3 tirou do fechamento
   * (revisao de UX da R4, M2).
   */
  pixOnline?: boolean;
  /** O circulo de voltar do ck-head (Tela 03): so navega ao cardapio. */
  onViewMenu: () => void;
  /**
   * QUEM DESENHA A TELA (o `TrackingScreen`, pelo App). Obrigatorio desde a
   * correcao da R1+R2 (02/10/2026, C1 do plano da R3): o render proprio desta
   * tela, que nenhum caminho de producao montava mais, saiu — 1,7 KB que toda
   * pessoa baixava para nada. Esta tela ficou sendo o que de fato e: o motor do
   * acompanhamento (consulta, Pix, desafio do banco, cancelamento).
   */
  renderView: (view: OrderViewModel) => ReactNode;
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
  /** O numero do balcao (Tela 03, "Pedido #2534") — chega pelo tracking. */
  const [displayCode, setDisplayCode] = useState<string | null>(null);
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
  const [paymentStatus, setPaymentStatus] = useState<TrackedPaymentStatus | null>(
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
        .trackOrder(slug, token, { signal: controller.signal })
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
  const failed = isBadEnding(step);
  /*
   * O CARTAO RECUSADO DIZ ISSO NO TITULO (onda R4, contrato k2). O ticket
   * morre recusado junto com a cobranca, e o titulo do desfecho ("A loja nao
   * pode aceitar") culpava a loja por uma recusa do cartao. So no degrau de
   * revisao ou num desfecho ruim: depois de um aceite a frase seria velha.
   */
  const refusedByCard =
    paymentStatus === "CARD_REFUSED" && (failed || step === "PENDING_REVIEW");
  const copy = refusedByCard
    ? { title: to.tracking.refusedTitle, body: to.tracking.refusedBody(pixOnline) }
    : awaitingPayment && step === 'PENDING_REVIEW'
      ? awaitingPaymentCopy(onlineMethod, Boolean(charge))
      : stepCopy(step, paymentStatus);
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
  }, step === "CANCELADO");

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
  // Com o cartao recusado o titulo e o corpo do desfecho ja dizem tudo; o
  // cartao de pagamento repetiria "nada foi cobrado" uma terceira vez.
  const paymentContent = (!refusedByCard && (awaitingOnlinePayment || paymentStatus !== null) ? (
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
              Pix, os desfechos e o estorno em andamento.
            */}
            {/*
              O COPIA-E-COLA NAO MORA MAIS AQUI (R3, A1, 03/10/2026). Com o
              codigo em maos e ainda pagavel (`pixCode`), o App sempre abre
              a tela do Pix, que desenha o bloco v5 (`pixCode`); este cartao
              so pinta a frase do desfecho. A copia antiga (instrucao, botao,
              QR e relogio) era do render que saiu na R1+R2 e so viajava.
            */}
            {paymentNote !== null ? <div>{paymentNote}</div> : null}
          </div>
        ) : null);
  const challengeContent = cardChallenge ? <BankConfirmation paymentStatus={paymentStatus} failed={failed} online={online} checking={checking}
    onRefresh={refresh} onOpenBank={() => {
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
    }} /> : null;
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
        }}><Icon name="copy" />{pixCopied ? t.track.payCopied : to.pix.copy}</button>
      {copyError === "pix" ? <p className="shop-field__error" role="alert">{t.track.payCopyFailed}</p> : null}
    </div>
  ) : null;

  return <>
    {renderView({ slug, token, store, tracked, step, fulfillment: trackedFulfillment, totalCents,
      // `placedAt` sai do pedido lido (`tracked`), e nao de um estado copiado
      // dele na mesma leitura: o mesmo valor, sem um setter a mais no bundle.
      displayCode, placedAt: tracked?.placedAt ?? null, scheduledAt,
      paymentStatus, onlineMethod, awaitingPayment, secondsLeft, online, checking, trackError, updatedAt,
      serverNowMs, title: copy.title, body: copy.body, paymentLabel,
      pixCode, paymentContent, challengeContent, cancelDialog,
      // O pedido recusado pelo cartao morreu (revisao de UX da R4, m4): nao ha
      // o que acompanhar, compartilhar nem guardar, e cancelar um ticket que o
      // servidor ja recusa so poria um segundo botao ao lado do "Pedir de novo"
      // (a corrida em que o ticket ainda esta em revisao).
      shareActions: refusedByCard ? null : <div className="shop-done2__actions shop-order__share">{shareActions}
        {copyError === "link" ? <p className="shop-field__error" role="alert">{t.track.copyFailed}</p> : null}
        <p className="shop-done2__save">{t.track.saveLink}</p>
      </div>,
      canCancel: !refusedByCard && canCancel(step), refused: refusedByCard, newOrderBlocked, refresh, onHome: onViewMenu, onNewOrder, onReorder,
      onOpenCancel: () => { setCancelError(null); setCancelOpen(true); },
      onRate: onRate ?? onViewMenu, onBackFromRate: onBackFromRate ?? onViewMenu,
      onReviewed: () => { void refresh().catch(() => undefined); onReviewed?.(); },
    })}
    <p className="shop-sr" aria-live="polite" aria-atomic="true">{journeyAnnouncement}</p>
    <p className="shop-sr" aria-live="polite" aria-atomic="true">{pixAnnouncement}</p>
    <ToastHost />
  </>;
}
