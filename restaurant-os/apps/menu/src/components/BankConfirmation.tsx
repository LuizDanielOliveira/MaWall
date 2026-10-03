import { useState } from 'react';
import type { TrackedPaymentStatus } from '../api';
import { Sheet } from './Sheet';
import '../shop-bank-confirmation.css';

export function bankConfirmationAvailable(status: TrackedPaymentStatus | null, failed: boolean) { return !failed && (status === null || status === 'PENDING'); }

/** A real provider challenge is the only caller. Buttons never approve or retry a charge. */
export function BankConfirmation({ paymentStatus, failed, online, checking, onOpenBank, onRefresh }: {
  paymentStatus: TrackedPaymentStatus | null; failed: boolean; online: boolean; checking: boolean; onOpenBank(): void; onRefresh(): Promise<void>;
}) {
  const [open, setOpen] = useState(true); const [checked, setChecked] = useState(false); const [error, setError] = useState(false);
  if (!bankConfirmationAvailable(paymentStatus, failed)) return null;
  return <>
    <div className="shop-bank-pending"><strong>Seu banco precisa confirmar este pagamento</strong><button type="button" onClick={() => setOpen(true)}>Continuar confirmação</button></div>
    {open ? <Sheet title="Confirme com seu banco" onClose={() => setOpen(false)}>
      <div className="shop-bank-confirmation">
        <div className="shop-bank-confirmation__phone" aria-hidden="true"><svg viewBox="0 0 48 64"><rect x="8" y="2" width="32" height="58" rx="7" /><path d="M19 8h10M20 52h8m-12-25 6 6 11-13" /></svg></div>
        <p>Abra a confirmação segura e siga as instruções do seu banco para autorizar este pagamento.</p>
        <span className="shop-bank-confirmation__pending"><i aria-hidden="true" />Aguardando confirmação do banco</span>
        <button type="button" className="shop-action" disabled={!online || checking} onClick={onOpenBank}>Abrir confirmação do banco</button>
        <button type="button" className="shop-bank-confirmation__check" disabled={!online || checking} onClick={async () => { setChecked(false); setError(false); try { await onRefresh(); setChecked(true); } catch { setError(true); } }}>{checking ? 'Consultando pagamento…' : 'Já confirmei no banco'}</button>
        {checked ? <p role="status">A confirmação ainda não chegou. Esta tela atualiza quando o banco confirmar.</p> : null}
        {error ? <p role="alert">Não deu para consultar agora. Verifique sua conexão e tente de novo.</p> : null}
        <button type="button" className="shop-bank-confirmation__close" onClick={() => setOpen(false)}>Voltar ao acompanhamento</button>
      </div>
    </Sheet> : null}
  </>;
}
