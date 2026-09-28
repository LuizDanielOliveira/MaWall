/*
 * Parte "sinapseConfig" do catalogo pt-BR: o painel "Sinapse Chegada" das
 * Configuracoes (Entregas V3 8.3). So `SinapseArrivalPanel` le estes ramos, e
 * o painel chega por `import()` quando a aba abre: a rota de Configuracoes
 * nao paga por este texto na abertura. So o nome da aba fica na parte
 * `settings`.
 *
 * Nenhuma frase afirma o que a conta nao faz: ASSIST sugere, nunca despacha;
 * as regras sao as que o calculo usa, com o padrao ao lado.
 */
const ptBRSinapseConfig = {
  settings: {
    sinapseArrival: {
      title: "Sinapse Chegada",
      intro:
        "A Sinapse calcula quando cada corrida deve sair e com quem. Ela nunca despacha sozinha: no modo assistido, sugere na Central de Rotas e o operador decide.",
      loading: "Lendo a configuração da Sinapse…",
      loadFailed: "Não foi possível ler a configuração da Sinapse.",
      retry: "Tentar de novo",
      modeTitle: "Modo",
      branchMode: "Modo desta filial",
      modes: {
        OFF: "Desligada",
        OBSERVE: "Observar",
        ASSIST: "Assistir",
      },
      modeHelp: {
        OFF: "não calcula nem registra nada",
        OBSERVE: "calcula e registra, sem mostrar sugestão",
        ASSIST:
          "mostra a sugestão de saída na Central de Rotas e a dica na cozinha",
      },
      effective: {
        assist:
          "Agora: assistindo. A sugestão de saída aparece na Central de Rotas.",
        envOff:
          "Agora: desligada pelo servidor. Nada é calculado nesta filial.",
        envObserve:
          "Agora: observando. O servidor limita a Sinapse a observar; a sugestão não aparece.",
        tenant:
          "Agora: observando. A empresa ainda não liberou as sugestões de saída (Configurações › Usuários › Recursos da conta).",
        branchOff: "Agora: desligada nesta filial.",
        branchObserve: "Agora: observando. Esta filial pediu só observar.",
      },
      layers: {
        env: "Servidor: {{mode}}",
        tenantOn: "Empresa: sugestões liberadas",
        tenantOff: "Empresa: sugestões não liberadas",
        branch: "Filial: {{mode}}",
      },
      ceiling: {
        env: "O servidor não permite assistir agora.",
        tenant: "A empresa precisa liberar as sugestões de saída antes.",
      },
      reason: "Por que mudar o modo?",
      reasonRequired: "Escreva o motivo (pelo menos 3 letras).",
      rulesTitle: "Regras de espera",
      rulesIntro:
        "Estes números entram no cálculo do plano. O padrão aparece ao lado de cada um.",
      rules: {
        waitAtStoreForReadyMaxSec: "Espera máxima na loja por um pedido",
        serviceSec: "Tempo parado na casa do cliente",
        pickupSlackSec: "Folga para a cozinha antes da saída",
        stationParallelism: "Comandas ao mesmo tempo por estação",
        prepFallbackMinutes: "Preparo sem regra nem histórico, por item",
        estimateSpeedKmh: "Velocidade da estimativa em linha reta",
        returnToStore: "Contar a volta do entregador à loja",
      },
      units: {
        min: "minutos",
        count: "comandas",
        kmh: "km/h (antes da sinuosidade)",
      },
      default: "padrão {{value}}",
      range: "Use um valor entre {{min}} e {{max}}.",
      save: "Salvar",
      saving: "Salvando…",
      saved: "Configuração salva.",
      nothingToSave: "Nada mudou.",
      stale:
        "Outra pessoa salvou a configuração enquanto você editava. Os valores foram recarregados.",
      aboveCeiling:
        "Este modo está acima do que o servidor ou a empresa permitem agora.",
      saveFailed: "Não foi possível salvar a configuração.",
      sourceDefault: "Esta filial usa os valores padrão.",
      sourceBranch: "Configuração da filial, revisão {{revision}}.",
    },
  },
} as const;

export default ptBRSinapseConfig;
export type PtBRSinapseConfigResource = typeof ptBRSinapseConfig;
