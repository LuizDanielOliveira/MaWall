/**
 * A FOLHA DO PRODUTO (pagina raiz), de cima para baixo como no `p8`:
 * descricao; "A venda / Fora de venda" com a chave e onde vende; o preco com
 * "Mudar preco" (so produto SEM sabores); a faixa "Preco salvo" com o
 * Desfazer; os fatos de venda (com `report.view`); os sabores (produto COM
 * sabores); e os complementos, so listados.
 *
 * A foto (quando ha) e o titulo moram na `Sheet` (`hero`, `title`, `lead`).
 *
 * Virou a chave e o servidor disse para onde foi (onda F6): as frases longas
 * de cada canal moram no lugar do "Vende na loja online..." por uns segundos.
 */
import { useTranslation } from "react-i18next";
import type { ModifierGroup, Product } from "../../../lib/api";
import { extraGroups, type OwnerFlavor } from "../../../lib/owner-menu-model";
import { pluralSuffix, splitMoney } from "../../../lib/owner-today-model";
import { channelText } from "../../tabs/menu/channel-text";
import { failureOf, notesOf, pendingTarget, productWriteId, useMenuWrites } from "../../tabs/menu/menu-writes";
import { useToggleProduct } from "../../tabs/menu/use-menu-data";
import { Odometer } from "../../ui/Odometer";
import { ErrorRetry, Skeleton } from "../../ui/States";
import { Switch } from "../../ui/Switch";
import { useOwner } from "../../use-owner";
import { FlavorList } from "./FlavorList";
import { SaleFacts } from "./SaleFacts";
import { SavedBanner, type SavedPrice } from "./SavedBanner";

/** O preco com os digitos rolando (muda ao salvar e ao desfazer). */
function PriceValue({ cents }: { cents: number }) {
  const { region } = useOwner();
  const parts = splitMoney(cents, region);
  return (
    <span className="ow-pprice__value">
      <span className="ow-pprice__cur" aria-hidden="true">
        {parts.currency}
      </span>
      <Odometer value={`${parts.integer}${parts.fraction}`} silent />
      <span className="ow-sr">{parts.text}</span>
    </span>
  );
}

export function ProductPage({
  product,
  flavor,
  groups,
  groupsFailed,
  groupsRetrying,
  onRetryGroups,
  saved,
  onUndo,
  flavorQuery,
  onFlavorQuery,
  onPrice,
}: {
  product: Product;
  /** `undefined` = os grupos ainda nao chegaram. */
  flavor: OwnerFlavor | null | undefined;
  groups: Map<string, ModifierGroup> | null;
  groupsFailed: boolean;
  groupsRetrying: boolean;
  onRetryGroups: () => void;
  saved: SavedPrice | null;
  onUndo: () => void;
  flavorQuery: string;
  onFlavorQuery: (query: string) => void;
  onPrice: (modifierId: string | null) => void;
}) {
  const { t } = useTranslation();
  const { access, count } = useOwner();
  useMenuWrites();
  const toggle = useToggleProduct();
  const canManage = access.can.menuManage;
  const writeId = productWriteId(product.id);
  const available = pendingTarget(writeId) ?? product.isAvailable !== false;
  const failure = failureOf(writeId);
  const notes = failure ? null : notesOf(writeId);
  const flavorId = flavor ? flavor.group.id : null;
  const extras = extraGroups(product, groups, flavorId);
  const productBanner = saved && saved.productId === product.id && saved.modifierId === null ? saved : null;
  const flavorBanner = saved && saved.productId === product.id && saved.modifierId !== null ? saved : null;

  return (
    <div className="ow-product">
      {product.description ? <p className="ow-pdesc">{product.description}</p> : null}

      <div className="ow-card ow-pcard">
        <div className={available ? "ow-prow" : "ow-prow ow-prow--off"}>
          <div className="ow-prow__text">
            <h3>{available ? t("owner.menu.product.sale.on") : t("owner.menu.product.sale.off")}</h3>
            {failure ? (
              <p className="ow-prow__fail" data-ow-message="" role="status">
                {t(`owner.menu.failure.${failure}`)}
              </p>
            ) : notes ? (
              notes.map((note) => (
                <p
                  key={`${note.group}-${note.provider}-${note.name ?? ""}`}
                  className={`ow-prow__note ow-note--${note.tone}`}
                  data-ow-message=""
                  role="status"
                >
                  {channelText(t, note, "long")}
                </p>
              ))
            ) : (
              <p>{available ? t("owner.menu.product.sale.onText") : t("owner.menu.product.sale.offText")}</p>
            )}
          </div>
          {canManage ? (
            <Switch
              checked={available}
              busy={pendingTarget(writeId) !== undefined}
              label={t("owner.menu.row.sell", { name: product.name })}
              onChange={(next) => void toggle(product.id, next)}
            />
          ) : null}
        </div>
        {flavor === null ? (
          <div className="ow-prow">
            <div className="ow-prow__text">
              <p>{t("owner.menu.product.price.label")}</p>
              <PriceValue cents={product.priceCents} />
            </div>
            {canManage ? (
              <button
                type="button"
                className="ow-btn-soft"
                aria-label={t("owner.menu.product.price.changeAria", { name: product.name })}
                onClick={() => onPrice(null)}
              >
                {t("owner.menu.product.price.change")}
              </button>
            ) : null}
          </div>
        ) : flavor === undefined && groupsFailed ? (
          <div className="ow-prow">
            <ErrorRetry inline busy={groupsRetrying} onRetry={onRetryGroups} message={t("owner.menu.product.price.groupsError")} />
          </div>
        ) : flavor === undefined ? (
          <div className="ow-prow" aria-hidden="true">
            <div className="ow-prow__text">
              <Skeleton width="3rem" height="0.875rem" />
              <Skeleton width="6rem" height="1.375rem" />
            </div>
          </div>
        ) : null}
      </div>

      {productBanner ? <SavedBanner key={`${productBanner.newCents}`} saved={productBanner} onUndo={onUndo} /> : null}

      {access.can.sales ? <SaleFacts productId={product.id} /> : null}

      {flavor ? (
        <>
          {flavorBanner ? <SavedBanner key={`${flavorBanner.modifierId}-${flavorBanner.newCents}`} saved={flavorBanner} onUndo={onUndo} /> : null}
          <FlavorList
            group={flavor.group}
            half={flavor.half}
            query={flavorQuery}
            onQuery={onFlavorQuery}
            flashId={flavorBanner && flavorBanner.phase !== "changed" ? flavorBanner.modifierId : null}
            onPrice={onPrice}
          />
        </>
      ) : null}

      {extras.length > 0 ? (
        <section className="ow-psec">
          <h3 className="ow-psec__title">{t("owner.menu.product.extras.title")}</h3>
          <dl className="ow-card ow-pfacts">
            {extras.map((group) => (
              <div key={group.id} className="ow-pfacts__row">
                <dt>{group.name}</dt>
                <dd>
                  {group.options === null
                    ? null
                    : t(`owner.menu.product.extras.options${pluralSuffix(group.options)}`, { n: count(group.options) })}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      <p className="ow-pfine" data-ow-message="">
        {t("owner.menu.product.channels")}
      </p>
    </div>
  );
}
