import { Info, Percent, Plus, Search } from "lucide-react";
import { Suspense, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup, Product } from "../../../../lib/api";
import { createModifier } from "../../api/cardapio-client";
import type { BulkOutcome } from "../../hooks/use-bulk-actions";
import type { CardapioActions } from "../../hooks/use-cardapio-actions";
import type { CardapioData } from "../../hooks/use-cardapio-data";
import type { CatalogActions } from "../../hooks/use-catalog-actions";
import { formatMoney, parseMoney } from "../../model/dinheiro";
import { normalizeText } from "../../model/filtros";
import { storesOfCategory } from "../../model/lojas";
import { halvesCheck } from "../../model/grupos";
import type { CatalogItem } from "../../model/historico";
import {
  cellPrice,
  flavorFamilies,
  halvesColumn,
  halvesTotal,
  pausedCount,
  type FlavorFamily,
  type FlavorRow,
} from "../../model/sabores";
import { priceGroupOf } from "../../model/venda";
import { MoneyField } from "../../ui/MoneyField";
import { RollingMoney } from "../../ui/RollingMoney";
import { Seg } from "../../ui/Seg";
import { Switch } from "../../ui/Switch";
import { TextCommit } from "../../ui/TextCommit";
import { ProductPhoto } from "../produtos/ProductRow";
import { ReajusteDialogLazy } from "../produtos/reajuste-entry";
import "../cardapio-tabela.css";
import "./cardapio-pizza.css";

/*
 * PIZZA MEIO A MEIO (pedaco proprio): a conta dos dois sabores, quais pizzas
 * aceitam dois sabores (com a guarda do meio a meio) e a tabela Sabor x
 * Tamanho: cada sabor numa linha, com o preco de cada tamanho; pausar o
 * sabor pausa em todos os tamanhos; reajuste por coluna no dialogo de
 * sempre. Regra de familia e casamento por nome em `model/sabores.ts`.
 * Comentario sem acento (catraca de i18n).
 */

export type PizzaPlaceProps = {
  token: string | null;
  data: CardapioData;
  actions: CardapioActions | null;
  catalog: CatalogActions | null;
  onOpenProduct?: (product: Product) => void;
  onGoComplementos: (groupId?: string) => void;
  /** Vindo da busca universal: a linha de sabores e a busca ja preenchidas. */
  initialFamilyKey?: string | null;
  initialQuery?: string;
};

type Reajuste = { columnIndex: number; label: string };

