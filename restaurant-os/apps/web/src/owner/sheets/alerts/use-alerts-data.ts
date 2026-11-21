/**
 * As leituras da folha de avisos.
 *
 * Renovacao:
 *  - Tempo real: todas as chaves moram no prefixo `operational-alerts`, que o
 *    roteador do painel invalida em todo evento `alert.*` /
 *    `operational_alert.*` (`realtime/realtime-query-router.ts`).
 *  - Abrir a folha e voltar para o app (`visibilitychange`) renovam na hora.
 *  - O "ha N min" anda sozinho (relogio de 30 s enquanto a folha esta aberta).
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { alertBuckets } from "../../../lib/owner-alerts-model";
import { alertsApi, alertsKeys } from "./alerts-api";
import { ownerApi, ownerKeys } from "../../owner-api";
import { useOwner } from "../../use-owner";

const TICK_MS = 30_000;

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

export function useAlertsData(open: boolean) {
  const { access, lens, region, user } = useOwner();
  const queryClient = useQueryClient();
  const now = useNow(open);

  const active = useQuery({
    queryKey: alertsKeys.active(),
    queryFn: ({ signal }) => alertsApi.active({ signal }),
    enabled: access.can.alerts,
    staleTime: 15_000,
  });
  const resolved = useQuery({
    queryKey: alertsKeys.resolved(),
    queryFn: ({ signal }) => alertsApi.resolved({ signal }),
    enabled: open && access.can.alerts,
    staleTime: 30_000,
  });
  // Nomes so quando alguem que NAO e voce assumiu um aviso (e so com `alert.manage`).
  const othersCaring = (active.data ?? []).some(
    (alert) => alert.status === "ACKNOWLEDGED" && alert.acknowledgedBy && alert.acknowledgedBy !== user.id,
  );
  const people = useQuery({
    queryKey: alertsKeys.people(),
    queryFn: ({ signal }) => alertsApi.people({ signal }),
    enabled: open && access.can.alertsManage && othersCaring,
    staleTime: 5 * 60_000,
  });
  // A foto so quando algum aviso aponta para um produto (nenhum tipo de hoje aponta).
  const wantsProducts = (active.data ?? []).some((alert) => alert.entity === "Product");
  const products = useQuery({
    queryKey: ownerKeys.products(),
    queryFn: ({ signal }) => ownerApi.products({ signal }),
    enabled: open && access.can.menu && wantsProducts,
    staleTime: 5 * 60_000,
  });

  // Abrir a folha renova a lista e os resolvidos (o socket pode ter caido).
  useEffect(() => {
    if (!open) return;
    for (const queryKey of [alertsKeys.active(), alertsKeys.resolved()]) {
      void queryClient.invalidateQueries({ queryKey, exact: true });
    }
  }, [open, queryClient]);

  useEffect(() => {
    if (!open) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void queryClient.invalidateQueries({ queryKey: ["operational-alerts", "owner"] });
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [open, queryClient]);

  const buckets = alertBuckets({
    active: active.data,
    resolved: resolved.data,
    lensBrandId: lens.brandId,
    now,
    timeZone: region.timeZone,
  });

  return { now, active, resolved, people, products, buckets };
}

export type AlertsData = ReturnType<typeof useAlertsData>;

const statusOf = (error: unknown) =>
  error && typeof error === "object" && "status" in error && typeof error.status === "number" ? error.status : 0;

/**
 * O contexto de UM aviso (`GET /operational-alerts/:id/context`): a folha usa
 * para o titulo do detalhe; o detalhe, para os fatos. Mesma chave, uma leitura.
 * 404 (aviso que nao existe mais) nao repete.
 */
export function useAlertContext(id: string | null) {
  return useQuery({
    queryKey: alertsKeys.context(id ?? ""),
    queryFn: ({ signal }) => alertsApi.context(id ?? "", { signal }),
    enabled: id !== null,
    staleTime: 15_000,
    retry: (failures, error) => statusOf(error) !== 404 && failures < 2,
  });
}
