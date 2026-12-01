// Ramo do TRILHO do Cardapio "Prato" (plano 2.7; conceito 3.3): "Mudancas
// desta visita" (o botao, o painel preso a ele, cada linha e o pe) e a tecla
// do botao "Buscar no cardapio". O resto do resumo mora no ramo da casca.
// Espalhado em `cardapio.casa.trilho` por `../en-US.cardapio.ts`. Dono: P1.
// As mesmas chaves moram em `trilho.pt-BR.ts`.
export default {
  mudancas_one: "Changes this visit ({{count}})",
  mudancas_other: "Changes this visit ({{count}})",
  painel: "Changes this visit",
  linha: "{{frase}} · {{hora}}",
  valeEnquanto: "Valid while this screen stays open.",
  mostrandoUltimas_one: "Showing the last one.",
  mostrandoUltimas_other: "Showing the last {{count}}.",
  atalhoDaBusca: "/",
} as const;
