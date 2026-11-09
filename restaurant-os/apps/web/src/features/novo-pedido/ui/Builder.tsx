import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Minus, Plus, RotateCcw, Search, Trash2, Loader2 } from "lucide-react";
import { api, type Modifier, type ModifierGroup, type Product } from "../../../lib/api";
import { useNp, type BuildState } from "../np-context";
import { clamp, useBox } from "../hooks/use-box";
import {
  activeOptions,
  blockedGroups,
  buildMissing,
  builderGroups,
  choicesOf,
  countIn,
  groupMax,
  groupMin,
  groupStyle,
  MAX_PER_OPTION,
  minPizzaPrice,
  newPizza,
  pickFlavor,
  pickOption,
  picksFromChoices,
  pizzaFromChoices,
  pizzaGroups,
  setHalf,
  unitPrice,
  type BuildMissing,
} from "../model/builder-model";
import { fold } from "../model/catalog-model";
import { Money, Pager } from "./bits";
import { roveKeys } from "./rove";

/*
 * A MONTAGEM DO ITEM, no lugar do cardapio (nunca modal sobre modal).
 *
 * - Grupos paginados pela altura medida; a divisao fica FIXA enquanto a
 *   montagem esta aberta neste tamanho (escolher nunca muda grupo de pagina,
 *   R2). Nas paginas seguintes, o que ja foi escolhido aparece numa linha.
 * - A trava de 350 ms vale so na abertura (o 2o toque de um toque duplo no
 *   produto nao escolhe a 1a opcao) e da sinal no proprio botao (B-5).
 * - Pizza: tamanho, inteira ou meio a meio, sabores (cobra o mais caro, #512)
 *   e os outros grupos (borda) embaixo.
 *
 * Comentario sem acento (catraca de i18n).
 */

const OPEN_GUARD_MS = 350;
const EARLIER_H = 40;

function nudge(target: HTMLElement) {
  target.classList.remove("np-nudge");
  void target.offsetWidth;
  target.classList.add("np-nudge");
  window.setTimeout(() => target.classList.remove("np-nudge"), 260);
}

/**
 * Quando as opcoes da montagem aberta apareceram NA TELA (depois da pintura,
 * nao do pedido de abrir nem da carga do detalhe). Antes disso, infinito.
 */
let paintedAt = Number.POSITIVE_INFINITY;

/** O toque chegou cedo demais depois de abrir: nao vale, e diz que nao valeu. */
function guarded(_build: BuildState, event: MouseEvent<HTMLElement>) {
  if (event.detail === 0) return false;
  if (performance.now() - paintedAt >= OPEN_GUARD_MS) return false;
  nudge(event.currentTarget);
  return true;
}

