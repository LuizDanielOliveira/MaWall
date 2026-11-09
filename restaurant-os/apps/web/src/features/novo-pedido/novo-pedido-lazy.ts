/*
 * O QUE CHEGA SOB DEMANDA: o modal, a lista dos rascunhos em espera (para o
 * "Retomar" dos hosts) e o "Desfazer" do descarte. A porta nunca importa
 * isto direto; quem importa e `novo-pedido-hop.ts`.
 * Comentario sem acento (catraca de i18n).
 */
export { default, HeldPopover } from "./NovoPedidoModal";
export { undoDiscard } from "./model/draft-store";
