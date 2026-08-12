import { useEffect, useRef, useState } from "react";
import {
  api,
  ShopError,
  type Fulfillment,
  type JourneyStep,
  type OnlineCharge,
  type PaymentStatus,
  type Store,
} from "../api";
import { StoreContact, storeTime } from "../components/StoreContact";
import {
  isBadEnding,
  isTerminal,
  modalityOf,
  stepFromTracked,
  trailFor,
  type TrailKey,
} from "../state/journey";
import { money, t } from "../strings";

/**
 * Quantas consultas seguidas podem falhar antes de a tela ADMITIR.
 *
 * O acompanhamento engolia toda falha (`.catch(() => undefined)`) e continuava
 * perguntando de 15 em 15 segundos, para sempre. Duas consequencias: a linha
 * "Atualizado as HH:MM" afirmava frescor que nao existia, e token invalido,
 * pedido apagado e "a loja esta demorando" ficavam indistinguiveis. Tres
 * falhas seguidas sao 45 segundos — mais que um tunel de metro, menos que a
 * paciencia de quem esta com fome.
 */
const MAX_TRACK_FAILURES = 3;
const TRACK_INTERVAL_MS = 15_000;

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
 * inventar: a modalidade, por exemplo, NAO atravessa a rota de acompanhamento
 * (a allow-list e fechada), entao a escada de degraus para no que vale para
 * entrega e retirada ate o proprio degrau denunciar qual das duas e.
 *
 * A jornada vem do servidor derivada do pedido interno e da corrida. Esta tela
 * nao adivinha nada dela: so escolhe as palavras.
 */

/** `1500` vira "25:00". Segundos sempre com dois digitos, ou o relogio pisca. */
function formatCountdown(seconds: number): string {
  const minutos = Math.floor(seconds / 60);
  const resto = seconds % 60;
  return `${minutos}:${String(resto).padStart(2, "0")}`;
}

/** A palavra de cada degrau. O mapa vive aqui; a ordem, em `state/journey.ts`. */
const TRAIL_LABEL: Record<TrailKey, string> = {
  sent: t.track.trailSent,
  accepted: t.track.trailAccepted,
  preparing: t.track.trailPreparing,
  ready: t.track.trailReady,
  readyPickup: t.track.trailReadyPickup,
  dispatched: t.track.trailDispatched,
  delivered: t.track.trailDelivered,
  pickedUp: t.track.trailPickedUp,
  concluded: t.track.trailConcluded,
};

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

