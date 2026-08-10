import { useEffect, useRef, useState } from 'react';
import {
  api,
  ShopError,
  type Fulfillment,
  type OrderStatus,
  type Store,
} from '../api';
import { StoreContact, storeTime } from '../components/StoreContact';
import { money, t } from '../strings';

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
 * A versao anterior era um "check" verde, duas frases e um botao. Faltava tudo
 * que faz o cliente relaxar: quanto ele pagou, como vai pagar, quando fica
 * pronto, onde retirar, e — principalmente — em que ponto o pedido esta AGORA.
 *
 * A linha do tempo mapeia os quatro estados que o backend realmente tem
 * (`PublicOrderTicket.status`) para a lingua do cliente. Nao inventa "em
 * preparo" nem "saiu para entrega": esses estados vivem no pedido interno, e o
 * ticket publico nao os acompanha. Prometer um rastreamento que nao existe seria
 * pior que nao ter nenhum — o cliente ficaria olhando uma etapa que nunca muda.
 */

type Step = { key: string; label: string; state: 'done' | 'now' | 'next' };

/**
 * O estado do ticket vira uma trilha de tres passos.
 *
 * REJECTED e EXPIRED nao entram na trilha: nao sao "um passo antes do fim", sao
 * outro desfecho. Mostra-los como etapa apagada sugeriria que ainda pode andar.
 */
function stepsFor(status: OrderStatus): Step[] | null {
  if (status === 'REJECTED' || status === 'EXPIRED') return null;
  const accepted = status === 'ACCEPTED';
  return [
    { key: 'sent', label: t.track.stepSent, state: 'done' },
    {
      key: 'accepted',
      label: t.track.stepAccepted,
      state: accepted ? 'done' : 'now',
    },
    {
      key: 'ready',
      label: t.track.stepReady,
      state: accepted ? 'now' : 'next',
    },
  ];
}

const COPY: Record<OrderStatus, { title: string; body: string }> = {
  // "Enviado", não "confirmado": o restaurante ainda vai aceitar. Dizer
  // confirmado aqui seria mentir sobre o estado, e a mentira aparece quando o
  // pedido for recusado.
  PENDING_REVIEW: { title: t.track.pendingTitle, body: t.track.pendingBody },
  ACCEPTED: { title: t.track.acceptedTitle, body: t.track.acceptedBody },
  REJECTED: { title: t.track.rejectedTitle, body: t.track.rejectedBody },
  EXPIRED: { title: t.track.expiredTitle, body: t.track.expiredBody },
};

export function DoneScreen({
  slug,
  store,
  token,
  initialStatus,
  totalCents,
  fulfillment,
  paymentLabel,
  onNewOrder,
}: {
  slug: string;
  store: Store;
  token: string;
  initialStatus: OrderStatus;
  totalCents: number;
  fulfillment: Fulfillment;
  paymentLabel: string;
  onNewOrder: () => void;
}) {
  const [status, setStatus] = useState<OrderStatus>(initialStatus);
  const [updatedAt, setUpdatedAt] = useState<number>(() => Date.now());
  const [online, setOnline] = useState(() => navigator.onLine);
  const [copied, setCopied] = useState(false);

  /** `gone` = o servidor não conhece mais este token; `stale` = rede. */
  const [trackError, setTrackError] = useState<'gone' | 'stale' | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const failures = useRef(0);

  // Enquanto está pendente vale perguntar; depois de resolvido, não. Continuar
  // consultando um pedido finalizado só gastaria bateria e cota de rede de
  // quem já foi buscar a comida.
  useEffect(() => {
    if (status !== 'PENDING_REVIEW' || trackError) return;
    let cancelled = false;

    const ask = () => {
      api
        .track(slug, token)
        .then((result) => {
          if (cancelled) return;
          failures.current = 0;
          setStatus(result.status);
          setUpdatedAt(Date.now());
        })
        .catch((caught: unknown) => {
          if (cancelled) return;
          // 404 é o mesmo 404 uniforme de qualquer token desconhecido, e
          // insistir nele não muda nada: para na primeira, sem gastar mais três
          // tentativas para dar a mesma resposta.
          if (caught instanceof ShopError && caught.status === 404) {
            setTrackError('gone');
            return;
          }
          failures.current += 1;
          if (failures.current >= MAX_TRACK_FAILURES) setTrackError('stale');
        });
    };

    // Uma consulta imediata só quando o cliente PEDIU ("Atualizar agora"): na
    // montagem o estado veio junto com a resposta do envio, e perguntar de novo
    // no mesmo segundo é uma requisição por nada.
    if (retryTick > 0) ask();
    const timer = setInterval(ask, TRACK_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [slug, token, status, trackError, retryTick]);

  // Offline: a tela continua mostrando o ultimo estado CONHECIDO e diz que e o
  // ultimo conhecido. Um spinner eterno faria o cliente achar que travou.
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const copy = COPY[status];
  const steps = stepsFor(status);
  const failed = status === 'REJECTED' || status === 'EXPIRED';

  return (
    <div className="shop">
      <div className="shop-done2">
        <div
          className={failed ? 'shop-done2__mark is-bad' : 'shop-done2__mark'}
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

        {/* O que o cliente vai querer conferir depois: loja, prazo, como paga e
            quanto deu. Sem isso ele volta ao WhatsApp para perguntar. */}
        <dl className="shop-done2__facts">
          <div>
            <dt>{t.track.factStore}</dt>
            <dd>{store.name}</dd>
          </div>
          <div>
            <dt>{t.track.factHow}</dt>
            <dd>
              {fulfillment === 'DELIVERY'
                ? t.fulfillment.delivery
                : t.store.pickupOnly}
            </dd>
          </div>
          {/* ONDE retirar. A tela dizia "Retirada no balcão" e o cliente
              terminava o pedido para depois procurar o restaurante no Google —
              com o nome que ele leu no topo e mais nada. */}
          {fulfillment === 'PICKUP' && store.addressLabel ? (
            <div>
              <dt>{t.track.factWhere}</dt>
              <dd>{store.addressLabel}</dd>
            </div>
          ) : null}
          {!failed ? (
            <div>
              <dt>{t.track.factWhen}</dt>
              <dd>
                {t.store.prepReady(
                  store.prepMinutes.min,
                  store.prepMinutes.max,
                )}
              </dd>
            </div>
          ) : null}
          <div>
            <dt>{t.track.factPayment}</dt>
            <dd>{paymentLabel}</dd>
          </div>
          <div>
            <dt>{t.track.factTotal}</dt>
            <dd>
              <strong>{money(totalCents, store.currency)}</strong>
            </dd>
          </div>
        </dl>

        {steps ? (
          <ol className="shop-track" aria-label={t.track.timelineLabel}>
            {steps.map((step) => (
              <li key={step.key} className={`is-${step.state}`}>
                <span className="shop-track__dot" aria-hidden="true" />
                <span className="shop-track__label">
                  {step.label}
                  {step.state === 'now' ? (
                    <em>{t.track.stepNow}</em>
                  ) : null}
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
              {trackError === 'gone' ? t.track.goneTitle : t.track.staleTitle}
            </strong>{' '}
            {trackError === 'gone' ? t.track.goneHint : t.track.staleHint}
            {trackError === 'stale' ? (
              <div>
                <button
                  type="button"
                  className="shop-btn shop-btn--ghost"
                  style={{ marginTop: '0.75rem' }}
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
              // O link E o comprovante: sem conta, e a unica forma de o cliente
              // reabrir o pedido depois de fechar a aba.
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
