import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, type Category, type ModifierGroup, type Product } from "../../../lib/api";
import { authenticationTransitionPending } from "../../../lib/authorization-session";
import { createCategory, createModifier } from "../api/cardapio-client";
import type { CardapioData } from "../hooks/use-cardapio-data";
import type { CatalogActions } from "../hooks/use-catalog-actions";
import { PRODUCTS_KEY } from "../hooks/use-cardapio-data";
import { newCategoryStores } from "../model/categorias";
import { groupsBody, linkedIds } from "../model/grupos";
import { buildProductInput, defaultStationIdOf, draftOf, duplicateValues, typicalPrepTime } from "../model/product-payload";
import { runSave, type SaveStepKind } from "../model/save-sequence";
import { movedOrder } from "./modelo";

/*
 * O QUE A PAGINA UNICA CRIA E REORDENA: produto novo, copia, categoria nova,
 * opcao nova e a posicao do produto na categoria. Nada aqui e otimista: a
 * tela so muda depois que o servidor confirma (a lista e relida), e o erro
 * volta como texto para o proprio elemento que pediu.
 * Criar e reordenar entram no historico SEM Desfazer (o servidor nao tem a
 * inversa de uma chamada).
 * Comentario sem acento (catraca de i18n).
 */

type Input = { token: string | null; canManage: boolean; data: CardapioData; catalog: CatalogActions };
export type Outcome<T = true> = { ok: true; value: T } | { ok: false; error: string };

