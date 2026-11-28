import { ArrowDown, ArrowUp, Minus, Plus } from "lucide-react";
import { Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Modifier, ModifierGroup, Product } from "../../../lib/api";
import type { CardapioActions } from "../hooks/use-cardapio-actions";
import type { CardapioData, ProductView } from "../hooks/use-cardapio-data";
import type { CatalogActions } from "../hooks/use-catalog-actions";
import { sortCategories } from "../model/agrupar";
import { formatMoney, moneyErrorKey, parseMoneyTyped } from "../model/dinheiro";
import { shortErrorKey, type ShortErrorKind } from "../model/erro-curto";
import { halvesCheck } from "../model/grupos";
import { usedBy } from "../model/grupos-catalogo";
import type { CatalogItem } from "../model/historico";
import { DEFAULT_RULE, newPrice, ruleAmount, type ReajusteRule } from "../model/reajuste";
import { priceGroupOf } from "../model/venda";
import { PhotoUploadLazy } from "../places/hoje/photo-upload-entry";
import { MoneyField } from "../ui/MoneyField";
import { Seg } from "../ui/Seg";
import { Switch } from "../ui/Switch";
import { TextCommit } from "../ui/TextCommit";
import { FLAVORS_SHORT, ruleOf, shownFlavors } from "./modelo";
import type { PaginaActions } from "./use-pagina-actions";

/*
 * O PRODUTO ABERTO NO LUGAR (pedaco proprio, chega quando o primeiro produto
 * abre). Tudo o que a pessoa muda aqui grava sozinho, campo a campo, pelas
 * mesmas acoes da lista: nao existe botao de salvar nem rascunho.
 * Ordem das partes: o basico (foto, nome, descricao, preco), os sabores, o
 * que mais o cliente escolhe, e "Mais opcoes" fechado. O rodape so tem o que
 * sai da rotina: tirar do cardapio, copiar e fechar.
 * Sabores e escolhas sao GRUPOS do catalogo: quando outro produto usa o mesmo
 * grupo, a tela diz quais, porque a mudanca vale para todos.
 * Comentario sem acento (catraca de i18n).
 */

export type ProdutoAbertoProps = {
  product: Product;
  view: ProductView | undefined;
  data: CardapioData;
  actions: CardapioActions;
  catalog: CatalogActions;
  pagina: PaginaActions;
  /** Os produtos que a categoria mostra agora, na ordem (para subir e descer). */
  visibleIds: readonly string[];
  /** Com filtro ou busca a posicao nao muda (a vizinhanca na tela nao e a real). */
  canMove: boolean;
  initialFlavorQuery: string;
  onClose: () => void;
  /** Uma foto esta subindo ou sendo gravada: quem monta o miolo nao o desmonta. */
  onHold: (busy: boolean) => void;
  onOpenProduct: (productId: string) => void;
};

type Label = { key: string; params: Record<string, string | number> };

function Rule({ title, note, error, children }: { title: string; note?: string | null; error?: string | null; children: React.ReactNode }) {
  return (
    <div className="cpg-rule">
      <span className="cpg-rule-t">
        <b>{title}</b>
        {note && <small>{note}</small>}
        {error && (
          <small className="cdp-err" role="alert">
            {error}
          </small>
        )}
      </span>
      {children}
    </div>
  );
}

function Stepper({
  text,
  lessLabel,
  moreLabel,
  canLess,
  canMore = true,
  busy,
  onStep,
}: {
  text: string;
  lessLabel: string;
  moreLabel: string;
  canLess: boolean;
  canMore?: boolean;
  busy: boolean;
  onStep: (step: -1 | 1) => void;
}) {
  return (
    <span className="cpg-step" aria-busy={busy || undefined}>
      <button type="button" aria-label={lessLabel} disabled={!canLess || busy} onClick={() => onStep(-1)}>
        <Minus aria-hidden="true" />
      </button>
      <b aria-live="polite">{text}</b>
      <button type="button" aria-label={moreLabel} disabled={!canMore || busy} onClick={() => onStep(1)}>
        <Plus aria-hidden="true" />
      </button>
    </span>
  );
}

