/*
 * Parte "ordersEdit" do catalogo pt-BR: o modal de EDITAR o pedido ja feito e
 * a sugestao de cliente salvo dos modais de pedido (06/11/2026). Fora do nucleo
 * e fora de `LOCALE_PARTS`, como a nota fiscal: o texto chega com o proprio
 * chunk sob demanda (`components/orders/order-edit-locale.ts`). No nucleo fica
 * so o rotulo do botao "Editar pedido".
 */
const ptBROrdersEdit = {
  orders: {
    edit: {
      kicker: "Pedido já feito",
      title: "Editar {{code}}",
      reviewTitle: "Revisar {{code}}",
      dialogDescription:
        "Mude os itens do pedido. Antes de confirmar você vê o papel que sai em cada praça.",
      cartTitle: "Itens do pedido",
      emptyCart: "Sem itens. Para desistir do pedido, use Cancelar pedido.",
      emptyHint: "Pedido sem itens: use Cancelar pedido no detalhe.",
      menuSearchPlaceholder: "Buscar no cardápio para acrescentar",
      add: "Pôr",
      review: "Revisar alteração",
      backToCart: "Voltar aos itens",
      totalBefore: "Total do pedido",
      papersAria: "Papéis que saem na cozinha e no bar",
      papersTitle: "O que sai na impressora",
      noPapers: "Nenhum papel de cozinha muda",
      counterTitle: "Balcão (sem praça)",
      reason: "Motivo (opcional)",
      reasonPlaceholder: "Ex.: cliente trocou o sabor",
      confirm: "Confirmar alteração",
      confirming: "Alterando…",
      previewError: "Não foi possível revisar a alteração.",
      confirmError: "Não foi possível alterar o pedido.",
      paper: {
        ADDITION: "Acréscimo",
        REPLACEMENT: "Pedido alterado",
        REMOVAL: "Retirar",
        CANCELLATION: "Cancelado",
      },
      paperHint: {
        ADDITION: "Sai só o que entrou. O resto segue na comanda anterior.",
        REPLACEMENT:
          "Nada estava pronto: sai uma comanda nova que substitui a anterior.",
        REMOVAL:
          "Já tem prato pronto: sai um aviso para NÃO fazer estes itens.",
        CANCELLATION:
          "A praça fica sem itens: sai o aviso de comanda cancelada.",
      },
    },
    customerSuggest: {
      aria: "Clientes salvos",
    },
  },
} as const;

export default ptBROrdersEdit;
