import ordersTerminal from "./pt-BR.settings-orders-terminal.ts";
import branches from "./pt-BR.settings-branches.ts";
import sections from "./pt-BR.settings-sections.ts";
import commercialSubscription from "./pt-BR.commercial-subscription.ts";
import { personalWorkspaceLabels } from "./pt-BR.settings-personal-workspaces.ts";
import { businessWorkspace } from "./pt-BR.settings-business-workspaces.ts";
import { branchExampleLabels } from "./pt-BR.settings-branch-examples.ts";
/**
 * Parte "settings" do catalogo pt-BR. Vive fora do nucleo porque so aparece
 * atras de uma unica fronteira lazy — a rota de Configuracoes — e quem nunca
 * abre essa tela nunca baixa estas linhas. Quem carrega a rota carrega a parte
 * junto (`withLocalePart`), entao nenhum componente chega a renderizar com
 * chave crua.
 *
 * POR QUE SAIU DO NUCLEO, e nao foi so uma limpeza. O chunk do catalogo base
 * chegou a menos de 1 KiB do limite que o gate de bundle impoe a uma rota lazy,
 * ou seja, a PROXIMA tela nova do produto reprovaria o gate qualquer que ela
 * fosse. `settings` era o maior namespace ainda no nucleo e o unico grande cujo
 * consumo e inteiramente local a uma rota — nenhum `t("settings.…")` existe
 * fora de `components/settings/`. O que atravessa aquela fronteira e
 * `settings.view` / `settings.manage`, que sao nomes de PERMISSAO e nao chaves
 * de traducao.
 */