function OptionRow({
  group,
  option,
  flavor,
  catalog,
}: {
  group: ModifierGroup;
  option: Modifier;
  flavor: boolean;
  catalog: CatalogActions;
}) {
  const { t } = useTranslation();
  const target = { entity: "modifier" as const, id: option.id, groupId: group.id, name: option.name };
  const error = catalog.errorOf("modifier", option.id, "active");
  return (
    <li className={`cpg-opt${flavor ? " has-ph" : ""}${option.isActive ? "" : " is-off"}`}>
      {flavor &&
        (option.imageUrl ? (
          <span className="cpg-ph is-sm">
            <img src={option.imageUrl} alt="" loading="lazy" decoding="async" />
          </span>
        ) : (
          <span className="cpg-ph is-sm is-plain" aria-hidden="true" />
        ))}
      <span className="cpg-opt-t">
        <b>{option.name}</b>
        {flavor && option.description && <small>{option.description}</small>}
        {error && (
          <small className="cdp-err" role="alert">
            {error}
          </small>
        )}
      </span>
      <MoneyField
        value={option.priceCents}
        label={t(flavor ? "cardapio.pagina.flavors.priceOf" : "cardapio.complementos.priceOf", { name: option.name })}
        error={catalog.errorOf("modifier", option.id, "price")}
        busy={catalog.isPending(option.id)}
        refuseZero={flavor}
        flow
        onCommit={(priceCents) =>
          catalog.patch(
            target,
            { priceCents: option.priceCents },
            { priceCents },
            "price",
            flavor
              ? { key: "cardapio.history.flavorPrice", params: { name: option.name, column: group.name } }
              : { key: "cardapio.history.optionPrice", params: { name: option.name } },
          )
        }
      />
      <Switch
        checked={option.isActive}
        label={t(option.isActive ? "cardapio.complementos.optionOn" : "cardapio.complementos.optionOff", { name: option.name })}
        busy={catalog.isPending(option.id)}
        onChange={(isActive) =>
          void catalog.patch(target, { isActive: option.isActive }, { isActive }, "active", {
            key: flavor
              ? isActive
                ? "cardapio.pagina.history.flavorOn"
                : "cardapio.pagina.history.flavorOff"
              : isActive
                ? "cardapio.history.optionOn"
                : "cardapio.history.optionOff",
            params: { name: option.name },
          })
        }
      />
    </li>
  );
}

