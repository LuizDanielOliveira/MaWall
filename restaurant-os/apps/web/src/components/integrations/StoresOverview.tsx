import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  ExternalLink,
  PauseCircle,
  PlayCircle,
  RefreshCcw,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { MAIN_STORE_ID, useBrandLens } from "../../lib/brand-lens";
import { operatorErrorMessage } from "../../lib/operator-error";
import {
  storefrontAdminApi as api,
  type StoreCard,
  type StorefrontBrandPartnerResult,
  type StorefrontBrandWithPartners,
} from "../../lib/storefront-admin-api";
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatTime,
} from "../../ui/formatters";
import { BrandLogo } from "../layout/BrandLogo";
import "./stores-overview.css";

const PREFIX = "integrations.center.stores";
const OVERVIEW_KEY = ["integrations", "stores-overview"] as const;
const PAUSE_OPTIONS = [30, 60, 120, 240] as const;
const SUMMARY_DAYS = 30;
/** O desfecho fica na linha ate a proxima leitura deixar de bater com ele. */
const NOTES_TTL_MS = 90_000;

type PauseTarget =
  | { kind: "all"; name: null }
  | { kind: "main"; name: string }
  | { kind: "brand"; id: string; name: string };

type Note = { text: string; tone: "ok" | "warn" | "error" };
type Notes = { at: number; items: Note[] };
type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * A CENTRAL POR LOJA (onda 3 do iFood por marca).
 *
 * Um cartao por loja do parceiro com o que o dono precisa ver sem abrir nada:
 * se esta recebendo pedidos, se esta aberta la, quanto vendeu hoje, o que
 * espera aceite, o que ficou retido, disputas, avaliacoes sem resposta e ate
 * quando a autorizacao vale. Pausar e reabrir ficam no cartao (uma loja) e no
 * topo (todas, so na lente "Todas as marcas"), e o desfecho de cada loja volta
 * na propria linha, com a hora, sem toast.
 *
 * Chunk sob demanda: a rota de Integracoes esta no teto de bytes, e este
 * componente so entra quando existe conexao.
 */
