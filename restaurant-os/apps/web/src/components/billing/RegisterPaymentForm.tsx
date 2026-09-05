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
  targetId,
  ...props
}: Parameters<typeof PaymentDraft>[0] & { targetId: string }) {
  return <PaymentDraft key={targetId} {...props} />;
}

function PaymentDraft({
  targetLabel,
  remainingCents,
  disabled,
  busy,
  allowCourtesy = true,
  allowOverpayment = false,
  onSubmit,
}: {
  targetLabel: string;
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
  // null follows the live balance; a typed value belongs to the operator.
  const [editedAmount, setEditedAmount] = useState<string | null>(null);
  const amount = editedAmount ?? formatMoney(remainingCents);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmedPayload, setConfirmedPayload] = useState<string | null>(null);
  const payloadKey = JSON.stringify([method, amount, note.trim(), remainingCents]);
  const confirmed = confirmedPayload === payloadKey;

  useEffect(() => {
    setConfirmedPayload(null);
  }, [remainingCents]);

  useEffect(() => {
    if (method === 'COURTESY' && !allowCourtesy) {
      setMethod('CREDIT_MACHINE');
      setConfirmedPayload(null);
    }
  }, [allowCourtesy, method]);

  async function submit() {
    if (disabled || busy || (method === 'COURTESY' && !allowCourtesy)) return;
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
      setError(null);
      return;
    }

    if (
      ['COURTESY', 'PENDING'].includes(method) &&
      !confirmed
    ) {
      setConfirmedPayload(payloadKey);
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
      setConfirmedPayload(null);
    }
  }

  const entered = parseMoneyInput(amount);
  const enteredCents = entered.ok ? entered.cents : null;
  const amountExceedsBalance = enteredCents !== null &&
    enteredCents > remainingCents && (!allowOverpayment || method !== 'CASH');
  const visibleError = error ?? (amountExceedsBalance
    ? t('billing.paymentForm.errorOverRemaining')
    : null);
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
              setConfirmedPayload(null);
              setError(null);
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
            aria-invalid={Boolean(visibleError)}
            onChange={(event) => {
              setEditedAmount(event.target.value);
              setConfirmedPayload(null);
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
          onChange={(event) => {
            setNote(event.target.value);
            setConfirmedPayload(null);
          }}
        />
      </label>

      {['COURTESY', 'PENDING'].includes(method) && (
        <div className="payment-form-warning">
          {method === 'COURTESY'
            ? t('billing.paymentForm.courtesyWarning')
            : t('billing.paymentForm.pendingWarning')}
          {confirmed && (
            <strong role="status"> {t('billing.paymentForm.confirmTarget', {
              target: targetLabel,
              amount: formatMoney(enteredCents ?? 0),
            })}</strong>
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
      {visibleError && <div className="payment-form-error" role="alert">{visibleError}</div>}

      <div className="payment-form-actions">
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => {
            setEditedAmount(null);
            setConfirmedPayload(null);
            setError(null);
          }}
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
            : confirmed
              ? t('billing.paymentForm.confirmRegister')
              : t('billing.paymentForm.register')}
        </button>
      </div>
    </div>
  );
}