export default function PizzaPlace({
  token,
  data,
  actions,
  catalog,
  onOpenProduct,
  onGoComplementos,
  initialFamilyKey = null,
  initialQuery = "",
}: PizzaPlaceProps) {
  const { t } = useTranslation();
  const { products, groupsById } = data;
  const families = useMemo(() => flavorFamilies(products, groupsById), [products, groupsById]);
  // Duas lojas com a mesma categoria ("Pizzas Doces"): o nome da loja desempata.
  const familyLabels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of families) counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
    return new Map(
      families.map((item) => {
        if ((counts.get(item.label) ?? 0) < 2) return [item.key, item.label];
        const category = item.columns[0]?.products[0]?.category;
        const stores = category ? storesOfCategory(category, data.lens.brands) : [];
        const names = stores.map((id) => data.lens.brands.find((brand) => brand.id === id)?.name ?? "").filter(Boolean);
        return [item.key, names.length ? `${item.label} · ${names.join(", ")}` : item.label];
      }),
    );
  }, [families, data.lens.brands]);
  const [familyKey, setFamilyKey] = useState<string | null>(initialFamilyKey);
  const family = families.find((item) => item.key === familyKey) ?? families[0] ?? null;
  const [halves, setHalves] = useState<readonly string[]>([]);
  const [query, setQuery] = useState(initialQuery);
  const [reajuste, setReajuste] = useState<Reajuste | null>(null);
  const [rowError, setRowError] = useState<{ key: string; text: string } | null>(null);
  const manage = Boolean(catalog?.enabled);
  const pizzas = useMemo(
    () =>
      products.filter(
        (product) =>
          priceGroupOf(product, groupsById) !== null ||
          (product.modifierGroups ?? []).some(
            (link) => groupsById.get(link.modifierGroup?.id ?? link.modifierGroupId)?.builderRole === "HALVES",
          ),
      ),
    [products, groupsById],
  );

  if (!family) {
    return (
      <div className="cdp-place cdp-pizza ros-cascade">
        <div className="cdp-head">
          <div>
            <h3>{t("cardapio.pizza.title")}</h3>
            <p>{t("cardapio.pizza.lead")}</p>
          </div>
        </div>
        <div className="cdp-card cdp-empty">
          <p>{t("cardapio.pizza.empty")}</p>
          <button type="button" className="cdp-btn" onClick={() => onGoComplementos()}>
            {t("cardapio.pizza.openComplementos")}
          </button>
        </div>
      </div>
    );
  }

  const rows = family.rows;
  const picked = [0, 1].map((index) => rows.find((row) => row.key === halves[index]) ?? rows[index] ?? rows[0]);
  const calcColumn = halvesColumn(family, picked, groupsById);
  const calcPrices = calcColumn >= 0 ? picked.map((row) => cellPrice(family, calcColumn, row.cells[calcColumn]) ?? 0) : [];
  const total = halvesTotal(calcPrices);
  const paused = pausedCount(family);
  const q = normalizeText(query);
  const visible = q ? rows.filter((row) => normalizeText(`${row.name} ${row.description}`).includes(q)) : rows;
  const editableColumns = family.mode === "size" ? [0] : family.columns.map((_, index) => index);

  const rowItems = (row: FlavorRow, change: (cell: NonNullable<FlavorRow["cells"][number]>) => Record<string, unknown> | null) => {
    const seen = new Set<string>();
    const items: CatalogItem[] = [];
    for (const cell of row.cells) {
      if (!cell || seen.has(cell.option.id)) continue;
      seen.add(cell.option.id);
      const after = change(cell);
      if (!after) continue;
      const before: Record<string, unknown> = {};
      for (const key of Object.keys(after)) before[key] = (cell.option as unknown as Record<string, unknown>)[key] ?? null;
      items.push({ entity: "modifier", id: cell.option.id, groupId: cell.groupId, name: cell.option.name, before, after });
    }
    return items;
  };

  // Algum tamanho da linha ainda gravando: os textos da linha travam ate voltar.
  const rowBusy = (row: FlavorRow) => Boolean(catalog && row.cells.some((cell) => cell && catalog.isPending(cell.option.id)));

  async function runRow(row: FlavorRow, items: CatalogItem[], label: { key: string; params: Record<string, string | number> }) {
    if (!catalog || !items.length) return true;
    setRowError(null);
    const result = await catalog.patchMany(items, label);
    if (result?.failed.length) {
      setRowError({ key: row.key, text: t("cardapio.pizza.rowFailed", { names: result.names, reason: result.reason ?? "" }) });
      return false;
    }
    return Boolean(result);
  }

  const pickHalf = (row: FlavorRow) => {
    const current = picked.map((item) => item.key);
    if (current.includes(row.key)) return;
    setHalves([current[1], row.key]);
  };

  const reajusteItems = reajuste
    ? rows
        .map((row) => row.cells[reajuste.columnIndex])
        .filter((cell): cell is NonNullable<typeof cell> => Boolean(cell))
        .map((cell) => ({ id: cell.option.id, name: cell.option.name, priceCents: cell.option.priceCents, groupId: cell.groupId }))
    : [];

  async function applyReajuste(next: readonly { product: { id: string }; next: number }[]): Promise<BulkOutcome | null> {
    if (!catalog || !reajuste) return null;
    // Sabor com preco <= 0 sai do "da o preco" e some da tabela: nunca grava.
    const zeroed = next.filter((row) => !(row.next > 0));
    if (zeroed.length) {
      const names = zeroed.map((row) => reajusteItems.find((item) => item.id === row.product.id)?.name ?? "");
      return {
        keepIds: zeroed.map((row) => row.product.id),
        lines: [{ key: "cardapio.reajuste.zeroed", params: { count: zeroed.length, names: names.join(", ") }, tone: "bad" }],
      };
    }
    const byId = new Map(reajusteItems.map((item) => [item.id, item]));
    const items: CatalogItem[] = next
      .map((row) => {
        const item = byId.get(row.product.id);
        if (!item || item.priceCents === row.next) return null;
        return {
          entity: "modifier" as const,
          id: item.id,
          groupId: item.groupId,
          name: item.name,
          before: { priceCents: item.priceCents },
          after: { priceCents: row.next },
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
    if (!items.length) return { keepIds: [], lines: [{ key: "cardapio.bulk.nothing", tone: "ok" }] };
    const result = await catalog.patchMany(items, {
      key: "cardapio.history.flavorReajuste",
      params: { column: reajuste.label },
    });
    if (!result) return null;
    const lines: BulkOutcome["lines"] = [];
    if (result.done.length) lines.push({ key: "cardapio.bulk.done.price", params: { count: result.done.length }, tone: "ok" });
    if (result.failed.length)
      lines.push({
        key: "cardapio.bulk.failed",
        params: { count: result.failed.length, names: result.names, reason: result.reason ?? "" },
        tone: "bad",
      });
    return { keepIds: result.failed.map((item) => item.id), lines };
  }

  return (
    <div className="cdp-place cdp-pizza ros-cascade">
      <div className="cdp-head">
        <div>
          <h3>{t("cardapio.pizza.title")}</h3>
          <p>{t("cardapio.pizza.lead")}</p>
        </div>
      </div>

      <section className="cdp-card cdp-rule">
        <div className="cdp-pz" aria-hidden="true">
          {picked[0]?.imageUrl && <img key={`l${picked[0].key}`} className="is-l" src={picked[0].imageUrl} alt="" />}
          {picked[1]?.imageUrl && <img key={`r${picked[1].key}`} className="is-r" src={picked[1].imageUrl} alt="" />}
        </div>
        <div className="cdp-rule-t">
          <h4>{t("cardapio.pizza.ruleTitle")}</h4>
          <p>{t("cardapio.pizza.ruleLead")}</p>
          {calcColumn >= 0 && picked.length === 2 ? (
            <p className="cdp-calc" aria-live="polite">
              {picked.map((row, index) => (
                <span key={row.key}>
                  {index > 0 && <span className="cdp-calc-op">+</span>}
                  <span>{t("cardapio.pizza.half", { name: row.name })}</span>{" "}
                  {calcPrices[index] < total ? <s>{formatMoney(calcPrices[index])}</s> : <span>{formatMoney(calcPrices[index])}</span>}
                </span>
              ))}
              <span className="cdp-calc-op">=</span>
              <b>
                <RollingMoney cents={total} />
              </b>
            </p>
          ) : (
            <p className="cdp-muted">{t("cardapio.pizza.calcNone")}</p>
          )}
        </div>
      </section>

      <section className="cdp-card cdp-pzs" aria-label={t("cardapio.pizza.whichTitle")}>
        <h4>{t("cardapio.pizza.whichTitle")}</h4>
        {pizzas.map((product) => (
          <PizzaLine
            key={product.id}
            product={product}
            groupsById={groupsById}
            actions={actions}
            onOpenProduct={onOpenProduct}
            onGoComplementos={onGoComplementos}
          />
        ))}
        <p className="cdp-note-i">{t("cardapio.pizza.needHalves")}</p>
      </section>

      <section className="cdp-card cdp-flav" aria-label={t("cardapio.pizza.flavorsTitle")}>
        <div className="cdp-flav-h">
          <h4>
            {t("cardapio.pizza.flavorsTitle")}
            {paused > 0 && <span className="cdp-tag is-warn">{t("cardapio.pizza.paused", { count: paused })}</span>}
          </h4>
          {families.length > 1 && (
            <Seg<string>
              label={t("cardapio.pizza.familyLabel")}
              value={family.key}
              onChange={(key) => {
                setFamilyKey(key);
                setHalves([]);
              }}
              options={families.map((item) => ({ value: item.key, label: familyLabels.get(item.key) ?? item.label, count: item.rows.length }))}
            />
          )}
        </div>
        <div className="cdp-flav-tools">
          <label className="cdp-search">
            <Search aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("cardapio.pizza.searchPlaceholder")}
              aria-label={t("cardapio.pizza.searchLabel")}
            />
          </label>
          {manage &&
            editableColumns.map((index) => {
              const label = family.mode === "size" ? t("cardapio.pizza.flavorPrice") : family.columns[index].label;
              return (
                <button key={index} type="button" className="cdp-btn" onClick={() => setReajuste({ columnIndex: index, label })}>
                  <Percent aria-hidden="true" />
                  {t("cardapio.pizza.reajuste", { column: label })}
                </button>
              );
            })}
        </div>
        {manage && token && catalog && <NewFlavor token={token} family={family} catalog={catalog} groupsById={groupsById} />}
        {family.onlyOneSize > 0 && (
          <p className="cdp-gnote">
            <Info aria-hidden="true" />
            <span>{t("cardapio.pizza.onlyOneSize", { count: family.onlyOneSize })}</span>
          </p>
        )}
        <div className="cdp-tw">
          <table className="cdp-t cdp-ft">
            <thead>
              <tr>
                <th scope="col">{t("cardapio.pizza.colFlavor")}</th>
                {family.mode === "size" && <th scope="col">{t("cardapio.pizza.flavorPrice")}</th>}
                {family.columns.map((column) => (
                  <th key={column.key} scope="col">
                    {column.label}
                  </th>
                ))}
                <th scope="col">{t("cardapio.pizza.colCalc")}</th>
                <th scope="col">{t("cardapio.pizza.colSells")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.key} className={row.active ? undefined : "is-off"} data-flavor={row.key}>
                  <td>
                    <div className="cdp-tf">
                      <span className="cdp-ph cdp-ph--flav">{row.imageUrl ? <img src={row.imageUrl} alt="" loading="lazy" /> : null}</span>
                      <div className="cdp-tf-t">
                        {manage && catalog ? (
                          <>
                            <TextCommit
                              value={row.name}
                              minLength={1}
                              label={t("cardapio.pizza.flavorName")}
                              error={null}
                              disabled={rowBusy(row)}
                              onCommit={(name) =>
                                runRow(row, rowItems(row, (cell) => (cell.option.name === name ? null : { name })), {
                                  key: "cardapio.history.flavorName",
                                  params: { from: row.name, to: name },
                                })
                              }
                            />
                            <TextCommit
                              value={row.description}
                              allowEmpty
                              className="cdp-inp is-desc"
                              label={t("cardapio.pizza.ingredients", { name: row.name })}
                              placeholder={t("cardapio.pizza.ingredientsPlaceholder")}
                              error={null}
                              disabled={rowBusy(row)}
                              onCommit={(text) =>
                                runRow(
                                  row,
                                  rowItems(row, (cell) => ((cell.option.description ?? "") === text ? null : { description: text || null })),
                                  { key: "cardapio.history.flavorDescription", params: { name: row.name } },
                                )
                              }
                            />
                          </>
                        ) : (
                          <>
                            <b>{row.name}</b>
                            {row.description && <small>{row.description}</small>}
                          </>
                        )}
                        {rowError?.key === row.key && (
                          <small className="cdp-err" role="alert">
                            {rowError.text}
                          </small>
                        )}
                      </div>
                    </div>
                  </td>
                  {family.mode === "size" && (
                    <td>
                      <PriceCell family={family} row={row} index={0} catalog={catalog} editable />
                    </td>
                  )}
                  {family.columns.map((column, index) => (
                    <td key={column.key}>
                      <PriceCell family={family} row={row} index={index} catalog={catalog} editable={family.mode === "products"} />
                    </td>
                  ))}
                  <td>
                    <button
                      type="button"
                      className="cdp-half"
                      aria-pressed={picked.some((item) => item.key === row.key)}
                      aria-label={t("cardapio.pizza.useInCalc", { name: row.name })}
                      onClick={() => pickHalf(row)}
                    >
                      {t("cardapio.pizza.halfMark")}
                    </button>
                  </td>
                  <td>
                    {manage && catalog ? (
                      <Switch
                        checked={row.active}
                        label={t(row.active ? "cardapio.pizza.sellingAll" : "cardapio.pizza.pausedAll", { name: row.name })}
                        text={t(row.active ? "cardapio.pizza.yes" : "cardapio.pizza.no")}
                        onChange={(isActive) =>
                          void runRow(
                            row,
                            rowItems(row, (cell) => (cell.option.isActive === isActive ? null : { isActive })),
                            { key: isActive ? "cardapio.history.flavorOn" : "cardapio.history.flavorOff", params: { name: row.name } },
                          )
                        }
                      />
                    ) : (
                      <span className={`cdp-state ${row.active ? "is-on" : "is-off"}`}>
                        {t(row.active ? "cardapio.pizza.yes" : "cardapio.pizza.no")}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="cdp-note-i">{t("cardapio.pizza.dashNote")}</p>
      </section>
      {reajuste && catalog && (
        <Suspense fallback={null}>
          <ReajusteDialogLazy
            title={t("cardapio.pizza.reajusteTitle", { family: familyLabels.get(family.key) ?? family.label, column: reajuste.label })}
            products={reajusteItems}
            skipped={0}
            busy={false}
            onApply={(next) => applyReajuste(next)}
            onClose={() => setReajuste(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

function PriceCell({
  family,
  row,
  index,
  catalog,
  editable,
}: {
  family: FlavorFamily;
  row: FlavorRow;
  index: number;
  catalog: CatalogActions | null;
  editable: boolean;
}) {
  const { t } = useTranslation();
  const cell = row.cells[index];
  if (!cell) return <span className="cdp-dash">{t("cardapio.pizza.dash")}</span>;
  const price = editable ? cell.option.priceCents : cellPrice(family, index, cell);
  if (!editable || !catalog?.enabled) return <span className="cdp-num">{formatMoney(price ?? 0)}</span>;
  const column = family.mode === "size" ? t("cardapio.pizza.flavorPrice") : family.columns[index].label;
  return (
    <MoneyField
      value={cell.option.priceCents}
      label={t("cardapio.pizza.priceOf", { name: row.name, column })}
      error={catalog.errorOf("modifier", cell.option.id, "price")}
      disabled={catalog.isPending(cell.option.id)}
      onCommit={(priceCents) =>
        catalog.patch(
          { entity: "modifier", id: cell.option.id, groupId: cell.groupId, name: cell.option.name },
          { priceCents: cell.option.priceCents },
          { priceCents },
          "price",
          { key: "cardapio.history.flavorPrice", params: { name: row.name, column } },
        )
      }
    />
  );
}

function PizzaLine({
  product,
  groupsById,
  actions,
  onOpenProduct,
  onGoComplementos,
}: {
  product: Product;
  groupsById: ReadonlyMap<string, ModifierGroup>;
  actions: CardapioActions | null;
  onOpenProduct?: (product: Product) => void;
  onGoComplementos: (groupId?: string) => void;
}) {
  const { t } = useTranslation();
  const linked = (product.modifierGroups ?? [])
    .map((link) => groupsById.get(link.modifierGroup?.id ?? link.modifierGroupId))
    .filter((group): group is ModifierGroup => Boolean(group));
  const on = product.builderKind === "HALF_AND_HALF";
  const check = halvesCheck(linked, "HALF_AND_HALF", product.builderKind, linked.length);
  const canTurnOn = check.ready || on;
  const flavorGroup = priceGroupOf(product, groupsById);
  return (
    <div className="cdp-pzl" data-pizza={product.id}>
      <ProductPhoto product={product} />
      <div className="cdp-pzl-t">
        <b>{product.name}</b>
        {canTurnOn ? (
          <small>{t(on ? "cardapio.pizza.oneOrTwo" : "cardapio.pizza.oneOnly")}</small>
        ) : (
          <small className="is-warn">{t("cardapio.pizza.needHalvesShort")}</small>
        )}
        {actions?.errorOf(product.id, "builder") && (
          <small className="cdp-err" role="alert">
            {actions.errorOf(product.id, "builder")}
          </small>
        )}
      </div>
      {actions?.enabled ? (
        <Switch
          checked={on}
          label={t(on ? "cardapio.pizza.halvesOnLabel" : "cardapio.pizza.halvesOffLabel", { name: product.name })}
          text={t(on ? "cardapio.pizza.halvesOn" : "cardapio.pizza.halvesOff")}
          disabled={!canTurnOn}
          busy={actions.isPending(product.id)}
          onChange={(next) => void actions.setBuilderKind(product, next ? "HALF_AND_HALF" : "NONE")}
        />
      ) : (
        <span className={`cdp-state ${on ? "is-on" : "is-off"}`}>{t(on ? "cardapio.pizza.halvesOn" : "cardapio.pizza.halvesOff")}</span>
      )}
      {!canTurnOn ? (
        <button type="button" className="cdp-btn" onClick={() => onGoComplementos(flavorGroup?.id)}>
          {t("cardapio.pizza.openComplementos")}
        </button>
      ) : onOpenProduct ? (
        <button type="button" className="cdp-btn" onClick={() => onOpenProduct(product)}>
          {t("cardapio.pizza.openProduct")}
        </button>
      ) : (
        <span />
      )}
    </div>
  );
}

function NewFlavor({
  token,
  family,
  catalog,
  groupsById,
}: {
  token: string;
  family: FlavorFamily;
  catalog: CatalogActions;
  groupsById: ReadonlyMap<string, ModifierGroup>;
}) {
  const { t } = useTranslation();
  const groups = useMemo(() => {
    const seen = new Set<string>();
    return family.columns
      .filter((column) => (seen.has(column.groupId) ? false : (seen.add(column.groupId), true)))
      .map((column) => ({ groupId: column.groupId, label: family.mode === "size" ? (groupsById.get(column.groupId)?.name ?? "") : column.label }));
  }, [family, groupsById]);
  const [groupId, setGroupId] = useState(groups[0]?.groupId ?? "");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const sending = useRef(false);
  const target = groups.some((group) => group.groupId === groupId) ? groupId : (groups[0]?.groupId ?? "");

  async function add() {
    const clean = name.trim();
    if (clean.length < 1) {
      setError(t("cardapio.textShort", { count: 1 }));
      return;
    }
    const parsed = parseMoney(price);
    if (!parsed.ok || parsed.cents <= 0) {
      setError(t("cardapio.pizza.needPrice"));
      return;
    }
    // Enter duplo nao cria duas vezes (o segundo cairia no nome unico com um "ja existe" falso).
    if (sending.current) return;
    sending.current = true;
    setError(null);
    try {
      const group = groupsById.get(target);
      const sortOrder = Math.max(0, ...(group?.modifiers ?? []).map((option) => option.sortOrder)) + 1;
      const created = await createModifier(token, target, { name: clean, priceCents: parsed.cents, isActive: true, sortOrder });
      catalog.note(
        { key: "cardapio.history.optionCreated", params: { name: clean, group: group?.name ?? "" } },
        { entity: "modifier", id: created.id, groupId: target, name: clean },
      );
      catalog.refresh(["modifier"]);
      setName("");
      setPrice("");
    } catch (failure) {
      setError(catalog.messageOf(failure));
    } finally {
      sending.current = false;
    }
  }

  if (!open)
    return (
      <div className="cdp-flav-new">
        <button type="button" className="cdp-btn is-pri" onClick={() => setOpen(true)}>
          <Plus aria-hidden="true" />
          {t("cardapio.pizza.newFlavor")}
        </button>
      </div>
    );
  return (
    <div className="cdp-flav-new is-open">
      <input
        className="cdp-inp"
        type="text"
        value={name}
        autoFocus
        placeholder={t("cardapio.pizza.newPlaceholder")}
        aria-label={t("cardapio.pizza.newLabel")}
        onChange={(event) => setName(event.target.value)}
      />
      {groups.length > 1 && (
        <Seg<string>
          label={t("cardapio.pizza.newWhere")}
          value={target}
          onChange={setGroupId}
          options={groups.map((group) => ({ value: group.groupId, label: group.label }))}
        />
      )}
      <input
        className="cdp-inp cdp-flav-p"
        type="text"
        inputMode="decimal"
        value={price}
        placeholder={t("cardapio.complementos.pricePlaceholder")}
        aria-label={t("cardapio.pizza.newPrice")}
        onChange={(event) => setPrice(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void add();
        }}
      />
      <button type="button" className="cdp-btn" onClick={() => setOpen(false)}>
        {t("cardapio.complementos.cancel")}
      </button>
      <button type="button" className="cdp-btn is-pri" onClick={() => void add()}>
        {t("cardapio.pizza.addFlavor")}
      </button>
      {error && (
        <small className="cdp-err cdp-flav-e" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
