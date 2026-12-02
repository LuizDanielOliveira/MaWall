import { useCallback, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, type Category, type KitchenStation, type ModifierGroup } from "../../../lib/api";
import { authenticationTransitionPending } from "../../../lib/authorization-session";
import { i18nTranslate, operatorErrorMessage } from "../../../lib/operator-error";
import { patchCategory, patchGroup, type CategoryPatch } from "../api/cardapio-client";
import type { CatalogEntity, CatalogInfo, CatalogItem, HistoryEntry, HistoryStore } from "../model/historico";
import { catalogDriftOf } from "../model/inversas";
import { POOL_SIZE, runPool } from "../model/lote";
import { joinList } from "../model/texto";

/*
 * AS ACOES FORA DE PRODUTO (ondas 7 e 8): categoria, opcao, estacao e grupo.
 * Mesmo jeito das acoes de produto: a tela muda na hora (cache das MESMAS
 * consultas do Cardapio de antes), grava, e se o servidor recusar volta com o
 * erro no proprio elemento. O que o servidor aceitou entra no historico.
 * Mudar categoria, estacao ou grupo muda o estado de venda dos produtos (o
 * produto traz a categoria embutida): a lista de produtos e relida.
 * Comentario sem acento (catraca de i18n).
 */

type Input = { token: string | null; canManage: boolean; history: HistoryStore };
type Label = CatalogInfo["label"];
type Target = { entity: CatalogEntity; id: string; groupId?: string; name: string };

const KEYS: Record<CatalogEntity, readonly string[]> = {
  category: ["categories"],
  station: ["kitchen-stations"],
  group: ["modifier-groups"],
  modifier: ["modifier-groups"],
};

/** O registro comparavel de uma categoria: as lojas como `brandIds`. */
export function categoryRecord(category: Category): Record<string, unknown> {
  return { ...category, brandIds: (category.brands ?? []).map((link) => link.brandId), mainStoreHidden: category.mainStoreHidden === true };
}

function send(token: string, target: Target, body: Record<string, unknown>): Promise<unknown> {
  if (target.entity === "category") return patchCategory(token, target.id, body as CategoryPatch);
  if (target.entity === "station")
    return api.updateKitchenStation(token, target.id, body as Parameters<typeof api.updateKitchenStation>[2]);
  if (target.entity === "group") return patchGroup(token, target.id, body as Parameters<typeof patchGroup>[2]);
  return api.updateModifier(token, target.groupId as string, target.id, body as Parameters<typeof api.updateModifier>[3]);
}

