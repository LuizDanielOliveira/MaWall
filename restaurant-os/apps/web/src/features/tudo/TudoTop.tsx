import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  RefreshCcw,
  Ban,
  Bike,
  Check,
  ListChecks,
  Pause,
  Play,
  Plus,
  Search,
  Undo2,
  X,
} from "lucide-react";
import type { TudoFeedback } from "./use-tudo-actions";
import type { SelectionActions } from "./tudo-model";
import { clock, money } from "./tudo-view";
import { TudoMenu, type TudoMenuItem } from "./TudoMenu";

/*
 * O TOPO DA TELA: a loja online (aberta ou pausada, com o menu de pausa), a
 * busca, o "Selecionar", a gaveta e o "Novo pedido". No modo Selecionar o topo
 * vira a barra de acoes da selecao: so aparece o que vale para TODOS os
 * marcados, e o que nao vale diz por que.
 */

export type StoreState = { paused: boolean; until: string | null } | null;

export function TudoTop({
  store,
  storeBusy,
  storeFeedback,
  canPause,
  query,
  onQuery,
  drawer,
  canCreate,
  noBranch = false,
  onNewOrder,
  held = 0,
  heldOpen = false,
  onResumeHeld,
  canUndoDiscard = false,
  onUndoDiscard,
  picking,
  onStartPicking,
  onPause,
}: {
  store: StoreState;
  storeBusy: boolean;
  storeFeedback: TudoFeedback | undefined;
  canPause: boolean;
  query: string;
  onQuery: (value: string) => void;
  drawer: { open: boolean; cents: number } | null;
  canCreate: boolean;
  /** Sem filial ativa: o botao fica, desabilitado, e diz por que. */
  noBranch?: boolean;
  onNewOrder: () => void;
  /** Rascunhos do Novo pedido em espera (de quem esta logado). */
  held?: number;
  heldOpen?: boolean;
  onResumeHeld?: (anchor: HTMLElement) => void;
  /** Um rascunho acabou de ser descartado: da para desfazer por segundos. */
  canUndoDiscard?: boolean;
  onUndoDiscard?: () => void;
  picking: boolean;
  onStartPicking: () => void;
  onPause: (minutes: number) => void;
}) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const until = store?.until ? clock(store.until) : "";
  const items: TudoMenuItem[] = store?.paused
    ? [
        {
          id: "resume",
          label: t("tudo.top.resume"),
          icon: <Play size={16} aria-hidden="true" />,
          onSelect: () => onPause(0),
        },
      ]
    : [15, 30, 60].map((minutes) => ({
        id: `pause-${minutes}`,
        label: t(`tudo.top.pause${minutes}`),
        icon: <Pause size={16} aria-hidden="true" />,
        onSelect: () => onPause(minutes),
      }));

  return (
    <header className="tudo-top" data-picking={picking ? "" : undefined}>
      {store ? (
        <div className="tudo-store-wrap">
          <button
            type="button"
            className="tudo-store"
            data-state={store.paused ? "paused" : "open"}
            aria-haspopup={canPause ? "menu" : undefined}
            aria-expanded={canPause ? Boolean(menu) : undefined}
            disabled={!canPause || storeBusy}
            onClick={(event) => setMenu(menu ? null : event.currentTarget)}
          >
            <i className="tudo-store-dot" aria-hidden="true" />
            <span className="tudo-store-long">
              {store.paused ? t("tudo.top.storePaused", { time: until }) : t("tudo.top.storeOpen")}
            </span>
            <span className="tudo-store-short">
              {store.paused ? t("tudo.top.storeShortPaused", { time: until }) : t("tudo.top.storeShortOpen")}
            </span>
          </button>
          {storeFeedback?.tone === "error" ? (
            <span className="tudo-store-error" role="alert">
              {t("tudo.top.storeFailed")}
            </span>
          ) : null}
          {menu ? (
            <TudoMenu
              anchor={menu}
              align="start"
              label={t("tudo.top.storeMenu")}
              hint={store.paused ? t("tudo.top.storeHintPaused", { time: until }) : t("tudo.top.storeHintOpen")}
              items={items}
              onClose={() => setMenu(null)}
            />
          ) : null}
        </div>
      ) : null}
      <label className="tudo-search">
        <Search size={17} aria-hidden="true" />
        <input
          ref={searchRef}
          type="search"
          value={query}
          placeholder={t("tudo.top.search")}
          aria-label={t("tudo.top.searchLabel")}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query) {
              event.preventDefault();
              onQuery("");
            }
          }}
        />
        {query ? (
          <button
            type="button"
            className="tudo-search-clear"
            aria-label={t("tudo.top.clearSearch")}
            onClick={() => {
              onQuery("");
              searchRef.current?.focus();
            }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        ) : null}
      </label>
      <button type="button" className="tudo-btn" data-variant="ghost" data-size="sm" onClick={onStartPicking}>
        <ListChecks size={17} aria-hidden="true" />
        {t("tudo.top.select")}
      </button>
      <span className="tudo-spacer" />
      {drawer ? (
        <div className="tudo-stat">
          <small>{t("tudo.top.drawer")}</small>
          <b key={drawer.open ? drawer.cents : "closed"} className="tudo-bump">
            {drawer.open ? money(drawer.cents) : t("tudo.top.drawerClosed")}
          </b>
        </div>
      ) : null}
      {canCreate && canUndoDiscard ? (
        // Curto ("Desfazer"; so o icone na barra estreita), com o nome inteiro
        // no rotulo: os 6 s do desfazer nao podem espremer a barra (M5).
        <button
          type="button"
          className="tudo-btn tudo-undo"
          data-variant="tonal"
          data-size="lg"
          aria-label={t("tudo.top.undoDiscard")}
          title={t("tudo.top.undoDiscard")}
          onClick={onUndoDiscard}
        >
          <Undo2 size={18} aria-hidden="true" />
          <span className="tudo-btn-label">{t("tudo.top.undoShort")}</span>
        </button>
      ) : null}
      {canCreate && held > 0 ? (
        <button
          type="button"
          className="tudo-btn"
          data-variant="ghost"
          data-size="lg"
          id="tt-retomar"
          aria-haspopup="menu"
          aria-expanded={heldOpen}
          onClick={(event) => onResumeHeld?.(event.currentTarget)}
        >
          <i className="tudo-held-dot" aria-hidden="true" />
          {t("tudo.top.resumeHeld", { count: held })}
        </button>
      ) : null}
      {canCreate && noBranch ? (
        <span className="tudo-nobranch" id="tt-nobranch" role="status">
          {t("tudo.top.noBranch")}
        </span>
      ) : null}
      {canCreate ? (
        <button
          type="button"
          className="tudo-btn"
          data-variant="primary"
          data-size="lg"
          id="tt-new"
          disabled={noBranch}
          aria-describedby={noBranch ? "tt-nobranch" : undefined}
          onClick={onNewOrder}
        >
          <Plus size={19} aria-hidden="true" />
          {t("tudo.top.newOrder")}
        </button>
      ) : null}
    </header>
  );
}

