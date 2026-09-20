/** Portugues (Brasil) - idioma base. As chaves sao compartilhadas com en-US. */
const ptBR = {
  nav: {
    group: {
      operation: "Operação",
      management: "Gestão",
      system: "Sistema",
    },
    overview: {
      label: "Visão geral",
      desc: "Resumo da operação",
    },
    floor: {
      label: "Mapa do salão",
      desc: "Mesas em tempo real",
    },
    tables: {
      label: "Mesas",
      desc: "Atendimentos e sessões",
    },
    kitchen: {
      label: "Cozinha",
      desc: "Fila de preparo",
    },
    bar: {
      label: "Bar",
      desc: "Fila do bar",
    },
    sell: {
      label: "Vender",
      desc: "Venda rápida, sem mesa",
    },
    orders: {
      label: "Pedidos",
      desc: "Pedidos da filial",
    },
    billing: {
      label: "Conta",
      desc: "Fechamento externo",
    },
    cash: {
      label: "Caixa",
      desc: "Turnos e conferência",
    },
    menu: {
      label: "Cardápio",
      desc: "Produtos e disponibilidade",
    },
    inventory: {
      label: "Estoque",
      desc: "Insumos, compras e custos",
    },
    customers: {
      label: "Clientes",
      desc: "Histórico e preferências",
    },
    reservations: {
      label: "Reservas",
      desc: "Agenda e espera",
    },
    alerts: {
      label: "Central operacional",
      desc: "Alertas e prioridades",
    },
    reports: {
      label: "Relatórios",
      desc: "Vendas, caixa e desempenho",
    },
    integrations: {
      label: "Integrações",
      desc: "PDV, fiscal e qualidade de dados",
    },
    onboarding: {
      label: "Implantação",
      desc: "Checklist de go-live",
    },
    delivery: {
      label: "Rotas & Entregas",
      desc: "Mapa vivo + rota da IA",
    },
    /*
     * "IA operacional / Insights e sugestões" nomeava a TECNOLOGIA e prometia
     * um gênero de conteúdo. Quem entra aqui não está procurando insight: está
     * procurando o que fazer no turno que está correndo agora.
     */
    ai: {
      label: "Comando do turno",
      desc: "O que precisa de você agora",
    },
    settings: {
      label: "Configurações",
      desc: "Filial e sistema",
    },
    help: {
      label: "Central de Ajuda",
      desc: "Guias por tela e ação",
    },
    platform: "Plataforma",
    logout: "Sair",
    refresh: "Atualizar",
    realtimeActive: "Tempo real ativo",
    realtimeConnecting: "Conectando…",
    realtimeOffline: "Sem tempo real",
  },

  /*
   * VOCABULÁRIO DAS AÇÕES DA IA — a única parte de `shift` que vive no núcleo.
   *
   * O resto do namespace mora em `parts/pt-BR.brain.ts`, atrás da fronteira
   * lazy da rota de IA. Estes cinco rótulos não podem: eles também nomeiam os
   * botões do cartão de ações do MAPA DO SALÃO, que é outra rota e não carrega
   * aquela parte. Deixados lá, o salão renderizava a chave crua.
   *
   * Cada frase descreve a ação concreta que o executor do servidor cumpre
   * (`core-ai/actions/action.service.ts`) — nunca um "Aplicar" genérico, que
   * não diz o que muda nem onde.
   */
  shift: {
    action: {
      requestBill: "Levar a conta à mesa",
      markClean: "Liberar a mesa",
      prioritize: "Priorizar o pedido na cozinha",
      pauseItem: "Pausar o item no cardápio",
      purchaseDraft: "Preparar pedido de compra",
      acknowledge: "Confirmar que vou agir",
      openContext: "Ver no contexto",
      generic: "Aplicar a ação proposta",
    },
  },

  common: {
    back: "Voltar",
    moneyInput: {
      empty: "Informe um valor monetário.",
      negative: "O valor não pode ser negativo.",
      fraction: "Use no máximo as casas decimais da moeda da filial.",
      range: "O valor excede o limite permitido.",
      format: "Use o formato monetário configurado para esta filial.",
    },
    save: "Salvar alterações",
    saving: "Salvando…",
    /** Tira da tela um estado de erro que o operador já leu. */
    dismiss: "Dispensar",
    discard: "Descartar",
    unsavedChanges: "Alterações não salvas",
    loading: "Carregando…",
    accessRestricted: "Acesso restrito",
    section: "Área",
    retry: "Tentar novamente",
  },
  /**
   * Tela 403 por seção (SectionAccessDenied). Uma mensagem por razão da
   * decisão: "permission" reaproveita o título comum "Acesso restrito" e só
   * tem corpo próprio; "capability" e "profile" dizem explicitamente que NÃO
   * é falta de permissão do usuário, porque não é.
   */
  sectionAccess: {
    permission: {
      body: "Você não tem permissão para acessar esta área.",
    },
    capability: {
      title: "Recurso não habilitado",
      body: "Este módulo está desativado neste ambiente. Não é falta de permissão do seu usuário.",
    },
    profile: {
      title: "Fora da sua visão de operação",
      body: "Esta área não faz parte da sua visão de operação atual. Não é falta de permissão do seu usuário.",
    },
  },
  supportSession: {
    bannerLabel: "Sessão de leitura de suporte",
    readOnlyTitle: "Leitura de suporte ativa",
    subject: "Visualizando {{name}} ({{email}}) · ticket {{ticket}}",
    stopping: "Encerrando…",
    stop: "Encerrar acesso de suporte",
    stopError: "Não foi possível encerrar o acesso de suporte.",
  },
  safeError: {
    eyebrow: "Restaurant OS · modo seguro",
    title: "Esta tela encontrou uma falha",
    body: "O conteúdo foi interrompido antes de executar novas ações. Dados já confirmados no servidor permanecem preservados; revise rascunhos locais depois de tentar novamente.",
    retry: "Tentar novamente",
    help: "Abrir ajuda e suporte",
    version: "Versão",
    reference: "Referência",
    localBuild: "build local",
  },
  remoteData: {
    retrying: "Atualizando…",
    loading: "Carregando dados…",
    loadingBody: "Aguardando uma resposta confirmada do servidor.",
    unavailable: "Dados indisponíveis agora",
    failed: "Não foi possível carregar os dados",
    unavailableBody: "A tela não vai substituir a falha por valores vazios.",
    failedBody:
      "Nenhum resultado foi confirmado; revise o acesso ou tente novamente.",
    offlineStale: "Sem rede — exibindo o último dado conhecido",
    staleRefetch: "Atualização pendente — dado anterior preservado",
    lastUpdated: "Última confirmação: {{timestamp}}.",
    lastUpdatedUnknown: "O horário da última confirmação não está disponível.",
    authorityBlocked:
      "Comandos ficam bloqueados até a autoridade ser confirmada.",
    // 403 como estado: nomeia a falta de permissão e diz quem destrava. Nunca
    // vem com "tentar de novo" — repetir não devolve acesso.
    forbidden: "Você não tem permissão para ver esta área",
    forbiddenBody:
      "Não é falha do sistema: o seu cargo não inclui este acesso. Peça a quem administra a conta para revisar as permissões.",
  },
  help: {
    open: "Ajuda",
    openAria: "Abrir ajuda desta tela",
    close: "Fechar ajuda",
    drawerTitle: "Ajuda desta tela",
    drawerDescription: "Referências ligadas ao contexto atual.",
    openFull: "Abrir Central de Ajuda",
    searchLabel: "Buscar na ajuda",
    searchPlaceholder: "Busque por função, tela ou ação…",
    results: "Resultados",
    resultCount_one: "{{count}} resultado",
    resultCount_other: "{{count}} resultados",
    noResults: "Nenhuma referência encontrada",
    noResultsDetail: "Tente outro termo ou procure pelo nome da tela.",
    noContext: "Ajuda contextual ainda não mapeada",
    noContextDetail: "Use a busca para consultar a linha de base disponível.",
    // Uma linha discreta, e so nas paginas sem passo a passo. O aviso anterior
    // ("Conteúdo estrutural — revisão pendente") aparecia em TODAS, com cor de
    // perigo, falando do fluxo editorial interno para quem so queria saber
    // como se transfere uma mesa.
    noProcedureYet:
      "Esta área ainda não tem passo a passo escrito. Abaixo está a referência real de telas, ações e permissões desta tela.",
    hasProcedures_one: "{{count}} procedimento passo a passo",
    hasProcedures_other: "{{count}} procedimentos passo a passo",
    actions: "Ações identificadas",
    procedures: "Como fazer",
    stepCount_one: "{{count}} passo",
    stepCount_other: "{{count}} passos",
    preconditions: "Antes de começar",
    outcome: "Resultado:",
    troubleshooting: "Se der errado",
    kicker: "Catálogo compartilhado",
    title: "Central de Ajuda",
    subtitle:
      "Como se faz cada tarefa do dia, com o que conferir em cada passo e o que fazer quando dá errado.",
    categoriesAria: "Filtrar ajuda por área",
    categories: {
      all: "Tudo",
      dashboard: "Operação",
      waiter: "Garçom",
      kds: "KDS",
      platform: "Plataforma",
      auth: "Acesso",
    },
    catalog: "Catálogo",
    openModule: "Abrir módulo",
  },
  sell: {
    searchPlaceholder: "Buscar produto",
    loading: "Carregando produtos…",
    noProducts: "Nenhum produto disponível no cardápio.",
    cartAria: "Itens da venda",
    customerOptional: "Cliente (opcional)",
    customerPlaceholder: "Nome de quem está comprando",
    itemCount_one: "{{count}} item",
    itemCount_other: "{{count}} itens",
    register: "Registrar venda",
    registering: "Registrando…",
    registered: "Venda {{code}} registrada",
    failed: "Não foi possível registrar a venda.",
    increase: "Adicionar mais um de {{name}}",
    decrease: "Remover um de {{name}}",
    remove: "Remover {{name}}",
    unavailableCart:
      "{{name}} está indisponível. Remova o item ou escolha outro produto.",
    needsChoice: "Escolher",
    cart: "Sacola",
    cartEmpty: "Toque num produto para começar a venda.",
    allCategories: "Todos",
    uncategorized: "Sem categoria",
    categoriesAria: "Categorias",
    clearCart: "Limpar sacola",
    noProductsInCategory: "Nenhum produto nesta categoria.",
    total: "Total",
    each: "{{price}} cada",
    receive: {
      aria: "Receber a venda",
      title: "Venda {{code}}",
      remaining: "Falta receber {{amount}}",
      settled: "Recebida",
      doneHint: "Conta fechada. Toque num produto para começar a próxima.",
      noPermission:
        "A venda foi registrada e a conta está aberta. Receber exige a permissão de registrar pagamento — o dinheiro pode ser recebido na Conta ou no Caixa.",
      owedChip: "Venda {{code}} · falta {{amount}}",
      noBill: "Esta venda não trouxe a conta; receba pela Conta ou pelo Caixa.",
      failed: "Não foi possível registrar o recebimento.",
      wallet: {
        title: "Não há caixa aberto",
        body: "Diga por que está recebendo assim mesmo: o valor fica na carteira da filial até a gerência conciliar.",
        reasonLabel: "Motivo",
        reasonPlaceholder: "Ex.: caixa ainda não aberto no turno",
        cancel: "Cancelar",
        confirm: "Guardar na carteira",
      },
    },
  },
  waiter: {
    common: {
      table: "Mesa {{code}}",
      seats_one: "{{count}} lugar",
      seats_other: "{{count}} lugares",
      items_one: "{{count}} item",
      items_other: "{{count}} itens",
      itemFallback: "Item",
      notes: "Obs: {{notes}}",
      waitMinutes_one: "há {{count}} min",
      waitMinutes_other: "há {{count}} min",
      confidence: "confiança {{value}}%",
    },
  },
  kds: {
    // Rótulos da FILA OFFLINE do passe. Eles aparecem no aviso do que ficou
    // preso, então nomeiam a AÇÃO que o cozinheiro fez — não a rota técnica:
    // quem lê está com a comanda na mão, não com o código aberto.
    offline: {
      ticketStart: "Iniciar preparo",
      ticketReady: "Marcar como pronto",
      itemReady: "Item pronto",
      ticketDeliver: "Entregar",
      invalidPayload: "Ação guardada em formato inválido",
      held: "Sem conexão — o toque ficou guardado e será enviado sozinho.",
      pending_one: "{{count}} ação guardada",
      pending_other: "{{count}} ações guardadas",
      dropped_one:
        "{{count}} ação não pôde ser enviada. Refaça o toque no cartão.",
      dropped_other:
        "{{count}} ações não puderam ser enviadas. Refaça os toques nos cartões.",
    },
    pulse: {
      kitchen: "Pulso da cozinha",
      bar: "Pulso do bar",
      lateHeadline_one: "{{count}} ticket fora do tempo",
      lateHeadline_other: "{{count}} tickets fora do tempo",
      lateDetail:
        "A fila foi ordenada por urgência. Ataque os atrasos antes de puxar novos tickets.",
      readyHeadline_one: "{{count}} pedido aguardando saída",
      readyHeadline_other: "{{count}} pedidos aguardando saída",
      readyDetail:
        "Libere a expedição para evitar perda de temperatura e acúmulo na passarela.",
      steadyHeadline: "Fluxo dentro do ritmo esperado",
      steadyDetail:
        "{{preparing}} em preparo · média de {{average}} min no turno atual.",
      calmHeadline: "Linha pronta para o próximo pedido",
      calmDetail: "Nenhum ticket ativo neste momento.",
    },
    flow: {
      aria: "Fluxo dos tickets",
      open: "Entrada",
      preparing: "Produção",
      ready: "Expedição",
    },
    board: {
      sessionExpired: "Sua sessão expirou. Entre novamente.",
      // Pendentes restaurados depois de recarregar (kds-pending.ts): o que
      // venceu na carência foi enviado; o que passou dela precisa de novo toque.
      pendingRestored_one:
        "{{count}} conclusão confirmada antes de recarregar foi enviada agora.",
      pendingRestored_other:
        "{{count}} conclusões confirmadas antes de recarregar foram enviadas agora.",
      pendingExpired_one:
        "{{count}} conclusão confirmada antes de recarregar não foi enviada: passou muito tempo. Refaça o toque no cartão.",
      pendingExpired_other:
        "{{count}} conclusões confirmadas antes de recarregar não foram enviadas: passou muito tempo. Refaça os toques nos cartões.",
      // Comando bloqueado porque a fila na tela não é autoritativa (dado
      // parado, falha de carga). Antes isto era `remoteData.authorityRequired`,
      // chave que não existe em catálogo nenhum: o operador lia o defaultValue
      // do componente, e ele estava com os acentos corrompidos.
      authorityQueue:
        "Atualize a fila antes de alterar uma comanda de produção.",
      authorityChannel:
        "Atualize a fila antes de avisar o canal sobre este pedido.",
      pinnedStationMissing:
        'A praça "{{station}}" não aparece nas comandas desta fila. Confira o endereço deste monitor ou veja todas as praças.',
      pinnedStationRelease: "Ver todas as praças",
      pinnedStationLocked:
        "A praça deste monitor está travada pelo endereço (?station=) e não entra no limpar filtros.",
      delivered: "{{table}} entregue",
      deliveryConfirmed: "Entrega confirmada",
      closeMessage: "Fechar mensagem",
      aria: "Fila de preparo da cozinha",
      ariaBar: "Fila de preparo do bar",
      controlsAria: "Controles da fila",
      demo: "Demonstração",
      demoBanner:
        "Demonstração com pedidos fictícios — a fila real continua intacta.",
      demoExit: "Sair da demonstração",
    },
    toolbar: {
      live: "Ao vivo",
      reconnecting: "Reconectando",
      activeTickets_one: "{{count}} ticket ativo",
      activeTickets_other: "{{count}} tickets ativos",
      refresh: "Atualizar fila",
      exitFullscreen: "Sair da tela cheia",
      enterFullscreen: "Abrir em tela cheia",
      filterStatus: "Filtrar por status",
      all: "Todos",
      filterStation: "Filtrar por estação",
      allStations: "Todas as estações",
      sortTickets: "Ordenar tickets",
      sortPriority: "Prioridade",
      sortOldest: "Mais antigos",
      sortTable: "Mesa",
      viewMode: "Modo de visualização",
      byStatus: "Colunas por status",
      byStation: "Colunas por estação",
      density: "Densidade",
      comfortableTitle: "Modo confortável (cards maiores)",
      comfortable: "Modo confortável",
      compactTitle: "Modo compacto (mais tickets na tela)",
      compact: "Modo compacto",
    },
    metrics: {
      pressure: "Pressão",
      pressureLevel: {
        low: "Baixa",
        medium: "Média",
        high: "Alta",
        critical: "Crítica",
      },
      pressureTitle:
        "Fila ativa: {{active}} · Atrasados: {{late}} · Média: {{average}} min",
      summaryAria: "Resumo da produção",
      open: "Abertos",
      preparing: "Em preparo",
      ready: "Prontos",
      late: "Atrasados",
      average: "Tempo médio",
      averageValue: "{{minutes}} min",
      filterTitle: "Filtrar: {{label}}",
    },
    empty: {
      forbiddenTitle: "Acesso restrito",
      forbiddenBody: "Seu perfil não pode visualizar esta fila de produção.",
      noBranchTitle: "Sem filial ativa",
      noBranchBody:
        "Esta sessão não está vinculada a uma filial, então não existe fila de produção para exibir. Entre com um usuário da filial para abrir o KDS.",
      filteredTitle: "Nenhum ticket neste filtro",
      filteredBody: "Ajuste o status ou a estação para ver outros preparos.",
      kitchenClear: "Cozinha em dia",
      barClear: "Bar em dia",
      clearBody:
        "Fila limpa. Novos pedidos entram aqui automaticamente e já começam o preparo.",
      soundOn: "Som ligado",
      soundOff: "Som desligado",
    },
    ticket: {
      prepBarAria: "Tempo de preparo de {{table}}",
      overdueValue: "Prazo de {{minutes}} minutos excedido",
      progressValue: "{{elapsed}} de {{minutes}} minutos",
      overdueTitle: "Passou do tempo de preparo ({{minutes}} min)",
      prepTitle: "Preparo: {{minutes}} min",
      openDetails: "Abrir detalhes de {{table}}",
      orderCode: "Pedido #{{code}}",
      noStation: "Sem estação",
      items_one: "{{count}} item",
      items_other: "{{count}} itens",
      priority: "Prioridade {{level}}",
      noItems: "Itens não disponíveis.",
      itemReady: "Item pronto",
      markReady: "Marcar item como pronto",
      itemFallback: "Item {{id}}",
      notes: "Obs: {{notes}}",
      print: "Imprimir comanda",
      noPermission: "Seu perfil não tem permissão para esta ação.",
      updating: "Atualizando...",
    },
    panel: {
      aria: "Detalhe do ticket",
      close: "Fechar painel",
      received: "Recebido",
      preparing: "Em preparo",
      ready: "Pronto",
      delivered: "Entregue",
      markReady: "Marcar item pronto",
    },
    column: {
      empty: "Fila vazia",
      avg: "média {{minutes}} min",
      more_one: "+{{count}} nesta coluna",
      more_other: "+{{count}} nesta coluna",
      moreHint: "Mostrar os próximos desta coluna",
      backToStart: "Voltar ao início",
    },
    ranking: {
      aria: "Fila priorizada",
      title: "Fila inteligente",
      subtitle: "prioridade explicável",
      itemFallback: "Item",
      waiting: "esperando {{minutes}}min",
    },
    risk: {
      level: {
        normal: "Normal",
        attention: "Atenção",
        overload: "Sobrecarga",
        critical: "Crítico",
      },
      title: "p50 {{p50}} · p95 {{p95}} · p99 {{p99}} (amostra {{sample}})",
      preparing: "{{n}} em preparo",
      late: "{{n}} atrasados",
      breached: "{{n}} estourados",
      p95: "p95 {{value}}",
    },
    actions: {
      start: "Iniciar preparo",
      ready: "Marcar pronto",
      deliver: "Entregar",
    },
    table: {
      delivery: "Entrega",
      takeaway: "Retirada",
      counter: "Balcão",
      code: "Mesa {{code}}",
      none: "Sem mesa",
    },
    errors: {
      update: "Não foi possível atualizar o ticket.",
      notFound: "Ticket não encontrado. Atualize a fila.",
      stateChanged:
        "O ticket já mudou de estado. Atualize a fila e tente novamente.",
      permission: "Você não tem permissão para executar esta ação.",
      unavailable: "A produção não respondeu. Tente novamente em instantes.",
      channelOrder:
        "Pedido de canal: o passe vai até Pronto. A saída é pelo despacho, pela Central de Rotas ou pelo iFood.",
    },
    // ---- KDS (novo quadro dual-mode da cozinha) ----------------------------
    mode: {
      open: "Abrir modo cozinha",
    },
    kiosk: {
      brand: "MaWall KDS",
      queueKitchen: "Cozinha",
      queueBar: "Bar",
      station: "Estação",
      countersAria: "Contadores da fila",
      exit: "Sair da tela cheia",
      exitConfirm:
        "Há conclusões aguardando confirmação. Sair mesmo assim descarta o desfazer.",
      tapFullscreen: "Tocar para tela cheia",
    },
    filterbar: {
      all: "Todos",
      new: "Novos",
      preparing: "Em preparo",
      ready: "Prontos",
      late: "Atrasados",
      allStations: "Todas as estações",
      stationAria: "Estação",
      filters: "Filtros",
      filtersCount: "Filtros · {{count}}",
      originTitle: "Origem",
      flagsTitle: "Prioridade",
      flagPriority: "Prioritário",
      flagAllergy: "Alergia",
      flagLate: "Atrasado",
      flagChanged: "Alterado",
      clear: "Limpar filtros",
      done: "Aplicar",
    },
    views: {
      aria: "Visualização dos pedidos",
      focus: "Foco",
      flow: "Fluxo",
      stations: "Estações",
      grid: "Grade",
      pass: "Passe",
      gridTitle: "Todos os tickets",
    },
    focus: {
      now: "Agora",
      next: "A seguir",
      queue: "Fila",
      pass: "No passe",
      passEmpty: "Nada aguardando saída.",
      clearBody: "Novos pedidos entram aqui e já começam o preparo.",
      stateOpen: "novo",
      statePreparing: "em preparo",
      stateReady: "pronto",
      ringAria: "Andamento do preparo: {{percent}}%",
      fuseAria: "Tempo até o prazo",
      readyFor: "pronto há {{time}}",
      itemsCount_one: "{{count}} item",
      itemsCount_other: "{{count}} itens",
      queueAria: "Fila de preparo por prazo",
      passAria: "Pedidos prontos aguardando saída",
      countOf: "{{visible}} de {{total}}",
      queueMore_one: "+{{count}} na fila",
      queueMore_other: "+{{count}} na fila",
      queueMoreHint: "Ver a fila inteira no Fluxo",
      passMore_one: "+{{count}} no passe",
      passMore_other: "+{{count}} no passe",
      passMoreHint: "Ver todos no Passe",
      moreItems_one: "+{{count}} item",
      moreItems_other: "+{{count}} itens",
      nowMoreItems_one: "+{{count}} item neste pedido",
      nowMoreItems_other: "+{{count}} itens neste pedido",
    },
    press: {
      low: "Pressão baixa",
      medium: "Pressão média",
      high: "Pressão alta",
      critical: "Pressão crítica",
      items_one: "{{count}} item",
      items_other: "{{count}} itens",
      expand: "Ver o que causa a pressão",
      title: "Pressão da cozinha",
      summary:
        "{{items}} itens ativos · {{late}} atrasados · {{near}} próximos do prazo.",
      noStations: "Nenhuma praça com preparo ativo.",
      stationDetail: "{{items}} itens · {{late}} atrasados",
    },
    conn: {
      demo: "Demonstração",
      live: "Tempo real ativo",
      // ESTES DOIS TEXTOS MENTIAM, e a mentira era cara. Diziam "pedidos
      // preservados" e "fila preservada" para o cozinheiro — mas o KDS NAO tem
      // fila offline: cada toque (iniciar, pronto, entregar, passe por item) e
      // um fetch direto que, sem rede, morre num toast. Quem lia "fila
      // preservada" continuava batendo nos cartoes acreditando que o trabalho
      // seria enviado depois, e ele nao era. Uma tela que promete durabilidade
      // que nao tem e pior que uma tela que admite estar offline.
      // A fila de verdade e trabalho em aberto (o kernel @restaurant-os/
      // offline-sync existe, mas so o modo garcom o instancia); ate ela chegar,
      // o texto diz o que e verdade hoje.
      reconnecting: "Reconectando · o painel segue na tela",
      offline: "Sem conexão · nada é salvo agora",
      stale: "Última atualização há {{minutes}} min",
    },
    snd: {
      title: "Som da cozinha",
      enabled: "Sons ligados",
      volume: "Volume",
      mute10: "Silenciar 10 min",
      test: "Testar som",
      mutedUntil: "Silenciado até {{time}}",
      blocked: "Ative o som para receber alertas da cozinha (toque aqui).",
      disabledBySettings: "O som está desligado nas Configurações → Alertas.",
    },
    sinapse: {
      aria: "Recomendações da Sinapse",
      dismiss: "Dispensar recomendação",
      item: "item",
      ranked: "Priorize {{product}} — {{minutes}} min além do prazo.",
      overload:
        "{{station}} em {{percent}}% — risco de atraso em ~{{minutes}} min.",
      reorder: "Inicie {{first}} antes de {{second}} para evitar dois atrasos.",
      idle: "{{station}} está livre — antecipe os itens do {{code}}.",
    },
    card: {
      aria: "Pedido {{code}} · {{table}}",
      start: "Iniciar preparo",
      ready: "Marcar pronto",
      deliver: "Entregue ao salão",
      /*
       * O passe NÃO conclui pedido de canal (homologação do iFood, 11/09/2026).
       * Retirada e entrega sem corrida da loja trocam só o rótulo do botão; o
       * resto vira a faixa que diz o que falta, no lugar dele.
       */
      pickedUp: "Retirado pelo cliente",
      handedOff: "Entregue ao cliente",
      awaitDispatch: "Pronto · aguardando despacho",
      awaitCourier: "Pronto · o entregador do iFood coleta",
      awaitPartner: "Pronto · o iFood conclui",
      undoReady: "Desfazer ({{seconds}}s)",
      undoDeliver: "Desfazer entrega ({{seconds}}s)",
      // Faixa do pendente: diz O QUE foi aceito e quando vai ao servidor.
      pendingReady: "Pronto confirmado — envia em {{seconds}}s",
      pendingDeliver: "Entrega confirmada — envia em {{seconds}}s",
      priority: "Pedido prioritário",
      priorityShort: "Prioridade",
      changed: "Item alterado após envio",
      cancelledItem: "Cancelado",
      stationsProgress: "{{done}} de {{total}} praças",
      deadlineAt: "Prazo: {{time}}",
      doneAt: "Concluído {{time}}",
      remaining: "Faltam {{time}}",
      overdueBy: "Atrasado {{time}}",
      timerAria: "Aberto há {{elapsed}} · {{state}}",
      demoDisabled: "Ações desabilitadas na demonstração.",
      origin: {
        hall: "Salão",
        counter: "Balcão",
        delivery: "Delivery",
        takeaway: "Retirada",
      },
      /*
       * DE ONDE O PEDIDO VEIO, e não só por qual canal ele sai. O rótulo de
       * cima ("Delivery") diz como a comida chega ao cliente; este diz quem
       * vendeu. Um delivery do balcão e um delivery do iFood têm o mesmo canal
       * e consequências diferentes na cozinha.
       */
      source: {
        publicLink: "Link da loja",
        ifood: "iFood",
      },
      sourceTitle: "Origem do pedido",
    },
    pass: {
      emptyTitle: "Passe vazio",
      emptyBody: "Pedidos em montagem aparecem aqui por praça.",
      waiting: "Aguardando {{stations}}",
      complete: "Pedido completo",
      release: "Liberar para o salão",
      undoRelease: "Desfazer liberação",
      channelReady: "Avisar o iFood",
      channelReadySending: "Avisando…",
      channelReadyDone: "iFood avisado",
    },
    calm: {
      body: "Nenhum pedido aguardando preparo.",
      lastDone: "Último pedido concluído às {{time}}",
      viewHistory: "Ver histórico",
      kioskTitle: "Linha livre",
      kioskBody: "Novo pedido entra automaticamente.",
    },
    hist: {
      title: "Concluídos recentemente",
      open: "Histórico",
      close: "Fechar histórico",
      description:
        "Os últimos pedidos entregues desta fila. O histórico não se mistura à fila ativa.",
      loading: "Carregando histórico…",
      empty: "Nenhum pedido concluído neste turno ainda.",
      order: "Pedido",
      origin: "Origem",
      totalTime: "Tempo total",
      deliveredAt: "Horário",
      owner: "Responsável",
      notes: "Ocorrências",
      wasLate: "Fora do prazo",
      onTime: "No prazo",
      statDelivered: "Entregues",
      statLate: "Fora do prazo",
      statAverage: "Tempo médio",
      totalTimeShort: "tempo total",
    },
    keys: {
      title: "Atalhos do KDS",
      station: "Selecionar estação",
      next: "Próximo ticket",
      spaceKey: "Espaço",
      action: "Executar ação principal do ticket selecionado",
      fullscreen: "Modo cozinha / sair",
      sound: "Ligar ou silenciar o som",
      refresh: "Atualizar a fila",
      help: "Abrir esta ajuda",
    },
  },
  floor: {
    studio: {
      editClassic: "Editar mapa atual",
      classic: "Mapa atual",
      threeD: "Salão 3D",
      switchLabel: "Visualização do mapa",
      customize: "Personalizar",
      customizeSalon: "Personalizar salão 3D",
      closeNotice: "Fechar aviso do salão 3D",
      close: "Fechar",
      unavailable:
        "A visão 3D ficou indisponível neste dispositivo. O mapa atual está pronto para continuar o atendimento.",
      loadError: "O salão 3D não pôde ser carregado.",
      loadHint:
        "Confira a conexão e tente novamente. Você pode continuar atendendo pelo mapa atual.",
      back: "Voltar ao mapa atual",
      retry: "Tentar novamente",
      loading: "Preparando seu salão 3D…",
    },
    common: {
      table: "Mesa {{code}}",
      mainArea: "Salão principal",
      defaultLayout: "Layout principal",
      people_one: "{{count}} pessoa",
      people_other: "{{count}} pessoas",
      seats_one: "{{count}} lugar",
      seats_other: "{{count}} lugares",
      peopleLabel: "Pessoas",
      timeLabel: "Tempo",
      billLabel: "Conta",
      freeLabel: "Livre",
      openService: "Abrir mesa",
      objectFallback: "Objeto",
    },
    status: {
      available: "Livre",
      occupied: "Ocupada",
      waitingService: "Chamando",
      orderInProgress: "Em preparo",
      waitingPayment: "Pagamento",
      dirty: "Suja",
      blocked: "Bloqueada",
    },
    legend: {
      available: "Disponível",
      occupied: "Ocupada",
      preparing: "Em preparo",
      payment: "Pagamento",
      dirty: "Suja",
      blocked: "Bloqueada",
    },
    risk: {
      calm: "Fluxo normal",
      attention: "Atenção {{score}}%",
    },
    objectType: {
      wall: "Parede",
      divider: "Divisória",
      door: "Porta",
      window: "Janela",
      bar: "Bar",
      kitchen: "Cozinha",
      cashier: "Caixa",
      bathroom: "Banheiro",
      plant: "Planta",
      sofa: "Sofá",
      area: "Área",
      text: "Texto",
      identification: "Identificação",
      entrance: "Entrada",
      exit: "Saída",
      salonObject: "Objeto do salão",
      pillar: "Pilar",
      pass: "Passe",
      reception: "Recepção",
      waitingArea: "Área de espera",
      decoration: "Decoração",
    },
    strip: {
      occupancy: "Ocupação",
      people: "Pessoas",
      waiting: "Aguardando",
      bills: "Contas",
      cleaning: "Limpeza",
      queue: "Espera",
    },
    drawerCtx: {
      viewTab: "Ver pedidos",
      goToPayment: "Ir para pagamento",
      orders_one: "{{count}} pedido nesta mesa",
      orders_other: "{{count}} pedidos nesta mesa",
      producing: "Em produção",
      ready: "Pronto para servir",
      served: "Servido",
      requestBill: "Marcar conta solicitada",
      finishCleaning: "Marcar como limpa",
      block: "Bloquear mesa",
      unblock: "Desbloquear mesa",
      dirtySince: "Aguardando limpeza · há {{elapsed}}",
      viewLastBill: "Ver última conta",
    },
    lastBill: {
      title: "Última conta da mesa",
      loading: "Buscando a conta mais recente…",
      summary: "Total {{total}} · Pago {{paid}} · Fechada às {{closedAt}}",
      stillOpen: "ainda aberta",
      none: "Nenhuma conta registrada para esta mesa.",
      error:
        "Não foi possível buscar a conta agora. Verifique a conexão e tente novamente.",
      retry: "Tentar novamente",
      close: "Fechar",
    },
    editor: {
      enterTitle: "Editar planta",
      enterNotice:
        "A operação continuará funcionando com a planta atual enquanto você edita. Salve para aplicar as mudanças.",
      enterCta: "Entrar no editor",
      enterCancel: "Cancelar",
    },
    editorShell: {
      title: "Editor de planta",
      toolbarAria: "Ferramentas do editor de planta",
      toolsAria: "Ferramentas",
      editAria: "Edição",
      historyAria: "Histórico",
      zoomAria: "Zoom",
      gridAria: "Grade",
      selectTool: "Selecionar (V)",
      panTool: "Mover a tela (H)",
      duplicate:
        "Duplicar objeto selecionado (Ctrl+D) — mesas não podem ser duplicadas",
      delete: "Excluir selecionado (Delete)",
      undo: "Desfazer (Ctrl+Z)",
      redo: "Refazer (Ctrl+Shift+Z)",
      zoomOut: "Afastar (-)",
      zoomIn: "Aproximar (+)",
      fit: "Encaixar a planta na tela (0)",
      zoomHundred: "Zoom 100%",
      centerSelected: "Centralizar seleção",
      snap: "Encaixar na grade (G)",
      gridSize: "Tamanho da grade (px)",
      unsaved: "Alterações não salvas",
      saved: "Tudo salvo",
      save: "Salvar planta",
      saveTitle: "Salvar planta (Ctrl+S)",
      exit: "Sair",
      exitTitle: "Sair do editor",
      exitConfirm:
        "Sair sem salvar? As alterações não salvas serão descartadas.",
      close: "Fechar",
      library: "Biblioteca",
      libraryAria: "Biblioteca de objetos da planta",
      libraryHint:
        "Clique para adicionar no centro ou arraste para o ponto exato.",
      libraryItemTitle:
        "{{label}} — clique para adicionar ou arraste para o salão",
      showLibrary: "Mostrar biblioteca (B)",
      hideLibrary: "Recolher biblioteca (B)",
      rearrange: "Reorganizar mesas em grade",
      rearrangeTitle: "Redistribui todas as mesas em grade — dá para desfazer",
      createNote:
        "A mesa é criada de verdade e já entra na planta no ponto escolhido.",
      category: {
        tables: "Mesas",
        structure: "Estrutura",
        operation: "Operação",
        ambience: "Ambiente",
      },
      item: {
        round2: "Redonda · 2 lugares",
        round4: "Redonda · 4 lugares",
        rect4: "Retangular · 4 lugares",
        rect6: "Retangular · 6 lugares",
        community: "Comunitária · 10 lugares",
      },
      type: {
        pillar: "Pilar",
        pass: "Passe",
        reception: "Recepção",
        waiting: "Área de espera",
        decor: "Decoração",
      },
      props: {
        zoneKicker: "Zona do salão",
        tableSummary: "Código {{code}} · {{seats}} lugares",
      },
      validation: {
        kicker: "Validação",
        title: "Revise antes de salvar",
        summary:
          "Encontramos {{total}} ponto(s) que merecem atenção. Você pode corrigir agora ou salvar assim mesmo.",
        emptyCode: "Mesa sem código",
        duplicateCode: "Código de mesa repetido: {{code}}",
        duplicateName: "Nome de mesa repetido: {{name}}",
        outOfBounds: "Fora dos limites da planta: {{label}}",
        outOfBoundsHint: "Arraste o item de volta para dentro do salão.",
        keepEditing: "Continuar editando",
        saveAnyway: "Salvar assim mesmo",
      },
    },
    controls: {
      toolbarAria: "Ferramentas do radar do salão",
      layerAria: "Camada do radar",
      modeNow: "Agora",
      modeRisks: "Riscos",
      modeFlow: "Fluxo",
      heatAria: "Dimensão do calor",
      summaryAria: "Resumo do salão",
      occupiedSuffix: "ocupadas",
      freeSeatsSuffix: "lugares livres",
      freeSeats_one: "{{count}} lugar livre",
      freeSeats_other: "{{count}} lugares livres",
      surfaceAria: "Forma de visualizar o salão",
      plan: "Planta",
      list: "Lista",
      editPlan: "Editar planta",
      more: "Mais opções",
      menuAria: "Controles do salão",
    },
    head: {
      anchored_one: "{{count}} mesa ancorada",
      anchored_other: "{{count}} mesas ancoradas",
      awaiting_one: "{{count}} aguarda posição definitiva",
      awaiting_other: "{{count}} aguardam posição definitiva",
      synced: "planta sincronizada",
      forecastCapacity: "Capacidade em ~{{minutes}} min",
      forecastConfidence: "{{percent}}% de confiança",
      occupied: "{{percent}}% ocupado",
      occupancyAria: "Ocupação do salão",
    },
    operations: {
      aria: "Operacoes da {{table}}",
      kicker: "Operacao na planta",
      seatReservation: "Sentar reserva: {{name}} - {{count}} pessoa(s)",
      callNext: "Chamar {{name}}",
      seatNext: "Sentar {{name}} - {{count}} pessoa(s)",
      capacityMismatch: "Esta mesa nao comporta o grupo.",
      // O rotulo diz a ACAO em palavra de salao; a frase de efeito diz o que
      // acontece com a CONTA, que e a parte que decide entre uma e outra.
      transferTo: "Mover atendimento (a conta vai junto)",
      transferEffect:
        "Escolha a mesa nova: o cliente muda de lugar levando os pedidos, a conta e o tempo de atendimento. Esta mesa fica livre.",
      transferEffectPicked:
        "A mesa {{from}} passa a ser a {{to}} — pedidos, conta e tempo vão junto. A {{from}} fica livre.",
      transferConfirm:
        "Mover o atendimento da mesa {{from}} para a mesa {{to}}?\n\nPedidos, conta e tempo vão junto, e a {{from}} fica livre. Continua sendo uma conta só.",
      selectFreeTable: "Escolha uma mesa livre",
      noFreeTable: "Nenhuma mesa livre",
      transfer: "Mover atendimento",
      transferTo_action: "Mover para a mesa {{to}}",
      mergeInto: "Juntar mesas e contas em uma só",
      mergeEffect:
        "Escolha a outra mesa ocupada: as duas contas viram uma. A conta desta mesa é encerrada e os itens passam para a outra.",
      mergeEffectPicked:
        "Os itens da mesa {{from}} passam para a conta da mesa {{to}} e as duas viram uma conta só. A conta da {{from}} é encerrada.",
      selectOccupiedTable: "Escolha uma mesa ocupada",
      noOccupiedTable: "Nenhum outro atendimento aberto",
      merge: "Juntar mesas e contas",
      merge_action: "Juntar tudo na conta da mesa {{to}}",
      mergeConfirm:
        "Juntar a conta da mesa {{from}} na conta da mesa {{to}}?\n\nOs itens da {{from}} passam para a {{to}} e passa a existir UMA conta. A conta da {{from}} é encerrada e fica no histórico. Isto não se desfaz sozinho.",
      transferReason: "Transferencia feita pela planta do salao",
      mergeReason: "Consolidacao feita pela planta do salao",
      called: "{{name}} foi chamado(a).",
      seated: "{{name}} foi sentado(a) e o atendimento foi aberto.",
      transferred: "Atendimento transferido com sucesso.",
      merged: "Atendimentos consolidados com historico preservado.",
      failed: "Nao foi possivel concluir a operacao.",
    },
    list: {
      aria: "Mesas de {{layout}}",
      colTable: "Mesa",
      colStatus: "Estado",
      colService: "Atendimento",
      colBill: "Conta",
      colPeople: "Pessoas",
      colNext: "Próxima ação",
      sortLabel: "Ordenar por",
      sortDefault: "Padrão",
      sortWait: "Maior espera",
      sortOpen: "Maior tempo aberto",
      sortPayment: "Conta solicitada",
      sortBill: "Maior consumo",
      rowAria:
        "{{table}}, {{status}}. Selecionar; clique duas vezes para abrir.",
      readyToReceive: "Pronta para receber",
      noActiveSession: "Sem sessão ativa",
      empty: "Nenhuma mesa configurada.",
    },
    drawer: {
      closeQueue: "Fechar fila operacional",
      queueAria: "Fila operacional do salão",
      radarKicker: "Radar operacional",
      fullQueue: "Fila completa",
      closeContext: "Fechar detalhes da mesa",
      emptyTitle: "Radar espacial",
      emptyHint: "Selecione uma mesa para ler o contexto sem sair da planta.",
    },
    hero: {
      kicker: "Inteligência ao vivo",
      sourceLlmTitle:
        "Recomendação redigida pelo Claude sobre evidência real, validada pelo guard",
      sourceRulesTitle:
        "Recomendação determinística sobre evidência real, validada pelo guard",
      sourceLlm: "IA · Claude",
      sourceRules: "IA · regras",
      actions_one: "{{count}} ação",
      actions_other: "{{count}} ações",
      goToTable: "Ir até a mesa",
      seeSalon: "Ver no salão",
      resolveTitle: "A recomendação foi útil e será resolvida",
      resolve: "Resolver",
      ignoreTitle: "A recomendação não se aplica agora",
      ignore: "Ignorar",
      markedResolve: "Marcada para resolver",
      ignored: "Ignorada",
      aiLearns: "· a IA aprende",
      avgTime: "Tempo médio",
      review: "Revisar",
      releasing: "Liberando",
      staleSessions_one: "{{count}} sessão",
      staleSessions_other: "{{count}} sessões",
      releasingTables_one: "{{count}} mesa",
      releasingTables_other: "{{count}} mesas",
      memory:
        "Memória da filial: {{decisions}} decisões · {{feedbacks}} vereditos",
      memoryAcceptance: "{{percent}}% aceitação",
      memoryResolved: "{{percent}}% resolvidas",
      memoryResolvedIn: "em ~{{minutes}}min",
    },
    stream: {
      kicker: "Próximos movimentos",
      signals_one: "{{count}} sinal",
      signals_other: "{{count}} sinais",
      calm: "Salão em ritmo normal.",
      recentAria: "Movimentos recentes",
    },
    /*
     * "Ações do cérebro" nomeava a TECNOLOGIA no meio do mapa do salão. Quem
     * está no salão quer saber o que fazer, não quem sugeriu.
     */
    brain: {
      kicker: "O que fazer agora",
      hint: "1 clique · auditado",
      openTable: "Abrir a mesa",
      // Piso: só aparece se o servidor mandar uma ação fora do catálogo fechado.
      // O rótulo normal vem de `shift.action.*`, o mesmo do Comando do turno.
      apply: "Aplicar",
      dismissTitle: "Descartar (a IA aprende)",
      applyError: "Não foi possível aplicar — o salão mudou.",
      // Descartar que falha não pode ser silencioso: o card continuava na tela
      // e o operador tocava de novo achando que o sistema era lento.
      dismissError:
        "Não foi possível descartar a sugestão. Ela continua na lista — tente de novo em instantes.",
      // A tela ainda não confirmou a autoridade da IA (leitura pendente ou
      // falha): a frase substitui a string interna que o operador lia.
      authorityUnconfirmed:
        "A Sinapse ainda não confirmou os dados desta sugestão. Atualize a tela antes de aplicar ou descartar.",
    },
    cards: {
      priorityNow: "Prioridade agora",
      allServed: "Todas as mesas atendidas.",
      risks: "Riscos",
      noRisks: "Nenhum risco aberto no momento.",
      liveActivity: "Atividade ao vivo",
      waitingMovement: "Aguardando movimento do salão…",
    },
    scene: {
      syncing: "Sincronizando geometria do salão…",
      viewportAria: "Planta viva do salão",
      svgAria: "Mesas, áreas e estruturas do salão",
      tablesAria: "Mesas da planta viva",
      tableAria: "{{name}}, {{status}}, {{capacity}} lugares",
      tableAriaOccupied: ", {{elapsed}}, conta {{bill}}",
      openFree: "+ Abrir",
      seats_one: "{{count}} lugar · Livre",
      seats_other: "{{count}} lugares · Livre",
      producing: "Preparando",
      readyToServe: "Pronto para servir",
      badgeAi: "IA",
      badgeReserved: "R",
      cameraAria: "Câmera da planta",
      navigate: "Navegar",
      zoomOut: "Diminuir zoom",
      zoomAria: "Zoom em {{percent}}%. Enquadrar planta",
      zoomIn: "Aumentar zoom",
      fit: "Ajustar planta",
      zoomHundred: "Zoom 100%",
      centerSelected: "Centralizar mesa selecionada",
      inspectorAria: "Contexto da {{name}}",
      inspectorClose: "Fechar contexto da mesa",
      servingPrefix: "Atendimento de",
      operateTable: "Operar mesa",
      dockCalm: "Salão em ritmo normal",
      seeQueue: "Ver fila",
      radarPill_one: "Radar operacional · {{count}} movimento",
      radarPill_other: "Radar operacional · {{count}} movimentos",
      radarPill_zero: "Radar operacional · sem movimentos",
      radarCollapse: "Recolher radar",
      navHint:
        "Role ou use pinça para zoom; arraste o piso ou use as setas para navegar; F ajusta a planta e Enter abre a mesa.",
    },
    quick: {
      eyebrow: "Ação rápida",
      markClean: "Marcar limpa",
      unblock: "Desbloquear",
      block: "Bloquear",
      attend: "Atender",
    },
    focus: {
      aria: "Foco do salão",
      all: "Todas",
      action: "Atenção",
      service: "Aguardando",
      payment: "Conta",
      free: "Livres",
      occupied: "Ocupadas",
      producing: "Em produção",
      cleaning: "Limpeza",
    },
    extraFilters: {
      label: "Filtros",
      count: "Filtros · {{count}}",
      area: "Área",
      allAreas: "Todas as áreas",
      openTime: "Tempo aberto",
      spend: "Consumo",
      any: "Qualquer",
      over: "Acima de {{minutes}} min",
      clear: "Limpar",
      done: "Aplicar",
    },
    demo: {
      banner: "Demonstração — mesas fictícias, ações desabilitadas",
      enter: "Ver demonstração",
      exit: "Sair da demonstração",
    },
    state: {
      producing: "Em produção",
      ready: "Pronto no passe",
    },
    risksPanel: {
      title: "Prioridades agora",
      empty: "Nenhuma prioridade no momento — salão sob controle.",
      locate: "Localizar",
    },
    flowPanel: {
      title: "Fluxo dos últimos 10 minutos",
      empty: "Sem movimentos recentes registrados.",
      origin: "Sincronização",
    },
    locator: {
      open: "Localizar mesa",
      title: "Localizar mesa",
      close: "Fechar localizador",
      inputLabel: "Buscar mesa",
      placeholder: "Código, nome, cliente, pedido ou status",
      results: "Resultados de mesas",
      empty: "Nenhuma mesa corresponde a esta busca.",
      navigate: "navegar",
      select: "selecionar",
    },
    /*
      ESTA E A MESMA OPERACAO DO "Juntar mesas e contas" do painel — muda so a forma
      de escolher o destino, tocando no mapa em vez de num seletor. Chamar uma
      de "Juntar mesas" e a outra de "Juntar atendimentos" fazia parecer que
      eram duas coisas, e a confirmacao falando de "capacidade combinada"
      sugeria uma juncao FISICA de moveis que o sistema nao faz. O nome agora
      diz o efeito real, e igual nos dois caminhos.
    */
    joinPick: {
      modalTitle: "Juntar mesas e contas pelo mapa",
      start: "Juntar mesas e contas pelo mapa",
      hint: "Toque na mesa ocupada que vai FICAR com a conta. Os itens da {{table}} passam para ela e as duas viram uma conta só.",
      cancel: "Cancelar",
      confirm:
        "Juntar a conta da mesa {{from}} na conta da mesa {{to}}? Os itens passam para a {{to}}, a conta da {{from}} é encerrada e fica no histórico, e o grupo passa a ocupar {{capacity}} lugares.",
    },
    quickOpen: {
      title: "Abrir mesa",
      people: "Pessoas",
      less: "Menos pessoas",
      more: "Mais pessoas",
      capacity: "cap. {{count}}",
      customer: "Cliente (opcional)",
      customerNote: "Cliente: {{name}}",
      cta: "Abrir mesa",
      withMenu: "Abrir e adicionar pedido",
      done: "Atendimento aberto — cronômetro iniciado.",
    },
    /*
      UMA ACAO PRINCIPAL POR ESTADO. O rotulo diz o PROXIMO PASSO, com o numero
      ou o valor dentro dele — "Revisar e enviar 2 itens" e "Receber R$ 27,50
      restantes" se conferem contra a mesa antes do toque; "Ver comanda" nao
      dizia nem se ia lancar item, acompanhar producao ou cobrar.
    */
    inspector: {
      menu: "Mais ações desta mesa",
      menuSection: "Ações da mesa",
      denied: "Seu perfil não tem esta ação. Peça a um gerente.",
      action: {
        openAndOrder: "Abrir e adicionar pedido",
        addFirstOrder: "Adicionar primeiro pedido",
        reviewDraft_one: "Revisar e enviar {{count}} item",
        reviewDraft_other: "Revisar e enviar {{count}} itens",
        addOrder: "Adicionar pedido",
        startPayment: "Iniciar pagamento",
        receiveRemaining: "Receber {{amount}} restantes",
        finishAndRelease: "Finalizar e liberar mesa",
        unblock: "Desbloquear mesa",
        finishCleaning: "Mesa limpa e liberada",
      },
      move: "Mover mesa",
      merge: "Juntar mesas e contas",
      block: "Bloquear mesa",
      requestBill: "Marcar conta solicitada",
      cancelSession: "Cancelar mesa sem consumo",
      lastBill: "Ver última conta",
    },
    /*
      O MAPA E O SELETOR. Escolher a mesa de destino num `select` de 200px joga
      fora a unica coisa que este produto tem e um formulario nao tem: a
      posicao real das mesas no salao.
    */
    pick: {
      aria: "Escolha a mesa no mapa",
      moveBadge: "Mover atendimento",
      mergeBadge: "Juntar mesas e contas",
      moveHint:
        "Toque na mesa livre que vai receber o atendimento da {{table}}.",
      mergeHint:
        "Toque na mesa ocupada que vai ficar com a conta da {{table}}.",
      eligible_one: "{{count}} mesa disponível",
      eligible_other: "{{count}} mesas disponíveis",
      noneMove: "Nenhuma mesa livre no momento.",
      noneMerge: "Nenhuma mesa ocupada compatível no momento.",
      cancel: "Cancelar",
    },
    consequence: {
      people_one: "{{count}} pessoa",
      people_other: "{{count}} pessoas",
      orders_one: "{{count}} pedido",
      orders_other: "{{count}} pedidos",
      draft_one: "{{count}} item em rascunho",
      draft_other: "{{count}} itens em rascunho",
      bill: "{{amount}} de conta",
      billUnknown: "O valor da conta não aparece para o seu perfil.",
    },
    moveConfirm: {
      title: "Mover atendimento da mesa {{from}} para a mesa {{to}}?",
      lead: "Serão movidos:",
      free: "A mesa {{from}} fica livre. Continua sendo uma conta só.",
      confirm: "Mover atendimento",
      cancel: "Cancelar",
    },
    mergeConfirm: {
      title: "Juntar a conta da mesa {{from}} na mesa {{to}}?",
      lead: "Passam para a mesa {{to}}:",
      closes:
        "A conta da mesa {{from}} é encerrada, fica no histórico, e a mesa fica livre.",
      irreversible: "Isto não pode ser desfeito pelo mapa.",
      confirm: "Juntar mesas e contas",
      cancel: "Cancelar",
    },
    cancelConfirm: {
      title: "Cancelar a mesa {{table}} sem consumo?",
      lead: "O atendimento é encerrado e a mesa fica livre.",
      clean: "Nenhum pedido foi enviado e não há pagamento registrado.",
      reason: "Cancelado sem consumo pelo mapa do salão.",
      confirm: "Cancelar e liberar mesa",
      keep: "Manter atendimento",
    },
    undo: {
      moved: "Atendimento movido para a mesa {{to}}.",
      merged: "Contas juntadas na mesa {{to}}.",
      action: "Desfazer",
      done: "Movimentação desfeita — o atendimento voltou para a mesa {{to}}.",
    },
    fs: {
      enter: "Tela cheia",
      exit: "Sair",
      title: "Salão ao vivo",
      live: "Tempo real ativo",
      offline: "Sem conexão",
    },
    nextAction: {
      open: "Abrir mesa",
      attend: "Atender agora",
      closeBill: "Fechar conta",
      clean: "Concluir limpeza",
      unblock: "Desbloquear",
      serve: "Servir pedido",
      follow: "Acompanhar produção",
      takeOrder: "Anotar pedido",
      addOrder: "Adicionar pedido",
    },
    search: {
      placeholder: "Buscar mesa…",
      aria: "Buscar mesa por número ou nome",
    },
    activity: {
      seated_one: "{{table}} ocupada · {{count}} pessoa",
      seated_other: "{{table}} ocupada · {{count}} pessoas",
      ordered: "{{table}} lançou consumo",
      calling: "{{table}} chamando atendimento",
      billRequested: "{{table}} pediu a conta",
      closed: "{{table}} fechou a conta",
      cleaned: "{{table}} limpa e liberada",
      itemReady: "{{table}} com item pronto para entrega",
    },
    canvas: {
      status: {
        available: "Disponível",
        occupied: "Ocupada",
        waitingService: "Chamando",
        orderInProgress: "Em preparo",
        waitingPayment: "Pagamento",
        dirty: "Suja",
        blocked: "Bloqueada",
      },
      statusShort: {
        available: "Livre",
        occupied: "Ocupada",
        waitingService: "Chamou",
        orderInProgress: "Preparo",
        waitingPayment: "Pagamento",
        dirty: "Suja",
        blocked: "Bloqueada",
      },
      statusHint: {
        available: "Livre para abrir atendimento.",
        occupied: "Mesa em atendimento.",
        waitingService: "Cliente precisa de atendimento.",
        orderInProgress: "Há pedido em preparo.",
        waitingPayment: "Conta solicitada.",
        dirty: "Mesa precisa ser limpa.",
        blocked: "Mesa indisponível.",
      },
      shape: {
        round: "Redonda",
        square: "Quadrada",
        rect: "Retangular",
      },
      priority: {
        high: "Alta",
        medium: "Média",
        low: "Baixa",
      },
      newMapName: "Layout Principal",
      copySuffix: "{{label}} cópia",
      reservationSoon: "Reserva próxima",
      selectAria: "Selecionar {{label}}",
      areaMetric: {
        cashier: "contas",
        entrance: "livres",
        default: "ativos",
      },
      xray: {
        orders: "{{count}} ped",
        ready: "{{count}} pronto",
      },
      toolbar: {
        title: "Salão visual",
        tables_one: "{{count}} mesa",
        tables_other: "{{count}} mesas",
        areas_one: "{{count}} área",
        areas_other: "{{count}} áreas",
        modeEdit: "modo edição",
        modeLive: "tempo real",
        viewAria: "Modo de visualização",
        operation: "Operação",
        xray: "Raio-X",
        heat: "Calor",
        heatAria: "Dimensão do mapa de calor",
        layoutVersion: "Layout v{{version}}",
        exitFocusTitle: "Sair do modo foco (Esc)",
        focusTitle: "Modo foco operacional",
        exitFocus: "Sair do foco",
        focus: "Foco",
        editMap: "Editar mapa",
        newTable: "Nova mesa",
        rearrange: "Reorganizar",
        cancel: "Cancelar",
        saving: "Salvando...",
        saveLayout: "Salvar layout",
      },
      strip: {
        searchPlaceholder: "Buscar mesa ou área",
        allTables: "Todas as mesas",
        navAria: "Navegação do mapa",
        selectTool: "Selecionar mesa",
        panTool: "Mover mapa",
        zoomOut: "Reduzir zoom",
        zoomIn: "Aumentar zoom",
        fit: "Ajustar à tela",
        visibleCount: "{{visible}} de {{total}}",
      },
      warning: {
        title: "Nenhum mapa ativo encontrado.",
        body: "Crie um layout base para começar a posicionar as mesas.",
        cta: "Criar mapa base",
      },
      hint: {
        drag: "Clique seleciona. Arrasto real move, redimensiona ou gira.",
        toolAria: "Ferramenta do editor",
        selectTitle: "Selecionar e editar",
        panTitle: "Mover tela",
        snap: "Encaixar na grade",
        gridSizeAria: "Tamanho da grade em pixels",
        zoomAria: "Zoom do mapa",
      },
      palette: {
        aria: "Paleta de objetos do salão",
        kicker: "Objetos do salão",
      },
      create: {
        kicker: "Nova mesa",
        title: "Adicionar mesa ao salão",
        code: "Código",
        name: "Nome",
        seats: "Lugares",
        min: "Mínimo",
        shape: "Formato",
        submit: "Criar mesa",
      },
      stage: {
        editableAria: "Área editável do mapa do salão",
        operationalAria: "Mapa operacional do salão",
      },
      inspector: {
        aria: "Propriedades do elemento selecionado",
        objectKicker: "Editor do objeto",
        type: "Tipo",
        layer: "Camada",
        size: "Tamanho",
        rotation: "Rotação",
        degrees: "{{value}} graus",
        objectSection: "Objeto",
        name: "Nome",
        position: "Posição e forma",
        width: "Largura",
        height: "Altura",
        resetRotation: "Zerar rotação",
        unlock: "Destravar",
        lock: "Travar",
        duplicate: "Duplicar",
        removeObject: "Remover objeto",
        removeObjectHint: "Remove o elemento do layout salvo do salão.",
        tableEditorKicker: "Editor da mesa",
        tableSelectedKicker: "Mesa selecionada",
        code: "Código",
        status: "Status",
        capacity: "Capacidade",
        area: "Área",
        noArea: "Sem área",
        dataSection: "Dados",
        saveTableData: "Salvar dados da mesa",
        deleteTable: "Excluir mesa",
        deleteTableHint:
          "Só funciona para mesa sem atendimento, reserva ou histórico.",
        sessionOpen: "Sessão aberta",
        emptyTitle: "Selecione uma mesa",
        emptyBody: "Escolha uma mesa no mapa para operar ou editar.",
      },
      intel: {
        groupNow: "Prioridade agora",
        groupRisks: "Riscos",
        groupOpportunities: "Oportunidades",
        opTitle: "Inteligência ao vivo",
        opHint: "O que vale fazer agora, sem repetir mesa por mesa.",
        xrayTitle: "Raio-X operacional",
        xrayHint: "Riscos, atrasos e travas aparecem primeiro.",
        heatTitle: "Mapa de calor",
        heatHint: "Quanto mais quente, maior o consumo da mesa.",
        attention_one: "{{count}} ponto pedindo ação",
        attention_other: "{{count}} pontos pedindo ação",
        calm: "Salão tranquilo",
        expand: "Expandir inteligência ao vivo",
        collapse: "Recolher painel",
        prioritiesAria: "Prioridades do salão",
        noUrgent: "Nenhuma ação urgente",
        keepWatching: "Continue acompanhando o movimento em tempo real.",
        summary: "Resumo operacional",
        summaryAria: "Resumo operacional por área",
      },
      actions: {
        openSessionHint:
          "Esta mesa tem atendimento aberto. Para bloquear, liberar ou excluir, finalize a conta e feche a sessão.",
        block: "Bloquear",
        release: "Liberar",
        clean: "Limpar mesa",
        callService: "Chamar atendimento",
      },
      messages: {
        tokenMissing: "Token ausente. Faça login novamente.",
        codeRequired: "Informe o código da mesa.",
        duplicateCode: "Já existe uma mesa com esse código.",
        tableCreated: "Mesa criada e posicionada no layout.",
        createError: "Erro ao criar mesa.",
        createRollbackError:
          "A mesa foi criada, mas a planta não pôde ser salva nem revertida. Atualize a tela e revise a mesa antes de tentar novamente.",
        tableUpdated: "Dados da mesa atualizados.",
        updateError: "Erro ao alterar mesa.",
        hasSessionNoDelete:
          "Mesa com sessão ou histórico não deve ser excluída.",
        confirmDelete:
          "Excluir {{table}}? Essa ação só deve ser usada para mesa criada por engano e sem histórico.",
        tableDeleted: "Mesa excluída.",
        deleteError: "Erro ao excluir mesa.",
        rearranged: "Layout reorganizado. Salve para persistir.",
        layoutSaved: "Layout salvo.",
        layoutConflict:
          "O mapa foi alterado por outra pessoa. A versao mais recente foi carregada; refaca sua edicao antes de salvar.",
        saveError: "Erro ao salvar layout.",
        objectRemoved: "Objeto removido do layout. Salve para persistir.",
      },
    },
  },
  tableOps: {
    paypanel: {
      kicker: "Pagamentos",
      paid: "Pago",
      remaining: "Restante",
      ofTotal: "de {{total}}",
      serviceFee: "Serviço {{amount}}",
      discount: "Desconto −{{amount}}",
      settledTitle: "Conta paga",
      settledSubtitle: "Conta quitada — nenhum valor pendente.",
      finishCta: "Finalizar e liberar mesa",
      finalBillCta: "Emitir comprovante",
      receiptCta: "Comprovante",
      historyTitle: "Pagamentos registrados",
      historyEmpty: "Nenhum pagamento registrado ainda.",
      reversedTag: "estorno −{{amount}}",
      methodLabel: "Método",
      methodPix: "Pix",
      methodDebit: "Débito",
      methodCredit: "Crédito",
      methodCash: "Dinheiro",
      methodVoucher: "Voucher",
      methodCourtesy: "Cortesia",
      methodPending: "Pendente",
      courtesyReasonLabel: "Motivo da cortesia",
      courtesyReasonPlaceholder: "Ex.: prato servido frio",
      courtesyReasonRequired: "Informe o motivo da cortesia.",
      courtesyDisabled:
        "Cortesia está desabilitada nas configurações da filial.",
      moreMethods: "Mais métodos",
      lessMethods: "Menos métodos",
      terminalWaiting: "Aguardando terminal…",
      pixGenerate: "Gerar QR Pix",
      liveTitle: "Pagamento em curso",
      pixCancelled: "Cobrança cancelada — gere uma nova.",
      pixDiscard: "Descartar QR",
      pixDiscardHint:
        "Descartar fecha só esta tela — a cobrança segue válida no provedor até expirar.",
      pixBlocksManual:
        "Aguardando o Pix. Descarte o QR para registrar por outro método.",
      amountLabel: "Valor",
      chargeRemaining: "Cobrar o restante",
      perPerson: "{{amount}} por pessoa",
      customLabel: "Valor a receber",
      receivedLabel: "Recebido",
      changeLabel: "Troco",
      shortfall: "Falta {{amount}} para o valor selecionado.",
      useReceived: "Usar recebido",
      registerCta: "Registrar {{amount}}",
      registerRemainingCta: "Registrar {{amount}} restantes",
      registerBusy: "Registrando…",
      noRegisterPermission: "Sem permissão para registrar pagamentos.",
      disabledHint:
        "Indisponível agora — offline, sem permissão ou conta encerrada.",
      invalidAmount: "Informe um valor válido para registrar.",
      overRemaining: "O valor não pode passar do restante ({{amount}}).",
      cashNote: "Recebido {{received}} · troco {{change}}",
      notifyRegistered:
        "Pagamento registrado · {{amount}} — restante {{remaining}}",
      notifySettled: "Pagamento concluído",
      errorGeneric:
        "Não foi possível concluir. Verifique a conexão e tente novamente.",
      applyingTo: "Aplicando no quinhão {{name}}",
      pickSplit: "Selecione um quinhão da divisão para registrar o pagamento.",
      scopeLabel: "Escopo da cobrança",
      scopeWhole: "Pagar total",
      splitsTitle: "Divisão da conta",
      splitHow: "Como deseja dividir?",
      partFallback: "Quinhão {{index}}",
      partPaid: "Pago",
      partRemaining: "restam {{amount}}",
      splitEqual: "Igualmente",
      splitBySeat: "Por pessoa",
      splitByItem: "Por item",
      splitByAmount: "Por valor",
      byAmountHint:
        "Informe quanto receber agora; o restante continua em aberto na conta.",
      splitCount: "Quinhões",
      splitCreate: "Dividir conta",
      splitGenerate: "Gerar divisão",
      splitCancel: "Cancelar divisão",
      splitRedo: "Refazer divisão",
      splitLocked:
        "A divisão fica travada após o primeiro pagamento registrado.",
      splitCreated_one: "Divisão criada · {{count}} quinhão",
      splitCreated_other: "Divisão criada · {{count}} quinhões",
      byItemHint:
        "Marque os itens da pessoa atual; o que sobrar vira o último quinhão.",
      byItemEstimate:
        "Valores estimados sem taxa de serviço — os quinhões finais fecham exatamente no total da conta.",
      byItemPerson: "Pessoa {{index}}",
      byItemClosePerson: "Fechar pessoa {{index}}",
      byItemRemainingUnits_one: "{{count}} un. por distribuir",
      byItemRemainingUnits_other: "{{count}} un. por distribuir",
      byItemApply: "Criar divisão por item",
      byItemCancel: "Cancelar",
      byItemNoItems: "Sem itens na conta para dividir.",
      decrease: "Diminuir",
      increase: "Aumentar",
    },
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
  overview: {
    common: {
      noAccess: "Seu perfil não abre esta tela",
      retrying: "Atualizando…",
      tableFallback: "Mesa {{code}}",
      open: "Abrir",
      retry: "Tentar novamente",
      now: "Agora",
      shift: "Turno",
      userFallback: "Administrador",
    },
    loading: {
      operation: "Carregando operação da filial...",
      area: "Preparando esta área...",
    },
    status: {
      available: "Disponível",
      occupied: "Ocupada",
      waitingService: "Chamando atendimento",
      orderInProgress: "Pedido em preparo",
      waitingPayment: "Aguardando pagamento",
      dirty: "Suja",
      blocked: "Bloqueada",
    },
    statusDescription: {
      available: "Livre para abrir atendimento.",
      occupied: "Mesa em atendimento.",
      waitingService: "Mesa chamou atendimento.",
      orderInProgress: "Há pedido em produção.",
      waitingPayment: "Conta solicitada ou pagamento pendente.",
      dirty: "Mesa precisa ser limpa antes de liberar.",
      blocked: "Mesa indisponível para operação.",
    },
    profile: {
      management: "Gestão e operação",
      street: "Venda de rua",
      kitchen: "Estação de cozinha",
      bar: "Estação de bar",
      cashier: "Frente de caixa",
      waiter: "Atendimento de salão",
      stock: "Estoque e compras",
      operation: "Operação",
    },
    production: {
      kitchen: "Cozinha",
      bar: "Bar",
    },
    header: {
      eyebrow: "Central operacional",
      state: {
        critical: "Intervenção necessária",
        attention: "Acompanhamento ativo",
        positive: "Operação estável",
        neutral: "Operação em preparação",
      },
      title: {
        critical_one: "{{count}} frente pede ação agora.",
        critical_other: "{{count}} frentes pedem ação agora.",
        attention: "O turno está ativo, com decisões na fila.",
        positive: "O turno está fluindo com estabilidade.",
        neutral: "Prepare a operação antes de abrir o salão.",
      },
      openFloorMap: "Abrir mapa do salão",
      seeProduction: "Ver produção",
      /*
       * Sem leitura do salão o herói não pode dizer "prepare a operação":
       * com a consulta em falha `tables` é `[]`, e zero mesa parecia
       * salão vazio. Cada estado da fonte tem frase própria.
       */
      noFloorState: {
        loading: "Lendo o salão",
        error: "Salão sem leitura",
        forbidden: "Salão sem acesso",
        unavailable: "Salão fora do seu perfil",
      },
      noFloorTitle: {
        loading: "Buscando a leitura do salão…",
        error:
          "A leitura do salão falhou; os números do salão não são confiáveis agora.",
        forbidden: "O servidor recusou a leitura do salão para este perfil.",
        unavailable: "Seu perfil não acessa o salão; esta tela mostra o resto.",
      },
      shiftState: "Estado do turno",
      occupancyNow: "ocupação agora",
      occupancyAria: "Ocupação do salão",
      people: "Pessoas",
      sessions: "Sessões",
      delays: "Atrasos",
    },
    sources: {
      stripAria: "Disponibilidade das fontes",
      floor: "Salão",
      production: "Produção",
      cash: "Caixa",
      cashHistory: "Histórico do caixa",
      sessions: "Sessões",
      delivery: "Delivery",
      state: {
        loading: "Atualizando",
        error: "Com falha",
        ready: "Ao vivo",
        forbidden: "Sem acesso",
        unavailable: "Acesso restrito",
      },
    },
    errorBanner: {
      title: "A leitura do salão está temporariamente indisponível.",
      body: "Os demais blocos continuam visíveis e identificam a origem dos dados.",
    },
    empty: {
      title: "Operação sem mesas",
      body: "Cadastre ou importe o salão para ativar a leitura operacional.",
      action: "Configurar salão",
    },
    flow: {
      kicker: "Ritmo do turno",
      title: "A operação, de ponta a ponta",
      subtitle:
        "Volumes ao vivo por etapa. Uma leitura de ritmo, não um funil de conversão.",
      people: "Pessoas",
      peopleDetail: "no salão agora",
      service: "Atendimento",
      serviceDetail: "sessões ativas",
      production: "Produção",
      productionDetail: "itens em preparo",
      completion: "Conclusão",
      completionDetail: "contas fechadas",
    },
    facts: {
      kicker: "Leitura essencial",
      title: "Sinais que mudam a próxima decisão",
      subtitle:
        "Sem projeções artificiais: cada número aponta período e origem.",
      decisionsNow: "Decisões agora",
      highPriority: "{{count}} de alta prioridade",
      queuePrioritized: "Fila operacional priorizada",
      noPending: "Nenhuma intervenção pendente",
      decisionsSource: "Mesas, tickets, caixa e rotas",
      occupancy: "Ocupação",
      occupancyDetail: "{{used}} de {{total}} mesas em uso",
      occupancySource: "Status das mesas",
      productionActive: "Produção ativa",
      readyToDeliver_one: "{{count}} pronto para entregar",
      readyToDeliver_other: "{{count}} prontos para entregar",
      productionSynced: "Cozinha e bar sincronizados",
      productionSource: "Tickets de cozinha e bar",
      revenue: "Faturamento",
      cashClosed: "Caixa fechado",
      closedBills_one: "{{count}} conta fechada",
      closedBills_other: "{{count}} contas fechadas",
      openCashHint: "Abra o caixa para iniciar a leitura",
      revenueSource: "Caixa e pagamentos",
      deliveries: "Entregas em curso",
      deliveriesLate_one: "{{count}} atrasada",
      deliveriesLate_other: "{{count}} atrasadas",
      deliveredToday_one: "{{count}} concluída hoje",
      deliveredToday_other: "{{count}} concluídas hoje",
      deliverySource: "Malha de delivery",
      updating: "Atualizando",
      unavailable: "Indisponível",
      restricted: "Acesso restrito",
      forbidden: "Sem acesso",
      loadingDetail: "Buscando a fonte desta leitura",
      errorDetail: "A fonte não respondeu",
      restrictedDetail: "Seu perfil não acessa esta fonte",
      forbiddenDetail: "O servidor recusou o acesso a esta fonte",
      errorSource: "Fonte temporariamente indisponível",
    },
    severity: {
      critical: "Crítica",
      high: "Alta",
      warning: "Média",
      info: "Baixa",
    },
    decisions: {
      kicker: "Prioridade verificada · agora",
      title: "Próximas decisões",
      calmTitle: "Nenhuma decisão urgente.",
      calmBody: "A fila volta a aparecer quando uma fonte confirmar uma ação.",
      shownOf: "{{shown}} de {{total}}",
      seeRemaining_one: "Ver a {{count}} restante na central de alertas",
      seeRemaining_other: "Ver as {{count}} restantes na central de alertas",
      impact: "Impacto",
      origin: "Origem",
      sourceService: "Salão · status e tempo da mesa",
      sourcePayment: "Contas · solicitação de pagamento",
      sourceDelay: "Produção · tempo do ticket",
      sourceReady: "Produção · item marcado como pronto",
      sourceDirty: "Salão · status de limpeza",
      sourceBottleneck: "Produção · fila ativa",
      sourceIntegrity: "Sessões · duração do atendimento",
      impactService: "Experiência do cliente e tempo de atendimento",
      impactPayment: "Recebimento e giro da mesa",
      impactDelay: "Prazo de produção e satisfação",
      impactReady: "Temperatura do prato e tempo de entrega",
      impactDirty: "Capacidade disponível do salão",
      impactBottleneck: "Vazão da cozinha e tempo de espera",
      impactIntegrity: "Confiabilidade do giro e dos indicadores",
      deliveryLateTitle_one: "{{count}} entrega está fora do prazo",
      deliveryLateTitle_other: "{{count}} entregas estão fora do prazo",
      deliveryLateDetail:
        "A malha de delivery confirmou atraso e precisa de replanejamento.",
      deliveryLateImpact: "Prazo prometido, retenção e custo da rota",
      deliveryLateSource: "Delivery · rotas marcadas como atrasadas",
      reviewRoutes: "Revisar rotas",
      cashClosedTitle: "Abra o caixa para consolidar o turno",
      cashClosedDetail:
        "Sem um caixa aberto, faturamento e recebimentos não têm leitura corrente.",
      cashClosedImpact: "Conciliação financeira e fechamento do turno",
      cashClosedSource: "Caixa · nenhuma sessão atual",
      openCash: "Abrir caixa",
    },
    cashState: {
      loading: "Atualizando caixa",
      error: "Caixa indisponível",
      unavailable: "Caixa restrito",
      open: "Em andamento",
      closed: "Caixa fechado",
    },
    recommendation: {
      kicker: "Sinapse · síntese auditável",
      title: "Recomendação operacional",
      aiBadge: "IA assistiva",
      confidence: "Confiança",
      origin: "Origem",
      evidenceToggle: "Ver evidências usadas",
      humanNote: "Recomendação da Sinapse. Quem decide e executa é você.",
      noBasisTitle: "Sem base para recomendar.",
      noBasis: {
        loading:
          "A leitura do salão ainda não chegou; sem ela não há o que recomendar.",
        error:
          "A leitura do salão falhou; sem ela a Sinapse não recomenda nada.",
        forbidden:
          "O servidor recusou a leitura do salão; sem ela não há recomendação.",
        unavailable:
          "Seu perfil não acessa o salão; a Sinapse não tem base aqui.",
      },
      confidenceNone: "Nenhuma · sem fonte",
      noBasisSource: "Salão · fonte necessária",
      prioritizeTable: "Priorize {{table}} antes do próximo giro.",
      combinedSignals:
        "Sinais operacionais combinados colocaram esta mesa no topo da fila.",
      auditableSource: "Mesas, sessões e tickets · regras auditáveis",
      currentStatus: "Status atual: {{status}}.",
      deterministicScore: "Prioridade pelas regras do salão: {{score}} de 100.",
      openTable: "Abrir mesa",
      reorderRoutes: "Reordene as rotas com atraso confirmado.",
      lateConfirmed_one:
        "{{count}} entrega foi marcada como atrasada pela leitura operacional.",
      lateConfirmed_other:
        "{{count}} entregas foram marcadas como atrasadas pela leitura operacional.",
      confidenceConfirmed: "Alta · sinal confirmado",
      deliverySource: "Delivery · inteligência de rotas",
      lateRoutes_one: "{{count}} rota fora do prazo.",
      lateRoutes_other: "{{count}} rotas fora do prazo.",
      noTrafficGuess: "A recomendação não estima tráfego sem uma fonte válida.",
      openDelivery: "Abrir delivery",
      openCashTitle: "Abra o caixa antes de confiar no acumulado do turno.",
      cashSuspended:
        "A leitura financeira está intencionalmente suspensa enquanto não existe caixa atual.",
      confidenceDirect: "Alta · estado direto",
      cashSource: "Caixa · sessão atual",
      noCashReturned: "Nenhum caixa aberto foi retornado.",
      noInferredRevenue:
        "Faturamento e ticket médio não são inferidos sem pagamentos válidos.",
      goToCash: "Ir para o caixa",
      deliverReadyTitle:
        "Entregue os itens prontos antes de abrir nova frente.",
      keepPaceTitle: "Mantenha a produção no ritmo atual.",
      inPrep_one: "{{count}} item em preparo",
      inPrep_other: "{{count}} itens em preparo",
      readyCount_one: "{{count}} pronto",
      readyCount_other: "{{count}} prontos",
      prepAndReady: "{{prep}} e {{ready}}.",
      confidenceCounts: "Alta · contagens diretas",
      activeTicketsSource: "Tickets ativos de cozinha e bar",
      inPrepEvidence: "{{count}} em preparo.",
      readyEvidence_one: "{{count}} pronto para entrega.",
      readyEvidence_other: "{{count}} prontos para entrega.",
      seeProduction: "Ver produção",
      keepWatchTitle: "Mantenha o ritmo e acompanhe o salão.",
      noIntervention:
        "Nenhum sinal operacional exige intervenção neste momento.",
      countsSource: "Mesas, sessões e tickets",
      noActionableAlert: "Nenhum alerta acionável foi identificado.",
      freeTables_one: "{{count}} mesa livre agora.",
      freeTables_other: "{{count}} mesas livres agora.",
      openFloor: "Abrir salão",
    },
    inlineState: {
      loading: "Atualizando a fonte...",
      error: "A fonte não respondeu.",
      unavailable: "Fonte não disponível para este perfil.",
    },
    now: {
      kicker: "Agora · estado vivo",
      title: "Salão e produção",
      distributionAria: "{{pct}}% do salão ocupado",
      free: "Livres",
      occupied: "Ocupadas",
      calling: "Chamando",
      payment: "Pagamento",
      dirty: "Sujas",
      blocked: "Bloqueadas",
      people: "Pessoas",
      openSessions: "Sessões abertas",
      activeProduction: "Produção ativa",
      needAction: "Precisam de ação",
      openFloorMap: "Abrir mapa do salão",
    },
    /* Uma fonte que nao respondeu, em uma palavra, onde antes saia um zero. */
    state: {
      loading: "atualizando",
      error: "sem leitura",
      forbidden: "sem acesso",
      unavailable: "fora do perfil",
    },
    horizons: {
      kicker: "Três leituras",
      title: "Agora, o turno e os fechamentos anteriores",
      subtitle:
        "O que está acontecendo neste instante, o que o turno acumulou e o que o último fechamento mostrou.",
    },
    shiftPanel: {
      kicker: "Turno · acumulado",
      title: "Financeiro e entregas",
      cash: "Caixa",
      open: "Abrir",
      bills: "Contas",
      avgTicket: "Ticket médio",
      expectedCash: "Dinheiro esperado",
      seeBills: "Ver contas",
      cashClosedTitle: "Caixa fechado",
      cashClosedBody: "O acumulado começa quando um caixa for aberto.",
      delivery: "Delivery",
      inProgress: "{{count}} em curso",
      waiting: "Aguardando",
      assigned: "Atribuídas",
      enRoute: "Em rota",
      completed: "Concluídas",
      lateRoutes_one: "{{count}} rota com atraso confirmado.",
      lateRoutes_other: "{{count}} rotas com atraso confirmado.",
      onTime: "Rotas no prazo nesta leitura.",
      noDeliveriesTitle: "Sem entregas no turno",
      noDeliveriesBody: "A malha aparece aqui quando houver atividade.",
    },
    payments: {
      cash: "Dinheiro",
      credit: "Crédito",
      debit: "Débito",
      pix: "Pix",
      pixOnline: "Pix online",
      cardOnline: "Cartão online",
      voucher: "Voucher",
      terminalCredit: "Crédito na maquininha (pelo sistema)",
      terminalDebit: "Débito na maquininha (pelo sistema)",
      channelPrepaid: "Pré-pago no marketplace",
      courtesy: "Cortesia",
    },
    trend: {
      kicker: "Tendência · comparável",
      title: "Histórico sem adivinhação",
      lastClose: "Último fechamento",
      baseForming: "Base em formação",
      noComparableClose: "Ainda não há um fechamento comparável válido.",
      history: {
        loading: "Buscando o último fechamento",
        error: "Histórico indisponível agora",
        forbidden: "O servidor recusou o histórico do caixa",
        unavailable: "Seu perfil não acessa o histórico do caixa",
      },
      closeDifference:
        "Diferença entre o caixa esperado e o realizado no último fechamento.",
      currentReference: "Referência atual, fora da tendência",
      noOpenConsumption: "Nenhum consumo aberto",
      shiftVolume: "Volume do turno, fora da tendência",
      deliveriesDone_one: "{{count}} entrega concluída",
      deliveriesDone_other: "{{count}} entregas concluídas",
      honestyNote:
        "A central só mostrará uma curva quando existir série histórica suficiente; até lá, não fabrica direção.",
    },
    floor: {
      emptyTitle: "Seu salão começa aqui",
      emptySubtitle: "Monte o espaço para ativar a operação em tempo real.",
      noTables: "Nenhuma mesa cadastrada para esta filial.",
      creating: "Criando salão...",
      createDefault: "Criar salão padrão (8 mesas)",
      seedError: "Não foi possível criar o mapa padrão.",
    },
    tables: {
      searchPlaceholder: "Buscar mesa ou área",
      filterAria: "Filtrar mesas",
      filters: {
        all: "Todas",
        available: "Livres",
        occupied: "Ocupadas",
        production: "Produção",
        payment: "Conta",
        attention: "Atenção",
      },
      count_one: "{{count}} mesa",
      count_other: "{{count}} mesas",
      summaryAria: "Resumo das mesas",
      occupiedCount_one: "{{count}} ocupada",
      occupiedCount_other: "{{count}} ocupadas",
      freeCount_one: "{{count}} livre",
      freeCount_other: "{{count}} livres",
      attentionCount: "{{count}} atenção",
      inService: "Em atendimento",
      inServiceDetail: "mesas com sessão ativa",
      readyItems: "Itens prontos",
      readyItemsDetail: "aguardando entrega",
      needAction: "Precisam de ação",
      needActionDetail: "atendimento, conta ou limpeza",
      availability: "Disponibilidade",
      availabilityDetail: "mesas livres agora",
      areaKicker: "Área do salão",
      mainArea: "Salão principal",
      people: "Pessoas",
      time: "Tempo",
      orders: "Pedidos",
      bill: "Conta",
      inPrep: "{{count}} em preparo",
      ready: "{{count}} pronto",
      release: "Liberar",
      markClean: "Marcar limpa",
      emptyFilter: "Nenhuma mesa corresponde ao filtro atual.",
      /*
       * A FILA DO SALAO (17/09/2026). As faixas sao o eixo da tela nova: a
       * mesa aparece pelo que ela PRECISA, nao pelo lugar onde fica.
       */
      /*
       * O TEMPO DE ESPERA EM PALAVRAS. `describeWaited` decide a unidade; aqui
       * fica a frase. Acima de 24 h a conta vira dias de proposito: "1491h
       * 48min" e verdade e nao diz nada.
       */
      waited: {
        now: "agora",
        minutes: "{{minutes}} min",
        hours: "{{hours}}h",
        hoursMinutes: "{{hours}}h {{minutes}}min",
        days_one: "{{count}} dia",
        days_other: "{{count}} dias",
      },
      bands: {
        now: "Precisa de você",
        service: "Em atendimento",
        free: "Livres",
      },
      /*
       * O motivo e a primeira coisa que o operador le na linha. Cada frase diz
       * o que aconteceu, no tempo do salao — nunca o nome do status no banco.
       */
      reason: {
        ready: "Item pronto no passe",
        payment: "Conta pedida",
        service: "Chamou o garçom",
        dirty: "Precisa de limpeza",
        forgotten: "Sessão aberta há muito tempo",
        blocked: "Mesa bloqueada",
        production: "Em produção",
        seated: "Acabou de sentar",
        idle: "Sem pedidos",
        free: "Livre",
      },
      action: {
        deliverItems: "Entregar itens",
        receive: "Receber",
        viewBlock: "Ver bloqueio",
        viewCleaning: "Ver limpeza",
        serve: "Atender",
        openTable: "Abrir mesa",
        resolve: "Resolver",
      },
      meta: {
        seats_one: "{{count}} lugar",
        seats_other: "{{count}} lugares",
        free: "Livre",
        noOrders: "Sem pedidos",
        people_one: "{{count}} pessoa",
        people_other: "{{count}} pessoas",
        ready_one: "{{count}} pronto",
        ready_other: "{{count}} prontos",
        inProduction: "{{count}} em produção",
        orders_one: "{{count}} pedido",
        orders_other: "{{count}} pedidos",
      },
    },
  },
  orders: {
    workbench: {
      tools: "Ferramentas",
      clearFilters: "Limpar filtros",
      removeFilter: "Remover filtro: {{label}}",
      activeFilters: "Filtros ativos",
      pauseOptions: "Pausar recebimento",
    },
    origin: {
      internal: "Balcao/salao",
      publicLink: "Link publico",
      /** Nome do selo na linha e no KDS — as duas telas falam igual. */
      storefront: "Loja online",
      ifood: "iFood",
      // Selo da linha: as duas telas falam a mesma lingua (iFood, Loja online,
      // Casa). "Casa" e mesa, balcao e retirada interna — o pedido que nasceu
      // aqui dentro.
      house: "Casa",
    },
    storefrontInbox: {
      notice: "Avisar cliente",
      noticeTitle:
        "Abre o WhatsApp deste aparelho com a mensagem pronta. Nada é enviado sozinho.",
      noticeHello: "Olá, {{name}}!",
      noticeReceived:
        "Recebemos seu pedido de {{total}} e ele já está na nossa fila.",
      noticeSoon: "Assim que confirmarmos, avisamos por aqui.",
      noticeTrack: "Acompanhe por aqui: {{url}}",
      loadFailed: "Não foi possível carregar os pedidos do link.",
      loadFailedBody:
        "Isso não quer dizer fila vazia — pode haver pedido pago esperando decisão.",
      lastSync: "Última sincronização: {{timestamp}}",
      retry: "Tentar de novo",
      staleWarn:
        "Falha ao atualizar a fila — mostrando a última lista carregada.",
      // As duas filas. O agendado SAI da fila de agora no servidor: sem esta
      // aba, o pedido pago para sábado fica invisível até a janela de preparo.
      queueNow: "Agora",
      queueScheduled: "Agendados",
      scheduledEmpty:
        "Nenhum pedido agendado. Os pedidos marcados para outro horário aparecem aqui até entrarem na fila de preparo.",
      // A linha quieta (fila vazia) mostra só a frase curta; a longa fica no
      // title dela e volta escrita quando o cartão abre.
      scheduledEmptyShort: "Nenhum pedido agendado.",
      empty:
        "Nenhum pedido aguardando. Os que chegarem pelo link aparecem aqui antes de irem para a cozinha.",
      emptyShort: "Nenhum pedido aguardando.",
      scheduledLead:
        "Estes pedidos já estão pagos e entram sozinhos na fila de preparo na hora certa. Recusar ainda dá tempo de avisar o cliente.",
      scheduledLocked:
        "Ainda não dá para aceitar: entra sozinho na fila quando faltar o tempo de preparo.",
      scheduledFor: "Agendado para {{when}}",
      // `deliveryCreated: false` — o aviso que os dois chamadores jogavam fora.
      noRunTitle: "Pedido aceito SEM corrida de entrega",
      noRunBody:
        "O pedido de {{name}} foi para a cozinha, mas nenhuma corrida foi criada. Abra a Central de Rotas e crie a corrida antes de a comida ficar pronta.",
      noRunDismiss: "Entendi",
      // Pausa de emergência, onde o turno acontece.
      pauseGroup: "Loja online",
      pauseAction: "Pausar loja",
      pauseTitle:
        "Para de aceitar pedidos novos pelo link. Os que já chegaram continuam na fila.",
      pauseFor: "{{minutes}} min",
      pauseReason: "Pausa de emergência pela tela de pedidos",
      paused: "Loja pausada até {{time}}",
      pausedReason: "Motivo: {{reason}}",
      pauseWhy: "Motivo",
      resume: "Voltar a receber",
      pauseFailed: "Não foi possível mudar a pausa da loja.",
      pauseBusy: "Aplicando…",
      rejectReason: "Motivo da recusa",
      confirmReject: "Confirmar recusa",
      title: "Pedidos do link",
    },
    storefrontAlert: {
      linkDown: "Falha ao consultar os pedidos do link — tentando de novo",
      channelDown:
        "Falha ao consultar os pedidos dos canais — tentando de novo",
      retry: "Tentar agora",
      // AGENDADO na campainha: sem a faixa, o cronômetro subindo é lido como
      // "está atrasando" e alguém manda produzir um pedido prometido para
      // amanhã.
      scheduled: "AGENDADO · {{when}}",
      scheduleAhead: "Falta {{clock}} para a hora combinada",
      scheduleLate: "Passou {{clock}} da hora combinada",
      noRunTitle: "Sem corrida de entrega",
      noRunBody:
        "O pedido de {{name}} foi aceito e não gerou corrida. Abra a Central de Rotas.",
      noRunDismiss: "Entendi",
      deliveryNotes: "Observações da entrega",
      soundBlocked: "O navegador bloqueou o som. Toque na tela para liberar.",
      acceptFailed: "Não consegui aceitar. Abra os pedidos e tente por lá.",
      viewOrders: "Ver pedidos",
      rejectHint: "Para recusar, abra os pedidos — o motivo é obrigatório.",
    },
    review: {
      title: "Pedido aguardando sua decisao",
      subtitleIfood:
        "Chegou do iFood. Aceitar confirma no aplicativo e abre a comanda.",
      subtitleLink:
        "Chegou pelo link publico. Aceitar abre a comanda na cozinha.",
      accept: "Aceitar pedido",
      accepting: "Aceitando...",
      reject: "Recusar",
      confirmReject: "Confirmar recusa",
      /** O botao diz que o comando esta indo — no lugar do cartao flutuante. */
      rejecting: "Recusando...",
      reasonLabel: "Motivo da recusa",
      reasonPlaceholder: "Ex.: item em falta, fora da area de entrega",
      reasonsLoading: "Buscando os motivos aceitos pelo iFood...",
      reasonsError:
        "Não foi possível carregar os motivos do iFood. Recusar exige um motivo da lista — tente de novo.",
      reasonsRetry: "Tentar de novo",
      reasonsEmpty:
        "O iFood não devolveu motivos para este pedido agora. Tente de novo em instantes.",
      reasonPick: "Motivo da recusa (lista do iFood)",
      quotaRemaining: "restam {{remaining}} de {{max}} em 12 h",
      quotaWarning:
        "última tentativa deste motivo nas próximas 12 h — depois dela o iFood ignora",
      quotaExhausted:
        "esgotado: o iFood ignora novas tentativas com este motivo até {{at}}",
      quotaExhaustedNoDate:
        "esgotado: o iFood ignora novas tentativas com este motivo por ora",
      quotaAlert:
        "Atenção: {{count}} motivo(s) de cancelamento chegaram ao limite do iFood nas últimas 12 h. Cancelar com um motivo esgotado não chega ao iFood — o pedido continuaria vivo lá.",
      reasonDetailLabel: "Detalhe para o registro (opcional)",
      reasonDetailPlaceholder: "Ex.: acabou o item principal do pedido",
      cancelOnPartner: "Cancelar no iFood",
      cancelOnPartnerTitle: "Cancelar este pedido no iFood",
      cancelOnPartnerSubtitle:
        "O pedido já foi aceito: o cancelamento é pedido ao iFood com um motivo da lista dele. A cozinha e a entrega param aqui na hora.",
      cancelOnPartnerConfirm: "Solicitar cancelamento",
      cancelOnPartnerSending: "Solicitando...",
    },
    status: {
      draft: "Rascunho",
      sent: "Enviado",
      inPreparation: "Em preparo",
      partiallyReady: "Parcialmente pronto",
      ready: "Pronto",
      delivered: "Entregue",
      cancelled: "Cancelado",
    },
    itemStatus: {
      draft: "Rascunho",
      queued: "Na fila",
      sent: "Enviado",
      inPreparation: "Em preparo",
      ready: "Pronto",
      delivered: "Entregue",
      cancelled: "Cancelado",
    },
    channel: {
      dineIn: "Mesa",
      partnerDineIn: "Salão · Totem",
      counter: "Balcão",
      takeaway: "Retirada",
      delivery: "Entrega",
    },
    common: {
      table: "Mesa {{code}}",
      tableFallback: "Mesa",
      orderNumber: "Pedido #{{id}}",
      /** Em pt, 0 cai na categoria "one": sem esta chave, "0 item". */
      items_zero: "{{count}} itens",
      items_one: "{{count}} item",
      items_other: "{{count}} itens",
      createdAtTime: "Criado às {{time}}",
      /**
       * Total que a tela NÃO tem como calcular (pedido de mesa cujo payload
       * veio sem os itens). Nunca "R$ 0,00": zero é um valor de dinheiro real.
       */
      totalUnknown: "—",
      totalUnknownHint:
        "Total indisponível: os itens deste pedido não vieram na resposta.",
    },
    timelineEvents: {
      created: "Pedido criado",
      sentToProduction: "Pedido enviado para produção",
      cancelled: "Pedido cancelado",
      cancelledWithReason: "Pedido cancelado: {{reason}}",
      stationFallback: "Produção",
      ticketCreated: "Ticket criado: {{station}}",
      ticketStarted: "{{station}} iniciou o preparo",
      ticketReady: "{{station}} marcou o ticket como pronto",
      ticketDelivered: "{{station}} entregou o ticket",
    },
    errors: {
      update: "Não foi possível atualizar o pedido.",
      notFound: "Pedido não encontrado. Atualize a lista.",
      draftOnly: "Este pedido já avançou e não pode ser cancelado por aqui.",
      permission: "Você não tem permissão para executar esta ação.",
    },
    intake: {
      counterTitle: "Pedido de balcão",
      takeawayTitle: "Pedido para retirada",
      backToChannels: "Voltar para canais",
      kicker: "Entrada omnicanal",
      channelQuestion: "Como o pedido chegou?",
      dialogDescription:
        "Escolha o canal e informe os itens para criar o pedido.",
      closeAria: "Fechar novo pedido",
      channelIntro:
        "Escolha o canal. Cozinha, bar, estoque, auditoria e IA recebem o mesmo pedido — só o atendimento muda.",
      channelDineIn: "Mesa",
      channelDineInDesc: "Abrir o salão, selecionar a mesa e criar a comanda.",
      channelCounter: "Balcão",
      channelCounterDesc: "Consumo imediato ou atendimento rápido sem mesa.",
      channelTakeaway: "Retirada",
      channelTakeawayDesc:
        "Produzir agora e identificar o cliente na retirada.",
      channelDelivery: "Entrega",
      channelDeliveryDesc:
        "Endereço, taxa, produção e roteirização integrados.",
      spine: "Pedido → produção → estoque → conclusão → indicadores → IA",
      customer: "Cliente",
      recommended: "recomendado",
      customerPlaceholder: "Nome para identificação",
      phone: "Telefone",
      phonePlaceholder: "(11) 99999-9999",
      note: "Observação de atendimento",
      notePlaceholderTakeaway: "Ex.: retirar às 19h, avisar quando pronto",
      notePlaceholderCounter: "Ex.: cliente aguardando no caixa",
      menuSearchAria: "Buscar no cardápio",
      menuSearchPlaceholder: "Buscar no cardápio…",
      loadingMenu: "Carregando cardápio…",
      removeProduct: "Remover {{name}}",
      addProduct: "Adicionar {{name}}",
      emptyMenu: "Nenhum produto disponível.",
      choose: "Escolher",
      chosenTitle: "Itens com escolhas",
      dropLine: "Remover a linha de {{name}}",
      sending: "Enviando…",
      submit: "Criar e produzir",
      createError: "Não foi possível criar o pedido.",
    },
    center: {
      restricted: "Acesso restrito",
      restrictedBody: "Seu perfil não pode visualizar a Central de Pedidos.",
      kicker: "Supervisão operacional",
      title: "Central de Pedidos",
      newOrder: "Novo pedido",
      liveOn: "Atualização ao vivo",
      liveOff: "Atualização periódica",
      // pt conta 0 como singular (CLDR): sem _zero a lista vazia dizia "0 pedido".
      ordersCount_zero: "{{count}} pedidos",
      ordersCount_one: "{{count}} pedido",
      ordersCount_other: "{{count}} pedidos",
      pageOf: "Página {{page}} de {{total}}",
      previous: "Anterior",
      next: "Próxima",
      disputes_one: "{{count}} disputa do iFood",
      disputes_other: "{{count}} disputas do iFood",
      disputeDeadline: "responda até {{time}}",
      autoPrint: {
        label: "Imprimir comanda automaticamente",
        hint: "Vale só neste aparelho — quem imprime é o navegador ligado na impressora. A configuração da filial continua mandando nas telas de produção e KDS.",
        printing_one: "Comanda do pedido do canal pronta para imprimir.",
        printing_other:
          "{{count}} comandas do canal na fila — uma de cada vez.",
        open: "Abrir comanda",
      },
      // O vigia: a impressão automática só funciona com a tela aberta, e até
      // aqui a queda dela era invisível. O selo diz o que o servidor sabe da
      // filial inteira — inclusive quando não conseguiu verificar.
      printFeed: {
        here: "Imprimindo neste aparelho",
        elsewhere_one: "Outro aparelho está imprimindo",
        elsewhere_other: "{{count}} aparelhos imprimindo",
        unattended: "Nenhum aparelho imprimindo",
        unattendedHint:
          "Nenhum navegador está consumindo a fila de impressão. Ligue a chave acima no computador ligado na impressora — as comandas do canal não saem sozinhas.",
        unknown: "Impressão automática: não foi possível verificar",
      },
    },
    toolbar: {
      allOrigins: "Todas as origens",
      filterOrigin: "Filtrar por origem",
      searchPlaceholder: "Buscar mesa, produto ou código",
      filterStatus: "Filtrar por status",
      allStatuses: "Todos os status",
      filterTable: "Filtrar por mesa",
      allTables: "Todas as mesas",
      filterPeriod: "Filtrar por período",
      periodToday: "Hoje (dia da filial)",
      period24h: "Últimas 24h",
      period7d: "Últimos 7 dias",
      lateOnly: "Só atrasados",
      sortOrders: "Ordenar pedidos",
      sortRecent: "Mais recentes",
      sortOldest: "Mais antigos",
      sortLate: "Mais atrasados",
      sortTable: "Por mesa",
      sortStatus: "Por status",
      refresh: "Atualizar pedidos",
      /** Status, periodo e ordenacao saem da barra e moram no popover. */
      filters: "Filtros",
      filtersHint: "status, período e ordenação",
      originAll: "Todos",
    },
    card: {
      critical: "Crítico",
      late: "Atrasado",
    },
    list: {
      loading: "Carregando pedidos...",
      emptyTitle: "Nenhum pedido encontrado",
      emptyBody: "Ajuste os filtros ou aguarde um novo pedido.",
    },
    metrics: {
      active: "Ativos",
      preparing: "Em preparo",
      ready: "Prontos",
      delivered: "Entregues",
      cancelled: "Cancelados",
      late: "Atrasados",
    },
    /**
     * O PROXIMO PASSO da linha. Os rotulos saem de `orders-next-action.ts`, que
     * devolve CHAVE — nenhuma tela escreve estes textos a mao, e por isso as
     * duas telas nao podem mais divergir sobre o mesmo pedido.
     */
    nextAction: {
      accept: "Aceitar",
      dispute: "Disputa",
      cancelRequest: "Cancelamento",
      /**
       * O parceiro cancelou e o pedido daqui continua vivo. Nao e "Concluido":
       * ha comida feita ou em producao e ninguem para recebe-la.
       */
      cancelledByPartner: "Cancelado no iFood",
      draft: "Rascunho",
      serveTable: "Servir na mesa",
      handedOff: "Entregue ao cliente",
      pickedUp: "Retirado pelo cliente",
      awaitDispatch: "Aguardando despacho",
      awaitCourier: "Aguardando entregador",
      awaitCustomer: "Aguardando cliente",
      notifyPartner: "Avisar o iFood",
      /**
       * iFood de ENTREGA cujo `deliveredBy` nao veio na lista: PRONTO, sem
       * verbo. Um verbo aqui mandaria despachar um pedido que o proprio iFood
       * pode estar coletando.
       */
      ready: "Pronto",
      late: "Atrasado",
      inProduction: "Em produção",
      enRoute: "Em rota",
      scheduled: "Agendado",
      done: "Concluído",
      cancelled: "Cancelado",
    },
    groups: {
      decidir: "Decidir agora",
      prontos: "Pronto para sair",
      producao: "Em produção",
      rota: "Em rota",
      agendados: "Agendados",
      concluidos: "Concluídos hoje",
      /** O que nao coube e ANUNCIADO, nunca escondido: "4 de 9". */
      countOf: "{{visible}} de {{total}}",
      show: "Mostrar {{count}}",
      collapse: "Recolher",
    },
    chips: {
      accept: "Aceitar",
      dispute: "Disputa",
      readyToGo: "Prontos p/ sair",
      lateOrders: "Atrasados",
    },
    row: {
      readySince: "pronto há {{clock}}",
      since: "há {{count}} min",
      dispatchedSince: "saiu há {{count}} min",
      /** A partir de 60 min o tempo vira horas ("há 2h08"), nunca "há 128 min". */
      sinceElapsed: "há {{elapsed}}",
      dispatchedSinceElapsed: "saiu há {{elapsed}}",
      /** O "pago" gravado pelo servidor vira chip neutro: fato, não alerta. */
      prepaidChip: "Pago no app",
      opensAt: "Abre a cozinha às {{time}}",
      overdue: "Vencido",
      isNew: "NOVO",
      /** O iFood mascara o nome ("****"): ausencia de nome nao e um nome. */
      maskedCustomer: "Cliente iFood",
    },
    detail: {
      loading: "Carregando detalhe...",
      emptyTitle: "Selecione um pedido",
      emptyBody: "Os itens, produção e histórico aparecerão aqui.",
      closeAria: "Fechar detalhe",
      /**
       * Só aparece na largura em que o detalhe vira FOLHA por cima da lista.
       * Tem palavra, e não só o X: quando a lista está coberta, o caminho de
       * volta não pode depender de o operador adivinhar um ícone.
       */
      backToList: "Voltar à lista",
      createdAt: "Criado às {{time}}",
      sentAt: "Enviado às {{time}}",
      channel: "Canal",
      channelOrders: "Pedidos",
      channelAvgTicket: "Ticket medio",
      items: "Itens",
      orderTotal: "Total do pedido",
      createdBy: "Criado por",
      fulfillment: "Atendimento",
      customer: "Cliente",
      customerFallback: "Não informado",
      phone: "Telefone",
      destination: "Destino",
      instruction: "Orientação",
      orderItems: "Itens do pedido",
      production: "Produção",
      stationFallback: "Estação",
      linkedBill: "Conta vinculada",
      billStatus: {
        open: "Conta aberta",
        requested: "Conta solicitada",
        partiallyPaid: "Conta parcialmente paga",
        paid: "Conta paga",
        closed: "Conta fechada",
        cancelled: "Conta cancelada",
      },
      billTotal: "Total da conta: {{amount}}",
      openTable: "Abrir mesa",
      viewKitchen: "Ver cozinha",
      viewBar: "Ver bar",
      viewBill: "Ver conta",
      cancelOrder: "Cancelar pedido",
      cancelReason: "Motivo do cancelamento",
      cancelReasonPlaceholder: "Informe o motivo para auditoria",
      back: "Voltar",
      cancelling: "Cancelando...",
      confirmCancel: "Confirmar cancelamento",
      /** Rótulo de acessibilidade da faixa de atalhos (mesa, cozinha, conta). */
      linksAria: "Atalhos do pedido",
    },
    /**
     * Os dois cartões do pedido de canal no detalhe: ENTREGA (quem vem, quais
     * códigos, para onde) e PAGAMENTO (cobrar ou não, quanto). Frases curtas
     * de propósito: cabem numa linha dentro do ladrilho do código.
     */
    channelCard: {
      deliveryTitle: "Entrega",
      takeoutTitle: "Retirada",
      dineInTitle: "Consumo no local",
      paymentTitle: "Pagamento",
      modeIfood: "Entregador do iFood",
      modeMerchant: "Entrega própria",
      modeTakeout: "Retirada no balcão",
      pickupLabel: "Coleta",
      localizerLabel: "Localizador",
      pickupShortHint: "Confira com o entregador",
      localizerShortHint: "Ligue e digite este código",
      codeHistory: "Pedido encerrado · códigos só para consulta",
      reference: "Ref.: {{reference}}",
      events_one: "{{count}} evento do iFood",
      events_other: "{{count}} eventos do iFood",
      readyHintCourier:
        "Avisa o iFood que o pedido já pode ser coletado pelo entregador.",
      readyHintCustomer:
        "Avisa o cliente, pelo iFood, que o pedido está pronto.",
    },
    /** Status da comanda de cada praça, na lista de produção do detalhe. */
    ticketStatus: {
      open: "Na fila",
      inPreparation: "Em preparo",
      ready: "Pronto",
      delivered: "Entregue",
      cancelled: "Cancelado",
    },
    channelLogistics: {
      title: "Logística do canal",
      loading: "Carregando logística...",
      loadError: "Não foi possível carregar a logística deste pedido agora.",
      empty: "Nenhum dado logístico foi confirmado para este pedido.",
      pickupCodeLabel: "Código de coleta",
      pickupCodeHint:
        "O entregador informa este código na retirada — confira antes de liberar a sacola.",
      localizerLabel: "Localizador do cliente",
      localizerHint:
        "O entregador digita este código de 8 dígitos no 0800 do iFood para falar com o cliente (telefone intermediado). Expira 3 horas depois da entrega.",
      courierFallback: "Entregador do iFood",
      vehicle: {
        motorcycle: "Moto",
        bicycle: "Bicicleta",
        car: "Carro",
      },
      events: {
        assignDriver: "Entregador alocado pelo iFood",
        goingToOrigin: "Entregador a caminho da loja",
        arrivedAtOrigin: "Entregador chegou à loja",
        collected: "Pedido coletado",
        arrivedAtDestination: "Entregador chegou ao cliente",
        driverDeallocated: "Entregador desalocado",
        returningToOrigin: "Entrega retornando à loja",
        returnedToOrigin: "Entrega devolvida à loja",
        addressChangeRequested: "Cliente pediu troca de endereço",
        pickupCodeRequested: "Coleta exige código de conferência",
        dropCodeRequested: "Entrega exige código do cliente",
        pickupCodeValidated: "Código de coleta validado",
        dropCodeValidated: "Código de entrega validado",
        cancellationRequestFailed: "iFood negou o cancelamento",
        cancellationRequested: "Cancelamento solicitado ao iFood",
        consumerCancellationRequested: "Cliente pediu o cancelamento pelo app",
        deliveryCancellationRequested: "Entrega do iFood pediu o cancelamento",
        consumerCancellationAccepted: "Cancelamento do cliente aceito",
        consumerCancellationDenied: "Cancelamento do cliente negado",
        cancelled: "Pedido cancelado no iFood",
      },
      checkPickup: "Conferir código da coleta",
      pickupCheckLabel: "Digite o código que o entregador informou",
      checkAction: "Conferir",
      checking: "Conferindo...",
      pickupValid: "Código confere.",
      pickupInvalid: "Código NÃO confere — não libere a sacola.",
      sourceLocal: "Conferência local, contra o valor do pedido.",
      sourcePartner: "Confirmado pelo iFood.",
      checkUnavailable:
        "Não foi possível conferir agora — tente novamente em instantes.",
      confirmDelivery: "Confirmar entrega com código do cliente",
      dropConfirmLabel: "Código que o cliente informou na porta",
      confirmAction: "Confirmar entrega",
      confirming: "Confirmando...",
      dropValid:
        "Entrega confirmada — o iFood conclui o pedido automaticamente.",
      dropInvalid: "Código inválido — confira com o cliente.",
      dropUnavailable:
        "O iFood não respondeu à confirmação agora. A entrega NÃO foi confirmada — tente de novo.",
      trackingButton: "Ver posição do entregador",
      trackingLoading: "Buscando posição...",
      trackingPosition: "Posição: {{latitude}}, {{longitude}}",
      trackingEta: "Previsão de entrega: {{time}}",
      trackingNoPosition: "O iFood ainda não informou a posição do entregador.",
      trackingNotAllocated:
        "Disponível depois que o iFood alocar o entregador — não funciona em loja de teste.",
      trackingNotIfood:
        "Este pedido não usa a logística do iFood — não há posição para mostrar.",
      trackingError:
        "O iFood não respondeu com a posição agora. Tente novamente em 30 segundos.",
    },
    channelSchedule: {
      chip: "Agendado",
      title: "Pedido agendado",
      deliveryAtLabel: "Entrega combinada",
      prepareAtLabel: "Iniciar preparo",
      receivedAtLabel: "Recebido",
      dontStartBefore:
        "Não inicie o preparo antes da hora — o cliente escolheu este horário e o prazo do iFood conta a partir dele.",
      whenToday: "hoje às {{time}}",
      whenTomorrow: "amanhã às {{time}}",
      whenDate: "{{date}} às {{time}}",
      queueChip: "Agendado · {{when}}",
    },
    channelDispute: {
      title: "Negociação do iFood",
      scenario: {
        afterDelivery: "O cliente contestou o pedido após a entrega.",
        afterDeliveryPartially:
          "O cliente contestou parte do pedido após a entrega.",
        preparationTime: "O iFood pediu revisão do tempo de preparo.",
        delay: "O pedido está atrasado e o cliente quer uma resposta.",
        unknown: "O iFood abriu uma negociação para este pedido.",
      },
      deadline: "Responda em {{time}}",
      expired: "Prazo esgotado — a partir daqui o iFood decide sozinho.",
      locked:
        "Você não tem permissão para responder esta negociação. Chame quem pode cancelar item de pedido antes do prazo acabar.",
      accept: "Aceitar",
      acceptReasonLabel:
        "Motivo do aceite (escolha um dos que o iFood ofereceu)",
      acceptDetailLabel: "Detalhe do motivo (opcional)",
      acceptSend: "Aceitar cancelamento",
      timeoutAccept:
        "Se ninguém responder até o prazo, o iFood ACEITA o cancelamento — com reembolso ao cliente.",
      timeoutReject:
        "Se ninguém responder até o prazo, o iFood REJEITA o cancelamento.",
      timeoutUnknown:
        "Se ninguém responder até o prazo, o iFood decide sozinho ({{action}}).",
      reject: "Rejeitar",
      rejectReasonLabel: "Motivo da rejeição (enviado ao iFood)",
      rejectSend: "Rejeitar disputa",
      proposeRefund: "Propor reembolso",
      refundLabel: "Valor do reembolso",
      proposeTime: "Propor mais tempo",
      minutesLabel: "Minutos adicionais",
      sendProposal: "Enviar proposta",
      responding: "Enviando resposta...",
      responded: "Resposta enviada ao iFood.",
      respondError:
        "O iFood não registrou a resposta agora. Tente de novo antes do prazo.",
      refundMax: "O iFood aceita reembolso de até {{amount}}.",
      refundAllowed: "Valores aceitos pelo iFood:",
      minutesAllowed: "Tempos aceitos pelo iFood:",
      minutesChip_one: "{{count}} min",
      minutesChip_other: "{{count}} min",
      unsupportedAlternatives:
        "O iFood também ofereceu: {{types}} — responda essa opção no Gestor de Pedidos.",
    },
    consumerCancel: {
      chip: "Cliente pediu cancelamento",
      title: "O cliente pediu para cancelar este pedido",
      requestedAt: "Pedido às {{time}}",
      deadline: "Responda em {{time}}",
      accept: "Aceitar cancelamento",
      deny: "Negar cancelamento",
      sending: "Enviando ao iFood...",
      decisionSent:
        "Decisão enviada ao iFood: {{decision}}. O desfecho chega como evento.",
      decisionRefused:
        "O iFood não registrou a decisão ({{decision}}) — ele já havia decidido ou recusou.",
      accepted: "Cancelamento aceito: o iFood cancelou o pedido.",
      denied: "Cancelamento negado: o pedido continua.",
      expired: "Prazo esgotado — o iFood decidiu sozinho.",
      locked:
        "Você não tem permissão para responder. Chame quem pode cancelar item de pedido antes do prazo acabar.",
      error: "Não consegui enviar a decisão agora. Tente de novo.",
    },
    channelDispatch: {
      button: "Saiu para entrega",
      sending: "Avisando o iFood...",
      done: "iFood avisado — saiu para entrega.",
      hint: "Entrega própria: avisa o iFood que o pedido saiu. Quem despacha pela Central de Rotas não precisa clicar aqui.",
      error: "Não consegui avisar o iFood agora. Tente de novo.",
      alreadyConcluded:
        "O iFood já encerrou este pedido (concluído ou cancelado). Não há mais saída para avisar.",
    },
    channelConclusion: {
      chip: {
        concluded: "Concluído pelo iFood",
        dispatched: "Saiu para entrega",
      },
    },
    channelCancel: {
      refusedTitle: "O iFood negou o cancelamento",
      refusedBody:
        "A recusa vale aqui, mas o pedido continua ativo no iFood — trate-o lá para a loja não ser penalizada.",
      chip: {
        requested: "Cancelamento solicitado ao iFood",
        cancelledByPartner: "Cancelado pelo iFood",
        refused: "iFood recusou o cancelamento",
        unconfirmed: "iFood não confirmou o cancelamento",
        notDelivered: "iFood não foi avisado",
      },
      requestedTitle: "Cancelamento solicitado ao iFood",
      requestedBody:
        "O pedido já parou aqui; o iFood ainda não respondeu. Ele só vira cancelado de verdade quando o iFood confirmar.",
      requestedBy: "Pedido por {{name}}",
      requestedReason: "Motivo: {{reason}}",
      requestedCode: "Código do catálogo: {{code}}",
      cancelledByPartnerTitle: "Cancelado pelo iFood",
      cancelledByPartnerBody:
        "O iFood confirmou o cancelamento. Conta e estoque foram acertados automaticamente quando possível.",
      unconfirmedTitle: "O iFood não confirmou o cancelamento",
      unconfirmedBody:
        "O pedido de cancelamento não teve resposta. Confira no Gestor de Pedidos antes de reabrir: o pedido pode estar vivo lá.",
      notDeliveredTitle: "O iFood não foi avisado",
      notDeliveredBody:
        "Esta conexão não envia cancelamento ao iFood. O pedido foi cancelado só aqui — trate-o no Gestor de Pedidos.",
      partnerReason: "Resposta do iFood: {{reason}}",
      reopenHint:
        "O pedido continua ativo no iFood. Reabra aqui para a cozinha voltar a produzi-lo, ou cancele-o no Gestor de Pedidos.",
      reopen: "Reabrir pedido",
      reopening: "Reabrindo...",
      reopened: "Pedido reaberto — a produção voltou ao estado anterior.",
      reopenError: "Não consegui reabrir o pedido agora. Tente de novo.",
    },
    channelPayment: {
      title: "Pagamento do canal",
      method: {
        credit: "Crédito",
        debit: "Débito",
        cash: "Dinheiro",
        pix: "Pix",
        mealVoucher: "Vale-refeição",
        foodVoucher: "Vale-alimentação",
      },
      brandFallback: "Cartão",
      prepaid: "Pago no aplicativo",
      payOnDelivery: "Cobrar na entrega",
      changeFor: "Levar troco para {{amount}}",
      benefitIfood: "Cupom do iFood",
      benefitMerchant: "Cupom da loja",
      benefitOther: "Cupom ({{sponsor}})",
      document: "CPF/CNPJ na nota",
      prepaidHint: "Não cobrar na entrega",
      collectAmount: "Cobrar na entrega · {{amount}}",
      deliveryFee: "Taxa de entrega",
      partnerFees: "Taxas do iFood",
      divergence:
        "Diferença de {{amount}} entre o total do iFood e a soma dos itens",
    },
    channelReady: {
      button: "Avisar que está pronto",
      sending: "Avisando o iFood...",
      done: "iFood avisado — pedido pronto.",
      error: "Não consegui avisar o iFood agora. Tente de novo.",
    },
    channelDelivery: {
      observationsTitle: "Observações da entrega",
      orderObservationsTitle: "Observações do pedido",
    },
    channelSla: {
      remaining: "Aceitar em {{time}}",
      warning: "Vencendo · {{time}}",
      overdue: "Aceite vencido há {{time}}",
    },
    timeline: {
      title: "Histórico do pedido",
      events_one: "{{count}} evento",
      events_other: "{{count}} eventos",
    },
    itemsList: {
      itemFallback: "Item {{id}}",
      notes: "Obs: {{notes}}",
    },
  },
  billing: {
    /*
     * O ESTORNO PELO PROVEDOR — dinheiro saindo da conta da loja.
     *
     * O tom é o de uma porta pesada: diz quanto sai, para quem vai, por qual
     * trilho, e que não há volta. A confirmação é o último lugar onde alguém
     * pode desistir, então ela não economiza palavra.
     */
    providerRefund: {
      title: "Estorno no provedor",
      hint: "Devolve pelo mesmo trilho que cobrou.",
      action: "Estornar no provedor",
      sending: "Enviando…",
      chargeRef: "Cobrança #{{id}} · {{status}}",
      railPix: "Pix integrado",
      railCard: "Cartão online",
      railTerminal: "Cartão na maquininha",
      railUnknown: "Cobrança integrada",
      confirmTitle: "Devolver {{amount}} ao cliente?",
      confirmBody:
        "O valor volta para quem pagou, pelo mesmo meio da cobrança ({{rail}} · {{provider}}). Não dá para escolher outro destino nem devolver só uma parte.",
      confirmWarning: "Não tem como desfazer: o dinheiro sai da conta da loja.",
      inFlight:
        "Já existe um estorno em andamento nesta cobrança. Espere o desfecho antes de pedir outro.",
      registered:
        "Estorno registrado. O valor aparece na conta quando o provedor confirmar.",
      queued: "Estorno registrado. O provedor confirma a devolução em seguida.",
      alreadyQueued:
        "Esta cobrança já tinha um estorno registrado. Nada foi enviado de novo.",
      unknownError: "O servidor recusou o estorno sem dizer o motivo.",
    },
    status: {
      open: "Aberta",
      paymentRequested: "Conta solicitada",
      partiallyPaid: "Parcialmente paga",
      paid: "Paga",
      closed: "Fechada",
      cancelled: "Cancelada",
    },
    paymentMethod: {
      cash: "Dinheiro",
      creditMachine: "Crédito na maquininha",
      debitMachine: "Débito na maquininha",
      pixExternal: "Pix externo",
      pixOnline: "Pix online",
      cardOnline: "Cartão online",
      /* Maquininha da CASA, cobrada pelo sistema: o cartao encostou no aparelho
         daqui, mas quem mandou cobrar foi o MaWall e o dinheiro caiu na conta
         Mercado Pago da filial. Sao rotulos separados de "na maquininha"
         (digitado a mao, extrato da adquirente da casa) e de "cartao online"
         (link, sem aparelho): tres origens, tres conferencias. */
      cardTerminalCredit: "Crédito na maquininha do sistema",
      cardTerminalDebit: "Débito na maquininha do sistema",
      voucher: "Voucher",
      courtesy: "Cortesia",
      channelPrepaid: "Pré-pago no marketplace",
      pending: "Pendente",
    },
    labels: {
      table: "Mesa {{code}}",
      delivery: "Entrega {{code}}",
      takeaway: "Retirada {{code}}",
      counter: "Balcão {{code}}",
      sale: "Venda {{code}}",
    },
    common: {
      billNumber: "Conta {{id}}",
    },
    workflow: {
      blockedSessionNotOpen: "A sessão da mesa não está aberta.",
      blockedDraftOrder:
        "Existe um pedido em rascunho. Envie ou resolva o pedido primeiro.",
      blockedProductionBeforeRequest:
        "Finalize a produção antes de pedir a conta.",
      requestTitle: "Solicitar a conta",
      requestDescription: "Encerra novos pedidos e inicia o recebimento.",
      registerRemainingTitle: "Registrar pagamento restante",
      registerTitle: "Registrar pagamento",
      remainingOpen: "{{amount}} ainda em aberto.",
      alreadyPaid: "A conta já está integralmente paga.",
      closeBillTitle: "Fechar conta",
      closeBillDescription:
        "Pagamento completo. A conta está pronta para fechamento.",
      openAmount: "Ainda existe valor em aberto.",
      saleDoneTitle: "Venda concluída",
      saleDoneDescription: "Pedido, recebimento e conta estão encerrados.",
      blockedProductionBeforeClose:
        "Finalize a produção antes de fechar a sessão.",
      closeSessionTitle: "Fechar sessão",
      sessionClosedTitle: "Sessão encerrada",
      closeSessionDescription:
        "A mesa será marcada como suja e seguirá para limpeza.",
      sessionClosedDescription: "Conta e sessão concluídas.",
      cancelledTitle: "Conta cancelada",
      cancelledDescription:
        "Consulte a timeline e a auditoria para entender o motivo.",
    },
    timeline: {
      title: "Timeline",
      events_one: "{{count}} evento",
      events_other: "{{count}} eventos",
      created: "Conta criada",
      paymentRequested: "Conta solicitada",
      paymentRegistered: "Pagamento externo registrado",
      discountApplied: "Desconto aplicado",
      closed: "Conta fechada",
      sessionClosed: "Sessão encerrada",
    },
    errors: {
      update: "Não foi possível atualizar a conta.",
      production: "Finalize a produção antes de continuar.",
      overRemaining: "O valor informado é maior que o restante da conta.",
      notPaid: "Registre o pagamento restante antes de fechar.",
      alreadyClosed: "Esta conta já foi fechada.",
      permission: "Você não tem permissão para executar esta ação.",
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
    /*
     * O RECIBO (17/09/2026): cabecalho com o que existe (tipo, hora de
     * abertura, pessoas, codigo), itens como recibo, pagamentos como linha
     * do tempo, ajustes, e o rodape fixo com a acao no tom da conta.
     */
    detail: {
      loading: "Carregando o recibo...",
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
    items: {
      empty: "Nenhum item lançado.",
      manual: "Item manual",
    },
    payments: {
      empty: "Nenhum pagamento registrado ainda.",
      user: "usuário {{id}}",
      change: "troco {{amount}}",
      reversedAt: "estornado {{time}}",
      reversedPartAt: "{{amount}} estornado {{time}}",
    },
    split: {
      title: "Dividir conta",
      hint: "Cada pagamento pode quitar uma parte independente.",
      wholeBill: "Conta inteira",
      part: "Parte",
      paid: "Paga",
      mode: "Modo de divisão",
      equal: "Igual por pessoa",
      bySeat: "Por assento",
      byItem: "Por item",
      count: "Quantidade de partes",
      names: "Nomes separados por vírgula (opcional)",
      apply: "Aplicar divisão",
      splitting: "Dividindo...",
      itemHint:
        "Distribua todas as unidades. Cada grupo precisa receber ao menos uma unidade.",
      item: "Item",
      group: "Parte {{index}}",
      balance: "Saldo",
      itemQuantity: "{{quantity}} un.",
      itemAllocationAria: "{{item}}, quantidade da parte {{group}}",
      allocated: "Completo",
      balanceQuantity: "{{balance}} un.",
      allocationIncomplete:
        "A alocação deve usar exatamente todas as unidades e preencher todas as partes.",
    },
    adjustments: {
      title: "Ajustes financeiros",
      auditHint: "Descontos e estornos ficam na trilha de auditoria.",
      discount: "Desconto / cortesia",
      refund: "Estornar pagamento fechado",
      void: "Cancelar pagamento",
      amount: "Valor",
      reason: "Motivo obrigatório",
      providerReference: "NSU / id do estorno no provedor",
      selectPayment: "Selecione o pagamento",
      /*
       * ROTULO ACESSIVEL, NAO SO PLACEHOLDER (17/09/2026).
       *
       * O placeholder some quando o operador comeca a digitar, entao ele nao e
       * rotulo: um leitor de tela anuncia "campo de edicao" e nada mais, e o
       * portao do navegador reprovou os quatro controles deste painel assim que
       * passou a ter conta de verdade para abrir. Sao campos de DINHEIRO, e
       * dois deles ("Valor", "Motivo obrigatorio") aparecem duas vezes na mesma
       * tela — um para desconto, outro para estorno. O nome precisa dizer qual.
       */
      discountAmountAria: "Valor do desconto",
      discountReasonAria: "Motivo do desconto",
      reversalPaymentAria: "Pagamento a estornar",
      reversalAmountAria: "Valor do estorno",
      reversalReasonAria: "Motivo do estorno",
      providerReferenceAria: "NSU ou id do estorno no provedor",
      apply: "Aplicar",
      confirm: "Confirmar estorno",
    },
    pix: {
      button: "Pix integrado (QR)",
      creating: "Gerando cobrança…",
      disabled:
        "Pix integrado desligado — configure o Mercado Pago nas credenciais do servidor.",
      createError: "Não foi possível gerar a cobrança Pix.",
      title: "Cobrança Pix",
      dialogAria: "Cobrança Pix integrada",
      close: "Fechar",
      qrAlt: "QR Code Pix",
      copy: "Copiar código copia-e-cola",
      copied: "Código Pix copiado.",
      copyError: "Não foi possível copiar o código.",
      waiting: "Aguardando pagamento…",
      paidSettling: "Pago! Registrando na conta…",
      settled: "Pix recebido e registrado na conta.",
      expired: "Cobrança expirou — gere uma nova.",
      failed: "Cobrança falhou no provedor.",
    },
    paymentForm: {
      errorAmount: "Informe um valor maior que zero.",
      errorOverRemaining: "O valor informado é maior que o restante da conta.",
      title: "Pagamento externo",
      remaining: "Restante {{amount}}",
      method: "Método",
      amount: "Valor",
      note: "Observação",
      optional: "Opcional",
      courtesyWarning:
        "Cortesia reduz o restante. Confirme a autorização antes de registrar.",
      pendingWarning:
        "Pendente cria somente um registro e não reduz o saldo da conta.",
      clickAgain: "Clique novamente para confirmar.",
      confirmTarget:
        "Confirme {{amount}} para {{target}}. Clique novamente para registrar.",
      received: "Valor recebido {{amount}}",
      change: "Troco {{amount}}",
      useRemaining: "Usar restante",
      registering: "Registrando...",
      confirmRegister: "Confirmar registro",
      register: "Registrar pagamento",
    },
  },
  floorIntel: {
    common: {
      table: "Mesa {{code}}",
      listOr: "{{items}} ou {{last}}",
      tables_one: "{{count}} mesa",
      tables_other: "{{count}} mesas",
    },
    risk: {
      staleOpen: "Sessão aberta há {{elapsed}} — revisar integridade",
      serviceCalled: "Cliente chamou atendimento",
      paymentRequested: "Conta solicitada, aguardando fechamento",
      seatedNoOrder: "{{minutes}}min sentado sem nenhum pedido",
      orderInProduction: "Pedido há {{minutes}}min em produção",
      readyWaiting_one: "{{count}} item pronto aguardando entrega",
      readyWaiting_other: "{{count}} itens prontos aguardando entrega",
      noNewOrder: "{{minutes}}min sem novo pedido",
      dirtyTable: "Mesa suja, precisa de limpeza",
      levelCalm: "Tranquila",
      levelAttention: "Atenção",
      levelHigh: "Risco alto",
      levelCritical: "Crítico",
    },
    heat: {
      consumptionLabel: "Consumo",
      stayLabel: "Permanência",
      delayLabel: "Atraso",
      movementLabel: "Movimento",
      consumptionHint: "Mais quente = mais gastou.",
      stayHint: "Mais quente = sentada há mais tempo.",
      delayHint: "Mais quente = pedido/conta/chamada esperando.",
      movementHint: "Mais quente = mais pedidos e ocupação.",
    },
    alerts: {
      service: {
        title: "Cliente chamando",
        action: "Ir até a mesa",
        waitingDetail: "Esperando há {{elapsed}}.",
        idleDetail: "{{elapsed}} sentado sem pedido.",
      },
      payment: {
        title: "Conta para fechar",
        action: "Abrir conta",
        detail: "Aguardando há {{elapsed}}.",
      },
      delay: {
        title: "Pedido atrasado",
        action: "Verificar produção",
        detail: "Em produção há {{minutes}}min.",
      },
      ready: {
        title: "Pronto para entregar",
        action: "Entregar agora",
        detail_one: "{{count}} item pronto na praça.",
        detail_other: "{{count}} itens prontos na praça.",
      },
      dirty: {
        title: "Mesa para limpar",
        action: "Marcar limpa",
        detail: "Liberar para o próximo cliente.",
      },
      integrity: {
        title: "Sessão pendente",
        action: "Revisar atendimento",
        detail:
          "Aberta há {{elapsed}}. Confirme ou encerre a sessão antes de usar o giro.",
      },
    },
    cockpit: {
      highSpend: {
        title: "{{label}} com consumo alto",
        detail: "{{amount}} em aberto há {{elapsed}}.",
        action: "Acompanhar mesa",
      },
      largeGroup: {
        title: "Grupo de {{capacity}}+ pode ser acomodado",
        detail: "Opções: {{options}}.",
        action: "Direcionar chegada",
        metric_one: "{{count}} opção",
        metric_other: "{{count}} opções",
      },
      groups: {
        ready: {
          title: "Itens prontos aguardando entrega",
          action: "Organizar entrega",
        },
        dirty: {
          title: "Mesas aguardando limpeza",
          action: "Priorizar limpeza",
        },
        flow: {
          title: "Mesas com consumo alto",
          action: "Acompanhar atendimento",
        },
      },
    },
    areas: {
      kitchen: "Cozinha",
      bar: "Bar",
      cashier: "Caixa",
      entrance: "Entrada",
      productionDetail: "{{preparing}} em preparo, {{ready}} pronto(s)",
      kitchenCalm: "Fila sem pressão",
      barCalm: "Bebidas em dia",
      cashierDetail: "{{amount}} para receber",
      cashierCalm: "Nenhuma conta esperando",
      entranceDetail: "{{seats}} lugares livres, {{dirty}} limpeza",
    },
    predictions: {
      reviewSession: "revisar sessão",
      releasingSoon: "girando · libera logo",
      awaitingFirstOrder: "aguardando 1º pedido",
      releasesIn: "libera em ~{{minutes}}min",
      onTrack: "no tempo ideal",
    },
    insights: {
      staleSessions_one:
        "{{count}} sessão está aberta há mais de 12h. Revise antes de confiar no giro.",
      staleSessions_other:
        "{{count}} sessões estão abertas há mais de 12h. Revise antes de confiar no giro.",
      staleSessionsCta: "Revisar sessão",
      noOrder: "{{label}} está há {{elapsed}} sem pedido. Envie um garçom.",
      noOrderCta: "Atender",
      readyToClose: "{{label}} pronta para fechar — {{amount}} a receber.",
      readyToCloseCta: "Abrir conta",
      releasingSoon_one: "{{count}} mesa deve liberar nos próximos 15 min.",
      releasingSoon_other: "{{count}} mesas devem liberar nos próximos 15 min.",
      freeTables_one: "{{count}} mesa livre agora — bom momento para encaixe.",
      freeTables_other:
        "{{count}} mesas livres agora — bom momento para encaixe.",
      avgTicket: "Ticket médio em {{amount}} no salão agora.",
      dirtyTable: "{{label}} aguardando limpeza para girar.",
      dirtyTableCta: "Liberar",
      calm: "Operação fluindo. Nenhuma ação urgente agora.",
    },
    summary: {
      noTables:
        "Nenhuma mesa cadastrada ainda. Monte o salão no editor do mapa para começar.",
      moodFull: "salão cheio",
      moodHealthy: "movimento saudável",
      moodQuiet: "movimento tranquilo",
      moodEmpty: "salão vazio",
      now: "Agora: {{mood}} — {{occupied}} de {{total}} mesas ocupadas ({{pct}}%), {{guests}} pessoas no salão.",
      risk: "Atenção: {{label}} com risco de insatisfação {{score}}% (confiança {{confidence}}%) — {{reason}}.",
      riskFallbackReason: "sinais combinados",
      production:
        "Produção sob controle: {{preparing}} item(ns) em preparo e {{ready}} pronto(s) para entrega.",
      allClear: "Tudo fluindo: nenhuma mesa em risco e produção em dia.",
      avgTicketSuffix: " · ticket médio {{amount}}",
      cash: "Caixa do turno: {{amount}} em {{closed}} conta(s) fechada(s){{ticket}}.",
      topConsumption:
        "Maior consumo agora: {{label}} com {{amount}} em aberto.",
    },
  },
  auth: {
    session: {
      expired: "Sua sessão expirou. Entre novamente para continuar.",
    },
    errors: {
      login: "Erro ao fazer login",
      mfaConfirm: "Erro ao confirmar o segundo fator",
      sessionEstablishment:
        "O acesso foi aceito, mas este navegador não conseguiu manter a sessão. Atualize a página e tente novamente.",
    },
    safeErrors: {
      accessUnavailable: "Este acesso não está disponível.",
      impersonationSecurityForbidden:
        "Encerre a sessão de suporte antes de alterar a segurança da conta.",
      invalidCredentials: "E-mail ou senha inválidos.",
      invalidResponse:
        "A resposta do serviço de autenticação não pôde ser validada.",
      loginConflict: "O estado da sessão mudou. Tente entrar novamente.",
      mfaAccessUnavailable: "Não foi possível confirmar este acesso.",
      mfaChallengeConflict: "Este desafio MFA já foi usado ou expirou.",
      mfaCodeInvalidOrExpired:
        "O código de autenticação é inválido ou expirou.",
      mfaEnrollmentRequired: "Ative o MFA antes de continuar.",
      mfaPermissionDenied:
        "Você não tem permissão para alterar o MFA desta conta.",
      mfaSettingsConflict:
        "O estado do MFA mudou. Atualize a página e tente novamente.",
      mfaStatusConflict: "O estado do MFA mudou. Atualize a página.",
      mfaStatusForbidden: "Não foi possível verificar o MFA desta conta.",
      mfaStepUpCancelled: "Confirmação MFA cancelada.",
      mfaStepUpRequired: "Confirme sua identidade para continuar.",
      networkFailure:
        "Não foi possível conectar ao serviço de autenticação. Tente novamente.",
      offline: "Sem conexão com o serviço de autenticação. Verifique sua rede.",
      passwordResetEmailUnavailable:
        "A recuperação por e-mail não está disponível neste servidor.",
      passwordResetForbidden:
        "Este link não pode concluir a alteração solicitada.",
      passwordResetInvalidLink:
        "Este link é inválido, expirou ou já foi usado.",
      privilegedPasswordWeak:
        "A senha não atende aos requisitos de segurança desta conta.",
      rateLimited:
        "Muitas tentativas foram feitas. Aguarde um momento e tente novamente.",
      reference: "referência: {{referenceId}}",
      requestAborted: "A solicitação foi interrompida. Tente novamente.",
      requestTimeout:
        "O serviço de autenticação demorou para responder. Tente novamente.",
      responseStreamFailure:
        "A conexão com o serviço de autenticação foi interrompida. Tente novamente.",
      securityCredentialInvalid:
        "Não foi possível confirmar a credencial de segurança. Revise os dados ou entre novamente.",
      sessionExpired: "Sua sessão expirou. Entre novamente para continuar.",
      sessionRenewalRequired:
        "Sua sessão precisa ser renovada. Entre novamente.",
      sessionRevoked:
        "Sua sessão foi encerrada. Entre novamente para continuar.",
      stepUpConflict: "O estado da confirmação mudou. Inicie-a novamente.",
      stepUpExpired: "A confirmação de segurança expirou. Tente novamente.",
      accountTemporarilyLocked:
        "Sua conta está bloqueada por {{retryAfterMinutes}} min após várias tentativas. Espere e tente de novo — a senha não mudou.",
      mfaEnrollmentExpired:
        "A chave de ativação expirou. Comece a ativação de novo.",
      mfaFactorInvalid:
        "Código incorreto. Confira o app autenticador; o código muda a cada 30 segundos.",
      mfaRecoveryCodeInvalid:
        "Código de recuperação inválido ou já usado. Cada código vale uma vez.",
      stepUpForbidden: "A confirmação de segurança não autorizou esta ação.",
      supportActionForbidden:
        "A sessão de suporte não pode concluir esta ação.",
      supportAuthorizationRequired:
        "A autorização da sessão de suporte precisa ser renovada.",
      supportReadOnly: "A sessão de suporte permite somente leitura.",
      supportSessionConflict:
        "O estado da sessão de suporte mudou. Atualize a página.",
      supportSessionEnded:
        "A sessão de suporte foi encerrada. Entre novamente.",
      tooEarly: "Aguarde um momento antes de tentar novamente.",
    },
    login: {
      title: "Entre no seu turno",
      brandAria: "Restaurant OS, controle operacional para restaurantes",
      heroTitle: "Pessoas no centro.",
      heroTitleEm: "Operação no mesmo ritmo.",
      heroLead:
        "Salão, cozinha e gestão trabalhando como uma equipe só — com contexto para decidir e liberdade para servir melhor.",
      flowAria: "Fluxo operacional",
      flowReceive: "Recebe",
      flowConnect: "Conecta",
      flowCare: "Cuida",
      footerTech: "Tecnologia que trabalha junto",
      footerPeople: "Pessoas / serviço / inteligência",
      secureLabel: "Identidade operacional",
      emailLabel: "E-mail",
      emailPlaceholder: "nome@empresa.com",
      emailInvalid: "Informe um e-mail válido.",
      passwordLabel: "Senha",
      passwordPlaceholder: "Digite sua senha",
      passwordMin: "A senha deve ter pelo menos 6 caracteres.",
      forgot: "Esqueci a senha",
      forgotInfo:
        "Se a conta estiver ativa, as instruções de recuperação serão enviadas.",
      forgotUnavailable:
        "A recuperação por e-mail ainda não está ativa neste servidor. Peça ao dono ou ao gerente para redefinir sua senha em Configurações, na aba de usuários.",
      forgotFailed:
        "Não foi possível concluir o pedido agora. Tente de novo em instantes.",
      forgotDevInfo: "Link de desenvolvimento: {{url}}",
      recoveryEmailRequired:
        "Informe o e-mail da conta para recuperar o acesso.",
      recoverySending: "Enviando…",
      hidePassword: "Ocultar senha",
      showPassword: "Mostrar senha",
      capsLock: "Caps Lock está ativado",
      remember: "Manter conectado neste dispositivo",
      verifying: "Verificando acesso",
      submit: "Entrar",
      success: "Entrando no seu turno",
      failed: "Não foi possível entrar.",
      securityNote: "Sessão protegida, acesso por perfil e ações registradas.",
    },
    // Credencial entregue pela plataforma e ainda pendente de troca.
    mustChange: {
      title: "Escolha a sua senha",
      body: "A senha que você usou para entrar foi definida por quem administra a plataforma. Enquanto ela valer, duas pessoas conhecem a mesma credencial de {{email}}.",
      deadline:
        "Esta senha vence em 72 horas. Depois disso ela deixa de funcionar e a entrada volta a ser só pelo link de uso único.",
      requestLink: "Receber o link para definir minha senha",
      sending: "Enviando…",
      // A rota responde igual exista ou não o e-mail: o texto não promete
      // entrega, só declara que o pedido foi aceito.
      sent: "Pedido enviado. Se {{email}} estiver ativo, o link de uso único chega em instantes — confira também o spam.",
      requestFailed:
        "Não foi possível pedir o link agora. Tente de novo em um minuto.",
      signOut: "Sair desta conta",
    },
    accountAction: {
      inviteTitle: "Ative seu acesso",
      inviteBody:
        "Defina sua própria senha para concluir o convite. O operador da plataforma nunca vê essa credencial.",
      resetTitle: "Crie uma nova senha",
      resetBody: "Este link é de uso único e possui validade limitada.",
      invalidLink: "O link está ausente ou inválido.",
      passwordLabel: "Nova senha",
      confirmLabel: "Confirme a nova senha",
      passwordMin: "Use entre {{min}} e {{max}} caracteres.",
      passwordMismatch: "As senhas não coincidem.",
      requirements: {
        privilegedIntro:
          "Esta conta comanda dinheiro e usuários: o servidor exige uma senha difícil de adivinhar, não apenas longa.",
        standardIntro: "O que o servidor exige para concluir:",
        length: "Entre {{min}} e {{max}} caracteres",
        phrase:
          "Uma frase com {{words}} ou mais palavras não relacionadas (ou {{chars}}+ caracteres misturando letras, números e símbolos)",
        noPattern: "Sem sequências (123456, qwerty) e sem letras repetidas",
        noIdentity: "Sem seu nome, seu e-mail ou o nome do restaurante",
        serverNote:
          "Os itens com marca são conferidos aqui. O último só o servidor verifica, porque é ele quem conhece seu nome e seu e-mail — a palavra final é dele.",
        status: {
          MET: "atendido",
          UNMET: "ainda falta",
          UNVERIFIABLE: "só o servidor verifica",
        },
      },
      strength: {
        label: "Força estimada",
        empty: "digite para ver",
        short: "curta demais",
        long: "longa demais",
        risky: "fácil de adivinhar",
        uncertain: "pode ser recusada",
        likelyStrong: "provavelmente passa",
        ok: "atende o exigido",
      },
      failed: "Não foi possível concluir a alteração.",
      saving: "Salvando…",
      save: "Salvar senha",
      completeTitle: "Senha definida com segurança",
      completeBody:
        "O link foi consumido e todas as sessões anteriores foram revogadas.",
      goToLogin: "Ir para o login",
    },
    mfa: {
      title: "Confirme sua identidade",
      subtitle:
        "Use o autenticador ou um dos seus códigos de recuperação para continuar.",
      stepTitle: "Segunda etapa de segurança",
      stepSubtitle: "Escolha como deseja confirmar este acesso.",
      methodAria: "Método de confirmação",
      totp: "Autenticador",
      recovery: "Recuperação",
      totpCodeLabel: "Código de 6 dígitos",
      recoveryCodeLabel: "Código de recuperação",
      totpDigits: "Digite os 6 dígitos do autenticador.",
      recoveryInvalid: "Digite um código de recuperação válido.",
      confirmFailed: "Não foi possível confirmar o segundo fator.",
      expiresPrefix: "Este desafio expira às",
      backToLogin: "Entrar com outra conta",
      confirming: "Confirmando código",
      submit: "Confirmar e entrar",
      enabledReauth: "MFA ativado. Entre novamente usando seu segundo fator.",
    },
    stepUp: {
      title: "Confirmação de segurança",
      subtitle:
        "Esta ação altera dados sensíveis e exige uma verificação recente.",
      checking: "Verificando sua proteção MFA…",
      disabledTitle: "Ative o MFA antes de continuar",
      disabledBody:
        "Acesse Configurações › Segurança, conclua a ativação e tente esta operação novamente.",
      understood: "Entendi",
      errorTitle: "Não foi possível iniciar a confirmação",
      statusFailed: "Não foi possível verificar o estado do MFA.",
      cancelled: "Confirmação MFA cancelada.",
      close: "Fechar",
      cancel: "Cancelar",
      confirming: "Confirmando…",
      submit: "Confirmar e continuar",
    },
    recovery: {
      kicker: "Proteção da conta",
      title: "Guarde seus códigos de recuperação",
      subtitle:
        "Eles são a sua única alternativa se você perder o acesso ao autenticador. Cada código funciona uma vez.",
      warning:
        "Esta lista não poderá ser exibida novamente. Salve-a agora em um gerenciador de senhas ou local seguro.",
      listAria: "Códigos de recuperação",
      copied: "Códigos copiados",
      copyAll: "Copiar todos",
      copyBlocked:
        "O navegador bloqueou a cópia. Selecione e copie os códigos manualmente.",
      ack: "Confirmei que os códigos estão guardados em local seguro.",
      finishReauth: "Concluir e entrar novamente",
      finish: "Concluir",
    },
  },
  boot: {
    loadingAria: "Restaurant OS está carregando",
    messages: {
      session: {
        eyebrow: "Acesso protegido",
        title: "Reconectando a operação",
        detail: "Validando identidade, filial e permissões.",
      },
      redirect: {
        eyebrow: "Jornada certa",
        title: "Levando você ao salão",
        detail: "Ajustando a experiência ao seu perfil.",
      },
      default: {
        eyebrow: "Inteligência operacional",
        title: "Colocando o turno em movimento",
        detail: "Conectando salão, produção e gestão.",
      },
      floor: {
        eyebrow: "Sala viva",
        title: "Abrindo o salão",
        detail: "Sincronizando planta, mesas e prioridades.",
      },
      kitchen: {
        eyebrow: "Produção",
        title: "Preparando a cozinha",
        detail: "Organizando fila, tempos e estações.",
      },
      bar: {
        eyebrow: "Produção",
        title: "Preparando o bar",
        detail: "Conectando pedidos e ritmo de serviço.",
      },
      delivery: {
        eyebrow: "Rotas ao vivo",
        title: "Traçando a operação",
        detail: "Atualizando entregas, equipe e território.",
      },
      waiter: {
        eyebrow: "Atendimento",
        title: "Abrindo o salão",
        detail: "Levando mesas e pedidos para a sua jornada.",
      },
      platform: {
        eyebrow: "Plataforma",
        title: "Preparando o controle",
        detail: "Carregando contas, segurança e governança.",
      },
    },
    language: {
      title: "Idioma da filial indisponível",
      body: "Não foi possível carregar os textos desta filial. Verifique a conexão e tente novamente.",
    },
    regionalization: {
      title: "Regionalização da filial indisponível",
      body: "Valores financeiros não serão exibidos com moeda ou fuso presumidos. Verifique a conexão e tente novamente.",
      retry: "Tentar novamente",
    },
  },
  viewportGate: {
    brandTagline: "Operação em tela grande",
    eyebrow: "Tela pequena",
    title: "A operação abre no tablet ou no computador",
    detailOperational:
      "Comandar mesas, produção, conta e caixa exige espaço para o mapa, os pedidos e a ação lado a lado. No celular, use o modo garçom: ele foi desenhado para uma mão, em pé, em movimento.",
    detailLargeSurface:
      "Esta área usa painéis largos — monitor de cozinha e console da plataforma. Abra num tablet, notebook ou monitor.",
    waiterCta: "Abrir modo garçom",
    waiterCtaHint: "Mesas, pedidos e conta na palma da mão",
    consultationAria: "Seções disponíveis nesta tela",
    consultationLabel: "Disponível aqui",
    diagnostic:
      "Largura atual {{width}}px · a operação precisa de {{minimum}}px",
  },
  shell: {
    profileFallback: "Operação",
    skipToContent: "Pular para o conteúdo principal",
    navAria: "Navegação principal",
    signals: {
      aria: "Saúde independente de rede, eventos e dados",
      network: "Rede",
      networkOnline: "Disponível",
      networkOffline: "Sem rede",
      events: "Eventos",
      eventsConnected: "Conectados",
      eventsSyncing: "Conectando",
      eventsDegraded: "Degradados",
      eventsOffline: "Offline",
      eventsError: "Falha",
      data: "Dados",
      dataLoading: "Carregando",
      dataConfirmed: "Confirmados",
      dataStale: "Desatualizados",
      dataOfflineCache: "Cache offline",
      dataFailed: "Falharam",
      dataUnavailable: "Indisponíveis",
      dataForbidden: "Sem permissão",
      dataUnknown: "Não observados",
      dataUpdatedAt: "Dados confirmados em {{timestamp}}",
    },
    rail: {
      pinsAria: "Módulos fixados",
      tipCount_one: "{{count}} em aberto",
      tipCount_other: "{{count}} em aberto",
    },
    modules: {
      open: "Todos os módulos",
      title: "Central de módulos",
      searchPlaceholder: "Filtrar módulos…",
      searchAria: "Filtrar módulos da central",
      closeAria: "Fechar central",
      recents: "Recentes",
      pinned: "Fixados",
      more: "Mais",
      pin: "Fixar {{name}} no rail",
      unpin: "Desafixar {{name}} do rail",
      pinLimit: "Limite de {{max}} fixados",
    },
    user: {
      menuAria: "Menu da conta — {{name}}",
      menuTitle: "Conta",
      preferences: "Preferências",
      theme: "Tema",
      themeLight: "Claro",
      themeDark: "Escuro",
      themeSystem: "Sistema",
      shortcuts: "Busca",
      closeShift: "Encerrar turno",
      personalData: "Meus dados",
      personalDataLoading: "Abrindo meus dados…",
    },
    theme: {
      toLight: "Mudar para tema claro",
      toDark: "Mudar para tema escuro",
    },
    live: {
      stateConnected: "Sincronizado",
      stateSyncing: "Sincronizando",
      stateDegraded: "Sincronização instável",
      stateOffline: "Offline",
      stateError: "Falha na sincronização",
      shiftCurrent: "Turno atual",
      shiftClosed: "Turno fechado",
      popoverTitle: "Sincronização e turno",
      closeAria: "Fechar",
      sectionShift: "Turno",
      openedAt: "Aberto às",
      openedBy: "Aberto por",
      duration: "Duração",
      openRegisters: "Caixas abertas",
      cashRegister: "Caixa",
      cashOpen: "Caixa aberto",
      cashClosed: "Caixa fechado",
      emptyShift: "Turno fechado",
      emptyShiftHint: "Abra o turno na seção Caixa para acompanhar aqui.",
      sectionConnection: "Sincronização",
      connectionState: "Estado da sincronização",
      lastUpdate: "Última atualização",
      noEvents: "Nenhum evento recebido",
      transport: "Transporte",
      reason: "Motivo",
      sectionActions: "Ações",
      syncNow: "Sincronizar agora",
      syncBusy: "Sincronizando…",
      viewActivity: "Ver atividade",
      retry: "Tentar novamente",
      openShift: "Abrir turno",
      closeShift: "Encerrar turno",
    },
    palette: {
      dialogAria: "Paleta de comandos",
      inputAria: "Busca global",
      placeholder: "Buscar páginas, mesas, pedidos, clientes…",
      groupNavigation: "Navegação",
      groupTables: "Mesas",
      groupOrders: "Pedidos",
      groupCustomers: "Clientes",
      groupActions: "Ações",
      tableLabel: "Mesa {{code}}",
      actionOpenTable: "Abrir Mesa {{code}}",
      actionLateOrders: "Ver pedidos atrasados",
      actionKitchen: "Ir para cozinha",
      actionCash: "Abrir caixa",
      actionDelivery: "Cadastrar entrega",
      actionAlerts: "Ver alertas ativos",
      hintEnter: "Enter",
      searching: "Buscando…",
      empty: 'Nada encontrado para "{{term}}"',
      emptyIdle: "Digite para buscar",
      resultsAria: "Resultados da busca",
      resultsCount_one: "{{count}} resultado",
      resultsCount_other: "{{count}} resultados",
      tableStatus: {
        AVAILABLE: "Livre",
        OCCUPIED: "Ocupada",
        WAITING_SERVICE: "Aguardando",
        ORDER_IN_PROGRESS: "Em pedido",
        WAITING_PAYMENT: "Pagamento",
        DIRTY: "Limpeza",
        BLOCKED: "Bloqueada",
      },
      orderStatus: {
        DRAFT: "Rascunho",
        SENT: "Enviado",
        IN_PREPARATION: "Em preparo",
        PARTIALLY_READY: "Parcial",
        READY: "Pronto",
        DELIVERED: "Entregue",
        CANCELLED: "Cancelado",
      },
    },
    brandTagline: "Inteligência operacional",
    expandNav: "Expandir navegação",
    collapseNav: "Recolher navegação",
    closeMenu: "Fechar menu",
    openMenu: "Abrir menu",
    contextAria: "Contexto atual",
    shiftInProgress: "Turno em andamento",
    railAria: "Atalhos da navegação",
    dockAria: "Atalhos do perfil",
    currentShift: "Turno atual",
    shiftContextAria: "Contexto do turno",
    navGroups: {
      now: {
        label: "Agora",
        desc: "Operação ao vivo",
      },
      service: {
        label: "Atender",
        desc: "Jornada do cliente",
      },
      management: {
        label: "Gerir",
        desc: "Negócio e desempenho",
      },
      system: {
        label: "Evoluir",
        desc: "Inteligência e sistema",
      },
    },
    realtime: {
      transport: "Transporte: {{transport}}",
      lastEvent: "Último evento: {{time}}",
    },
    search: {
      trigger: "Buscar no sistema",
      triggerAria: "Buscar uma área ou ação",
    },
    morePanel: {
      openAria: "Ver todas as áreas",
      moreTitle: "Mais áreas",
      kicker: "Todas as áreas",
      title: "Navegação do Restaurant OS",
      closeAria: "Fechar todas as áreas",
    },
    command: {
      kicker: "Comando rápido",
      title: "Aonde você quer ir?",
      closeAria: "Fechar busca",
      help: "Digite para filtrar as áreas. Use as setas para navegar pelos resultados, Enter para abrir e Escape para fechar.",
      placeholder: "Busque por salão, caixa, estoque, Sinapse…",
      inputAria: "Buscar área do sistema",
      results_one: "{{count}} resultado disponível.",
      results_other: "{{count}} resultados disponíveis.",
      resultsAria: "Resultados da busca",
      emptyTitle: "Nenhuma área encontrada",
      emptyHint: "Tente outro termo ou navegue pelas categorias.",
      navigate: "navegar",
      open: "abrir",
      footer: "Busca global Restaurant OS",
    },
    sinapse: {
      nudgeTitle: "A Sinapse te chama: {{title}} — {{message}}",
      askFull: "Pergunte à Sinapse — a inteligência do sistema",
      nudgeAria_one: "Sinapse tem {{count}} aviso: {{title}}",
      nudgeAria_other: "Sinapse tem {{count}} avisos: {{title}}",
      ask: "Pergunte à Sinapse",
    },
  },
  app: {
    brand: {
      tagline: "Feito para quem faz o serviço acontecer",
    },
  },
  menu: {
    common: {
      cancel: "Cancelar",
      saving: "Salvando...",
      closeForm: "Fechar formulário",
    },
    productType: {
      simple: "Simples",
      combo: "Combo",
      service: "Serviço",
    },
    errors: {
      generic: "Não foi possível concluir a alteração.",
      stationCreate: "Não foi possível criar a estação.",
      stationUpdate: "Não foi possível atualizar a estação.",
    },
    // Estado de venda resolvido por `lib/menu-product-state.js`. Cada `label` é
    // o rótulo curto da pendência; cada `explain` é a frase que aparece no lugar
    // do amontoado de badges quando aquele é o ÚNICO bloqueio.
    state: {
      badge: {
        selling: "Pode vender",
        paused: "Pausado",
        blocked: "Bloqueado",
      },
      kind: {
        block: "Bloqueio de venda",
        attention: "Atenção operacional",
        polish: "Organização",
      },
      issue: {
        inactive: {
          label: "Produto inativo",
          explain: "Inativo. Fora do cardápio até ser reativado.",
        },
        categoryInactive: {
          label: "Categoria inativa",
          explain:
            "Bloqueado: a categoria {{name}} está inativa, e o pedido é recusado no lançamento.",
        },
        noStation: {
          label: "Sem estação de preparo",
          explain:
            "Bloqueado: sem estação de preparo. Nenhuma praça receberia este item.",
        },
        stationInactive: {
          label: "Estação inativa",
          explain:
            "Bloqueado: a estação {{name}} está inativa e ninguém receberia o preparo.",
        },
        groupWithoutOption: {
          label: "Grupo obrigatório sem opção",
          explain:
            "Bloqueado: o grupo “{{name}}” exige uma escolha, mas nenhuma opção está ativa.",
        },
        groupShort: {
          label:
            "“{{name}}” pede {{min}} escolhas e só tem {{available}} opções ativas",
        },
        noPrepTime: { label: "Sem tempo de preparo" },
        noCategory: { label: "Sem categoria" },
        noCost: { label: "Custo não informado" },
        noImage: { label: "Sem imagem" },
        noSku: { label: "Sem SKU" },
      },
      explain: {
        selling: "Pode vender.",
        sellingWithAttention:
          "Pode vender, com {{count}} ponto de atenção na operação.",
        sellingWithAttention_other:
          "Pode vender, com {{count}} pontos de atenção na operação.",
        paused: "Pausado. Continua no cardápio, mas não pode ser pedido.",
        blockedMany: "Bloqueado por {{count}} motivos. Veja as pendências.",
      },
    },
    workspace: {
      subtitle: "Produtos, disponibilidade e rotas de preparo",
      summary:
        "{{total}} produtos · {{paused}} pausados · {{pending}} pendências",
      moreActions: "Mais ações",
      tabs: {
        products: "Produtos",
        modifiers: "Modificadores",
        production: "Produção",
      },
      modes: {
        catalog: "Catálogo",
        now: "Disponibilidade agora",
        showcase: "Vitrine do cliente",
        aria: "Modo do workspace de produtos",
      },
      showcase: {
        aria: "Vitrine do cliente",
        sectionsAria: "Seções do cardápio",
        intro:
          "Esta é a ordem em que o cliente vê os itens no link de pedidos.",
        scope:
          "Vale no link público de pedidos. No iFood e nos demais marketplaces o cardápio sai por nome: a publicação usa outra ordem de propósito, para não republicar o cardápio inteiro a cada mudança.",
        untouched:
          "Esta seção ainda não foi organizada, então quem decide a ordem é o nome — e o banco compara nome por código, o que joga os itens acentuados para o fim. Arraste um item para assumir o controle.",
        sectionOff:
          "Esta categoria está desligada: nenhum item dela aparece no link, em qualquer ordem.",
        lockedTitle: "Salve ou descarte a ordem antes de trocar de seção",
        moveUp: "Subir {{name}}",
        moveDown: "Descer {{name}}",
        moved: "{{name}} agora é o item {{position}} de {{total}}",
        discarded: "Ordem restaurada",
        dirty: "Ordem alterada e ainda não publicada",
        save: "Publicar ordem",
        saving: "Publicando...",
        discard: "Descartar",
        saved: "Ordem publicada. O link já mostra esta sequência.",
        conflict:
          "O cardápio mudou enquanto esta tela estava aberta: alguém criou, apagou ou moveu um produto desta seção. A lista foi recarregada — refaça a ordem e publique de novo.",
        flag: {
          soldOut: "Aparece esgotado",
          hidden: "Não aparece: produto inativo",
          sectionOff: "Não aparece: categoria desligada",
        },
        empty: {
          title: "Nenhum produto para organizar",
          body: "Cadastre produtos e eles aparecerão aqui na ordem em que o cliente vai vê-los.",
        },
      },
      create: {
        product: "Novo produto",
        group: "Novo grupo",
        station: "Nova estação",
        category: "Nova categoria",
      },
      health: {
        ready: "Catálogo pronto",
        blocked_one: "{{count}} bloqueio",
        blocked_other: "{{count}} bloqueios",
        attention_one: "{{count}} atenção",
        attention_other: "{{count}} atenções",
        polish_one: "{{count}} melhoria",
        polish_other: "{{count}} melhorias",
        paused_one: "{{count}} pausado",
        paused_other: "{{count}} pausados",
        aria: "Saúde do catálogo; cada número aplica um filtro",
      },
      categories: {
        aria: "Categorias",
        all: "Todas",
        none: "Sem categoria",
        collapse: "Recolher categorias",
        expand: "Expandir categorias",
        rename: "Renomear",
        inactive: "Inativa",
      },
      list: {
        aria: "Produtos",
        searchPlaceholder: "Buscar por nome ou SKU",
        searchAria: "Buscar produtos",
        filters: "Filtros",
        filtersActive: "Filtros ({{count}})",
        clearAll: "Limpar filtros",
        removeFilter: "Remover filtro {{label}}",
        count_one: "{{count}} produto",
        count_other: "{{count}} produtos",
        sortAria: "Ordenar por",
        sort: {
          name: "Nome",
          priceDesc: "Maior preço",
          priceAsc: "Menor preço",
          marginDesc: "Maior margem",
          state: "Pendências primeiro",
        },
        marginUnknown: "Margem não calculada",
        noStation: "Sem rota",
        noCategory: "Sem categoria",
        noSku: "Sem SKU",
        selectAria: "Selecionar {{name}}",
        selectAllAria: "Selecionar todos os produtos visíveis",
        actionsAria: "Ações de {{name}}",
        loading: "Carregando catálogo…",
        emptyCatalog: {
          title: "Nenhum produto cadastrado",
          body: "Cadastre o primeiro item para começar a vender.",
        },
        emptyCategory: {
          title: "Categoria vazia",
          body: "Nenhum produto nesta categoria ainda.",
        },
        emptyFiltered: {
          title: "Nenhum resultado",
          body: "Nenhum produto atende aos filtros aplicados.",
        },
      },
      filters: {
        title: "Filtros",
        close: "Fechar filtros",
        category: "Categoria",
        station: "Estação",
        availability: "Disponibilidade",
        status: "Estado do cadastro",
        type: "Tipo de produto",
        pending: "Pendências",
        image: "Imagem",
        route: "Rota de produção",
        any: "Qualquer",
        withImage: "Com imagem",
        withoutImage: "Sem imagem",
        withRoute: "Com rota",
        withoutRoute: "Sem rota",
        onlyBlocked: "Só bloqueados",
        onlyAttention: "Só com atenção",
        onlyPolish: "Só com melhorias",
        apply: "Aplicar",
      },
      inspector: {
        aria: "Detalhes do produto",
        close: "Fechar detalhes",
        empty: "Selecione um produto para ver os detalhes.",
        price: "Preço",
        cost: "Custo",
        margin: "Margem",
        category: "Categoria",
        station: "Estação",
        prepTime: "Preparo",
        minutes: "{{count}} min",
        modifiers: "Modificadores",
        noModifiers: "Nenhum grupo vinculado",
        updated: "Última alteração",
        readyLine_one: "Pronto para vender. {{count}} verificação concluída.",
        readyLine_other:
          "Pronto para vender. {{count}} verificações concluídas.",
        checksDone_one: "{{count}} verificação concluída",
        checksDone_other: "{{count}} verificações concluídas",
        issuesTitle: "Pendências",
        moreIssues_one: "e mais {{count}} pendência",
        moreIssues_other: "e mais {{count}} pendências",
        actions: {
          edit: "Editar",
          pause: "Pausar",
          resume: "Disponibilizar",
          duplicate: "Duplicar",
          deactivate: "Inativar",
          activate: "Reativar",
        },
      },
      bulk: {
        selected_one: "{{count}} produto selecionado",
        selected_other: "{{count}} produtos selecionados",
        clear: "Limpar seleção",
        pause: "Pausar",
        resume: "Disponibilizar",
        category: "Alterar categoria",
        station: "Alterar estação",
        deactivate: "Inativar",
        impactTitle: "Impacto desta ação",
        impactProducts_one: "{{count}} produto",
        impactProducts_other: "{{count}} produtos",
        impactStations_one: "{{count}} estação afetada",
        impactStations_other: "{{count}} estações afetadas",
        impactBlocked:
          "{{count}} já está bloqueado e continuará bloqueado depois desta ação.",
        confirm: "Confirmar",
        cancel: "Cancelar",
        running: "Aplicando…",
        partial: "{{done}} de {{total}} concluídos",
        failedItem: "{{name}}: {{reason}}",
      },
      now: {
        aria: "Disponibilidade do turno",
        groupByCategory: "Por categoria",
        groupByStation: "Por estação",
        pause: "Pausar",
        resume: "Disponibilizar",
        undo: "Desfazer",
        paused: "{{name}} pausado",
        resumed: "{{name}} disponível",
        empty: "Nenhum produto neste agrupamento.",
        unassigned: "Sem estação",
      },
    },
    saleChecks: {
      active: {
        label: "Produto ativo",
        okDetail: "Pode fazer parte do cardapio.",
        badDetail: "Produto arquivado nao aparece para a equipe.",
      },
      availability: {
        label: "Disponivel agora",
        okDetail: "Liberado para novos pedidos.",
        badDetail: "Indisponivel para venda ate ser reativado.",
      },
      routing: {
        label: "Roteamento de preparo",
        serviceLabel: "Sem producao",
        serviceDetail: "Servico nao precisa passar por cozinha ou bar.",
        sendsTo: "Envia para {{station}}.",
        stationFallback: "a estacao configurada",
        missing: "Escolha uma estacao para aparecer no pedido.",
      },
      stationActive: {
        label: "Estacao ativa",
        okDetail: "A rota de producao esta operacional.",
        badDetail: "A estacao vinculada esta inativa.",
      },
      category: {
        label: "Categoria",
        organizedIn: "Organizado em {{category}}.",
        categoryFallback: "categoria ativa",
        inactive: "A categoria esta inativa.",
        missing: "Sem categoria; ainda vende, mas fica ruim de encontrar.",
      },
      price: {
        label: "Preco de venda",
        configured: "{{price}} configurado.",
        zero: "Preco zerado deixa relatorios e venda inconsistentes.",
      },
      prepTime: {
        label: "Tempo de preparo",
        configured: "{{minutes}} min usado no KDS.",
        missing: "Defina o tempo para timers de cozinha/bar.",
      },
      inOrder: "No pedido",
      review: "Revisar",
    },
    categories: {
      kicker: "Categorias",
      title: "Organização do cardápio",
      create: "Criar categoria",
      all: "Todas",
      none: "Sem categoria",
      inactive: "Inativa",
      edit: "Editar {{name}}",
      emptyTitle: "Nenhuma categoria",
      emptyHint: "Crie Pratos, Bebidas ou Serviços para organizar os produtos.",
    },
    categoryForm: {
      editTitle: "Editar categoria",
      newTitle: "Nova categoria",
      fallbackTitle: "Organizar produtos",
      name: "Nome",
      namePlaceholder: "Ex.: Bebidas",
      sortOrder: "Ordem de exibição",
      activeLabel: "Categoria ativa",
      activeHint: "Produtos desta categoria podem aparecer no pedido",
      inactiveWarning:
        "Os produtos serão preservados, mas deixarão de aparecer em novos pedidos enquanto a categoria estiver inativa.",
      save: "Salvar categoria",
      errors: {
        nameRequired: "Informe um nome para a categoria.",
        sortInvalid: "A ordem precisa ser um número inteiro positivo.",
        saveFailed: "Não foi possível salvar a categoria.",
      },
    },
    center: {
      toasts: {
        productUpdated: "Produto atualizado.",
        productCreated: "Produto criado.",
        categoryUpdated: "Categoria atualizada.",
        categoryCreated: "Categoria criada.",
        availabilityOn: "{{name}} disponível para venda.",
        availabilityOff: "{{name}} marcado como indisponível.",
        deactivated: "Produto inativado e preservado no histórico.",
        reactivated:
          "Produto reativado. Revise a disponibilidade antes da venda.",
      },
      accessHint: "Seu perfil não pode visualizar produtos e categorias.",
      kicker: "Gestão do que é vendido",
      title: "Cardápio e Produtos",
      liveOn: "Atualização ao vivo",
      liveOff: "Atualização periódica",
      viewSwitchAria: "Área do cardápio",
      tabs: {
        products: "Produtos",
        modifiers: "Modificadores",
        stations: "Estações",
      },
      productsPanelAria: "Produtos do cardápio",
      productCount_one: "{{count}} produto",
      productCount_other: "{{count}} produtos",
      filteredHint: "Resultado dos filtros atuais",
      sortedHint: "Ordenados por categoria e nome",
      clearFilters: "Limpar filtros",
      closeMessage: "Fechar mensagem",
      /**
       * Nome que a cópia leva para o formulário. O produto só passa a existir
       * quando o operador salvar — duplicar abre o editor, não grava nada.
       */
      duplicateName: "{{name}} (cópia)",
    },
    ops: {
      panelAria: "Operacao do cardapio",
      visibility: "Visibilidade no pedido",
      visibleSummary:
        "{{visible}} de {{total}} produto(s) ativo(s) aparecem para venda agora.",
      priorityActions: "Acoes prioritarias",
      ready: "Cardapio pronto para venda.",
      priority: {
        high: "Alta",
        medium: "Media",
        low: "Baixa",
      },
      signals: {
        emptyMenu: {
          title: "Cardapio sem produtos",
          desc: "Crie o primeiro produto para liberar pedidos no salao.",
        },
        missingStation: {
          title: "Produtos sem estacao",
          desc: "Eles nao aparecem em novos pedidos ate receberem destino de cozinha ou bar.",
        },
        inactiveStation: {
          title: "Estacao inativa bloqueando venda",
          desc: "Produtos ativos apontam para uma rota de producao desligada.",
        },
        unavailable: {
          title: "Produtos ativos indisponiveis",
          desc: "A equipe nao consegue vender esses itens enquanto estiverem desligados.",
        },
        inactiveCategory: {
          title: "Categoria inativa em uso",
          desc: "Produtos ativos continuam cadastrados em uma categoria desativada.",
        },
        negativeMargin: {
          title: "Margem negativa",
          desc: "O custo estimado esta maior que o preco de venda em alguns produtos.",
        },
        zeroPrice: {
          title: "Preco zerado",
          desc: "Produtos com preco zero prejudicam venda, relatórios e fechamento.",
        },
        noCategory: {
          title: "Produtos sem categoria",
          desc: "Eles podem vender, mas ficam mais dificeis de encontrar no pedido.",
        },
      },
      actions: {
        createProduct: "Criar produto",
        viewProducts: "Ver produtos",
        openStations: "Abrir estacoes",
        viewExample: "Ver exemplo",
        filter: "Filtrar",
        reviewProduct: "Revisar produto",
        newCategory: "Nova categoria",
      },
      links: {
        sellNow: "Vender agora",
        blocked: "Bloqueados",
        stations: "Estacoes",
        categories: "Categorias",
        margin: "Margem",
        noRoute: "Sem rota",
        newProduct: "Novo produto",
      },
    },
    toolbar: {
      searchPlaceholder: "Buscar nome, SKU, categoria ou estação",
      categoryAria: "Filtrar por categoria",
      allCategories: "Todas as categorias",
      noCategory: "Sem categoria",
      stationAria: "Filtrar por estação",
      allStations: "Todas as estações",
      noStation: "Sem estação",
      statusAria: "Filtrar por status",
      statusAll: "Ativos e inativos",
      statusActive: "Somente ativos",
      statusInactive: "Somente inativos",
      availabilityAria: "Filtrar por disponibilidade",
      availabilityAll: "Qualquer disponibilidade",
      available: "Disponíveis",
      unavailable: "Indisponíveis",
      typeAria: "Filtrar por tipo",
      typeAll: "Todos os tipos",
      refresh: "Atualizar cardápio",
      newCategory: "Nova categoria",
      newProduct: "Novo produto",
    },
    availabilityToggle: {
      markUnavailable: "Marcar como indisponível",
      markAvailable: "Marcar como disponível",
      availableTitle: "Disponível para venda",
      unavailableTitle: "Indisponível para venda",
    },
    productForm: {
      editTitle: "Editar produto",
      newTitle: "Novo produto",
      fallbackTitle: "Cadastro do cardápio",
      name: "Nome",
      namePlaceholder: "Ex.: Burger clássico",
      description: "Descrição",
      descriptionPlaceholder: "Descrição interna do produto",
      category: "Categoria",
      noCategory: "Sem categoria",
      inactiveSuffix: " (inativa)",
      station: "Estação de preparo",
      noStation: "Sem estação",
      type: "Tipo",
      sku: "SKU",
      skuPlaceholder: "Código interno opcional",
      price: "Preço de venda",
      cost: "Custo estimado",
      prepTime: "Tempo de preparo (min) *",
      prepTimePlaceholder: "ex.: 5",
      imageUrl: "URL da imagem",
      gallery: {
        title: "Fotos adicionais (opcional)",
        hint: "Mostre outros ângulos do produto. Até 7 fotos além da capa, por links HTTPS públicos. A ordem abaixo será a ordem da galeria.",
        urlLabel: "Link da foto",
        add: "Adicionar foto",
        count: "{{count}} de {{max}} fotos adicionais",
        listLabel: "Fotos adicionais na ordem de exibição",
        photo: "Foto {{position}}",
        makeCover: "Definir capa",
        makeCoverLabel: "Definir foto {{position}} como capa",
        moveUp: "Mover foto {{position}} para antes",
        moveDown: "Mover foto {{position}} para depois",
        remove: "Remover foto {{position}}",
        previewUnavailable: "Prévia da foto {{position}} indisponível",
        added: "Foto adicionada. {{count}} fotos adicionais.",
        moved: "Foto movida para a posição {{position}}.",
        removed: "Foto removida da galeria.",
        coverChanged:
          "Capa alterada. A foto anterior foi preservada quando existente.",
        errors: {
          invalid:
            "Use um link HTTPS público de imagem, sem senha, fragmento, porta alternativa ou endereço interno.",
          duplicate:
            "Esta foto já está na capa ou na galeria. Escolha outra imagem.",
          limit:
            "Você pode adicionar até 7 fotos além da capa. Remova uma para incluir outra.",
          legacyCover:
            "A capa atual usa um endereço antigo que não pode entrar na galeria. Atualize o link da capa para HTTPS público antes de trocar, para preservar a foto.",
          pending:
            "Adicione a foto que está no campo de link ou limpe esse campo antes de salvar.",
        },
      },
      videoUrl: "URL do vídeo do produto (opcional)",
      videoHint:
        "Link HTTPS direto de MP4 ou WebM. A foto continua como capa. Recomendamos MP4 H.264, até 15 segundos e 8 MB; o cliente escolhe quando reproduzir. Hospede o arquivo em um endereço público estável, sem senha; links de YouTube e redes sociais não são arquivos de vídeo.",
      marginPreview: "Margem estimada",
      stationWarning:
        "Produto comum sem estação não poderá ser vendido até receber um destino de produção.",
      activeLabel: "Produto ativo",
      activeHint: "Faz parte do cardápio atual",
      availableLabel: "Disponível agora",
      availableHint: "Pode aparecer em novos pedidos",
      save: "Salvar produto",
      errors: {
        nameRequired: "Informe um nome para o produto.",
        videoUrlInvalid:
          "Informe uma URL HTTPS pública e direta terminada em .mp4 ou .webm, sem senha, fragmento ou porta alternativa.",
        priceNegative: "O preço não pode ser negativo.",
        costNegative: "O custo não pode ser negativo.",
        prepTimeRequired:
          "Informe o tempo de preparo (mín. 1 min) — ele controla o timer da cozinha/bar.",
        saveFailed: "Revise os dados e tente novamente.",
      },
    },
    recipe: {
      title: "Ficha técnica",
      calculating: "Calculando custo...",
      ingredientCount_one: "{{count}} ingrediente",
      ingredientCount_other: "{{count}} ingredientes",
      noComposition: "Sem composição cadastrada",
      marginUnavailable: "Margem indisponível",
      marginPercent: "{{percent}}% de margem",
      compositionHead: "Composição por unidade vendida",
      ingredientOption: "Ingrediente",
      quantityAria: "Quantidade utilizada",
      removeIngredient: "Remover ingrediente",
      addIngredient: "Adicionar ingrediente",
      instructions: "Instruções internas",
      instructionsPlaceholder: "Etapas ou observações de preparo",
      save: "Salvar ficha",
      emptyHint:
        "Cadastre os insumos para calcular custo e descontar estoque automaticamente na entrega.",
      edit: "Editar composição",
      updated: "Ficha técnica atualizada.",
      errors: {
        reviewItems: "Revise os ingredientes e as quantidades.",
        duplicateIngredient: "Cada ingrediente deve aparecer apenas uma vez.",
      },
    },
    list: {
      loading: "Carregando produtos...",
      emptyFilteredTitle: "Nenhum produto encontrado",
      emptyTitle: "Nenhum produto cadastrado",
      emptyFilteredHint: "Revise os filtros para ampliar a busca.",
      emptyHint: "Crie o primeiro produto para começar a vender no salão.",
    },
    status: {
      active: "Ativo",
      inactive: "Inativo",
      available: "Disponível",
      unavailable: "Indisponível",
    },
    stations: {
      title: "Estações de preparo",
      intro:
        "O produto só entra em pedido quando tem uma rota válida para Cozinha, Bar ou quando é um serviço sem produção.",
      activeCount: "ativas",
      routed: "produtos roteados",
      noStation: "sem estação",
      outOfOrder_one: "{{count}} produto fora do pedido",
      outOfOrder_other: "{{count}} produtos fora do pedido",
      nameLabel: "Nome da estação",
      namePlaceholder: "Ex.: Cozinha, Bar, Chapa, Sobremesas",
      typeLabel: "Tipo",
      kitchen: "Cozinha",
      bar: "Bar",
      creating: "Criando…",
      add: "Adicionar estação",
      emptyTitle: "Nenhuma estação criada",
      emptyBody: "Crie ao menos uma estação para liberar a venda de produtos.",
      productCount_one: "{{count}} produto",
      productCount_other: "{{count}} produtos",
      selling: "vendendo",
      activeState: "Ativa",
      inactiveState: "Inativa",
    },
  },
  modifiers: {
    common: {
      cancel: "Cancelar",
      saving: "Salvando...",
      closeForm: "Fechar formulário",
    },
    /**
     * Seletor de complementos da venda direta (Vender / Novo Pedido). Sem ele o
     * produto com grupo obrigatório entrava na sacola e o registro devolvia 400
     * em toda tentativa.
     */
    choice: {
      subtitle: "Escolha os complementos deste item",
      unitPrice: "Preço com as escolhas",
      add: "Adicionar · {{price}}",
      blocked: "Complete as escolhas obrigatórias para adicionar.",
      groupWithoutOption:
        "“{{name}}” é obrigatório e não tem nenhuma opção ativa. Cadastre uma opção em Cardápio › Modificadores para vender este produto.",
      loading: "Carregando complementos…",
      loadError: "Não foi possível carregar os complementos deste produto.",
    },
    selection: {
      chooseOne: "Escolha 1 opção.",
      chooseAtLeast_one: "Escolha pelo menos {{count}} opção.",
      chooseAtLeast_other: "Escolha pelo menos {{count}} opções.",
      chooseAtMost_one: "Selecione no máximo {{count}} opção.",
      chooseAtMost_other: "Selecione no máximo {{count}} opções.",
    },
    optionForm: {
      editTitle: "Editar opção",
      newTitle: "Nova opção",
      name: "Nome",
      price: "Preço adicional",
      order: "Ordem",
      description: "Descrição interna",
      activeLabel: "Disponível em novos pedidos",
      save: "Salvar opção",
      errors: {
        nameRequired: "Informe o nome da opção.",
        priceInvalid: "Informe um preço adicional válido.",
      },
    },
    groupForm: {
      kicker: "Grupo de escolhas",
      editTitle: "Editar grupo",
      newTitle: "Novo grupo",
      name: "Nome",
      description: "Descrição interna",
      min: "Mínimo",
      max: "Máximo",
      order: "Ordem",
      requiredLabel: "Escolha obrigatória",
      requiredHint: "O item só pode ser adicionado depois da seleção.",
      activeLabel: "Grupo ativo",
      activeHint: "Disponível para novos pedidos.",
      save: "Salvar grupo",
      errors: {
        nameRequired: "Informe o nome do grupo.",
        rangeInvalid: "Revise o mínimo e o máximo de escolhas.",
      },
    },
    center: {
      toasts: {
        groupUpdated: "Grupo atualizado.",
        groupCreated: "Grupo criado.",
        optionUpdated: "Opção atualizada.",
        optionCreated: "Opção criada.",
        optionPaused: "Complemento pausado aqui e nos canais publicados.",
        optionResumed:
          "Complemento voltou a ser oferecido aqui e nos canais publicados.",
      },
      searchPlaceholder: "Buscar grupo ou opção",
      statusAll: "Todos os status",
      statusActive: "Ativos",
      statusInactive: "Inativos",
      refresh: "Atualizar modificadores",
      newGroup: "Novo grupo",
      metrics: {
        groups: "Grupos",
        required: "Obrigatórios",
        options: "Opções",
        linkedProducts: "Produtos vinculados",
      },
      listTitle: "Grupos de modificadores",
      loading: "Carregando modificadores...",
      emptyTitle: "Nenhum grupo encontrado",
      emptyHint: "Crie escolhas reutilizáveis para os produtos do cardápio.",
      required: "Obrigatório",
      optional: "Opcional",
      inactive: "Inativo",
      choicesRange: "{{min}} a {{max}} escolha(s)",
      editGroup: "Editar grupo",
      option: "Opção",
      noOptions: "Nenhuma opção cadastrada.",
      optionAvailable: "Disponível",
      optionInactive: "Inativa",
      pauseOption: "Pausar {{name}} aqui e nos canais",
      resumeOption: "Voltar a oferecer {{name}} aqui e nos canais",
      noSurcharge: "Sem acréscimo",
      choicesExact_one: "{{count}} escolha",
      choicesExact_other: "{{count}} escolhas",
      choicesBetween: "{{min}} a {{max}} escolhas",
      productCount_one: "{{count}} produto",
      productCount_other: "{{count}} produtos",
      dialogGroup: "Grupo {{name}}",
    },
    selector: {
      required: "Obrigatório",
      chooseOne: "Escolha uma opção",
      upTo_one: "Até {{count}} opção",
      upTo_other: "Até {{count}} opções",
      included: "Incluso",
    },
    productPanel: {
      updated: "Personalização atualizada.",
      title: "Personalização",
      noGroups: "Produto sem escolhas adicionais",
      linkedCount_one: "{{count}} grupo vinculado",
      linkedCount_other: "{{count}} grupos vinculados",
      close: "Fechar",
      configure: "Configurar",
      noneLinked: "Nenhum grupo vinculado.",
      required: "Obrigatório",
      optional: "Opcional",
      optionCount_one: "{{count}} opção",
      optionCount_other: "{{count}} opções",
      moveUp: "Mover para cima",
      moveDown: "Mover para baixo",
      saveGroups: "Salvar grupos",
    },
  },
  inventory: {
    units: {
      unit: "un",
      kg: "kg",
      g: "g",
      l: "L",
      ml: "ml",
      box: "caixa",
      package: "pacote",
    },
    movement: {
      purchase: "Compra",
      saleConsumption: "Consumo por venda",
      manualIn: "Entrada manual",
      manualOut: "Saída manual",
      waste: "Perda",
      adjustment: "Ajuste",
      transferIn: "Transferência recebida",
      transferOut: "Transferência enviada",
    },
    wasteReason: {
      expired: "Vencimento",
      damaged: "Danificado",
      productionError: "Erro de produção",
      customerReturn: "Devolução",
      spillage: "Derramamento",
      other: "Outro",
    },
    errors: {
      generic: "Não foi possível concluir a operação.",
    },
    dialogs: {
      common: {
        cancel: "Cancelar",
        saving: "Salvando...",
        save: "Salvar",
      },
      shell: {
        description: "Preencha os campos e confirme para salvar as alteracoes.",
        close: "Fechar",
      },
      ingredient: {
        editTitle: "Editar ingrediente",
        newTitle: "Novo ingrediente",
        name: "Nome",
        namePlaceholder: "Ex.: Farinha de trigo",
        unit: "Unidade",
        initialStock: "Estoque inicial",
        minStock: "Estoque mínimo",
        avgCost: "Custo médio por unidade",
        activeLabel: "Ingrediente ativo",
        activeHint: "Disponível em receitas e movimentações",
        errors: {
          nameRequired: "Informe o nome do ingrediente.",
          valuesPositive:
            "Estoque, mínimo e custo precisam ser valores positivos.",
          saveFailed: "Revise os dados e tente novamente.",
        },
      },
      stock: {
        titleIn: "Registrar entrada",
        titleOut: "Registrar saída",
        titleAdjust: "Ajustar saldo",
        titleWaste: "Registrar perda",
        ingredient: "Ingrediente",
        select: "Selecione",
        newBalance: "Novo saldo",
        quantity: "Quantidade",
        quantityPlaceholder: "Em {{unit}}",
        unitCost: "Custo por unidade",
        wasteType: "Tipo de perda",
        note: "Observação",
        reason: "Motivo",
        reasonPlaceholderIn: "Ex.: compra emergencial",
        reasonPlaceholderOther: "Descreva por que o saldo foi alterado",
        currentBalance: "Saldo atual",
        registering: "Registrando...",
        confirm: "Confirmar",
        errors: {
          selectIngredient: "Selecione um ingrediente.",
          quantityInvalid: "Informe uma quantidade válida.",
          reasonRequired: "Informe o motivo da movimentação.",
          costInvalid: "Informe um custo válido.",
          saveFailed: "Não foi possível registrar a movimentação.",
        },
      },
      supplier: {
        editTitle: "Editar fornecedor",
        newTitle: "Novo fornecedor",
        name: "Nome",
        phone: "Telefone",
        email: "E-mail",
        document: "Documento",
        notes: "Observações",
        activeLabel: "Fornecedor ativo",
        activeHint: "Pode ser usado em novos pedidos de compra",
        errors: {
          nameRequired: "Informe o nome do fornecedor.",
          saveFailed: "Não foi possível salvar o fornecedor.",
        },
      },
      purchase: {
        title: "Novo pedido de compra",
        supplier: "Fornecedor",
        noSupplier: "Sem fornecedor",
        note: "Observação",
        items: "Itens",
        add: "Adicionar",
        ingredientOption: "Ingrediente",
        quantityAria: "Quantidade",
        unitCostAria: "Custo unitário",
        removeItem: "Remover item",
        totalEstimate: "Total estimado",
        creating: "Criando...",
        create: "Criar pedido",
        errors: {
          reviewItems: "Revise os ingredientes, quantidades e custos.",
          duplicateIngredient: "Cada ingrediente deve aparecer apenas uma vez.",
          saveFailed: "Não foi possível criar o pedido de compra.",
        },
      },
    },
    center: {
      toasts: {
        ingredientUpdated: "Ingrediente atualizado.",
        ingredientCreated: "Ingrediente criado.",
        movementRegistered: "Movimentação registrada.",
        supplierUpdated: "Fornecedor atualizado.",
        supplierCreated: "Fornecedor criado.",
        purchaseCreated: "Pedido de compra criado.",
        purchaseReceived: "Compra recebida e estoque atualizado.",
      },
      accessHint: "Seu perfil não pode visualizar o estoque.",
      kicker: "Controle operacional",
      title: "Estoque e insumos",
      liveOn: "Atualização ao vivo",
      liveOff: "Atualização periódica",
      refresh: "Atualizar",
      tabsAria: "Áreas do estoque",
      tabs: {
        menu: "Cardápio × estoque",
        ingredients: "Ingredientes",
        movements: "Movimentações",
        suppliers: "Fornecedores",
        purchases: "Compras",
      },
      metrics: {
        activeIngredients: "Ingredientes ativos",
        belowMin: "Abaixo do mínimo",
        outOfStock: "Sem estoque",
        stockValue: "Valor em estoque",
      },
      ops: {
        panelAria: "Prioridades do estoque",
        priorityNow: "Prioridade agora",
        zeroCount_one: "{{count}} ingrediente zerado",
        zeroCount_other: "{{count}} ingredientes zerados",
        belowMinCount_one: "{{count}} abaixo do mínimo",
        belowMinCount_other: "{{count}} abaixo do mínimo",
        withinMin: "Estoque dentro dos mínimos",
        zeroHint: "Reponha antes de continuar vendendo itens vinculados.",
        lowHint: "Planeje reposição para evitar bloqueio no cardápio.",
        okHint: "Nenhum ingrediente ativo exige reposição imediata.",
        viewZero: "Ver zerados",
        viewLow: "Ver baixos",
        openPurchases: "Compras abertas",
        awaitingReceipt: "{{amount}} aguardando recebimento.",
        openPurchasesButton: "Abrir compras",
        consumption24h: "Consumo 24h",
        consumedBySales: "{{amount}} baixados por venda.",
        restockQueue: "Fila de reposição",
        free: "Livre",
        currentVsMin: "{{current}} / min. {{minimum}}",
        buy: "Comprar",
        noRestock: "Sem reposição pendente com os saldos atuais.",
      },
      searchPlaceholder: "Buscar ingrediente",
      balanceFilterAria: "Filtrar por saldo",
      filterAll: "Todos",
      unitFilterAria: "Filtrar unidade",
      allUnits: "Todas as unidades",
      newIngredient: "Novo ingrediente",
      ingredientCount_one: "{{count}} ingrediente",
      ingredientCount_other: "{{count}} ingredientes",
      sortedByNeed: "Ordenados pela necessidade de reposição",
      loadingStock: "Carregando estoque...",
      emptySearch: "Nenhum ingrediente encontrado",
      table: {
        ingredient: "Ingrediente",
        balance: "Saldo",
        minimum: "Mínimo",
        avgCost: "Custo médio",
        status: "Status",
      },
      recipeCount_one: "{{count}} receita",
      recipeCount_other: "{{count}} receitas",
      detail: {
        emptyTitle: "Selecione um ingrediente",
        emptyHint: "Saldo, custo, receitas e histórico aparecerão aqui.",
        kicker: "Ingrediente selecionado",
        edit: "Editar ingrediente",
        inactive: "Inativo",
        currentBalance: "Saldo atual",
        minStock: "Estoque mínimo",
        avgCost: "Custo médio",
        stockValue: "Valor em estoque",
        in: "Entrada",
        out: "Saída",
        adjust: "Ajustar",
        waste: "Perda",
        createPurchase: "Criar compra",
        usedInProducts: "Usado em produtos",
        noRecipes: "Nenhuma ficha técnica usa este ingrediente.",
        lastMovements: "Últimas movimentações",
        noMovements: "Sem movimentações registradas.",
      },
      movements: {
        kicker: "Histórico auditável",
        title: "Movimentações de estoque",
        adjust: "Ajuste",
        loading: "Carregando movimentações...",
        empty: "Nenhuma movimentação encontrada",
        date: "Data",
        movement: "Movimento",
        quantity: "Quantidade",
        reason: "Motivo",
        cost: "Custo",
        noNote: "Sem observação",
      },
      suppliers: {
        kicker: "Base de compras",
        title: "Fornecedores",
        newSupplier: "Novo fornecedor",
        loading: "Carregando fornecedores...",
        empty: "Nenhum fornecedor cadastrado",
        noDocEmail: "Sem documento ou e-mail",
        phone: "Telefone",
        notInformed: "Não informado",
        purchases: "Compras",
        active: "Ativo",
        inactive: "Inativo",
        edit: "Editar fornecedor",
      },
      purchases: {
        kicker: "Reposição de estoque",
        title: "Pedidos de compra",
        newOrder: "Novo pedido",
        loading: "Carregando compras...",
        empty: "Nenhum pedido de compra",
        noSupplier: "Sem fornecedor",
        createdAt: "Criado em {{date}}",
        print: "Imprimir",
        receive: "Receber compra",
      },
      stockStatus: {
        ok: "Regular",
        low: "Baixo",
        out: "Zerado",
      },
      purchaseStatus: {
        draft: "Rascunho",
        ordered: "Pedido",
        partial: "Parcial",
        received: "Recebido",
        cancelled: "Cancelado",
      },
      closeMessage: "Fechar mensagem",
    },
    stockDiagnosis: {
      noPermission: "Sem permissão",
      noPermissionBody:
        "Este diagnóstico cruza cardápio e estoque, e exige as duas permissões.",
      loading: "Cruzando cardápio, ficha técnica e estoque…",
      loadFailed: "Não consegui montar o diagnóstico",
      retry: "Tentar de novo",
      kicker: "Estoque e cardápio",
      title: "O que não pode ser vendido hoje",
      filterAria: "Filtrar produtos",
      attention: "Precisa de atenção",
      all: "Todos ({{count}})",
      kpiPublishedWithoutStock: "publicados em canal sem lastro",
      kpiOut: "sem estoque",
      kpiUntracked: "vendem sem baixar estoque",
      kpiAtRisk: "acabando",
      allClearTitle: "Nada exige ação agora.",
      allClearBody:
        "Todo produto ativo tem ficha técnica e insumo acima do mínimo.",
      paused: "pausado",
      untrackedWhy:
        "Sem ficha técnica: cada venda deixa o estoque intacto, então o saldo dos insumos não reflete o que saiu.",
      registerRecipe: "Cadastrar ficha",
      min: "mín",
      buyUnlocks: "Comprar isto destrava mais venda",
      noDependents: "Nenhum produto do cardápio depende dele.",
      supports_one: "Sustenta {{count}} produto: {{list}}",
      supports_other: "Sustenta {{count}} produtos: {{list}}",
      coverage: {
        out: "Sem estoque",
        atRisk: "Acabando",
        untracked: "Sem ficha técnica",
        ok: "Com lastro",
      },
    },
    guidedRecipe: {
      kicker: "Cadastro guiado",
      close: "Fechar",
      channelWarn:
        "Este produto está publicado em {{channels}}. Sem ficha técnica, cada venda pelo canal deixa o estoque intacto.",
      question: "Este produto consome insumo do estoque?",
      yes: "Sim, tem receita",
      no: "Não, é comprado pronto",
      nothingTitle: "Nada a cadastrar, então.",
      nothingBody:
        "Produto comprado pronto não tem receita. Ele vai continuar aparecendo no diagnóstico como “sem ficha técnica”, porque hoje o sistema não tem como distinguir isso de um cadastro esquecido.",
      back: "Voltar",
      understood: "Entendi",
      quantityQuestion: "Quanto de cada insumo sai numa unidade vendida?",
      ingredientAria: "Insumo {{index}}",
      pickIngredient: "Escolha o insumo…",
      quantityAria: "Quantidade {{index}}",
      removeAria: "Remover insumo {{index}}",
      addLine: "Outro insumo",
      duplicated:
        "O mesmo insumo aparece duas vezes. Some as quantidades numa linha.",
      saveFailed: "Não consegui salvar a ficha técnica. Tente de novo.",
      saving: "Salvando…",
      save: "Salvar ficha",
    },
  },
  /*
   * O AVISO DE PESO DA FOTO, COMPARTILHADO PELAS TELAS QUE COLAM ENDERECO.
   *
   * Namespace proprio, e nao um ramo de `menu` ou de `settings`: as duas telas
   * que cadastram imagem (produto e identidade da loja) fazem o MESMO
   * julgamento, e o texto duplicado divergiria no primeiro ajuste — com a
   * agravante de `settings` viver numa parte lazy que a tela do cardapio nao
   * carrega. Aqui no nucleo os dois lados leem a mesma frase.
   *
   * As frases falam de DECISAO, nao de diagnostico: o dono precisa saber que
   * largura a loja usa e para quanto reduzir, porque nao existe upload no
   * sistema — o arquivo que ele apontar e exatamente o que o cliente baixa.
   */
  imageAdvice: {
    measuring: "Medindo a imagem…",
    broken:
      "Este endereço não carregou. Do jeito que está, o cliente vê um espaço vazio no lugar da foto.",
    size: "{{width}} × {{height}} px",
    weight: "{{size}} · cerca de {{seconds}} s numa conexão 4G lenta",
    ok: "Tamanho adequado — essa foto abre rápido no celular do cliente.",
    heavy:
      "Maior que o necessário: a loja mostra no máximo {{shown}} px de largura. Reduza para cerca de {{ideal}} px e a página abre bem mais rápido.",
    raw: "Foto de celular sem redimensionar. Cada cliente baixa ela inteira ao abrir a loja — reduza para cerca de {{ideal}} px de largura (a loja mostra no máximo {{shown}} px).",
  },

  /*
   * O CARTÃO DA FILA DO LINK PÚBLICO.
   *
   * Cada rótulo aqui é uma decisão que o operador toma em segundos, sob
   * pressão: por onde o pedido sai, quanto de troco levar, se o endereço
   * merece um telefonema antes de despachar.
   */
  publicOrderCard: {
    channelDelivery: "Entrega",
    channelTakeaway: "Retirada",
    channelCounter: "Balcão",
    channelDineIn: "Mesa",
    payCashOnDelivery: "Dinheiro na entrega",
    payCardOnDelivery: "Cartão na maquininha",
    payPixOnDelivery: "Pix na entrega",
    payVoucherOnDelivery: "Vale na maquininha",
    payPixOnline: "Pix — já pago no link",
    payCardOnline: "Cartão — já pago no link",
    changeNoAmount: "Troco para {{tendered}}",
    noChange: "Sem troco — leva contado",
    change: "Troco para {{tendered}} — levar {{change}}",
    // Marca, não barra: quem repete pode ser família, escritório ou wi-fi
    // compartilhado — a frase conta o fato e não sugere recusa.
    repeatCustomer: "{{count}}º pedido deste cliente na última hora",
    impreciseAddress:
      "Endereço aproximado (~{{meters}} m) — confirme por telefone antes de despachar",
    accept: "Aceitar e enviar à cozinha",
  },

  ui: {
    confirm: {
      confirm: "Confirmar",
      cancel: "Cancelar",
      processing: "Processando…",
    },
    table: {
      emptyTitle: "Nada por aqui",
    },
    toast: {
      close: "Fechar aviso",
    },
    comingSoon: {
      kicker: "Próxima camada",
    },
    realtime: {
      connected: "Tempo real ativo",
      reconnecting: "Reconectando…",
      offline: "Tempo real offline",
      reconnect: "Reconectar",
    },
    time: {
      now: "agora",
      // "0min" nao e um tempo: e o relogio dizendo que ainda nao comecou a
      // contar. Abaixo de um minuto o sistema fala "< 1 min", que compoe com
      // frase ("< 1 min de atendimento") e sozinho no chip da mesa.
      underMinute: "< 1 min",
    },
    status: {
      table: {
        available: "Disponível",
        occupied: "Ocupada",
        waitingService: "Chamando",
        orderInProgress: "Em preparo",
        waitingPayment: "Aguardando pagamento",
        dirty: "Suja",
        blocked: "Bloqueada",
      },
      order: {
        draft: "Rascunho",
        sent: "Enviado",
        inPreparation: "Em preparo",
        partiallyReady: "Parcialmente pronto",
        ready: "Pronto",
        delivered: "Entregue",
        cancelled: "Cancelado",
      },
      bill: {
        open: "Aberta",
        paymentRequested: "Conta solicitada",
        partiallyPaid: "Parcialmente paga",
        paid: "Paga",
        closed: "Fechada",
        cancelled: "Cancelada",
      },
      cashRegister: {
        open: "Aberto",
        closed: "Fechado",
      },
      reservation: {
        pending: "Pendente",
        confirmed: "Confirmada",
        seated: "Sentada",
        cancelled: "Cancelada",
        noShow: "No-show",
      },
      waitlist: {
        waiting: "Aguardando",
        called: "Chamado",
        seated: "Sentado",
        cancelled: "Cancelado",
        expired: "Expirado",
      },
      purchase: {
        draft: "Rascunho",
        ordered: "Pedido",
        partiallyReceived: "Parcialmente recebido",
        received: "Recebido",
        cancelled: "Cancelado",
      },
      alertSeverity: {
        info: "Informativo",
        warning: "Atenção",
        critical: "Crítico",
      },
      alertStatus: {
        open: "Aberto",
        acknowledged: "Em atendimento",
        resolved: "Resolvido",
        dismissed: "Ignorado",
      },
      paymentMethod: {
        cash: "Dinheiro",
        creditMachine: "Crédito na maquininha",
        debitMachine: "Débito na maquininha",
        pixExternal: "Pix externo",
        pixOnline: "Pix online",
        cardOnline: "Cartão online",
        /* Maquininha da CASA, cobrada pelo sistema: o cartao encostou no aparelho
           daqui, mas quem mandou cobrar foi o MaWall e o dinheiro caiu na conta
           Mercado Pago da filial. Sao rotulos separados de "na maquininha"
           (digitado a mao, extrato da adquirente da casa) e de "cartao online"
           (link, sem aparelho): tres origens, tres conferencias. */
        cardTerminalCredit: "Crédito na maquininha do sistema",
        cardTerminalDebit: "Débito na maquininha do sistema",
        voucher: "Voucher",
        courtesy: "Cortesia",
        channelPrepaid: "Pré-pago no marketplace",
        pending: "Pendente",
      },
      cashMovement: {
        opening: "Abertura",
        in: "Entrada",
        out: "Saída",
        withdrawal: "Sangria",
        closing: "Fechamento",
        adjustment: "Ajuste",
      },
    },
  },
  realtime: {
    errors: {
      generic: "Falha no realtime",
      transport: "Falha ao carregar o transporte realtime",
    },
  },
  api: {
    errors: {
      network:
        "Não foi possível conectar ao servidor. Verifique se a API está em execução.",
      timeout:
        "O servidor demorou mais do que o limite seguro. Tente novamente.",
      unavailable:
        "O serviço está temporariamente indisponível. Seus dados na tela foram preservados.",
      malformed:
        "A resposta do servidor não corresponde a esta versão do aplicativo.",
      http: "Erro HTTP {{status}} em {{path}}",
      sessionExpired: "Sua sessão expirou. Entre de novo para continuar.",
      forbidden: "Você não tem permissão para esta ação nesta filial.",
      notFound: "Isto não existe mais. Recarregue a tela.",
      conflict:
        "Alguém alterou isto antes de você. Recarregue e confira antes de repetir.",
      tooManyRequests: "Muitas tentativas seguidas. Espere um instante.",
    },
  },
  operatorErrors: {
    codes: {
      /*
       * TRANSPORTE DE SESSAO: cinco recusas do `CsrfOriginGuard` que NAO sao
       * de autoridade.
       *
       * Em 19/09/2026 a cozinha parou e leu "Você não tem permissão para
       * executar esta ação". Nao era cargo: remover o segundo fator apagou os
       * refresh tokens, o navegador seguiu com o cookie de sessao e o cookie
       * CSRF ficou para tras. O guard so olha metodo inseguro, entao a fila
       * (GET) continuou pintando e todo "Marcar pronto" (PATCH) morria em 403.
       * A frase generica de 403 mandou procurar `RolePermission`, e a saida
       * real — sair e entrar de novo — nao estava escrita em lugar nenhum.
       *
       * Por isso estas cinco dizem O QUE FAZER, nao o que faltou.
       */
      CSRF_TOKEN_INVALID:
        "Sua sessão ficou velha neste aparelho. Saia e entre novamente para continuar.",
      ORIGIN_REQUIRED_COOKIE_SESSION:
        "Sua sessão ficou velha neste aparelho. Saia e entre novamente para continuar.",
      ORIGIN_REQUIRED_UNSIGNED_MUTATION:
        "Esta ação não pôde ser confirmada como vinda desta tela. Recarregue a página e tente de novo.",
      ORIGIN_NOT_TRUSTED:
        "Esta tela está num endereço que o servidor não reconhece. Abra o sistema pelo endereço oficial e entre novamente.",
      CROSS_SITE_BLOCKED:
        "Esta ação partiu de outro site e foi bloqueada. Abra o sistema pelo endereço oficial e tente de novo.",
      /*
       * ENTREGA: os codigos que a troca de entregador pode devolver.
       *
       * A frase do servidor ja e copy de operador em pt-BR, mas ela nao viaja
       * para en-US — e um codigo traduzido tambem sobrevive a uma mudanca de
       * texto no servidor sem quebrar a traducao.
       */
      DELIVERY_REASSIGN_REQUIRED:
        'Esta entrega já tem outro entregador. Use "Trocar" e informe o motivo.',
      DELIVERY_REASSIGN_INVALID_STATE:
        "Só dá para trocar o entregador de uma entrega já atribuída e ainda não despachada.",
      DELIVERY_VERSION_MISMATCH:
        "Esta entrega mudou enquanto a tela estava aberta. Atualize e tente de novo.",
      DELIVERY_PARTNER_DRIVER_LIVE:
        "Cancele o entregador do parceiro antes de trocar o entregador da casa.",
      BILL_ALREADY_CLOSED: "Esta conta já está fechada.",
      BILL_CANCELLED: "Esta conta foi cancelada.",
      BILL_PENDING_PRODUCTION:
        "Existem itens em produção ou aguardando entrega. Finalize a produção antes de solicitar a conta.",
      BILL_DRAFT_ORDER:
        "Existe um pedido em rascunho. Envie ou resolva o pedido antes de solicitar a conta.",
      BILL_OVER_REMAINING: "Pagamento maior que o valor restante da conta.",
      BILL_DISCOUNTS_DISABLED:
        "Descontos estão desabilitados nas configurações da filial.",
      BILL_DISCOUNT_OVER_LIMIT:
        "Desconto acima do limite permitido nas configurações da filial.",
      BILL_SPLIT_BEFORE_REQUEST: "Solicite a conta antes de definir a divisão.",
      BILL_SPLIT_AFTER_PAYMENT:
        "A divisão não pode ser alterada depois do primeiro pagamento.",
      BILL_NO_BALANCE_TO_SPLIT: "Conta sem saldo para dividir.",
      ACCOUNT_TEMPORARILY_LOCKED:
        "Sua conta está bloqueada por {{retryAfterMinutes}} min após várias tentativas. Espere e tente de novo — a senha não mudou.",
      MFA_FACTOR_INVALID:
        "Código incorreto. Confira o app autenticador; o código muda a cada 30 segundos.",
      MFA_ENROLLMENT_EXPIRED:
        "A chave de ativação expirou. Comece a ativação de novo.",
      MFA_ENROLLMENT_REQUIRED:
        "Esta ação exige verificação em duas etapas. Cadastre em Configurações → Minha segurança.",
      IMPERSONATION_ACCOUNT_SECURITY_FORBIDDEN:
        "Segurança da conta não pode ser alterada durante uma sessão de suporte.",
      IDEMPOTENCY_RECONCILED_NO_RETRY:
        "Este pagamento foi reconciliado sem reexecução. Confira o estado atual da conta antes de repetir.",
    },
  },
  delivery: {
    ifoodDriver: {
      kicker: "Sob Demanda",
      rowCta: "Entregador iFood",
      closeAria: "Fechar o painel do entregador do iFood",
      loading: "Consultando o estado do entregador…",
      loadError: "Não foi possível ler o estado do entregador agora.",
      retry: "Tentar novamente",
      quoteIntro:
        "Consulte preço e prazo antes de chamar. A cotação vale por poucos minutos e nada é solicitado até você confirmar.",
      quoteCta: "Consultar preço e prazo",
      quoting: "Consultando…",
      quoteError: "Não foi possível cotar agora.",
      quoteAgain: "Cotar de novo",
      quoteFee: "Taxa da entrega",
      quoteEta: "Prazo estimado",
      quoteValidFor: "Cotação válida por {{seconds}} s.",
      quoteNoExpiry: "O parceiro não informou validade para esta cotação.",
      quoteExpired: "Cotação vencida. Cote de novo antes de confirmar.",
      confirmCta: "Chamar entregador iFood",
      requesting: "Solicitando…",
      requestError: "Não foi possível solicitar o entregador.",
      requestQuoteMismatch:
        "A cotação mudou desde que apareceu na tela. Cote de novo antes de chamar.",
      requestQuoteRequired:
        "Cote o frete do iFood antes de chamar o entregador.",
      requestNoConnection:
        "A conexão usada na cotação não está mais ativa nesta filial.",
      requestNotQuotable:
        "Só entrega pendente ou atribuída pode receber entregador do iFood.",
      requestExternalDeliveryMissing:
        "Esta versão da integração não registra pedido externo no iFood, então uma entrega criada aqui ainda não vira Sob Demanda.",
      requestRefused:
        "O iFood recusou o pedido de entregador. Ninguém foi acionado — dá para tentar de novo ou usar a sua equipe.",
      requestUnconfirmed:
        "Não deu para confirmar com o iFood se o entregador foi acionado. PODE haver um a caminho: aguarde este painel atualizar antes de despachar a sua equipe.",
      requestAlreadyLive:
        "Esta entrega já tem um pedido de entregador do iFood em andamento.",
      requestOwnCourier:
        "Esta entrega já está com um entregador da casa. Tire a atribuição antes de chamar o iFood.",
      unconfirmedTitle: "Sem confirmação do iFood",
      searchingTitle: "Procurando entregador",
      searchingBody:
        "O iFood aceitou o pedido e está procurando alguém. Isso ainda não garante entregador — este painel muda sozinho quando alguém aceitar.",
      assignedTitle: "Entregador a caminho",
      assignedBody: "Um entregador do iFood assumiu esta entrega.",
      failedTitle: "Nenhum entregador assumiu",
      failedNoReason: "O iFood não informou o motivo.",
      cancelledTitle: "Entregador cancelado",
      cancelledBody:
        "O pedido do cliente continua de pé; só o entregador do iFood foi dispensado.",
      feeLabel: "Taxa",
      feeUnknown: "Não informada",
      etaLabel: "Prazo",
      etaValue: "{{minutes}} min",
      etaUnknown: "Não informado",
      safeLabel: "Safe Delivery",
      safeUnknown: "Sem leitura",
      trackingLabel: "Link de rastreio do cliente",
      trackingCopy: "Copiar link",
      trackingCopied: "Copiado",
      trackingHint: "Mande este link ao cliente para ele acompanhar a entrega.",
      cancelCta: "Cancelar entregador",
      cancelConfirmBody:
        "Cancelar dispensa apenas o entregador do iFood. O pedido do cliente continua de pé e você pode chamar de novo ou usar a sua equipe.",
      cancelConfirmCta: "Sim, cancelar entregador",
      cancelBack: "Voltar",
      cancelling: "Cancelando…",
      cancelError: "Não foi possível cancelar o entregador.",
      registerAndConfirmCta: "Registrar no iFood e chamar entregador",
      registeredTitle: "Pedido registrado no iFood",
      registeredBody:
        "O pedido já existe no iFood, mas NÃO há entregador nesta entrega. Para tentar de novo, chame o entregador por aqui — registrar outra vez faria o cliente virar dois pedidos lá dentro.",
      unconfirmedRegisterTitle: "Registro sem confirmação do iFood",
      externalTitle: "Pedido no iFood",
      externalIntro:
        "Esta entrega nasceu aqui e ainda não existe no iFood. Para chamar o entregador é preciso registrar o pedido lá, e o iFood exige o endereço em campos separados.",
      externalReference: "Endereço da entrega: {{address}}",
      externalNeedQuote:
        "Consulte preço e prazo primeiro: é a cotação que abre o registro deste pedido.",
      externalBlocked:
        "Complete os dados do pedido acima para liberar a chamada do entregador.",
      externalSave: "Salvar dados do pedido",
      externalSaving: "Salvando…",
      externalSaveError: "Não foi possível salvar os dados do pedido.",
      externalInvalid:
        "Alguns campos não estão em formato utilizável e nada foi salvo:",
      externalReady: "Vai para o iFood como: {{address}} · {{phone}}",
      externalEdit: "Editar",
      errorReason: "Motivo do iFood: {{reason}}",
      externalIncomplete:
        "Faltam dados obrigatórios da entrega para registrar o pedido no iFood. Complete os campos marcados acima.",
      externalRefused:
        "O iFood recusou o registro do pedido. Nenhum pedido foi criado lá: corrija o dado apontado e tente de novo.",
      externalUnconfirmed:
        "Não deu para confirmar se o pedido foi registrado no iFood. PODE existir um pedido lá: confira no Portal do iFood antes de tentar de novo, senão o mesmo cliente vira dois pedidos.",
      externalAlreadyDone:
        "Este pedido já foi registrado no iFood; os dados enviados não mudam mais.",
      field: {
        street: "Rua",
        number: "Número",
        complement: "Complemento",
        district: "Bairro",
        city: "Cidade",
        state: "UF",
        postalCode: "CEP",
        phone: "Telefone do cliente",
      },
      gap: {
        CUSTOMER_NAME: "A entrega está sem o nome do cliente.",
        PHONE: "Telefone do cliente inválido: o iFood exige DDD e número.",
        STREET: "Falta o nome da rua.",
        NUMBER: "Falta o número do endereço (use S/N quando não houver).",
        DISTRICT:
          "Falta o bairro. O iFood exige bairro; sem ele o entregador vai para a rua certa do bairro errado.",
        CITY: "Falta a cidade.",
        STATE: "Falta a UF, com duas letras.",
        POSTAL_CODE: "Falta o CEP, com oito dígitos.",
        COORDINATES:
          "A entrega está sem coordenadas. Corrija o endereço na Central de Rotas antes de chamar o iFood.",
        ITEMS: "A entrega está sem itens.",
        ITEM_PRICE:
          "Os itens desta entrega estão sem preço. O iFood cobra o valor de cada item, e ele só existe quando a entrega está ligada a um pedido.",
        MERCHANT_FEE:
          "Esta entrega está sem taxa de entrega registrada. Configure o endereço da loja e as zonas de entrega para a taxa ser calculada.",
      },
      unavailable: {
        NO_COVERAGE: "Endereço fora da área atendida pelo iFood.",
        ORDER_STATUS_INVALID:
          "Este pedido não está em um estado que aceite entregador do iFood agora.",
        ADAPTER_WITHOUT_SHIPPING:
          "Esta versão da integração não fala Sob Demanda com o iFood.",
        CHANNEL_SHIPPING_PROVIDER_ERROR: "O iFood não conseguiu cotar agora.",
        QUOTE_MALFORMED:
          "O iFood respondeu a cotação em um formato que não dá para ler.",
        QUOTE_WITHOUT_ID:
          "O iFood cotou sem devolver o código da cotação — sem ele não dá para chamar o entregador.",
        IFOOD_SHIPPING_FORBIDDEN:
          "O módulo Sob Demanda não está habilitado neste aplicativo do Portal.",
        IFOOD_QUOTE_INVALID:
          "A cotação foi pedida sem o identificador do pedido no iFood.",
        IFOOD_QUOTE_COORDINATES_INVALID:
          "Esta entrega está sem coordenadas válidas. Corrija o endereço antes de cotar.",
        IFOOD_QUOTE_FAILED: "O iFood recusou a cotação desta entrega.",
        IFOOD_QUOTE_MALFORMED:
          "O iFood respondeu a cotação em um formato que não dá para ler.",
        IFOOD_QUOTE_WITHOUT_ID:
          "O iFood cotou sem devolver o código da cotação — sem ele não dá para chamar o entregador.",
        IFOOD_CREDENTIALS_DISABLED:
          "As credenciais do iFood não estão configuradas nesta conexão.",
        IFOOD_AUTH_FAILED: "O iFood não autenticou esta conexão agora.",
        IFOOD_AUTH_INVALID: "O iFood recusou as credenciais desta conexão.",
        IFOOD_SECRET_INVALID:
          "O segredo desta conexão com o iFood está inválido.",
      },
      unavailableOther: "O iFood não cotou esta entrega: {{reason}}",
      pill: {
        QUOTED: "Cotado",
        REQUESTED: "Procurando",
        ASSIGNED: "Entregador iFood",
        FAILED: "Sem entregador",
        CANCELLED: "Cancelado",
      },
    },
    status: {
      pending: "Pendente",
      assigned: "Atribuída",
      dispatched: "Em rota",
      delivered: "Entregue",
      cancelled: "Cancelada",
    },
    payment: {
      cash: "Dinheiro",
      credit: "Crédito",
      debit: "Débito",
      pix: "Pix",
      voucher: "Voucher",
      prepaid: "Pré-pago",
    },
    map: {
      styleStreets: "Ruas",
      styleNight: "Noite",
      styleSatellite: "Satélite",
      styleLight: "Claro",
      styleDark: "Escuro",
      zoneTooltip: "Até {{km}} km · {{fee}}",
      courierFallback: "Entregador",
      tagDelivery: "entrega",
      tagReturn: "retorno",
      /*
       * A MOTO PARADA POR RELATO DO MOTOBOY, e o motivo de ela estar parada.
       *
       * Estas três não descrevem o que a simulação acha: descrevem o carimbo
       * que o servidor gravou quando o motoboy tocou no link dele. Por isso
       * duas delas terminam em "confirmar" — a moto parou porque ele disse
       * que terminou, e quem fecha continua sendo o operador. Sem elas o
       * crachá mostraria a própria chave na tela.
       */
      tagArrived: "chegou",
      tagReportedDelivered: "entregue · confirmar",
      tagReportedReturn: "voltou · confirmar",
      vehicleEnRouteAria: "{{courier}}, em rota para {{customer}}",
      vehicleReturningAria: "{{courier}}, retornando ao restaurante",
      /*
       * A POSIÇÃO REAL, quando ela chega fresca do servidor. O marcador não
       * tem seta: posição é um ponto, não um rumo — e o veículo simulado
       * daquele entregador sai do mapa enquanto ela vale.
       */
      tagLive: "ao vivo",
      courierLiveAria: "{{courier}}, posição ao vivo",
      mapboxLoading: "Carregando o mapa…",
      mapboxError:
        "Não foi possível carregar o mapa. Verifique o token público configurado.",
      kindAria: "Tipo de mapa",
      kind: {
        operational: "Operação",
        operationalTitle: "Mapa completo do despacho",
        focus: "Foco",
        focusTitle: "Basemap recuado — só a operação salta aos olhos",
        satellite: "Satélite",
        satelliteTitle:
          "Imagem real para conferir telhado e acesso do endereço",
      },
    },
    routes: {
      noOrigin:
        "Esta filial ainda não tem coordenadas de origem. Rode o seed de entregas.",
      mapLayersAria: "Camadas do mapa",
      toggleDeliveredTitle: "Mostrar ou ocultar entregas concluídas",
      deliveredToggle: "Entregues",
      toggleZonesTitle: "Mostrar ou ocultar zonas de entrega",
      zonesToggle: "Zonas",
      recenterTitle: "Reenquadrar operação",
      recenter: "Centralizar",
      liveTraffic: "trânsito ao vivo",
      etaEstimated: "ETA estimado",
      etaSourceTitle:
        "De onde vem o horário desta faixa: trânsito lido agora ou média histórica",
      refresh: "Atualizar",
      simulation: "Simulação do trajeto",
      statPending: "pendentes",
      statDispatched: "em rota",
      statDeliveredToday: "entregues hoje",
      /*
       * O ROTULO SEGUE O NUMERO (17/09/2026).
       *
       * Este valor e `pendingValueCents`, e o servidor o soma SO sobre entregas
       * PENDING — sem entregador. O rotulo dizia "a caminho", que e o conjunto
       * oposto: o dono lia como dinheiro na rua e era dinheiro parado na
       * bancada. Depois dizia "aguardando saida", que tambem e mais do que o
       * dado: o contador "pendentes" ao lado conta PENDING + ASSIGNED (o que
       * ainda nao saiu), e a atribuida NAO entra nesta soma. O rotulo diz o
       * que o servidor soma: aguardando atribuicao.
       */
      statOnTheWay: "aguardando atribuição",
      intelTitle: "A Sinapse recomenda",
      lateEntry: "Entrega",
      lateOverdue: "atrasou",
      latePrioritize: "— priorize.",
      batchTitle_one: "Agrupar {{count}} entrega",
      batchTitle_other: "Agrupar {{count}} entregas",
      suggested: "Sugerido: {{name}}",
      assignBatch: "Atribuir lote",
      couriersTitle: "Entregadores",
      summary: "Resumo",
      register: "Cadastrar",
      activeCount_one: "{{count}} ativa",
      activeCount_other: "{{count}} ativas",
      optimizeTitle: "Otimizar a rota deste entregador",
      optimize: "Otimizar",
      pendingSection: "Pendentes",
      emptyPending: "Fila limpa — nada esperando saída",
      /*
       * O MAPA E A TELA (17/09/2026): os textos do vidro que flutua sobre o
       * mapa — contadores, dock, abas, fichas dos entregadores. Os tempos
       * relativos vem da diferenca entre o relogio da tela e o carimbo do
       * servidor (`placedAt`, `dispatchedAt`), como sempre.
       */
      countersAria: "Resumo do dia",
      dockAria: "Despacho",
      dockExpand: "Abrir a fila",
      dockCollapse: "Recolher a fila",
      tabsAria: "Filtrar a fila por estado",
      tabDispatched: "Em rota",
      tabDelivered: "Entregues",
      couriersOnStreet_one: "{{count}} na rua",
      couriersOnStreet_other: "{{count}} na rua",
      couriersAvailable_one: "{{count}} disponível",
      couriersAvailable_other: "{{count}} disponíveis",
      courierFilterTitle: "Mostrar só as entregas de {{name}}",
      courierFilterOptimizeTitle:
        "Mostrar só as entregas de {{name}} e otimizar a rota",
      waitedFor_one: "há {{count}} min",
      waitedFor_other: "há {{count}} min",
      justNow: "agora",
      dispatchedAgo_one: "saiu há {{count}} min",
      dispatchedAgo_other: "saiu há {{count}} min",
      dispatchCta: "Saiu",
      returningSection: "Voltando",
      emptyActive: "Nada em rota agora.",
      emptyDelivered: "Nenhuma entrega baixada hoje ainda.",
      selectDeliveryAria: "Selecionar entrega {{code}} de {{customer}}",
      courierPlaceholder: "Entregador…",
      assign: "Atribuir",
      moreActions: "Mais ações",
      assignAria: "Escolher entregador para a entrega {{code}}",
      stageAssign: "Para quem vai?",
      /* A busca da equipe grande: NOME ou PLACA, que é o que o operador
         tem na cabeça ou na mão quando procura alguém específico. */
      courierFind: "Nome ou placa",
      courierFindAria: "Procurar entregador por nome ou placa",
      courierFindEmpty: "Ninguém da equipe casa com “{{term}}”.",
      stageWaiting: "esperando",
      /* O limite em que ESTA TELA passa a alertar, e não uma promessa de
         entrega: é o mesmo `PENDING_LONG_WAIT_MINUTES` que pinta o cartão
         de perigo na fila e acende o anel no pino do mapa. */
      stageWaitLimit: "alerta aos {{count}} min",
      stageSwap: "Trocar entregador",
      stageDispatch: "Por qual caminho?",
      /* OS DOIS ATOS QUE NÃO ESCOLHEM: a pergunta é fechada, porque a
         resposta é o motivo escrito no pé — não uma opção da lista. */
      stageCancel: "Desistir desta entrega?",
      stageWaive: "Liberar sem o código?",
      noCourier: "sem entregador",
      searchPlaceholder: "Buscar pedido, cliente ou bairro",
      searchAria: "Buscar entrega",
      sortUrgency: "Mais atrasadas",
      sortUrgencyTitle: "Ordenar pelo maior atraso em relação ao prazo",
      emptyFiltered:
        "Nenhuma entrega com esse filtro. Limpe a busca para ver a fila inteira.",
      groupAvailable: "Disponíveis",
      groupOnRoute: "Já em rota",
      reassign: "Trocar",
      reassignTitle: "Trocar o entregador desta entrega",
      reassignAria: "Novo entregador para a entrega {{code}}",
      reassignConfirm: "Confirmar troca",
      reassignReason: "Motivo da troca",
      reassignReasonAria: "Motivo da troca de entregador na entrega {{code}}",
      unassign: "Tirar",
      unassignTitle: "Tirar o entregador e devolver à fila de pendentes",
      cancel: "Desistir",
      cancelTitle:
        "Desistir desta entrega — ela sai da fila e o motivo fica registrado",
      cancelReason: "Por que esta entrega não vai?",
      cancelReasonAria: "Motivo para desistir da entrega {{code}}",
      cancelConfirm: "Desistir da entrega",
      cancelBack: "Voltar",
      cancelError: "Não foi possível desistir desta entrega.",
      /*
       * O CÓDIGO DA PORTA VISTO DA DOCA (19/09/2026).
       *
       * A exigência nasce no despacho (o servidor sorteia seis dígitos quando
       * o motoboy vai receber acima do limite na porta, ou quando o sistema
       * não sabe quanto ele vai receber), o cliente lê o número no rastreio
       * público e o entregador o digita no Portal. Até aqui a Central não dizia
       * nada — e o operador atendia o telefone de um motoboy travado na porta
       * sem entender por que o "Entreguei" dele não passava.
       *
       * NENHUMA DESTAS FRASES CARREGA O CÓDIGO, e nenhuma delas pode carregar:
       * ele é o segredo que a porta prova, e quem o lê é o cliente.
       *
       * `codeWaiting` é o que o selo diz quando o servidor NÃO manda motivo.
       * Ela existe para que a tela possa admitir que não sabe, em vez de
       * escolher um dos dois motivos no chute.
       */
      codeWaiting: "Espera o código do cliente na porta",
      codeReasonHighValue: "Espera o código · valor alto na porta",
      codeReasonUnknownValue: "Espera o código · valor desconhecido",
      codeAttempts_one: "resta {{count}} tentativa",
      codeAttempts_other: "restam {{count}} tentativas",
      /*
       * NÃO diz "tente de novo" — seria mentira, e o motoboy ficaria tentando
       * na calçada. A saída é a loja, e a frase é só isso.
       */
      codeLocked:
        "As tentativas acabaram: o entregador não consegue mais tentar. Só a loja libera esta entrega.",
      codeWaive: "Liberar sem código",
      codeWaiveTitle:
        "Seguir sem a conferência do código da porta — o motivo fica registrado com seu nome",
      codeWaiveReason: "Por que esta entrega segue sem o código?",
      codeWaiveReasonAria:
        "Motivo para liberar a entrega {{code}} sem o código da porta",
      codeWaiveConfirm: "Liberar a entrega",
      codeWaiveError: "Não foi possível liberar esta entrega sem o código.",
      /*
       * AS RECUSAS PASSAM A APARECER (17/09/2026).
       *
       * As cinco mutações desta tela nasceram sem `onError`: o operador tocava,
       * o botão voltava ao normal e nada era dito. Estes textos são a ÚLTIMA
       * linha — `operatorErrorMessage` prefere o código do servidor e depois a
       * frase dele; só cai aqui quando o erro não trouxe nem um nem outro.
       */
      assignError: "Não foi possível atribuir o entregador.",
      reassignError: "Não foi possível trocar o entregador.",
      unassignError: "Não foi possível tirar o entregador.",
      dispatchError: "Não foi possível despachar a entrega.",
      returnError: "Não foi possível confirmar o retorno.",
      optimizeError: "Não foi possível otimizar a rota.",
      reassignCancel: "Manter",
      focus: "Ver no mapa",
      focusTitle: "Focar a entrega {{code}} no mapa e na lista",
      batchAllOk_one: "{{count}} entrega atribuída.",
      batchAllOk_other: "{{count}} entregas atribuídas.",
      batchPartial:
        "{{assigned}} de {{total}} atribuídas — {{failed}} falharam: {{reasons}}",
      notice: "Avisar cliente",
      noticeTitle:
        "Abre o WhatsApp deste aparelho com a mensagem pronta. Nada é enviado sozinho.",
      noticeHello: "Olá, {{name}}!",
      noticePreparing: "Seu pedido {{code}} está em preparo.",
      noticeDispatched: "Seu pedido {{code}} saiu para entrega.",
      noticeEta_one: "Chega em cerca de {{count}} minuto.",
      noticeEta_other: "Chega em cerca de {{count}} minutos.",
      mapDegraded: "Mapa simplificado: o serviço de mapas não respondeu.",
      mapRetry: "Tentar mapa completo",
      reachToggle: "Alcance real",
      reachToggleTitle:
        "Área alcançável em 10, 20 e 30 minutos dirigindo pelas ruas, com trânsito",
      reachLoading: "Calculando o alcance real…",
      reachError: "Não foi possível calcular o alcance real agora.",
      reachUnavailable:
        "Alcance real indisponível: o servidor está sem chave de roteirização.",
      reachNoEngine: "Alcance real só aparece no mapa completo.",
      timerArrived: "chegou",
      timerEta_one: "em {{count}} min",
      timerEta_other: "em {{count}} min",
      /*
       * O ETA VENCIDO NÃO É UMA CHEGADA.
       *
       * "chegou ao destino" acima nasce de `arrivedAt`, o carimbo que o
       * servidor grava (com lat/lng) quando o motoboy toca "Cheguei". Quando
       * o tempo prometido acaba e carimbo nenhum chegou, o cronômetro só pode
       * dizer que passou da hora prevista: a simulação tinge o tom, nunca
       * afirma que alguém chegou.
       */
      timerEtaSpent: "passou da hora",
      timerReturned: "voltou",
      timerReturnEta_one: "volta em {{count}} min",
      timerReturnEta_other: "volta em {{count}} min",
      /*
       * A ESPERA DA PENDENTE E MEDIDA DE `placedAt` — dado real do servidor.
       * O relogio simulado do ETA nunca produz atraso (o entregador simulado
       * chega sempre na hora), entao este e o unico tempo honesto que uma
       * entrega parada tem para mostrar.
       */
      pendingFor_one: "pendente há {{count}} min",
      pendingFor_other: "pendente há {{count}} min",
      legendLongWait: "esperando há muito",
      bandCountFiltered: "{{shown}} de {{total}}",
      statFilterTitle: "Filtrar a lista por este estado",
      chooseRoute: "Escolher rota",
      deliver: "Entregar",
      confirmReturn: "Confirmar retorno",
      /*
       * O RELATO DO MOTOBOY (18/09/2026) — todo rótulo abaixo nasce de um
       * campo do servidor, nunca de simulação e nunca do relógio do tablet.
       *
       * "Entregue pelo motoboy" é `courierReportedDeliveredAt` com a entrega
       * ainda DISPATCHED: ele disse que entregou, a BAIXA (dinheiro, conta)
       * continua sendo do operador e é ela que o botão faz. "Chegou ao
       * cliente" é `arrivedAt`, o carimbo do "Cheguei" no portal — ele não
       * pede nada do operador, só conta onde a moto está, e por isso perde
       * para "entregue pelo motoboy" no mesmo cartão. "Previsto" é
       * `returnDueAt`. "Atrasado" só existe com `returnLate`, que o servidor
       * decide no relógio dele — a tela não subtrai datas para inventá-lo.
       */
      courierReportedDelivered: "Entregue pelo motoboy · confirmar",
      courierReportedArrived:
        "Chegou ao cliente {{time}} · relatado pelo motoboy",
      courierReportedReturn: "Motoboy disse que voltou · confirmar",
      returnLate: "Retorno atrasado, confirmar",
      returningDue: "Voltando · previsto {{time}}",
      bandReturnLate_one: "{{count}} atrasado",
      bandReturnLate_other: "{{count}} atrasados",
      courierLive: "ao vivo",
      courierLiveTitle: "{{name}} está compartilhando a posição pelo portal",
      /* A frase curta da LINHA da escolha. O `courierLiveTitle` acima é a
         explicação inteira, para o ponteiro; aqui cabem duas palavras ao
         lado de um ponto que respira. */
      courierLiveNow: "ao vivo",
      /*
       * A IDADE DA POSIÇÃO TROCA DE UNIDADE — 20/09/2026, foto do dono.
       *
       * A ficha dizia "última posição há 244 min" e "há 387 min". Passados
       * uns sessenta minutos o número para de informar e vira conta de
       * cabeça: ninguém lê 387 e pensa "seis horas e meia". O fato é o
       * mesmo; o que muda é a unidade em que uma pessoa o diz.
       *
       * Acima de um dia a ficha para de contar horas: "há 2 d" é tudo o que
       * ainda significa alguma coisa sobre onde alguém esteve.
       */
      courierLastPosition_one: "última posição há {{count}} min",
      courierLastPosition_other: "última posição há {{count}} min",
      courierLastPositionHours_one: "última posição há {{count}} h",
      courierLastPositionHours_other: "última posição há {{count}} h",
      courierLastPositionDays_one: "última posição há {{count}} d",
      courierLastPositionDays_other: "última posição há {{count}} d",
    },
    /*
     * O PORTAL DO ENTREGADOR POR LINK (18/09/2026).
     *
     * O sistema não envia nada: monta o texto que o servidor preparou e abre o
     * WhatsApp DO OPERADOR. O link é a credencial do entregador — por isso
     * revogar pede confirmação, e por isso "Copiar link" só existe depois de
     * mandar (o token cru só sai na resposta de mandar).
     */
    courierLink: {
      title: "Portal do entregador",
      send: "Mandar pelo WhatsApp",
      sendTitle:
        "Abre o WhatsApp deste aparelho com o link do portal e a mensagem pronta. Nada é enviado sozinho.",
      sending: "Gerando o link…",
      sendAgain: "Mandar de novo pelo WhatsApp",
      dispatchedTo: "{{name}} saiu com esta entrega.",
      noPhone: "Sem telefone — cadastrar",
      noPhoneTitle:
        "{{name}} não tem telefone no cadastro. Abra a ficha para cadastrar e mandar o link.",
      blocked: "O navegador bloqueou a janela do WhatsApp.",
      openWhatsApp: "Abrir o WhatsApp",
      issueError: "Não foi possível gerar o link deste entregador.",
      active: "Link ativo até {{date}}",
      inactive: "Sem link ativo",
      lastSeen: "Último acesso {{when}}",
      neverSeen: "Ainda não abriu o portal",
      sentCount_one: "enviado {{count}} vez",
      sentCount_other: "enviado {{count}} vezes",
      neverSent: "nunca enviado",
      copy: "Copiar link",
      copied: "Link copiado.",
      copyError: "Não foi possível copiar. Mande de novo pelo WhatsApp.",
      revoke: "Revogar e gerar outro",
      revokeAsk:
        "Revogar invalida o link que está no celular de {{name}}. Ele só volta a relatar depois de receber outro.",
      revokeConfirm: "Revogar mesmo assim",
      revokeCancel: "Manter o link",
      revoked: "Link revogado. Mande outro pelo WhatsApp.",
      revokeError: "Não foi possível revogar o link.",
      statusLoading: "Lendo o estado do link…",
      statusError: "Não foi possível ler o estado do link.",
    },
    planner: {
      aria: "Escolher rota da entrega",
      kicker: "Planejamento de saída",
      deliveryFallback: "Entrega",
      customerFallback: "cliente",
      closeAria: "Fechar rotas",
      calculating: "Calculando ruas, distância e trânsito…",
      error: "Não foi possível calcular as rotas agora.",
      optionsAria: "Rotas disponíveis",
      congestionLow: "Trânsito leve",
      congestionModerate: "Trânsito moderado",
      congestionHeavy: "Trânsito intenso",
      congestionUnknown: "Sem leitura de trânsito",
      eta: "Chegada estimada",
      distance: "Distância",
      liveTrafficNote: "ETA considera trânsito ao vivo.",
      osrmNote: "Rota viária sem trânsito ao vivo.",
      fallbackNote: "Estimativa em linha ajustada; confirme o trajeto.",
      cancel: "Cancelar",
      dispatching: "Despachando…",
      confirm: "Confirmar saída nesta rota",
    },
    /*
     * O ENSAIO DE ROTA — a lupa que o dono pediu.
     *
     * "quero saber como ficaria rotas, para meu restaurante ate algum lugar eu
     * faco essa pesquisa" (18/09/2026, palavras do dono). Não é filtro da lista
     * e não é a rota de um pedido existente: é uma pergunta hipotética que não
     * cria nada.
     *
     * NADA AQUI DUPLICA CHAVE QUE JA EXISTE. Distancia, taxa estimada, "fora do
     * raio", "sem origem" e "nada encontrado" sao as MESMAS frases de
     * `delivery.address.*` que o modal de criar pedido usa, e os motivos de
     * pagamento sao os de `delivery.couriers.pay.reasons.*`. Duas frases para a
     * mesma verdade divergem no dia em que alguem corrige so uma.
     */
    simulation: {
      badge: "Ensaio",
      cta: "Simular rota até aqui",
      ctaAria: "Simular a rota da loja até o endereço digitado",
      title: "Daqui até onde?",
      closeAria: "Fechar o ensaio",
      from: "Da loja",
      to: "Até",
      searching: "Procurando endereços em {{city}}…",
      chooseHint:
        "Escolha o endereço exato — endereços parecidos cobram taxas diferentes.",
      measuring: "Medindo a rota pelas ruas…",
      measuredByStreet: "Medido pelas ruas",
      measuredStraight: "Medido em linha reta",
      notMeasured: "Não medido",
      eta: "Tempo de viagem",
      minutes: "{{count}} min",
      fee: "Taxa do cliente",
      zone: "Faixa {{zone}} de {{total}}",
      zoneOut: "Além da última faixa",
      radius: "Raio de {{max}} km",
      courierPay: "O entregador receberia",
      courierPick: "Escolha um entregador para ver o repasse.",
      noEta:
        "Sem tempo honesto para prometer: a rota não foi medida pelas ruas.",
      noTrace: "Sem o traço da rua, o mapa marca só o destino.",
      noFee: "Sem medição não há taxa a cotar.",
      error: "Não foi possível ensaiar esta rota agora.",
      again: "Tentar de novo",
      createsNothing:
        "Isto é só um ensaio: nada foi criado, nada foi cobrado, ninguém foi despachado.",
    },
    settlement: {
      error: "Não foi possível dar baixa na entrega.",
      kicker: "Chegada confirmada · baixa financeira",
      closeAria: "Fechar",
      /*
       * "A COBRAR", NAO "TOTAL A BAIXAR" (17/09/2026).
       *
       * O rotulo antigo acompanhava o total BRUTO do pedido, e era o numero que
       * o operador mandava o motoboy pedir na porta — mesmo quando parte da
       * conta ja tinha sido paga. `total` fica no catalogo porque a frase de
       * "ja pago" cita o total da CONTA, que e outro numero.
       */
      due: "A cobrar na entrega",
      alreadyPaid: "Conta de {{total}} · {{paid}} já pago",
      total: "Total a baixar",
      includesFee: "Inclui {{fee}} de taxa de entrega",
      howPaid: "Como o cliente pagou?",
      methodCash: "Dinheiro",
      methodPix: "Pix confirmado",
      methodCredit: "Crédito na máquina",
      methodDebit: "Débito na máquina",
      methodVoucher: "Voucher",
      methodPrepaid: "Já estava pago",
      tendered: "Dinheiro entregue pelo cliente",
      change: "Troco",
      proofNote: "Comprovante ou observação",
      proofPlaceholder:
        "Ex.: Pix conferido, recebido por Maria, sem intercorrências",
      ruleTitle: "A Sinapse vai interligar esta baixa.",
      ruleText:
        "O recebimento entra no caixa aberto, o pedido é encerrado e o motoboy inicia o retorno. A distância final só fecha quando ele voltar à loja.",
      cancel: "Cancelar",
      settling: "Baixando...",
      confirm: "Receber e baixar pedido",
    },
    couriers: {
      pay: {
        legend: "Como este entregador ganha",
        model: "Forma de pagamento",
        models: {
          unset: "Ainda não definido",
          fixed: "Valor fixo por entrega",
          perKm: "Por quilômetro rodado",
          perZone: "Por faixa de distância",
          percent: "Percentual da taxa",
        },
        fixed: "Valor por entrega",
        perKm: "Valor por km rodado, ida e volta",
        percent: "Percentual da taxa cobrada do cliente (%)",
        percentEmpty: "Informe o percentual da taxa de entrega.",
        percentFormat: "Use apenas números no percentual (ex.: 12,5).",
        percentRange: "O percentual precisa ficar entre 0 e 100.",
        zonesHint:
          "Um valor por faixa, na mesma ordem das faixas de entrega da filial.",
        zone: "Faixa {{numero}}",
        /*
         * A PENDENCIA, NO SINGULAR, REUSADA EM QUATRO LUGARES: o cartao da
         * equipe, o seletor de despacho, o cartao do link e a mensagem de
         * sucesso. Quatro frases diferentes para o mesmo fato fariam o dono
         * achar que sao quatro problemas.
         */
        missing: "Sem regra de pagamento",
        fixAction: "Definir pagamento",
        /* Valor que NAO e o total do periodo: parte das entregas ficou sem
           calculo, e o rotulo diz isso ao lado do numero. */
        partial: "Parcial",
        /*
         * OS MOTIVOS, POR CODIGO. O servidor manda a frase pt-BR pronta para
         * quem nao tem catalogo (o portal do entregador); o painel tem
         * catalogo, entao monta a frase daqui e traduz. `faixa` viaja separado
         * do texto justamente por isso.
         */
        reasons: {
          PAY_MODEL_UNSET: "Forma de pagamento não definida",
          MISSING_FIXED_AMOUNT: "Falta o valor fixo por entrega",
          MISSING_PER_KM_AMOUNT: "Falta o valor por quilômetro",
          MISSING_ZONE_AMOUNTS: "Falta o valor de cada faixa",
          MISSING_PERCENT: "Falta o percentual da taxa",
          DISTANCE_NOT_MEASURED: "Rota ainda não medida",
          BRANCH_ZONES_MISSING: "Faixas da filial não configuradas",
          ZONE_WITHOUT_AMOUNT: "Faixa {{faixa}} sem valor",
          DELIVERY_WITHOUT_FEE: "Entrega sem taxa registrada",
        },
      },
      description: "Operação de última milha",
      title: "Entregadores",
      closeAria: "Fechar",
      tabsAria: "Seções de entregadores",
      tabTeam: "Equipe e cadastro",
      tabSummary: "Resumo por período",
      messages: {
        updated: "Cadastro atualizado.",
        created: "Entregador cadastrado.",
        /* Cadastrar sem regua e decisao legitima do dono; repetir a mensagem
           de sucesso de um cadastro completo e que escondia a pendencia. */
        savedNoPay:
          "Salvo — mas falta definir como esta pessoa é paga. Sem isso o acerto do período não calcula.",
        saveError: "Não foi possível salvar.",
        updateError: "Não foi possível atualizar.",
        statusError: "Não foi possível alterar o status.",
      },
      form: {
        editTitle: "Editar cadastro",
        newTitle: "Novo entregador",
        subtitle: "Dados operacionais e de identificação.",
        name: "Nome completo",
        phone: "Telefone",
        vehicle: "Veículo",
        vehicleMoto: "Moto",
        vehicleBike: "Bicicleta",
        vehicleCar: "Carro",
        plate: "Placa",
        document: "Documento",
        notes: "Observações",
        photo: "Foto (link)",
        photoHint: "https://… link direto da imagem",
        photoBroken:
          "Não consegui carregar essa imagem. Confira se o link abre a foto direto no navegador.",
        cancel: "Cancelar",
        saveChanges: "Salvar alterações",
        register: "Cadastrar",
      },
      privacy: {
        title: "Direitos do titular",
        body: "O entregador não tem login aqui, então o pedido dele é exercido pelo restaurante — e por isso as duas ações pedem o motivo por escrito.",
      },
      team: {
        title: "Equipe cadastrada",
        people_one: "{{count}} pessoa",
        people_other: "{{count}} pessoas",
        loading: "Carregando equipe...",
        loadError: "Não foi possível carregar a equipe de entregadores.",
        countUnknown: "Equipe não carregada",
        noContact: "Sem placa/telefone",
        activeCount_one: "{{count}} ativa",
        activeCount_other: "{{count}} ativas",
        inactive: "Cadastro inativo",
        available: "Disponível",
        onRoute: "Em rota",
        offline: "Offline",
        edit: "Editar",
        goOffline: "Ficar offline",
        goAvailable: "Ficar disponível",
        deactivate: "Inativar",
        activate: "Ativar",
      },
      summary: {
        period: "Período",
        today: "Hoje (00h até agora)",
        closed: "fechado",
        open: "aberto",
        loadingPeriod: "Carregando período...",
        periodUnavailable: "Período indisponível",
        loadError: "Não foi possível carregar o resumo do período.",
        insightKicker: "Sinapse · decisão explicável",
        kpiCouriers: "Motoboys operando",
        kpiDelivered: "Entregas concluídas",
        kpiGross: "Vendas entregues",
        kpiReceived: "Recebido no caixa",
        kpiFees: "Taxas de entrega",
        kpiKmOut: "KM de ida",
        kpiKmReturn: "KM de retorno",
        kpiKmTotal: "KM total",
        kpiAwaitingReturn: "Retornos pendentes",
        kpiReconciliation: "Diferença a conciliar",
        colCourier: "Entregador",
        colDeliveries: "Entregas",
        colSales: "Vendas",
        colReceived: "Recebido",
        colRoundTrip: "Ida + volta",
        colAvgTime: "Tempo médio",
        colOnTime: "No prazo",
        colPay: "A pagar",
        /*
         * O TOTAL SOZINHO PARECERIA FECHADO.
         *
         * `pendentes` conta as entregas que ficaram SEM valor — regua do
         * entregador nao definida, rota ainda nao medida — e os motivos vem do
         * servidor, em portugues, no `title`. Esconder isso faria o dono pagar
         * por um numero incompleto achando que era o total.
         */
        payCounted_one: "{{count}} entrega contada",
        payCounted_other: "{{count}} entregas contadas",
        payPending_one: "{{count}} entrega sem valor",
        payPending_other: "{{count}} entregas sem valor",
        colPending: "Pendências",
        dispatches_one: "{{count}} saída",
        dispatches_other: "{{count}} saídas",
        feesSuffix: "{{value}} taxas",
        differenceSuffix: "{{value}} diferença",
        kmBreakdown: "{{out}} ida · {{ret}} volta",
        lates_one: "{{count}} atraso",
        lates_other: "{{count}} atrasos",
        pendingBreakdown: "{{settlement}} baixa · {{returns}} retorno",
        pendingMoney: "{{amount}} na rua",
      },
      ledger: {
        title: "Livro de entregas",
        subtitle: "Rastreabilidade financeira e operacional por pedido",
        records_one: "{{count}} registro",
        records_other: "{{count}} registros",
        deliveriesCount_one: "{{count}} entrega",
        deliveriesCount_other: "{{count}} entregas",
        colOrder: "Pedido",
        colTimeToCustomer: "Tempo até cliente",
        colPayment: "Pagamento",
        colReceivedChange: "Recebido / troco",
        colOutReturn: "Ida / volta",
        colSla: "SLA",
        colReturn: "Retorno",
        linkedCash: "vinculado ao caixa",
        noCash: "sem caixa vinculado",
        changeSuffix: "{{value}} troco",
        totalKm: "{{km}} km total",
        onTime: "No prazo",
        lateFem: "Atrasada",
        returnConfirmed: "Confirmado",
        returnPending: "Pendente",
      },
    },
    location: {
      title: "Localização da entrega",
      subtitle:
        "Endereço real da loja — o mapa de Rotas & Entregas centraliza aqui automaticamente.",
      noOrigin:
        "Nenhuma origem definida — o mapa não sabe de onde saem as entregas.",
      addressPlaceholder: "Ex.: Av. Paulista, 1578, São Paulo",
      addressAria: "Endereço de origem das entregas",
      locating: "Localizando…",
      saved: "Salvo!",
      locateAndSave: "Localizar e salvar",
      notFound:
        "Endereço não encontrado. Seja mais específico (rua, número, cidade).",
      zonesTitle: "Zonas de entrega (taxa por distância)",
      maxRadius: "Raio máx.",
      zoneUpTo: "até",
      zoneMaxAria: "Distância máxima da faixa {{index}}, em quilômetros",
      zoneFeeAria: "Taxa da faixa {{index}}, em reais",
      zoneRemoveAria: "Remover faixa {{index}}",
      addZone: "Adicionar faixa",
      savingZones: "Salvando…",
      saveZones: "Salvar zonas",
      zonesLoadError:
        "Não foi possível carregar as faixas atuais. Salvar agora apagaria a configuração da filial — recarregue antes de mexer.",
      zonesSaveError: "Não foi possível salvar as faixas de entrega.",
    },
    new: {
      title: "Nova entrega",
      description:
        "Informe o cliente, o endereço e os itens para criar a entrega.",
      closeAria: "Fechar nova entrega",
      customer: "Cliente",
      customerPlaceholder: "Nome do cliente",
      phone: "Telefone",
      phonePlaceholder: "(11) 9…",
      address: "Endereço de entrega",
      addressPlaceholder: "Rua, número, bairro, cidade",
      quote: "Cotar",
      outOfRange: "fora do raio de entrega. Ajuste as zonas em Configurações.",
      fee: "taxa",
      itemsTitle: "Itens do pedido",
      overrideTitle: "Endereço a {{km}} km — fora do raio de entrega.",
      overridePlaceholder: "Motivo para entregar mesmo assim",
      overrideHelp: "O motivo fica no pedido; cobra-se a faixa mais distante.",
      searchPlaceholder: "Buscar no cardápio…",
      loadingMenu: "Carregando cardápio…",
      menuLoadError: "Não foi possível carregar o cardápio.",
      removeItemAria: "Remover {{name}}",
      addItemAria: "Adicionar {{name}}",
      noProducts: "Nenhum produto cadastrado no cardápio.",
      noSearchResults: "Nenhum produto para esta busca.",
      items_one: "{{count}} item",
      items_other: "{{count}} itens",
      feePart: "+ {{fee}} entrega",
      creating: "Criando…",
      create: "Criar entrega",
      createError:
        "Não foi possível criar. Verifique o endereço (rua, número, cidade).",
    },
    address: {
      searchPlaceholder: "Rua e número, ou CEP…",
      searchAria: "Buscar endereço de entrega",
      keepTyping: "Continue digitando…",
      startHint: "Digite a rua e o número — ou o CEP — para ver as opções.",
      noResults:
        "Nada encontrado. Revise rua e número, ou marque o ponto no mapa.",
      noOrigin:
        "Filial sem endereço: a busca não sabe o que é perto. Configure em Rotas & Entregas.",
      km: "{{value}} km",
      outBadge: "fora do raio",
      feeEstimated: "≈ {{fee}}",
      feeEstimatedHint:
        "Estimativa em linha reta. A taxa final é cotada por rota quando o endereço é escolhido.",
      chosenDistance: "{{km}} km da loja · taxa {{fee}}",
      chosenNoDistance: "Ponto confirmado. Distância indisponível.",
      pinned: "ponto marcado no mapa",
      pinLabel: "Ponto marcado no mapa",
      selectedSr: "Endereço selecionado",
      imprecise:
        "O mapa achou a rua, não a porta. Confira o número ou arraste o pino.",
      map: {
        dragHint: "Arraste o pino ou clique no mapa para ajustar a porta.",
        sketchNote:
          "Mapa indisponível: croqui em escala. Clique para marcar o ponto.",
      },
    },
  },
  /**
   * DIREITOS DO TITULAR DE QUEM TRABALHA AQUI — funcionário e entregador.
   *
   * Fica no NÚCLEO, e não numa parte, porque as três telas que consomem estas
   * chaves atravessam três fronteiras lazy diferentes: o menu da conta (o
   * shell), a aba de usuários (Configurações) e a ficha do entregador
   * (Entregas). Uma parte só é garantida junto de UMA seção; qualquer escolha
   * deixaria duas das três imprimindo chave crua.
   */
  privacy: {
    common: {
      close: "Fechar",
      cancel: "Cancelar",
      export: "Exportar meus dados",
      exporting: "Exportando…",
      exportDone:
        "Arquivo gerado. Ele saiu do sistema: entregue só ao titular.",
      retry: "Tentar novamente",
      saving: "Salvando…",
      processing: "Processando…",
      anonymizeConfirm: "Anonimizar definitivamente",
      confirmLabel: "Confirmação",
      confirmHint: 'Digite exatamente "{{name}}" para liberar o botão.',
      reasonLabel: "Motivo do pedido",
      reasonHint:
        "Mínimo de 10 caracteres. Fica na trilha de auditoria e é a única resposta possível a “por que essa pessoa sumiu da lista?” meses depois.",
      none: "Nenhum",
      never: "Nunca",
      yes: "Sim",
      no: "Não",
    },
    me: {
      title: "Meus dados",
      subtitle:
        "O que este sistema guarda sobre você, e o que você pode corrigir sozinho.",
      loadError: "Não foi possível ler seus dados agora.",
      identityTitle: "Identificação",
      name: "Nome",
      email: "E-mail",
      roles: "Cargos",
      since: "Cadastrado em",
      lastLogin: "Último acesso",
      permissions: "Permissões",
      accessTitle: "Acesso",
      activeSessions: "Sessões ativas",
      mfa: "Segundo fator",
      devices: "Aparelhos com aviso",
      workTitle: "Trabalho registrado",
      ordersCreated: "Pedidos lançados",
      registersOpened: "Caixas abertos",
      auditRows: "Atos na trilha",
      correctTitle: "Corrigir meu nome",
      correctBody:
        "Só o nome. O e-mail é o identificador de login: trocá-lo derruba a sessão e revoga links da conta, então ele passa pelo administrador, com segundo fator.",
      nameLabel: "Nome",
      nameHint: "Entre 2 e 100 caracteres.",
      saveName: "Corrigir nome",
      nameSaved:
        "Nome corrigido para “{{name}}”. O cabeçalho passa a exibi-lo no próximo acesso.",
      nameUnconfirmed:
        "O servidor respondeu, mas não confirmou o nome enviado. Confira o valor antes de tentar de novo.",
      exported: "Arquivo gerado com os seus dados.",
    },
    user: {
      export: "Exportar dados",
      anonymize: "Anonimizar",
      anonymizeTitle: "Anonimizar funcionário",
      anonymizeSubtitle: "Eliminação dos dados pessoais de {{name}}.",
      reasonWhy:
        "A anonimização é irreversível e tira a pessoa do ar. O motivo escrito fica na trilha junto de quem executou.",
      consequenceIdentity:
        "Nome e e-mail são substituídos por marcadores; a linha do usuário permanece, sem ninguém atrás dela.",
      consequenceSessions:
        "Sessões, aparelhos e segundo fator são apagados, e os links de conta pendentes são revogados.",
      consequenceAudit:
        "A trilha de auditoria fica: ela é a autoria de todo movimento de dinheiro registrado por esta pessoa.",
      consequenceIrreversible: "Não há como desfazer.",
    },
    courier: {
      export: "Exportar dados",
      anonymize: "Anonimizar",
      anonymizeTitle: "Anonimizar entregador",
      anonymizeSubtitle: "Eliminação dos dados pessoais de {{name}}.",
      reasonWhy:
        "O entregador não tem login neste sistema: quem executa é o restaurante, por um pedido que chegou por fora. O motivo escrito é o único registro de COMO o pedido chegou — “pediu por telefone hoje”, “pediu na saída do turno”.",
      consequenceIdentity:
        "Nome, telefone, documento, placa e anotações da equipe são substituídos por marcadores.",
      consequenceRuns: "Os links de corrida abertos são apagados.",
      consequenceDeliveries:
        "As entregas feitas ficam: são evidência de serviço prestado e de valor a receber.",
      consequenceIrreversible: "Não há como desfazer.",
    },
    /**
     * CADA RECUSA COM A SUA RAZÃO. Todas são resolvíveis — feche o caixa,
     * encerre a comanda, espere o entregador voltar —, e um "não foi possível"
     * genérico transformaria cada uma numa parede sem porta.
     */
    refusal: {
      confirmationMismatch:
        "A confirmação precisa repetir exatamente o nome do titular.",
      self: "Ninguém anonimiza a própria identidade: o registro do ato ficaria atribuído a quem o ato acabou de apagar. Peça a outro administrador.",
      legalHold:
        "Existe uma retenção legal ativa nesta conta. A anonimização só pode ocorrer depois que ela for liberada — e a recusa ficou registrada na trilha.",
      openCashRegister:
        "Esta pessoa tem {{total}} caixa(s) em aberto. Feche o caixa antes: a conferência de fechamento precisa do autor da abertura.",
      openOrders:
        "Esta pessoa tem {{total}} pedido(s) em aberto lançados por ela. Encerre ou transfira o atendimento antes.",
      deliveryInFlight:
        "Este entregador tem {{total}} entrega(s) em rota. Quem está com o pedido do cliente precisa continuar tendo nome até ele chegar.",
      awaitingReturn:
        "Este entregador entregou {{total}} pedido(s) e ainda não confirmou retorno. Feche o acerto do turno antes.",
      lostRace:
        "O cadastro mudou durante a anonimização e nada foi escrito. Tente novamente.",
      unconfirmed:
        "O servidor respondeu sem confirmar a anonimização. Recarregue e confira antes de repetir.",
      unknown: "Não foi possível concluir o pedido do titular.",
    },
    report: {
      title: "Anonimização concluída",
      subtitle: "Executada em {{at}}.",
      redacted:
        "{{resource}}: {{total}} registro(s) com o dado pessoal apagado.",
      deleted: "{{resource}}: {{total}} registro(s) excluído(s).",
      revoked: "{{resource}}: {{total}} registro(s) revogado(s).",
      remaindersTitle: "O que ficou, e por quê",
      remainder: "{{resource}}: {{total}} registro(s)",
    },
  },
  reservations: {
    errors: {
      unexpected: "Erro inesperado.",
    },
    /* Texto que vivia em props (`label=`, `hint=`), invisivel as duas
       heuristicas do portao de i18n — e por isso a terceira nasceu. */
    stats: {
      reservationsToday: "Reservas no dia",
      activeCount_one: "{{count}} ativa",
      activeCount_other: "{{count}} ativas",
      arrivingNow: "Chegando agora",
      operationalWindow: "Janela operacional",
      activeQueue: "Fila ativa",
      longestWait: "Maior espera {{minutes}} min",
      noWait: "Sem espera",
      freeTables: "Mesas livres",
      registeredTables_one: "{{count}} mesa cadastrada",
      registeredTables_other: "{{count}} mesas cadastradas",
      noTableAccess: "Sem acesso ao mapa de mesas",
      forecast: "Previsão",
    },
    seatDialog: {
      subtitle_one: "Mesas compatíveis para {{count}} pessoa",
      subtitle_other: "Mesas compatíveis para {{count}} pessoas",
      authorityRequired: "Confirme as mesas disponíveis antes de continuar.",
      pickTable: "Escolha a mesa para sentar o cliente.",
      pickTableHint: "Escolha uma mesa para liberar o botão.",
      pickTableBlocked:
        "Sem mesa não dá para sentar: o pedido seria recusado pelo servidor.",
      noCompatibleTable: "Nenhuma mesa livre compatível agora.",
      noTablesRegistered:
        "Nenhuma mesa cadastrada nesta filial. Crie as mesas no mapa do salão antes de sentar.",
      freeTablesFor_one: "Mesas livres e sem conflito para {{count}} pessoa.",
      freeTablesFor_other:
        "Mesas livres e sem conflito para {{count}} pessoas.",
      searching: "Buscando mesas...",
    },
    actions: {
      overdueTitle_one: "{{count}} reserva atrasada",
      overdueTitle_other: "{{count}} reservas atrasadas",
      overdueDescription: "Confirme chegada, sente a mesa ou marque no-show.",
      waitlistFreeTitle_one: "{{count}} grupo na fila com mesa livre",
      waitlistFreeTitle_other: "{{count}} grupos na fila com mesa livre",
      waitlistFreeDescription: "Use Sentar para abrir a mesa e limpar a fila.",
      arrivingTitle_one: "{{count}} chegada no radar",
      arrivingTitle_other: "{{count}} chegadas no radar",
      arrivingDescription: "Prepare a recepção e confira a mesa sugerida.",
      waitingTooLongTitle_one: "{{count}} espera acima do previsto",
      waitingTooLongTitle_other: "{{count}} esperas acima do previsto",
      waitingTooLongDescription:
        "Chame, atualize a previsão ou marque no-show.",
      pendingTitle_one: "{{count}} reserva pendente",
      pendingTitle_other: "{{count}} reservas pendentes",
      pendingDescription: "Confirme para estabilizar a agenda do salão.",
      allClearTitle: "Operação sob controle",
      allClearDescription:
        "Sem atrasos, fila crítica ou conflito aparente agora.",
    },
    form: {
      subtitle: "Horário, tamanho do grupo e mesa sugerida",
      invalidTime:
        "Escolha uma data e hora válidas no fuso da filial. Horários inexistentes ou ambíguos não são aceitos.",
    },
    waitlistForm: {
      subtitle: "Contato, tamanho do grupo e previsão de espera",
    },
    center: {
      kicker: "Pessoas",
      title: "Reservas e fila",
      subtitle:
        "Agenda, espera, chegada e mesa conectadas ao salão em tempo real.",
      newReservation: "Nova reserva",
      waitlistTab: "Fila de espera",
      filters: {
        reservationsAria: "Filtrar reservas por status",
        waitlistAria: "Filtrar fila por status",
        all: "Todos os status",
        pending: "Pendentes",
        confirmed: "Confirmadas",
        seated: "Sentadas",
        cancelled: "Canceladas",
        noShow: "No-show",
        active: "Ativos",
        waiting: "Aguardando",
        called: "Chamados",
        seatedWaitlist: "Sentados",
        cancelledWaitlist: "Cancelados",
      },
      nowKicker: "Agora",
      livePriorities: "Prioridades reais",
      live: "ao vivo",
      salonKicker: "Salão",
      capacityNow: "Capacidade agora",
      tablePossible: "Mesa possível",
      pickSomeone: "Selecione uma pessoa",
      pickSomeoneHint:
        "Ao clicar em uma reserva ou fila, as ações reais aparecem aqui.",
      reservationSelected: "Reserva selecionada",
      seatAndOpen: "Sentar e abrir mesa",
      reactivateConfirmed: "Reativar como confirmada",
      waitlistSelected: "Fila selecionada",
      freeTables: "Mesas livres",
      callCustomer: "Chamar cliente",
      tableToDefine: "A definir no atendimento",
      updatingSuggestions: "Atualizando mesas sugeridas…",
      waitForecast: "Previsão de espera (min)",
    },
  },
  commercial: {
    /**
     * AS TRES ACOES DA PROPRIA ASSINATURA.
     *
     * Escritas para quem tem restaurante, nao para quem tem servidor. Duas
     * regras guiaram cada frase:
     *
     *  1. Cancelar e GRAVE na cabeca de quem paga, mesmo sendo reversivel no
     *     codigo. Por isso o dialogo diz o que acontece, QUANDO acontece e o
     *     que ele perde — e diz tambem, com todas as letras, que da para
     *     voltar atras. Esconder a reversibilidade assustaria de graca.
     *  2. Parede e parede, e tem nome. Sem tabela de precos publicada a troca
     *     de plano responde 503 citando o bloqueio comercial; aqui isso vira
     *     "ainda nao ha planos disponiveis para troca", que e a mesma verdade
     *     dita a quem nao vai abrir o codigo para entender.
     */
    selfService: {
      title: "Contrato da assinatura",
      subtitle:
        "Cancelar, voltar atrás de um cancelamento ou trocar de plano — sem passar por ninguém.",
      blocked: {
        notOwner:
          "Só o dono da conta mexe na assinatura. Você pode ver o plano e o consumo, mas cancelar e trocar de plano ficam com quem responde pelo contrato.",
        noSubscription:
          "Esta conta ainda não tem assinatura registrada, então não há contrato para cancelar ou trocar. Fale com o suporte para começar uma.",
      },
      cancel: {
        action: "Cancelar assinatura",
        confirmTitle: "Cancelar a assinatura no fim do período?",
        confirmBody:
          "Nada é cortado agora. O sistema continua funcionando normalmente até {{date}}, e só então a conta é encerrada.",
        consequenceKeepsAccess:
          "Você usa o sistema normalmente até {{date}} — o período já pago não é perdido.",
        consequenceNoNewCharge:
          "Nenhuma cobrança nova é feita depois dessa data.",
        consequenceReversible:
          "Dá para voltar atrás a qualquer momento antes de {{date}}, com um clique nesta mesma tela.",
        footnote:
          "Depois que o período terminar, reabrir exige uma assinatura nova — a atual fica só como histórico.",
        confirmAction: "Sim, cancelar no fim do período",
        keep: "Não, manter minha assinatura",
        done: "Cancelamento agendado. Você continua usando o sistema até o fim do período pago.",
      },
      revoke: {
        action: "Manter assinatura",
        scheduled:
          "Há um cancelamento agendado: a conta se encerra em {{date}}. Enquanto essa data não chegar, dá para voltar atrás.",
        confirmTitle: "Desistir do cancelamento?",
        confirmBody:
          "A assinatura volta a renovar normalmente e a data de encerramento em {{date}} deixa de valer.",
        confirmAction: "Sim, continuar assinante",
        done: "Cancelamento desfeito. Sua assinatura continua ativa.",
      },
      planChange: {
        action: "Trocar de plano",
        explainer:
          "A troca vale na hora. Subir de plano cobra hoje, no cartão cadastrado, apenas a diferença proporcional aos dias que faltam no período. Descer gera crédito para a próxima fatura.",
        planLabel: "Novo plano",
        planPlaceholder: "Escolha o novo plano",
        catalogNote:
          "Quem sabe quais planos estão publicados é o sistema, não esta tela — por isso a lista pode aparecer vazia e a resposta vem quando você pede a troca.",
        submit: "Trocar de plano",
        submitting: "Trocando…",
        done: "Plano trocado.",
      },
      errors: {
        catalogEmpty:
          "Ainda não há planos disponíveis para troca: a tabela de preços não foi publicada. Nada foi cobrado. Fale com o suporte para saber quando ela sai.",
        billingOff:
          "A troca de plano está desligada no sistema neste momento. Nada foi cobrado e sua assinatura continua como está. Fale com o suporte para trocar de plano.",
        mfaEnrollment:
          "Mexer na assinatura exige o segundo fator de segurança, e sua conta ainda não tem um. Cadastre em Configurações → Segurança pessoal e tente de novo.",
        stepUpCancelled:
          "A confirmação de segurança foi interrompida. Nada foi alterado.",
        cancelPending:
          "Existe um cancelamento agendado. Escolha “Manter assinatura” antes de trocar de plano.",
        forbidden:
          "Esta ação é do dono da conta. Se você deveria ser o dono, peça a permissão “Gerenciar empresa”.",
        unexpected:
          "Não foi possível concluir. Nada foi alterado — tente de novo em instantes.",
      },
    },
    /**
     * Portao de assinatura: o MOTIVO de a conta estar sem acesso, em linguagem
     * de operador. Sem estes textos a tela dizia apenas "nenhum plano efetivo"
     * e o dono nao sabia se estava suspenso, vencido ou cancelado, nem com quem
     * falar.
     */
    gate: {
      blocked: {
        suspended:
          "Assinatura suspensa — o acesso está fechado até a regularização.",
        cancelled:
          "Assinatura cancelada — reabrir cria uma assinatura nova; a atual fica como histórico.",
        periodExpired: "Período contratado vencido — o acesso está fechado.",
        periodExpiredAt:
          "Período contratado vencido em {{date}} — o acesso está fechado.",
        trialExpired: "Trial encerrado — o acesso está fechado.",
        trialExpiredAt: "Trial encerrado em {{date}} — o acesso está fechado.",
        graceExpired:
          "Prazo de carência esgotado — o acesso está fechado por falta de pagamento.",
        graceExpiredAt:
          "Prazo de carência esgotado em {{date}} — o acesso está fechado por falta de pagamento.",
        notStarted: "Assinatura ainda não entrou em vigência.",
        notStartedAt: "Assinatura entra em vigência em {{date}}.",
        none: "Esta conta não tem assinatura registrada.",
        unknown:
          "Sem acesso. Esta versão do servidor não informou o motivo; consulte a assinatura antes de agir.",
      },
      deadline: {
        trial: "Trial termina em {{date}} ({{days}}).",
        grace: "Prazo para pagar termina em {{date}} ({{days}}).",
        cancelAtPeriodEnd:
          "Cancelamento agendado: o acesso termina em {{date}} ({{days}}).",
        daysLeft_one: "falta {{count}} dia",
        daysLeft_other: "faltam {{count}} dias",
        today: "termina hoje",
      },
    },
    subscription: {
      loading: "Carregando plano e consumo…",
      loadError: "Não foi possível consultar o contrato comercial.",
      noClientEstimate: "Nenhum limite foi estimado no cliente.",
      retry: "Tentar novamente",
      kicker: "Comercial",
      title: "Plano e uso",
      subtitle: "Limites efetivos do tenant, incluindo reservas ainda ativas.",
      refreshing: "Atualizando",
      refresh: "Atualizar",
      currentPlan: "Plano atual",
      periodRange: "{{from}} a {{to}}",
      noPlanTitle: "Nenhum plano cobrindo esta conta agora",
      noPlanBody:
        "Não há assinatura ativa, trial válido nem período de carência. Nenhum dado da conta foi apagado: fale com o responsável pelo plano para reativar o acesso.",
      blockedNextStep:
        "Nenhum dado da conta foi apagado. Fale com o responsável pelo plano para reativar o acesso.",
      noCapabilities: "Não há capacidades vinculadas ao plano atual.",
      overrides_one: "{{count}} ajuste comercial ativo",
      overrides_other: "{{count}} ajustes comerciais ativos",
      expiresOn: "expira {{date}}",
      expiresNever: "expira sem data",
      consumptionFooter:
        "Período de consumo: {{from}} a {{to}} · leitura atualizada {{updated}}",
      enabledAria: "Habilitado",
      disabled: "desabilitado",
      noLimit: "Sem limite definido",
      unavailable: "Indisponível",
      usageAria: "Uso de {{capability}}",
      consumed: "{{value}} consumido",
      reserved: "{{value}} reservado",
      // Os rótulos que o DONO DO RESTAURANTE lê. Eles não descrevem o estado
      // técnico — descrevem o que muda para ele, porque "LIMITED" não diz nada
      // a quem está tentando entender por que não consegue cadastrar a filial
      // nova. "Em carência" virou "Em atraso" pelo mesmo motivo: a carência
      // agora vai até a suspensão, e o cliente não tem por que aprender isso.
      status: {
        trial: "Trial",
        active: "Ativo",
        pastDue: "Em atraso",
        limited: "Em atraso · sem novos cadastros",
        suspensionScheduled: "Suspensão agendada",
        suspended: "Suspenso",
        cancelled: "Cancelado",
      },
      capabilities: {
        aiRecommendations: "Recomendações da Sinapse",
        aiExecutions: "Execuções da Sinapse",
        integrationConnections: "Conexões de integração",
        partnerApiRequests: "Requisições da API parceira",
        webhookDeliveries: "Entregas de webhook",
        impactAnalytics: "Analytics de impacto",
        fiscalMirror: "Espelho fiscal",
        guidedOnboarding: "Implantação guiada",
      },
    },
  },
  alerts: {
    severity: {
      critical: "Crítico",
      warning: "Atenção",
      info: "Informativo",
    },
    status: {
      open: "Aberto",
      acknowledged: "Em atendimento",
      resolved: "Resolvido",
      dismissed: "Ignorado",
    },
    module: {
      kitchen: "Cozinha",
      bar: "Bar",
      tables: "Mesas",
      bills: "Conta",
      cash: "Caixa",
      inventory: "Estoque",
      reservations: "Reservas",
      waitlist: "Fila",
      system: "Sistema",
    },
    state: {
      standby: {
        title: "Central em espera",
        body: "A operação será monitorada quando um turno for iniciado.",
      },
      stable: {
        title: "Operação estável",
        body: "Nenhuma ação imediata necessária.",
      },
      attention: {
        title: "Atenção",
        body: "Existem situações que podem afetar o turno.",
      },
      critical: {
        title: "Operação crítica",
        body: "Há ocorrências exigindo ação imediata.",
      },
      offline: {
        title: "Central offline",
        body: "A central está operando com dados limitados.",
      },
    },
    summary: {
      critical: "Críticos",
      action: "Ação requerida",
      following: "Em acompanhamento",
      resolvedToday: "Resolvidos hoje",
      avgResponse: "Resposta média: {{minutes}}min",
    },
    filters: {
      aria: "Filtros",
      myQueue: "Minha fila",
      allOpen: "Todas abertas",
      assignedMe: "Atribuídas a mim",
      unacknowledged: "Não reconhecidas",
      snoozed: "Adiadas",
      resolvedToday: "Resolvidas hoje",
      severity: "Severidade",
      modules: "Módulos",
      assignee: "Responsável",
      anyAssignee: "Qualquer",
      unassigned: "Sem responsável",
      mine: "Eu",
    },
    priority: {
      critical: "Prioridade crítica",
      high: "Prioridade alta",
      medium: "Prioridade média",
      low: "Prioridade baixa",
    },
    confidence: {
      label: "Confiança",
      high: "confiança alta",
      medium: "confiança média",
      low: "confiança baixa",
    },
    impact: {
      KITCHEN: "Atraso de produção e experiência do cliente na cozinha.",
      BAR: "Atraso de produção e fila no bar.",
      TABLES: "Giro de mesa e capacidade do salão.",
      BILLS: "Fechamento de conta e giro da mesa.",
      CASH: "Divergência financeira e conferência do caixa.",
      INVENTORY: "Ruptura de estoque e itens indisponíveis.",
      RESERVATIONS: "Experiência do cliente e ocupação planejada.",
      WAITLIST: "Espera do cliente e capacidade de atendimento.",
      SYSTEM: "Operação e integridade dos dados.",
    },
    ctx: {
      what: "O que aconteceu",
      why: "Por que foi detectado",
      impact: "Impacto possível",
      evidence: "Evidências",
      recommendation: "Recomendação",
      note: "Observação",
      notePlaceholder: "Adicione uma observação…",
      addNote: "Adicionar observação",
      history: "Histórico",
    },
    evidence: {
      status: "Situação",
      station: "Praça",
      elapsedMinutes: "Minutos decorridos",
      thresholdMinutes: "Limiar (min)",
      ingredient: "Insumo",
      current: "Atual",
      minimum: "Mínimo",
      unit: "Unidade",
      cashRegister: "Caixa",
      differenceCents: "Diferença (centavos)",
      closedAt: "Fechado em",
      partySize: "Pessoas",
      waitedMinutes: "Espera (min)",
    },
    history: {
      detected: "Detectada",
      acknowledged: "Reconhecida",
      assigned: "Atribuída",
      snoozed: "Adiada",
      resolved: "Resolvida",
    },
    actions: {
      acknowledge: "Reconhecer",
      assign: "Atribuir",
      snooze: "Adiar",
      unsnooze: "Retomar agora",
      resolve: "Marcar resolvida",
      ignore: "Ignorar",
      ignoreReason: "Motivo (obrigatório para críticos)…",
      confirmIgnore: "Confirmar",
      // Cobrança presa: o alerta carrega a classe do dinheiro preso em
      // metadata.attention, e essa é a chave que abre a linha correspondente
      // no extrato do gateway já filtrada.
      openStuckCharge: "Abrir a cobrança presa no extrato",
    },
    // ESTORNO QUE MORREU: escrito para o dono do restaurante, não para quem
    // escreveu o endpoint. Cada texto responde uma das três perguntas dele —
    // o que aconteceu, o que eu posso fazer, e o que acontece se eu fizer.
    refundDeadLetter: {
      title: "O que você pode fazer",
      what: "A devolução automática tentou várias vezes e parou. O dinheiro não voltou para o cliente por este caminho.",
      amount: "Valor da devolução: {{amount}}",
      stoppedAt: "Parada desde {{date}}",
      attempts: "{{count}} tentativas",
      redrive: "Tentar devolver de novo",
      redriveHelp:
        "Coloca a devolução de volta na fila e o sistema tenta sozinho outra vez. Use depois de corrigir a causa — por exemplo, refazer a ligação com a conta do Mercado Pago.",
      redriveConfirm: "Colocar na fila",
      close: "Encerrar sem devolver",
      closeHelp:
        "Use quando não há o que devolver: esta cobrança nunca foi paga, então nenhum dinheiro do cliente entrou. Nada sai da sua conta — o que acaba é só o pedido de devolução.",
      closeWarning: "Não dá para desfazer depois de confirmar.",
      closeConfirm: "Encerrar sem devolver",
      reasonLabel: "Por que você está fazendo isso?",
      reasonPlaceholder: "Escreva em poucas palavras (mínimo de 8 letras)",
      cancel: "Voltar",
    },
    snooze: {
      "5m": "5 minutos",
      "15m": "15 minutos",
      "30m": "30 minutos",
      "1h": "1 hora",
    },
    queue: {
      aria: "Fila operacional",
      groupTitle: "{{count}} · {{title}}",
    },
    context: {
      aria: "Contexto e ação",
      pick: "Selecione uma ocorrência.",
    },
    empty: {
      standbyTitle: "Central em espera",
      standbyBody: "Abra um turno para iniciar o monitoramento operacional.",
      clearTitle: "Operação sem pendências",
      clearBody: "Nenhuma situação exige ação agora.",
      lastResolved: "Última resolvida às {{time}}",
      monitored: "{{count}} módulos monitorados",
    },
    control: {
      you: "Você",
      live: "Ao vivo",
      offline: "Offline",
      refresh: "Atualizar",
      autoResolved: "Resolvida automaticamente",
    },
    toasts: {
      acknowledged: "Reconhecido.",
      resolved: "Ocorrência resolvida.",
      dismissed: "Ocorrência ignorada.",
      assigned: "Responsável atualizado.",
      snoozed: "Ocorrência adiada.",
      noted: "Observação salva.",
      error: "Não foi possível concluir a ação.",
      // O toast que MENTIA. `resolveAlert` responde 200 mesmo quando não
      // resolve — a causa continua ativa —, e a tela comemorava assim mesmo.
      // O operador clicava, era avisado de que deu certo, e o cartão
      // continuava lá. Esta é a frase que faltava.
      resolveRefused:
        "Ainda não dá para encerrar: a causa continua ativa. Resolva o problema apontado acima primeiro.",
      refundRedriven:
        "Devolução recolocada na fila. O sistema vai tentar de novo em instantes.",
      refundClosed:
        "Devolução encerrada. Nenhum valor saiu da sua conta, porque nada tinha sido cobrado.",
    },
    bell: {
      aria: "Alertas operacionais",
      unseen: "não visualizados",
      groupNow: "Agora",
      groupOperation: "Operação",
      groupAcknowledged: "Lidas",
      activeCount_one: "{{count}} alerta ativo",
      activeCount_other: "{{count}} alertas ativos",
      criticalCount_one: "{{count}} crítico",
      criticalCount_other: "{{count}} críticos",
      initialAnnouncement_one: "{{count}} alerta operacional ativo.",
      initialAnnouncement_other: "{{count}} alertas operacionais ativos.",
      newAnnouncement_one: "Novo alerta operacional. {{count}} ativo",
      newAnnouncement_other: "Novo alerta operacional. {{count}} ativos",
      notificationTitle: "Novo alerta operacional",
      titleActive_one: "{{count}} alerta operacional",
      titleActive_other: "{{count}} alertas operacionais",
      noneActive: "Nenhum alerta ativo",
      headerTitle: "Alertas ativos",
      empty: "Nenhum alerta ativo.",
      openCenter: "Ver central operacional",
    },
    center: {
      updateError: "Erro ao atualizar alerta.",
      openError: "Não foi possível abrir a ocorrência.",
      restrictedBody:
        "Você não tem permissão para ver os alertas operacionais.",
      stateAria: "Estado operacional",
      stateLabel: "Estado da operação",
      stateCritical: "Intervenção imediata",
      stateWarning: "Atenção coordenada",
      stateStable: "Operação estável",
      noIncidents: "Nenhuma ocorrência ativa no turno.",
      incidentsQueue_one: "{{count}} ocorrência na fila de comando.",
      incidentsQueue_other: "{{count}} ocorrências na fila de comando.",
      monitoring: "monitorando",
      criticalNag_one: "{{count}} alerta crítico exige ação agora",
      criticalNag_other: "{{count}} alertas críticos exigem ação agora",
      criticalNagBody: "Resolva para parar os avisos.",
      viewCritical: "Ver críticos",
      close: "Fechar",
      severityAria: "Contagem por severidade",
      chipOpen: "Abertos",
      chipCritical: "Críticos",
      chipWarning: "Atenção",
      chipInfo: "Informativos",
      filtersAria: "Filtros da central",
      queueView: "Visão da fila",
      showingCount: "{{count}} em exibição",
      filterActive: "Ativos",
      filterResolved: "Resolvidos",
      filterDismissed: "Ignorados",
      moduleLabel: "Módulo",
      allModules: "Todos os módulos",
      moduleLoadAria: "Ocorrências por módulo",
      moduleLoad: "Carga por frente",
      noModulePressure: "Sem frentes pressionadas.",
      incidentsAria: "Fila de incidentes",
      incidentsTitle: "Fila de incidentes",
      incidentsSubtitle: "Prioridade operacional",
      incidentsOrder: "Críticos primeiro · mais recentes em seguida",
      loading: "Carregando alertas…",
      emptyActiveTitle: "Tudo sob controle",
      emptyFilterTitle: "Nenhum alerta aqui",
      emptyActiveBody: "A operação está dentro dos parâmetros configurados.",
      emptyFilterBody: "Nada para mostrar neste filtro.",
    },
    card: {
      assignedTo: "Resp.: {{name}}",
      unassigned: "Sem responsável",
      snoozedUntil: "Adiada até {{time}}",
      openInSystem: "Abrir no sistema",
      view: "Visualizar",
      ackAria: "Assumir ocorrência",
      ackTitle: "Assumir (silencia até resolver)",
      resolve: "Resolver",
      dismissTitle: "Ignorar",
      dismissAria: "Ignorar ocorrência",
    },
  },
  documents: {
    payment: {
      cash: "Dinheiro",
      creditMachine: "Crédito na maquininha",
      debitMachine: "Débito na maquininha",
      pixExternal: "Pix externo",
      pixOnline: "Pix online",
      cardOnline: "Cartão online",
      /* Maquininha da CASA, cobrada pelo sistema: o cartao encostou no aparelho
         daqui, mas quem mandou cobrar foi o MaWall e o dinheiro caiu na conta
         Mercado Pago da filial. Sao rotulos separados de "na maquininha"
         (digitado a mao, extrato da adquirente da casa) e de "cartao online"
         (link, sem aparelho): tres origens, tres conferencias. */
      cardTerminalCredit: "Crédito na maquininha do sistema",
      cardTerminalDebit: "Débito na maquininha do sistema",
      voucher: "Voucher",
      courtesy: "Cortesia",
      channelPrepaid: "Pré-pago no marketplace",
      pending: "Pendente",
    },
    billStatus: {
      open: "Aberta",
      paymentRequested: "Conta solicitada",
      partiallyPaid: "Parcialmente paga",
      paid: "Paga",
      closed: "Fechada",
      cancelled: "Cancelada",
    },
    purchaseStatus: {
      draft: "Rascunho",
      ordered: "Pedido",
      partiallyReceived: "Parcialmente recebido",
      received: "Recebido",
      cancelled: "Cancelado",
    },
    unit: {
      unit: "un",
      kg: "kg",
      g: "g",
      l: "L",
      ml: "ml",
      box: "cx",
      package: "pct",
    },
    type: {
      kitchenTicket: "Comanda Cozinha",
      barTicket: "Comanda Bar",
      preBill: "Pré-conta",
      finalBill: "Conta final",
      paymentReceipt: "Recibo de pagamento",
      cashSummary: "Resumo de caixa",
      dailyReport: "Relatório diário",
      purchaseOrder: "Pedido de compra",
    },
    printable: {
      reprint: "REIMPRESSÃO",
    },
    preview: {
      fallbackTitle: "Documento",
      description: "Pré-visualização do documento antes da impressão.",
      close: "Fechar",
      print: "Imprimir",
      reprint: "Reimprimir",
      thermal: "Térmica",
      thermalPrinting: "Imprimindo…",
      thermalDone: "Enviado à térmica",
      thermalError: "Falha na térmica — tente de novo",
      paperQuestion: "A comanda saiu no papel?",
      paperYes: "Sim, saiu",
      paperNo: "Não saiu",
      paperHint:
        "Só marcamos como impressa depois da sua confirmação. Se não saiu, ela continua na fila de impressão automática.",
      forgetPrinter: "Trocar impressora deste papel",
      forgetPrinterDone: "Impressora esquecida — a próxima vai perguntar",
      printerAmbiguous_one:
        "Só há uma impressora autorizada com este modelo neste terminal.",
      printerAmbiguous_other:
        "Há {{count}} impressoras do mesmo modelo autorizadas neste terminal, e o navegador não sabe diferenciá-las. Escolha a deste papel: a escolha vale enquanto esta aba estiver aberta e será pedida de novo depois de recarregar.",
    },
    print: {
      defaultLabel: "Imprimir",
      opening: "Abrindo…",
      openError: "Não foi possível abrir o documento.",
    },
    ticket: {
      table: "Mesa",
      order: "Pedido",
      ticket: "Ticket",
      station: "Estação",
      sentAt: "Enviado",
      attendant: "Atendente",
      notes: "Obs: {{notes}}",
      itemCount: "Total de itens: {{count}}",
      channel: {
        provider: "{{provider}}",
        title: "Entrega",
        customer: "Cliente",
        phone: "Telefone",
        localizer: "Localizador",
        localizerHint:
          "O entregador digita o localizador no 0800 do iFood para falar com o cliente.",
        pickupCode: "Código de coleta",
        deliveredBy: "Quem entrega",
        deliveredByPartner: "Entregador do iFood",
        deliveredByMerchant: "Entrega própria",
        address: "Endereço",
        complement: "Complemento",
        neighborhood: "Bairro",
        reference: "Referência",
        scheduled: "Agendado para",
        scheduleWindow: "{{start}} até {{end}}",
        prepareAt: "Iniciar preparo",
        prepaid: "Pago no app",
        payOnDelivery: "Cobrar na entrega",
        changeFor: "Troco para",
        benefitIfood: "Cupom do iFood",
        benefitMerchant: "Cupom da loja",
        benefitOther: "Cupom ({{sponsor}})",
        document: "CPF/CNPJ na nota",
        deliveryObservations: "Observações da entrega",
        orderObservations: "Observações do pedido",
        method: {
          credit: "Crédito",
          debit: "Débito",
          cash: "Dinheiro",
          pix: "Pix",
          mealVoucher: "Vale-refeição",
          foodVoucher: "Vale-alimentação",
          unknown: "Pagamento",
        },
      },
    },
    bill: {
      table: "Mesa",
      bill: "Conta",
      openedAt: "Aberta em",
      issuedAt: "Emitida em",
      closedAt: "Fechada em",
      stillOpen: "Atendimento ainda aberto",
      subtotal: "Subtotal",
      discount: "Desconto",
      serviceFee: "Taxa de serviço",
      total: "Total",
      payments: "Pagamentos",
      totalPaid: "Total pago",
      status: "Status",
    },
    receipt: {
      table: "Mesa",
      bill: "Conta",
      method: "Método",
      amount: "Valor",
      tendered: "Recebido",
      change: "Troco",
      registeredAt: "Registrado em",
      registeredBy: "Registrado por",
      cashRegister: "Caixa",
      note: "Observação",
    },
    cash: {
      register: "Caixa",
      openedBy: "Aberto por",
      openedAt: "Aberto em",
      closedBy: "Fechado por",
      closedAt: "Fechado em",
      partial: "Resumo parcial — caixa ainda aberto.",
      drawer: "Gaveta",
      opening: "Abertura",
      cashReceived: "Dinheiro recebido",
      cashIn: "Entradas",
      cashOut: "Saídas",
      withdrawals: "Sangrias",
      adjustments: "Ajustes líquidos",
      expected: "Esperado",
      counted: "Contado",
      difference: "Diferença",
      paymentsByMethod: "Pagamentos por método",
      note: "Obs: {{note}}",
    },
    report: {
      period: "Período: {{from}} — {{to}}",
      sales: "Vendas",
      grossSales: "Vendas brutas",
      serviceFee: "Taxa de serviço",
      discounts: "Descontos",
      netSales: "Vendas líquidas",
      billsClosed: "Contas fechadas",
      itemsSold: "Itens vendidos",
      averageTicket: "Ticket médio",
      payments: "Pagamentos",
      totalReceived: "Total recebido",
      topProducts: "Produtos mais vendidos",
      product: "Produto",
      quantity: "Qtd",
      revenue: "Receita",
      operations: "Operação",
      sessions: "Sessões atendidas",
      averageTableTime: "Tempo médio de mesa",
      ticketsDelivered: "Comandas entregues",
      reservations: "Reservas",
      cmv: "CMV",
      waste: "Perdas",
    },
    purchase: {
      supplier: "Fornecedor",
      order: "Pedido",
      status: "Status",
      createdAt: "Criado em",
      receivedAt: "Recebido em",
      item: "Item",
      quantity: "Qtd",
      unitCost: "Custo un.",
      total: "Total",
      notes: "Obs: {{notes}}",
    },
  },
  onboarding: {
    progressAria: "Progresso da implantação",
    actionError: "A ação não pôde ser concluída.",
    restrictedBody: "A implantação exige settings.manage.",
    loading: "Carregando checklist de implantação…",
    loadError: "Não foi possível carregar a implantação.",
    retry: "Tentar novamente",
    guidedTitle: "Implantação guiada",
    start: {
      title: "Nenhuma implantação iniciada",
      body: "Ao iniciar, o backend cria etapas auditáveis e verificáveis. Nada é concluído por um simples clique.",
      targetDate: "Data-alvo opcional",
      starting: "Iniciando…",
      cta: "Iniciar implantação",
    },
    srTitle: "Acompanhamento do go-live",
    actionsAria: "Ações do checklist",
    refreshing: "Atualizando",
    refresh: "Atualizar",
    ringAria: "Progresso do checklist de go-live",
    stepsDone: "{{completed}} de {{total}} etapas concluídas",
    requiredReady: "{{completed}} de {{total}} obrigatórias prontas.",
    startedAt: "iniciada {{date}}",
    targetAt: "alvo {{date}}",
    notDefined: "não definido",
    staleNotice: "Atualizando dados sem ocultar a última leitura…",
    required: "Obrigatória",
    optional: "Opcional",
    completedAt: "Concluída em {{date}}",
    blockReasonLabel: "Motivo do bloqueio",
    registerBlock: "Registrar bloqueio",
    cancel: "Cancelar",
    stepStart: "Iniciar",
    stepComplete: "Concluir",
    stepVerify: "Verificar no sistema",
    stepBlock: "Bloquear",
    stepSkip: "Ignorar",
    ready: {
      title: "Pronto para encerrar",
      body: "Todas as etapas obrigatórias têm evidência de conclusão.",
      finishing: "Encerrando…",
      cta: "Concluir implantação",
    },
    runStatus: {
      notStarted: "Não iniciada",
      inProgress: "Em andamento",
      blocked: "Bloqueada",
      ready: "Pronta",
      completed: "Concluída",
      cancelled: "Cancelada",
    },
    steps: {
      businessProfile:
        "Identidade, responsáveis e contexto operacional do restaurante.",
      branchOperations:
        "Horários, mesas, fluxo de caixa e parâmetros da filial.",
      catalog: "Cardápio, fichas e saldos mínimos prontos para operar.",
      teamAccess: "Equipe cadastrada com menor privilégio necessário.",
      paymentsSetup:
        "Políticas de pagamento revisadas e persistidas para a filial.",
      fiscalSetup: "Conexão fiscal configurada e saudável quando aplicável.",
      posIntegration:
        "PDV em leitura sombra, sem substituir o sistema fiscal atual.",
      impactBaseline:
        "Janela inicial dos KPIs registrada antes das recomendações.",
      goLiveReview: "Revisão final de riscos, suporte e critério de rollback.",
      fallback: "Etapa operacional registrada pelo backend.",
    },
  },
};

export default ptBR;
export type TranslationResource = typeof ptBR;
