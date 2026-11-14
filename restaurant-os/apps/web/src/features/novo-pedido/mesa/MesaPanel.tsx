import "./novo-pedido-mesa.css";
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AlertTriangle, Check, Lock, Minus, Plus, RotateCcw, Search, Users } from "lucide-react";
import { useNp, type Np } from "../np-context";
import { useBox, clamp } from "../hooks/use-box";
import { roveKeys } from "../ui/rove";
import { Pager } from "../ui/bits";
import { filterTables, PEOPLE_MAX, PEOPLE_MIN, type SessionLine, type TableView } from "../model/mesa";

/*
 * O PASSO 1 DA MESA (chunk sob demanda, so ao abrir o canal Mesa).
 *
 * A grade de mesas no jeito da Tela de Tudo (livre tracejada, ocupada com o
 * total, conta pedida em ambar), do tamanho que a coluna comporta: poucas
 * mesas = alvos grandes; muitas = filtro pelo numero e paginas. Ao lado (ou
 * embaixo, em pe), a mesa escolhida: livre pede as pessoas; ocupada mostra o
 * que ja esta na conta com os precos. O cartao ocupa a coluna inteira, como no
 * prototipo. A altura do lado nao depende da mesa escolhida: escolher nao
 * reorganiza a grade.
 *
 * Conta pedida (M3): o bloqueio aparece ja aqui, com a saida. "Reabrir a
 * conta" so marca a intencao (o PATCH sai ao lancar, logo antes dos itens);
 * sem a permissao, "So gerente ou caixa reabre. Ou troque a mesa."
 *
 * Rascunho de outra pessoa na mesa (Q4): os itens aparecem com o nome inteiro
 * e "Enviar junto" e a confirmacao de que vao para a cozinha com os deste
 * pedido.
 *
 * Teclado: as setas andam pela grade na ordem dela (Home e End vao as
 * pontas, como no prototipo); Enter ou Espaco escolhem a mesa e, quando nada
 * trava (conta pedida sem reabrir, rascunho alheio esperando), seguem aos
 * itens, como "Ir para os itens". O toque so escolhe. Esc no filtro com texto
 * so limpa o filtro.
 *
 * Na Comanda viva (>= 1280 px) este passo mora na folha "Qual mesa?"
 * (`ClientSheet` no modal): os ladrilhos crescem, a conta fica na coluna da
 * direita e o "Lancar nesta mesa" vai ao rodape da folha.
 *
 * Comentario sem acento (catraca de i18n).
 */

const MIN_W = 64;
const MIN_H = 52;
const MANY = 16;
const GAP = 6;
/**
 * O teto do ladrilho. Na folha da Comanda viva (>= 1280 px) os ladrilhos
 * crescem como no prototipo (~150 px, o numero de 30 px); abaixo, os de hoje.
 * O espaco entre eles e o mesmo (a paginacao nao muda com o desenho).
 */
const SIZES = { small: { maxW: 150, maxH: 104 }, big: { maxW: 180, maxH: 150 } } as const;

/** Mesas do tamanho que a caixa comporta (o mesmo calculo do prototipo). */
function fitTables(count: number, width: number, height: number, big = false) {
  const { maxW: MAX_W, maxH: MAX_H } = big ? SIZES.big : SIZES.small;
  let best: { cols: number; rows: number; w: number; h: number; score: number } | null = null;
  for (let cols = 1; cols <= 12; cols += 1) {
    const w = (width - (cols - 1) * GAP) / cols;
    if (w < MIN_W) break;
    const rows = Math.max(1, Math.ceil(count / cols));
    const h = (height - (rows - 1) * GAP) / rows;
    if (h < MIN_H) continue;
    const score = Math.min(Math.min(w, MAX_W), h * 1.25);
    if (!best || score > best.score) {
      best = { cols, rows, w: Math.floor(Math.min(w, MAX_W)), h: Math.floor(Math.min(h, MAX_H)), score };
    }
  }
  if (best) return best;
  const cols = clamp(Math.floor((width + GAP) / (MIN_W + GAP)), 1, 12);
  const rows = clamp(Math.floor((height + GAP) / (MIN_H + GAP)), 1, 12);
  return { cols, rows, w: Math.floor((width - (cols - 1) * GAP) / cols), h: MIN_H, score: 0 };
}

export default function MesaPanel() {
  const np = useNp();
  const wide = np.mode === "wide";
  return (
    <div className={`np-mesa np-client${wide ? "" : " np-mesa-one"}${np.desenhoNovo ? " npt" : ""}`} data-step="client">
      <Tables />
      <Detail />
    </div>
  );
}

