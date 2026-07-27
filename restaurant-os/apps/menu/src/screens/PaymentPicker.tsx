import { useState } from 'react';
import type { PaymentIntent } from '../api';
import { money, t } from '../strings';

const OPTIONS: Array<{ value: PaymentIntent; label: string }> = [
  { value: 'CASH_ON_DELIVERY', label: t.payment.cash },
  { value: 'CARD_ON_DELIVERY', label: t.payment.card },
  { value: 'PIX_ON_DELIVERY', label: t.payment.pix },
];

/** "50" e "50,00" e "R$ 50,00" viram 5000. O cliente não formata nada. */
function parseBrl(raw: string): number | null {
  const digits = raw.replace(/[^\d,.]/g, '').replace(/\./g, '').replace(',', '.');
  if (!digits) return null;
  const value = Number(digits);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) : null;
}

export function PaymentPicker({
  totalCents,
  currency,
  maxChangeCents,
  value,
  onChange,
}: {
  totalCents: number;
  currency: string;
  maxChangeCents: number;
  value: {
    intent: PaymentIntent;
    tenderedCents: number | null;
    note: string;
  };
  onChange: (next: {
    intent: PaymentIntent;
    tenderedCents: number | null;
    note: string;
  }) => void;
}) {
  const [tenderDraft, setTenderDraft] = useState('');
  const [wantsChange, setWantsChange] = useState(false);

  const isCash = value.intent === 'CASH_ON_DELIVERY';
  const tendered = parseBrl(tenderDraft);
  const change = tendered !== null ? tendered - totalCents : null;

  // O mesmo cálculo que o servidor faz. Aqui é só para o cliente ver o número
  // ANTES de enviar — quem decide continua sendo o backend.
  const belowTotal = change !== null && change < 0;
  const overLimit = change !== null && change > maxChangeCents;

  function pick(intent: PaymentIntent) {
    setWantsChange(false);
    setTenderDraft('');
    onChange({ intent, tenderedCents: null, note: value.note });
  }

  return (
    <div style={{ marginTop: '1.75rem' }}>
      <h2 className="shop-section__title">{t.payment.title}</h2>

      <div role="radiogroup" aria-label={t.payment.title} className="shop-choices">
        {OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value.intent === option.value}
            className="shop-choice"
            onClick={() => pick(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {isCash ? (
        <div style={{ marginTop: '1rem' }}>
          <span className="shop-field__label">{t.payment.changeTitle}</span>

          <div className="shop-choices" style={{ marginTop: '0.375rem' }}>
            <button
              type="button"
              role="radio"
              aria-checked={!wantsChange}
              className="shop-choice"
              onClick={() => {
                setWantsChange(false);
                setTenderDraft('');
                onChange({ ...value, tenderedCents: null });
              }}
            >
              {t.payment.changeNo}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={wantsChange}
              className="shop-choice"
              onClick={() => setWantsChange(true)}
            >
              {t.payment.changeYes}
            </button>
          </div>

          {wantsChange ? (
            <label
              className={`shop-field ${belowTotal || overLimit ? 'shop-field--invalid' : ''}`}
            >
              <span className="shop-field__label">{t.payment.changeFor}</span>
              <input
                type="text"
                inputMode="decimal"
                value={tenderDraft}
                onChange={(event) => {
                  setTenderDraft(event.target.value);
                  const parsed = parseBrl(event.target.value);
                  onChange({ ...value, tenderedCents: parsed });
                }}
                placeholder={t.payment.changePlaceholder}
              />
              {/* O troco aparece calculado ANTES de enviar: é a diferença entre
                  o entregador chegar sabendo e chegar perguntando. */}
              {belowTotal ? (
                <p className="shop-field__hint" style={{ color: 'var(--ros-danger-strong)' }}>
                  {t.payment.changeBelow}
                </p>
              ) : overLimit ? (
                <p className="shop-field__hint" style={{ color: 'var(--ros-danger-strong)' }}>
                  {t.payment.changeOverLimit(money(maxChangeCents, currency))}
                </p>
              ) : change !== null ? (
                <p className="shop-field__hint">
                  <strong>{t.payment.changeResult(money(change, currency))}</strong>
                </p>
              ) : null}
            </label>
          ) : null}
        </div>
      ) : null}

      <label className="shop-field">
        <span className="shop-field__label">{t.payment.noteLabel}</span>
        <input
          type="text"
          value={value.note}
          maxLength={140}
          onChange={(event) => onChange({ ...value, note: event.target.value })}
          placeholder={t.payment.notePlaceholder}
        />
      </label>
    </div>
  );
}
