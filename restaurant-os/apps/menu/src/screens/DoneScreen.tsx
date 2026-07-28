import { useEffect, useState } from 'react';
import { api, type Fulfillment, type OrderStatus, type Store } from '../api';
import { money, t } from '../strings';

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

  // Enquanto está pendente vale perguntar; depois de resolvido, não. Continuar
  // consultando um pedido finalizado só gastaria bateria e cota de rede de
  // quem já foi buscar a comida.
  useEffect(() => {
    if (status !== 'PENDING_REVIEW') return;
    const timer = setInterval(() => {
      api
        .track(slug, token)
        .then((result) => {
          setStatus(result.status);
          setUpdatedAt(Date.now());
        })
        .catch(() => undefined);
    }, 15_000);
    return () => clearInterval(timer);
  }, [slug, token, status]);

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

        <h1 className="shop-done2__title">{copy.title}</h1>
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

        <p className="shop-done2__meta" role="status">
          {online
            ? t.track.updatedAt(
                new Date(updatedAt).toLocaleTimeString('pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit',
                }),
              )
            : t.track.offline(copy.title)}
        </p>

        <div className="shop-done2__actions">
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
