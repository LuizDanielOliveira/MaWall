import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, type Product } from "../../../lib/api";
import { authenticationTransitionPending } from "../../../lib/authorization-session";
import { i18nTranslate, operatorErrorMessage } from "../../../lib/operator-error";
import { shortErrorKey, shortErrorKind, type ShortErrorKind } from "../model/erro-curto";
import type { BulkAction, Change, HistoryEntry, HistoryKind, HistoryStore } from "../model/historico";
import { halvesCheck, linkedIds } from "../model/grupos";
import { changeOfInverse, driftOf, inverseOf } from "../model/inversas";
import { PRODUCTS_KEY } from "./use-cardapio-data";

/*
 * AS ACOES DA LISTA DE PRODUTOS, otimistas: a tela muda na hora (cache da
 * consulta de produtos, a mesma do Cardapio de antes), grava, e se o servidor
 * recusar volta ao que era com o erro no PROPRIO elemento (sem toast).
 * - chave: PATCH /products/:id/availability com `{ isAvailable }`;
 * - preco: PATCH /products/:id so com `{ priceCents }`;
 * - fora do cardapio / por de volta: PATCH com `isActive` (e a
 *   disponibilidade junto ao voltar).
 * Cada mudanca que o servidor aceitou entra no historico da sessao.
 * Os campos da pagina do produto nova (Prato, 29/11: codigo, tipo, etiquetas,
 * custo, galeria e video) gravam por `setField` com o proprio `ActionField`,
 * para o erro aparecer no campo certo.
 *
 * AS FALHAS A VISTA (conceito 3.3 e 4.11; plano 2.3): `errorKeys` e
 * `hasErrors` sao so as gravacoes que o servidor recusou e ninguem resolveu,
 * o "Nao foi salvo" do selo do resumo e o "sujo" da guarda de saida. Uma
 * falha sai quando:
 * - o mesmo produto e campo grava de novo (a propria acao ou um lote aceito
 *   que grava o mesmo campo: o lote de preco resolve a falha de preco);
 * - por `clearErrors()`, que a casa chama quando a pessoa desiste do que nao
 *   foi salvo (troca de loja, "Descartar", "Sair sem salvar").
 * O Desfazer que nao pode ou nao consegue voltar NAO e gravacao perdida (o
 * servidor continua com o que foi salvo): a frase fica no proprio lugar
 * (`errorOf`, que a pagina de hoje mostra no campo, e `undoNotice`), fora de
 * `errorKeys`.
 * Comentario sem acento (catraca de i18n).
 */

export type ActionField =
  | "availability"
  | "price"
  | "active"
  | "undo"
  | "description"
  | "image"
  | "builder"
  | "name"
  | "before"
  | "prep"
  | "category"
  | "station"
  | "sku"
  | "type"
  | "tags"
  | "cost"
  | "gallery"
  | "video";

type Input = { token: string | null; canManage: boolean; history: HistoryStore };

/**
 * Uma falha no lugar dela. `undo` marca o que veio do Desfazer (recusado, sem
 * conseguir ler o produto, ou o servidor sem aceitar a volta): mostra no
 * campo, mas nao conta como gravacao perdida.
 */
type Failure = { text: string; kind: ShortErrorKind; undo?: boolean };

/*
 * O campo que cada acao de lote grava: o mesmo da acao de um produto so. Um
 * lote aceito resolve a falha desse produto nesse campo (a mudanca que tinha
 * falhado acabou gravada, ou foi trocada por uma mais nova que gravou).
 */
const FIELD_OF_BULK: Readonly<Record<BulkAction, ActionField>> = {
  pause: "availability",
  resume: "availability",
  deactivate: "active",
  restore: "active",
  price: "price",
  category: "category",
  station: "station",
  prep: "prep",
};

function pick(product: Product, change: Change): Change {
  const before: Change = {};
  for (const key of Object.keys(change) as (keyof Change)[]) (before as Record<string, unknown>)[key] = product[key];
  return before;
}

function without(current: Readonly<Record<string, Failure>>, keys: readonly string[]): Readonly<Record<string, Failure>> {
  if (!keys.some((key) => key in current)) return current;
  const next = { ...current };
  for (const key of keys) delete next[key];
  return next;
}

