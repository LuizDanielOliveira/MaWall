import { money } from '../format';
import type { CartLine } from '../state/cart';
import type { MinimumOrderState } from '../state/menu-view';
import { t } from '../strings';

/**
 * O PEDIDO — conteúdo único, duas molduras.
 *
 * O mesmo componente serve o painel fixo do desktop e o drawer do mobile. A
 * alternativa (dois componentes) foi o que fez o desktop e o mobile
 * divergirem: um mostrava a observação do item e o outro não, e ninguém
 * percebeu por semanas.
 *
 * Estado vazio COMPACTO. Um card de 500px dizendo "sua sacola está vazia" numa
 * tela de 1440 é o que faz a página parecer quebrada antes de o cliente ter
 * feito nada.
 */
export function OrderPanel({
  lines,
  currency,
  subtotalCents,
  minimum,
  disabled,
  onEdit,
  onRemove,
  onStepQuantity,
  onCheckout,
  onBrowse,
}: {
  lines: CartLine[];
  currency: string;
  subtotalCents: number;
  minimum: MinimumOrderState;
  /** Loja fechada ou envio em curso. */
  disabled: boolean;
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
  onStepQuantity: (index: number, delta: 1 | -1) => void;
  onCheckout: () => void;
  onBrowse?: () => void;
}) {
  if (lines.length === 0) {
    return (
      <div className="shop-order shop-order--empty">
        <p className="shop-order__emptytitle">{t.cart.empty}</p>
        <p className="shop-order__emptybody">{t.cart.emptyHint}</p>
        {onBrowse ? (
          <button type="button" className="shop-btn" onClick={onBrowse}>
            {t.cart.emptyAction}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="shop-order">
      <ul className="shop-order__list">
        {lines.map((line, index) => (
          <li key={`${line.productId}:${line.note ?? ''}:${index}`}>
            <div className="shop-order__line">
              <div className="shop-order__info">
                <strong>{line.name}</strong>
                {/* As escolhas distinguem duas linhas do mesmo produto. Sem
                    elas, dois hamburgueres identicos na sacola e o cliente sem
                    saber qual tinha bacon. */}
                {line.modifierSummary ? (
                  <span className="shop-order__mods">
                    {line.modifierSummary}
                  </span>
                ) : null}
                {line.note ? <em>{line.note}</em> : null}
                <div className="shop-order__ops">
                  <button
                    type="button"
                    onClick={() => onEdit(index)}
                    className="shop-order__link"
                  >
                    {t.cart.edit}
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => onRemove(index)}
                    className="shop-order__link is-danger"
                  >
                    {t.cart.remove}
                  </button>
                </div>
              </div>

              <div className="shop-order__side">
                <Stepper
                  value={line.quantity}
                  name={line.name}
                  disabled={disabled}
                  onStep={(delta) => onStepQuantity(index, delta)}
                />
                <strong className="shop-order__value">
                  {money(line.priceCents * line.quantity, currency)}
                </strong>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <div className="shop-order__totals">
        <div className="shop-order__row">
          <span>{t.cart.subtotal}</span>
          <strong>{money(subtotalCents, currency)}</strong>
        </div>
      </div>

      {minimum.required ? <MinimumProgress minimum={minimum} currency={currency} /> : null}

      <button
        type="button"
        className="shop-btn shop-btn--primary shop-order__cta"
        onClick={onCheckout}
        disabled={disabled || !minimum.reached}
      >
        {minimum.reached
          ? t.cart.checkout
          : t.cart.missing(money(minimum.missingCents, currency))}
      </button>
    </div>
  );
}

/**
 * Progresso do pedido mínimo.
 *
 * Barra + frase, não só cor: quem não distingue verde de âmbar precisa ler a
 * mesma informação. E o número exato ("faltam R$ 8,00") vale mais que uma barra
 * pela metade — é ele que faz a pessoa voltar e escolher mais um item.
 */
function MinimumProgress({
  minimum,
  currency,
}: {
  minimum: MinimumOrderState;
  currency: string;
}) {
  return (
    <div
      className={minimum.reached ? 'shop-min is-reached' : 'shop-min'}
      role="status"
    >
      <div className="shop-min__track" aria-hidden="true">
        <i style={{ width: `${Math.round(minimum.ratio * 100)}%` }} />
      </div>
      <p>
        {minimum.reached
          ? t.cart.minReached
          : t.cart.minMissing(money(minimum.missingCents, currency))}
      </p>
    </div>
  );
}

/**
 * Stepper de quantidade.
 *
 * Emite o PASSO (+1 / -1), não o valor final. Emitir o valor final fazia dois
 * toques rápidos — o gesto normal de quem quer três unidades no celular —
 * calcularem ambos a partir da MESMA quantidade antiga, e um dos toques sumia.
 * Com o passo, cada consumidor aplica sobre o valor mais recente.
 */
export function Stepper({
  value,
  name,
  disabled,
  onStep,
}: {
  value: number;
  name: string;
  disabled?: boolean;
  onStep: (delta: 1 | -1) => void;
}) {
  return (
    <div className="shop-stepper">
      <button
        type="button"
        onClick={() => onStep(-1)}
        disabled={disabled}
        aria-label={t.item.decreaseNamed(name)}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M5 10h10" />
        </svg>
      </button>
      <b aria-live="polite">{value}</b>
      <button
        type="button"
        onClick={() => onStep(1)}
        disabled={disabled}
        aria-label={t.item.increaseNamed(name)}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M10 5v10M5 10h10" />
        </svg>
      </button>
    </div>
  );
}

/**
 * A barra fixa do mobile.
 *
 * Só existe com item na sacola — uma barra permanente comeria a última linha do
 * cardápio para dizer "R$ 0,00". Respeita a safe area do iPhone e some quando o
 * pedido esvazia.
 */
export function MobileOrderBar({
  count,
  subtotalCents,
  currency,
  minimum,
  onOpen,
}: {
  count: number;
  subtotalCents: number;
  currency: string;
  minimum: MinimumOrderState;
  onOpen: () => void;
}) {
  if (count === 0) return null;
  return (
    // `shop-orderbar`, nao `shop-bar`: aquele nome ja pertence a barra de envio
    // do checkout no CSS antigo, e reusa-lo escondia o botao "Enviar pedido" no
    // desktop — o defeito mais caro possivel, no ultimo passo do fluxo.
    <div className="shop-orderbar">
      <button type="button" className="shop-orderbar__btn" onClick={onOpen}>
        <span className="shop-orderbar__count">{count}</span>
        <span className="shop-orderbar__label">
          {t.cart.view}
          {!minimum.reached ? (
            <em>{t.cart.minMissing(money(minimum.missingCents, currency))}</em>
          ) : null}
        </span>
        <strong>{money(subtotalCents, currency)}</strong>
      </button>
    </div>
  );
}