export function Builder() {
  const np = useNp();
  const { t, ui, setUi } = np;
  const build = ui.build as BuildState;
  const listed = np.productById.get(build.productId);
  const detailQuery = useQuery({
    // A mesma chave do seletor de complementos e do compositor de mesa.
    queryKey: ["product-detail", build.productId],
    queryFn: () => api.product(np.token, build.productId),
  });
  const detail = detailQuery.data ?? null;
  const groups = useMemo(() => builderGroups(detail), [detail]);
  const pizza = useMemo(() => pizzaGroups(detail), [detail]);

  // As escolhas da linha (editar) ou o tamanho-base da pizza entram uma vez.
  useEffect(() => {
    if (!detail || build.seeded) return;
    const line = build.editKey ? np.draft.lines.find((item) => item.key === build.editKey) : null;
    const choices = line?.modifiers ?? [];
    if (pizza) {
      const seeded = line ? pizzaFromChoices(pizza, choices) : newPizza(pizza);
      const others = pizza.others;
      setUi({
        build: {
          ...build,
          seeded: true,
          pizza: seeded.state,
          sizeId: seeded.sizeId,
          picks: line ? picksFromChoices(others, choices) : {},
        },
      });
      return;
    }
    if (!groups.length && !build.editKey) {
      // Produto com grupos todos inativos: nao ha o que escolher.
      setUi({ build: { ...build, seeded: true } });
      np.act.confirmBuild([], detail, null);
      return;
    }
    setUi({ build: { ...build, seeded: true, picks: line ? picksFromChoices(groups, choices) : {} } });
  }, [build, detail, groups, np.act, np.draft.lines, pizza, setUi]);

  const [split, setSplit] = useState<Split | null>(null);
  // A trava de 350 ms conta a partir da pintura das opcoes (dois quadros depois
  // do commit), nunca do pedido de abrir: o detalhe pode chegar depois.
  const shown = Boolean(detail);
  useLayoutEffect(() => {
    if (!shown) return;
    paintedAt = Number.POSITIVE_INFINITY;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        paintedAt = performance.now();
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [shown, build.productId, build.editKey]);
  const confirmRef = useRef<() => void>(() => undefined);
  const addRef = useRef<HTMLButtonElement | null>(null);
  confirmRef.current = () => {
    if (detail) np.act.confirmBuild(groups, detail, addRef.current);
  };
  useLayoutEffect(() => {
    const bridge = np.keys.current;
    if (!bridge) return;
    bridge.confirmBuild = () => confirmRef.current();
    return () => {
      bridge.confirmBuild = undefined;
      bridge.digit = undefined;
    };
  }, [np.keys]);

  const name = detail?.name ?? listed?.name ?? "";
  const back = (
    <button type="button" className="np-link np-back" id="np-build-back" onClick={np.act.cancelBuild}>
      <ChevronLeft size={18} aria-hidden="true" />
      {build.fromConferir ? t("novoPedido.build.backConferir") : t("novoPedido.build.back")}
    </button>
  );

  if (!detail) {
    return (
      <div className="np-build" role="region" aria-label={t("novoPedido.build.region", { name })}>
        <div className="np-build-head">
          {back}
          <h3>{name}</h3>
        </div>
        <div className="np-empty" role={detailQuery.isError ? "alert" : "status"}>
          {detailQuery.isError ? (
            <>
              <AlertTriangle size={28} aria-hidden="true" />
              <span>{t("novoPedido.build.error")}</span>
              <button type="button" className="np-btn" data-v="tonal" onClick={() => void detailQuery.refetch()}>
                <RotateCcw size={18} aria-hidden="true" />
                {t("novoPedido.build.retry")}
              </button>
            </>
          ) : (
            <>
              <Loader2 size={18} className="ndl-spin" aria-hidden="true" />
              <span>{t("novoPedido.build.loading")}</span>
            </>
          )}
        </div>
      </div>
    );
  }

  const blocked = blockedGroups(groups);
  const choices = choicesOf(build.picks, build.pizza, build.sizeId);
  const price = unitPrice(detail, groups, choices) * build.qty;
  const lack = buildMissing(groups, build.picks, build.pizza, build.sizeId);
  const lackText = (item: BuildMissing | null) =>
    !item
      ? ""
      : item.kind === "size"
        ? t("novoPedido.build.missSize")
        : item.kind === "flavor"
          ? item.half === null
            ? t("novoPedido.build.missFlavor")
            : t("novoPedido.build.missHalf", { n: item.half + 1 })
          : item.group.name.toLocaleLowerCase();

  return (
    <div className="np-build" role="region" aria-label={t("novoPedido.build.region", { name })}>
      <div className="np-build-head">
        {back}
        <h3 title={name}>{name}</h3>
        {build.editKey ? (
          <button type="button" className="np-link np-drop" id="np-build-drop" onClick={np.act.dropEdited}>
            <Trash2 size={16} aria-hidden="true" />
            {t("novoPedido.build.drop")}
          </button>
        ) : (
          <small>{pizza ? t("novoPedido.build.from", { price: np.money(minPizzaPrice(detail, groups, pizza)) }) : np.money(detail.priceCents)}</small>
        )}
      </div>
      {blocked.length ? (
        <p className="np-msg" data-tone="warn" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t("novoPedido.build.blocked", { group: blocked[0].name })}</span>
        </p>
      ) : null}
      <div className={`np-build-body${pizza ? " is-pizza" : ""}`}>
        {pizza && build.pizza ? (
          <PizzaBody detail={detail} groups={groups} pizza={pizza} build={build} />
        ) : (
          <GroupsBody groups={groups} build={build} lack={lack} split={split} onSplit={setSplit} />
        )}
      </div>
      <BuildFoot
        build={build}
        lack={lack}
        lackText={lackText(lack)}
        groups={groups}
        price={price}
        pageOf={!pizza && split ? pageMapOf(groups, split.pages) : null}
        addRef={addRef}
        onConfirm={() => confirmRef.current()}
      />
    </div>
  );
}

type Split = { key: string; pages: Array<[number, number]> };

function pageMapOf(groups: ModifierGroup[], pages: Array<[number, number]>) {
  return new Map(
    groups.map((group, index) => [group.id, pages.findIndex(([from, to]) => index >= from && index < to)]),
  );
}

