/**
 * A FOLHA DO PRODUTO (onda F3), GLOBAL: abre do Cardapio e do "Mais pedidos
 * hoje" (`openProduct(id)` -> `?produto=<id>`). A casca monta este componente
 * na primeira vez que a rota traz `?produto=` e o mantem montado (a folha anima
 * a saida). Carrega sozinha o que precisa: abre mesmo sem o Cardapio aberto.
 *
 *   produto            -> pagina raiz (alta quando ha sabores)
 *   produto -> preco   -> pagina filha "Novo preco" (do produto ou de um sabor)
 *
 * NAVEGACAO: "Novo preco" EMPURRA uma entrada no historico (mesmo endereco,
 * `owPrice` no estado). O voltar do celular, a seta e o Esc voltam ao produto;
 * fechar da filha volta a entrada e fecha o produto em seguida. A rolagem da
 * lista de sabores volta onde estava (a `Sheet` guarda por pagina).
 *
 * Produto que nao existe mais (link velho): a folha diz isso, sem tela vazia.
 *
 * ONDA F6:
 *  - salvar e desfazer dizem na faixa o que foi para cada canal
 *    (`channelNotes(..., "PRICE")` da resposta);
 *  - DESFAZER SEGURO: grava o preco antigo mandando `expectedPriceCents` =
 *    o preco que ESTA tela gravou. 409 `PRICE_CHANGED`: nada foi gravado; a
 *    faixa diz que outra pessoa ja mudou e mostra o atual. Servidor antigo
 *    (400 no campo): volta ao jeito de antes (le o preco e so entao grava),
 *    com chave NOVA (o corpo e outro), e lembra disso ate recarregar. Cada
 *    caminho tem a SUA chave, repetida na nova tentativa da mesma intencao.
 */
import "../menu.css";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../lib/api-error";
import {
  channelNotes,
  flavorGroupOf,
  groupsById,
  mayHaveFlavors,
  productStore,
  type OwnerChannelNote,
} from "../../lib/owner-menu-model";
import { undoDecision, undoRefusal, writeFailure, type OwnerWriteFailure } from "../../lib/owner-price-model";
import { menuApi } from "../api/menu-api";
import { ownerIntentKey } from "../owner-api";
import { takeFlavorQuery } from "../tabs/menu/menu-writes";
import { putFlavor, putProduct, refreshMenu, useMenuData } from "../tabs/menu/use-menu-data";
import { Sheet, type SheetPage } from "../ui/Sheet";
import { Empty, ErrorRetry, Loading, Skeleton } from "../ui/States";
import { useOwner } from "../use-owner";
import { PricePage } from "./product/PricePage";
import { ProductPage } from "./product/ProductPage";
import type { SavedPrice } from "./product/SavedBanner";

type PriceTarget = { productId: string; groupId: string | null; modifierId: string | null };
type HistoryMark = { owOverlay?: boolean; owPrice?: string } | null;

const encodeTarget = (target: PriceTarget) =>
  `${target.productId}|${target.groupId ?? ""}|${target.modifierId ?? ""}`;
function decodeTarget(value: unknown): PriceTarget | null {
  if (typeof value !== "string") return null;
  const [productId, groupId, modifierId] = value.split("|");
  if (!productId) return null;
  return { productId, groupId: groupId || null, modifierId: modifierId || null };
}
const historyMark = () => window.history.state as HistoryMark;
const priceInHistory = (productId: string | null) => {
  const target = decodeTarget(historyMark()?.owPrice);
  return target && target.productId === productId ? target : null;
};

/** Quanto o "Pronto: voltou para R$ X" fica antes da faixa sumir. */
const UNDONE_MS = 2600;
/** ... e quando ela tambem diz para onde foi (mais o que ler). */
const UNDONE_NOTES_MS = 6000;

const statusOf = (error: unknown) => (error instanceof ApiError ? error.status : 0);
const payloadOf = (error: unknown) => (error instanceof ApiError ? error.payload : null);

/**
 * O servidor desta pagina ja recusou `expectedPriceCents` (400, servidor
 * antigo): ate recarregar, o Desfazer vai direto pelo jeito de antes.
 */
let expectedPriceRefused = false;

