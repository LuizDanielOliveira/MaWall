import { useCallback, useEffect, useRef, useState } from 'react';
import { ShopError } from '../api';
import { halfInviteApi, type HalfInvite } from '../api-half-invite';
import { tz } from '../strings-pizza';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

/*
 * "MEIO A MEIO A DOIS" (prototipo v7, 19/11/2026) — o lado de QUEM ESTA PEDINDO.
 *
 * `useHalfHost` cria o convite (pizza + 1a metade) e, enquanto a 2a metade
 * estiver vazia, le o convite de 3 em 3 segundos ate a resposta chegar. A
 * leitura para com a aba escondida, quando o convite vence (30 min no servidor)
 * e quando a pessoa escolhe a 2a metade sozinha. So ids trafegam; quem confere
 * se o sabor existe e esta a venda e o montador, contra o cardapio carregado.
 */
const POLL_MS = 3_000;

export type HalfHost = {
  /** `idle`: nada criado; `creating`; `ready`: link pronto e a escuta ligada; `failed`: nao deu para criar. */
  status: 'idle' | 'creating' | 'ready' | 'failed';
  invite: HalfInvite | null;
  start: () => void;
  stop: () => void;
};

export function useHalfHost({ slug, productId, firstOptionId, listening, onAnswer }: {
  slug: string;
  productId: string;
  /** A 1a metade de agora; trocar de sabor invalida o convite anterior. */
  firstOptionId: string | null;
  /** A 2a metade continua vazia? So entao vale escutar. */
  listening: boolean;
  onAnswer: (secondOptionId: string) => void;
}): HalfHost {
  const [state, setState] = useState<{ status: HalfHost['status']; invite: HalfInvite | null }>({ status: 'idle', invite: null });
  const answer = useRef(onAnswer);
  answer.current = onAnswer;
  const attempt = useRef(0);

  const invite = state.invite && state.invite.firstOptionId === firstOptionId ? state.invite : null;
  const status = invite ? 'ready' : state.status === 'ready' ? 'idle' : state.status;

  const start = useCallback(() => {
    if (!firstOptionId) return;
    const run = ++attempt.current;
    setState({ status: 'creating', invite: null });
    halfInviteApi.create(slug, productId, firstOptionId).then(
      (created) => { if (attempt.current === run) setState({ status: 'ready', invite: created }); },
      () => { if (attempt.current === run) setState({ status: 'failed', invite: null }); },
    );
  }, [slug, productId, firstOptionId]);

  const stop = useCallback(() => { attempt.current += 1; setState({ status: 'idle', invite: null }); }, []);

  const code = invite?.code ?? null;
  const expiresAt = invite?.expiresAt ?? null;
  useEffect(() => {
    if (!code || !expiresAt || !listening) return;
    let live = true;
    let timer = 0;
    const controller = new AbortController();
    const tick = () => {
      if (!live) return;
      if (Date.parse(expiresAt) <= Date.now()) { setState({ status: 'idle', invite: null }); return; }
      if (document.visibilityState === 'hidden') { timer = window.setTimeout(tick, POLL_MS); return; }
      halfInviteApi.read(slug, code, controller.signal).then((fresh) => {
        if (!live) return;
        if (fresh.secondOptionId) { answer.current(fresh.secondOptionId); return; }
        timer = window.setTimeout(tick, POLL_MS);
      }, (caught) => {
        if (!live) return;
        // 404: o convite venceu ou nunca existiu. Qualquer outra falha (rede,
        // 429, 503) so adia a proxima leitura.
        if (caught instanceof ShopError && caught.status === 404) { setState({ status: 'idle', invite: null }); return; }
        timer = window.setTimeout(tick, POLL_MS * 2);
      });
    };
    timer = window.setTimeout(tick, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') { window.clearTimeout(timer); tick(); } };
    document.addEventListener('visibilitychange', onVisible);
    return () => { live = false; window.clearTimeout(timer); controller.abort(); document.removeEventListener('visibilitychange', onVisible); };
  }, [slug, code, expiresAt, listening]);

  return { status, invite, start, stop };
}

/** A folha do convite: o link, "Copiar" e "Enviar no WhatsApp". */
export function HalfInviteSheet({ host, link, firstName, storeName, onClose }: {
  host: HalfHost;
  /** O endereco completo do convite; `null` enquanto ele nao existe. */
  link: string | null;
  firstName: string;
  storeName: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const linkRef = useRef<HTMLSpanElement>(null);
  const copy = () => {
    if (!link) return;
    const select = () => {
      const node = linkRef.current;
      if (!node) return;
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    };
    try {
      const done = navigator.clipboard?.writeText(link);
      if (done) done.then(() => setCopied(true), select);
      else select();
    } catch { select(); }
  };
  return <Sheet title={tz.invite.title} onClose={onClose}>
    <div className="shop-pz-inv">
      <p className="shop-pz-inv__body">{tz.invite.bodyLead}<b>{firstName}</b>{tz.invite.bodyTail}</p>
      {host.status === 'failed' ? <div className="shop-pz-inv__fail" role="alert">
        <p>{tz.invite.failed}</p>
        <button type="button" className="shop-btn shop-btn--ghost" onClick={host.start}>{tz.invite.retry}</button>
      </div> : <>
        <div className="shop-pz-inv__link" aria-busy={!link}>
          <span ref={linkRef}>{link ? link.replace(/^https?:\/\//, '') : tz.invite.creating}</span>
          <button type="button" disabled={!link} onClick={copy}>{copied ? tz.invite.copied : tz.invite.copy}</button>
        </div>
        {link
          ? <a className="shop-btn shop-btn--primary shop-pz-inv__send" href={`https://wa.me/?text=${encodeURIComponent(tz.invite.message(storeName, firstName, link))}`} target="_blank" rel="noreferrer"><span>{tz.invite.whatsapp}</span><Icon name="chevron-right" /></a>
          : <button type="button" className="shop-btn shop-btn--primary shop-pz-inv__send" disabled><span>{tz.invite.whatsapp}</span><Icon name="chevron-right" /></button>}
        <p className="shop-pz-inv__note" role="status">{link ? tz.invite.valid : ''}</p>
      </>}
    </div>
  </Sheet>;
}
