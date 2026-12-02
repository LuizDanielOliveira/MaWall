/**
 * As leituras do cardapio (aba e folha do produto, as MESMAS chaves: abrir um
 * e depois o outro nao le de novo) e as escritas das chaves de venda.
 *
 * Renovacao: o tempo real invalida `products` e `modifier-groups` em todo
 * evento de cardapio; voltar para o app (`visibilitychange`) renova tambem.
 * Depois de toda escrita a resposta do servidor entra no cache e a leitura e
 * refeita: a tela mostra o que foi gravado, nunca uma conta feita de cabeca.
 *
 * DUAS LISTAS de produto no cache (onda F6): a do CARDAPIO
 * (`menuKeys.products()`, com o "a partir de" oficial) e a LEVE
 * (`ownerKeys.products()`, da aba Hoje e dos avisos, so pela foto e o nome).
 * A aba e a folha leem a do cardapio; toda escrita poe a resposta nas DUAS e
 * renova as duas.
 *
 * O "a partir de" oficial depende dos sabores: mexer no preco ou na pausa de
 * um sabor renova tambem a lista do cardapio.
 */
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import type { Modifier, ModifierGroup, Product } from "../../../lib/api";
import { channelNotes, type OwnerChannelNote, type OwnerMenuProduct } from "../../../lib/owner-menu-model";
import { menuApi, menuKeys } from "../../api/menu-api";
import { ownerKeys } from "../../owner-api";
import { useOwner } from "../../use-owner";
import { flavorWriteId, productWriteId, runToggle } from "./menu-writes";

const STALE_MS = 60_000;

export function useMenuData(enabled = true) {
  const { access } = useOwner();
  const queryClient = useQueryClient();
  const on = enabled && access.can.menu;
  const products = useQuery({
    queryKey: menuKeys.products(),
    queryFn: ({ signal }) => menuApi.productsForMenu({ signal }),
    enabled: on,
    staleTime: STALE_MS,
  });
  const groups = useQuery({
    queryKey: menuKeys.groups(),
    queryFn: ({ signal }) => menuApi.groups({ signal }),
    enabled: on,
    staleTime: STALE_MS,
  });

  useEffect(() => {
    if (!on) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void queryClient.invalidateQueries({ queryKey: menuKeys.products(), exact: true });
      void queryClient.invalidateQueries({ queryKey: menuKeys.groups(), exact: true });
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [on, queryClient]);

  return { products, groups };
}

export type MenuData = ReturnType<typeof useMenuData>;

/** Grava nas DUAS listas o produto que o servidor devolveu (so os campos que a tela le). */
export function putProduct(queryClient: QueryClient, saved: Partial<Product> & { id: string }) {
  const merge = <T extends Product>(list: T[] | undefined) =>
    list?.map((item) =>
      item.id === saved.id
        ? {
            ...item,
            priceCents: typeof saved.priceCents === "number" ? saved.priceCents : item.priceCents,
            isAvailable: typeof saved.isAvailable === "boolean" ? saved.isAvailable : item.isAvailable,
            isActive: typeof saved.isActive === "boolean" ? saved.isActive : item.isActive,
          }
        : item,
    );
  queryClient.setQueryData<OwnerMenuProduct[]>(menuKeys.products(), merge);
  queryClient.setQueryData<Product[]>(ownerKeys.products(), merge);
}

/** Grava no cache o sabor que o servidor devolveu. */
export function putFlavor(queryClient: QueryClient, groupId: string, saved: Partial<Modifier> & { id: string }) {
  queryClient.setQueryData<ModifierGroup[]>(menuKeys.groups(), (list) =>
    list?.map((group) =>
      group.id === groupId
        ? {
            ...group,
            modifiers: group.modifiers.map((option) =>
              option.id === saved.id
                ? {
                    ...option,
                    priceCents: typeof saved.priceCents === "number" ? saved.priceCents : option.priceCents,
                    isActive: typeof saved.isActive === "boolean" ? saved.isActive : option.isActive,
                  }
                : option,
            ),
          }
        : group,
    ),
  );
}

/**
 * Releia o cardapio do servidor (depois de escrever, ou quando ele recusou).
 * `groups` (um sabor mudou) renova tambem a lista do cardapio: o "a partir
 * de" oficial dela e conta dos sabores. A lista leve so muda com o produto.
 */
export function refreshMenu(queryClient: QueryClient, what: "products" | "groups" | "both" = "both") {
  void queryClient.invalidateQueries({ queryKey: menuKeys.products(), exact: true });
  if (what !== "groups") void queryClient.invalidateQueries({ queryKey: ownerKeys.products(), exact: true });
  if (what !== "products") void queryClient.invalidateQueries({ queryKey: menuKeys.groups(), exact: true });
}

/** O que foi para cada canal numa troca de chave (vazio = nada a dizer). */
const availabilityNotes = (saved: { channels?: unknown } | null | undefined): OwnerChannelNote[] =>
  channelNotes(saved?.channels, "AVAILABILITY");

/** A chave de venda do produto (lista e folha). */
export function useToggleProduct() {
  const queryClient = useQueryClient();
  return useCallback(
    (productId: string, next: boolean, leavesFilter?: () => boolean) =>
      runToggle(
        productWriteId(productId),
        next,
        async (idempotencyKey) => {
          const saved = await menuApi.setAvailability(productId, next, { idempotencyKey });
          putProduct(queryClient, { ...saved, id: productId, isAvailable: saved?.isAvailable ?? next });
          return availabilityNotes(saved);
        },
        leavesFilter,
      ).finally(() => refreshMenu(queryClient, "products")),
    [queryClient],
  );
}

/** A chave de venda de um sabor (pausa o sabor em todo item que usa o grupo). */
export function useToggleFlavor() {
  const queryClient = useQueryClient();
  return useCallback(
    (groupId: string, modifierId: string, next: boolean) =>
      runToggle(flavorWriteId(modifierId), next, async (idempotencyKey) => {
        const saved = await menuApi.updateFlavor(groupId, modifierId, { isActive: next }, { idempotencyKey });
        putFlavor(queryClient, groupId, { ...saved, id: modifierId, isActive: saved?.isActive ?? next });
        return availabilityNotes(saved);
      }).finally(() => refreshMenu(queryClient, "groups")),
    [queryClient],
  );
}
