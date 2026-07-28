import { useEffect, useRef, useState } from 'react';
import {
  ShopError,
  type Fulfillment,
  type PaymentIntent,
  type Quote,
  type Store,
} from '../api';
import {
  CashChangeField,
  PaymentSelector,
  validateChange,
} from '../components/PaymentSelector';
import { isValidPhone, maskPhone, parseMoneyToCents } from '../format';
import type { AddressForm } from './AddressStep';
import { FulfillmentPicker } from './FulfillmentPicker';
import type { useCart } from '../state/cart';
import { money, t } from '../strings';

type Cart = ReturnType<typeof useCart>;

/**
 * FINALIZAR O PEDIDO.
 *
 * A versao anterior era um formulario continuo: resumo, modalidade, telefone,
 * nome, pagamento, troco e observacao empilhados numa coluna so, sem nenhuma
 * fronteira. Num celular davam quatro telas de rolagem e o cliente perdia a
 * nocao de quanto faltava.
 *
 * Agora sao dois blocos com objetivo proprio — QUEM E VOCE e COMO VAI PAGAR —
 * com o resumo do pedido preso na lateral no desktop e recolhivel no topo do
 * mobile. Nao virou um stepper de cinco etapas: um checkout de dois campos e um
 * radio nao precisa de assistente, precisa de hierarquia.
 *
 * A LOGICA de envio nao mudou: mesma idempotencia por `clientRequestId`, mesmo
 * token de cotacao, mesma isca de robo, mesmo mapeamento de erro por status.
 */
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
  const [intent, setIntent] = useState<PaymentIntent>('CASH_ON_DELIVERY');
  const [needsChange, setNeedsChange] = useState<boolean | null>(null);
  const [tendered, setTendered] = useState('');
  const [summaryOpen, setSummaryOpen] = useState(false);
  /**
   * Estados do envio. `slow` existe separado de `sending` porque um envio que
   * demora precisa dizer "nao feche esta pagina" — sem isso o cliente recarrega
   * no meio e fica sem saber se pediu.
   */
  const [sending, setSending] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(
    null,
  );
  /** Erros de campo, mostrados inline e nao so num toast. */
  const [touched, setTouched] = useState<{ phone: boolean; name: boolean }>({
    phone: false,
    name: false,
  });

  const phoneRef = useRef<HTMLInputElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const errorRef = useRef<HTMLParagraphElement | null>(null);

  const currency = store?.currency ?? 'BRL';
  const digits = phone.replace(/\D/g, '');
  const phoneValid = isValidPhone(phone);
  const nameValid = name.trim().length >= 2;

  const delivering = fulfillment === 'DELIVERY';
  // Taxa so entra na conta quando a cotacao existe. Somar zero enquanto ela nao
  // voltou mostraria um total que o cliente veria mudar depois de decidir.
  const feeCents = delivering ? (deliveryQuote?.delivery.feeCents ?? 0) : 0;
  const totalCents = cart.subtotalCents + feeCents;
  // Entrega sem cotacao nao pode virar pedido: o servidor grava taxa e distancia
  // a partir do token, e sem token o ticket sairia sem endereco.
  const addressReady = !delivering || deliveryQuote !== null;

  const isCash = intent === 'CASH_ON_DELIVERY';
  const changeError = isCash
    ? validateChange({
        needsChange,
        tendered,
        totalCents,
        maxChangeCents: store?.maxChangeCents ?? 10_000,
        currency,
      })
    : null;

  // O aviso de demora entra depois de 6s. Antes disso, um envio normal ja
  // terminou e a frase so assustaria.
  useEffect(() => {
    if (!sending) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), 6_000);
    return () => window.clearTimeout(timer);
  }, [sending]);

  // Erro de envio rola ate ficar visivel. Com a barra fixa no rodape, um erro
  // logo acima dela some atras do botao — e o cliente aperta "enviar" de novo
  // sem nunca ter lido o motivo.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'center' });
  }, [error]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;

    // Foco no PRIMEIRO campo invalido, na ordem da tela. Um toast dizendo
    // "confira os dados" obriga o cliente a caçar qual deles.
    setTouched({ phone: true, name: true });
    if (!phoneValid) {
      phoneRef.current?.focus();
      return setError({ title: t.errors.phone });
    }
    if (!nameValid) {
      nameRef.current?.focus();
      return setError({ title: t.errors.name });
    }
    if (changeError) {
      return setError({ title: changeError });
    }

    setSending(true);
    setError(null);
    try {
      await onSubmit({
        name: name.trim(),
        phone: digits,
        note: note.trim(),
        trap,
        payment: {
          intent,
          // O troco so viaja quando o cliente pediu troco. Mandar o total como
          // "pago com" faria o entregador sair com dinheiro trocado a toa.
          tenderedCents:
            isCash && needsChange ? parseMoneyToCents(tendered) : null,
          note: '',
        },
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
          setError({ title: caught.message, hint: t.errors.storeClosedHint });
        } else if (caught.status === 400) {
          setError({ title: caught.message, hint: t.errors.itemGoneHint });
        } else if (caught.status === 0) {
          // Rede: NAO afirmamos que falhou. O servidor pode ter recebido, e a
          // chave idempotente cobre o reenvio — dizer "nao foi enviado" faria o
          // cliente ligar para a loja por um pedido que ja esta na cozinha.
          setError({ title: t.errors.sendUnknown, hint: t.errors.sendUnknownHint });
        } else {
          setError({ title: caught.message });
        }
      }
      setSending(false);
    }
  }

  const summary = (
    <div className="shop-co__summary">
      <ul className="shop-co__items">
        {cart.lines.map((line, index) => (
          <li key={`${line.productId}-${index}`}>
            <span className="shop-co__qty">{line.quantity}×</span>
            <span className="shop-co__item">
              <strong>{line.name}</strong>
              {line.note ? <em>{line.note}</em> : null}
            </span>
            <strong className="shop-co__value">
              {money(line.priceCents * line.quantity, currency)}
            </strong>
          </li>
        ))}
      </ul>

      <div className="shop-co__totals">
        <div className="shop-co__row">
          <span>{t.cart.subtotal}</span>
          <strong>{money(cart.subtotalCents, currency)}</strong>
        </div>
        {/* A linha de taxa existe MESMO sendo zero: a ausência dela faz o
            cliente desconfiar que aparecerá uma cobrança depois. */}
        <div className="shop-co__row">
          <span>{delivering ? t.cart.deliveryFee : t.cart.pickupNoFee}</span>
          <strong>
            {delivering && !deliveryQuote
              ? t.cart.deliveryFeePending
              : money(feeCents, currency)}
          </strong>
        </div>
        <div className="shop-co__row is-total">
          <span>{t.cart.total}</span>
          <strong>{money(totalCents, currency)}</strong>
        </div>
      </div>
    </div>
  );

  return (
    <form className="shop-co" onSubmit={handleSubmit} noValidate>
      <header className="shop-co__head">
        <button
          type="button"
          className="shop-co__back"
          onClick={onBack}
          aria-label={t.checkout.back}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M12 4l-6 6 6 6" />
          </svg>
        </button>
        <div>
          <h1>{t.checkout.pageTitle}</h1>
          <p>
            {delivering ? t.fulfillment.delivery : t.store.pickupOnly}
            {store ? <> · {store.name}</> : null}
          </p>
        </div>
      </header>

      <div className="shop-co__grid">
        <div className="shop-co__main">
          {/* Resumo recolhivel: no mobile ele fica no topo mas fechado, porque
              o cliente acabou de ver a sacola e o que ele quer agora e pagar. */}
          <section className="shop-co__mobilesummary">
            <button
              type="button"
              className="shop-co__toggle"
              onClick={() => setSummaryOpen((current) => !current)}
              aria-expanded={summaryOpen}
            >
              <span>{t.checkout.reviewOrder(cart.count)}</span>
              <strong>{money(totalCents, currency)}</strong>
              <svg
                viewBox="0 0 20 20"
                aria-hidden="true"
                className={summaryOpen ? 'is-open' : ''}
              >
                <path d="M5 8l5 5 5-5" />
              </svg>
            </button>
            {summaryOpen ? summary : null}
          </section>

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
                    {deliveryForm.complement
                      ? ` — ${deliveryForm.complement}`
                      : ''}
                  </p>
                  <p className="shop-summary__meta">
                    {deliveryQuote.address.district} ·{' '}
                    {deliveryQuote.address.city}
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

          <section className="shop-co__block">
            <h2 className="shop-co__blocktitle">{t.checkout.whoTitle}</h2>

            <label className="shop-field">
              <span className="shop-field__label">{t.checkout.phoneLabel}</span>
              <input
                ref={phoneRef}
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                value={phone}
                onChange={(event) => setPhone(maskPhone(event.target.value))}
                onBlur={() => setTouched((c) => ({ ...c, phone: true }))}
                placeholder="(11) 98765-4321"
                aria-invalid={touched.phone && !phoneValid ? 'true' : undefined}
                aria-describedby="phone-help"
              />
              <span className="shop-field__hint" id="phone-help">
                {touched.phone && !phoneValid ? (
                  <span className="shop-field__error" role="alert">
                    {t.errors.phone}
                  </span>
                ) : (
                  t.checkout.phoneHint
                )}
              </span>
            </label>

            <label className="shop-field">
              <span className="shop-field__label">{t.checkout.nameLabel}</span>
              <input
                ref={nameRef}
                type="text"
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                onBlur={() => setTouched((c) => ({ ...c, name: true }))}
                placeholder={t.checkout.namePlaceholder}
                aria-invalid={touched.name && !nameValid ? 'true' : undefined}
              />
              {touched.name && !nameValid ? (
                <span className="shop-field__error" role="alert">
                  {t.errors.name}
                </span>
              ) : null}
            </label>
          </section>

          <section className="shop-co__block">
            <h2 className="shop-co__blocktitle">{t.checkout.payTitle}</h2>

            <PaymentSelector
              value={intent}
              onChange={(next) => {
                setIntent(next);
                // Trocar de forma limpa o troco: manter "pago com 100" depois
                // de escolher cartao mandaria um valor sem sentido no ticket.
                if (next !== 'CASH_ON_DELIVERY') {
                  setNeedsChange(null);
                  setTendered('');
                }
              }}
              pickup={!delivering}
            />

            {/* O troco se conta sobre o total COM a taxa: perguntar sobre o
                subtotal faria o entregador chegar com a conta errada na mão. */}
            {isCash ? (
              <CashChangeField
                totalCents={totalCents}
                maxChangeCents={store?.maxChangeCents ?? 10_000}
                currency={currency}
                needsChange={needsChange}
                tendered={tendered}
                onNeedsChange={setNeedsChange}
                onTendered={setTendered}
                error={changeError}
              />
            ) : null}

            <label className="shop-field" style={{ marginTop: '0.875rem' }}>
              <span className="shop-field__label">{t.checkout.noteLabel}</span>
              <textarea
                rows={2}
                value={note}
                onChange={(event) => setNote(event.target.value.slice(0, 280))}
                placeholder={t.checkout.notePlaceholder}
                maxLength={280}
              />
              <span className="shop-field__hint">{t.checkout.noteHint}</span>
            </label>
          </section>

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

          {error ? (
            <p className="shop-error" role="alert" ref={errorRef}>
              <strong>{error.title}</strong>
              {error.hint ? <> {error.hint}</> : null}
            </p>
          ) : null}

          {slow ? (
            <p className="shop-co__slow" role="status">
              {t.checkout.slow}
            </p>
          ) : null}
        </div>

        {/* Resumo preso na lateral: no desktop ele acompanha a rolagem, porque
            e a referencia que o cliente consulta enquanto preenche. */}
        <aside className="shop-co__aside">
          <div className="shop-co__asidepanel">
            <h2 className="shop-co__blocktitle">{t.cart.title}</h2>
            {summary}
            <p className="shop-co__where">
              {delivering ? t.checkout.payAtDelivery : t.checkout.payAtPickup}
            </p>
          </div>
        </aside>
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
