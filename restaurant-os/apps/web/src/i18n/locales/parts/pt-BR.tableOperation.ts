/*
 * Parte "tableOperation" do catalogo pt-BR: o texto da operacao da mesa.
 *
 * `tableOp` e `pad` so sao lidos por `components/table-action/` (o modal da
 * mesa, a comanda e a "Nova rodada"), e o modal so existe atras de UMA
 * fronteira lazy: `loadTableOperation` em `pages/OperationalDashboard.tsx`,
 * que traz esta parte junto (`withLocalePart("tableOperation")`). O React so
 * monta o modal quando os dois chegaram, entao nenhuma tela ve chave crua — e
 * o aquecimento do modal (a primeira mesa do turno) aquece o texto pelo mesmo
 * carregador.
 *
 * POR QUE SAIU DO NUCLEO em 09/10/2026. O nucleo e baixado por TODA rota do
 * painel, e estes dois ramos eram ~3,1 KiB comprimidos que nenhuma tela usa
 * antes de alguem tocar numa mesa. `/app/delivery` estava a 91 B do teto de
 * 400 KiB de script por rota (check-web-bundle-budget.mjs), e o gate de
 * navegador do beta.8 mediu Entregas acima dele (411.788 > 409.600).
 *
 * `tableOps` (o painel de pagamento da mesa) FICA no nucleo: o contrato da
 * cortesia (`waiter-authority-honesty-contract`) prende as frases dele la.
 *
 * `cardMachine` (17/10/2026): a faixa da Point Mini so existe dentro do painel
 * de pagamento do modal da mesa (`components/billing/CardMachineLinkPicker`,
 * montado so por `table-action/PaymentPanel`), atras da mesma fronteira lazy.
 */