export function ProductHost() {
  const { t } = useTranslation();
  const { access, route, lens, closeDetail } = useOwner();
  const queryClient = useQueryClient();
  const productId = access.can.menu ? route.productId : null;
  const open = productId !== null;
  const { products, groups } = useMenuData(open);

  const [price, setPrice] = useState<PriceTarget | null>(() => priceInHistory(productId));
  const [saved, setSaved] = useState<SavedPrice | null>(null);
  const [flavorQuery, setFlavorQuery] = useState(() => (productId ? takeFlavorQuery(productId) : ""));
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const productRef = useRef(productId);

  // Outro produto: comeca limpo. FECHAR nao apaga a faixa "Preco salvo":
  // reabrir o mesmo produto ainda mostra o Desfazer (o preco foi gravado).
  useEffect(() => {
    if (productRef.current === productId) return;
    productRef.current = productId;
    if (productId !== null) setSaved((now) => (now && now.productId === productId ? now : null));
    setPrice(priceInHistory(productId));
    setFlavorQuery(productId ? takeFlavorQuery(productId) : "");
    if (productId === null) {
      closingRef.current = false;
      setClosing(false);
    }
  }, [productId]);

  // O voltar do celular entre "Novo preco" e o produto.
  useEffect(() => {
    const sync = () => {
      const target = decodeTarget(historyMark()?.owPrice);
      if (closingRef.current) {
        // Fechando a partir da filha: chegou na entrada do produto, fecha ele.
        // Uma vez so: o `closeDetail` pode voltar mais uma entrada, e esse
        // segundo `popstate` nao pode fechar de novo.
        if (!target) {
          closingRef.current = false;
          closeDetail();
        }
        return;
      }
      setPrice(target && target.productId === productRef.current ? target : null);
    };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [closeDetail]);

  const openPrice = useCallback((target: PriceTarget) => {
    window.history.pushState({ owOverlay: true, owPrice: encodeTarget(target) }, "", window.location.href);
    setPrice(target);
  }, []);
  const back = useCallback(() => {
    if (historyMark()?.owPrice) window.history.back();
    else setPrice(null);
  }, []);
  const close = useCallback(() => {
    if (historyMark()?.owPrice) {
      closingRef.current = true;
      setClosing(true);
      window.history.back();
      return;
    }
    closeDetail();
  }, [closeDetail]);

  const product = useMemo(
    () => (productId ? (products.data?.find((item) => item.id === productId) ?? null) : null),
    [productId, products.data],
  );
  const byId = useMemo(() => (groups.data ? groupsById(groups.data) : null), [groups.data]);
  // `undefined` enquanto os grupos nao chegaram (a folha mostra o traco no preco).
  const resolvedFlavor = product && byId ? flavorGroupOf(product, byId) : undefined;

  /* ---------- gravar e desfazer ---------- */
  /** Grava o preco (com `expectedPriceCents` no Desfazer seguro) e diz para onde foi. */
  const writePrice = useCallback(
    async (
      target: PriceTarget,
      cents: number,
      idempotencyKey: string,
      expectedPriceCents?: number,
    ): Promise<OwnerChannelNote[]> => {
      if (target.groupId && target.modifierId) {
        const change =
          expectedPriceCents === undefined ? { priceCents: cents } : { priceCents: cents, expectedPriceCents };
        const done = await menuApi.updateFlavor(target.groupId, target.modifierId, change, { idempotencyKey });
        putFlavor(queryClient, target.groupId, { ...done, id: target.modifierId, priceCents: done?.priceCents ?? cents });
        refreshMenu(queryClient, "groups");
        return channelNotes(done?.channels, "PRICE");
      }
      const done = await menuApi.setPrice(target.productId, cents, { idempotencyKey, expectedPriceCents });
      putProduct(queryClient, { ...done, id: target.productId, priceCents: done?.priceCents ?? cents });
      refreshMenu(queryClient, "products");
      return channelNotes(done?.channels, "PRICE");
    },
    [queryClient],
  );

  /** O preco de agora, que o 409 trouxe, entra no cache (e a lista e relida). */
  const putPrice = useCallback(
    (target: PriceTarget, cents: number) => {
      if (target.groupId && target.modifierId) {
        putFlavor(queryClient, target.groupId, { id: target.modifierId, priceCents: cents });
      } else {
        putProduct(queryClient, { id: target.productId, priceCents: cents });
      }
      refreshMenu(queryClient, target.groupId ? "groups" : "products");
    },
    [queryClient],
  );

  /** O que o ultimo "Salvar" da folha de preco disse sobre os canais. */
  const savedNotes = useRef<OwnerChannelNote[]>([]);

  const readPrice = useCallback(async (target: PriceTarget) => {
    if (target.groupId && target.modifierId) {
      const group = await menuApi.group(target.groupId);
      putFlavor(queryClient, target.groupId, group.modifiers.find((option) => option.id === target.modifierId) ?? { id: target.modifierId });
      return group.modifiers.find((option) => option.id === target.modifierId)?.priceCents ?? null;
    }
    const fresh = await menuApi.product(target.productId);
    putProduct(queryClient, fresh);
    return fresh.priceCents;
  }, [queryClient]);

  const savedRef = useRef(saved);
  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);
  const undo = useCallback(async () => {
    const current = savedRef.current;
    if (!current || current.phase === "checking" || current.phase === "undoing") return;
    const target = { productId: current.productId, groupId: current.groupId, modifierId: current.modifierId };
    const patch = (next: Partial<SavedPrice>) =>
      setSaved((now) => (now && now.productId === current.productId && now.newCents === current.newCents ? { ...now, ...next } : now));
    const finish = (notes: OwnerChannelNote[]) => {
      patch({ phase: "done", channels: notes });
      window.setTimeout(
        () => {
          setSaved((now) => (now && now.phase === "done" && now.newCents === current.newCents ? null : now));
        },
        notes.length > 0 ? UNDONE_NOTES_MS : UNDONE_MS,
      );
    };

    // 1. DESFAZER SEGURO: so grava se o preco ainda for o que esta tela gravou.
    if (!expectedPriceRefused) {
      // Uma chave para esta intencao (este corpo); a nova tentativa repete.
      const undoKey = current.undoKey ?? ownerIntentKey();
      patch({ phase: "undoing", undoKey, failure: undefined });
      try {
        finish(await writePrice(target, current.oldCents, undoKey, current.newCents));
        return;
      } catch (error) {
        const refusal = undoRefusal(statusOf(error), payloadOf(error));
        if (refusal.kind === "changed") {
          patch({ phase: "changed", currentCents: refusal.currentCents, channels: undefined });
          putPrice(target, refusal.currentCents);
          return;
        }
        if (refusal.kind === "failed") {
          patch({ phase: "failed", failure: refusal.reason });
          if (refusal.reason === "conflict" || refusal.reason === "missing") refreshMenu(queryClient);
          return;
        }
        // Servidor antigo: segue pelo jeito de antes, logo abaixo.
        expectedPriceRefused = true;
      }
    }

    // 2. O JEITO DE ANTES (servidor sem `expectedPriceCents`): le e so entao grava.
    patch({ phase: "checking", failure: undefined });
    let serverCents: number | null;
    try {
      serverCents = await readPrice(target);
    } catch (error) {
      patch({ phase: "failed", failure: writeFailure(statusOf(error)) });
      return;
    }
    const decision = undoDecision({ savedCents: current.newCents, oldCents: current.oldCents, currentCents: serverCents });
    // Ja esta no preco antigo: um Desfazer anterior gravou e a resposta se
    // perdeu. Foi esta tela, nao outra pessoa: "Pronto: voltou".
    if (decision === "done") {
      finish([]);
      return;
    }
    if (decision !== "undo") {
      patch({ phase: "changed", currentCents: serverCents ?? undefined });
      return;
    }
    // Corpo diferente do Desfazer seguro: chave NOVA, so deste caminho; a nova
    // tentativa dele repete esta.
    const legacyKey = current.legacyKey ?? ownerIntentKey();
    patch({ phase: "undoing", legacyKey });
    let notes: OwnerChannelNote[];
    try {
      notes = await writePrice(target, current.oldCents, legacyKey);
    } catch (error) {
      const reason: OwnerWriteFailure = writeFailure(statusOf(error));
      patch({ phase: "failed", failure: reason });
      if (reason === "conflict" || reason === "missing") refreshMenu(queryClient);
      return;
    }
    finish(notes);
  }, [putPrice, queryClient, readPrice, writePrice]);

  /* ---------- paginas ---------- */
  const pages = useMemo<SheetPage[]>(() => {
    if (!open || closing || !productId) return [];
    const key = `produto-${productId}`;
    if (!product) {
      if (products.isError && !products.data) {
        return [
          {
            key,
            title: t("owner.menu.product.loadingTitle"),
            content: (
              <ErrorRetry className="ow-card" height="8rem" busy={products.isFetching} onRetry={() => void products.refetch()} />
            ),
          },
        ];
      }
      if (!products.data) {
        return [
          {
            key,
            title: <Skeleton width="12rem" height="1.25rem" />,
            content: <Loading height="4.5rem" lines={3} />,
          },
        ];
      }
      return [
        {
          key,
          title: t("owner.menu.product.missingTitle"),
          content: (
            <Empty className="ow-card" icon="dish" height="8rem">
              {t("owner.menu.product.missing")}
            </Empty>
          ),
        },
      ];
    }

    const store = productStore(product, lens.brands, lens.brandId);
    const storeName =
      store.kind === "brand" ? store.brand.name : store.kind === "main" ? t("owner.menu.band.main") : null;
    const lead = [storeName, product.category?.name ?? null].filter(Boolean).join(" · ") || undefined;
    const root: SheetPage = {
      key,
      title: product.name,
      lead,
      tall: resolvedFlavor ? true : resolvedFlavor === undefined && mayHaveFlavors(product),
      hero: product.imageUrl ? <img src={product.imageUrl} alt="" decoding="async" /> : undefined,
      content: (
        <ProductPage
          product={product}
          flavor={resolvedFlavor}
          groups={byId}
          groupsFailed={groups.isError && !groups.data}
          groupsRetrying={groups.isFetching}
          onRetryGroups={() => void groups.refetch()}
          saved={saved}
          onUndo={() => void undo()}
          flavorQuery={flavorQuery}
          onFlavorQuery={setFlavorQuery}
          onPrice={(modifierId) =>
            openPrice({
              productId: product.id,
              groupId: modifierId && resolvedFlavor ? resolvedFlavor.group.id : null,
              modifierId,
            })
          }
        />
      ),
    };
    if (!price || price.productId !== product.id) return [root];

    const option =
      price.modifierId && byId
        ? (byId.get(price.groupId ?? "")?.modifiers.find((item) => item.id === price.modifierId) ?? null)
        : null;
    if (price.modifierId && !option) return [root];
    const currentCents = option ? option.priceCents : product.priceCents;
    return [
      root,
      {
        key: `preco-${encodeTarget(price)}`,
        title: t("owner.menu.price.title"),
        lead: option ? t("owner.menu.price.lead", { flavor: option.name, product: product.name }) : product.name,
        content: (
          <PricePage
            key={encodeTarget(price)}
            currentCents={currentCents}
            write={async (cents, idempotencyKey) => {
              savedNotes.current = [];
              savedNotes.current = await writePrice(price, cents, idempotencyKey);
            }}
            onCommitted={(oldCents, newCents) => {
              // Na hora da resposta: fechar a folha durante o "Salvo" nao perde o Desfazer.
              setSaved({
                productId: price.productId,
                groupId: price.groupId,
                modifierId: price.modifierId,
                oldCents,
                newCents,
                phase: "shown",
                channels: savedNotes.current,
              });
            }}
            onSaved={() => back()}
            onFailure={(reason) => {
              if (reason === "conflict" || reason === "missing" || reason === "invalid") refreshMenu(queryClient);
            }}
          />
        ),
      },
    ];
  }, [
    back,
    byId,
    closing,
    flavorQuery,
    groups,
    lens.brandId,
    lens.brands,
    open,
    openPrice,
    price,
    product,
    productId,
    products,
    queryClient,
    resolvedFlavor,
    saved,
    t,
    undo,
    writePrice,
  ]);

  return <Sheet pages={pages} onClose={close} onBack={back} />;
}