export function StoresOverview({
  token,
  canManage,
  brands,
  onOpenOperation,
}: {
  token: string;
  canManage: boolean;
  brands: StorefrontBrandWithPartners[];
  onOpenOperation?: (publicId: string) => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { activeBrandId } = useBrandLens();
  // A lente: dentro da marca so ela; na principal so a principal; em Todas, todas.
  const lens =
    activeBrandId === null
      ? undefined
      : activeBrandId === MAIN_STORE_ID
        ? "none"
        : activeBrandId;
  const overview = useQuery({
    queryKey: [...OVERVIEW_KEY, lens ?? "all"],
    queryFn: ({ signal }) =>
      api.storesOverview(token, { brandId: lens }, { signal }),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const [asking, setAsking] = useState<PauseTarget | null>(null);
  const [minutes, setMinutes] = useState<number>(30);
  const [reason, setReason] = useState("");
  const [publicStore, setPublicStore] = useState(true);
  const [notes, setNotes] = useState<Record<string, Notes>>({});
  const [error, setError] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);

  // As notas envelhecem: depois de um tempo o cartao volta a falar so pelo que leu.
  useEffect(() => {
    const stamps = Object.values(notes).map((entry) => entry.at);
    if (stamps.length === 0) return undefined;
    const oldest = Math.min(...stamps);
    const timer = window.setTimeout(
      () => {
        const limit = Date.now() - NOTES_TTL_MS;
        setNotes((current) =>
          Object.fromEntries(
            Object.entries(current).filter(([, entry]) => entry.at > limit),
          ),
        );
      },
      Math.max(0, oldest + NOTES_TTL_MS - Date.now()) + 50,
    );
    return () => window.clearTimeout(timer);
  }, [notes]);

  const pause = useMutation({
    mutationFn: async (input: {
      target: PauseTarget;
      minutes: number;
      reason: string;
      publicStore: boolean;
    }) => {
      const body = {
        minutes: input.minutes,
        ...(input.reason.trim() ? { reason: input.reason.trim() } : {}),
        publicStore: input.publicStore,
      };
      if (input.target.kind === "brand") {
        const result = await api.pauseBrand(token, input.target.id, body);
        return {
          key: input.target.id,
          closing: input.minutes > 0,
          publicStore: input.publicStore,
          rows: result.partnerStores,
          pausedUntil: result.pausedUntil,
          branchPausedUntil: result.branchPausedUntil,
          failures: [] as Array<{ name: string; error: string }>,
        };
      }
      const result = await api.pauseStores(token, {
        ...body,
        target: input.target.kind,
      });
      return {
        key: input.target.kind,
        closing: input.minutes > 0,
        publicStore: input.publicStore,
        rows: result.stores.flatMap((store) => store.partnerStores),
        pausedUntil: result.stores[0]?.pausedUntil ?? null,
        branchPausedUntil: overview.data?.branchPausedUntil ?? null,
        failures: result.stores.flatMap((store) =>
          store.error
            ? [{ name: store.name ?? store.brandId ?? "", error: store.error }]
            : [],
        ),
      };
    },
    onSuccess: (result) => {
      setNotes((current) => ({
        ...current,
        [result.key]: { at: Date.now(), items: outcomeNotes(result, t) },
      }));
      setAsking(null);
      setError(null);
      // A central, a aba Loja publica (horario/pausa) e as marcas leem a mesma pausa.
      for (const key of [
        OVERVIEW_KEY,
        ["integrations", "connections"],
        ["storefront-opening-hours"],
        ["storefront-brands"],
      ]) {
        void client.invalidateQueries({ queryKey: key });
      }
    },
    onError: (value) => {
      setError(operatorErrorMessage(value, t, t(`${PREFIX}.failed`)));
    },
  });

  const reviews = useQuery({
    queryKey: ["integrations", "stores-reviews", lens ?? "all"],
    queryFn: ({ signal }) =>
      api.storesReviewsSummary(
        token,
        { brandId: lens, days: SUMMARY_DAYS },
        { signal },
      ),
    enabled: summaryOpen,
    staleTime: 60_000,
  });
  const finance = useQuery({
    queryKey: ["integrations", "stores-finance", lens ?? "all"],
    queryFn: ({ signal }) =>
      api.storesFinanceSummary(
        token,
        { brandId: lens, days: SUMMARY_DAYS },
        { signal },
      ),
    enabled: summaryOpen,
    staleTime: 60_000,
    retry: false,
  });

  const data = overview.data;
  const ask = (target: PauseTarget) => {
    setError(null);
    setMinutes(30);
    setReason("");
    setPublicStore(true);
    setAsking(target);
  };
  const reopen = (target: PauseTarget) => {
    setError(null);
    pause.mutate({ target, minutes: 0, reason: "", publicStore: true });
  };
  const brandOf = (card: StoreCard) =>
    brands.find((brand) => brand.id === card.connection.brandId) ?? {
      name: card.connection.brandName ?? data?.branchName ?? "",
      logoUrl: null,
      accentColor: null,
    };
  // "Pausar todas" e "Reabrir todas" so fazem sentido vendo todas: dentro de
  // uma marca a lente mostra um cartao, e o botao dela ja esta nele.
  const showAll =
    canManage &&
    activeBrandId === null &&
    Boolean(data && (data.stores.length > 1 || brands.length > 0));
  const anyPaused = Boolean(data?.stores.some((store) => isPaused(store)));
  const topNotes = [notes.all, notes.main].filter(
    (entry): entry is Notes => Boolean(entry),
  );

  return (
    <section className="stores" aria-labelledby="stores-title">
      <header className="stores-head">
        <div>
          <h3 id="stores-title">{t(`${PREFIX}.title`)}</h3>
          <p>
            {data
              ? t(`${PREFIX}.totals`, {
                  stores: data.totals.stores,
                  receiving: data.totals.receiving,
                  paused: data.totals.paused,
                  orders: data.totals.orders,
                  gross: money(data.totals.grossCents, t),
                })
              : overview.isError
                ? t(`${PREFIX}.loadError`)
                : t(`${PREFIX}.loading`)}
          </p>
          {data?.branchPausedUntil ? (
            <p className="stores-branch-paused" data-tone="warn">
              <AlertTriangle size={14} aria-hidden="true" />
              {t(`${PREFIX}.branchPaused`, {
                time: untilLabel(data.branchPausedUntil),
              })}
            </p>
          ) : null}
        </div>
        <div className="stores-head-actions">
          <button
            type="button"
            className="cust-ghost"
            onClick={() => void overview.refetch()}
            disabled={overview.isFetching}
          >
            <RefreshCcw size={15} aria-hidden="true" />
            {t(`${PREFIX}.refresh`)}
          </button>
          {showAll ? (
            <>
              <button
                type="button"
                className="cust-ghost"
                disabled={pause.isPending}
                onClick={() => ask({ kind: "all", name: null })}
              >
                <PauseCircle size={15} aria-hidden="true" />
                {t(`${PREFIX}.pauseAll`)}
              </button>
              {anyPaused ? (
                <button
                  type="button"
                  className="cust-primary"
                  disabled={pause.isPending}
                  onClick={() => reopen({ kind: "all", name: null })}
                >
                  <PlayCircle size={15} aria-hidden="true" />
                  {t(`${PREFIX}.reopenAll`)}
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </header>

      {asking ? (
        <PauseAsk
          target={asking}
          minutes={minutes}
          reason={reason}
          publicStore={publicStore}
          busy={pause.isPending}
          error={error}
          onMinutes={setMinutes}
          onReason={setReason}
          onPublicStore={setPublicStore}
          onCancel={() => setAsking(null)}
          onConfirm={() =>
            pause.mutate({ target: asking, minutes, reason, publicStore })
          }
        />
      ) : error ? (
        <p className="cust-form-error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          {error}
        </p>
      ) : null}
      {topNotes.length > 0 ? (
        <NotesList
          at={Math.max(...topNotes.map((entry) => entry.at))}
          items={topNotes.flatMap((entry) => entry.items)}
        />
      ) : null}

      {data ? (
        <div className="stores-grid">
          {data.stores.map((card) => {
            const isMain = card.connection.brandId === null;
            const target: PauseTarget = isMain
              ? { kind: "main", name: data.branchName }
              : {
                  kind: "brand",
                  id: card.connection.brandId as string,
                  name: card.connection.brandName ?? card.connection.displayName,
                };
            const key = isMain ? "main" : (card.connection.brandId as string);
            return (
              <article
                key={card.connection.publicId}
                className="stores-card"
                data-state={cardState(card)}
                data-store={card.connection.publicId}
              >
                <div className="stores-card-head">
                  <BrandLogo brand={brandOf(card)} size={36} />
                  <div>
                    <strong>
                      {isMain
                        ? t(`${PREFIX}.mainStore`, { name: data.branchName })
                        : card.connection.brandName}
                    </strong>
                    <small>{card.connection.displayName}</small>
                  </div>
                </div>
                <StateLines card={card} />
                <p className="stores-today">
                  <b>{card.today.orders}</b>
                  <span>
                    {card.today.grossCents === null
                      ? t(`${PREFIX}.todayHidden`, {
                          count: card.today.orders,
                        })
                      : t(`${PREFIX}.today`, {
                          count: card.today.orders,
                          gross: formatCurrency(card.today.grossCents),
                        })}
                  </span>
                </p>
                <Chips card={card} />
                {isMain ? null : notes[key] ? (
                  <NotesList at={notes[key].at} items={notes[key].items} />
                ) : null}
                <div className="stores-card-actions">
                  {canManage && card.publicStore.live ? (
                    isPaused(card) ? (
                      <button
                        type="button"
                        className="cust-primary"
                        disabled={pause.isPending}
                        onClick={() => reopen(target)}
                      >
                        <PlayCircle size={15} aria-hidden="true" />
                        {t(`${PREFIX}.reopen`)}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="cust-ghost"
                        disabled={pause.isPending}
                        onClick={() => ask(target)}
                      >
                        <PauseCircle size={15} aria-hidden="true" />
                        {t(`${PREFIX}.pause`)}
                      </button>
                    )
                  ) : null}
                  {onOpenOperation ? (
                    <button
                      type="button"
                      className="cust-ghost"
                      onClick={() => onOpenOperation(card.connection.publicId)}
                    >
                      <ExternalLink size={15} aria-hidden="true" />
                      {t(`${PREFIX}.openOperation`)}
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : overview.isError ? (
        <button
          type="button"
          className="cust-ghost"
          onClick={() => void overview.refetch()}
        >
          {t(`${PREFIX}.retry`)}
        </button>
      ) : null}

      <details
        className="stores-summary"
        onToggle={(event) => setSummaryOpen(event.currentTarget.open)}
      >
        <summary>{t(`${PREFIX}.summaryTitle`, { days: SUMMARY_DAYS })}</summary>
        <div className="stores-tables">
          <table className="stores-table">
            <thead>
              <tr>
                <th>{t(`${PREFIX}.store`)}</th>
                <th>{t(`${PREFIX}.reviewsHeader`)}</th>
                <th>{t(`${PREFIX}.rating`)}</th>
                <th>{t(`${PREFIX}.unanswered`)}</th>
              </tr>
            </thead>
            <tbody>
              {(reviews.data?.stores ?? []).map((store) => (
                <tr key={store.publicId}>
                  <td>{store.brandName ?? store.displayName}</td>
                  <td>{store.reviews}</td>
                  <td>{store.averageRating?.toFixed(1) ?? "—"}</td>
                  <td>{store.unanswered}</td>
                </tr>
              ))}
            </tbody>
            {reviews.data ? (
              <tfoot>
                <tr>
                  <td>{t(`${PREFIX}.total`)}</td>
                  <td>{reviews.data.totals.reviews}</td>
                  <td>{reviews.data.totals.averageRating?.toFixed(1) ?? "—"}</td>
                  <td>{reviews.data.totals.unanswered}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
          {finance.isError ? (
            // Sem `report.view` o repasse nao sai: a tabela diz isso em vez de ficar vazia.
            <p className="stores-table-note">{t(`${PREFIX}.moneyHidden`)}</p>
          ) : (
            <table className="stores-table">
              <thead>
                <tr>
                  <th>{t(`${PREFIX}.store`)}</th>
                  <th>{t(`${PREFIX}.orders`)}</th>
                  <th>{t(`${PREFIX}.gross`)}</th>
                  <th>{t(`${PREFIX}.commission`)}</th>
                  <th>{t(`${PREFIX}.net`)}</th>
                </tr>
              </thead>
              <tbody>
                {(finance.data?.stores ?? []).map((store) => (
                  <tr key={store.publicId}>
                    <td>{store.brandName ?? store.displayName}</td>
                    <td>{store.orders}</td>
                    <td>{formatCurrency(store.grossCents)}</td>
                    <td>
                      {formatCurrency(
                        store.commissionCents + store.paymentFeeCents,
                      )}
                    </td>
                    <td>{formatCurrency(store.netCents)}</td>
                  </tr>
                ))}
              </tbody>
              {finance.data ? (
                <tfoot>
                  <tr>
                    <td>{t(`${PREFIX}.total`)}</td>
                    <td>{finance.data.totals.orders}</td>
                    <td>{formatCurrency(finance.data.totals.grossCents)}</td>
                    <td>
                      {formatCurrency(
                        finance.data.totals.commissionCents +
                          finance.data.totals.paymentFeeCents,
                      )}
                    </td>
                    <td>{formatCurrency(finance.data.totals.netCents)}</td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          )}
        </div>
      </details>
    </section>
  );
}

/** Pausada no parceiro ou no link (inclusive pela filial): o cartao oferece reabrir. */
function isPaused(card: StoreCard) {
  return card.partner.state === "PAUSED" || Boolean(card.publicStore.pausedUntil);
}

/** Recebendo, pausada, parada ou de marca desligada: a cor da borda do cartao. */
function cardState(card: StoreCard) {
  if (!card.publicStore.live) return "off";
  if (isPaused(card)) return "paused";
  return card.receiving ? "receiving" : "stopped";
}

/** Dinheiro que nao veio (sem `report.view`) nao vira "R$ 0,00". */
function money(cents: number | null, t: Translate) {
  return cents === null ? t(`${PREFIX}.moneyHiddenShort`) : formatCurrency(cents);
}

/** A hora quando e hoje; a data e a hora quando a pausa atravessa a meia-noite. */
function untilLabel(iso: string) {
  return formatDate(iso) === formatDate(new Date())
    ? formatTime(iso)
    : formatDateTime(iso);
}

function StateLines({ card }: { card: StoreCard }) {
  const { t } = useTranslation();
  const silentMinutes = card.connection.lastSuccessfulSyncAt
    ? Math.round(
        (Date.now() - Date.parse(card.connection.lastSuccessfulSyncAt)) /
          60_000,
      )
    : null;
  const notReceivingReason =
    card.connection.status === "PAUSED"
      ? t(`${PREFIX}.reasonPaused`)
      : card.grant.state === "STALE"
        ? t(`${PREFIX}.reasonGrantStale`)
        : card.grant.state === "EXPIRED" || card.grant.state === "NONE"
          ? t(`${PREFIX}.reasonGrant`)
          : card.connection.status !== "ACTIVE" &&
              card.connection.status !== "DEGRADED"
            ? t(`${PREFIX}.reasonOff`)
            : silentMinutes === null
              ? t(`${PREFIX}.reasonNeverRead`)
              : t(`${PREFIX}.reasonSilent`, { minutes: silentMinutes });
  const partner =
    card.partner.state === "OPEN"
      ? { tone: "ok", text: t(`${PREFIX}.partnerOpen`) }
      : card.partner.state === "PAUSED"
        ? {
            tone: "warn",
            text: card.partner.pausedUntil
              ? t(`${PREFIX}.partnerPaused`, {
                  time: untilLabel(card.partner.pausedUntil),
                })
              : t(`${PREFIX}.partnerPausedNoEnd`),
          }
        : card.partner.state === "CLOSED"
          ? { tone: "bad", text: t(`${PREFIX}.partnerClosed`) }
          : card.partner.reason === "CONNECTION_NOT_LIVE"
            ? { tone: "muted", text: t(`${PREFIX}.partnerNotLive`) }
            : { tone: "muted", text: t(`${PREFIX}.partnerUnknown`) };
  const byBranch =
    card.publicStore.pausedUntil !== null &&
    card.publicStore.pausedUntil === card.publicStore.branchPausedUntil;
  return (
    <p className="stores-state">
      <span data-tone={card.receiving ? "ok" : "bad"}>
        {card.receiving ? (
          <Check size={14} aria-hidden="true" />
        ) : (
          <AlertTriangle size={14} aria-hidden="true" />
        )}
        {card.receiving
          ? t(`${PREFIX}.receiving`)
          : t(`${PREFIX}.notReceiving`, { reason: notReceivingReason })}
      </span>
      <span data-tone={partner.tone}>{partner.text}</span>
      {!card.publicStore.live ? (
        <span data-tone="muted">{t(`${PREFIX}.brandOff`)}</span>
      ) : card.publicStore.pausedUntil ? (
        <span data-tone="warn">
          {t(byBranch ? `${PREFIX}.publicPausedBranch` : `${PREFIX}.publicPaused`, {
            time: untilLabel(card.publicStore.pausedUntil),
          })}
        </span>
      ) : null}
    </p>
  );
}

function Chips({ card }: { card: StoreCard }) {
  const { t } = useTranslation();
  const grant =
    card.grant.state === "NONE"
      ? { tone: "bad", text: t(`${PREFIX}.grantNone`) }
      : card.grant.state === "EXPIRED"
        ? { tone: "bad", text: t(`${PREFIX}.grantExpired`) }
        : card.grant.state === "STALE"
          ? { tone: "bad", text: t(`${PREFIX}.grantStale`) }
          : card.grant.state === "EXPIRING"
            ? {
                tone: "warn",
                text:
                  card.grant.daysLeft <= 0
                    ? t(`${PREFIX}.grantToday`)
                    : t(`${PREFIX}.grantExpiring`, {
                        count: card.grant.daysLeft,
                      }),
              }
            : {
                tone: "info",
                text: t(`${PREFIX}.grantValid`, { count: card.grant.daysLeft }),
              };
  return (
    <ul className="stores-chips">
      {card.awaiting > 0 ? (
        <li data-tone="warn">
          <a href="/app/orders">
            {t(`${PREFIX}.awaiting`, { count: card.awaiting })}
          </a>
        </li>
      ) : null}
      {card.held > 0 ? (
        <li data-tone="bad">{t(`${PREFIX}.held`, { count: card.held })}</li>
      ) : null}
      {card.disputes > 0 ? (
        <li data-tone="bad">
          {t(`${PREFIX}.disputes`, { count: card.disputes })}
        </li>
      ) : null}
      {card.reviewsUnanswered > 0 ? (
        <li data-tone="info">
          {t(`${PREFIX}.reviews`, { count: card.reviewsUnanswered })}
        </li>
      ) : null}
      <li data-tone={grant.tone}>{grant.text}</li>
    </ul>
  );
}

function PauseAsk({
  target,
  minutes,
  reason,
  publicStore,
  busy,
  error,
  onMinutes,
  onReason,
  onPublicStore,
  onCancel,
  onConfirm,
}: {
  target: PauseTarget;
  minutes: number;
  reason: string;
  publicStore: boolean;
  busy: boolean;
  error: string | null;
  onMinutes: (value: number) => void;
  onReason: (value: string) => void;
  onPublicStore: (value: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const title =
    target.kind === "all"
      ? t(`${PREFIX}.pauseAllTitle`)
      : t(`${PREFIX}.pauseTitle`, { name: target.name });
  return (
    <div className="stores-ask" role="group" aria-label={title}>
      <strong>{title}</strong>
      <div className="stores-ask-minutes">
        {PAUSE_OPTIONS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={minutes === option}
            onClick={() => onMinutes(option)}
          >
            {option < 60
              ? t(`${PREFIX}.minutes`, { count: option })
              : t(`${PREFIX}.hours`, { count: option / 60 })}
          </button>
        ))}
      </div>
      <label>
        <input
          type="checkbox"
          checked={publicStore}
          onChange={(event) => onPublicStore(event.target.checked)}
        />
        {t(`${PREFIX}.withPublicStore`)}
      </label>
      <label>
        <span>{t(`${PREFIX}.reasonLabel`)}</span>
        <input
          type="text"
          value={reason}
          maxLength={140}
          placeholder={t(`${PREFIX}.reasonPlaceholder`)}
          onChange={(event) => onReason(event.target.value)}
        />
      </label>
      {error ? (
        <p className="cust-form-error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          {error}
        </p>
      ) : null}
      <div className="stores-ask-actions">
        <button
          type="button"
          className="cust-ghost"
          disabled={busy}
          onClick={onCancel}
        >
          {t(`${PREFIX}.cancel`)}
        </button>
        <button
          type="button"
          className="cust-primary"
          disabled={busy}
          onClick={onConfirm}
        >
          <PauseCircle size={15} aria-hidden="true" />
          {t(busy ? `${PREFIX}.pausing` : `${PREFIX}.confirmPause`)}
        </button>
      </div>
    </div>
  );
}

function NotesList({ at, items }: { at: number; items: Note[] }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <ul className="stores-notes" role="status">
      {items.map((note, index) => (
        <li key={index} data-tone={note.tone}>
          {note.text}
        </li>
      ))}
      <li className="stores-notes-at">
        {t(`${PREFIX}.notesAt`, { time: formatTime(at) })}
      </li>
    </ul>
  );
}

/**
 * O desfecho de cada loja, na frase da linha dela: feito, continua pausada por
 * outra pausa, a filial inteira ainda fecha o link, a marca que falhou inteira,
 * ou o motivo.
 */
function outcomeNotes(
  result: {
    closing: boolean;
    publicStore: boolean;
    rows: StorefrontBrandPartnerResult[];
    pausedUntil: string | null;
    branchPausedUntil: string | null;
    failures: Array<{ name: string; error: string }>;
  },
  t: Translate,
): Note[] {
  const notes: Note[] = [];
  if (result.publicStore) {
    if (result.closing && result.pausedUntil) {
      notes.push({
        tone: "ok",
        text: t(`${PREFIX}.publicDone`, {
          time: untilLabel(result.pausedUntil),
        }),
      });
    } else if (!result.closing) {
      notes.push({ tone: "ok", text: t(`${PREFIX}.publicReopened`) });
    }
    if (!result.closing && result.branchPausedUntil) {
      notes.push({
        tone: "warn",
        text: t(`${PREFIX}.branchStillPaused`, {
          time: untilLabel(result.branchPausedUntil),
        }),
      });
    }
  }
  for (const row of result.rows) {
    if (!row.done) {
      notes.push({
        tone: "error",
        text: t(`${PREFIX}.storeFailed`, {
          name: row.displayName,
          error: row.error ?? "",
        }),
      });
    } else if (row.pausedByOther) {
      notes.push({
        tone: "warn",
        text: row.until
          ? t(`${PREFIX}.storePausedByOther`, {
              name: row.displayName,
              time: untilLabel(row.until),
            })
          : t(`${PREFIX}.storePausedByOtherNoEnd`, { name: row.displayName }),
      });
    } else {
      notes.push({
        tone: "ok",
        text: result.closing
          ? t(`${PREFIX}.storePaused`, {
              name: row.displayName,
              time: row.until ? untilLabel(row.until) : "",
            })
          : t(`${PREFIX}.storeReopened`, { name: row.displayName }),
      });
    }
  }
  for (const failure of result.failures) {
    notes.push({
      tone: "error",
      text: t(`${PREFIX}.brandFailed`, failure),
    });
  }
  return notes;
}
