/**
 * Parte "integrations" do catalogo pt-BR. Vive fora do nucleo porque so aparece
 * atras de uma unica fronteira lazy — quem nunca abre essa tela nunca baixa
 * estas linhas. Quem carrega a rota carrega a parte junto (ensureLocalePart),
 * entao nenhum componente chega a renderizar com chave crua.
 */
const ptBRIntegrations = {
  integrations: {
    center: {
      hub: {
        connectionsTitle: "Conexões",
        openConnection: "Abrir conexão",
        backToHub: "Voltar ao Hub",
        tabNavAria: "Áreas da conexão",
        genericProvider: "Provedor genérico",
        unavailableTab: "Área não oferecida por este adapter",
        asOf: "Leitura consistente em {{value}}",
        asOfUnavailable: "Snapshot ainda não disponível",
        tabs: {
          overview: "Visão geral",
          orders: "Pedidos",
          store: "Loja",
          catalog: "Cardápio",
          reviews: "Avaliações",
          activity: "Atividade",
          health: "Saúde",
          settings: "Configurações",
        },
      },
      catalogUnavailable: {
        title: "Catálogo disponível, publicação não suportada",
        body:
          "Este adapter declara recursos de catálogo, mas ainda não possui uma operação segura de publicação nesta tela.",
      },
      orders: {
        title: "Pedidos desta conexão",
        subtitle:
          "Resumo agregado e página estável; o detalhe só é carregado ao selecionar.",
        total: "Total",
        active: "Ativos",
        awaiting: "Aguardando aceite",
        late: "Atrasados",
        status: "Status",
        items: "Itens",
        customerUnknown: "Cliente não informado",
        loading: "Carregando pedidos…",
        reload: "Tentar novamente",
        empty: "Nenhum pedido nesta conexão.",
        detailLoading: "Carregando detalhe do pedido…",
      },
      activity: {
        navAria: "Jornais de atividade da conexão",
        summary: "Resumo",
        receipts: "Eventos recebidos",
        commands: "Comandos enviados",
        webhooks: "Webhooks públicos",
        receiptsTitle: "Eventos recebidos do provedor",
        commandsTitle: "Comandos enviados ao provedor",
        filteredJournal:
          "Journal sanitizado, limitado a 25 itens por snapshot.",
        loading: "Carregando journal…",
        reload: "Tentar novamente",
        empty: "Nenhum registro nesta página.",
      },
      reviews: {
        title: "Avaliações da loja",
        subtitle: "Leia e responda as avaliações do iFood sem sair daqui.",
        filtersAria: "Filtros das avaliações",
        filter: {
          unanswered: "Não respondidas",
          answered: "Respondidas",
          all: "Todas",
        },
        minRatingLabel: "Nota mínima",
        minRatingAny: "Qualquer nota",
        minRatingOption: "{{rating}} estrelas ou mais",
        summaryUnavailable:
          "O iFood não devolveu o resumo agora — a lista abaixo continua válida.",
        summaryUnavailableMirrorDown:
          "O iFood não devolveu o resumo agora — e a lista abaixo também não está sendo atualizada.",
        mirrorDown:
          "As avaliações não estão sendo espelhadas ({{reason}}), então esta lista não prova que não há nada pendente. Confira no app do iFood até o módulo de avaliações ser liberado no Portal.",
        averageUnknown: "Sem média",
        countLabel: "{{total}} avaliações",
        countUnknown: "Total não informado",
        distributionUnavailable:
          "O parceiro não devolveu a distribuição por nota.",
        ratingAria: "Nota {{rating}} de 5",
        ratingMissing: "Sem nota",
        anonymous: "Cliente sem nome",
        noOrder: "Sem pedido vinculado",
        noComment: "O cliente avaliou sem escrever comentário.",
        answerLabel: "Sua resposta",
        answerTextMissing:
          "Resposta enviada (o texto não voltou do parceiro).",
        answerCta: "Responder",
        answerFieldLabel: "Resposta em nome da loja",
        answerPlaceholder:
          "Ex.: Obrigado pelo retorno! Já ajustamos o tempo de preparo.",
        counter: "{{used}}/{{max}} caracteres (mínimo {{min}})",
        send: "Enviar resposta",
        sending: "Enviando…",
        queued:
          "Resposta gravada e na fila de envio ao iFood. A publicação lá é assíncrona.",
        answerError: "Não foi possível gravar a resposta agora.",
        answerLength:
          "O iFood aceita respostas de {{min}} a {{max}} caracteres. Ajuste o texto e envie de novo.",
        delivery: {
          PENDING: "Na fila de envio ao iFood",
          IN_FLIGHT: "Enviando ao iFood…",
          SENT: "Publicada no iFood",
          REJECTED: "O iFood recusou esta resposta — envie de novo",
          FAILED: "Falha ao enviar ao iFood — envie de novo",
          ABANDONED: "Envio desistiu depois de várias tentativas — envie de novo",
          PARTNER: "Respondida no aplicativo do iFood",
        },
        alreadyAnswered:
          "Esta avaliação já tem resposta enviada — recarregue para ver.",
        answerLocked: "Responder avaliação exige permissão de configuração.",
        loading: "Carregando avaliações…",
        loadError: "Não foi possível carregar as avaliações.",
        empty: "Nenhuma avaliação neste filtro.",
        emptyUnanswered:
          "Nenhuma avaliação esperando resposta. Nada pendente com o cliente.",
        previous: "Anteriores",
        next: "Próximas",
        pageOf: "Página {{page}} de {{pages}} · {{total}} avaliações",
      },
      readiness: {
        title: "Prontidão para produção",
        subtitle: "O que ainda falta para atender cliente de verdade no iFood.",
        score: "{{ready}} de {{total}} prontos",
        loading: "Verificando cada item…",
        loadError: "Não foi possível montar o checklist agora.",
        empty: "Nenhum item de prontidão para esta conta.",
        next: {
          label: "Próximo passo",
          allReady: "Tudo pronto para atender cliente de verdade.",
          running: "Executando…",
          merchantHint:
            "Isto se resolve no Portal do Parceiro — daqui não dá para confirmar.",
          actions: {
            sync: "Sincronizar agora",
            test: "Testar conexão",
            goTo: "Ir para o painel",
          },
        },
        list: {
          toggle: "Ver os {{count}} itens do checklist",
        },
        status: {
          READY: "Pronto",
          BLOCKED: "Bloqueado",
          ACTION_REQUIRED: "Ação necessária",
          UNKNOWN: "Não verificável",
        },
        owner: {
          SYSTEM: "Sistema",
          MERCHANT: "Você",
        },
        items: {
          connection_active: {
            title: "Conexão ativa e sincronizando",
            detail:
              "A conexão precisa estar ativa e com sincronização nos últimos 5 minutos. Parada: teste a conexão e rode uma sincronização nesta tela.",
          },
          polling_recent: {
            title: "Recebimento de eventos recente",
            detail:
              "A última leitura de eventos precisa ter menos de 5 minutos. Parada: confira o agendador de integrações e as credenciais desta conexão.",
          },
          catalog_published: {
            title: "Cardápio publicado no iFood",
            detail:
              "Publique o cardápio no painel de publicação desta tela. Sem publicação o cliente não vê preço nem disponibilidade.",
          },
          products_unmapped: {
            title: "Produtos sem mapeamento",
            detail:
              "Todo produto vendido no canal precisa de mapeamento. Resolva as pendências na lista de divergências desta tela.",
          },
          commission_configured: {
            title: "Comissão configurada",
            detail:
              "Informe a comissão do seu contrato no painel de taxas do canal. Sem ela o relatório financeiro estima errado.",
          },
          finance_reconciliation: {
            title: "Conciliação financeira pelo parceiro",
            detail:
              "Depende da homologação Financial do iFood (CNPJ mais formulário). Até lá a conciliação usa o valor estimado pelo contrato.",
          },
          cancellation_reasons: {
            title: "Motivos de cancelamento acessíveis",
            detail:
              "A lista dinâmica de motivos precisa responder. Sem ela não há como recusar pedido no parceiro.",
          },
          disputes_pending: {
            title: "Sem disputas em aberto",
            detail:
              "Responda as disputas da Plataforma de Negociação antes do prazo. Passado o prazo quem decide é o iFood.",
          },
          homologation_order: {
            title: "Homologação do módulo Order",
            detail:
              "No Portal do Parceiro, rode a homologação self-service: confirmar, cancelar, despachar e concluir. Exige conta CNPJ e permite uma tentativa a cada 4 horas.",
          },
          homologation_logistics: {
            title: "Homologação do módulo Logistics",
            detail:
              "Agende no Portal a sessão de 45 a 60 minutos com acesso remoto. A verificação do código de entrega é obrigatória; reprovar custa 15 dias de espera.",
          },
          homologation_financial: {
            title: "Homologação do módulo Financial",
            detail:
              "Envie o formulário de homologação Financial com o CNPJ da loja no Portal do Parceiro.",
          },
          client_secret_rotation: {
            title: "Rotação do clientSecret",
            detail:
              "Gire o clientSecret no Portal do Desenvolvedor e atualize a credencial desta conexão logo em seguida.",
          },
          webhook_public_url: {
            title: "URL pública de webhook",
            detail:
              "O iFood exige HTTPS público e IPs liberados. Cadastre a URL no Portal do Desenvolvedor; daqui não dá para confirmar o cadastro.",
          },
          widget_configured: {
            title: "Widget configurado",
            detail:
              "Configure o Widget no Portal do Desenvolvedor para embutir chat, notificações e rastreio nesta tela.",
          },
        },
      },
      widget: {
        title: "Widget do iFood",
        subtitle: "Chat com o cliente, notificações e rastreio embutidos.",
        frameTitle: "Widget do iFood",
        openExternal: "Abrir em nova aba",
        notConfigured: "Nenhum widget configurado para esta conexão.",
        invalidUrl:
          "A URL do widget não é HTTPS — o navegador bloquearia o conteúdo, então nada foi carregado.",
        portalStep:
          "O Widget é configurado no Portal do Desenvolvedor do iFood. Depois de configurar lá, a URL aparece aqui e o painel embute sozinho.",
        urlLabel: "URL do widget",
        urlPlaceholder: "https://…",
        urlHint:
          "Cole a URL gerada no Portal do Desenvolvedor. Só HTTPS embute. Deixe em branco para desligar o widget desta conexão.",
        save: "Salvar URL",
        saving: "Salvando…",
        saved: "URL do widget salva.",
        saveError: "Não foi possível salvar a URL do widget.",
        urlInvalid:
          "A URL precisa começar com https:// — o navegador bloquearia qualquer outra coisa dentro do painel.",
      },
      webhookUrl: {
        title: "URL de webhook do iFood",
        subtitle:
          "Cadastre este endereço no Portal do Desenvolvedor para receber os eventos em tempo real.",
        copy: "Copiar",
        copied: "Copiada",
        hint: "A URL não é segredo: a autenticidade de cada evento é conferida por assinatura com o clientSecret desta conexão.",
      },
      authority: {
        title: "Quem manda em que",
        subtitle: "O que o pedido deste canal pode fazer aqui dentro.",
        loading: "Lendo a configuração…",
        loadError: "Não foi possível ler quem manda nesta conexão.",
        retry: "Tentar de novo",
        default: {
          badge: "Padrão: modo espelho",
          body: "Ninguém decidiu nada aqui ainda. Enquanto for assim, o pedido do canal só APARECE: não abre comanda, não baixa estoque, não entra no caixa e não vira nota. Nada acontece até você ligar abaixo.",
        },
        decidedBy: "Decidido por {{who}} em {{when}}",
        decidedByUnknown: "alguém que não está mais no sistema",
        mode: {
          label: "Quem é o dono da venda deste canal",
          mirror: {
            title: "Só espelhar",
            body: "O pedido aparece para você acompanhar e nada mais acontece. É o padrão, e é o certo quando outro sistema já fatura esse pedido.",
          },
          assisted: {
            title: "Operar o canal daqui",
            body: "Você aceita, despacha e cancela pelo Restaurant OS, mas estoque, conta e nota continuam com o outro sistema.",
          },
          owner: {
            title: "A venda é nossa",
            body: "O pedido do canal vira venda de verdade aqui. Só neste modo os itens abaixo produzem efeito.",
          },
        },
        capabilities: {
          title: "O que acontece quando o pedido chega",
          order: {
            title: "Abrir o pedido aqui",
            body: "O pedido do canal vira um pedido do restaurante. Sem isso, nenhum dos itens abaixo tem a que se aplicar.",
          },
          kitchen: {
            title: "Abrir comanda quando o pedido chega",
            body: "A cozinha e o bar recebem o pedido nas telas de produção.",
          },
          stock: {
            title: "Baixar estoque",
            body: "Cada venda desconta os ingredientes. Ligue só se o outro sistema NÃO estiver descontando também — baixa dupla não volta atrás.",
          },
          billing: {
            title: "Lançar a conta no caixa",
            body: "A venda entra no fechamento do caixa e no faturamento daqui.",
          },
          fiscal: {
            title: "Emitir a nota fiscal",
            body: "O documento fiscal sai por aqui. Nota duplicada dá trabalho com o contador e com o fisco.",
          },
        },
        incoherent:
          "{{fields}} só faz sentido depois que existe um pedido. Ligue “{{gate}}” ou desligue esses itens para poder salvar.",
        inertInMode:
          "Esses itens ficam guardados, mas não produzem efeito neste modo — só em “{{mode}}”.",
        effects: {
          title: "O que acontece hoje",
          order: "Abrir o pedido aqui",
          kitchen: "Abrir comanda na cozinha",
          stock: "Baixar estoque",
          billing: "Lançar a conta no caixa",
          fiscal: "Emitir a nota fiscal",
          command: "Aceitar, despachar e cancelar no canal",
          on: "Sim",
          off: "Não",
          pending:
            "Este resumo é do que está gravado. Ele muda depois que você salvar.",
        },
        reason: {
          label: "Por que essa decisão",
          placeholder:
            "Ex.: o PDV antigo saiu; o pedido do iFood passa a ser faturado aqui.",
          tooShort:
            "Escreva o motivo (pelo menos 8 caracteres) — ele fica na trilha de auditoria.",
        },
        stale:
          "Alguém mudou esta configuração enquanto você editava. Recarregue para não desfazer a decisão da outra pessoa.",
        reload: "Recarregar",
        save: "Salvar quem manda",
        saving: "Salvando…",
        saved: "Matriz de autoridade salva.",
      },
      merchant: {
        title: "Loja no iFood",
        subtitle:
          "Estado da loja, pausa e horário — sem abrir o Portal do Parceiro.",
        brand: "iFood",
        statusAria: "Estado da loja no iFood por operação",
        statusEmpty: "O iFood não devolveu nenhuma operação para esta loja.",
        loading: "Consultando o iFood…",
        unavailable: "Não foi possível falar com o iFood agora.",
        unavailableWithReason: "Não foi possível falar com o iFood: {{reason}}",
        state: {
          ok: "Aberta",
          warning: "Atenção",
          closed: "Fechada",
          error: "Erro",
          unavailable: "Indisponível",
        },
        operation: {
          delivery: "Entrega",
          takeout: "Retirada",
          indoor: "Salão",
        },
        validation: {
          isConnected: "Sistema conectado ao iFood",
          openingHours: "Dentro do horário de funcionamento",
          catalogEnabled: "Cardápio publicado e ativo",
          deliveryArea: "Área de entrega configurada",
          unavailabilities: "Sem pausa ativa",
          radiusRestriction: "Sem restrição de raio",
          payoutBlocked: "Repasse liberado",
          termsServiceViolation: "Sem violação dos termos de uso",
        },
        days: {
          monday: "Segunda",
          tuesday: "Terça",
          wednesday: "Quarta",
          thursday: "Quinta",
          friday: "Sexta",
          saturday: "Sábado",
          sunday: "Domingo",
        },
        pause: {
          notReopenable: "Pausa aplicada pelo iFood — só o Portal do Parceiro reabre.",
          activeNow: "Loja pausada agora, até {{end}}.",
          alreadyGone:
            "Essa pausa já não existia no iFood — a loja não estava pausada.",
          // A resposta se perdeu DEPOIS de o comando sair. Repetir aqui manda
          // uma janela deslocada, que o iFood registra como uma SEGUNDA pausa —
          // por isso o texto manda conferir, e nunca "tente de novo".
          unconfirmed:
            "Não deu para confirmar a pausa no iFood. Confira a lista de pausas antes de pausar de novo — repetir agora pode criar uma segunda pausa.",
          reasonPlaceholder: "Ex.: fila cheia na cozinha",
          title: "Pausar a loja",
          cta: "Pausar",
          presetLabel: "Por quanto tempo",
          preset30: "30 minutos",
          preset60: "1 hora",
          preset120: "2 horas",
          preset240: "4 horas",
          reasonLabel: "Motivo (o cliente não vê)",
          confirm: "Pausar agora",
          pausing: "Pausando…",
          paused: "Loja pausada no iFood.",
          overlap:
            "Já existe uma pausa nesse intervalo. Reabra a atual antes de criar outra.",
          none: "Nenhuma pausa ativa.",
          listFailed:
            "Não deu para ler as pausas agora — a loja PODE estar pausada. Tente de novo antes de concluir que está vendendo.",
          noReason: "Pausa sem motivo informado",
          window: "De {{start}} até {{end}}",
          reopen: "Reabrir agora",
          reopening: "Reabrindo…",
          reopened: "Loja reaberta no iFood.",
          listUnavailable: "Não foi possível listar as pausas agora.",
        },
        hours: {
          removeShift: "Remover turno",
          invalidError:
            "Turno inválido em {{day}}: confira o início (HH:MM) e a duração (1 a 1440 minutos).",
          overlapError:
            "Os turnos de {{day}} se sobrepõem; ajuste o início ou a duração.",
          staleWarning:
            "O horário mudou no iFood depois que esta tela leu. Recarregue antes de salvar: salvar agora fecharia os dias que você não está vendo.",
          staleError:
            "Nada foi salvo: o horário mudou no iFood no meio da edição. Recarregue e refaça o ajuste.",
          reload: "Recarregar horários",
          title: "Horário de funcionamento",
          closedWarning:
            "Dia sem turno fica FECHADO no iFood. O salvamento envia a semana inteira.",
          closedDay: "Fechado",
          addShift: "Adicionar turno",
          start: "Início",
          duration: "Duração (min)",
          save: "Salvar horários",
          saving: "Salvando…",
          saved: "Horários atualizados no iFood.",
        },
        autoAccept: {
          title: "Aceite automático",
          body:
            "O iFood cancela sozinho, com penalidade para a loja, o pedido não confirmado em 8 minutos. Com o aceite automático o pedido entra na produção assim que chega — só ligue se o cardápio e o estoque estiverem em dia.",
          on: "Ligado",
          off: "Desligado",
          enabled: "Aceite automático ligado.",
          disabled: "Aceite automático desligado.",
        },
      },
      title: "Integrações e qualidade de dados",
      headActionsAria: "Ações de integração",
      connectionsNavAria: "Conexões configuradas",
      shadowMode: "Modo sombra · somente leitura",
      /**
       * O aviso que a tela deve ao dono. INT-01 NÃO foi certificado: esta área
       * foi destravada por decisão dele, por escrito, em 16/08/2026. Cada linha
       * afirma um fato verificável — a loja não está homologada, sem credencial
       * do parceiro nada sai, e a homologação tem custo em tentativa perdida.
       */
      uncertified: {
        title: "Liberado sem homologação — leia antes de usar",
        decision:
          "Esta área foi destravada em 16/08/2026 por decisão do dono, SEM certificação INT-01. Nenhum aceite foi provado item a item, diferente do módulo de entregas e da IA em leitura.",
        notHomologated:
          "A loja NÃO está homologada no iFood. Order, Logistics e Financial continuam pendentes no Portal do Desenvolvedor — o checklist abaixo lista cada uma.",
        noCredential:
          "Sem credencial do parceiro (clientId, clientSecret e merchantId) na conexão, nada sai desta tela: nenhum comando chega ao iFood.",
        cost:
          "Mandar comando de produção para uma loja não homologada pode queimar o cadastro. A homologação Order permite 1 tentativa a cada 4 horas; reprovar Logistics custa 15 dias de espera.",
        docLink: "Registro da decisão: docs/releases/int01-owner-release-2026-08-16.md",
      },
      refresh: "Atualizar",
      newConnection: "Nova conexão",
      backgroundRefresh:
        "Atualizando em segundo plano; a última leitura permanece visível.",
      requiresPermission: "Integrações exigem settings.manage.",
      loading: "Carregando integrações e qualidade de dados…",
      loadError: "Não foi possível carregar o gateway de integrações.",
      retry: "Tentar novamente",
      cancel: "Cancelar",
      auditReason: "Justificativa auditável",
      kpis: {
        aria: "Resumo de saúde dos dados",
        connections: "Conexões",
        mirroredRecords: "Registros espelhados",
        noPending: "Sem pendências",
        openIssues: "Pendências abertas",
      },
      notices: {
        created: "{{name}} criada em modo sombra.",
        testDone: "Teste concluído pelo backend: {{code}}.",
        syncQueued:
          "Sincronização enfileirada com segurança. Acompanhe a execução na timeline.",
        syncResult:
          "Sincronização {{status}}: {{persisted}} registro(s) confirmado(s), {{discarded}} descartado(s), {{deduplicated}} deduplicado(s).",
        reconcilePassed:
          "Reconciliação aprovada: {{coverage}}% ({{reconciled}}/{{total}}), acima da meta de 95%.",
        reconcileBlocked:
          "Reconciliação bloqueada: {{coverage}}% de cobertura; {{missing}} ausência(s) e {{drifted}} divergência(s).",
        replayQueued:
          "Replay completo {{id}} enfileirado no adapter v{{version}}; cursor reiniciado com auditoria.",
        disconnected: "Conexão desconectada.",
        resumePrepared:
          "Retomada preparada. Teste a conexão antes de sincronizar.",
        paused: "Conexão pausada.",
        mappingSaved:
          "Mapeamento salvo e reconciliado: {{coverage}}% de cobertura.",
      },
      errors: {
        operationFailed: "A operação não pôde ser concluída.",
      },
      empty: {
        title: "Nenhuma conexão configurada",
        body: "Comece pela fixture para validar o fluxo sem atribuir capacidade produtiva.",
        cta: "Configurar primeira conexão",
      },
      detail: {
        shadowReadOnly: "sombra, somente leitura",
        readOnly: "somente leitura",
        defaultReadiness: "Capacidade declarada pelo adapter.",
      },
      actions: {
        testing: "Testando…",
        testBeforeActivate: "Testar antes de ativar",
        validationRequired: "Validação obrigatória",
        validationRequiredBody:
          "Sincronização e replay serão liberados após um teste bem-sucedido.",
        testConnection: "Testar conexão",
        syncing: "Sincronizando…",
        sync: "Sincronizar {{stream}}",
        fullReplay: "Replay completo",
        pausedLock: "Conexão pausada",
        disconnectedLock: "Conexão desconectada",
        lockBody:
          "Teste e sincronização estão bloqueados. A retomada exige uma nova configuração.",
        prepareResume: "Preparar retomada",
        reconcile: "Reconciliar",
        pause: "Pausar",
        disconnectConfirm:
          "Desconectar esta integração? A retomada exige nova configuração.",
        disconnect: "Desconectar",
      },
      replay: {
        title: "Reiniciar o cursor e reler a fonte",
        body: "O replay é idempotente, preserva o histórico e exige step-up MFA. Informe por que esta releitura é necessária.",
        preparing: "Preparando replay…",
        confirm: "Confirmar replay",
      },
      commission: {
        title: "Taxas do canal",
        body:
          "Estimativa usada no relatório de canais — o iFood não informa a comissão real pela API. Vale para os próximos pedidos: os já registrados mantêm a comissão da época.",
        label: "Comissão — entrega própria (%)",
        unset:
          "Sem comissão configurada: os pedidos do iFood entram sem estimativa de taxa e o relatório de canais avisa.",
        save: "Salvar comissão",
        saving: "Salvando…",
        saved:
          "Comissão do canal salva: {{percent}}%. Vale para os próximos pedidos.",
        ifoodDeliveryLabel: "Comissão — entrega pelo iFood (%)",
        paymentFeeLabel: "Taxa de pagamento online (%)",
        paymentFeeHint:
          "Cobrada só quando o pedido foi pago pelo app (3,2% nos planos oficiais). Pedido pago na entrega não paga esta taxa.",
        presetLabel: "Plano do contrato com o iFood",
        presets: {
          basic: "Plano Básico — 12% (entrega própria)",
          delivery: "Plano Entrega — 23% (entrega pelo iFood)",
          flex: "Plano Entrega Flex — 12% própria / 23% iFood",
          custom: "Personalizado (valores do contrato)",
        },
        portalWarning:
          "Os presets são os planos oficiais publicados — as taxas variam por contrato, região e categoria. O valor que vale é o do seu contrato no Portal do Parceiro.",
        saveFees: "Salvar taxas",
        feesSaved: "Taxas do canal salvas. Valem para os próximos pedidos.",
      },
      wizard: {
        step: "Etapa {{step}} de 3",
        // O título não pode prometer "modo sombra": o modo é do adapter, e o
        // iFood opera em READ_ONLY. Prometer sombra a quem conecta um provider
        // read-only é dizer que nada é lido de verdade, o que é falso.
        title: "Nova conexão de integração",
        closeAria: "Fechar configuração",
        defaultDescription: "Adapter registrado pelo backend.",
        noAdapters: "Nenhum adapter registrado pelo backend.",
        connectionName: "Nome da conexão",
        externalRef: "Referência externa opcional",
        externalRefPlaceholder: "Conta/estabelecimento no provedor",
        sourceRefLabel: "sourceRef gerenciado pelo servidor",
        sourceRefHint:
          "Não há upload no navegador. Sem CSV_SOURCE_LOADER no backend, o teste falhará fechado.",
        sandboxSecret: "Credencial do sandbox",
        secretHint:
          "Enviada uma vez por TLS para gerar um handle scoped:v*. O texto é limpo da memória do wizard após a tentativa e nunca entra no config.",
        clientId: "Client ID do sandbox",
        documentIds: "IDs da NFC-e opcionais",
        documentIdsPlaceholder: "Um ID gerado pela Nuvem Fiscal por linha",
        ifoodMerchantId: "ID do merchant no iFood",
        ifoodMerchantIdHint:
          "O identificador da loja na Merchant API. Sem ele o polling de pedidos não sabe de qual loja ler.",
        ifoodClientId: "Client ID do aplicativo",
        ifoodSecret: "Client Secret do aplicativo",
        ifoodCommission: "Comissão do canal (%)",
        ifoodCommissionHint:
          "Estimativa usada nos relatórios (0 a 50%, aceita vírgula). O iFood não informa a comissão real pela API. Opcional — dá para configurar depois, na conexão.",
        ifoodCommissionInvalid:
          "Informe um percentual entre 0 e 50 — por exemplo 12,5.",
        review: {
          provider: "Provider",
          mode: "Modo",
          environment: "Ambiente",
          credential: "Credencial",
          sealed: "será lacrada no servidor",
          notRequired: "não requerida",
          missing: "obrigatória — ainda não informada",
          commissionUnset: "não configurada — o relatório de canais vai avisar",
          aside:
            "O servidor registra a credencial com step-up MFA, devolve um handle scoped ao tenant, filial e provider, e só esse handle segue para a conexão.",
        },
        back: "Voltar",
        continue: "Continuar",
        creating: "Criando…",
        create: "Criar conexão",
      },
      providers: {
        fixture: {
          title: "Fixture BR-POS",
          badge: "Validação",
          description:
            "Dataset determinístico para provar o pipeline sem conectar um PDV real.",
          readiness:
            "Disponível para ambiente de teste; nunca representa produção.",
        },
        csv: {
          title: "CSV BR-POS",
          badge: "Contrato pronto",
          description:
            "Importação sombra a partir de uma referência de arquivo gerenciada pelo servidor.",
          readiness:
            "O carregador seguro de CSV precisa estar configurado no backend.",
        },
        nuvemFiscal: {
          title: "Nuvem Fiscal",
          badge: "Sandbox-ready",
          description:
            "Espelho somente leitura de documentos NFC-e no sandbox da Nuvem Fiscal.",
          readiness:
            "Exige credencial lacrada e escopada no servidor; não substitui emissão ou obrigação fiscal.",
        },
        ifood: {
          title: "iFood",
          badge: "Somente leitura",
          description:
            "Espelho dos pedidos do marketplace pela Merchant API. Não aceita, não despacha e não cancela pedido no iFood.",
          readiness:
            "Exige credencial de aplicação do iFood Developer e o merchant já homologado; sem elas a conexão não sai de rascunho.",
        },
      },
      health: {
        title: "Saúde dos dados",
        canonical: "leitura canônica",
        noSample: "sem amostra",
        records: "registros",
        issues: "pendências",
        lastSync: "último sync",
        yes: "Sim",
        no: "Não",
        staleReading: "leitura antiga",
        reconciliation: "reconciliação",
        reconciliationStatus: {
          passed: "Aprovada",
          blocked: "Bloqueada",
          stale: "Desatualizada",
          notEvaluated: "Não avaliada",
        },
        overallCoverage: "Cobertura geral {{coverage}}%",
        fiscalCoverage: " · fiscal {{coverage}}%",
        noFiscalSample: " · sem amostra fiscal",
        baselineComplete: " · baseline completo",
        baselineIncomplete: " · baseline incompleto",
        noSuccessfulSync: "Nenhuma sincronização bem-sucedida foi registrada.",
      },
      timeline: {
        title: "Timeline de sincronização",
        subtitle: "Últimas 50 execuções persistidas",
        loading: "Carregando execuções…",
        reload: "Recarregar timeline",
        empty: "Nenhuma execução registrada.",
        counters:
          "{{persisted}} confirmados · {{discarded}} descartados · {{deduplicated}} deduplicados · {{tombstoned}} tombstones · {{rejected}} rejeitados",
      },
      issues: {
        productEvidence: "{{quantity}}x · pedido {{order}}",
        noReferenceWarning: "O parceiro nao enviou codigo para este item: o vinculo vale so para este nome.",
        title: "Reconciliação",
        subtitle: "Pendências reais de mapeamento",
        exactMatches_one: "{{count}} correspondência exata",
        exactMatches_other: "{{count}} correspondências exatas",
        batchHint:
          "SKU e código de pedido únicos; o lote é recalculado no servidor antes do commit.",
        confirmPublicId: "Confirme o ID público",
        batchError:
          "O lote mudou ou um destino foi ocupado. Atualize e revise.",
        applying: "Aplicando…",
        applyMatches_one: "Aplicar {{count}} correspondência",
        applyMatches_other: "Aplicar {{count}} correspondências",
        loading: "Carregando pendências…",
        reload: "Recarregar pendências",
        allClearTitle: "Sem pendências abertas",
        allClearBody: "Execute reconciliar após cada sync relevante.",
        entityFallback: "entidade",
        noExternalId: "sem ID",
        seenAt: "visto {{date}}",
        map: "Mapear",
        searchTarget: "Buscar destino nesta filial",
        searchPlaceholder: "Nome, código ou ID",
        localTarget: "Destino local",
        loadingOption: "Carregando…",
        selectTarget: "Selecione um destino",
        confirmExternalId: "Confirme o ID externo",
        targetsError: "Não foi possível listar destinos.",
        mapError: "Não foi possível salvar o mapeamento.",
        mappingProgress: "Mapeando e reconciliando…",
        confirmMapping: "Confirmar mapeamento",
      },
      publication: {
        confirmSourceLabel: "ID desta conexão (copie daqui):",
        confirmCopy: "Copiar",
        confirmCopied: "Copiado",
        confirmMismatch:
          "O valor digitado não confere com o ID acima — use o botão Copiar em vez de digitar.",
        title: "Publicar cardápio no parceiro",
        subtitle: "Revisão obrigatória: é a única operação daqui que escreve na loja",
        brandLabel: "iFood",
        intro:
          "Nada é enviado antes de você conferir o plano item por item. Ler o catálogo do parceiro é uma chamada ao vivo e só acontece quando você pede.",
        lockedTitle: "Publicação indisponível nesta conexão",
        lockedBody:
          "Conexão pausada ou desconectada não escreve na loja. Retome a conexão antes de publicar.",
        review: "Conferir cardápio antes de publicar",
        reviewAgain: "Ler o catálogo de novo",
        reviewing: "Lendo o catálogo do parceiro…",
        reloadPlan: "Tentar ler de novo",
        planError: "Não foi possível ler o catálogo do parceiro.",
        emptyPlan:
          "Nenhum produto ativo para publicar. Ative os produtos no cardápio primeiro.",
        readAt: "Plano lido às {{time}}",
        expiredTitle: "Este plano venceu",
        expiredBody:
          "A leitura tem mais de {{minutes}} minutos e o catálogo do parceiro pode ter mudado nesse intervalo. Leia de novo antes de publicar: os números da tela deixam de valer.",
        staleTitle: "O catálogo mudou durante a revisão",
        staleBody:
          "O catálogo do parceiro mudou depois da sua leitura, então o plano que você confirmou não descreve mais a loja. Leia de novo e revise os números.",
        nothingTitle: "O cardápio do parceiro já está igual ao seu",
        nothingBody_one:
          "{{count}} item publicado confere com o cardápio daqui. Não há nada para enviar.",
        nothingBody_other:
          "{{count}} itens publicados conferem com o cardápio daqui. Não há nada para enviar.",
        preview: {
          aria: "Resumo do que seria publicado",
          categoriesToCreate_one: "categoria a criar",
          categoriesToCreate_other: "categorias a criar",
          itemsToCreate_one: "item a criar",
          itemsToCreate_other: "itens a criar",
          itemsToUpdate_one: "item a atualizar",
          itemsToUpdate_other: "itens a atualizar",
          itemsUnchanged: "sem mudança",
          itemsPublishedPaused_one: "sobe pausado",
          itemsPublishedPaused_other: "sobem pausados",
          priceIncreases_one: "preço que sobe",
          priceIncreases_other: "preços que sobem",
          priceDecreases_one: "preço que cai",
          priceDecreases_other: "preços que caem",
          largestSwing: "maior variação",
        },
        blockers: {
          title: "Publicação bloqueada",
          body: "Corrija os itens abaixo no cardápio e leia o plano de novo.",
          invalidPrice: "Preço inválido para publicar: {{name}}.",
          missingCategory:
            "Produto sem categoria não pode ser publicado: {{name}}.",
          requiredGroupEmpty:
            "{{name}}: o grupo obrigatório “{{groupName}}” está sem nenhuma opção ativa — o cliente não conseguiria completar o pedido no parceiro. Reative uma opção do grupo no cardápio (ou torne o grupo opcional) e leia o plano de novo.",
        },
        housePrice: {
          title_one: "{{count}} item sem preço de canal",
          title_other: "{{count}} itens sem preço de canal",
          body:
            "Eles subiriam com o preço do salão. O marketplace retém comissão sobre cada venda, então o preço do balcão vende lá com a margem reduzida pela taxa.",
          acknowledge:
            "Entendi que vou publicar preço de salão num canal que cobra comissão.",
          fixInMenu: "Definir preço de canal no cardápio",
        },
        priceRisk: {
          title: "Maior variação de preço: {{amount}}",
          body:
            "Preço que cai é perda que não volta: a loja vende mais barato até alguém perceber. Confira a coluna de variação antes de confirmar.",
          acknowledge: "Conferi as variações de preço da lista.",
        },
        paused: {
          title_one: "{{count}} item subiria pausado",
          title_other: "{{count}} itens subiriam pausados",
          body:
            "Item indisponível aqui sobe como indisponível lá: fica visível no parceiro sem aceitar pedido, em vez de desaparecer do cardápio.",
        },
        partnerPaused: {
          title_one: "{{count}} seção de destino está pausada no parceiro",
          title_other:
            "{{count}} seções de destino estão pausadas no parceiro",
          body:
            "O parceiro esconde os itens de uma seção pausada: eles subiriam invisíveis para o cliente até alguém reativar a seção no portal.",
        },
        overCap: {
          title_one: "{{count}} item ficará de fora desta publicação",
          title_other: "{{count}} itens ficarão de fora desta publicação",
          body:
            "O envio tem um teto por publicação: só os primeiros {{limit}} itens sobem agora. O restante voltará como “Não enviado” — publique, leia o plano de novo e publique o que faltou.",
        },
        items: {
          title: "Item por item",
          aria: "Itens do plano de publicação",
          showUnchanged_one: "Mostrar {{count}} item sem mudança",
          showUnchanged_other: "Mostrar {{count}} itens sem mudança",
          hideUnchanged_one: "Esconder {{count}} item sem mudança",
          hideUnchanged_other: "Esconder {{count}} itens sem mudança",
          colProduct: "Produto",
          colAction: "Ação",
          colPublished: "Publicado hoje",
          colNew: "Vai ficar",
          colDelta: "Variação",
          colStatus: "Situação",
          action: {
            create: "Criar",
            update: "Atualizar",
            unchanged: "Sem mudança",
          },
          source: {
            channel: "Preço de canal",
            house: "Preço do salão",
          },
          statusAvailable: "Disponível",
          statusPaused: "Sobe pausado",
          newCategoryBadge: "categoria nova",
          absent: "não existe lá",
          groupsBadge_one: "{{count}} grupo",
          groupsBadge_other: "{{count}} grupos",
          optionsBadge_one: "{{count}} opção",
          optionsBadge_other: "{{count}} opções",
          photoBadge: "foto sobe junto",
        },
        orphans: {
          title: "Existem só no parceiro",
          body_one: "{{count}} item está publicado lá e não está no seu cardápio.",
          body_other:
            "{{count}} itens estão publicados lá e não estão no seu cardápio.",
          keepNotice:
            "Nada será apagado. Publicar não remove item nenhum da loja: se algum destes não deve mais vender, pause pelo portal do parceiro.",
        },
        confirmPublicId: "Confirme o ID público desta conexão",
        permissionTitle: "Publicar exige autoridade de cardápio",
        permissionBody:
          "Rever o plano é permitido, mas publicar muda preço e disponibilidade na loja do cliente. Peça a um administrador a permissão de gerenciar cardápio.",
        publish: "Publicar cardápio agora",
        publishing: "Publicando item por item…",
        publishError: "Não foi possível concluir a publicação.",
        result: {
          title: "Resultado da publicação",
          published_one: "{{count}} item publicado",
          published_other: "{{count}} itens publicados",
          failed_one: "{{count}} falha",
          failed_other: "{{count}} falhas",
          allOk: "Todos os itens do plano subiram para a loja.",
          hasFailures:
            "Os itens com falha continuam com o valor antigo na loja. Ler o plano de novo e publicar reenvia só o que ainda difere.",
          requiresReview:
            "Houve item sem confirmação ou não enviado: leia o plano de novo antes de concluir qualquer coisa sobre a loja.",
          outcome: {
            published: "Publicado",
            unchanged: "Sem mudança",
            rejected: "Recusado pelo parceiro",
            retryable: "Falha temporária",
            unknown: "Sem confirmação",
            skipped: "Não enviado",
          },
          noReason: "O parceiro não informou o motivo.",
          imageWarning: "O item subiu, mas a foto não: {{reason}}",
        },
        notices: {
          published_one:
            "Publicação concluída: {{count}} item enviado, {{failed}} com falha.",
          published_other:
            "Publicação concluída: {{count}} itens enviados, {{failed}} com falha.",
        },
      },
      streams: {
        fiscalDocuments: "documentos fiscais",
        products: "produtos",
      },
      status: {
        draft: "Rascunho",
        active: "Ativa",
        degraded: "Degradada",
        paused: "Pausada",
        disconnected: "Desconectada",
        // O canal autentica mas nao entra evento. Dizer so "Ativa" aqui ja
        // custou horas de caça no escuro.
        notReceiving: "{{status}}, mas não recebendo",
      },
    },
    partners: {
      title: "Aplicações e credenciais",
      subtitle:
        "Controle explícito por tenant ou filial. Chaves são exibidas uma vez e nunca entram no cache da interface.",
      refreshing: "Atualizando…",
      refresh: "Atualizar",
      newCredential: "Nova credencial",
      newApplication: "Nova aplicação",
      stale: "Atualizando aplicações; a última leitura permanece visível.",
      cancel: "Cancelar",
      wholeTenant: "Tenant inteiro",
      loading: "Carregando aplicações parceiras…",
      loadError: "Não foi possível carregar as aplicações.",
      retry: "Tentar novamente",
      emptyTitle: "Nenhuma aplicação parceira",
      emptyBody:
        "Crie a primeira aplicação para emitir uma chave e liberar o cadastro de webhooks.",
      credentialCount_one: "{{count}} credencial",
      credentialCount_other: "{{count}} credenciais",
      noDescription: "Sem descrição.",
      credentialEmpty: "Nenhuma credencial emitida.",
      scopesAria: "Escopos",
      expires: "Expira",
      noExpiry: "Sem expiração",
      lastUse: "Último uso",
      never: "Nunca",
      revoking: "Revogando…",
      createdFooter: "Criada em {{date}} · ID {{id}}",
      scopeLegend: "Escopos mínimos de leitura",
      specificBranch: "Filial específica",
      errors: {
        nameAndScope: "Informe um nome e ao menos um escopo de leitura.",
        selectAppNameScope:
          "Selecione uma aplicação, informe o nome e ao menos um escopo.",
        createApplication: "A aplicação parceira não pôde ser criada.",
        createCredential: "A credencial não pôde ser emitida.",
        revokeCredential: "A credencial não pôde ser revogada.",
      },
      notices: {
        applicationCreated:
          "Aplicação criada e chave inicial emitida. Guarde a chave antes de fechar.",
        credentialCreated:
          "Credencial adicional emitida. Guarde a chave antes de fechar.",
        credentialRevoked: "Credencial {{name}} revogada.",
      },
      revoke: {
        lastKeyWarning:
          "Esta é a última chave ativa e a integração perderá o acesso imediatamente.",
        confirm:
          "Revogar {{name}} ({{prefix}}) de {{application}}?{{warning}} Esta ação não pode ser desfeita.",
        action: "Revogar",
      },
      createForm: {
        title: "Nova aplicação parceira",
        stepUpHint: "O Step-up de segurança será solicitado automaticamente.",
        nameLabel: "Nome da aplicação",
        initialKeyName: "Nome da chave inicial",
        descriptionLabel: "Descrição opcional",
        orgScope: "Escopo organizacional",
        branchesUnavailable:
          "Filiais indisponíveis; somente tenant inteiro pode ser escolhido.",
        creating: "Criando…",
        createAndIssue: "Criar e emitir chave",
      },
      credentialForm: {
        title: "Credencial adicional",
        hint: "Use chaves separadas por consumidor para permitir rotação e revogação seletivas.",
        application: "Aplicação",
        select: "Selecione",
        credentialName: "Nome da credencial",
        issuing: "Emitindo…",
        issueKey: "Emitir chave",
      },
      scopes: {
        branches: "Filiais",
        products: "Produtos",
        orders: "Pedidos",
        payments: "Pagamentos",
      },
      environment: {
        label: "Ambiente",
        live: "Live",
        test: "Teste",
        prodOnlyLive: "Este ambiente emite somente chaves live.",
        testIsolated: "Teste fica isolado do ambiente live.",
        expiryLabel: "Expiração opcional",
      },
      credentialState: {
        active: "Ativa",
        expired: "Expirada",
        revoked: "Revogada",
      },
      status: {
        active: "Ativa",
        suspended: "Suspensa",
        revoked: "Revogada",
      },
    },
    webhooks: {
      endpointsNavAria: "Endpoints de webhook",
      title: "Entregas e assinatura",
      subtitle:
        "Metadados operacionais, replay controlado e segredos efêmeros. O payload nunca é exibido.",
      loading: "Carregando endpoints e entregas…",
      loadError: "O portal de webhooks não pôde ser carregado.",
      retry: "Tentar novamente",
      cancel: "Cancelar",
      refreshing: "Atualizando…",
      refresh: "Atualizar",
      newEndpoint: "Novo endpoint",
      stale: "Atualizando endpoints; a última leitura permanece visível.",
      partnersUnavailable:
        "Aplicações parceiras indisponíveis; criar endpoint está bloqueado, mas a operação existente continua acessível.",
      createPartnerFirst:
        "Crie uma aplicação parceira na seção acima antes de cadastrar um webhook.",
      emptyTitle: "Nenhum endpoint cadastrado",
      emptyBody:
        "Vincule uma aplicação parceira ativa e comece por eventos estritamente públicos.",
      endpointMeta: "{{events}} eventos · {{deliveries}} entregas",
      errors: {
        selectActiveApplication: "Selecione uma aplicação parceira ativa.",
        invalidUrl:
          "Informe uma URL HTTPS pública sem credenciais, query, fragmento ou porta alternativa e ao menos um evento público.",
        createFailed: "O endpoint não pôde ser criado.",
        statusFailed: "O status do endpoint não pôde ser alterado.",
        rotateFailed: "O segredo de assinatura não pôde ser rotacionado.",
        replayFailed: "A entrega não pôde ser reenfileirada.",
      },
      notices: {
        endpointCreated:
          "Endpoint criado. Guarde agora o segredo de assinatura.",
        statusChanged: "Endpoint {{status}}.",
        rotated:
          "Segredo rotacionado. Atualize o consumidor dentro da carência.",
        replayQueued: "Entrega reenfileirada com tentativas reiniciadas.",
      },
      confirms: {
        disable:
          "Desabilitar {{url}}? Nenhuma nova entrega será enviada até uma reativação explícita.",
        activate: "Ativar {{url}}?",
        pause: "Pausar {{url}}?",
        rotate:
          "Rotacionar o segredo de {{url}}? A chave atual continuará válida somente durante a carência informada pelo servidor.",
        replay:
          "Reenfileirar {{eventType}} ({{id}})? O destino poderá receber o evento novamente.",
      },
      createForm: {
        title: "Novo endpoint HTTPS",
        hint: "O segredo aparecerá uma única vez após o step-up MFA.",
        partnerApplication: "Aplicação parceira",
        select: "Selecione",
        branchSuffix: "filial",
        tenantSuffix: "tenant",
        urlLabel: "URL de destino HTTPS",
        urlPlaceholder: "https://parceiro.exemplo.com/webhooks/restaurant-os",
        descriptionLabel: "Descrição opcional",
        eventsLegend: "Eventos públicos",
        creating: "Criando…",
        createAndIssue: "Criar e emitir segredo",
      },
      detail: {
        keyLabel: "Chave {{id}}",
        noDescription: "Sem descrição.",
        actionsAria: "Ações do endpoint",
        pause: "Pausar",
        activate: "Ativar",
        disable: "Desabilitar",
        rotateSecret: "Rotacionar segredo",
      },
      facts: {
        consecutiveFailures: "Falhas consecutivas",
        scope: "Escopo",
        branch: "Filial",
        tenant: "Tenant",
        updated: "Atualizado",
        subscriptions: "Assinaturas",
      },
      journal: {
        title: "Últimas entregas",
        stateFilter: "Estado",
        all: "Todos",
        loading: "Carregando metadados das entregas…",
        loadError: "Não foi possível carregar o journal.",
        empty: "Nenhuma entrega neste filtro.",
        attempts: "Tentativas",
        errorLabel: "Erro",
        replaying: "Reenfileirando…",
        replay: "Replay",
        footer:
          "Somente metadados allowlisted. O corpo do evento não é solicitado nem renderizado.",
      },
      deliveryStatus: {
        pending: "Pendente",
        processing: "Processando",
        delivered: "Entregue",
        failed: "Falhou",
        deadLetter: "Dead letter",
      },
      endpointStatus: {
        active: "Ativo",
        paused: "Pausado",
        disabled: "Desabilitado",
      },
      events: {
        orderCreated: "Pedido criado",
        orderSent: "Pedido enviado",
        orderCancelled: "Pedido cancelado",
        billPaymentRegistered: "Pagamento registrado",
        billClosed: "Conta fechada",
        tableSessionOpened: "Mesa aberta",
        tableSessionClosed: "Mesa fechada",
      },
      secret: {
        copied: "Valor copiado para a área de transferência.",
        copyBlocked:
          "O navegador bloqueou a cópia. Selecione o valor manualmente antes de fechar.",
        onceKicker: "Exibição única",
        credentialCreatedTitle: "Chave da Partner API criada",
        rotatedTitle: "Segredo de assinatura rotacionado",
        createdTitle: "Segredo de assinatura criado",
        keepPrefix: "Guarde este valor agora para",
        keepSuffix: ". Depois de fechar, ele não poderá ser recuperado.",
        copiedButton: "Copiado",
        copyButton: "Copiar com segurança",
        signingKey: "Chave de assinatura",
        keyPrefix: "Prefixo da chave",
        previousKey: "Chave anterior",
        previousGrace: "Carência da anterior",
        graceUntil: "até {{date}}",
        acknowledge:
          "Confirmo que armazenei este valor em um cofre seguro e entendo que ele será descartado.",
        finish: "Concluir e apagar da tela",
      },
    },
  },
};

export default ptBRIntegrations;
export type IntegrationsResource = typeof ptBRIntegrations;
