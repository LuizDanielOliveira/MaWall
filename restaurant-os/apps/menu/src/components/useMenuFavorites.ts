import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MAX_FAVORITES, parseFavorites } from "../state/menu-discovery";

function read(key: string): string[] {
  try {
    return parseFavorites(window.localStorage.getItem(key));
  } catch {
    return [];
  }
}

export function useMenuFavorites(slug: string) {
  const key = `mawall:menu:favorites:v1:${encodeURIComponent(slug)}`;
  const [value, setValue] = useState<{ key: string; ids: string[] }>(() => ({
    key,
    ids: read(key),
  }));
  const currentRef = useRef(value);
  const [notice, setNotice] = useState("");
  const ids = value.key === key ? value.ids : [];
  useEffect(() => {
    const synchronize = () => {
      currentRef.current = { key, ids: read(key) };
      setValue(currentRef.current);
    };
    synchronize();
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) synchronize();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const toggle = useCallback(
    (id: string) => {
      if (!slug) return;
      const current = currentRef.current;
      const previous = current.key === key ? current.ids : read(key);
      if (!previous.includes(id) && previous.length >= MAX_FAVORITES) {
        setNotice(
          "Você chegou a 100 favoritos. Remova um produto para salvar outro.",
        );
        return;
      }
      const next = {
        key,
        ids: previous.includes(id)
          ? previous.filter((entry) => entry !== id)
          : [...previous, id],
      };
      currentRef.current = next;
      setValue(next);
      // Only an explicit favorite action writes storage. Failure does not block the menu.
      try {
        window.localStorage.setItem(key, JSON.stringify(next.ids));
        setNotice("");
      } catch {
        setNotice(
          "Seus favoritos ficam disponíveis nesta visita. Este navegador não permitiu salvar no aparelho.",
        );
      }
    },
    [key, slug],
  );
  return { favorites: useMemo(() => new Set(ids), [ids]), toggle, notice };
}