export function useCardapioActions({ token, canManage, history }: Input) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const busy = useRef(new Set<string>());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Readonly<Record<string, Failure>>>({});
  const [undoNotice, setUndoNotice] = useState<{ id: number; key: string; params?: Record<string, string> } | null>(
    null,
  );

  const setError = useCallback((key: string, failure: Failure | null) => {
    setErrors((current) => {
      if (!failure && !(key in current)) return current;
      const next = { ...current };
      if (failure) next[key] = failure;
      else delete next[key];
      return next;
    });
  }, []);

  /** Tira todas as falhas a vista (para a casa: troca de loja, "Descartar", "Sair sem salvar"). */
  const clearErrors = useCallback(() => {
    setErrors((current) => (Object.keys(current).length ? {} : current));
  }, []);

  /* O lote aceito resolve a falha do mesmo produto e campo. O historico e o
     registro de tudo o que o servidor aceitou (plano, decisao 7): cada
     entrada de lote nova tira as falhas que ela gravou por cima. */
  useEffect(() => {
    let seen = history.snapshot()[0]?.id ?? 0;
    return history.subscribe(() => {
      const fresh = history.snapshot().filter((entry) => entry.id > seen);
      if (!fresh.length) return;
      seen = Math.max(seen, ...fresh.map((entry) => entry.id));
      const resolved: string[] = [];
      for (const entry of fresh) {
        const bulk = entry.kind === "bulk" ? entry.bulk : undefined;
        if (!bulk) continue;
        const field = FIELD_OF_BULK[bulk.action];
        for (const item of bulk.items) resolved.push(`${item.productId}:${field}`);
      }
      if (resolved.length) setErrors((current) => without(current, resolved));
    });
  }, [history]);

  // Produtos de um lote em andamento: travados para a edicao de linha ate o lote acabar.
  const locked = useRef(new Set<string>());
  const publish = useCallback(() => setPending(new Set([...busy.current, ...locked.current])), []);

  const mark = useCallback(
    (id: string, on: boolean) => {
      if (on) busy.current.add(id);
      else busy.current.delete(id);
      publish();
    },
    [publish],
  );

  /** O lote trava (on) e solta (off) os produtos dele. */
  const lock = useCallback(
    (ids: readonly string[], on: boolean) => {
      for (const id of ids) {
        if (on) locked.current.add(id);
        else locked.current.delete(id);
      }
      publish();
    },
    [publish],
  );

  const patchCache = useCallback(
    (id: string, change: Change & { updatedAt?: string }) => {
      queryClient.setQueryData<Product[]>(PRODUCTS_KEY, (list) =>
        list?.map((product) => (product.id === id ? { ...product, ...change } : product)),
      );
    },
    [queryClient],
  );

  const messageOf = useCallback(
    (error: unknown) => ({
      text: operatorErrorMessage(error, i18nTranslate({ t }), t("cardapio.errors.generic")),
      kind: shortErrorKind(error),
    }),
    [t],
  );

  const can = useCallback(
    (id: string) =>
      Boolean(token && canManage && !busy.current.has(id) && !locked.current.has(id) && !authenticationTransitionPending()),
    [token, canManage],
  );

  /** Aplica na tela, grava, e desfaz na tela se o servidor recusar. */
  const apply = useCallback(
    async (product: Product, field: ActionField, change: Change, call: () => Promise<Product>) => {
      const before = pick(product, change);
      mark(product.id, true);
      setError(`${product.id}:${field}`, null);
      await queryClient.cancelQueries({ queryKey: PRODUCTS_KEY });
      patchCache(product.id, change);
      try {
        const saved = await call();
        if (saved && typeof saved === "object" && saved.updatedAt) patchCache(product.id, { updatedAt: saved.updatedAt });
        void queryClient.invalidateQueries({ queryKey: ["products"] });
        return before;
      } catch (error) {
        patchCache(product.id, before);
        // A volta do Desfazer que o servidor nao aceitou: o que foi salvo continua salvo.
        setError(`${product.id}:${field}`, field === "undo" ? { ...messageOf(error), undo: true } : messageOf(error));
        return null;
      } finally {
        mark(product.id, false);
      }
    },
    [mark, messageOf, patchCache, queryClient, setError],
  );

  const record = useCallback(
    (product: Product, kind: HistoryKind, before: Change, after: Change) => {
      setUndoNotice(null);
      history.push({ kind, productId: product.id, productName: product.name, before, after });
    },
    [history],
  );

  const setAvailability = useCallback(
    async (product: Product, isAvailable: boolean) => {
      if (!can(product.id)) return false;
      const after = { isAvailable };
      const before = await apply(product, "availability", after, () =>
        api.updateProductAvailability(token as string, product.id, isAvailable),
      );
      if (before) record(product, "availability", before, after);
      return Boolean(before);
    },
    [apply, can, record, token],
  );

  const setPrice = useCallback(
    async (product: Product, priceCents: number) => {
      if (!can(product.id)) return false;
      const after = { priceCents };
      const before = await apply(product, "price", after, () =>
        api.updateProduct(token as string, product.id, { priceCents }),
      );
      if (before) record(product, "price", before, after);
      return Boolean(before);
    },
    [apply, can, record, token],
  );

  const setActive = useCallback(
    async (product: Product, isActive: boolean) => {
      if (!can(product.id)) return false;
      const after = { isActive, isAvailable: isActive };
      const body = isActive ? { isActive: true, isAvailable: true } : { isActive: false };
      const before = await apply(product, "active", after, () => api.updateProduct(token as string, product.id, body));
      if (before) record(product, "active", before, after);
      return Boolean(before);
    },
    [apply, can, record, token],
  );

  /**
   * POR DE VOLTA (a casa, "Fora do cardapio"): volta ao cardapio PAUSADO,
   * para o dono conferir antes de vender ("Voltou ao cardapio, pausado. Ligue
   * a venda quando estiver pronto."). Quem ja esta no cardapio fica como esta:
   * nunca pausa quem vende. `setActive(true)` continua voltando VENDENDO,
   * porque a pagina unica do #596 depende dele. O Desfazer e o de "fora do
   * cardapio" (`inverseOf` com o antes inativo).
   */
  const restaurar = useCallback(
    async (product: Product) => {
      if (product.isActive || !can(product.id)) return false;
      const after = { isActive: true, isAvailable: false };
      const before = await apply(product, "active", after, () =>
        api.updateProduct(token as string, product.id, { isActive: true, isAvailable: false }),
      );
      if (before) record(product, "active", before, after);
      return Boolean(before);
    },
    [apply, can, record, token],
  );

  /** Descricao (Hoje): PATCH so com `{ description }`. */
  const setDescription = useCallback(
    async (product: Product, description: string) => {
      if (!can(product.id)) return false;
      const after = { description };
      const before = await apply(product, "description", after, () =>
        api.updateProduct(token as string, product.id, { description }),
      );
      if (before) record(product, "description", before, after);
      return Boolean(before);
    },
    [apply, can, record, token],
  );

  /** Foto de capa (Hoje): depois do envio, PATCH so com `{ imageUrl }`. */
  const setImage = useCallback(
    async (product: Product, imageUrl: string) => {
      if (!can(product.id)) return false;
      const after = { imageUrl };
      const before = await apply(product, "image", after, () =>
        api.updateProduct(token as string, product.id, { imageUrl }),
      );
      if (before) record(product, "image", before, after);
      return Boolean(before);
    },
    [apply, can, record, token],
  );

  /** Meio a meio (Pizza): PATCH so com `{ builderKind }`; a guarda mora em quem chama. */
  const setBuilderKind = useCallback(
    async (product: Product, builderKind: "NONE" | "HALF_AND_HALF") => {
      if (!can(product.id)) return false;
      const after = { builderKind };
      const before = await apply(product, "builder", after, () =>
        api.updateProduct(token as string, product.id, { builderKind }),
      );
      if (before) record(product, "builder", { builderKind: before.builderKind ?? "NONE" }, after);
      return Boolean(before);
    },
    [apply, can, record, token],
  );

  /**
   * Um campo solto do produto (pagina unica): PATCH so com o que mudou, e a
   * frase do historico vem de quem chama.
   */
  const setField = useCallback(
    async (
      product: Product,
      field: ActionField,
      change: Change,
      label: { key: string; params: Record<string, string | number> },
    ) => {
      if (!can(product.id)) return false;
      const before = await apply(product, field, change, () => api.updateProduct(token as string, product.id, change));
      if (before) {
        setUndoNotice(null);
        history.push({ kind: "field", productId: product.id, productName: product.name, before, after: change, label });
      }
      return Boolean(before);
    },
    [apply, can, history, token],
  );

  /** Desfaz UMA mudanca, so se o servidor ainda mostra o "depois" dela. */
  const undo = useCallback(
    async (entry: HistoryEntry) => {
      if (!can(entry.productId)) return false;
      setUndoNotice(null);
      mark(entry.productId, true);
      let current: Product;
      try {
        current = await api.product(token as string, entry.productId);
      } catch (error) {
        mark(entry.productId, false);
        history.update(entry.id, "failed");
        setUndoNotice({ id: entry.id, key: "cardapio.undoFailed" });
        setError(`${entry.productId}:undo`, { ...messageOf(error), undo: true });
        return false;
      }
      mark(entry.productId, false);
      if (driftOf(entry, current)) {
        history.update(entry.id, "refused");
        setUndoNotice({ id: entry.id, key: "cardapio.undoRefused", params: { name: entry.productName } });
        void queryClient.invalidateQueries({ queryKey: ["products"] });
        return false;
      }
      const inverse = inverseOf(entry);
      // Religar o meio a meio passa pela mesma guarda do toque da chave: sem o
      // grupo de metades pronto agora, recusa (o servidor nao valida e o pedido
      // da pizza ficaria impossivel).
      if (inverse.route === "patch" && inverse.body.builderKind === "HALF_AND_HALF") {
        // Sem conseguir ler os grupos agora, tambem nao religa.
        const ready = await Promise.all([
          api.productModifierGroups(token as string, entry.productId),
          api.modifierGroups(token as string),
        ]).then(
          ([links, groups]) => {
            const byId = new Map(groups.map((group) => [group.id, group]));
            const linked = linkedIds(links).flatMap((id) => byId.get(id) ?? []);
            return halvesCheck(linked, "HALF_AND_HALF", current.builderKind ?? "NONE", linked.length).canSave;
          },
          () => false,
        );
        if (!ready) {
          history.update(entry.id, "refused");
          setUndoNotice({ id: entry.id, key: "cardapio.undoHalves", params: { name: entry.productName } });
          // A frase fica no campo do meio a meio (a pagina de hoje a mostra ali), fora do selo.
          setError(`${entry.productId}:builder`, {
            text: t("cardapio.undoHalves", { name: entry.productName }),
            kind: "other",
            undo: true,
          });
          return false;
        }
      }
      const base = { ...current, ...entry.after } as Product;
      const done = await apply(base, "undo", changeOfInverse(inverse), () =>
        inverse.route === "availability"
          ? api.updateProductAvailability(token as string, entry.productId, inverse.isAvailable)
          : api.updateProduct(token as string, entry.productId, inverse.body),
      );
      history.update(entry.id, done ? "done" : "failed");
      if (!done) setUndoNotice({ id: entry.id, key: "cardapio.undoFailed" });
      return Boolean(done);
    },
    [apply, can, history, mark, messageOf, queryClient, setError, t, token],
  );
  /* As chaves "produto:campo" das gravacoes recusadas a vista, numa lista
     estavel: o selo do resumo e a pergunta de saida dizem QUAL mudanca nao
     foi salva. O que veio do Desfazer fica de fora (nada se perdeu). */
  const errorKeys = useMemo<readonly string[]>(
    () => Object.keys(errors).filter((key) => !errors[key].undo),
    [errors],
  );

  return {
    enabled: Boolean(token && canManage),
    isPending: (id: string) => pending.has(id),
    /** Alguma gravacao de produto em andamento (o aviso "Salvando" do topo). */
    saving: pending.size > 0,
    /** Alguma gravacao recusada ainda a vista (o selo do resumo diz "Nao foi salvo"). */
    hasErrors: errorKeys.length > 0,
    /** As chaves "produtoId:campo" das gravacoes recusadas a vista (sem as do Desfazer). */
    errorKeys,
    /** A frase no proprio campo: a gravacao recusada ou o Desfazer que nao voltou. */
    errorOf: (id: string, field: ActionField) => errors[`${id}:${field}`]?.text ?? null,
    /** A frase curta (linha de fila de molde fixo), nunca o texto longo do servidor. */
    shortErrorOf: (id: string, field: ActionField) => {
      const failure = errors[`${id}:${field}`];
      return failure ? t(shortErrorKey(failure.kind)) : null;
    },
    clearError: (id: string, field: ActionField) => setError(`${id}:${field}`, null),
    clearErrors,
    undoNotice,
    lock,
    setAvailability,
    setPrice,
    setActive,
    restaurar,
    setDescription,
    setImage,
    setBuilderKind,
    setField,
    undo,
  };
}

export type CardapioActions = ReturnType<typeof useCardapioActions>;
