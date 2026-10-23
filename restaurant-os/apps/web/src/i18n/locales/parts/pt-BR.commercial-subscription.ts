/** Shared subscription text, registered by the existing lazy Settings and Platform parts. */
export default {
  commercial: {
    subscription: {
      loading: "Carregando plano e consumo…",
      loadError: "Não foi possível consultar o contrato comercial.",
      noClientEstimate: "Nenhum limite foi estimado no cliente.",
      retry: "Tentar novamente",
      kicker: "Comercial",
      title: "Plano e uso",
      subtitle: "Uso e limites da conta, incluindo o que ainda está reservado.",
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
      included: "Incluído no plano",
      notIncluded: "Fora do plano",
      used: "{{value}} em uso",
      cents: "{{value}} centavos",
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
        aiRecommendations: "Recomendações da ALI",
        aiDailyBudget: "Orçamento diário da IA (centavos)",
        aiRequests: "Solicitações mensais à IA",
        branches: "Filiais",
        users: "Pessoas da equipe",
        advancedReports: "Relatórios avançados",
        autopilot: "Piloto automático",
        publicApi: "API pública",
        sinapse: "ALI Chegada",
        partnerApps: "Aplicativos parceiros",
        partnerCredentials: "Credenciais de parceiros",
        webhookEndpoints: "Destinos de webhook",
        aiExecutions: "Execuções da ALI",
        integrationConnections: "Conexões de integração",
        partnerApiRequests: "Requisições da API parceira",
        webhookDeliveries: "Entregas de webhook",
        impactAnalytics: "Analytics de impacto",
        fiscalMirror: "Espelho fiscal",
        guidedOnboarding: "Implantação guiada",
      },
    },
  },
};
