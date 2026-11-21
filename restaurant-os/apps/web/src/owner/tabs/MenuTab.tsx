/**
 * ABA CARDAPIO do app do dono (onda F3), como no prototipo aprovado (`p8`):
 * busca, o seletor Todos / A venda / Pausados com contagem, e por marca uma
 * FAIXA com capa e logo seguida das categorias na ordem do cardapio. Cada
 * produto numa linha de altura fixa com foto, nome inteiro, preco e a chave.
 *
 * - Lente: com uma marca, so ela; em "Todas", copias separadas aparecem cada
 *   uma sob a sua marca (`buildMenu`, regra pura e testada).
 * - Chave OTIMISTA (`menu-writes.ts`): muda no toque, fica ocupada enquanto
 *   grava, volta e explica na propria linha se o servidor recusar. No filtro
 *   em que o item deixa de pertencer, a linha sai com animacao depois que o
 *   servidor confirmou; os contadores acompanham na hora.
 * - Lista longa: as linhas sao memorizadas e a animacao de entrada roda so na
 *   primeira pintura (digitar na busca nao refaz a cascata).
 * - Tocar na linha abre a folha GLOBAL do produto (`?produto=`).
 * - "A partir de" (onda F6): o OFICIAL do servidor quando ele manda
 *   (`priceFromCents`), a reserva do cliente quando nao (`menuPrice`).
 * - Depois de virar a chave, a linha diz por uns segundos o que foi para o
 *   canal (a frase curta da linha mais importante de `channelNotes`).
 */
import "../menu.css";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  buildMenu,
  inMenuFilter,
  type OwnerFlavorHit,
  type OwnerMenuBand,
  type OwnerMenuFilter,
  type OwnerMenuPrice,
} from "../../lib/owner-menu-model";
import { pluralSuffix } from "../../lib/owner-today-model";
import { Segmented } from "../ui/Segmented";
import { Empty, ErrorRetry, Skeleton } from "../ui/States";
import { useOwner } from "../use-owner";
import { MenuRow } from "./menu/MenuRow";
import { BrandBand, FlavorHits, SearchBox } from "./menu/MenuParts";
import {
  failureOf,
  handFlavorQuery,
  isLeaving,
  keptProductIds,
  notesOf,
  pendingTarget,
  productWriteId,
  useMenuWrites,
} from "./menu/menu-writes";
import { useMenuData, useToggleProduct } from "./menu/use-menu-data";
import { channelText } from "./menu/channel-text";

/** A cascata de entrada so na primeira pintura da lista. */
const INTRO_MS = 1100;