/**
 * O foco pedido antes de a grade existir (o pedaco sob demanda, ou as mesas
 * que chegam depois de `GET /tables`) fica pendente no hook; quem chega o
 * cumpre ao montar, uma vez. O hook so foca se o operador nao foi para outro
 * lugar enquanto esperava.
 */
function useArrivedFocus() {
  const { flushFocus } = useNp().act;
  const done = useRef(false);
  useLayoutEffect(() => {
    if (done.current) return;
    done.current = true;
    flushFocus();
  }, [flushFocus]);
}

function Tables() {
  const np = useNp();
  const { t, mesa } = np;

  if (mesa.tablesState !== "ready") {
    return (
      <div className="np-mesa-grid" key="state">
        {mesa.tablesState === "error" ? (
          <TablesError />
        ) : (
          <div className="np-empty" role="status">
            <span>{t("novoPedido.mesa.loading")}</span>
          </div>
        )}
      </div>
    );
  }
  if (!mesa.tables.length) {
    return (
      <div className="np-mesa-grid" key="none">
        <div className="np-empty" role="status">
          <span>{t("novoPedido.mesa.none")}</span>
        </div>
      </div>
    );
  }
  return <TableGrid key="grid" />;
}

function TablesError() {
  const np = useNp();
  const { t, mesa } = np;
  useArrivedFocus();
  return (
    <div className="np-empty" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <span>{t("novoPedido.mesa.loadError")}</span>
      <button type="button" className="np-btn" data-v="ghost" id="np-tables-retry" onClick={mesa.retryTables}>
        <RotateCcw size={16} aria-hidden="true" />
        {t("novoPedido.mesa.retry")}
      </button>
    </div>
  );
}

