import terminalReview from "./pt-BR.reports-terminal-review.ts";
/**
 * Parte "reports" do catalogo pt-BR. Vive fora do nucleo porque so aparece
 * atras de uma unica fronteira lazy — quem nunca abre essa tela nunca baixa
 * estas linhas. Quem carrega a rota carrega a parte junto (ensureLocalePart),
 * entao nenhum componente chega a renderizar com chave crua.
 */
const ptBRReports = {
  reports: {
    terminalReview,
    explorer: {
      eyebrow: "Leitura do negócio",
      title: "Clareza para decidir.",
      subtitle:
        "Entenda o resultado. Confira a origem. Encontre o próximo passo.",
      start: "Seu panorama",
      export: "Exportar",
      exportView: "CSV desta visão",
      exportScope:
        "O arquivo inclui o período e todos os dados disponíveis desta visão. As buscas nas tabelas não limitam o CSV.",
      exportDenied: "Seu perfil permite consultar os relatórios, sem exportar.",
      from: "De",
      to: "Até",
      chooseReport: "Explorar relatório",
      searchReports: "Buscar relatório",
      searchRows: "Buscar nesta tabela",
      clearSearch: "Limpar busca",
      resultCount: "{{count}} de {{total}} registros",
      scrollTable:
        "Dados do relatório. Role horizontalmente para ver todas as colunas.",
      noMatches: "Nenhum registro corresponde à busca.",
      pageCount: "Página {{page}} de {{pages}}",
      previousPage: "Página anterior",
      nextPage: "Próxima página",
      compare: "Comparar período",
      previousPeriod: "Variação sobre {{from}} a {{to}} · mesma duração",
      noBaseline: "Sem base para percentual",
      percentChange: "{{value}}% em relação ao anterior",
      comparison: {
        sales: "Vendas fechadas",
        receipts: "Recebimento líquido",
        refunds: "Estornos",
        bills: "Contas fechadas",
      },
      rangeError: {
        required: "Preencha as duas datas para consultar.",
        "invalid-date": "Escolha datas válidas.",
        reversed: "A data final precisa ser igual ou posterior à inicial.",
        "too-long": "Consulte até 366 dias de cada vez.",
      },
      printError: "Não foi possível preparar a impressão. Tente novamente.",
      netReceipts: "Recebimento líquido",
      grossReceipts: "Recebido antes dos estornos",
      refunds: "Estornos confirmados",
      netDescription:
        "Recebimentos do período, descontadas as devoluções confirmadas. Taxas do provedor são conferidas no extrato.",
      checkReceipts: "Conferir pagamentos",
      refundDateNote:
        "Estornos entram na data em que a devolução foi registrada, mesmo quando a venda ocorreu antes do período.",
      salesClosed: "Vendas em contas fechadas",
      averageTicket: "Ticket médio",
      ticketBasis: "Venda líquida dividida pelas contas fechadas no período.",
      estimatedMargin: "Margem bruta estimada",
      noCost:
        "Sem custo de estoque apurado: a margem ainda não tem uma base confiável.",
      marginBasis:
        "Após {{cost}} de custo estimado. Não representa lucro líquido.",
      attention: "Sinais do período",
      methodNote:
        "Bruto, devoluções e líquido de cada forma de pagamento. Um líquido negativo pode indicar devoluções de vendas anteriores.",
      destination: "Destino dos recebimentos",
      reviewedOutside: "Conferido fora do caixa",
      destinationNote:
        "Vínculo dos pagamentos no sistema. Pagamentos associados a um caixa também podem ser eletrônicos; isso não é o saldo físico da gaveta.",
      refundLedger: "Devoluções do período",
      refundsUnavailable:
        "O detalhamento de estornos ainda não foi informado para esta consulta.",
      refundCount: "{{count}} devoluções confirmadas",
      cashRefunds: "Em dinheiro",
      otherRefunds: "Outros meios",
      drawerNote:
        "Devoluções eletrônicas não saem da gaveta. O saldo físico e a conferência de um caixa fechado são apresentados separadamente.",
      refundedAt: "Registrado em",
      reference: "Conta de origem",
      reason: "Motivo",
      noRefunds: "Nenhuma devolução confirmada neste período.",
      refundLimit:
        "Exibindo as {{count}} devoluções mais recentes. Os totais consideram todas; reduza o período para consultar as demais.",
      csvRecord: "Registro",
      yes: "Sim",
      no: "Não",
      descriptions: {
        day: "O que entrou, o que voltou e o que merece atenção.",
        ask: "Respostas rápidas, com fonte e período definidos.",
        overview: "Indicadores e bases de cálculo para conferir o resultado.",
        full: "Todas as seções disponíveis em uma única leitura.",
        impact:
          "Resultados observados e a qualidade da evidência de cada indicador.",
        reconciliation:
          "Compare as origens dos valores e investigue diferenças.",
        consistency:
          "Condições do sistema neste momento, independentemente do período.",
        payments: "Recebimentos, estornos e líquido por forma de pagamento.",
        gateway: "Taxas, repasses e cobranças que precisam de atenção.",
        channels: "Resultado por origem dos pedidos e avaliações dos canais.",
        products: "Vendas, custos e margem por produto.",
        cash: "Devoluções do período e conferência dos caixas encerrados.",
        tables: "Venda e tempo de permanência por mesa.",
        production:
          "Tempos de preparo e entrega, com a amostra de cada indicador.",
        inventory: "Consumo, compras, perdas e custo de estoque.",
        customers: "Frequência, consumo e ticket dos clientes.",
        reservations: "Reservas, comparecimento e conversão do período.",
      },
    },
    channels: {
      byBrand: "Vendas por marca",
      salesNote: "Valor lançado no pedido. Desconto e estorno feitos depois não entram.",
      noBrand: "Sem marca (salão e balcão)",
      brandOrders_one: "{{count}} pedido",
      brandOrders_other: "{{count}} pedidos",
      empty: "Nenhum pedido no periodo.",
      estimateNote:
        "A taxa do iFood é uma estimativa configurada na conexão — o iFood não informa a comissão real pela API. A coluna Taxa iFood soma comissão e taxa de pagamento online (o detalhe aparece ao passar o mouse). Quando a entrega é feita pelo iFood, a taxa de entrega fica com o parceiro e não entra no líquido da casa.",
      missingCommissionTitle_one:
        "{{count}} pedido do iFood sem comissão configurada",
      missingCommissionTitle_other:
        "{{count}} pedidos do iFood sem comissão configurada",
      missingCommissionBody:
        "O líquido do canal está incompleto. Configure a comissão na conexão do iFood, em Integrações.",
      missingTotalTitle_one:
        "{{count}} pedido de canal chegou sem o total informado pelo parceiro",
      missingTotalTitle_other:
        "{{count}} pedidos de canal chegaram sem o total informado pelo parceiro",
      missingTotalBody:
        "O Bruto soma apenas os pedidos com total informado — as colunas podem não fechar entre si.",
      feeBreakdown:
        "Comissão: {{commission}} · Taxa de pagamento online: {{paymentFee}}",
      reconciledBadge_one: "{{count}} conciliado",
      reconciledBadge_other: "{{count}} conciliados",
      reconciledNote:
        "Valores conciliados com os eventos financeiros reais do iFood — não são mais estimativa.",
    },
    noPermission: "Você não tem permissão para ver os relatórios.",
    printScreen: "Imprimir tela",
    printFull: "Imprimir completo",
    printPreparing: "Montando…",
    dailyReport: "Relatório diário",
    live: {
      on: "Ao vivo",
      updating: "Atualizando…",
      updatedAgo: "Ao vivo · há {{seconds}} s",
      paused: "Pausado",
      pauseHint: "Pausar para conferir sem o número mudar.",
      resumeHint: "Voltar a atualizar automaticamente.",
      closedPeriod: "Período fechado",
      closedHint:
        "Período anterior. Atualize para incluir correções registradas depois.",
    },
    full: {
      branchFallback: "Filial",
      subtitle: "Período {{from}} a {{to}} · Emitido em {{generatedAt}}",
      categories: "Categorias",
      nowTitle: "Agora na operação",
      nowDesc: "Em aberto neste instante — independe do período.",
      now: {
        openSessions: "Mesas servindo",
        openBills: "Comandas em aberto",
        production: "Fichas na produção",
        deliveries: "Entregas na rua",
        cashRegister: "Caixa",
        cashOpen: "Aberto",
        cashClosed: "Fechado",
        unresolved: "Pagamentos sem destino",
        unresolvedHint:
          "Dinheiro que entrou sem caixa aberto e ainda não foi resolvido.",
      },
    },
    tabsAria: "Tipos de relatório",
    loading: "Carregando relatório…",
    loadError: "Não foi possível carregar o relatório agora.",
    retry: "Tentar novamente",
    empty: "Nenhum dado para o período selecionado.",
    minutes: "{{value}} min",
    presets: {
      today: "Hoje",
      yesterday: "Ontem",
      last7: "7 dias",
      last30: "30 dias",
      month: "Este mês",
      lastMonth: "Mês anterior",
      custom: "Personalizado",
    },
    range: {
      fromAria: "Data inicial do relatório",
      toAria: "Data final do relatório",
      to: "até",
    },
    print: {
      title: "Restaurant OS — Relatório",
      period: "Período: {{from}} a {{to}} · Emitido em {{issuedAt}}",
    },
    /* "O dia" (A) e "Perguntar" (C) — 08/09/2026. */
    day: {
      eyebrow: "O dia, em uma frase",
      groupsEyebrow: "Abrir o detalhe",
      attentionEyebrow_one: "Pede sua atenção · {{count}}",
      attentionEyebrow_other: "Pede sua atenção · {{count}}",
      calmTitle: "Nada pede sua atenção neste período.",
      calmBody:
        "Os números abaixo fecham entre si. O detalhe continua aberto quando você quiser conferir linha a linha.",
      inTitle: "Entrou",
      inBody_one:
        "em {{count}} conta fechada, ticket médio de {{ticket}}. Base: contas fechadas no período.",
      inBody_other:
        "em {{count}} contas fechadas, ticket médio de {{ticket}}. Base: contas fechadas no período.",
      gotTitle: "Recebeu",
      gotBodyMatch: "exatamente o que as contas fecharam. {{methods}}",
      gotBodyDiff:
        "{{delta}} em relação ao que as contas fecharam. {{methods}}",
      gotMethods: "Dinheiro {{cash}} · cartões {{cards}} · Pix {{pix}}.",
      leftTitle: "Sobrou",
      leftBody:
        "de margem bruta, {{percent}}% da venda líquida, depois de {{cmv}} de CMV estimado.",
      leftBodyNoCmv:
        "de margem bruta — mas o CMV estimado é {{cmv}}, porque nenhuma baixa de estoque foi gerada. É um número frágil, não uma conclusão.",
      openGroup: "Abrir",
      groups: {
        money: "Financeiro",
        operation: "Operação",
        catalog: "Vendas e estoque",
        people: "Pessoas",
      },
      groupCount_one: "{{count}} relatório",
      groupCount_other: "{{count}} relatórios",
    },
    ask: {
      eyebrow: "Pergunte sobre o período",
      lead: "Escolha uma pergunta. A resposta vem com o número, a frase e a fonte que provou.",
      questionsAria: "Perguntas prontas",
      loading: "Apurando…",
      source: "Fonte",
      period: "Período",
      openDetail: "Abrir o relatório completo",
      add: "Guardar no relatório",
      added: "Guardada",
      stack_one: "{{count}} resposta guardada",
      stack_other: "{{count}} respostas guardadas",
      stackEmpty: "Nenhuma resposta guardada ainda.",
      generate: "Gerar relatório",
      clear: "Limpar",
      csvQuestion: "Pergunta",
      csvAnswer: "Resposta",
      csvDetail: "Leitura",
      csvSource: "Fonte",
      q: {
        income: "Quanto entrou?",
        reconcile: "Bateu com o caixa?",
        best: "O que mais vendeu?",
        margin: "Onde perdi margem?",
        channel: "De onde veio o pedido?",
      },
      a: {
        incomeDetail_one:
          "Venda líquida de {{count}} conta fechada, ticket médio de {{ticket}}. Bruto {{gross}}, descontos {{discount}}.",
        incomeDetail_other:
          "Venda líquida de {{count}} contas fechadas, ticket médio de {{ticket}}. Bruto {{gross}}, descontos {{discount}}.",
        noReading: "Sem leitura",
        incomeSource: "contas fechadas",
        reconcileMatch:
          "Sim. Entraram {{received}} contra {{net}} fechados — sem diferença.",
        reconcileDiff:
          "Não. Entraram {{received}} contra {{net}} fechados: {{delta}}. Confira Reconciliação e Pagamentos antes de tomar decisão financeira.",
        reconcileSource: "pagamentos × contas",
        bestDetail:
          "{{name}} lidera com {{qty}} unidades e {{revenue}} de receita no período.",
        bestEmpty:
          "Nenhum item foi registrado como vendido no período — as contas fecharam sem itens baixados.",
        bestSource: "itens de pedido",
        marginDetail:
          "Margem bruta de {{margin}} ({{percent}}%) com CMV estimado de {{cmv}} ({{cmvPercent}}% da venda). Perda registrada: {{waste}}.",
        marginNoCmv:
          "O CMV estimado é {{cmv}} porque não houve baixa de estoque: a margem de {{percent}}% é a ausência de custo, não um resultado. Lance a baixa do estoque e a margem passa a ter leitura.",
        marginSource: "estoque",
        channelDetail:
          "{{name}} lidera com {{count}} pedidos e {{revenue}} de bruto no período.",
        channelEmpty: "Nenhum pedido de canal no período.",
        channelSource: "canais",
      },
    },
    tabs: {
      day: "Resumo",
      ask: "Perguntas rápidas",
      channels: "Canais",
      overview: "Visão geral",
      full: "Completo",
      impact: "Impacto",
      reconciliation: "Reconciliação",
      consistency: "Saúde do sistema",
      payments: "Pagamentos",
      gateway: "Gateway",
      products: "Produtos",
      cash: "Caixa",
      tables: "Mesas",
      production: "Produção",
      inventory: "Estoque",
      customers: "Clientes",
      reservations: "Reservas",
    },
    severity: {
      info: "Info",
      low: "Baixo",
      medium: "Atenção",
      high: "Alto",
      critical: "Crítico",
    },
    severityFem: {
      low: "Baixa",
      medium: "Média",
      high: "Alta",
    },
    methods: {
      cash: "Dinheiro",
      credit: "Crédito",
      debit: "Débito",
      pix: "Pix",
      pixOnline: "Pix online",
      cardOnline: "Cartão online",
      /* Maquininha da casa cobrada PELO SISTEMA. Barras separadas das duas
         de maquininha (outra adquirente, digitada à mão) e da de cartão
         online (link, sem aparelho): três origens, três conferências. E duas
         entre si porque débito liquida em D+1 e crédito em D+30. */
      cardTerminalCredit: "Crédito na maquininha do sistema",
      cardTerminalDebit: "Débito na maquininha do sistema",
      voucher: "Voucher",
      courtesy: "Cortesia",
      channelPrepaid: "Pré-pago no canal",
      pending: "Pendente",
    },
    columns: {
      channel: "Canal",
      share: "% da receita",
      cancelled: "Cancelados",
      acceptTime: "Aceite (mediana)",
      fulfillTime: "Entrega (mediana)",
      topProduct: "Mais vendido",
      channelOrders: "Pedidos",
      channelAvgTicket: "Ticket médio",
      channelGross: "Bruto",
      channelCommission: "Taxa iFood",
      channelDeliveryFee: "Taxa entrega",
      channelNet: "Líquido",
      line: "Linha",
      value: "Valor",
      reason: "Motivo",
      method: "Método",
      payments: "Pagamentos",
      product: "Produto",
      category: "Categoria",
      qty: "Qtd",
      revenue: "Receita",
      cost: "Custo",
      margin: "Margem",
      marginPercent: "Margem %",
      opening: "Abertura",
      closedAt: "Fechado em",
      openedBy: "Aberto por",
      closedBy: "Fechado por",
      expected: "Esperado",
      counted: "Contado",
      difference: "Diferença",
      table: "Mesa",
      sessions: "Sessões",
      total: "Total",
      orders: "Pedidos e conta",
      totalSold: "Total vendido",
      avgTicket: "Ticket médio",
      avgTime: "Tempo médio",
      station: "Estação",
      tickets: "Tickets",
      ingredient: "Ingrediente",
      quantity: "Quantidade",
      unit: "Unidade",
      customer: "Cliente",
      visits: "Visitas",
      totalSpent: "Total gasto",
      lastVisit: "Última visita",
      metric: "Métrica",
      /* Extrato do gateway e dinheiro preso. */
      gross: "Bruto",
      fee: "Taxa",
      net: "Líquido",
      reversed: "Devolvido",
      settlementDate: "Repasse em",
      charges: "Cobranças",
      provider: "Provedor",
      chargeId: "ID no provedor",
      card: "Cartão",
      updatedAt: "Parada desde",
      stuckKind: "O que houve",
      refund: "Devolução",
      linkedTo: "Vínculo",
    },
    csv: {
      impact: {
        indicator: "Indicador",
        value: "Valor",
        unit: "Unidade",
        baseline: "Baseline",
        direction: "Direção",
        sample: "Amostra",
        coverage: "Cobertura %",
        quality: "Qualidade",
        score: "Score",
        formula: "Fórmula",
        attribution: "Atribuição",
      },
      full: {
        section: "Seção",
      },
    },
    overview: {
      executiveSummary: "Resumo executivo",
      origin: "Origem: {{source}}",
      facts: {
        netSales: "vendas líquidas",
        received: "recebido",
        grossMargin: "margem bruta estimada",
      },
      sources: {
        bills: "Contas",
        closing: "Fechamento",
        orders: "Pedidos",
        payments: "Pagamentos",
        inventory: "Estoque",
        salesMinusCmv: "Venda - CMV",
      },
      metrics: {
        netSales: "Vendas líquidas",
        netSalesHint: "Somente contas fechadas no período.",
        avgTicket: "Ticket médio",
        avgTicketHint: "Vendas líquidas divididas por contas fechadas.",
        billsClosed: "Contas fechadas",
        billsClosedHint: "Base financeira usada para venda e ticket.",
        itemsSold: "Itens vendidos",
        itemsSoldHint: "{{value}} item(ns) por conta em média.",
        received: "Recebido",
        receivedHint: "{{percent}}% da venda líquida do período.",
        cmv: "CMV estimado",
        cmvHint: "Baixas de estoque geradas pelas vendas.",
        grossMargin: "Margem bruta est.",
        grossMarginHint: "{{percent}}% depois do CMV estimado.",
        serviceFee: "Taxa de serviço",
        serviceFeeHint: "{{percent}}% sobre a venda bruta.",
      },
      sections: {
        paymentsByMethod: "Recebimentos por método",
        paymentsByMethodDesc:
          "Mostra como o dinheiro entrou no sistema no período selecionado.",
        operation: "Operação",
        operationDesc:
          "Resume giro de mesa, produção entregue e pressão de reservas.",
        financialReading: "Leitura financeira",
        financialReadingDesc:
          "Quebra a venda até chegar no valor líquido usado no relatório.",
        whyTrust: "Por que confiar",
        whyTrustDesc: "Mostra a origem operacional de cada grupo de dados.",
        alertReasons: "Motivo dos alertas",
        alertReasonsDesc:
          "Cada item abaixo foi calculado pela API a partir dos dados do período.",
      },
      keyvals: {
        sessions: "Sessões atendidas",
        tablesServed: "Mesas servidas",
        avgTableTime: "Tempo médio na mesa",
        ticketsDelivered: "Tickets entregues",
        reservations: "Reservas",
        noShows: "No-shows",
        losses: "Perdas (estoque)",
        purchases: "Compras",
      },
      reading: {
        grossSales: "Venda bruta",
        grossSalesWhy: "Subtotal dos itens nas contas fechadas.",
        serviceFee: "Taxa de serviço",
        serviceFeeWhy: "Valor cobrado sobre o consumo quando aplicado.",
        discounts: "Descontos",
        discountsWhy: "Reduções registradas antes do fechamento.",
        netSales: "Venda líquida",
        netSalesWhy: "Total final das contas fechadas.",
        received: "Recebido",
        receivedWhy:
          "Pagamentos registrados no período, já líquidos de estorno.",
        reversed: "Devolvido ao cliente",
        reversedWhy_one:
          "{{count}} estorno já abatido da linha Recebido acima.",
        reversedWhy_other:
          "{{count}} estornos já abatidos da linha Recebido acima.",
        difference: "Diferença",
        differenceWhy:
          "Recebido no período menos venda líquida fechada no período.",
        empty: "Sem leitura financeira para o período.",
      },
      trust: {
        sales: "Vendas",
        salesSource: "Contas fechadas",
        salesReason: "Evita somar mesas ainda abertas ou pedidos em rascunho.",
        receipts: "Recebimentos",
        receiptsSource: "Registros de pagamento",
        receiptsReason: "Separa dinheiro, cartão, Pix, voucher e pendências.",
        cmv: "CMV",
        cmvSource: "Baixas de estoque",
        cmvReason:
          "Usa consumo real por ficha técnica quando o pedido é entregue.",
        operation: "Operação",
        operationSource: "Sessões e tickets",
        operationReason:
          "Mede tempo de mesa e produção a partir de eventos reais.",
      },
      fallback: {
        criticalTitle: "Pontos críticos no período",
        reviewTitle: "Período pede revisão",
        healthyTitle: "Período operacionalmente saudável",
        okMessage:
          "Os indicadores principais não apontam divergência relevante.",
        localMessage:
          "A leitura foi calculada localmente até a API nova estar disponível.",
        paymentDeltaTitle: "Recebido e contas fechadas precisam ser conferidos",
        cmvTitle: "CMV merece acompanhamento",
        genericTitle: "Leitura geral disponível",
        paymentDeltaMessage:
          "Diferença de {{delta}} entre recebido e vendas líquidas.",
        marginMessage: "Margem estimada em {{percent}}%.",
        reason:
          "Fallback do frontend usando os totais reais já retornados pela API antiga.",
        action:
          "Atualize a API para receber o diagnóstico detalhado por origem.",
      },
    },
    consistency: {
      okTitle: "Sistema consistente",
      criticalTitle: "Inconsistências críticas",
      attentionTitle: "Pontos de atenção",
      summary: "{{ok}}/{{checks}} verificações OK · {{issues}} pendência(s)",
    },
    reconciliation: {
      okTitle: "Tudo reconciliado",
      issuesTitle: "Divergências encontradas",
      okMessage: "Os números batem entre contas, pagamentos e caixa.",
      issuesMessage:
        "Revise os itens marcados abaixo antes de confiar nos relatórios.",
      sales: "Vendas (contas fechadas)",
      received: "Recebido",
      inCash: "Conferido em caixa",
      outCash: "Fora de caixa",
      cmv: "CMV (consumo)",
      purchases: "Compras",
    },
    payments: {
      total: "Total recebido",
      received: "Recebido no sistema",
      inCash: "Conferido em caixa",
      outCash: "Fora de caixa",
      inWallet: "Carteira da filial",
      pendingOutside: "Fora · pendente de revisão",
      empty: "Nenhum pagamento registrado neste período.",
      /* Quanto voltou. O total acima JÁ está líquido de estorno — sem esta
         linha o dono lê um total menor sem nenhuma explicação na folha. */
      reversed: "Devolvido ao cliente",
      reversedHint_one: "{{count}} estorno já abatido do total recebido acima.",
      reversedHint_other:
        "{{count}} estornos já abatidos do total recebido acima.",
      reversedNone: "Nenhum estorno no período.",
      grossHint:
        "Bruto do método, antes do estorno: {{value}}. A coluna Recebido já está líquida.",
    },
    gateway: {
      title: "Extrato do gateway",
      desc: "Quanto o provedor reteve, quanto sobra e quando o dinheiro cai na conta. Só entram cobranças já liquidadas — é o único conjunto cujo bruto bate com o faturamento por método.",
      charges: "Cobranças liquidadas",
      gross: "Bruto cobrado",
      fee: "Taxa retida",
      net: "Líquido a receber",
      feePercent: "Taxa média",
      feePercentHint:
        "Percentual sobre o bruto que já teve taxa informada, não sobre o bruto inteiro.",
      unreported: "Sem taxa informada",
      unreportedHint_one:
        "{{count}} cobrança liquidada ({{value}}) cujo provedor ainda não informou taxa nem líquido. O bruto dela entra no total; a taxa, não.",
      unreportedHint_other:
        "{{count}} cobranças liquidadas ({{value}}) cujo provedor ainda não informou taxa nem líquido. O bruto delas entra no total; a taxa, não.",
      byMethodTitle: "Por origem do dinheiro",
      byMethodDesc:
        "Cada linha bate contra o extrato de um provedor. Débito liquida em D+1 e crédito em D+30 — por isso não se somam.",
      settlementsTitle: "Previsto a receber",
      settlementsDesc:
        "Por data de repasse do provedor, no fuso da filial. Não é a data do pagamento: o cliente paga num dia e o dinheiro cai noutro.",
      settlementsEmpty:
        "Nenhum repasse com data informada pelo provedor neste período.",
      unscheduled: "Sem data de repasse",
      /* `charges` e não `count`: com `count` o i18next procuraria uma forma
         plural que esta chave não tem. */
      unscheduledHint:
        "{{charges}} liquidada(s), {{value}} líquido: o dinheiro já é da casa e o provedor ainda não prometeu o dia.",
      empty: "Nenhuma cobrança liquidada pelo gateway neste período.",
      notInformed: "não informado",
      notInformedHint:
        "O provedor ainda não informou este valor. Não é zero — zero afirmaria que não houve taxa.",
    },
    stuck: {
      title: "Dinheiro preso",
      desc: "Cobranças que exigem um humano. Independe do período escolhido: dinheiro parado não tem data.",
      noPermission:
        "Você não tem permissão para ver as cobranças presas. É a mesma chave de registrar pagamento.",
      empty:
        "Nada preso. Todo dinheiro que o provedor confirmou está registrado no razão.",
      emptyKind:
        'Nada nesta classe. As outras continuam com o que está preso — clique em "Tudo" para ver.',
      error:
        "Não foi possível ler as cobranças presas. Tente de novo em instantes.",
      loading: "Lendo as cobranças…",
      all: "Tudo",
      summaryCount_one: "{{count}} cobrança pede um humano agora.",
      summaryCount_other: "{{count}} cobranças pedem um humano agora.",
      summaryHint:
        "As contagens não se somam: uma cobrança com estorno interrompido cuja devolução também morreu aparece em duas.",
      more_one: "Mais {{count}} cobrança fora desta página.",
      more_other: "Mais {{count}} cobranças fora desta página.",
      focus: "Filtrado pelo alerta que você abriu.",
      clearFocus: "Ver tudo que está preso",
      kind: {
        TERMINAL_REVIEW: "Conferir na maquininha",
        TERMINAL_LATE_PAYMENT: "Pagamento após encerramento",
        SETTLE_BLOCKED: "Pago e não registrado",
        AMOUNT_UNVERIFIED: "Valor não conferido",
        REFUND_IN_FLIGHT: "Estorno em andamento",
        REFUND_DEAD_LETTER: "Devolução que não voltou",
        DISPUTE: "Contestação ou chargeback",
      },
      dispute: {
        open: "disputa aberta",
        consumed: "dinheiro já saiu",
      },
      why: {
        TERMINAL_REVIEW:
          "A maquininha pediu uma conferência humana antes de concluir a cobrança.",
        TERMINAL_LATE_PAYMENT:
          "O provedor encontrou pagamento depois do encerramento local. Nenhum lançamento automático foi feito.",
        SETTLE_BLOCKED:
          "O provedor confirmou o pagamento e o sistema recusou registrá-lo. O dinheiro está na conta do gateway e não está no razão.",
        AMOUNT_UNVERIFIED:
          "O provedor diz pago com centavos diferentes dos cobrados — ou sem centavos legíveis. Ninguém confere isso sozinho.",
        REFUND_IN_FLIGHT:
          "A devolução foi pedida e o desfecho no provedor ainda é desconhecido, ou já foi confirmado lá e ainda não foi compensado aqui.",
        REFUND_DEAD_LETTER:
          "A devolução precisa de revisão após esgotar as tentativas automáticas.",
        DISPUTE:
          "O cliente contestou o pagamento no Mercado Pago (disputa aberta: o valor pode ficar retido e voltar) ou o chargeback já foi consumado (o dinheiro saiu da conta e o razão recebeu um estorno forçado).",
      },
      action: {
        TERMINAL_REVIEW:
          "Abra Revisar maquininha e confira o aparelho e o comprovante.",
        TERMINAL_LATE_PAYMENT:
          "Confira o pagamento e escolha registrar na conta original ou solicitar devolução.",
        SETTLE_BLOCKED:
          "Destrave o que o sistema recusou (o motivo está na linha) e registre o pagamento na conta.",
        AMOUNT_UNVERIFIED:
          "Confira o valor no painel do provedor pelo ID da cobrança antes de registrar qualquer coisa.",
        REFUND_IN_FLIGHT:
          "Confira no provedor se o dinheiro já saiu. A próxima tentativa é automática.",
        REFUND_DEAD_LETTER:
          "Abra Revisar devolução e confira a cobrança no provedor antes de repetir ou encerrar a solicitação.",
        DISPUTE:
          "Responda no painel do Mercado Pago dentro do prazo, com os comprovantes do pedido. Não estorne por cima nem aceite pedido novo por esta cobrança. Runbook: docs/runbooks/chargeback.md.",
      },
      refund: {
        none: "—",
        attempts_one: "{{status}} · {{count}} tentativa",
        attempts_other: "{{status}} · {{count}} tentativas",
        status: {
          PENDING: "Na fila",
          PROCESSING: "Em processamento",
          RETRYING: "Retentando",
          SUCCEEDED: "Concluída",
          DEAD_LETTER: "Morta",
        },
        outcome: {
          REFUNDED: "Devolvido",
          NOT_CAPTURED: "Nada a devolver",
        },
        nextAttempt: "Próxima tentativa em {{when}}",
        lastError: "Último erro: {{code}}",
        deadLetteredAt: "Morreu em {{when}}",
        providerRefunded: "Provedor devolveu {{value}}",
      },
      linked: {
        bill: "Conta",
        split: "Parte da conta",
        ticket: "Pedido do link",
        none: "Sem vínculo",
      },
      noProviderId: "Sem ID no provedor",
      noReason: "Sem motivo registrado",
    },
    products: {
      empty: "Nenhuma venda de produto neste período.",
    },
    cash: {
      closedCount: "Caixas fechados",
      withdrawals: "Sangrias",
      positiveDiff: "Dif. positiva",
      negativeDiff: "Dif. negativa",
      empty: "Nenhum caixa fechado neste período.",
    },
    tables: {
      empty: "Nenhuma sessão fechada neste período.",
    },
    production: {
      created: "Criados no período",
      delivered: "Destes, entregues no período",
      avgPrep: "Preparo (início até pronto)",
      avgToDeliver: "Criação até entrega",
      noSample: "Sem amostra",
      samples: "{{count}} amostras · {{excluded}} sem tempo concluído",
      // Pronto pelo tempo (R4-3): confirmados na Tela de Tudo, fora da média.
      onTudo: "Confirmados na Tela de Tudo",
      onTudoHint: "Fora da média de preparo",
      onTudoHintEarly_one: "Fora da média · {{count}} marcado antes",
      onTudoHintEarly_other: "Fora da média · {{count}} marcados antes",
      empty: "Nenhum ticket de produção neste período.",
    },
    inventory: {
      cmv: "CMV (consumo)",
      losses: "Perdas",
      purchases: "Compras",
      consumptionSection: "Consumo por ingrediente",
      empty: "Nenhum consumo registrado neste período.",
    },
    customers: {
      empty: "Nenhum cliente atendido neste período.",
    },
    reservations: {
      total: "Reservas",
      confirmed: "Confirmadas",
      seated: "Sentadas",
      cancelled: "Canceladas",
      noShow: "No-show",
      conversion: "Conversão",
      noShowRate: "Taxa no-show",
    },
  },
  impact: {
    kicker: "Cockpit de impacto",
    title: "O que mudou na operação",
    introPrefix:
      "Oito indicadores comparados com os {{days}} dias anteriores, respeitando",
    qualityScoreAria: "Qualidade média {{score}} de 100",
    qualityAverage: "qualidade média",
    summaryAria: "Resumo da comparação",
    summary: {
      improved: "melhoraram",
      worsened: "pioraram",
      stable: "estáveis",
      noSample: "sem amostra",
    },
    honestyAria: "Limite de interpretação",
    honestyTitle: "Leitura honesta do impacto",
    partialAria: "Janela parcial comparável",
    partialTitle: "Período atual ainda em andamento",
    partialBody:
      "Para evitar viés, a baseline foi cortada no mesmo tempo decorrido: atual até {{current}} e baseline até {{baseline}}.",
    footer:
      "Janela atual: {{from}} a {{to}} · baseline: {{baselineFrom}} a {{baselineTo}} · atualizado {{updated}}",
    qualityOk: "Cobertura e amostra adequadas.",
    quality: {
      excellent: "Excelente",
      good: "Boa",
      limited: "Limitada",
      insufficient: "Insuficiente",
    },
    card: {
      baseline: "baseline",
      coverage: "cobertura",
      sample: "amostra",
      drilldown: "Ver cálculo e evidências",
      formula: "Fórmula",
      attribution: "Atribuição",
      numeratorDenominator: "Numerador / denominador",
      evidenceAria: "Evidências do cálculo",
      breakdown: "Detalhamento",
    },
    units: {
      noSample: "Sem amostra",
      ingredients_one: "{{value}} ingrediente",
      ingredients_other: "{{value}} ingredientes",
    },
    direction: {
      improved: "melhorou",
      worsened: "piorou",
      stable: "estável",
    },
    attribution: {
      directOperational: "observação operacional direta",
      directFinancial: "observação financeira direta",
      pointInTime: "fotografia do estado atual",
      exposureFunnel: "funil de exposição",
      humanFeedbackOnly: "somente feedback humano",
      observationalHeuristic: "estimativa observacional, não causal",
    },
    evidence: {
      dueDeadlines: "Prazos vencidos",
      breachedDeadlines: "Prazos violados",
      closedSessions: "Sessões encerradas",
      p50Minutes: "P50",
      p95Minutes: "P95",
      activeIngredients: "Ingredientes ativos",
      stockoutIngredients: "Em ruptura",
      sentOrders: "Pedidos enviados",
      cancelledOrders: "Cancelados",
      cancellationReasonCoverage: "Motivos preenchidos",
      closedRegisters: "Caixas fechados",
      reconciledRegisters: "Caixas conciliados",
      expectedCashCents: "Esperado",
      absoluteDivergenceCents: "Divergência absoluta",
      signedDivergenceCents: "Saldo da divergência",
      deliveredOrders: "Entregas concluídas",
      promisedOrders: "Com promessa",
      frozenPromiseCoverage: "Promessa congelada",
      p50DelayMinutes: "Atraso P50",
      p95DelayMinutes: "Atraso P95",
      eligibleExposures: "Elegíveis",
      exposedRecommendations: "Expostas",
      decidedRecommendations: "Com decisão",
      feedbackDecisions: "Feedbacks decididos",
      acceptedRecommendations: "Aceitas",
      grossEstimatedValueCents: "Valor bruto estimado",
      recordedAiCostCents: "Custo de IA registrado",
      estimatedNetValueCents: "Valor líquido estimado",
      observedOutcomes: "Desfechos observados",
      resolvedOutcomes: "Desfechos resolvidos",
      estimatedMinutesProtected: "Minutos estimados protegidos",
      averageTicketCents: "Ticket médio observado",
    },
  },
};

export default ptBRReports;
export type ReportsResource = typeof ptBRReports;
