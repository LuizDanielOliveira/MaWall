import { useEffect, useRef } from 'react';
import { Icon } from './Icon';
import '../shop-order-sent.css';

/*
 * "PEDIDO ENVIADO!" (desenho aprovado pelo dono em 20/11/2026): o instante depois do toque em
 * "Fazer pedido" num pedido pago na entrega ou na retirada. O verde abre de onde estava o botao, o
 * visto se desenha, e sobe a previsao com o andamento. So apresentacao: nao muda estado de pedido
 * nem de pagamento. Pix e cartao pelo site tem a sua propria ("Pagamento aprovado").
 *
 * A PREVISAO E PREVISAO: antes de a loja aceitar ninguem prometeu horario (a tela de acompanhamento
 * diz "Aguardando a loja confirmar"). Aqui vai a mesma janela que o fechamento mostrou, com o nome
 * de previsao e a frase de que a loja confirma.
 *
 * Nao fecha sozinha: a pessoa precisa ler o horario. "Acompanhar pedido" (ou Esc) abre a tela.
 */
// A janela e PREVISAO: quem confirma o horario e a loja, ao aceitar.
const COPY = {
  title: 'Pedido enviado!', received: (store: string) => `${store} já recebeu.`,
  deliveryWindow: 'Previsão de chegada', pickupWindow: 'Previsão para retirar',
  confirms: 'A loja confirma o horário ao aceitar.',
  sent: 'Pedido enviado', confirming: 'A loja está confirmando', follow: 'Acompanhar pedido',
} as const;

/*
 * A mesma conta de `state/clock-window` (cada ponta arredonda para cima em 5 min), repetida aqui de
 * proposito: importar aquele modulo nesta tela criava um pedaco compartilhado com o fechamento, e o
 * nome dele entrava na ENTRADA da loja, que tem teto de bytes congelado.
 */
function clock(now: number, minutes: number, locale: string): string {
  const date = new Date(now + minutes * 60_000);
  date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5, 0, 0);
  return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

export function OrderSent({ storeName, pickup, minutes, now, locale, rungs, onContinue }: {
  storeName: string; pickup: boolean; minutes: { min: number; max: number }; now: number; locale: string;
  rungs: ReadonlyArray<{ key: string; title: string; state: string }>;
  onContinue(): void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  return <section className="shop-order-sent" role="dialog" aria-modal="true" aria-labelledby="order-sent-title" onKeyDown={(event) => {
    if (event.key === 'Tab') { event.preventDefault(); button.current?.focus(); }
    if (event.key === 'Escape') { event.preventDefault(); onContinue(); }
  }}>
    <div className="shop-order-sent__hero">
      <span className="shop-order-sent__burst" aria-hidden="true">{Array.from({ length: 16 }, (_, index) => <i key={index} style={{ ['--k' as string]: String(index) }} />)}</span>
      <span className="shop-order-sent__seal" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
      <h1 id="order-sent-title" ref={title} tabIndex={-1}>{COPY.title}</h1>
      <p>{COPY.received(storeName)}</p>
    </div>
    <div className="shop-order-sent__ticket">
      <div className="shop-order-sent__when">
        <span aria-hidden="true"><Icon name="clock" /></span>
        <p><small>{pickup ? COPY.pickupWindow : COPY.deliveryWindow}</small><strong>{clock(now, minutes.min, locale)} e {clock(now, minutes.max, locale)}</strong><small>{COPY.confirms}</small></p>
      </div>
      <ol className="shop-order-sent__track">
        {rungs.map((rung, index) => <li key={rung.key} className={index === 0 ? 'is-done' : index === 1 ? 'is-now' : undefined}>{index === 0 ? COPY.sent : index === 1 ? COPY.confirming : rung.title}</li>)}
      </ol>
      <button ref={button} type="button" className="shop-order-sent__continue" onClick={onContinue}>{COPY.follow}</button>
    </div>
  </section>;
}
