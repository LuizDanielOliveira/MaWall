import "../novo-pedido-montagem.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronLeft, CornerDownLeft, Minus, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import { api, type Modifier, type ModifierGroup, type Product } from "../../../lib/api";
import { BUILD_FOCUS, useNp, type BuildState } from "../np-context";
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
import { commonPrefix, glue, searchBoard } from "../model/board-layout";
import { fromPrice as fromPriceOf, roundMoney } from "../model/catalog-board";
import { Money } from "./bits";
import { MAX_LINES } from "../model/draft";
import { eventTime } from "../hooks/gesture-time";

/*
 * A MONTAGEM EM FOLHA (Comanda viva, prototipo aprovado em 13/11/2026; so de
 * 1280 px para cima). A folha cobre o trilho e o cardapio; a comanda fica a
 * vista ao lado (sem gaveta). Esquerda: a pizza redonda com a foto de cada
 * metade (ou a foto do produto), Inteira | Meio a meio, os cartoes das
 * metades, a regra do mais caro e a observacao. Direita: a busca do sabor
 * (nome e ingrediente), os sabores em cartoes que rolam (`.npm-flav`, lista
 * branca da decisao 1 do dono) e os grupos menores recolhidos numa linha.
 * Rodape: o resumo, a quantidade e o botao que nunca fica morto (com falta
 * ele diz o que falta e leva ate la).
 *
 * As regras sao as do Quadro de 11/11 (trava de 350 ms contada da pintura,
 * metades, par "a/b", 1-9, Ctrl+Enter, guardar ao sair, sacola cheia, grupo
 * bloqueado, edicao). Comentario sem acento (catraca de i18n).
 */

const OPEN_GUARD_MS = 350;

function nudge(target: HTMLElement) {
  target.classList.remove("np-nudge");
  void target.offsetWidth;
  target.classList.add("np-nudge");
  window.setTimeout(() => target.classList.remove("np-nudge"), 260);
}

/**
 * O que a trava protege: so o que ESCOLHE ou ADICIONA (os sabores, as opcoes,
 * Inteira/Meio a meio, os cartoes das metades, a quantidade e o Adicionar).
 * Voltar, "Tentar de novo", "Trocar", a comanda e a Observacao nunca ficam
 * atras dela (com a rede caida nada mais responderia).
 */
const GUARDED = "[data-flv], [data-opt], .npm-segs, .npm-slot, .npm-qty, #np-build-add";

/**
 * O 2o toque do toque duplo no produto nao ESCOLHE nem ADICIONA nada da
 * montagem ate ela ficar clicavel (opcoes pintadas, ou o erro do detalhe a
 * vista) e mais 350 ms; o teclado passa sempre. `paintedAt` e desta montagem.
 */
function guardEarly(event: MouseEvent<HTMLElement>, paintedAt: number) {
  if (event.detail === 0) return;
  // Hora do EVENTO contra a da pintura (sem limite inferior: o toque feito
  // antes da pintura e tratado depois e o 2o do toque duplo).
  if (eventTime(event.nativeEvent) - paintedAt >= OPEN_GUARD_MS) return;
  const button = (event.target as HTMLElement).closest("button");
  if (!button || !event.currentTarget.contains(button) || !button.closest(GUARDED)) return;
  event.preventDefault();
  event.stopPropagation();
  nudge(button);
}

/** A foto (do sabor ou do produto); sem foto, ou a que nao carrega, a inicial. */
function Pic({ src, name }: { src: string | null | undefined; name: string }) {
  const url = typeof src === "string" ? src.trim() : "";
  const [failed, setFailed] = useState(false);
  if (!url || failed) return <span className="npm-ini">{Array.from(name.trim())[0]?.toLocaleUpperCase() ?? ""}</span>;
  return <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />;
}

/** Uma metade da pizza: a foto recortada (a metade da foto que cabe ali) ou o nome. */
function Half({ side, option, empty, on }: { side: "l" | "r" | "full"; option: Modifier | null; empty: string; on: boolean }) {
  const url = typeof option?.imageUrl === "string" ? option.imageUrl.trim() : "";
  const [failed, setFailed] = useState("");
  const photo = Boolean(url) && failed !== url;
  return (
    <div className="npm-hf" data-side={side} data-on={on ? "" : undefined} data-photo={photo ? "" : undefined} key={option?.id ?? "vazio"}>
      {photo ? (
        <img src={url} alt="" decoding="async" draggable={false} onError={() => setFailed(url)} />
      ) : (
        <span className="npm-hf-tx">{option ? glue(option.name) : empty}</span>
      )}
    </div>
  );
}

