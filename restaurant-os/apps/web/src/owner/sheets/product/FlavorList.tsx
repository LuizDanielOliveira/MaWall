/**
 * OS SABORES de um produto (o preco mora neles): titulo com a contagem
 * ("Sabores tradicionais (grande) · 75 (2 pausados)"), busca quando passa de
 * 12, e cada sabor com miniatura, nome inteiro, preco e chave.
 *
 * - Tocar no sabor abre "Novo preco" daquele sabor (so com `product.manage`).
 * - A chave pausa o sabor (`PATCH .../modifiers/:id {isActive}`), otimista e
 *   explicada na propria linha se o servidor recusar.
 * - O grupo pode estar em mais de um item: a linha de baixo diz que preco e
 *   pausa valem para todos.
 * - Deu certo e o servidor disse para onde foi (onda F6): a frase curta do
 *   canal mora embaixo do nome por uns segundos.
 */
import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { Modifier, ModifierGroup } from "../../../lib/api";
import { flavorCounts, foldText, groupProductCount } from "../../../lib/owner-menu-model";
import { pluralSuffix } from "../../../lib/owner-today-model";
import type { OwnerWriteFailure } from "../../../lib/owner-price-model";
import { SearchBox } from "../../tabs/menu/MenuParts";
import { channelText } from "../../tabs/menu/channel-text";
import { failureOf, flavorWriteId, notesOf, pendingTarget, useMenuWrites } from "../../tabs/menu/menu-writes";
import { useToggleFlavor } from "../../tabs/menu/use-menu-data";
import { Empty } from "../../ui/States";
import { ProductThumb } from "../../ui/Marks";
import { Switch } from "../../ui/Switch";
import { useOwner } from "../../use-owner";

/** Acima disto aparece a busca de sabor. */
const SEARCH_FROM = 12;

const FlavorRow = memo(function FlavorRow({
  option,
  available,
  priceText,
  busy,
  failure,
  note,
  noteTone,
  flash,
  canManage,
  onPrice,
  onToggle,
}: {
  option: Modifier;
  available: boolean;
  priceText: string;
  busy: boolean;
  failure: OwnerWriteFailure | null;
  note: string | null;
  noteTone: "ok" | "info" | "warn" | null;
  flash: boolean;
  canManage: boolean;
  onPrice: (modifierId: string) => void;
  onToggle: (modifierId: string, next: boolean) => void;
}) {
  const { t } = useTranslation();
  const body = (
    <>
      <ProductThumb src={option.imageUrl || null} size={44} label={t("owner.menu.row.noPhoto")} />
      <span className="ow-flavor__text">
        <span className="ow-flavor__name">{option.name}</span>
        {failure ? (
          <span className="ow-flavor__sub ow-flavor__sub--fail" data-ow-message="" role="status">
            {t(`owner.menu.failure.${failure}`)}
          </span>
        ) : note ? (
          <span className={`ow-flavor__sub ow-note--${noteTone ?? "ok"}`} data-ow-message="" role="status">
            {note}
          </span>
        ) : !available ? (
          <span className="ow-flavor__sub ow-flavor__sub--off">{t("owner.menu.row.paused")}</span>
        ) : null}
      </span>
      <b className="ow-flavor__price">{priceText}</b>
    </>
  );
  return (
    <div className={available ? "ow-flavor" : "ow-flavor ow-flavor--off"} data-ow-flavor={option.id}>
      {canManage ? (
        <button
          type="button"
          className={flash ? "ow-flavor__open ow-flash" : "ow-flavor__open"}
          aria-label={t("owner.menu.product.flavors.priceAria", { name: option.name, price: priceText })}
          onClick={() => onPrice(option.id)}
        >
          {body}
        </button>
      ) : (
        <div className="ow-flavor__open">{body}</div>
      )}
      {canManage ? (
        <Switch
          checked={available}
          busy={busy}
          label={t("owner.menu.product.flavors.sell", { name: option.name })}
          onChange={(next) => onToggle(option.id, next)}
        />
      ) : null}
    </div>
  );
});

export function FlavorList({
  group,
  half,
  query,
  onQuery,
  flashId,
  onPrice,
}: {
  group: ModifierGroup;
  half: boolean;
  query: string;
  onQuery: (query: string) => void;
  /** O sabor cujo preco acabou de mudar (pisca uma vez). */
  flashId: string | null;
  onPrice: (modifierId: string) => void;
}) {
  const { t } = useTranslation();
  const { access, count, money } = useOwner();
  // Assina as chaves em voo: a linha e a contagem do titulo mudam no toque.
  useMenuWrites();
  const toggle = useToggleFlavor();
  const canManage = access.can.menuManage;
  const options = useMemo(() => group.modifiers ?? [], [group.modifiers]);
  const shown = useMemo(() => {
    const wanted = foldText(query);
    return wanted ? options.filter((option) => foldText(option.name).includes(wanted)) : options;
  }, [options, query]);

  // A contagem do titulo acompanha a chave otimista.
  const availableOf = (option: Modifier) => pendingTarget(flavorWriteId(option.id)) ?? option.isActive !== false;
  const counted = flavorCounts({
    ...group,
    modifiers: options.map((option) => ({ ...option, isActive: availableOf(option) })),
  });

  const sharedBy = groupProductCount(group);
  const onToggle = useMemo(
    () => (modifierId: string, next: boolean) => void toggle(group.id, modifierId, next),
    [group.id, toggle],
  );

  return (
    <section className="ow-psec" aria-labelledby={`ow-flavors-${group.id}`}>
      <h3 className="ow-psec__title" id={`ow-flavors-${group.id}`}>
        {`${group.name} · ${count(counted.total)}`}
        {counted.paused > 0
          ? ` (${t(`owner.menu.product.flavors.paused${pluralSuffix(counted.paused)}`, { n: count(counted.paused) })})`
          : ""}
      </h3>
      {options.length > SEARCH_FROM ? (
        <SearchBox
          value={query}
          onChange={onQuery}
          label={t("owner.menu.product.flavors.search")}
          placeholder={t("owner.menu.product.flavors.search")}
          clearLabel={t("owner.menu.search.clear")}
        />
      ) : null}
      {shown.length === 0 ? (
        <Empty className="ow-card" icon="dish" height="6rem">
          {t("owner.menu.product.flavors.empty")}
        </Empty>
      ) : (
        <div className="ow-card ow-flavors">
          {shown.map((option) => {
            const id = flavorWriteId(option.id);
            const note = notesOf(id)?.[0] ?? null;
            return (
              <FlavorRow
                key={option.id}
                option={option}
                available={availableOf(option)}
                priceText={money(option.priceCents)}
                busy={pendingTarget(id) !== undefined}
                failure={failureOf(id)}
                note={note ? channelText(t, note, "short") : null}
                noteTone={note ? note.tone : null}
                flash={flashId === option.id}
                canManage={canManage}
                onPrice={onPrice}
                onToggle={onToggle}
              />
            );
          })}
        </div>
      )}
      <p className="ow-pfine">
        {[
          canManage ? t("owner.menu.product.flavors.hint") : null,
          half ? t("owner.menu.product.flavors.half") : null,
          sharedBy > 1 ? t("owner.menu.product.flavors.shared", { n: count(sharedBy) }) : null,
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
    </section>
  );
}
