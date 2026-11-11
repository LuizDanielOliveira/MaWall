import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { orderAmendApi } from "../../lib/order-amend-client";
import { suggestionTermIsUseful } from "./order-edit";

/**
 * Clientes salvos para o "Novo pedido" (a sacola do balcao e da retirada),
 * com um respiro de digitacao: cada tecla nao vira uma consulta.
 */
const DEBOUNCE_MS = 250;

export function useCustomerSuggestions(token: string, term: string) {
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebounced(term.trim().slice(0, 80)),
      DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [term]);
  const enabled = Boolean(token) && suggestionTermIsUseful(debounced);
  const query = useQuery({
    queryKey: ["orders", "customer-suggestions", debounced],
    queryFn: () => orderAmendApi.customers(token, debounced),
    enabled,
    retry: false,
    staleTime: 30_000,
  });
  // O servidor aceita ate 80 caracteres no termo.
  return enabled && term.trim().slice(0, 80) === debounced ? (query.data ?? []) : [];
}