export function TudoSelectionBar({
  count,
  actions,
  busy = false,
  confirm = null,
  placement = "top",
  onAccept,
  onDispatch,
  onSwap,
  onRemove,
  onCancel,
  onConfirm,
  onDone,
}: {
  count: number;
  actions: SelectionActions;
  /**
   * "sheet": no pe da folha "ver todos" com o Selecionar ligado (prototipo
   * aprovado, cacada de 16/11/2026, H5a-2): as mesmas acoes, com os botoes da
   * folha (46 px, ao alcance do polegar), sem o Concluir (a folha tem o
   * fechar; o Concluir segue na barra do topo) e com um id proprio para o
   * porque, que nao repete o da barra do topo.
   */
  placement?: "top" | "sheet";
  /** Um lote em andamento: os botoes esperam, o segundo toque nao repete. */
  busy?: boolean;
  /**
   * O pronto pelo tempo: "Confirmar pronto (N)" quando todos os marcados devem
   * estar prontos e esta pessoa confirma todos; senao, o porque ("notDue": o
   * fogo misturado; "kitchen"/"bar": quem cuida da praca confirma).
   */
  confirm?: { can: boolean; why: "notDue" | "kitchen" | "bar" | null } | null;
  onAccept: () => void;
  onDispatch: () => void;
  onSwap: () => void;
  onRemove: () => void;
  onCancel: () => void;
  onConfirm?: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const why =
    actions.cancelWhy === "ifoodMany"
      ? t("tudo.selection.whyIfoodMany")
      : actions.cancelWhy === "blocked"
        ? t("tudo.selection.whyBlocked")
        : null;
  const canConfirm = Boolean(confirm?.can && onConfirm);
  const readyWhy =
    canConfirm || !confirm?.why
      ? null
      : confirm.why === "notDue"
        ? t("tudo.selection.whyFire")
        : t(confirm.why === "bar" ? "tudo.ready.line.noPermBar" : "tudo.ready.line.noPermKitchen");
  const anyAction =
    canConfirm || actions.accept || actions.dispatch || actions.swap || actions.remove || actions.cancel;
  const inSheet = placement === "sheet";
  const size = inSheet ? undefined : "sm";
  const whyId = inSheet ? "tudo-sheet-selwhy" : "tudo-selwhy";
  return (
    <div
      className={inSheet ? "tudo-sheet-actions" : "tudo-top tudo-selbar"}
      role="toolbar"
      aria-label={t("tudo.selection.toolbar")}
    >
      <b className="tudo-selcount" aria-live="polite">
        {count > 0 ? t("tudo.selection.count", { count }) : t("tudo.selection.hint")}
      </b>
      {count > 0 ? (
        <span className="tudo-selacts">
          {actions.accept ? (
            <button
              type="button"
              className="tudo-btn"
              data-variant="primary"
              data-size={size}
              disabled={busy}
              onClick={onAccept}
            >
              <Check size={16} aria-hidden="true" />
              {busy ? t("tudo.card.working") : t("tudo.selection.accept", { count })}
            </button>
          ) : null}
          {canConfirm ? (
            <button type="button" className="tudo-btn" data-variant="primary" data-size={size} onClick={onConfirm}>
              <Check size={16} aria-hidden="true" />
              {t("tudo.selection.confirmReady", { count })}
            </button>
          ) : null}
          {actions.dispatch ? (
            <button type="button" className="tudo-btn" data-variant="primary" data-size={size} onClick={onDispatch}>
              <Bike size={16} aria-hidden="true" />
              {t("tudo.selection.dispatch")}
            </button>
          ) : null}
          {actions.swap ? (
            <button type="button" className="tudo-btn" data-variant="tonal" data-size={size} onClick={onSwap}>
              <RefreshCcw size={16} aria-hidden="true" />
              {t("tudo.selection.swap")}
            </button>
          ) : null}
          {actions.remove ? (
            <button type="button" className="tudo-btn" data-variant="ghost" data-size={size} onClick={onRemove}>
              <Undo2 size={16} aria-hidden="true" />
              {t("tudo.selection.remove")}
            </button>
          ) : null}
          <button
            type="button"
            className="tudo-btn"
            data-variant="danger"
            data-size={size}
            disabled={!actions.cancel}
            aria-describedby={why ? whyId : undefined}
            onClick={onCancel}
          >
            <Ban size={16} aria-hidden="true" />
            {t("tudo.selection.cancel")}
          </button>
          {why ? (
            <span className="tudo-selwhy" id={whyId}>
              {why}
            </span>
          ) : readyWhy ? (
            <span className="tudo-selwhy">{readyWhy}</span>
          ) : !anyAction ? (
            <span className="tudo-selwhy">{t("tudo.selection.nothing")}</span>
          ) : null}
        </span>
      ) : null}
      {inSheet ? null : (
        <>
          <span className="tudo-spacer" />
          <button type="button" className="tudo-btn" data-variant="ghost" data-size="sm" onClick={onDone}>
            {t("tudo.selection.done")}
          </button>
        </>
      )}
    </div>
  );
}
