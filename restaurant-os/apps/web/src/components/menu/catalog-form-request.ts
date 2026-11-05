import { useEffect, useRef } from "react";
import {
  apiFetch,
  type Category,
  type Product,
  type ProductInput,
  type Modifier,
  type ModifierGroup,
  type ModifierInput,
  type ModifierGroupInput,
} from "../../lib/api";
import {
  authenticationTransitionPending,
  onAuthenticationTransition,
} from "../../lib/authorization-session";

/** The ordinary HTTP client keeps its UUID/retry policy; cancellation fences the form's actor. */
export function useCatalogFormRequests() {
  const active = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    const unsubscribe = onAuthenticationTransition(() => {
      if (authenticationTransitionPending()) controller.abort();
    });
    return () => {
      unsubscribe();
      controller.abort();
    };
  }, []);
  return active;
}
export type CategoryInput = {
  name: string;
  sortOrder: number;
  isActive: boolean;
  publicNote: string | null;
  isFeatured: boolean;
  brandIds?: string[];
  /** Vai junto com `brandIds`: tirar da loja principal exige ao menos uma marca. */
  mainStoreHidden?: boolean;
};
function save<T>(
  token: string,
  path: string,
  id: string | null,
  body: unknown,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  return apiFetch<T>(id ? `${path}/${id}` : path, {
    token,
    method: id ? "PATCH" : "POST",
    body,
    signal,
  });
}
export const catalogFormApi = {
  product: (
    token: string,
    id: string | null,
    body: ProductInput,
    signal: AbortSignal,
  ) => save<Product>(token, "/products", id, body, signal),
  category: (
    token: string,
    id: string | null,
    body: CategoryInput,
    signal: AbortSignal,
  ) => save<Category>(token, "/categories", id, body, signal),
  group: (
    token: string,
    id: string | null,
    body: ModifierGroupInput,
    signal: AbortSignal,
  ) => save<ModifierGroup>(token, "/modifier-groups", id, body, signal),
  modifier: (
    token: string,
    group: string,
    id: string | null,
    body: ModifierInput,
    signal: AbortSignal,
  ) =>
    save<Modifier>(
      token,
      `/modifier-groups/${group}/modifiers`,
      id,
      body,
      signal,
    ),
};
