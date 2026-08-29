/**
 * Parte "platform" do catalogo pt-BR. Vive fora do nucleo porque so aparece
 * atras de uma unica fronteira lazy — quem nunca abre essa tela nunca baixa
 * estas linhas. Quem carrega a rota carrega a parte junto (ensureLocalePart),
 * entao nenhum componente chega a renderizar com chave crua.
 */
const ptBRPlatform = {
  platformPage: {
    common: {
      cancel: "Cancelar",
      close: "Fechar",
      refresh: "Atualizar",
      refreshing: "Atualizando",
      retry: "Tentar novamente",
      reqsPerSec: "req/s",
    },
    dlq: {
      title: "Resolução operacional da DLQ",
      groups_one: "{{count}} grupo",
      groups_other: "{{count}} grupos",
      description:
        "Falhas terminais agrupadas por identidade sanitizada. Descartar não reexecuta efeitos e preserva journal e auditoria permanentes.",
      loading: "Consultando a fila protegida…",
      schemaUnavailable: "schema indisponível",
      timeUnavailable: "Horário indisponível",
      resolutionError: "Não foi possível concluir a resolução da DLQ.",
      categories: {
        deploymentVersionSkew:
          "Incompatibilidade temporária de versões no deploy",
        obsoleteJob: "Job obsoleto após mudança operacional",
        invalidLegacyEnvelope: "Envelope legado inválido",
        operatorConfirmedNoReplay: "Operador confirmou que não deve reexecutar",
      },
      errors: {
        envelopeWithoutIdentity: "Envelope sem identidade válida.",
        previewIncomplete: "Preview autoritativo incompleto.",
      },
      notice: {
        alreadyResolved:
          "A decisão já estava concluída; o fence e a ausência dos artefatos foram revalidados.",
        resolved:
          "{{envelopes}} envelope(s) e {{failures}} falha(s) fonte foram resolvidos com auditoria.",
      },
      empty: {
        title: "DLQ vazia",
        description: "Nenhuma falha terminal aguarda decisão do operador.",
      },
      row: {
        invalidEnvelope: "Envelope inválido",
        envelopes_one: "{{count}} envelope",
        envelopes_other: "{{count}} envelopes",
        attempts_one: "{{count}} tentativa",
        attempts_other: "{{count}} tentativas",
        attemptsUnknown: "— tentativas",
        errorSummary: "erro {{type}} · {{fingerprint}}",
        resolve: "Resolver grupo",
      },
      // Veredito do classificador — as MESMAS 7 regras que a campanha de
      // drenagem usa, calculadas no servidor. A tela só traduz o resultado.
      verdict: {
        replaySafe: "Reprocessável",
        expired: "Expirado",
        poison: "Irreprocessável",
        actions: {
          redrive: "recomendado: reprocessar",
          discard: "recomendado: descartar",
          quarantine: "recomendado: decisão humana",
        },
        horizon:
          "Régua do veredito: slot expira em {{slotHours}}h; tick expira em {{replayDays}} dias.",
      },
      preview: {
        killSwitchOff:
          "O kill switch de descarte está desligado. Nenhuma confirmação será enviada enquanto ele permanecer assim.",
        redriveKillSwitchOff:
          "O kill switch de reprocessamento está desligado. Nenhuma confirmação será enviada enquanto ele permanecer assim.",
        job: "Job",
        sanitizedRef: "Referência sanitizada",
        confirmedScope: "Escopo confirmado",
        scopeSummary: "{{envelopes}} envelope(s) + {{failures}} falha(s) fonte",
        attempts: "Tentativas",
        versions: "Versões",
        scopeRevision: "Revisão do escopo",
        confirmationCode: "Código de confirmação",
      },
      modal: {
        title: "Resolver grupo da DLQ",
        subtitle:
          "Ação terminal protegida por superadmin, MFA e escopo congelado",
        confirming: "Registrando resolução…",
        confirm: "Descartar com auditoria",
        confirmRedrive: "Reprocessar com auditoria",
        actionLabel: "Ação sobre o grupo",
        actionRedrive: "Reprocessar (redrive)",
        actionDiscard: "Descartar sem replay",
        actionHint: "Classificador {{action}}.",
        categoryHint: "Categoria sugerida pelo classificador: {{category}}.",
        calculatingScope: "Calculando o escopo autoritativo…",
        scopeWarning:
          "O número acima vem diretamente do backend. Se o grupo mudar antes do envio, a operação será recusada sem remover nada.",
        categoryLabel: "Categoria operacional",
        categoryPlaceholder: "Selecione a causa comprovada",
        reasonLabel: "Motivo auditável",
        reasonPlaceholder:
          "Ex.: incompatibilidade de versão durante o deploy, sem falhas após a atualização do worker.",
        reasonHint: "{{count}}/200 caracteres",
        confirmationLabel: "Confirmação exata",
        confirmationHint: "Digite exatamente: {{code}}",
        confirmationWaiting: "Aguarde o preview autoritativo.",
      },
    },
    tenant: {
      closeForm: "Fechar {{title}}",
      // Painel do SUPER-ADMIN: aqui o degrau da régua é informação útil, então
      // ele aparece. Na tela do dono do restaurante, não — lá o que importa é
      // o que ele perde, e não em que degrau está.
      subscriptionStatus: {
        trial: "Trial",
        active: "Ativo",
        pastDue: "Em atraso (D+1)",
        limited: "Limitada (D+15)",
        suspensionScheduled: "Suspensão agendada (D+25)",
        suspended: "Suspenso (D+30)",
        cancelled: "Cancelado",
      },
      runStatus: {
        notStarted: "Não iniciada",
        inProgress: "Em andamento",
        blocked: "Bloqueada",
        ready: "Pronta",
        completed: "Concluída",
        cancelled: "Cancelada",
      },
      plan: {
        loading: "Carregando plano e consumo…",
        loadError: "O contrato comercial não pôde ser consultado.",
        kicker: "Comercial",
        title: "Plano e consumo do tenant",
        adminActionsAria: "Administração comercial",
        assign: "Atribuir plano",
        reactivate: "Reativar acesso",
        changeStatus: "Alterar status",
        newOverride: "Novo override",
        mfaNote: "Alterações exigem step-up MFA e são auditadas no backend.",
        catalogUnavailable:
          "Catálogo de planos indisponível; atribuição bloqueada.",
        actionError: "A alteração comercial não pôde ser concluída.",
        confirmAssign:
          "Atribuir {{plan}} ({{code}} v{{version}}) como {{status}} ao tenant {{tenant}}? A assinatura efetiva anterior será cancelada.",
        planLabel: "Plano",
        versionLabel: "Versão",
        statusLabel: "Status",
        select: "Selecione",
        statusActive: "Ativo",
        statusTrial: "Trial",
        startLabel: "Início",
        periodEndLabel: "Fim do período",
        trialEndLabel: "Fim do trial",
        assigning: "Atribuindo…",
        confirmAssignCta: "Confirmar atribuição",
        confirmStatusChange:
          "Alterar o status do plano {{plan}} do tenant {{tenant}} de {{from}} para {{to}}?",
        newStatusLabel: "Novo status",
        graceEndLabel: "Fim da carência",
        updating: "Atualizando…",
        confirmChangeCta: "Confirmar alteração",
        confirmGrantOverride:
          "Conceder override {{capability}} ({{change}}) ao tenant {{tenant}}? Motivo: {{reason}}",
        capabilityLabel: "Capability",
        availabilityLabel: "Disponibilidade",
        unchanged: "Não alterar",
        enable: "Habilitar",
        disable: "Desabilitar",
        optionalLimitLabel: "Limite opcional",
        optionalExpiryLabel: "Expiração opcional",
        reasonLabel: "Motivo auditável",
        granting: "Concedendo…",
        confirmOverrideCta: "Confirmar override",
        reactivateNote:
          "Reativar devolve o acesso de verdade: grava status ativo E um período cobrindo agora. Nenhum dado da conta é tocado e nada é recriado quando a assinatura ainda existe.",
        reactivateUntilLabel: "Acesso liberado até",
        reactivateReasonLabel: "Motivo auditável (opcional)",
        reactivating: "Reativando…",
        confirmReactivateCta: "Confirmar reativação",
        confirmReactivate:
          "Devolver acesso ao tenant {{tenant}} (plano {{plan}}) até {{until}}?",
        confirmReactivateNew:
          "A assinatura de {{tenant}} está cancelada. Reativar abre uma assinatura NOVA no plano {{plan}}, com acesso até {{until}}; a anterior fica como histórico. Confirmar?",
        reactivateDone: "Acesso devolvido.",
        reactivateDoneBody: "O tenant voltou a ter acesso até {{until}}.",
        reactivateCreatedBody:
          "Assinatura nova aberta no mesmo plano, com acesso até {{until}}. A anterior ficou como histórico.",
        reactivateNoop: "Nada foi alterado.",
        reactivateNoopBody:
          "O acesso já estava liberado até {{until}}; nenhuma escrita foi feita.",
        reactivateStillBlocked: "A reativação não devolveu acesso.",
        reactivateStillBlockedBody:
          "O servidor respondeu, mas a conta continua sem acesso. Não avise o cliente ainda: atualize o painel e verifique o estado da assinatura.",
        dismissOutcome: "Dispensar o resultado da reativação",
        effectivePlan: "Plano efetivo",
        contractedPlan: "Plano contratado (sem acesso)",
        noSubscriptionTitle: "Sem assinatura efetiva",
        noSubscriptionBody:
          "Esta conta não tem nenhuma assinatura registrada — nem suspensa, nem cancelada. Use “Atribuir plano” para abrir a primeira.",
        noCapabilities: "Nenhuma capacidade vinculada ao plano.",
        overridesTitle: "Overrides ativos",
        enabledInherited: "enabled herdado",
        enabled: "habilitado",
        disabled: "desabilitado",
        limit: "limite {{value}}",
        revoke: "Revogar",
        confirmRevoke: "Revogar override {{capability}} do tenant {{tenant}}?",
        footer:
          "Uso agregado no tenant, não por filial. Reservas ativas são exibidas separadamente.",
      },
      onboarding: {
        loading: "Carregando implantações…",
        loadError: "As implantações não puderam ser consultadas.",
        kicker: "Implantação",
        title: "Onboarding por escopo",
        emptyTitle: "Nenhum onboarding iniciado",
        emptyBody: "O cliente ainda não criou uma jornada persistida.",
        branchScope: "Filial {{id}}",
        tenantScope: "Escopo do tenant",
        stepsCount: "{{complete}}/{{total}} etapas",
        progressAria: "Progresso do onboarding",
      },
      integrations: {
        loading: "Carregando integrações…",
        loadError: "A saúde das integrações não pôde ser consultada.",
        kickerQuality: "Qualidade de dados",
        kickerGateway: "Integration Gateway",
        titleDetailed: "Saúde e reconciliação",
        title: "Conexões por filial",
        summaryAria: "Resumo das integrações",
        metricBranches: "Filiais integradas",
        metricConnections: "Conexões",
        metricOpenIssues: "Pendências abertas",
        emptyTitle: "Nenhuma conexão configurada",
        emptyBody: "O endpoint retornou zero filiais com integração.",
        // Desligado por decisão de release não é falha de carregamento: o
        // guard responde 404 de propósito, e "Repetir" nunca funcionaria.
        unavailable: "Integrações desligadas neste release",
        unavailableBody:
          "A capability INTEGRATION_WRITES_ENABLED está desativada nesta versão. Nada falhou: não há dado de integração a consultar até que ela seja liberada.",
        branch: "Filial {{id}}",
        connections_one: "{{count}} conexão",
        connections_other: "{{count}} conexões",
        footer:
          "Somente leitura. Credenciais, configuração e ações permanecem no contexto autenticado do tenant.",
        records: "Registros",
        openIssues: "Pendências",
        lastSync: "Último sync",
        never: "nunca",
        readLabel: "Leitura",
        stale: "desatualizada",
        fresh: "recente",
      },
      impact: {
        kicker: "Impacto",
        title: "Métricas não são agregadas no superadmin",
        body: "O cockpit exige contexto de tenant e filial para preservar isolamento e definição da janela. Use “Entrar como” no Resumo para abrir a leitura operacional correta.",
        note: "Nenhum número foi inferido ou misturado entre filiais.",
      },
    },
    accounts: {
      tabs: {
        summary: "Resumo",
        plan: "Plano",
        onboarding: "Onboarding",
        integrations: "Integrações",
        dataHealth: "Qualidade",
        impact: "Impacto",
      },
      errors: {
        provision: "Não foi possível criar a conta.",
        resetPassword: "Falha ao emitir o link de recuperação.",
        updateEmail: "Falha ao trocar e-mail.",
        impersonate: "Falha ao impersonar.",
        tenantLoad: "Não foi possível carregar o cliente.",
        // Falha de leitura tem texto PRÓPRIO: reaproveitar o estado vazio
        // fazia a plataforma negar a existência dos clientes que pagam.
        tenantsLoad: "Não foi possível ler a carteira de clientes.",
        overviewLoad: "Não foi possível ler os indicadores da plataforma.",
        supportAuthorization:
          "Ticket, motivo e consentimento são obrigatórios.",
      },
      copied: "Copiado",
      copyFailed:
        "O navegador bloqueou a cópia. Selecione o link acima e copie manualmente — ele não será exibido de novo.",
      passwordReset:
        "Link de recuperação emitido. Compartilhe-o somente com o titular.",
      emailUpdated: "E-mail atualizado.",
      denied: {
        title: "Área restrita",
        body: "Somente o super-admin da plataforma acessa o centro de comando.",
        back: "Voltar ao sistema",
      },
      backToSystem: "Voltar ao sistema",
      kicker: "Centro de comando · Plataforma",
      title: "Operação da plataforma",
      region: "PRODUÇÃO · sa-east-1",
      streamConnected: "Conectado ao stream",
      offline: "Offline",
      superAdminFallback: "Super Admin",
      kpis: {
        clients: "Clientes",
        clientsSub: "contas ativas isoladas",
        users: "Usuários",
        usersSub: "em todas as contas",
        branches: "Filiais",
        branchesSub: "unidades provisionadas",
        openSessions: "Sessões abertas",
        openSessionsSub: "operando agora",
        openRegisters: "Caixas abertos",
        openRegistersSub: "com movimento",
        throughput: "Throughput",
      },
      monitor: {
        liveActivity: "Atividade ao vivo",
        sub: "Cada requisição percorre a sinapse do núcleo até o cliente",
        exploreTitle: "Explorar o universo dos clientes em 3D",
        explore: "Explorar universo",
        peakAvg: "pico {{peak}} · média {{avg}}",
        coreTag: "núcleo · plataforma",
        logTitle: "Log de requisições",
        logCount: "{{count}} eventos · ao vivo",
        logEmpty: "Aguardando atividade dos clientes…",
      },
      clients: {
        title: "Clientes",
        accounts_one: "{{count}} conta",
        accounts_other: "{{count}} contas",
        byActivity: "por atividade",
        emptyTitle: "Nenhuma conta ainda",
        emptyBody: "Provisione o primeiro cliente abaixo.",
        meta: "{{slug}} · {{users}}u · {{branches}}f",
        reqs: "reqs",
      },
      provision: {
        title: "Provisionar novo cliente",
        sub: "Cria uma conta isolada com filial e dono iniciais.",
        nameLabel: "Nome da conta / restaurante",
        namePlaceholder: "Ex.: Bar do Zé",
        branchLabel: "Filial inicial",
        branchPlaceholder: "Matriz",
        ownerNameLabel: "Nome do dono",
        ownerNamePlaceholder: "Nome completo",
        emailLabel: "E-mail de acesso",
        emailPlaceholder: "dono@conta.com",
        created: "Conta criada: {{name}}",
        // Replay do mesmo run: a conta já existia e foi recuperada, não criada
        // de novo. Dizer "criada" faria o operador acreditar em duas contas.
        recovered: "Conta recuperada: {{name}}",
        inviteReady: "Convite de uso único válido até {{date}}.",
        noInviteNeeded:
          "O dono desta conta já definiu a senha — não há convite novo a emitir. Use o link de recuperação no painel do cliente, se ele precisar de acesso.",
        copyInvite: "Copiar convite",
        // A falha do POST não prova que nada foi criado: o servidor commita até
        // depois de o cliente desistir. Reconsultar o run é a leitura honesta.
        runPending:
          "Esta tentativa pode ter sido concluída no servidor depois do erro (run {{id}}).",
        runCheck: "Verificar o que foi criado",
        runChecking: "Verificando…",
        runFound:
          "A conta {{name}} ({{email}}) EXISTE: a tentativa foi concluída no servidor. Provisione de novo com os mesmos dados para reemitir o convite, ou desfaça o run.",
        runMissing:
          "Nada foi criado por esta tentativa. Pode provisionar de novo com segurança.",
        provisioning: "Provisionando…",
        cta: "Provisionar cliente",
        note: "O dono define a própria senha por um convite de uso único. Ação auditada.",
      },
      isolation: {
        title: "Isolamento",
        ownData: "Dados, mesas, produtos e usuários próprios",
        noCrossing: "Nenhum dado cruza entre contas",
        audited: "Acesso de plataforma sempre auditado",
      },
      universeLoading: "Carregando universo…",
      drawer: {
        kicker: "Cliente",
        tabsAria: "Seções do cliente",
        loadingDetails: "Carregando detalhes…",
        statUsers: "Usuários",
        statBranches: "Filiais",
        statOpenSessions: "Sessões abertas",
        statOpenRegisters: "Caixas abertos",
        usersTitle: "Usuários · poderes de admin",
        noRole: "sem cargo",
        impersonateConfirm:
          "Entrar como {{name}} ({{email}})? Sua sessão de super-admin será substituída.",
        supportTicketPrompt: "Informe o ticket de suporte autorizado:",
        supportReasonPrompt:
          "Descreva o motivo operacional (mínimo 12 caracteres):",
        supportConsentReferencePrompt:
          "Informe a referência do consentimento registrado:",
        supportConsentConfirm:
          "Confirmo que o titular consentiu com este acesso somente leitura.",
        impersonate: "Entrar como",
        password: "Gerar link de recuperação",
        email: "E-mail",
        resetLinkConfirm:
          "Emitir um novo link de recuperação para {{email}}? Links anteriores serão revogados.",
        copyResetLink: "Copiar link",
        save: "Salvar",
      },
    },
    universe: {
      kicker: "Universo · núcleo AGI",
      title: "Dados reais transitando pelo sistema",
      planets: "Planetas",
      crystals: "Cristais",
      nodeReqs: "{{count}} reqs",
      live: "ao vivo",
      offline: "offline",
      exit: "Sair",
      walk: "caminhar",
      space: "Espaço",
      upDown: "subir · descer",
      dragLook: "Arraste para olhar",
      scrollZoom: "Scroll para aproximar",
    },
  },
};

export default ptBRPlatform;
export type PlatformResource = typeof ptBRPlatform;
