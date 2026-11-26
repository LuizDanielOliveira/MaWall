import { CheckCircle2, X } from "lucide-react";
import { Suspense, useCallback, useMemo, useRef, useState } from "react";
import { useCountUp } from "../../hooks/use-count-up";
import { useListFlip } from "../../hooks/use-list-flip";
import { useTranslation } from "react-i18next";
import { shortErrorKey, type ShortErrorKind } from "../../model/erro-curto";
import type { HistoryEntry } from "../../model/historico";
import type { Product } from "../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../lib/brand-lens";
import { formatTime } from "../../../../ui/formatters";
import type { CardapioActions } from "../../hooks/use-cardapio-actions";
import type { CardapioData } from "../../hooks/use-cardapio-data";
import { useTopSold } from "../../hooks/use-top-sold";
import { formatMoney } from "../../model/dinheiro";
import type { StatusFilter } from "../../model/filtros";
import { canUndo, labelOf } from "../../model/historico";
import {
  completionOf,
  heroTitleKey,
  offKindOf,
  pausedFlavorCount,
  QUEUE_ROWS,
  storeProgress,
  topSoldOf,
} from "../../model/hoje";
import type { Place } from "../../model/lugares";
import { ProductPhoto } from "../produtos/ProductRow";
import { PhotoUploadLazy } from "./photo-upload-entry";
import { QueueCard, QueueRow } from "./QueueCard";
import "./cardapio-hoje.css";

/*
 * HOJE, o lugar inicial do Cardapio novo: quanto do cardapio esta completo
 * (anel e progresso por loja), as tres filas que se resolvem na propria linha
 * (sem descricao, sem foto, fora de venda), os mais vendidos no salao e o que
 * mudou nesta sessao, com Desfazer por item.
 * Comentario sem acento (catraca de i18n).
 */

export type GoOptions = { status?: StatusFilter; groupId?: string };

export type UndoNotice = { id: number; key: string; params?: Record<string, string> } | null;

const RING_RADIUS = 68;
const RING = 2 * Math.PI * RING_RADIUS;
const HISTORY_ROWS = 8;
const MIN_DESCRIPTION = 3;
/** O tempo do anel: o mesmo de --ros-duration-story. */
const STORY_MS = 720;

