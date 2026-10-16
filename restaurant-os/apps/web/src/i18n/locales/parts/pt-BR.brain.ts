/**
 * Parte "brain" do catalogo pt-BR. Vive fora do nucleo porque so aparece
 * atras de uma unica fronteira lazy — quem nunca abre essa tela nunca baixa
 * estas linhas. Quem carrega a rota carrega a parte junto (ensureLocalePart),
 * entao nenhum componente chega a renderizar com chave crua.
 */
const ptBRBrain = {
  brain: {
    handoff: {
      title: "Passagem de turno", subtitle: "Pendências e notas para quem assume a operação",
      boundary: "Receber este resumo registra ciência. Não encerra conta, cobrança, entrega, produção ou alerta. Consulte a fonte antes de agir.",
      retention: "Notas internas: até 6, com 500 caracteres cada. Evite dados pessoais e segredos. Retenção de 30 dias.",
      permission: "Não foi possível consultar com o acesso atual. As pendências são desconhecidas; não estão zeradas.",
      offline: "Sem conexão. A leitura abaixo pode estar antiga. Reconecte e consulte novamente antes de registrar, receber ou abrir uma ação.",
      unavailable: "Não foi possível confirmar a leitura ou o registro. Consulte novamente; uma resposta ausente não significa que a operação falhou.",
      unknown: "Pendências desconhecidas. Esta fonte não foi confirmada.", limited: "Leitura parcial: há mais pendências que o limite desta consulta. Consulte a fonte para a fila completa.",
      refresh: "Consultar pendências", newReceipt: "Preparar nova passagem", loading: "Consultando a operação…",
      basis: "Leitura de {{at}}, fresca até {{until}}.", version: "Versão da leitura", stale: "A leitura está antiga ou incompleta. Consulte novamente antes de registrar ou receber.",
      changed: "A fila ou o acesso mudou. Prepare uma nova passagem com a leitura atual; este recibo permanece como registro.",
      destinationDenied: "Seu acesso atual não permite abrir esta fonte.",
      status: { pending: "Aguardando recebimento", received: "Recebimento registrado", expired: "Prazo de recebimento encerrado" },
      author: "Registrado por operador {{who}} em {{at}}.", receiver: "Recebido por operador {{who}} em {{at}}.",
      receiptExpiry: "Prazo máximo de recebimento: {{at}}; exige leitura ainda fresca. Retenção até {{retention}}.",
      domains: { money: "Dinheiro", delivery: "Entregas", production: "Produção" },
      roles: { cashier: "Caixa", dispatcher: "Expedição" },
      responsible: { role: "Responsabilidade do papel: {{who}}", station: "Estação responsável: {{who}}", user: "Operador responsável: {{who}}", courier: "Entregador responsável: {{who}}" },
      source: "Referência", openSource: "Reconsultar e abrir fonte", consultedSources: "Fontes consultadas", emptyAtReading: "Nenhuma pendência nesta leitura confirmada.",
      notes: "Notas escolhidas para a passagem", noNotes: "Nenhuma nota foi incluída.", noteHint: "Escolha o que transmitir. As notas são declarações do operador; não substituem o estado da fonte.",
      noteNumber: "Nota {{count}}", include: "Incluir nesta passagem", domain: "Área", sourceOptional: "Vincular à pendência (opcional)", noSource: "Nota geral da área", noteText: "Nota (até 500 caracteres)", remove: "Remover nota", addNote: "Adicionar nota", save: "Registrar passagem", receive: "Confirmar recebimento do resumo",
      history: "Passagens recentes desta filial", noHistory: "Nenhuma passagem recente foi encontrada na consulta.",
    },
    dishComparison: {
      basis: "Mesma leitura em {{at}}. Escolha disponível até {{until}}.",
      partial: "A contribuição mostrada desconta apenas os insumos do preço. Não é lucro líquido: impostos, taxas, equipe e outros custos podem não estar incluídos.",
      price: "Preço", cost: "Custo dos insumos", contribution: "Contribuição após insumos", cmv: "CMV", portions: "Porções da receita", unknown: "Não informado", missing: "Dados que faltam", sources: "Fontes desta alternativa",
      prepare: "Preparar esta alternativa", preparing: "Recalculando rascunho…", prepared: "Rascunho preparado",
      next: "O rascunho recalculado está abaixo. Revise a ficha e confirme separadamente para criar o prato.",
      expired: "Esta comparação expirou. Peça uma nova comparação antes de escolher.",
      changed: "A leitura ou o acesso mudou. Peça uma nova comparação antes de escolher.",
      offline: "Sem conexão. Reconecte antes de preparar o rascunho.",
      permission: "Seu acesso permite consultar esta comparação, mas não preparar um prato com ficha de insumos.",
      failed: "Não foi possível confirmar a preparação. Tente novamente; a mesma tentativa será retomada.",
      invalidResponse: "A preparação não devolveu um rascunho válido. Consulte os rascunhos da conversa antes de tentar outra comparação.",
    },
    memoryValidity: {
      declared: "Nota declarada para orientar a conversa; não substitui dados atuais da operação.",
      duration: "Revisar esta nota em", days: "{{count}} dias", until: "Revisar até {{date}}",
      status: { active: "Ativa como referência declarada", expired: "Expirada — exclua e recrie se ainda for válida", source_changed: "Origem alterada — revise antes de recriar", source_missing: "Origem indisponível — fora do contexto da IA", source_revoked: "Acesso à origem revogado — fora do contexto da IA", unknown: "Validade não informada pelo servidor" },
    },
    feedback: {
      title: "O que poderia melhorar?",
      privacy: "Opcional. Não inclua dados pessoais ou segredos. O motivo ajuda a revisar a resposta; não inicia treinamento automático.",
      reason: "Motivo", optional: "Escolher um motivo (opcional)",
      note: "Comentário (opcional)", count: "{{count}} de {{max}} caracteres",
      skip: "Continuar sem detalhes", save: "Salvar detalhes", saved: "Detalhes salvos",
      reasons: { INCORRECT: "Dado incorreto", INCOMPLETE: "Faltou informação", IRRELEVANT: "Não respondeu à pergunta", SLOW: "Resposta lenta", UNCLEAR: "Difícil de entender", OTHER: "Outro motivo" },
    },
    voice: {
      title: "Ditar pergunta", close: "Fechar ditado", unsupported: "Ditado indisponível neste navegador. Você pode digitar a pergunta normalmente.",
      notice: "O navegador pode enviar áudio ao serviço de reconhecimento dele. Este painel não armazena áudio. Revise a transcrição antes de usar o rascunho; nada é enviado à conversa automaticamente.",
      consent: "Entendi e quero ativar o microfone para este ditado.",
      start: "Começar a falar", stop: "Parar e revisar", cancel: "Descartar ditado", insert: "Usar no rascunho",
      transcript: "Transcrição para revisar", hint: "Fale uma frase por vez. Confira nomes, valores e quantidades antes de enviar.",
      idle: "Microfone desligado.", starting: "Aguardando o microfone…", listening: "Ouvindo. Use Parar e revisar quando terminar.", stopping: "Finalizando a transcrição…", ready: "Microfone desligado. Revise o texto.",
      permission: "O microfone ou o reconhecimento foi bloqueado. Confira a permissão do navegador ou digite a pergunta.",
      noSpeech: "Não foi possível reconhecer a fala. Tente novamente ou digite a pergunta.",
      unavailable: "O reconhecimento está indisponível. Tente novamente ou digite a pergunta.",
      timeout: "O ditado não terminou no prazo. A captura foi interrompida; tente uma frase menor ou digite.",
      cancelled: "Ditado descartado. O rascunho da conversa foi preservado.",
    },
    attachments: {
      extracted: "Leitura do documento",
      close: "Fechar anexo",
      loadError: "Não foi possível abrir a extração.",
      loading: "Abrindo anexo…",
      verify: "Valores lidos automaticamente; confira com o documento original.",
      unreadable: "Este anexo não pôde ser lido.",
      description: "Item",
      quantity: "Quantidade",
      unitPrice: "Preço unitário",
      total: "Total",
      page: "Página",

      add: "Anexar foto ou PDF",
      label: "Anexos da pergunta",
      preview: "Prévia do anexo {{count}}",
      item: "Anexo {{count}}",
      remove: "Remover anexo {{count}}",
      processing: "Preparando imagem…",
      tooMany: "Envie até 3 anexos por pergunta.",
      invalidType: "Use JPEG, PNG, WebP ou PDF.",
      tooLarge:
        "Cada arquivo deve ter entre 1 byte e 10 MB. PDFs podem ter até 30 páginas.",
      invalidImage: "Não foi possível preparar esta imagem. Tente outra.",
      notice:
        "Os arquivos são enviados à Anthropic para leitura. Não envie dados pessoais desnecessários. Guardamos apenas a extração redigida; confira os valores lidos.",
    },
    common: {
      openTableInSalon: "Abrir a mesa no salão",
    },
    agents: {
      tagline: "a inteligência que corre pelo sistema",
      act: {
        observes: "observa",
        contextualizes: "contextualiza",
        anticipates: "antecipa",
        proposes: "propõe",
        questions: "questiona",
        protects: "protege",
        decides: "decide",
      },
      state: {
        alert: "agindo",
        working: "ativo",
        idle: "em espera",
      },
    },
    center: {
      enteringBrain: "Entrando no universo…",
      autopilotError: "Não foi possível alterar o piloto automático.",
      applyError: "Não foi possível aplicar — o salão mudou.",
    },
    data: {
      agoTime: "há {{time}}",
      ordersSubLabel: "{{sent}} enviado(s), {{preparing}} em preparo",
      noActiveOrders: "nenhum pedido ativo",
      awaitingPickup: "aguardando retirada",
      noneReadyNow: "nenhum pronto agora",
    },
    dashboard: {
      risk: {
        normal: "Normal",
        attention: "Atenção",
        overload: "Sobrecarga",
        critical: "Crítico",
      },
      learningKind: {
        load: "Carga operacional",
        deadlineBreach: "Prazos estourados",
        ranking: "Fila de preparo",
        table: "Mesas do salão",
        salon: "Salão (padrões/previsão)",
        other: "Outros",
      },
      creditKind: {
        table: "Mesas",
        stock: "Estoque",
        menu: "Cardápio",
        forecast: "Previsão",
        pattern: "Padrão de salão",
        load: "Carga",
        deadline: "Prazos",
        rank: "Fila de preparo",
        salon: "Salão",
        customer: "Clientes",
      },
      creditBucket: {
        morning: "manhã",
        lunch: "almoço",
        afternoon: "tarde",
        dinner: "jantar",
        night: "noite",
      },
      daypart: {
        morning: "Manhã",
        lunch: "Almoço",
        afternoon: "Tarde",
        dinner: "Jantar",
        night: "Noite",
      },
      autonomyStep: {
        observe: "Observa",
        suggest: "Sugere",
        assist: "1 clique",
        confirm: "Confirma",
        auto: "Sozinha",
      },
      toolbar: {
        branchFallback: "Filial",
        council: "Conselho",
        menu: "Cardápio",
        stock: "Estoque",
        daily: "Resumo do dia",
        benchmark: "Benchmark",
        memory: "Memória",
        memoryRecalls: " · lembra",
        metacognition: "Autoconsciência",
        discoveries: "Descobertas",
        initiative: "Iniciativa",
        askBrain: "Pergunte ao cérebro",
        enterBrain: "Entrar no Cérebro",
      },
      header: {
        kicker: "{{name}} · IA OPERACIONAL",
        subtitle:
          "A inteligência viva do Restaurant OS — dez agentes lendo a operação em tempo real, rastreáveis à verdade do salão.",
        state: "Estado",
        pulseUnit: "eventos / 10min",
        acceptance: "aceitação IA",
        resolvedReal: "resolvidas no mundo real",
      },
      impact: {
        title: "Impacto da {{name}} · últimos {{days}} dias",
        subtitle:
          "Valor que se concretizou no mundo real (não estimativa de atividade).",
        timeProtected: "tempo operacional protegido",
        turnProtected: "giro de mesa protegido",
        realized: "{{resolved}}/{{observed}} concretizadas",
        footBase:
          "Base: desfecho observado das recomendações + ticket médio real da casa",
        footTail: "R$ = 25% do ticket por giro liberado (conservador).",
      },
      llmBanner: {
        title: "{{name}} em modo local.",
        before: "Sem a chave do provedor de IA (",
        after:
          "), a IA responde por regras — sem o raciocínio completo. Configure a chave no deploy (Railway) para ligar a inteligência de verdade.",
      },
      vitals: {
        title: "Sinais vitais",
        live: "ao vivo · eventos do salão",
        polling: "atualizando por intervalo",
        kitchenLoad: "Carga cozinha",
        activeDishes_one: "{{count}} prato ativo",
        activeDishes_other: "{{count}} pratos ativos",
        occupancy: "Ocupação salão",
        seats: "{{guests}} de {{total}} lugares",
        paymentQueue: "Fila pagamento",
        paymentTables_one: "{{count}} mesa",
        paymentTables_other: "{{count}} mesas",
        orderPace: "Ritmo pedidos",
        lastHour: "última hora",
      },
      labor: {
        title: "Escala sugerida",
        now: "agora: {{tables}} mesas · {{waiters}} salão + {{kitchen}} cozinha",
        tables_one: "{{count}} mesa",
        tables_other: "{{count}} mesas",
        staff: "{{waiters}} salão + {{kitchen}} cozinha",
        reinforce_one: "reforçar +{{count}}",
        reinforce_other: "reforçar +{{count}}",
        peak: "Pico da janela: {{waiters}} no salão e {{kitchen}} na cozinha em +{{min}}min.",
        empty:
          "Sem previsão de ocupação ainda — a escala aparece junto com o padrão da casa.",
      },
      forecast: {
        title: "Previsão do salão",
        fills: "lota em ~{{min}}min",
        noPressure: "sem aperto previsto",
        collecting: "coletando padrão…",
        atMin: "+{{min}}min",
        free_one: "{{count}} livre",
        free_other: "{{count}} livres",
        reservations_one: "{{count}} reserva",
        reservations_other: "{{count}} reservas",
        foot: "Perfil aprendido + reservas confirmadas + giro atual · confiança {{pct}}% ({{active}} ativas agora)",
        accuracy_one: "Mira medida: erra ±{{count}} mesa em média",
        accuracy_other: "Mira medida: erra ±{{count}} mesas em média",
        accuracyDirection: " · acerta a direção {{pct}}%",
        accuracySamples: "({{count}} previsões medidas)",
        empty:
          "A previsão nasce do histórico da casa — o monitor de padrões ainda está coletando.",
      },
      learning: {
        title: "Memória de aprendizado",
        records: "{{value}} registros",
        decisions: "decisões registradas",
        verdicts: "vereditos humanos",
        outcomePrefix: "Desfecho real:",
        outcomeSuffix: "das recomendações de mesa resolvidas",
        outcomeIn: "em ~{{min}}min",
        outcomeObserved_one: "({{count}} observada · sem clique humano)",
        outcomeObserved_other: "({{count}} observadas · sem clique humano)",
        houseNormal: "O normal da casa",
        houseSample: "({{sessions}} sessões · {{days}}d)",
        stay: "Permanência",
        cleaning: "Limpeza",
        paymentWait: "Espera pgto",
        prepBar: "Preparo bar",
        prepKitchen: "Preparo cozinha",
        ticketPrefix: "Ticket",
        kindRate_one: "{{pct}}% · {{count}} veredito",
        kindRate_other: "{{pct}}% · {{count}} vereditos",
        empty:
          'A IA ainda não recebeu vereditos suficientes nesta janela — cada "Resolver" ou "Ignorar" vira memória e recalibra os próximos briefings.',
        adjustments: "Ajustes aplicados no último briefing:",
      },
      credit: {
        title: "O que funciona, por contexto",
        note: "· crédito medido (feedback + desfecho)",
        rate: "{{pct}}% · {{successes}}✓/{{failures}}✗",
      },
      observed: {
        title: "Associação observada",
        note: "· aceites vs. não aceites; não prova causalidade",
        empty:
          'A IA já mede o desfecho, mas ainda faltam aceites/rejeições para comparar os grupos. Cada "Aplicar" ou feedback melhora a leitura, ainda sujeita a viés de seleção e outros confundidores.',
      },
      autonomy: {
        title: "Escada de autonomia",
        note: "· a IA conquista (e perde) o direito de agir por mérito",
        rungAria: "Degrau {{level}}",
        merit: "mérito {{pct}}%",
        readyMore: " — pronta para mais, libere no piloto automático",
        recentMoves: "Movimentos recentes:",
      },
      assistant: {
        title: "Assistente",
        subtitle: "analisando em tempo real",
        sourceLlm: "MODELO",
        sourceRules: "REGRAS",
      },
      actions: {
        label: "Ações prontas · 1 clique · auditado",
        apply: "Aplicar",
        dismissTitle: "Descartar (a IA aprende)",
      },
      autopilot: {
        title: "Piloto automático",
        killSwitch: "parada de emergência ativa",
        hint: "A IA age sozinha só no que você liberar — e cada tipo destrava depois de você aplicá-lo à mão algumas vezes.",
        unlockedAuto: "Liberado · {{count}} auto-aplicações",
        unlockedManual: "Liberado · {{count}} aplicações manuais",
        locked: "Trava: {{done}}/{{min}} aplicações manuais",
      },
      recos: {
        label: "Recomendações priorizadas",
        immediate: "Ação imediata",
        feedbackDone: "Feedback registrado — a IA aprendeu com você",
        resolve: "Resolver",
        ignore: "Ignorar",
        emptyTitle: "Operação sob controle",
        emptyRefused: "A IA recusou-se a afirmar: sem evidência suficiente.",
        emptyOk: "Nada crítico agora.",
        refused_one:
          "{{count}} afirmação recusada pelo guard — evidência ausente ou inexistente.",
        refused_other:
          "{{count}} afirmações recusadas pelo guard — evidência ausente ou inexistente.",
      },
      council: {
        modalTitle: "Conselho da {{name}}",
        deliberating: "Deliberando…",
        deliberateAgain: "Deliberar de novo",
        conclusion: "Conclusão do conselho",
      },
      modals: {
        menuTitle: "Engenharia de cardápio",
        menuSubtitle: "Margem × popularidade — dados reais das vendas",
        stockTitle: "Demanda & estoque",
        stockSubtitle: "Risco de ruptura pela curva de consumo — dados reais",
        benchmarkTitle: "Benchmark da rede",
        benchmarkSubtitle: "{{count}} filiais do grupo",
        memoryTitle: "Memória episódica",
        memorySubtitle:
          "Os casos que a {{name}} viveu — e o que ela recorda agora",
        metacognitionTitle: "O que a IA sabe (e não sabe)",
        metacognitionSubtitle: "A autoavaliação honesta da {{name}}",
        discoveriesTitle: "O que a IA descobriu",
        discoveriesSubtitle: "Padrões observacionais detectados no histórico",
        initiativeTitle: "Iniciativa da {{name}}",
        initiativeSubtitle:
          "Quando a IA te procura — e como você controla isso",
      },
    },
    chat: {
      historyIntro:
        "Retome uma ideia, uma decisão ou um cadastro de onde parou.",
      clarify: {
        tooLong:
          "As respostas somam {{count}} caracteres. Resuma para até {{limit}} antes de continuar.",
        kicker: "Vamos preparar juntos",
        description:
          "Escolha e complete o que falta em um só lugar. Eu cuido do próximo passo.",
        progress: "{{completed}} de {{total}} prontos",
        optional: "opcional",
        other: "Outra resposta",
        otherHint: "Conte do seu jeito",
        otherPlaceholder: "Escreva sua resposta…",
        required: "Escolha uma opção ou escreva uma resposta.",
        invalidNumber:
          "Informe um número válido. Você pode usar vírgula nos decimais.",
        note: "Suas escolhas preparam a próxima etapa. Alterações ainda passam pela sua confirmação.",
        submit: "Continuar com essas respostas",
        sent: "Respostas enviadas. A ALI está preparando o próximo passo.",
        sentShort: "Enviado",
      },
      stream: {
        speaking: "Construindo a resposta",
        readingWeb: "Lendo a página",
        calculating: "Conferindo os cálculos",
        readingAttachment: "Lendo o anexo",
      },
      sourceKind: {
        memory: "Memória",
        calc: "Cálculo",
        doc: "Anexo",
      },
      memory: {
        menu: "Opções da conversa",
        title: "Memória da ALI",
        conversation: "O que a ALI lembra desta conversa",
        proposal: "Lembrar isto?",
        saveNote: "Só será lembrado nas próximas conversas se você salvar.",
        permission:
          "Quem gerencia as configurações pode salvar e apagar memórias.",
        saved: "Salvo",
        save: "Salvar memória",
        error:
          "Não foi possível carregar ou alterar a memória. Tente novamente.",
        description:
          "Preferências, regras e metas que você escolheu guardar para as próximas conversas.",
        summaryDescription:
          "Resumo de contexto da conversa. Os números atuais continuam sendo conferidos nos dados do restaurante.",
        empty:
          "Nenhuma memória salva ainda. Você pode pedir à ALI para lembrar uma preferência.",
        noSummary:
          "Esta conversa ainda cabe no histórico completo. A ALI usa as mensagens originais, sem precisar de um resumo.",
        deleteConfirm: "Apagar esta memória?",
        delete: "Apagar",
        cancel: "Cancelar",
        deleteNote: "Apagar memória: {{text}}",
        kind: {
          META: "Meta",
          REGRA: "Regra",
          PREFERENCIA: "Preferência",
          FATO: "Fato",
        },
        scope: {
          BRANCH: "Esta filial",
          TENANT: "Todas as filiais",
        },
        summary: {
          decisoes: "Decisões",
          metas: "Metas",
          perguntasAbertas: "Pontos em aberto",
          preferencias: "Preferências",
          numerosCitados: "Números mencionados",
        },
      },
      toolAgent: {
        sentinela: "Sentinela",
        oraculo: "Oráculo",
        cronista: "Cronista",
        auditor: "Auditor",
        estrategista: "Estrategista",
      },
      suggestions: {
        overallToday: "Como está meu restaurante hoje?",
        moneyWeek:
          "Quanto faturei nos últimos 7 dias, comparado com a semana anterior?",
        busiestTimes: "Quais são meus dias e horários mais fortes?",
        dayClose: "Como deve fechar o dia de hoje?",
        menuProfit: "O que mudar no cardápio para ganhar mais?",
        howCloseCash: "Como eu fecho o caixa?",
      },
      action: {
        confirm: "Confirmar",
        confirming: "Confirmando…",
        cancel: "Cancelar",
        hint: "Nada muda até você confirmar.",
        open: "Abrir",
        confirmError: "Não consegui confirmar a ação.",
        cancelError: "Não consegui cancelar a ação.",
        status: {
          PROPOSED: "Aguardando sua confirmação",
          EXECUTING: "Confirmando",
          EXECUTED: "Feito",
          CANCELLED: "Cancelada",
          FAILED: "Não concluída",
          EXPIRED: "Expirou — peça de novo",
          PREVIEW: "Prévia",
        },
      },
      preview: {
        note: "Prévia: nada foi criado. Você cadastra o prato no Cardápio com estes dados.",
        open: "Abrir o Cardápio",
      },
      answerError: "Não consegui responder agora.",
      interrupted: "Resposta interrompida.",
      historyLoadError:
        "Não foi possível carregar a conversa. Tente novamente.",
      copyError:
        "Não foi possível copiar. Selecione o texto da resposta para copiar manualmente.",
      feedbackError:
        "Não foi possível registrar sua avaliação. Tente novamente.",
      backToPanel: "Painel",
      title: "Pergunte à {{name}}",
      subtitle: "fundamentado na verdade viva do salão · somente leitura",
      newChatTitle: "Começar uma nova conversa",
      newChat: "Nova",
      historyTitle: "Ver conversas anteriores",
      history: "Histórico",
      agentsTitle: "Os agentes que sustentam cada resposta",
      emptyTitle: "A {{name}} conhece a operação inteira.",
      emptyBody:
        "Pergunte sobre o salão, a previsão, o padrão da casa ou o que fazer agora. Seis agentes leem a verdade viva e cada resposta cita a evidência que a sustenta.",
      consulted: "consultados",
      thinking: "A {{name}} está pensando…",
      liveThinking: "A ALI está consultando as fontes autorizadas.",
      liveReady: "Resposta da ALI disponível.",
      sourceLlm: "Modelo de linguagem · sobre evidência real",
      sourceDeterministic: "Modo determinístico",
      copyResponse: "Copiar resposta",
      copied: "Copiado",
      copy: "Copiar",
      feedbackUsefulAria: "Resposta útil",
      useful: "Útil",
      feedbackNotUsefulAria: "Resposta não útil",
      notUseful: "Não útil",
      retry: "Tentar novamente",
      questionLabel: "Pergunta para a {{name}}",
      stopAria: "Parar resposta",
      sendAria: "Enviar pergunta",
      placeholder: "Pergunte à {{name}}…",
      historyAria: "Histórico de conversas",
      previousChats: "Conversas anteriores",
      close: "Fechar",
      historyEmpty:
        "Nenhuma conversa ainda. Faça uma pergunta e ela aparece aqui.",
      sharedSuffix: " · compartilhada",
      localModeSuffix: " · modo local",
      todayAt: "hoje {{time}}",
      historySearch: "Buscar nas conversas",
      historyNoMatch: "Nenhuma conversa com “{{query}}”.",
      historyToday: "Hoje",
      historyYesterday: "Ontem",
      historyOpenNow: "Aberta agora",
      historyShared: "Compartilhada",
      historyCount_one: "{{count}} conversa",
      historyCount_other: "{{count}} conversas",
    },
    /*
     * A SINAPSE NOVA (11/10/2026): inicio, passos ao vivo, fontes, cartao de
     * acao e a troca com o Comando do turno.
     */
    sinapse: {
      view: {
        aria: "Escolher entre a ALI e o turno",
        sinapse: "ALI",
        turno: "Turno",
      },
      greeting: {
        morning: "Bom dia",
        afternoon: "Boa tarde",
        evening: "Boa noite",
      },
      homeQuestion: {
        prep: "O que vamos preparar para hoje?",
        live: "O que vamos resolver no turno de hoje?",
        close: "Como vamos fechar o dia?",
      },
      pulse: {
        reading: "Lendo o restaurante…",
        unavailable: "Sem leitura do restaurante agora",
        revenue: "no turno",
        salon: "Salão",
        kitchen: "Cozinha",
        waiting_one: "{{count}} decisão esperando você",
        waiting_other: "{{count}} decisões esperando você",
      },
      nudgesAria: "Sugestões para começar",
      askKicker: "Pergunte",
      nudgeQuestion: "{{headline}}. O que você sugere?",
      trust:
        "Lê o restaurante inteiro e a web, mostra de onde tirou cada número e só muda algo quando você confirma.",
      trustNoWeb:
        "Lê o restaurante inteiro, mostra de onde tirou cada número e só muda algo quando você confirma.",
      placeholderHome: "Pergunte ou peça qualquer coisa à {{name}}…",
      placeholder: "Responda ou peça outra coisa…",
      hintLead: "Peça para a ALI",
      hint: {
        compare: "comparar o faturamento desta semana com a anterior",
        profit: "mostrar os pratos que mais dão lucro",
        web: "pesquisar o preço do shitake no atacado",
        howTo: "explicar como fechar o caixa",
      },
      toggle: {
        web: "Pesquisar na web",
        webHint:
          "A ALI pesquisa na internet e mostra a página de cada fonte.",
        deep: "Pensar mais a fundo",
        deepHint: "Mais tempo de raciocínio para a pergunta difícil.",
      },
      status: {
        thinking: "está pensando…",
        thinkingDeep: "está pensando a fundo…",
      },
      step: {
        think: "Entendendo o pedido",
        thinkDeep: "Pensando a fundo",
        thinkMore: "Cruzando o que encontrei",
        review: "Conferindo a resposta",
        write: "Escrevendo a resposta",
        tool: "Consultando os dados",
        situation: "Olhando o salão agora",
        forecast: "Lendo a previsão",
        profile: "Comparando com o normal da casa",
        performance: "Conferindo o histórico da ALI",
        pending: "Vendo o que está pendente",
        help: "Consultando a ajuda revisada",
        menu: "Conferindo o cardápio",
        sales: "Somando as vendas",
        inventory: "Procurando no estoque",
        patterns: "Lembrando os padrões da casa",
        impact: "Medindo o que já funcionou",
        whatWorks: "Vendo o que funciona aqui",
        delivery: "Olhando o delivery",
        finance: "Abrindo o financeiro",
        movement: "Lendo o movimento",
        guide: "Consultando o guia do sistema",
        account: "Lendo a sua conta",
        web: "Pesquisando na web",
        settings: "Conferindo as configurações",
        reservations: "Olhando as reservas",
        chart: "Montando o gráfico",
        planDish: "Montando a prévia do prato",
        prepareDish: "Montando o prato",
        prepareDishChange: "Preparando a mudança no prato",
        prepareSettings: "Preparando a mudança",
      },
      stepState: {
        running: "em andamento",
        done: "concluído",
        failed: "não concluído",
      },
      stepsAria: "O que a ALI está fazendo",
      showDetails: "Ver detalhes",
      hideDetails: "Ocultar detalhes",
      thought_one: "pensou por {{seconds}} s · {{count}} passo",
      thought_other: "pensou por {{seconds}} s · {{count}} passos",
      thoughtSteps_one: "{{count}} passo",
      thoughtSteps_other: "{{count}} passos",
      webSourcesMeta_one: "{{count}} fonte da web",
      webSourcesMeta_other: "{{count}} fontes da web",
      suggestion: "Sugestão",
      chart: {
        peak: "Pico: {{label}} · {{value}}",
        when: "Período",
        value: "Valor",
        showData: "Ver valores e fonte",
        hideData: "Ocultar valores e fonte",
        period: "Período consultado: {{from}} a {{to}}",
        source: "Referência dos dados consultados: {{reference}}",
      },
      places: {
        title: "Lugares no mapa",
        count_one: "{{count}} lugar encontrado na pesquisa",
        count_other: "{{count}} lugares encontrados na pesquisa",
        listAria: "Lugares desta resposta",
        mapTitle: "Mapa de {{name}}",
        showOnMap: "Ver {{name}} no mapa",
        openMaps: "Abrir no Google Maps",
        source: "Fonte: {{site}}",
        profile: "Perfil {{handle}}",
      },
      uncertainty: "Incerteza",
      sourceN: "fonte {{n}}",
      sourcesAria: "Fontes desta resposta",
      sourcesCount_one: "{{count}} fonte consultada",
      sourcesCount_other: "{{count}} fontes consultadas",
      continue: "Continuar",
      continueAria: "Perguntas para continuar",
      action: {
        eyebrow: "Ação preparada",
        pill: {
          waiting: "Esperando você",
          running: "Executando",
          done: "Feito",
        },
        confirmCreate: "Confirmar e criar",
        adjust: "Ajustar",
        adjustDraft: "Antes de confirmar, ajuste: ",
        saving: "Salvando",
        allOrNothing: "tudo ou nada",
        doneTitle: "Pronto.",
        price: "Preço",
        cmv: "CMV",
        cmvBand: {
          low: "abaixo da faixa comum (25% a 35%)",
          common: "na faixa comum (25% a 35%)",
          high: "acima da faixa comum (25% a 35%)",
        },
        costMargin: "Custo {{cost}} · margem {{margin}}",
        portions_zero: "O estoque de agora ainda não dá para nenhuma porção.",
        portions_one: "Com o estoque de agora dá para {{count}} porção.",
        portions_other: "Com o estoque de agora dá para {{count}} porções.",
        to: "para",
      },
    },
    benchmark: {
      empty:
        "Ainda não há perfil operacional suficiente nas filiais — a rede aparece aqui assim que cada filial acumular histórico (o monitor de padrões está coletando).",
      networkAvg: "Média da rede ({{withData}} de {{branches}} filiais)",
      stayMin: "Permanência {{min}}min",
      ticketValue: "Ticket {{value}}",
      acceptanceValue: "Aceitação {{pct}}",
      columns: {
        branch: "Filial",
        turnover: "Giro",
        stay: "Permanência",
        ticket: "Ticket",
        aiAcceptance: "Aceitação IA",
        resolved: "Resolvidas",
      },
      rankOrdinal: "{{rank}}º",
    },
    daily: {
      writtenByAi: "Escrito pela ALI",
      autoSummary: "Resumo automático",
      revenue: "Faturamento",
      bills_one: "{{count}} conta",
      bills_other: "{{count}} contas",
      avgTicket: "ticket {{value}}",
      vsNormal: "{{pct}}% vs normal",
      turnover: "Giro",
      tablesGuests: "mesas · {{guests}} pessoas",
      avgStay: "{{min}}min médios",
      kitchen: "Cozinha",
      items: "itens",
      avgPrep: "preparo {{min}}min",
      aiDecisions: "Decisões da IA",
      verdicts_one: "{{count}} veredito",
      verdicts_other: "{{count}} vereditos",
      acceptance: "{{pct}} aceitação",
      resolvedReal: "Resolvidas no mundo real",
      noHumanClick: "sem clique humano",
      aiCost: "Custo de IA no dia",
      calls_one: "{{count}} chamada",
      calls_other: "{{count}} chamadas",
      cacheRate: "{{pct}} de cache",
    },
    discoveries: {
      outcome: {
        ticket: "ticket médio",
        stay: "permanência",
        occupancy: "ocupação",
      },
      recurring: "recorrente",
      justDetected: "detectado agora",
      samples_one: "{{count}} amostra",
      samples_other: "{{count}} amostras",
      seenSince: "revista {{count}}× · desde {{date}}",
      signalStrength: "força do sinal {{score}}/100",
      emptyTitle: "A ALI ainda está dormindo sobre os dados",
      emptyBody:
        "Conforme o histórico cresce, ela detecta padrões observacionais e destaca os que reaparecem em novas consolidações.",
      headCount:
        "{{total}} padrão(ões) observado(s) · {{recurring}} recorrente(s)",
      headBody:
        "A ALI revê o histórico e encontra associações recorrentes. Elas informam sugestões, mas não são tratadas como prova de causa.",
      foot: "Padrões observacionais derivados do perfil operacional — podem refletir confundidores e somem quando o sinal deixa de reaparecer.",
    },
    initiative: {
      category: {
        surge: "Vai lotar",
        memory: "Já deu ruim antes",
        drift: "Fora do padrão",
        risk: "Sobrecarga agora",
      },
      calledYou: "A ALI te chamou {{count}}×",
      onNothingUrgent: "Proatividade ligada — nada urgente agora",
      off: "Proatividade desligada",
      explainer:
        "A IA só interrompe quando vale: previsão de lotação, um caso passado ruim parecido, movimento fora do padrão ou sobrecarga. Sempre rastreável.",
      noActiveNudges: "Sem avisos ativos. A ALI está vigiando em silêncio.",
      doNotDisturb: "Não incomodar",
      nightQuiet: "Silêncio noturno (00h–06h)",
      onlyCallIf: "Só me chame se for",
      priority: {
        relevant: "Relevante (40)",
        important: "Importante (55)",
        urgent: "Urgente (70)",
        criticalOnly: "Só o crítico (85)",
      },
      maxPerHour: "No máximo por hora",
      categoriesLabel: "Categorias que podem me chamar",
      foot: "A ALI aprende com o descarte: se você dispensa a mesma categoria várias vezes seguidas, ela recua o limiar sozinha.",
    },
    memory: {
      daypart: {
        lunch: "almoço",
        afternoon: "tarde",
        dinner: "jantar",
        late: "noite",
      },
      weekday: {
        sun: "dom",
        mon: "seg",
        tue: "ter",
        wed: "qua",
        thu: "qui",
        fri: "sex",
        sat: "sáb",
      },
      resolvedIn: "resolveu em {{min}}min",
      resolved: "resolveu",
      didNotWork: "não deu certo",
      recalling: "A ALI está lembrando",
      emptyRecall:
        "Nada parecido com agora na memória — a situação atual é nova para a ALI.",
      timelineHead: "Linha do tempo · {{count}} episódio(s) vivido(s)",
      recalledTimes: "lembrado {{count}}×",
      emptyTimeline:
        "A memória episódica está começando — a ALI guarda cada situação notável (lotação, atraso, uma ação que deu certo) para recordar depois.",
    },
    menu: {
      quadrant: {
        starLabel: "Estrelas",
        starHint: "vende muito · margem alta — proteja",
        puzzleLabel: "Quebra-cabeças",
        puzzleHint: "margem alta · vende pouco — promova",
        plowhorseLabel: "Cavalos de carga",
        plowhorseHint: "vende muito · margem baixa — ajuste preço/custo",
        dogLabel: "Abacaxis",
        dogHint: "vende pouco · margem baixa — repense",
      },
      soldSuffix: "vend.",
      marginSuffix: "margem",
      noCost: "sem custo",
      activeDishes: "pratos ativos",
      salesWindow: "vendas · {{days}}d",
      withCost: "com custo (classificados)",
      missingCost_one:
        "{{count}} prato sem custo cadastrado — cadastre o custo para entrar na matriz.",
      missingCost_other:
        "{{count}} pratos sem custo cadastrado — cadastre o custo para entrar na matriz.",
      moreDishes: "+{{count}} pratos",
      emptyQuadrant: "Nenhum prato aqui.",
      footBefore: "Corte de margem: contribuição média de",
      footAfter:
        'por prato · popularidade acima de {{pct}}% da venda é "alta".',
    },
    metacognition: {
      trust: {
        trusted: "confio",
        tentative: "calibrando",
        blind: "não confio ainda",
      },
      measuredConfidence: "confiança medida",
      wantsToLearn: "O que a ALI ainda quer aprender",
    },
    stock: {
      daysOfStock: "~{{days}} dia(s) de estoque",
      belowMinimum: "abaixo do mínimo ({{current}}/{{minimum}} {{unit}})",
      rupture: "ruptura",
      watch: "vigiar",
      ingredients: "ingredientes",
      inRupture: "em ruptura",
      onWatch: "em vigília",
      summaryNote:
        "Consumo estimado pela venda × receita · janela {{days}}d · alvo {{target}}d de cobertura",
      noRecipes:
        "Sem ingredientes com receita cadastrada — cadastre receitas (produto → ingredientes) para a IA prever ruptura.",
      healthy:
        "Estoque saudável — nenhum ingrediente em risco de ruptura no ritmo atual.",
    },
  },
  brainImmersive: {
    regions: {
      salao: "Salão",
      cozinha: "Cozinha",
      bar: "Bar",
      caixa: "Caixa",
      estoque: "Estoque",
      reservas: "Reservas",
      previsao: "Previsão",
      cardapio: "Cardápio",
    },
    hub: {
      order: "Pedido #{{id}}",
      register: "Caixa",
      reservation: "Reserva",
      occupied: "ocupada",
      calling: "chamando",
      bill: "conta",
      readyToServe: "pronto p/ servir",
      preparing: "em preparo",
      orderSent: "pedido enviado",
      received: "recebido",
      ready: "pronto",
      partiallyReady: "parcialmente pronto",
      queued: "na fila",
      preparingFor: "em preparo · {{minutes}}min",
      awaitingFor: "aguardando · {{minutes}}min",
      outOfStock: "esgotado",
      lowStock: "baixo · {{stock}}",
      seats_one: "{{count}} lugar",
      seats_other: "{{count}} lugares",
      windowOccupancy: "{{active}}/{{total}} mesas",
      freeTables_one: "{{count}} livre",
      freeTables_other: "{{count}} livres",
      fillsIn: "Lota em ~{{minutes}}min",
      tablesFreeBefore_one: "{{count}} mesa libera antes",
      tablesFreeBefore_other: "{{count}} mesas liberam antes",
      confidencePct: "{{pct}}% confiança",
      marginPct: "{{pct}}% margem",
      rupture: "ruptura · ~{{days}}d",
      belowMinimum: "abaixo do mínimo",
      watch: "vigiar",
    },
    menuClass: {
      star: "estrela",
      plowhorse: "cavalo de carga",
      puzzle: "quebra-cabeça",
      dog: "abacaxi",
      unknown: "sem custo",
    },
    creditKind: {
      table: "Mesas",
      stock: "Estoque",
      menu: "Cardápio",
      forecast: "Previsão",
      pattern: "Salão",
      load: "Carga",
      deadline: "Prazos",
      rank: "Fila",
      salon: "Salão",
      customer: "Clientes",
    },
    creditBucket: {
      manha: "manhã",
      almoco: "almoço",
      tarde: "tarde",
      jantar: "jantar",
      noite: "noite",
    },
    orbs: {
      tables: "Mesas",
      orders: "Pedidos",
      kitchen: "Cozinha",
      payment: "Pgto",
      revenue: "Faturam.",
      oneClickActions: "Ações 1-clique",
      freeIn60: "Livres +60min",
      aiDecisionsToday: "Decisões IA hoje",
      dishesToReview: "Pratos a rever",
      memory: "Memória",
    },
    thoughts: {
      actionReady: "Ação pronta (1 clique): {{title}} — {{description}}",
      forecastFill_one:
        "Previsão: o salão lota em ~{{minutes}}min — {{count}} mesa deve liberar antes.",
      forecastFill_other:
        "Previsão: o salão lota em ~{{minutes}}min — {{count}} mesas devem liberar antes.",
      occupancy:
        "Salão com {{pct}}% de ocupação — {{guests}} pessoas na casa agora.",
      noTables: "Nenhuma mesa aberta no momento — operação em repouso.",
      production: "Produção: {{preparing}}, {{ready}}.",
      productionPreparing_one: "{{count}} item em preparo",
      productionPreparing_other: "{{count}} itens em preparo",
      productionReady_one: "{{count}} pronto para entrega",
      productionReady_other: "{{count}} prontos para entrega",
      idleProduction: "Cozinha e bar sem fila no momento.",
      stockRisk_one:
        "Estoque: {{count}} ingrediente em risco de ruptura pela curva de consumo.",
      stockRisk_other:
        "Estoque: {{count}} ingredientes em risco de ruptura pela curva de consumo.",
      menuSummary:
        "Cardápio: {{stars}}, {{plowhorses}}, {{dogs}} — margem × popularidade.",
      menuStars_one: "{{count}} estrela",
      menuStars_other: "{{count}} estrelas",
      menuPlowhorses_one: "{{count}} cavalo de carga",
      menuPlowhorses_other: "{{count}} cavalos de carga",
      menuDogs_one: "{{count}} abacaxi",
      menuDogs_other: "{{count}} abacaxis",
      dailySummary: "Resumo do dia — {{narrative}}",
      recall:
        "Memória: isso lembra {{date}} ({{similarity}}% parecido) — {{note}}.",
      selfAssessment: "Autoavaliação: {{headline}}",
      sleepDiscovery: 'Descoberta no "sono": {{statement}}',
      initiative: "Iniciativa — a ALI chama: {{title}}. {{message}}",
    },
    memoryLabel: {
      title: "MEMÓRIA VIVA",
      acceptance: "{{pct}}% aceitação",
      summary:
        "{{records}} registros ({{decisions}} decisões · {{feedbacks}} vereditos)",
      resolvedReal: "{{pct}}% resolvidas no mundo real · sem clique humano",
      resolvedRealWithTime:
        "{{pct}}% resolvidas no mundo real em ~{{minutes}}min · sem clique humano",
      stayPattern: "normal da casa: permanência mediana de {{minutes}}min",
    },
    header: {
      title: "ALI · Organismo",
      subtitle: "dentro do sistema · o sangue correndo",
      exit: "Voltar ao painel",
    },
    console: {
      title: "ALI · raciocínio ao vivo",
      tag: "10 agentes · tempo real",
      flowAria: "Fluxo auditável da inteligência",
      inputLabel: "Entrada",
      inputDetail: "eventos reais",
      decisionLabel: "Decisão",
      decisionDetail: "IA + regras",
      outputLabel: "Saída",
      outputDetail: "ação auditada",
    },
    hint: {
      drag: "arraste para orbitar",
      scroll: "scroll para mergulhar · toque numa ilha para focar",
    },
    intel: {
      aria: "Inteligência da ALI",
      title: "Inteligência viva",
      impactWindow: "Impacto · {{days}}d",
      impactSub: "{{time}} protegidos · {{rate}}% concretizadas",
      whatWorks: "O que funciona",
      autonomy: "Autonomia conquistada",
      routes: "Rotas & Entregas",
      enRoute: "em rota",
      pendingDeliveries: "pendentes",
      routedKm: "km roteirizados",
      confidence: "confiança",
      discoveries: "descobertas",
      initiatives: "iniciativas",
      fillsIn: "lota em",
    },
  },

  /* ======================================================================
   * COMANDO DO TURNO (16/08/2026)
   *
   * Namespace irmao de `brain` no MESMO arquivo lazy, porque e a mesma tela
   * atras da mesma fronteira: quem nunca abre a IA nunca baixa estas linhas.
   *
   * A regra de escrita aqui e diferente da do painel antigo. Antes o texto
   * falava com quem construiu o sistema ("Inferido", "Origem: Event bus
   * operacional", "Não informada pelo contrato"). Agora fala com quem esta
   * com o salao cheio: frase inteira, sujeito e verbo, e nenhum termo que
   * exija conhecer a arquitetura para entender.
   * ====================================================================== */
  shift: {
    /* O nome da tela mora em `nav.ai.label`: dois lugares viram dois nomes. */
    branchFallback: "Unidade atual",
    openedAt: "aberto às {{time}}",

    phase: {
      prep: "Preparação",
      live: "Operação ao vivo",
      close: "Fechamento",
    },

    freshness: {
      none: "Sem leitura",
      now: "Atualizado agora",
      ago: "Atualizado {{ago}}",
    },

    /* "há 5 minutos", "há 3 horas", "há 89 dias": nunca "há 128679 minutos". */
    ago: {
      minutes_one: "há {{count}} minuto",
      minutes_other: "há {{count}} minutos",
      hours_one: "há {{count}} hora",
      hours_other: "há {{count}} horas",
      days_one: "há {{count}} dia",
      days_other: "há {{count}} dias",
    },

    menu: {
      label: "Painéis",
      aria: "Mais painéis do turno",
      summary: "Resumo do turno",
      outlook: "Previsão das próximas horas",
      learnings: "Aprendizados e playbooks",
      autonomy: "O que a ALI pode fazer",
      audit: "Histórico e auditoria",
      menuEngineering: "Engenharia de cardápio",
      benchmark: "Comparar unidades",
      diagnostics: "Diagnóstico da IA",
    },

    ask: {
      label: "Pergunte à ALI",
      placeholder: "Pergunte qualquer coisa sobre o turno…",
      open: "Perguntar à ALI",
      send: "Perguntar",
      preparing: "Preparando a conversa…",
      prep1: "O que falta preparar?",
      prep2: "Algum item corre risco de faltar hoje?",
      prep3: "A escala está adequada?",
      live1: "Onde está o maior gargalo?",
      live2: "Alguma mesa está em risco?",
      live3: "Vale pausar o delivery?",
      close1: "O que saiu do padrão hoje?",
      close2: "Quais decisões funcionaram?",
      close3: "Monte o resumo para o proprietário.",
    },

    state: {
      controlled: "Sob controle",
      attention: "Atenção",
      critical: "Crítico",
      unknown: "Dados desatualizados",
      limited: "ALI em modo limitado",
      unreadable: "Sem leitura",
      reading: "Lendo o restaurante",
      closed: "Turno fechado",
      controlledSentence:
        "Movimento dentro do esperado. Nenhuma decisão aguardando você neste momento.",
      quietSentence:
        "Turno aberto e ainda sem movimento. A ALI começa a comparar os sinais assim que os primeiros pedidos entrarem.",
      attentionSentence_one:
        "A operação está de pé, com {{count}} ponto aguardando sua decisão.",
      attentionSentence_other:
        "A operação está de pé, com {{count}} pontos aguardando sua decisão.",
      criticalSentence_one:
        "{{count}} situação exige decisão agora. O resto da operação continua sendo acompanhado.",
      criticalSentence_other:
        "{{count}} situações exigem decisão agora. O resto da operação continua sendo acompanhado.",
      staleSentence:
        "A última leitura completa foi {{ago}}. As recomendações automáticas estão pausadas até a sincronização voltar.",
      limitedSentence:
        "O monitoramento básico continua funcionando. Perguntas, previsões avançadas e novas recomendações estão temporariamente pausadas.",
      closedSentence:
        "Nenhum turno aberto agora. A ALI acompanha o sistema, mas não tem operação para comparar.",
      prepSentence:
        "Antes da abertura. A ALI está conferindo estoque, reservas e escala para o turno que vem.",
      readingSentence:
        "A ALI ainda está lendo salão, cozinha e caixa. O estado do turno aparece assim que a primeira leitura terminar.",
      unreachableSentence:
        "Não foi possível ler o restaurante agora. Nenhum número desta tela é medição até a leitura voltar — confira o salão e a cozinha diretamente.",
      offlineSentence:
        "Este aparelho está sem conexão. A leitura volta sozinha assim que a rede retornar.",
      forbiddenSentence:
        "Este acesso não tem permissão para ler o salão ou a cozinha, então o estado do turno não pode ser afirmado.",
      openSummary: "Ver resumo do turno",
      openShift: "Abrir turno",
    },

    outlook: {
      title: "Próximos 90 minutos",
      open: "Abrir previsão completa",
      openShort: "Ver previsão",
      calm: "Nenhuma pressão de ocupação prevista para a próxima hora e meia.",
      pressure:
        "Pico moderado previsto em {{minutes}} minutos, ainda dentro da capacidade.",
      overCapacity:
        "A procura deve encostar na capacidade do salão daqui a {{minutes}} minutos.",
      staffing:
        "No pico (daqui a {{minutes}} min) o plano sugere {{waiters}} pessoas no salão e {{kitchen}} na cozinha.",
      basis:
        "Baseado em {{sessions}} atendimentos dos últimos {{days}} dias desta unidade.",
      noBasis: "O perfil histórico desta unidade ainda está sendo formado.",
      empty:
        "Ainda não há histórico suficiente para prever as próximas horas desta unidade.",
      emptyTitle: "Previsão ainda indisponível",
      emptyBody:
        "A ALI não estima ocupação sem histórico suficiente desta unidade.",
      tableCaption: "Procura prevista por janela",
      now: "agora",
      capacityLine_one: "capacidade · {{count}} mesa",
      capacityLine_other: "capacidade · {{count}} mesas",
      when: "Daqui a",
      demand: "Mesas previstas",
      capacity: "Capacidade",
      free: "Livres",
      departures: "Saídas",
    },

    live: {
      title: "Operação ao vivo",
      needsAction: "precisa de ação",
    },

    domain: {
      unconfirmed: "Leitura não confirmada",
      noReading: "—",
      noData: "Sem leitura disponível",
      minutes: "{{minutes}} min",
      genericBody:
        "Os números acima vêm da leitura ao vivo. Para agir sobre eles, use a tela da área correspondente.",
      salon: {
        label: "Salão",
        detail: "{{guests}} pessoas em {{seats}} lugares",
        asUsual: "Na média das horas de turno observadas",
        vsUsual_one:
          "{{delta}} mesa a acima da média das horas de turno observadas",
        vsUsual_other:
          "{{delta}} mesas a acima da média das horas de turno observadas",
        belowUsual_one:
          "{{delta}} mesa a abaixo da média das horas de turno observadas",
        belowUsual_other:
          "{{delta}} mesas a abaixo da média das horas de turno observadas",
      },
      kitchen: {
        label: "Cozinha e bar",
        detail_one:
          "Em preparo agora · {{withTarget}} com meta, {{withoutTarget}} sem meta",
        detail_other:
          "Em preparo agora · {{withTarget}} com meta, {{withoutTarget}} sem meta",
        idle: "Nenhum item na bancada",
        above: "{{delta}} min acima da meta dos {{count}} tickets com meta",
        within: "Média dentro da meta · {{count}} tickets com meta",
        queue: "Na fila",
        making: "Em preparo",
        ready: "Prontos",
        none: "Nada aqui neste momento.",
      },
      orders: {
        active: "Ativos, incluindo prontos",
        label: "Pedidos",
        rate: "{{count}} na última hora",
      },
      delivery: {
        label: "Delivery",
        detail_one: "{{count}} entregue hoje",
        detail_other: "{{count}} entregues hoje",
        late_one: "{{count}} entrega atrasada",
        late_other: "{{count}} entregas atrasadas",
        lateBody_one:
          "{{count}} entrega passou do prazo. O painel de Rotas & Entregas mostra onde cada uma está.",
        lateBody_other:
          "{{count}} entregas passaram do prazo. O painel de Rotas & Entregas mostra onde cada uma está.",
        okBody: "Nenhuma entrega fora do prazo neste momento.",
      },
      stock: {
        label: "Estoque",
        detail: "de {{total}} itens acompanhados",
        rupture: "{{count}} pode acabar hoje",
      },
      team: {
        basis:
          "Previsão {{at}} · 1 por {{waiters}}/{{kitchen}} mesas · presença não medida",
        label: "Equipe sugerida",
        detail: "Estimativa: {{waiters}} salão, {{kitchen}} cozinha",
        peak: "O pico em {{minutes}} min pede {{waiters}} no salão",
        enough: "Necessidade estimada no pico",
        salon: "Salão",
        kitchen: "Cozinha",
      },
      cash: {
        label: "Caixa",
        detail_one: "{{count}} mesa aguardando pagamento",
        detail_other: "{{count}} mesas aguardando pagamento",
        vsAverage: "{{delta}}% em relação à média dos turnos",
      },
    },

    priority: {
      title: "Prioridade agora",
      why: "Como chegamos a isso",
      whyShort: "Por quê?",
      count_one: "{{count}} decisão",
      count_other: "{{count}} decisões",
      blocked: "Sem permissão",
      notNow: "Não agora",
      openTable: "Abrir a mesa",
      clear: "Nada aguardando você agora",
      clearBody:
        "A ALI continua acompanhando salão, cozinha e caixa, e só interrompe quando houver motivo verificável.",
      criticalBriefing: "A ALI encontrou algo que precisa da sua leitura",
    },

    queue: {
      title: "Fila de decisões",
      empty:
        "Nenhuma outra decisão na fila. Tudo o que precisava de uma pessoa já passou por aqui.",
    },

    bucket: {
      now: "Importante agora",
      soon: "Próximos 30 minutos",
      watch: "Apenas acompanhar",
    },

    results: {
      title: "Resultados recentes",
      empty:
        "Nenhuma ação foi aplicada ainda neste período. Quando uma for, o resultado dela aparece aqui.",
      genericAction: "Ação registrada",
      resolved:
        "Aprovada por {{actor}} · a situação normalizou em {{minutes}} min.",
      pending:
        "Aprovada por {{actor}} · a ALI ainda está observando o desfecho.",
      openImpact: "Ver o impacto medido",
    },

    /*
     * O ROTULO DO BOTAO DESCREVE A ACAO. "Aceitar recomendação" nao dizia o
     * que ia mudar, em que area, por quanto tempo, nem se dava para voltar.
     */
    /*
     * "shift.action.*" MUDOU PARA O NUCLEO ("locales/pt-BR.ts").
     *
     * O rotulo concreto de cada acao e usado em DUAS rotas — o Comando do
     * turno e o cartao de acoes do mapa do salao — e esta parte do catalogo so
     * viaja com a rota de IA. Deixado aqui, o salao renderizava a chave crua.
     * Vocabulario compartilhado por rotas mora no nucleo; o resto do "shift"
     * continua aqui, atras da fronteira lazy.
     */

    /*
     * CONSEQUENCIA: lida do executor no servidor, nao escrita de imaginacao.
     * Cada frase corresponde ao que `action.service.ts` faz de fato.
     */
    consequence: {
      requestBill:
        "A conta passa a aguardar pagamento e o salão é avisado. Nenhum valor é cobrado agora — o pagamento continua sendo lançado por uma pessoa no caixa.",
      markClean:
        "A mesa fica livre para receber novos clientes. Nenhuma conta é fechada por isso e o status pode ser mudado de novo no mapa do salão.",
      prioritize:
        "O pedido sobe na fila da cozinha. Nenhum outro pedido é cancelado e a ordem pode ser mudada de novo.",
      pauseItem:
        "O item deixa de aceitar novos pedidos, inclusive no delivery. Pedidos já em andamento não mudam e você pode reativar a qualquer momento.",
      purchaseDraft:
        "Cria um rascunho de compra para conferência. Nada é comprado e nenhum fornecedor é acionado.",
      briefing:
        "Registra a sua resposta para a ALI aprender. Nenhuma alteração é feita na operação.",
      nudge:
        "Nada é alterado: este item existe para você olhar e decidir fora da ALI.",
      generic: "A ALI aplica a ação e registra quem aprovou.",
    },

    confirm: {
      cancel: "Agora não",
      reversible: "Você pode desfazer isso depois.",
      irreversible: "Isto não se desfaz com um clique.",
      unknownRevert: "A ALI não sabe dizer se esta ação se desfaz.",
    },

    confidence: {
      high: "Confiança alta",
      medium: "Confiança média",
      low: "Confiança baixa",
      unknown: "Confiança não calculada",
      fromLadder:
        "Autonomia atual desta ação: {{level}}. A ALI aprendeu isso com o histórico de aprovações.",
      noLadder:
        "Ainda não há histórico suficiente desta ação para calibrar a confiança.",
      briefing:
        "Vinda da leitura do turno; a ALI não calcula confiança para texto livre.",
      nudge: "Regra determinística da unidade, sem estimativa de confiança.",
    },

    /*
     * IMPACTO: so afirma o que foi OBSERVADO. `notMeasured` existe para a tela
     * nunca prometer "evita de 3 a 5 atrasos" quando ninguem mediu isso.
     */
    impact: {
      measuredMoney:
        "Nas últimas {{resolved}} vezes deste tipo, a situação se resolveu em {{minutes}} min em média, com {{money}} recuperados.",
      measuredTime:
        "Nas últimas {{resolved}} vezes deste tipo, a situação se resolveu em {{minutes}} min em média.",
      resolutionRate:
        "{{resolved}} de {{observed}} situações deste tipo se resolveram depois da ação.",
      notMeasured:
        "O efeito deste tipo de ação ainda não foi medido aqui. A ALI vai registrar o resultado desta vez.",
      briefing:
        "Esta é uma leitura, não uma ação automática: nada muda no sistema até você decidir o que fazer.",
      nudge:
        "Aviso da política de alertas da unidade. A ALI não propõe execução automática aqui.",
    },

    evidence: {
      kitchenOverdue: "Pedidos acima do tempo",
      openTables: "Mesas abertas",
      occupancy: "Ocupação do salão",
      reference: "Referência",
    },

    window: { until: "Vale até {{time}}" },
    blocked: {
      permission:
        "Seu perfil não pode executar esta ação. Peça a quem tem permissão.",
    },

    /* Os agentes descem para a explicacao: eles justificam, nao decoram. */
    trail: {
      whatHappens: "O que acontece se você aprovar",
      dataUsed: "Dados usados",
      empty:
        "Este item veio de uma regra fixa da unidade, sem cadeia de raciocínio para mostrar.",
      caveat:
        "A ALI mostra evidência, regra e contexto — não o raciocínio interno bruto do modelo.",
      observed:
        "A ALI leu {{tables}} mesas abertas e {{orders}} pedidos ativos nesta leitura.",
      predicted:
        "A previsão aponta pressão de ocupação em {{minutes}} minutos.",
      validatedAllowed:
        "A ação está dentro das regras da unidade e do seu nível de permissão.",
      validatedBlocked:
        "A ação está dentro das regras da unidade, mas o seu perfil não pode executá-la.",
      briefingObserved: "Leitura do turno com {{count}} evidências reunidas.",
      briefingValidation:
        "Nenhuma ação automática foi liberada para esta leitura.",
      role: {
        observation: "Observação",
        prediction: "Previsão",
        recommendation: "Recomendação",
        validation: "Validação",
      },
      agent: {
        sentinela: "Sentinela",
        oraculo: "Oráculo",
        estrategista: "Estrategista",
        zelador: "Zelador",
      },
    },

    autonomy: {
      subtitle:
        "Quatro níveis por área, com a regra de cada um e quem segura o quê.",
      scaleAria: "Escala de autonomia",
      running: "Automação ativa",
      runningBody:
        "As áreas marcadas como “Executar” seguem sozinhas dentro das regras. Você pode parar tudo de uma vez.",
      stopped: "Automação pausada",
      stoppedBody:
        "Nenhuma ação segue sozinha desde {{time}}. A ALI continua observando e recomendando.",
      stop: "Pausar toda automação",
      resume: "Retomar automação",
      inFlight: "{{count}} ação em execução neste momento.",
      readOnly:
        "Você pode ver estas regras, mas só quem administra a unidade pode alterá-las.",
      ceiling: {
        off: "A IA está desligada neste ambiente por decisão de release: nada aqui age, mesmo com a chave ligada. Não é uma permissão sua que falta.",
        shadow:
          "A IA está em modo sombra neste ambiente: ela observa e registra, mas não age nem recomenda. Estas chaves só passam a valer quando o modo subir.",
        readOnly:
          "A IA está em modo só-leitura neste ambiente: ela observa e recomenda, mas nenhuma ação segue sozinha, mesmo com a chave ligada. É o teto de release, não uma permissão sua.",
      },
      toggleLabel: "Deixar seguir sozinha",
      heldBySwitch:
        "Esta ação já tem histórico para seguir sozinha, mas a chave está desligada — ela vai continuar esperando aprovação.",
      needsHistory:
        "Precisa de {{missing}} aprovação manual para poder seguir sozinha ({{done}} de {{needed}} até agora).",
      noReason: "Sem histórico suficiente para explicar este nível ainda.",
      emptyAreas:
        "Nenhuma área com autonomia configurada nesta unidade. Tudo depende de uma pessoa.",
      interrupt: "Quando a ALI pode te interromper",
      history: "Últimas mudanças de autonomia",
      transition: "{{label}}: {{from}} → {{to}}",
      whoChanged: "Ver quem alterou, no histórico e auditoria",
      level: {
        observe: "Observar",
        suggest: "Recomendar",
        prepare: "Preparar",
        execute: "Executar dentro das regras",
      },
      meaning: {
        observe:
          "A ALI apenas acompanha e registra. Não sugere nada nesta área.",
        suggest:
          "A ALI avisa quando vê algo, mas não deixa nada pronto para aplicar.",
        prepare:
          "A ALI monta a ação, mostra o que vai mudar e espera a sua aprovação.",
        execute:
          "Ações reversíveis já autorizadas seguem sozinhas. Tudo fica registrado e pode ser revertido.",
      },
    },

    learn: {
      subtitle: "O que a ALI observou nesta unidade e com que base.",
      patterns: "O que se repete nesta unidade",
      basis:
        "Baseado em {{sample}} ocasiões parecidas · visto {{seen}} vezes entre {{first}} e {{last}}.",
      recurring: "Padrão recorrente",
      detected: "Observado uma vez",
      noPatterns:
        "Ainda não há turnos suficientes para a ALI afirmar que algo se repete aqui.",
      caveat:
        "Estes são padrões observados, não causas comprovadas. Duas coisas acontecerem juntas não significa que uma causou a outra.",
      works: "O que costuma funcionar",
      kind: "Tipo de sugestão",
      context: "Contexto",
      rate: "Deu certo",
      sample: "Amostra",
      association:
        "Quando “{{kind}}” foi aceita em {{bucket}}, a situação se resolveu {{uplift}} pontos mais vezes do que quando não foi ({{sample}} casos).",
      feedback: "O que a sua resposta já mudou",
      feedbackBasis:
        "{{feedbacks}} respostas suas em {{days}} dias, sobre {{decisions}} decisões.",
      noAdjust:
        "Nenhum ajuste ainda: a ALI precisa de mais respostas suas para mudar o que sugere.",
      impact: "Impacto medido",
      impactBasis:
        "Em {{days}} dias, {{resolved}} de {{observed}} situações acompanhadas se resolveram depois de uma ação.",
      minutesSaved: "minutos economizados",
      moneyRecovered: "em risco recuperado",
    },

    /* O erro cru do provedor mora aqui, longe de quem esta operando. */
    diag: {
      subtitle:
        "Estado técnico, custo e calibragem. Nada disso interrompe quem está operando.",
      engine: "Motor de linguagem",
      engineOk: "Conectado e respondendo.",
      engineDown:
        "Indisponível. As recomendações estão vindo das regras determinísticas.",
      configured: "Chave configurada",
      reasonCode: "Código do motivo",
      since: "Nesse estado desde",
      lastRead: "Última leitura da operação",
      realtime: "Tempo real",
      socketOn: "conectado por evento",
      socketOff: "sem socket, atualizando por tempo",
      yes: "sim",
      no: "não",
      unknown: "não informado",
      cost: "Custo da IA",
      costNote: "Referente a {{date}}.",
      costDay: "gasto no dia",
      calls: "chamadas ao provedor",
      cache: "aproveitamento de cache",
      trust: "Onde a ALI acerta e onde ela é cega",
      noSample: "sem amostra",
      gaps: "O que ela não consegue ver",
    },

    audit: {
      subtitle: "A trilha completa, na ordem em que aconteceu.",
      signals: "Sinais monitorados",
      timeline: "O que aconteceu",
      by: "por {{actor}}",
      empty: "Nenhum episódio registrado neste período.",
      council: "Deliberação da ALI",
      councilEmpty: "Nenhuma deliberação registrada ainda.",
      councilLoading: "Deliberando…",
      deliberate: "Deliberar de novo",
    },

    summary: {
      refresh: "Atualizar resumo",
      refreshing: "Atualizando…",
      loading: "Montando o resumo do turno…",
      empty: "Ainda não há resumo para este período.",
    },

    drawer: { close: "Fechar painel" },
  },
};

export default ptBRBrain;
export type BrainResource = typeof ptBRBrain;
