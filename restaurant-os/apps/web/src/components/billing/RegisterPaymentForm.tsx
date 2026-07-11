import { useEffect, useState } from 'react';
import { CreditCard, WalletCards } from 'lucide-react';
import type { PaymentMethod } from '../../lib/api';
import {
  formatMoney,
  parseMoneyToCents,
  paymentMethodLabel,
} from './billing.utils';

const allMethods: PaymentMethod[] = [
  'CASH',
  'CREDIT_MACHINE',
  'DEBIT_MACHINE',
  'PIX_EXTERNAL',
  'VOUCHER',
  'COURTESY',
  'PENDING',
];

export function RegisterPaymentForm({
  remainingCents,
  disabled,
  busy,
  allowCourtesy = true,
  allowOverpayment = false,
  onSubmit,
}: {
  remainingCents: number;
  disabled?: boolean;
  busy: boolean;
  allowCourtesy?: boolean;
  allowOverpayment?: boolean;
  onSubmit: (payment: {
    method: PaymentMethod;
    amountCents: number;
    note?: string;
  }) => Promise<boolean>;
}) {
  const methods = allMethods.filter(
    (m) => m !== 'COURTESY' || allowCourtesy,
  );
  const [method, setMethod] = useState<PaymentMethod>('CREDIT_MACHINE');
  const [amount, setAmount] = useState((remainingCents / 100).toFixed(2).replace('.', ','));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmedMethod, setConfirmedMethod] =
    useState<PaymentMethod | null>(null);

  useEffect(() => {
    setAmount((remainingCents / 100).toFixed(2).replace('.', ','));
  }, [remainingCents]);

  async function submit() {
    const amountCents = parseMoneyToCents(amount);

    if (amountCents <= 0) {
      setError('Informe um valor maior que zero.');
      return;
    }
    if (amountCents > remainingCents && (!allowOverpayment || method !== 'CASH')) {
      setError('O valor informado é maior que o restante da conta.');
      return;
    }

    if (
      ['COURTESY', 'PENDING'].includes(method) &&
      confirmedMethod !== method
    ) {
      setConfirmedMethod(method);
      setError(null);
      return;
    }

    setError(null);
    const success = await onSubmit({
      method,
      amountCents,
      note: note.trim() || undefined,
    });

    if (success) {
      setNote('');
      setConfirmedMethod(null);
    }
  }

  const enteredCents = parseMoneyToCents(amount);
  const changeCents = method === 'CASH' && allowOverpayment
    ? Math.max(0, enteredCents - remainingCents)
    : 0;

  return (
    <div className="register-payment-form">
      <div className="payment-form-heading">
        <WalletCards size={18} />
        <div>
          <strong>Pagamento externo</strong>
          <span>Restante {formatMoney(remainingCents)}</span>
        </div>
      </div>

      <div className="payment-form-fields">
        <label>
          Método
          <select
            value={method}
            disabled={disabled || busy}
            onChange={(event) => {
              setMethod(event.target.value as PaymentMethod);
              setConfirmedMethod(null);
            }}
          >
            {methods.map((item) => (
              <option key={item} value={item}>
                {paymentMethodLabel[item]}
              </option>
            ))}
          </select>
        </label>

        <label>
          Valor
          <input
            inputMode="decimal"
            value={amount}
            disabled={disabled || busy}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
      </div>

      <label>
        Observação
        <textarea
          rows={2}
          value={note}
          disabled={disabled || busy}
          placeholder="Opcional"
          onChange={(event) => setNote(event.target.value)}
        />
      </label>

      {['COURTESY', 'PENDING'].includes(method) && (
        <div className="payment-form-warning">
          {method === 'COURTESY'
            ? 'Cortesia reduz o restante. Confirme a autorização antes de registrar.'
            : 'Pendente cria somente um registro e não reduz o saldo da conta.'}
          {confirmedMethod === method && (
            <strong> Clique novamente para confirmar.</strong>
          )}
        </div>
      )}
      {changeCents > 0 && (
        <div className="payment-form-change" role="status">
          <span>Valor recebido {formatMoney(enteredCents)}</span>
          <strong>Troco {formatMoney(changeCents)}</strong>
        </div>
      )}
      {error && <div className="payment-form-error">{error}</div>}

      <div className="payment-form-actions">
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() =>
            setAmount((remainingCents / 100).toFixed(2).replace('.', ','))
          }
        >
          Usar restante
        </button>
        <button
          type="button"
          className="is-primary"
          disabled={disabled || busy}
          onClick={() => void submit()}
        >
          <CreditCard size={15} />
          {busy
            ? 'Registrando...'
            : confirmedMethod === method
              ? 'Confirmar registro'
              : 'Registrar pagamento'}
        </button>
      </div>
    </div>
  );
}