export function Montagem() {
  const np = useNp();
  const { t, setUi, draft } = np;
  // O pedaco chegou pela rede (1a abertura, ou o "Tentar de novo" da barreira):
  // o foco que esperava por ele e cumprido agora (C3b), nunca cai no body.
  const { flushFocus } = np.act;
  useLayoutEffect(() => {
    flushFocus();
  }, [flushFocus]);
  const build = np.ui.build as BuildState;
  const listed = np.productById.get(build.productId);
  const detailQuery = useQuery({
    queryKey: ["product-detail", build.productId],
    queryFn: () => api.product(np.token, build.productId),
  });
  const detail = detailQuery.data ?? null;
  // Carregando: os grupos saem do produto da lista (os mesmos), entao a folha
  // nao pula quando o detalhe chega.
  const source: Product | null = detail ?? (listed?.modifierGroups?.length ? listed : null);
  const groups = useMemo(() => builderGroups(source), [source]);
  const pizza = useMemo(() => pizzaGroups(source), [source]);

  // As escolhas da linha (editar) ou o tamanho-base da pizza entram uma vez.
  useEffect(() => {
    if (!detail || build.seeded) return;
    const line = build.editKey ? np.draft.lines.find((item) => item.key === build.editKey) : null;
    const choices = line?.modifiers ?? [];
    if (pizza) {
      const seeded = line ? pizzaFromChoices(pizza, choices) : newPizza(pizza);
      setUi({
        build: { ...build, seeded: true, pizza: seeded.state, sizeId: seeded.sizeId, picks: line ? picksFromChoices(pizza.others, choices) : {} },
      });
      return;
    }
    if (!groups.length && !build.editKey) {
      setUi({ build: { ...build, seeded: true } });
      // Produto so com grupos INATIVOS: entra direto, como o ladrilho simples.
      // Decisao (12/11, C12): o duplo clique no ladrilho poe 2 unidades, igual
      // ao ladrilho simples na producao (cada toque poe um).
      np.act.confirmBuild([], detail, null);
      return;
    }
    setUi({ build: { ...build, seeded: true, picks: line ? picksFromChoices(groups, choices) : {} } });
  }, [build, detail, groups, np.act, np.draft.lines, pizza, setUi]);

  // A trava conta da pintura das opcoes (dois quadros depois do commit), por
  // montagem aberta: carregando, nada da montagem e clicavel ainda.
  // Clicavel = as opcoes pintadas, ou o erro do detalhe a vista. Cada troca
  // (erro -> opcoes depois do "Tentar de novo") arma de novo (B8).
  const shown = detail ? "opcoes" : detailQuery.isError ? "erro" : "";
  const paintedAt = useRef(Number.POSITIVE_INFINITY);
  const opening = build.holdKey ?? `${build.productId}|${build.editKey ?? ""}|${build.openedAt}`;
  useLayoutEffect(() => {
    paintedAt.current = Number.POSITIVE_INFINITY;
    if (!shown) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        paintedAt.current = performance.now();
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [shown, opening]);

  /* ------------------------------ os grupos ------------------------------ */
  // O grupo principal: as metades da pizza, ou o maior grupo do produto.
  const boardGroup: ModifierGroup | null = pizza
    ? pizza.halves
    : groups.reduce<ModifierGroup | null>(
        (best, group) => (!best || activeOptions(group).length > activeOptions(best).length ? group : best),
        null,
      );
  const halves = Boolean(pizza);
  // B1: a lista pode trazer o grupo so como referencia; ate o detalhe chegar
  // nao existe campo do sabor nem opcao. O foco espera na propria folha
  // (`tabIndex=-1`, o "Voltar" nunca e o alvo) e vai a primeira escolha assim
  // que ela existe. Quem andou com o Tab nesse meio fica onde esta.
  const waiting = !detail && !boardGroup && !detailQuery.isError;
  // O detalhe falhou (com ou sem o grupo da lista): a folha diz o erro com
  // "Tentar de novo" e "Voltar"; nada se escolhe nem se adiciona.
  const failed = !detail && detailQuery.isError;
  const { focus: focusTo } = np.act;
  const waited = useRef(false);
  useEffect(() => {
    if (waiting) {
      waited.current = true;
      return;
    }
    if (!waited.current) return;
    waited.current = false;
    // A espera acabou em erro: o efeito abaixo leva o foco ao "Tentar de novo".
    if (failed) return;
    const active = document.activeElement;
    if (!active || active === document.body || active.matches(".npm")) focusTo(BUILD_FOCUS);
  }, [waiting, failed, focusTo]);
  // O foco que esperava na folha (ou caiu no body) vai ao "Tentar de novo",
  // como na barreira do pedaco preguicoso; quando o detalhe chega depois dele,
  // a primeira escolha. Quem andou com o Tab fica onde esta.
  const wasFailed = useRef(false);
  useEffect(() => {
    const active = document.activeElement;
    const lost = !active || active === document.body || active.matches(".npm");
    if (failed) {
      wasFailed.current = true;
      if (lost) focusTo("#npm-retry");
      return;
    }
    if (!wasFailed.current) return;
    wasFailed.current = false;
    if (lost) focusTo(BUILD_FOCUS);
  }, [failed, focusTo]);
  const others = groups.filter((group) => group !== boardGroup);
  const style = boardGroup && !halves ? groupStyle(boardGroup) : "radio";
  // A regra do grupo principal ao lado da contagem ("obrigatorio · escolha 1",
  // "opcional · ate 3"): a mesma legenda dos grupos menores.
  const boardRule =
    !boardGroup || halves
      ? ""
      : [
          groupMin(boardGroup) > 0 ? t("novoPedido.quadro.req") : t("novoPedido.quadro.opt"),
          style === "radio" ? t("novoPedido.quadro.one") : groupMax(boardGroup) < Number.MAX_SAFE_INTEGER ? t("novoPedido.quadro.upTo", { count: groupMax(boardGroup) }) : "",
        ]
          .filter(Boolean)
          .join(" · ");
  const baseZero = Boolean(source && source.priceCents === 0 && groups.some((group) => groupMin(group) > 0));
  const boardOptions: Modifier[] = useMemo(
    () => (boardGroup ? (halves ? boardGroup.modifiers : activeOptions(boardGroup)) : []),
    [boardGroup, halves],
  );
  // Preco cheio no cartao: metades, "o mais caro" ou o grupo obrigatorio do
  // produto de base zero; senao e acrescimo ("+5"), mesmo com a base zero.
  const fullPrice = halves || boardGroup?.pricingMode === "MAX_OF_SELECTED" || (baseZero && Boolean(boardGroup) && groupMin(boardGroup as ModifierGroup) > 0);
  const money = np.money;
  /** O preco curto do cartao ("R$ 57"; centavos so quando existem), como o cardapio. */
  const short = (cents: number) => roundMoney(money(cents), cents);
  // O preco do sabor acompanha o tamanho escolhido (o multiplicador do SIZE).
  const flavorCents = (option: Modifier) =>
    halves && source
      ? unitPrice(source, groups, [
          { modifierId: option.id, quantity: 1 },
          ...(build.sizeId ? [{ modifierId: build.sizeId, quantity: 1 }] : []),
        ]) - source.priceCents
      : option.priceCents;

  /* ------------------------------ as regras ------------------------------ */
  const state = build.pizza;
  const lack = source ? buildMissing(groups, build.picks, state, build.sizeId) : null;
  const choices = choicesOf(build.picks, state, build.sizeId);
  const price = source ? unitPrice(source, groups, choices) * build.qty : 0;
  const optionById = useMemo(() => new Map(boardOptions.map((option) => [option.id, option])), [boardOptions]);
  const nameOf = (id: string | null | undefined) => (id ? optionById.get(id)?.name ?? "" : "");
  const query = build.flavorQuery;
  const pair = halves && query.includes("/");
  const searchOpts = useMemo(
    () => boardOptions.map((option) => ({ id: option.id, name: option.name, desc: option.description ?? "", available: option.isActive })),
    [boardOptions],
  );
  const search = useMemo(() => (!boardGroup || !query.trim() || pair ? null : searchBoard(searchOpts, query, false)), [boardGroup, pair, query, searchOpts]);
  const best = search ? (search.order?.length ? search.order[Math.max(0, Math.min(build.fsel ?? 0, search.order.length - 1))] : search.best) : null;

  const setBuild = (patch: Partial<BuildState>) => setUi({ build: { ...build, ...patch } });

  const splitPair = () => {
    const parts = query.split("/").map((part) => part.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false as const, msg: t("novoPedido.quadro.pairHow") };
    const s1 = searchBoard(searchOpts, parts[0], false);
    const s2 = searchBoard(searchOpts, parts[1], false);
    if (!s1.best) return { ok: false as const, msg: s1.bestPaused ? t("novoPedido.quadro.pausedName", { name: nameOf(s1.bestPaused) }) : t("novoPedido.quadro.noneFound", { q: parts[0] }) };
    if (!s2.best) return { ok: false as const, msg: s2.bestPaused ? t("novoPedido.quadro.pausedName", { name: nameOf(s2.bestPaused) }) : t("novoPedido.quadro.noneFound", { q: parts[1] }) };
    if (s1.best === s2.best) return { ok: false as const, msg: t("novoPedido.quadro.same", { name: nameOf(s1.best), n: 1 }) };
    return { ok: true as const, a: s1.best, b: s2.best };
  };

  /* -------------------- os grupos menores (recolhidos) -------------------- */
  // Aberto: o que ainda nao tem escolha (o obrigatorio nasce aberto), o de
  // varias escolhas enquanto nao chega ao maximo ("Adicionais ate 3" segue
  // aberto depois do 1o toque), ou o que o operador abriu ("Trocar", ou
  // andando pelas setas). So o de escolha unica recolhe na escolha.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const isSizeGroup = (group: ModifierGroup) => Boolean(pizza?.size && group.id === pizza.size.id);
  const chosenIn = (group: ModifierGroup) =>
    isSizeGroup(group) ? (build.sizeId ? [build.sizeId] : []) : Object.keys(build.picks[group.id] ?? {});
  const isOpen = (group: ModifierGroup) => {
    if (opened[group.id] || !chosenIn(group).length) return true;
    if (isSizeGroup(group) || groupStyle(group) === "radio") return false;
    return countIn(build.picks, group.id) < groupMax(group);
  };
  const setOpen = (id: string, open: boolean) => setOpened((current) => (Boolean(current[id]) === open ? current : { ...current, [id]: open }));

  /* ------------------------------- o foco ------------------------------- */
  const focusAfterPick = (next: BuildState, from: string | null) => {
    const after = source ? buildMissing(groups, next.picks, next.pizza, next.sizeId) : null;
    if (!after) {
      np.act.focus("#np-build-add");
      return;
    }
    if (after.kind === "group" && after.group !== boardGroup) {
      const chosen = Object.keys(next.picks[after.group.id] ?? {})[0];
      const first = chosen ?? activeOptions(after.group)[0]?.id;
      if (first) np.act.focus(`#npm-o-${first}`);
      return;
    }
    if (from) np.act.focus(from);
  };

  const chooseFlavor = (option: Modifier, from: string | null) => {
    if (!state) return;
    const result = pickFlavor(state, option);
    if (result.hint) {
      setBuild({ hint: { kind: result.hint, name: option.name, half: result.hint === "same" ? (state.active === 0 ? 2 : 1) : undefined } });
      return;
    }
    const next = { ...build, pizza: result.state, hint: null, flavorQuery: "", fsel: 0 };
    setUi({ build: next });
    focusAfterPick(next, from);
  };
  // `keep`: escolhido pela seta num grupo de radio (o foco fica no grupo; so o
  // clique e o Enter levam ao proximo que falta, e so eles recolhem o grupo).
  const chooseOption = (group: ModifierGroup, option: Modifier, delta: number, from: string | null, keep = false) => {
    if (!option.isActive) {
      setBuild({ hint: { kind: "paused", name: option.name } });
      return;
    }
    const result = pickOption(build.picks, group, option.id, delta);
    if (result.hint) {
      setBuild({ hint: { kind: "max", groupId: group.id } });
      return;
    }
    const next = { ...build, picks: result.picks, hint: null, ...(group === boardGroup ? { flavorQuery: "", fsel: 0 } : {}) };
    setUi({ build: next });
    const radio = group !== boardGroup && groupStyle(group) === "radio";
    if (radio) setOpen(group.id, keep);
    if (keep) return;
    if (radio) focusAfterPick(next, `#npm-o-${option.id}`);
    else if (from) np.act.focus(from);
  };
  const pickSize = (id: string, keep = false) => {
    const next = { ...build, sizeId: id, hint: null };
    setUi({ build: next });
    if (pizza?.size) setOpen(pizza.size.id, keep);
    if (!keep) focusAfterPick(next, `#npm-o-${id}`);
  };

  const focusMissing = (miss: BuildMissing | null) => {
    if (!miss) return;
    if (miss.kind === "flavor") {
      if (state && state.half === "meio" && miss.half != null) setUi({ build: { ...build, tried: true, hint: null, pizza: { ...state, active: miss.half } } });
      np.act.focus("#np-flv-q");
      return;
    }
    if (miss.kind === "group" && miss.group === boardGroup) {
      np.act.focus("#np-flv-q");
      return;
    }
    const group = miss.kind === "size" ? pizza?.size : miss.group;
    if (group) setOpen(group.id, true);
    const first = group ? activeOptions(group)[0] : null;
    if (first) np.act.focus(`#npm-o-${first.id}`);
  };
  const confirmRef = useRef<() => void>(() => undefined);
  const addRef = useRef<HTMLButtonElement | null>(null);
  confirmRef.current = () => {
    if (!detail) return;
    if (lack) {
      setUi({ build: { ...build, tried: true, hint: null } });
      focusMissing(lack);
      if (addRef.current) nudge(addRef.current);
      return;
    }
    np.act.confirmBuild(groups, detail, addRef.current);
  };

  const fromField = () => {
    const raw = query.trim();
    if (!boardGroup) return;
    if (pair && state) {
      const found = splitPair();
      if (!found.ok) {
        setBuild({ hint: { kind: "text", text: found.msg } });
        return;
      }
      const next = { ...build, pizza: { ...setHalf(state, "meio"), flavors: [found.a, found.b] as [string, string], active: null }, flavorQuery: "", fsel: 0, hint: null };
      setUi({ build: next });
      focusAfterPick(next, "#np-flv-q");
      return;
    }
    if (!best) {
      const paused = search?.bestPaused;
      setBuild({ hint: paused ? { kind: "paused", name: nameOf(paused) } : { kind: "text", text: t("novoPedido.quadro.noneFound", { q: raw }) } });
      return;
    }
    const option = optionById.get(best);
    if (!option) return;
    if (halves) chooseFlavor(option, "#np-flv-q");
    else chooseOption(boardGroup, option, 1, "#np-flv-q");
  };

  // O teclado do modal (Ctrl+Enter, Enter fora de botao, 1-9, PgUp/PgDn) chega por aqui.
  const flavRef = useRef<HTMLDivElement | null>(null);
  const digitRef = useRef<(n: number) => void>(() => undefined);
  digitRef.current = (n) => {
    const active = document.activeElement as HTMLElement | null;
    const strip = active?.closest<HTMLElement>(".npm-opts");
    if (strip) {
      // Pelo modelo (o N-esimo do grupo), nunca pelo que esta a vista: no
      // grupo recolhido so a escolhida aparece e o 2 nao achava nada.
      const id = strip.getAttribute("aria-labelledby")?.replace(/^npm-x-/, "");
      const group = others.find((item) => item.id === id);
      const option = group ? activeOptions(group)[n - 1] : null;
      if (!group || !option) return;
      if (isSizeGroup(group)) pickSize(option.id);
      else chooseOption(group, option, 1, `#npm-o-${option.id}`);
      return;
    }
    if (boardGroup) {
      setBuild({ flavorQuery: query + String(n), fsel: 0, hint: null });
      np.act.focus("#np-flv-q");
    }
  };
  useLayoutEffect(() => {
    const bridge = np.keys.current;
    if (!bridge) return;
    bridge.confirmBuild = () => confirmRef.current();
    bridge.digit = (n) => digitRef.current(n);
    // PgUp/PgDn rolam a lista de sabores (a unica regiao da folha que rola).
    bridge.page = (dir) => {
      const element = flavRef.current;
      if (element) element.scrollTop += dir * Math.max(80, element.clientHeight - 48);
    };
    return () => {
      bridge.confirmBuild = undefined;
      bridge.digit = undefined;
      bridge.page = undefined;
    };
  }, [np.keys]);

  // O achado da busca fica a vista na lista que rola.
  useEffect(() => {
    if (!best) return;
    const element = flavRef.current?.querySelector<HTMLElement>(`[data-flv="${best}"]`);
    element?.scrollIntoView?.({ block: "nearest" });
  }, [best]);

  /* ------------------------------- status ------------------------------- */
  const status = (() => {
    let tone: "warn" | "erro" | "ok" | "info" = "warn";
    let icon: "warn" | "enter" | "check" = "warn";
    let l1: string;
    // O aviso da sacola cheia so enquanto ela estiver cheia (C6).
    const hint = build.hint?.kind === "full" && np.draft.lines.length < MAX_LINES ? null : build.hint;
    // "Falta: sabor." para o grupo de sabores; senao o nome do grupo em
    // minusculas, sem o "(grande)" do fim.
    const groupLabel = (name: string) =>
      /^sabores/i.test(name.trim()) ? t("novoPedido.quadro.flavor").toLocaleLowerCase() : name.toLocaleLowerCase().replace(/\s*\(.*\)$/, "");
    const maxHint = (groupId: string) => {
      const group = groups.find((item) => item.id === groupId);
      return t("novoPedido.quadro.maxGroup", {
        max: group ? groupMax(group) : 0,
        group: (group?.name ?? "").toLocaleLowerCase(),
      });
    };
    const lackText = (item: BuildMissing) =>
      item.kind === "size"
        ? t("novoPedido.build.missSize")
        : item.kind === "flavor"
          ? item.half === null
            ? t("novoPedido.build.missFlavor")
            : t("novoPedido.build.missHalf", { n: item.half + 1 })
          : groupLabel(item.group.name);
    if (failed) {
      // O detalhe falhou: nunca "pronto" (o Adicionar nao adiciona).
      l1 = t("novoPedido.quadro.loadError");
      tone = "erro";
    } else if (hint) {
      l1 =
        hint.kind === "text"
          ? hint.text
          : hint.kind === "full"
            ? t("novoPedido.catalog.warnFull")
            : hint.kind === "max"
              ? maxHint(hint.groupId)
              : hint.kind === "same"
                ? t("novoPedido.quadro.same", { name: hint.name ?? "", n: hint.half ?? 1 })
                : hint.kind === "max2"
                  ? t("novoPedido.quadro.max2")
                  : t("novoPedido.quadro.pausedName", { name: hint.name ?? "" });
    } else if (pair && state) {
      const found = splitPair();
      if (found.ok) {
        l1 = t("novoPedido.quadro.pair", { a: nameOf(found.a), b: nameOf(found.b) });
        tone = "info";
        icon = "enter";
      } else l1 = found.msg;
    } else if (search) {
      if (best) {
        l1 =
          halves && state?.half === "meio" && state.active !== null
            ? t("novoPedido.quadro.enterHalf", { name: nameOf(best), n: state.active + 1 })
            : t("novoPedido.quadro.enter", { name: nameOf(best) });
        tone = "info";
        icon = "enter";
      } else if (search.bestPaused) l1 = t("novoPedido.quadro.pausedName", { name: nameOf(search.bestPaused) });
      else l1 = t("novoPedido.quadro.noneFound", { q: query.trim() });
    } else if (lack) {
      l1 = t("novoPedido.build.missing", { what: lackText(lack) });
      tone = build.tried ? "erro" : "warn";
    } else if (state && state.half === "meio" && state.flavors[0] && state.flavors[1]) {
      const a = optionById.get(state.flavors[0]);
      const b = optionById.get(state.flavors[1]);
      const max = a && b ? (flavorCents(a) >= flavorCents(b) ? a : b) : (a ?? b);
      l1 = t("novoPedido.quadro.readyMax", { name: max?.name ?? "", price: money(max ? flavorCents(max) : 0) });
      tone = "ok";
      icon = "check";
    } else {
      l1 = build.editKey ? t("novoPedido.build.readyEdit") : t("novoPedido.quadro.ready");
      tone = "ok";
      icon = "check";
    }
    // O botao com falta diz o que falta (sem o ponto final): "Falta a 2a metade".
    const lackLabel = !lack
      ? ""
      : lack.kind === "flavor" && lack.half !== null
        ? t("novoPedido.quadro.lackHalf", { n: lack.half + 1 })
        : t("novoPedido.quadro.lack", { what: lackText(lack) });
    return { tone, icon, l1, lackLabel };
  })();

  // O resumo do que esta escolhido ("1/2 Calabresa + 1/2 Bacon · vale o mais caro · Borda Cheddar").
  const composition = (() => {
    if (!boardGroup) return "";
    const half = t("novoPedido.build.halfShort");
    const parts: string[] = [];
    if (halves && state) {
      const ids = (state.half === "meio" ? state.flavors : [state.flavors[0]]).filter((id): id is string => Boolean(id));
      if (!ids.length) return "";
      const two = state.half === "meio" && ids.length === 2;
      parts.push(ids.map((id) => (two ? `${half} ${nameOf(id)}` : nameOf(id))).join(" + "));
      if (two) parts.push(t("novoPedido.quadro.sumMax"));
    } else {
      const mine = boardOptions
        .filter((option) => build.picks[boardGroup.id]?.[option.id])
        .map((option) => {
          const q = build.picks[boardGroup.id]?.[option.id] ?? 0;
          return q > 1 ? `${q}× ${option.name}` : option.name;
        });
      if (!mine.length) return "";
      parts.push(mine.join(" · "));
    }
    for (const group of others) {
      if (pizza?.size && group.id === pizza.size.id) continue;
      for (const id of Object.keys(build.picks[group.id] ?? {})) {
        const option = group.modifiers.find((item) => item.id === id);
        if (option && option.priceCents > 0) parts.push(restOf(group, option.name));
      }
    }
    return parts.join(" · ");
  })();

  /* ------------------------------ desenho ------------------------------ */
  const loading = !detail;
  const blocked = detail ? blockedGroups(groups) : [];
  const name = detail?.name ?? listed?.name ?? "";
  const missing = (group: ModifierGroup | null) =>
    Boolean(build.tried && lack && group && ((lack.kind === "group" && lack.group === group) || (lack.kind === "size" && pizza?.size === group)));
  const missFlavor = Boolean(build.tried && lack && (lack.kind === "flavor" || (lack.kind === "group" && lack.group === boardGroup)));

  const rovingId = (() => {
    if (best) return best;
    if (halves && state) {
      const id = state.half === "meio" ? (state.active !== null ? state.flavors[state.active] : state.flavors[0]) : state.flavors[0];
      if (id) return id;
    } else if (boardGroup) {
      const id = Object.keys(build.picks[boardGroup.id] ?? {})[0];
      if (id) return id;
    }
    return boardOptions.find((option) => option.isActive)?.id ?? null;
  })();

  const ctx = (() => {
    const channel = draft.channel;
    const head =
      channel === "mesa" && draft.table
        ? t("novoPedido.mesa.code", { code: draft.table.code })
        : [t(`novoPedido.channel.${channel}`), channel !== "balcao" ? draft.customer.name.trim().split(/\s+/)[0] ?? "" : ""]
            .filter(Boolean)
            .join(" · ");
    const brand = channel !== "mesa" && draft.brandId ? np.brandName(draft.brandId) : "";
    return [head, brand].filter(Boolean).join(" · ");
  })();
  // "a partir de": o MESMO calculo do cartao do cardapio (`fromPrice`).
  const from = source && (pizza || baseZero) ? t("novoPedido.quadro.from", { price: money(fromPriceOf(source)) }) : "";

  const placeholder = !boardGroup
    ? ""
    : halves && state
      ? state.half === "meio"
        ? state.active === null
          ? t("novoPedido.quadro.phPick")
          : t("novoPedido.quadro.phHalf", { n: state.active + 1 })
        : t("novoPedido.quadro.phFlavor")
      : style === "radio"
        ? t("novoPedido.quadro.phOption", { group: boardGroup.name.toLocaleLowerCase() })
        : t("novoPedido.quadro.phExtra");

  const head = (
    <header className="npm-h">
      <button
        type="button"
        className="np-btn npm-back"
        data-v="ghost"
        id="np-build-back"
        aria-label={build.fromConferir ? t("novoPedido.build.backConferir") : t("novoPedido.quadro.backAria", { name })}
        onClick={np.act.cancelBuild}
      >
        <ChevronLeft size={18} aria-hidden="true" />
        {build.fromConferir ? t("novoPedido.conferir.back") : t("novoPedido.quadro.back")}
      </button>
      <div className="npm-id">
        <h2 className="npm-t" id="npm-title" title={name}>
          {build.editKey ? <span className="npm-ed">{t("novoPedido.quadro.editing")} </span> : null}
          {glue(name)}
        </h2>
        {ctx || from ? (
          <p className="npm-ctx" id="npm-ctx">
            <b>{ctx}</b>
            {from ? <span>{`${ctx ? " · " : ""}${from}`}</span> : null}
          </p>
        ) : null}
      </div>
      <span className="np-kbd npm-esc" aria-hidden="true">
        Esc
      </span>
    </header>
  );

  /* ------------------------------ esquerda ------------------------------ */
  const seg =
    halves && state ? (
      <div className="npm-segs" role="radiogroup" aria-label={t("novoPedido.build.halfGroup")} onKeyDown={(event) => arrowMove(event)}>
        {(["inteira", "meio"] as const).map((half) => (
          <button
            type="button"
            key={half}
            role="radio"
            data-rv=""
            id={`npm-hf-${half}`}
            aria-checked={state.half === half}
            tabIndex={state.half === half ? 0 : -1}
            onClick={() => setBuild({ pizza: setHalf(state, half), hint: null })}
          >
            {half === "meio" ? t("novoPedido.build.halfHalf") : t("novoPedido.build.whole")}
          </button>
        ))}
      </div>
    ) : null;

  const disc =
    halves && state ? (
      <div className="npm-pz" aria-hidden="true" data-half={state.half}>
        {state.half === "meio" ? (
          <>
            <Half side="l" option={optionById.get(state.flavors[0] ?? "") ?? null} empty={t("novoPedido.quadro.halfLabel", { n: 1 })} on={state.active === 0} />
            <Half side="r" option={optionById.get(state.flavors[1] ?? "") ?? null} empty={t("novoPedido.quadro.halfLabel", { n: 2 })} on={state.active === 1} />
          </>
        ) : (
          <Half side="full" option={optionById.get(state.flavors[0] ?? "") ?? null} empty={t("novoPedido.quadro.pizzaPick")} on={false} />
        )}
      </div>
    ) : source?.imageUrl ? (
      <div className="npm-photo" aria-hidden="true">
        <Pic src={source.imageUrl} name={name} />
      </div>
    ) : null;

  const slot = (key: string, mark: string, label: string, option: Modifier | null, on: boolean, half: 0 | 1 | null, emptyText: string, filledText?: string) => (
    <div className="npm-slot" data-on={on ? "" : undefined} data-fill={option || filledText ? "" : undefined} data-miss={missFlavor && !option && !filledText ? "" : undefined} key={key}>
      <button
        type="button"
        className="npm-slot-b"
        id={half !== null ? `npm-half-${half}` : "npm-sabor"}
        aria-pressed={half !== null ? on : undefined}
        title={option?.name ?? filledText}
        aria-label={`${label}: ${option ? option.name : filledText || t("novoPedido.build.noFlavor")}`}
        onClick={() => {
          if (half !== null && state) setBuild({ pizza: { ...state, active: half }, hint: null });
          np.act.focus("#np-flv-q");
        }}
      >
        <span className="npm-k" aria-hidden="true">
          {mark}
        </span>
        <span className="npm-slot-tx">
          <strong>
            {option ? (
              <>
                {glue(option.name)}
                <span className="npm-slot-pr">{` · ${short(flavorCents(option))}`}</span>
              </>
            ) : (
              filledText || label
            )}
          </strong>
          <small>{option ? option.description || t("novoPedido.quadro.noDesc") : filledText ? label : emptyText}</small>
        </span>
      </button>
      {option || filledText ? (
        <button
          type="button"
          className="npm-clr"
          aria-label={half !== null ? t("novoPedido.quadro.clearHalf", { n: half + 1 }) : t("novoPedido.quadro.clearFlavor")}
          onClick={() => {
            if (state) {
              const flavors = [...state.flavors] as [string | null, string | null];
              flavors[half ?? 0] = null;
              setBuild({ pizza: { ...state, flavors, active: state.half === "meio" ? (half ?? 0) : 0 }, hint: null });
            } else if (boardGroup) setBuild({ picks: { ...build.picks, [boardGroup.id]: {} }, hint: null });
            np.act.focus("#np-flv-q");
          }}
        >
          <X size={18} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );

  const slots = (() => {
    if (!boardGroup) return null;
    if (halves && state) {
      if (state.half === "meio") {
        return ([0, 1] as const).map((half) => {
          const on = state.active === half;
          return slot(
            `h${half}`,
            t("novoPedido.quadro.halfTag", { n: half + 1 }),
            t("novoPedido.quadro.halfLabel", { n: half + 1 }),
            optionById.get(state.flavors[half] ?? "") ?? null,
            on,
            half,
            on ? t("novoPedido.quadro.slotPick") : t("novoPedido.quadro.slotTap"),
          );
        });
      }
      return slot("w", "1", t("novoPedido.quadro.flavor"), optionById.get(state.flavors[0] ?? "") ?? null, false, null, t("novoPedido.quadro.slotPick"));
    }
    if (style === "radio") {
      const id = Object.keys(build.picks[boardGroup.id] ?? {})[0] ?? null;
      return slot("r", "1", boardGroup.name, optionById.get(id ?? "") ?? null, false, null, t("novoPedido.quadro.slotPick"));
    }
    return slot("s", "1", boardGroup.name, null, false, null, t("novoPedido.quadro.slotPick"), composition || undefined);
  })();

  const note = np.itemNotes ? (
    <label className="npm-note" id="npm-note">
      <span className="npm-lb">{t("novoPedido.build.noteLabel")}</span>
      <input
        id="np-inote"
        className="np-input"
        maxLength={140}
        autoComplete="off"
        spellCheck={false}
        placeholder={t("novoPedido.quadro.notePh")}
        aria-label={t("novoPedido.quadro.noteAria")}
        value={build.note}
        onChange={(event) => setBuild({ note: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            np.act.focus("#np-build-add");
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            np.act.focus(["#np-flv-q", "#np-build-add"]);
          }
        }}
      />
    </label>
  ) : null;

  /* ------------------------------ direita ------------------------------ */
  const field = boardGroup ? (
    <label className="np-search npm-fq" data-miss={missFlavor ? "" : undefined}>
      <Search size={18} aria-hidden="true" />
      <input
        id="np-flv-q"
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        aria-label={t("novoPedido.quadro.fieldAria")}
        aria-describedby="npm-st1"
        value={query}
        onChange={(event) => setBuild({ flavorQuery: event.target.value, fsel: 0, hint: null })}
        onKeyDown={(event) => {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            if (query.trim()) fromField();
            else confirmRef.current();
          } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && query.trim() && search?.order?.length) {
            event.preventDefault();
            const n = search.order.length;
            setBuild({ fsel: ((build.fsel ?? 0) + (event.key === "ArrowDown" ? 1 : -1) + n) % n });
          } else if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            setBuild({ flavorQuery: "", fsel: 0, hint: null });
          }
        }}
      />
      <span className="npm-count">
        {t(halves ? "novoPedido.catalog.flavors" : "novoPedido.catalog.choices", { count: boardOptions.length })}
        {boardRule ? ` · ${boardRule}` : null}
      </span>
      {query ? (
        <button
          type="button"
          className="np-clear npm-fq-x"
          id="npm-fq-clear"
          aria-label={t("novoPedido.quadro.clear")}
          onClick={() => {
            setBuild({ flavorQuery: "", fsel: 0, hint: null });
            np.act.focus("#np-flv-q");
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      ) : (
        <span className="np-kbd" aria-hidden="true">
          /
        </span>
      )}
    </label>
  ) : null;

  const hits = search ? new Set([...search.name, ...search.desc]) : null;
  const card = (option: Modifier) => {
    if (!boardGroup) return null;
    let on: boolean;
    let tag = "";
    if (halves && state) {
      const at = state.half === "meio" ? state.flavors.indexOf(option.id) : state.flavors[0] === option.id ? 0 : -1;
      on = at >= 0;
      if (on && state.half === "meio") tag = t("novoPedido.quadro.halfTag", { n: at + 1 });
    } else on = Boolean(build.picks[boardGroup.id]?.[option.id]);
    const q = style === "stepper" || style === "toggle" ? build.picks[boardGroup.id]?.[option.id] ?? 0 : 0;
    const hit = search ? (search.name.includes(option.id) ? "nome" : "desc") : undefined;
    const cents = flavorCents(option);
    const label = [
      option.name,
      option.isActive ? (fullPrice ? money(cents) : t("novoPedido.quadro.plus", { price: money(option.priceCents) })) : t("novoPedido.quadro.paused"),
      tag ? t("novoPedido.build.half", { n: tag.charAt(0) }) : on ? t("novoPedido.quadro.chosen") : "",
    ]
      .filter(Boolean)
      .join(", ");
    const button = (
      <button
        type="button"
        className="npm-fc"
        key={option.id}
        id={`npm-f-${option.id}`}
        data-rv=""
        data-flv={option.id}
        tabIndex={rovingId === option.id ? 0 : -1}
        aria-pressed={on}
        aria-disabled={option.isActive ? undefined : "true"}
        data-hit={hit}
        data-best={best === option.id ? "" : undefined}
        title={option.name}
        aria-label={label}
        aria-describedby={option.description ? `npm-d-${option.id}` : undefined}
        onClick={() => (halves ? chooseFlavor(option, `#npm-f-${option.id}`) : chooseOption(boardGroup, option, 1, `#npm-f-${option.id}`))}
      >
        <span className="npm-ph" aria-hidden="true">
          <Pic key={option.imageUrl ?? ""} src={option.imageUrl} name={option.name} />
        </span>
        <span className="npm-ft">
          <span className="npm-fn">
            {tag ? (
              <b className="npm-tag" aria-hidden="true">
                {tag}
              </b>
            ) : null}
            <span data-nome="">{glue(option.name)}</span>
          </span>
          {option.description ? (
            <span className="npm-fd" id={`npm-d-${option.id}`}>
              {option.description}
            </span>
          ) : null}
        </span>
        {option.isActive ? (
          <span className="npm-fp" aria-hidden="true">
            {q && style === "stepper" ? <b className="npm-n">{`${q}×`}</b> : on && !tag ? <Check size={16} strokeWidth={3} className="npm-ok" /> : null}
            <span className="npm-pr">{fullPrice ? short(cents) : `+${short(option.priceCents)}`}</span>
          </span>
        ) : (
          <span className="npm-pz-tag" aria-hidden="true">
            {t("novoPedido.quadro.paused")}
          </span>
        )}
      </button>
    );
    if (style !== "stepper") return button;
    return (
      <div className="npm-fw" key={option.id}>
        {button}
        <button
          type="button"
          className="npm-minus"
          id={`npm-m-${option.id}`}
          hidden={!q}
          tabIndex={q ? 0 : -1}
          aria-label={t("novoPedido.build.less", { name: option.name })}
          onClick={() => chooseOption(boardGroup, option, -1, q > 1 ? `#npm-m-${option.id}` : `#npm-f-${option.id}`)}
        >
          <Minus size={16} aria-hidden="true" />
        </button>
      </div>
    );
  };

  // O erro do detalhe: na lista do grupo principal ou, com o grupo so como
  // referencia (sem lista), no lugar dela. Os textos da barreira da montagem.
  const failBox = failed ? (
    <div className="npm-err" role="alert">
      <AlertTriangle size={20} aria-hidden="true" />
      <span>{t("novoPedido.quadro.loadError")}</span>
      <button type="button" className="np-btn" data-v="ghost" id="npm-fail-back" onClick={np.act.cancelBuild}>
        <ChevronLeft size={16} aria-hidden="true" />
        {t("novoPedido.conferir.back")}
      </button>
      <button type="button" className="np-btn" data-v="ghost" id="npm-retry" onClick={() => void detailQuery.refetch()}>
        <RotateCcw size={16} aria-hidden="true" />
        {t("novoPedido.quadro.retry")}
      </button>
    </div>
  ) : null;
  const shownOptions = hits ? boardOptions.filter((option) => hits.has(option.id)) : boardOptions;
  const list = boardGroup ? (
    <div
      className="npm-flav"
      ref={flavRef}
      role="group"
      aria-label={boardGroup.name}
      aria-busy={loading || undefined}
      data-miss={missFlavor ? "" : undefined}
      onKeyDown={(event) => {
        if (event.key.startsWith("Arrow")) arrowMove(event);
      }}
    >
      {failBox ?? (loading ? (
        boardOptions.map((option) => (
          <div className="npm-fc npm-skel" key={option.id} aria-hidden="true">
            <span className="npm-ph" />
            <span className="npm-ft">
              <i />
              <i />
            </span>
          </div>
        ))
      ) : shownOptions.length ? (
        shownOptions.map(card)
      ) : (
        <p className="npm-none">{t("novoPedido.quadro.noneFound", { q: query.trim() })}</p>
      ))}
    </div>
  ) : (
    failBox
  );

  const xtras = others.map((group) => {
    const isSize = Boolean(pizza?.size && group.id === pizza.size.id);
    const radio = isSize || groupStyle(group) === "radio";
    const options = activeOptions(group);
    let pre = commonPrefix(options.map((option) => option.name));
    const words = pre ? pre.split(" ") : [];
    const plus = words.indexOf("+");
    if (plus > 0) pre = words.slice(0, plus + 1).join(" ");
    const chosen = chosenIn(group);
    const open = isOpen(group) || loading;
    const small = [
      groupMin(group) > 0 ? t("novoPedido.quadro.req") : t("novoPedido.quadro.opt"),
      radio ? t("novoPedido.quadro.one") : groupMax(group) < Number.MAX_SAFE_INTEGER ? t("novoPedido.quadro.upTo", { count: groupMax(group) }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const visible = open ? options : options.filter((option) => chosen.includes(option.id));
    return (
      <section className="npm-x" data-faixa="" key={group.id} role="group" aria-labelledby={`npm-x-${group.id}`} data-open={open ? "" : undefined} data-miss={missing(group) ? "" : undefined}>
        <p className="npm-xh">
          <b id={`npm-x-${group.id}`}>{group.name}</b>
          {pre ? <small className="npm-xpre">{pre}</small> : null}
          <small className={groupMin(group) > 0 ? "npm-req" : undefined}>{small}</small>
        </p>
        <div
          className="npm-opts"
          role={radio ? "radiogroup" : undefined}
          aria-labelledby={`npm-x-${group.id}`}
          onKeyDown={(event) => {
            if (event.key.startsWith("Arrow")) {
              // Recolhido: abre ja (as vizinhas entram na tela) e a mesma
              // seta anda; antes a 1a seta so abria.
              if (!open) flushSync(() => setOpen(group.id, true));
              arrowMove(event);
            }
          }}
        >
          {visible.map((option) => {
            // O numero da tecla e o do grupo inteiro (o 1-9 escolhe pelo modelo).
            const i = options.indexOf(option);
            const on = chosen.includes(option.id);
            const tab = (chosen.length ? chosen[0] === option.id : i === 0) ? 0 : -1;
            const rest = pre ? option.name.slice(pre.length).trim() || option.name : option.name;
            const extra = isSize ? "" : option.priceCents ? `+ ${short(option.priceCents)}` : t("novoPedido.build.included");
            return (
              <button
                type="button"
                key={option.id}
                className="npm-o"
                id={`npm-o-${option.id}`}
                data-opt={option.id}
                data-rv=""
                role={radio ? "radio" : undefined}
                aria-checked={radio ? on : undefined}
                aria-pressed={radio ? undefined : on}
                tabIndex={tab}
                title={option.name}
                aria-label={[option.name, option.priceCents ? t("novoPedido.quadro.plus", { price: money(option.priceCents) }) : isSize ? "" : t("novoPedido.quadro.noExtra")].filter(Boolean).join(", ")}
                onClick={(event) => {
                  const keep = event.currentTarget.hasAttribute("data-arrow");
                  if (isSize) pickSize(option.id, keep);
                  else chooseOption(group, option, 1, `#npm-o-${option.id}`, keep);
                }}
              >
                <span className="npm-ck" aria-hidden="true">
                  {on ? <Check size={14} strokeWidth={3} /> : <span className="npm-kn">{i < 9 ? i + 1 : ""}</span>}
                </span>
                <span className="npm-ot" data-nome="">
                  {glue(rest)}
                </span>
                {extra ? <span className="npm-oe">{extra}</span> : null}
              </button>
            );
          })}
          {open ? null : (
            <button
              type="button"
              className="npm-more"
              aria-label={t("novoPedido.quadro.changeAria", { group: group.name })}
              aria-expanded={false}
              onClick={() => {
                setOpen(group.id, true);
                // O foco vai a escolhida tambem no clique do mouse: no body, o
                // Enter seguinte confirmaria a montagem sem o operador querer.
                const id = chosen[0] ?? options[0]?.id;
                if (id) np.act.focus(`#npm-o-${id}`);
              }}
            >
              {t("novoPedido.quadro.change", { count: Math.max(0, options.length - 1) })}
            </button>
          )}
        </div>
      </section>
    );
  });

  /* ------------------------------- rodape ------------------------------- */
  const qty = (
    <span className="np-step npm-qty" role="group" aria-label={t("novoPedido.build.qty")}>
      <button
        type="button"
        id="npm-qty-less"
        aria-label={t("novoPedido.build.qtyLess")}
        aria-disabled={build.qty > 1 ? undefined : "true"}
        onClick={() => build.qty > 1 && setBuild({ qty: build.qty - 1 })}
      >
        <Minus size={16} aria-hidden="true" />
      </button>
      <span className="np-n">
        <span key={build.qty}>{build.qty}</span>
      </span>
      <button type="button" id="npm-qty-more" aria-label={t("novoPedido.build.qtyMore")} onClick={() => setBuild({ qty: Math.min(99, build.qty + 1) })}>
        <Plus size={16} aria-hidden="true" />
      </button>
    </span>
  );
  const drop = build.editKey ? (
    <button type="button" className="np-x npm-drop" id="np-build-drop" aria-label={t("novoPedido.quadro.drop")} title={t("novoPedido.quadro.drop")} onClick={np.act.dropEdited}>
      <Trash2 size={20} aria-hidden="true" />
    </button>
  ) : null;
  const miss = Boolean(lack) && !loading;
  const add = (
    <button
      type="button"
      id="np-build-add"
      className="np-btn npm-add"
      data-v="primary"
      data-miss={miss ? "" : undefined}
      ref={addRef}
      aria-disabled={lack || loading ? "true" : undefined}
      onClick={() => confirmRef.current()}
    >
      {miss ? (
        <>
          <AlertTriangle size={18} aria-hidden="true" />
          {status.lackLabel}
        </>
      ) : (
        <>
          {build.editKey ? t("novoPedido.build.save") : t("novoPedido.build.add")}
          {" · "}
          <Money text={money(price)} />
        </>
      )}
    </button>
  );
  const foot = (
    <footer className="npm-f" data-rodape="">
      <div className="npm-sum" data-status="" data-two={composition ? "" : undefined}>
        <p className="npm-l1" id="npm-st1" role="status" data-tone={status.tone}>
          {status.icon === "check" ? (
            <Check size={16} aria-hidden="true" />
          ) : status.icon === "enter" ? (
            <CornerDownLeft size={16} aria-hidden="true" />
          ) : (
            <AlertTriangle size={16} aria-hidden="true" />
          )}
          {status.l1}
        </p>
        {composition ? <p className="npm-l2">{composition}</p> : null}
      </div>
      {qty}
      {drop}
      {add}
    </footer>
  );

  // Digitar em qualquer lugar da folha (fora de campo) vai para o campo do sabor.
  const onRootKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (!boardGroup || event.key.length !== 1) return;
    if (event.key === " " && target.tagName === "BUTTON") return;
    if (/^[1-9]$/.test(event.key) && target.closest(".npm-opts")) return;
    if (!/[\p{L}\p{N}]/u.test(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    setBuild({ flavorQuery: query + event.key, fsel: 0, hint: null });
    np.act.focus("#np-flv-q");
  };

  return (
    <div
      className="npm"
      role="region"
      aria-labelledby="npm-title"
      tabIndex={waiting ? -1 : undefined}
      data-wait={waiting ? "" : undefined}
      data-halves={halves ? "" : undefined}
      onKeyDown={onRootKey}
      onClickCapture={(event) => guardEarly(event, paintedAt.current)}
    >
      {head}
      {blocked.length ? (
        <p className="npm-blocked" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t("novoPedido.quadro.blocked", { group: blocked[0].name })}</span>
        </p>
      ) : null}
      <div className="npm-b">
        <div className="npm-l">
          {disc}
          {seg}
          {slots ? <div className="npm-slots">{slots}</div> : null}
          {halves && state?.half === "meio" ? <p className="npm-rule">{t("novoPedido.quadro.ruleMaxHalves")}</p> : null}
          {note}
        </div>
        <div className="npm-r">
          {field}
          {list}
          {xtras.length ? <div className="npm-xtra">{xtras}</div> : null}
        </div>
      </div>
      {foot}
    </div>
  );
}

/** O nome da opcao sem o prefixo comum do grupo ("Massa Tradicional + Borda Cheddar" -> "Borda Cheddar"). */
function restOf(group: ModifierGroup, name: string) {
  let pre = commonPrefix(activeOptions(group).map((option) => option.name));
  const words = pre ? pre.split(" ") : [];
  const plus = words.indexOf("+");
  if (plus > 0) pre = words.slice(0, plus + 1).join(" ");
  return pre && name.startsWith(pre) ? name.slice(pre.length).trim() || name : name;
}

/** As setas: o vizinho mais perto na direcao; nos radios (opcoes e Inteira/Meio), a seta tambem marca. */
function arrowMove(event: KeyboardEvent<HTMLElement>) {
  const step = ({ ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] } as Record<string, [number, number]>)[event.key];
  if (!step) return;
  const element = (event.target as HTMLElement).closest<HTMLElement>("[data-rv]");
  if (!element || !event.currentTarget.contains(element)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-rv]")].filter(
    (item) => item.getClientRects().length > 0 && item.getAttribute("aria-disabled") !== "true",
  );
  const r0 = element.getBoundingClientRect();
  const cx = r0.left + r0.width / 2;
  const cy = r0.top + r0.height / 2;
  let best: HTMLElement | null = null;
  let score = Number.POSITIVE_INFINITY;
  for (const item of items) {
    if (item === element) continue;
    const r = item.getBoundingClientRect();
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    const along = dx * step[0] + dy * step[1];
    if (along <= 2) continue;
    const across = Math.abs(dx * step[1]) + Math.abs(dy * step[0]);
    const value = along + across * 3;
    if (value < score) {
      score = value;
      best = item;
    }
  }
  if (!best) {
    const at = items.indexOf(element);
    best = (event.key === "ArrowDown" || event.key === "ArrowRight" ? items[at + 1] : items[at - 1]) ?? null;
  }
  event.preventDefault();
  if (!best) return;
  element.tabIndex = -1;
  best.tabIndex = 0;
  best.focus({ preventScroll: false });
  if (best.getAttribute("role") === "radio") {
    // A seta marca o radio e o foco FICA no grupo (o clique sabe pela marca).
    best.setAttribute("data-arrow", "");
    best.click();
    best.removeAttribute("data-arrow");
  }
}