import { terminalManual } from "./pt-BR.terminal-manual.ts";
const ptBRTableOperation = {
  terminalManual,
  /* O cartao da Point Mini NFC 2 (15/10/2026): a maquininha nao integrada. */
  cardMachine: {
    title: "Pagamento na maquininha",
    hint: "Cobrou na Point? Toque no pagamento para registrar com bandeira e autorização.",
    searching: "Procurando na conta do Mercado Pago…",
    none: "Nenhum cartão de {{amount}} nos últimos 30 min.",
    retry: "Procurar de novo",
    use: "Usar este",
    linking: "Registrando…",
    candidate: "{{brand}} {{type}} •••• {{last4}}",
    candidateNoLast4: "{{brand}} {{type}}",
    installments: "{{count}}x",
    type: { credit: "crédito", debit: "débito", prepaid: "pré-pago" },
    receipt: "{{brand}} •••• {{last4}} · aut. {{auth}}",
    receiptNoAuth: "{{brand}} •••• {{last4}}",
    failed: "Não deu para registrar. Tente de novo ou registre sem vínculo.",
  },
  tableOp: {
    leaveWithDraft_one:
      "Você tem {{count}} item que ainda não foi enviado para a produção. Ele fica guardado nesta mesa, mas a cozinha ainda não o recebeu. Sair mesmo assim?",
    leaveWithDraft_other:
      "Você tem {{count}} itens que ainda não foram enviados para a produção. Eles ficam guardados nesta mesa, mas a cozinha ainda não os recebeu. Sair mesmo assim?",
    status: {
      available: "Livre",
      occupied: "Ocupada",
      waitingService: "Chamando",
      orderInProgress: "Em preparo",
      waitingPayment: "Pagamento",
      dirty: "Suja",
      blocked: "Bloqueada",
    },
    payment: {
      methods: {
        cash: "Dinheiro",
        creditMachine: "Crédito na maquininha",
        debitMachine: "Débito na maquininha",
        pixExternal: "Pix externo",
        voucher: "Voucher",
        courtesy: "Cortesia",
      },
      method: "Forma de pagamento",
      amountReceived: "Valor recebido",
      invalidAmount: "Informe um valor de pagamento válido.",
      overRemaining: "Pagamento maior que o restante ({{amount}}).",
      overRemainingDetail:
        "Pagamento maior que o valor restante. Restante: {{amount}}.",
    },
    header: {
      kicker: "Operação da mesa",
      tableFallback: "Mesa {{code}}",
      mainArea: "Salão principal",
      bill: "Conta",
      people: "Pessoas",
      elapsed: "{{elapsed}} de atendimento",
      rounds: "Pedidos",
      roundCount_one: "{{count}} pedido",
      roundCount_other: "{{count}} pedidos",
      itemCount_one: "{{count}} item",
      itemCount_other: "{{count}} itens",
      production: "Produção",
      productionIdle: "—",
      productionPreparing: "{{count}} em preparo",
      productionReady_one: "{{count}} pronto",
      productionReady_other: "{{count}} prontos",
    },
    rounds: {
      kicker: "Enviados",
      title: "Pedido {{number}}",
      statusReady: "Pronto",
      statusDelivered: "Entregue",
      statusCancelled: "Cancelado",
      statusPreparing: "Em preparo",
      statusQueued: "Na fila",
      stationBar: "Bar",
      stationKitchen: "Cozinha",
    },
    offline: {
      title: "Operação offline",
      realtimeDown: "Tempo real indisponível · atualizando a cada 3s",
      lastSync: "Última sincronização: {{time}}",
      financialHint: "Pagamentos e fechamento exigem conexão.",
    },
    docs: {
      title: "Documentos",
      closed: "Conta encerrada",
      stillOpen: "Atendimento ainda aberto",
    },
    actions: {
      /*
        A operação de mesa virou TELA da rota: não existe mais modal para
        fechar, então "Fechar" saiu daqui — a chave `close` estava sem nenhum
        chamador. Quem sai da tela VOLTA para o mapa, e é isso que o botão diz.
        `backToMapShort` é o rótulo visível ao lado da seta; `backToMap` é o
        nome completo que o leitor de tela anuncia.
      */
      backToMap: "Voltar ao mapa do salão",
      backToMapShort: "Mapa",
      retry: "Tentar novamente",
      back: "Voltar",
      cancel: "Cancelar",
      blockTable: "Bloquear mesa",
      unblockTable: "Desbloquear mesa",
      markClean: "Marcar como limpa",
      releaseTable: "Liberar mesa",
      requestBill: "Fechar conta",
      closeBill: "Fechar conta",
      registerPayment: "Registrar pagamento",
      closeSession: "Encerrar atendimento",
      closeSessionAndRelease: "Encerrar e liberar mesa",
      resumeBill: "Voltar aos pedidos",
      newOrder: "Novo pedido",
      cancelEmptySession: "Cancelar mesa sem consumo",
      goToPayment: "Ir para pagamento",
      closeAttendance: "Encerrar atendimento e enviar para limpeza",
      resumeConsumption: "Voltar aos pedidos",
      reviewBill: "Revisar conta",
    },
    loading: {
      title: "Sincronizando atendimento",
      detail: "Buscando pedidos, produção e conta desta mesa.",
    },
    error: {
      title: "Não foi possível carregar o atendimento",
      detail: "Verifique a conexão e tente novamente.",
    },
    open: {
      kicker: "Próxima ação",
      title: "Abrir mesa",
      body: "Quantas pessoas estão na mesa? Você já pode lançar o primeiro pedido em seguida.",
      people: "Pessoas",
      fewerPeople: "Menos pessoas",
      morePeople: "Mais pessoas",
      openAndOrder: "Abrir e adicionar pedido",
    },
    reserve: {
      open: "Reservar mesa",
      closeForm: "Fechar reserva",
      kicker: "Reserva nesta mesa",
      scheduleTitle: "Agendar chegada",
      customer: "Cliente",
      namePlaceholder: "Nome de quem reservou",
      phone: "Telefone",
      people: "Pessoas",
      date: "Data",
      time: "Hora",
      create: "Criar reserva",
      nameRequired: "Informe o nome de quem reservou.",
      created: "Reserva criada para {{time}}.",
    },
    state: {
      dirtyTitle: "Mesa aguardando limpeza",
      dirtyBody: "Marque a mesa como limpa para liberá-la ao próximo cliente.",
      blockedTitle: "Mesa bloqueada",
      blockedBody: "Desbloqueie a mesa para voltar a recebê-la na operação.",
    },
    tabs: {
      // A CHAVE continua `comanda` porque ela espelha o id da aba
      // (`activeTab === "comanda"`, `table-operation-tab-comanda`), que o
      // contrato de design prende. Quem muda é o VALOR, que é o que o salão lê.
      comanda: "Pedidos",
      conta: "Conta",
    },
    comanda: {
      readyStrip_one: "{{count}} item pronto na praça",
      readyStrip_other: "{{count}} itens prontos na praça",
      deliverNow: "Entregar agora",
      searchPlaceholder: "Buscar no cardápio…",
      allCategories: "Tudo",
      lockedPaymentStage:
        "Conta em fechamento. Use Voltar aos pedidos na aba Conta para lançar novos itens.",
      lockedGeneric: "Não é possível lançar itens agora.",
      addProductAria: "Adicionar {{name}} por {{price}}",
      customizeAria: "Personalizar {{name}}",
      noCategory: "Sem categoria",
      productFallback: "Produto",
      noResults: "Nenhum item encontrado.",
      serviceDirect: "Direto na conta",
      soldOut: "Esgotado",
    },
    customizer: {
      backToMenu: "Voltar ao cardápio",
      loading: "Carregando…",
      loadingOptions: "Carregando opções…",
      loadError: "Não foi possível carregar este produto.",
      notes: "Observação",
      notesPlaceholder: "Ex.: cortar ao meio",
      requiredHint: "Selecione as opções obrigatórias para adicionar.",
      decreaseQty: "Diminuir quantidade",
      increaseQty: "Aumentar quantidade",
      addWithPrice: "Adicionar · {{price}}",
    },
    cart: {
      title: "Novo pedido",
      empty: "Nenhum item",
      items_one: "{{count}} item",
      items_other: "{{count}} itens",
      clear: "Limpar",
      emptyTitle: "Pedido atual vazio",
      emptyBody: "Toque nos itens do cardápio à esquerda para montar o pedido.",
      perUnit: "{{price}} / un",
      notes: "Obs: {{notes}}",
      total: "Total do pedido",
      send: "Enviar para a cozinha",
      sendCount_one: "Enviar {{count}} item",
      sendCount_other: "Enviar {{count}} itens",
      routeKitchen: "{{count}} para a cozinha",
      routeBar: "{{count}} para o bar",
      routeDirect: "{{count}} direto na conta",
      emptyNextRound:
        "Nenhum item em montagem. Toque no cardápio para começar o próximo pedido.",
    },
    conta: {
      sentItems: "Itens enviados",
      sentEmpty: "Nenhum item enviado ainda. Lance um pedido na aba Pedidos.",
      preBill: "Pré-conta",
      finalBill: "Conta final",
      receipt: "Recibo · {{method}}",
      receiptLabel: "Recibo",
      summary: "Resumo",
      subtotal: "Subtotal",
      serviceFee: "Serviço",
      discount: "Desconto",
      total: "Total",
      paid: "Pago",
      remaining: "Restante",
      customer: "Cliente",
      productionHint: "Aguarde a produção terminar para fechar a conta.",
    },
    confirm: {
      blockTable: "Bloquear esta mesa e retirá-la da operação?",
      clearDraft: "Limpar todos os itens deste pedido?",
      cancelDraft: "Cancelar este pedido em rascunho?",
      cancelEmptySession:
        "A mesa volta a ficar livre e o atendimento é encerrado sem nada lançado.",

      blockTitle: "Bloquear a mesa?",
      blockNoNewOrders: "Ela deixa de aceitar pedido novo",
      blockUntilUnblocked: "Volta à operação só quando for desbloqueada",
      blockAction: "Bloquear mesa",
      keepAvailable: "Manter disponível",

      clearTitle: "Limpar o pedido atual?",
      clearItems_one: "{{count}} item sai da comanda",
      clearItems_other: "{{count}} itens saem da comanda",
      clearValue: "{{value}} deixam de ser cobrados",
      clearIrreversible:
        "Os itens não voltam. Nada foi enviado para a produção ainda.",
      clearAction: "Limpar pedido",
      keepOrder: "Manter o pedido",

      cancelSessionTitle: "Cancelar a mesa sem consumo?",
      cancelReleasesTable: "A mesa {{table}} volta a ficar livre",
      cancelNoItemsSent: "Nenhum item foi enviado para a produção",
      cancelIrreversible: "O atendimento é encerrado e não pode ser reaberto.",
      cancelAction: "Cancelar e liberar mesa",
      keepSession: "Manter atendimento",

      leaveTitle: "Sair com pedido não enviado?",
      leaveStaysSaved: "Os itens ficam guardados nesta mesa",
      leaveKitchenBlind: "A cozinha ainda não os recebeu",
      leaveAction: "Sair mesmo assim",
      leaveStay: "Continuar na mesa",
    },
    toasts: {
      sessionExpired: "Sessão expirada. Faça login novamente.",
      operationalError: "Erro operacional",
      tableOpened: "Mesa aberta · pronto para o pedido",
      tableBlocked: "Mesa bloqueada.",
      tableCleaned: "Mesa limpa e disponível.",
      tableUnblocked: "Mesa desbloqueada.",
      itemAdded: "Item adicionado ao pedido atual",
      draftCleared: "Pedido atual limpo. Atendimento mantido aberto.",
      orderSent: "Pedido enviado para a cozinha",
      itemsDelivered_one: "Item entregue à mesa.",
      itemsDelivered_other: "{{count}} itens entregues à mesa.",
      sessionCancelled: "Atendimento cancelado.",
      billRequested: "Fechamento aberto. Registre o pagamento para concluir.",
      paymentRegistered: "Pagamento registrado",
      paymentToWallet:
        "Registrado na carteira. Leve para o caixa quando abrir.",
      billResumed: "Conta retomada para novo consumo.",
      billClosed: "Conta fechada. Encerre o atendimento.",
      tableReleased: "Mesa liberada · marcada para limpeza",
      customerLinked: "Cliente vinculado à mesa.",
      customerRemoved: "Cliente removido da mesa.",
      roundSent: "Pedido {{number}} enviado · {{routing}}",
      sendBlockedByFailedItems_one:
        "1 item não subiu. Repita ou descarte antes de enviar a rodada.",
      sendBlockedByFailedItems_other:
        "{{count}} itens não subiram. Repita ou descarte antes de enviar a rodada.",
      sendWithoutDraft:
        "Ainda não há pedido aberto para enviar. Lance um item e tente de novo.",
      sendDraftUnknown:
        "Não deu para confirmar o pedido atual. Verifique a conexão e tente de novo.",
      attendanceClosed: "Atendimento encerrado · mesa enviada para limpeza",
    },
    reasons: {
      sessionOpened: "Atendimento aberto pelo mapa para {{count}} pessoa(s)",
      draftCancelled: "Pedido em rascunho cancelado pelo mapa operacional",
      orderSent: "Pedido enviado pelo mapa operacional",
      billRequested: "Conta solicitada pelo mapa operacional",
      paymentRegistered: "Pagamento externo registrado pelo mapa operacional",
      sessionClosed: "Atendimento encerrado pelo mapa operacional",
      emptySessionCancelled: "Atendimento sem consumo cancelado pelo mapa",
      aiResolved: "Resolvido pela operação no mapa do salão ({{table}})",
    },
    composer: {
      itemAdded: "Item adicionado",
      menu: "Cardápio",
      customizeTitle: "Personalize o item",
      chooseTitle: "Escolha um produto",
      customizeItem: "Personalizar item",
      searchPlaceholder: "Buscar item",
      allCategories: "Todos",
      noProducts: "Nenhum produto encontrado.",
      requiredChoice: "Escolha obrigatória",
      loadErrorHint: "Tente novamente ou volte para escolher outro item.",
      quantity: "Quantidade",
      base: "Base",
      addons: "Adicionais",
      unit: "Unitário",
      subtotal: "Subtotal",
      addToOrder: "Adicionar ao pedido",
      add: "Adicionar",
      closeSummaryAria: "Fechar resumo do pedido",
      currentOrder: "Pedido atual",
      closeCartAria: "Fechar carrinho",
      emptyCart: "Selecione os produtos para montar o pedido.",
      send: "Enviar preparo",
      sendShort: "Enviar",
    },
    customerPicker: {
      linked: "Cliente vinculado",
      removeAria: "Remover cliente",
      removeTitle: "Remover cliente da mesa",
      placeholder: "Vincular cliente (nome ou telefone)",
      searching: "Buscando…",
      empty: "Nenhum cliente encontrado.",
    },
    drawer: {
      status: {
        available: "Disponível",
        occupied: "Ocupada",
        waitingService: "Chamando atendimento",
        orderInProgress: "Pedido em preparo",
        waitingPayment: "Aguardando pagamento",
        dirty: "Suja",
        blocked: "Bloqueada",
      },
      orderStatus: {
        draft: "Rascunho",
        sent: "Enviado",
        preparing: "Em preparo",
        partiallyReady: "Parcialmente pronto",
        ready: "Pronto",
        delivered: "Entregue",
        cancelled: "Cancelado",
      },
      billStatus: {
        open: "Aberta",
        requested: "Conta solicitada",
        partiallyPaid: "Parcialmente paga",
        paid: "Paga",
        closed: "Fechada",
        cancelled: "Cancelada",
      },
      messages: {
        sessionOpened: "Atendimento aberto.",
        orderCreated: "Pedido pronto para receber itens.",
        itemAdded: "Item adicionado ao pedido.",
        orderSent: "Pedido enviado para preparo.",
        orderCancelled: "Pedido cancelado. Atendimento mantido aberto.",
        sessionClosed: "Atendimento encerrado. Mesa enviada para limpeza.",
        tableReleased: "Mesa liberada.",
      },
      emptyTitle: "Selecione uma mesa",
      emptyBody: "O atendimento completo aparecerá aqui, sem sair do mapa.",
      selectedTable: "Mesa selecionada",
      seats_one: "{{count}} lugar",
      seats_other: "{{count}} lugares",
      peopleElapsed_one: "{{count}} pessoa · {{elapsed}}",
      peopleElapsed_other: "{{count}} pessoas · {{elapsed}}",
      deliverReady_one: "Entregar item pronto",
      deliverReady_other: "Entregar {{count}} itens prontos",
      registerAmount: "Registrar {{amount}}",
      blockedEyebrow: "Mesa indisponível",
      blockedBody: "Libere a mesa quando ela puder voltar à operação.",
      cleaningEyebrow: "Limpeza",
      dirtyTitle: "Preparar para o próximo atendimento",
      dirtyBody: "Confirme a limpeza para deixar a mesa disponível.",
      openBody: "Informe quantas pessoas estão na mesa para começar.",
      productionEyebrow: "Produção",
      productionTitle: "Pedido em preparo",
      productionBody:
        "Cozinha e bar atualizam esta mesa automaticamente. Novos pedidos continuam liberados.",
      kitchen: "Cozinha",
      bar: "Bar",
      ready: "Prontos",
      productionNote:
        "Você pode lançar outro pedido agora. A conta fica disponível quando todos os itens forem entregues.",
      inProgressEyebrow: "Atendimento em andamento",
      nextTitle: "O que a mesa precisa agora?",
      nextBody: "Continue o consumo ou avance para o fechamento.",
      newOrderHint: "Adicionar produtos à mesa",
      closeBillHint: "Encerrar o consumo da mesa",
      mobileSummaryToggle: "Resumo e pedidos da mesa",
      paymentEyebrow: "Fechamento",
      paymentReceivedTitle: "Pagamento recebido",
      paymentReceiveTitle: "Receber pagamento",
      paymentReceivedBody:
        "Conferência concluída. Feche a conta e encerre o atendimento.",
      paymentReceiveBody:
        "Registre o recebimento real feito na maquininha, dinheiro ou Pix.",
      remainingLabel: "Valor restante",
      settledLabel: "Conta quitada",
      billTotal: "Total da conta: {{amount}}",
      documents: "Documentos",
      useRemaining: "Receber restante",
      clearAmount: "Limpar valor",
      waitBillUpdate: "Aguarde a atualização da conta para continuar.",
      contextSummary: "Resumo da mesa",
      timeLabel: "Tempo",
      noOrders: "Nenhum pedido nesta mesa.",
      recentActivity: "Últimas atividades",
    },
  },
  /*
    TECLADO DE PEDIDOS — substituiu o cardapio rolavel.
    Ver `components/table-action/OrderPad.tsx`.

    O vocabulario aqui e o do salao: o que esta em montagem e o "pedido atual",
    e o que ja subiu para a praca e um "pedido enviado". "Rodada" saiu porque
    era palavra de dentro de casa — ninguem no salao pede uma rodada.
  */
  pad: {
    menuAria: "Cardápio",
    roundAria: "Pedido atual",
    categoriesAria: "Categorias",
    searchPlaceholder: "Buscar e apertar Enter…",
    enterAdds: "Enter lança",
    allCategories: "Tudo",
    prevPage: "Página anterior",
    nextPage: "Próxima página",
    addAria: "Lançar {{name}}, {{price}}",
    customizeAria: "Escolher opções de {{name}}",
    soldOut: "Esgotado",
    noResults: "Nenhum produto com esse nome.",
    noProducts: "Nenhum produto à venda aqui agora.",
    roundTitle: "Pedido atual",
    roundEmpty: "nada lançado",
    roundCount_one: "{{count}} item",
    roundCount_other: "{{count}} itens",
    roundHint: "Toque num produto para começar. Ele entra aqui na hora.",
    clear: "Limpar pedido atual",
    decrease: "Tirar um",
    increase: "Somar um",
    // O item ja vale para quem pediu e ainda nao subiu. Dizer "salvando" e o
    // unico jeito honesto: some-lo fingiria que nao existe, e marca-lo como
    // salvo esconderia uma falha de rede.
    saving: "salvando…",
    failed: "não subiu — tocar para tentar de novo",
    retry: "Repetir",
    discard: "Descartar",
    total: "Total do pedido atual",
    send: "Enviar pedido",
    sendCount_one: "Enviar {{count}} item",
    sendCount_other: "Enviar {{count}} itens",
    /*
      DUAS CONTAGENS, DUAS CHAVES.

      O i18next escolhe o plural pelo `count` e por mais nada. A frase antiga
      dizia "{{rounds}} rodada(s) ... {{count}} itens" numa chave so: com 1
      rodada e 3 itens ela caia no _other e escrevia "1 rodadas"; com 1 item
      escrevia "1 itens", porque "itens" estava fixo no texto. Agora cada
      numero tem a sua chave, e cada chave pluraliza pelo proprio `count`.
    */
    sentAria: "Pedidos ja enviados desta mesa",
    sentTitle: "Pedidos enviados",
    sentOrderNumber: "Pedido {{number}}",
    sentItems_one: "{{count}} item",
    sentItems_other: "{{count}} itens",
    sentState: {
      preparing: "Em preparo",
      ready: "Pronto, aguardando entrega",
      served: "Servido",
    },
    sentOrders_one: "{{count}} pedido já enviado",
    sentOrders_other: "{{count}} pedidos já enviados",
    sentSummary_one: "{{orders}} · {{count}} item — ver na conta",
    sentSummary_other: "{{orders}} · {{count}} itens — ver na conta",
    sentPreparing_one: "{{count}} ainda na praça",
    sentPreparing_other: "{{count}} ainda na praça",
  },
} as const;

export default ptBRTableOperation;
export type PtBRTableOperationResource = typeof ptBRTableOperation;
