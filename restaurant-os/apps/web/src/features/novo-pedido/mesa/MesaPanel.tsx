import "./novo-pedido-mesa.css";
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AlertTriangle, Check, Lock, Minus, Plus, RotateCcw, Search, Users } from "lucide-react";
import { useNp } from "../np-context";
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
 * que ja esta na conta com os precos, ocupando a coluna sem cartao vazio (M1).
 *
 * Conta pedida (M3): o bloqueio aparece ja aqui, com a saida. "Reabrir a
 * conta" so marca a intencao (o PATCH sai ao lancar, logo antes dos itens);
 * sem a permissao, "So gerente ou caixa reabre. Ou troque a mesa."
 *
 * Rascunho de outra pessoa na mesa (Q4): os itens aparecem e "Enviar junto"
 * e a confirmacao de que vao para a cozinha com os deste pedido.
 *
 * Teclado: as setas andam pela grade na ordem dela (Home e End vao as
 * pontas, como no prototipo); Enter ou Espaco escolhem a mesa e, quando nada
 * trava (conta pedida sem reabrir, rascunho alheio esperando), seguem aos
 * itens, como "Ir para os itens". O toque so escolhe.
 *
 * Comentario sem acento (catraca de i18n).
 */

const GAP = 6;
const MIN_W = 64;
const MIN_H = 52;
const MAX_W = 150;
const MAX_H = 104;
const MANY = 16;

/** Mesas do tamanho que a caixa comporta (o mesmo calculo do prototipo). */
function fitTables(count: number, width: number, height: number) {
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
    <div className={`np-mesa np-client${wide ? "" : " np-mesa-one"}`} data-step="client">
      <Tables />
      <Detail />
    </div>
  );
}

