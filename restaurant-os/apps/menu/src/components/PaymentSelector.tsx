import type { PaymentIntent } from '../api';
import { money, parseMoneyToCents } from '../format';
import { t } from '../strings';

/**
 * COMO O CLIENTE VAI PAGAR.
 *
 * Cards de seleção, não três botões iguais. A diferença importa: "Dinheiro" e
 * "Cartão na entrega" não são a mesma decisão — um exige pensar em troco, o
 * outro não exige nada — e botões idênticos escondem isso.
 *
 * As três formas são as que o backend aceita hoje
 * (`PublicOrderPaymentIntent`). Nenhuma delas cobra online: o pagamento
 * acontece na retirada ou na entrega, e a tela diz isso em vez de sugerir um
 * checkout com cartão que não existe.
 */

/**
 * Os nomes internos do enum dizem `ON_DELIVERY`, mas a MODALIDADE decide o que
 * o cliente lê. Numa retirada, "Cartão na entrega" promete um entregador que
 * não vai sair — e o cliente fica esperando em casa. O `intent` enviado ao
 * servidor continua o mesmo; muda só a palavra na tela.
 */
function optionsFor(pickup: boolean): Array<{
  intent: PaymentIntent;
  label: string;
  hint: string;
  glyph: 'cash' | 'card' | 'pix';
}> {
  return [
    {
      intent: 'CASH_ON_DELIVERY',
      label: t.payment.cash,
      hint: pickup ? t.payment.atPickup : t.payment.cashHint,
      glyph: 'cash',
    },
    {
      intent: 'CARD_ON_DELIVERY',
      label: pickup ? t.payment.cardPickup : t.payment.card,
      hint: pickup ? t.payment.atPickup : t.payment.cardHint,
      glyph: 'card',
    },
    {
      intent: 'PIX_ON_DELIVERY',
      label: pickup ? t.payment.pixPickup : t.payment.pix,
      hint: pickup ? t.payment.atPickup : t.payment.pixHint,
      glyph: 'pix',
    },
  ];
}

export function PaymentSelector({
  value,
  onChange,
  pickup,
}: {
  value: PaymentIntent | null;
  onChange: (intent: PaymentIntent) => void;
  pickup: boolean;
}) {
  return (
    <fieldset className="shop-pay">
      {/* O `fieldset` PRECISA de `legend` para o leitor de tela agrupar os
          radios, mas a seção do checkout já mostra o mesmo título logo acima —
          e os dois juntos apareciam como "Como você vai pagar" duas vezes.
          Fica só para quem ouve. */}
      <legend className="shop-sr">{t.payment.title}</legend>
      <div className="shop-pay__grid">
        {optionsFor(pickup).map((option) => {
          const selected = value === option.intent;
          return (
            <label
              key={option.intent}
              className={selected ? 'shop-pay__card is-on' : 'shop-pay__card'}
            >
              <input
                type="radio"
                name="payment"
                value={option.intent}
                checked={selected}
                onChange={() => onChange(option.intent)}
              />
              <Glyph kind={option.glyph} />
              <span className="shop-pay__text">
                <strong>{option.label}</strong>
                <em>{option.hint}</em>
              </span>
              <span className="shop-pay__tick" aria-hidden="true" />
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * TROCO — só aparece depois de escolher dinheiro.
 *
 * Revelação progressiva de verdade: perguntar de troco antes de saber a forma
 * de pagamento é o tipo de campo que faz um checkout curto parecer longo.
 *
 * O valor digitado é comparado com o total e com o teto da filial
 * (`maxChangeCents`). As duas checagens existem no servidor; repeti-las aqui é
 * o que evita o cliente descobrir a recusa só depois de enviar.
 */
export function CashChangeField({
  totalCents,
  maxChangeCents,
  currency,
  needsChange,
  tendered,
  onNeedsChange,
  onTendered,
  error,
}: {
  totalCents: number;
  maxChangeCents: number;
  currency: string;
  needsChange: boolean | null;
  tendered: string;
  onNeedsChange: (needs: boolean) => void;
  onTendered: (value: string) => void;
  error: string | null;
}) {
  const cents = parseMoneyToCents(tendered);
  const changeCents =
    cents !== null && cents >= totalCents ? cents - totalCents : null;

  return (
    <div className="shop-change">
      <p className="shop-field__label">{t.payment.needsChange}</p>
      <div className="shop-change__choice">
        <button
          type="button"
          className={needsChange === false ? 'is-on' : ''}
          onClick={() => onNeedsChange(false)}
          aria-pressed={needsChange === false}
        >
          {t.payment.exactAmount}
        </button>
        <button
          type="button"
          className={needsChange === true ? 'is-on' : ''}
          onClick={() => onNeedsChange(true)}
          aria-pressed={needsChange === true}
        >
          {t.payment.needChange}
        </button>
      </div>

      {needsChange ? (
        <label className="shop-field">
          <span className="shop-field__label">{t.payment.changeFor}</span>
          <input
            inputMode="decimal"
            value={tendered}
            onChange={(event) => onTendered(event.target.value)}
            placeholder={money(totalCents, currency)}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'change-error' : 'change-hint'}
          />
          {error ? (
            <span className="shop-field__error" id="change-error" role="alert">
              {error}
            </span>
          ) : (
            <span className="shop-field__hint" id="change-hint">
              {changeCents !== null
                ? t.payment.changeBack(money(changeCents, currency))
                : t.payment.changeCap(money(maxChangeCents, currency))}
            </span>
          )}
        </label>
      ) : null}
    </div>
  );
}

/**
 * Valida o troco com as MESMAS regras do servidor.
 *
 * Devolve a mensagem ou null. Exportada para o checkout poder bloquear o envio
 * e para o teste poder fixar cada limite sem montar a tela.
 */
export function validateChange(input: {
  needsChange: boolean | null;
  tendered: string;
  totalCents: number;
  maxChangeCents: number;
  currency: string;
}): string | null {
  if (input.needsChange !== true) return null;
  const cents = parseMoneyToCents(input.tendered);
  if (cents === null) return t.payment.changeInvalid;
  if (cents < input.totalCents) {
    return t.payment.changeTooLow(money(input.totalCents, input.currency));
  }
  const change = cents - input.totalCents;
  if (input.maxChangeCents > 0 && change > input.maxChangeCents) {
    return t.payment.changeTooHigh(money(input.maxChangeCents, input.currency));
  }
  return null;
}

function Glyph({ kind }: { kind: 'cash' | 'card' | 'pix' }) {
  if (kind === 'card') {
    return (
      <svg className="shop-pay__glyph" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
        <path d="M2.5 10h19" />
      </svg>
    );
  }
  if (kind === 'pix') {
    return (
      <svg className="shop-pay__glyph" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3.5 20.5 12 12 20.5 3.5 12 12 3.5Z" />
      </svg>
    );
  }
  return (
    <svg className="shop-pay__glyph" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2.5" y="6.5" width="19" height="11" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}