export function HojePlace({
  token,
  data,
  actions,
  entries,
  undoNotice,
  undoBusy,
  onUndo,
  onGo,
  onOpen,
}: {
  token: string | null;
  data: CardapioData;
  actions: CardapioActions | null;
  entries: readonly HistoryEntry[];
  undoNotice: UndoNotice;
  undoBusy: boolean;
  onUndo: (entry: HistoryEntry) => void;
  onGo: (place: Place, options?: GoOptions) => void;
  onOpen?: (product: Product) => void;
}) {
  const { t } = useTranslation();
  const { products, allProducts, views, lens, groupsById, categories } = data;
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const rootRef = useRef<HTMLDivElement | null>(null);
  const topQuery = useTopSold(token, lens.canViewReports, lens.activeBrandId);

  const completion = useMemo(
    () => completionOf(products, (product) => !views.get(product.id)?.missing.length),
    [products, views],
  );
  const stores = useMemo(
    () => (lens.enabled ? storeProgress(allProducts, lens.brands.map((brand) => brand.id), groupsById) : []),
    [allProducts, groupsById, lens.brands, lens.enabled],
  );
  const noDescription = useMemo(() => products.filter((product) => !product.description?.trim()), [products]);
  const noPhoto = useMemo(() => products.filter((product) => !product.imageUrl?.trim()), [products]);
  const offSale = useMemo(() => products.filter((product) => views.get(product.id)?.off), [products, views]);
  const pausedFlavors = useMemo(() => pausedFlavorCount(products, groupsById), [products, groupsById]);
  const topSold = useMemo(() => topSoldOf(topQuery.data, products), [topQuery.data, products]);
  const categoryName = (product: Product) =>
    categories.find((category) => category.id === product.categoryId)?.name ?? t("cardapio.produtos.noCategory");
  const storeName = (id: string) =>
    id === MAIN_STORE_ID
      ? (lens.brands.find((brand) => brand.id === id)?.name ?? t("cardapio.store.main"))
      : (lens.brands.find((brand) => brand.id === id)?.name ?? "");
  const manage = Boolean(actions?.enabled);
  const selling = products.length - offSale.length;
  // O traco e o numero correm juntos de 0 ao valor (o mesmo tempo de --ros-duration-story).
  const ringPercent = useCountUp(completion.percent, STORY_MS, true);
  const offset = RING * (1 - ringPercent / 100);
  const flipKey = [noDescription, noPhoto, offSale]
    .map((list) => list.slice(0, QUEUE_ROWS).map((product) => product.id).join(","))
    .join("|");
  useListFlip(rootRef, flipKey);

  async function saveDescription(product: Product) {
    const text = (drafts[product.id] ?? "").trim();
    if (!actions || text.length < MIN_DESCRIPTION) return;
    if (await actions.setDescription(product, text))
      setDrafts((current) => {
        const next = { ...current };
        delete next[product.id];
        return next;
      });
  }

  /** O rodape de uma fila: nada com a fila vazia; com mais do que cabe, diz quantos faltam ver. */
  const moreFooter = (count: number, status: StatusFilter) => {
    if (!count) return null;
    const rest = count - QUEUE_ROWS;
    return (
      <button type="button" className="cdp-btn" onClick={() => onGo("produtos", { status })}>
        {rest > 0 ? t("cardapio.hoje.openMore", { count: rest }) : t("cardapio.hoje.openProducts")}
      </button>
    );
  };
  const nothingToResolve = noDescription.length + noPhoto.length + offSale.length + pausedFlavors === 0;

  return (
    <div className="cdp-place cdp-hoje ros-cascade" ref={rootRef}>
      <section className="cdp-card cdp-hero" aria-label={t("cardapio.hoje.heroLabel")}>
        <div className="cdp-ringw">
          <svg className="cdp-ring" viewBox="0 0 160 160" aria-hidden="true">
            <circle className="cdp-ring-t" cx="80" cy="80" r={RING_RADIUS} />
            <circle
              className="cdp-ring-v"
              cx="80"
              cy="80"
              r={RING_RADIUS}
              strokeDasharray={RING.toFixed(1)}
              style={{ strokeDashoffset: offset.toFixed(1) }}
            />
          </svg>
          <b className="cdp-ringn">
            <span aria-hidden="true">{t("cardapio.hoje.percent", { value: ringPercent })}</span>
            <span className="sr-only">{t("cardapio.hoje.percent", { value: completion.percent })}</span>
          </b>
        </div>
        <div className="cdp-hero-t">
          <h3>{t(heroTitleKey(completion.percent))}</h3>
          <p>
            {t("cardapio.hoje.lead", { done: completion.done, count: completion.total })}{" "}
            {t(completion.percent === 100 ? "cardapio.hoje.nothingLeft" : "cardapio.hoje.resolveBelow")}
          </p>
          {stores.length > 0 && (
            <div className="cdp-stores" role="group" aria-label={t("cardapio.hoje.storesLabel")}>
              {stores.map((store) => (
                <button
                  key={store.id}
                  type="button"
                  className="cdp-store"
                  aria-pressed={lens.activeBrandId === store.id}
                  onClick={() => lens.selectBrand(lens.activeBrandId === store.id ? null : store.id)}
                >
                  <span>{storeName(store.id)}</span>
                  <span className="cdp-sbar" aria-hidden="true">
                    <i style={{ width: `${store.percent}%` }} />
                  </span>
                  <b>{t("cardapio.hoje.storeCount", { done: store.done, count: store.total })}</b>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="cdp-hstats">
          <button type="button" className="cdp-hstat" onClick={() => onGo("produtos", { status: "all" })}>
            <b>{selling}</b>
            <span>{t("cardapio.hoje.selling", { count: selling })}</span>
          </button>
          <button
            type="button"
            className={`cdp-hstat${offSale.length ? " is-warn" : ""}`}
            onClick={() => onGo("produtos", { status: "off" })}
          >
            <b>{offSale.length}</b>
            <span>{t("cardapio.hoje.off", { count: offSale.length })}</span>
          </button>
          <button type="button" className={`cdp-hstat${pausedFlavors ? " is-warn" : ""}`} onClick={() => onGo("pizza")}>
            <b>{pausedFlavors}</b>
            <span>{t("cardapio.hoje.pausedFlavors", { count: pausedFlavors })}</span>
          </button>
        </div>
      </section>

      {nothingToResolve && (
        <section className="cdp-card cdp-clear" aria-label={t("cardapio.hoje.toResolve")}>
          <CheckCircle2 aria-hidden="true" />
          <div>
            <b>{t("cardapio.hoje.allClear")}</b>
            <p>{t("cardapio.hoje.allClearLead")}</p>
          </div>
        </section>
      )}

      {!nothingToResolve && (
        <div className="cdp-head">
          <div>
            <h3>{t("cardapio.hoje.toResolve")}</h3>
            <p>{t(manage ? "cardapio.hoje.toResolveLead" : "cardapio.hoje.toResolveRead")}</p>
          </div>
        </div>
      )}

      <div className="cdp-queues is-3" hidden={nothingToResolve}>
        <QueueCard
          title={t("cardapio.hoje.noDescription")}
          count={noDescription.length}
          allDone={t("cardapio.hoje.allDescribed")}
          shown={Math.min(QUEUE_ROWS, noDescription.length)}
          footer={moreFooter(noDescription.length, "missing")}
        >
          {noDescription.slice(0, QUEUE_ROWS).map((product) => {
            const text = drafts[product.id] ?? "";
            const busy = actions?.isPending(product.id) ?? false;
            return (
              <QueueRow
                key={product.id}
                rowKey={`desc:${product.id}`}
                product={product}
                error={actions?.shortErrorOf(product.id, "description")}
                onDismiss={() => actions?.clearError(product.id, "description")}
                slot={
                  manage ? (
                    <input
                      className="cdp-inp"
                      type="text"
                      value={text}
                      placeholder={t("cardapio.hoje.descriptionPlaceholder")}
                      aria-label={t("cardapio.hoje.descriptionLabel", { name: product.name })}
                      onChange={(event) => setDrafts((current) => ({ ...current, [product.id]: event.target.value }))}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void saveDescription(product);
                      }}
                    />
                  ) : (
                    <small>{categoryName(product)}</small>
                  )
                }
                action={
                  manage ? (
                    <button
                      type="button"
                      className="cdp-btn"
                      disabled={busy || text.trim().length < MIN_DESCRIPTION}
                      aria-busy={busy || undefined}
                      onClick={() => void saveDescription(product)}
                    >
                      {t("cardapio.hoje.save")}
                    </button>
                  ) : (
                    onOpen && (
                      <button type="button" className="cdp-btn" onClick={() => onOpen(product)}>
                        {t("cardapio.hoje.open")}
                      </button>
                    )
                  )
                }
              />
            );
          })}
        </QueueCard>

        <QueueCard
          title={t("cardapio.hoje.noPhoto")}
          count={noPhoto.length}
          allDone={t("cardapio.hoje.allPhotos")}
          shown={Math.min(QUEUE_ROWS, noPhoto.length)}
          footer={moreFooter(noPhoto.length, "missing")}
        >
          {noPhoto.slice(0, QUEUE_ROWS).map((product) => (
            <PhotoRow key={product.id} product={product} actions={actions} slotText={categoryName(product)} onOpen={onOpen} />
          ))}
        </QueueCard>

        <QueueCard
          title={t("cardapio.hoje.offSale")}
          count={offSale.length}
          allDone={t("cardapio.hoje.allSelling")}
          shown={Math.min(QUEUE_ROWS, offSale.length)}
          footer={
            pausedFlavors ? (
              <button type="button" className="cdp-btn" onClick={() => onGo("pizza")}>
                {t("cardapio.hoje.seePausedFlavors", { count: pausedFlavors })}
              </button>
            ) : (
              moreFooter(offSale.length, "off")
            )
          }
        >
          {offSale.slice(0, QUEUE_ROWS).map((product) => {
            const off = offKindOf(product, views.get(product.id)?.state);
            const busy = actions?.isPending(product.id) ?? false;
            const field = off?.kind === "inactive" ? "active" : "availability";
            let slot: string = t("cardapio.state.backWhenOn");
            if (off?.kind === "inactive") slot = t("cardapio.state.offMenu");
            if (off?.kind === "blocked") slot = t(off.reason.key, off.reason.params);
            return (
              <QueueRow
                key={product.id}
                rowKey={`off:${product.id}`}
                product={product}
                error={off?.kind === "blocked" ? null : actions?.shortErrorOf(product.id, field)}
                onDismiss={() => actions?.clearError(product.id, field)}
                slot={<small className={off?.kind === "blocked" ? "is-warn" : undefined}>{slot}</small>}
                action={
                  off?.kind === "blocked" ? (
                    <button
                      type="button"
                      className="cdp-btn"
                      aria-label={t("cardapio.hoje.resolveIn", { name: product.name, place: t(`cardapio.place.${off.place}`) })}
                      onClick={() => onGo(off.place, { groupId: off.groupId, status: off.place === "produtos" ? "off" : undefined })}
                    >
                      {t("cardapio.hoje.resolve")}
                    </button>
                  ) : (
                    manage &&
                    actions && (
                      <button
                        type="button"
                        className="cdp-btn"
                        disabled={busy}
                        aria-busy={busy || undefined}
                        onClick={() =>
                          void (off?.kind === "inactive" ? actions.setActive(product, true) : actions.setAvailability(product, true))
                        }
                      >
                        {t("cardapio.hoje.backNow")}
                      </button>
                    )
                  )
                }
              />
            );
          })}
        </QueueCard>
      </div>

      <div className="cdp-queues is-2">
        {lens.canViewReports && (
          <section className="cdp-card cdp-q" aria-label={t("cardapio.hoje.topSold")}>
            <header>
              <h4>{t("cardapio.hoje.topSold")}</h4>
            </header>
            <p className="cdp-qsub">{t("cardapio.hoje.topSoldLead")}</p>
            <div className="cdp-qrows">
              {topSold.length ? (
                topSold.map((row, index) => {
                  const product = row.product;
                  return (
                    <div key={row.productId} className="cdp-qi is-rank" data-rank={index + 1}>
                      <span className="cdp-pos">{index + 1}</span>
                      {product ? <ProductPhoto product={product} /> : <span className="cdp-ph is-empty" />}
                      <span className="cdp-rank-n">
                        {product && onOpen ? (
                          <button type="button" className="cdp-rank-b" onClick={() => onOpen(product)}>
                            {row.name}
                          </button>
                        ) : (
                          <b>{row.name}</b>
                        )}
                        <span className="cdp-rbar" aria-hidden="true">
                          <i style={{ width: `${row.share}%` }} />
                        </span>
                      </span>
                      <span className="cdp-rank-q">{t("cardapio.hoje.sold", { count: row.quantity })}</span>
                    </div>
                  );
                })
              ) : (
                <p className="cdp-qok">
                  {topQuery.isError
                    ? t("cardapio.hoje.topSoldFailed")
                    : topQuery.data
                      ? t("cardapio.hoje.topSoldEmpty")
                      : t("cardapio.hoje.loading")}
                </p>
              )}
            </div>
          </section>
        )}
        <section className="cdp-card cdp-q" aria-label={t("cardapio.hoje.changed")}>
          <header>
            <h4>{t("cardapio.hoje.changed")}</h4>
            {entries.length > 0 && <span className="cdp-qn is-zero">{entries.length}</span>}
          </header>
          <div className="cdp-qrows">
            {entries.length ? (
              entries.slice(0, HISTORY_ROWS).map((entry) => (
                <HistoryRow
                  key={entry.id}
                  entry={entry}
                  notice={undoNotice?.id === entry.id ? undoNotice : null}
                  busy={undoBusy}
                  onUndo={onUndo}
                />
              ))
            ) : (
              <p className="cdp-qok is-left">{t("cardapio.hoje.changedEmpty")}</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function PhotoRow({
  product,
  actions,
  slotText,
  onOpen,
}: {
  product: Product;
  actions: CardapioActions | null;
  slotText: string;
  onOpen?: (product: Product) => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [uploadError, setUploadError] = useState<ShortErrorKind | null>(null);
  const onBusyChange = useCallback((next: boolean) => setBusy(next), []);
  const manage = Boolean(actions?.enabled);
  const error = uploadError ? t(shortErrorKey(uploadError)) : (actions?.shortErrorOf(product.id, "image") ?? null);
  return (
    <QueueRow
      rowKey={`photo:${product.id}`}
      product={product}
      error={error}
      onDismiss={() => {
        setUploadError(null);
        actions?.clearError(product.id, "image");
      }}
      slot={<small>{slotText}</small>}
      action={
        manage && actions ? (
          <Suspense
            fallback={
              <button type="button" className="cdp-btn" disabled>
                {t("cardapio.hoje.sendPhoto")}
              </button>
            }
          >
            <PhotoUploadLazy
              label={t("cardapio.hoje.sendPhoto")}
              ariaLabel={t("cardapio.hoje.sendPhotoOf", { name: product.name })}
              disabled={busy || actions.isPending(product.id)}
              onBusyChange={onBusyChange}
              onError={setUploadError}
              onUploaded={(url) => void actions.setImage(product, url)}
            />
          </Suspense>
        ) : (
          onOpen && (
            <button type="button" className="cdp-btn" onClick={() => onOpen(product)}>
              {t("cardapio.hoje.open")}
            </button>
          )
        )
      }
    />
  );
}

function HistoryRow({
  entry,
  notice,
  busy,
  onUndo,
}: {
  entry: HistoryEntry;
  notice: UndoNotice;
  busy: boolean;
  onUndo: (entry: HistoryEntry) => void;
}) {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState<number | null>(null);
  const label = labelOf(entry, formatMoney);
  const undoable = canUndo(entry);
  const shown = notice && notice.id !== dismissed ? notice : null;
  return (
    <div className={`cdp-qi is-hist${entry.status === "done" ? " is-done" : ""}${shown ? " has-err" : ""}`}>
      <span className="cdp-ht">{formatTime(entry.at)}</span>
      {shown ? (
        // A frase curta no lugar do texto da linha (a linha nao cresce); o X devolve o texto.
        <span className="cdp-hl is-err" role="alert">
          <small className="cdp-err">
            {t(shown.key === "cardapio.undoRefused" ? "cardapio.hoje.undoShort.refused" : "cardapio.hoje.undoShort.failed")}
          </small>
          <button
            type="button"
            className="cdp-btn is-icon is-ghost"
            aria-label={t("cardapio.errors.dismiss")}
            onClick={() => setDismissed(shown.id)}
          >
            <X aria-hidden="true" />
          </button>
        </span>
      ) : (
        <span className="cdp-hl">{t(label.key, label.params)}</span>
      )}
      <span className="cdp-ha">
        {entry.status === "done" ? (
          <span className="cdp-tag">{t("cardapio.hoje.undone")}</span>
        ) : entry.status === "refused" ? (
          <span className="cdp-tag is-warn">{t("cardapio.hoje.changedAfter")}</span>
        ) : undoable ? (
          <button type="button" className="cdp-btn" disabled={busy} onClick={() => onUndo(entry)}>
            {t(entry.status === "failed" ? "cardapio.hoje.retryUndo" : "cardapio.undo")}
          </button>
        ) : null}
      </span>
    </div>
  );
}