/** A grade pronta: monta junto da caixa medida (a medida nasce com ela). */
function TableGrid() {
  const np = useNp();
  const { t, draft, mesa, ui, setUi } = np;
  useArrivedFocus();
  // Filtro e pagina moram no estado de tela do modal: ir aos itens e voltar
  // (ou trocar de aba em pe) nao os perde.
  const query = ui.tableQuery;
  const page = ui.tablePage;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const box = useBox(boxRef);
  // Valor que nao cabe no ladrilho: primeiro sem o sinal da moeda, depois a
  // palavra do estado (a do prototipo). Dinheiro nunca sai cortado nem
  // arredondado; o valor inteiro fica no cartao e no nome da mesa.
  const [shrink, setShrink] = useState<Record<string, number>>({});
  useLayoutEffect(() => {
    const over = [...(boxRef.current?.querySelectorAll<HTMLElement>(".np-table small[data-fit]") ?? [])]
      .filter((small) => small.scrollWidth > small.clientWidth + 1)
      .map((small) => small.dataset.fit ?? "");
    if (over.length) {
      setShrink((old) => ({ ...old, ...Object.fromEntries(over.map((key) => [key, (old[key] ?? 0) + 1])) }));
    }
  });
  const many = mesa.tables.length > MANY;
  const list = useMemo(() => filterTables(mesa.tables, query), [mesa.tables, query]);
  // A grade tem 2 px de folga de cada lado (o anel do foco): fora da conta, a
  // ultima coluna saia cortada.
  const fit = fitTables(Math.max(1, list.length), Math.max(0, box.w - 4), Math.max(0, box.h - 4), np.desenhoNovo);
  const per = Math.max(1, fit.cols * fit.rows);
  const pages = Math.max(1, Math.ceil(list.length / per));
  const selectedAt = list.findIndex((table) => table.id === draft.table?.tableId);
  const current = clamp(page ?? (selectedAt >= 0 ? Math.floor(selectedAt / per) : 0), 0, pages - 1);
  const shown = list.slice(current * per, current * per + per);
  // A medida mudou por causa legitima (a janela, a lista que recarregou) com
  // o mesmo filtro: a pagina segue a primeira mesa que estava a vista, e nao o
  // indice, que trocaria as mesas debaixo do operador.
  const anchor = useRef({ per, query, first: shown[0]?.id ?? null });
  useLayoutEffect(() => {
    const last = anchor.current;
    if (last.per !== per && last.query === query && page != null && last.first) {
      const at = list.findIndex((table) => table.id === last.first);
      const next = at >= 0 ? Math.floor(at / per) : page;
      if (next !== page) {
        setUi({ tablePage: next });
        return;
      }
    }
    anchor.current = { per, query, first: shown[0]?.id ?? null };
  });
  const active = Math.max(0, shown.findIndex((table) => table.id === draft.table?.tableId));
  const free = mesa.tables.filter((table) => table.tone === "free").length;
  const locked = mesa.started || draft.submit.state === "sending" || draft.submit.state === "unknown" || draft.submit.state === "elsewhere";
  const amountOf = (table: TableView) =>
    (table.tone === "busy" || table.tone === "kitchen" || table.tone === "call") && table.billCents != null
      ? table.billCents
      : null;
  const word = (table: TableView) => {
    const cents = amountOf(table);
    return cents != null ? np.money(cents) : t(`novoPedido.mesa.tone.${table.tone}`);
  };
  const fitKey = (table: TableView) => `${table.id}|${fit.w}|${amountOf(table)}`;
  const tileText = (table: TableView) => {
    const cents = amountOf(table);
    const level = shrink[fitKey(table)] ?? 0;
    if (cents == null || level >= 2) return t(`novoPedido.mesa.tone.${table.tone}`);
    return level ? np.money(cents).replace(/[^\d.,\s-]/g, "").trim() : np.money(cents);
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => roveKeys(event, fit.cols);
  // PgUp/PgDn com o foco na grade viram a pagina das mesas e o foco vai a
  // primeira mesa dela (B6); fora da grade seguem para quem as tinha.
  const turnPage = useRef<(dir: 1 | -1) => void>(() => {});
  turnPage.current = (dir) => {
    const next = clamp(current + dir, 0, pages - 1);
    if (next === current) return;
    setUi({ tablePage: next });
    np.act.focus("#np-table-first");
  };
  const keys = np.keys;
  useLayoutEffect(() => {
    const bridge = keys.current;
    if (!bridge) return;
    const previous = bridge.page;
    const mine = (dir: 1 | -1) => {
      if (document.activeElement?.closest(".np-mesa-grid") || !previous) turnPage.current(dir);
      else previous(dir);
    };
    bridge.page = mine;
    return () => {
      if (bridge.page === mine) bridge.page = previous;
    };
  }, [keys]);
  return (
    <div className="np-mesa-grid">
      {many ? (
        <label className="np-search np-tfilter">
          <Search size={18} aria-hidden="true" />
          <input
            id="np-tfilter"
            inputMode="numeric"
            autoComplete="off"
            placeholder={t("novoPedido.mesa.filter")}
            aria-label={t("novoPedido.mesa.filterLabel")}
            value={query}
            onChange={(event) => setUi({ tableQuery: event.target.value, tablePage: 0 })}
            onKeyDown={(event) => {
              // Esc com texto so limpa o filtro, como a busca do cardapio; com
              // o filtro vazio, segue para as camadas do modal.
              if (event.key === "Escape" && query) {
                event.preventDefault();
                event.stopPropagation();
                setUi({ tableQuery: "", tablePage: 0 });
                return;
              }
              if (event.key !== "Enter") return;
              event.preventDefault();
              const first = list.find((table) => table.selectable);
              if (first) np.act.pickTable(first.id);
            }}
          />
        </label>
      ) : null}
      <div className="np-tablesbox" ref={boxRef}>
        {box.w && shown.length ? (
          <div
            className="np-tables"
            role="radiogroup"
            aria-label={t("novoPedido.mesa.group")}
            // O tamanho da pagina e o total que a grade declara: o portao de
            // navegador confere os ladrilhos desenhados contra eles.
            data-page-size={per}
            data-total={list.length}
            style={{ ["--cols" as string]: fit.cols, ["--tw" as string]: `${fit.w}px`, ["--th" as string]: `${fit.h}px` }}
            onKeyDown={onKey}
          >
            {shown.map((table, index) => {
              const on = draft.table?.tableId === table.id;
              const off = !table.selectable || (locked && !on);
              return (
                <button
                  type="button"
                  key={table.id}
                  id={index === 0 ? "np-table-first" : undefined}
                  className="np-table"
                  role="radio"
                  data-rv=""
                  data-tone={table.tone}
                  aria-checked={on}
                  aria-disabled={off ? "true" : undefined}
                  tabIndex={index === active ? 0 : -1}
                  aria-label={t("novoPedido.mesa.aria", { code: table.code, status: word(table) })}
                  onClick={() => {
                    if (!off) np.act.pickTable(table.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    // O clique nativo do Enter/Espaco nao corre: a escolha (e a
                    // ida aos itens) e daqui.
                    event.preventDefault();
                    if (!off) np.act.pickTable(table.id, { advance: true });
                  }}
                  onKeyUp={(event) => {
                    if (event.key === " ") event.preventDefault();
                  }}
                >
                  <b>{table.code}</b>
                  <small data-fit={amountOf(table) != null && (shrink[fitKey(table)] ?? 0) < 2 ? fitKey(table) : undefined}>
                    {tileText(table)}
                  </small>
                </button>
              );
            })}
          </div>
        ) : null}
        {!list.length ? <p className="np-help">{t("novoPedido.mesa.noMatch", { query })}</p> : null}
      </div>
      {pages > 1 ? (
        <Pager
          page={current}
          pages={pages}
          label={t("novoPedido.catalog.page", { page: current + 1, pages })}
          prevLabel={t("novoPedido.mesa.prev")}
          nextLabel={t("novoPedido.mesa.next")}
          onPage={(next) => setUi({ tablePage: next })}
          dots={false}
          skipOff
        />
      ) : null}
      <div className="np-tlegend" aria-hidden="true">
        <span>
          <i data-tone="free" />
          {t("novoPedido.mesa.legendFree", { count: free })}
        </span>
        <span>
          <i data-tone="busy" />
          {t("novoPedido.mesa.legendBusy")}
        </span>
        <span>
          <i data-tone="bill" />
          {t("novoPedido.mesa.legendBill")}
        </span>
      </div>
      {np.abilities.tableOpen ? null : <p className="np-help np-lockline">{t("novoPedido.mesa.cantOpen")}</p>}
    </div>
  );
}

function minutesSince(iso: string | null) {
  if (!iso) return 0;
  const at = Date.parse(iso);
  return Number.isFinite(at) ? Math.max(0, Math.floor((Date.now() - at) / 60_000)) : 0;
}

/**
 * Ha quanto tempo a mesa esta aberta: "ha 12 min" ate a primeira hora, depois
 * "ha 2 h 05" e, de 10 h para cima, "ha 40 h". Mora na linha das pessoas: a
 * cabeca ("Mesa 03 · ocupada") cabe numa linha mesmo no cartao estreito de
 * 1366 px, e nunca "ha 2411 min" (B5).
 */
function sinceText(t: Np["t"], minutes: number) {
  if (!minutes) return "";
  if (minutes < 60) return t("novoPedido.mesa.sinceMin", { minutes });
  const hours = Math.floor(minutes / 60);
  if (hours >= 10) return t("novoPedido.mesa.sinceHours", { hours });
  return t("novoPedido.mesa.sinceHm", { hours, mins: String(minutes % 60).padStart(2, "0") });
}

/**
 * O que a mesa escolhida pede antes de lancar e que so ela sabe dizer: o
 * cliente mudou (ou a conta foi para outra mesa), ha cobranca viva na conta,
 * ou ela ja recebeu parte deste pedido (nao troca mais). Cada aviso cabe em 2
 * linhas e tem a saida no proprio cartao (sem toast).
 */
function TableNotes() {
  const np = useNp();
  const { t, draft, mesa } = np;
  const chosen = draft.table;
  if (!chosen) return null;
  const turn = mesa.turn;
  // O gesto nao conseguiu conferir a conta antiga (sem contato): diz no cartao.
  const failed = np.ui.adoptFailed ? (
    <p className="np-help" role="status" id="np-adopt-failed">
      {t("novoPedido.mesa.adoptFailed")}
    </p>
  ) : null;
  if (turn.kind === "moved") {
    return (
      <div className="np-billblock" key="moved">
        <p className="np-msg" data-tone="warn" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t("novoPedido.mesa.moved", { code: chosen.code, to: turn.to.code })}</span>
        </p>
        <button type="button" className="np-btn" data-v="primary" id="np-adopt" onClick={np.act.adoptTable}>
          {t("novoPedido.mesa.goTo", { code: turn.to.code })}
        </button>
        {failed}
      </div>
    );
  }
  if (turn.kind === "turned") {
    return (
      <div className="np-billblock" key="turned">
        <p className="np-msg" data-tone="warn" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t(turn.free ? "novoPedido.mesa.turnedFree" : "novoPedido.mesa.turned", { code: chosen.code })}</span>
        </p>
        <button type="button" className="np-btn" data-v="primary" id="np-adopt" onClick={np.act.adoptTable}>
          {t(turn.free ? "novoPedido.mesa.adoptFree" : "novoPedido.mesa.adopt")}
        </button>
        {failed}
      </div>
    );
  }
  if (mesa.charge) {
    return (
      <p className="np-msg" data-tone="warn" role="status" id="np-charge" key="charge">
        <Lock size={16} aria-hidden="true" />
        <span>{t(mesa.charge === "terminal" ? "novoPedido.mesa.chargeTerminal" : "novoPedido.mesa.chargeOnline")}</span>
      </p>
    );
  }
  if (mesa.started) {
    return (
      <p className="np-help" id="np-started" key="started">
        {t("novoPedido.mesa.startedHere", { code: chosen.code })}
      </p>
    );
  }
  return null;
}

