// Loaded with kitchen, bar and kiosk; shared table and persisted offline labels stay in core.
const kds = {
  kds: {
    // Rótulos da FILA OFFLINE do passe. Eles aparecem no aviso do que ficou
    // preso, então nomeiam a AÇÃO que o cozinheiro fez — não a rota técnica:
    // quem lê está com a comanda na mão, não com o código aberto.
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
      aria: "Recomendações da ALI",
      dismiss: "Dispensar recomendação",
      item: "item",
      ranked: "Priorize {{product}} — {{minutes}} min além do prazo.",
      overload:
        "{{station}} em {{percent}}% — risco de atraso em ~{{minutes}} min.",
      reorder: "Inicie {{first}} antes de {{second}} para evitar dois atrasos.",
      idle: "{{station}} está livre — antecipe os itens do {{code}}.",
    },
    /*
     * A DICA DE SAIDA (26/09/2026): a Sinapse já colocou este pedido de
     * entrega numa corrida. É uma dica, não um comando — a fila não se
     * reordena por ela — e some quando o plano vence.
     */
    departureHint: {
      aria: "Dica de saída da entrega",
      line: "Sai às {{departAt}} · pronto até {{readyBy}}",
      blocking: "a corrida espera este pedido",
      waitingCourier: "a corrida espera o entregador",
      run_one: "corrida de {{count}} parada",
      run_other: "corrida de {{count}} paradas",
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
      /*
       * As duas faixas acima num pedido da 99Food, com o artigo dela
       * (16/11/2026). O tradutor de parceiro só trocava o nome e saía "o
       * 99Food conclui". O passe, o foco e o cartão escolhem pela fonte do
       * pedido; o iFood segue com as frases acima.
       */
      ninetyNineFood: {
        awaitCourier: "Pronto · o entregador da 99Food coleta",
        awaitPartner: "Pronto · a 99Food conclui",
      },
      undoReady: "Desfazer ({{seconds}}s)",
      undoDeliver: "Desfazer entrega ({{seconds}}s)",
      // Faixa do pendente: diz O QUE foi aceito e quando vai ao servidor.
      pendingReady: "Pronto confirmado — envia em {{seconds}}s",
      pendingDeliver: "Entrega confirmada — envia em {{seconds}}s",
      priority: "Pedido prioritário",
      priorityShort: "Prioridade",
      changed: "Item alterado após envio",
      // Pronto pelo tempo (15/11/2026), só no modo "Não tenho tela na
      // cozinha": a comanda passou do "deve estar pronto" e a Tela de Tudo
      // confirma. A faixa só pede; nada sai da fila sem toque.
      readyDue: "Já deu o tempo · confirme se saiu",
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
        ninetyNineFood: "99Food",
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
      /*
       * O aviso à 99Food no passe, com o artigo dela (15/11/2026). O tradutor
       * de parceiro só trocava o nome e errava o artigo. O passe e o foco
       * escolhem pela fonte do pedido; o iFood segue com as frases acima.
       * "Avisando…" não diz o parceiro e serve aos dois.
       */
      ninetyNineFood: {
        channelReady: "Avisar a 99Food",
        channelReadyDone: "99Food avisada",
      },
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
};

export default kds;
export type KdsResource = typeof kds;
