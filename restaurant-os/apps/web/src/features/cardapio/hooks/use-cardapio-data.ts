import { useEffect, useMemo } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api, type Category, type KitchenStation, type ModifierGroup, type Product } from "../../../lib/api";
import { useBrandLens } from "../../../lib/brand-lens";
import {
  deriveRemoteDataState,
  oldestRemoteUpdate,
  type RemoteDataState,
} from "../../../lib/remote-data-state";
import type { ProductState } from "../../../lib/menu-product-state";
import { useOnlineStatus } from "../../../components/remote-data/use-online-status";
import type { RemoteDataSourceBoundary } from "../../../components/remote-data/RemoteDataGroup";
import { missingOf, type Missing } from "../model/completude";
import { scopeCategories, scopeProducts } from "../model/lojas";
import { fromPriceOf, isOffSale, priceGroupOf, saleStates } from "../model/venda";

/*
 * O DADO REAL DO CARDAPIO, com as MESMAS chaves de consulta do Cardapio de
 * antes (`MenuCenter.tsx`): as duas telas dividem cache e a invalidacao em
 * tempo real (`realtime-query-router.ts`) vale para as duas.
 * Comentario sem acento (catraca de i18n).
 */

export const PRODUCTS_KEY = ["products", "menu", "all"] as const;

export type CardapioDataInput = {
  token: string | null;
  canView: boolean;
  realtimeActive: boolean;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
};

export type ProductView = {
  state: ProductState | undefined;
  off: boolean;
  missing: Missing[];
  fromPrice: number | null;
  flavorCount: number;
};

export function useCardapioData({ token, canView, realtimeActive, onRemoteStateChange }: CardapioDataInput) {
  const online = useOnlineStatus();
  const enabled = Boolean(token && canView);
  const productsQuery = useQuery({
    queryKey: PRODUCTS_KEY,
    queryFn: () => api.products(token as string),
    enabled,
    refetchInterval: realtimeActive ? false : 30_000,
  });
  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.categories(token as string),
    enabled,
  });
  const stationsQuery = useQuery({
    queryKey: ["kitchen-stations"],
    queryFn: () => api.kitchenStations(token as string),
    enabled,
  });
  const groupsQuery = useQuery({
    queryKey: ["modifier-groups"],
    queryFn: () => api.modifierGroups(token as string),
    enabled,
  });

  const lens = useBrandLens();
  const brandId = lens.activeBrandId;
  const allProducts = productsQuery.data;
  const allCategories = categoriesQuery.data;
  const stations = stationsQuery.data ?? EMPTY_STATIONS;
  const groups = groupsQuery.data ?? EMPTY_GROUPS;

  const products = useMemo(() => scopeProducts(allProducts ?? [], brandId), [allProducts, brandId]);
  const categories = useMemo(() => scopeCategories(allCategories ?? [], brandId), [allCategories, brandId]);
  const groupsById = useMemo(
    () => new Map<string, ModifierGroup>(groups.map((group) => [group.id, group])),
    [groups],
  );

  const views = useMemo(() => {
    const states = saleStates(products, groups, stations);
    const map = new Map<string, ProductView>();
    for (const product of products) {
      const state = states.get(product.id);
      const fromPrice = fromPriceOf(product, groupsById);
      map.set(product.id, {
        state,
        off: isOffSale(state),
        missing: missingOf(product, fromPrice),
        fromPrice,
        flavorCount: priceGroupOf(product, groupsById)?.modifiers.length ?? 0,
      });
    }
    return map;
  }, [products, groups, stations, groupsById]);

  const counts = useMemo(() => {
    const linked = new Set<string>();
    const flavorGroups = new Set<string>();
    let toFix = 0;
    for (const product of products) {
      for (const link of product.modifierGroups ?? []) linked.add(link.modifierGroup?.id ?? link.modifierGroupId);
      const group = priceGroupOf(product, groupsById);
      if (group) flavorGroups.add(group.id);
      const view = views.get(product.id);
      if (view && (view.off || view.missing.length)) toFix += 1;
    }
    let flavors = 0;
    for (const id of flavorGroups) flavors += groupsById.get(id)?.modifiers.length ?? 0;
    return {
      hoje: toFix,
      produtos: products.length,
      categorias: categories.length,
      complementos: brandId ? linked.size : groups.length,
      pizza: flavors,
      producao: stations.length,
    };
  }, [products, categories, groups, stations, groupsById, views, brandId]);

  const signals = [productsQuery, categoriesQuery, stationsQuery, groupsQuery];
  /*
   * RELEITURA DE FUNDO NAO CONGELA O CARDAPIO (26/11/2026). Cada gravacao da
   * tela (chave, preco, descricao) rele as quatro fontes. Sem janela declarada,
   * a regra da casa rebaixa a fonte para "stale" enquanto a releitura voa: as
   * quatro faixas empilhavam, a lista descia ate 480 px e ficava `inert` por
   * cerca de um segundo a cada toque (medido com 350 ms de rede), engolindo o
   * clique seguinte e derrubando o foco do campo de preco.
   *
   * Aqui o dado na tela acabou de ser confirmado pelo proprio servidor, entao
   * a releitura sobre dado confirmado segue "ready". O que continua fechando
   * a tela: sem conexao, erro de qualquer tipo e dado de espera (placeholder).
   */
  const settled = <T,>(query: UseQueryResult<T[]>) =>
    query.data !== undefined && query.isSuccess && !query.isPlaceholderData
      ? {
          isError: query.isError,
          isSuccess: query.isSuccess,
          isPlaceholderData: query.isPlaceholderData,
          error: query.error,
          dataUpdatedAt: query.dataUpdatedAt,
          isFetching: false,
          isLoading: false,
        }
      : query;
  const sourceOf = <T,>(query: UseQueryResult<T[]>, surface: string): RemoteDataSourceBoundary => ({
    state: deriveRemoteDataState({
      signals: [settled(query)],
      hasData: query.data !== undefined,
      isEmpty: Array.isArray(query.data) && query.data.length === 0,
      online,
      unavailable: !canView,
    }),
    updatedAt: query.dataUpdatedAt,
    surface,
    onRetry: () => query.refetch(),
    blockInteractionWhenStale: true,
  });
  const sources = [
    sourceOf(productsQuery, "cardapio-products"),
    sourceOf(categoriesQuery, "cardapio-categories"),
    sourceOf(stationsQuery, "cardapio-stations"),
    sourceOf(groupsQuery, "cardapio-modifier-groups"),
  ];
  const hasData = signals.every((query) => query.data !== undefined);
  const menuState = deriveRemoteDataState({
    signals,
    hasData,
    isEmpty: hasData && products.length === 0,
    online,
    unavailable: !canView,
  });
  const updatedAt = oldestRemoteUpdate(signals);
  useEffect(() => {
    onRemoteStateChange?.(menuState, updatedAt);
  }, [menuState, updatedAt, onRemoteStateChange]);

  return {
    lens,
    products,
    allProducts: allProducts ?? EMPTY_PRODUCTS,
    /** Todas as categorias, sem o recorte da loja (a ordem e uma so para todas). */
    allCategories: allCategories ?? EMPTY_CATEGORIES,
    categories,
    stations,
    groupsById,
    views,
    counts,
    sources,
    hasData,
  };
}

const EMPTY_PRODUCTS: Product[] = [];
const EMPTY_STATIONS: KitchenStation[] = [];
const EMPTY_CATEGORIES: Category[] = [];
const EMPTY_GROUPS: ModifierGroup[] = [];

export type CardapioData = ReturnType<typeof useCardapioData>;
