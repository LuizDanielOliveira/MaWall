// Route-only copy. Shared payment and notification labels remain in core.
const billing = {
  billing: {
    // O desconto da Conta com o gerente (11/11/2026): mensagens de ate 2 linhas.
    discountFlow: {
      reasons: {
        courtesy: "Cortesia",
        houseError: "Erro da casa",
        regular: "Cliente frequente",
        other: "Outro",
      },
      noteAria: "Observação do desconto",
      noteOptional: "Observação (opcional)",
      noteRequired: "Qual o motivo? (obrigatório)",
      alone: "Sozinho até {{amount}}. Acima, com o gerente.",
      alonePct: "Sozinho até {{amount}} ({{pct}}% dos itens). Acima, com o gerente.",
      off: "A loja desligou o desconto (Configurações › Financeiro).",
      askManager: "Pedir ao gerente · {{amount}}",
      what: "Desconto de {{amount}} · {{why}}",
      loadingManager: "Abrindo a confirmação do gerente…",
      amountRequired: "Digite o valor do desconto.",
      applied: "Desconto de {{amount}} aplicado · {{why}}.",
      appliedBy: "Desconto de {{amount}} aplicado · {{why}} · aprovado por {{name}}.",
      removed: "Desconto retirado.",
      approvalExpired: "A aprovação do gerente venceu. Ele confirma de novo.",
      managerOnly: "Este desconto precisa do gerente, no aparelho dele.",
      stepUp: "Falta confirmar com o seu código do app.",
      noPerm: "Seu usuário não dá desconto: chame o caixa ou o gerente.",
      why: {
        limit: "Passa de {{pct}}% dos itens.",
        high: "{{cap}} ou mais.",
        deny: "Sem permissão de desconto.",
        force: "O servidor pediu o gerente.",
      },
      problem: {
        reason: "Escolha o motivo do desconto.",
        noteShort: "Com Outro, escreva o motivo (3 a 60 letras).",
        noteLong: "A observação vai até 60 letras.",
      },
      refused: {
        percentMismatch: "O % do desconto não bateu com a conta. Confira o valor.",
        overItems: "O desconto passa do valor dos itens.",
        surchargeReserved: "Esse nome é da taxa de entrega.",
        feeInvalid: "Taxa de entrega fora do permitido.",
        servicePercent: "O serviço vai de 0 a 20%.",
        serviceTableOnly: "O serviço só muda em conta de mesa.",
        discount: "O desconto não bateu com a conta. Confira o valor.",
        disabled: "A loja desligou o desconto.",
        surcharge: "O acréscimo foi recusado.",
        reason: "Falta o motivo do desconto.",
        fee: "A taxa de entrega foi recusada.",
      },
    },
    receiptReview: {
      title: "Recebimentos informados",
      description:
        "O garçom informou estes valores. Confira o recebimento antes de registrar o pagamento no caixa.",
      pending: "A conferir",
      confirmed: "Confirmado pelo caixa",
      rejected: "Rejeitado pelo caixa",
      cancelled: "Cancelado",
      declaredBy: "Informado por {{name}}",
      reviewedBy: "Conferido por {{name}}",
      unknownActor: "Operador não identificado",
      proof: "Comprovante ou referência",
      note: "Observação",
      reason: "Motivo da rejeição",
      review: "Conferir recebimento",
      check:
        "Conferi o valor, a forma de pagamento e o comprovante ou dinheiro recebido.",
      confirm: "Confirmar e registrar pagamento",
      reject: "Rejeitar recebimento",
      rejectConfirm: "Confirmar rejeição",
      confirmHelp:
        "Este valor será registrado como pagamento. A conta só será quitada quando todos os valores forem confirmados.",
      rejectHelp:
        "A rejeição não registra pagamento. Informe o motivo para o garçom corrigir o recebimento.",
      reasonHint: "Explique a divergência (mínimo de 3 caracteres).",
      cancel: "Voltar",
      working: "Registrando…",
      success: "Recebimento confirmado e pagamento registrado.",
      rejectedSuccess:
        "Recebimento rejeitado. Nenhum pagamento foi registrado.",
      failed: "Não foi possível concluir a conferência.",
      unknownResult:
        "A resposta não chegou. Atualize a conta para conferir o resultado antes de tentar novamente.",
      refresh: "Atualizar conta",
      refreshRequired: "Atualize a conta antes de continuar a conferência.",
      stale:
        "A conta ou este recebimento mudou. Atualize e confira os dados novamente.",
      noAuthority: "A conferência exige acesso do caixa e dados atualizados.",
      pendingHint:
        "Confira os recebimentos informados antes de cobrar novamente ou encerrar a conta.",
      load: "Carregando recebimentos…",
      split: "Parte: {{name}}",
      history: "Histórico de conferências",
      loadingRefresh: "Atualizando conta…",
      refreshFailed:
        "A decisão foi registrada, mas a atualização da conta falhou. Atualize antes de continuar.",
    },
    /*
     * O TOPO DA CONTA (17/09/2026). Uma resposta grande — quanto falta entrar —
     * e, ao lado, os contadores que saem da MESMA fonte dela. O painel antigo
     * tinha seis caixas iguais: cinco contavam a lista do periodo e a sexta era
     * o saldo da filial inteira, e os dois numeros nunca fechavam.
     */
    hero: {
      title: "Falta entrar",
      unavailable: "Saldo indisponível agora",
      open: "Abertas",
      requested: "Pedidas",
      partial: "Parciais",
      paid: "Pagas",
    },
    /*
     * A FITA DO CAIXA E O LIVRO (17/09/2026). O caixa fechado e uma fita de
     * 32 px sob a barra, com a acao no fim; o livro e o numero grande, os
     * chips, a fila em tiquetes e o rodape em mono. "Turno · operador" do
     * mockup nao tem chave porque o servidor nao manda turno nem operador.
     */
    ribbon: {
      cashClosed:
        "Caixa fechado — os pagamentos entram, mas não na conferência de gaveta",
      openCash: "Abrir caixa →",
    },
    book: {
      liveBills_one: "em <b>{{count}}</b> conta viva",
      liveBills_other: "em <b>{{count}}</b> contas vivas",
      groups: {
        now: "Agora",
        later: "Depois",
        done: "Feitas",
      },
      empty: {
        now: "Ninguém esperando dinheiro agora.",
        later: "Nenhuma conta em consumo.",
        done: "Nada fechado ainda — a primeira conta recebida do turno aparece aqui.",
      },
      range: "{{from}}–{{to}} de {{total}}",
    },
    /*
     * OS DOIS RECORTES. "A receber" nao tem periodo de proposito: era a janela
     * de abertura que escondia a conta viva ha 62 dias.
     */
    scope: {
      aria: "Recorte das contas",
      live: "A receber",
      closed: "Histórico",
    },
    /*
     * A FILA. As faixas sao o eixo da tela nova: a conta aparece pelo que ela
     * PRECISA, e o tempo e o do proprio motivo — quem acabou de pedir a
     * maquininha espera ha dois minutos, nao ha tres horas.
     */
    queue: {
      bands: {
        now: "Esperando dinheiro",
        closing: "Pagas, falta fechar",
        open: "Em consumo",
        done: "Fechadas e canceladas",
      },
      /*
       * O SELO E CURTO porque vem seguido do detalhe real: "Parcial · falta
       * R$ 32,00", "Conta pedida · 20 min", "Aberta · 41 min · 6 pessoas",
       * "Esquecida · 4 dias" (bill-badge.ts).
       */
      reason: {
        overpaid: "Pago a mais",
        requested: "Conta pedida",
        partial: "Parcial",
        forgotten: "Esquecida",
        closing: "Paga · falta fechar",
        open: "Aberta",
        settled: "Encerrada",
      },
      waited: {
        now: "agora",
        minutes: "{{minutes}} min",
        hours: "{{hours}}h",
        hoursMinutes: "{{hours}}h {{minutes}}min",
        days_one: "{{count}} dia",
        days_other: "{{count}} dias",
      },
      toRefund: "a devolver",
      toRefundAmount: "devolver {{amount}}",
      ofTotal: "de {{total}}",
      stillDue: "falta {{amount}}",
      paidInFull: "tudo entrou",
      /* A conta encerrada nao tem "falta" nem "tudo entrou": e o que ela e. */
      settledClosed: "recebida",
      settledCancelled: "cancelada",
      people_one: "{{count}} pessoa",
      people_other: "{{count}} pessoas",
    },
    center: {
      restricted: "Acesso restrito",
      restrictedBody: "Seu perfil não pode visualizar contas da filial.",
      previous: "Anterior",
      next: "Próxima",
      requestNote: "Conta solicitada pela Central de Conta",
      requestSuccess: "Conta solicitada. A mesa entrou em pagamento.",
      paymentSuccess: "Pagamento externo registrado.",
      splitSuccess: "Divisão da conta atualizada.",
      discountSuccess: "Desconto compensatório atualizado com auditoria.",
      reversalSuccess: "Estorno registrado sem apagar o pagamento original.",
      closeBillSuccessSession: "Conta fechada. A sessão já pode ser encerrada.",
      closeBillSuccessSale: "Venda concluída e conciliada no financeiro.",
      sessionCloseNote: "Sessão encerrada pela Central de Conta",
      closeSessionSuccess: "Sessão encerrada. A mesa foi marcada como suja.",
      cancelOrderSuccess:
        "Pedido cancelado. A conta caiu junto, sem nenhum recebimento.",
    },
    toolbar: {
      searchPlaceholder: "Buscar mesa ou código",
      statusAria: "Status da conta",
      statusClosed: "Fechadas",
      statusCancelled: "Canceladas",
      tableAria: "Mesa",
      allTables: "Todas as mesas",
      periodAria: "Período de fechamento",
      periodToday: "Fechadas hoje (dia da filial)",
      period24h: "Fechadas nas últimas 24h",
      period7d: "Fechadas nos últimos 7 dias",
      /* Os chips do historico: o grupo diz "periodo de fechamento"; o chip
         so precisa dizer qual. */
      periodTodayChip: "Hoje",
      period24hChip: "24 h",
      period7dChip: "7 dias",
      sortAria: "Ordenação",
      sortRecent: "Mais recentes",
      sortOldest: "Mais antigas",
      sortHighest: "Maior valor",
      sortLowest: "Menor valor",
      sortRemaining: "Maior restante",
      sortTable: "Por mesa",
      sortStatus: "Por status",
      refresh: "Atualizar contas",
      moreFilters: "Mais filtros: mesa, ordenação e atualizar",
    },
    list: {
      loading: "Carregando contas...",
    },
    detail: {
      receiptAria: "Recibo de {{label}}",
      choose: "Escolha uma conta",
      chooseHint: "Toque num tíquete, ou numa das mais urgentes.",
      chooseQuiet: "Nenhuma conta viva nesta página.",
      urgent: "Mais urgentes",
      noPermission: "Seu perfil não tem permissão para esta ação.",
      closeDetail: "Fechar recibo",
      kindTable: "mesa",
      kindCounter: "balcão",
      kindDelivery: "entrega",
      kindTakeaway: "retirada",
      openedAtTime: "aberta {{time}}",
      requestedAtTime: "pedida {{time}}",
      items: "Itens",
      itemsCount_one: "{{count}} item",
      itemsCount_other: "{{count}} itens",
      subtotal: "Subtotal",
      service: "Serviço",
      discount: "Desconto",
      total: "Total",
      paymentsTitle: "Pagamentos",
      adjustments: "Ajustes",
      addAdjustment: "Ajuste",
      discountRow: "Desconto",
      reversalRow: "Estorno",
      noAdjustments: "Sem ajustes nesta conta.",
      receive: "Receber",
      split: "Dividir",
      discountAction: "Desconto",
      sheetReceive: "Receber",
      sheetSplit: "Dividir a conta",
      sheetAdjust: "Ajustes",
      sheetConfirm: "Confirmar",
      backToReceipt: "Voltar ao recibo",
      requesting: "Solicitando...",
      requestBill: "Pedir conta",
      closeBill: "Fechar conta",
      closeSession: "Fechar sessão",
      confirmCloseBill: "Fechar esta conta?",
      confirmCloseSession: "Fechar sessão da {{table}}?",
      confirmCloseBillBody:
        "Depois disso ela não poderá receber novos pagamentos.",
      confirmCloseSessionBody:
        "A mesa será marcada como suja e seguirá para limpeza.",
      cancel: "Cancelar",
      confirm: "Confirmar",
      preBill: "Pré-conta",
      finalBill: "Conta final",
      receipt: "Recibo",
      openRelatedTable: "Abrir mesa",
      /*
       * A barra "ja entrou / falta" (17/09/2026): `paidCents` sobre
       * `totalCents` da propria conta, os dois do servidor.
       */
      progressAria: "{{paid}} já entraram de {{total}}",
      entered: "já entrou",
      stillDue: "falta",
      /*
       * A CONTA ESQUECIDA E A SAIDA DELA. O cancelamento do pedido so e
       * oferecido onde o servidor o tem (conta direta, sem pagamento, nada em
       * preparo — `orders.service.ts`, `cancel`); para a mesa o texto diz que
       * nao existe encerramento sem recebimento, porque nao existe.
       */
      forgotten: {
        title: "Conta esquecida",
        cancelBody:
          "Aberta há mais de doze horas sem nenhum recebimento. Se a venda não aconteceu, cancele o pedido: a conta cai junto. O servidor recusa se algo já entrou em preparo — aí o caminho é receber.",
        noExitBody:
          "Aberta há mais de doze horas. Não existe encerramento sem recebimento para esta conta: registre o pagamento ou faça o ajuste na seção de ajustes financeiros, com motivo e auditoria.",
        cancelOrder: "Cancelar pedido",
        confirmTitle: "Cancelar o pedido de {{label}}?",
        confirmBody:
          "O pedido e a conta serão cancelados sem nenhum recebimento. O motivo fica na auditoria, no pedido e em cada item.",
        reason: "Motivo do cancelamento",
        reasonPlaceholder: "Ex.: cliente não pagou e foi embora",
        cancelling: "Cancelando…",
      },
    },
  },
};
export default billing;
