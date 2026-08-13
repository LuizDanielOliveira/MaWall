import { useEffect, useState } from 'react';
import { CreditCard, WalletCards } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { PaymentMethod } from '../../lib/api';
import {
  formatMoney,
  moneyInputErrorKey,
  parseMoneyInput,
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
  const { t } = useTranslation();
  const methods = allMethods.filter(
    (m) => m !== 'COURTESY' || allowCourtesy,
  );
  const [method, setMethod] = useState<PaymentMethod>('CREDIT_MACHINE');
  const [amount, setAmount] = useState(() => formatMoney(remainingCents));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmedMethod, setConfirmedMethod] =
    useState<PaymentMethod | null>(null);

  useEffect(() => {
    setAmount(formatMoney(remainingCents));
  }, [remainingCents]);

  async function submit() {
    const parsed = parseMoneyInput(amount);
    if (!parsed.ok) {
      setError(t(moneyInputErrorKey(parsed.code)));
      return;
    }
    const amountCents = parsed.cents;

    if (amountCents <= 0) {
      setError(t('billing.paymentForm.errorAmount'));
      return;
    }
    if (amountCents > remainingCents && (!allowOverpayment || method !== 'CASH')) {
      setError(t('billing.paymentForm.errorOverRemaining'));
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

  const entered = parseMoneyInput(amount);
  const enteredCents = entered.ok ? entered.cents : null;
  const changeCents = method === 'CASH' && allowOverpayment && enteredCents !== null
    ? Math.max(0, enteredCents - remainingCents)
    : 0;

  return (
    <div className="register-payment-form">
      <div className="payment-form-heading">
        <WalletCards size={18} />
        <div>
          <strong>{t('billing.paymentForm.title')}</strong>
          <span>
            {t('billing.paymentForm.remaining', {
              amount: formatMoney(remainingCents),
            })}
          </span>
        </div>
      </div>

      <div className="payment-form-fields">
        <label>
          {t('billing.paymentForm.method')}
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
                {paymentMethodLabel(t, item)}
              </option>
            ))}
          </select>
        </label>

        <label>
          {t('billing.paymentForm.amount')}
          <input
            inputMode="decimal"
            value={amount}
            disabled={disabled || busy}
            aria-invalid={Boolean(error)}
            onChange={(event) => {
              setAmount(event.target.value);
              setError(null);
            }}
          />
        </label>
      </div>

      <label>
        {t('billing.paymentForm.note')}
        <textarea
          rows={2}
          value={note}
          disabled={disabled || busy}
          placeholder={t('billing.paymentForm.optional')}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>

      {['COURTESY', 'PENDING'].includes(method) && (
        <div className="payment-form-warning">
          {method === 'COURTESY'
            ? t('billing.paymentForm.courtesyWarning')
            : t('billing.paymentForm.pendingWarning')}
          {confirmedMethod === method && (
            <strong> {t('billing.paymentForm.clickAgain')}</strong>
          )}
        </div>
      )}
      {changeCents > 0 && enteredCents !== null && (
        <div className="payment-form-change" role="status">
          <span>
            {t('billing.paymentForm.received', {
              amount: formatMoney(enteredCents),
            })}
          </span>
          <strong>
            {t('billing.paymentForm.change', {
              amount: formatMoney(changeCents),
            })}
          </strong>
        </div>
      )}
      {error && <div className="payment-form-error">{error}</div>}

      <div className="payment-form-actions">
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => setAmount(formatMoney(remainingCents))}
        >
          {t('billing.paymentForm.useRemaining')}
        </button>
        <button
          type="button"
          className="is-primary"
          disabled={disabled || busy}
          onClick={() => void submit()}
        >
          <CreditCard size={15} />
          {busy
            ? t('billing.paymentForm.registering')
            : confirmedMethod === method
              ? t('billing.paymentForm.confirmRegister')
              : t('billing.paymentForm.register')}
        </button>
      </div>
    </div>
  );
}
