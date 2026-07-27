import { useEffect, useState } from 'react';
import { api, type OrderStatus, type Store } from '../api';
import { t } from '../strings';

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
  onNewOrder,
}: {
  slug: string;
  store: Store;
  token: string;
  initialStatus: OrderStatus;
  onNewOrder: () => void;
}) {
  const [status, setStatus] = useState<OrderStatus>(initialStatus);

  // Enquanto está pendente vale perguntar; depois de resolvido, não. Continuar
  // consultando um pedido finalizado só gastaria bateria e cota de rede de
  // quem já foi buscar a comida.
  useEffect(() => {
    if (status !== 'PENDING_REVIEW') return;
    const timer = setInterval(() => {
      api
        .track(slug, token)
        .then((result) => setStatus(result.status))
        .catch(() => undefined);
    }, 15_000);
    return () => clearInterval(timer);
  }, [slug, token, status]);

  const copy = COPY[status];

  return (
    <div className="shop">
      <div className="shop-wrap shop-done">
        <div className="shop-done__mark" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
            <path
              d="M4 12.5l5 5L20 7"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>

        <h1 className="shop-done__title">{copy.title}</h1>
        <p className="shop-done__body">{copy.body}</p>

        <p
          className="shop-field__hint"
          style={{ marginTop: '1.5rem' }}
          role="status"
        >
          {t.track.saveLink}
        </p>

        <div style={{ maxWidth: '18rem', margin: '1.5rem auto 0' }}>
          <button
            type="button"
            className="shop-btn shop-btn--ghost"
            onClick={onNewOrder}
          >
            {t.track.newOrder}
          </button>
        </div>

        <p
          className="shop-field__hint"
          style={{ marginTop: '2rem', opacity: 0.7 }}
        >
          {store.name}
        </p>
      </div>
    </div>
  );
}