function Detail() {
  const np = useNp();
  const { t, draft, mesa } = np;
  const chosen = draft.table;
  const view = mesa.view;
  if (!chosen) {
    return (
      <section className="np-mesa-side" aria-label={t("novoPedido.mesa.step1")} key="none">
        <h3 className="np-sec-h">{t("novoPedido.mesa.billTitle")}</h3>
        <p className="np-help">{t("novoPedido.mesa.sideHint")}</p>
      </section>
    );
  }
  if (!view) {
    // Escolhida, mas a lista ainda nao chegou ou nao a tem mais.
    const loading = mesa.tablesState !== "ready";
    return (
      <section className="np-mesa-side" aria-label={t("novoPedido.mesa.code", { code: chosen.code })} key={`nv${chosen.tableId}`}>
        <h3 className="np-sec-h">{t("novoPedido.mesa.code", { code: chosen.code })}</h3>
        {loading ? (
          <p className="np-help" role="status">
            {t("novoPedido.mesa.reading")}
          </p>
        ) : (
          <p className="np-msg" data-tone="warn" role="status">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{t("novoPedido.mesa.offList", { code: chosen.code })}</span>
          </p>
        )}
      </section>
    );
  }
  const free = !view.sessionId && !chosen.progress.sessionId;
  if (free) {
    return (
      <section className="np-mesa-side" aria-label={t("novoPedido.mesa.freeTitle")} key={`free${view.id}`}>
        <h3 className="np-sec-h">{t("novoPedido.mesa.freeTitle")}</h3>
        <div className="np-tdetail" data-tone="free">
          <b className="np-thead">{t("novoPedido.mesa.headFree", { code: view.code })}</b>
          <TableNotes />
          {mesa.turn.kind === "ok" ? <p className="np-help">{t("novoPedido.mesa.opensOnLaunch")}</p> : null}
          <div className="np-kv">
            <span className="np-lbl" id="np-people-lbl">
              <Users size={16} aria-hidden="true" />
              {t("novoPedido.mesa.people")}
            </span>
            <span className="np-step" role="group" aria-labelledby="np-people-lbl">
              <button
                type="button"
                id="np-people-less"
                aria-label={t("novoPedido.mesa.peopleLess")}
                aria-disabled={chosen.people <= PEOPLE_MIN || mesa.started ? "true" : undefined}
                onClick={() => !mesa.started && np.act.setPeople(chosen.people - 1)}
              >
                <Minus size={16} aria-hidden="true" />
              </button>
              <span className="np-n" aria-live="polite">
                <span key={chosen.people}>{chosen.people}</span>
              </span>
              <button
                type="button"
                id="np-people-more"
                aria-label={t("novoPedido.mesa.peopleMore")}
                aria-disabled={chosen.people >= PEOPLE_MAX || mesa.started ? "true" : undefined}
                onClick={() => !mesa.started && np.act.setPeople(chosen.people + 1)}
              >
                <Plus size={16} aria-hidden="true" />
              </button>
            </span>
          </div>
        </div>
      </section>
    );
  }
  const minutes = minutesSince(view.openedAt);
  const intent = chosen.reopen && !chosen.progress.resumed;
  let bill = null;
  if (chosen.progress.resumed) {
    bill = (
      <p className="np-msg" data-tone="ok" key="resumed">
        <Check size={16} aria-hidden="true" />
        <span>{t("novoPedido.mesa.resumedNow")}</span>
      </p>
    );
  } else if (mesa.charge) {
    // Cobranca viva: o motivo e o aviso da cobranca (`#np-charge`). "Reabra a
    // conta" ou "os itens entram nela" mandariam mexer na conta que a
    // maquininha (ou o Pix) esta cobrando (M2-2).
    bill = null;
  } else if (mesa.locked && intent) {
    // Conta com pagamento (ou dividida): reabrir a tira da fila do Caixa ate
    // pedirem a conta de novo. O aviso diz isso junto da intencao (M2-3).
    bill = (
      <div className="np-billblock" key="intent">
        <p className="np-msg" data-tone="warn">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            {mesa.paid || mesa.splits
              ? t("novoPedido.mesa.reopenAtLaunchPaid", { code: view.code, amount: np.money(mesa.paid) })
              : t("novoPedido.mesa.reopenAtLaunch", { code: view.code })}
          </span>
        </p>
        <button type="button" className="np-link" id="np-keepbill" disabled={mesa.started} onClick={np.act.keepBill}>
          {t("novoPedido.mesa.keepBill")}
        </button>
      </div>
    );
  } else if (mesa.locked) {
    // O "Ir para os itens" travado aponta para este bloco (`aria-describedby`):
    // o motivo nao fica so no `title`.
    bill = (
      <div className="np-billblock" key="lock" id="np-bill-lock">
        <p className="np-msg" data-tone="warn">
          <Lock size={16} aria-hidden="true" />
          <span>{t("novoPedido.mesa.billLocked")}</span>
        </p>
        {mesa.canReopen ? (
          <button type="button" className="np-btn" data-v="primary" id="np-reopen" onClick={np.act.reopenBill}>
            {t("novoPedido.mesa.reopen")}
          </button>
        ) : (
          <p className="np-help">{t("novoPedido.mesa.managerOnly")}</p>
        )}
      </div>
    );
  } else if (view.requested) {
    bill = (
      <p className="np-msg" data-tone="warn" key="after">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{t("novoPedido.mesa.billAfter")}</span>
      </p>
    );
  }
  return (
    <section className="np-mesa-side" aria-label={t("novoPedido.mesa.billTitle")} key={`occ${view.id}`}>
      <h3 className="np-sec-h">{t("novoPedido.mesa.billTitle")}</h3>
      {/* Conta pedida e ambar mesmo quando a filial deixa lancar (prototipo). */}
      <div className="np-tdetail" data-tone={view.requested && !chosen.progress.resumed ? "bill" : "busy"}>
        <b className="np-thead">{t("novoPedido.mesa.head", { code: view.code, status: t(`novoPedido.mesa.tone.${view.tone}`) })}</b>
        {view.people || minutes ? (
          <span className="np-help" id="np-tsince">
            {[view.people ? t("novoPedido.mesa.peopleCount", { count: view.people }) : "", sinceText(t, minutes)]
              .filter(Boolean)
              .join(" \u00b7 ")}
          </span>
        ) : null}
        <TableNotes />
        {mesa.turn.kind === "ok" ? bill : null}
        <Foreign />
        <BillLines />
      </div>
    </section>
  );
}

