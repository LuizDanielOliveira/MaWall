import { Info, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Modifier, ModifierGroup, Product } from "../../../../lib/api";
import { createGroup, createModifier } from "../../api/cardapio-client";
import type { CardapioData } from "../../hooks/use-cardapio-data";
import type { CatalogActions } from "../../hooks/use-catalog-actions";
import { formatMoney, parseMoney } from "../../model/dinheiro";
import { groupsInScope, ROLE_RULES, usedBy } from "../../model/grupos-catalogo";
import { priceGroupOf } from "../../model/venda";
import { MoneyField } from "../../ui/MoneyField";
import { Seg } from "../../ui/Seg";
import { Switch } from "../../ui/Switch";
import { TextCommit } from "../../ui/TextCommit";
import "../cardapio-tabela.css";
import "./cardapio-complementos.css";

/*
 * COMPLEMENTOS (pedaco proprio): grupos de escolhas que se montam uma vez e
 * se ligam em varios produtos. Cada grupo abre no lugar: nome, papel (o que o
 * cliente escolhe), regras (travadas para metades e tamanho), como cobrar, as
 * opcoes com preco e chave, nova opcao e os produtos que usam. Mudou aqui,
 * muda em todo produto que usa. Apagar nao existe no servidor.
 * Comentario sem acento (catraca de i18n).
 */

export type ComplementosPlaceProps = {
  token: string | null;
  data: CardapioData;
  catalog: CatalogActions | null;
  initialGroupId?: string | null;
  onOpenProduct?: (product: Product) => void;
  onGoPizza: () => void;
};

type Role = NonNullable<ModifierGroup["builderRole"]>;
const ROLES: readonly Role[] = ["STANDARD", "SIZE", "HALVES"];
const SHORT_LIST = 8;
const MANY_FLAVORS = 12;

export default function ComplementosPlace({ token, data, catalog, initialGroupId, onOpenProduct, onGoPizza }: ComplementosPlaceProps) {
  const { t } = useTranslation();
  const { groupsById, products, allProducts, lens } = data;
  const [open, setOpen] = useState<string | null>(initialGroupId ?? null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const sending = useRef(false);
  const groups = useMemo(
    () => groupsInScope(groupsById, products, Boolean(lens.activeBrandId)),
    [groupsById, products, lens.activeBrandId],
  );
  const manage = Boolean(catalog?.enabled);

  useEffect(() => {
    if (!initialGroupId) return;
    const card = listRef.current?.querySelector<HTMLElement>(`[data-group="${initialGroupId}"]`);
    if (typeof card?.scrollIntoView === "function") card.scrollIntoView({ block: "start" });
    card?.querySelector<HTMLElement>("button[aria-expanded]")?.focus();
  }, [initialGroupId]);

  async function create() {
    const name = newName.trim();
    if (!token || !catalog) return;
    if (name.length < 2) {
      setCreateError(t("cardapio.textShort", { count: 2 }));
      return;
    }
    // Enter duplo nao cria duas vezes (o segundo cairia no nome unico com um "ja existe" falso).
    if (sending.current) return;
    sending.current = true;
    setCreateError(null);
    try {
      const created = await createGroup(token, {
        name,
        minSelected: 0,
        maxSelected: 1,
        isRequired: false,
        isActive: true,
        builderRole: "STANDARD",
        pricingMode: "ADDITIVE",
      });
      catalog.note({ key: "cardapio.history.groupCreated", params: { name } }, { entity: "group", id: created.id, name });
      catalog.refresh(["group"]);
      setNewName("");
      setCreating(false);
      setOpen(created.id);
    } catch (error) {
      setCreateError(catalog.messageOf(error));
    } finally {
      sending.current = false;
    }
  }

  return (
    <div className="cdp-place cdp-comp ros-cascade" ref={listRef}>
      <div className="cdp-head">
        <div>
          <h3>{t("cardapio.complementos.title")}</h3>
          <p>{t("cardapio.complementos.lead")}</p>
        </div>
        {manage && (
          <button type="button" className="cdp-btn is-pri" aria-expanded={creating} onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            {t("cardapio.complementos.new")}
          </button>
        )}
      </div>
      {creating && (
        <section className="cdp-card cdp-gnew">
          <div className="cdp-nmi">
            <input
              className="cdp-inp"
              type="text"
              value={newName}
              autoFocus
              placeholder={t("cardapio.complementos.newPlaceholder")}
              aria-label={t("cardapio.complementos.newLabel")}
              aria-invalid={createError ? true : undefined}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void create();
                if (event.key === "Escape") setCreating(false);
              }}
            />
            {createError && (
              <small className="cdp-err" role="alert">
                {createError}
              </small>
            )}
          </div>
          <button type="button" className="cdp-btn" onClick={() => setCreating(false)}>
            {t("cardapio.complementos.cancel")}
          </button>
          <button type="button" className="cdp-btn is-pri" onClick={() => void create()}>
            {t("cardapio.complementos.create")}
          </button>
        </section>
      )}
      {groups.length === 0 && !creating && (
        <div className="cdp-card cdp-empty">
          <p>{t("cardapio.complementos.empty")}</p>
        </div>
      )}
      {groups.map((group) => (
        <GroupCard
          key={group.id}
          token={token}
          group={group}
          users={usedBy(group.id, allProducts)}
          flavor={allProducts.some((product) => priceGroupOf(product, groupsById)?.id === group.id)}
          open={open === group.id}
          catalog={catalog}
          onToggle={() => setOpen(open === group.id ? null : group.id)}
          onOpenProduct={onOpenProduct}
          onGoPizza={onGoPizza}
        />
      ))}
    </div>
  );
}

