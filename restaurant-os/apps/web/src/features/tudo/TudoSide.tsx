import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  RefreshCcw,
  Ban,
  Bike,
  Check,
  Eye,
  MoreHorizontal,
  Undo2,
} from "lucide-react";
import type { DeliveryDto, RestaurantTable } from "../../lib/api";
import type { TudoFeedback } from "./use-tudo-actions";
import {
  cardMatches,
  readyQueueCount,
  stopReadinessOf,
  tableTone,
  tablesSummary,
  type CourierBlock,
  type CourierPanel,
  type CourierStop,
  type TudoCard,
} from "./tudo-model";
import { clock, firstName, initialOf, money, useOverflowCount } from "./tudo-view";
import { TudoMenu, type TudoMenuItem } from "./TudoMenu";
import { stopLabel } from "./tudo-stop-label";

/*
 * O PAINEL DA DIREITA: os motoboys (cada um com a fila e a saida dele) e as
 * mesas. A fase do motoboy vem do servidor (`DeliveryRunDto.phase`), o valor
 * a recolher vem do resumo da saida (`collect`) -- nada e somado aqui.
 *
 * PRONTO PELO TEMPO (15/11/2026): o "deve estar pronto" nunca sai antes do
 * toque. O "Despachar N" da fila conta so o que a cozinha ja deu pronto
 * (`readyQueueCount`); cada parada da fila diz se esta em preparo ou se deve
 * estar pronta (`stopReadinessOf`), sempre com o dinheiro depois; e o motoboy
 * livre diz "Na loja · N a confirmar" (ambar) quando ha entrega da loja
 * esperando a confirmacao -- o toque leva a Preparando e acende o contorno
 * desses cartoes. Na loja, a fila dele e o "Vai levar", e o "pode sair" so
 * vale para o que a cozinha ja deu pronto.
 */

/** Ladrilho de mesa: largura minima e altura (as mesmas do CSS). */
const TABLE_TILE_MIN = 54;
const TABLE_TILE_HEIGHT = 40;
/** Recuo do painel (10 + 8) e da grade (2 + 2). */
const TABLE_PANEL_CHROME = 22;

export type CourierHandlers = {
  dispatchFor: (block: CourierBlock) => void;
  collect: (block: CourierBlock) => void;
  openDelivery: () => void;
  openStop: (stop: CourierStop) => void;
  settle: (delivery: DeliveryDto) => void;
  swap: (deliveries: DeliveryDto[]) => void;
  remove: (deliveries: DeliveryDto[]) => void;
  cancel: (card: TudoCard) => void;
  toggle: (card: TudoCard) => void;
};

export type CourierAbilities = {
  dispatch: boolean;
  assign: boolean;
  deliver: boolean;
  collect: boolean;
  cancel: boolean;
};

