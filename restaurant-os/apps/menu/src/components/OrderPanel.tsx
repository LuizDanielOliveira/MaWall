import { money } from '../format';
import type { CartLine } from '../state/cart';
import type { MenuItem } from '../api';
import {
  priceFloorOf,
  type MaximumOrderState,
  type MinimumOrderState,
} from '../state/menu-view';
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
  locale,
  subtotalCents,
  minimum,
  disabled,
  onEdit,
  onRemove,
  onStepQuantity,
  onCheckout,
  onBrowse,
  showTotals = true,
  maximum,
  fillers = [],
  onAddFiller,
}: {
  lines: CartLine[];
  currency: string;
  locale: string;
  subtotalCents: number;
  minimum: MinimumOrderState;
  maximum?: MaximumOrderState;
  /** Loja fechada ou envio em curso. */
  disabled: boolean;
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
  onStepQuantity: (index: number, delta: 1 | -1) => void;
  /**
   * Ausente = o CTA vive noutro lugar. É o caso do drawer do celular (o botão
   * virou rodapé FIXO da camada, ver `OrderFooter`) e do resumo do checkout,
   * que tem a própria barra de envio. Antes o CTA nascia sempre no fim do
   * corpo rolável: com 6 a 8 itens — o pedido de família, o de maior ticket —
   * ele nascia abaixo da dobra.
   */
  onCheckout?: () => void;
  onBrowse?: () => void;
  /** O checkout já mostra subtotal, taxa e total; repetir confunde. */
  showTotals?: boolean;
  /**
   * Sugestões que fecham o pedido mínimo. Padrão vazio: nem toda tela tem o
   * cardápio à mão (o resumo do checkout, por exemplo), e ali a barra de
   * progresso continua valendo sozinha.
   */
  fillers?: MenuItem[];
  onAddFiller?: (item: MenuItem) => void;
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
                {/*
                  Editar e Remover eram texto de 0.75rem com `padding: 0` e
                  0.4rem entre si: alvo real de ~16px, um deles DESTRUTIVO e
                  encostado no outro. No celular, onde Remover só existe aqui
                  dentro, errar o alvo é perder o item. O tamanho e o
                  afastamento agora estão no CSS (`.shop-order__link`).
                */}
                <div className="shop-order__ops">
                  <button
                    type="button"
                    onClick={() => onEdit(index)}
                    className="shop-order__link"
                    aria-label={t.cart.editNamed(line.name)}
                  >
                    {t.cart.edit}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemove(index)}
                    className="shop-order__link is-danger"
                    aria-label={t.cart.removeNamed(line.name)}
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
                  {money(line.priceCents * line.quantity, { currency, locale })}
                </strong>
              </div>
            </div>
          </li>
        ))}
      </ul>

      {showTotals ? (
        <div className="shop-order__totals">
          <div className="shop-order__row">
            <span>{t.cart.subtotal}</span>
            <strong>{money(subtotalCents, { currency, locale })}</strong>
          </div>
        </div>
      ) : null}

      {onCheckout ? (
        <OrderFooter
          minimum={minimum}
          maximum={maximum}
          fillers={fillers}
          onAddFiller={onAddFiller}
          currency={currency}
          locale={locale}
          disabled={disabled}
          onCheckout={onCheckout}
        />
      ) : null}
    </div>
  );
}

/**
 * Progresso do mínimo + CTA, como uma peça só.
 *
 * São uma peça porque respondem à mesma pergunta ("dá para continuar?") e
 * porque é assim que os dois viajam juntos para o rodapé FIXO da camada da
 * sacola, onde o cliente os vê sem rolar. Separá-los deixaria o botão dizendo
 * "Faltam R$ 8,00" com a barra de progresso perdida no fim da lista.
 */