function GroupCard({
  token,
  group,
  users,
  flavor,
  open,
  catalog,
  onToggle,
  onOpenProduct,
  onGoPizza,
}: {
  token: string | null;
  group: ModifierGroup;
  users: Product[];
  flavor: boolean;
  open: boolean;
  catalog: CatalogActions | null;
  onToggle: () => void;
  onOpenProduct?: (product: Product) => void;
  onGoPizza: () => void;
}) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const [optName, setOptName] = useState("");
  const [optPrice, setOptPrice] = useState("");
  const [optError, setOptError] = useState<string | null>(null);
  const sendingOption = useRef(false);
  const role: Role = group.builderRole ?? "STANDARD";
  const locked = role !== "STANDARD";
  const manage = Boolean(catalog?.enabled);
  const target = { entity: "group" as const, id: group.id, name: group.name };
  const options = useMemo(
    () => [...group.modifiers].sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name)),
    [group.modifiers],
  );
  const short = flavor && !showAll && options.length > SHORT_LIST;
  const shown = short ? options.slice(0, SHORT_LIST) : options;
  const busy = catalog?.isPending(group.id) ?? false;
  const rules = [
    t(`cardapio.editor.comp.role.${role}`),
    t("cardapio.editor.comp.options", { count: group.modifiers.length }),
    t(group.isRequired ? "cardapio.editor.comp.required" : "cardapio.editor.comp.notRequired"),
    t("cardapio.complementos.usedBy", { count: users.length }),
  ];

  function setRole(next: Role) {
    if (!catalog || next === role) return;
    const body: Record<string, unknown> = { builderRole: next, ...ROLE_RULES[next] };
    // O "antes" leva TODOS os campos que a troca muda: se o servidor recusar,
    // papel, minimo, maximo, obrigatorio e cobranca voltam juntos.
    const before: Record<string, unknown> = {};
    for (const key of Object.keys(body)) before[key] = (group as unknown as Record<string, unknown>)[key];
    before.builderRole = role;
    void catalog.patch(
      target,
      before,
      body,
      "role",
      { key: "cardapio.history.groupRole", params: { name: group.name, role: t(`cardapio.editor.comp.role.${next}`) } },
      false,
    );
  }

  function setNumber(field: "minSelected" | "maxSelected", text: string) {
    if (!catalog) return Promise.resolve(false);
    const value = Number(text);
    if (!Number.isInteger(value) || value < 0) {
      catalog.setError(`group:${group.id}:${field}`, t("cardapio.complementos.wholeNumber"));
      return Promise.resolve(false);
    }
    const min = field === "minSelected" ? value : group.minSelected;
    const max = field === "maxSelected" ? value : group.maxSelected;
    if (max < min || max < 1) {
      catalog.setError(`group:${group.id}:${field}`, t("cardapio.complementos.maxBelowMin"));
      return Promise.resolve(false);
    }
    const change: Record<string, unknown> = { [field]: value };
    const before: Record<string, unknown> = { [field]: group[field] };
    // Obrigatorio exige minimo >= 1; minimo 0 tira a obrigacao (a regra do servidor).
    if (field === "minSelected" && value === 0 && group.isRequired) {
      change.isRequired = false;
      before.isRequired = true;
    }
    if (field === "maxSelected" && value < 2 && group.pricingMode === "MAX_OF_SELECTED") {
      change.pricingMode = "ADDITIVE";
      before.pricingMode = "MAX_OF_SELECTED";
    }
    return catalog.patch(target, before, change, field, {
      key: "cardapio.history.groupRules",
      params: { name: group.name },
    });
  }

  async function addOption() {
    if (!token || !catalog) return;
    const name = optName.trim();
    if (name.length < 1) {
      setOptError(t("cardapio.textShort", { count: 1 }));
      return;
    }
    let priceCents = 0;
    if (optPrice.trim()) {
      const parsed = parseMoney(optPrice);
      if (!parsed.ok) {
        setOptError(t("cardapio.complementos.badPrice"));
        return;
      }
      priceCents = parsed.cents;
    }
    if (sendingOption.current) return;
    sendingOption.current = true;
    setOptError(null);
    try {
      const sortOrder = Math.max(0, ...group.modifiers.map((option) => option.sortOrder)) + 1;
      const created = await createModifier(token, group.id, { name, priceCents, isActive: true, sortOrder });
      catalog.note(
        { key: "cardapio.history.optionCreated", params: { name, group: group.name } },
        { entity: "modifier", id: created.id, groupId: group.id, name },
      );
      catalog.refresh(["modifier"]);
      setOptName("");
      setOptPrice("");
      setShowAll(true);
    } catch (error) {
      setOptError(catalog.messageOf(error));
    } finally {
      sendingOption.current = false;
    }
  }

  return (
    <section className={`cdp-card cdp-gcard${open ? " is-open" : ""}`} data-group={group.id} aria-label={group.name}>
      <div className="cdp-gh">
        <div className="cdp-gh-t">
          <b>{group.name}</b>
          <small>{rules.join(" · ")}</small>
        </div>
        {manage && catalog ? (
          <Switch
            checked={group.isActive}
            label={t(group.isActive ? "cardapio.complementos.onLabel" : "cardapio.complementos.offLabel", { name: group.name })}
            text={t(group.isActive ? "cardapio.complementos.on" : "cardapio.complementos.off")}
            busy={busy}
            onChange={(isActive) =>
              void catalog.patch(target, { isActive: group.isActive }, { isActive }, "active", {
                key: isActive ? "cardapio.history.groupOn" : "cardapio.history.groupOff",
                params: { name: group.name },
              })
            }
          />
        ) : (
          <span className={`cdp-state ${group.isActive ? "is-on" : "is-off"}`}>
            {t(group.isActive ? "cardapio.complementos.on" : "cardapio.complementos.off")}
          </span>
        )}
        <button type="button" className={`cdp-btn${open ? " is-on" : ""}`} aria-expanded={open} onClick={onToggle}>
          {t(open ? "cardapio.complementos.close" : "cardapio.complementos.open")}
        </button>
      </div>
      {catalog?.errorOf("group", group.id, "active") && (
        <p className="cdp-err cdp-gerr" role="alert">
          {catalog.errorOf("group", group.id, "active")}
        </p>
      )}
      {open && (
        <div className="cdp-gb">
          {manage && catalog && (
            <div className="cdp-fld">
              <span className="cdp-lb">{t("cardapio.complementos.name")}</span>
              <TextCommit
                value={group.name}
                label={t("cardapio.complementos.name")}
                placeholder={t("cardapio.complementos.newPlaceholder")}
                error={catalog.errorOf("group", group.id, "name")}
                onCommit={(name) =>
                  catalog.patch(target, { name: group.name }, { name }, "name", {
                    key: "cardapio.history.groupName",
                    params: { from: group.name, to: name },
                  })
                }
              />
            </div>
          )}
          <div className="cdp-fld">
            <span className="cdp-lb">{t("cardapio.complementos.roleLabel")}</span>
            {manage ? (
              <Seg<Role>
                label={t("cardapio.complementos.roleLabel")}
                value={role}
                onChange={setRole}
                options={ROLES.map((value) => ({ value, label: t(`cardapio.editor.comp.role.${value}`) }))}
              />
            ) : (
              <span>{t(`cardapio.editor.comp.role.${role}`)}</span>
            )}
            {catalog?.errorOf("group", group.id, "role") && (
              <small className="cdp-err" role="alert">
                {catalog.errorOf("group", group.id, "role")}
              </small>
            )}
          </div>
          {locked ? (
            <p className="cdp-gnote">
              <Info aria-hidden="true" />
              <span>{t(role === "HALVES" ? "cardapio.complementos.lockHalves" : "cardapio.complementos.lockSize")}</span>
            </p>
          ) : (
            <>
              <div className="cdp-g3">
                <div className="cdp-fld">
                  <span className="cdp-lb">{t("cardapio.complementos.min")}</span>
                  {manage && catalog ? (
                    <TextCommit
                      value={String(group.minSelected)}
                      label={t("cardapio.complementos.min")}
                      minLength={1}
                      error={catalog.errorOf("group", group.id, "minSelected")}
                      onCommit={(text) => setNumber("minSelected", text)}
                    />
                  ) : (
                    <span>{group.minSelected}</span>
                  )}
                </div>
                <div className="cdp-fld">
                  <span className="cdp-lb">{t("cardapio.complementos.max")}</span>
                  {manage && catalog ? (
                    <TextCommit
                      value={String(group.maxSelected)}
                      label={t("cardapio.complementos.max")}
                      minLength={1}
                      error={catalog.errorOf("group", group.id, "maxSelected")}
                      onCommit={(text) => setNumber("maxSelected", text)}
                    />
                  ) : (
                    <span>{group.maxSelected}</span>
                  )}
                </div>
                <div className="cdp-fld">
                  <span className="cdp-lb">{t("cardapio.complementos.required")}</span>
                  {manage && catalog ? (
                    <Switch
                      checked={group.isRequired}
                      label={t("cardapio.complementos.required")}
                      text={t(group.isRequired ? "cardapio.complementos.requiredOn" : "cardapio.complementos.requiredOff")}
                      onChange={(isRequired) => {
                        const change: Record<string, unknown> = { isRequired };
                        const before: Record<string, unknown> = { isRequired: group.isRequired };
                        if (isRequired && group.minSelected < 1) {
                          change.minSelected = 1;
                          before.minSelected = group.minSelected;
                        }
                        if (!isRequired && group.minSelected > 0) {
                          change.minSelected = 0;
                          before.minSelected = group.minSelected;
                        }
                        void catalog.patch(target, before, change, "required", {
                          key: "cardapio.history.groupRules",
                          params: { name: group.name },
                        });
                      }}
                    />
                  ) : (
                    <span>{t(group.isRequired ? "cardapio.complementos.requiredOn" : "cardapio.complementos.requiredOff")}</span>
                  )}
                </div>
              </div>
              <div className="cdp-fld">
                <span className="cdp-lb">{t("cardapio.complementos.charge")}</span>
                {manage && catalog ? (
                  <Seg<"ADDITIVE" | "MAX_OF_SELECTED">
                    label={t("cardapio.complementos.charge")}
                    value={group.pricingMode ?? "ADDITIVE"}
                    onChange={(pricingMode) => {
                      if (pricingMode === "MAX_OF_SELECTED" && group.maxSelected < 2) {
                        catalog.setError(`group:${group.id}:charge`, t("cardapio.complementos.maxNeedsTwo"));
                        return;
                      }
                      void catalog.patch(target, { pricingMode: group.pricingMode ?? "ADDITIVE" }, { pricingMode }, "charge", {
                        key: "cardapio.history.groupRules",
                        params: { name: group.name },
                      });
                    }}
                    options={[
                      { value: "ADDITIVE", label: t("cardapio.complementos.chargeSum") },
                      { value: "MAX_OF_SELECTED", label: t("cardapio.complementos.chargeMax") },
                    ]}
                  />
                ) : (
                  <span>{t(group.pricingMode === "MAX_OF_SELECTED" ? "cardapio.complementos.chargeMax" : "cardapio.complementos.chargeSum")}</span>
                )}
                {(catalog?.errorOf("group", group.id, "charge") || catalog?.errorOf("group", group.id, "required")) && (
                  <small className="cdp-err" role="alert">
                    {catalog.errorOf("group", group.id, "charge") ?? catalog.errorOf("group", group.id, "required")}
                  </small>
                )}
              </div>
            </>
          )}
          {flavor && options.length > MANY_FLAVORS && (
            <p className="cdp-gnote">
              <Info aria-hidden="true" />
              <span>{t("cardapio.complementos.manyFlavors", { count: options.length })}</span>
              <button type="button" className="cdp-btn" onClick={onGoPizza}>
                {t("cardapio.complementos.goPizza")}
              </button>
            </p>
          )}
          <div className="cdp-tw">
            <table className="cdp-t">
              <thead>
                <tr>
                  <th scope="col">{t("cardapio.complementos.colOption")}</th>
                  <th scope="col">{t(flavor ? "cardapio.complementos.colPrice" : "cardapio.complementos.colExtra")}</th>
                  <th scope="col">{t("cardapio.complementos.colSells")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((option) => (
                  <OptionRow key={option.id} group={group} option={option} catalog={catalog} />
                ))}
              </tbody>
            </table>
          </div>
          {manage && (
            <div className="cdp-gadd">
              <input
                className="cdp-inp"
                type="text"
                value={optName}
                placeholder={t("cardapio.complementos.optionPlaceholder")}
                aria-label={t("cardapio.complementos.optionNew")}
                onChange={(event) => setOptName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void addOption();
                }}
              />
              <input
                className="cdp-inp cdp-gadd-p"
                type="text"
                inputMode="decimal"
                value={optPrice}
                placeholder={t("cardapio.complementos.pricePlaceholder")}
                aria-label={t("cardapio.complementos.optionPrice")}
                onChange={(event) => setOptPrice(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void addOption();
                }}
              />
              <button type="button" className="cdp-btn" onClick={() => void addOption()}>
                <Plus aria-hidden="true" />
                {t("cardapio.complementos.addOption")}
              </button>
              {short && (
                <button type="button" className="cdp-btn is-ghost" onClick={() => setShowAll(true)}>
                  {t("cardapio.complementos.showAll", { count: options.length })}
                </button>
              )}
              {optError && (
                <small className="cdp-err cdp-gadd-e" role="alert">
                  {optError}
                </small>
              )}
            </div>
          )}
          {!manage && short && (
            <button type="button" className="cdp-btn is-ghost" onClick={() => setShowAll(true)}>
              {t("cardapio.complementos.showAll", { count: options.length })}
            </button>
          )}
          <div className="cdp-fld">
            <span className="cdp-lb">{t("cardapio.complementos.usedTitle")}</span>
            <div className="cdp-ptags">
              {users.length ? (
                users.map((product) =>
                  onOpenProduct ? (
                    <button key={product.id} type="button" className="cdp-ptag" onClick={() => onOpenProduct(product)}>
                      {product.name}
                    </button>
                  ) : (
                    <span key={product.id} className="cdp-tag">
                      {product.name}
                    </span>
                  ),
                )
              ) : (
                <span className="cdp-muted">{t("cardapio.complementos.usedNone")}</span>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function OptionRow({ group, option, catalog }: { group: ModifierGroup; option: Modifier; catalog: CatalogActions | null }) {
  const { t } = useTranslation();
  const manage = Boolean(catalog?.enabled);
  const target = { entity: "modifier" as const, id: option.id, groupId: group.id, name: option.name };
  return (
    <tr className={option.isActive ? undefined : "is-off"} data-option={option.id}>
      <td>
        {manage && catalog ? (
          <TextCommit
            value={option.name}
            minLength={1}
            label={t("cardapio.complementos.optionName", { name: option.name })}
            error={catalog.errorOf("modifier", option.id, "name")}
            onCommit={(name) =>
              catalog.patch(target, { name: option.name }, { name }, "name", {
                key: "cardapio.history.optionName",
                params: { from: option.name, to: name },
              })
            }
          />
        ) : (
          <span>{option.name}</span>
        )}
      </td>
      <td>
        {manage && catalog ? (
          <MoneyField
            value={option.priceCents}
            label={t("cardapio.complementos.priceOf", { name: option.name })}
            error={catalog.errorOf("modifier", option.id, "price")}
            flow
            onCommit={(priceCents) =>
              catalog.patch(target, { priceCents: option.priceCents }, { priceCents }, "price", {
                key: "cardapio.history.optionPrice",
                params: { name: option.name },
              })
            }
          />
        ) : (
          <span className="cdp-num">{formatMoney(option.priceCents)}</span>
        )}
      </td>
      <td>
        {manage && catalog ? (
          <Switch
            checked={option.isActive}
            label={t(option.isActive ? "cardapio.complementos.optionOn" : "cardapio.complementos.optionOff", { name: option.name })}
            text={t(option.isActive ? "cardapio.complementos.yes" : "cardapio.complementos.paused")}
            busy={catalog.isPending(option.id)}
            onChange={(isActive) =>
              void catalog.patch(target, { isActive: option.isActive }, { isActive }, "active", {
                key: isActive ? "cardapio.history.optionOn" : "cardapio.history.optionOff",
                params: { name: option.name },
              })
            }
          />
        ) : (
          <span className={`cdp-state ${option.isActive ? "is-on" : "is-off"}`}>
            {t(option.isActive ? "cardapio.complementos.yes" : "cardapio.complementos.paused")}
          </span>
        )}
        {catalog?.errorOf("modifier", option.id, "active") && (
          <small className="cdp-err" role="alert">
            {catalog.errorOf("modifier", option.id, "active")}
          </small>
        )}
      </td>
    </tr>
  );
}