export function MenuTab() {
  const { t } = useTranslation();
  const { access, lens, money, count, openProduct } = useOwner();
  const { products, groups } = useMenuData();
  const writes = useMenuWrites();
  const toggle = useToggleProduct();
  const canManage = access.can.menuManage;

  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [filter, setFilter] = useState<OwnerMenuFilter>("all");
  const filterRef = useRef(filter);
  useEffect(() => {
    filterRef.current = filter;
  }, [filter]);

  const loaded = products.data !== undefined;
  const [intro, setIntro] = useState(true);
  useEffect(() => {
    if (!loaded) return;
    const timer = window.setTimeout(() => setIntro(false), INTRO_MS);
    return () => window.clearTimeout(timer);
  }, [loaded]);

  const menu = useMemo(
    () =>
      buildMenu({
        products: products.data,
        groups: groups.data,
        brands: lens.brands,
        lensBrandId: lens.brandId,
        query: deferredQuery,
        filter,
        availableOf: (product) => pendingTarget(productWriteId(product.id)) ?? product.isAvailable !== false,
        keep: keptProductIds(),
      }),
    // `writes` muda a cada troca de chave: e ele que refaz a conta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [products.data, groups.data, lens.brands, lens.brandId, deferredQuery, filter, writes],
  );

  const onOpen = useCallback((id: string) => openProduct(id), [openProduct]);
  const onToggle = useCallback(
    (id: string, next: boolean) => {
      void toggle(id, next, () => !inMenuFilter(next, filterRef.current));
    },
    [toggle],
  );
  const onHit = useCallback(
    (hit: OwnerFlavorHit) => {
      handFlavorQuery(hit.product.id, deferredQuery);
      openProduct(hit.product.id);
    },
    [deferredQuery, openProduct],
  );

  const priceText = (price: OwnerMenuPrice) => {
    if (price.kind === "simple") return money(price.cents);
    if (price.kind === "from") return t("owner.menu.row.from", { price: money(price.cents) });
    if (price.kind === "allPaused") return t("owner.menu.row.allPaused");
    return "";
  };
  const bandName = (band: OwnerMenuBand) => {
    if (band.kind === "main") return t("owner.menu.band.main");
    if (band.kind === "all") return t("owner.menu.band.all");
    if (band.kind === "orphan") return t("owner.menu.band.orphan");
    return band.name ?? lens.label;
  };
  const bandLine = (band: OwnerMenuBand) =>
    `${t(`owner.menu.band.items${pluralSuffix(band.total)}`, { n: count(band.total) })} · ${
      band.paused > 0
        ? t(`owner.menu.band.paused${pluralSuffix(band.paused)}`, { n: count(band.paused) })
        : t("owner.menu.band.allOnSale")
    }`;

  const counts = menu.counts;
  const segments = [
    { value: "all" as const, label: t("owner.menu.filter.all"), count: loaded ? counts.all : undefined },
    { value: "onSale" as const, label: t("owner.menu.filter.onSale"), count: loaded ? counts.onSale : undefined },
    {
      value: "paused" as const,
      label: t(`owner.menu.filter.paused${pluralSuffix(loaded ? counts.paused : 2)}`),
      count: loaded ? counts.paused : undefined,
    },
  ];

  let body;
  if (products.isError && !loaded) {
    body = (
      <ErrorRetry
        className="ow-card"
        height="22rem"
        busy={products.isFetching}
        onRetry={() => void products.refetch()}
      />
    );
  } else if (!loaded) {
    body = <MenuSkeleton />;
  } else if (menu.bands.length === 0 && menu.flavorHits.length === 0) {
    const empty = deferredQuery.trim()
      ? t("owner.menu.empty.search")
      : filter === "paused"
        ? t("owner.menu.empty.paused")
        : filter === "onSale"
          ? t("owner.menu.empty.onSale")
          : t("owner.menu.empty.menu");
    body = (
      <Empty className="ow-card" icon="dish" height="10rem">
        {empty}
      </Empty>
    );
  } else {
    let rowIndex = 0;
    body = (
      <div className={intro ? "ow-menu ow-menu--intro" : "ow-menu"}>
        {menu.flavorHits.length > 0 ? (
          <FlavorHits hits={menu.flavorHits} onOpen={onHit} title={t("owner.menu.flavorHits.title")} />
        ) : null}
        {menu.bands.map((band, bandIndex) => (
          <section
            key={band.key}
            className="ow-mgroup"
            style={{ "--ow-i": bandIndex } as CSSProperties}
            aria-label={bandName(band)}
          >
            <BrandBand
              band={band}
              name={bandName(band)}
              line={bandLine(band)}
              accentColor={lens.brands.find((brand) => brand.id === band.brandId)?.accentColor ?? null}
            />
            {band.categories.map((category) => (
              <div key={category.key} className="ow-mcat">
                <h3 className="ow-mcat__title">{category.name ?? t("owner.menu.noCategory")}</h3>
                <div className="ow-card ow-mlist" data-ow-equal="menu-rows">
                  {category.items.map((item) => {
                    const writeId = productWriteId(item.product.id);
                    const note = notesOf(writeId)?.[0] ?? null;
                    return (
                      <MenuRow
                        key={item.key}
                        id={item.product.id}
                        name={item.product.name}
                        imageUrl={item.product.imageUrl || null}
                        available={item.available}
                        priceKind={item.price.kind}
                        priceText={priceText(item.price)}
                        busy={pendingTarget(writeId) !== undefined}
                        failure={failureOf(writeId)}
                        note={note ? channelText(t, note, "short") : null}
                        noteTone={note ? note.tone : null}
                        leaving={isLeaving(writeId)}
                        canManage={canManage}
                        index={rowIndex++}
                        onOpen={onOpen}
                        onToggle={onToggle}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="ow-menu-tab">
      <SearchBox
        className="ow-in"
        value={query}
        onChange={setQuery}
        label={t("owner.menu.search.label")}
        placeholder={t("owner.menu.search.placeholder")}
        clearLabel={t("owner.menu.search.clear")}
      />
      <Segmented
        className="ow-in"
        label={t("owner.menu.filter.aria")}
        value={filter}
        options={segments}
        onChange={setFilter}
      />
      {!canManage && loaded ? (
        <p className="ow-menu-note ow-in" data-ow-message="">
          {t("owner.menu.readOnly")}
        </p>
      ) : null}
      {body}
    </div>
  );
}

/** Carregando: a faixa e as linhas com as MESMAS alturas do dado (sem pulo). */
function MenuSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="ow-menu" role="status" aria-label={t("owner.state.loading")}>
      <section className="ow-mgroup" aria-hidden="true">
        <div className="ow-mband ow-mband--loading">
          <Skeleton width="3rem" height="3rem" />
          <span className="ow-mband__text">
            <Skeleton width="10rem" height="1.125rem" />
            <Skeleton width="7rem" height="0.875rem" />
          </span>
        </div>
        <div className="ow-mcat">
          <span className="ow-mcat__title">
            <Skeleton width="5rem" height="0.875rem" />
          </span>
          <div className="ow-card ow-mlist" data-ow-equal="menu-loading">
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className="ow-mrow ow-mrow--loading">
                <span className="ow-mrow__open">
                  <Skeleton width="5.5rem" height="5.5rem" />
                  <span className="ow-mrow__text">
                    <span className="ow-mrow__name">
                      <Skeleton width="80%" height="0.875rem" />
                      <Skeleton width="55%" height="0.875rem" />
                    </span>
                    <span className="ow-mrow__sub">
                      <Skeleton width="5rem" height="0.875rem" />
                    </span>
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
