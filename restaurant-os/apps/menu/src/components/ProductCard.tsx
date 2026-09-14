import { memo, useId, useRef, useState } from "react";
import type { MenuItem } from "../api";
import { Icon } from "./Icon";
import { flyToCart } from "../state/fly-to-cart";
import { money } from "../format";
import {
  hueOf,
  initialsOf,
  priceFloorOf,
  supportsQuickAdd,
} from "../state/menu-view";
import { t } from "../strings";
import { productVideoSource } from "../state/product-media";

/**
 * O CARD DE PRODUTO.
 *
 * Horizontal e baixo (≈112px) de propósito: numa tela de celular cabem quatro
 * ou cinco por vez, e ver cinco opções é o que faz o cliente escolher em vez de
 * rolar. O card anterior era um bloco alto de texto — dois produtos por tela e
 * nenhum desejo.
 *
 * O card INTEIRO é o alvo de clique. O botão de adicionar vive dentro, e é o
 * único ponto que não abre o configurador: quem quer decidir toca o card, quem
 * já decidiu toca o "+".
 *
 * Não mostra SKU, custo, margem, estação, estoque nem motivo interno de bloqueio
 * — o cliente vê apenas o que decide a compra.
 *
 * MEMOIZADO (PERF-007, 02/09/2026). O `App` carrega mais de vinte estados, e
 * QUALQUER um deles — abrir a gaveta de informacoes, um toque no seletor de
 * modalidade, o relogio da disponibilidade batendo — re-renderizava os quarenta
 * cards do cardapio inteiro. Cada card formata preco, calcula piso e monta o
 * avatar; multiplicado por quarenta, e trabalho suficiente para o toque
 * seguinte esperar um quadro.
 *
 * As sete props sao valores primitivos, o proprio item do cardapio (estavel
 * enquanto o cardapio nao muda) e DUAS FUNCOES — e sao elas que decidem se o
 * memo vale alguma coisa: `onOpen` e `onQuickAdd` precisam ser estaveis entre
 * renders, senao a comparacao rasa falha sempre e o memo vira custo puro. Ver
 * `openItem`/`quickAdd` no `App.tsx`.
 */
