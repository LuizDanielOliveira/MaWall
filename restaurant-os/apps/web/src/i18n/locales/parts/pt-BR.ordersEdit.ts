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
      closeAria: "Fechar novo pedido",
      menuSearchAria: "Buscar no cardápio",
      loadingMenu: "Carregando cardápio…",
      removeProduct: "Remover {{name}}",
      addProduct: "Adicionar {{name}}",
      choose: "Escolher",
      dropLine: "Remover a linha de {{name}}",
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
    // Forma de pagamento do pedido feito no painel (07/11/2026): sai na
    // comanda, na via do entregador e no detalhe do pedido.
    payment: {
      title: "Pagamento",
      required: "obrigatório",
      optional: "opcional",
      question: "Como o cliente vai pagar?",
      method: {
        CASH_ON_DELIVERY: "Dinheiro",
        CARD_ON_DELIVERY: "Cartão",
        PIX_ON_DELIVERY: "Pix",
        VOUCHER_ON_DELIVERY: "Vale",
      },
      methodHint: {
        CASH_ON_DELIVERY: "em espécie",
        CARD_ON_DELIVERY: "na maquininha",
        PIX_ON_DELIVERY: "chave da loja",
        VOUCHER_ON_DELIVERY: "refeição",
      },
      changeFor: "Troco para",
      noChange: "Sem troco",
      otherAmount: "Outro valor",
      otherAmountAria: "Valor da nota em dinheiro",
      changeDelivery: "Levar {{change}} de troco",
      changeCounter: "Troco de {{change}}",
      exact: "Cliente paga o valor exato.",
      counterChangeOff:
        "O caixa desta loja não registra troco: o valor é conferido na hora.",
      belowTotal: "Menor que o total de {{total}}.",
      aboveMax: "Troco acima do limite de {{max}} desta loja.",
      pickOne: "Escolha como o cliente vai pagar.",
      summary: "{{method}}",
      summaryChange: "{{method}} · troco para {{tendered}}",
      summaryExact: "{{method}} · sem troco",
    },
  },
} as const;

export default ptBROrdersEdit;
