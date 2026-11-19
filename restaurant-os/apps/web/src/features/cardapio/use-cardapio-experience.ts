import { useSyncExternalStore } from "react";
import {
  readCardapioExperience,
  subscribeCardapioExperience,
  type CardapioExperience,
} from "./cardapio-preference";

const serverExperience = (): CardapioExperience => "antigo";

/** Qual Cardapio este aparelho abre. Comentario sem acento (catraca de i18n). */
export function useCardapioExperience(): CardapioExperience {
  return useSyncExternalStore(subscribeCardapioExperience, readCardapioExperience, serverExperience);
}
