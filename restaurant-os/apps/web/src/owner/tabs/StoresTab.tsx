/**
 * ABA LOJAS do app do dono (onda F4), como no prototipo aprovado: um cartao
 * por loja (cada marca e a loja principal, quando ela existe como loja), com
 * os tres canais iguais (Loja online, iFood, 99Food), e embaixo "Pausar todas
 * as lojas". Tocar num canal pausa ou reabre SO ele.
 *
 * Regras e rotas em `lib/owner-stores-model.js` (testado); a leitura e o
 * "Atualizando" em `stores/use-stores-data.ts`; as folhas em
 * `stores/StoreSheet.tsx` (a `ui/Sheet` com UMA pagina).
 *
 * Permissoes: sem `settings.view` a aba nem existe; sem `branch.manage` tudo
 * e so leitura (sem botao); sem `settings.manage` ou sem a capacidade
 * `IFOOD_MANAGEMENT_ENABLED` o iFood e a 99Food ficam so leitura. A linha de
 * baixo do titulo diz por que, quando e o caso.
 *
 * Onda F6 (servidor novo, `overview.brands`/`mainStore`): marca sem conexao,
 * marca desligada (so para ver), capa/cor da marca, motivo da pausa, o
 * "Ainda fechada" quando a releitura nao bate com o pedido, e o destaque de
 * chegada pela lente. Sem esses campos a aba e a de antes.
 */
import "../stores.css";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { allButton, errorKind, focusStoreId, permissionNote, storeReason } from "../../lib/owner-stores-model";
import { Sheet, type SheetPage } from "../ui/Sheet";
import { ErrorRetry, Skeleton } from "../ui/States";
import { useOwner } from "../use-owner";
import { sheetTitle, type StoreSheetRequest } from "./stores/names";
import { StoreCard } from "./stores/StoreCard";
import { StoreSheetBody } from "./stores/StoreSheet";
import { useEqualRows } from "./stores/use-equal-rows";
import { useStoresData } from "./stores/use-stores-data";

function LoadingCard({ index }: { index: number }) {
  return (
    <div
      className="ow-card ow-st-card ow-st-card--loading ow-in"
      style={{ "--ow-i": index } as CSSProperties}
      aria-hidden="true"
    >
      <div className="ow-st-head">
        <span className="ow-st-ring ow-st-ring--none">
          <Skeleton width="2.5rem" height="2.5rem" />
        </span>
        <div className="ow-st-names">
          <Skeleton width="70%" height="1.125rem" />
          <Skeleton width="50%" height="0.875rem" />
        </div>
        <Skeleton width="6.25rem" height="3rem" />
      </div>
      <div className="ow-st-chs">
        {[0, 1, 2].map((item) => (
          <span key={item} className="ow-st-ch ow-st-ch--none ow-st-ch--skeleton" />
        ))}
      </div>
    </div>
  );
}

/** Quanto o realce do cartao em destaque fica na tela. */
const FOCUS_MS = 2_400;

/**
 * O DESTAQUE de chegada: rola ate o cartao e acende um realce que some.
 * Hoje o destino vem da LENTE (a base so tem `openTab('lojas')`, sem dizer a
 * marca): lente numa marca = o cartao dela. Um destino exato vindo de um aviso
 * so precisa trocar `target` aqui (ver o relatorio da onda F6).
 */
function useStoreFocus(target: string | null, stores: readonly { id: string }[] | null) {
  const focusId = stores ? focusStoreId(target, stores) : null;
  const [flash, setFlash] = useState<string | null>(null);
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId) {
      if (stores) done.current = null;
      return;
    }
    if (done.current === focusId) return;
    done.current = focusId;
    setFlash(focusId);
  }, [focusId, stores]);
  useEffect(() => {
    if (!flash) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const frame = window.requestAnimationFrame(() => {
      const card = document.querySelector(`[data-ow-store="${CSS.escape(flash)}"]`);
      card?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
    });
    const timer = window.setTimeout(() => setFlash(null), FOCUS_MS);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [flash]);
  return flash;
}