export function usePaginaActions({ token, canManage, data, catalog }: Input) {
  const queryClient = useQueryClient();
  const running = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  const guard = useCallback(
    async <T,>(key: string, work: (token: string) => Promise<T>): Promise<Outcome<T>> => {
      if (!token || !canManage || authenticationTransitionPending() || running.current.has(key))
        return { ok: false, error: "" };
      running.current.add(key);
      setBusy(new Set(running.current));
      try {
        return { ok: true, value: await work(token) };
      } catch (error) {
        return { ok: false, error: catalog.messageOf(error) };
      } finally {
        running.current.delete(key);
        setBusy(new Set(running.current));
      }
    },
    [canManage, catalog, token],
  );

  const reread = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["products"] }),
        queryClient.invalidateQueries({ queryKey: ["product-modifier-groups"] }),
      ]),
    [queryClient],
  );

  const createProduct = useCallback(
    (category: Category | null, name: string, priceCents: number) =>
      guard(`new:${category?.id ?? ""}`, async (tk) => {
        const categoryId = category?.id ?? "";
        const prep = typicalPrepTime(data.allProducts, categoryId);
        const created = await api.createProduct(tk, {
          name,
          priceCents,
          categoryId: categoryId || null,
          kitchenStationId: defaultStationIdOf(data.stations) || null,
          preparationTimeMinutes: prep ? Number(prep) : null,
          type: "SIMPLE",
          isActive: true,
          // Sem preco nao nasce vendendo (ninguem pede de graca): fica pausado
          // ate ganhar preco ou sabores, e a chave da linha mostra isso.
          isAvailable: priceCents > 0,
        });
        await reread();
        catalog.note(
          { key: "cardapio.pagina.history.productCreated", params: { name } },
          { entity: "category", id: created.id, name },
        );
        return created;
      }),
    [catalog, data.allProducts, data.stations, guard, reread],
  );

  /** A copia nasce com os mesmos grupos; o meio a meio so liga depois deles. */
  const duplicate = useCallback(
    (product: Product, copyName: string) =>
      guard(`copy:${product.id}`, async (tk) => {
        const values = duplicateValues(product, copyName);
        const body = buildProductInput(draftOf(values), values);
        const groups = linkedIds(product.modifierGroups ?? []);
        const halves = body.builderKind === "HALF_AND_HALF";
        const steps: SaveStepKind[] = ["create", ...(groups.length ? (["groups"] as const) : []), ...(halves ? (["halves"] as const) : [])];
        const result = await runSave(steps, null, {
          // A copia nasce PAUSADA: so vende depois de todos os passos (copia
          // pela metade, sem sabores e a R$ 0, nunca fica a venda).
          create: () => api.createProduct(tk, { ...body, isAvailable: false, ...(halves ? { builderKind: "NONE" as const } : {}) }),
          update: (id) => api.updateProduct(tk, id, body),
          putGroups: (id) => api.updateProductModifierGroups(tk, id, groupsBody(groups)),
          halves: (id) => api.updateProduct(tk, id, { builderKind: "HALF_AND_HALF" }),
        });
        let complete = result.ok;
        if (complete && product.isAvailable && result.productId) {
          try {
            await api.updateProduct(tk, result.productId, { isAvailable: true });
          } catch {
            complete = false;
          }
        }
        await reread();
        if (!result.ok && !result.productId) throw result.error;
        catalog.note(
          { key: "cardapio.pagina.history.productCopied", params: { name: product.name } },
          { entity: "category", id: result.productId as string, name: copyName },
        );
        return { productId: result.productId as string, complete };
      }),
    [catalog, guard, reread],
  );

  /** Sobe ou desce UMA casa entre os que a tela mostra; a categoria inteira vai numa chamada. */
  const move = useCallback(
    (product: Product, visibleIds: readonly string[], step: -1 | 1) =>
      guard(`move:${product.categoryId ?? ""}`, async (tk) => {
        const all = data.allProducts.filter((item) => (item.categoryId ?? null) === (product.categoryId ?? null));
        const productIds = movedOrder(all, visibleIds, product.id, step);
        if (!productIds) return false;
        const saved = await api.reorderProducts(tk, { categoryId: product.categoryId ?? null, productIds });
        const order = new Map(saved.map((item) => [item.id, item.sortOrder]));
        queryClient.setQueryData<Product[]>(PRODUCTS_KEY, (list) =>
          list?.map((item) => (order.has(item.id) ? { ...item, sortOrder: order.get(item.id) as number } : item)),
        );
        void queryClient.invalidateQueries({ queryKey: ["products"] });
        catalog.note(
          { key: step < 0 ? "cardapio.pagina.history.productUp" : "cardapio.pagina.history.productDown", params: { name: product.name } },
          { entity: "category", id: product.id, name: product.name },
        );
        return true;
      }),
    [catalog, data.allProducts, guard, queryClient],
  );

  const addCategory = useCallback(
    (name: string) =>
      guard("new-category", async (tk) => {
        const sortOrder = Math.max(0, ...data.allCategories.map((category) => category.sortOrder)) + 1;
        const stores = newCategoryStores(data.lens.activeBrandId, data.lens.brands);
        const created = await createCategory(tk, {
          name,
          sortOrder,
          isActive: true,
          ...(data.lens.enabled && data.lens.canManage ? stores : {}),
        });
        catalog.note({ key: "cardapio.pagina.history.categoryCreated", params: { name } }, { entity: "category", id: created.id, name });
        await queryClient.invalidateQueries({ queryKey: ["categories"] });
        return created;
      }),
    [catalog, data.allCategories, data.lens, guard, queryClient],
  );

  const addOption = useCallback(
    (group: ModifierGroup, name: string, priceCents: number, flavor = false) =>
      guard(`option:${group.id}`, async (tk) => {
        const sortOrder = Math.max(0, ...group.modifiers.map((option) => option.sortOrder)) + 1;
        const created = await createModifier(tk, group.id, { name, priceCents, isActive: true, sortOrder });
        catalog.note(
          flavor
            ? { key: "cardapio.pagina.history.flavorCreated", params: { name } }
            : { key: "cardapio.history.optionCreated", params: { name, group: group.name } },
          { entity: "modifier", id: created.id, groupId: group.id, name },
        );
        catalog.refresh(["modifier"]);
        await queryClient.invalidateQueries({ queryKey: ["modifier-groups"] });
        return created;
      }),
    [catalog, guard, queryClient],
  );

  return {
    enabled: Boolean(token && canManage),
    isBusy: (key: string) => busy.has(key),
    createProduct,
    duplicate,
    move,
    addCategory,
    addOption,
  };
}

export type PaginaActions = ReturnType<typeof usePaginaActions>;