/**
 * O rascunho de outra pessoa na mesa: aparece com o nome inteiro, e so vai
 * com "Enviar junto". A lista e medida como a da conta: o que nao cabe vira
 * "+ N itens" com o valor, e o aviso, o botao e o total da conta nunca saem do
 * cartao. O aviso conta unidades ("2× Frango" sao 2 itens). Depois do
 * "Enviar junto" os itens continuam aqui, marcados "vai junto", com o valor:
 * o envio leva o rascunho inteiro, e a conta da mesa fica com eles.
 */
function Foreign() {
  const np = useNp();
  const { t, mesa } = np;
  if (!mesa.foreignCount && !mesa.together.length) return null;
  if (!mesa.foreignCount) {
    // Medida como a do rascunho alheio: o que nao cabe vira "+ N itens".
    return (
      <div className="np-foreign" role="group" aria-labelledby="np-foreign-h" data-done="">
        <p className="np-msg" data-tone="ok" id="np-foreign-h">
          <Check size={16} aria-hidden="true" />
          <span>{t("novoPedido.mesa.togetherOk", { count: mesa.together.reduce((sum, line) => sum + line.qty, 0) })}</span>
        </p>
        <FitLines lines={mesa.together} full />
      </div>
    );
  }
  return (
    <div className="np-foreign" role="group" aria-labelledby="np-foreign-h">
      <p className="np-msg" data-tone="warn" id="np-foreign-h">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{t("novoPedido.mesa.foreign", { count: mesa.foreignUnits ?? mesa.foreignCount })}</span>
      </p>
      {mesa.foreign.length ? <FitLines lines={mesa.foreign} full /> : null}
      <button type="button" className="np-btn" data-v="primary" id="np-together" onClick={np.act.sendTogether}>
        {t("novoPedido.mesa.together")}
      </button>
    </div>
  );
}