function StopRow({
  stop,
  index,
  queued,
  leaving = false,
  picking,
  picked,
  dimmed,
  busy,
  feedback,
  abilities,
  handlers,
}: {
  stop: CourierStop;
  index: number;
  queued: boolean;
  /** Na loja, sem saida ("Vai levar"): a marca e a linha dizem se ja pode sair. */
  leaving?: boolean;
  picking: boolean;
  picked: boolean;
  dimmed: boolean;
  busy: boolean;
  feedback: TudoFeedback | undefined;
  abilities: CourierAbilities;
  handlers: CourierHandlers;
}) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const delivery = stop.delivery;
  const name = stop.card?.name || delivery.customerName || t("tudo.card.noName");
  const out = delivery.status === "DISPATCHED";
  /*
   * Na fila (ainda na loja), o que a cozinha diz vem antes do dinheiro, que
   * nunca se perde ("em preparo · R$ 42,00 · cobrar"), em ate 2 linhas. O
   * "deve estar pronto" so do que o modelo ja pos no grupo: com tela na
   * cozinha, so o que passou do prazo (K3); o resto diz "em preparo". O
   * "pronto · pode sair" so na loja; na fila de quem esta na rua, o pronto
   * diz so o dinheiro.
   */
  const readiness = delivery.status === "ASSIGNED" ? stopReadinessOf(stop) : null;
  let state: string | null = null;
  if (readiness === "ready" && leaving) state = t("tudo.ready.couriers.stopReady");
  else if (readiness === "due" && stop.card?.inGroup) state = t("tudo.ready.couriers.stopDue");
  else if (readiness === "due" || readiness === "cooking") state = t("tudo.ready.couriers.stopFire");
  const money = stopLabel(stop, t);
  // "Cliente · #412" na loja, como no prototipo; na rua, so o nome. Sem nome,
  // o cartao ja se chama pelo codigo: nao repete.
  const code = leaving && stop.card?.code && stop.card.code !== name ? stop.card.code : null;
  const items: TudoMenuItem[] = [];
  if (stop.card) {
    items.push({
      id: "open",
      label: t("tudo.menu.open"),
      icon: <Eye size={16} aria-hidden="true" />,
      onSelect: () => handlers.openStop(stop),
    });
  }
  if (out && abilities.deliver) {
    items.push({
      id: "delivered",
      label: t("tudo.menu.delivered"),
      icon: <Check size={16} aria-hidden="true" />,
      onSelect: () => handlers.settle(delivery),
    });
  }
  if (abilities.assign && !stop.done) {
    items.push({
      id: "swap",
      label: t("tudo.menu.swap"),
      icon: <RefreshCcw size={16} aria-hidden="true" />,
      onSelect: () => handlers.swap([delivery]),
    });
    items.push({
      id: "remove",
      label: t("tudo.menu.remove"),
      icon: <Undo2 size={16} aria-hidden="true" />,
      onSelect: () => handlers.remove([delivery]),
    });
  }
  if (abilities.cancel && stop.card && !stop.done) {
    const card = stop.card;
    items.push({
      id: "cancel",
      label: t("tudo.menu.cancel"),
      icon: <Ban size={16} aria-hidden="true" />,
      tone: "danger",
      onSelect: () => handlers.cancel(card),
    });
  }
  const selectable = picking && Boolean(stop.card) && !stop.done;
  return (
    <li
      className="tudo-stop"
      data-tudo-flip={stop.card?.stage === "courier" ? stop.card.key : `stop:${delivery.id}`}
      data-done={stop.done ? "" : undefined}
      data-queued={queued ? "" : undefined}
      data-picked={picked ? "" : undefined}
      data-dim={dimmed ? "" : undefined}
      data-busy={busy ? "" : undefined}
    >
      {stop.done ? (
        <span className="tudo-stop-mark" data-tone="ok" aria-hidden="true">
          <Check size={13} strokeWidth={3} />
        </span>
      ) : selectable && stop.card ? (
        <label className="tudo-pick" data-size="row">
          <input
            type="checkbox"
            checked={picked}
            onChange={() => stop.card && handlers.toggle(stop.card)}
            aria-label={t("tudo.card.pick", { name })}
          />
          <span className="tudo-pick-box" aria-hidden="true">
            {picked ? <Check size={12} strokeWidth={3} /> : null}
          </span>
        </label>
      ) : leaving ? (
        <span className="tudo-stop-mark" aria-hidden="true">
          {readiness === "ready" ? <Check size={13} strokeWidth={3} /> : "·"}
        </span>
      ) : (
        <span className="tudo-stop-mark" aria-hidden="true">
          {queued ? "·" : index + 1}
        </span>
      )}
      <button
        type="button"
        className="tudo-stop-name"
        onClick={() =>
          selectable && stop.card ? handlers.toggle(stop.card) : stop.card ? handlers.openStop(stop) : undefined
        }
        disabled={!stop.card && !selectable}
      >
        <b>{code ? `${name} · ${code}` : name}</b>
        <small data-wrap={state && !feedback ? "" : undefined}>
          {feedback ? feedback.text : state ? `${state} · ${money}` : money}
        </small>
      </button>
      {out && abilities.deliver && !picking ? (
        <button
          type="button"
          className="tudo-btn"
          data-variant="tonal"
          data-size="xs"
          data-compact=""
          disabled={busy}
          aria-label={`${t("tudo.couriers.rowDelivered")} · ${name}`}
          onClick={() => handlers.settle(delivery)}
        >
          <Check size={15} strokeWidth={2.6} aria-hidden="true" />
          <span className="tudo-btn-label">{t("tudo.couriers.rowDelivered")}</span>
        </button>
      ) : null}
      {!picking && items.length > 0 && !stop.done ? (
        <button
          type="button"
          className="tudo-dots"
          aria-label={t("tudo.couriers.actions", { name })}
          aria-haspopup="menu"
          aria-expanded={menu ? true : false}
          onClick={(event) => setMenu(menu ? null : event.currentTarget)}
        >
          <MoreHorizontal size={18} aria-hidden="true" />
        </button>
      ) : null}
      {menu ? (
        <TudoMenu
          anchor={menu}
          label={t("tudo.couriers.actions", { name })}
          items={items}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </li>
  );
}

function CourierBlockView({
  block,
  now,
  pendingCount,
  dueCount,
  onShowDue,
  query,
  picking,
  selected,
  busy,
  feedback,
  abilities,
  handlers,
}: {
  block: CourierBlock;
  now: number;
  pendingCount: number;
  /** Entregas da loja que esperam a confirmacao do pronto (`awaitingOwnDelivery`). */
  dueCount: number;
  onShowDue?: () => void;
  query: string;
  picking: boolean;
  selected: ReadonlySet<string>;
  busy: ReadonlySet<string>;
  feedback: ReadonlyMap<string, TudoFeedback>;
  abilities: CourierAbilities;
  handlers: CourierHandlers;
}) {
  const { t } = useTranslation();
  const { courier, phase, run, stops, queue, collect } = block;
  const name = firstName(courier.name) || courier.name;
  const courierBusy = busy.has(`courier:${courier.id}`);
  const courierFeedback = feedback.get(`courier:${courier.id}`);
  let tag: { tone: string; text: string };
  let sub: ReactNode;
  let action: { label: string; variant: string; run: () => void; disabled?: boolean } | null = null;
  let progress: number | null = null;

  if (phase === "onRoute") {
    tag = { tone: "info", text: t("tudo.couriers.onRouteTag") };
    const out = run?.dispatchedAt ?? null;
    const back = run?.returnDueAt ?? null;
    sub = back
      ? t("tudo.couriers.outBack", { out: clock(out), back: clock(back) })
      : t("tudo.couriers.outOnly", { out: clock(out) });
    if (out && back) {
      const start = Date.parse(out);
      const end = Date.parse(back);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        progress = Math.min(1, Math.max(0.04, (now - start) / (end - start)));
        if (now > end) tag = { tone: "warn", text: t("tudo.couriers.backLate") };
      }
    }
  } else if (phase === "returning" || phase === "atStore" || phase === "pending") {
    tag = {
      tone: phase === "pending" ? "warn" : "attention",
      text:
        phase === "pending"
          ? t("tudo.couriers.pending")
          : phase === "returning"
            ? t("tudo.couriers.returning")
            : t("tudo.couriers.atStore"),
    };
    if (collect?.kind === "amount") {
      sub = t("tudo.couriers.hands", { amount: money(collect.cents) });
      if (abilities.collect) {
        action = {
          label: t("tudo.couriers.collectAmount", { amount: money(collect.cents) }),
          variant: "primary",
          run: () => handlers.collect(block),
        };
      }
    } else if (collect?.kind === "noCash") {
      sub = t("tudo.couriers.handsNone");
      if (abilities.collect) {
        action = { label: t("tudo.couriers.collect"), variant: "primary", run: () => handlers.collect(block) };
      }
    } else if (collect?.kind === "resolve" || collect?.kind === "unavailable") {
      sub = t("tudo.sheet.collect.resolve");
      action = { label: t("tudo.couriers.resolve"), variant: "tonal", run: handlers.openDelivery };
    } else {
      sub = t("tudo.couriers.stillOut");
    }
  } else {
    /*
     * NA LOJA (livre ou com fila), espec. 2.5 e prototipo aprovado: primeiro a
     * entrega da loja que espera o pronto ("Na loja · 2 a confirmar", o toque
     * leva a Preparando), depois o pedido pronto ja com ele ("pode sair"),
     * depois a entrega pronta sem motoboy ("Na loja"), senao "nada pronto".
     */
    tag = { tone: "ok", text: t("tudo.couriers.available") };
    // So sai o que a cozinha ja deu pronto: o "deve estar pronto" espera o toque.
    const readyCount = readyQueueCount(queue);
    sub =
      dueCount > 0 && onShowDue ? (
        <button type="button" className="tudo-crew-link" data-tone="warn" onClick={onShowDue}>
          {t("tudo.ready.couriers.due", { count: dueCount })}
        </button>
      ) : readyCount > 0 ? (
        t("tudo.ready.couriers.canGo")
      ) : pendingCount > 0 ? (
        t("tudo.couriers.readyToGo")
      ) : (
        t("tudo.couriers.idle")
      );
    if (readyCount > 0 && abilities.dispatch) {
      action = {
        label: t("tudo.couriers.dispatchN", { count: readyCount }),
        variant: "primary",
        run: () => handlers.dispatchFor(block),
      };
    } else if (pendingCount > 0 && abilities.dispatch && abilities.assign) {
      action = { label: t("tudo.couriers.choose"), variant: "line", run: () => handlers.dispatchFor(block) };
    }
  }

  const rowProps = (stop: CourierStop) => {
    const key = stop.card?.key ?? `delivery:${stop.delivery.id}`;
    return {
      picking,
      picked: selected.has(key),
      dimmed: Boolean(query) && !(stop.card ? cardMatches(stop.card, query) : stop.delivery.customerName.toLowerCase().includes(query.toLowerCase())),
      busy: busy.has(key) || busy.has(`delivery:${stop.delivery.id}`),
      feedback: feedback.get(key) ?? feedback.get(`delivery:${stop.delivery.id}`),
      abilities,
      handlers,
    };
  };

  return (
    <div
      className="tudo-crew"
      data-tudo-card=""
      data-phase={phase}
      data-busy={courierBusy ? "" : undefined}
    >
      <div className="tudo-crew-head">
        <span className="tudo-avatar" aria-hidden="true">
          {initialOf(courier.name)}
        </span>
        <span className="tudo-crew-title">
          <b>{name}</b>
          <span className="tudo-tag" data-tone={tag.tone}>
            {tag.text}
          </span>
        </span>
        <span className="tudo-crew-sub">
          {courierFeedback ? (
            <span
              className="tudo-tone"
              data-tone={courierFeedback.tone === "error" ? "danger" : "ok"}
              role={courierFeedback.tone === "error" ? "alert" : "status"}
            >
              {courierFeedback.text}
            </span>
          ) : (
            sub
          )}
        </span>
        {action && !picking ? (
          <button
            type="button"
            className="tudo-btn"
            data-variant={action.variant}
            data-size="sm"
            disabled={courierBusy || action.disabled}
            onClick={action.run}
          >
            {action.variant === "primary" && phase === "queue" ? <Bike size={16} aria-hidden="true" /> : null}
            {courierBusy ? t("tudo.card.working") : action.label}
          </button>
        ) : null}
        {progress !== null ? (
          <span className="tudo-progress" data-size="thin" aria-hidden="true">
            <i style={{ transform: `scaleX(${progress.toFixed(3)})` }} />
          </span>
        ) : null}
      </div>
      {stops.length > 0 || queue.length > 0 ? (
        <ul className="tudo-stops">
          {stops.map((stop, index) => (
            <StopRow key={stop.delivery.id} stop={stop} index={index} queued={false} {...rowProps(stop)} />
          ))}
          {/* Na rua: o que fica para a volta. Na loja: o que ele vai levar. */}
          {queue.length > 0 ? (
            <li className="tudo-stops-head" aria-hidden="true">
              {run ? t("tudo.couriers.queueAfter") : t("tudo.ready.couriers.willTake")}
            </li>
          ) : null}
          {queue.map((stop, index) => (
            <StopRow
              key={stop.delivery.id}
              stop={stop}
              index={index}
              queued={Boolean(run)}
              leaving={!run}
              {...rowProps(stop)}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function TudoCouriers({
  panel,
  now,
  query,
  picking,
  selected,
  busy,
  feedback,
  abilities,
  handlers,
  onShowAll,
  dueCount = 0,
  onShowDue,
}: {
  panel: CourierPanel;
  now: number;
  query: string;
  picking: boolean;
  selected: ReadonlySet<string>;
  busy: ReadonlySet<string>;
  feedback: ReadonlyMap<string, TudoFeedback>;
  abilities: CourierAbilities;
  handlers: CourierHandlers;
  /** Ausente = folha "ver todos": mostra todos, sem esconder nenhum. */
  onShowAll?: () => void;
  /** "Na loja · N a confirmar": as entregas da loja que esperam o pronto. */
  dueCount?: number;
  /** O toque leva a Preparando e acende o contorno desses cartoes. */
  onShowDue?: () => void;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement | null>(null);
  // Como as colunas: o que nao cabe some e o rodape diz quantos. A ordem ja
  // poe em cima quem precisa de gente (recolher, despachar); quem esta na rua
  // e o primeiro a ficar para o "ver todos".
  const revision = `${panel.blocks
    .map((block) => `${block.courier.id}:${block.phase}:${block.stops.length}:${block.queue.length}`)
    .join(",")}|${picking}|${busy.size}|${feedback.size}|${onShowAll ? 1 : 0}`;
  const hiddenCount = useOverflowCount(listRef, onShowAll ? revision : "");
  const hint = [
    panel.counts.free ? t("tudo.couriers.free", { count: panel.counts.free }) : "",
    panel.counts.onRoute ? t("tudo.couriers.onRoute", { count: panel.counts.onRoute }) : "",
    panel.counts.collect ? t("tudo.couriers.collectCount", { count: panel.counts.collect }) : "",
    panel.offline ? t("tudo.couriers.offline", { count: panel.offline }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <section className="tudo-panel" data-col="couriers" aria-labelledby="tudo-col-couriers">
      <header className="tudo-colhead">
        <h2 id="tudo-col-couriers">{t("tudo.couriers.title")}</h2>
        <span className="tudo-count" aria-hidden="true">
          {panel.blocks.length}
        </span>
        <span className="tudo-hint">{hint}</span>
      </header>
      <div className="tudo-crews" ref={listRef}>
        {panel.blocks.length === 0 ? (
          <div className="tudo-empty" data-size="sm">
            <Bike size={22} strokeWidth={1.6} aria-hidden="true" />
            <span>{t("tudo.couriers.empty")}</span>
            <small>{t("tudo.couriers.emptyHint")}</small>
          </div>
        ) : (
          panel.blocks.map((block) => (
            <CourierBlockView
              key={`${block.courier.id}:${block.phase}`}
              block={block}
              now={now}
              pendingCount={panel.pending.length}
              dueCount={dueCount}
              onShowDue={onShowDue}
              query={query}
              picking={picking}
              selected={selected}
              busy={busy}
              feedback={feedback}
              abilities={abilities}
              handlers={handlers}
            />
          ))
        )}
        {onShowAll && hiddenCount > 0 ? (
          <button type="button" className="tudo-more" onClick={onShowAll}>
            {t("tudo.couriers.more", { count: hiddenCount })}
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function TudoTables({
  tables,
  onOpen,
  onOpenFloor,
}: {
  tables: readonly RestaurantTable[];
  onOpen: (table: RestaurantTable) => void;
  onOpenFloor: () => void;
}) {
  const { t } = useTranslation();
  const summary = tablesSummary(tables);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const count = summary.sorted.length;
  /*
   * A ALTURA DO PAINEL DE MESAS E CALCULADA, nao medida do conteudo: com o
   * conteudo, esconder uma fileira encolhia o painel, o de motoboys crescia e
   * os dois se remediam em ciclo (306 <-> 333 px a cada quadro). Aqui ela sai
   * do numero de mesas e da largura -- a mesma conta em todo quadro -- e o CSS
   * limita a 40% da coluna; o que nao couber vira "+ N mesas".
   */
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const grid = gridRef.current;
    if (!panel || !grid) return undefined;
    const fit = () => {
      const gap = parseFloat(getComputedStyle(grid).columnGap) || 6;
      const columns = Math.max(1, Math.floor((grid.clientWidth - 4 + gap) / (TABLE_TILE_MIN + gap)));
      const rows = Math.max(1, Math.ceil(count / columns));
      const head = panel.querySelector(".tudo-colhead")?.getBoundingClientRect().height ?? 34;
      const natural = Math.ceil(head + rows * TABLE_TILE_HEIGHT + (rows - 1) * gap + TABLE_PANEL_CHROME);
      panel.style.setProperty("--tudo-tables-h", `${natural}px`);
    };
    fit();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    observer?.observe(panel.parentElement ?? panel);
    return () => observer?.disconnect();
  }, [count]);
  const hiddenCount = useOverflowCount(
    gridRef,
    summary.sorted.map((table) => `${table.id}:${table.status}`).join(","),
  );
  const calling = summary.calling;
  const callingTone = calling ? tableTone(calling) : null;
  return (
    <section ref={panelRef} className="tudo-panel" data-col="tables" aria-labelledby="tudo-col-tables">
      <header className="tudo-colhead">
        <h2 id="tudo-col-tables">{t("tudo.tables.title")}</h2>
        <span className="tudo-count" aria-hidden="true">
          {summary.occupied}
        </span>
        {calling ? (
          <span className="tudo-hint" data-tone="warn">
            {t(callingTone === "bill" ? "tudo.tables.bill" : "tudo.tables.calls", { code: calling.code })}
          </span>
        ) : (
          <span className="tudo-hint">{t("tudo.tables.free", { count: summary.free })}</span>
        )}
      </header>
      {summary.sorted.length === 0 ? (
        <div className="tudo-empty" data-size="sm">
          <span>{t("tudo.tables.empty")}</span>
        </div>
      ) : (
        <div className="tudo-tables" ref={gridRef}>
          {summary.sorted.map((table) => {
            const tone = tableTone(table);
            const status = t(`tudo.tables.status.${tone}`);
            return (
              <button
                key={table.id}
                type="button"
                className="tudo-table"
                data-tudo-card=""
                data-tone={tone}
                onClick={() => onOpen(table)}
                aria-label={t("tudo.tables.aria", { code: table.code, status })}
              >
                <b>{table.code}</b>
                <small>{status}</small>
              </button>
            );
          })}
          {hiddenCount > 0 ? (
            <button type="button" className="tudo-more" data-span="row" onClick={onOpenFloor}>
              {t("tudo.tables.more", { count: hiddenCount })}
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
