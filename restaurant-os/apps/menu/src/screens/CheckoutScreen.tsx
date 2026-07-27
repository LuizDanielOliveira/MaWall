import { useState } from 'react';
import {
  ShopError,
  type Fulfillment,
  type PaymentIntent,
  type Quote,
  type Store,
} from '../api';
import type { AddressForm } from './AddressStep';
import { FulfillmentPicker } from './FulfillmentPicker';
import { PaymentPicker } from './PaymentPicker';
import type { useCart } from '../state/cart';
import { money, t } from '../strings';

type Cart = ReturnType<typeof useCart>;

/** Máscara só para exibição; o servidor guarda apenas dígitos. */
function maskPhone(raw: string) {
  const digits = raw.replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  const split = digits.length > 10 ? 7 : 6;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, split)}-${digits.slice(split)}`;
}

export function CheckoutScreen({
  store,
  cart,
  open,
  fulfillment,
  onFulfillmentChange,
  deliveryForm,
  deliveryQuote,
  onEditAddress,
  onBack,
  onSubmit,
}: {
  store: Store | null;
  cart: Cart;
  open: boolean;
  fulfillment: Fulfillment;
  onFulfillmentChange: (next: Fulfillment) => void;
  deliveryForm: AddressForm | null;
  deliveryQuote: Quote | null;
  onEditAddress: () => void;
  onBack: () => void;
  onSubmit: (form: {
    name: string;
    phone: string;
    note: string;
    trap: string;
    payment: {
      intent: PaymentIntent;
      tenderedCents: number | null;
      note: string;
    };
  }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [trap, setTrap] = useState('');
  // Dinheiro é o padrão porque é o meio mais comum na entrega brasileira, e o
  // que exige a pergunta do troco — começar por ele evita um toque a mais.
  const [payment, setPayment] = useState<{
    intent: PaymentIntent;
    tenderedCents: number | null;
    note: string;
  }>({ intent: 'CASH_ON_DELIVERY', tenderedCents: null, note: '' });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(
    null,
  );

  const currency = store?.currency ?? 'BRL';
  const digits = phone.replace(/\D/g, '');
  const phoneValid = digits.length >= 10;
  const nameValid = name.trim().length >= 2;

  const delivering = fulfillment === 'DELIVERY';
  // Taxa so entra na conta quando a cotacao existe. Somar zero enquanto ela nao
  // voltou mostraria um total que o cliente veria mudar depois de decidir.
  const feeCents = delivering ? (deliveryQuote?.delivery.feeCents ?? 0) : 0;
  const totalCents = cart.subtotalCents + feeCents;
  // Entrega sem cotacao nao pode virar pedido: o servidor grava taxa e distancia
  // a partir do token, e sem token o ticket sairia sem endereco.
  const addressReady = !delivering || deliveryQuote !== null;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;

    if (!nameValid) return setError({ title: t.errors.name });
    if (!phoneValid) return setError({ title: t.errors.phone });

    setSending(true);
    setError(null);
    try {
      await onSubmit({
        name: name.trim(),
        phone: digits,
        note: note.trim(),
        trap,
        payment,
      });
    } catch (caught) {
      // Cada falha vira uma frase que diz o que fazer. `409` é a loja mudando
      // de estado por baixo do cliente — o caso mais comum e o mais frustrante
      // se explicado mal.
      if (caught instanceof ShopError) {
        // Token de cotação recusado: a taxa que o cliente viu envelheceu. A
        // frase precisa dizer ONDE tocar para refazer, senão ele fica preso
        // apertando "enviar".
        if (delivering && caught.status === 422) {
          setError({
            title: t.errors.quoteStale,
            hint: t.errors.quoteStaleHint,
          });
        } else if (caught.status === 409) {
          setError({
            title: caught.message,
            hint: t.errors.storeClosedHint,
          });
        } else if (caught.status === 400) {
          setError({ title: caught.message, hint: t.errors.itemGoneHint });
        } else if (caught.status === 0) {
          setError({ title: t.errors.network, hint: t.errors.networkHint });
        } else {
          setError({ title: caught.message });
        }
      }
      setSending(false);
    }
  }

  return (
    <form className="shop-wrap" onSubmit={handleSubmit} noValidate>
      <div style={{ paddingTop: '1.25rem' }}>
        <h2 className="shop-section__title">{t.cart.title}</h2>

        {cart.lines.map((line, index) => (
          <div key={`${line.productId}-${index}`} className="shop-line">
            <div className="shop-line__body">
              <p className="shop-card__name">
                {line.quantity}× {line.name}
              </p>
              {line.note ? <p className="shop-line__note">{line.note}</p> : null}
            </div>
            <div style={{ textAlign: 'right' }}>
              <p className="shop-card__price" style={{ marginTop: 0 }}>
                {money(line.priceCents * line.quantity, currency)}
              </p>
              <button
                type="button"
                onClick={() => cart.setQuantity(index, 0)}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: '0.25rem 0',
                  color: 'var(--ros-ink-muted)',
                  fontSize: '0.8125rem',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                {t.cart.remove}
              </button>
            </div>
          </div>
        ))}

        <div className="shop-totals">
          <div className="shop-totals__row">
            <span>{t.cart.subtotal}</span>
            <strong>{money(cart.subtotalCents, currency)}</strong>
          </div>
          {/* A linha de taxa existe MESMO sendo zero: a ausência dela faz o
              cliente desconfiar que aparecerá uma cobrança depois. */}
          <div className="shop-totals__row">
            <span>{delivering ? t.cart.deliveryFee : t.cart.pickupNoFee}</span>
            <strong>
              {delivering && !deliveryQuote
                ? t.cart.deliveryFeePending
                : money(feeCents, currency)}
            </strong>
          </div>
          <div className="shop-totals__row shop-totals__row--total">
            <span>{t.cart.total}</span>
            <strong>{money(totalCents, currency)}</strong>
          </div>
        </div>

        <FulfillmentPicker
          value={fulfillment}
          available={store?.fulfillment ?? null}
          onChange={onFulfillmentChange}
        />

        {delivering ? (
          <div className="shop-summary">
            {deliveryQuote && deliveryForm ? (
              <>
                <p className="shop-summary__line">
                  {deliveryQuote.address.street}, {deliveryForm.number}
                  {deliveryForm.complement ? ` — ${deliveryForm.complement}` : ''}
                </p>
                <p className="shop-summary__meta">
                  {deliveryQuote.address.district} · {deliveryQuote.address.city}
                  {deliveryForm.reference ? ` · ${deliveryForm.reference}` : ''}
                </p>
              </>
            ) : (
              <p className="shop-summary__line">{t.checkout.needAddress}</p>
            )}
            <button
              type="button"
              className="shop-btn shop-btn--ghost"
              style={{ marginTop: '0.75rem' }}
              onClick={onEditAddress}
            >
              {deliveryQuote
                ? t.fulfillment.changeAddress
                : t.fulfillment.setAddress}
            </button>
          </div>
        ) : null}

        <h2 className="shop-section__title" style={{ marginTop: '1.75rem' }}>
          {t.checkout.title}
        </h2>

        <label className={`shop-field ${!phoneValid && phone ? 'shop-field--invalid' : ''}`}>
          <span className="shop-field__label">{t.checkout.phoneLabel}</span>
          <input
            type="tel"
            inputMode="numeric"
            autoComplete="tel"
            value={phone}
            onChange={(event) => setPhone(maskPhone(event.target.value))}
            placeholder="(11) 98765-4321"
          />
          <p className="shop-field__hint">{t.checkout.phoneHint}</p>
        </label>

        <label className="shop-field">
          <span className="shop-field__label">{t.checkout.nameLabel}</span>
          <input
            type="text"
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t.checkout.namePlaceholder}
          />
        </label>

        {/* O troco se conta sobre o total COM a taxa: perguntar sobre o
            subtotal faria o entregador chegar com a conta errada na mão. */}
        <PaymentPicker
          totalCents={totalCents}
          currency={currency}
          maxChangeCents={store?.maxChangeCents ?? 10000}
          value={payment}
          onChange={setPayment}
        />

        <label className="shop-field">
          <span className="shop-field__label">{t.checkout.noteLabel}</span>
          <textarea
            rows={2}
            value={note}
            onChange={(event) => setNote(event.target.value.slice(0, 280))}
            placeholder={t.checkout.notePlaceholder}
            maxLength={280}
          />
        </label>

        {/* Isca. Fora da tela e fora do foco: gente não preenche, robô preenche
            tudo. `aria-hidden` + `tabIndex={-1}` para não atrapalhar ninguém. */}
        <div className="shop-honeypot" aria-hidden="true">
          <label>
            Website
            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={trap}
              onChange={(event) => setTrap(event.target.value)}
            />
          </label>
        </div>

        <p className="shop-field__hint" style={{ marginTop: '1rem' }}>
          {delivering ? t.checkout.payAtDelivery : t.checkout.payAtPickup}
        </p>

        {error ? (
          <p className="shop-error" role="alert">
            <strong>{error.title}</strong>
            {error.hint ? <> {error.hint}</> : null}
          </p>
        ) : null}

        <button
          type="button"
          className="shop-btn shop-btn--ghost"
          style={{ marginTop: '1rem' }}
          onClick={onBack}
        >
          {t.checkout.back}
        </button>
      </div>

      <div className="shop-bar">
        <div className="shop-bar__inner">
          {/* Falta de endereço explica a si mesma no lugar do botão, como o
              pedido mínimo faz no cardápio. */}
          {!addressReady ? (
            <p className="shop-btn shop-btn--blocked" role="status">
              {t.checkout.needAddress}
            </p>
          ) : (
            <button
              type="submit"
              className="shop-btn shop-btn--primary"
              disabled={sending || !open || cart.count === 0}
            >
              {sending ? t.checkout.submitting : t.checkout.submit}
              <span className="shop-btn__spacer" />
              {money(totalCents, currency)}
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
