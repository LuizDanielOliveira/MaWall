import { ensureLocalePart } from "../../i18n";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { ensureCardapioLocale } from "./cardapio-locale";

/*
 * A TELA NOVA DO CARDAPIO chega sob demanda, num pedaco proprio, junto com o
 * texto dela (`cardapio-locale.ts`) e com a parte "menu" do catalogo (a guarda
 * de rascunho e a fronteira de identidade do catalogo, reaproveitadas da tela
 * de antes, falam por ela). O `lazy` so resolve quando os tres chegaram:
 * nunca chave crua. O painel importa so este arquivo. A tela vem por
 * `cardapio-carga.ts`, tambem sob demanda: a lista de pre-carga da casa mora
 * no pedaco dele, fora do pedaco do painel que toda rota baixa.
 * Comentario sem acento (catraca de i18n).
 */
export const CardapioNovo = retryableLazyComponent(() =>
  Promise.all([
    import("./cardapio-carga").then((carga) => carga.carregarTelaDoCardapio()),
    ensureCardapioLocale(),
    ensureLocalePart("menu"),
  ]).then(([module]) => ({ default: module.CardapioScreen })),
);
