// Loaded with the onboarding route.
const onboarding = {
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
export default onboarding;