function AddOption({ group, flavor, pagina }: { group: ModifierGroup; flavor: boolean; pagina: PaginaActions }) {
  const { t } = useTranslation();
  const errorId = useId();
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const busy = pagina.isBusy(`option:${group.id}`);

  async function add() {
    const clean = name.trim();
    if (clean.length < 2) {
      setError(t("cardapio.textShort", { count: 2 }));
      return;
    }
    let cents = 0;
    if (price.trim() || flavor) {
      const parsed = parseMoneyTyped(price);
      if (!parsed.ok) {
        setError(t(moneyErrorKey(parsed.code)));
        return;
      }
      cents = parsed.cents;
    }
    if (flavor && !(cents > 0)) {
      setError(t("cardapio.pagina.flavors.needPrice"));
      return;
    }
    setError(null);
    const result = await pagina.addOption(group, clean, cents, flavor);
    if (result.ok) {
      setName("");
      setPrice("");
    } else if (result.error) setError(result.error);
  }

  const onKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") void add();
  };
  return (
    <div className="cpg-add-opt">
      <input
        className="cdp-inp"
        type="text"
        value={name}
        disabled={busy}
        aria-label={t(flavor ? "cardapio.pagina.flavors.newName" : "cardapio.pagina.choices.newName")}
        placeholder={t(flavor ? "cardapio.pagina.flavors.newHint" : "cardapio.pagina.choices.newHint")}
        aria-describedby={error ? errorId : undefined}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={onKey}
      />
      <input
        className="cdp-inp cpg-num"
        type="text"
        inputMode="decimal"
        value={price}
        disabled={busy}
        aria-label={t(flavor ? "cardapio.pagina.flavors.newPrice" : "cardapio.pagina.choices.newPrice")}
        placeholder={t("cardapio.pagina.pricePlaceholder")}
        onChange={(event) => setPrice(event.target.value)}
        onKeyDown={onKey}
      />
      <button type="button" className="cdp-btn is-pri" disabled={busy} aria-busy={busy || undefined} onClick={() => void add()}>
        {t(flavor ? "cardapio.pagina.flavors.add" : "cardapio.pagina.choices.add")}
      </button>
      {error && (
        <small id={errorId} className="cdp-err cpg-wide" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}

/** "Usado tambem em X e Y": o grupo vale para mais de um produto. */
function SharedNote({ group, product, data }: { group: ModifierGroup; product: Product; data: CardapioData }) {
  const { t } = useTranslation();
  const others = usedBy(group.id, data.allProducts).filter((item) => item.id !== product.id && item.isActive);
  if (!others.length) return null;
  const names = others.slice(0, 3).map((item) => item.name);
  return (
    <p className="cpg-note">
      {others.length > names.length
        ? t("cardapio.pagina.shared", { list: names.join(", "), count: others.length - names.length })
        : t("cardapio.pagina.sharedOnly", { list: names.join(", ") })}
    </p>
  );
}

function Flavors({
  product,
  group,
  data,
  actions,
  catalog,
  pagina,
  initialQuery,
}: {
  product: Product;
  group: ModifierGroup;
  data: CardapioData;
  actions: CardapioActions;
  catalog: CatalogActions;
  pagina: PaginaActions;
  initialQuery: string;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState(initialQuery);
  const [showAll, setShowAll] = useState(false);
  const [rule, setRule] = useState<ReajusteRule | null>(null);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [ruleLeft, setRuleLeft] = useState<string | null>(null);
  const { list, matched } = shownFlavors(group.modifiers, query, showAll);
  const paused = group.modifiers.filter((option) => !option.isActive).length;
  const linked = (product.modifierGroups ?? [])
    .map((link) => data.groupsById.get(link.modifierGroup?.id ?? link.modifierGroupId))
    .filter((item): item is ModifierGroup => Boolean(item));
  const halvesOn = product.builderKind === "HALF_AND_HALF";
  const canHalves = halvesCheck(linked, "HALF_AND_HALF", product.builderKind, linked.length).ready || halvesOn;
  const first = [...group.modifiers].sort((left, right) => left.sortOrder - right.sortOrder)[0];
  const counts = [
    list.length < matched ? t("cardapio.pagina.flavors.showing", { shown: list.length, total: matched }) : null,
    paused ? t("cardapio.pagina.flavors.paused", { count: paused }) : t("cardapio.pagina.flavors.allSelling"),
  ].filter(Boolean);

  async function applyRule() {
    if (!rule || applying) return;
    // Valor que nao se le nao fecha calado: diz o que digitar.
    if (!(ruleAmount(rule.value) > 0)) {
      setRuleError(t("cardapio.pagina.flavors.ruleBad"));
      return;
    }
    const items: CatalogItem[] = [];
    for (const option of group.modifiers) {
      const next = newPrice(option.priceCents, rule);
      if (!(next > 0)) {
        setRuleError(t("cardapio.pagina.flavors.ruleZero", { name: option.name }));
        return;
      }
      if (next !== option.priceCents)
        items.push({
          entity: "modifier",
          id: option.id,
          groupId: group.id,
          name: option.name,
          before: { priceCents: option.priceCents },
          after: { priceCents: next },
        });
    }
    if (!items.length) {
      setRule(null);
      return;
    }
    setRuleError(null);
    setApplying(true);
    const result = await catalog.patchMany(items, { key: "cardapio.history.flavorReajuste", params: { column: group.name } });
    setApplying(false);
    if (!result) {
      setRuleError(t("cardapio.pagina.flavors.ruleBusy"));
      return;
    }
    // Deu certo em parte: o painel FECHA. Repetir a mesma regra subiria de
    // novo quem ja mudou (a conta parte do preco atual); quem faltou e
    // acertado na lista.
    setRule(null);
    setRuleLeft(result.failed.length ? t("cardapio.pagina.flavors.ruleFailed", { names: result.names }) : null);
  }

  return (
    <section className="cpg-block">
      <h4 className="cpg-h">
        {t("cardapio.pagina.flavors.title", { count: group.modifiers.length })}
        <small>{counts.join(" · ")}</small>
      </h4>
      <p className="cpg-sub">{t("cardapio.pagina.flavors.help")}</p>
      <SharedNote group={group} product={product} data={data} />
      <Rule
        title={t("cardapio.pagina.flavors.halves")}
        note={t(!canHalves ? "cardapio.pizza.needHalvesShort" : halvesOn ? "cardapio.pagina.flavors.halvesOn" : "cardapio.pagina.flavors.halvesOff")}
        error={actions.errorOf(product.id, "builder")}
      >
        <Switch
          checked={halvesOn}
          text={t(halvesOn ? "cardapio.pagina.yes" : "cardapio.pagina.no")}
          label={t("cardapio.pagina.flavors.halves")}
          disabled={!canHalves}
          busy={actions.isPending(product.id)}
          onChange={(next) => void actions.setBuilderKind(product, next ? "HALF_AND_HALF" : "NONE")}
        />
      </Rule>
      <button
        type="button"
        className="cdp-btn cpg-start"
        aria-expanded={rule !== null}
        onClick={() => {
          setRuleError(null);
          setRuleLeft(null);
          setRule(rule ? null : DEFAULT_RULE);
        }}
      >
        {t(rule ? "cardapio.pagina.close" : "cardapio.pagina.flavors.ruleOpen")}
      </button>
      {ruleLeft && (
        <small className="cdp-err" role="alert">
          {ruleLeft}
        </small>
      )}
      {rule && (
        <div className="cpg-rule cpg-mass">
          <Seg
            label={t("cardapio.pagina.flavors.ruleSign")}
            value={rule.sign}
            onChange={(sign) => setRule({ ...rule, sign })}
            options={[
              { value: "+", label: t("cardapio.pagina.flavors.ruleUp") },
              { value: "-", label: t("cardapio.pagina.flavors.ruleDown") },
            ]}
          />
          <input
            className="cdp-inp cpg-num"
            type="text"
            inputMode="decimal"
            value={rule.value}
            aria-label={t("cardapio.pagina.flavors.ruleValue")}
            onChange={(event) => setRule({ ...rule, value: event.target.value })}
          />
          <Seg
            label={t("cardapio.pagina.flavors.ruleMode")}
            value={rule.mode}
            onChange={(mode) => setRule({ ...rule, mode })}
            options={[
              { value: "pct", label: t("cardapio.pagina.flavors.rulePct") },
              { value: "abs", label: t("cardapio.pagina.flavors.ruleAbs") },
            ]}
          />
          <span className="cpg-rule-t">
            {first && (
              <small>
                {t("cardapio.pagina.flavors.ruleExample", {
                  name: first.name,
                  from: formatMoney(first.priceCents),
                  to: formatMoney(newPrice(first.priceCents, rule)),
                })}
              </small>
            )}
            {ruleError && (
              <small className="cdp-err" role="alert">
                {ruleError}
              </small>
            )}
          </span>
          <button type="button" className="cdp-btn is-pri" disabled={applying} aria-busy={applying || undefined} onClick={() => void applyRule()}>
            {t("cardapio.pagina.flavors.ruleApply", { count: group.modifiers.length })}
          </button>
        </div>
      )}
      <input
        className="cdp-inp"
        type="search"
        value={query}
        aria-label={t("cardapio.pagina.flavors.search")}
        placeholder={t("cardapio.pagina.flavors.search")}
        onChange={(event) => setQuery(event.target.value)}
      />
      <ul className="cpg-opts">
        {list.map((option) => (
          <OptionRow key={option.id} group={group} option={option} flavor catalog={catalog} />
        ))}
      </ul>
      {matched === 0 && <p className="cpg-note">{t("cardapio.pagina.flavors.none")}</p>}
      {list.length < matched && (
        <button type="button" className="cdp-btn" onClick={() => setShowAll(true)}>
          {t("cardapio.pagina.flavors.showAll", { count: matched })}
        </button>
      )}
      {showAll && !query.trim() && matched > FLAVORS_SHORT && (
        <button type="button" className="cdp-btn" onClick={() => setShowAll(false)}>
          {t("cardapio.pagina.flavors.showLess", { count: FLAVORS_SHORT })}
        </button>
      )}
      <AddOption group={group} flavor pagina={pagina} />
    </section>
  );
}

function Choice({
  group,
  product,
  data,
  catalog,
  pagina,
  open,
  onToggle,
}: {
  group: ModifierGroup;
  product: Product;
  data: CardapioData;
  catalog: CatalogActions;
  pagina: PaginaActions;
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const target = { entity: "group" as const, id: group.id, name: group.name };
  const label: Label = { key: "cardapio.history.groupRules", params: { name: group.name } };
  const rule = ruleOf(group);
  const busy = catalog.isPending(group.id);
  const standard = (group.builderRole ?? "STANDARD") === "STANDARD";
  const options = useMemo(
    () => [...group.modifiers].sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name)),
    [group.modifiers],
  );
  const floor = Math.max(1, group.minSelected);

  function setRequired(isRequired: boolean) {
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
    void catalog.patch(target, before, change, "required", label);
  }

  function setMax(step: -1 | 1) {
    const value = group.maxSelected + step;
    if (value < floor) return;
    const change: Record<string, unknown> = { maxSelected: value };
    const before: Record<string, unknown> = { maxSelected: group.maxSelected };
    if (value < 2 && group.pricingMode === "MAX_OF_SELECTED") {
      change.pricingMode = "ADDITIVE";
      before.pricingMode = "MAX_OF_SELECTED";
    }
    void catalog.patch(target, before, change, "maxSelected", label);
  }

  return (
    <div className="cpg-choice">
      <div className="cpg-rule is-head">
        <span className="cpg-rule-t">
          <b>{group.name}</b>
          <small>
            {t(rule.key, rule.params)} · {t("cardapio.pagina.choices.options", { count: group.modifiers.length })}
          </small>
        </span>
        <button type="button" className={`cdp-btn${open ? " is-on" : ""}`} aria-expanded={open} onClick={onToggle}>
          {t(open ? "cardapio.pagina.close" : "cardapio.pagina.choices.open")}
        </button>
      </div>
      {open && (
        <div className="cpg-choice-in">
          <SharedNote group={group} product={product} data={data} />
          {standard ? (
            <div className="cpg-rules">
              <Rule
                title={t("cardapio.pagina.choices.required")}
                note={t(group.isRequired ? "cardapio.pagina.choices.requiredOn" : "cardapio.pagina.choices.requiredOff")}
                error={catalog.errorOf("group", group.id, "required")}
              >
                <Switch
                  checked={group.isRequired}
                  text={t(group.isRequired ? "cardapio.pagina.yes" : "cardapio.pagina.no")}
                  label={t("cardapio.pagina.choices.required")}
                  busy={busy}
                  onChange={setRequired}
                />
              </Rule>
              <Rule
                title={t("cardapio.pagina.choices.max")}
                note={t("cardapio.pagina.choices.maxNote")}
                error={catalog.errorOf("group", group.id, "maxSelected")}
              >
                <Stepper
                  text={t("cardapio.pagina.choices.options", { count: group.maxSelected })}
                  lessLabel={t("cardapio.pagina.choices.maxLess")}
                  moreLabel={t("cardapio.pagina.choices.maxMore")}
                  canLess={group.maxSelected > floor}
                  canMore={group.maxSelected < 20}
                  busy={busy}
                  onStep={setMax}
                />
              </Rule>
            </div>
          ) : (
            <p className="cpg-note">{t("cardapio.pagina.choices.fixedRules")}</p>
          )}
          <ul className="cpg-opts">
            {options.map((option) => (
              <OptionRow key={option.id} group={group} option={option} flavor={false} catalog={catalog} />
            ))}
          </ul>
          <AddOption group={group} flavor={false} pagina={pagina} />
        </div>
      )}
    </div>
  );
}

/** O preco de antes (riscado na loja): vazio limpa; precisa ser maior que o preco. */
function BeforeField({ product, actions }: { product: Product; actions: CardapioActions }) {
  const { t } = useTranslation();
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const current = product.compareAtCents ?? null;
  const shown = draft ?? (current ? formatMoney(current) : "");

  async function commit() {
    if (draft === null) return;
    const text = draft.trim();
    let next: number | null = null;
    if (text) {
      const parsed = parseMoneyTyped(text);
      if (!parsed.ok) {
        setInvalid(t(moneyErrorKey(parsed.code)));
        return;
      }
      next = parsed.cents > 0 ? parsed.cents : null;
    }
    if (next !== null && next <= product.priceCents) {
      setInvalid(t("cardapio.pagina.more.beforeLow"));
      return;
    }
    setInvalid(null);
    setDraft(null);
    if (next === current) return;
    await actions.setField(product, "before", { compareAtCents: next }, { key: "cardapio.pagina.history.before", params: { name: product.name } });
  }

  const message = invalid ?? actions.errorOf(product.id, "before");
  return (
    <>
      <input
        className="cdp-inp cpg-num"
        type="text"
        inputMode="decimal"
        value={shown}
        disabled={actions.isPending(product.id)}
        aria-label={t("cardapio.pagina.more.before")}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? errorId : undefined}
        placeholder={t("cardapio.pagina.more.beforeHint")}
        onFocus={() => setDraft((value) => value ?? (current ? formatMoney(current) : ""))}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      {message && (
        <small id={errorId} className="cdp-err" role="alert">
          {message}
        </small>
      )}
    </>
  );
}

/** O produto que acabou de trocar de categoria (o miolo dele monta de novo na outra secao). */
let carry: string | null = null;
const ATTACH_TRIES = 20;
const ATTACH_WAIT_MS = 300;

export default function ProdutoAberto({
  product,
  view,
  data,
  actions,
  catalog,
  pagina,
  visibleIds,
  canMove,
  initialFlavorQuery,
  onClose,
  onHold,
  onOpenProduct,
}: ProdutoAbertoProps) {
  const { t } = useTranslation();
  // Trocar a categoria leva a linha para outra secao e o miolo monta de novo:
  // "Mais opcoes" continua aberto e o foco volta ao campo da categoria.
  // So vale para o miolo que NASCE depois da troca (o de antes ainda renderiza
  // uma vez com a marca posta e nao pode consumi-la).
  const [carried] = useState(() => carry === product.id);
  const [more, setMore] = useState(carried);
  const categoryRef = useRef<HTMLSelectElement | null>(null);
  const refocus = useRef(carried);
  useEffect(() => {
    if (carried) carry = null;
  }, [carried]);
  const [attaching, setAttaching] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [photoError, setPhotoError] = useState<ShortErrorKind | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [footError, setFootError] = useState<string | null>(null);
  const busy = actions.isPending(product.id);
  const latest = useRef(product);
  latest.current = product;
  const live = useRef(actions);
  live.current = actions;
  // O campo fica travado enquanto a troca grava: o foco volta quando destrava.
  useEffect(() => {
    if (!refocus.current || busy) return;
    refocus.current = false;
    categoryRef.current?.focus({ preventScroll: true });
  }, [busy]);
  const holding = photoBusy || attaching;
  useEffect(() => {
    onHold(holding);
    return () => onHold(false);
  }, [holding, onHold]);

  /**
   * A foto ja subiu: liga ao produto. Se o produto esta gravando outra coisa
   * (nome, preco), espera a vez em vez de perder a foto calado; se nao der,
   * diz que nao salvou.
   */
  async function attachPhoto(url: string) {
    setAttaching(true);
    try {
      for (let attempt = 0; attempt < ATTACH_TRIES; attempt++) {
        if (!live.current.isPending(latest.current.id) && (await live.current.setImage(latest.current, url))) return;
        await new Promise((resolve) => window.setTimeout(resolve, ATTACH_WAIT_MS));
        // O servidor recusou: a frase dele ja esta embaixo da foto; nao insiste.
        if (live.current.errorOf(latest.current.id, "image")) return;
      }
      setPhotoError("other");
    } finally {
      setAttaching(false);
    }
  }
  const flavorGroup = priceGroupOf(product, data.groupsById);
  const choices = (product.modifierGroups ?? [])
    .map((link, index) => ({ link, index }))
    .sort((left, right) => (left.link.sortOrder ?? 0) - (right.link.sortOrder ?? 0) || left.index - right.index)
    .map(({ link }) => data.groupsById.get(link.modifierGroup?.id ?? link.modifierGroupId))
    .filter((group): group is ModifierGroup => Boolean(group) && group?.id !== flavorGroup?.id);
  const stations = data.stations.filter((station) => station.isActive || station.id === product.kitchenStationId);
  const categories = useMemo(() => {
    const scoped = sortCategories(data.categories);
    const own = product.category && !scoped.some((category) => category.id === product.categoryId) ? [product.category] : [];
    return [...scoped, ...own];
  }, [data.categories, product.category, product.categoryId]);
  const position = visibleIds.indexOf(product.id);
  const prep = product.preparationTimeMinutes ?? 0;
  const moving = pagina.isBusy(`move:${product.categoryId ?? ""}`);
  const copying = pagina.isBusy(`copy:${product.id}`);
  const field = (key: string, params: Record<string, string | number> = {}): Label => ({
    key: `cardapio.pagina.history.${key}`,
    params: { name: product.name, ...params },
  });

  async function move(step: -1 | 1) {
    setFootError(null);
    const result = await pagina.move(product, visibleIds, step);
    if (!result.ok && result.error) setFootError(result.error);
  }

  async function copy() {
    setFootError(null);
    const result = await pagina.duplicate(product, t("cardapio.pagina.copyName", { name: product.name }));
    if (result.ok && result.value.complete) onOpenProduct(result.value.productId);
    else if (result.ok) setFootError(t("cardapio.pagina.foot.copyPartial"));
    else if (result.error) setFootError(result.error);
  }

  async function remove() {
    const done = await actions.setActive(product, false);
    setAsking(false);
    if (done) onClose();
  }

  return (
    <div className="cpg-in">
      <section className="cpg-block cpg-basic">
        <div className="cpg-photo">
          {product.imageUrl ? (
            <span className="cpg-ph is-lg">
              <img src={product.imageUrl} alt="" decoding="async" />
            </span>
          ) : (
            <span className="cpg-ph is-lg is-empty">{t("cardapio.row.noPhoto")}</span>
          )}
          <Suspense fallback={<span className="cdp-btn" aria-hidden="true" />}>
            <PhotoUploadLazy
              label={t(product.imageUrl ? "cardapio.pagina.photo.change" : "cardapio.pagina.photo.send")}
              ariaLabel={t("cardapio.pagina.photo.aria", { name: product.name })}
              disabled={busy || holding}
              onUploaded={(url) => void attachPhoto(url)}
              onError={setPhotoError}
              onBusyChange={setPhotoBusy}
            />
          </Suspense>
          {(photoError || actions.errorOf(product.id, "image")) && (
            <small className="cdp-err" role="alert">
              {photoError ? t(shortErrorKey(photoError)) : actions.errorOf(product.id, "image")}
            </small>
          )}
        </div>
        <div className="cpg-fields">
          <label className="cpg-f cpg-wide">
            <span className="cpg-lb">{t("cardapio.pagina.name")}</span>
            <TextCommit
              value={product.name}
              label={t("cardapio.pagina.name")}
              placeholder={t("cardapio.pagina.nameHint")}
              grow
              maxLength={120}
              disabled={busy}
              error={actions.errorOf(product.id, "name")}
              onCommit={(name) => actions.setField(product, "name", { name }, field("name", { from: product.name, to: name }))}
            />
          </label>
          <label className="cpg-f cpg-wide">
            <span className="cpg-lb">{t("cardapio.pagina.description")}</span>
            <TextCommit
              value={product.description ?? ""}
              label={t("cardapio.pagina.description")}
              placeholder={t("cardapio.pagina.descriptionHint")}
              multiline
              allowEmpty
              maxLength={500}
              disabled={busy}
              error={actions.errorOf(product.id, "description")}
              onCommit={(description) =>
                description
                  ? actions.setDescription(product, description)
                  : actions.setField(product, "description", { description: null }, { key: "cardapio.history.description", params: { name: product.name } })
              }
            />
          </label>
          {flavorGroup ? (
            <p className="cpg-note cpg-wide">{t("cardapio.pagina.priceByFlavor")}</p>
          ) : (
            <div className="cpg-f">
              <span className="cpg-lb">{t("cardapio.pagina.price")}</span>
              <MoneyField
                value={product.priceCents}
                label={t("cardapio.produtos.priceLabel", { name: product.name })}
                error={actions.errorOf(product.id, "price")}
                busy={busy}
                refuseZero
                onCommit={(cents) => actions.setPrice(product, cents)}
              />
            </div>
          )}
          {view?.state?.state === "BLOCKED" && <p className="cpg-note is-warn cpg-wide">{t("cardapio.pagina.blocked")}</p>}
        </div>
      </section>

      {flavorGroup && (
        <Flavors
          product={product}
          group={flavorGroup}
          data={data}
          actions={actions}
          catalog={catalog}
          pagina={pagina}
          initialQuery={initialFlavorQuery}
        />
      )}

      {choices.length > 0 && (
        <section className="cpg-block">
          <h4 className="cpg-h">{t("cardapio.pagina.choices.title")}</h4>
          {choices.map((group) => (
            <Choice
              key={group.id}
              group={group}
              product={product}
              data={data}
              catalog={catalog}
              pagina={pagina}
              open={openGroup === group.id}
              onToggle={() => setOpenGroup(openGroup === group.id ? null : group.id)}
            />
          ))}
        </section>
      )}

      <section className="cpg-block">
        <button type="button" className="cdp-btn cpg-start" aria-expanded={more} onClick={() => setMore(!more)}>
          {t(more ? "cardapio.pagina.more.close" : "cardapio.pagina.more.open")}
        </button>
        {more && (
          <div className="cpg-fields cpg-more">
            <div className="cpg-f">
              <span className="cpg-lb">{t("cardapio.pagina.more.station")}</span>
              {stations.length > 0 && stations.length <= 3 ? (
                <Seg
                  label={t("cardapio.pagina.more.station")}
                  value={product.kitchenStationId ?? ""}
                  onChange={(id) => {
                    if (id !== (product.kitchenStationId ?? ""))
                      void actions.setField(product, "station", { kitchenStationId: id || null }, field("station"));
                  }}
                  options={stations.map((station) => ({ value: station.id, label: station.name }))}
                />
              ) : (
                <span className="cpg-sel">
                  <select
                    className="cdp-inp"
                    aria-label={t("cardapio.pagina.more.station")}
                    value={product.kitchenStationId ?? ""}
                    disabled={busy}
                    onChange={(event) =>
                      void actions.setField(product, "station", { kitchenStationId: event.target.value || null }, field("station"))
                    }
                  >
                    <option value="">{t("cardapio.pagina.more.stationDefault")}</option>
                    {stations.map((station) => (
                      <option key={station.id} value={station.id}>
                        {station.name}
                      </option>
                    ))}
                  </select>
                </span>
              )}
              {actions.errorOf(product.id, "station") && (
                <small className="cdp-err" role="alert">
                  {actions.errorOf(product.id, "station")}
                </small>
              )}
            </div>
            <div className="cpg-f">
              <span className="cpg-lb">{t("cardapio.pagina.more.prep")}</span>
              <Stepper
                text={prep > 0 ? t("cardapio.pagina.more.minutes", { count: prep }) : t("cardapio.pagina.more.noPrep")}
                lessLabel={t("cardapio.pagina.more.prepLess")}
                moreLabel={t("cardapio.pagina.more.prepMore")}
                canLess={prep > 0}
                canMore={prep < 240}
                busy={busy}
                onStep={(step) => {
                  const next = Math.max(0, prep + step * 5);
                  void actions.setField(product, "prep", { preparationTimeMinutes: next > 0 ? next : null }, field("prep"));
                }}
              />
              {actions.errorOf(product.id, "prep") && (
                <small className="cdp-err" role="alert">
                  {actions.errorOf(product.id, "prep")}
                </small>
              )}
            </div>
            {product.compareAtCents !== undefined && !flavorGroup && (
              <div className="cpg-f">
                <span className="cpg-lb">{t("cardapio.pagina.more.before")}</span>
                <BeforeField product={product} actions={actions} />
              </div>
            )}
            <div className="cpg-f">
              <span className="cpg-lb">{t("cardapio.pagina.more.category")}</span>
              <span className="cpg-sel">
                <select
                  className="cdp-inp"
                  aria-label={t("cardapio.pagina.more.category")}
                  ref={categoryRef}
                  value={product.categoryId ?? ""}
                  disabled={busy}
                  onChange={(event) => {
                    carry = product.id;
                    void actions.setField(product, "category", { categoryId: event.target.value || null }, field("category")).then((ok) => {
                      if (!ok && carry === product.id) carry = null;
                    });
                  }}
                >
                  {!product.categoryId && <option value="">{t("cardapio.pagina.noCategory")}</option>}
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </span>
              {actions.errorOf(product.id, "category") && (
                <small className="cdp-err" role="alert">
                  {actions.errorOf(product.id, "category")}
                </small>
              )}
            </div>
            <div className="cpg-f">
              <span className="cpg-lb">{t("cardapio.pagina.more.position")}</span>
              <span className="cpg-duo">
                <button type="button" className="cdp-btn" disabled={!canMove || moving || position <= 0} onClick={() => void move(-1)}>
                  <ArrowUp aria-hidden="true" />
                  {t("cardapio.pagina.more.up")}
                </button>
                <button
                  type="button"
                  className="cdp-btn"
                  disabled={!canMove || moving || position < 0 || position >= visibleIds.length - 1}
                  onClick={() => void move(1)}
                >
                  <ArrowDown aria-hidden="true" />
                  {t("cardapio.pagina.more.down")}
                </button>
              </span>
              {!canMove && <small className="cpg-hint">{t("cardapio.pagina.more.positionFiltered")}</small>}
            </div>
          </div>
        )}
      </section>

      <footer className="cpg-foot">
        <span className={`cpg-foot-n${asking ? " is-strong" : ""}`}>
          {asking ? t("cardapio.pagina.foot.ask", { name: product.name }) : t("cardapio.pagina.foot.saved")}
          {(footError || actions.errorOf(product.id, "active")) && (
            <small className="cdp-err" role="alert">
              {footError ?? actions.errorOf(product.id, "active")}
            </small>
          )}
        </span>
        <span className="cpg-foot-b">
          {asking ? (
            <>
              <button type="button" className="cdp-btn" onClick={() => setAsking(false)}>
                {t("cardapio.pagina.foot.keep")}
              </button>
              <button type="button" className="cdp-btn is-pri" disabled={busy} onClick={() => void remove()}>
                {t("cardapio.pagina.foot.confirm")}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="cdp-btn is-ghost cpg-under" onClick={() => setAsking(true)}>
                {t("cardapio.pagina.foot.remove")}
              </button>
              <button type="button" className="cdp-btn" disabled={copying} aria-busy={copying || undefined} onClick={() => void copy()}>
                {t("cardapio.pagina.foot.copy")}
              </button>
              <button type="button" className="cdp-btn is-pri" onClick={onClose}>
                {t("cardapio.pagina.foot.done")}
              </button>
            </>
          )}
        </span>
      </footer>
    </div>
  );
}