/**
 * O que ja esta na conta, com os precos. Com a conta do servidor (`bill.view`)
 * as linhas sao os itens da conta e a soma fecha: itens + servico - desconto =
 * "Na conta". Sem ela, so os itens enviados (sem total: falta o servico). A
 * lista ocupa o que sobra da coluna e o que nao cabe vira "+ N itens" com o
 * valor deles (nunca rola). Falha na leitura: o aviso e anunciado e tem
 * "Tentar de novo".
 */
function BillLines() {
  const np = useNp();
  const { t, mesa } = np;
  if (mesa.billState === "loading" || (mesa.billState === "none" && mesa.linesState === "loading")) {
    return <p className="np-help">{t("novoPedido.mesa.billLoading")}</p>;
  }
  if (mesa.billState === "error" || (mesa.billState === "none" && mesa.linesState === "error")) {
    // Sem `order.view` os pedidos da mesa nunca vao ler: "Tentar de novo" so
    // aparece quando ler de novo pode dar certo.
    const canRetry = mesa.billState === "error" || np.abilities.tableLines;
    return (
      <div className="np-empty np-tbillerr" role="alert">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{t("novoPedido.mesa.billError")}</span>
        {canRetry ? (
          <button type="button" className="np-btn" data-v="ghost" id="np-bill-retry" onClick={mesa.retryBill}>
            <RotateCcw size={16} aria-hidden="true" />
            {t("novoPedido.mesa.retry")}
          </button>
        ) : null}
      </div>
    );
  }
  const bill = mesa.bill;
  if (bill) {
    const lines = mesa.billLines ?? [];
    // O rotulo da taxa diz a porcentagem so quando ela e a da conta (aberta e
    // igual a conta da filial); a conta pedida trava a taxa no valor da hora.
    const pct =
      mesa.servicePercent != null &&
      bill.status === "OPEN" &&
      Math.round(bill.subtotalCents * (mesa.servicePercent / 100)) === bill.serviceFeeCents
        ? mesa.servicePercent
        : null;
    return (
      <>
        {lines.length ? <FitLines lines={lines} /> : <p className="np-help">{t("novoPedido.mesa.billEmpty")}</p>}
        {bill.serviceFeeCents ? (
          <div className="np-kv np-tsvc" id="np-bill-service">
            <span>
              {pct != null
                ? t("novoPedido.mesa.servicePct", { pct: String(pct).replace(".", ",") })
                : t("novoPedido.mesa.service")}
            </span>
            <b>{np.money(bill.serviceFeeCents)}</b>
          </div>
        ) : null}
        {bill.discountCents ? (
          <div className="np-kv np-tsvc" id="np-bill-discount">
            <span>{t("novoPedido.mesa.discount")}</span>
            <b>{t("novoPedido.mesa.minus", { amount: np.money(bill.discountCents) })}</b>
          </div>
        ) : null}
        <div className="np-kv np-ttot" id="np-bill-total">
          <span>{t("novoPedido.mesa.onBill")}</span>
          <b>{np.money(bill.totalCents)}</b>
        </div>
        {mesa.paid ? (
          <div className="np-kv np-tsvc" id="np-bill-paid">
            <span>{t("novoPedido.mesa.paidSoFar", { amount: np.money(mesa.paid) })}</span>
            <b>{t("novoPedido.mesa.due", { amount: np.money(Math.max(0, bill.totalCents - mesa.paid)) })}</b>
          </div>
        ) : null}
      </>
    );
  }
  const sent = (mesa.lines ?? []).filter((line) => !line.draft);
  const itemsCents = sent.reduce((sum, line) => sum + line.cents, 0);
  return (
    <>
      {sent.length ? <FitLines lines={sent} /> : <p className="np-help">{t("novoPedido.mesa.billEmpty")}</p>}
      {sent.length ? (
        <div className="np-kv np-ttot" id="np-bill-items">
          <span>{t("novoPedido.mesa.itemsSent")}</span>
          <b>{np.money(itemsCents)}</b>
        </div>
      ) : null}
    </>
  );
}

