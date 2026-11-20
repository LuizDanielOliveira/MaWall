import { useEffect, useState } from 'react';
import { readFiscalReceipt, type PublicFiscalReceipt } from '../api-fiscal';
import { startSerialPolling } from '../state/serial-poll';
import { tf } from '../strings-fiscal';

export function OrderFiscalReceipt({ slug, token, online }: { slug: string; token: string; online: boolean }) {
  const [receipt, setReceipt] = useState<PublicFiscalReceipt | null>(null);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const change = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  useEffect(() => {
    if (!online || !visible) return;
    const controller = new AbortController();
    let active = true;
    const stop = startSerialPolling(async () => {
      try {
        const next = await readFiscalReceipt(slug, token, controller.signal);
        if (!active) return;
        setReceipt(next);
        setFailed(false);
        if (!next.available || Boolean(next.document && ['AUTHORIZED', 'DENIED', 'CANCELLED', 'DISCARDED'].includes(next.document.status))) stop();
      } catch {
        if (active) setFailed(true);
      }
    }, 15_000);
    return () => { active = false; stop(); controller.abort(); };
  }, [slug, token, online, visible, refresh]);
  const doc = receipt?.document;
  // Loja sem nota para este pedido: o cartao "nao esta disponivel, fale com a loja" so ocupava a tela
  // de quem nem pediu nota (teste do dono no iPhone, 20/11/2026). Falha de leitura continua aparecendo.
  if (!failed && !doc && receipt?.available === false) return null;
  return <section className="shop-order__card shop-order__fiscal" aria-label={tf.title}>
    <h2>{tf.title}{doc?.number ? ` · ${doc.number}` : ''}</h2>
    <p role="status">{failed ? tf.readFailed : doc ? tf.states[doc.status] : receipt?.available === false ? tf.unavailable : tf.pending}</p>
    {doc?.environment === 'HOMOLOGACAO' ? <p>{tf.test}</p> : null}
    {receipt?.recipient ? <p>{tf.recipient}: {receipt.recipient.display}</p> : null}
    {doc?.danfeUrl ? <p><a href={doc.danfeUrl} target="_blank" rel="noopener noreferrer">{tf.open}</a></p> : null}
    {doc?.consultationUrl ? <p><a href={doc.consultationUrl} target="_blank" rel="noopener noreferrer">{tf.consultation}</a></p> : null}
    <button type="button" className="shop-order__cancel" disabled={!online} onClick={() => setRefresh(value => value + 1)}>{tf.retry}</button>
  </section>;
}
