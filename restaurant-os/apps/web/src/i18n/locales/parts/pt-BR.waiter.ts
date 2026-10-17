/**
 * Parte "waiter" do catalogo pt-BR. Vive fora do nucleo porque so aparece
 * atras de uma unica fronteira lazy — quem nunca abre essa tela nunca baixa
 * estas linhas. Quem carrega a rota carrega a parte junto (ensureLocalePart),
 * entao nenhum componente chega a renderizar com chave crua.
 */
const ptBRWaiter = {
  waiter: {
      intelligence: {
        billHidden: "Os valores da conta não estão disponíveis para este perfil.",
        waitUnknown: "Horário não informado",
        sessionAge: "Atendimento há {{count}} min",
        inconsistentSession:
          "O vínculo do atendimento está inconsistente. Atualize os dados antes de operar a mesa.",
        incompleteOrders:
          "Os pedidos deste atendimento ainda não foram carregados. Atualize os dados.",
        blocked: {
          draft: "Envie ou cancele o rascunho antes de encerrar o atendimento.",
          production:
            "Conclua a produção e a entrega antes de encerrar o atendimento.",
          incomplete: "Atualize os dados deste atendimento antes de continuar.",
        },
      },
      demo: {
        badge: "Demonstração",
        bannerTitle: "Demonstração",
        bannerBody: "Mesas fictícias · ações protegidas",
        banner:
          "Cenário fictício com 8 mesas. Nenhuma ação altera os dados reais.",
        enter: "Abrir demonstração",
        exit: "Sair da demonstração",
        readOnly:
          "Modo demonstração: a ação foi simulada sem alterar dados reais.",
        productMain: "Prato da casa",
        productMainDetail: "Guarnição e salada",
        productDrink: "Suco natural",
        productSoldOut: "Sobremesa do dia",
      },
      shell: {
        navAria: "Navegação do garçom",
        brandAria: "Restaurant OS Garçom",
        mode: "Modo garçom",
        synced: "Operação sincronizada",
        tables: "Salão",
        tablesDetail: "Mesas e atendimento",
        priorities: "Prioridades",
        actionsNow_one: "{{count}} ação agora",
        actionsNow_other: "{{count}} ações agora",
        yourShift: "Seu turno",
        shiftTables_one: "{{count}} mesa",
        shiftTables_other: "{{count}} mesas",
        watchPoints_one: "{{count}} ponto para acompanhar",
        watchPoints_other: "{{count}} pontos para acompanhar",
        waiterFallback: "Garçom",
        logout: "Sair",
        prioritiesCount_one: "{{count}} prioridade",
        prioritiesCount_other: "{{count}} prioridades",
        onTrack: "Turno em dia",
        hello: "Olá, {{name}}",
        mainNavAria: "Navegação principal",
        syncFailed: "Falha ao sincronizar",
        syncConflict: "Conflito de sincronização",
        reconnecting: "Sem tempo real",
        online: "Online",
        profileMenu: "Abrir menu do perfil",
        actionsSynced_one: "{{count}} ação sincronizada.",
        actionsSynced_other: "{{count}} ações sincronizadas.",
        offlineBody:
          "Sem conexão · suas ações serão enviadas quando a rede voltar.",
        failedBody_one:
          "{{count}} ação não foi aplicada. Revise e refaça manualmente se ainda for necessária.",
        failedBody_other:
          "{{count}} ações não foram aplicadas. Revise e refaça manualmente o que ainda for necessário.",
        conflictBody_one:
          "{{count}} ação conflitou com uma alteração mais recente. Revise a mesa e refaça manualmente se necessário.",
        conflictBody_other:
          "{{count}} ações conflitaram com alterações mais recentes. Revise as mesas e refaça manualmente se necessário.",
        pendingBody_one: "{{count}} ação aguarda confirmação do servidor.",
        pendingBody_other: "{{count}} ações aguardam confirmação do servidor.",
        staleBody_one:
          "{{count}} ação ficou parada tempo demais e não foi reenviada — refaça agora se ainda fizer sentido.",
        staleBody_other:
          "{{count}} ações ficaram paradas tempo demais e não foram reenviadas — refaça agora as que ainda fizerem sentido.",
        storageBlocked: "Aparelho sem gravação",
        storageBlockedBody:
          "Este aparelho não está conseguindo gravar. Pare de lançar por aqui e chame o suporte — o que já foi enviado está salvo no servidor.",
        orphanQueueBody_one:
          "{{count}} ação de outro operador ficou presa neste aparelho. Só quem a criou consegue enviá-la: chame essa pessoa para entrar aqui.",
        orphanQueueBody_other:
          "{{count}} ações de outros operadores ficaram presas neste aparelho. Só quem as criou consegue enviá-las: chame essas pessoas para entrar aqui.",
        logoutFlushing: "Enviando pendências...",
        logoutPendingTitle: "Ainda há ações não enviadas",
        logoutPendingBody_one:
          "{{count}} ação não chegou ao servidor. Se você sair agora, ela fica presa neste aparelho.",
        logoutPendingBody_other:
          "{{count}} ações não chegaram ao servidor. Se você sair agora, elas ficam presas neste aparelho.",
        logoutPendingWarning:
          "Estas ações só serão enviadas quando VOCÊ entrar de novo NESTE aparelho. Ninguém mais consegue enviá-las.",
        logoutStay: "Continuar no app",
        logoutAnyway: "Sair mesmo assim",
        realtimeBody:
          "A internet está disponível, mas as atualizações em tempo real estão reconectando.",
        syncingBody: "Confirmando suas últimas ações.",
        retry: "Tentar novamente",
        rejectedItem: "Recusado: {{item}}",
        dismiss: "Entendi",
      },
      offline: {
        summary: {
          addItem: "1× {{product}} · Mesa {{table}}",
          sendOrder: "Enviar pedido · Mesa {{table}}",
          unknownProduct: "Item do cardápio",
        },
        sendOrder: "Enviar pedido",
        addItem: "Adicionar item",
        updateItem: "Alterar item",
        cancelItem: "Cancelar item",
        cancelOrder: "Cancelar pedido",
        tableStatus: "Alterar status da mesa",
        transferTable: "Transferir mesa",
        invalidPayload: "Ação offline inválida",
        offline: "Sem conexão",
        offlinePending_one: "Sem conexão · {{count}} pendente",
        offlinePending_other: "Sem conexão · {{count}} pendentes",
        offlineAria_one: "Sem conexão. {{count}} ação aguarda sincronização.",
        offlineAria_other: "Sem conexão. {{count}} ações aguardam sincronização.",
        pending_one: "{{count}} pendente",
        pending_other: "{{count}} pendentes",
        pendingAria_one:
          "{{count}} ação aguardando conexão — toque para sincronizar",
        pendingAria_other:
          "{{count}} ações aguardando conexão — toque para sincronizar",
        syncing: "Sincronizando…",
        dropped_one: "{{count}} não aplicada",
        dropped_other: "{{count}} não aplicadas",
        droppedAria_one:
          "{{count}} ação não foi aplicada. Toque para confirmar que viu o aviso.",
        droppedAria_other:
          "{{count}} ações não foram aplicadas. Toque para confirmar que viu o aviso.",
      },
      haptics: {
        enable: "Ativar vibração",
        disable: "Desativar vibração",
        on: "Vibração ligada",
        off: "Vibração desligada",
        label: "Vibração",
        feedbackOn: "Feedback tátil ligado",
        feedbackOff: "Feedback tátil desligado",
      },
      // Por que um botão está apagado. Texto VISÍVEL na tela, nunca `title`:
      // /waiter é uma PWA de toque, onde tooltip não dispara e o browser ainda
      // suprime evento de mouse em elemento `disabled`.
      permissions: {
        generic: "Seu perfil não tem permissão para esta ação.",
        tableManage:
          "Só quem gerencia mesas pode mudar o estado desta mesa — peça ao gerente.",
        sessionOpen:
          "Seu perfil não abre atendimento. Peça ao gerente para abrir a mesa.",
        sessionClose:
          "Seu perfil não encerra atendimento. Peça ao gerente para finalizar a mesa.",
        orderCreate:
          "Seu perfil não cria pedido. Peça ao gerente para lançar este pedido.",
        orderItemAdd:
          "Seu perfil não lança itens. Peça ao gerente para adicionar ao pedido.",
        orderItemCancel:
          "Seu perfil não cancela itens. Peça ao gerente para cancelar.",
        paymentRegister:
          "Seu perfil não registra recebimento. Chame o caixa ou o gerente.",
        billRequest:
          "Seu perfil não solicita a conta. Peça ao gerente para fechar a conta.",
      },
      denied: {
        title: "Sem acesso ao salão",
        body: "Seu usuário não tem permissão para operar mesas.",
        // A visão de rua NÃO é falta de permissão: quem está aqui tem as
        // chaves de mesa e pedi-las de novo ao gerente não destravaria nada.
        // Dizer "sem permissão" mandaria o operador abrir um chamado pedindo o
        // que ele já possui.
        streetTitle: "Sua visão é de rua",
        streetBody:
          "O salão fica fora da visão de rua, então o modo garçom não abre para você. Suas telas de venda, clientes e relatórios continuam disponíveis. Fale com o gerente se precisar voltar à visão completa.",
        back: "Voltar",
      },
      tables: {
        filters: {
          mine: "Minhas mesas",
          attention: "Ação agora",
          all: "Todas",
          free: "Livres",
          busy: "Ocupadas",
          production: "Produção",
          bill: "Conta",
          cleaning: "Limpeza",
          blocked: "Bloqueadas",
        },
        action: {
          open: "Abrir mesa",
          receive: "Receber",
          clean: "Mesa limpa",
          // Mesa ocupada sem atendimento aberto: DIRTY é a única transição que
          // o servidor aceita a partir dos quatro status envolvidos.
          recover: "Enviar para limpeza",
          unblock: "Desbloquear",
          follow: "Acompanhar",
          serve: "Atender",
        },
        statusLine: {
          arrived: "Chegou {{time}}",
          open: "Atendimento aberto",
          awaitingCleaning: "Aguardando limpeza",
          outOfUse: "Fora de uso",
          free: "Livre para atendimento",
        },
        ownerBadge: "Sua mesa",
        pendingActions_one: "{{count}} ação pendente",
        pendingActions_other: "{{count}} ações pendentes",
        headerKicker: "Comando do salão",
        headerTitle: "Seu turno, sem perder nenhuma mesa.",
        headerPending_one: "{{count}} ponto precisa de acompanhamento.",
        headerPending_other: "{{count}} pontos precisam de acompanhamento.",
        headerCalm: "Nenhuma pendência crítica agora.",
        metricMine: "Minhas mesas",
        metricMineDetail_one: "{{count}} aberta no salão",
        metricMineDetail_other: "{{count}} abertas no salão",
        metricCalls: "Chamados",
        metricCallsDetail: "responder agora",
        metricReady: "Prontos",
        metricReadyDetail: "levar para a mesa",
        metricBills: "Contas",
        metricBillsDetail: "aguardando o caixa",
        metricCleaning: "Limpeza",
        metricCleaningDetail: "giro bloqueado",
        railTitle: "ALI · ordem sugerida",
        railSubtitle: "evidência operacional em tempo real",
        act: "Agir",
        searchAria: "Buscar mesa",
        searchPlaceholder: "Buscar mesa...",
        loading: "Carregando mesas...",
        loadError: "Não foi possível carregar.",
        emptyFilter: "Nenhuma mesa neste filtro.",
        emptyMine:
          "Nenhuma mesa aberta no seu nome. Toque em Todas para ver o salão.",
        emptySetup: "Nenhuma mesa cadastrada nesta filial.",
        emptySetupHintManager:
          "Cadastre as mesas no Mapa do Salão para começar a operar.",
        emptySetupHintWaiter:
          "Peça ao gerente para cadastrar as mesas desta filial.",
        recoverBody:
          "Mesa ocupada sem atendimento aberto. Envie para limpeza para devolvê-la ao salão.",
        stuckSession:
          "Mesa travada por sessão inconsistente ({{id}}). O suporte precisa corrigir no sistema — não há ação possível pelo app.",
        nowKicker: "Agora",
        nowCount_one: "{{count}} ação precisa de você",
        nowCount_other: "{{count}} ações precisam de você",
        nowCalm: "Tudo em ordem por agora",
        viewQueue: "Ver fila",
        nowCalmBody: "Você será avisado quando algo precisar da sua ação.",
        nextActions: "Próximas ações",
        shiftSummary: "Resumo do turno",
        tableCount_one: "{{count}} mesa",
        tableCount_other: "{{count}} mesas",
        searchExpanded: "Mesa, cliente ou comanda",
        clearSearch: "Limpar e fechar busca",
        clearFilters: "Limpar",
        sinapseSuggests: "ALI · regra operacional",
        people_one: "{{count}} pessoa",
        people_other: "{{count}} pessoas",
      },
      detail: {
        finishEffect:
          "Encerra a conta e o atendimento. Depois, confira a limpeza da mesa.",
        tableFallback: "Mesa",
        notFound: "Mesa não encontrada.",
        backAria: "Voltar",
        commandKicker: "Mesa {{code}} · contexto operacional",
        commandSession: "{{people}} pessoa(s) · {{elapsed}}",
        commandSeats: "{{seats}} lugares disponíveis",
        commandCustomer: "Cliente: {{name}}",
        commandWaiter: "Responsável: {{name}}",
        commandNoCustomer: "Atendimento sem cliente identificado",
        commandReady: "Pronta para novo atendimento",
        suggestRuleKicker: "ALI · regra operacional",
        suggestKicker: "ALI sugere",
        suggestCall: "Responder chamado agora",
        suggestReady_one: "Levar {{count}} item pronto",
        suggestReady_other: "Levar {{count}} itens prontos",
        suggestDraft: "Enviar ou cancelar o rascunho",
        suggestReceive: "Acompanhar recebimento no caixa",
        suggestProduction: "Acompanhar a produção",
        suggestKeep: "Manter atendimento",
        suggestOpen: "Abrir com quantidade correta",
        callTitle: "Cliente chamando",
        callBody: "Confirme que você assumiu o atendimento.",
        callConfirming: "Confirmando...",
        callAction: "Atender chamado",
        readyBanner_one: "{{count}} item pronto",
        readyBanner_other: "{{count}} itens prontos",
        readyBannerBody: "Retire na produção e confirme a entrega na operação.",
        deliverReady_one: "Levar {{count}} item à mesa",
        deliverReady_other: "Levar {{count}} itens à mesa",
        deliveryConfirmed: "Entrega confirmada e operação sincronizada.",
        // Entrega PARCIAL precisa dos números: sem eles o garçom volta à
        // produção buscar o que já está na mesa, e o cliente recebe em dobro.
        deliverPartial_one:
          "{{delivered}} de {{total}} itens confirmados; {{failed}} ainda pendente — tente novamente.",
        deliverPartial_other:
          "{{delivered}} de {{total}} itens confirmados; {{failed}} ainda pendentes — tente novamente.",
        recoverTitle: "Mesa presa sem atendimento",
        recoverBody:
          "Esta mesa está ocupada sem nenhum atendimento aberto. Envie para limpeza e depois libere para o salão.",
        recoverAction: "Enviar para limpeza",
        followProduction: "Acompanhar produção",
        evidenceCall: "Chamado ativo desta mesa.",
        evidenceReady_one: "{{count}} item marcado como pronto pela produção.",
        evidenceReady_other:
          "{{count}} itens marcados como prontos pela produção.",
        evidencePayment: "{{amount}} ainda precisa ser recebido.",
        evidenceSession: "Atendimento aberto há {{elapsed}}.",
        confidenceHigh: "Confiança alta · dados ao vivo",
        ruleTitle: "Conta protegida pela regra de produção",
        // "pode ser bloqueado" era um hedge de quando a tela não sabia. Agora
        // ela sabe: lê a mesma lista de status do servidor (incluindo PRONTO,
        // que é comida no balcão ainda não entregue) e a flag da filial. Se
        // esta faixa aparece, o fechamento ESTÁ bloqueado.
        ruleBody:
          "O fechamento está bloqueado enquanto houver item em preparo ou pronto aguardando entrega.",
        openKicker: "Abrir mesa",
        openQuestion: "Quantas pessoas estão na mesa?",
        capacity: "Capacidade: {{seats}} lugares",
        decreaseParty: "Diminuir quantidade de pessoas",
        increaseParty: "Aumentar quantidade de pessoas",
        customerOptional: "Cliente (opcional)",
        customerSearchPlaceholder: "Buscar por nome, telefone ou e-mail",
        customerSearching: "Buscando clientes...",
        customerSearchFailed: "Não foi possível buscar clientes.",
        customerEmpty: "Nenhum cliente encontrado.",
        customerClear: "Remover",
        opening: "Abrindo...",
        openTable: "Abrir mesa",
        block: "Bloquear",
        dirtyTitle: "Mesa aguardando limpeza",
        dirtyBody:
          "Libere a mesa quando ela estiver pronta para receber outra conta.",
        cleanAction: "Mesa limpa",
        blockedTitle: "Mesa bloqueada",
        blockedBody: "Libere a mesa quando ela puder voltar para a operação.",
        unblockAction: "Desbloquear mesa",
        heroPaid: "Pagamento concluído",
        heroRemaining: "Falta receber",
        heroCurrent: "Conta atual",
        heroFinish: "Aguarde a conclusão da conta pelo caixa",
        heroPartial: "{{amount}} já recebido",
        heroReceive: "Recebimento com o caixa",
        heroInProgress: "Atendimento em andamento",
        summaryPeople: "Pessoas",
        summaryTime: "Tempo",
        summaryOrders: "Pedidos",
        summaryTotal: "Total",
        summaryPaid: "Pago",
        summaryRemaining: "Restante",
        // Ausência de dado NÃO é zero. Quando o perfil não tem `bill.view` o
        // servidor não manda a conta; imprimir "R$ 0,00" faria o operador
        // acreditar que a mesa não deve nada.
        summaryHidden: "Sem permissão",
        billSummary: "Resumo da conta",
        billStatus: {
          open: "Em consumo",
          requested: "Aguardando o caixa",
          partial: "Parcial",
          paid: "Paga",
          closed: "Encerrada",
        },
        lineSubtotal: "Subtotal dos itens",
        lineService: "Serviço",
        lineServicePct: "Serviço {{percent}}%",
        lineDiscount: "Desconto",
        lineTotal: "Total da conta",
        linePaid: "Pago",
        lineRemaining: "Restante",
        draftKicker: "Rascunho aberto",
        draftTitle: "Pedido ainda não enviado",
        draftBody:
          "Você pode continuar ou cancelar sem precisar solicitar a conta.",
        continue: "Continuar",
        cancelling: "Cancelando...",
        cancel: "Cancelar",
        continueOrder: "Continuar pedido",
        newOrder: "Novo pedido",
        closing: "Enviando ao caixa...",
        closeBill: "Encerrar consumo e enviar ao caixa",
        closeBillBlocked:
          "Há item em preparo ou pronto aguardando entrega. Entregue tudo antes de fechar.",
        receive: "Receber",
        resuming: "Retomando...",
        resumeBill: "Retomar conta",
        resumeConfirm:
          "Esta mesa já tem pagamento registrado. Retomar para novo consumo?",
        transferTable: "Transferir mesa",
        finishing: "Finalizando...",
        finishTable: "Finalizar mesa",
        cancelService: "Cancelar atendimento",
        itemsTitle: "Itens da mesa",
        itemsEmptyTitle: "Nenhum item lançado",
        itemsEmptyBody: "Use Novo pedido para adicionar produtos nesta mesa.",
        orderStatus: {
          draft: "Rascunho",
          sent: "Enviado",
          preparing: "Em preparo",
          partiallyReady: "Parcialmente pronto",
          ready: "Pronto",
          delivered: "Entregue",
          fallback: "Pedido",
        },
        itemStatus: {
          draft: "No rascunho",
          queued: "Na fila",
          preparing: "Em preparo",
          ready: "Pronto para entregar",
          delivered: "Entregue",
          cancelled: "Cancelado",
          fallback: "Item",
        },
        paymentsTitle: "Pagamentos",
        timelineTitle: "Controle da mesa",
        timelineArrival: "Chegada",
        timelineOrder: "Pedido",
        timelineProduction: "Produção",
        timelineBill: "Conta",
        timelinePayment: "Pagamento",
        timelineExit: "Saída",
        timelineReady: "Pronto",
        timelinePreparing: "Em preparo",
        timelineConsuming: "Em consumo",
        timelinePending: "Pendente",
        timelineServing: "Em atendimento",
        transferKicker: "Movimentação auditada",
        transferTitle: "Transferir atendimento",
        transferBody: "Pedidos e conta acompanham a sessão para a nova mesa.",
        transferCloseAria: "Fechar transferência de mesa",
        transferGridAria: "Mesas disponíveis",
        transferEmpty: "Nenhuma mesa livre para transferência.",
        transferring: "Transferindo...",
        transferConfirm: "Confirmar transferência",
        moreActions: "Outras ações",
        cancelConfirm:
          "Cancelar este atendimento? Esta ação será registrada no histórico.",
        statusQueued:
          "Alteração aguardando conexão. O status atual continua visível até a confirmação do servidor.",
        transferQueued:
          "Transferência aguardando conexão. Permaneça na mesa de origem até a confirmação do servidor.",
        hintDraft: "Cancele ou envie o rascunho antes de solicitar a conta.",
        errors: {
          open: "Não foi possível abrir a mesa.",
          status: "Não foi possível alterar o status da mesa.",
          requestBill: "Não foi possível solicitar a conta.",
          resumeBill: "Não foi possível retomar a conta.",
          cancelOrder: "Não foi possível cancelar o pedido.",
          cancelSession: "Não foi possível cancelar o atendimento.",
          transfer: "Não foi possível transferir a mesa.",
          finish: "Não foi possível finalizar a mesa.",
          deliver: "Não foi possível confirmar a entrega.",
          noReadyTicket: "Nenhum ticket pronto foi encontrado nesta mesa.",
          noSession: "Mesa sem atendimento aberto.",
          openAmount: "Ainda existe valor em aberto.",
        },
      },
      reasons: {
        draftCancelled: "Pedido cancelado pelo garçom antes do envio",
        sessionCancelled: "Atendimento cancelado pelo garçom",
        transferRequested: "Transferência solicitada no modo garçom",
        billRequestedToFinish: "Conta solicitada para finalizar a mesa",
        billClosed: "Conta fechada pelo garçom",
        sessionClosed: "Mesa finalizada pelo garçom",
        tableDirty: "Atendimento encerrado; mesa aguardando limpeza",
        callAnswered: "Chamado atendido pelo garçom",
        tableBlocked: "Mesa bloqueada pelo garçom",
        tableCleaned: "Mesa limpa pelo garçom",
        tableRecovered:
          "Mesa ocupada sem atendimento aberto, enviada para limpeza pelo garçom",
        tableUnblocked: "Mesa desbloqueada pelo garçom",
        orderSent: "Pedido enviado pelo garçom",
        itemRemoved: "Item removido pelo garçom antes do envio",
      },
      order: {
        reviewDraft: "Revisar pedido",
        savingChanges: "Salvando alterações…",
        loadingOptions: "Carregando opções do produto…",
        finishingDraft: "Aguarde a conclusão deste pedido para continuar.",
        title: "Novo pedido",
        openFirst: "Abra a mesa antes de lançar pedidos.",
        header: "Mesa {{code}} · Pedido",
        searchAria: "Buscar produto",
        searchPlaceholder: "Buscar produto...",
        allCategories: "Todas",
        loadingMenu: "Carregando cardápio...",
        loadingDraft: "Sincronizando o rascunho da mesa...",
        draftTitle: "Rascunho atual",
        draftEmpty: "Nenhum item neste rascunho.",
        decreaseAria: "Diminuir {{name}}",
        increaseAria: "Aumentar {{name}}",
        removeAria: "Remover item",
        cancellingOrder: "Cancelando pedido...",
        cancelOrder: "Cancelar pedido",
        cancelConfirm:
          "Cancelar este rascunho? A ação será registrada no histórico.",
        sending: "Enviando...",
        send: "Enviar para preparo",
        sendQueued: "Pedido aguardando conexão para ser enviado.",
        addQueued:
          "Item na fila — ele aparece abaixo com o selo de espera. Não toque de novo.",
        itemQueued: "Aguardando rede",
        cancelQueued:
          "Cancelamento aguardando conexão. O rascunho fica bloqueado até a confirmação.",
        pendingSync_one: "{{count}} alteração aguarda sincronização.",
        pendingSync_other: "{{count}} alterações aguardam sincronização.",
        sendWaitingSync_one:
          "Envio liberado após sincronizar {{count}} alteração",
        sendWaitingSync_other:
          "Envio liberado após sincronizar {{count}} alterações",
        catalogError:
          "Não foi possível carregar o cardápio desta filial. Isso é falha de leitura, não cardápio vazio.",
        catalogEmpty:
          "Nenhum produto ativo nesta filial. Peça ao gerente para cadastrar o cardápio.",
        noResults: "Nenhum produto corresponde à busca ou à categoria.",
        clearFilters: "Limpar busca e categoria",
        // O recibo da rodada anterior sai de cena quando o servidor abre um
        // rascunho novo — mas a informação não se perde no caminho.
        nextRoundOpen: "Pedido anterior enviado. Este é um novo pedido.",
        tablesUnavailable:
          "Não foi possível ler as mesas desta filial. Isso é falha de leitura, não mesa fechada.",
        modifierGroupEmpty:
          "{{name}} está sem opções ativas, então este produto não pode ser lançado. Avise o gerente.",
        blocked: {
          cancelQueued:
            "Cancelamento do pedido aguardando conexão: o cardápio fica bloqueado até o servidor confirmar.",
          noPermission:
            "Seu perfil não lança itens. Peça ao gerente para adicionar ao pedido.",
          noOrderPermission:
            "Seu perfil não abre pedido novo. Peça ao gerente para iniciar o pedido desta mesa.",
        },
        recent: "Recentes",
        recentDetail: "atalhos deste aparelho",
        soldOut: "Esgotado",
        queuedTitle: "Envio na fila",
        queuedBody:
          "O pedido ainda não chegou à produção. Ele será reenviado com a mesma chave quando a conexão voltar.",
        sentTitle: "Pedido enviado",
        sentBody: "A produção recebeu o pedido.",
        sentStations: "Enviado para: {{stations}}",
        backToTable: "Voltar à mesa",
        errors: {
          add: "Não foi possível adicionar.",
          modifiers:
            "Não foi possível carregar as opções do produto. Tente novamente.",
          startDraftOnline:
            "Conecte-se para iniciar o pedido. Só ações sobre um rascunho já criado podem aguardar sincronização.",
          send: "Falha ao enviar.",
          sendReplayRejected:
            "O envio pendente foi recusado pelo servidor. Revise o rascunho antes de tentar novamente.",
          cancel: "Não foi possível cancelar o pedido.",
          removeItem: "Não foi possível remover o item.",
          quantity: "Não foi possível alterar a quantidade.",
        },
      },
      checkout: {
        receipt: {
          remaining: "Saldo sem baixa pelo caixa",
          title: "Recebimentos informados",
          description:
            "Recebeu do cliente? Informe o valor e a forma usada. O caixa confere o comprovante ou o dinheiro e confirma a baixa.",
          confirmed: "Confirmado pelo caixa",
          pending: "Aguardando conferência",
          available: "Ainda não informado",
          pendingDetail: "{{amount}} informado · aguardando conferência do caixa",
          unknown: "Confira os recebimentos na conta antes de cobrar o cliente.",
          allDeclared:
            "Todo o saldo já foi informado. Aguarde a conferência do caixa; não cobre novamente.",
          empty: "Nenhum recebimento informado.",
          method: "Forma de recebimento",
          amount: "Valor recebido",
          amountHint:
            "Informe o valor líquido, sem o troco devolvido. Para formas diferentes, informe um recebimento de cada vez.",
          split: "Parte da conta",
          wholeBill: "Conta inteira",
          reference: "Referência do comprovante (opcional)",
          referenceHint:
            "Ex.: identificação do PIX ou da venda na maquininha. Não informe dados do cartão.",
          note: "Observação do recebimento (opcional)",
          submit: "Informar recebimento",
          sending: "Informando recebimento…",
          retry: "Verificar e reenviar o mesmo recebimento",
          uncertain:
            "Não foi possível confirmar o envio. Mantenha estes dados e tente novamente: o mesmo recebimento não será duplicado.",
          noPermission:
            "Seu perfil pode acompanhar a conta, mas não informar recebimentos. Peça ao caixa para conferir.",
          requestFirst:
            "Encerre o consumo e envie a conta ao caixa antes de informar o recebimento.",
          unavailable:
            "Não foi possível conferir os recebimentos. Atualize a conta antes de informar outro valor.",
          failure: "Não foi possível informar o recebimento.",
          declaredBy: "Informado por {{name}}",
          rejectedReason: "Motivo: {{reason}}",
          fullAmountRequired:
            "A filial exige o saldo integral da conta ou da parte selecionada em um único recebimento.",
          status: {
            PENDING_REVIEW: "Aguardando conferência do caixa",
            CONFIRMED: "Confirmado pelo caixa",
            REJECTED: "Recusado pelo caixa",
          },
        },
        handoff: {
          noBalanceTitle: "Sem saldo a receber",
          noBalanceBody: "A conta não tem valor pendente. O caixa precisa conferir e concluir a conta antes de encerrar o atendimento.",
          cashierCompletion: "A conta precisa ser conferida e concluída pelo caixa antes de liberar a mesa.",

          reviewBill: "Conferir e enviar ao caixa",
          splitBalance: "Total {{total}} · Restante {{remaining}}",
          reversed: "Estornado: {{amount}}",
          closedTitle: "Conta concluída pelo caixa",
          closedBody: "O caixa conferiu e concluiu a conta. Volte à mesa para encerrar o atendimento quando os clientes saírem.",
          paidTitle: "Pagamento confirmado",
          paidBody: "O pagamento está confirmado. Aguarde o caixa concluir a conta antes de encerrar o atendimento.",
          cancelledTitle: "Conta cancelada",
          cancelledBody: "Esta conta foi cancelada. Consulte o caixa antes de continuar o atendimento.",
          openTitle: "Conferir e encaminhar ao caixa",
          openBody: "Confira os itens e encerre o consumo enviando a conta para o caixa. O envio não registra pagamento.",
          waitingTitle: "Aguardando o caixa",
          waitingBody: "Conta encaminhada. Se já recebeu do cliente, informe abaixo. O caixa confere os recebimentos e conclui a conta.",
          cashierOnly: "Você pode cobrar o cliente e informar o recebimento. Somente o caixa confirma o pagamento e conclui a conta.",
          noteLabel: "Observação para o caixa (opcional)",
          backToTable: "Voltar à mesa",
          viewBill: "Acompanhar conta",
        },
        releasedDirty:
          "A mesa aguarda limpeza. Marque Mesa limpa no salão quando ela estiver pronta.",
        releasedAvailable: "A mesa já está disponível para um novo atendimento.",
        header: "Mesa {{code}} · Conta para o caixa",
        heroRemaining: "Falta receber",
        heroDetail: "Total {{total}} · Pago {{paid}}",
        heroChange: " · Troco {{change}}",
        amountTitle: "Valor do pagamento",
        splitAria: "Selecionar parte da conta",
        splitFallback: "Parte {{count}}",
        splitTitle: "Dividir conta",
        splitOptional: "Opcional · configure antes do primeiro pagamento",
        splitCreated_one: "{{count}} parte criada",
        splitCreated_other: "{{count}} partes criadas",
        splitOpen: "Configurar",
        splitAdjust: "Ajustar",
        splitLocked: "A divisão fica protegida após o primeiro pagamento.",
        splitModeAria: "Modo de divisão da conta",
        splitModes: {
          EQUAL: "Igual",
          BY_SEAT: "Por pessoa",
          BY_ITEM: "Por item",
        },
        splitCount: "Quantidade de partes",
        splitDecrease: "Diminuir quantidade de partes",
        splitIncrease: "Aumentar quantidade de partes",
        splitPreview: "Aproximadamente {{amount}} por parte",
        splitCreate: "Criar divisão",
        splitting: "Dividindo...",
        splitReplaceConfirm:
          "Substituir a divisão atual? Isso só é permitido antes de qualquer pagamento.",
        splitItemHint:
          "Marque os itens da pessoa atual. O que sobrar forma a última parte automaticamente.",
        splitItemQuantity: "{{count}} un. · {{amount}} cada",
        splitItemDecrease: "Diminuir {{name}} nesta pessoa",
        splitItemIncrease: "Aumentar {{name}} nesta pessoa",
        splitPersonName: "Pessoa {{count}}",
        splitPersonSummary: "Pessoa {{count}} · {{items}} un.",
        splitClosePerson: "Fechar pessoa {{count}}",
        splitUnitsRemaining_one: "{{count}} un. por distribuir",
        splitUnitsRemaining_other: "{{count}} un. por distribuir",
        splitReset: "Recomeçar",
        splitCreateItems: "Criar por item",
        applied: "Valor que baixa a conta",
        changeToCustomer: "Troco ao cliente",
        changeDisabled: "Esta filial não permite troco: receba o valor exato.",
        cashAuditNote: "Recebido {{received}} · troco {{change}}",
        quickExact: "Exato",
        quickNext10: "Próx. {{amount}}",
        quickNext50: "Próx. {{amount}}",
        quickRemaining: "Restante",
        quickHalf: "50%",
        quickQuarter: "25%",
        methodTitle: "Forma de pagamento",
        noteLabel: "Observação",
        notePlaceholder: "Ex.: recebeu no Pix da maquininha 2",
        registering: "Registrando...",
        register: "Registrar {{amount}}",
        successTitle: "Pagamento registrado",
        successMethod: "Recebido em {{method}}",
        successRemaining: "Restante da conta",
        finishTable: "Encerrar atendimento",
        continuePayment: "Continuar recebimento",
        settledTitle: "Conta integralmente paga",
        releaseTitle: "Conta quitada",
        releaseBody:
          "Encerre o atendimento quando os clientes saírem. Depois, confira a limpeza da mesa.",
        finishConfirm:
          "Confirma o encerramento da conta e do atendimento desta mesa?",
        cancelRelease: "Agora não",
        confirmRelease: "Sim, encerrar",
        releasing: "Encerrando...",
        releasedTitle: "Atendimento encerrado",
        releasedBody:
          "Conta e atendimento encerrados. O status final foi confirmado pelo servidor.",
        backToFloor: "Voltar ao salão",
        amountMode: "Tipo de recebimento",
        totalPayment: "Pagamento total",
        partialPayment: "Pagamento parcial",
        remainingChanged:
          "A conta mudou depois que este valor foi preenchido. Agora falta receber {{amount}} — confira antes de registrar.",
        useNewRemaining: "Usar o novo valor",
        confirmationPending:
          "O pagamento foi registrado; a confirmação complementar será retomada automaticamente.",
        paymentErrors: {
          cashRegisterRequired:
            "Não há caixa aberto nesta filial. Abra o caixa (ou peça a quem tem permissão) e registre o recebimento em seguida — nada foi cobrado.",
          pixChargeActive:
            "Existe uma cobrança Pix aberta para este valor. Confirme ou cancele a cobrança no Caixa antes de receber por outra forma — nada foi cobrado.",
          deliveryCancelled:
            "A entrega desta conta foi cancelada, então ela não aceita mais pagamento. Confira o pedido com a gerência antes de receber.",
          commandPending:
            "Este recebimento ainda está sendo processado. Aguarde alguns segundos e toque em Registrar de novo com o mesmo valor — não será cobrado duas vezes.",
          commandUnknown:
            "Não deu para confirmar o desfecho deste recebimento. Confira os pagamentos da conta: se o valor já estiver lá, siga; se não estiver, registre novamente.",
          commandReconciled:
            "Este recebimento foi encerrado manualmente pela gerência e não será repetido. Confira a conta e registre de novo só se o valor ainda faltar.",
          commandFingerprintMismatch:
            "Esta tentativa mudou algum dado do recebimento. Confira valor, forma e observação e toque em Registrar de novo.",
          commandEffectConflict:
            "Este recebimento está vinculado a outra conta. Não tente de novo: chame a gerência para verificar antes.",
          commandAmbiguousLimit:
            "Existem recebimentos pendentes de conferência demais nesta conta. A gerência precisa conciliá-los no Caixa antes de novos pagamentos.",
          activeBranchRequired:
            "Seu acesso está sem filial ativa. Saia e entre de novo escolhendo a filial antes de receber.",
          kernelUnavailable:
            "O registro de pagamentos está indisponível neste momento. Nada foi cobrado — tente de novo em instantes.",
        },
        wallet: {
          title: "Sem caixa aberto: guardar na carteira?",
          body:
            "O valor fica registrado na carteira da filial e a gerência concilia no Caixa depois. Nada foi cobrado ainda.",
          reasonLabel: "Motivo (obrigatório)",
          reasonPlaceholder: "Ex.: caixa ainda não foi aberto no turno",
          cancel: "Agora não",
          confirm: "Guardar na carteira",
        },
        blocked: {
          noPermission:
            "Seu perfil não registra recebimento. Chame o caixa ou o gerente.",
          splitsSettled:
            "Todas as divisões já foram pagas e não há saldo fora delas. Refaça a divisão pelo PDV ou chame o gerente.",
          splitSurplus:
            "As divisões existentes já foram pagas: este valor entra como saldo da conta.",
          pixLive:
            "Há um Pix aberto nesta conta. Registrar à mão agora cobraria duas vezes — espere o cliente pagar, ou aguarde o código expirar.",
          /*
           * Mesma regra do Pix, pelo mesmo defeito: enquanto a maquininha está
           * cobrando, anotar "débito na maquininha" à mão põe DOIS pagamentos
           * na mesma conta — um digitado pelo garçom e outro gravado quando o
           * aparelho aprovar. Nenhum dos dois é fácil de achar depois.
           */
          terminalLive:
            "A maquininha está cobrando esta conta. Registrar à mão agora cobraria duas vezes — espere o cliente encostar o cartão, ou cancele a cobrança.",
        },
        /*
         * Pix online no garçom. A seção existe separada dos cinco métodos ao
         * lado porque ela é a única em que o SISTEMA cobra: os outros são
         * anotações de dinheiro que já aconteceu.
         */
        pixOnline: {
          title: "Cobrar por Pix",
          hint:
            "Gera um código para o cliente pagar do celular dele. O sistema confirma sozinho quando o dinheiro cai — você não precisa anotar nada depois.",
          create: "Gerar código de {{amount}}",
          creating: "Gerando…",
          qrAlt: "Código QR do Pix desta conta",
          copy: "Copiar código",
          copied: "Código copiado",
          copyError: "Não foi possível copiar. Mostre o QR ao cliente.",
          waiting: "Esperando o pagamento…",
          paidSettling: "Pagamento recebido, fechando a conta…",
          expired:
            "O código expirou sem pagamento. Gere outro, ou registre por outro meio.",
          cancelled: "A cobrança foi cancelada. Gere outra se ainda for cobrar.",
          failed:
            "A cobrança falhou no provedor. Gere outra, ou registre por outro meio.",
          dismiss: "Dispensar",
          unavailable:
            "Esta filial ainda não vinculou uma conta de recebimento. O dono resolve em Configurações → Recebimento; até lá, cobre por outro meio.",
          demoBlocked:
            "A demonstração não gera Pix de verdade. Saia dela para cobrar.",
        },
        /*
         * A MAQUININHA COMO PERIFERICO.
         *
         * Segunda seção própria da tela, pelo mesmo motivo do Pix online: os
         * cinco métodos ao lado são ANOTAÇÕES de dinheiro que já aconteceu, e
         * aqui é o sistema que manda a maquininha acordar. A diferença material
         * é que neste trilho o cartão está PRESENTE — existe NSU e existe
         * comprovante —, e é por isso que o texto fala do aparelho e do cartão,
         * e nunca de "confirmar" um pagamento.
         */
        terminal: {
          title: "Cobrar na maquininha",
          hint:
            "Manda o valor para a maquininha pareada com esta filial. Ela acorda pedindo o cartão e o resultado volta sozinho — você não anota nada depois.",
          kindLabel: "Como o cliente vai pagar",
          kind: {
            debit: "Débito",
            credit: "Crédito",
          },
          installmentsLabel: "Parcelas",
          installmentsOption: "{{count}}x",
          /* Só no crédito: débito não parcela, e oferecer a escolha ali seria
             prometer o que a maquininha recusa depois de o cliente já ter
             ouvido "em quantas vezes?". */
          installmentsHint: "Débito não parcela.",
          charge: "Cobrar {{amount}} na maquininha",
          sending: "Mandando para a maquininha…",
          /* A frase que o garçom fala em voz alta para o cliente. Ela vem
             antes de qualquer estado técnico de propósito. */
          tapCard: "Peça para o cliente encostar o cartão",
          device: "Aparelho: {{device}}",
          state: {
            OPEN: "Acordando a maquininha…",
            ON_TERMINAL: "A maquininha está pedindo o cartão.",
            PROCESSING: "Cartão lido. Autorizando com o banco…",
            FINISHED: "Aprovado. Fechando a conta…",
            CANCELED: "A cobrança foi cancelada. Nada foi debitado.",
            ERROR:
              "Não passou. O banco ou a maquininha recusaram — nada foi debitado. Tente de novo, ou receba por outro meio.",
          },
          cardLine: "{{brand}} •••• {{last4}}",
          authorizationCode: "NSU {{code}}",
          cancel: "Cancelar cobrança",
          canceling: "Cancelando…",
          cancelFailed:
            "Não foi possível falar com o servidor para cancelar. A cobrança continua na maquininha — confira o aparelho antes de tentar de novo.",
          /*
           * OS TRÊS DESFECHOS DO CANCELAMENTO, e nenhum deles é "deu erro".
           *
           * `alreadyPaid` é o que a tela não pode errar: o clique chegou depois
           * do cartão. Dizer "falhou" aqui faria o garçom cobrar de novo um
           * cliente que JÁ foi debitado.
           */
          cancelVerdict: {
            alreadyPaid:
              "Chegou tarde: o cliente já tinha pago. O cartão foi debitado e a conta está sendo fechada — não cobre de novo.",
            canceled:
              "Cobrança cancelada. A maquininha parou e nada foi debitado.",
            unknown:
              "Não deu para confirmar o cancelamento. Olhe a maquininha antes de cobrar de novo: se o cliente pagou, a conta fecha sozinha em instantes.",
          },
          /* O stop-ship do PRODUTO (409), diferente dos seis motivos de
             filial (503): ali o dono conserta, aqui nao ha o que consertar. */
          disabled:
            "Cobrar pela maquininha ainda não está liberado nesta versão do sistema. Não é problema desta filial nem do aparelho — cobre na maquininha à mão e registre como débito ou crédito.",
          retry: "Tentar de novo",
          dismiss: "Dispensar",
          demoBlocked:
            "A demonstração não fala com a maquininha. Saia dela para cobrar.",
          /*
           * OS SEIS MOTIVOS DE RECUSA, cada um com a sua saída.
           *
           * Um texto genérico aqui ("maquininha indisponível") manda o garçom
           * chamar o suporte por três coisas que o dono resolve num clique e
           * por uma que passa sozinha. São seis frases porque são seis saídas
           * diferentes, e duas delas nem são com ele.
           */
          unavailable: {
            NO_ACCOUNT_LINKED:
              "Esta filial ainda não vinculou uma conta de recebimento, então não há como falar com maquininha nenhuma. O dono resolve em Configurações → Recebimento; até lá, receba por outro meio.",
            ACCOUNT_REVOKED:
              "O vínculo da conta de recebimento desta filial foi revogado no Mercado Pago. Enquanto não for refeito, a maquininha não recebe cobrança do sistema — receba por outro meio e avise o gerente.",
            CREDENTIAL_UNREADABLE:
              "O sistema não conseguiu ler a credencial da conta desta filial agora. Isso costuma passar sozinho: tente de novo em instantes; se insistir, receba por outro meio.",
            NO_TERMINAL_PAIRED:
              "Nenhuma maquininha está pareada com esta filial. Só o dono pareia, em Configurações → Recebimento. Cobre na maquininha à mão e registre como débito ou crédito.",
            TERMINAL_NOT_ACCEPTING:
              "A maquininha desta filial está em modo autônomo: ela ignora cobranças enviadas pelo sistema. Digite o valor no próprio aparelho e registre à mão; o dono liga o modo integrado em Configurações → Recebimento.",
            DISABLED_FOR_BRANCH:
              "Cobrar pela maquininha está desligado para esta filial. Não é falha — receba por outro meio e fale com o gerente se precisar ligar.",
            PROVIDER_UNREACHABLE:
              "O provedor da maquininha não respondeu agora. Nada foi alterado: tente de novo em instantes; se insistir, receba por outro meio.",
          },
        },
        errors: {
          noBill: "Conta não encontrada.",
          billUnavailable:
            "Não foi possível ler a conta desta mesa. Isso é falha de leitura, não conta inexistente.",
          sessionWithoutBill: "Esta mesa está aberta sem conta.",
          sessionWithoutBillHint:
            "Nenhum item foi lançado ainda, ou a conta não chegou a ser criada. Volte à mesa e lance o pedido; se persistir, avise o gerente.",
          staleBill:
            "A última leitura da conta falhou. Os valores abaixo podem estar desatualizados.",
          noAmount: "Informe um valor para receber.",
          /* `pixOnline` e a maquininha já chamavam esta chave desde o primeiro
             dia e ela nunca existiu em catálogo nenhum: o i18next roda sem
             fallback textual, então o garçom lia literalmente
             "waiter.checkout.errors.invalidAmount" ao tocar em cobrar com o
             campo vazio. */
          invalidAmount:
            "Informe um valor válido antes de cobrar. Nada foi enviado.",
          overCash:
            "Valor acima do restante só é permitido em dinheiro para cálculo de troco.",
          overpaymentDisabled:
            "Esta filial não permite troco. Receba exatamente {{amount}}.",
          notRequested: "Feche a conta antes de registrar pagamento.",
          split: "Não foi possível dividir a conta.",
          splitLocked: "A conta não pode ser redividida depois de um pagamento.",
          splitPermission: "Sem permissão para dividir esta conta.",
          release: "Não foi possível liberar a mesa.",
          releaseOpenAmount:
            "Ainda existe valor em aberto. Conclua o recebimento antes de liberar.",
          releasePermission:
            "Seu perfil não tem permissão para encerrar a conta e a mesa.",
          generic: "Não foi possível registrar.",
        },
      },
      orders: {
        kicker: "Fila pessoal do turno",
        title: "Prioridades",
        subtitle:
          "O que precisa sair da bancada, chegar à mesa ou ser recebido primeiro.",
        criticalActions: "ações críticas",
        ready: "Prontos",
        production: "Produção",
        calls: "Chamados",
        actionNow: "Ação agora",
        all: "Todos",
        loading: "Carregando prioridades...",
        calmTitle: "Tudo encaminhado",
        calmBody: "Nenhum pedido exige ação neste momento.",
        otherTitle: "Outras ações do salão",
        otherSubtitle: "Chamados, contas, rascunhos e integridade",
        review: "Revisar",
        mine: "Sua mesa",
        floor: "Salão",
        ago: "há {{elapsed}}",
        status: {
          sent: "Enviado",
          preparing: "Em preparo",
          partiallyReady: "Parcialmente pronto",
          ready: "Pronto para levar",
          delivered: "Entregue",
        },
        queueCount_one: "{{count}} ação ordenada por urgência e tempo.",
        queueCount_other: "{{count}} ações ordenadas por urgência e tempo.",
        queueCountAria_one: "{{count}} ação na fila",
        queueCountAria_other: "{{count}} ações na fila",
        categoryAria: "Filtrar prioridades por categoria",
        loadError: "Não foi possível carregar as prioridades.",
        calmDetailedBody: "Você será avisado quando algo precisar da sua ação.",
        viewMyTables: "Ver minhas mesas",
        emptyCategory: "Nenhuma prioridade nesta categoria.",
        showAll: "Mostrar todas",
        queueAria: "Fila de prioridades",
        viewEvidence: "Ver evidências",
        categories: {
          all: "Todas",
          ready: "Prontos",
          calls: "Chamados",
          bills: "Contas",
          cleaning: "Limpeza",
          production: "Produção",
          incidents: "Ocorrências",
        },
      },
      modifierSheet: {
        subtitle: "Escolha as opções antes de adicionar ao pedido",
        adding: "Adicionando...",
        add: "Adicionar",
        addWithPrice: "Adicionar · +{{price}}",
        required: "Obrigatório",
        upTo: "Até {{max}}",
        groupEmpty:
          "{{name}} está sem opções ativas. Avise o gerente — este item não pode ser lançado assim.",
        notesLabel: "Observações do item (opcional)",
        notesPlaceholder: "Ex.: sem cebola, molho à parte",
      },
      status: {
        available: "Disponível",
        occupied: "Ocupada",
        production: "Em produção",
        calling: "Chamando",
        payment: "Aguardando pagamento",
        dirty: "Suja",
        blocked: "Bloqueada",
      },
      priorities: {
        urgent: "Urgente",
        next: "Próxima ação",
        callTitle: "Mesa {{code}} chamou",
        callDetail: "Pedido de atendimento aguardando resposta",
        paymentTitle: "Caixa · Mesa {{code}}",
        paymentDetail: "{{amount}} aguardando o caixa",
        readyTitle: "Levar para mesa {{code}}",
        readyDetail: "Pedido pronto na produção",
        draftTitle: "Rascunho na mesa {{code}}",
        draftDetail: "Pedido ainda não enviado para produção",
        overdueTitle: "Revisar mesa {{code}}",
        overdueDetail: "Atendimento aberto há {{elapsed}}",
      },
  },
};

export default ptBRWaiter;
export type WaiterResource = typeof ptBRWaiter;
