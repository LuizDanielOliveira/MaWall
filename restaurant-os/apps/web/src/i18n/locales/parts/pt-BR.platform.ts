import commercialSubscription from "./pt-BR.commercial-subscription.ts";

/**
 * Parte "platform" do catalogo pt-BR. Vive fora do nucleo porque so aparece
 * atras de uma unica fronteira lazy — quem nunca abre essa tela nunca baixa
 * estas linhas. Quem carrega a rota carrega a parte junto (ensureLocalePart),
 * entao nenhum componente chega a renderizar com chave crua.
 */
const ptBRPlatform = {
  ...commercialSubscription,
  platformPage: {
    lifecycle: {
      title: "Estado da conta",
      subtitle:
        "Acesso administrativo, assinatura e preservação de dados são decisões distintas.",
      refresh: "Verificar estado",
      unknown: "Não foi possível confirmar o estado da conta.",
      previous:
        "Exibindo a última leitura confirmada. Atualize antes de revisar uma ação.",
      loading: "Consultando o estado da conta…",
      policy: "Política de retenção",
      changed: "Última alteração",
      reasonCurrent: "Motivo registrado",
      suspend: "Suspender acesso",
      resume: "Reativar acesso",
      deactivate: "Encerrar contrato",
      anonymize: "Anonimizar dados pessoais",
      stateActive: "Ativa",
      stateSuspended: "Suspensa",
      stateInactive: "Contrato encerrado",
      stateAnonymized: "Anonimizada",
      choose: "Revisar esta ação",
      reason: "Motivo (10–500 caracteres)",
      confirmation: "Digite a confirmação literal",
      force: "Autorizar suspensão com caixas ou mesas abertos",
      forceHelp:
        "Esta escolha não encerra atendimentos nem cancela a assinatura.",
      review: "Conferir comando",
      submit: "Confirmar ação revisada",
      cancel: "Cancelar revisão",
      invalid: "Confira o motivo e a confirmação literal.",
      blocked: "Bloqueios informados pelo servidor",
      warnings: "Avisos antes da ação",
      irreversible: "Esta ação é irreversível.",
      terminal:
        "Conta anonimizada: não existe reativação nem exclusão definitiva por esta tela.",
      preserved: "Dados preservados e fora do escopo",
      preserve: "Preservado",
      outOfScope: "Fora do escopo",
      fields: "Campos",
      legalHolds: "Retenções legais ativas",
      live: "Operação observada",
      openRegisters: "Caixas abertos",
      openSessions: "Mesas em atendimento",
      paidTickets: "Pedidos públicos pagos em análise",
      paidDeliveries: "Entregas pagas ainda não acertadas",
      usersActive: "Pessoas ativas",
      usersLocked: "Pessoas suspensas pela plataforma",
      receipt: "Resultado confirmado",
      unchanged:
        "A conta já estava nesse estado; nenhum efeito novo foi aplicado.",
      restoredUsers: "Acessos restaurados",
      lockedUsers: "Acessos suspensos",
      revokedSessions: "Sessões revogadas",
      cancelledSubscriptions: "Assinaturas canceladas",
      subscriptionNotRestored:
        "Esta ação não restaura uma assinatura cancelada.",
      affectedRows: "Registros afetados por modelo",
      reviewTarget: "Confira conta, ação e motivo antes de confirmar.",
      unavailable: "Esta ação não está disponível para o estado confirmado.",
      noReason: "Nenhum motivo registrado",
      noChange: "Nenhuma alteração registrada",
      noFields: "Nenhum campo listado",
      denied: "O acesso a esta leitura não está autorizado.",
    },
    redesign: {
      operation: "Operação",
      clients: "Clientes",
      activity: "Atividade",
      newClient: "Novo cliente",
      outbox: "Revisar mensagens",
      queue: "Revisar fila",
      platform: "Plataforma",
      skip: "Pular para o conteúdo",
      navigation: "Navegação da plataforma",
      theme: "Aparência",
      light: "Claro",
      dark: "Escuro",
      system: "Sistema",
      overview: "Visão geral",
      people: "Pessoas e acesso",
      commercial: "Comercial",
      onboarding: "Implantação",
      integrations: "Integrações",
      account: "Estado da conta",
      backClients: "Voltar aos clientes",
      notFound: "Página não encontrada",
      notFoundBody: "Escolha um destino da plataforma para continuar.",
      loading: "Carregando",
      updating: "Atualizando",
      confirmed: "Leitura confirmada",
      previousError: "Retrato anterior · falha ao atualizar",
      readError: "Leitura indisponível",
      unknown: "Não confirmado",
      search: "Buscar nome ou identificador",
      condition: "Condição",
      sort: "Ordenação",
      all: "Todos os clientes",
      review: "Precisa de revisão",
      blocked: "Acesso comercial bloqueado",
      unconfirmed: "Leitura sem confirmação atual",
      az: "Nome A–Z",
      za: "Nome Z–A",
      clearFilters: "Limpar filtros",
      filteredEmpty: "Nenhum cliente com estes filtros",
      client: "Cliente",
      plan: "Plano e assinatura",
      access: "Acesso comercial",
      expiry: "Fim da vigência",
      counts: "Filiais / pessoas",
      readings: "Leituras",
      open: "Abrir cliente",
      effective: "Permitido",
      denied: "Bloqueado",
      clientCount: "{{count}} clientes nesta leitura",
      newResults: "Há uma nova leitura disponível.",
      applyResults: "Incorporar atualização",
      portfolioScope:
        "Contas cadastradas nesta plataforma, em todos os estados.",
      operationIntro: "Confira o contexto antes de agir.",
      attention: "Assuntos para revisar",
      coverage: "Cobertura das leituras",
      commercialReview: "Revisar condições comerciais e estado das contas",
      queueReview: "Conferir o acervo e os grupos da fila",
      outboxReview: "Conferir mensagens e disponibilidade de ações",
      queueScope:
        "Acervo: {{total}} envelopes. Grupos manuais na amostra: {{groups}}.",
      partial: "Leitura parcial: a amostra não representa todo o acervo.",
      queueComplete: "Varredura concluída para este retrato.",
      noGlobalHealth:
        "As leituras têm escopos próprios. O stream não confirma a saúde de toda a operação.",
      notConsulted: "Não consultado neste contexto",
      activityScope:
        "Até 40 eventos observados nesta sessão. Sem histórico recuperável; rotas /platform ficam fora. Recusas nos guards e transações revertidas podem não gerar evento.",
      activityOffline: "Sem cobertura do stream. Tráfego desconhecido.",
      activityEmpty: "Nenhum evento recebido na janela observada.",
      observedRate: "{{count}} eventos no último segundo observado",
      eventTime: "Horário do evento",
      method: "Método",
      route: "Rota",
      status: "Estado HTTP",
      duration: "Duração",
      delivery: "Criação e entrega",
      dataStep: "Dados da conta",
      accessStep: "Acesso inicial",
      reviewStep: "Revisão",
      resultStep: "Resultado",
      next: "Continuar",
      previous: "Anterior",
      uncertain:
        "Resultado ainda não confirmado. Consulte a tentativa antes de repetir.",
      runNotFound:
        "Tentativa ainda não encontrada. Isso não confirma que a criação falhou; consulte novamente.",
      inspectConflict: "Inspecionar a tentativa indicada pelo servidor",
      conflictRun:
        "O servidor indicou outra tentativa para este e-mail: {{id}}. Confira o alvo antes de continuar.",
      deliverySent: "Convite enviado para {{recipient}}.",
      deliveryOther: "Conta confirmada. Entrega do convite: {{status}}.",
      journal: "Consultar tentativa de criação",
      runId: "Identificador da tentativa",
      reviewProvision:
        "Confira os dados. Criar a conta emite um convite e pode solicitar MFA.",
      retryExact: "Retomar a mesma tentativa",
      memoryOnly:
        "A recuperação está disponível nesta sessão; o armazenamento do navegador pode estar indisponível.",
      resetResult: "Link de {{email}}, válido até {{expires}}.",
      readOnlyRoles:
        "Os cargos exibidos são uma leitura das permissões atuais.",
      accountOperation: "Operação da conta",
      noPeople: "Nenhuma pessoa nesta leitura.",
      identityMismatch:
        "A resposta não corresponde ao alvo da tentativa. Atualize a leitura.",
    },
    commands: {
      review: "Revisar alteração",
      submitting: "Enviando a tentativa",
      uncertain: "Resultado ainda não confirmado",
      pending: "O servidor ainda está processando esta tentativa",
      retryExact: "Reenviar a mesma tentativa",
      retryWarning:
        "O servidor poderá concluir a tentativa se ela ainda não tiver sido aplicada.",
      readCurrent: "Verificar estado atual",
      readNotReceipt:
        "A leitura mostra o estado atual, mas não confirma o resultado desta tentativa.",
      blocked: "Esta tentativa exige investigação antes de outro comando.",
      conflict: "Há uma tentativa pendente para esta conta.",
      contextChanged:
        "O contexto de acesso mudou. Revise novamente antes de continuar.",
      confirmedRefreshFailed:
        "Comando confirmado; atualização do estado indisponível.",
      succeeded: "Comando confirmado",
      rejected: "Comando recusado",
      attempt: "Tentativa",
      retryAfter: "Aguarde {{seconds}} s antes de reenviar.",
      reviewRequired: "Revise os dados antes de confirmar.",
    },
    outbox: {
      stepsLabel: "Etapas da revisão de notificações",
      scopeStep: "Definir o lote",
      evidenceStep: "Conferir as provas",
      confirmationStep: "Confirmar a decisão",
      title: "Encerrar notificações antigas da outbox",
      loading: "Abrindo revisão de notificações…",
      description:
        "Informe o escopo e os IDs exatos do lote aprovado. A prévia é somente leitura; publicar esta tela ou abrir o painel não encerra notificações.",
      noEffects:
        "Somente notificações: sem movimentar dinheiro, alterar registros financeiros ou publicar mensagens no broker. Não há reenvio nem desfazer automático.",
      sessionRequired:
        "Use uma sessão administrativa direta e confirmada. Após mudança ou expiração da sessão, entre novamente ou aguarde a revalidação e confira uma nova prévia.",
      scope: "Lote e change record",
      tenant: "ID do tenant",
      branch: "ID da filial",
      eventIds: "IDs exatos dos eventos",
      eventIdsHint:
        "De 2 a 16 UUIDs únicos, em pares completos. Separe por linha, espaço ou vírgula. Nenhum evento é descoberto ou selecionado automaticamente.",
      changeRecord: "Identificador do change record aprovado",
      changeHash: "SHA-256 do arquivo aprovado",
      changeHashHint:
        "64 caracteres hexadecimais minúsculos. Guarde o arquivo aprovado em local privado; esta tela não aprova nem envia o documento.",
      reason: "Motivo aprovado (8 a 400 caracteres)",
      preview: "Conferir prévia somente leitura",
      previewing: "Conferindo lote…",
      reviewHint:
        "Compare escopo, eventos e provas com o change record. Alterar qualquer campo do lote ou do documento exige nova prévia. Não execute durante rollout misto.",
      previewFailed:
        "Não foi possível conferir o lote. Nenhuma autorização foi obtida; tente a leitura novamente.",
      refused:
        "O servidor recusou a operação. Confira o código e faça uma nova prévia antes de decidir.",
      ambiguous:
        "Não foi possível confirmar o resultado. A operação pode ter sido concluída. Preserve esta tela e repita somente a mesma tentativa para recuperar o recibo; não crie outro lote.",
      previewTitle: "Prévia do servidor — confira antes de aprovar",
      batchHash: "Hash do lote",
      eventState: "Estado: {{status}} · Tentativas: {{attempts}}",
      envelopeHash: "SHA-256 do envelope",
      proof: "Provas do estorno",
      ownerEvidence:
        "Declaração do dono (OWNER_ATTESTATION). Isto não é confirmação do PSP e não houve consulta ao provedor.",
      operatorEvidence:
        "Encerramento sem captura conferido pelo operador (OPERATOR_NO_CAPTURE).",
      pairIds: "Eventos do par",
      closure: "Encerramento publicado / hash",
      audit: "Auditoria de encerramento / hash",
      inbox: "Recibo Inbox / evento / hash / consumer",
      ownerHash: "Hash da declaração do dono",
      confirmationHint:
        "Digite exatamente a confirmação fornecida pelo servidor abaixo. Não altere o hash para contornar uma recusa.",
      confirmation: "Confirmação exata do lote",
      approval:
        "Conferi a prévia e confirmo a aprovação humana deste lote no change record informado.",
      approvalHint:
        "A prévia não substitui a aprovação do dono ou Incident Commander. A operação exige segundo fator recente; o painel solicitará a confirmação de segurança quando necessário.",
      apply: "Encerrar somente estas notificações",
      applying: "Aguardando confirmação de segurança e recibo do servidor…",
      retryHint:
        "O corpo e a chave desta tentativa estão preservados. Repita somente para obter o recibo da mesma operação.",
      attemptKey: "Chave desta tentativa:",
      retryExact: "Repetir a mesma tentativa",
      receipt: "{{count}} notificações encerradas como superadas",
      commandId: "ID do comando",
      receiptHint:
        "Guarde o recibo no change record e confira auditoria, Inbox e saúde operacional antes do próximo lote. Este recibo não comprova liquidação nem consulta ao PSP.",
    },
    common: {
      cancel: "Cancelar",
      close: "Fechar",
      refresh: "Atualizar",
      refreshing: "Atualizando",
      retry: "Tentar novamente",
      reqsPerSec: "req/s",
    },
    dlq: {
      sample:
        "{{count}} envelopes nesta consulta, limitada a {{limit}}. Não representa o total da fila.",
      readUnavailable: "A consulta da fila ainda não foi confirmada.",
      readAt: "Consulta em {{date}}",
      previousReading:
        "A atualização falhou. Exibindo a última leitura confirmada.",
      backToSample: "Voltar à consulta da fila",
      title: "Consulta da fila de falhas",
      groups_one: "{{count}} grupo",
      groups_other: "{{count}} grupos",
      description:
        "Confira os grupos e suas provas. Esta consulta mostra uma amostra; a disponibilidade de cada ação vem do servidor.",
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
        title: "Nenhum envelope nesta consulta",
        description:
          "A consulta concluída não trouxe registros. Consulte também o resumo para conhecer a cobertura da fila.",
      },
      row: {
        invalidEnvelope: "Envelope inválido",
        envelopes_one: "{{count}} envelope",
        envelopes_other: "{{count}} envelopes",
        attempts_one: "{{count}} tentativa",
        attempts_other: "{{count}} tentativas",
        attemptsUnknown: "— tentativas",
        errorSummary: "erro {{type}} · {{fingerprint}}",
        resolve: "Inspecionar grupo",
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
        commandNotReleased:
          "As ações manuais ainda não foram liberadas pelo MaWall. Você pode conferir o grupo; nenhuma alteração será enviada.",
        availabilityUnknown:
          "A disponibilidade desta ação não foi confirmada. Atualize a leitura antes de continuar.",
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
        title: "Conferência do grupo",
        subtitle:
          "Consulte o escopo, o motivo e a disponibilidade da ação antes de decidir.",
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
      read: {
        previous: "Retrato anterior",
        refreshFailed: "Não foi possível atualizar esta leitura.",
        updatedAt: "Consulta em {{date}}",
        denied: "Acesso a esta leitura não autorizado.",
      },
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
        resources: {
          window: "Janela de consumo",
          unknownSource: "Origem não informada",
          planSource: "Plano",
          usageUnavailable: "Não foi possível ler o consumo.",
          usageTitle: "Consumo",
          enabled: "Disponível no contrato",
          title: "Recursos e limites",
          search: "Buscar recurso",
          included: "Incluído no plano",
          overridden: "Exceção aplicada",
          operationUnknown:
            "A operação destes recursos não foi consultada. Inclusão contratual não confirma configuração ou funcionamento.",
          noMatches: "Nenhum recurso com este filtro",
          name: "Recurso",
          contract: "Contrato",
          usage: "Consumo",
          limit: "Limite",
          source: "Origem",
          details: "Ver detalhes",
        },
        loading: "Carregando plano e consumo…",
        loadError: "O contrato comercial não pôde ser consultado.",
        kicker: "Comercial",
        title: "Plano e consumo da conta",
        adminActionsAria: "Administração comercial",
        assign: "Atribuir plano",
        reactivate: "Reativar acesso",
        changeStatus: "Alterar status",
        newOverride: "Criar exceção de plano",
        mfaNote:
          "Alterações sensíveis exigem confirmação de identidade e ficam registradas.",
        catalogUnavailable:
          "Catálogo de planos indisponível; atribuição bloqueada.",
        actionError: "A alteração comercial não pôde ser concluída.",
        confirmAssign:
          "Atribuir {{plan}} ({{code}} v{{version}}) como {{status}} à conta {{tenant}}? A assinatura efetiva anterior será cancelada.",
        planLabel: "Plano",
        versionLabel: "Versão",
        statusLabel: "Status",
        select: "Selecione",
        statusActive: "Ativo",
        statusTrial: "Teste",
        startLabel: "Início",
        periodEndLabel: "Fim do período",
        trialEndLabel: "Fim do período de teste",
        assigning: "Atribuindo…",
        confirmAssignCta: "Confirmar atribuição",
        confirmStatusChange:
          "Alterar o status do plano {{plan}} da conta {{tenant}} de {{from}} para {{to}}?",
        newStatusLabel: "Novo status",
        graceEndLabel: "Fim da carência",
        updating: "Atualizando…",
        confirmChangeCta: "Confirmar alteração",
        confirmGrantOverride:
          "Aplicar uma exceção para {{capability}} ({{change}}) à conta {{tenant}}? Motivo: {{reason}}",
        capabilityLabel: "Recurso",
        availabilityLabel: "Disponibilidade",
        unchanged: "Não alterar",
        enable: "Habilitar",
        disable: "Desabilitar",
        optionalLimitLabel: "Limite opcional",
        optionalExpiryLabel: "Expiração opcional",
        reasonLabel: "Motivo auditável",
        granting: "Concedendo…",
        confirmOverrideCta: "Confirmar exceção",
        reactivateNote:
          "Reativar renova o acesso comercial até a data escolhida. Os dados da conta são preservados. Uma conta suspensa também precisa ser retomada em Estado da conta.",
        reactivateUntilLabel: "Acesso liberado até",
        reactivateReasonLabel: "Motivo auditável (opcional)",
        reactivating: "Reativando…",
        confirmReactivateCta: "Confirmar reativação",
        confirmReactivate:
          "Devolver acesso à conta {{tenant}} (plano {{plan}}) até {{until}}?",
        confirmReactivateNew:
          "A assinatura de {{tenant}} está cancelada. Reativar abre uma assinatura NOVA no plano {{plan}}, com acesso até {{until}}; a anterior fica como histórico. Confirmar?",
        reactivateDone: "Acesso devolvido.",
        reactivateDoneBody:
          "O acesso comercial da conta está liberado até {{until}}.",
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
        noCapabilities: "Nenhum recurso vinculado ao plano.",
        overridesTitle: "Exceções de plano ativas",
        enabledInherited: "disponibilidade definida pelo plano",
        enabled: "habilitado",
        disabled: "desabilitado",
        limit: "limite {{value}}",
        revoke: "Revogar",
        confirmRevoke:
          "Encerrar a exceção para {{capability}} da conta {{tenant}}?",
        // As CONSEQUENCIAS de cada decisao comercial — o que o operador confere
        // contra a tela antes de decidir. A caixa do navegador nunca teve onde
        // escrever nenhuma delas.
        consequenceEntitlements:
          "As capacidades da conta passam a ser as do plano {{plan}}.",
        consequencePeriod:
          "O período pago passa a valer de {{start}} a {{end}}.",
        consequenceCancelsPrevious:
          "A assinatura efetiva anterior é CANCELADA nesta mesma operação.",
        consequenceAccessBack: "O acesso volta a valer até {{until}}.",
        consequenceSameSubscription:
          "A mesma assinatura é reaberta — nada é recriado.",
        consequenceNewSubscription:
          "Uma assinatura NOVA é aberta no mesmo plano.",
        consequenceOldIsHistory:
          "A assinatura cancelada permanece como histórico e não volta.",
        consequenceClosesPos:
          "O PDV de {{tenant}} fecha: quem estiver operando agora perde o acesso.",
        consequenceOpenShiftsStay:
          "Caixas e atendimentos abertos continuam gravados — nada é apagado.",
        consequenceCancelTerminal:
          "Cancelar é terminal: reabrir depois cria uma assinatura nova.",
        consequenceSuspendReversible:
          "Suspender é reversível: reativar devolve o acesso na mesma assinatura.",
        consequenceStatusOnly: "O status registrado passa a ser {{to}}.",
        consequenceGateFollows:
          "O portão de acesso acompanha o novo status no próximo carregamento do cliente.",
        consequenceOverrideBeatsPlan:
          "A regra específica para {{capability}} terá prioridade sobre o plano da conta.",
        consequenceOverrideExpires: "Ela expira sozinha em {{date}}.",
        consequenceOverrideForever:
          "Sem data de expiração, ela vale até alguém revogar.",
        consequenceBackToPlan:
          "{{capability}} volta a seguir o que o plano do cliente permite.",
        consequenceRevokeNow:
          "A regra específica termina agora; passa a valer a regra do plano.",
        footnoteAudited:
          "A operação fica registrada na auditoria com o seu nome.",
        footnoteRegrant:
          "Dá para conceder de novo depois, mas o intervalo sem a isenção não volta atrás.",
        footer:
          "Consumo total da conta, somando as filiais. Reservas ativas são exibidas separadamente.",
      },
      onboarding: {
        loading: "Carregando implantações…",
        loadError: "As implantações não puderam ser consultadas.",
        kicker: "Implantação",
        title: "Implantação da conta e das filiais",
        emptyTitle: "Nenhuma implantação iniciada",
        emptyBody: "Esta conta ainda não tem uma implantação registrada.",
        branchScope: "Filial {{id}}",
        tenantScope: "Conta inteira",
        stepsCount: "{{complete}}/{{total}} etapas",
        progressAria: "Progresso da implantação",
      },
      ifoodOrders: {
        reviewTarget:
          "Conta {{tenant}} · Filial {{branch}} · Conexão {{connection}} · Módulo {{module}}",
        kicker: "Autorizações iFood",
        title: "Autorização por loja e módulo",
        module: "Módulo autorizado",
        modules: {
          ORDERS: "Pedidos e eventos",
          MERCHANT: "Loja (Merchant)",
          REVIEW: "Avaliações (Review)",
          CATALOG: "Catálogo (Catalog)",
        },
        intro:
          "Cada autorização vale somente para a loja e o módulo selecionados, por até {{days}} dias. Registre a aprovação desse módulo pelo iFood e a autorização da loja. Emitir um grant não liga o tráfego: a liberação do módulo também precisa estar ativa.",
        loading: "Lendo as lojas e os grants…",
        loadError: "Não foi possível ler as autorizações do iFood.",
        emptyTitle: "Nenhuma conexão iFood nesta conta.",
        emptyBody:
          " A loja cadastra a conexão em Integrações › iFood › Nova conexão.",
        merchant: "Loja (merchantId)",
        clientId: "Aplicativo (clientId)",
        revision: "Revisão",
        grant: "Grant",
        missing: "Não informado",
        state: {
          valid: "Vale até {{date}}",
          expiring: "Vence em breve: {{date}}. Renove antes.",
          expired: "Vencido em {{date}}. Este módulo está sem autorização.",
          stale:
            "Não vale mais: aplicativo, loja, credencial ou revisão mudaram. Emita de novo.",
          none: "Sem autorização para este módulo.",
          blocked: "Não dá para emitir ainda.",
        },
        identity: {
          IFOOD_PRODUCTION_KEY_MISSING:
            "Falta a IFOOD_PRODUCTION_GRANT_KEY (32 bytes em base64) no serviço da API. Sem ela, nenhum grant vale.",
          IFOOD_PRODUCTION_SOURCE_INVALID:
            "A conexão não tem credencial selada legível. Confira IFOOD_PLATFORM_CLIENT_ID e IFOOD_PLATFORM_CLIENT_SECRET na API e cadastre a conexão de novo.",
          IFOOD_PRODUCTION_MERCHANT_MISSING:
            "A conexão não tem o ID da loja no iFood.",
          IFOOD_SECRET_INVALID:
            "A credencial selada não tem clientId e clientSecret legíveis.",
          unknown: "A identidade da conexão não pôde ser lida ({{code}}).",
        },
        closed:
          "Conexão pausada ou encerrada: retome a configuração antes de emitir.",
        // 26/09: o iFood pode negar o módulo Merchant (consulta de lojas)
        // mesmo com a loja autorizada. O grant então exige a confirmação do
        // dono, e a primeira leitura de eventos confirma a autorização.
        probeRefused:
          "Consulta de lojas recusada pelo iFood (módulo Merchant).",
        confirmedAt:
          "Autorização da loja confirmada pela leitura do iFood em {{date}}.",
        waiver: "Emitido com a confirmação do dono em {{date}}: {{reason}}",
        issue: "Autorizar módulo",
        renew: "Renovar",
        revoke: "Revogar",
        revokeWarning:
          "Revogar impede novas operações deste módulo para esta loja. As autorizações dos outros módulos permanecem. Confira operações já iniciadas no Portal do Parceiro.",
        revokeConfirm: "Revogar agora",
        form: {
          expires: "Vale até (fim do dia, horário de Brasília)",
          expiresHint:
            "No máximo {{days}} dias. Renove antes do vencimento para manter este módulo autorizado.",
          applicationApprovalEvidence: "Evidência da aprovação do aplicativo",
          applicationApprovalEvidencePlaceholder:
            "Ex.: e-mail ou registro no Portal confirmando a aprovação do aplicativo para o módulo selecionado, com data.",
          merchantAuthorizationEvidence: "Evidência da autorização da loja",
          merchantAuthorizationEvidencePlaceholder:
            "Ex.: a loja autorizou o aplicativo no Portal do Parceiro em DD/MM; Verificar acesso confirmou o merchant.",
          reason: "Motivo",
          reasonPlaceholder: "Ex.: ativação do módulo homologado na loja X.",
          checkNote:
            "Antes de emitir, o servidor verifica o acesso no iFood de novo. Se a listagem de lojas falhar, nada é emitido.",
          waiverNote:
            "O iFood não deixa consultar esta loja. O grant libera a conexão e a primeira leitura de eventos confirma a autorização.",
          waiverCheck:
            "Confirmo que a loja autorizou o MaWall no Portal do Parceiro (Order e Events)",
          waiverReason: "Motivo da confirmação",
          waiverReasonHint:
            "Pelo menos {{min}} caracteres. Fica auditado no grant.",
          waiverKept:
            "A confirmação do dono registrada no grant vivo continua valendo: renovar não pede outra.",
          submit: "Emitir grant",
          sending: "Emitindo…",
          cancel: "Cancelar",
        },
        notice: {
          granted: "Grant emitido. Vale até {{date}}.",
          renewed: "Grant renovado. Vale até {{date}}.",
          revoked: "Grant revogado.",
        },
        errors: {
          generic: "Não foi possível concluir. Tente de novo.",
        },
        footer:
          "Uma autorização não libera os outros módulos. Financeiro, logística e webhook não são autorizados por este painel.",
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
      /**
       * PORTE DO CLIENTE — faixa e direção, nunca valor.
       *
       * O estado "não operou o suficiente" NÃO é vazio nem erro: é o sinal de
       * cancelamento que o dono da plataforma procura. O texto diz isso com
       * essas palavras, porque um travessão ali afirmaria "não sei" sobre um
       * fato que o sistema sabe.
       */
      scale: {
        kicker: "Porte",
        title: "Movimento do cliente",
        window: "Mês fechado: {{month}} (UTC)",
        bandLabel: "Faixa de faturamento",
        bandSub: "Faixa larga, de propósito: o valor não sai daqui.",
        withheldValue: "Não operou o suficiente para classificar",
        withheldSub:
          "Abaixo do piso de {{floor}} contas no mês a faixa não é publicada.",
        trendLabel: "Direção",
        trendSub:
          "Contra o próprio histórico da conta, nunca contra outros clientes.",
        billsLabel: "Contas fechadas",
        billsSub: "Piso para classificar: {{floor}}.",
        churnSignal:
          "Este é um sinal de cancelamento, e não um dado faltando: com {{bills}} conta(s) fechadas no mês (piso {{floor}}), a conta não está operando — está em implantação, em teste, ou morta.",
        privacyNote:
          "Faixa e direção derivam do faturamento do cliente; o valor apurado nunca sai do restaurante. Definição usada:",
        bands: {
          UP_TO_50K: "Até R$ 50 mil",
          FROM_50K_TO_150K: "R$ 50 mil a R$ 150 mil",
          FROM_150K_TO_400K: "R$ 150 mil a R$ 400 mil",
          FROM_400K_TO_1M: "R$ 400 mil a R$ 1 milhão",
          ABOVE_1M: "Acima de R$ 1 milhão",
        },
        trends: {
          RISING: "Crescendo",
          STEADY: "Estável",
          FALLING: "Caindo",
          NO_BASELINE: "Sem base de comparação",
        },
      },
      /** Extrato de mensalidade: o que o CLIENTE deve à plataforma. */
      billing: {
        kicker: "Mensalidade",
        title: "Extrato de faturas e pagamentos",
        loadError: "O extrato de mensalidade não pôde ser lido.",
        invoicesLabel: "Faturas no extrato",
        invoicesSub: "As 100 mais recentes, da mais nova para a mais antiga.",
        openLabel: "Em aberto",
        openSub_one: "{{count}} vencida.",
        openSub_other: "{{count}} vencidas.",
        emptyTitle: "Nenhuma fatura emitida",
        emptyBody:
          "Esta conta ainda não tem cobrança de mensalidade registrada. Não é falha de leitura: o extrato voltou vazio.",
        period: "Período {{start}} a {{end}}",
        noPeriod: "Sem período declarado",
        dueAt: "Vence em",
        paidAt: "Pago em",
        attempts: "Tentativas",
        provider: "Provedor",
        none: "—",
        noPayments: "Nenhum pagamento registrado nesta fatura.",
        pendingCharge:
          "Cobrança emitida e aguardando pagamento (Pix ou boleto), válida até {{expires}}. Não emita outra: o cliente conseguiria pagar as duas.",
        footer:
          "Este é o dinheiro do SaaS. Nada aqui vem do caixa do restaurante — os dois dinheiros nunca se misturam.",
        status: {
          DRAFT: "Rascunho",
          OPEN: "Em aberto",
          PAID: "Paga",
          VOID: "Anulada",
          UNCOLLECTIBLE: "Incobrável",
        },
        paymentStatus: {
          PENDING: "Pendente",
          SUCCEEDED: "Confirmado",
          FAILED: "Falhou",
          REFUNDED: "Estornado",
        },
      },
      impact: {
        peopleLink: "Abrir Pessoas e acesso",
        kicker: "Impacto",
        title: "Métricas não são agregadas no superadmin",
        body: "O cockpit exige contexto de tenant e filial para preservar isolamento e definição da janela. A leitura operacional desta conta mora dentro dela, não aqui.",
        // Duas frases porque são dois estados de mundo diferentes, e o texto
        // antigo mandava apertar um botão que a própria tela escondia quando o
        // acesso de suporte estava desligado.
        routeOpen:
          "O caminho até lá é o acesso de suporte, na aba Resumo desta gaveta.",
        routeClosed:
          "O acesso de suporte está desligado neste release, então ainda não há caminho até esses números pela plataforma.",
        note: "Nenhum número foi inferido ou misturado entre filiais.",
      },
    },
    accounts: {
      tabs: {
        summary: "Resumo",
        plan: "Plano",
        billing: "Mensalidade",
        onboarding: "Onboarding",
        integrations: "Integrações",
        dataHealth: "Qualidade",
        ifoodOrders: "Autorizações iFood",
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
        title: "Carteira de clientes",
        accounts_one: "{{count}} conta",
        accounts_other: "{{count}} contas",
        byActivity: "ordenada por atividade",
        emptyTitle: "Nenhuma conta ainda",
        emptyBody: "Provisione o primeiro cliente abaixo.",
        meta: "{{slug}} · {{users}}u · {{branches}}f",
        reqs: "reqs",
        // O ponto verde sozinho não dizia nada a quem não vê cor.
        liveNow: "ao vivo",
        noPlan: "Sem assinatura",
        // Dias até o corte, nos dois sentidos do relógio.
        cutIn_one: "corte em {{count}} dia",
        cutIn_other: "corte em {{count}} dias",
        cutOverdue_one: "corte venceu há {{count}} dia",
        cutOverdue_other: "corte venceu há {{count}} dias",
        barAria_one: "{{count}} requisição no período observado",
        barAria_other: "{{count}} requisições no período observado",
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
        /*
         * O DESFAZER QUE `runFound` JÁ PROMETIA.
         *
         * A frase acima terminava em "ou desfaça o run" desde sempre, e não
         * havia botão nenhum: `POST /platform/provision-runs/:id/rollback`
         * existia na API, auditado e idempotente, alcançável só por quem
         * tivesse acesso ao banco. O texto apontava para uma porta fechada.
         */
        rollbackReasonLabel: "Por que desfazer? (fica registrado)",
        rollbackReasonPlaceholder:
          "Ex.: e-mail do titular digitado errado; conta recriada em seguida",
        rollbackCta: "Desfazer provisionamento",
        rollbackHint:
          "Só funciona enquanto ninguém ativou a conta. Se o titular já definiu a senha, se houve onboarding concluído ou se já existe qualquer pedido, o sistema recusa e explica qual sinal de vida barrou.",
        rollbackConfirmTitle: "Desfazer este provisionamento?",
        rollbackConfirmBody:
          "A conta {{name}} ({{email}}) será removida junto com as filiais, os usuários que nunca ativaram e a assinatura criada por este run.",
        rollbackWipesAccount:
          "A conta, as filiais e os usuários que nunca ativaram são apagados.",
        rollbackInviteDies:
          "O convite de ativação já enviado deixa de funcionar.",
        rollbackRefusesLife:
          "Se alguém ativou a conta ou já existe pedido, o sistema recusa e nada é apagado.",
        rollbackFootnote:
          "Não há como desfazer o desfazer: para ter a conta de volta, provisione de novo do zero.",
        rollbackConfirmAction: "Sim, desfazer e apagar",
        rollbackDone:
          "Provisionamento desfeito: {{name}} foi removida ({{users}} usuário(s), {{branches}} filial(is)). O registro do run fica no histórico.",
        rollbackAlready:
          "Este run já tinha sido desfeito antes — nada foi apagado agora.",
        rollbackReconciled:
          "O registro do run foi fechado: a conta já não existia por outro caminho e nada precisou ser apagado.",
        provisioning: "Provisionando…",
        cta: "Provisionar cliente",
        // A nota descrevia UM caminho; agora são dois e ela precisa dizer os dois.
        note: "Sem senha definida aqui, o dono escolhe a dele por um convite de uso único. Ação auditada nos dois casos.",
        setPasswordNow: "Definir a senha do dono agora",
        setPasswordNowHint:
          "Para entregar a credencial de viva-voz na mesma conversa. Deixe desligado e o convite por e-mail é o único caminho.",
        passwordLabel: "Senha do dono",
        requireChangeHint:
          "Recomendado: a senha nasce provisória, vence em 72 horas e o titular escolhe a dele no primeiro acesso.",
        passwordCoexists:
          "O convite de uso único continua sendo emitido — os dois caminhos coexistem.",
        passwordSetProvisional:
          "Senha definida como provisória: vale 72 horas e será trocada no primeiro acesso do titular.",
        passwordSetPermanent:
          "Senha definida como permanente: o titular não será obrigado a trocá-la.",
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
        // O botão passou a existir SEMPRE. Desabilitado ele precisa dizer por
        // quê — sumir apagava também a informação de que o poder existe.
        impersonateOff:
          "O acesso de suporte está desligado neste release (SUP-01).",
        password: "Gerar link",
        setPassword: "Trocar senha",
        email: "E-mail",
        emailLabel: "Novo e-mail",
        resetLinkConfirm:
          "Emitir um novo link de recuperação para {{email}}? Links anteriores serão revogados.",
        resetConfirmTitle: "Emitir link de recuperação",
        resetConfirmBody:
          "Um novo link de uso único será emitido para {{name}} ({{email}}).",
        resetRevokesPrevious:
          "Qualquer link de recuperação anterior deste usuário deixa de funcionar.",
        resetSingleUse: "O novo link vale uma única vez e expira sozinho.",
        resetOnlyCopy:
          "O link aparece uma vez só: se a janela fechar sem copiar, é preciso emitir outro.",
        resetConfirmAction: "Emitir link",
        userStatus: {
          active: "Ativo",
          inactive: "Inativo",
          blocked: "Bloqueado",
        },
        copyResetLink: "Copiar link",
        save: "Salvar",
      },
      // A faixa que responde “está tudo bem?” antes de qualquer número.
      verdict: {
        aria: "Situação geral da plataforma",
        calm: "Tudo estável",
        calmSub:
          "Nenhum cliente em situação comercial crítica e nenhuma pendência na fila examinada.",
        partial: "A leitura da fila ainda é parcial",
        partialSub:
          "O histórico não foi classificado por inteiro. Ainda não é possível afirmar que não há pendências.",
        historyDisabled: "Histórico aguardando revisão",
        historyDisabledSub:
          "A limpeza está desativada. Estes registros de falhas anteriores não significam, por si só, que o trabalho atual está parado.",
        history: "Há histórico aguardando limpeza",
        historySub:
          "Nenhum caso manual foi identificado na leitura completa. A fila histórica ainda contém registros; isso não comprova falha no trabalho atual.",
        needsYou: "Há coisas esperando você",
        needsYouSub: "Cada fato abre o bloco que resolve aquele assunto.",
        reading: "Lendo o estado da plataforma…",
        readingSub: "Os números aparecem assim que a leitura voltar.",
        unreadable: "Não foi possível ler o estado da plataforma",
        unreadableSub:
          "Enquanto a leitura não voltar, nada nesta tela pode ser lido como “tudo bem”.",
        factCommercial_one: "{{count}} cliente em situação comercial crítica",
        factCommercial_other:
          "{{count}} clientes em situação comercial crítica",
        factQueue_one: "{{count}} caso da fila aguardando análise",
        factQueue_other: "{{count}} casos da fila aguardando análise",
        factHistory_one: "{{count}} registro na fila histórica",
        factHistory_other: "{{count}} registros na fila histórica",
        factNothing: "Nada exige ação agora",
      },
      support: {
        title: "Abrir acesso de suporte",
        subtitle: "Você vai navegar como {{name}} ({{email}}).",
        consequenceSession:
          "Sua sessão de super-admin é substituída pela sessão de suporte até você encerrá-la.",
        consequenceReadOnly:
          "O acesso é somente leitura: nada é escrito na conta do cliente por você.",
        consequenceAudited:
          "Ticket, motivo e consentimento ficam registrados na auditoria com o seu nome.",
        ticketLabel: "Ticket de suporte",
        ticketHint: "O número do chamado que autoriza este acesso.",
        reasonLabel: "Motivo operacional",
        consentRefLabel: "Referência do consentimento",
        consentRefHint:
          "Onde o consentimento do titular ficou registrado (e-mail, protocolo, gravação).",
        consentLabel: "O titular consentiu com este acesso",
        consentDescription:
          "Sem consentimento registrado o servidor recusa a abertura da sessão.",
        start: "Abrir acesso",
        starting: "Abrindo…",
      },
      // Troca direta de senha: a folha existe, a rota do servidor ainda não.
      password: {
        title: "Trocar a senha deste usuário",
        subtitle: "A senha de {{name}} ({{email}}) será substituída agora.",
        firstCredential:
          "Este usuário ainda não tinha senha própria — você acabou de entregar a primeira.",
        hadOwnCredential:
          "Este usuário já tinha senha própria. Ele foi desconectado de todas as sessões e avisado por e-mail.",
        noticeSent: "Titular avisado em {{recipient}}.",
        // Seis dos sete estados NÃO autorizam dizer que avisou.
        noticeNotSent:
          "O aviso ao titular não saiu ({{status}}). Avise por outro caminho ou emita o link de recuperação.",
        expiresIn72h:
          "Ele será obrigado a trocar no primeiro acesso, e esta senha vence em 72 horas.",
        offerResetLink: "Emitir link de recuperação",
        confirmationLabel: "Confirme o e-mail do usuário",
        confirmationHint:
          "Digite {{email}} exatamente. É o que garante que a conta afetada é esta.",
        saving: "Gravando…",
        errors: {
          refused: "O servidor recusou a troca de senha.",
          reasonRequired:
            "O motivo é obrigatório e precisa ter pelo menos 12 caracteres.",
          confirmationMismatch:
            "O e-mail digitado não confere com o do usuário. Nada foi alterado.",
          weak: "A senha não passou na política de contas privilegiadas.",
          platformAccount:
            "Contas da própria plataforma não têm a senha trocada por aqui.",
          stateChanged:
            "O usuário mudou enquanto esta janela estava aberta. Os dados foram recarregados — confira e refaça.",
        },
        valueLabel: "Nova senha",
        meterAria: "Força da senha",
        strength: {
          empty: "Digite a nova senha.",
          short: "Curta demais para a política do servidor.",
          long: "Longa demais para a política do servidor.",
          risky: "Padrão fácil de adivinhar — troque por uma frase.",
          uncertain: "Aceitável, mas uma frase de várias palavras é melhor.",
          likelyStrong: "Provavelmente forte. Quem aprova é o servidor.",
          ok: "Dentro da regra de tamanho.",
        },
        reasonLabel: "Motivo",
        reasonHint:
          "Fica no registro de auditoria com o seu nome. Mínimo de 8 caracteres.",
        mustChangeLabel: "Exigir troca no primeiro acesso",
        mustChangeDescription:
          "O titular define a própria senha ao entrar, e esta deixa de valer.",
        submit: "Gravar nova senha",
      },
      // A fila de tarefas que falharam, vista pelo resumo. Silêncio é o normal.
      queue: {
        sectionTitle: "Fila de tarefas que falharam",
        kicker: "Exige uma pessoa",
        calm_one:
          "Fila de falhas: em dia. {{count}} envelope guardado, nenhum esperando decisão.",
        calm_other:
          "Fila de falhas: em dia. {{count}} envelopes guardados, nenhum esperando decisão.",
        awaiting_one: "{{count}} grupo espera uma decisão sua",
        awaiting_other: "{{count}} grupos esperam uma decisão sua",
        reasonCount_one: "{{count}} grupo",
        reasonCount_other: "{{count}} grupos",
        reasons: {
          MONEY: "Envolve dinheiro",
          POISON: "Não pode ser reexecutado",
          REPLAY_SAFE: "Pode ser reexecutado",
          HUMAN_ONLY: "Só uma pessoa decide",
        },
        jobTotals: "{{envelopes}} envelopes · {{groups}} grupos",
        floorOnly:
          "A varredura parou em {{scanned}} de {{total}} envelopes: os números acima são um piso, não o total.",
        automaticOff:
          "A limpeza automática está desligada neste ambiente — nada sai da fila sozinho.",
        resolveLocked:
          "A resolução manual está desligada neste ambiente, então nenhum botão de resolver aparece aqui: ele só recusaria.",
        readFailed: "Não foi possível ler a fila de tarefas que falharam.",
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
