import { useCallback, useState } from "react";
import { placeFromSearch, searchWithPlace, type Place } from "../model/lugares";

/** O lugar aberto, espelhado na URL. Comentario sem acento (catraca de i18n). */
export function usePlace() {
  const [place, setPlaceState] = useState<Place>(() => placeFromSearch(window.location.search));
  const setPlace = useCallback((next: Place) => {
    setPlaceState(next);
    try {
      const { pathname, search, hash } = window.location;
      const nextSearch = searchWithPlace(search, next);
      if (nextSearch !== search) window.history.replaceState(window.history.state, "", `${pathname}${nextSearch}${hash}`);
    } catch {
      // sem historico (moldura restrita): o lugar vale so na tela
    }
  }, []);
  return [place, setPlace] as const;
}
