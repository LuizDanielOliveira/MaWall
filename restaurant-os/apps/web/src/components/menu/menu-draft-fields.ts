import { useEffect, useRef, useState, type SetStateAction } from "react";
import type { ProductType } from "../../lib/api";

export type ProductDraftFields = {
  name: string;
  description: string;
  categoryId: string;
  stationId: string;
  type: ProductType;
  sku: string;
  tags: string[];
  tagDraft: string;
  builderKind: "NONE" | "HALF_AND_HALF";
  price: string;
  /** Preco de antes; opcional porque rascunho antigo nao o tem. */
  compareAt?: string;
  cost: string;
  prepTime: string;
  imageUrl: string;
  galleryImageUrls: string[];
  galleryDraft: string;
  videoUrl: string;
  isActive: boolean;
  isAvailable: boolean;
};
export type CategoryDraftFields = {
  name: string;
  sortOrder: string;
  isActive: boolean;
  publicNote: string;
  isFeatured: boolean;
  brandIds?: string[];
  mainStoreHidden?: boolean;
};

/** Only editable values: writes happen with the gesture, never in an unmount effect. */
export function useMenuDraftFields<Fields extends object>(
  source: unknown,
  initialize: () => Fields,
  restored: Fields | undefined,
  onChange: ((fields: Fields) => void) | undefined,
) {
  const [entry, setEntry] = useState(() => {
    const initial = initialize();
    return { source, fields: restored ?? initial, baseline: JSON.stringify(initial) };
  });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const current = useRef(entry);
  current.current = entry;
  if (entry.source !== source) {
    const initial = initialize();
    const next = { source, fields: restored ?? initial, baseline: JSON.stringify(initial) };
    current.current = next;
    setEntry(next);
  }
  function setter<Key extends keyof Fields>(key: Key) {
    return (value: SetStateAction<Fields[Key]>) => {
      const previous = current.current;
      if (!mounted.current || previous.source !== source) return;
      const field = typeof value === "function"
        ? (value as (previous: Fields[Key]) => Fields[Key])(previous.fields[key])
        : value;
      const next = { ...previous, fields: { ...previous.fields, [key]: field } };
      current.current = next;
      onChange?.(next.fields);
      setEntry(next);
    };
  }
  return { fields: current.current.fields, setter, dirty: JSON.stringify(current.current.fields) !== current.current.baseline };
}
