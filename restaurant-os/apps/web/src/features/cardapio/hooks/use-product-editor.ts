import { useCallback, useMemo, useState } from "react";
import {
  draftKey,
  draftOf,
  duplicateValues,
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
  options: { initialCategoryId: string; defaultStationId: string },
) {
  const [source, setSource] = useState<ProductValues | null>(target.values);
  const [productId, setProductId] = useState<string | null>(target.productId);
  const [draft, setDraft] = useState<ProductDraft>(() => draftOf(target.values, options));
  const [orig, setOrig] = useState(() => draftKey(draft));
  const dirty = useMemo(() => draftKey(draft) !== orig, [draft, orig]);

  const set = useCallback(<K extends keyof ProductDraft>(field: K, value: ProductDraft[K]) => {
    setDraft((current) => ({ ...current, [field]: value }));
  }, []);
  const patch = useCallback((change: Partial<ProductDraft>) => setDraft((current) => ({ ...current, ...change })), []);
  /** Mudanca que depende do rascunho atual (ex.: varias fotos chegando em fila). */
  const update = useCallback(
    (change: (current: ProductDraft) => Partial<ProductDraft>) => setDraft((current) => ({ ...current, ...change(current) })),
    [],
  );

  const { initialCategoryId, defaultStationId } = options;
  const reset = useCallback(() => {
    const fresh = draftOf(source, { initialCategoryId, defaultStationId });
    setDraft(fresh);
    if (productId) setOrig(draftKey(fresh));
  }, [source, productId, initialCategoryId, defaultStationId]);

  const duplicate = useCallback(
    (copyName: string) => {
      if (!source) return;
      const values = duplicateValues(source, copyName);
      setSource(values);
      setProductId(null);
      setDraft(draftOf(values));
      setOrig("");
    },
    [source],
  );

  return { source, productId, draft, dirty, set, patch, update, reset, duplicate };
}

export type ProductEditor = ReturnType<typeof useProductEditor>;
