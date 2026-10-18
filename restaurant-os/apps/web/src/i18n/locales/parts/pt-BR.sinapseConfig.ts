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
      workspace: {
        navigation: "O que você quer ajustar na ALI?",
        effective: "em vigor agora",
        humanDecision: "A equipe decide e despacha cada corrida",
        layersTitle: "O que define o modo em vigor",
        environment: "Servidor",
        account: "Empresa",
        branch: "Filial salva",
        assistAllowed: "Sugestões liberadas",
        observeOnly: "Sugestões não liberadas",
        limiting: "Limita agora",
        requested: "Escolha da filial:",
        draft: "Rascunho",
        unsaved: "Há ajustes gerais ainda não salvos",
        savedState: "Sem alterações nos ajustes gerais",
        discard: "Descartar ajustes gerais",
        inheritedValue: "Padrão da filial: {{value}} · vazio para herdar",
        vehicles: {
          BIKE: "Bicicleta",
          BICYCLE: "Bicicleta",
          MOTORCYCLE: "Moto",
          MOTO: "Moto",
          CAR: "Carro",
          WALK: "A pé",
          OTHER: "Outro",
        },
        example: "Exemplo",
        draftExample: "Exemplo · rascunho",
        journeyTitle: "Como os parâmetros entram na corrida",
        preparation: "1. Preparo",
        pickup: "2. Coleta",
        stop: "3. Parada",
        return: "4. Retorno",
        fallback: "por item, sem histórico",
        pickupMargin: "margem após o preparo",
        eachStop: "atendimento por destino",
        included: "Incluído",
        excluded: "Fora do cálculo",
        availability: "para a próxima corrida",
        exampleHint:
          "Sequência ilustrativa com os parâmetros abaixo. Não representa uma entrega nem uma previsão de chegada; preparo, espera e trajeto dependem da operação.",
        qualitySave:
          "As políticas são salvas no botão acima. Embalagens e regras abaixo têm seus próprios botões de salvar.",
        tasks: {
          mode: "Modo da ALI",
          timing: "Tempos e capacidade",
          router: "Roteirizador",
          quality: "Qualidade",
          couriers: "Entregadores",
          outcomes: "Resultados",
        },
        taskHints: {
          mode: "Defina a participação da ALI. A escolha só passa a valer depois de salvar, respeitando os limites do servidor e da empresa.",
          timing:
            "Ajuste a rotina da cozinha e os limites de uma corrida. O exemplo acompanha suas alterações antes de salvar.",
          router:
            "Escolha como estimar os trajetos e confira a disponibilidade real do serviço. O limite diário controla consultas ao provedor.",
          quality:
            "Escolha como reagir aos limites de qualidade; depois associe embalagens e regras ao cardápio.",
          couriers:
            "Personalize apenas quem precisa de limites diferentes. Campos vazios herdam os valores salvos da filial; cada linha é salva separadamente.",
          outcomes:
            "Compare o que foi previsto com os registros das entregas. Abra os resultados quando quiser consultar; esta área não altera configurações.",
        },
      },
      ui: {
        eyebrow: "Planejamento das entregas",
        current: "Funcionando agora",
        availability: "Por que este modo está disponível?",
        configuration: "Modo e regras desta filial",
        readOnly:
          "Você pode consultar estes ajustes. Para salvar, é preciso gerenciar as configurações de entrega.",
        modeIntro:
          "Escolha se a ALI deve ficar desligada, aprender em silêncio ou mostrar sugestões. O despacho continua com a equipe.",
        reasonHint:
          "Registre o motivo para quem consultar a mudança depois. Pelo menos 3 caracteres.",
        timingTitle: "Cozinha e espera pela coleta",
        timingIntro:
          "Use tempos que representem a rotina da loja. Eles ajudam a estimar quando um pedido pode sair.",
        limitsTitle: "Tempo e capacidade da corrida",
        limitsIntro:
          "Defina o atendimento em cada parada e os limites padrão. Cada entregador pode ter capacidade própria no cadastro abaixo.",
        returnHint:
          "Inclui o trajeto de retorno no cálculo de disponibilidade para uma próxima corrida.",
        budgetHint:
          "Elementos são pares de origem e destino consultados, não reais nem quantidade de entregas. Mapbox exige teto maior que zero e pode gerar cobrança do provedor.",
        saveScope: "Salvar modo, tempos, limites e roteirização",
        independentTitle: "Cadastros e acompanhamento",
        independentHint:
          "Embalagens e capacidades são salvas nos seus próprios formulários. Os resultados são somente consulta.",
      },
      fieldHints: {
        waitAtStoreForReadyMaxSec:
          "Quanto o entregador pode aguardar na loja por um pedido que ainda ficará pronto.",
        pickupSlackSec:
          "Margem entre a previsão de preparo e a coleta planejada.",
        stationParallelism:
          "Quantidade de comandas que a estação consegue preparar ao mesmo tempo.",
        prepFallbackMinutes:
          "Tempo usado por item quando não há regra de preparo nem histórico disponível.",
        serviceSec:
          "Tempo de atendimento ao chegar: estacionar, entregar e concluir a parada.",
        estimateSpeedKmh:
          "Base da estimativa sem roteirizador; o cálculo ainda ajusta a sinuosidade do trajeto.",
        defaultCapacityUnits:
          "Soma aproximada das quantidades dos itens. Não mede peso ou volume da bolsa.",
        defaultMaxStops:
          "Quantidade máxima de destinos agrupados na corrida padrão.",
      },
      help: {
        mode: {
          what: "Define quanto a ALI participa do planejamento.",
          where: "Nesta filial, na Central de Rotas e nas dicas da cozinha.",
          how: "Observar calcula sem mostrar sugestões. Assistir apresenta sugestões quando empresa e servidor permitem. Desligada interrompe o cálculo.",
          impact:
            "A ALI nunca despacha sozinha. Mudar o modo exige um motivo; limites do servidor continuam valendo.",
        },
        timing: {
          what: "Ajusta a previsão de prontidão e a espera antes de coletar.",
          where: "No plano de saída dos pedidos desta filial.",
          how: "Informe espera máxima, margem de coleta, comandas em paralelo e preparo de reserva conforme a operação real.",
          impact:
            "Números altos podem adiar saídas; números baixos podem sugerir coleta antes do preparo. São parâmetros de previsão, não uma promessa de horário.",
        },
        limits: {
          what: "Define o atendimento e o tamanho padrão de uma corrida.",
          where:
            "Nas sugestões de agrupamento e disponibilidade de entregadores.",
          how: "Carga conta itens, paradas conta destinos. A velocidade serve à estimativa. Marque o retorno se a disponibilidade deve incluir a volta à loja.",
          impact:
            "Capacidade específica do entregador prevalece sobre o padrão. Ajustes mudam os próximos planos; não despacham ou alteram remuneração.",
        },
        policies: {
          what: "Escolhe como tratar uma parada fora do limite da loja ou cargas que não combinam.",
          where:
            "Nas sugestões de corrida, usando as embalagens e regras cadastradas abaixo.",
          how: "Só avisar mantém o plano. Tirar a parada impede sua inclusão; separar cargas usa corridas diferentes.",
          impact:
            "Essas regras podem reduzir agrupamentos. O alerta usa tempo e regras da loja; a equipe deve conferir as condições do alimento.",
        },
        router: {
          what: "Troca a distância estimada por tempos de vias do Mapbox.",
          where: "Nos trechos de ida e volta das sugestões desta filial.",
          how: "Para ligar, escolha Mapbox e informe um teto diário de elementos. O servidor também precisa liberar o serviço.",
          impact:
            "A consulta pode ser paga e usa perfil de carro; para moto ainda é estimativa. Sem cota ou durante falhas, a ALI volta à estimativa.",
        },
        quality: {
          what: "Cadastra limites de tempo depois de pronto e compatibilidade entre cargas.",
          where: "Na avaliação das paradas de uma corrida.",
          how: "Cadastre a embalagem e vincule uma regra à categoria ou ao produto. A regra do produto prevalece; o menor limite entre regra e embalagem é aplicado.",
          impact:
            "Cada cadastro tem seu próprio Salvar. As políticas acima decidem se a ALI só avisa, retira uma parada ou separa cargas; não há garantia sanitária.",
        },
        capacity: {
          what: "Ajusta a capacidade de uma pessoa quando ela difere do padrão da filial.",
          where: "Nas corridas sugeridas para esse entregador.",
          how: "Informe itens aproximados e paradas. Deixe vazio para herdar o padrão; salve a linha. O veículo é apenas uma informação.",
          impact:
            "Exige gerenciar entregadores. Não altera veículo nem pagamento; limites menores podem reduzir o agrupamento.",
        },
        outcomes: {
          what: "Compara os horários previstos com o que foi registrado na operação.",
          where: "Na análise agregada das entregas desta filial.",
          how: "Abra os resultados e escolha o período disponível. Confira volume de dados, prontidão, saída e chegada antes de ajustar os tempos.",
          impact:
            "A consulta não altera regras e não prova economia ou causa. Poucos dados ou registros incompletos limitam a comparação.",
        },
      },
      title: "ALI Chegada",
      intro:
        "A ALI calcula quando cada corrida deve sair e com quem. Ela nunca despacha sozinha: no modo assistido, sugere na Central de Rotas e o operador decide.",
      loading: "Lendo a configuração da ALI…",
      loadFailed: "Não foi possível ler a configuração da ALI.",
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
          "Agora: observando. O servidor limita a ALI a observar; a sugestão não aparece.",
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
        defaultCapacityUnits: "Carga padrão por corrida",
        defaultMaxStops: "Paradas padrão por corrida",
        returnToStore: "Contar a volta do entregador à loja",
      },
      units: {
        min: "minutos",
        count: "comandas",
        kmh: "km/h (antes da sinuosidade)",
        items: "itens (aprox.)",
        stops: "paradas",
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
      // 8.5: políticas e cadastro de qualidade. O limite é regra da loja
      // (minutos depois de pronto), nunca medição nem garantia sanitária.
      policies: {
        title: "Qualidade na chegada",
        intro:
          "O limite de minutos depois de pronto e as cargas incompatíveis vêm do cadastro abaixo. É regra da loja: a ALI não mede o alimento.",
        qualityLimitPolicy: "Quando uma parada passaria do limite",
        loadCompatibilityPolicy: "Quando duas paradas têm carga incompatível",
        WARN: "só avisar na sugestão (o plano não muda)",
        ENFORCE: "tirar a parada do plano",
        SEPARATE: "separar em corridas diferentes",
      },
      // 8.6: o roteirizador. Tempos de carro; para a moto e estimativa.
      // 8.8: o cabecalho da secao Resultados; o resto chega com o chunk dela
      // (parte `sinapseOutcome`), so no toque.
      outcomes: {
        title: "Resultados",
        intro:
          "O que a ALI previu contra o que aconteceu na rua: prontidão, saída, chegada e se a sugestão foi seguida.",
        show: "Ver os resultados",
        loadError: "Não deu para abrir os resultados. Tente de novo.",
      },
      router: {
        title: "Roteirizador",
        intro:
          "Com o roteirizador ligado, a ALI usa os tempos de ida e de volta de cada trecho (rua de mão única conta), medidos pelo perfil de carro; para a moto é estimativa. Cada consulta gasta elementos do orçamento do dia; sem orçamento, nada é chamado.",
        provider: "Matriz de tempos",
        providers: {
          OFF: "estimativa em linha reta (sem custo)",
          MAPBOX: "roteirizador Mapbox (perfil carro, pago por elemento)",
        },
        budget: "Orçamento diário (elementos)",
        budgetRequired:
          "Ligar o roteirizador exige um orçamento maior que zero.",
        budgetRange: "Use um número inteiro de 0 a 100000.",
        usage: "Usados hoje: {{used}} de {{budget}} elementos.",
        status: {
          unknown: "Sem informação do roteirizador neste servidor.",
          disabledBranch: "Desligado nesta filial: a matriz é estimada.",
          disabledEnv:
            "O servidor ainda não permite o roteirizador (teto por minuto zero): a matriz é estimada.",
          disabledToken:
            "O servidor não tem a credencial do roteirizador: a matriz é estimada.",
          OK: "Ligado: os tempos vêm do roteirizador.",
          PARTIAL: "Ligado: buscando os tempos; por ora a matriz é estimada.",
          UNAVAILABLE: "Roteirizador fora do ar: a matriz é estimada.",
          QUOTA_EXHAUSTED:
            "Orçamento do dia esgotado: a matriz é estimada até a cota reabrir.",
          CIRCUIT_OPEN:
            "Roteirizador em pausa depois de falhas: a matriz é estimada por enquanto.",
        },
      },
      quality: {
        title: "Embalagens e regras",
        intro:
          "Uma regra vale para uma categoria ou um produto; a do produto vence a da categoria. O limite efetivo é o menor entre o da regra e o da embalagem.",
        loading: "Lendo as regras de qualidade…",
        loadFailed: "Não foi possível ler as regras de qualidade.",
        packagingTitle: "Embalagens",
        packagingEmpty: "Nenhuma embalagem cadastrada.",
        rulesTitle: "Regras por categoria ou produto",
        rulesEmpty:
          'Nenhuma regra: o risco na chegada fica "sem dado" em todas as paradas.',
        name: "Nome",
        limit: "Limite (min depois de pronto)",
        limitNone: "sem limite",
        limitValue: "{{value}} min",
        tags: "Marcas da carga",
        tagsHelp: "separe por vírgula, ex.: quente, frito",
        incompatibleTags: "Não viaja com",
        active: "Ativa",
        inactive: "desativada",
        target: "Alvo",
        targetType: {
          CATEGORY: "Categoria",
          PRODUCT: "Produto",
        },
        targetPick: "Escolha o alvo",
        targetMissing: "alvo removido (regra ignorada)",
        targetsTruncated:
          "A lista de alvos foi cortada em 2000 itens; use a busca do cardápio para achar o id.",
        packaging: "Embalagem",
        packagingNone: "nenhuma",
        edit: "Editar",
        cancel: "Cancelar",
        save: "Salvar",
        saving: "Salvando…",
        saved: "Salvo.",
        newPackaging: "Nova embalagem",
        newRule: "Nova regra",
        create: "Criar",
        stale:
          "Outra pessoa mudou este cadastro enquanto você editava. A lista foi recarregada.",
        saveFailed: "Não foi possível salvar.",
        problems: {
          name: "Nome de 1 a 60 caracteres.",
          limit: "Limite de 1 a 240 minutos, ou vazio para sem limite.",
          tags: "Marcas com letras, números e _, até 8.",
          incompatibleTags: "Marcas com letras, números e _, até 8.",
          conflict: "Uma embalagem não é incompatível com a própria marca.",
          target: "Escolha a categoria ou o produto.",
          empty: "A regra precisa de um limite, uma embalagem ou uma marca.",
        },
        errors: {
          SINAPSE_PACKAGING_NAME_TAKEN:
            "Já existe uma embalagem com este nome.",
          SINAPSE_QUALITY_RULE_EXISTS:
            "Já existe uma regra para este alvo. Edite a existente.",
          SINAPSE_QUALITY_TARGET_NOT_FOUND:
            "O alvo não existe mais nesta filial.",
          SINAPSE_PACKAGING_INACTIVE:
            "Esta embalagem está desativada. Reative-a antes de usar.",
          SINAPSE_PACKAGING_NOT_FOUND: "Embalagem não encontrada nesta filial.",
        },
      },
      capacity: {
        title: "Capacidade por entregador",
        unit: "A carga é contada em itens (aprox.): a soma das quantidades dos itens do pedido, não volume nem peso da bolsa.",
        defaults:
          "Padrão desta filial: {{units}} itens (aprox.) e {{stops}} paradas por corrida. Quem não tem número próprio herda o padrão.",
        readOnly:
          "Só quem gerencia entregadores pode mudar a capacidade de cada um.",
        loadFailed: "Não foi possível ler os entregadores.",
        empty: "Nenhum entregador ativo nesta filial.",
        courier: "Entregador",
        vehicle: "Veículo",
        items: "Itens (aprox.)",
        stops: "Paradas",
        actions: "Salvar",
        itemsOf: "Itens (aprox.) de {{name}}",
        stopsOf: "Paradas de {{name}}",
        inherit: "herda ({{value}})",
        save: "Salvar",
        saved: "Salvo.",
        saveFailed: "Não foi possível salvar.",
        range: "Itens de 1 a 50 e paradas de 1 a 10; vazio herda o padrão.",
      },
    },
  },
} as const;

export default ptBRSinapseConfig;
export type PtBRSinapseConfigResource = typeof ptBRSinapseConfig;