function Tables() {
  const np = useNp();
  const { t, mesa } = np;

  if (mesa.tablesState !== "ready") {
    return (
      <div className="np-mesa-grid" key="state">
        {mesa.tablesState === "error" ? (
          <div className="np-empty" role="alert">
            <AlertTriangle size={18} aria-hidden="true" />
            <span>{t("novoPedido.mesa.loadError")}</span>
            <button type="button" className="np-btn" data-v="ghost" id="np-tables-retry" onClick={mesa.retryTables}>
              <RotateCcw size={16} aria-hidden="true" />
              {t("novoPedido.mesa.retry")}
            </button>
          </div>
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

/** A grade pronta: monta junto da caixa medida (a medida nasce com ela). */
function TableGrid() {
  const np = useNp();
  const { t, draft, mesa } = np;
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<number | null>(null);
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
  const fit = fitTables(Math.max(1, list.length), Math.max(0, box.w - 4), Math.max(0, box.h - 4));
  const per = Math.max(1, fit.cols * fit.rows);
  const pages = Math.max(1, Math.ceil(list.length / per));
  const selectedAt = list.findIndex((table) => table.id === draft.table?.tableId);
  const current = clamp(page ?? (selectedAt >= 0 ? Math.floor(selectedAt / per) : 0), 0, pages - 1);
  const shown = list.slice(current * per, current * per + per);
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
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
            onKeyDown={(event) => {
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
          onPage={setPage}
          dots={false}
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

function Detail() {
  const np = useNp();
  const { t, draft, mesa } = np;
  const chosen = draft.table;
  const view = mesa.view;
  if (!chosen || !view) {
    return (
      <section className="np-mesa-side" aria-label={t("novoPedido.mesa.step1")} key="none">
        <h3 className="np-sec-h">{t("novoPedido.mesa.step1")}</h3>
        <p className="np-help">{t("novoPedido.mesa.pickHint")}</p>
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
          <p className="np-help">{t("novoPedido.mesa.opensOnLaunch")}</p>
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
  } else if (mesa.locked && intent) {
    bill = (
      <div className="np-billblock" key="intent">
        <p className="np-msg" data-tone="warn">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t("novoPedido.mesa.reopenAtLaunch", { code: view.code })}</span>
        </p>
        <button type="button" className="np-link" id="np-keepbill" disabled={mesa.started} onClick={np.act.keepBill}>
          {t("novoPedido.mesa.keepBill")}
        </button>
      </div>
    );
  } else if (mesa.locked) {
    bill = (
      <div className="np-billblock" key="lock">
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
      <div className="np-tdetail" data-tone={mesa.locked && !chosen.progress.resumed ? "bill" : "busy"}>
        <b className="np-thead">
          {minutes
            ? t("novoPedido.mesa.headSince", { code: view.code, status: t(`novoPedido.mesa.tone.${view.tone}`), minutes })
            : t("novoPedido.mesa.head", { code: view.code, status: t(`novoPedido.mesa.tone.${view.tone}`) })}
        </b>
        {view.people ? <span className="np-help">{t("novoPedido.mesa.peopleCount", { count: view.people })}</span> : null}
        {bill}
        <Foreign />
        <BillLines />
      </div>
    </section>
  );
}

/** O rascunho de outra pessoa na mesa: aparece, e so vai com "Enviar junto". */
function Foreign() {
  const np = useNp();
  const { t, mesa } = np;
  if (!mesa.foreignCount) return null;
  return (
    <div className="np-foreign" role="group" aria-labelledby="np-foreign-h">
      <p className="np-msg" data-tone="warn" id="np-foreign-h">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{t("novoPedido.mesa.foreign", { count: mesa.foreignCount })}</span>
      </p>
      <ul className="np-tlines">
        {mesa.foreign.map((line) => (
          <li key={line.id}>
            <span>{t("novoPedido.mesa.lineQty", { qty: line.qty, name: line.name })}</span>
            <b>{np.money(line.cents)}</b>
          </li>
        ))}
      </ul>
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
 * valor deles (nunca rola, nunca deixa cartao vazio).
 */
function BillLines() {
  const np = useNp();
  const { t, mesa } = np;
  if (mesa.billState === "loading" || (mesa.billState === "none" && mesa.linesState === "loading")) {
    return <p className="np-help">{t("novoPedido.mesa.billLoading")}</p>;
  }
  if (mesa.billState === "error" || (mesa.billState === "none" && mesa.linesState === "error")) {
    return <p className="np-help">{t("novoPedido.mesa.billError")}</p>;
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

/** A lista medida: monta com a lista (a medida nasce com ela). */
function FitLines({ lines }: { lines: SessionLine[] }) {
  const np = useNp();
  const { t } = np;
  const ref = useRef<HTMLUListElement | null>(null);
  const box = useBox(ref);
  const [hidden, setHidden] = useState(0);
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const rows = [...list.querySelectorAll<HTMLElement>("li[data-row]")];
    rows.forEach((row) => row.removeAttribute("data-off"));
    let off = 0;
    for (let index = rows.length - 1; index >= 0 && list.scrollHeight > list.clientHeight + 1; index -= 1) {
      rows[index].setAttribute("data-off", "");
      off += 1;
    }
    if (off && rows.length - off > 0) {
      // A linha "+ N itens" ocupa uma linha: esconde mais uma se faltar lugar.
      if (list.scrollHeight > list.clientHeight + 1) {
        rows[rows.length - off - 1].setAttribute("data-off", "");
        off += 1;
      }
    }
    if (off !== hidden) setHidden(off);
  }, [box.h, box.w, hidden, lines.length]);
  return (
    <ul className="np-tlines np-tlines-fit" ref={ref}>
      {lines.map((line) => (
        <li key={line.id} data-row="">
          <span>{t("novoPedido.mesa.lineQty", { qty: line.qty, name: line.name })}</span>
          <b>{np.money(line.cents)}</b>
        </li>
      ))}
      {hidden ? (
        <li className="np-tmore" key="more">
          <span>{t("novoPedido.mesa.moreLines", { count: hidden })}</span>
          <b>{np.money(lines.slice(lines.length - hidden).reduce((sum, line) => sum + line.cents, 0))}</b>
        </li>
      ) : null}
    </ul>
  );
}
