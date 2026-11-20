import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import '../shop-order-sent.css';

/*
 * OS MOMENTOS DO PEDIDO (desenho aprovado pelo dono em 20/11/2026; no mesmo dia ele pediu a mesma
 * tela para cada etapa: aceito, pronto, saiu para entrega, entregue). O verde abre, o visto se
 * desenha, e sobe o horario com o andamento. So apresentacao: nao muda estado de pedido nem de
 * pagamento. Pix e cartao pelo site tem a sua propria ("Pagamento aprovado").
 *
 * "Pedido enviado!" aparece para quem ACABOU de pedir e fica ate a pessoa tocar: ela precisa ler a
 * previsao. Os outros aparecem quando o acompanhamento, que se atualiza sozinho, ve a etapa mudar
 * com a tela aberta; fecham sozinhos em alguns segundos, porque a tela de baixo ja diz o mesmo.
 *
 * A PREVISAO DO ENVIO E PREVISAO: antes de a loja aceitar ninguem prometeu horario. Depois do
 * aceite o horario mostrado e o que a loja prometeu (o mesmo da tela de acompanhamento).
 */
export type OrderMoment = 'sent' | 'preparing' | 'ready' | 'out' | 'done';

const COPY = {
  sent: 'Pedido enviado', confirming: 'A loja está confirmando', follow: 'Acompanhar pedido',
  deliveryWindow: 'Previsão de chegada', pickupWindow: 'Previsão para retirar',
  confirms: 'A loja confirma o horário ao aceitar.',
} as const;

function headline(kind: OrderMoment, store: string, pickup: boolean): [string, string] {
  if (kind === 'sent') return ['Pedido enviado!', `${store} já recebeu.`];
  if (kind === 'preparing') return ['Pedido aceito!', `${store} já está preparando.`];
  if (kind === 'ready') return pickup ? ['Pronto para retirar!', 'Pode vir buscar.'] : ['Pedido pronto!', 'Aguardando o entregador.'];
  if (kind === 'out') return ['Saiu para entrega!', 'Seu pedido está a caminho.'];
  return [pickup ? 'Pedido retirado!' : 'Pedido entregue!', 'Bom apetite!'];
}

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

/** A previsao de quem acabou de pedir: a janela da loja em hora de relogio. */
export function sentWhen(pickup: boolean, minutes: { min: number; max: number }, now: number, locale: string) {
  return { label: pickup ? COPY.pickupWindow : COPY.deliveryWindow, value: `${clock(now, minutes.min, locale)} e ${clock(now, minutes.max, locale)}`, note: COPY.confirms };
}

/** Quanto um momento de etapa fica na tela antes de abrir o acompanhamento sozinho. */
const AUTO_MS = 6_000;

export function OrderSent({ kind, storeName, pickup, when, rungs, onContinue }: {
  kind: OrderMoment; storeName: string; pickup: boolean;
  when: { label: string; value: string; note?: string | null } | null;
  rungs: ReadonlyArray<{ key: string; title: string; state: string }>;
  onContinue(): void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const paused = useRef(false);
  const [auto, setAuto] = useState(true);
  const pause = () => { paused.current = true; setAuto(false); };
  const proceed = useRef(onContinue); proceed.current = onContinue;
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    if (kind === 'sent') return;
    const timer = window.setTimeout(() => { if (!paused.current) proceed.current(); }, AUTO_MS);
    return () => window.clearTimeout(timer);
  }, [kind]);
  const [heading, sub] = headline(kind, storeName, pickup);
  return <section className="shop-order-sent" data-moment={kind} role="dialog" aria-modal="true" aria-labelledby="order-sent-title"
    onPointerDown={pause} onKeyDown={(event) => {
      pause();
      if (event.key === 'Tab') { event.preventDefault(); button.current?.focus(); }
      if (event.key === 'Escape') { event.preventDefault(); onContinue(); }
    }}>
    <div className="shop-order-sent__hero">
      {/* O MOVIMENTO DE CADA ETAPA (pedido do dono, 20/11/2026: "mais criativo, com mais motions"): ondas
          saindo do selo em todas; confete no envio e na entrega; vapor subindo no preparo; brilhos
          piscando no pronto; a estrada correndo no "saiu para entrega". Tudo decorativo. */}
      <span className="shop-order-sent__burst" aria-hidden="true">{Array.from({ length: 16 }, (_, index) => <i key={index} style={{ ['--k' as string]: String(index) }} />)}</span>
      <span className="shop-order-sent__stage" aria-hidden="true">
        <span className="shop-order-sent__rings"><i /><i /><i /></span>
        {kind === 'preparing' ? <span className="shop-order-sent__steam"><i /><i /><i /></span> : null}
        <span className="shop-order-sent__seal">{kind === 'preparing' ? <Icon name="prep" /> : kind === 'ready' ? <Icon name="bag" /> : kind === 'out' ? <Icon name="navigation" />
          : <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}</span>
        {kind === 'out' ? <span className="shop-order-sent__road" /> : null}
      </span>
      <h1 id="order-sent-title" ref={title} tabIndex={-1}>{heading}</h1>
      <p>{sub}</p>
    </div>
    <div className="shop-order-sent__ticket">
      {when ? <div className="shop-order-sent__when">
        <span aria-hidden="true"><Icon name="clock" /></span>
        <p><small>{when.label}</small><strong>{when.value}</strong>{when.note ? <small>{when.note}</small> : null}</p>
      </div> : null}
      <ol className="shop-order-sent__track">
        {rungs.map((rung, index) => kind === 'sent'
          ? <li key={rung.key} style={{ ['--i' as string]: String(index) }} className={index === 0 ? 'is-done' : index === 1 ? 'is-now' : undefined}>{index === 0 ? COPY.sent : index === 1 ? COPY.confirming : rung.title}</li>
          : <li key={rung.key} style={{ ['--i' as string]: String(index) }} className={rung.state === 'done' ? 'is-done' : rung.state === 'now' ? 'is-now' : undefined}>{rung.title}</li>)}
      </ol>
      {/* Nos momentos que fecham sozinhos o botao enche enquanto o tempo passa; tocar na tela para a contagem. */}
      <button ref={button} type="button" className="shop-order-sent__continue" data-auto={kind !== 'sent' && auto ? 'true' : undefined} onClick={onContinue}><span>{COPY.follow}</span></button>
    </div>
  </section>;
}