/**
 * A lista medida: monta com a lista (a medida nasce com ela). O nome quebra
 * em ate 2 linhas (o rascunho alheio, `full`, sai inteiro), entao a altura de
 * cada linha varia: a medida corre de novo quando o conteudo muda, e nao so
 * quando muda a quantidade de linhas. O rascunho alheio nunca vira so
 * "+ N itens": o caixa confirma vendo pelo menos o primeiro nome (B3).
 *
 * No rascunho alheio o "+ N itens" e um botao que abre a lista inteira ali
 * mesmo (nome inteiro, quantidade e valor). Aberta, a lista vai em paginas
 * medidas ("1 de 2") quando nem com a conta enviada cedendo o lugar ela cabe:
 * nunca rola, e o "Enviar junto" e o total da conta ficam no cartao. O cartao
 * monta de novo ao trocar de mesa, entao ela volta fechada.
 */
/** A linha da paginacao na lista aberta: os botoes de 44 px e o respiro. */
const PAGER_ROW = 50;

function FitLines({ lines, full = false }: { lines: SessionLine[]; full?: boolean }) {
  const np = useNp();
  const { t } = np;
  const ref = useRef<HTMLUListElement | null>(null);
  const box = useBox(ref);
  const [hidden, setHidden] = useState(0);
  const [open, setOpen] = useState(false);
  const [starts, setStarts] = useState<number[]>([0]);
  const [page, setPage] = useState(0);
  const listId = useId();
  const content = lines.map((line) => `${line.id}:${line.qty}:${line.name}`).join("|");
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const rows = [...list.querySelectorAll<HTMLElement>("li[data-row]")];
    rows.forEach((row) => row.removeAttribute("data-off"));
    const more = list.querySelector<HTMLElement>("li.np-tmore");
    more?.removeAttribute("data-off");
    if (open) {
      // Aberta: com todas as linhas na tela, a lista fica no lugar que o cartao
      // da (espremida). Cabe tudo: uma pagina so. Nao cabe: cada pagina leva
      // as linhas que cabem acima dos controles (o "Recolher" e a paginacao,
      // contada mesmo antes de aparecer, para a medida nao oscilar), e pelo
      // menos uma.
      const next = [0];
      if (list.scrollHeight > list.clientHeight + 1) {
        const pager = more?.querySelector<HTMLElement>(".np-pager") ?? null;
        const controls = (more?.offsetHeight ?? 0) - (pager?.offsetHeight ?? 0) + (pager?.offsetHeight || PAGER_ROW);
        const room = list.clientHeight - controls;
        let used = 0;
        rows.forEach((row, index) => {
          const height = row.offsetHeight;
          if (index > next[next.length - 1] && used + height > room + 1) {
            next.push(index);
            used = 0;
          }
          used += height;
        });
      }
      if (next.join() !== starts.join()) setStarts(next);
      const current = Math.min(page, next.length - 1);
      const from = next[current];
      const to = next[current + 1] ?? rows.length;
      rows.forEach((row, index) => {
        if (index < from || index >= to) row.setAttribute("data-off", "");
      });
      if (current !== page) setPage(current);
      return;
    }
    // Quantas linhas ficam sempre a vista: o rascunho alheio, uma.
    const keep = full ? Math.min(1, rows.length) : 0;
    let off = 0;
    for (let index = rows.length - 1; index >= keep && list.scrollHeight > list.clientHeight + 1; index -= 1) {
      rows[index].setAttribute("data-off", "");
      off += 1;
    }
    if (off && rows.length - off > keep) {
      // A linha "+ N itens" ocupa uma linha: esconde mais uma se faltar lugar.
      if (list.scrollHeight > list.clientHeight + 1) {
        rows[rows.length - off - 1].setAttribute("data-off", "");
        off += 1;
      }
    }
    // A conta ja enviada sem lugar nem para o "+ N itens" (o rascunho alheio
    // tomou o cartao): some inteira, e o total da conta segue no pe (B3).
    if (!full && off === rows.length && more && list.scrollHeight > list.clientHeight + 1) more.setAttribute("data-off", "");
    if (off !== hidden) setHidden(off);
  }, [box.h, box.w, full, hidden, content, open, page, starts]);
  // "+ N itens" conta unidades, como o aviso: "2× Frango" escondido sao 2.
  const rest = hidden ? lines.slice(lines.length - hidden) : [];
  const moreText = t("novoPedido.mesa.moreLines", { count: rest.reduce((sum, line) => sum + line.qty, 0) });
  const moreCents = np.money(rest.reduce((sum, line) => sum + line.cents, 0));
  const pages = starts.length;
  const current = Math.min(page, pages - 1);
  // O mesmo botao abre e fecha (o foco fica nele); Enter e Espaco sao do botao.
  const toggle = full ? (
    <button
      type="button"
      key="toggle"
      className="np-tmore-btn"
      aria-expanded={open}
      aria-controls={listId}
      onClick={() => {
        setOpen(!open);
        setPage(0);
      }}
    >
      {open ? (
        <span>{t("novoPedido.mesa.foreignLess")}</span>
      ) : (
        <>
          <span>{moreText}</span>
          <b>{moreCents}</b>
        </>
      )}
    </button>
  ) : null;
  return (
    <ul className={`np-tlines np-tlines-fit${full ? " np-tlines-full" : ""}`} ref={ref} id={listId}>
      {lines.map((line) => (
        <li key={line.id} data-row="">
          <span>{t("novoPedido.mesa.lineQty", { qty: line.qty, name: line.name })}</span>
          <b>{np.money(line.cents)}</b>
        </li>
      ))}
      {hidden || open ? (
        <li className="np-tmore" key="more" data-open={open ? "" : undefined} data-btn={toggle ? "" : undefined}>
          {open && pages > 1 ? (
            <Pager
              key="pager"
              page={current}
              pages={pages}
              label={t("novoPedido.catalog.page", { page: current + 1, pages })}
              prevLabel={t("novoPedido.mesa.foreignPrev")}
              nextLabel={t("novoPedido.mesa.foreignNext")}
              onPage={setPage}
              dots={false}
              skipOff
            />
          ) : null}
          {toggle ?? [
            <span key="text">{moreText}</span>,
            <b key="cents">{moreCents}</b>,
          ]}
        </li>
      ) : null}
    </ul>
  );
}
