import { useCallback, useMemo, useRef, useState } from "react";
import type { Product } from "../../../lib/api";
import { linkedIds } from "../model/grupos";
import {
  draftKey,
  draftOf,
  duplicateValues,
  type MoneyInvalid,
  type ProductDraft,
  type ProductValues,
} from "../model/product-payload";

/*
 * O RASCUNHO DA PAGINA DO PRODUTO: os valores com que ela abriu (`source`), a
 * identidade no servidor (`productId`, so ela decide entre criar e
 * atualizar), o rascunho e se ele mudou. Duplicar troca a identidade por
 * nenhuma e ja nasce "nao salvo" (como no prototipo).
 * Comentario sem acento (catraca de i18n).
 */

export type EditorTarget = { productId: string | null; values: ProductValues | null };

export function useProductEditor(
  target: EditorTarget,
  options: { initialCategoryId: string; defaultStationId: string; defaultPrepTime?: string },
) {
  const [source, setSource] = useState<ProductValues | null>(target.values);
  const [productId, setProductId] = useState<string | null>(target.productId);
  const [draft, setDraft] = useState<ProductDraft>(() => draftOf(target.values, options));
  const [orig, setOrig] = useState(() => draftKey(draft));
  const fieldsDirty = useMemo(() => draftKey(draft) !== orig, [draft, orig]);
  // Os grupos ligados, em ordem: comecam pela lista do produto e trocam pela
  // lista ordenada do servidor quando ela chega (se ninguem mexeu ainda).
  const [groups, setGroupsState] = useState<string[]>(() => linkedIds(target.values?.modifierGroups ?? []));
  const [origGroups, setOrigGroups] = useState(() => groups.join("|"));
  const touched = useRef(false);
  const groupsDirty = groups.join("|") !== origGroups;
  // Campo de dinheiro com texto que nao se le: o Salvar trava e diz qual (o ref
  // e lido no clique, que chega logo depois do blur que acusou).
  const [moneyInvalid, setMoneyInvalidState] = useState<MoneyInvalid>({});
  const moneyInvalidRef = useRef<MoneyInvalid>({});
  const setMoneyInvalid = useCallback((field: keyof MoneyInvalid, bad: boolean) => {
    if (Boolean(moneyInvalidRef.current[field]) === bad) return;
    moneyInvalidRef.current = { ...moneyInvalidRef.current, [field]: bad };
    setMoneyInvalidState(moneyInvalidRef.current);
  }, []);
  const dirty = fieldsDirty || groupsDirty;
  const initGroups = useCallback((ids: string[]) => {
    if (touched.current) return;
    setGroupsState(ids);
    setOrigGroups(ids.join("|"));
  }, []);
  const setGroups = useCallback((ids: string[]) => {
    touched.current = true;
    setGroupsState(ids);
  }, []);

  const set = useCallback(<K extends keyof ProductDraft>(field: K, value: ProductDraft[K]) => {
    setDraft((current) => ({ ...current, [field]: value }));
  }, []);
  const patch = useCallback((change: Partial<ProductDraft>) => setDraft((current) => ({ ...current, ...change })), []);
  /** Mudanca que depende do rascunho atual (ex.: varias fotos chegando em fila). */
  const update = useCallback(
    (change: (current: ProductDraft) => Partial<ProductDraft>) => setDraft((current) => ({ ...current, ...change(current) })),
    [],
  );

  const { initialCategoryId, defaultStationId, defaultPrepTime } = options;
  const reset = useCallback(() => {
    const fresh = draftOf(source, { initialCategoryId, defaultStationId, defaultPrepTime });
    setDraft(fresh);
    if (productId) {
      setOrig(draftKey(fresh));
      setGroupsState(origGroups ? origGroups.split("|") : []);
    }
  }, [source, productId, initialCategoryId, defaultStationId, defaultPrepTime, origGroups]);

  /** Depois de gravar uma parte: o que o servidor ja tem deixa de contar como mudanca. */
  const markSaved = useCallback(
    (saved: { fields: boolean; groups: boolean; product: Product | null }) => {
      if (saved.product) {
        setProductId(saved.product.id);
        setSource(saved.product);
      }
      if (saved.fields) setOrig(draftKey(draft));
      if (saved.groups) setOrigGroups(groups.join("|"));
    },
    [draft, groups],
  );

  const duplicate = useCallback(
    (copyName: string) => {
      if (!source) return;
      const values = duplicateValues(source, copyName);
      setSource(values);
      setProductId(null);
      setDraft(draftOf(values));
      setOrig("");
      setOrigGroups("");
    },
    [source],
  );

  return {
    source,
    productId,
    draft,
    dirty,
    fieldsDirty,
    groups,
    groupsDirty,
    moneyInvalid,
    moneyInvalidRef,
    setMoneyInvalid,
    set,
    patch,
    update,
    reset,
    duplicate,
    initGroups,
    setGroups,
    markSaved,
  };
}

export type ProductEditor = ReturnType<typeof useProductEditor>;