const ptBRSettings = {
  ...commercialSubscription,
  settings: {
    ordersTerminal,
    personalWorkspace: personalWorkspaceLabels,
    businessWorkspace,
    branchExamples: branchExampleLabels,
    branches,
    sections,
    kit: {
      help: {
        open: "Ajuda sobre",
        what: "O que faz",
        where: "Onde aparece",
        how: "Como usar",
        impact: "Impacto da alteração",
      },
      crumb: {
        root: "Configurações",
        open: "Trocar de seção de Configurações",
        sections: "Seções de Configurações",
        draftElsewhere: "há alterações não salvas em outra seção",
        draftNote:
          "Há alterações não salvas em outra seção: salve ou descarte lá.",
      },
      // Só leitura, em duas linhas a 360 px (a frase longa de
      // `settings.readOnly` dava três).
      readOnly: "Só leitura: falta a permissão de alterar configurações.",
      nav: {
        label: "Destinos desta seção",
        group: "Ajustes",
        ok: "Tudo certo",
        issues_one: "{{count}} ponto pede atenção",
        issues_other: "{{count}} pontos pedem atenção",
        index: "Todas as configurações",
      },
      save: {
        saved: "Tudo salvo",
        savedAt: "Tudo salvo · {{time}}",
        saving: "Salvando…",
        error: "Não foi salvo · confira",
        draft: "Alteração não salva",
        session: "Atualizando seu acesso…",
        readonly: "Só leitura",
        idle: "Nada alterado",
        loading: "Carregando…",
        unread: "Leitura não confirmada",
      },
      board: { edit: "Editar" },
      drawer: {
        close: "Fechar",
        where: "Vale em: {{where}}",
        tabs: "Partes de {{title}}",
      },
      footer: {
        simple: "Cada escolha salva sozinha, na hora.",
        readOnly: "Só leitura: nada aqui grava.",
        blocked: "Nada grava até a leitura voltar.",
        listHint: "Cada item tem o próprio botão de salvar.",
        done: "Concluir",
        draftIdle: "Nada mudou ainda",
        dirty: "Não salvo",
        dirtyHint: "Salve ou descarte antes de sair.",
        saving: "Salvando…",
        savedAt: "Salvo às {{time}}",
        retry: "Tentar de novo",
        discard: "Descartar",
        discardAsk: "Descartar as alterações que não foram salvas?",
        keepEditing: "Continuar editando",
        discardConfirm: "Descartar",
      },
      field: {
        saving: "Salvando…",
        saved: "Salvo",
        savedTime: "às {{time}}",
        notSaved: "Não foi salvo",
        retry: "Tentar de novo",
      },
      preview: {
        title: "Prévia",
        current: "Na filial",
        show: "Ver como aparece",
        close: "Fechar a prévia",
        example: "Exemplo",
        draft: "Prévia · ainda não salvo",
      },
      mobile: {
        back: "Voltar ao início",
        areaOk: "Em dia",
        areaIssues_one: "{{count}} pendência",
        areaIssues_other: "{{count}} pendências",
      },
      index: {
        title: "Todas as configurações",
        search: "Buscar um ajuste",
        close: "Fechar o índice",
        result_one: "{{count}} ajuste",
        result_other: "{{count}} ajustes",
      },
    },
    arrivalLeave: {
      title: "Sair sem salvar os ajustes da ALI?",
      description: "Os ajustes ainda não salvos nesta tela serão descartados.",
      discard: "Descartar e sair",
      keep: "Continuar editando",
    },
    fiscalLeave: {
      title: "Sair sem guardar as alterações da nota fiscal?",
      description:
        "Os dados ainda não salvos, a planilha não aplicada e o certificado, senha ou CSC digitados serão descartados desta tela.",
      discard: "Descartar e sair",
      keep: "Continuar editando",
    },
    general: {
      leave: {
        title: "Descartar alterações de entrega?",
        description:
          "O endereço, o ponto no mapa ou as faixas que você editou ainda não foram salvos. Sair desta seção perde essas alterações.",
        discard: "Descartar e sair",
        keep: "Continuar editando",
      },
      help: {
        fuso: {
          what: "Define o relógio oficial desta filial.",
          how: "Escolha o fuso da cidade e confirme a troca após conferir a prévia.",
          impact:
            "Muda horários da loja e cortes de relatórios, reservas e caixa. Os aparelhos atualizam a região.",
        },
        moeda: {
          what: "Define a moeda usada para mostrar e cobrar os valores da filial.",
          how: "Confira preços e contratos antes de escolher e confirmar a moeda.",
          impact:
            "Nenhum valor é convertido. Um produto de 10 continua com o número 10 na nova moeda.",
        },
        idioma: {
          what: "Escolhe o idioma e o formato de números e datas no painel.",
          how: "Escolha a opção, confira a prévia e confirme a troca.",
          impact:
            "Toda a equipe desta filial recebe a alteração. Valores monetários continuam os mesmos.",
        },
        saida: {
          what: "Marca o endereço e a entrada usados para saída e retorno das entregas.",
          how: "Informe o endereço, localize no mapa, ajuste o pino na entrada e salve o ponto confirmado.",
          impact:
            "Distâncias, rotas e taxas usam este ponto após salvar. Localizar sozinho não salva a alteração.",
        },
        faixas: {
          what: "Define a região atendida e a taxa por distância.",
          how: "Revise o raio e cada faixa de distância e valor, depois use Salvar zonas.",
          impact:
            "As novas regras de entrega entram em vigor após salvar; os pedidos usam a cotação confirmada pelo servidor.",
        },
      },
      areas: {
        inicio: {
          label: "Início",
          question: "A filial marca a hora, o dinheiro e o idioma certos?",
        },
        entregas: {
          label: "Entregas",
          question: "De onde saem as entregas e quanto custa cada distância?",
        },
      },
      panels: {
        fuso: {
          title: "Fuso horário",
          question: "Que horas são na sua filial?",
          where: "reservas, caixa, turnos e relatórios",
        },
        moeda: {
          title: "Moeda",
          question: "Em que moeda a filial cobra?",
          where: "cardápio, loja online, contas e relatórios",
        },
        idioma: {
          title: "Idioma",
          question: "Em que idioma e formato a equipe lê?",
          where: "todo o painel desta filial, datas e números",
        },
        saida: {
          title: "Ponto de saída",
          question: "De onde saem as entregas?",
          where: "rotas, distância e taxa de cada entrega",
          tabs: { endereco: "Endereço", mapa: "Ponto no mapa" },
          tabsShort: { endereco: "Endereço", mapa: "Mapa" },
        },
        faixas: {
          title: "Faixas e taxas",
          question: "Quanto custa entregar em cada distância?",
          where: "taxa de entrega do pedido e raio atendido",
        },
      },
      home: {
        now: "Agora na filial",
        checks: "Está tudo certo?",
        hourOk: "Hora da filial: {{zone}} · {{offset}}",
        hourDevice:
          "Este aparelho marca {{time}} ({{zone}}): o painel segue a filial.",
        currencyOk: "Preços em {{currency}}",
        localeOk: "Painel em {{locale}}",
        deliveryOk: "Entregas saem de {{address}}",
        delivery_missing: "Entregas sem ponto de saída",
        delivery_unknown: "Não foi possível conferir as entregas",
        delivery_loading: "Conferindo as entregas…",
      },
      summary: { now: "Agora na filial" },
      cards: {
        saidaPoint: "ponto marcado no mapa",
        saidaOk: "Confirmado no mapa",
        saidaPin: "Saída e volta",
        saidaMissing: "Falta definir",
        saida_missing: "Sem ponto de saída",
        saida_unknown: "Não foi possível ler",
        saida_loading: "Conferindo…",
        faixasUnread: "Faixas ainda não lidas",
        faixasValue_one: "{{count}} faixa · raio de {{km}} km",
        faixasValue_other: "{{count}} faixas · raio de {{km}} km",
      },
      fuso: {
        deviceSame:
          "Este aparelho ({{zone}}) marca a mesma hora da filial: {{time}}.",
        deviceDiffers:
          "Este aparelho está em {{zone}} e marca {{time}}. O painel sempre mostra a hora da filial.",
        deviceUnknown:
          "O painel sempre mostra a hora da filial, qualquer que seja o fuso deste aparelho.",
        // A pergunta no cartão (decisão de 11/10/2026): o fuso move o horário
        // da loja online e o dia de corte de relatórios, caixa e reservas, e
        // recarrega todos os aparelhos da filial. Cada frase em até 2 linhas
        // a 360 px.
        confirm: {
          question: "Trocar o fuso da filial?",
          store:
            "Loja online, relatórios, caixa e reservas passam a seguir a hora de {{zone}}.",
          devices: "Todos os aparelhos da filial recarregam agora.",
          back: "Para voltar, troque o fuso de novo aqui.",
          keep: "Manter {{from}}",
          confirm: "Trocar o fuso",
        },
      },
      moeda: {
        keep: "Manter {{from}}",
        // A frase do diálogo antigo, em duas linhas a 360 px.
        noConversion:
          "Nenhum preço é convertido: cada produto mantém o número, na moeda nova.",
      },
      idioma: {
        effect: "Muda o idioma do painel de toda a equipe desta filial.",
        confirm: {
          question: "Trocar o idioma do painel desta filial?",
          team: "Toda a equipe desta filial passa a ver o painel em {{to}}.",
          format: "Datas, números e dinheiro passam ao formato {{to}}.",
          back: "Para voltar, troque o idioma de novo aqui.",
          keep: "Manter {{from}}",
          confirm: "Trocar o idioma",
        },
      },
      entregas: {
        readOnly:
          "Você vê, mas não altera: falta a permissão de configurar entregas.",
        saidaHint: "O ponto só vale depois de “Salvar ponto confirmado”.",
        faixasHint: "As faixas só valem depois de “Salvar zonas”.",
        // Com edição pendente no painel de entregas (2 linhas a 360 px).
        dirtyHint: "Não salvo: salve acima ou descarte.",
      },
      preview: {
        title: "Como aparece",
        order: "Pedido 0128 · Mesa 4",
        item1: "Prato executivo",
        item2: "Suco de laranja",
        total: "Total",
        reservation: "Reserva · {{date}} · {{time}}",
        cash: "Fechamento de caixa · {{date}}",
        hint: "Números de exemplo, no fuso, na moeda e no idioma da filial.",
        deliveryTitle: "Taxa por distância",
        upTo: "até {{km}} km",
        beyond: "além de {{km}} km",
        outOfRange: "fora do raio",
        lastZone: "Entre {{from}} e {{to}} km vale a taxa da última faixa.",
        deliveryLine: "Entrega a {{km}} km · taxa {{fee}}",
        noZones: "As faixas de entrega ainda não foram lidas.",
      },
    },
    kicker: "Configurações da filial",
    title: "Configurações",
    changeSection: "Trocar seção",
    subtitle:
      "Adapte as regras de operação do restaurante sem mexer no código.",
    usersTab: "Usuários e cargos",
    noPermission: "Você não tem permissão para acessar as configurações.",
    loading: "Carregando configurações…",
    loadError: "Não foi possível carregar as configurações.",
    saveError: "Erro ao salvar.",
    sensitive: "Sensível",
    tabs: {
      general: "Geral",
      financial: "Financeiro",
      cash: "Caixa",
      stock: "Estoque",
      orders: "Pedidos",
      production: "Produção",
      reservations: "Reservas",
      tables: "Mesas",
      map: "Mapa do salão",
      print: "Impressão",
      security: "Segurança e alertas",
      personalization: "Personalização",
      alertDelivery: "Aviso de alerta",
      // O nome da SECAO e o da aba (decisao do dono, SPEC §12.1): "Loja publica".
      // Os selos de origem do pedido ("Loja online") sao outro conceito e ficam.
      storefront: "Loja pública",
      paymentAccount: "Recebimento",
      sinapseArrival: "ALI Chegada",
      // Nota fiscal (passo F1): o texto chega com o painel, por import(), em
      // fiscal-locale.ts (fora de LOCALE_PARTS); aqui so o nome da aba.
      fiscal: "Nota fiscal",
    },

    /*
     * Aba "Impressão" — segunda metade. As chaves da filial dizem QUAIS
     * documentos a casa imprime; este bloco fala da OUTRA pergunta, que não
     * tinha tela nenhuma: em qual impressora deste terminal cada papel sai, e
     * como desfazer um vínculo errado.
     */
    printers: {
      native: {
        title: "Impressoras deste computador",
        description:
          "Escolha impressoras térmicas compatíveis com ESC/POS, instaladas no Windows. As rotas valem apenas neste computador.",
        refresh: "Atualizar lista",
        openSettings: "Dispositivos do MaWall",
        loading: "Carregando impressoras…",
        loadError: "Não foi possível carregar as impressoras deste computador.",
        empty:
          "Nenhuma impressora instalada. Adicione uma no Windows e atualize a lista.",
        unassigned: "Sem impressora definida",
        unavailable: "indisponível",
        missing:
          "A impressora salva não está disponível na lista. Atualize a lista ou escolha outra.",
        save: "Salvar",
        saving: "Salvando…",
        saveError: "Não foi possível salvar. A rota anterior foi mantida.",
        saved: "Rota salva neste computador.",
        settingsError: "Não foi possível abrir os dispositivos do MaWall.",
        submittedHint:
          "O envio confirma a entrada na fila do Windows. Confira a saída do papel.",
      },
      connectivityTitle: "Pedidos de todos os aparelhos",
      connectivityDescription:
        "Celulares, tablets e computadores enviam os pedidos para a filial. Configure as impressoras no computador central; os aparelhos dos garçons não precisam parear com elas. Mantenha o MaWall para Windows aberto com um usuário autorizado a consultar pedidos e documentos e a imprimir em cada destino configurado.",
      connectivityNetwork:
        "Rede ou Wi-Fi: instale a impressora térmica no computador central pelo endereço IP ou pelo driver do fabricante. Escolha a fila de cozinha, bar ou caixa abaixo.",
      connectivityBluetooth:
        "Bluetooth ou USB: pareie e instale a impressora no sistema do computador central. Ela precisa aparecer como impressora instalada e aceitar ESC/POS. Modelos Bluetooth que exigem um aplicativo próprio não são compatíveis automaticamente.",
      connectivityBrowser:
        "A conexão direta pelo navegador depende do aparelho e do modelo. iPhone e iPad podem enviar pedidos normalmente usando o computador central para imprimir.",
      title: "Impressoras deste terminal",
      description:
        "Cada tipo de documento sai na impressora que você escolheu aqui neste aparelho. O vínculo é do navegador deste terminal: não vale para os outros terminais da filial e não é enviado ao servidor.",
      unpaired: "Não pareado — a próxima impressão vai perguntar",
      forget: "Esquecer",
      forgetHint:
        "Esquecer não imprime nada e não apaga documento: apenas desfaz o vínculo. Na próxima impressão desse tipo o navegador pergunta de novo qual é a impressora, e a sua escolha passa a valer daí em diante.",
      ambiguous_one: "Impressora única com este modelo.",
      ambiguous_other:
        "{{count}} impressoras do mesmo modelo estão autorizadas aqui, e o navegador não sabe diferenciá-las: a escolha será pedida a cada vez que o terminal for recarregado.",
      unsupported:
        "A impressão térmica direta não está disponível neste navegador. Os pedidos continuam chegando ao computador central; para configurar uma conexão serial local, use Chrome ou Edge compatível.",
      roleKitchen: "Cozinha (comandas de preparo)",
      roleBar: "Bar (comandas de bebida)",
      roleCashier: "Caixa (pré-conta, conta, recibo e resumo)",
    },

    /*
     * Aba "Recebimento". A conta que recebe o dinheiro das vendas DESTA filial.
     *
     * Cada estado tem uma explicação própria porque cada um tem um caminho de
     * volta diferente. Colapsar "nunca vinculou" com "o vínculo caiu" foi o
     * defeito que a auditoria de 180 dias descreveu: o lojista lia que nunca
     * tinha vinculado uma conta que ele mesmo havia vinculado meio ano antes.
     */
    pagbank: {
      kicker: "Dinheiro",
      title: "PagBank",
      subtitle:
        "Uma segunda opção ao lado do Mercado Pago: conecte a conta PagBank do restaurante e o dinheiro cai direto nela. Você autoriza na tela do próprio PagBank; o MaWall não vê a sua senha.",
      loading: "Carregando…",
      loadFailed: "Não foi possível consultar a conta PagBank.",
      state: {
        NEVER_LINKED: "Não conectada",
        PENDING_AUTHORIZATION: "Aguardando autorização",
        ACTIVE: "Recebendo",
        REVOKED: "Desconectada",
        SUSPENDED: "Suspensa",
      },
      notConfigured:
        "O PagBank ainda não foi ativado neste ambiente do MaWall. Fale com o suporte.",
      account: "Conta",
      card: "Cartão",
      cardReady: "Pronto",
      cardPending: "Sem chave do cartão — reconecte",
      identity: "Dados do titular",
      identityHint:
        "O PagBank exige o e-mail e o CPF/CNPJ da conta em toda cobrança.",
      identityEmail: "E-mail da conta PagBank",
      identityTaxId: "CPF ou CNPJ do titular",
      identitySave: "Salvar dados",
      identitySaved: "Dados salvos.",
      connect: "Conectar PagBank",
      reconnect: "Reconectar",
      opening: "Abrindo o PagBank…",
      disconnect: "Desconectar",
      disconnectConfirm: "Desconectar a conta PagBank? Pix e cartão voltam para o Mercado Pago.",
      disconnecting: "Desconectando…",
      cancel: "Cancelar",
      returned: {
        vinculado: "Conta PagBank conectada.",
        recusado: "A autorização foi cancelada no PagBank.",
        other: "Não foi possível concluir a conexão. Tente de novo.",
      },
      routing: {
        title: "Quem recebe no link público",
        hint: "Escolha por forma de pagamento. Cobranças já feitas continuam na conta em que foram pagas.",
        pix: "Pix",
        card: "Cartão de crédito",
        mercadopago: "Mercado Pago",
        pagbank: "PagBank",
        saved: "Escolha salva.",
        fallback: "{{chosen}} não está pronto para receber. Quem recebe agora é o {{effective}}.",
      },
      storefrontCardReady:
        "O cartão está pronto pela conta PagBank. O selo acima diz o que a loja publicada oferece.",
      mfaRequired: "Ative a verificação em duas etapas para conectar contas de recebimento.",
      errors: {
        generic: "Não foi possível concluir. Nada foi alterado.",
      },
    },
    paymentAccount: {
      kicker: "Dinheiro",
      title: "Conta que recebe",
      subtitle:
        "As vendas online desta filial caem direto na conta do Mercado Pago que você autorizar aqui. O MaWall não guarda a sua senha nem a sua chave: você autoriza na tela do próprio Mercado Pago e pode revogar por lá quando quiser.",
      loading: "Carregando…",
      loadFailed:
        "Não foi possível carregar o estado da conta de recebimento. Nada aqui foi alterado — tente de novo.",
      sandbox: "Conta de teste",
      environment: {
        label: "Ambiente da próxima autorização",
        production: "Produção — vendas reais",
        sandbox: "Teste — sem dinheiro real",
        help: "A escolha só entra em vigor depois de concluir a autorização. Vale para Pix, cartão e Point desta filial.",
        testNotice:
          "Use contas e cartões de teste. Pagamentos simulados não representam dinheiro recebido; volte para produção antes de vender.",
        sessionHint:
          "O Mercado Pago usa a conta que estiver aberta no navegador. Entre na conta vendedora desejada antes de continuar.",
        confirm: "Esta autorização será para: {{environment}}.",
      },
      branchHint:
        "Entre em uma filial para ver e alterar a conta que recebe. Cada filial tem a sua.",
      /*
       * O AVISO QUE EVITA UMA DESCOBERTA PELO CLIENTE.
       *
       * Uma filial vinculada antes de a chave pública passar a ser gravada tem
       * Pix funcionando e cartão não. Sem esta linha, o painel diz "Recebendo",
       * o lojista conclui que está tudo de pé, e quem descobre a diferença é um
       * cliente tentando pagar com cartão no link.
       */
      cardPending:
        "Esta conta recebe por Pix, mas ainda não recebe por cartão: a autorização foi feita antes de o cartão existir aqui. Refaça o vínculo para habilitar — o Pix continua funcionando durante todo o processo.",
      state: {
        VINCULADA: "Recebendo",
        VINCULADA_SANDBOX: "Modo de teste",
        VINCULADA_VENCIDA: "Autorização vencida",
        PENDENTE: "Autorização não concluída",
        REVOGADA: "Vínculo revogado",
        SUSPENSA: "Vínculo suspenso",
        NUNCA: "Sem conta vinculada",
        SEM_OAUTH: "Indisponível neste ambiente",
        SEM_FILIAL: "Escolha uma filial",
      },
      explain: {
        VINCULADA:
          "O Pix online desta filial credita a conta abaixo. Refazer o vínculo troca a conta que recebe a partir da próxima venda; as cobranças já emitidas continuam apontando para a conta anterior.",
        VINCULADA_SANDBOX:
          "Este vínculo usa o ambiente de teste do Mercado Pago. Pagamentos simulados não movimentam dinheiro real. Refaça a autorização em produção antes de vender.",
        PENDENTE:
          "Você começou o vínculo mas não terminou a autorização no Mercado Pago. Enquanto isso, esta filial não consegue cobrar por Pix online. Clique de novo para retomar.",
        REVOGADA:
          "O vínculo desta filial foi desfeito — por você aqui, ou revogando o acesso no painel do Mercado Pago. Enquanto não for refeito, o Pix online desta filial não cobra.",
        SUSPENSA:
          "O vínculo desta filial está suspenso pelo MaWall. Fale com o suporte antes de refazer.",
        NUNCA:
          "Esta filial ainda não tem conta de recebimento. Sem ela, o Pix online não é oferecido ao cliente — nenhuma venda cai em conta errada, ela simplesmente não acontece.",
        SEM_OAUTH:
          "Este ambiente não está configurado para vincular contas do Mercado Pago. Não há o que fazer nesta tela.",
        SEM_FILIAL:
          "Você está em uma sessão que enxerga a conta inteira, e a conta que recebe é por filial. Entre na filial para ver o estado dela.",
      },
      facts: {
        name: "Nome da conta",
        account: "Conta no Mercado Pago",
        authorizedAt: "Autorizada em",
        revokedAt: "Revogada em",
      },
      renewal: {
        soon_one:
          "A autorização desta conta vence em {{count}} dia. A renovação é automática, mas se ela falhar o Pix desta filial para. Refazer o vínculo agora custa um clique.",
        soon_other:
          "A autorização desta conta vence em {{count}} dias. A renovação é automática, mas se ela falhar o Pix desta filial para. Refazer o vínculo agora custa um clique.",
        today:
          "A autorização desta conta vence hoje. Se a renovação automática falhar, o Pix desta filial para — refazer o vínculo agora custa um clique.",
        expired:
          "A autorização desta conta venceu. O Pix online desta filial não cobra até o vínculo ser refeito.",
      },
      callback: {
        linkedSandbox:
          "Vínculo de teste concluído. Os pagamentos desta filial serão simulados.",
        environment_mismatch:
          "O Mercado Pago devolveu credenciais de um ambiente diferente do solicitado. O vínculo anterior foi preservado; confira a conta e refaça a autorização.",
        state_stale:
          "O vínculo mudou enquanto a autorização estava aberta. A conta atual foi preservada. Recarregue o painel e comece novamente.",
        linked:
          "Conta vinculada. As próximas vendas online desta filial caem nela.",
        linkedUnverified:
          "O Mercado Pago disse que autorizou, mas ainda não vemos a conta ativa aqui. Recarregue em instantes; se continuar assim, refaça o vínculo.",
        refused:
          "A autorização não foi concluída. Nada mudou — a conta que recebia antes continua a mesma.",
        account_already_linked_elsewhere:
          "Esta conta do Mercado Pago já está vinculada a outro estabelecimento. Confira se você autorizou com a conta certa — a pessoal e a do sócio são as trocas mais comuns.",
        state_invalid:
          "A autorização expirou no caminho de volta. Comece de novo; leva um clique.",
        exchange_refused:
          "O Mercado Pago recusou a troca de autorização. Tente de novo; se persistir, confira se a conta usada é uma conta de vendedor.",
        oauth_not_configured:
          "Este ambiente não está configurado para vincular contas do Mercado Pago.",
        account_not_pending:
          "Não encontramos o vínculo que estava em andamento. Comece de novo.",
      },
      actions: {
        link: "Vincular conta do Mercado Pago",
        relink: "Trocar a conta que recebe",
        unlink: "Desvincular",
        opening: "Abrindo o Mercado Pago…",
        cancelPending: "Cancelar autorização em andamento",
      },
      unlink: {
        reasonLabel: "Motivo (opcional)",
        reasonPlaceholder: "Ex.: autorizei com a conta pessoal",
        warning:
          "Depois de desvincular, esta filial para de receber pelas três formas que usam esta conta: Pix no link, cartão no link e a maquininha Point. Até um novo vínculo, nenhuma delas cobra. As cobranças já pagas e o histórico de qual conta recebeu o quê continuam intactos.",
        working: "Desvinculando…",
        done: "Conta desvinculada. Esta filial não recebe online até um novo vínculo.",
        confirm: "Desvincular esta conta",
        cancel: "Manter como está",
      },
      errors: {
        notConfigured:
          "Este ambiente não está configurado para vincular contas do Mercado Pago.",
        branchRequired:
          "Entre na filial que vai receber os pagamentos para vincular a conta.",
        generic: "Não foi possível concluir. Nada aqui foi alterado.",
        suspended:
          "O vínculo desta filial está suspenso pelo MaWall. Fale com o suporte antes de refazer.",
      },
      relink: {
        body: "Hoje as vendas online desta filial caem na conta {{account}}. Ao continuar, você escolhe outra conta no Mercado Pago; a troca vale a partir da próxima venda.",
        confirm: "Continuar e escolher outra conta",
        cancel: "Manter esta conta",
      },
      storefront: {
        pixOff:
          "A conta está vinculada, mas a loja desta filial não oferece Pix online agora — o Pix está desligado nas configurações da loja ou fechado neste ambiente. Nenhum cliente vê Pix até isso mudar.",
        cardOff:
          "A conta aceita cartão, mas a loja desta filial não oferece cartão online agora — está desligado nas configurações da loja ou fechado neste ambiente.",
      },
      updatedAt:
        "Estado lido às {{at}}. Atualiza sozinho a cada dois minutos e meio.",
      /* O servidor recusa vincular sem segundo fator cadastrado
         (MFA_ENROLLMENT_REQUIRED). Dizer isso ANTES do clique, e nao depois. */
      mfaRequired:
        "Vincular ou trocar a conta exige o segundo fator cadastrado. Cadastre em Minha segurança e volte aqui.",
    },
    /*
     * A MAQUININHA PAREADA COM A FILIAL.
     *
     * Mesma forma do painel vizinho — situação derivada, explicação e ação —,
     * mas com um estado a mais que não existe no vínculo: a maquininha pode
     * estar pareada, ativa, aparecendo na lista, e mesmo assim IGNORAR tudo o
     * que o sistema manda. É o modo autônomo, e ele não produz erro em lugar
     * nenhum: o garçom toca "Débito" e o aparelho simplesmente não acende. Por
     * isso ele tem cracha próprio, frase própria e aviso em destaque.
     */
    pointTerminal: {
      kicker: "Maquininha",
      title: "Maquininha da filial",
      subtitle:
        "Pareie a maquininha Mercado Pago Point desta filial e o garçom passa a cobrar débito e crédito pela tela: o aparelho acorda sozinho pedindo o cartão, e o comprovante sai com NSU como em qualquer venda no cartão.",
      /* Com a parede de release fechada o subtítulo não pode prometer no
         presente o que a linha seguinte diz que não está liberado. */
      subtitleReleaseOff:
        "Quando a cobrança pela maquininha for liberada, o garçom passa a cobrar débito e crédito pela tela. Até lá, esta aba serve para ver e desemparelhar aparelhos já pareados.",
      loading: "Carregando…",
      releaseOff:
        "Cobrança na maquininha ainda não está liberada nesta versão.",
      releaseOffBody:
        "O pareamento existe e está pronto, mas continua atrás de um bloqueio que só uma maquininha de verdade fecha: venda, cancelamento, queda e retomada no aparelho. Enquanto isso, o garçom cobra na maquininha à mão e anota o pagamento na comanda — o Pix e o cartão no link público não dependem disto.",
      releaseOffExit:
        "Aparelhos pareados antes deste bloqueio continuam listados abaixo e podem ser desemparelhados: a parede não tranca a porta de saída.",
      loadFailed:
        "Não foi possível ler o estado da maquininha desta filial. Nada aqui foi alterado — tente de novo.",
      state: {
        SEM_CONTA: "Sem conta vinculada",
        SEM_MAQUININHA: "Nenhuma maquininha pareada",
        INATIVA: "Maquininha desativada",
        MODO_AUTONOMO: "Em modo autônomo",
        PRONTA: "Pronta para cobrar",
      },
      explain: {
        SEM_CONTA:
          "Sem uma conta de recebimento vinculada não há como falar com maquininha nenhuma: é a conta que diz de quem são os aparelhos. Vincule a conta no painel acima e volte aqui.",
        SEM_MAQUININHA:
          "A conta está vinculada, mas nenhum aparelho foi pareado com esta filial. Enquanto isso, o garçom continua cobrando na maquininha à mão e anotando o pagamento depois.",
        INATIVA:
          "Existe uma maquininha pareada com esta filial, mas ela está desativada e não recebe cobrança do sistema. Reative abaixo, ou desemparelhe se o aparelho saiu desta loja.",
        MODO_AUTONOMO:
          "A maquininha está pareada e ativa, mas configurada para trabalhar sozinha: ela ignora as cobranças que o sistema envia. Ligue o modo integrado para que a tela do garçom acorde o aparelho.",
        PRONTA:
          "O garçom já pode tocar em Débito ou Crédito na comanda: o valor vai para o aparelho abaixo, o cliente encosta o cartão, e o pagamento entra na conta sozinho.",
      },
      /*
       * O AVISO QUE EVITA A FALHA MAIS SILENCIOSA DESTE FLUXO.
       *
       * Sem ele o painel diria "pareada" e o lojista concluiria que está tudo
       * de pé. Quem descobre a diferença é o garçom, com o cliente na frente,
       * tocando num botão que não faz nada.
       */
      autonomousWarning:
        "Nada acende na maquininha quando o garçom cobra. O aparelho está no modo em que o valor é digitado nele mesmo, e cobranças vindas do sistema são descartadas sem erro — nem a tela do garçom nem esta aqui teriam como perceber.",
      facts: {
        device: "Número de série",
        /* O campo é escrito quando o provedor responde por este aparelho: no
           pareamento, na reativação e a cada "Procurar maquininhas", que
           reconcilia o modo real. Chamá-lo de "vista pela última vez" afirmava
           uma telemetria que não existe. */
        lastSeen: "Confirmada pelo provedor em",
        never:
          "Ainda não conferida com o provedor: toque em Procurar maquininhas.",
      },
      badges: {
        autonomous: "Modo autônomo",
        inactive: "Desativada",
        ready: "Aceita cobrança do sistema",
      },
      actions: {
        discover: "Procurar maquininhas",
        discovering: "Procurando…",
        rediscover: "Procurar de novo e conferir o modo",
        pair: "Parear",
        pairing: "Pareando…",
        activate: "Reativar",
        activating: "Reativando…",
        enableRemote: "Ligar o modo integrado",
        enablingRemote: "Ligando o modo integrado…",
        unpair: "Desemparelhar",
        unpairing: "Desemparelhando…",
        cancel: "Fechar",
        keepPaired: "Manter pareada",
        keepCurrent: "Manter a atual",
      },
      /*
       * TROCAR A MAQUININHA ATIVA DA FILIAL pede confirmação. Parear e reativar
       * desativam a que está ativa no mesmo instante, e a tela não dizia qual
       * saía do ar — enquanto a ação menos perigosa (desemparelhar) tinha
       * confirmação.
       */
      switchActive: {
        title: "Trocar a maquininha ativa?",
        body: "A filial cobra por uma maquininha de cada vez. Ao continuar, {{next}} passa a receber as cobranças e {{current}} para de receber na hora — o garçom que estiver cobrando nela agora fica sem resposta.",
        confirm: "Trocar para {{next}}",
      },
      labelCounter: "{{used}} de {{max}} caracteres",
      discover: {
        title: "Aparelhos que o Mercado Pago vê nesta conta",
        empty:
          "A conta não tem nenhum aparelho. Ligue a maquininha na energia e no wi-fi, espere ela aparecer no aplicativo do Mercado Pago, e procure de novo.",
        labelLabel: "Apelido do aparelho",
        labelPlaceholder: "Ex.: maquininha do salão",
        /* O apelido é o que o GARÇOM lê na hora de cobrar. Um número de série
           ali não diz para qual aparelho olhar quando há dois no balcão. */
        labelHint:
          "É este nome que o garçom vê na tela ao cobrar. Use o lugar, não o modelo.",
        autonomous:
          "Este aparelho está em modo autônomo e vai ignorar as cobranças do sistema até o modo integrado ser ligado nele.",
        reconciled:
          "O modo de cada maquininha já pareada foi conferido com o provedor agora.",
      },
      unpair: {
        confirm: "Desemparelhar esta maquininha",
        warning:
          "Desemparelhar não apaga nada do que já foi cobrado: os pagamentos deste aparelho continuam na comanda, com NSU e comprovante. O que para é o envio de novas cobranças para ele — e o aparelho volta ao modo autônomo, em que o valor é digitado nele mesmo.",
        restored:
          "{{label}} foi desemparelhada e voltou ao modo autônomo: já aceita valor digitado no próprio aparelho.",
        notRestored:
          "{{label}} foi desemparelhada, mas o aparelho NÃO voltou ao modo autônomo: o provedor não aceitou a troca. Até alguém mudar o modo no menu da própria maquininha (Configurações → Modo de operação → Autônomo), ela não aceita valor digitado nem recebe cobrança do sistema.",
      },
      /*
       * OS SEIS MOTIVOS DE RECUSA DO SERVIDOR, do ponto de vista de quem
       * administra. São as mesmas seis causas que o garçom vê, com a diferença
       * de que aqui há o que clicar para quase todas.
       */
      unavailable: {
        NO_ACCOUNT_LINKED:
          "Esta filial não tem conta de recebimento vinculada. Vincule a conta no painel acima; sem ela não há como listar nem parear aparelho nenhum.",
        ACCOUNT_REVOKED:
          "O vínculo desta conta foi revogado no Mercado Pago. Refaça a autorização no painel acima — a maquininha volta a responder assim que a conta voltar.",
        CREDENTIAL_UNREADABLE:
          "Não foi possível ler a credencial desta conta agora. Costuma passar sozinho: tente de novo em instantes. Se insistir, refaça o vínculo no painel acima.",
        NO_TERMINAL_PAIRED:
          "Nenhuma maquininha está pareada com esta filial. Toque em Procurar maquininhas para listar os aparelhos da conta.",
        TERMINAL_NOT_ACCEPTING:
          "O aparelho está em modo autônomo e recusa ordens vindas da rede. Toque em Ligar o modo integrado ao lado dele nesta tela — é o mesmo que o sistema faz ao parear — e tente de novo.",
        DISABLED_FOR_BRANCH:
          "Cobrar pela maquininha está desligado para esta filial. Isso é uma decisão de configuração, não uma falha do aparelho.",
        PROVIDER_UNREACHABLE:
          "O provedor da maquininha não respondeu agora. Nada aqui foi alterado — tente de novo em instantes.",
      },
      errors: {
        generic: "Não foi possível concluir. Nada aqui foi alterado.",
        labelRequired: "Dê um apelido ao aparelho antes de parear.",
      },
    },
    /*
     * Aba "Link público". Todo o texto da tela mora aqui — inclusive o dos
     * tetos, que é a parte que precisa ser LIDA sob pressão e por isso não
     * pode ser um rótulo com o nome da coluna do banco.
     */
    /**
     * Promoções (cupom). A tela que faltava para cinco rotas que já existiam.
     *
     * `wall.blocked` é a frase mais importante do bloco: com a capacidade de
     * release desligada, a loja pública recusa o cupom em SILÊNCIO. Sem esta
     * frase o dono divulga um código que não funciona e só descobre pela
     * reclamação do cliente.
     */
    coupons: {
      title: "Promoções",
      hint: "Cupons que o cliente digita no link público. Quem gerencia a filial cria, pausa e encerra.",
      wall: {
        blockedTitle: "O cliente ainda não vê estes cupons. ",
        blocked:
          "A aplicação de cupom na loja pública está desligada nesta versão, então um código divulgado agora seria recusado sem aviso ao cliente. O cadastro fica guardado e passa a valer quando a liberação for feita.",
      },
      status: {
        ALL: "Todos",
        ACTIVE: "Ativo",
        PAUSED: "Pausado",
        SCHEDULED: "Agendado",
        EXPIRED: "Vencido",
      },
      type: {
        PERCENT: "Desconto percentual",
        FIXED: "Desconto em reais",
        FREE_SHIPPING: "Frete grátis",
      },
      field: {
        code: "Código",
        codePlaceholder: "BEMVINDO10",
        codePreview: "O cliente vai digitar: {{code}}",
        type: "Tipo",
        percent: "Desconto (%)",
        amount: "Desconto (R$)",
        minSubtotal: "Pedido mínimo",
        noFloor: "Sem mínimo",
        maxRedemptions: "Limite total de usos",
        noCap: "Sem limite",
        perPhone: "Usos por telefone",
        perPhoneWarning:
          "Com 1, cada cliente usa uma única vez — é uma promoção de primeira compra. Use 0 para permitir sempre.",
        pickup: "Vale na retirada",
        delivery: "Vale na entrega",
      },
      new: "Nova promoção",
      save: "Criar promoção",
      update: "Salvar promoção",
      cancel: "Cancelar",
      pause: "Pausar",
      resume: "Reativar",
      endNow: "Encerrar agora",
      endNowHint:
        "Baixa o limite para o número de usos já feitos. O histórico continua.",
      loading: "Carregando promoções…",
      reload: "Recarregar",
      empty: "Nenhuma promoção com esse filtro.",
      valuePercent: "{{value}}% de desconto",
      valueFixed: "{{value}} de desconto",
      floor: "mínimo {{value}}",
      usage: "{{redeemed}} de {{cap}} usos",
      noCapShort: "ilimitado",
      exhausted: "Limite atingido: não pega mais.",
      showUsage: "Ver uso",
      hideUsage: "Ocultar uso",
      ledger: "{{count}} resgate(s) registrado(s)",
      lastRedeemed: "Último uso em {{date}}",
      neverRedeemed: "Nunca foi usado.",
      /** Contador e livro divergentes: esta é a única tela onde os dois se encontram. */
      ledgerMismatch:
        "Divergência: o contador diz {{counter}} e o registro tem {{ledger}}. Avise o suporte.",
      errors: {
        CODE_TOO_SHORT: "O código precisa de ao menos 3 caracteres.",
        CODE_CHARSET:
          "Use apenas letras e números — o cliente vai redigitar no celular.",
        CODE_TAKEN: "Já existe uma promoção com esse código nesta filial.",
        PERCENT_REQUIRED: "Informe o percentual de desconto.",
        PERCENT_OUT_OF_RANGE: "O desconto percentual vai de 1% a 100%.",
        AMOUNT_REQUIRED: "Informe o valor de desconto.",
        AMOUNT_OUT_OF_RANGE: "O valor de desconto está fora do limite aceito.",
        VALUE_NOT_FOR_TYPE:
          "Este tipo não carrega esse valor. Escolha um dos dois.",
        MIN_SUBTOTAL_OUT_OF_RANGE:
          "O pedido mínimo está fora do limite aceito.",
        WINDOW_INVERTED: "A data de fim precisa vir depois da de início.",
        NO_FULFILLMENT:
          "A promoção precisa valer para retirada, para entrega, ou para as duas.",
        unknown: "Não foi possível salvar a promoção.",
      },
    },
    storefront: {
      title: "Link público de pedidos",
      subtitle:
        "Um endereço só seu para compartilhar com seus clientes. Quem abrir vê o cardápio e faz o pedido sem precisar de conta.",
      loading: "Carregando…",
      saveFailed: "Não foi possível salvar.",
      // Recusa de validação com a frase padrão do servidor (em inglês, com o
      // nome técnico do campo): a tela diz isto, embaixo do campo.
      fieldRefused: "Não foi salvo · confira o valor.",
      // Um por mutação concluída: cada campo grava sozinho no blur e, sem
      // isto, "salvou" e "nada aconteceu" eram indistinguíveis na tela.
      saved: "Alteração salva. A loja já responde com o novo valor.",
      loadFailed:
        "Não foi possível carregar as configurações do link público. Nada aqui foi alterado — tente de novo.",
      address: {
        label: "Endereço do link",
        placeholder: "nome-do-seu-restaurante",
        hint: "Letras minúsculas, números e hífen. Ao trocar, o endereço anterior continua funcionando e redireciona para o novo — mas fica reservado para sempre e não pode ser usado por outro restaurante.",
        save: "Salvar endereço",
        saving: "Salvando…",
      },
      link: {
        copy: "Copiar link",
        copied: "Copiado",
        open: "Abrir",
      },
      published: {
        label: "Link publicado",
        on: "O link está publicado. Confira os horários, as formas de receber e o pagamento antes de divulgar.",
        off: "O link responde como inexistente. Ninguém consegue pedir.",
      },
      pickup: {
        label: "Aceitar retirada",
        on: "O cliente pode escolher buscar o pedido na loja.",
        off: "Ninguém consegue pedir para buscar na loja; sobra apenas a entrega.",
      },
      delivery: {
        label: "Aceitar entrega",
        on: "O cliente informa o endereço, o sistema calcula a taxa e o pedido nasce como entrega.",
        off: "O link não oferece entrega. Marque antes onde a filial fica, em Entregas, ou a taxa sai zerada.",
      },
      autoAccept: {
        label: "Aceitar pedidos automaticamente",
        on: "O pedido do link vira comanda sozinho e vai para a cozinha. Se o preço tiver mudado ou faltar item, ele volta para a fila esperando você.",
        off: "Cada pedido do link espera você aceitar antes de virar comanda. É o mais seguro.",
      },
      minOrder: "Pedido mínimo",
      prepMin: "Preparo — mínimo",
      prepMax: "Preparo — máximo",
      // O par invertido barrado no campo, com o número que o resolveria: a
      // frase genérica "fora da faixa" não serve, porque a faixa aqui é o
      // OUTRO campo, não o DTO.
      prepOrder: {
        minAboveMax:
          "O mínimo não pode passar o máximo, que hoje é {{max}} min.",
        maxBelowMin:
          "O máximo não pode ficar abaixo do mínimo, que hoje é {{min}} min.",
      },
      unitCurrency: "moeda",
      unitMinutes: "min",
      notice: {
        label: "Aviso no topo da loja",
        placeholder: "Ex.: hoje a entrega sai só até as 22h",
        hint: "Aparece para todo mundo que abrir o link. Deixe vazio para não mostrar nada.",
      },
      retired: {
        label: "Endereços anteriores",
        hint: "Continuam redirecionando para o link atual e seguem reservados.",
      },

      /*
       * Horário de funcionamento (C1). O aviso de grade vazia é o texto mais
       * importante do bloco: sem faixa cadastrada a loja pública abre e fecha
       * junto com o TURNO DO CAIXA — um fallback que nenhum cliente conhece.
       */
      hours: {
        title: "Horário de funcionamento",
        subtitle:
          "Quando a loja pública aceita pedidos. A grade vale toda semana; as exceções por data valem mais que a grade no dia marcado.",
        loadFailed:
          "Não foi possível carregar os horários. Nada aqui foi alterado — tente de novo.",
        emptyWarning:
          "Sem grade, a loja abre e fecha junto com o turno do caixa — cadastre os horários.",
        timezone: "Fuso horário da filial: {{tz}}.",
        midnightHint:
          "Fechar antes de abrir vale e significa madrugada adentro (ex.: 18:00 às 02:00).",
        days: {
          0: "Domingo",
          1: "Segunda-feira",
          2: "Terça-feira",
          3: "Quarta-feira",
          4: "Quinta-feira",
          5: "Sexta-feira",
          6: "Sábado",
        },
        closedDay: "Fechado — sem faixas neste dia.",
        addWindow: "Adicionar faixa",
        removeWindow: "Remover esta faixa",
        opensAt: "Abre",
        closesAt: "Fecha",
        save: "Salvar horários",
        saving: "Salvando…",
        saved: "Horários salvos. A loja passa a abrir e fechar por esta grade.",
        savedEmpty:
          "Grade removida. A loja volta a abrir e fechar junto com o turno do caixa.",
        errors: {
          time: "Use HH:MM entre 00:00 e 23:59.",
          duplicate: "Há duas faixas começando no mesmo horário neste dia.",
          tooMany: "A semana aceita no máximo {{max}} faixas.",
        },
        exceptions: {
          title: "Exceções por data",
          hint: "Feriado fechado ou um dia que abre em horário diferente. No dia marcado, a exceção vale e a grade não.",
          empty: "Nenhuma exceção futura cadastrada.",
          closedBadge: "Fechado",
          dateLabel: "Data",
          noteLabel: "Anotação (opcional)",
          notePlaceholder: "Ex.: feriado, confraternização da equipe",
          kindLabel: "O que acontece nesse dia",
          kindClosed: "Fechado o dia todo",
          kindSpecial: "Abre em horário diferente",
          add: "Adicionar exceção",
          adding: "Adicionando…",
          added: "Exceção registrada.",
          removed: "Exceção removida.",
          remove: "Remover a exceção de {{date}}",
          errors: {
            date: "Escolha a data da exceção.",
            times:
              "Um dia aberto em horário diferente precisa dos dois horários.",
          },
        },
      },
      /*
       * Pausa temporária. O hint do motivo diz a VERDADE do servidor: o texto
       * fica para quem administra e NÃO entra na rota anônima da loja — texto
       * livre de configuração numa rota pública viraria publicação aberta.
       */
      pause: {
        title: "Pausa temporária",
        subtitle:
          "“Estamos lotados, volto em 40 minutos.” A pausa expira sozinha: a loja reabre no horário sem depender de alguém lembrar de despausar.",
        statusPaused: "Loja pausada até {{until}}.",
        reasonShown: "Motivo registrado: “{{reason}}”.",
        statusActive:
          "Sem pausa vigente. A loja segue a grade de horários acima.",
        reasonLabel: "Motivo (opcional)",
        reasonPlaceholder: "Ex.: cozinha lotada",
        reasonHint:
          "O motivo fica registrado aqui, para a sua equipe. O cliente vê a loja pausada e o horário em que ela volta — este texto não aparece para ele.",
        minutes: "Pausar {{minutes}} min",
        resume: "Reabrir agora",
        pausedToast: "Loja pausada até {{until}}.",
        resumedToast: "Pausa encerrada. A loja voltou a seguir a grade.",
        failed: "Não foi possível alterar a pausa.",
      },

      funnel: {
        title: "O link está vendendo?",
        window: "Últimas {{hours}} horas",
        visits: "Abriram a loja",
        orders: "Fizeram pedido",
        conversion: "Conversão",
      },
      payment: {
        title: "Pagamento pelo site",
        // SEM PROMESSA FIXA SOBRE ESTADO (relatorio de 01/10/2026, X21). Este
        // subtitulo dizia "dinheiro, cartao e Pix na entrega estao sempre
        // disponiveis" desde antes de as tres ganharem interruptor — e a loja
        // Design tinha duas delas desligadas. O estado de cada forma agora vem
        // do selo ao lado dela (lib/storefront-payment-status.ts), lido da
        // loja publicada; o texto so explica como ler o selo.
        subtitle:
          "Como o cliente paga dentro do link. O selo ao lado de cada forma mostra se ela já aparece na loja publicada. O que se paga na porta fica em Pagamento na entrega.",
        // O estado PUBLICADO de cada forma: ligado aqui e oferecido la.
        status: {
          active: "Ativo na loja",
          off: "Desligado",
          pending: "Aguardando liberação",
          unpublished: "Ligado · loja fora do ar",
          unverified: "Ligado · ainda não conferido",
          // A loja publicada recusa TODO pedido (Pix exigido, Pix da plataforma desligado).
          blocked: "Ligado · nenhum pedido entra",
        },
        // Por que uma forma ligada ainda nao aparece. Cada frase nomeia so as
        // chaves que o servidor de fato confere para aquela forma
        // (online-pix-policy.ts, online-card-policy.ts, onDeliveryPayment).
        pending: {
          onlinePix:
            "Ligado aqui, mas a loja ainda não mostra o Pix: falta a conta Mercado Pago da filial (em Recebimento) ou a liberação do Pix online na plataforma.",
          onlineCard:
            "Ligado aqui, mas a loja ainda não mostra o cartão: falta a conta Mercado Pago da filial (em Recebimento) ou a liberação do cartão online na plataforma.",
          voucher:
            "Ligado aqui, mas a loja ainda não mostra o vale: a liberação do vale-refeição na plataforma está desligada.",
          cashOnDelivery:
            "Ligado aqui; a loja publicada ainda mostra a versão anterior. Confira de novo em instantes.",
          cardOnDelivery:
            "Ligado aqui; a loja publicada ainda mostra a versão anterior. Confira de novo em instantes.",
          pixOnDelivery:
            "Ligado aqui; a loja publicada ainda mostra a versão anterior. Confira de novo em instantes.",
        },
        pixLabel: "Pix online",
        pix: {
          disabled: "Não aceitar",
          offered: "Oferecer",
          required: "Exigir acima de um valor",
        },
        pixHint: {
          disabled: "O cliente paga só na retirada ou na entrega.",
          offered:
            "O cliente escolhe. Quem não quiser pagar antes segue como sempre.",
          required:
            "Pedidos acima do valor abaixo só são enviados com o Pix já pago.",
        },
        onlineOnly:
          "Com R$ 0,00 aqui, este link passa a aceitar SOMENTE pagamento online: dinheiro, cartão na entrega e vale-refeição deixam de aparecer para o cliente. Para manter as formas na porta, informe o valor a partir do qual o pré-pagamento é exigido.",
        prepayAbove: "Exigir Pix acima de",
        // O AVISO DE RELEASE É SÓ DO PIX. Escrevê-lo como se valesse para a
        // seção inteira faria o dono ligar o vale e não acreditar que ligou.
        //
        // ESTE TEXTO SE INVERTEU EM 25/08/2026, e a inversão é o ponto. Ele
        // dizia "fica guardada, mas a loja só passa a oferecer quando o recurso
        // for liberado" — verdade enquanto a capacidade de release era parede.
        // Com o canário do Pix (motivo em release-capabilities.ts) a parede
        // caiu, e este rádio virou a ÚNICA coisa entre a loja e um cliente
        // pagando de verdade. Um aviso que diz "não acontece nada" na frente do
        // gesto que agora acontece é pior do que aviso nenhum.
        //
        // E EM 01/10/2026 ELE DEIXOU DE FALAR DE ESTADO. "Quando estiver
        // disponivel" aparecia igual com o Pix desligado, pendente ou ativo; o
        // estado agora e o selo. O que sobra aqui e o que vale sempre: para onde
        // vai o dinheiro.
        releaseNotice:
          "Pix e cartão pagos no site caem na conta Mercado Pago vinculada à filial, e não na gaveta do caixa. Confira esses recebimentos no extrato dessa conta.",
        voucher: {
          label: "Vale-refeição na entrega",
          // O lado LIGADO diz onde o cliente vê, e o lado DESLIGADO diz o que
          // custa. "Está desligado" não informa nada a quem nunca soube que
          // podia ligar — e no almoço de dia útil essa é a forma que decide a
          // venda.
          on: "O cliente escolhe vale-refeição no site e a maquininha vai com o entregador. Só ligue se ela aceita Sodexo, Alelo, VR ou Ticket.",
          off: "Quem paga com vale não encontra a opção e fecha a loja sem pedir. Ligue se a sua maquininha aceita Sodexo, Alelo, VR ou Ticket.",
        },
        card: {
          label: "Cartão pago no site",
          // O lado LIGADO diz o que muda para a loja (o dinheiro chega antes,
          // com taxa e prazo de repasse); o lado DESLIGADO diz o que custa não
          // ter. Nenhum dos dois menciona homologação: quem lê é dono de
          // restaurante escolhendo como quer receber.
          on: "O cliente paga com cartão na hora do pedido, com verificação do banco emissor. O dinheiro cai na conta do provedor, com taxa e prazo dele — confira pelo extrato, não pela gaveta.",
          off: "Quem só tem cartão precisa esperar o entregador chegar com a maquininha — e desiste no pedido caro, que é justamente o que mais dói perder.",
          installments: "Parcelar em até",
          installmentsUnit: "x",
          installmentsHint:
            "Parcelar adia o repasse: o provedor deposita por parcela. Em 1x o cliente paga à vista.",
          minInstallment: "Valor mínimo por parcela",
          minInstallmentHint:
            "Abaixo disso a loja não oferece a parcela. Zero libera qualquer valor; o teto é o maior pedido que o link aceita — acima dele nenhuma parcela existiria.",
          // SEM `releaseNotice` DESDE 01/10/2026 (X21). Ele dizia "so aparece
          // quando o recurso for liberado" com o cartao ja oferecido em
          // producao. O estado agora e o selo do cartao (e o motivo, quando
          // pendente); para onde vai o dinheiro ja esta em `on` e no aviso da
          // secao. Uma terceira frase repetindo a conta, numa faixa ambar
          // colada na outra, so ensinava o dono a pular aviso.
        },
        paymentFirst: {
          label: "Pagamento confirmado antes do preparo",
          enforced:
            "Regra de segurança ativa para Pix e cartão online: o pedido só chega à cozinha depois da confirmação do pagamento. Não pode ser desligada.",
        },
      },
      // O QUE SE PAGA NA PORTA — bloco próprio, e não mais uma linha no de
      // cima. Dinheiro que entra ANTES, dentro do site, e dinheiro que entra
      // na campainha são assuntos diferentes para quem opera.
      onDelivery: {
        title: "Pagamento na entrega",
        hint: "O que o entregador aceita quando toca a campainha. Desligue as três para que a loja só receba pago pelo site.",
        cash: {
          label: "Dinheiro na entrega",
          on: "O cliente informa com quanto vai pagar e o entregador leva o troco.",
          off: "Quem só tem dinheiro não encontra como pedir. Desligue apenas se a sua operação não leva troco para a rua.",
        },
        card: {
          label: "Cartão na entrega",
          on: "A maquininha vai com o entregador. É a forma mais usada de quem não paga antes.",
          off: "Quem paga com cartão na porta não encontra a opção — e é a maioria de quem não quer pagar adiantado.",
        },
        pix: {
          label: "Pix na entrega",
          on: "O cliente transfere para a chave da casa na hora da entrega. Cai direto na conta, sem taxa.",
          off: "Quem preferia transferir na porta não encontra a opção.",
        },
      },
      identity: {
        title: "A cara da loja",
        subtitle:
          "O que o cliente vê antes de olhar o cardápio. Sem isto, duas lojas diferentes abrem exatamente iguais.",
        themeLabel: "Tema da loja",
        theme: {
          light: "Claro",
          dark: "Escuro",
          auto: "Como o aparelho do cliente",
        },
        // A consequência de CADA escolha, e não uma frase genérica: a diferença
        // entre "escuro" e "automático" só fica óbvia quando dita assim.
        themeHint: {
          light:
            "A loja abre clara para todo mundo, mesmo em celular no modo escuro.",
          dark: "A loja abre escura para todo mundo, mesmo em celular no modo claro.",
          auto: "Cada cliente vê a loja no tema que o celular dele já usa.",
        },
        hosting:
          "O sistema ainda não hospeda imagem: cole o endereço de uma foto que já esteja na internet. Ele precisa começar com https:// — a loja bloqueia imagem em http e o cliente veria um vazio.",
        logoLabel: "Logo",
        logoHint:
          "A marca da casa, quadrada. Sem logo, o cliente vê as iniciais do nome — exatamente como aparece na prévia.",
        coverLabel: "Capa",
        coverHint:
          "A imagem larga da loja. Use 1200 × 630 pixels: é o recorte que os aplicativos de mensagem usam ao mostrar um link.",
        urlPlaceholder: "https://…",
        insecureUrl:
          "Este endereço começa com http://. A loja só carrega imagem em https:// — do jeito que está, o cliente vê o espaço vazio.",
        descriptionLabel: "Sobre a loja",
        descriptionHint:
          "Uma ou duas frases sobre a casa, para quem chegou pelo Instagram e nunca ouviu falar de você.",
        descriptionPlaceholder:
          "Ex.: massa fresca todo dia e forno a lenha desde 1998.",
        counter: "{{chars}} de {{max}} caracteres",
        phoneLabel: "Telefone de contato",
        // Diz ONDE o cliente vê — inclusive nas telas de erro, que sem
        // telefone mandam "falar com a loja" sem dizer como.
        phoneHint:
          "Aparece no bloco de contato da loja e nas telas de erro do link — é para este número que o cliente liga quando o pedido não sai. Deixe vazio para não mostrar telefone.",
        phonePlaceholder: "(11) 98765-4321",
        phoneTooShort:
          "Número com menos de 8 dígitos não aparece na loja: o cliente não veria este telefone.",
        previewTitle: "Prévia",
        previewHint:
          "É isto que o cliente vê. Endereço que não carrega cai no mesmo lugar aqui e lá.",
        previewNoCover: "Sem capa",
        previewBrokenLogo:
          "O endereço do logo não carregou. O cliente vê as iniciais.",
        previewBrokenCover:
          "O endereço da capa não carregou. O cliente vê a faixa vazia.",
        previewNoDescription: "Sem descrição, o cliente lê só o nome.",
        storeNameFallback: "Sua loja",
      },

      defense: {
        title: "Defesa do link",
        subtitle:
          "Um link público recebe pedido de qualquer pessoa, inclusive de quem quer atrapalhar. Estes são os freios — e o botão para a hora ruim.",
        shieldTitle: "Modo defensivo",
        shieldBody:
          "Aperta os freios de uma vez, sem tirar a loja do ar. Despublicar o link é o que o atacante quer: vender devagar é melhor que não vender.",
        shieldWhat:
          "10 pedidos por hora · aceite automático desligado · sem troco no pedido · sem soma de troco por hora",
        shieldApply: "Ligar modo defensivo",
        shieldApplying: "Ligando…",
        shieldOn: "Conjunto defensivo aplicado",
        shieldOnHint:
          "Os quatro freios estão nos valores conservadores. Mexer em qualquer um deles abaixo já tira a loja deste conjunto.",
        shieldRestore: "Voltar aos tetos anteriores",
        shieldRestoring: "Voltando…",
        shieldRestoreHint: "Guardados neste aparelho em {{when}}.",
        shieldNoSnapshot:
          "Não há valores guardados neste aparelho para voltar: o servidor não lembra como estava antes. Ajuste os tetos abaixo, um a um.",
        capsTitle: "Os tetos, um a um",
        capsSubtitle:
          "Cada teto diz o que acontece quando fecha, e não só o número. O consumo da hora aparece onde o servidor mede — e ele mede um.",
        range: "Aceita de {{min}} a {{max}}.",
        outOfRange: "Fora da faixa: aceita de {{min}} a {{max}}.",
        whenFullLabel: "Quando fecha",
        zeroLabel: "Com 0",
        notReported:
          "Este servidor ainda não informa o valor atual deste teto. Gravar um número novo funciona; conferir o que está lá, ainda não.",
        badgeOff: "Desligado",
        badgeStoreStopped: "Nenhum pedido passa",
        badgeNoChange: "Sem troco",
        quotaLine: "{{used}} de {{limit}} nesta hora",
        quotaReset: "renova em {{minutes}} min",
        quotaUnlimited: "Sem teto: o servidor não conta consulta nenhuma.",
        needsAutoAccept:
          "Só entra em ação com o aceite automático ligado, que hoje está desligado.",
        groups: {
          volume: "Quantos pedidos por hora",
          money: "Quanto dinheiro por hora",
          order: "Quanto cabe em um pedido",
          quote: "Quanto o mapa pode custar",
        },
        caps: {
          hourlyCap: {
            label: "Pedidos por hora",
            unit: "pedidos",
            does: "Quantos pedidos o link aceita numa hora, somando a loja inteira.",
            closes:
              "Ao encher, quem tentar pedir ouve que a loja recebeu muitos pedidos agora e volta em alguns minutos. Pedido que você recusou não ocupa a fila.",
            zero: "0 desliga: sem teto de quantidade por hora.",
          },
          autoAcceptHourlyCap: {
            label: "Aceites automáticos por hora",
            unit: "pedidos",
            does: "Quantos pedidos o aceite automático manda para a cozinha sem ninguém olhar.",
            closes:
              "Ao encher, o pedido não é recusado: ele cai na fila e espera alguém aceitar.",
            zero: "0 desliga: o aceite automático fica sem freio próprio.",
          },
          hourlyValueCapCents: {
            label: "Dinheiro por hora",
            unit: "moeda",
            does: "Quanto de comida o link pode comprometer numa hora.",
            closes:
              "Ao encher, o próximo pedido é recusado mesmo cabendo no teto de um pedido só.",
            zero: "0 desliga: sem teto de valor por hora.",
          },
          changeHourlyCapCents: {
            label: "Troco por hora",
            unit: "moeda",
            does: "Quanto dinheiro vivo sai para a rua numa hora, somando todos os pedidos.",
            closes:
              "Ao encher, quem pedir troco ouve que a loja não garante troco agora e paga com valor exato ou cartão.",
            zero: "0 desliga: sem soma de troco por hora.",
          },
          maxOrderCents: {
            label: "Valor de um pedido",
            unit: "moeda",
            does: "A maior sacola que o link aceita, contando só a comida — a taxa de entrega fica de fora.",
            closes: "Sacola acima disso é recusada antes de virar comanda.",
            zero: "{{zero}} NÃO desliga este teto: com zero nenhuma sacola passa e o link para de vender.",
          },
          maxItems: {
            label: "Itens em um pedido",
            unit: "itens",
            does: "Quantas unidades cabem numa sacola.",
            closes:
              "Sacola com mais unidades é recusada antes de virar comanda.",
            zero: "Este é o único que não desliga: o mínimo aceito é 1 item.",
          },
          maxChangeCents: {
            label: "Troco em um pedido",
            unit: "moeda",
            does: "O maior troco que o entregador leva no bolso.",
            closes:
              "Quem pedir troco acima disso escolhe outra forma de pagar antes de fechar.",
            zero: "{{zero}} NÃO desliga este teto: com zero a loja não leva troco nenhum — só valor exato, cartão ou Pix.",
          },
          quoteHourlyCap: {
            label: "Consultas de endereço por hora",
            unit: "consultas",
            does: "Cada endereço digitado no link vira uma consulta de mapa, e o mapa cobra por consulta.",
            closes:
              "Ao encher, quem digitar endereço não recebe taxa e não fecha a entrega. A retirada continua funcionando.",
            zero: "0 desliga: sem teto de consultas por hora.",
          },
        },
      },
    },
    alertDelivery: {
      title: "Aviso de alerta neste aparelho",
      subtitle:
        "O sistema avisa na tela. Ligue aqui para ser avisado também com o aparelho no bolso e o sistema fechado.",
      on: "Ligado neste aparelho. Alertas graves vão chegar mesmo com o sistema fechado.",
      off: "Desligado neste aparelho. Os alertas continuam aparecendo na Central Operacional.",
      enable: "Ligar neste aparelho",
      disable: "Desligar neste aparelho",
      unsupported:
        "Este navegador não recebe aviso fora da tela. Em iPhone, adicione o sistema à tela de início primeiro.",
      serverMissingKey:
        "O servidor ainda não tem a chave de envio configurada. Sem ela ninguém é avisado fora da tela.",
      permissionDenied:
        "As notificações estão bloqueadas para este site. Libere nas configurações do navegador e volte aqui.",
      permissionUnanswered:
        "O navegador perguntou e ficou sem resposta. Clique em “Ligar neste aparelho” de novo e escolha “Permitir” no aviso que aparecer no alto da tela.",
      askingPermission:
        "Pedindo permissão ao navegador. Responda “Permitir” no aviso que apareceu no alto da tela.",
      failures: {
        statusUnavailable:
          "Não deu para saber se o aviso está ligado neste aparelho: o servidor não respondeu. Os alertas continuam na Central Operacional.",
        serverUnreachable:
          "Não deu para falar com o servidor para ligar o aviso. Verifique a conexão e tente de novo.",
        permissionRequestFailed:
          "O navegador recusou o pedido de permissão. Clique no botão de novo — o pedido precisa sair do seu clique.",
        serviceWorkerTimeout:
          "O aviso não ficou pronto neste aparelho a tempo. Recarregue a página e tente de novo.",
        subscribeFailed:
          "O navegador não conseguiu registrar este aparelho no serviço de avisos. Isso costuma ser bloqueio de rede ou notificação desligada no sistema do aparelho.",
        subscriptionIncomplete:
          "O navegador devolveu um registro incompleto e ele foi descartado. Tente de novo.",
        serverRefused:
          "O servidor não aceitou registrar este aparelho, então o aviso NÃO foi ligado.",
        unsubscribeFailed:
          "Não deu para desligar: o servidor não confirmou. O aviso continua ligado neste aparelho.",
        unexpected:
          "Não deu para concluir, e o motivo não veio identificado. Tente de novo; se repetir, avise o suporte com o horário.",
      },
      scopeHint:
        "Quem recebe são os responsáveis desta filial — quem tem permissão para gerenciar alertas. Ligar aqui vale só para este aparelho.",
    },
    personalization: {
      kicker: "Personalização",
      title: "Cor do sistema",
      // O alcance VERDADEIRO: a cor também atravessa para a loja pública
      // (accentColor no payload do link). O texto antigo dizia "toda a
      // operação" e o dono mudava a cara da loja sem ter como saber.
      subtitle:
        "Escolha a cor de ação do Restaurant OS. Ela vale para toda a operação e também para a sua loja online, no tema claro e escuro.",
      publicScope:
        "Isto muda a sua loja online também: quem abrir o link público de pedidos passa a ver esta cor nos botões e destaques.",
      previewLight: "Claro",
      previewDark: "Escuro",
      previewAction: "Ação",
      presets: "Cores sugeridas",
      custom: "Cor personalizada",
      defaultTag: "Padrão",
      apply: "Aplicar cor",
      reset: "Restaurar padrão",
      resetHint: "Voltar ao coral padrão",
      saved: "Cor do sistema atualizada.",
      saveError: "Não foi possível salvar.",
      hexHint: "Use um hex #rrggbb.",
      pickerAria: "Seletor de cor",
      hexAria: "Código hex",
      readonly: "Você não tem permissão para alterar a cor do sistema.",
      preset: {
        coral: "Coral",
        tangerine: "Tangerina",
        amber: "Âmbar",
        emerald: "Esmeralda",
        teal: "Verde-azulado",
        ocean: "Oceano",
        indigo: "Índigo",
        violet: "Violeta",
        magenta: "Magenta",
        slate: "Ardósia",
      },
    },
    // Modo leve (rodada 3, 04/10/2026): escolha DESTE aparelho, aplica na
    // hora. Cada texto cabe em 2 linhas a 360 px.
    powerMode: {
      kicker: "Este aparelho",
      title: "Modo leve",
      subtitle:
        "Menos efeitos, mais fluidez. No automático, liga sozinho no Mac.",
      auto: "Automático",
      on: "Ligado",
      off: "Desligado",
      stateOn: "Agora ligado neste aparelho.",
      stateOff: "Agora desligado neste aparelho.",
    },
    personalSecurityTab: "Minha segurança",
    subscriptionTab: "Plano e uso",
    applied: "Configuração aplicada à operação.",
    /*
     * O freio da casca (varredura de 03/09/2026). A tela salvava sem dizer o
     * que ia acontecer e perdia trabalho sem avisar; estas chaves são o que
     * ela passou a dizer antes de gravar, ao descartar e quando o servidor
     * recusaria o lote.
     */
    readOnly:
      "Você pode ver estas configurações, mas não alterá-las: falta a permissão de gerenciar configurações.",
    unknownGroup: "Esta seção não existe. Escolha uma aba ao lado.",
    unsavedInTab: "Alterações não salvas nesta aba",
    draftRetention:
      "As alterações das configurações gerais ficam como rascunho enquanto você navega neste acesso. Elas só entram em vigor ao salvar; sair da conta descarta o rascunho.",
    saveBlocked: "Corrija os campos marcados antes de salvar.",
    conflict_one:
      "Outra pessoa alterou {{count}} destas configurações enquanto você editava. Salvar substitui o valor dela pelo seu.",
    conflict_other:
      "Outra pessoa alterou {{count}} destas configurações enquanto você editava. Salvar substitui os valores dela pelos seus.",
    discard: {
      title: "Descartar as alterações?",
      consequence_one: "{{count}} alteração ainda não salva deixa de existir.",
      consequence_other:
        "{{count}} alterações ainda não salvas deixam de existir.",
      keep: "A configuração em vigor continua a mesma.",
      confirm: "Descartar",
    },
    currencyConfirm: {
      title: "Trocar a moeda da filial?",
      from: "A moeda muda de {{from}} para {{to}}.",
      noConversion:
        "Nenhum preço é convertido: cada produto continua com o mesmo número, exibido na moeda nova.",
      everywhere:
        "Cardápio, loja online, contas e relatórios passam a mostrar {{to}} na hora.",
      footnote:
        "Para voltar, troque a moeda de novo aqui — os números também não serão convertidos.",
      confirm: "Trocar a moeda",
    },
    rules: {
      title: "O servidor vai recusar este conjunto:",
      criticalBelowLate:
        "O tempo de pedido crítico precisa ser maior ou igual ao tempo de atraso.",
      noShowBelowTolerance:
        "O prazo de no-show precisa ser maior ou igual à tolerância de chegada.",
      negativeStockVsBlock:
        "Permitir estoque negativo e bloquear venda sem estoque são regras incompatíveis: escolha uma.",
      autoPrintKitchenWithoutPrint:
        "Ative a impressão da cozinha antes da auto-impressão da cozinha.",
      autoPrintBarWithoutPrint:
        "Ative a impressão do bar antes da auto-impressão do bar.",
    },
    fieldErrors: {
      empty: "Informe um número.",
      belowMin: "O mínimo é {{min}}.",
      aboveMax: "O máximo é {{max}}.",
    },
    mfa: {
      title: "Autenticação em dois fatores",
      subtitle:
        "Proteja o acesso e confirme novamente operações administrativas sensíveis.",
      checking: "Verificando proteção da conta…",
      statusLoadError: "Não foi possível carregar o estado do MFA.",
      retry: "Tentar novamente",
      statusOn: "Ativo",
      statusOff: "Inativo",
      enabledAt: "Ativado em",
      codesRemaining: "Códigos restantes",
      lowCodesWarning:
        "Restam poucos códigos de recuperação. Gere um novo conjunto e substitua o anterior.",
      regenerate: "Gerar novos códigos",
      regenerating: "Gerando…",
      disable: "Desativar MFA",
      step1Title: "Adicione a conta ao autenticador",
      step1Body:
        "Use a chave manual ou copie o URI de configuração. Esses dados ficam somente nesta tela e expiram em {{expiresAt}}.",
      manualKey: "Chave manual",
      copyKey: "Copiar chave",
      keyCopied: "Copiada",
      advancedUri: "Configuração avançada por URI",
      copyUri: "Copiar URI",
      uriCopied: "URI copiado",
      step2Title: "Confirme o primeiro código",
      step2Body: "Digite o código atual mostrado pelo seu autenticador.",
      codeLabel: "Código de 6 dígitos",
      cancel: "Cancelar",
      activate: "Ativar MFA",
      activating: "Ativando…",
      startIntro:
        "Você precisará de um aplicativo autenticador compatível com TOTP. Confirme sua senha para gerar uma chave temporária de ativação.",
      previousEnrollmentExpires:
        "Uma ativação anterior expira em {{expiresAt}}. Confirme sua senha para gerar uma nova chave.",
      currentPassword: "Senha atual",
      start: "Iniciar ativação",
      preparing: "Preparando…",
      copyBlocked:
        "O navegador bloqueou a cópia. Selecione o valor e copie manualmente.",
      startError: "Não foi possível iniciar a ativação.",
      invalidCode: "Digite os 6 dígitos gerados pelo autenticador.",
      confirmError: "Não foi possível confirmar o código.",
      regenerateError: "Não foi possível gerar novos códigos.",
      disableError: "Não foi possível desativar o MFA.",
      reauthMessage:
        "MFA desativado. Entre novamente para continuar com segurança.",
      disableConfirmTitle: "Desativar autenticação em dois fatores?",
      disableConfirmDescription:
        "Sua conta perderá a proteção adicional e todos os códigos de recuperação serão invalidados. Uma confirmação MFA será solicitada antes da alteração.",
      supportSessionNotice:
        "Você está numa sessão de suporte. A autenticação em dois fatores e os códigos de recuperação desta conta só podem ser alterados pelo próprio titular.",
      noCodesWarning:
        "Não resta nenhum código de recuperação. Se perder o autenticador, não há como entrar nesta conta. Gere um novo conjunto agora.",
      regenerateConfirmTitle: "Gerar novos códigos de recuperação?",
      regenerateConfirmDescription:
        "Os códigos aparecem uma única vez, logo depois de gerar. Tenha onde guardá-los antes de continuar.",
      regenerateConsequenceOld:
        "Os {{count}} códigos atuais deixam de valer na hora, inclusive os que você guardou.",
      regenerateConsequenceNew:
        "Um conjunto novo de 10 códigos substitui o anterior.",
      regenerateFootnote:
        "Depois de fechar a tela, os códigos não podem ser consultados de novo.",
      regenerateConfirm: "Gerar e substituir",
      disableConsequenceProtection: "A conta volta a entrar só com a senha.",
      disableConsequenceCodes:
        "Todos os códigos de recuperação deixam de valer.",
      disableConsequenceDevices:
        "Todos os aparelhos conectados a esta conta são desconectados, inclusive este.",
      disableConsequenceReauth:
        "Você entra de novo com a senha logo em seguida.",
      disableFootnote:
        "Uma confirmação MFA é pedida antes da alteração. Para reativar depois, é preciso cadastrar a conta no autenticador de novo.",
      resumeTitle: "Uma chave de ativação já foi gerada",
      resumeBody:
        "Ela vale até {{expiresAt}}. Se você já adicionou a conta ao autenticador, confirme o código abaixo — não precisa gerar outra chave.",
      resumeNewKeySummary: "Não adicionou ao autenticador? Gere uma chave nova",
      resumeNewKeyBody:
        "A chave anterior deixa de valer e uma nova aparece com QR code. Confirme sua senha para gerar.",
      resumeNewKey: "Gerar chave nova",
      qrLabel: "Leia o QR code com o autenticador",
      qrHint:
        "Aponte a câmera do aplicativo autenticador para o código. A chave manual abaixo é a mesma, para quem prefere digitar.",
      qrAlt: "QR code com a chave de ativação do autenticador",
      qrLoading: "Gerando QR code…",
    },
    config: {
      warnings: {
        financial: "Ação financeira sensível.",
        admin: "Ação administrativa sensível.",
        recipes: "Requer fichas técnicas completas.",
        privacy: "Privacidade: avalie antes de ativar.",
        currency: "Trocar a moeda não converte nenhum preço.",
      },
      fields: {
        timezone: {
          label: "Fuso horário",
          description: "Usado em reservas, caixa, turnos e relatórios.",
          options: {
            saoPaulo: "São Paulo (BRT)",
            manaus: "Manaus (AMT)",
            rioBranco: "Rio Branco (ACT)",
          },
        },
        currency: {
          label: "Moeda",
          description: "Moeda usada na formatação de valores.",
          options: {
            brl: "Real (BRL)",
            usd: "Dólar (USD)",
            eur: "Euro (EUR)",
          },
        },
        locale: {
          label: "Idioma/locale",
          description: "Formatação de data, número e moeda.",
          options: {
            ptBR: "Português (pt-BR)",
            enUS: "English (en-US)",
          },
        },
        serviceFeePercent: {
          label: "Taxa de serviço padrão",
          description:
            "Aplicada automaticamente em novas contas. Não altera contas já abertas.",
        },
        allowDiscounts: {
          label: "Permitir descontos",
          description:
            "Define se usuários autorizados podem aplicar desconto em contas.",
        },
        defaultDiscountLimitPercent: {
          label: "Limite de desconto",
          description: "Acima deste limite, exige permissão especial.",
        },
        requireDiscountReason: {
          label: "Exigir motivo no desconto",
          description: "Obriga registrar o motivo ao aplicar desconto.",
        },
        allowCourtesy: {
          label: "Permitir cortesia",
          description:
            "Cortesias reduzem ou zeram a cobrança e exigem auditoria.",
        },
        requireCourtesyReason: {
          label: "Exigir motivo na cortesia",
          description:
            "Bloqueia o registro até que o operador informe uma justificativa auditável.",
        },
        allowPartialPayments: {
          label: "Permitir pagamento parcial",
          description: "Permite registrar pagamentos parciais de uma conta.",
        },
        allowOverpayment: {
          label: "Permitir pagamento maior que o restante",
          description:
            "Aceita valor recebido em dinheiro, credita somente a conta e calcula o troco separadamente.",
        },
        requireOpenCashRegisterForPayments: {
          label: "Exigir caixa aberto para pagamento",
          description:
            "Sem caixa aberto, o operador não poderá registrar pagamento.",
        },
        blockCashCloseWithPendingBills: {
          label: "Bloquear fechamento com contas pendentes",
          description: "Impede fechar o caixa se houver contas em pagamento.",
        },
        requireCloseNoteOnCashDifference: {
          label: "Exigir observação na diferença",
          description: "Se a gaveta fechar com diferença, exige justificativa.",
        },
        allowCashRegisterReopen: {
          label: "Permitir reabrir caixa",
          description:
            "Permite reabrir um caixa já fechado (uso administrativo).",
        },
        allowNegativeStock: {
          label: "Permitir estoque negativo",
          description:
            "Quando ativado, vendas podem baixar o estoque abaixo de zero e gerar alerta.",
        },
        blockSaleWithoutStock: {
          label: "Bloquear venda sem estoque",
          description:
            "Depende de fichas técnicas bem cadastradas. Cuidado ao ativar no início.",
        },
        autoMarkProductUnavailableWithoutStock: {
          label: "Marcar produto indisponível automaticamente",
          description:
            "Ao zerar ingrediente crítico, produtos afetados ficam indisponíveis.",
        },
        lowStockAlertEnabled: {
          label: "Alertar estoque baixo",
          description:
            "Mostra alertas quando ingredientes atingem o estoque mínimo.",
        },
        stockConsumptionTiming: {
          label: "Momento da baixa do estoque",
          description: "Quando o sistema desconta os ingredientes do estoque.",
          options: {
            onOrderSent: "Ao enviar o pedido",
            onItemReady: "Ao marcar pronto",
            onItemDelivered: "Ao entregar (recomendado)",
            onBillClosed: "Ao fechar a conta",
          },
        },
        blockBillRequestWithPendingProduction: {
          label: "Bloquear pedir conta com produção pendente",
          description:
            "Evita pedir a conta antes de todos os itens serem entregues.",
        },
        allowNewOrdersAfterBillRequested: {
          label: "Permitir novo pedido após conta solicitada",
          description:
            "Depois da conta solicitada, novos pedidos podem gerar divergência.",
        },
        allowCancelSentOrderBeforePreparation: {
          label: "Permitir cancelar pedido enviado antes do preparo",
          description:
            "Pedido enviado pode ser cancelado se a produção ainda não começou.",
        },
        requireCancelReason: {
          label: "Exigir motivo no cancelamento",
          description: "Obriga registrar o motivo ao cancelar um pedido.",
        },
        lateOrderThresholdMinutes: {
          label: "Pedido atrasado após",
          description:
            "Tempo para considerar um pedido atrasado na cozinha/bar.",
        },
        criticalOrderThresholdMinutes: {
          label: "Pedido crítico após",
          description: "Deve ser maior ou igual ao tempo de atraso.",
        },
        allowDirectReadyFromOpen: {
          label: "Marcar pronto sem iniciar preparo",
          description:
            "Permite pular a etapa 'em preparo' (útil em casas pequenas).",
        },
        showDeliveredTicketsInKds: {
          label: "Mostrar entregues no KDS",
          description:
            "Mantém tickets já entregues visíveis na tela da cozinha.",
        },
        // Pronto pelo tempo. A rota de Configurações tem pouca folga: as dicas
        // dos cartões e o resto do texto moram na parte preguiçosa
        // `settingsReady` (pedaço de `BranchReadyExtras`).
        readyAuthority: {
          label: "Quem diz que ficou pronto",
          description:
            "Vale na Tela de Tudo e na tela da cozinha desta filial.",
          // A chave da opção é o próprio valor (`choices` em settings.config.ts).
          options: {
            KITCHEN_SCREEN: "Tenho tela na cozinha",
            TIME_CONFIRM: "Não tenho tela na cozinha",
          },
        },
        readyClockCounter: {
          label: "Balcão também",
          description: "O balcão usa o mesmo tempo de preparo.",
        },
        readyOverdueAlert: {
          label: "Avisar o gerente na Central quando ninguém confirmar",
          description: "O aviso só avisa: nada muda no pedido.",
          options: {
            AT_DEADLINE: "No fim do prazo",
            AFTER_5: "5 min depois",
            AFTER_10: "10 min depois",
            OFF: "Não avisar",
          },
        },
        allowReservationWithoutCustomer: {
          label: "Permitir reserva sem cliente",
          description:
            "Quando desativado, toda reserva exige um cliente identificado.",
        },
        defaultReservationDurationMinutes: {
          label: "Duração padrão da reserva",
          description: "Usada quando a reserva não informa duração.",
        },
        reservationArrivalToleranceMinutes: {
          label: "Tolerância de chegada",
          description: "Após este tempo sem chegar, gera alerta de atraso.",
        },
        reservationNoShowAfterMinutes: {
          label: "Sugerir no-show após",
          description: "Tempo para sugerir marcar a reserva como no-show.",
        },
        blockReservationConflict: {
          label: "Bloquear conflito de reserva",
          description:
            "Impede duas reservas na mesma mesa em horários sobrepostos.",
        },
        allowReservationWithoutTable: {
          label: "Permitir reserva sem mesa",
          description: "Permite registrar reserva sem definir a mesa no ato.",
        },
        requireCleanBeforeNewSession: {
          label: "Exigir limpeza antes de nova sessão",
          description: "Mesa suja não pode abrir novo atendimento.",
        },
        autoSetTableDirtyAfterSessionClose: {
          label: "Marcar suja ao fechar sessão",
          description:
            "Ao fechar o atendimento, a mesa fica como suja automaticamente.",
        },
        occupiedTableAlertMinutes: {
          label: "Alerta de mesa ocupada há muito tempo",
          description: "Destaca mesas ocupadas além deste tempo.",
        },
        waitingPaymentAlertMinutes: {
          label: "Alerta de conta aguardando pagamento",
          description: "Destaca contas em pagamento há mais que este tempo.",
        },
        dirtyTableAlertMinutes: {
          label: "Alerta de mesa suja",
          description: "Destaca mesas sujas há mais que este tempo.",
        },
        showTableTimers: {
          label: "Mostrar tempo da mesa",
          description: "Exibe o tempo de permanência nas mesas ocupadas.",
        },
        showReservationBadgesOnMap: {
          label: "Mostrar reserva próxima no mapa",
          description: "Indica de forma discreta mesas com reserva próxima.",
        },
        showCustomerNameOnOccupiedTable: {
          label: "Mostrar nome do cliente na mesa",
          description: "Pode poluir o mapa e expor dados pessoais.",
        },
        floorMapSnapToGrid: {
          label: "Encaixar na grade (editor)",
          description: "No editor do mapa, alinha objetos à grade.",
        },
        floorMapGridSize: {
          label: "Tamanho da grade",
          description: "Espaçamento da grade do editor do mapa.",
        },
        printKitchenTickets: {
          label: "Imprimir ticket da cozinha",
          description: "Habilita a ação de impressão nos tickets da cozinha.",
        },
        printBarTickets: {
          label: "Imprimir ticket do bar",
          description: "Habilita a ação de impressão nos tickets do bar.",
        },
        printCustomerBill: {
          label: "Imprimir conta do cliente",
          description:
            "Habilita pré-conta, conta final e recibos na Central de Conta.",
        },
        autoPrintKitchenOnOrderSent: {
          label: "Auto-imprimir cozinha ao enviar",
          description:
            "Envia o ticket à cozinha automaticamente ao enviar o pedido.",
        },
        autoPrintBarOnOrderSent: {
          label: "Auto-imprimir bar ao enviar",
          description:
            "Abre automaticamente o documento do bar quando um novo ticket é enviado.",
        },
        autoPrintTicketCopies: {
          label: "Vias de cada comanda",
          description: "Quantas vezes cada comanda sai quando imprime sozinha.",
        },
        autoPrintCourierCopies: {
          label: "Vias do entregador",
          description:
            "Quantas vias do motoboy a impressão automática tira na entrega. 0 = nenhuma.",
        },
        enableOperationalAlerts: {
          label: "Ativar alertas operacionais",
          description:
            "Mostra alertas de atraso, mesa parada, conta aguardando, etc.",
        },
        enableSoundAlerts: {
          label: "Ativar som nos alertas",
          description:
            "Toca um aviso sonoro quando entra um novo alerta. Ative com cuidado no salão.",
        },
        enableBrowserNotifications: {
          label: "Ativar notificações do navegador",
          description:
            "Mostra uma notificação do sistema ao entrar um novo alerta (o navegador pedirá permissão).",
        },
        requireStrongPassword: {
          label: "Exigir senha forte",
          description:
            "Ao criar usuário ou redefinir senha, exige mín. 8 com maiúscula, minúscula e número.",
        },
        sessionTimeoutMinutes: {
          label: "Tempo de sessão",
          description:
            "Desconecta automaticamente após este tempo de inatividade. 0 = sem expiração.",
        },
      },
    },
    // Ate 10/10/2026 este bloco morava em `admin`, e o painel pedia
    // `settings.settlement.*`: a tela inteira mostrava as chaves cruas. O
    // teste global de chaves (i18n-static-keys.contract) achou e prende.
    /*
     * A CONCILIACAO D+1 — o relatorio de liberacoes do Mercado Pago contra o
     * razao, na aba Recebimento. Toda frase nasce aqui e no espelho en-US.
     */
    settlement: {
      kicker: "Conferência",
      title: "Liberações do Mercado Pago",
      subtitle:
        "Envie o relatório de liberações que você baixa no Mercado Pago. O MaWall casa cada linha com as cobranças e estornos desta filial e mostra, por dia, o que fechou e o que não fechou. Só ficam guardados o número da operação, datas, valores, taxas e o resultado — nenhum dado do pagador é lido.",
      loading: "Carregando a conciliação…",
      loadFailed:
        "Não foi possível carregar a conciliação. Nada aqui foi alterado — tente de novo.",
      upload: {
        label: "Relatório de liberações (.csv)",
        hint: "No Mercado Pago: Relatórios › Liberações › exportar em CSV, separado por ponto e vírgula. O arquivo é lido no seu navegador e enviado inteiro; o mesmo arquivo enviado duas vezes não é gravado de novo.",
        fileChosen: "Arquivo escolhido",
        fileSummary: "{{name}} ({{size}} KB)",
        sha256: "SHA-256 calculado no navegador",
        reasonLabel: "Motivo da importação",
        reasonPlaceholder: "Ex.: fechamento de setembro",
        reasonTooShort:
          "Escreva um motivo com pelo menos {{min}} caracteres — é o que fica para quem conferir depois.",
        submit: "Importar e conciliar",
        working: "Conciliando…",
        done: "Relatório conciliado: {{rows}} linhas lidas, {{matched}} casadas com o razão.",
        duplicate:
          "Este arquivo já tinha sido importado em {{importedAt}}. Nada foi gravado de novo.",
        rematched_one:
          "Este arquivo já tinha sido importado em {{importedAt}}. O casamento foi refeito contra o razão de agora e {{count}} linha mudou.",
        rematched_other:
          "Este arquivo já tinha sido importado em {{importedAt}}. O casamento foi refeito contra o razão de agora e {{count}} linhas mudaram.",
        rematchSkipped:
          "Este arquivo já tinha sido importado em {{importedAt}}, mas não passa mais na leitura de hoje; a importação anterior ficou como estava.",
        ignoredColumns:
          "Colunas ignoradas por não estarem na lista conhecida: {{columns}}. Os valores delas não foram lidos.",
        mfaRequired:
          "Importar um relatório exige segundo fator. Ative em Configurações › Segurança da conta e volte aqui.",
      },
      days: {
        title: "Como fechou cada dia",
        desc: "Liberado e devolvido são os líquidos do relatório; as quatro últimas colunas contam diferenças entre o relatório e o razão.",
        from: "De",
        to: "Até",
        empty:
          "Nenhum relatório importado ainda. Envie o primeiro acima para ver o fechamento por dia.",
        emptyRange:
          "Nenhuma liberação nem cobrança neste intervalo. Amplie as datas ou importe o relatório do período.",
        columns: {
          day: "Dia",
          credits: "Liberado",
          debits: "Devolvido",
          fees: "Taxa",
          chargebacksAndWithdrawals: "Chargeback e saque",
          matched: "Casadas",
          unmatchedNoCharge: "Liberado sem cobrança",
          chargesWithoutRelease: "Cobrança sem liberação",
          amountMismatch: "Valor divergente",
          refundMismatch: "Estorno divergente",
        },
        balanceOk:
          "O saldo do relatório fecha: abre em {{opening}} e termina em {{closing}}.",
        balanceBroken:
          "O saldo do relatório NÃO fecha: abertura + créditos − débitos difere do fechamento. Confira se o arquivo veio inteiro.",
      },
      status: {
        MATCHED: "Casada",
        UNMATCHED_NO_CHARGE: "Liberado sem cobrança",
        AMOUNT_MISMATCH: "Valor divergente",
        REFUND_MATCHED: "Estorno casado",
        REFUND_MISMATCH: "Estorno divergente",
        REFUND_WITHOUT_INTENT: "Estorno sem intenção",
        RESERVE: "Reserva de estorno",
        BALANCE_ROW: "Linha de saldo",
        IGNORED: "Ignorada",
      },
      errors: {
        csvInvalid:
          "O arquivo não é um CSV separado por ponto e vírgula, ou está vazio.",
        csvInvalidLine:
          "A linha {{line}} do arquivo não pôde ser lida: ela tem um número de colunas diferente do cabeçalho, ou está sem data legível ou sem descrição. Exporte o relatório de novo, sem abrir e salvar no Excel. Nada foi gravado.",
        importInProgress:
          "Este mesmo arquivo está sendo importado agora por outro envio. Aguarde alguns segundos e recarregue a conciliação.",
        headerUnknown:
          "O cabeçalho não tem as colunas do relatório de liberações (DATE, SOURCE_ID, DESCRIPTION, GROSS_AMOUNT…). Exporte o relatório certo.",
        tooLarge:
          "O arquivo passa de 5 MB ou de 50 mil linhas. Exporte um período menor.",
        hashMismatch:
          "O arquivo recebido pelo servidor não é o que o navegador leu. Escolha o arquivo de novo e reenvie.",
        branchRequired:
          "Entre na filial que recebe os pagamentos para conciliar o relatório.",
        unreadable: "Não foi possível ler o arquivo escolhido.",
        generic: "Não foi possível conciliar o relatório. Nada foi gravado.",
      },
      updatedAt_one: "Atualizado em {{at}} · {{count}} relatório importado",
      updatedAt_other: "Atualizado em {{at}} · {{count}} relatórios importados",
    },
  },
  /*
   * `admin` mora na parte de Configuracoes desde 03/09/2026: o unico lugar
   * que o renderiza e `AdminCenter`, importado estaticamente por
   * `SettingsCenter` - a mesma fronteira lazy. Saiu do nucleo (~3,5 KiB
   * gzip) quando o chunk base passou dos 70 KiB gzip do gate de bundle.
   */
  admin: {
    restrictedBody: "Você não tem permissão para acessar a administração.",
    kicker: "Segurança",
    title: "Usuários e cargos",
    subtitle: "Controle quem acessa o sistema e o que cada um pode fazer.",
    tabs: {
      users: "Usuários",
      roles: "Cargos e permissões",
      flags: "Recursos",
    },
    flags: {
      title: "Recursos da conta",
      subtitle:
        "Ligue e desligue recursos para toda a empresa. A mudança vale na hora, para todos os usuários.",
      on: "Ligado",
      off: "Desligado",
      confirm: "Ligar mesmo?",
      confirmYes: "Ligar",
      turnedOn: "{{feature}} ligado.",
      turnedOff: "{{feature}} desligado.",
      needsTenantManage:
        "Só quem gerencia a empresa pode ligar e desligar recursos.",
      loadFailed: "Não foi possível ler os recursos da conta",
      saveFailed: "Não foi possível salvar a chave.",
      loadFailedHint:
        "Sem essa leitura não dá para mostrar o que está ligado — e mostrar tudo desligado seria inventar. Tente de novo.",
      items: {
        AI_LLM_ENABLED: {
          title: "IA com modelo de linguagem",
          what: "A ALI passa a interpretar a operação com o modelo de linguagem (o Claude, da Anthropic), que recebe fatos operacionais minimizados — sem telefone, e-mail, documento nem endereço. Desligada, ela continua funcionando em modo determinístico — com regras fixas, sem redação própria.",
          warn: "Consome a chave paga do provedor a cada leitura. O teto diário do servidor continua valendo e corta o gasto antes de estourar.",
        },
        AI_CONVERSATIONS_V2_ENABLED: {
          title: "Conversas da ALI",
          what: "Habilita o histórico de conversa com a IA em vez de perguntas soltas e independentes.",
          warn: "Depende da IA com modelo de linguagem estar ligada.",
        },
        AI_CONTEXTUAL_DRAWER_ENABLED: {
          title: "Painel da IA no contexto",
          what: "Abre a ALI ao lado da tela em que você está, com o contexto daquela tela, em vez de levar para outra página.",
        },
        INTEGRATION_HUB_V2_ENABLED: {
          title: "Central de integrações nova",
          what: "Substitui a tela de integrações pela versão com paginação por cursor e portal de webhooks.",
        },
        HELP_CENTER_ENABLED: {
          title: "Central de Ajuda",
          what: "Mostra o botão de ajuda no cabeçalho e a busca por tela, superfície e ação.",
        },
        SINAPSE_ARRIVAL_ASSIST_ENABLED: {
          title: "Sugestões de saída da ALI",
          what: "Permite que cada filial ligue as sugestões de saída na Central de Rotas. A filial ainda precisa ligar o modo assistido.",
        },
      },
    },
    common: {
      new: "Novo",
      cancel: "Cancelar",
    },
    modules: {
      system: "Sistema",
      dashboard: "Painel",
      table: "Salão e mesas",
      floorMap: "Mapa do salão",
      tableSession: "Sessões de mesa",
      order: "Pedidos",
      kitchen: "Cozinha",
      bar: "Bar",
      bill: "Conta",
      cashRegister: "Caixa",
      shift: "Turnos",
      category: "Cardápio",
      product: "Cardápio",
      modifier: "Cardápio",
      inventory: "Estoque",
      ingredient: "Estoque",
      stock: "Estoque",
      stockMovement: "Estoque",
      recipe: "Fichas técnicas",
      supplier: "Fornecedores",
      purchaseOrder: "Compras",
      customer: "Clientes",
      reservation: "Reservas",
      waitlist: "Fila de espera",
      report: "Relatórios",
      settings: "Configurações",
      branch: "Filial",
      tenant: "Empresa",
      user: "Usuários",
      role: "Cargos",
      permission: "Permissões",
      ai: "Inteligência",
      audit: "Auditoria",
    },
    status: {
      active: "Ativo",
      blocked: "Bloqueado",
      inactive: "Inativo",
    },
    users: {
      count_one: "{{count}} usuário",
      count_other: "{{count}} usuários",
      countUnknown: "Usuários",
      loadError: "Não foi possível carregar os usuários",
      detailLoadError: "Não foi possível carregar este usuário",
      // Toda conta tem pelo menos o dono, então lista vazia com leitura OK não
      // é "nenhum usuário cadastrado" — é uma leitura que não bate com o
      // sistema. A tela precisa dizer isso em vez de inventar um fato.
      unexpectedEmpty:
        "A leitura funcionou, mas não veio nenhum usuário — e toda conta tem pelo menos o dono. Tente de novo; se continuar assim, fale com o suporte.",
      noRoles: "Nenhum cargo neste usuário.",
      rolesNeedRoleView:
        "Editar cargos exige a permissão de ver cargos (role.view). Abaixo, os cargos que esta pessoa tem hoje.",
      rolesLoadError:
        "Não foi possível carregar a lista de cargos. Abaixo, os cargos que esta pessoa tem hoje.",
      createNeedsRoles:
        "Criar usuário exige a lista de cargos, e ela não está disponível agora. Recarregue os cargos antes de criar.",
      createNeedsRoleView:
        "Criar usuário exige ao menos um cargo, e escolher cargo exige a permissão de ver cargos (role.view). Peça a permissão a um administrador.",
      selfRoleLocked:
        "A alteração do próprio cargo exige outro administrador autorizado.",
      selfNotice:
        "Este é o seu usuário: você não pode trocar o próprio cargo nem se bloquear. Para essas mudanças, peça a outro administrador.",
      rolesFloor:
        "Um usuário precisa de pelo menos um cargo. Para tirar o acesso sem apagar a conta, use Desativar ou Bloquear — os cargos ficam salvos e voltam quando você reativar.",
      blockSelf:
        "Bloquear a si mesmo tira o seu acesso na hora e só outro administrador desfaz.",
      revokeSessionsSelf: "Encerrar minhas sessões",
      revokeSessionsSelfConfirmTitle: "Isto encerra também esta sessão",
      revokeSessionsSelfConfirmBody:
        "O sistema apaga todas as suas sessões, inclusive a que está aberta aqui. Você sai agora e entra de novo com a mesma senha.",
      revokeSessionsSelfConfirmYes: "Encerrar e sair",
      selectTitle: "Selecione um usuário",
      selectBody: "Escolha um usuário para ver detalhes e cargos.",
      created: "Usuário criado.",
      lastLogin: "Último acesso: {{date}}",
      password: "Senha",
      block: "Bloquear",
      blockHint:
        "Suspende o acesso por segurança. Diferente de desativar: fica registrado como bloqueio na trilha. Para liberar, use Ativar.",
      revokeSessions: "Encerrar sessões",
      streetViewOn: "Ligar visão de rua",
      streetViewOff: "Desligar visão de rua",
      deactivate: "Desativar",
      activate: "Ativar",
      newPasswordPlaceholder: "Nova senha (mín. 8 caracteres)",
      passwordSaved: "Senha redefinida.",
      savePassword: "Salvar senha",
      rolesKicker: "Cargos",
      rolesSaved: "Cargos atualizados.",
      saveRoles: "Salvar cargos",
      effectivePermissions: "Permissões efetivas ({{count}})",
    },
    userForm: {
      title: "Novo usuário",
      subtitle: "Crie o acesso e defina os cargos iniciais",
      creating: "Criando…",
      create: "Criar usuário",
      selectRole: "Selecione ao menos um cargo.",
      name: "Nome*",
      email: "Email*",
      initialPassword: "Senha inicial* (mín. 8)",
      roles: "Cargos",
    },
    roles: {
      count_one: "{{count}} cargo",
      count_other: "{{count}} cargos",
      countUnknown: "Cargos",
      loadError: "Não foi possível carregar os cargos",
      detailLoadError: "Não foi possível carregar este cargo",
      permissionsLoadError: "Não foi possível carregar as permissões",
      // O provisionamento aborta sem conta-modelo COM cargos, então nenhum
      // tenant nasce sem cargo: "0 cargos" com leitura OK é impossível.
      unexpectedEmpty:
        "A leitura funcionou, mas não veio nenhum cargo — e toda conta nasce com os cargos do modelo. Tente de novo; se continuar assim, fale com o suporte.",
      selfRoleConfirmTitle: "Você está editando o cargo que você mesmo usa",
      selfRoleConfirmBody:
        "Salvar encerra a sua sessão e aplica estas permissões a você também. Se você remover a administração daqui, pode não conseguir devolvê-la sozinho.",
      selfRoleConfirmYes: "Salvar mesmo assim",
      usersCount_one: "{{count}} usuário",
      usersCount_other: "{{count}} usuários",
      permissionsCount_one: "{{count}} permissão",
      permissionsCount_other: "{{count}} permissões",
      noDescription: "Sem descrição",
      selectTitle: "Selecione um cargo",
      selectBody: "Veja e edite as permissões do cargo.",
      created: "Cargo criado.",
      protected: "Protegido",
      markPermissions: "Marque as permissões deste cargo.",
      saving: "Salvando…",
      savePermissions: "Salvar permissões",
      savePermissionsDone: "Permissões atualizadas.",
      // A nota precisa cobrir o que a caixinha honesta agora deixa ver. Antes
      // ela dizia "sempre tem acesso total" enquanto a tela desenhava tudo
      // marcado sem ler o dado; com a leitura real, uma lacuna pode aparecer —
      // e o dono precisa saber que não é ele quem fecha, e que o sistema fecha.
      protectedNote:
        "Este cargo é mantido pelo sistema e não pode ser editado aqui. As marcações abaixo mostram o que ele tem de verdade hoje; se faltar alguma, a atualização do sistema recompõe o cargo — não é preciso fazer nada.",
      sensitiveTitle: "Ação financeira ou administrativa sensível",
      cashSegregationTitle: "Este cargo confere e reescreve o caixa",
      cashSegregationBody:
        "Quem fecha a gaveta também pode ajustar o saldo esperado — o ajuste não move dinheiro, apenas reescreve o que o sistema espera encontrar, então uma diferença de fechamento pode ser calada sem deixar sinal. Desmarcar “Ajustar saldo esperado do caixa” mantém abrir, fechar, conferir e sangrar. Cargos de contas novas já nascem assim.",
    },
    roleForm: {
      title: "Novo cargo",
      subtitle: "Crie o cargo e configure as permissões na matriz",
      creating: "Criando…",
      create: "Criar cargo",
      name: "Nome do cargo*",
      description: "Descrição",
      afterCreate: "Depois de criar, marque as permissões na matriz.",
    },
    errors: {
      unexpected: "Erro inesperado.",
    },
  },
} as const;

export default ptBRSettings;
