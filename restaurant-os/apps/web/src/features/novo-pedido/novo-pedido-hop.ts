import { ensureNovoPedidoLocale } from "./novo-pedido-locale";

/*
 * O SALTO DO MODAL. A porta (no fecho de Pedidos e da Tela de Tudo) importa
 * so este modulo, sob demanda; e AQUI que mora o `import()` do modal, com a
 * lista das dependencias que o empacotador escreve junto dele. Assim essa
 * lista (dezenas de nomes de arquivo) nao pesa na abertura das rotas: chega
 * no aquecimento do modal, nao com a tela.
 * Comentario sem acento (catraca de i18n).
 */
export function loadModalModule() {
  return Promise.all([import("./novo-pedido-lazy"), ensureNovoPedidoLocale()]).then(
    ([module]) => module,
  );
}