export const ProductCard = memo(function ProductCard({
  item,
  currency,
  locale,
  quantityInOrder,
  disabled,
  onOpen,
  onQuickAdd,
  featured = false,
  saved = false,
  onToggleSaved,
}: {
  item: MenuItem;
  currency: string;
  locale: string;
  /** Quanto já existe na sacola — vira o seletor no lugar do "+". */
  quantityInOrder: number;
  /** Loja fechada: dá para olhar, não dá para pedir. */
  disabled: boolean;
  onOpen: (item: MenuItem) => void;
  /**
   * Devolve se o item ENTROU — a sacola pode recusar (teto do link). O voo até
   * a pill só toca quando a resposta é sim: um clone voando para uma sacola
   * que recusou seria a tela afirmando o contrário do que aconteceu.
   */
  onQuickAdd: (item: MenuItem) => boolean;
  featured?: boolean;
  saved?: boolean;
  onToggleSaved?: (id: string) => void;
}) {
  const cardRef = useRef<HTMLElement | null>(null);
  const instanceId = useId();
  const titleId = `p-${item.id}-${instanceId}`;
  const soldOut = !item.available;
  const blocked = soldOut || disabled;
  const quickAdd = supportsQuickAdd(item) && !disabled;
  const floor = priceFloorOf(item);
  /**
   * Loja fechada: o toque RESPONDE em vez de não fazer nada.
   *
   * O card ficava com aparência normal (a classe de esgotado só entra quando o
   * item acabou) e o botão interno ficava `disabled`: tocar não fazia nada e
   * nada explicava. O aviso "A loja está fechada agora" mora no topo e rola
   * embora — quem chega pelo Instagram e desce direto ao prato conclui que o
   * site quebrou. A explicação nasce onde o dedo tocou.
   */
  const [explained, setExplained] = useState(false);

  return (
    <article
      ref={cardRef}
      className={[
        "shop-card",
        featured ? "shop-card--story" : "",
        soldOut ? "is-soldout" : "",
        disabled && !soldOut ? "is-closed" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-labelledby={titleId}
    >
      <button
        type="button"
        className="shop-card__hit"
        onClick={() => (disabled ? setExplained(true) : onOpen(item))}
        // Esgotado continua `disabled`: ali o card JÁ diz o motivo, com a
        // etiqueta "Esgotado" ao lado do preço. Fechado não dizia nada.
        disabled={soldOut}
        aria-describedby={
          soldOut
            ? `${titleId}-state`
            : explained
              ? `${titleId}-closed`
              : undefined
        }
      >
        <span className="shop-card__body">
          <span className="shop-card__name" id={titleId}>
            {item.name}
          </span>
          {item.description ? (
            <span className="shop-card__desc">{item.description}</span>
          ) : null}
          <span className="shop-card__price">
            {/*
              "A PARTIR DE" só quando o preço REALMENTE sobe.

              `priceFromCents` já vem do servidor somando a opção mais barata de
              cada grupo obrigatório. No caso comum os dois números batem — um
              grupo obrigatório de "ponto da carne" não cobra nada — e aí a
              frase seria ruído sobre um preço exato. Quando há diferença ela é
              obrigatória: sem ela o card de uma pizza cujo tamanho é obrigatório
              anuncia um valor que o cliente não consegue pagar, e ele descobre
              isso dentro do modal, depois de ter escolhido.
            */}
            {floor.approximate ? (
              <em className="shop-card__from">{t.menu.priceFrom}</em>
            ) : null}
            <PriceValue value={money(floor.cents, { currency, locale })} />
            {/*
              O TEMPO DE PREPARO, quando o cardapio o manda. Discreto de
              proposito — etiqueta apagada ao lado do preco, nunca competindo
              com ele. O tamanho vem do papel da escala (shop-tokens.css), nao
              do elemento: desde a E4 nao existe piso por tag.
            */}
            {typeof item.prepMinutes === "number" && item.prepMinutes > 0 ? (
              <span className="shop-card__prep">
                {/* O relojinho do mockup (.time): desenho ao lado do numero,
                    nunca no lugar dele. */}
                <Icon name="clock" />
                {t.menu.prepChip(item.prepMinutes)}
              </span>
            ) : null}
            {soldOut ? (
              <em className="shop-card__state" id={`${titleId}-state`}>
                {t.menu.soldOut}
              </em>
            ) : null}
          </span>
        </span>

        {/*
          O ENVELOPE DA THUMB (Onda Paridade): e nele que o chip "N no pedido"
          ancora — no canto superior-esquerdo DA FOTO, -8px alem da borda,
          exatamente o .qty-chip da Tela 01. O chip mudou de casa (era irmao
          do card) porque ancorar no canto da thumb por coordenadas do CARD
          quebrava com qualquer descricao mais longa. Ele e um span inerte
          (pointer-events: none) e pode viver dentro do botao do card.
        */}
        <span className="shop-card__media">
          <ProductImage key={item.imageUrl ?? "no-image"} item={item} />
          {productVideoSource(item.videoUrl) ? (
            <span className="shop-card__video">
              <Icon name="play" /> Vídeo
            </span>
          ) : null}
          {!blocked && quickAdd && quantityInOrder > 0 ? (
            <span className="shop-card__inorder" aria-live="polite">
              {t.item.inOrder(quantityInOrder)}
            </span>
          ) : null}
        </span>
      </button>

      {explained && disabled && !soldOut ? (
        <p
          className="shop-card__blocked"
          id={`${titleId}-closed`}
          role="status"
        >
          <strong>{t.menu.closedItem}</strong> {t.menu.closedItemHint}
        </p>
      ) : null}

      {onToggleSaved ? (
        <button
          type="button"
          className="shop-card__save"
          aria-pressed={saved}
          aria-label={`${saved ? "Remover" : "Salvar"} ${item.name} ${saved ? "dos" : "nos"} favoritos`}
          onClick={() => onToggleSaved(item.id)}
        >
          <Icon name="heart" />
        </button>
      ) : null}

      {!blocked && quickAdd ? (
        <div className="shop-card__action">
          <button
            type="button"
            className="shop-card__add"
            onClick={(event) => {
              /*
               * O RETÂNGULO DE ORIGEM é capturado ANTES do estado mudar: a
               * foto do card quando ela existe (o clone que voa é a comida),
               * senão o próprio "+" (vira um ponto de 12px). Busca DENTRO do
               * card, pela ref — nunca um seletor global, que acharia a foto
               * de outro produto.
               */
              const source =
                cardRef.current?.querySelector(".shop-card__thumb") ??
                event.currentTarget;
              const from = source.getBoundingClientRect();
              if (onQuickAdd(item)) {
                flyToCart({ from, imageUrl: item.imageUrl ?? null });
              }
            }}
            aria-label={t.item.addNamed(item.name)}
          >
            <PlusGlyph />
          </button>
        </div>
      ) : null}
    </article>
  );
});

/**
 * A imagem — ou o que a substitui com dignidade.
 *
 * Produto sem foto é a regra em restaurante pequeno, não a exceção. Um quadrado
 * cinza vazio faz o cardápio inteiro parecer quebrado; uma foto de banco de
 * imagens seria mentira sobre o prato. A saída é identidade: as iniciais do
 * produto num campo de cor derivado do próprio nome — estável (o mesmo item tem
 * sempre a mesma cor) e distinto do vizinho.
 */
function ProductImage({ item }: { item: MenuItem }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  if (!item.imageUrl || failed) {
    return (
      <span
        className="shop-card__thumb is-fallback"
        style={{ ["--h" as string]: String(hueOf(item.name)) }}
        aria-hidden="true"
      >
        {/* A LETRA-FANTASMA do canto (mockup .ph.initials .ghost): a inicial
            gigante e translucida por tras do disco — so grafismo. */}
        <i className="shop-card__ghost">{initialsOf(item.name).charAt(0)}</i>
        {/* O DISCO da marca com as iniciais (mockup .ph.initials/.disc): o
            campo de cor derivado do nome vira o FUNDO — limitado a gama
            quente no CSS — e a identidade fala pelo disco terracota. */}
        <b className="shop-card__disc">{initialsOf(item.name)}</b>
      </span>
    );
  }

  return (
    <span className="shop-card__thumb" aria-hidden="true">
      <img
        src={item.imageUrl}
        alt=""
        loading="lazy"
        decoding="async"
        width={320}
        height={240}
        sizes="(max-width: 48rem) 7.5rem, 10rem"
        referrerPolicy="no-referrer"
        className={loaded ? "is-loaded" : ""}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
    </span>
  );
}

/**
 * O PREÇO COM O "R$" MENOR (mockup .price/.cur).
 *
 * Divide a string que `money` já devolve — a formatação continua sendo UMA,
 * a do `Intl` — no primeiro espaço (o NBSP que o pt-BR põe depois do
 * símbolo). Moeda sem símbolo separável passa reto, inteira.
 */
function PriceValue({ value }: { value: string }) {
  const gap = value.search(/[\u00a0 ]/);
  if (gap <= 0) return <>{value}</>;
  return (
    <>
      <span className="shop-price__cur">{value.slice(0, gap)}</span>
      {value.slice(gap + 1)}
    </>
  );
}

function PlusGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 6v12M6 12h12" />
    </svg>
  );
}
