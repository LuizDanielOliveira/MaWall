import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { money } from "../format";
import type { CartLine } from "../state/cart";
import type { Fulfillment, MenuItem } from "../api";
import {
  priceFloorOf,
  type MaximumOrderState,
  type MinimumOrderState,
} from "../state/menu-view";
import { prefersReducedMotion } from "../state/motion";
import { PriceTicker } from "./PriceTicker";
import { t } from "../strings";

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
  checkoutLabel,
  onBrowse,
  showTotals = true,
  maximum,
  fillers = [],
  onAddFiller,
  fulfillment,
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
  checkoutLabel?: string;
  onBrowse?: () => void;
  /** O checkout já mostra subtotal, taxa e total; repetir confunde. */
  showTotals?: boolean;
  /**
   * A modalidade escolhida — SO para as linhas do rail (Tela 04). Com
   * PICKUP a taxa e "Gratis" por definicao e o total = subtotal, entao as
   * duas linhas do mockup sao verdade; com DELIVERY a taxa so existe depois
   * da cotacao e as linhas ficam de fora (mentir taxa aqui custaria a
   * confianca do total do checkout). Ausente = so o subtotal, como sempre.
   */
  fulfillment?: Fulfillment;
  /**
   * Sugestões que fecham o pedido mínimo. Padrão vazio: nem toda tela tem o
   * cardápio à mão (o resumo do checkout, por exemplo), e ali a barra de
   * progresso continua valendo sozinha.
   */
  fillers?: MenuItem[];
  onAddFiller?: (item: MenuItem) => void;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  /**
   * A COREOGRAFIA DA REMOÇÃO, armada no gesto e tocada no commit seguinte.
   *
   * Quando uma linha sai, duas coisas se movem: a linha REMOVIDA desliza para
   * fora (translateX(-24px) + opacity — um clone fixo, porque o nó do React
   * desmonta no mesmo commit) e as linhas de baixo SOBEM para fechar o vão.
   * A subida é FLIP: as posições são medidas ANTES da remoção (aqui, no
   * handler, com o DOM ainda antigo), o React remove, e o `useLayoutEffect`
   * mede de novo e anima cada linha do delta até zero — só transform, NUNCA
   * height, que é a lei da loja (animar altura é layout na thread principal a
   * cada quadro).
   */
  const pendingFlip = useRef<{ removedIndex: number; tops: number[] } | null>(
    null,
  );

  const removeWithMotion = (index: number) => {
    const list = listRef.current;
    if (
      list &&
      !disabled &&
      !prefersReducedMotion() &&
      typeof Element.prototype.animate === "function"
    ) {
      const styles = getComputedStyle(list);
      const duration = Number.parseFloat(
        styles.getPropertyValue("--store-dur-standard"),
      );
      const exitEase = styles.getPropertyValue("--store-ease-exit").trim();
      const rows = Array.from(list.children).filter(
        (row): row is HTMLElement => row instanceof HTMLElement,
      );
      const leavingRow = rows[index];
      if (Number.isFinite(duration) && duration > 0 && exitEase && leavingRow) {
        // O CLONE QUE SAI. Fixo sobre o lugar exato da linha, com fundo
        // sólido: os irmãos sobem por baixo dele enquanto ele desliza, e sem
        // o fundo os dois textos se atravessariam.
        const rect = leavingRow.getBoundingClientRect();
        const ghost = leavingRow.cloneNode(true) as HTMLElement;
        ghost.setAttribute("aria-hidden", "true");
        ghost.className = `${ghost.className} shop-order__ghost`;
        ghost.style.left = `${rect.left}px`;
        ghost.style.top = `${rect.top}px`;
        ghost.style.width = `${rect.width}px`;
        ghost.style.height = `${rect.height}px`;
        // Dentro de `.shop` para herdar a tipografia invariante; `body` é só
        // o plano B de um DOM que não deveria existir.
        (document.querySelector(".shop") ?? document.body).appendChild(ghost);
        const exit = ghost.animate(
          [
            { transform: "translateX(0)", opacity: 1 },
            { transform: "translateX(-24px)", opacity: 0 },
          ],
          { duration, easing: exitEase, fill: "forwards" },
        );
        const gone = () => ghost.remove();
        exit.addEventListener("finish", gone);
        exit.addEventListener("cancel", gone);
        pendingFlip.current = {
          removedIndex: index,
          tops: rows.map((row) => row.getBoundingClientRect().top),
        };
      }
    }
    onRemove(index);
  };

  // Sem lista de dependências de propósito: a medição "depois" tem de rodar no
  // MESMO commit que removeu a linha, e a guarda do `pendingFlip` torna todos
  // os outros renders um retorno imediato.
  useLayoutEffect(() => {
    const pending = pendingFlip.current;
    pendingFlip.current = null;
    const list = listRef.current;
    if (!pending || !list) return;
    if (prefersReducedMotion()) return;
    const styles = getComputedStyle(list);
    const duration = Number.parseFloat(
      styles.getPropertyValue("--store-dur-standard"),
    );
    const enterEase = styles.getPropertyValue("--store-ease-enter").trim();
    if (!Number.isFinite(duration) || duration <= 0 || !enterEase) return;
    const rows = Array.from(list.children).filter(
      (row): row is HTMLElement => row instanceof HTMLElement,
    );
    rows.forEach((row, position) => {
      // A linha `position` de agora era a `position + 1` de antes quando ela
      // estava abaixo da removida — é dela que vem o delta da subida.
      const before =
        pending.tops[position < pending.removedIndex ? position : position + 1];
      if (before === undefined || typeof row.animate !== "function") return;
      const delta = before - row.getBoundingClientRect().top;
      if (Math.abs(delta) < 1) return;
      row.animate(
        [
          { transform: `translateY(${delta}px)` },
          { transform: "translateY(0)" },
        ],
        { duration, easing: enterEase },
      );
    });
  });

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
      <ul className="shop-order__list" ref={listRef}>
        {lines.map((line, index) => (
          <li key={`${line.productId}:${line.note ?? ""}:${index}`}>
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
                    onClick={() => removeWithMotion(index)}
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
                  // Em quantidade 1 o "−" vira LIXEIRA e a primeira batida
                  // REMOVE — pela mesma porta do "Remover", com a mesma
                  // animação de saída e o mesmo Desfazer. Sem isto o stepper
                  // apagava a linha em silêncio, sem aviso e sem volta.
                  removeAtOne
                  onStep={(delta) => {
                    if (delta === -1 && line.quantity === 1) {
                      removeWithMotion(index);
                    } else {
                      onStepQuantity(index, delta);
                    }
                  }}
                />
                <strong className="shop-order__value">
                  {money(line.priceCents * line.quantity, { currency, locale })}
                </strong>
              </div>
            </div>
          </li>
        ))}
      </ul>

      {/*
        O RODAPÉ DO PEDIDO — conta e CTA como uma peça só.

        `display: contents` por padrão: em toda superfície (a camada do
        celular, o resumo somente-leitura) o wrapper some e o layout é
        exatamente o de antes. No painel lateral do desktop ele vira um bloco
        GRUDADO na dobra da janela (`position: sticky`, shop-v2.css): o gate
        media o "Continuar" nascendo a 1.729px numa janela de 800px com oito
        itens — o botão que decide a compra existia abaixo de tudo o que o
        cliente teria de rolar para achar.
      */}
      <div className="shop-order__foot">
        {showTotals ? (
          <div className="shop-order__totals">
            <div className="shop-order__row">
              <span>{t.cart.subtotal}</span>
              {/* O total da sacola no papel de preço e com TICKER: quando um
                  stepper mexe na conta, os dígitos que mudaram rolam — e os que
                  não mudaram ficam parados, que é o que faz a mudança se ler. */}
              <strong className="shop-price">
                <PriceTicker
                  value={money(subtotalCents, { currency, locale })}
                />
              </strong>
            </div>
            {/* As duas linhas do rail-total (Tela 04) — so quando sao VERDADE
                (retirada): "Taxa de retirada — Gratis" e o Total em voz de
                destaque. Ver o comentario da prop. */}
            {fulfillment === "PICKUP" ? (
              <>
                <div className="shop-order__row">
                  <span>{t.cart.pickupFee}</span>
                  <strong className="shop-order__free">{t.cart.free}</strong>
                </div>
                <div className="shop-order__row is-total">
                  <span>{t.cart.total}</span>
                  <strong className="shop-price is-lg">
                    <PriceTicker
                      value={money(subtotalCents, { currency, locale })}
                    />
                  </strong>
                </div>
              </>
            ) : null}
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
            checkoutLabel={checkoutLabel}
          />
        ) : null}
      </div>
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
  checkoutLabel,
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
  checkoutLabel?: string;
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
          {over.reason === "total"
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
          ? over.reason === "total"
            ? t.cart.overTotal(money(over.overCents, { currency, locale }))
            : t.cart.overItems(over.overItems)
          : minimum.reached
            ? (checkoutLabel ?? t.cart.checkout)
            : t.cart.missing(money(minimum.missingCents, { currency, locale }))}
        {/* A seta do bigbtn (Tela 04): anda 4px no hover, so no desktop —
            e so quando o botao esta no estado de seguir adiante. */}
        {minimum.reached && !over ? (
          <span className="shop-cta__arr" aria-hidden="true">
            →
          </span>
        ) : null}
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
      className={minimum.reached ? "shop-min is-reached" : "shop-min"}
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
  removeAtOne = false,
}: {
  value: number;
  name: string;
  disabled?: boolean;
  onStep: (delta: 1 | -1) => void;
  /**
   * Em quantidade 1 o "−" vira LIXEIRA — o desenho avisa que o próximo toque
   * REMOVE, em vez de fingir que ainda diminui. Só a sacola liga isto: no
   * configurador a quantidade tem piso 1 e o "−" nunca apaga nada.
   */
  removeAtOne?: boolean;
}) {
  const removing = removeAtOne && value === 1;
  return (
    <div className="shop-stepper">
      <button
        type="button"
        onClick={() => onStep(-1)}
        disabled={disabled}
        // O nome acessível conta a verdade do gesto: em quantidade 1 ele é
        // "Remover X do pedido", nunca "Diminuir" — diminuir seria mentira.
        aria-label={
          removing ? t.cart.removeNamed(name) : t.item.decreaseNamed(name)
        }
      >
        {removing ? (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5.4 7.2h13.2M10.2 7.2V5.4h3.6v1.8M7.2 7.2l.84 11.4h7.92L16.8 7.2M10.32 10.56l.36 5.28M13.68 10.56l-.36 5.28" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 12h12" />
          </svg>
        )}
      </button>
      <b aria-live="polite">{value}</b>
      <button
        type="button"
        onClick={() => onStep(1)}
        disabled={disabled}
        aria-label={t.item.increaseNamed(name)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 6v12M6 12h12" />
        </svg>
      </button>
    </div>
  );
}

/**
 * A PILL FLUTUANTE da sacola no celular (Onda 3) — no lugar da barra colada.
 *
 * Só existe com item na sacola — uma pill permanente comeria a última linha do
 * cardápio para dizer "R$ 0,00". Flutua a `--store-pill-inset` das bordas e
 * ACIMA da safe area do iPhone; a reserva de rodapé das quatro folhas continua
 * saindo de `--shop-bar-height`, que agora é a soma pill + inset.
 *
 * COREOGRAFIA: entra com mola na PRIMEIRA adição (spring só em entrada e só em
 * transform, como manda a lei) e SAI com a curva de saída quando a sacola
 * esvazia — e sair exige continuar montada enquanto a descida toca, que é o
 * papel do fantasma abaixo: o último conteúdo visível fica congelado pelos
 * ~200ms da despedida. Movimento reduzido desmonta na hora, sem fantasma.
 *
 * `shop-orderbar`, nao `shop-bar`: aquele nome ja pertence a barra de envio
 * do checkout no CSS antigo, e reusa-lo escondia o botao "Enviar pedido" no
 * desktop — o defeito mais caro possivel, no ultimo passo do fluxo.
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
  /** O último conteúdo com item — o que o fantasma da saída mostra. */
  const lastVisible = useRef<{ count: number; subtotalCents: number } | null>(
    null,
  );
  if (count > 0) lastVisible.current = { count, subtotalCents };
  const [leaving, setLeaving] = useState(false);
  const previousCount = useRef(count);
  /*
   * SUPRIMIDA ENQUANTO SE DIGITA (veredito 28/08): com o teclado do celular
   * aberto o viewport visual encolhe e a pill fixa pousava literalmente
   * SOBRE o cardapio — a captura do dono. Some por classe (display none), e
   * nao por desmontar: desmontar re-tocaria a mola da entrada a cada blur.
   */
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const isField = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA");
    const onFocusIn = (event: FocusEvent) => {
      if (isField(event.target)) setTyping(true);
    };
    const onFocusOut = (event: FocusEvent) => {
      if (isField(event.target)) setTyping(false);
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  useEffect(() => {
    const before = previousCount.current;
    previousCount.current = count;
    if (count > 0) {
      setLeaving(false);
      return;
    }
    // Esvaziou AGORA (e não "montou vazia"): toca a saída antes de desmontar.
    if (before === 0 || prefersReducedMotion()) return;
    const duration = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--store-dur-standard",
      ),
    );
    if (!Number.isFinite(duration) || duration <= 0) return;
    setLeaving(true);
    const timer = window.setTimeout(() => setLeaving(false), duration);
    return () => window.clearTimeout(timer);
  }, [count]);

  if (count === 0 && !leaving) return null;
  const shown =
    count > 0
      ? { count, subtotalCents }
      : (lastVisible.current ?? { count: 0, subtotalCents: 0 });

  return (
    <div
      className={[
        "shop-orderbar",
        leaving ? "is-leaving" : "",
        typing ? "is-suppressed" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <button type="button" className="shop-orderbar__btn" onClick={onOpen}>
        <span className="shop-orderbar__count">{shown.count}</span>
        <span className="shop-orderbar__label">
          {t.cart.view}
          {/* A pill é o único lugar do cardápio que mostra o estado da sacola
              sem abri-la. Se ela some com o teto estourado, o cliente continua
              somando itens e só descobre o limite ao tocar em Continuar. O
              fantasma da saída não mostra dica nenhuma: sacola vazia não tem
              mínimo a cobrar. */}
          {leaving ? null : maximum?.blocked ? (
            <em>
              {maximum.reason === "total"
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
        <strong className="shop-price">
          <PriceTicker
            value={money(shown.subtotalCents, { currency, locale })}
          />
        </strong>
      </button>
    </div>
  );
}
