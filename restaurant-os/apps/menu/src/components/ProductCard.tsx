import { memo, useId, useRef, useState } from "react";
import type { MenuItem } from "../api";
import { Icon } from "./Icon";
import { flyToCart } from "../state/fly-to-cart";
import { productNameParts } from "../state/product-name";
import { money } from "../format";
import {
  hueOf,
  initialsOf,
  offerOf,
  priceFloorOf,
  shownDescription,
  supportsQuickAdd,
  type MenuItemOffer,
} from "../state/menu-view";
import { t } from "../strings";
import { ta } from "../strings-app";
import { tv } from "../strings-home";
import {
  productCoverImage,
  productImageUrls,
  productVideoSource,
} from "../state/product-media";

/**
 * O CARD DE PRODUTO.
 *
 * Adapta a apresentação entre listas e coleções com fotografia em destaque.
 *
 * O alvo principal abre o configurador. Adicionar e salvar são botões irmãos,
 * com nomes e foco próprios, sem controles interativos aninhados.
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
 * As props usam valores primitivos, o item estável e callbacks de ação.
 * `onOpen`, `onQuickAdd` e `onToggleSaved` precisam ser estáveis entre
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
  showNew = true,
}: {
  item: MenuItem;
  currency: string;
  locale: string;
  /** Soma das linhas deste produto, inclusive configurações diferentes. */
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
  /**
   * O selo NOVO vale nesta tela? Falso quando metade ou mais do cardapio
   * visivel e nova (`newBadgeAllowed`): selo em tudo nao aponta nada.
   */
  showNew?: boolean;
}) {
  const cardRef = useRef<HTMLElement | null>(null);
  const instanceId = useId();
  const titleId = `p-${item.id}-${instanceId}`;
  const soldOut = !item.available;
  const blocked = soldOut || disabled;
  const quickAdd = supportsQuickAdd(item) && !disabled;
  const floor = priceFloorOf(item);
  const name = productNameParts(item.name);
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
  /*
   * O PRECO DE ANTES E O "MAIS PEDIDO" (Loja publica 2.0, 17/11/2026).
   * `compareAtCents` (ou a reserva "De R$ X" da descricao) vira o preco
   * riscado + "Economize"; a frase sai da descricao exibida. "Mais pedido" e
   * venda real da semana (`popular`, do servidor) ou a colecao de mais pedidos.
   */
  const offer = offerOf(item, floor.cents);
  const description = shownDescription(item.description);
  const fresh = item.isNew === true && showNew;
  const hot = (item as MenuItemOffer).popular === true || (featured && !item.tags?.length);
  const labels = [...(offer && offer.percent > 0 ? [tv.off(offer.percent)] : []), ...(item.tags ?? []), ...(fresh ? [ta.home.new] : hot ? [ta.home.popular] : [])];
  const tags = labels.length ? <span className="shop-card__tags">{[...new Set(labels)].map((tag) => <span key={tag} className={tag === ta.home.popular ? "is-hot" : undefined}>{tag === ta.home.popular ? <Icon name="spark" /> : null}{tag}</span>)}</span> : null;

  return (
    <article
      data-product-id={item.id}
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
          {/* A etiqueta vive nos DOIS lugares no cartao de destaque: sobretitulo
              no corpo (lista, L:173) e chip na foto (trilho e grade, L:158/L:194).
              O CSS mostra a que vale para a forma do cartao (shop-app.css, m26/m27). */}
          {tags}
          {/* O detalhe do cadastro ("1 ou 2 sabores", depois do " - ") desce
              para uma linha propria e menor: a frase longa nao se parte mais
              no meio do cartao (state/product-name.ts). */}
          <span className="shop-card__name" id={titleId}>
            {name.main}
            {name.detail ? (
              <> <span className="shop-card__name-detail">{name.detail}</span></>
            ) : null}
          </span>
          {description ? (
            <span className="shop-card__desc">{description}</span>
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
            {/* "R$" e o valor numa peca so: o cartao estreito do trilho
                deixava "R$" no fim de uma linha e "47,00" na seguinte. */}
            <span className="shop-card__amount">
              <PriceValue value={money(floor.cents, { currency, locale })} />
            </span>
            {offer ? (
              <>
                <s className="shop-card__was"><span className="shop-sr">{tv.was} </span>{money(offer.wasCents, { currency, locale })}</s>
                <span className="shop-card__economy">{tv.save(money(offer.saveCents, { currency, locale }))}</span>
              </>
            ) : null}
            {/*
              SEM O SELO DE TEMPO NO CARTAO (09/11/2026, pedido do dono). O
              "~65 min" ocupava uma linha a mais em todo cartao e repetia, pior,
              uma promessa que o topo da loja ja faz ("20-40 min"). O tempo do
              prato continua na pagina do produto quando cabe na promessa da
              loja (ProductScreen).
            */}
            {soldOut ? (
              <em className="shop-card__state" id={`${titleId}-state`}>
                {t.menu.soldOut}
              </em>
            ) : null}
          </span>
        </span>

        {/* A quantidade acompanha a foto e soma todas as configurações do
            produto. Fechar a loja não apaga os itens que já estão na sacola. */}
        <span className="shop-card__media">
          <ProductImage
            key={JSON.stringify(productImageUrls(item))}
            item={item}
          />
          {featured ? tags : null}
          {productVideoSource(item.videoUrl) ? (
            <span className="shop-card__video">
              <Icon name="play" /> Vídeo
            </span>
          ) : null}
          {quantityInOrder > 0 ? (
            <span key={quantityInOrder} className="shop-card__inorder" aria-live="polite">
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

      {!blocked ? (
        <div className="shop-card__action">
          <button
            type="button"
            className="shop-card__add"
            onClick={(event) => {
              if (!quickAdd) { onOpen(item); return; }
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
                flyToCart({ from, imageUrl: productCoverImage(item) });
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
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const imageUrl = productImageUrls(item)[index];

  if (!imageUrl) {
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
        key={imageUrl}
        src={imageUrl}
        alt=""
        loading="lazy"
        decoding="async"
        width={320}
        height={240}
        sizes="(max-width: 48rem) 7.5rem, 10rem"
        referrerPolicy="no-referrer"
        className={loaded ? "is-loaded" : ""}
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(false);
          setIndex((current) => current + 1);
        }}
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
