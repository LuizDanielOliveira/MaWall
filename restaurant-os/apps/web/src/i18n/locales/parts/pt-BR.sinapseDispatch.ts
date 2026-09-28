/*
 * Parte "sinapseDispatch" do catalogo pt-BR: o painel "Despachar esta
 * corrida" do cartao da Sinapse (Entregas V3 8.7).
 *
 * So `SinapseDispatchDialog` le estes ramos, e o painel so e buscado no toque
 * (`import()` dentro do cartao), junto com esta parte. Quem abre a doca — em
 * qualquer modo — nao baixa nada disto.
 *
 * Nenhuma frase afirma o que o servidor nao disse: a corrida sai inteira ou
 * nada sai; a linha reta e estimativa; a recusa nomeia cada parada.
 */
const ptBRSinapseDispatch = {
  delivery: {
    sinapseDispatch: {
      title: "Despachar esta corrida com {{courier}}",
      doneTitle: "Corrida despachada com {{courier}}",
      stop: "{{index}}. {{code}} · {{customer}}",
      stopFallback: "pedido fora do instantâneo",
      load: "{{load}} de {{limit}} itens (aprox.) · {{stops}} de {{maxStops}} paradas",
      note: "Sai tudo ou nada: se algo mudou desde a sugestão, nenhuma parada sai e a sugestão é refeita.",
      fund: "Fundo de troco (opcional)",
      fundPlaceholder: "R$ 0,00",
      fundInvalid: "Digite um valor em reais, como 50 ou 50,00.",
      cancel: "Agora não",
      confirm: "Despachar",
      sending: "Despachando…",
      retry: "Tentar de novo",
      close: "Fechar",
      refresh: "Ver a sugestão nova",
      done: "Saiu na ordem aprovada. Cada trecho diz de onde veio a rota.",
      error: "Não deu para despachar agora. Nada saiu; tente de novo.",
      refusedTitle: "Nada foi despachado:",
      leg: {
        street: "rota de rua",
        straight: "linha reta (estimativa)",
      },
      conflict: {
        STOP_TAKEN: "{{code}} não está mais livre para esta corrida",
        STOP_VERSION_CHANGED: "{{code}} mudou depois da sugestão",
        STOP_CANCELLED: "{{code}} foi cancelada",
        ORDER_NOT_READY: "{{code}} ainda não está pronta para sair",
        SCHEDULED_NOT_DUE: "{{code}} é agendada e ainda não pode sair",
        PARTNER_LOGISTICS: "{{code}} é entregue pelo parceiro",
        PARTNER_DRIVER_LIVE: "{{code}} já tem entregador do parceiro",
        CAPACITY:
          "a carga passou do limite: {{load}} de {{limit}} itens (aprox.)",
        MAX_STOPS: "paradas demais: {{stops}} de {{maxStops}}",
        COURIER_NOT_PRESENT:
          "o entregador ainda não voltou da corrida anterior",
        COURIER_INACTIVE: "o entregador está inativo ou fora de serviço",
        COMPOSITION_CHANGED_one:
          "o entregador ganhou outra parada atribuída: {{codes}}",
        COMPOSITION_CHANGED_other:
          "o entregador ganhou outras paradas atribuídas: {{codes}}",
        OTHER: "algo nesta corrida mudou desde a sugestão",
      },
      refusal: {
        SINAPSE_PLAN_EXPIRED: "O plano expirou antes do toque.",
        SINAPSE_MODE_NOT_ASSIST:
          "A Sinapse saiu do modo assistido nesta filial.",
        SINAPSE_PLAN_MISMATCH: "A sugestão mudou antes do toque.",
        SINAPSE_NOT_APPLICABLE: "Esta sugestão não é uma saída pronta.",
        SINAPSE_ALREADY_APPLIED: "Esta sugestão já virou uma corrida.",
        SINAPSE_DECISION_NOT_SHOWN:
          "Esta sugestão não foi mostrada no modo assistido.",
      },
    },
  },
};

export default ptBRSinapseDispatch;