export function OrderFooter({
  minimum,
  maximum,
  currency,
  locale,
  disabled,
  onCheckout,
  fillers = [],
  onAddFiller,
}: {
  minimum: MinimumOrderState;
  /**
   * Os tetos do link. Ausente = a loja está apontando para uma API que ainda
   * não os publica, e nesse caso nada é bloqueado aqui — o servidor continua
   * sendo a autoridade, exatamente como antes.
   */
  maximum?: MaximumOrderState;
  currency: string;
  locale: string;
  disabled: boolean;
  onCheckout: () => void;
  fillers?: MenuItem[];
  onAddFiller?: (item: MenuItem) => void;
}) {
  const over = maximum?.blocked ? maximum : null;
  return (
    <>
      {minimum.required && !over ? (
        <MinimumProgress
          minimum={minimum}
          currency={currency}
          locale={locale}
          fillers={fillers}
          onAddFiller={onAddFiller}
        />
      ) : null}

      {/* O teto explica a si mesmo ACIMA do botão, com o número que o cliente
          precisa tirar. O botão sozinho diria "tire R$ 42,00" sem dizer de
          onde veio o limite. */}
      {over ? (
        <p className="shop-min__over" role="status">
          {over.reason === 'total'
            ? t.cart.overTotalHint(
                money(over.maxTotalCents, { currency, locale }),
                money(over.overCents, { currency, locale }),
              )
            : t.cart.overItemsHint(over.maxItems)}
        </p>
      ) : null}

      <button
        type="button"
        className="shop-btn shop-btn--primary shop-order__cta"
        onClick={onCheckout}
        disabled={disabled || !minimum.reached || !!over}
      >
        {over
          ? over.reason === 'total'
            ? t.cart.overTotal(money(over.overCents, { currency, locale }))
            : t.cart.overItems(over.overItems)
          : minimum.reached
            ? t.cart.checkout
            : t.cart.missing(money(minimum.missingCents, { currency, locale }))}
      </button>
    </>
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
  locale,
  fillers = [],
  onAddFiller,
}: {
  minimum: MinimumOrderState;
  currency: string;
  locale: string;
  /** Sugestoes que fecham o minimo. Vazio = a tela nao tem o cardapio a mao. */
  fillers?: MenuItem[];
  onAddFiller?: (item: MenuItem) => void;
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
          : t.cart.minMissing(
              money(minimum.missingCents, { currency, locale }),
            )}
      </p>

      {/*
        O COMO, e não só o quanto.

        "Faltam R$ 12,00" é diagnóstico: o cliente tem de voltar ao cardápio e
        caçar sozinho um item que caiba. Aqui ele fecha a conta com um toque, e
        a lista é curta de propósito — três sugestões é ajuda, dez é um segundo
        cardápio dentro da sacola.

        Some assim que o mínimo é atingido: sugestão que continua na tela depois
        de resolvida vira empurra-venda, e essa é a linha entre ajudar e insistir.
      */}
      {!minimum.reached && fillers.length > 0 ? (
        <div className="shop-min__fill">
          <p className="shop-min__fill-title">{t.cart.completeWith}</p>
          <ul className="shop-min__fill-list">
            {fillers.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="shop-min__fill-item"
                  onClick={() => onAddFiller?.(item)}
                  // O nome acessível traz o preço: numa fileira de três chips,
                  // "Adicionar" três vezes não diz o que muda no total.
                  aria-label={t.cart.completeWithNamed(
                    item.name,
                    money(priceFloorOf(item).cents, { currency, locale }),
                  )}
                >
                  <span>{item.name}</span>
                  <b>{money(priceFloorOf(item).cents, { currency, locale })}</b>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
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
  locale,
  minimum,
  maximum,
  onOpen,
}: {
  count: number;
  subtotalCents: number;
  currency: string;
  locale: string;
  minimum: MinimumOrderState;
  maximum?: MaximumOrderState;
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
          {/* A barra é o único lugar do cardápio que mostra o estado da sacola
              sem abri-la. Se ela some com o teto estourado, o cliente continua
              somando itens e só descobre o limite ao tocar em Continuar. */}
          {maximum?.blocked ? (
            <em>
              {maximum.reason === 'total'
                ? t.cart.overTotal(
                    money(maximum.overCents, { currency, locale }),
                  )
                : t.cart.overItems(maximum.overItems)}
            </em>
          ) : !minimum.reached ? (
            <em>
              {t.cart.minMissing(
                money(minimum.missingCents, { currency, locale }),
              )}
            </em>
          ) : null}
        </span>
        <strong>{money(subtotalCents, { currency, locale })}</strong>
      </button>
    </div>
  );
}