function BuildFoot({
  build,
  lack,
  lackText,
  groups,
  price,
  pageOf,
  addRef,
  onConfirm,
}: {
  build: BuildState;
  lack: BuildMissing | null;
  lackText: string;
  groups: ModifierGroup[];
  price: number;
  pageOf: Map<string, number> | null;
  addRef: RefObject<HTMLButtonElement | null>;
  onConfirm: () => void;
}) {
  const np = useNp();
  const { t, setUi } = np;
  // "Proximo: <grupo>" quando esta pagina esta pronta e o que falta esta noutra.
  let next: { text: string; back: boolean; page: number } | null = null;
  if (lack && lack.kind === "group" && pageOf) {
    const target = pageOf.get(lack.group.id);
    const here = groups.some(
      (group) => pageOf.get(group.id) === build.page && countIn(build.picks, group.id) < groupMin(group),
    );
    if (target !== undefined && target !== build.page && !here) {
      next =
        target < build.page
          ? { text: t("novoPedido.build.prevGroup", { group: lack.group.name }), back: true, page: target }
          : { text: t("novoPedido.build.next", { group: lack.group.name }), back: false, page: target };
    }
  }
  return (
    <div className="np-build-foot">
      <p className="np-falta" role="status" data-ok={lack ? undefined : ""}>
        {lack ? <AlertTriangle size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
        <span className="np-one">
          {lack
            ? t("novoPedido.build.missing", { what: lackText })
            : build.editKey
              ? t("novoPedido.build.readyEdit")
              : t("novoPedido.build.ready")}
        </span>
      </p>
      <span className="np-step" role="group" aria-label={t("novoPedido.build.qty")}>
        <button
          type="button"
          aria-label={t("novoPedido.build.qtyLess")}
          className={build.qty > 1 ? undefined : "np-gone"}
          aria-hidden={build.qty > 1 ? undefined : "true"}
          tabIndex={build.qty > 1 ? 0 : -1}
          onClick={() => build.qty > 1 && setUi({ build: { ...build, qty: build.qty - 1 } })}
        >
          <Minus size={16} aria-hidden="true" />
        </button>
        <span className="np-n">
          <span key={build.qty}>{build.qty}</span>
        </span>
        <button
          type="button"
          aria-label={t("novoPedido.build.qtyMore")}
          onClick={() => setUi({ build: { ...build, qty: Math.min(99, build.qty + 1) } })}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      </span>
      {next ? (
        <button
          type="button"
          id="np-build-add"
          className="np-btn"
          data-v="primary"
          ref={addRef}
          onClick={() => {
            setUi({ build: { ...build, page: next.page } });
            np.act.focus(".np-group:not([hidden]) [data-rv][tabindex='0'], .np-group:not([hidden]) button");
          }}
        >
          {next.back ? <ChevronLeft size={18} aria-hidden="true" /> : null}
          {next.text}
          {next.back ? null : <ChevronRight size={18} aria-hidden="true" />}
        </button>
      ) : (
        <button
          type="button"
          id="np-build-add"
          className="np-btn"
          data-v="primary"
          ref={addRef}
          aria-disabled={lack ? "true" : undefined}
          onClick={onConfirm}
        >
          {build.editKey ? t("novoPedido.build.save") : t("novoPedido.build.add")}
          {" · "}
          <Money text={np.money(price)} />
        </button>
      )}
    </div>
  );
}

/* ---------------------------- grupos comuns ---------------------------- */

function GroupsBody({
  groups,
  build,
  lack,
  split,
  onSplit,
}: {
  groups: ModifierGroup[];
  build: BuildState;
  lack: BuildMissing | null;
  split: Split | null;
  onSplit: (split: Split) => void;
}) {
  const np = useNp();
  const { t, setUi } = np;
  const ref = useRef<HTMLDivElement | null>(null);
  const box = useBox(ref);
  const total = groups.length + (np.itemNotes ? 1 : 0);
  // O campo da observacao conta: quando o recurso chega (ou some), a divisao
  // e medida de novo uma vez; depois fica fixa.
  const key = `${build.productId}|${build.editKey ?? ""}|${Math.round(box.w)}x${Math.round(box.h)}|${total}`;

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !box.w || (split && split.key === key)) return;
    const kids = [...element.children].filter((kid): kid is HTMLElement => kid.hasAttribute("data-pg"));
    kids.forEach((kid) => kid.removeAttribute("hidden"));
    element.setAttribute("data-measure", "");
    const heights = kids.map((kid) => kid.offsetHeight);
    element.removeAttribute("data-measure");
    const gap = Number.parseFloat(getComputedStyle(element).rowGap) || 12;
    const height = element.clientHeight;
    const pages: Array<[number, number]> = [];
    let start = 0;
    let used = 0;
    heights.forEach((h, index) => {
      const limit = pages.length ? height - EARLIER_H : height;
      if (index > start && used + gap + h > limit + 0.5) {
        pages.push([start, index]);
        start = index;
        used = h;
      } else {
        used += (index > start ? gap : 0) + h;
      }
    });
    pages.push([start, kids.length]);
    onSplit({ key, pages });
  });

  const pages = split?.key === key ? split.pages : null;
  const page = pages ? clamp(build.page, 0, pages.length - 1) : 0;
  const pageOfIndex = (index: number) =>
    pages ? pages.findIndex(([from, to]) => index >= from && index < to) : 0;
  const visible = (index: number) => !pages || pageOfIndex(index) === page;

  const missingGroup = build.tried && lack?.kind === "group" ? lack.group.id : null;
  const activeGroup =
    groups.find((group) => visible(groups.indexOf(group)) && countIn(build.picks, group.id) < groupMin(group)) ??
    groups.find((group) => visible(groups.indexOf(group)));

  const pick = (group: ModifierGroup, option: Modifier, delta: number) => {
    const result = pickOption(build.picks, group, option.id, delta);
    setUi({ build: { ...build, picks: result.picks, hint: result.hint ? { kind: "max", groupId: group.id } : null } });
  };

  // Teclas 1-9: escolhem no grupo ativo desta pagina.
  const digitRef = useRef<(n: number) => void>(() => undefined);
  digitRef.current = (n) => {
    if (!activeGroup) return;
    const option = activeOptions(activeGroup)[n - 1];
    if (option) pick(activeGroup, option, 1);
  };
  useLayoutEffect(() => {
    const bridge = np.keys.current;
    if (!bridge) return;
    bridge.digit = (n) => digitRef.current(n);
    bridge.page = (dir) => {
      const current = np.ui.build;
      if (!current || !pagesRef.current) return;
      setUi({ build: { ...current, page: clamp(current.page + dir, 0, pagesRef.current.length - 1) } });
    };
  });
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  const earlier: string[] = [];
  if (pages && page > 0) {
    groups.forEach((group, index) => {
      if (pageOfIndex(index) >= page) return;
      for (const option of group.modifiers) {
        const qty = build.picks[group.id]?.[option.id];
        if (qty) earlier.push(qty > 1 ? `${qty}x ${option.name}` : option.name);
      }
    });
  }

  return (
    <div className="np-build-col">
      {pages && page > 0 ? (
        <p className="np-earlier">
          <Check size={16} aria-hidden="true" />
          <span className="np-tx">{earlier.join(" · ")}</span>
          <button type="button" className="np-link" onClick={() => setUi({ build: { ...build, page: 0 } })}>
            {t("novoPedido.build.earlierChange")}
          </button>
        </p>
      ) : null}
      <div className="np-build-groups" ref={ref}>
        {groups.map((group, index) => {
          const count = countIn(build.picks, group.id);
          const min = groupMin(group);
          const max = groupMax(group);
          const style = groupStyle(group);
          const status =
            build.hint?.kind === "max" && build.hint.groupId === group.id
              ? t("novoPedido.build.maxHint", { max, count })
              : min > 0
                ? count >= min
                  ? t("novoPedido.build.chosen")
                  : t("novoPedido.build.required", { count: min })
                : max < Number.MAX_SAFE_INTEGER
                  ? t("novoPedido.build.optional", { count: max })
                  : t("novoPedido.build.optionalAny");
          const options = activeOptions(group);
          const selectedIndex = Math.max(0, options.findIndex((option) => build.picks[group.id]?.[option.id]));
          const showDigits = activeGroup?.id === group.id;
          return (
            <section
              key={group.id}
              className="np-group"
              data-pg=""
              hidden={!visible(index)}
              data-miss={missingGroup === group.id ? "" : undefined}
              role="group"
              aria-labelledby={`np-g-${group.id}`}
            >
              <h4 className="np-sec-h" id={`np-g-${group.id}`}>
                <span className="np-gname">{group.name}</span>
                <small className={min > 0 && count < min ? "np-req" : undefined}>
                  {status}
                  {max > 1 && max < Number.MAX_SAFE_INTEGER && !(build.hint?.kind === "max" && build.hint.groupId === group.id)
                    ? ` · ${t("novoPedido.build.counter", { count, max })}`
                    : ""}
                </small>
              </h4>
              {style === "stepper" ? (
                <div className="np-qopts">
                  {options.map((option, optionIndex) => {
                    const qty = build.picks[group.id]?.[option.id] ?? 0;
                    return (
                      <div key={option.id} className="np-qopt" data-on={qty ? "" : undefined}>
                        <div className="np-tx">
                          <b>{option.name}</b>
                          <small>{option.priceCents ? t("novoPedido.build.extra", { price: np.money(option.priceCents) }) : t("novoPedido.build.included")}</small>
                        </div>
                        <span className="np-step">
                          <button
                            type="button"
                            className={qty ? undefined : "np-gone"}
                            aria-hidden={qty ? undefined : "true"}
                            tabIndex={qty ? 0 : -1}
                            aria-label={t("novoPedido.build.less", { name: option.name })}
                            onClick={(event) => !guarded(build, event) && pick(group, option, -1)}
                          >
                            <Minus size={16} aria-hidden="true" />
                          </button>
                          <span className="np-n" aria-hidden={qty ? undefined : "true"}>
                            <span key={qty}>{qty || ""}</span>
                          </span>
                          <button
                            type="button"
                            data-first={index === 0 && optionIndex === 0 ? "" : undefined}
                            aria-label={t("novoPedido.build.more", { name: option.name })}
                            aria-disabled={count >= max || qty >= MAX_PER_OPTION ? "true" : undefined}
                            onClick={(event) => !guarded(build, event) && pick(group, option, 1)}
                          >
                            <Plus size={16} aria-hidden="true" />
                          </button>
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div
                  className="np-opts"
                  role={style === "radio" ? "radiogroup" : "group"}
                  onKeyDown={(event) => roveKeys(event, 1)}
                >
                  {options.map((option, optionIndex) => {
                    const on = Boolean(build.picks[group.id]?.[option.id]);
                    return (
                      <button
                        type="button"
                        key={option.id}
                        className="np-chip"
                        data-rv=""
                        tabIndex={optionIndex === selectedIndex ? 0 : -1}
                        data-first={index === 0 && optionIndex === 0 ? "" : undefined}
                        role={style === "radio" ? "radio" : undefined}
                        aria-checked={style === "radio" ? on : undefined}
                        aria-pressed={style === "radio" ? undefined : on}
                        aria-disabled={style !== "radio" && !on && count >= max ? "true" : undefined}
                        onClick={(event) => !guarded(build, event) && pick(group, option, 1)}
                      >
                        {showDigits && optionIndex < 9 ? (
                          <span className="np-kbd" aria-hidden="true">
                            {optionIndex + 1}
                          </span>
                        ) : null}
                        {option.name}
                        {option.priceCents ? <span className="np-pr">+{np.money(option.priceCents)}</span> : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
        {np.itemNotes ? (
          <div data-pg="" hidden={!visible(groups.length)}>
            <ItemNote build={build} />
          </div>
        ) : null}
      </div>
      {pages && pages.length > 1 ? (
        <Pager
          page={page}
          pages={pages.length}
          dots={false}
          label={groupRangeLabel(t, pages[page], groups.length, total)}
          prevLabel={t("novoPedido.build.groupsPrev")}
          nextLabel={t("novoPedido.build.groupsNext")}
          onPage={(next) => setUi({ build: { ...build, page: next } })}
          extra="PgDn"
        />
      ) : null}
    </div>
  );
}

function groupRangeLabel(
  t: ReturnType<typeof useNp>["t"],
  range: [number, number],
  groups: number,
  _total: number,
) {
  const from = Math.min(range[0], groups - 1) + 1;
  const to = Math.min(range[1], groups);
  return from >= to
    ? t("novoPedido.build.groupOne", { from, total: groups })
    : t("novoPedido.build.groupMany", { from, to, total: groups });
}

function ItemNote({ build }: { build: BuildState }) {
  const np = useNp();
  return (
    <div className="np-inote">
      <label className="np-lbl" htmlFor="np-inote">
        {np.t("novoPedido.build.noteLabel")}
      </label>
      <input
        id="np-inote"
        className="np-input"
        maxLength={140}
        autoComplete="off"
        placeholder={np.t("novoPedido.build.notePlaceholder")}
        value={build.note}
        onChange={(event) => np.setUi({ build: { ...build, note: event.target.value } })}
      />
    </div>
  );
}

/* --------------------------------- pizza ---------------------------------- */

function PizzaBody({
  detail,
  groups,
  pizza,
  build,
}: {
  detail: Product;
  groups: ModifierGroup[];
  pizza: NonNullable<ReturnType<typeof pizzaGroups>>;
  build: BuildState;
}) {
  const np = useNp();
  const { t, setUi, mode } = np;
  const state = build.pizza!;
  const sizes = pizza.size ? activeOptions(pizza.size) : [];
  const flavors = pizza.halves.modifiers;
  const flavorName = (id: string | null) => flavors.find((flavor) => flavor.id === id)?.name ?? "";
  const priceOfFlavor = (flavor: Modifier) =>
    unitPrice(detail, groups, [
      { modifierId: flavor.id, quantity: 1 },
      ...(build.sizeId ? [{ modifierId: build.sizeId, quantity: 1 }] : []),
    ]) - detail.priceCents;
  const query = fold(build.flavorQuery).trim();
  const list = query ? flavors.filter((flavor) => fold(flavor.name).includes(query)) : flavors;

  const boxRef = useRef<HTMLDivElement | null>(null);
  const box = useBox(boxRef);
  const colMin = box.w && box.w < 380 ? 158 : 186;
  const cols = clamp(Math.floor((box.w + 6) / (colMin + 6)), 1, 4);
  // Linha do sabor de 44 px (o alvo minimo) com 5 px entre elas; o paginador
  // (44 px + 6 de folga) so ocupa lugar quando nao cabe tudo numa pagina.
  const rowH = 44;
  const rowGap = 5;
  const rowsFit = Math.max(1, Math.floor((box.h + rowGap) / (rowH + rowGap)));
  const perOne = cols * rowsFit;
  const per =
    list.length > perOne ? cols * Math.max(1, Math.floor((box.h - 50 + rowGap) / (rowH + rowGap))) : perOne;
  const pages = Math.max(1, Math.ceil(list.length / Math.max(1, per)));
  const page = clamp(build.page, 0, pages - 1);
  const shown = list.slice(page * per, page * per + per);

  const flavorHint =
    build.hint && build.hint.kind !== "max"
      ? build.hint.kind === "max2"
        ? t("novoPedido.build.hintMax2")
        : build.hint.kind === "same"
          ? t("novoPedido.build.hintSame")
          : t("novoPedido.build.hintPaused", { name: build.hint.name ?? "" })
      : "";

  const choose = (flavor: Modifier) => {
    const result = pickFlavor(state, flavor);
    setUi({
      build: {
        ...build,
        pizza: result.state,
        flavorQuery: result.hint ? build.flavorQuery : "",
        hint: result.hint ? { kind: result.hint, name: flavor.name } : null,
      },
    });
  };

  const digitRef = useRef<(n: number) => void>(() => undefined);
  digitRef.current = (n) => {
    if (pizza.size && !build.sizeId) {
      const size = sizes[n - 1];
      if (size) setUi({ build: { ...build, sizeId: size.id } });
      return;
    }
    const flavor = shown[n - 1];
    if (flavor) choose(flavor);
  };
  useLayoutEffect(() => {
    const bridge = np.keys.current;
    if (!bridge) return;
    bridge.digit = (n) => digitRef.current(n);
    bridge.page = (dir) => {
      const current = np.ui.build;
      if (current) setUi({ build: { ...current, page: Math.max(0, current.page + dir) } });
    };
  });

  const maxFlavor = (() => {
    const used = (state.half === "meio" ? state.flavors : [state.flavors[0]]).filter(Boolean) as string[];
    const options = flavors.filter((flavor) => used.includes(flavor.id));
    if (!options.length) return null;
    return options.reduce((a, b) => (priceOfFlavor(b) > priceOfFlavor(a) ? b : a));
  })();
  const sizeName = sizes.find((size) => size.id === build.sizeId)?.name ?? "";
  const lack = buildMissing(groups, build.picks, state, build.sizeId);
  const missingFlavors = build.tried && lack?.kind === "flavor";
  const placeholder =
    state.half === "meio"
      ? state.active === null
        ? t("novoPedido.build.flavorSearchPick")
        : t("novoPedido.build.flavorSearchHalf", { n: state.active + 1 })
      : t("novoPedido.build.flavorSearchAny");
  const discPx = mode === "phone" ? 96 : mode === "portrait" ? 132 : 112;

  return (
    <>
      <div className="np-disc">
        <PizzaDisc state={state} name={flavorName} px={discPx} onHalf={(half) => setUi({ build: { ...build, pizza: { ...state, active: half }, hint: null } })} />
        <div className="np-legend">
          {state.half === "meio" ? (
            ([0, 1] as const).map((half) => (
              <button
                type="button"
                key={half}
                aria-pressed={state.active === half}
                aria-label={t("novoPedido.build.halfAria", { n: half + 1, name: flavorName(state.flavors[half]) || t("novoPedido.build.noFlavor") })}
                onClick={() => setUi({ build: { ...build, pizza: { ...state, active: half }, hint: null } })}
              >
                <span>{t("novoPedido.build.half", { n: half + 1 })}</span>
                <b>{flavorName(state.flavors[half]) || "—"}</b>
              </button>
            ))
          ) : (
            <span className="np-legend-whole">
              <span>{t("novoPedido.build.whole")}</span>
              <b>{flavorName(state.flavors[0]) || "—"}</b>
            </span>
          )}
        </div>
        <p className="np-rule" role="status">
          {state.half === "meio"
            ? state.flavors[0] && state.flavors[1] && maxFlavor
              ? t("novoPedido.build.ruleMax", { name: maxFlavor.name, price: np.money(priceOfFlavor(maxFlavor)) })
              : t("novoPedido.build.ruleBoth")
            : maxFlavor
              ? t("novoPedido.build.ruleWhole", { size: sizeName.toLocaleLowerCase(), price: np.money(priceOfFlavor(maxFlavor)) })
              : null}
        </p>
        {np.itemNotes ? <ItemNote build={build} /> : null}
      </div>
      <div className="np-build-groups np-pz">
        {pizza.size ? (
          <section className="np-group np-pzsize" role="group" aria-labelledby="np-g-size" data-miss={build.tried && lack?.kind === "size" ? "" : undefined}>
            <h4 className="np-sec-h" id="np-g-size">
              {t("novoPedido.build.size")}
            </h4>
            <div className="np-opts" role="radiogroup" onKeyDown={(event) => roveKeys(event, 1)}>
              {sizes.map((size, index) => (
                <button
                  type="button"
                  key={size.id}
                  className="np-chip"
                  data-rv=""
                  tabIndex={(build.sizeId ? size.id === build.sizeId : index === 0) ? 0 : -1}
                  data-first={index === 0 ? "" : undefined}
                  role="radio"
                  aria-checked={build.sizeId === size.id}
                  onClick={(event) => !guarded(build, event) && setUi({ build: { ...build, sizeId: size.id } })}
                >
                  {size.name}
                </button>
              ))}
            </div>
          </section>
        ) : null}
        <section className="np-group np-flvgroup" role="group" aria-labelledby="np-g-flv" data-miss={missingFlavors ? "" : undefined}>
          <h4 className="np-sec-h" id="np-g-flv">
            {t("novoPedido.build.flavors")}
            <small>{list.length === flavors.length ? flavors.length : t("novoPedido.build.flavorsCount", { count: list.length, total: flavors.length })}</small>
          </h4>
          <div className="np-flv-head">
            <label className="np-search np-flvq">
              <Search size={18} aria-hidden="true" />
              <input
                id="np-flv-q"
                autoComplete="off"
                placeholder={placeholder}
                aria-label={t("novoPedido.build.flavorSearch")}
                value={build.flavorQuery}
                onChange={(event) => setUi({ build: { ...build, flavorQuery: event.target.value, page: 0 } })}
                onKeyDown={(event) => {
                  if (event.ctrlKey || event.metaKey) return;
                  if (event.key === "Enter") {
                    event.preventDefault();
                    const first = list.find((flavor) => flavor.isActive);
                    if (first) choose(first);
                  } else if (event.key === "Escape" && build.flavorQuery) {
                    event.preventDefault();
                    event.stopPropagation();
                    setUi({ build: { ...build, flavorQuery: "", page: 0 } });
                  }
                }}
              />
            </label>
            <div className="np-split" role="radiogroup" aria-label={t("novoPedido.build.halfGroup")}>
              <button type="button" role="radio" aria-checked={state.half === "inteira"} onClick={() => setUi({ build: { ...build, pizza: setHalf(state, "inteira"), hint: null } })}>
                {t("novoPedido.build.whole")}
              </button>
              <button type="button" role="radio" aria-checked={state.half === "meio"} onClick={() => setUi({ build: { ...build, pizza: setHalf(state, "meio"), hint: null } })}>
                {t("novoPedido.build.halfHalf")}
              </button>
            </div>
          </div>
          {flavorHint ? (
            <p className="np-msg" data-tone="warn" role="status">
              <AlertTriangle size={16} aria-hidden="true" />
              {flavorHint}
            </p>
          ) : null}
          <div className="np-flvbox" ref={boxRef}>
            {box.w ? (
              shown.length ? (
                <div className="np-flavors" style={{ ["--np-cols" as string]: String(cols) }} onKeyDown={(event) => roveKeys(event, cols)}>
                  {shown.map((flavor, index) => {
                    const at = state.half === "meio" ? state.flavors.indexOf(flavor.id) : state.flavors[0] === flavor.id ? 0 : -1;
                    const paused = !flavor.isActive;
                    return (
                      <button
                        type="button"
                        key={flavor.id}
                        className="np-flavor"
                        data-rv=""
                        tabIndex={index === 0 ? 0 : -1}
                        aria-pressed={at >= 0}
                        data-half={at >= 0 && state.half === "meio" ? String(at + 1) : undefined}
                        aria-disabled={paused ? "true" : undefined}
                        aria-label={
                          paused
                            ? t("novoPedido.build.flavorPausedAria", { name: flavor.name })
                            : t("novoPedido.build.flavorAria", { name: flavor.name, price: np.money(priceOfFlavor(flavor)) })
                        }
                        onClick={(event) => !guarded(build, event) && choose(flavor)}
                      >
                        <span className="np-num" aria-hidden="true">
                          {index < 9 ? index + 1 : ""}
                        </span>
                        <span className="np-fx">
                          <b>{flavor.name}</b>
                          {at >= 0 && state.half === "meio" ? <small className="np-half">{t("novoPedido.build.half", { n: at + 1 })}</small> : null}
                        </span>
                        {paused ? (
                          <small className="np-pr np-paused">{t("novoPedido.build.flavorPaused")}</small>
                        ) : (
                          <small className="np-pr">{np.money(priceOfFlavor(flavor))}</small>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="np-help">{t("novoPedido.build.noFlavorFound", { query: build.flavorQuery.slice(0, 20) })}</p>
              )
            ) : null}
            {pages > 1 ? (
              <Pager
                page={page}
                pages={pages}
                dots={false}
                label={t("novoPedido.catalog.page", { page: page + 1, pages })}
                prevLabel={t("novoPedido.build.flavorsPrev")}
                nextLabel={t("novoPedido.build.flavorsNext")}
                onPage={(next) => setUi({ build: { ...build, page: next } })}
              />
            ) : null}
          </div>
        </section>
        {pizza.others.map((group, index) => (
          <PizzaExtraGroup key={group.id} group={group} build={build} n={index + 3} />
        ))}
      </div>
    </>
  );
}

function PizzaExtraGroup({ group, build, n }: { group: ModifierGroup; build: BuildState; n: number }) {
  const np = useNp();
  const { t, setUi } = np;
  const options = activeOptions(group);
  const count = countIn(build.picks, group.id);
  const style = groupStyle(group);
  return (
    <section className="np-group np-borda" role="group" aria-labelledby={`np-g-${group.id}`}>
      <h4 className="np-sec-h" id={`np-g-${group.id}`}>
        {t("novoPedido.build.otherGroup", { n, name: group.name })}
        <small>{groupMin(group) > 0 ? t("novoPedido.build.required", { count: groupMin(group) }) : t("novoPedido.build.optionalAny")}</small>
      </h4>
      <div className="np-opts" role={style === "radio" ? "radiogroup" : "group"} onKeyDown={(event) => roveKeys(event, 1)}>
        {options.map((option, index) => {
          const on = Boolean(build.picks[group.id]?.[option.id]);
          return (
            <button
              type="button"
              key={option.id}
              className="np-chip"
              data-rv=""
              tabIndex={index === 0 ? 0 : -1}
              role={style === "radio" ? "radio" : undefined}
              aria-checked={style === "radio" ? on : undefined}
              aria-pressed={style === "radio" ? undefined : on}
              aria-disabled={style !== "radio" && !on && count >= groupMax(group) ? "true" : undefined}
              onClick={(event) => {
                if (guarded(build, event)) return;
                const result = pickOption(build.picks, group, option.id, 1);
                setUi({ build: { ...build, picks: result.picks } });
              }}
            >
              <span className="np-nm">{option.name}</span>
              {option.priceCents ? <span className="np-pr">+{np.money(option.priceCents)}</span> : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function PizzaDisc({
  state,
  name,
  px,
  onHalf,
}: {
  state: NonNullable<BuildState["pizza"]>;
  name: (id: string | null) => string;
  px: number;
  onHalf: (half: 0 | 1) => void;
}) {
  const tint = "color-mix(in srgb, var(--ros-cat-3) 22%, var(--ros-surface-raised))";
  if (state.half === "inteira") {
    return (
      <svg viewBox="0 0 168 168" width={px} height={px} aria-hidden="true">
        <circle cx="84" cy="84" r="80" fill="var(--ros-surface-soft)" stroke="var(--ros-border-strong)" strokeWidth="2" />
        {state.flavors[0] ? (
          <circle className="np-fillp" key={state.flavors[0]} cx="84" cy="84" r="80" fill={tint} stroke="var(--ros-brand)" strokeWidth="3" />
        ) : null}
      </svg>
    );
  }
  const half = (index: 0 | 1) => {
    const path = index === 0 ? "M84 4 A80 80 0 0 0 84 164 Z" : "M84 4 A80 80 0 0 1 84 164 Z";
    const flavor = state.flavors[index];
    return (
      <g key={index} className="np-half" onClick={() => onHalf(index)}>
        <path d={path} fill="var(--ros-surface-soft)" stroke="var(--ros-border-strong)" strokeWidth="2" />
        {flavor ? <path className="np-fillp" key={flavor} d={path} fill={tint} /> : null}
        {state.active === index ? <path d={path} fill="none" stroke="var(--ros-brand)" strokeWidth="3" strokeLinejoin="round" /> : null}
        <title>{name(flavor)}</title>
      </g>
    );
  };
  return (
    <svg viewBox="0 0 168 168" width={px} height={px} aria-hidden="true">
      {half(0)}
      {half(1)}
      <line x1="84" y1="4" x2="84" y2="164" stroke="var(--ros-text)" strokeWidth="2" />
    </svg>
  );
}