export function useCatalogActions({ token, canManage, history }: Input) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const busy = useRef(new Set<string>());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [undoNotice, setUndoNotice] = useState<{ id: number; key: string; params?: Record<string, string> } | null>(
    null,
  );

  const messageOf = useCallback(
    (error: unknown) => operatorErrorMessage(error, i18nTranslate({ t }), t("cardapio.errors.generic")),
    [t],
  );

  const setError = useCallback((key: string, message: string | null) => {
    setErrors((current) => {
      if (!message && !(key in current)) return current;
      const next = { ...current };
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });
  }, []);

  /*
   * Tira todas as falhas a vista. Uma falha so sai quando o mesmo item e
   * campo grava de novo, ou por aqui: e para a casa chamar na troca de loja,
   * no "Descartar" e no "Sair sem salvar" (conceito 4.11), senao o selo
   * seguiria em "Nao foi salvo" e toda saida perguntaria de novo.
   */
  const clearErrors = useCallback(() => {
    setErrors((current) => (Object.keys(current).length ? {} : current));
  }, []);

  const mark = useCallback((ids: readonly string[], on: boolean) => {
    for (const id of ids) {
      if (on) busy.current.add(id);
      else busy.current.delete(id);
    }
    setPending(new Set(busy.current));
  }, []);

  /** Escreve o "depois" (ou o "antes") no cache da consulta certa. */
  const patchCache = useCallback(
    (target: Target, change: Record<string, unknown>) => {
      if (target.entity === "category") {
        const { brandIds, ...rest } = change as { brandIds?: string[] };
        queryClient.setQueryData<Category[]>(["categories"], (list) =>
          list?.map((item) =>
            item.id === target.id
              ? { ...item, ...rest, ...(brandIds ? { brands: brandIds.map((brandId) => ({ brandId })) } : {}) }
              : item,
          ),
        );
      } else if (target.entity === "station") {
        queryClient.setQueryData<KitchenStation[]>(["kitchen-stations"], (list) =>
          list?.map((item) => (item.id === target.id ? { ...item, ...change } : item)),
        );
      } else if (target.entity === "group") {
        queryClient.setQueryData<ModifierGroup[]>(["modifier-groups"], (list) =>
          list?.map((item) => (item.id === target.id ? { ...item, ...change } : item)),
        );
      } else {
        queryClient.setQueryData<ModifierGroup[]>(["modifier-groups"], (list) =>
          list?.map((group) =>
            group.id === target.groupId
              ? { ...group, modifiers: group.modifiers.map((option) => (option.id === target.id ? { ...option, ...change } : option)) }
              : group,
          ),
        );
      }
    },
    [queryClient],
  );

  const refresh = useCallback(
    (entities: Iterable<CatalogEntity>) => {
      const keys = new Set<string>();
      for (const entity of entities) for (const key of KEYS[entity]) keys.add(key);
      for (const key of keys) void queryClient.invalidateQueries({ queryKey: [key] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    [queryClient],
  );

  const can = useCallback(
    (ids: readonly string[]) =>
      Boolean(token && canManage && !authenticationTransitionPending() && ids.every((id) => !busy.current.has(id))),
    [token, canManage],
  );

  const record = useCallback(
    (label: Label, items: CatalogItem[], undoable: boolean) => {
      if (!items.length) return;
      setUndoNotice(null);
      history.push({ kind: "catalog", productId: "", productName: "", before: {}, after: {}, catalog: { label, items, undoable } });
    },
    [history],
  );

  /**
   * UMA mudanca num item (otimista). `before` e o valor de agora dos campos
   * de `change`; `field` nomeia o elemento que mostra o erro.
   */
  const patch = useCallback(
    async (
      target: Target,
      before: Record<string, unknown>,
      change: Record<string, unknown>,
      field: string,
      label: Label,
      undoable = true,
    ) => {
      if (!can([target.id])) return false;
      const errorKey = `${target.entity}:${target.id}:${field}`;
      mark([target.id], true);
      setError(errorKey, null);
      await queryClient.cancelQueries({ queryKey: [...KEYS[target.entity]] });
      patchCache(target, change);
      try {
        await send(token as string, target, change);
        record(label, [{ ...target, before, after: change }], undoable);
        refresh([target.entity]);
        return true;
      } catch (error) {
        patchCache(target, before);
        setError(errorKey, messageOf(error));
        return false;
      } finally {
        mark([target.id], false);
      }
    },
    [can, mark, messageOf, patchCache, queryClient, record, refresh, setError, token],
  );

  /**
   * N mudancas (4 de cada vez), cada uma confirmada pelo servidor antes de
   * mudar na tela. Entra no historico UMA linha com o que deu certo.
   */
  const patchMany = useCallback(
    async (items: CatalogItem[], label: Label) => {
      const ids = items.map((item) => item.id);
      if (!items.length || !can(ids)) return null;
      mark(ids, true);
      try {
        const results = await runPool(items, POOL_SIZE, (item) => send(token as string, item, item.after));
        const done: CatalogItem[] = [];
        const failed: { item: CatalogItem; reason: unknown }[] = [];
        results.forEach((result, index) => {
          if (result.status === "fulfilled") {
            done.push(items[index]);
            patchCache(items[index], items[index].after);
          } else failed.push({ item: items[index], reason: result.reason });
        });
        record({ ...label, params: { ...label.params, count: done.length } }, done, true);
        refresh(new Set(items.map((item) => item.entity)));
        return {
          done,
          failed: failed.map((entry) => entry.item),
          reason: failed.length ? messageOf(failed[0].reason) : null,
          names: joinList(i18n.language, failed.map((entry) => entry.item.name)),
        };
      } finally {
        mark(ids, false);
      }
    },
    [can, i18n.language, mark, messageOf, patchCache, record, refresh, token],
  );

  /** Linha no historico sem Desfazer (criar, ligar estacao, papel do grupo). */
  const note = useCallback(
    (label: Label, target: Target) => record(label, [{ ...target, before: {}, after: {} }], false),
    [record],
  );

  /** Desfaz, so se o servidor ainda mostra o "depois" de TODOS os itens. */
  const undo = useCallback(
    async (entry: HistoryEntry) => {
      const info = entry.catalog;
      if (!info || !info.undoable) return false;
      const ids = info.items.map((item) => item.id);
      if (!can(ids)) return false;
      setUndoNotice(null);
      mark(ids, true);
      try {
        const entities = new Set(info.items.map((item) => item.entity));
        let current: Map<string, Record<string, unknown>>;
        try {
          current = new Map();
          if (entities.has("category"))
            for (const item of await api.categories(token as string)) current.set(`category:${item.id}`, categoryRecord(item));
          if (entities.has("station"))
            for (const item of await api.kitchenStations(token as string)) current.set(`station:${item.id}`, { ...item });
          if (entities.has("group") || entities.has("modifier"))
            for (const group of await api.modifierGroups(token as string)) {
              current.set(`group:${group.id}`, { ...group });
              for (const option of group.modifiers) current.set(`modifier:${option.id}`, { ...option });
            }
        } catch {
          history.update(entry.id, "failed");
          setUndoNotice({ id: entry.id, key: "cardapio.undoFailed" });
          return false;
        }
        const drifted = info.items.filter((item) => catalogDriftOf(item, current.get(`${item.entity}:${item.id}`)));
        if (drifted.length) {
          history.update(entry.id, "refused");
          setUndoNotice({
            id: entry.id,
            key: "cardapio.undoRefused",
            params: { name: joinList(i18n.language, drifted.map((item) => item.name)) },
          });
          refresh(entities);
          return false;
        }
        const results = await runPool(info.items, POOL_SIZE, (item) => send(token as string, item, item.before));
        const remaining: CatalogItem[] = [];
        results.forEach((result, index) => {
          if (result.status === "fulfilled") patchCache(info.items[index], info.items[index].before);
          else remaining.push(info.items[index]);
        });
        refresh(entities);
        if (!remaining.length) {
          history.update(entry.id, "done");
          return true;
        }
        history.update(entry.id, "failed", remaining);
        setUndoNotice({
          id: entry.id,
          key: remaining.length < info.items.length ? "cardapio.undoPartial" : "cardapio.undoFailed",
          params: { names: joinList(i18n.language, remaining.map((item) => item.name)) },
        });
        return false;
      } finally {
        mark(ids, false);
      }
    },
    [can, history, i18n.language, mark, patchCache, refresh, token],
  );
  /* As chaves "entidade:id:campo" das recusas a vista: sem elas uma recusa de
     categoria, grupo, opcao ou praca nao acende o "Nao foi salvo" do resumo. */
  const errorKeys = useMemo<readonly string[]>(() => Object.keys(errors), [errors]);

  return {
    enabled: Boolean(token && canManage),
    isPending: (id: string) => pending.has(id),
    /** Alguma gravacao de categoria, grupo ou opcao em andamento. */
    saving: pending.size > 0,
    /** Alguma gravacao recusada ainda a vista. */
    hasErrors: errorKeys.length > 0,
    /** As chaves "entidade:id:campo" das recusas a vista. */
    errorKeys,
    errorOf: (entity: CatalogEntity, id: string, field: string) => errors[`${entity}:${id}:${field}`] ?? null,
    setError,
    clearErrors,
    messageOf,
    undoNotice,
    patch,
    patchMany,
    note,
    refresh,
    undo,
  };
}

export type CatalogActions = ReturnType<typeof useCatalogActions>;
