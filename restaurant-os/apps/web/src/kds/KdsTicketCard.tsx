import {
  AlertTriangle,
  Bike,
  CheckCircle2,
  ChefHat,
  Clock3,
  Eye,
  Flag,
  Lock,
  PackageCheck,
  PenLine,
  PlayCircle,
  ShoppingBag,
  Store,
  Undo2,
  Utensils,
} from "lucide-react";
import { memo, useContext, useEffect, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { kdsPartnerTranslator } from "../lib/channel-origin.js";
import { useBranchSettingsContext } from "../app/use-branch-settings-context";
import { PrintButton } from "../components/documents/PrintButton";
import { api } from "../lib/api";
import { emberPointerDown } from "../ui/press-ember";
import { useKdsNow } from "./kds-clock";
import { KdsDepartureHintsContext } from "./kds-departure-hints-context";
import { departureHintNote } from "./kds-departure-hints";
import {
  KdsReadyClockContext,
  kdsReadyBandArmed,
  kdsReadyBandShown,
} from "./kds-ready-clock-context";
import { KdsFuse, KdsStatusRing } from "./KdsFocusBits";
import { kdsTicketFlipId } from "./kds-motion";
import { kdsItemPresenceId } from "./kds-exit-presence";
import { undoProgress, type KdsPendingAction } from "./kds-pending";
import {
  passReleaseConcludes,
  passReleaseLabelKey,
  ticketPassRelease,
} from "./kds-pass-release";
import {
  formatDeadline,
  formatElapsed,
  kdsStateKey,
  ticketTimerTone,
  type KdsKind,
  type KdsMode,
  type KdsOrigin,
  type KdsTicketVM,
} from "./kds-model";

/**
 * Ticket do KDS. Hierarquia: quem/onde → cronômetro → alertas → itens →
 * praças/prazo → UMA ação principal por estado. Estado nunca depende só de
 * cor: cada faixa tem ícone + texto.
 */

// O tipo mora em `kds-pending.ts` (a parte pura da janela de desfazer);
// segue exportado daqui para o board e o passe nao mudarem de import.
export type { KdsPendingAction } from "./kds-pending";

export type KdsTicketPermissions = {
  canStart: boolean;
  canReady: boolean;
  canDeliver: boolean;
};

/**
 * Altura do cartao no modo Foco. `now` e o primeiro da fila (grande, para ler
 * de longe); `next` sao os dois seguintes. Sem zona, o cartao e o do quadro.
 * Nas duas zonas o estado vira anel + palavra e o pavio queima no rodape.
 */
export type KdsTicketZone = "now" | "next";

type KdsTicketCardProps = {
  vm: KdsTicketVM;
  kind: KdsKind;
  mode: KdsMode;
  zone?: KdsTicketZone;
  busy: boolean;
  recent: boolean;
  selected: boolean;
  demo: boolean;
  pending: KdsPendingAction | null;
  permissions: KdsTicketPermissions;
  onAction: (vm: KdsTicketVM, action: "start" | "ready" | "deliver") => void;
  onUndo: (vm: KdsTicketVM) => void;
  onItemReady: (vm: KdsTicketVM, orderItemId: string) => void;
  onSelect: (ticketId: string) => void;
  onOpenDetails: (ticketId: string) => void;
  /** Fit box this card belongs to (`use-kds-fit.ts`); none outside a fit. */
  fitItem?: string;
  /**
   * How many items fit in the card (null: not measured, all). Used by AGORA
   * and by the Fluxo card that fills a column; what is left out is announced
   * inside the card, never cut silently.
   */
  itemLimit?: number | null;
  /** Fit box of the item list (`use-kds-fit.ts`); AGORA is "now". */
  itemsFit?: string;
  /** The Fluxo card that fills what is left of its column: only its list gives way. */
  fill?: boolean;
};

/** A SEGUIR is a preview: two items read from afar, the rest counted. */
const NEXT_ITEMS_SHOWN = 2;

/**
 * Last late state each ticket was SEEN in, shared by every mount: a ticket
 * that changes zone or column mounts a new card, and the late pulse must fire
 * once, at the moment the deadline passes on screen, never again on a remount
 * and never for a ticket that was already late when it first appeared.
 * null = seen on time; a number = when it turned late here; -1 = late on sight.
 */
const lateSeen = new Map<string, number | null>();
const LATE_PULSE_MS = 1_400;
const LATE_SEEN_CAP = 2_000;

const ORIGIN_ICON: Record<KdsOrigin, typeof Store> = {
  hall: Utensils,
  counter: Store,
  delivery: Bike,
  takeaway: ShoppingBag,
};

/**
 * A MARCA DE QUEM VENDEU, ao lado do canal de saida.
 *
 * `"internal"` NAO tem chip, e isso e a escolha: pedido da casa e a maioria
 * esmagadora do dia, e um selo em cada cartao vira ruido que a vista aprende a
 * pular — inclusive nos dois cartoes em que ele importa. A ausencia de chip e
 * o rotulo de "pedido da casa"; a presenca chama atencao.
 */
const SOURCE_LABEL = {
  publicLink: "kds.card.source.publicLink",
  ifood: "kds.card.source.ifood",
  ninetyNineFood: "kds.card.source.ninetyNineFood",
} as const;

/**
 * As duas horas do selo de saida, formatadas SO se as duas se leem. `null`
 * quando alguma nao e uma data: `formatDeadline(NaN)` lanca RangeError em
 * render, e um selo a menos e melhor que um quadro derrubado.
 */
function safeDeadlinePair(
  departAt: string,
  readyBy: string,
  locale: string,
  timeZone: string,
): { departAt: string; readyBy: string } | null {
  const departMs = Date.parse(departAt);
  const readyMs = Date.parse(readyBy);
  if (!Number.isFinite(departMs) || !Number.isFinite(readyMs)) return null;
  return {
    departAt: formatDeadline(departMs, locale, timeZone),
    readyBy: formatDeadline(readyMs, locale, timeZone),
  };
}

function TicketTimer({ vm }: { vm: KdsTicketVM }) {
  const { t } = useTranslation();
  const { regionalization } = useBranchSettingsContext();
  const now = useKdsNow();

  const tone = ticketTimerTone(vm, now);
  const elapsed = formatElapsed(now - vm.startedAtMs);
  const remainingMs = vm.deadlineMs - now;

  // Dois pulsos visuais no MOMENTO em que estoura — nunca pisca para sempre.
  // "No momento" e medido pelo prazo: um ticket que estourou atras de uma
  // porta "+K" e volta a tela minutos depois nao pulsa ao remontar.
  const seen = lateSeen.get(vm.id);
  const justLate =
    tone === "late" &&
    ((seen === null && now - vm.deadlineMs < LATE_PULSE_MS) ||
      (typeof seen === "number" && seen >= 0 && now - seen < LATE_PULSE_MS));
  useEffect(() => {
    const known = lateSeen.get(vm.id);
    if (lateSeen.size > LATE_SEEN_CAP) {
      for (const id of [...lateSeen.keys()].slice(0, LATE_SEEN_CAP / 2)) lateSeen.delete(id);
    }
    if (tone !== "late") {
      if (known === undefined) lateSeen.set(vm.id, null);
      return;
    }
    if (known === null) lateSeen.set(vm.id, now - vm.deadlineMs < LATE_PULSE_MS ? now : -1);
    else if (known === undefined) lateSeen.set(vm.id, -1);
  }, [tone, vm.id, vm.deadlineMs, now]);

  let deadlineLabel: string;
  if (tone === "done") {
    deadlineLabel = t("kds.card.doneAt", {
      time: formatDeadline(
        new Date(
          vm.ticket.readyAt ?? vm.ticket.updatedAt ?? Date.now(),
        ).getTime(),
        regionalization!.locale,
        regionalization!.timeZone,
      ),
    });
  } else if (remainingMs >= 0) {
    deadlineLabel = t("kds.card.remaining", {
      time: formatElapsed(remainingMs),
    });
  } else {
    deadlineLabel = t("kds.card.overdueBy", {
      time: formatElapsed(-remainingMs),
    });
  }

  return (
    <div
      className={`kds-timer tone-${tone}${justLate ? " is-just-late" : ""}`}
      role="timer"
      aria-label={t("kds.card.timerAria", { elapsed, state: deadlineLabel })}
    >
      <strong className="kds-timer-clock">{elapsed}</strong>
      <span className="kds-timer-deadline">{deadlineLabel}</span>
    </div>
  );
}

/**
 * "JA DEU O TEMPO · CONFIRME SE SAIU" (pronto pelo tempo, 15/11/2026).
 *
 * So no modo "Nao tenho tela na cozinha": quem confirma o pronto e a Tela de
 * Tudo, e a cozinha ve aqui que a comanda passou do "deve estar pronto". A
 * faixa so PEDE: o relogio nunca marca pronto, a comanda nunca sai da fila
 * sem toque, e o Pronto do cartao continua (com os 5 s para desfazer) para o
 * que sai antes. Sem `role`: uma regiao viva por cartao anunciaria a fila
 * inteira a cada prazo que vence; o texto e lido no cartao.
 *
 * Duas camadas para o cartao de hoje nao pagar nada: fora do modo, fora do
 * relogio ou com a comanda pronta, nem assina o relogio de 1 s do KDS.
 */
function ConfirmBand({ vm }: { vm: KdsTicketVM }) {
  const mode = useContext(KdsReadyClockContext);
  if (!kdsReadyBandArmed(vm, mode)) return null;
  return <ConfirmBandClock vm={vm} />;
}

function ConfirmBandClock({ vm }: { vm: KdsTicketVM }) {
  const { t } = useTranslation();
  const now = useKdsNow();
  if (!kdsReadyBandShown(vm, "clock", now)) return null;
  return (
    <p className="kds-ticket-band is-due">
      <Clock3 size={14} aria-hidden="true" />
      <span>{t("kds.card.readyDue")}</span>
    </p>
  );
}

function KdsTicketCardView({
  vm,
  kind,
  mode,
  zone,
  busy,
  recent,
  selected,
  demo,
  pending,
  permissions,
  onAction,
  onUndo,
  onItemReady,
  onSelect,
  onOpenDetails,
  fitItem,
  itemLimit = null,
  itemsFit: itemsFitBox,
  fill = false,
}: KdsTicketCardProps) {
  const { t } = useTranslation();
  const { regionalization, settings } = useBranchSettingsContext();
  const OriginIcon = ORIGIN_ICON[vm.origin];
  // A DICA DE SAIDA DA SINAPSE (26/09/2026): so em ticket de ENTREGA, so
  // enquanto o pedido ainda esta na cozinha, so com plano vigente (o board ja
  // esvazia o mapa quando ele vence). E uma dica, nao um comando: nada aqui
  // muda a ordem da fila. A previa "A seguir" e compacta e nao a mostra.
  const departureHints = useContext(KdsDepartureHintsContext);
  const departureHint =
    vm.origin === "delivery" &&
    zone !== "next" &&
    (vm.status === "OPEN" || vm.status === "IN_PREPARATION")
      ? departureHints.get(vm.orderId) ?? null
      : null;
  // As duas horas do selo, ja formatadas — ou nada. O board descarta a dica
  // ilegivel antes de chegar aqui; esta e a segunda tranca: um `Date` que nao
  // se le NUNCA chega ao `Intl.DateTimeFormat`, que lancaria em render.
  const departureTimes = departureHint
    ? safeDeadlinePair(
        departureHint.departAt,
        departureHint.readyBy,
        regionalization!.locale,
        regionalization!.timeZone,
      )
    : null;

  // Impressão de comanda (portada do board antigo): flag das Configurações +
  // auto-print quando o ticket ACABA de chegar (o navegador abre o diálogo).
  const isBar = kind === "bar";
  const printEnabled =
    !demo &&
    (isBar
      ? (settings?.printBarTickets ?? false)
      : (settings?.printKitchenTickets ?? false));
  const autoPrint =
    !demo &&
    recent &&
    (vm.status === "OPEN" || vm.status === "IN_PREPARATION") &&
    (isBar
      ? (settings?.autoPrintBarOnOrderSent ?? false)
      : (settings?.autoPrintKitchenOnOrderSent ?? false));

  // ATE ONDE O PASSE LEVA ESTE PEDIDO (homologacao do iFood, 11/09/2026). O
  // card PRONTO do pedido 6374 — iFood, entrega propria — oferecia "Entregue
  // ao salao"; a cozinha tocou e o despacho sumiu do detalhe. Pedido do iFood e
  // de entrega da loja com corrida param em PRONTO. Ver `kds-pass-release.ts`.
  const release = ticketPassRelease(vm.ticket);
  const passConcludes = passReleaseConcludes(release);
  const awaitingChannel = vm.status === "READY" && !passConcludes;

  const action =
    vm.status === "OPEN"
      ? ({
          id: "start",
          label: t("kds.card.start"),
          allowed: permissions.canStart,
          Icon: PlayCircle,
        } as const)
      : vm.status === "IN_PREPARATION"
        ? ({
            id: "ready",
            label: t("kds.card.ready"),
            allowed: permissions.canReady,
            Icon: CheckCircle2,
          } as const)
        : vm.status === "READY" && passConcludes
          ? ({
              id: "deliver",
              label: kdsPartnerTranslator(t, vm.source)(passReleaseLabelKey(release, "card", vm.source)),
              allowed: permissions.canDeliver,
              Icon: PackageCheck,
            } as const)
          : null;

  const multiStation = vm.orderStations.length > 1;
  const doneStations = vm.orderStations.filter((entry) => entry.done).length;
  const items = vm.ticket.items ?? [];
  // AGORA fills its column and only the item list gives way, and so does the
  // Fluxo card that fills a column; A SEGUIR is a compact preview. All of
  // them announce what they leave out.
  const itemsFit = itemsFitBox ?? (zone === "now" ? "now" : undefined);
  const shownItems =
    zone === "next"
      ? items.slice(0, NEXT_ITEMS_SHOWN)
      : itemsFit && itemLimit !== null
        ? items.slice(0, Math.max(0, itemLimit))
        : items;
  const moreItems = items.length - shownItems.length;

  return (
    <article
      data-kds-ticket-id={vm.id}
      className={[
        "kds-ticket",
        `is-${vm.status.toLowerCase().replace("_", "-")}`,
        recent ? "is-recent" : "",
        busy ? "is-busy" : "",
        selected ? "is-selected" : "",
        vm.priority ? "is-priority" : "",
        pending ? "is-pending" : "",
        zone ? `zone-${zone}` : "",
        fill ? "is-fit-fill" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-kds-flip={kdsTicketFlipId(vm.id)}
      data-kds-fit-item={fitItem}
      tabIndex={0}
      aria-label={t("kds.card.aria", { code: vm.code, table: vm.tableLabel })}
      onClick={() => onSelect(vm.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSelect(vm.id);
      }}
    >
      <header className="kds-ticket-head">
        <div className="kds-ticket-idline">
          {zone && (
            <KdsStatusRing vm={vm} size={zone === "now" ? "lg" : "md"} />
          )}
          <button
            type="button"
            className="kds-ticket-details-trigger"
            aria-label={`${t("kds.panel.aria")} · ${vm.code}`}
            onClick={(event) => { event.stopPropagation(); onOpenDetails(vm.id); }}
          >
            <strong className="kds-ticket-code">{vm.code}</strong>
            <Eye size={14} aria-hidden="true" />
          </button>
          {vm.brandName ? (
            <span className="kds-ticket-brand">{vm.brandName}</span>
          ) : null}
          <span className="kds-ticket-table">{vm.tableLabel}</span>
          {zone && (
            <span className="kds-ticket-state">
              {t(kdsStateKey(vm.status))}
            </span>
          )}
          {vm.priority && (
            <span
              className="kds-ticket-flag is-priority"
              title={t("kds.card.priority")}
            >
              <Flag size={13} aria-hidden="true" />
              {t("kds.card.priorityShort")}
            </span>
          )}
        </div>
        <div className="kds-ticket-meta">
          <OriginIcon size={13} aria-hidden="true" />
          <span>{t(`kds.card.origin.${vm.origin}`)}</span>
          {/* DE ONDE VEIO, e nao so por onde sai. Um delivery do balcao, um do
              link e um do iFood tinham o rotulo identico "Delivery": a cozinha
              nao distinguia o que tem prazo de parceiro correndo do que tem um
              cliente esperando o WhatsApp do operador. Ver `ticketSource`. */}
          {vm.source !== "internal" && (
            <span
              className={`kds-ticket-source is-${vm.source}`}
              title={t("kds.card.sourceTitle")}
            >
              {t(SOURCE_LABEL[vm.source])}
            </span>
          )}
          {vm.waiterName && <span>· {vm.waiterName}</span>}
        </div>
        <TicketTimer vm={vm} />
      </header>

      <ConfirmBand vm={vm} />

      {/* O selo NAO e regiao viva: um `role="status"` por ticket seria uma
          regiao viva por cartao, todas anunciando a cada plano novo. O texto
          e o `aria-label` continuam legiveis no cartao. */}
      {departureHint && departureTimes && (
        <p
          className={`kds-ticket-departure${departureHint.blocking ? " is-blocking" : ""}`}
          aria-label={t("kds.departureHint.aria")}
        >
          <span>
            <Bike size={12} aria-hidden="true" />
            {t("kds.departureHint.line", {
              departAt: departureTimes.departAt,
              readyBy: departureTimes.readyBy,
            })}
          </span>
          {departureHintNote(departureHint) === "blocking" && (
            <small>{t("kds.departureHint.blocking")}</small>
          )}
          {departureHintNote(departureHint) === "waitingCourier" && (
            <small>{t("kds.departureHint.waitingCourier")}</small>
          )}
        </p>
      )}

      {vm.allergy && (
        <p className="kds-ticket-band is-allergy" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{vm.allergy}</span>
        </p>
      )}

      {vm.changedAfterSend && (
        <p className="kds-ticket-band is-changed">
          <PenLine size={14} aria-hidden="true" />
          <span>{t("kds.card.changed")}</span>
        </p>
      )}

      <ul className="kds-ticket-items" data-kds-fit-box={itemsFit}>
        {items.length === 0 && (
          <li className="kds-ticket-item is-empty" data-kds-fit-more={itemsFit}>
            {t("kds.ticket.noItems")}
          </li>
        )}
        {shownItems.map((item) => {
          const orderItem = item.orderItem;
          const cancelled = Boolean(orderItem?.cancelledAt);
          const done =
            orderItem?.status === "READY" || orderItem?.status === "DELIVERED";
          // A SEGUIR reads, AGORA works: the preview has no 44px bump per
          // item (it would double the card), the done state stays visible.
          const canBump =
            zone !== "next" &&
            !demo &&
            permissions.canReady &&
            !done &&
            !cancelled &&
            (vm.status === "OPEN" || vm.status === "IN_PREPARATION");

          return (
            <li
              key={item.id}
              className={`kds-ticket-item${done ? " is-done" : ""}${cancelled ? " is-cancelled" : ""}`}
              data-kds-fit-item={itemsFit}
              data-kds-item-presence={kdsItemPresenceId(vm.id, item.orderItemId)}
            >
              <div className="kds-ticket-item-row">
                {(canBump || (done && zone !== "next")) && (
                  <button
                    type="button"
                    className={`kds-item-bump${done ? " is-done" : ""}`}
                    disabled={busy || Boolean(pending) || !canBump}
                    aria-pressed={done}
                    aria-label={
                      done
                        ? t("kds.ticket.itemReady")
                        : t("kds.ticket.markReady")
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      if (canBump) onItemReady(vm, item.orderItemId);
                    }}
                  >
                    <CheckCircle2 size={mode === "kiosk" ? 20 : 16} />
                  </button>
                )}
                <strong className="kds-ticket-qty">
                  {orderItem?.quantity ?? 1}×
                </strong>
                <span className="kds-ticket-name">
                  {orderItem?.product?.name ??
                    t("kds.ticket.itemFallback", { id: item.orderItemId })}
                </span>
                {cancelled && (
                  <span className="kds-ticket-cancelled-tag">
                    {t("kds.card.cancelledItem")}
                  </span>
                )}
              </div>
              {zone !== "next" && (orderItem?.modifiers ?? []).length > 0 && (
                <ul className="kds-ticket-mods">
                  {orderItem?.modifiers?.map((modifier) => (
                    <li key={modifier.id}>{modifier.nameSnapshot}</li>
                  ))}
                </ul>
              )}
              {zone !== "next" &&
                orderItem?.notes &&
                !vm.allergy?.includes(orderItem.notes) && (
                  <p className="kds-ticket-note">{orderItem.notes}</p>
                )}
            </li>
          );
        })}
        {moreItems > 0 && (
          <li className="kds-ticket-more" data-kds-fit-more={itemsFit}>
            <button
              type="button"
              className="kds-ticket-more-details"
              aria-label={`${t("kds.panel.aria")} · ${vm.code}`}
              onClick={(event) => { event.stopPropagation(); onOpenDetails(vm.id); }}
            >
              {t(zone === "next" ? "kds.focus.moreItems" : "kds.focus.nowMoreItems", {
                count: moreItems,
              })}
            </button>
          </li>
        )}
      </ul>

      {(printEnabled || autoPrint) && (
        <span
          className="kds-ticket-print"
          onClick={(event) => event.stopPropagation()}
        >
          <PrintButton
            load={(printToken) =>
              isBar
                ? api.documents.barTicket(printToken, vm.id)
                : api.documents.kitchenTicket(printToken, vm.id)
            }
            escposPath={
              isBar ? `bar-ticket/${vm.id}` : `kitchen-ticket/${vm.id}`
            }
            reference={{
              type: isBar ? "bar-ticket" : "kitchen-ticket",
              id: vm.id,
            }}
            permission={isBar ? "document.print_bar" : "document.print_kitchen"}
            enabled={printEnabled || autoPrint}
            autoOpen={autoPrint}
            label={t("kds.ticket.print")}
            variant="ghost"
          />
        </span>
      )}

      {(zone !== "next" || multiStation) && (
        <footer className="kds-ticket-foot">
          <span className="kds-ticket-station">
            <ChefHat size={13} aria-hidden="true" />
            {vm.stationName ?? t("kds.ticket.noStation")}
          </span>
          {multiStation && (
            <span
              className="kds-ticket-progress"
              title={vm.orderStations
                .map(
                  (entry) =>
                    `${entry.stationName} ${entry.done ? "✓" : entry.active ? "●" : "○"}`,
                )
                .join("  ")}
            >
              {vm.orderStations.map((entry) => (
                <i
                  key={`${entry.stationId}-${entry.stationName}`}
                  className={`kds-station-dot${entry.done ? " is-done" : entry.active ? " is-active" : ""}`}
                  aria-hidden="true"
                />
              ))}
              {t("kds.card.stationsProgress", {
                done: doneStations,
                total: vm.orderStations.length,
              })}
            </span>
          )}
          <span className="kds-ticket-deadline">
            <Clock3 size={13} aria-hidden="true" />
            {t("kds.card.deadlineAt", {
              time: formatDeadline(
                vm.deadlineMs,
                regionalization!.locale,
                regionalization!.timeZone,
              ),
            })}
          </span>
        </footer>
      )}

      {zone && <KdsFuse vm={vm} />}

      {pending && !busy ? (
        <PendingActionStrip vm={vm} pending={pending} onUndo={onUndo} />
      ) : awaitingChannel ? (
        /*
         * O PASSE ACABOU AQUI. Pedido de canal PRONTO nao tem botao de entrega:
         * a faixa diz quem leva dali (despacho, entregador do iFood, o iFood),
         * no lugar exato do botao que a cozinha procuraria.
         */
        <p className="kds-ticket-awaiting" role="status">
          <CheckCircle2 size={14} aria-hidden="true" />
          {kdsPartnerTranslator(t, vm.source)(passReleaseLabelKey(release, "card", vm.source))}
        </p>
      ) : action && !action.allowed ? (
        /*
         * SEM AUTORIDADE NAO E UM BOTAO APAGADO. Um botao desabilitado a um
         * metro do fogao le como "quebrou": e um retangulo palido, sem cor e
         * sem motivo, e o `title` que explicava so aparece no hover de um
         * mouse que a cozinha nao tem. Aqui a razao esta escrita na tela, no
         * lugar do botao — quem olha sabe que falta permissao, nao que o
         * sistema travou.
         */
        <p className="kds-ticket-blocked">
          <Lock size={14} aria-hidden="true" />
          {t("kds.ticket.noPermission")}
        </p>
      ) : (
        action && (
          <button
            type="button"
            className={`kds-ticket-action action-${action.id}${
              busy ? " is-working" : ""
            }`}
            disabled={busy || demo}
            title={demo ? t("kds.card.demoDisabled") : undefined}
            onPointerDown={emberPointerDown}
            onClick={(event) => {
              event.stopPropagation();
              onAction(vm, action.id);
            }}
          >
            <action.Icon size={mode === "kiosk" ? 22 : 18} aria-hidden="true" />
            {busy ? t("kds.ticket.updating") : action.label}
          </button>
        )
      )}
    </article>
  );
}

/**
 * ACAO CONFIRMADA, JANELA DE DESFAZER ABERTA.
 *
 * Ate 02/09/2026 o pendente era so um botao "Desfazer" com a MESMA classe,
 * posicao e tamanho do botao de avanco — e o card nao mudava de aparencia
 * (`is-pending` nao tinha regra CSS). O cozinheiro tocava "Pronto", nada
 * mudava, tocava de novo... e o segundo toque DESFAZIA. Agora o pendente e uma
 * faixa propria: confirmacao escrita, contador, barra que esvazia e um botao
 * de desfazer com cara e classe diferentes do de avanco.
 */
function PendingActionStrip({
  vm,
  pending,
  onUndo,
}: {
  vm: KdsTicketVM;
  pending: KdsPendingAction;
  onUndo: (vm: KdsTicketVM) => void;
}) {
  const { t } = useTranslation();
  // O tique so redesenha: o desfazer e do APARELHO (o `commitAt` nasce do
  // `Date.now`), e o relogio do KDS conta pela hora do servidor (H3a-1).
  useKdsNow();
  const { secondsLeft, fraction } = undoProgress(pending, Date.now());
  const barStyle = {
    "--kds-undo-left": `${Math.round(fraction * 100)}%`,
  } as CSSProperties;

  return (
    <div className="kds-ticket-undo" role="status" aria-live="polite">
      <span className="kds-ticket-undo-text">
        <CheckCircle2 size={16} aria-hidden="true" />
        {t(
          pending.action === "ready"
            ? "kds.card.pendingReady"
            : "kds.card.pendingDeliver",
          { seconds: secondsLeft },
        )}
      </span>
      <i className="kds-ticket-undo-bar" style={barStyle} aria-hidden="true" />
      <button
        type="button"
        className="kds-ticket-undo-button"
        onClick={(event) => {
          event.stopPropagation();
          onUndo(vm);
        }}
      >
        <Undo2 size={16} aria-hidden="true" />
        {t(
          pending.action === "ready"
            ? "kds.card.undoReady"
            : "kds.card.undoDeliver",
          { seconds: secondsLeft },
        )}
      </button>
    </div>
  );
}

function propsEqual(prev: KdsTicketCardProps, next: KdsTicketCardProps) {
  return (
    prev.vm === next.vm &&
    prev.kind === next.kind &&
    prev.mode === next.mode &&
    prev.zone === next.zone &&
    prev.busy === next.busy &&
    prev.recent === next.recent &&
    prev.selected === next.selected &&
    prev.demo === next.demo &&
    prev.pending === next.pending &&
    prev.permissions === next.permissions &&
    prev.onAction === next.onAction &&
    prev.onUndo === next.onUndo &&
    prev.onItemReady === next.onItemReady &&
    prev.onSelect === next.onSelect &&
    prev.onOpenDetails === next.onOpenDetails &&
    prev.fitItem === next.fitItem &&
    prev.itemLimit === next.itemLimit &&
    prev.itemsFit === next.itemsFit &&
    prev.fill === next.fill
  );
}

export const KdsTicketCard = memo(KdsTicketCardView, propsEqual);
