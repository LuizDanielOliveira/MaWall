import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, type Product } from "../../../lib/api";
import { authenticationTransitionPending } from "../../../lib/authorization-session";
import { i18nTranslate, operatorErrorMessage } from "../../../lib/operator-error";
import { bulkProducts } from "../api/cardapio-client";
import type { BulkItem, Change, HistoryEntry, HistoryStore } from "../model/historico";
import { driftOf } from "../model/inversas";
import {
  bulkInverse,
  bulkItems,
  chunk,
  POOL_SIZE,
  runPool,
  splitForBulk,
  tempoDeLoteValido,
  type LoteAcao,
  type ServerBulkAction,
} from "../model/lote";
import { joinList } from "../model/texto";

/*
 * AS ACOES EM LOTE da lista de Produtos (onda 3). Nada aqui e otimista: a
 * barra mostra que esta gravando, e so o que o servidor confirmou entra no
 * historico. Enquanto o lote roda, as linhas dos produtos dele ficam travadas
 * (`lock`); ao terminar, a tela rele o servidor. O retorno mora na propria
 * barra (sem toast): quem deu certo sai da selecao; quem ficou de fora ou
 * falhou continua marcado, com a frase do porque.
 * A casa (Prato, 29/11) soma duas acoes de um produto por vez: "restore"
 * (Por de volta, volta PAUSADO) e "prep" (o tempo de preparo de varios).
 * Comentario sem acento (catraca de i18n).
 */

/** As acoes de um PATCH por produto (`runMany`). */
export type ManyAction = "price" | "category" | "station" | "restore" | "prep";

export type Line = { key: string; params?: Record<string, string | number>; tone: "ok" | "warn" | "bad" };
export type BulkOutcome = { keepIds: string[]; lines: Line[] };

type Input = {
  token: string | null;
  canManage: boolean;
  history: HistoryStore;
  /** Trava (e solta) os produtos do lote para a edicao de linha enquanto ele roda. */
  lock?: (ids: readonly string[], on: boolean) => void;
};