export function StoresTab() {
  const { t } = useTranslation();
  const { lens } = useOwner();
  const data = useStoresData();
  const [request, setRequest] = useState<StoreSheetRequest | null>(null);
  const [sheetKey, setSheetKey] = useState(0);
  // Outra lente, outra leitura: a folha aberta com a loja de antes nunca escreve.
  const [requestLens, setRequestLens] = useState(lens.brandId);
  if (requestLens !== lens.brandId) {
    setRequestLens(lens.brandId);
    setRequest(null);
  }
  const stores = data.stores;
  const permissions = data.permissions;
  const focused = useStoreFocus(lens.brandId, stores);
  const listRef = useRef<HTMLDivElement>(null);
  useEqualRows(listRef, stores);
  // Cartao com motivo da pausa e mais alto: ai os cartoes inteiros deixam de
  // ser irmaos iguais (cabeca e canais seguem iguais em todos).
  const sameCards = !stores?.some((store) => storeReason(store) !== null);

  const title =
    lens.brandId === null
      ? t("owner.stores.title.all")
      : lens.brandId === "none"
        ? t("owner.stores.title.main")
        : t("owner.stores.title.one", { name: lens.label });

  const open = (next: StoreSheetRequest) => {
    setSheetKey((value) => value + 1);
    setRequest(next);
  };
  const close = () => setRequest(null);

  const pages: SheetPage[] =
    request && stores
      ? [
          {
            key: `loja-${sheetKey}`,
            title: sheetTitle(request, stores, t),
            content: (
              <StoreSheetBody
                request={request}
                stores={stores}
                permissions={permissions}
                branchPausedUntil={data.branchPausedUntil}
                onWritten={data.afterWrite}
                onClose={close}
              />
            ),
          },
        ]
      : [];

  // Carregando: um cartao por marca ativa que a lente ja conhece (3 sem a lista).
  const activeBrands = lens.brands.filter((brand) => brand.isActive !== false).length;
  const loadingCount = lens.brandId !== null ? 1 : activeBrands > 0 ? activeBrands : 3;
  let body;
  if (data.overview.isError && !data.overview.data) {
    const rate = errorKind(data.overview.error) === "rateLimit";
    body = (
      <div className="ow-card ow-st-failed">
        <ErrorRetry
          height="18rem"
          busy={data.overview.isFetching}
          message={t(rate ? "owner.stores.error.loadRate" : "owner.stores.error.load")}
          onRetry={() => void data.overview.refetch()}
        />
      </div>
    );
  } else if (!stores) {
    body = (
      <div className="ow-st-list" data-ow-equal="lojas-carregando" aria-busy="true">
        {Array.from({ length: loadingCount }, (_, index) => (
          <LoadingCard key={index} index={index} />
        ))}
      </div>
    );
  } else {
    body = (
      <div
        ref={listRef}
        className={sameCards ? "ow-st-list" : "ow-st-list ow-st-list--why"}
        data-ow-equal={sameCards ? "lojas" : undefined}
        aria-label={t("owner.stores.aria.list")}
      >
        {stores.map((store, index) => (
          <StoreCard
            key={store.id}
            store={store}
            index={index}
            permissions={permissions}
            nowMs={data.nowMs}
            onOpen={open}
            rich={data.rich}
            focused={focused === store.id}
          />
        ))}
      </div>
    );
  }

  const all = stores ? allButton(stores, permissions, lens.brandId) : null;
  const allLabel = all
    ? lens.brandId === null
      ? t(all.kind === "pause" ? "owner.stores.action.pauseAll" : "owner.stores.action.reopenAll")
      : t(all.kind === "pause" ? "owner.stores.action.pauseWhole" : "owner.stores.action.reopenWhole")
    : null;

  return (
    <div className="ow-stores">
      <header className="ow-st-title">
        <h2>{title}</h2>
        <p data-ow-message="">{t(permissionNote(permissions))}</p>
      </header>
      {body}
      {/* Carregando: o lugar do botao de baixo ja existe (a tela nao pula). */}
      {!stores && !data.overview.isError && permissions.manage ? (
        <span className="ow-st-all ow-st-all--ghost" aria-hidden="true" />
      ) : null}
      {all && allLabel && stores ? (
        <button
          type="button"
          className={all.kind === "reopen" ? "ow-st-all ow-st-all--strong ow-in" : "ow-st-all ow-in"}
          style={{ "--ow-i": stores.length + 1 } as CSSProperties}
          aria-label={sheetTitle(all, stores, t)}
          data-ow-all=""
          onClick={() => open({ kind: all.kind, target: all.target })}
        >
          {allLabel}
        </button>
      ) : null}
      <Sheet pages={pages} onClose={close} />
    </div>
  );
}