export function DoneScreen({
  slug,
  store,
  token,
  initialStep,
  initialTotalCents,
  fulfillment,
  paymentLabel,
  charge,
  awaitingOnlinePayment,
  onNewOrder,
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
  /** O cliente escolheu pagar agora — mesmo que o QR nao tenha saido. */
  awaitingOnlinePayment: boolean;
  onNewOrder: () => void;
}) {
  const [step, setStep] = useState<JourneyStep | null>(initialStep);
  const [totalCents, setTotalCents] = useState<number | null>(
    initialTotalCents,
  );
  const [placedAt, setPlacedAt] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState<string | null>(null);
  const [promised, setPromised] = useState<{ from: number; to: number } | null>(
    null,
  );
  const [updatedAt, setUpdatedAt] = useState<number>(() => Date.now());
  const [online, setOnline] = useState(() => navigator.onLine);
  const [copied, setCopied] = useState(false);
  const [copiedPix, setCopiedPix] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus | null>(
    awaitingOnlinePayment ? "PENDING" : null,
  );
  /** Segundos que faltam para o codigo vencer. Conta de verdade, e para em 0. */
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  /** `gone` = o servidor não conhece mais este token; `stale` = rede. */
  const [trackError, setTrackError] = useState<"gone" | "stale" | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const failures = useRef(0);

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
    if ((step !== null && isTerminal(step)) || trackError) return;
    let cancelled = false;
    let controller: AbortController | null = null;

    const ask = () => {
      controller?.abort();
      controller = new AbortController();
      api
        .track(slug, token, { signal: controller.signal })
        .then((result) => {
          if (cancelled) return;
          failures.current = 0;
          const next = stepFromTracked(result);
          // Corpo sem degrau nenhum: uma API mais velha do que esta tela, ou
          // uma resposta que não é a que pedimos. Mantém o último estado
          // conhecido em vez de apagar a tela.
          if (next) setStep(next);
          setTotalCents(result.totalCents);
          setPlacedAt(Date.parse(result.placedAt));
          setRejectReason(result.rejectReason ?? null);
          // O ESTADO do pagamento vem do servidor, e nao do relogio desta aba:
          // o cliente pode ter pago pelo app do banco em outro aparelho, e e o
          // provedor quem sabe. `undefined` (API antiga) nao apaga o que a tela
          // ja sabia sobre o proprio envio.
          if (result.paymentStatus !== undefined) {
            setPaymentStatus(result.paymentStatus);
          }
          setPromised(
            result.promisedWindow
              ? {
                  from: Date.parse(result.promisedWindow.from),
                  to: Date.parse(result.promisedWindow.to),
                }
              : null,
          );
          setUpdatedAt(Date.now());
        })
        .catch((caught: unknown) => {
          if (cancelled) return;
          if (
            caught instanceof ShopError &&
            caught.code === "request_aborted"
          ) {
            return;
          }
          // 404 é o mesmo 404 uniforme de qualquer token desconhecido, e
          // insistir nele não muda nada: para na primeira, sem gastar mais três
          // tentativas para dar a mesma resposta.
          if (caught instanceof ShopError && caught.status === 404) {
            setTrackError("gone");
            return;
          }
          failures.current += 1;
          if (failures.current >= MAX_TRACK_FAILURES) setTrackError("stale");
        });
    };

    // Consulta IMEDIATA quando a tela ainda não sabe de nada — é o caso de quem
    // abriu o link: esperar 15 s olhando "carregando" seria a tela fingindo que
    // não sabe o que fazer. Quem acabou de enviar já recebeu o estado junto com
    // a resposta do envio, e perguntar de novo no mesmo segundo seria uma
    // requisição por nada.
    if (step === null || retryTick > 0) ask();
    const timer = setInterval(ask, TRACK_INTERVAL_MS);
    return () => {
      cancelled = true;
      controller?.abort();
      clearInterval(timer);
    };
  }, [slug, token, step, trackError, retryTick]);

  /*
   * O RELOGIO DO PIX conta o tempo que o codigo ainda tem.
   *
   * Um "expira em 30 minutos" fixo mente a partir do segundo seguinte, e o
   * cliente que volta meia hora depois copia um codigo morto e leva erro no app
   * do banco sem entender por que. Chegando a zero, a tela deixa de oferecer o
   * copia-e-cola em vez de continuar sugerindo um pagamento impossivel.
   */
  useEffect(() => {
    if (!charge) return;
    const deadline = Date.parse(charge.expiresAt);
    // Data que nao da para entender: mostra o codigo SEM relogio, em vez de um
    // "NaN:NaN" ao lado de uma cobranca legitima. O codigo continua valendo; o
    // que falta e so a contagem.
    if (!Number.isFinite(deadline)) return;
    const tick = () => {
      const left = Math.max(0, Math.floor((deadline - Date.now()) / 1000));
      setSecondsLeft(left);
      return left;
    };
    if (tick() === 0) return;
    const timer = setInterval(() => {
      if (tick() === 0) clearInterval(timer);
    }, 1_000);
    return () => clearInterval(timer);
  }, [charge]);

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

  // Reabriu o link e a primeira resposta ainda não chegou. Enquanto isso a tela
  // diz o que está fazendo — em vez de piscar uma confirmação sem pedido.
  if (step === null) {
    return (
      <div className="shop">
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
      </div>
    );
  }

  const copy = COPY[step];
  const failed = isBadEnding(step);
  const modality = modalityOf(step, fulfillment);
  const steps = trailFor(step, fulfillment);

  return (
    <div className="shop">
      <div className="shop-done2">
        <div
          className={failed ? "shop-done2__mark is-bad" : "shop-done2__mark"}
          aria-hidden="true"
        >
          {failed ? (
            <svg viewBox="0 0 24 24">
              <path d="M8 8l8 8M16 8l-8 8" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24">
              <path d="M4 12.5l5 5L20 7" />
            </svg>
          )}
        </div>

        <h1 className="shop-done2__title" data-step-title="done" tabIndex={-1}>
          {copy.title}
        </h1>
        <p className="shop-done2__body">{copy.body}</p>

        {/* O MOTIVO da recusa, escrito pelo restaurante PARA o cliente. Ele já
            era exigido do operador (mínimo de 3 caracteres) e gravado — e
            nunca chegava a quem foi recusado, que ficava esperando comida que
            ninguém ia fazer. */}
        {failed && rejectReason ? (
          <div className="shop-note" role="note">
            <strong>{t.track.rejectReasonLabel}</strong>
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
        {awaitingOnlinePayment || paymentStatus !== null ? (
          <div className="shop-note" role="note">
            <strong>{t.track.payTitle}</strong>
            {paymentStatus === "PAID" ? (
              <div>{t.track.payPaid}</div>
            ) : paymentStatus === "REFUNDED" ? (
              <div>{t.track.payRefunded}</div>
            ) : !charge ? (
              <div>
                {awaitingOnlinePayment
                  ? t.track.payUnavailable
                  : t.track.payPendingNoCode}
              </div>
            ) : paymentStatus === "EXPIRED" || secondsLeft === 0 ? (
              <div>{t.track.payExpired}</div>
            ) : (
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
                    onClick={() => {
                      void navigator.clipboard
                        ?.writeText(charge.qrCodeText)
                        .then(() => setCopiedPix(true))
                        .catch(() => undefined);
                    }}
                  >
                    {copiedPix ? t.track.payCopied : t.track.payCopy}
                  </button>
                </div>
                {charge.qrCodeImageUrl ? (
                  <img
                    className="shop-pix__qr"
                    src={charge.qrCodeImageUrl}
                    alt={t.track.payQrAlt}
                  />
                ) : null}
                {secondsLeft !== null ? (
                  <div role="status">
                    {t.track.payExpiresIn(formatCountdown(secondsLeft))}
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : null}

        {/* O que o cliente vai querer conferir depois: loja, prazo, como paga e
            quanto deu. Sem isso ele volta ao WhatsApp para perguntar. */}
        <dl className="shop-done2__facts">
          <div>
            <dt>{t.track.factStore}</dt>
            <dd>{store.name}</dd>
          </div>
          {/* A modalidade só aparece quando é sabida: quem reabriu o link não a
              recebe do servidor, e escrever "Retirada no balcão" por padrão
              mandaria ao balcão quem está esperando em casa. */}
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
          {!failed ? (
            <div>
              <dt>{t.track.factWhen}</dt>
              <dd>
                {/* A JANELA PROMETIDA, contada do instante em que a loja
                    assumiu o pedido. A faixa de preparo sozinha ("20 a 40 min")
                    recomeçava a cada vez que o cliente abria a tela: uma hora
                    depois ela continuava prometendo os mesmos 40 minutos. */}
                {promised
                  ? t.track.promisedRange(
                      storeTime(promised.from, store.timezone),
                      storeTime(promised.to, store.timezone),
                    )
                  : t.store.prepReady(
                      store.prepMinutes.min,
                      store.prepMinutes.max,
                    )}
              </dd>
            </div>
          ) : null}
          {placedAt ? (
            <div>
              <dt>{t.track.factPlacedAt}</dt>
              <dd>{storeTime(placedAt, store.timezone)}</dd>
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
                <strong>{money(totalCents, store.currency)}</strong>
              </dd>
            </div>
          ) : null}
        </dl>

        {steps ? (
          <ol className="shop-track" aria-label={t.track.timelineLabel}>
            {steps.map((rung) => (
              <li key={rung.key} className={`is-${rung.state}`}>
                <span className="shop-track__dot" aria-hidden="true" />
                <span className="shop-track__label">
                  {TRAIL_LABEL[rung.key]}
                  {rung.state === "now" ? <em>{t.track.stepNow}</em> : null}
                </span>
              </li>
            ))}
          </ol>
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
                  className="shop-btn shop-btn--ghost"
                  style={{ marginTop: "0.75rem" }}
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
          <p className="shop-done2__meta" role="status">
            {/* A hora é a da FILIAL, e não a do aparelho. Quem pede viajando
                — ou com o relógio do celular em outro fuso — lia um horário
                que nunca existiu na cozinha, ao lado de um prazo de preparo
                que só faz sentido no relógio de lá. */}
            {online
              ? t.track.updatedAt(storeTime(updatedAt, store.timezone))
              : t.track.offline(copy.title)}
          </p>
        )}

        <div className="shop-done2__actions">
          {/* "Fale com o restaurante para entender" era um beco sem saída
              exatamente onde ele custa mais: o pedido recusado ou expirado. A
              ação vem primeiro nesses dois estados porque é a única que resolve
              alguma coisa para quem está do outro lado. */}
          {failed ? <StoreContact store={store} /> : null}
          <button
            type="button"
            className="shop-btn shop-btn--ghost"
            onClick={() => {
              // O link E o comprovante, e agora ele carrega o TOKEN: copiar a
              // barra de enderecos antes desta frente entregava `/pedir/:slug`
              // — quem colasse abria o cardapio, nao o pedido.
              void navigator.clipboard
                ?.writeText(window.location.href)
                .then(() => setCopied(true))
                .catch(() => undefined);
            }}
          >
            {copied ? t.track.linkCopied : t.track.copyLink}
          </button>
          <button
            type="button"
            className="shop-btn shop-btn--ghost"
            onClick={onNewOrder}
          >
            {t.track.newOrder}
          </button>
        </div>

        <p className="shop-done2__save">{t.track.saveLink}</p>
      </div>
    </div>
  );
}