export function useBulkActions({ token, canManage, history, lock }: Input) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const running = useRef(false);
  const lockedIds = useRef<readonly string[]>([]);
  const lockRef = useRef(lock);
  lockRef.current = lock;
  const [busy, setBusy] = useState<LoteAcao | "undo" | null>(null);
  const [undoNotice, setUndoNotice] = useState<{ id: number; key: string; params?: Record<string, string> } | null>(
    null,
  );

  const names = useCallback(
    (items: readonly { productName?: string; name?: string }[]) =>
      joinList(i18n.language, items.map((item) => item.productName ?? item.name ?? "")),
    [i18n.language],
  );

  const messageOf = useCallback(
    (error: unknown) => operatorErrorMessage(error, i18nTranslate({ t }), t("cardapio.errors.generic")),
    [t],
  );

  /**
   * Depois do lote a tela RELE o servidor (nunca escreve o "depois" por cima:
   * uma linha que mudou no meio venceria em silencio). So rele se algo mudou.
   */
  const patchCache = useCallback(
    async (changes: ReadonlyMap<string, Change & { updatedAt?: string }>) => {
      if (!changes.size) return;
      try {
        await queryClient.invalidateQueries({ queryKey: ["products"] });
      } catch {
        // Sem rede: a consulta fica velha e o aviso de dado antigo da casa aparece.
      }
    },
    [queryClient],
  );

  const start = useCallback(
    (what: LoteAcao | "undo", ids: readonly string[]) => {
      if (!token || !canManage || running.current || authenticationTransitionPending()) return false;
      running.current = true;
      setBusy(what);
      lockedIds.current = ids;
      lockRef.current?.(ids, true);
      return true;
    },
    [token, canManage],
  );

  const finish = useCallback(() => {
    running.current = false;
    setBusy(null);
    lockRef.current?.(lockedIds.current, false);
    lockedIds.current = [];
  }, []);

  // O historico guarda a acao do lote para o Desfazer e para a frase (`labelOf`):
  // "restore" e "prep" sao acoes de `BulkAction` em `model/historico.ts`. A
  // entrada nova tambem resolve, em `useCardapioActions`, a falha a vista do
  // mesmo produto no campo que o lote gravou (o preco do lote tira a falha de
  // preco daquele produto).
  const record = useCallback(
    (action: LoteAcao, items: BulkItem[], target?: string) => {
      if (!items.length) return;
      setUndoNotice(null);
      history.push({ kind: "bulk", productId: "", productName: "", before: {}, after: {}, bulk: { action, items, target } });
    },
    [history],
  );

  /** Pausar, voltar a vender e tirar do cardapio: o lote do servidor, 100 por vez. */
  const runServer = useCallback(
    async (action: ServerBulkAction, products: readonly Product[]): Promise<BulkOutcome | null> => {
      if (!start(action, products.map((product) => product.id))) return null;
      try {
        const { targets, skipped } = splitForBulk(products);
        const items = bulkItems(targets, action);
        const done: BulkItem[] = [];
        const failed: BulkItem[] = [];
        let error: unknown = null;
        for (const batch of chunk(items)) {
          try {
            await bulkProducts(
              token as string,
              batch.map((item) => item.productId),
              action,
            );
            done.push(...batch);
          } catch (reason) {
            failed.push(...batch);
            error = reason;
          }
        }
        await patchCache(new Map(done.map((item) => [item.productId, item.after])));
        record(action, done);
        const lines: Line[] = [];
        if (done.length) lines.push({ key: `cardapio.bulk.done.${action}`, params: { count: done.length }, tone: "ok" });
        else if (!failed.length) lines.push({ key: "cardapio.bulk.nothing", tone: "ok" });
        if (skipped.length)
          lines.push({
            key: action === "resume" ? "cardapio.bulk.skippedResume" : "cardapio.bulk.skippedOff",
            params: { count: skipped.length, names: names(skipped) },
            tone: "warn",
          });
        if (failed.length)
          lines.push({
            key: "cardapio.bulk.failed",
            params: { count: failed.length, names: names(failed), reason: messageOf(error) },
            tone: "bad",
          });
        return { keepIds: [...skipped.map((product) => product.id), ...failed.map((item) => item.productId)], lines };
      } finally {
        finish();
      }
    },
    [finish, messageOf, names, patchCache, record, start, token],
  );

  /**
   * Reajuste, categoria, estacao, por de volta e tempo de preparo: um PATCH
   * por produto, 4 de cada vez. "restore" nao precisa de valor (volta ao
   * cardapio pausado) e so pega quem esta fora do cardapio; "prep" leva o
   * tempo em minutos e `target` com o numero, para a frase ("20 min").
   */
  const runMany = useCallback(
    async (
      action: ManyAction,
      products: readonly Product[],
      valueOf: (product: Product) => number | string | null = () => null,
      target?: string,
    ): Promise<BulkOutcome | null> => {
      // Preco <= 0 nunca grava pelo reajuste (o dialogo ja trava; esta e a ultima porta).
      if (action === "price") {
        const zeroed = products.filter((product) => !(Number(valueOf(product)) > 0));
        if (zeroed.length)
          return {
            keepIds: zeroed.map((product) => product.id),
            lines: [{ key: "cardapio.reajuste.zeroed", params: { count: zeroed.length, names: names(zeroed) }, tone: "bad" }],
          };
      }
      // Tempo fora do passo (1 a 240 minutos, inteiro) tambem nunca grava em lote.
      if (action === "prep") {
        const outOfRange = products.filter((product) => !tempoDeLoteValido(valueOf(product)));
        if (outOfRange.length)
          return {
            keepIds: outOfRange.map((product) => product.id),
            lines: [{ key: "cardapio.bulk.prepRange", tone: "bad" }],
          };
      }
      if (!start(action, products.map((product) => product.id))) return null;
      try {
        const items = bulkItems(products, action, valueOf);
        const results = await runPool(items, POOL_SIZE, (item) =>
          api.updateProduct(token as string, item.productId, item.after),
        );
        const done: BulkItem[] = [];
        const failed: { item: BulkItem; reason: unknown }[] = [];
        const changes = new Map<string, Change & { updatedAt?: string }>();
        results.forEach((result, index) => {
          const item = items[index];
          if (result.status === "fulfilled") {
            done.push(item);
            const updatedAt = result.value && typeof result.value === "object" ? result.value.updatedAt : undefined;
            changes.set(item.productId, updatedAt ? { ...item.after, updatedAt } : item.after);
          } else failed.push({ item, reason: result.reason });
        });
        await patchCache(changes);
        record(action, done, target);
        const lines: Line[] = [];
        if (done.length)
          lines.push({ key: `cardapio.bulk.done.${action}`, params: { count: done.length, target: target ?? "" }, tone: "ok" });
        else if (!failed.length) lines.push({ key: "cardapio.bulk.nothing", tone: "ok" });
        if (failed.length)
          lines.push({
            key: "cardapio.bulk.failed",
            params: {
              count: failed.length,
              names: names(failed.map((entry) => entry.item)),
              reason: messageOf(failed[0].reason),
            },
            tone: "bad",
          });
        return { keepIds: failed.map((entry) => entry.item.productId), lines };
      } finally {
        finish();
      }
    },
    [finish, messageOf, names, patchCache, record, start, token],
  );

  /**
   * Desfaz um lote, so se o servidor ainda mostra o "depois" de TODOS os
   * produtos dele. Pausar/voltar: um lote atomico. O resto: um produto por
   * vez; o que falhar continua no historico para tentar de novo.
   */
  const undo = useCallback(
    async (entry: HistoryEntry) => {
      const bulk = entry.bulk;
      if (!bulk || !start("undo", bulk.items.map((item) => item.productId))) return false;
      setUndoNotice(null);
      try {
        let current: Product[];
        try {
          current = await api.products(token as string);
        } catch {
          history.update(entry.id, "failed");
          setUndoNotice({ id: entry.id, key: "cardapio.undoFailed" });
          return false;
        }
        const byId = new Map(current.map((product) => [product.id, product]));
        const drifted = bulk.items.filter((item) => driftOf(item, byId.get(item.productId)));
        if (drifted.length) {
          history.update(entry.id, "refused");
          setUndoNotice({ id: entry.id, key: "cardapio.undoRefused", params: { name: names(drifted) } });
          void queryClient.invalidateQueries({ queryKey: ["products"] });
          return false;
        }
        const inverse = bulkInverse(bulk);
        const reverted = new Map<string, Change>();
        const remaining: BulkItem[] = [];
        if (inverse.mode === "atomic") {
          const byItem = new Map(bulk.items.map((item) => [item.productId, item]));
          for (const ids of chunk(inverse.ids)) {
            try {
              await bulkProducts(token as string, ids, inverse.action);
              for (const id of ids) reverted.set(id, byItem.get(id)?.before ?? {});
            } catch {
              for (const id of ids) {
                const item = byItem.get(id);
                if (item) remaining.push(item);
              }
            }
          }
        } else {
          const results = await runPool(inverse.calls, POOL_SIZE, (call) =>
            api.updateProduct(token as string, call.item.productId, call.body),
          );
          results.forEach((result, index) => {
            const call = inverse.calls[index];
            if (result.status === "fulfilled") reverted.set(call.item.productId, call.body);
            else remaining.push(call.item);
          });
        }
        await patchCache(reverted);
        if (!remaining.length) {
          history.update(entry.id, "done");
          return true;
        }
        history.update(entry.id, "failed", remaining);
        setUndoNotice({
          id: entry.id,
          key: reverted.size ? "cardapio.undoPartial" : "cardapio.undoFailed",
          params: { names: names(remaining) },
        });
        return false;
      } finally {
        finish();
      }
    },
    [finish, history, names, patchCache, queryClient, start, token],
  );

  return {
    enabled: Boolean(token && canManage),
    busy,
    undoNotice,
    runServer,
    runMany,
    undo,
  };
}

export type BulkActions = ReturnType<typeof useBulkActions>;
