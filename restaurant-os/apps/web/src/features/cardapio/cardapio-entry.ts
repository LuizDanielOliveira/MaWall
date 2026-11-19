import { ensureLocalePart } from "../../i18n";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { ensureCardapioLocale } from "./cardapio-locale";

/*
 * A TELA NOVA DO CARDAPIO chega sob demanda, num pedaco proprio, junto com o
 * texto dela (`cardapio-locale.ts`) e com a parte "menu" do catalogo (a guarda
 * de rascunho e a fronteira de identidade do catalogo, reaproveitadas da tela
 * de antes, falam por ela). O `lazy` so resolve quando os tres chegaram:
 * nunca chave crua. O painel importa so este arquivo.
 * Comentario sem acento (catraca de i18n).
 */
export const CardapioNovo = retryableLazyComponent(() =>
  Promise.all([import("./CardapioScreen"), ensureCardapioLocale(), ensureLocalePart("menu")]).then(
    ([module]) => ({ default: module.CardapioScreen }),
  ),
);
