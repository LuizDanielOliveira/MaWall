/**
 * Parte "integrations" do catalogo pt-BR. Vive fora do nucleo porque so aparece
 * atras de uma unica fronteira lazy — quem nunca abre essa tela nunca baixa
 * estas linhas. Quem carrega a rota carrega a parte junto (ensureLocalePart),
 * entao nenhum componente chega a renderizar com chave crua.
 */
const ptBRIntegrations = {
  integrations: {
    center: {
      workspace: {
        eyebrow: "CONECTADO AO SEU DIA A DIA",
        subtitle:
          "Sua loja, seu cardápio e as conversas com os clientes. Cada coisa no seu lugar.",
        title: "O que vamos cuidar agora?",
        hint: "Escolha uma área. As permissões e o estado de cada módulo aparecem no próprio painel.",
        navAria: "Ir para uma área desta conexão",
        areasAria: "Áreas de gestão do iFood",
        scopeDetails: "Entender os limites e as autorizações",
        scopeShort:
          "Cada módulo precisa de autorização própria. Conexão ativa não significa homologação.",
        connectionTools: "Conexões da sua loja",
        connectionDetails: "Detalhes técnicos da conexão",
        adapter: "Versão do conector",
        mirrorMode: "Modo do espelhamento",
        modulePermissions:
          "O modo do espelhamento não autoriza alterações no iFood. Loja, cardápio e avaliações usam suas próprias permissões e liberações.",
        tasks: {
          store: {
            title: "Cuidar da loja",
            body: "Confira a disponibilidade, organize horários e gerencie pausas.",
          },
          catalog: {
            title: "Preparar o cardápio",
            body: "Traga seus produtos, revise preços e acompanhe a publicação.",
          },
          reviews: {
            title: "Ouvir os clientes",
            body: "Leia as avaliações e cuide das respostas que ainda esperam por você.",
          },
        },
        areas: {
          overview:
            "Comece pela situação da conexão e escolha o próximo passo.",
          orders:
            "Acompanhe os pedidos recebidos e abra os detalhes quando precisar.",
          store:
            "Da porta aberta ao último pedido: disponibilidade, pausas e horários da sua loja.",
          catalog:
            "Confira o que vem do iFood, prepare os preços e revise antes de publicar.",
          reviews:
            "Cada avaliação é uma conversa. Confira os prazos e acompanhe o envio das respostas.",
          finance:
            "Consulte os valores informados pelo canal e acompanhe a conciliação.",
          activity:
            "Veja o que chegou, o que foi processado e o que precisa de atenção.",
          health:
            "Confira a última leitura e investigue possíveis pendências de sincronização.",
          settings:
            "Defina o que o MaWall pode fazer e confira as configurações desta conexão.",
        },
        setupPath: "Como conectar sua loja ao iFood",
        setup: {
          connect: {
            title: "Cadastre sua loja",
            body: "Informe a loja que você quer conectar.",
          },
          authorize: {
            title: "Confira o acesso",
            body: "Autorize no iFood e revise as permissões de cada módulo.",
          },
          operate: {
            title: "Cuide da operação",
            body: "Abra os recursos liberados e acompanhe tudo por aqui.",
          },
        },
      },
      commandResolution: {
        title: "Alterações aguardando confirmação",
        description:
          "Estas solicitações ficaram sem resultado definitivo. Novas alterações do mesmo produto aguardam a conclusão da tentativa anterior.",
        saved:
          "Decisão registrada com a evidência informada. A tentativa foi encerrada localmente; as próximas alterações seguem as autorizações normais. Nenhum comando foi reenviado.",
        loading: "Carregando pendências…",
        loadError: "Não foi possível carregar as pendências.",
        empty:
          "Nenhuma tentativa de catálogo com resultado incerto nesta loja.",
        product: "Produto: {{id}}",
        option: "Complemento: {{id}}",
        merchant: "Loja iFood: {{id}}",
        receipt: "Protocolo do lote: {{id}}",
        identifiers: "Ver identificadores e protocolo",
        review: "Revisar conclusão",
        permission:
          "A resolução exige permissão para gerenciar produtos e configurações.",
        decision: "Registrar conclusão informada pelo operador",
        warning:
          "Use apenas uma confirmação definitiva do iFood para esta solicitação ou lote. O preço ou a disponibilidade atual do produto não comprovam que uma solicitação atrasada terminou. Esta ação encerra a tentativa no MaWall sem reenviar o comando. Em uma publicação, marcar aplicada permite que as alterações dependentes de preço e disponibilidade prossigam; marcar não aplicada cancela as dependentes ainda não enviadas.",
        outcome: "Conclusão definitiva no parceiro",
        choose: "Selecione a conclusão",
        applied: "Solicitação concluída e aplicada",
        notApplied: "Solicitação encerrada sem aplicação",
        evidence:
          "Evidência de conclusão deste pedido de alteração (protocolo, registro ou confirmação do suporte, com data e hora)",
        reason: "Motivo da decisão",
        confirm: "Digite o identificador do comando exibido acima",
        finality:
          "Confirmo que a evidência se refere a esta solicitação ou lote e comprova seu encerramento definitivo no parceiro; não estou me baseando apenas no estado atual do produto.",
        save: "Registrar decisão e liberar próximas alterações",
        cancel: "Cancelar",
        reload: "Atualizar pendências",
        previous: "Anterior",
        next: "Próxima página",
        saveError:
          "Não foi possível registrar a decisão. Atualize a pendência se o comando mudou.",
        incomplete: "Preencha a evidência, o motivo e todas as confirmações.",
        types: {
          PUBLISH_CATALOG_ITEM: "Publicação de produto e complementos",
          UPDATE_CATALOG_ITEM_PRICE: "Alteração de preço",
          PAUSE_CATALOG_ITEM: "Pausa de produto",
          RESUME_CATALOG_ITEM: "Retomada de produto",
          UPDATE_CATALOG_OPTION_PRICE: "Alteração de preço do complemento",
          PAUSE_CATALOG_OPTION: "Pausa de complemento",
          RESUME_CATALOG_OPTION: "Retomada de complemento",
        },
      },
      catalog: {
        title: "Conecte os serviços da sua loja",
        subtitle: "Escolha uma integração para configurar ou acompanhar.",
        orders: "Pedidos",
        payments: "Pagamentos",
        mercadoPagoName: "Mercado Pago",
        fiscal: "Fiscal",
        data: "Dados",
        ifood:
          "Pedidos, loja, cardápio e avaliações mais perto de você. Configure a conexão e confira os recursos liberados para o seu restaurante.",
        mercadoPago:
          "Vincule a conta que recebe os pagamentos por Pix e cartão.",
        fiscalBody:
          "Consulte a conexão fiscal e os recursos disponíveis para sua loja.",
        csvBody: "Importe dados do seu sistema por arquivo.",
        ninetyNineFoodBody:
          "Receba, aceite e despache os pedidos da 99Food no MaWall. A conexão usa o aplicativo do MaWall: a loja só autoriza.",
        configure: "Configurar iFood",
        open: "Abrir integração",
        paymentAction: "Configurar recebimento",
        back: "Todas as integrações",
        partialError: "Não foi possível consultar os demais serviços agora.",
      },
      stores: {
        title: "Suas lojas",
        totals:
          "{{stores}} lojas · {{receiving}} recebendo · {{paused}} pausadas · {{orders}} pedidos hoje · {{gross}}",
        loading: "Lendo as lojas...",
        branchPaused: "Filial inteira pausada até {{time}}: reabrir uma loja não reabre o link dela.",
        moneyHiddenShort: "—",
        moneyHidden: "O repasse só aparece para quem vê relatórios.",
        loadError: "Não deu para ler as lojas agora.",
        retry: "Tentar de novo",
        refresh: "Atualizar",
        mainStore: "{{name}} (loja principal)",
        receiving: "Recebendo pedidos",
        notReceiving: "Não está recebendo: {{reason}}",
        reasonPaused: "leitura pausada",
        reasonGrant: "sem autorização de produção",
        reasonGrantStale: "autorização de outra versão da conexão",
        reasonOff: "conexão parada",
        reasonNeverRead: "nenhuma leitura ainda",
        reasonSilent: "sem leitura há {{minutes}} min",
        partnerOpen: "Aberta no iFood",
        partnerClosed: "Fechada no iFood",
        partnerPaused: "Pausada no iFood até {{time}}",
        partnerPausedNoEnd: "Pausada no iFood",
        partnerUnknown: "iFood sem resposta agora",
        partnerNotLive: "Conexão ainda não ativa",
        publicPaused: "Link da loja pausado até {{time}}",
        publicPausedBranch: "Link fechado pela pausa da filial até {{time}}",
        brandOff: "Marca desligada: ligue-a em Marcas para pausar ou reabrir",
        today_one: "pedido hoje · {{gross}}",
        today_other: "pedidos hoje · {{gross}}",
        todayHidden_one: "pedido hoje",
        todayHidden_other: "pedidos hoje",
        awaiting_one: "{{count}} esperando aceite",
        awaiting_other: "{{count}} esperando aceite",
        held_one: "{{count}} retido sem pedido",
        held_other: "{{count}} retidos sem pedido",
        disputes_one: "{{count}} disputa",
        disputes_other: "{{count}} disputas",
        reviews_one: "{{count}} avaliação sem resposta",
        reviews_other: "{{count}} avaliações sem resposta",
        grantValid_one: "Autorização vale {{count}} dia",
        grantValid_other: "Autorização vale {{count}} dias",
        grantExpiring_one: "Autorização vence em {{count}} dia",
        grantExpiring_other: "Autorização vence em {{count}} dias",
        grantToday: "Autorização vence hoje",
        grantExpired: "Autorização vencida",
        grantStale: "Autorização de outra versão: renove no console",
        grantNone: "Sem autorização de produção",
        pause: "Pausar",
        reopen: "Reabrir",
        pauseAll: "Pausar todas",
        reopenAll: "Reabrir todas",
        pauseTitle: "Pausar {{name}} por quanto tempo?",
        pauseAllTitle: "Pausar todas as lojas por quanto tempo?",
        minutes: "{{count}} min",
        hours_one: "{{count}} h",
        hours_other: "{{count}} h",
        withPublicStore: "Também o link da loja pública",
        reasonLabel: "Motivo",
        reasonPlaceholder: "Ex.: cozinha lotada",
        confirmPause: "Pausar agora",
        pausing: "Pausando...",
        cancel: "Manter como está",
        failed: "Não deu para pausar agora.",
        publicDone: "Loja pública pausada até {{time}}.",
        publicReopened: "Loja pública reaberta.",
        branchStillPaused: "O link continua fechado pela pausa da filial até {{time}}.",
        brandFailed: "{{name}}: não deu ({{error}}).",
        notesAt: "às {{time}}",
        storePaused: "{{name}}: pausada no iFood até {{time}}.",
        storeReopened: "{{name}}: reaberta no iFood.",
        storePausedByOther: "{{name}}: continua pausada por outra pausa até {{time}}.",
        storePausedByOtherNoEnd: "{{name}}: continua pausada por outra pausa.",
        storeFailed: "{{name}}: {{error}}",
        openOperation: "Abrir operação",
        summaryTitle: "Avaliações e repasse por loja ({{days}} dias)",
        store: "Loja",
        reviewsHeader: "Avaliações",
        rating: "Nota",
        unanswered: "Sem resposta",
        orders: "Pedidos",
        gross: "Bruto",
        commission: "Comissão e taxa",
        net: "Líquido",
        total: "Total",
      },
      onboarding: {
        operationTitle: "Acompanhe a operação",
        operationHint:
          "Abra a central para cuidar da loja, do cardápio e das avaliações conforme os recursos liberados.",
        managedTitle: "Conexão pelo MaWall",
        managedReady:
          "O acesso do aplicativo é preparado pelo servidor. Você só precisa autorizar a sua loja no iFood.",
        managedPending:
          "O MaWall ainda precisa preparar o acesso do aplicativo. Você pode salvar a loja agora; ela ficará aguardando essa preparação.",
        managedReadyLabel: "Preparado pelo MaWall",
        managedPendingLabel: "Aguardando preparação pelo MaWall",
        ownApp: "Usar credenciais de um aplicativo próprio",
        useMawall: "Conectar pelo MaWall",
        credentialsPendingTitle:
          "Loja cadastrada. O acesso ainda precisa ser preparado.",
        credentialsPendingHint:
          "Esta etapa é do responsável pela integração no MaWall. Com o aplicativo preparado, dá para conferir a autorização da loja.",
        eyebrow: "IFOOD + MAWALL",
        title: "Seu iFood. Bem acompanhado.",
        subtitle:
          "Conecte sua loja uma vez. Depois, cuide da operação no MaWall, com clareza sobre cada etapa.",
        connectionsTitle: "Seu restaurante no iFood",
        connectionsHint:
          "Cadastre a loja, confira o acesso e acompanhe cada etapa por aqui.",
        preparing: "Configuração",
        benefitOrders: "Pedidos em um só lugar",
        benefitFlow: "Da confirmação à entrega",
        progressAria: "Etapas para conectar o iFood",
        savedStep: "Dados da loja",
        savedHint: "Cadastro salvo",
        accessStep: "Acesso ao iFood",
        accessChecked: "Conferido nesta sessão",
        // Passo a passo do piloto no cartão da conexão: cada passo diz o
        // estado lido do sistema e quem faz o próximo movimento.
        journey: {
          title: "PASSO A PASSO",
          count: "{{done}} de {{total}} passos",
          elsewhere:
            "Feito em Preparar os pedidos reais, por quem gerencia as integrações.",
          pilotOff: "Disponível quando o MaWall ligar o piloto de pedidos.",
          owner: {
            you: "Com você",
            store: "Com a loja, no Portal do Parceiro",
            mawall: "Com o MaWall",
            auto: "Automático",
          },
          store: {
            missing: "Falta o ID da loja: use Editar dados.",
          },
          authorization: {
            pending:
              "A loja aprova o acesso do MaWall no Portal do Parceiro. Depois, clique em Verificar acesso.",
            stored: "Conferido em {{time}}",
            live: "Conferido: a conexão está liberada.",
            notOwned:
              "A loja ainda não aprovou o MaWall no Portal do Parceiro, ou o ID está diferente.",
            probeFailed:
              "O iFood recusou a consulta de lojas. Isto é com o MaWall, não com a loja.",
            // 26/09: o token saiu, mas o iFood não liberou o módulo Merchant.
            // Não trava: vale a autorização no Portal, e o grant confirma.
            moduleRefused:
              "O iFood não liberou a consulta de lojas (módulo Merchant). Vale a autorização da loja no Portal do Parceiro; o MaWall confirma na primeira leitura.",
            notAuthorized:
              "A loja ainda não autorizou o MaWall no Portal do Parceiro.",
            confirmed: "Confirmado pela leitura do iFood em {{time}}",
            failed: "O iFood não confirmou o acesso. Código: {{code}}.",
          },
          authority: {
            title: "Quem cuida do pedido",
            pending:
              "Em Preparar os pedidos reais, escolha “A venda é nossa” e ligue “Abrir o pedido aqui”.",
            done: "Gravado: o pedido do iFood abre aqui e abre comanda.",
            doneNoKitchen:
              "Gravado: o pedido abre aqui, mas não abre comanda na cozinha.",
            blocked:
              "Como está, o pedido do iFood não entra na fila: ligue “Abrir o pedido aqui”.",
          },
          menu: {
            title: "Cardápio do iFood vinculado",
            pending:
              "Em Preparar os pedidos reais, vincule os produtos vendidos no iFood.",
            done: "{{linked}} de {{total}} produtos ativos vinculados",
            linked_one: "{{count}} produto vinculado",
            linked_other: "{{count}} produtos vinculados",
            held_one:
              "{{count}} item retido: vincule agora, o iFood cancela em 8 minutos.",
            held_other:
              "{{count}} itens retidos: vincule agora, o iFood cancela em 8 minutos.",
          },
          release: {
            title: "Liberação do MaWall",
            done: "Liberada: a conexão está ativa.",
            waiting: "A loja está pronta. O MaWall confere e libera.",
            todo: "Depois dos passos acima.",
            console: "Autorizar pedidos reais no console",
          },
          orders: {
            done: "Última leitura do iFood: {{time}}.",
            waiting: "Liberada. Aguardando a primeira leitura do iFood.",
            stale: "Liberada, mas a última leitura do iFood foi em {{time}}.",
            degraded:
              "A leitura do iFood está falhando. O MaWall tenta de novo sozinho.",
            paused: "Conexão pausada: nada é lido do iFood.",
          },
        },
        ordersStep: "Receber pedidos",
        ordersHint: "Após a liberação",
        nextStep: "PRÓXIMO PASSO",
        verifyTitle: "Vamos conferir o acesso da sua loja",
        verifyHint:
          "A verificação confirma se o aplicativo consegue acessar o restaurante informado. Repita quando a loja autorizar a conexão.",
        waitingTitle: "Acesso conferido. Falta liberar a operação.",
        waitingHint:
          "Receber pedidos depende da aprovação do aplicativo, da autorização da loja no iFood e da ativação pelo MaWall. A verificação de acesso não inicia a operação.",
        pausedTitle: "A conexão está pausada",
        pausedHint:
          "Retome a configuração para conferir o acesso antes de voltar a operar.",
        disconnectedTitle: "Esta conexão foi encerrada",
        disconnectedHint:
          "Cadastre uma nova conexão para vincular o restaurante novamente.",
        verifying: "Conferindo acesso…",
        connectionDetails: "Dados da conexão",
        guideTitle: "O que precisa acontecer para começar?",
        guideHint: "Cada etapa tem um responsável. Você acompanha tudo aqui.",
        // O processo real, na ordem em que acontece (25/09/2026): o
        // aplicativo do MaWall ja e homologado para pedidos; cada loja so
        // precisa aprovar o acesso e se cadastrar aqui.
        guide: {
          application: {
            title: "O MaWall pede acesso à sua loja",
            body: "Com o CNPJ da loja, o MaWall pede o acesso no iFood.",
            owner: "MaWall",
          },
          permission: {
            title: "A loja aprova no Portal do Parceiro",
            body: "O dono aprova o pedido no Portal do Parceiro do iFood, onde também está o ID da loja.",
            owner: "Responsável pela loja",
          },
          operation: {
            title: "Cadastre aqui, e o MaWall libera",
            body: "Cadastre a loja com o ID e verifique o acesso. O passo a passo da conexão mostra o que falta e quem faz.",
            owner: "Você e o MaWall",
          },
        },
        openPartner: "Abrir Portal do Parceiro",
        diagnostics: "Diagnóstico detalhado da integração",
        formTitle: "Vamos conectar sua loja",
        formHint:
          "Informe o nome e o ID da sua loja no iFood. O acesso do aplicativo fica com o MaWall.",
        formProgress: "Configuração da conexão",
        detailsStep: "Preencher dados",
        reviewStep: "Conferir e salvar",
        storeSection: "Seu restaurante",
        merchantHint: "O ID identifica sua loja no iFood. Ele não é o CNPJ.",
        findId: "Onde encontro o ID da loja?",
        findIdHelp:
          "Entre no Portal do Parceiro com a conta do restaurante e confira os dados da loja. Se não achar o ID, peça ao responsável pela integração. Copie o identificador completo, com os traços.",
        appSection: "Acesso do aplicativo",
        appHint:
          "São as credenciais do aplicativo que fará a integração, não a senha do restaurante no iFood. Se o aplicativo é do MaWall, peça ao responsável técnico para concluir esta parte.",
        secretHint:
          "A chave será protegida pelo servidor e não aparecerá novamente após salvar.",
        optionalTitle: "Referência interna e comissão",
        optionalTag: "Opcional",
        reviewTitle: "Tudo certo com estes dados?",
        reviewHint:
          "Confira o restaurante antes de salvar. Depois, você poderá verificar o acesso ao iFood.",
        afterSave:
          "Ao salvar, a conexão fica em configuração. Pedidos só chegam depois das autorizações e da liberação da operação.",
        protected: "Chave protegida ao salvar",
      },
      setup: {
        step: "Etapa {{step}} de 2",
        emptyTitle: "Sua loja começa por aqui",
        emptyBody:
          "Use Nova conexão para informar o nome e o ID da sua loja no iFood.",
        boundary:
          "Salvar os dados prepara a conexão. Para operar pedidos reais, o aplicativo precisa estar aprovado pelo iFood, a loja deve autorizá-lo e a operação precisa estar liberada no MaWall.",
        saved:
          "Dados salvos. Verifique o acesso para conferir o vínculo com a loja.",
        checked:
          "Acesso verificado. Consulte abaixo as condições para operar pedidos reais.",
        checkFailed:
          "O iFood não confirmou o acesso desta loja. Confira o ID, as credenciais e a autorização no Portal do Parceiro. Código: {{code}}.",
        failed:
          "Não foi possível salvar ou verificar a conexão. Tente novamente.",
        edit: "Editar dados",
        openOperation: "Abrir operação",
        viewOrders: "Ver pedidos",
        save: "Salvar dados",
        verify: "Verificar acesso",
        pause: "Pausar conexão",
        reopen: "Retomar configuração",
        reopened:
          "Configuração reaberta. Verifique o acesso e as condições para voltar a operar.",
        credentials: "Credenciais",
        credentialsSaved: "Salvas com proteção",
        credentialsMissing: "Ainda não informadas",
        notInformed: "Ainda não informado",
        keepSecret:
          "Deixe vazio para manter a credencial salva. Ela não é exibida novamente.",
      },
      prepare: {
        title: "Preparar os pedidos reais",
        intro:
          "Faça estes dois passos antes do primeiro pedido real. Um pedido do iFood só entra na fila de aceite quando todos os itens têm um produto daqui; se faltar um, ele fica retido e o iFood cancela em 8 minutos.",
        loading: "Lendo os produtos e os vínculos…",
        loadError: "Não foi possível ler os produtos e os vínculos.",
        retry: "Tentar de novo",
        held: {
          title: "Itens de pedidos retidos: {{count}}",
          body: "Escolha o produto daqui para cada item. Depois de vincular, o pedido entra na fila na próxima leitura do iFood, em até 30 segundos.",
          noName: "item sem nome",
          code: "código {{code}}",
          quantity: "qtd. {{count}}",
          order: "pedido {{order}}",
          pick: "Produto daqui",
          pickPlaceholder: "Escolha o produto",
          link: "Vincular",
          replaceWarning:
            "Este produto já está vinculado a “{{name}}”. Vincular aqui troca o vínculo.",
        },
        authority: {
          step: "1. Quem cuida do pedido",
          hint: "Para o pedido entrar na fila de aceite e sair na cozinha, escolha “A venda é nossa” e ligue “Abrir o pedido aqui” e “Abrir comanda quando o pedido chega”. Deixe “Emitir a nota fiscal” desligado no piloto.",
          // Um clique grava a matriz do piloto pelo PUT de sempre (o que ela
          // liga está no hint acima; a confirmação repete este rótulo).
          pilot: "Usar o padrão do piloto",
        },
        menu: {
          step: "2. Cardápio do iFood",
          hint: "Para cada produto vendido no iFood, escreva o nome do item exatamente como está no cardápio do iFood. Se a loja preencheu o “Código PDV” no Portal do Parceiro, informe também: ele vale mesmo se o nome mudar.",
          search: "Buscar produto",
          searchAria: "Buscar produto pelo nome ou pelo SKU",
          progress: "{{linked}} de {{total}} produtos ativos vinculados",
          bulk: "Vincular pelo mesmo nome ({{count}})",
          bulkConfirm_one:
            "{{count}} produto ativo sem vínculo será vinculado usando o nome daqui como nome no iFood. Antes, confira se o nome bate com o cardápio do iFood.",
          bulkConfirm_other:
            "{{count}} produtos ativos sem vínculo serão vinculados usando o nome daqui como nome no iFood. Antes, confira se os nomes batem com o cardápio do iFood.",
          bulkSkipped_one:
            "{{count}} produto fica de fora porque o nome se repete ou já é de outro vínculo. Vincule esse à mão.",
          bulkSkipped_other:
            "{{count}} produtos ficam de fora porque o nome se repete ou já é de outro vínculo. Vincule esses um a um.",
          confirm: "Confirmar",
          cancel: "Cancelar",
          truncated:
            "Mostrando os primeiros 500 produtos. Busque pelo nome e tecle Enter para achar os outros.",
          empty: "Nenhum produto encontrado.",
          other_one: "{{count}} vínculo é de produto fora desta lista.",
          other_other: "{{count}} vínculos são de produtos fora desta lista.",
          columns: {
            product: "Produto daqui",
            name: "Nome no iFood",
            code: "Código PDV (opcional)",
            state: "Situação",
            actions: "Ações",
          },
          state: {
            linked: "Vinculado",
            changed: "Alterado, falta salvar",
            unlinked: "Sem vínculo",
            inactive: "Inativo",
          },
          noStation:
            "Sem estação própria: a comanda sai na estação padrão.",
          nameAria: "Nome no iFood de {{product}}",
          codeAria: "Código PDV de {{product}}",
          unlinkAria: "Desfazer o vínculo de {{product}}",
          link: "Vincular",
          save: "Salvar",
          unlink: "Desfazer",
        },
        reason: {
          label: "Motivo (fica na auditoria)",
          default: "Vínculo do cardápio do iFood feito na preparação da loja.",
          tooShort: "Escreva o motivo com pelo menos 12 caracteres.",
        },
        notice: {
          saved: "Vínculo salvo.",
          savedMany_one: "{{count}} vínculo salvo.",
          savedMany_other: "{{count}} vínculos salvos.",
          resolved:
            "Vínculo salvo. O pedido retido entra na fila na próxima leitura do iFood.",
          removed: "Vínculo desfeito.",
        },
        errors: {
          generic: "Não foi possível salvar o vínculo. Tente de novo.",
          taken:
            "Esse item do iFood já está vinculado a outro produto. Desfaça aquele vínculo antes.",
          takenBy:
            "Esse item do iFood já está vinculado a “{{name}}”. Desfaça aquele vínculo antes.",
          INTEGRATION_PRODUCT_LINK_DOES_NOT_COVER_ISSUE:
            "Este vínculo não resolve o item retido: o nome ou o código do iFood não confere.",
          INTEGRATION_PRODUCT_LINK_DUPLICATED:
            "O mesmo produto, nome ou código do iFood aparece duas vezes. Vincule esses um a um.",
          INTEGRATION_PRODUCT_LINK_CODE_INVALID:
            "O código PDV tem até 120 caracteres, sem espaços, e não pode começar com “nome:” ou “sem-referencia:”.",
          INTEGRATION_PRODUCT_LINK_NAME_REQUIRED:
            "Escreva o nome do item como aparece no iFood (até 160 caracteres).",
          INTEGRATION_PRODUCT_LINK_REASON_REQUIRED:
            "Escreva o motivo com 12 a 500 caracteres.",
          INTEGRATION_PRODUCT_LINK_PRODUCT_NOT_FOUND:
            "Um dos produtos não existe mais nesta filial. Recarregue a lista.",
          INTEGRATION_PRODUCT_LINK_NOT_FOUND:
            "Este produto já não tem vínculo com o iFood. Recarregue a lista.",
          INTEGRATION_CONNECTION_TERMINAL:
            "Esta conexão está encerrada e não aceita vínculos.",
          INTEGRATION_PRODUCT_LINK_CATEGORY_INVALID:
            "Essa categoria não é do cardápio desta marca. Escolha outra.",
          INTEGRATION_PRODUCT_LINK_ISSUE_NOT_FOUND:
            "Este item não está mais retido. Recarregue a lista.",
          INTEGRATION_PRODUCT_LINK_PRICE_INVALID:
            "Informe um preço válido para o produto.",
        },
        // "Criar produto e vincular" (07/11/2026): o item retido que não existe
        // aqui vira produto com o nome exato do iFood e já sai vinculado.
        // Erros cabem em 2 linhas a 360 px.
        create: {
          open: "Criar produto e vincular",
          aria: "Criar o produto “{{name}}” e vincular",
          lead: "“{{name}}” entra no cardápio da marca com este nome e já sai vinculado.",
          category: "Categoria",
          categoryPlaceholder: "Escolha a categoria",
          price: "Preço",
          submit: "Criar e vincular",
          submitting: "Criando…",
          cancel: "Cancelar",
          done: "“{{name}}” criado e vinculado. O pedido entra na fila na próxima leitura do iFood.",
          noCategories:
            "Para criar o produto aqui, cadastre uma categoria desta marca no cardápio.",
          nameTaken:
            "Já existe um produto com este nome. Escolha-o em “Produto daqui” e vincule.",
          forbidden: "Seu acesso não permite cadastrar produtos.",
          generic: "Não foi possível criar o produto. Tente de novo.",
        },
      },
      hub: {
        openConnection: "Abrir conexão",
        backToHub: "Todas as conexões",
        tabNavAria: "Áreas da conexão",
        asOf: "Leitura consistente em {{value}}",
        asOfUnavailable: "Snapshot ainda não disponível",
        tabs: {
          overview: "Visão geral",
          orders: "Pedidos",
          store: "Loja",
          catalog: "Cardápio",
          reviews: "Avaliações",
          finance: "Financeiro",
          activity: "Atividade",
          health: "Diagnóstico",
          settings: "Conexão e permissões",
        },
      },
      catalogUnavailable: {
        title: "Catálogo disponível, publicação não suportada",
        body: "Este adapter declara recursos de catálogo, mas ainda não possui uma operação segura de publicação nesta tela.",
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
      finance: {
        title: "Financeiro do iFood",
        subtitle:
          "Vendas, comissões, taxas, repasses e conciliação lidos direto do iFood — ao lado da nossa conta.",
        refresh: "Atualizar",
        readAt: "Lido às {{time}}",
        notRead: "Ainda não lido",
        loading: "Lendo no iFood…",
        range: {
          begin: "De",
          end: "Até",
          today: "Hoje",
          last7: "7 dias",
          last30: "30 dias",
          limits:
            "O iFood aceita até {{sales}} dias por consulta de vendas e {{events}} dias de eventos; períodos maiores são recortados a partir do fim.",
        },
        unavailable: {
          generic: "Não foi possível ler o financeiro no iFood agora.",
          financialUnavailable:
            "A credencial desta conexão não tem o módulo Financeiro liberado (em produção ele exige homologação própria; no sandbox, o header de homologação).",
          adapterUnsupported: "Este parceiro não oferece leitura financeira.",
          fileNotFound:
            "O iFood ainda não gerou o arquivo de conciliação desta competência.",
          other: "O iFood não respondeu ({{reason}}). {{detail}}",
        },
        sales: {
          title: "Vendas",
          clamped:
            "Mostrando {{begin}} a {{end}}: o iFood limita a consulta de vendas a {{days}} dias.",
          exportCsv: "Exportar CSV",
          truncated:
            "Lidas {{read}} páginas e o iFood ainda anunciava mais — reduza o período para ver tudo.",
          empty: "Nenhuma venda no período.",
          unmatched_one:
            "{{count}} venda do iFood sem pedido correspondente aqui (anterior à conexão ou de outro sistema).",
          unmatched_other:
            "{{count}} vendas do iFood sem pedido correspondente aqui (anteriores à conexão ou de outro sistema).",
          ourOrder: "Nosso pedido {{code}}",
          notOurs: "Sem pedido nosso",
          noEstimate: "Sem estimativa nossa",
          matches: "Comissão bate com a nossa estimativa",
          diverges: "Difere da nossa estimativa em {{value}}",
          summary: {
            count: "pedidos",
            gross: "bruto (sacola)",
            commission: "comissão iFood",
            paymentFee: "taxa de pagamento",
            serviceFee: "taxa de serviço",
            subsidy: "subsídio iFood",
            balance: "saldo das vendas",
          },
          columns: {
            order: "Pedido",
            createdAt: "Criado em",
            status: "Status",
            gross: "Sacola",
            commission: "Comissão",
            paymentFee: "Taxa pag.",
            balance: "Saldo",
            ours: "Nossa comissão",
          },
        },
        events: {
          title: "Eventos financeiros",
          clamped:
            "Mostrando {{begin}} a {{end}}: o iFood limita a consulta de eventos a {{days}} dias.",
          truncated:
            "Há mais eventos do que coube na leitura — reduza o período.",
          empty: "Nenhum evento financeiro no período.",
          noImpact: "sem impacto no repasse",
          impactYes: "Sim",
          impactNo: "Não",
          showAll_one: "Ver o evento",
          showAll_other: "Ver os {{count}} eventos",
          summary: {
            count: "eventos",
            transferImpact: "líquido com impacto no repasse",
            expectedDates: "próximos repasses esperados",
          },
          columns: {
            date: "Data",
            name: "Evento",
            reference: "Referência",
            amount: "Valor",
            expectedDate: "Repasse esperado",
            liability: "Responsável",
            impact: "Impacta repasse",
          },
        },
        settlements: {
          title: "Repasses (liquidações)",
          window: "Pagamentos de {{begin}} a {{end}}.",
          schedule:
            "Apuração semanal seg–dom, pagamento na quarta, D+30 padrão; D+1/D+7 com plano de antecipação.",
          balance: "Saldo informado pelo iFood: {{value}}",
          empty: "Nenhum repasse no período.",
          columns: {
            date: "Pagamento",
            type: "Tipo",
            status: "Status",
            amount: "Valor",
            account: "Conta",
          },
        },
        anticipations: {
          title: "Antecipações",
          hint: "Só aparecem para lojas com plano de antecipação de repasse (D+1/D+7).",
          empty: "Nenhuma antecipação no período.",
          columns: {
            original: "Valor original",
            fee: "Taxa da antecipação",
            originalDate: "Pagamento original",
          },
          split: {
            regular: "Repasse normal: {{count}} linha(s), {{value}}.",
            anticipated:
              "Repasse antecipado: {{count}} linha(s), {{value}} recebido — valor original {{original}}, taxa paga {{fee}}.",
            unreadable:
              "{{count}} linha(s) sem valor legível: o iFood não publicou o número e a tabela mostra “—”.",
            mismatch:
              "{{count}} antecipação(ões) não fecham: valor original menos a taxa não bate com o valor recebido. Confira com o iFood antes de conciliar.",
          },
        },
        reconciliation: {
          title: "Conciliação mensal",
          competence: "Competência",
          generatedAt: "Arquivo gerado pelo iFood em {{at}}.",
          generated: "Arquivo gerado pelo iFood.",
          download: "Baixar CSV do iFood",
          noSummary:
            "Não foi possível ler o arquivo ({{reason}}). O link para baixar continua valendo.",
          showSample_one: "Ver a linha do arquivo",
          showSample_other: "Ver as primeiras {{count}} linhas do arquivo",
          summary: {
            rows: "lançamentos",
            orders: "pedidos",
            impactRows: "com impacto no repasse",
            impactTotal: "líquido conciliado",
          },
        },
        onDemand: {
          title: "Conciliação sob demanda",
          body: "Pede ao iFood um arquivo de conciliação de {{begin}} a {{end}}. Leva alguns minutos para ficar pronto.",
          request: "Pedir conciliação do período",
          check: "Verificar",
          noPermission:
            "Pedir conciliação exige permissão de configurar integrações.",
          status:
            "Pedido {{id}} · situação: {{status}} · competência {{competence}}",
          pending:
            "O iFood ainda está gerando o arquivo. Verifique em alguns minutos.",
          listTitle: "Pedidos de conciliação desta conexão",
          listEmpty: "Nenhum pedido de conciliação sob demanda ainda.",
          polling:
            "Há pedido sem arquivo — verificando no iFood a cada {{seconds}} s.",
          rowPeriod: "{{begin}} a {{end}}",
          rowRequestedAt: "pedido em {{at}}",
          rowPending: "aguardando o arquivo",
          view: "Ver resumo",
        },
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
          "As avaliações não estão sendo espelhadas ({{reason}}): esta lista não prova que não há pendência. Confira no app do iFood até o módulo de avaliações ser liberado no Portal.",
        averageUnknown: "Sem média",
        validCountLabel: "{{total}} avaliações válidas",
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
        answerTextMissing: "Resposta enviada (o texto não voltou do parceiro).",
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
          ABANDONED:
            "Envio desistiu depois de várias tentativas — envie de novo",
          NOT_ANSWERABLE: "O estado desta avaliação não permite responder",
          ALREADY_ANSWERED:
            "O iFood já tinha uma resposta publicada para esta avaliação — registrada como respondida",
          PARTNER: "Respondida no aplicativo do iFood",
        },
        policyLink: "Política de Avaliações do iFood",
        rules:
          "Regras do iFood: a loja tem {{days}} dias para responder cada avaliação; a resposta publicada pode ser editada por {{minutes}} minutos, no app do iFood.",
        deadline: "Responder até {{at}} ({{days}} dias)",
        deadlineOver: "Prazo de resposta venceu em {{at}}",
        deadlineUnknown:
          "Prazo de {{days}} dias a partir da publicação (data não informada)",
        editWindow:
          "Depois de publicada, a resposta pode ser editada por {{minutes}} minutos — no app do iFood.",
        partnerCheck: "Ver no iFood",
        partnerChecking: "Consultando o iFood…",
        partnerAnswered: "No iFood, às {{at}}: já tem resposta publicada",
        partnerUnanswered: "No iFood, às {{at}}: ainda sem resposta",
        partnerUnavailable: "O iFood não pôde ser consultado ({{reason}}).",
        partnerGone:
          "O iFood não encontrou esta avaliação (pode ter sido removida).",
        partnerError: "Não foi possível consultar o iFood agora.",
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
      reviewsLive: {
        connection: "Loja do iFood",
        title: "Consulta ao vivo no iFood",
        subtitle:
          "Cada busca, detalhe e resposta vai direto ao iFood. É o caminho usado na homologação do módulo de avaliações.",
        from: "De",
        to: "Até",
        pageSize: "Por página",
        search: "Buscar no iFood",
        searching: "Consultando o iFood…",
        windowRule:
          "O iFood aceita períodos de até 90 dias atrás. Fora disso, a recusa dele aparece aqui.",
        lookupLabel: "ID da avaliação no iFood",
        lookupTitle: "Buscar uma avaliação pelo identificador",
        homologationDetails: "Orientações para gravar a homologação",
        lookupPlaceholder: "Cole o id da avaliação",
        lookup: "Abrir avaliação",
        idle: "Escolha o período e clique em Buscar no iFood.",
        empty:
          "O iFood não devolveu avaliações neste período (consulta às {{at}}).",
        meta: "Página {{page}} de {{pages}} · {{total}} avaliações no período · {{returned}} nesta página · solicitado {{requested}} / retornado {{size}} · lido no iFood às {{at}}",
        order: "Pedido {{order}}",
        publishedAnswer: "Resposta publicada no iFood",
        detail: "Ler detalhe no iFood",
        detailRead: "Detalhe lido no iFood às {{at}}",
        sendNow: "Publicar no iFood",
        outOfRange:
          "O iFood aceita de {{min}} a {{max}} caracteres. Se enviar assim, ele vai recusar e a recusa aparece aqui.",
        answered: "Resposta publicada no iFood às {{at}}.",
        failure: "HTTP {{status}} · {{code}} · status do iFood: {{partner}} —",
        failureGeneric: "Não foi possível falar com o iFood agora.",
        status: "Status no iFood",
        visibility: "Visibilidade",
        version: "Versão",
        survey: "Pesquisa",
        orderDetails: "Detalhes do pedido",
        conversation: "Conversa da avaliação",
        limitTest: "100 — testar limite do iFood",
        checkRefusal: "Verificar recusa do iFood",
        testRefusal:
          "Confirmo o envio para validar a recusa do iFood neste cenário de homologação.",
        portalEvidence:
          "O máximo normal é 50 por página. A opção 100 testa a recusa do parceiro. Os logs para a homologação devem ser obtidos no Developer Portal.",
      },
      readiness: {
        title: "Prontidão para produção",
        subtitle: "O que ainda falta para atender cliente de verdade no iFood.",
        score: "{{ready}} de {{total}} prontos",
        readOnly: {
          subtitle:
            "Leitura das condições desta conexão, sem ações de configuração.",
          scopeNote:
            "Diagnóstico geral. A lista pode incluir módulos opcionais; os requisitos dependem do escopo aprovado para o aplicativo desta conexão. Ele não comprova essa aprovação nem habilita operações.",
          score: "{{ready}} de {{total}} verificações atendidas",
          nextLabel: "Principal pendência observada",
          allReady:
            "Nenhuma pendência nas verificações recebidas. Isso não comprova liberação de produção.",
        },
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
          ifood_application_review: {
            title: "Liberação do aplicativo no iFood",
            detail:
              "Confira o status do aplicativo no Portal do Desenvolvedor.",
            details: {
              unknown:
                "Não há observação documentada para o clientId declarado nesta conexão. Confira a identidade e o status do aplicativo no Portal do Desenvolvedor; conexão ativa não comprova liberação.",
              approved:
                "A última observação documentada mostra o aplicativo aprovado. A autorização desta loja e a ativação do sistema continuam sendo verificações separadas.",
              pending:
                "O aplicativo ainda não tem liberação produtiva na última observação do Portal. O ensaio Order/Events aprovado é preservado: acompanhe a revisão do aplicativo sem repetir o ensaio.",
            },
          },
          ifood_merchant_authorization: {
            title: "Autorização desta loja no aplicativo",
            detail: "Confirme o acesso da loja pelo aplicativo no iFood.",
            details: {
              unknown:
                "A autorização desta loja pelo aplicativo ainda não foi documentada. Ter merchantId ou uma conexão ativa no MaWall não prova a autorização no iFood.",
              documented:
                "Esta loja consta na última observação documentada do aplicativo. Confirme o acesso com a credencial correspondente antes da ativação; esta leitura não consulta o parceiro.",
              missing:
                "Esta loja não consta como autorizada na última observação do aplicativo. Solicite e confirme o acesso no iFood antes de receber pedidos reais.",
            },
          },
          ifood_runtime: {
            title: "Operação produtiva no MaWall",
            detail:
              "A ativação do sistema é independente da homologação do aplicativo.",
            details: {
              blocked:
                "A operação produtiva do iFood continua desativada neste ambiente. Homologação, revisão do aplicativo e permissão da loja são etapas separadas; esta tela não ativa a integração nem libera comandos.",
              enabled:
                "O ambiente de produção permite executar a integração. Isso não substitui a liberação do aplicativo, a autorização da loja nem as provas de cada módulo.",
            },
          },
          connection_active: {
            title: "Conexão ativa e sincronizando",
            readOnlyDetail:
              "A operação exige conexão ativa e leitura de eventos nos últimos 5 minutos, verificada no item de recebimento de eventos. Teste e sincronização não existem neste diagnóstico.",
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
            readOnlyDetail:
              "Verificação da publicação de cardápio pelo MaWall, vinculada ao módulo Catalog. Publicar não está disponível neste diagnóstico.",
            detail:
              "Publique o cardápio no painel de publicação desta tela. Sem publicação o cliente não vê preço nem disponibilidade.",
          },
          products_unmapped: {
            title: "Produtos sem mapeamento",
            readOnlyDetail:
              "Produtos sem vínculo podem impedir o processamento local dos pedidos. Os vínculos não podem ser corrigidos neste diagnóstico.",
            detail:
              "Todo produto vendido no canal precisa de mapeamento. Resolva as pendências na lista de divergências desta tela.",
          },
          commission_configured: {
            title: "Comissão configurada",
            readOnlyDetail:
              "A comissão configurada sustenta a estimativa financeira dos pedidos. Sua edição não está disponível neste diagnóstico.",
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
            title: "Ensaio de homologação Order e Events",
            detail:
              "Confira o relatório do aplicativo em Homologação no Portal do Desenvolvedor. Ensaio, revisão do aplicativo e acesso às lojas são etapas separadas.",
            details: {
              approved:
                "O ensaio Order/Events desta aplicação foi aprovado por polling. Isso não libera outros módulos, não encerra a revisão do aplicativo e não autoriza restaurantes automaticamente.",
              unknown:
                "Não há relatório de homologação identificado para o aplicativo desta conexão. Confira em Homologação no Portal do Desenvolvedor; a ausência de registro aqui não significa reprovação nem exige refazer um ensaio aprovado.",
            },
          },
          homologation_logistics: {
            title: "Homologação do módulo Logistics",
            detail:
              "Só para quem opera frota em nome do lojista. Loja com entrega própria fecha o ciclo pelo módulo Order (dispatch como MERCHANT). Se for homologar: sessão de ~45 min com acesso remoto, ordem assignDriver > goingToOrigin > arrivedAtOrigin > dispatch > arrivedAtDestination, código de entrega obrigatório; reprovar custa 15 dias.",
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
            readOnlyDetail:
              "Verificação da configuração do Widget. Chat, notificações e rastreio não são carregados neste diagnóstico.",
            detail:
              "Configure o Widget no Portal do Desenvolvedor para embutir chat, notificações e rastreio nesta tela.",
          },
          orders_awaiting_reprocess: {
            readOnlyDetail:
              "Verificação de pedidos recebidos que aguardam processamento local. Reprocessar não está disponível neste diagnóstico.",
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
            body: "Cada venda desconta os ingredientes. Ligue só se o outro sistema NÃO estiver descontando também: baixa dupla não volta atrás.",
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
        // Checklist Merchant do iFood, item 1: o cadastro da loja lido do
        // parceiro (GET /merchants e GET /merchants/{id}) mostrado pela UI.
        profile: {
          title: "Cadastro no iFood",
          aria: "Cadastro da loja no iFood",
          refresh: "Atualizar",
          refreshing: "Atualizando…",
          loading: "Lendo o cadastro no iFood…",
          failed: "Não foi possível ler o cadastro no iFood: {{reason}}",
          name: "Nome",
          corporateName: "Razão social",
          merchantId: "ID do merchant",
          kind: "Tipo / situação",
          operations: "Operações",
          operationsEmpty: "O iFood não informou operações para esta loja.",
          address: "Endereço",
          addressEmpty: "O iFood não informou endereço para esta loja.",
          notInformed: "Não informado",
          listed: "Lojas visíveis para esta credencial",
          listedHint:
            "Página {{page}}, até {{size}} por página — {{count}} encontrada(s).",
          listedEmpty: "Nenhuma loja nesta página.",
          previousPage: "Página anterior",
          nextPage: "Próxima página",
          paginationLabel: "Páginas das lojas vinculadas",
          pageLabel: "Página {{page}}",
          description: "Descrição",
          averageTicket: "Ticket médio informado pelo iFood",
          exclusive: "Exclusividade no iFood",
          createdAt: "Cadastro no iFood",
          coordinates: "Coordenadas",
          enabled: "habilitado",
          disabled: "desabilitado",
          yes: "Sim",
          no: "Não",
          listedFailed: "Não foi possível listar as lojas: {{reason}}",
          // Checklist Merchant do iFood (29/08/2026): `?page=1&size=10` tem
          // que devolver no máximo 10 lojas — o número escolhido aqui viaja
          // como `?size=` e volta ecoado em `listedHint`.
          pageSizeLabel: "Lojas por página",
          linked: "Vinculada a esta conexão",
          fetchedAt: "Lido do iFood em {{time}}.",
          reason: {
            notFound:
              "o iFood não encontrou o merchant desta conexão — confira o ID do merchant na configuração",
            forbidden:
              "a credencial não tem acesso ao módulo Merchant (401/403 do iFood)",
            unsupported: "esta conexão não expõe o cadastro da loja",
          },
        },
        state: {
          ok: "Aberta",
          warning: "Atenção",
          closed: "Fechada",
          error: "Erro",
          unavailable: "Indisponível",
        },
        // `available` do GET /merchants/{id}/status (checklist Merchant,
        // 29/08/2026): loja ABERTA responde OK/WARNING com available:true;
        // FECHADA responde CLOSED com available:false. O `state` diz a
        // situação; este campo diz se dá para pedir AGORA. Ausente não é
        // "não": tem frase própria, senão a tela fecharia loja aberta.
        available: {
          yes: "Aceitando pedidos agora",
          no: "Não está aceitando pedidos agora",
          unknown: "O iFood não informou se está aceitando pedidos",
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
        storeAuthorization: {
          title: "Autorizar a loja na 99Food",
          appShopId:
            "Código desta loja no MaWall (AppShopID): {{id}}. Se o link não ligar a loja, vincule pelo portal da 99Food com este código.",
          hint: "Para a 99Food mandar os pedidos de uma loja real para cá, o administrador da loja na 99Food precisa autorizar o MaWall. Gere o link, abra com o login de administrador da loja e escolha a loja certa (escolher a errada liga os pedidos da loja errada).",
          generate: "Gerar link de autorização",
          generating: "Gerando…",
          open: "Abrir o link",
          copy: "Copiar link",
          copied: "Link copiado.",
        },
        menuUpload: {
          title: "Cardápio na 99Food",
          hint: "Envia o cardápio inteiro desta filial. Cada item vai com o código do produto daqui, e os pedidos passam a casar sozinhos com os produtos. Foto não vai (a 99Food só aceita imagem enviada por ela).",
          preview: "{{items}} itens em {{categories}} categorias vão subir.",
          skipped: "{{count}} produtos ficam de fora:",
          send: "Enviar cardápio para a 99Food",
          sending: "Enviando…",
          sent: "Cardápio enviado. A 99Food está processando.",
          status0: "Na fila da 99Food…",
          status1: "Cardápio publicado na 99Food.",
          status2: "A 99Food recusou o cardápio: {{message}}",
          status3: "A 99Food vai tentar de novo…",
          status4: "A 99Food está processando…",
        },
        customerRequests: {
          title: "Pedidos do cliente pelo app",
          hint: "Desligado (padrão da 99Food), o atendimento dela decide sozinho. Ligado, os pedidos de cancelamento e de reembolso do cliente chegam em Pedidos para a loja aceitar ou negar. Sem resposta, o cancelamento é negado em 5 minutos e o reembolso é aceito.",
          cancel: "Receber pedidos de cancelamento",
          refund: "Receber pedidos de reembolso",
          save: "Salvar na 99Food",
          saving: "Salvando…",
          saved: "Preferência salva na 99Food.",
        },
        pause: {
          untilReopened:
            "Na 99Food a loja fica fechada até você reabrir aqui (ela não reabre sozinha).",
          notReopenable:
            "Pausa aplicada pelo iFood — só o Portal do Parceiro reabre.",
          activeNow: "Loja pausada agora, até {{end}}.",
          alreadyGone:
            "Essa pausa já não existia no iFood — a loja não estava pausada.",
          // A resposta se perdeu DEPOIS de o comando sair. Repetir aqui manda
          // uma janela deslocada, que o iFood registra como uma SEGUNDA pausa —
          // por isso o texto manda conferir, e nunca "tente de novo".
          unconfirmed:
            "Não deu para confirmar a pausa no iFood. Confira a lista de pausas antes de pausar de novo: repetir agora pode criar uma segunda pausa.",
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
            "Não deu para ler as pausas agora: a loja PODE estar pausada. Tente de novo antes de concluir que está vendendo.",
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
          body: "O iFood cancela sozinho, com penalidade para a loja, o pedido não confirmado em 8 minutos. Com o aceite automático o pedido entra na produção assim que chega: só ligue com cardápio e estoque em dia.",
          on: "Ligado",
          off: "Desligado",
          enabled: "Aceite automático ligado.",
          disabled: "Aceite automático desligado.",
        },
      },
      title: "Sua central de integrações",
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
        title: "Cada integração tem seu escopo de operação",
        decision:
          "O checklist separa o ensaio de homologação, a revisão do aplicativo, o acesso à loja e a ativação no MaWall.",
        notHomologated:
          "Uma aprovação de Order/Events vale para esse escopo; os demais módulos precisam de suas próprias permissões e provas.",
        noCredential:
          "A credencial precisa corresponder ao aplicativo e à loja autorizada. Uma conexão marcada como ativa não confirma essas etapas sozinha.",
        cost: "Consultar a prontidão não ativa a integração. As operações continuam sujeitas às permissões e às regras de cada ambiente.",
        docLink:
          "As evidências documentadas mostram a data e o aplicativo a que pertencem.",
      },
      refresh: "Atualizar",
      newConnection: "Nova conexão",
      backgroundRefresh:
        "Atualizando em segundo plano; a última leitura permanece visível.",
      requiresPermission:
        "Peça a quem administra a loja a permissão para gerenciar integrações.",
      loading: "Carregando suas conexões…",
      loadError: "Não foi possível carregar as suas conexões.",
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
        mappingSavedWithoutReconciliation:
          "Mapeamento salvo. Os pedidos que esperavam este vínculo entram sozinhos na próxima leitura: não os lance à mão. A reconciliação geral não roda porque este parceiro não oferece base completa.",
      },
      errors: {
        operationFailed: "A operação não pôde ser concluída.",
      },
      empty: {
        title: "Nenhuma conexão configurada",
        body: "Comece pela fixture para validar o fluxo sem atribuir capacidade produtiva.",
        cta: "Configurar primeira conexão",
        ninetyNineFoodBody:
          "Conecte a 99Food em um clique. Depois, gere na aba Loja o link para o administrador da loja autorizar.",
        ninetyNineFoodCta: "Conectar 99Food",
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
        body: "Estimativa usada no relatório de canais; o iFood não informa a comissão real pela API. Vale para os próximos pedidos: os já registrados mantêm a comissão da época.",
        label: "Comissão — entrega própria (%)",
        unset:
          "Sem comissão configurada: os pedidos do iFood entram sem estimativa de taxa e o relatório de canais avisa.",
        saving: "Salvando…",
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
          "Os presets são os planos oficiais publicados; as taxas variam por contrato, região e categoria. Vale o valor do seu contrato no Portal do Parceiro.",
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
        ninetyNineFood: {
          managed:
            "O aplicativo da 99Food já está no MaWall: não precisa digitar nada. Depois de conectar, gere na aba Loja o link para o administrador da loja autorizar.",
          store:
            "Loja que será conectada: {{name}}. Cada marca tem a sua loja na 99Food — para outra marca, troque a marca no topo antes de conectar.",
          appShopId: "AppShopID",
          appShopIdHint: "O ID da loja que você cadastrou no portal da 99Food.",
          appId: "APP ID",
          appSecret: "Secret do aplicativo",
        },
        sandboxSecret: "Credencial do sandbox",
        secretHint:
          "A credencial é protegida no servidor e não será exibida novamente.",
        clientId: "Client ID do sandbox",
        documentIds: "IDs da NFC-e opcionais",
        documentIdsPlaceholder: "Um ID gerado pela Nuvem Fiscal por linha",
        brand: "De qual marca é esta loja",
        brandNone: "Loja principal",
        ifoodMerchantId: "ID da loja no iFood",
        ifoodMerchantIdHint:
          "Informe o identificador da loja que autorizou este aplicativo no iFood.",
        ifoodClientId: "Client ID do aplicativo",
        ifoodSecret: "Client Secret do aplicativo",
        ifoodCommission: "Comissão do canal (%)",
        ifoodCommissionHint:
          "Estimativa usada nos relatórios (0 a 50%, aceita vírgula). O iFood não informa a comissão real pela API. Opcional: dá para configurar depois, na conexão.",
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
            "Confira a loja e o aplicativo antes de salvar. Pode haver uma confirmação de segurança para proteger as credenciais.",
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
            "Use as credenciais do aplicativo autorizado nesta loja. O cadastro prepara o vínculo; a operação depende da liberação indicada no diagnóstico.",
        },
        ninetyNineFood: {
          title: "99Food",
          badge: "Pedidos",
          description:
            "Pedidos da 99Food no MaWall: aceitar, despachar, cancelar e fechar a loja pelo painel.",
          readiness:
            "Usa o aplicativo do MaWall. Depois de conectar, o administrador da loja autoriza pelo link da aba Loja.",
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
      misuse: {
        title: "Uso da API do iFood",
        subtitle: "Últimas 24 h · política de uso indevido do parceiro",
        loading: "Lendo o uso da API…",
        error: "Não foi possível ler o uso da API.",
        unsupported: "Este provedor não tem política de uso medida.",
        noSample:
          "Nenhuma chamada ao iFood registrada nas últimas 24 h. Se o polling está ativo, o processo que o executa ainda não espelhou as amostras.",
        mirrorProcesses_one: "{{count}} processo",
        mirrorProcesses_other: "{{count}} processos",
        mirrorUnconfigured: "só este processo (sem Redis)",
        mirrorError: "espelho indisponível: {{code}}",
        observedAt: "lido às {{time}}",
        stats: {
          requests: "chamadas",
          errors: "erros (4xx/5xx)",
          transportFailures: "sem resposta",
          ackRatio: "ACK de eventos",
          ackDetail: "{{acknowledged}} de {{received}} confirmados",
          redelivered: "reentregues (strike)",
          pollingMinInterval: "menor intervalo do polling",
          pollingRequests: "pollings",
          orderReads: "leituras de pedido",
          orderReadsDetail:
            "{{reads}} leituras em {{orders}} pedidos · máx. {{max}}",
          overRead: "pedidos lidos > {{limit}}x",
          notMeasured: "—",
          seconds: "{{value}} s",
          pollingStreak: "falhas seguidas no polling",
          tokenFailures: "falhas de token",
        },
        families: {
          heading: "Por endpoint",
          endpoint: "Endpoint",
          requests: "Chamadas",
          status400: "400",
          status403: "403",
          errors4xx: "4xx",
          errors5xx: "5xx",
          rate: "Taxa de erro",
          threshold: "Aviso / limite",
          limits: "{{warn}}% / {{threshold}}%",
          noThreshold: "sem limite",
          empty: "Nenhuma chamada nas últimas 24 h.",
          names: {
            polling: "Polling de eventos",
            ack: "Confirmação de eventos (ack)",
            "order-detail": "Detalhe do pedido",
            confirm: "Aceite (confirm)",
            startPreparation: "Início do preparo",
            readyToPickup: "Pronto para retirada",
            dispatch: "Despacho",
            requestCancellation: "Pedido de cancelamento",
            merchants: "Loja (merchants)",
            "merchant-status": "Status da loja",
            interruptions: "Pausas (interruptions)",
            "opening-hours": "Horários de funcionamento",
            catalog: "Catálogo",
            financial: "Financeiro",
            token: "Token (autenticação)",
            other: "Outros",
          },
        },
        violations: {
          heading: "Violações agora",
          none: "Nenhuma violação da política nas últimas 24 h.",
          ERROR_RATE_ENDPOINT:
            "Taxa de erro de {{rate}}% em {{family}} (limite {{threshold}}%: {{errors}} de {{requests}} chamadas).",
          ACK_RATIO_LOW:
            "Só {{ratio}}% dos eventos foram confirmados (mínimo {{threshold}}%: {{acknowledged}} de {{received}}). 100 strikes bloqueiam a integração por 5 min.",
          ORDER_DETAIL_OVERREAD:
            "{{orders}} pedido(s) lido(s) mais de {{limit}} vezes (máximo {{max}}).",
          POLLING_TOO_FAST:
            "Polling abaixo de {{limit}} s em {{count}} intervalo(s); o menor foi {{min}} s.",
          INACTIVITY:
            "Integração sem uso há mais de {{days}} dias; o parceiro desativa o aplicativo.",
          unknown: "Violação desconhecida.",
        },
        /**
         * A FAIXA DE AVISO. O texto precisa dizer, em toda linha, que ainda
         * está DENTRO da política — senão vira mais uma violação na lista e o
         * operador aprende a ignorar as duas.
         */
        warnings: {
          heading: "Avisos (ainda dentro da política)",
          ERROR_RATE_NEAR_LIMIT:
            "Taxa de erro de {{rate}}% em {{family}}: passou dos {{warn}}% de aviso e o limite do iFood é {{threshold}}% ({{errors}} de {{requests}} chamadas).",
          ACK_RATIO_NEAR_LIMIT:
            "{{ratio}}% dos eventos confirmados: abaixo dos {{warn}}% de aviso, com mínimo de {{threshold}}% ({{acknowledged}} de {{received}}).",
          INACTIVITY_NEAR:
            "Integração sem uso há mais de {{days}} dias; aos {{limit}} o iFood desativa o aplicativo.",
          POLLING_FAILURE_STREAK:
            "{{count}} falhas seguidas no polling (limite {{limit}}). Enquanto durar, pedidos novos do iFood não chegam.",
          TOKEN_REFRESH_FAILING:
            "Token não renovou {{count}} vezes seguidas em {{requests}} tentativas. Sem token, nenhuma chamada ao iFood funciona.",
          unknown: "Aviso desconhecido.",
        },
        /**
         * O TOTAL DO APLICATIVO. O iFood mede por Client ID: cada loja pode
         * aparecer dentro do limite enquanto a soma que o parceiro vê está
         * fora — e o bloqueio de nível III derruba todas de uma vez.
         */
        application: {
          heading: "Total do aplicativo (Client ID)",
          shared_one: "{{count}} conexão com este Client ID",
          shared_other: "{{count}} conexões com este Client ID",
          requests: "{{requests}} chamadas somadas",
          ref: "impressão digital {{ref}}",
          none: "Nenhuma violação no total do aplicativo.",
          note: "O iFood soma por Client ID: o bloqueio atinge todas as lojas deste aplicativo, não só esta.",
        },
        topOrders: "Pedidos mais lidos",
        topOrderReads_one: "{{count}} leitura",
        topOrderReads_other: "{{count}} leituras",
        thresholdsNote:
          "Limites do iFood: erro >2% em pedido/aceite/cancelamento/loja/pausas e >1% em polling/status; ACK <95%; mesmo pedido >10 leituras; polling <30 s; 90 dias sem uso. O aviso sai a 70% do limite (ACK a 97%, inatividade aos 60 dias).",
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
        /** A palavra `CRITICAL` crua aparecia na tela até 29/08/2026. */
        severity: {
          CRITICAL: "Crítico",
          WARNING: "Aviso",
        },
        /** Pedido do canal cuja comanda não saiu na estação do cadastro. */
        station: {
          title: {
            CHANNEL_ORDER_STATION_DIVERTED:
              "Comanda desviada para a estação padrão",
            CHANNEL_ORDER_WITHOUT_STATION: "Pedido em filial sem estação ativa",
          },
          detail: {
            CHANNEL_ORDER_STATION_DIVERTED:
              "{{products}}: a estação está inativa, a comanda saiu em {{to}}.",
            CHANNEL_ORDER_WITHOUT_STATION:
              "{{products}}: confira com a cozinha. Ative uma estação.",
          },
        },
        /**
         * Conferência de cardápio. Os quatro tipos já chegavam nesta lista —
         * o que faltava era nome, severidade legível e ação. `priceFromHouse`
         * é a linha que muda o LUGAR do conserto e por isso tem destaque.
         */
        catalog: {
          type: {
            CATALOG_PRICE_DRIFT: "Preço diferente no parceiro",
            CATALOG_NAME_DRIFT: "Nome diferente no parceiro",
            CATALOG_AVAILABILITY_DRIFT: "Disponibilidade fora de sincronia",
            CATALOG_PARTNER_ONLY_ITEM: "Item só existe no parceiro",
          },
          priceEvidence: "Aqui {{expected}} · lá {{actual}}",
          priceFromHouse:
            "Esse valor é o preço do salão: ninguém decidiu preço para este canal. Ajuste em Cardápio > Preço neste canal, não no parceiro.",
          nameEvidence: "Aqui “{{expected}}” · lá “{{actual}}”",
          availabilityPartnerSells:
            "O parceiro está vendendo o que a casa não produz: o pedido entra e não sai.",
          availabilityPartnerPaused:
            "Pausado no parceiro e disponível aqui: venda perdida.",
          partnerOnlyEvidence:
            "Está no parceiro por {{price}} e não tem produto aqui. Aponte o produto local.",
        },
        productEvidence: "{{quantity}}x · pedido {{order}}",
        noReferenceWarning:
          "O parceiro nao enviou codigo para este item: o vinculo vale so para este nome.",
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
        mappingProgress: "Salvando mapeamento…",
        confirmMapping: "Confirmar mapeamento",
      },
      /**
       * Preço por canal. A frase de `rule` é a mais importante do bloco: é a
       * única coisa na tela que explica por que existem dois botões, e sem ela
       * o operador usaria "gravar zero" para limpar — o que publicaria brinde.
       */
      channelPrice: {
        title: "Preço neste canal",
        subtitle:
          "O que o cliente do {{channel}} paga. Sem decisão aqui, o canal publica o preço do salão, com a comissão por dentro.",
        rule: "Apagar não é gravar zero: apagar devolve o produto ao preço da casa; zero é um preço decidido (brinde).",
        noPermission:
          "Você pode ver os preços deste canal, mas alterá-los exige permissão de cardápio.",
        disconnected:
          "Conexão desconectada: ela não aceita preço novo. Apagar continua liberado.",
        loading: "Carregando o cardápio deste canal…",
        reload: "Recarregar",
        empty: "Nenhum produto com esse filtro.",
        caption:
          "Preço da casa, preço publicado no canal e a decisão que vale para este canal.",
        searchLabel: "Buscar",
        searchPlaceholder: "Produto ou categoria",
        filterAria: "Filtrar por origem do preço",
        filters: {
          all: "Todos",
          house: "Usando o preço da casa",
          channel: "Com preço próprio",
        },
        summary: {
          products: "{{count}} produto(s)",
          usingHouse: "{{count}} publicando o preço da casa",
        },
        col: {
          product: "Produto",
          house: "Preço da casa",
          published: "Publicado no canal",
          decision: "Preço deste canal",
          actions: "Ações",
        },
        source: {
          CHANNEL_PRICE: "decidido para este canal",
          HOUSE_PRICE: "preço da casa",
        },
        noCategory: "Sem categoria",
        notSellable: "Fora de venda aqui",
        inputAria: "Preço de {{product}} neste canal",
        inputPlaceholder: "Preço da casa",
        decidedAt: "Decidido em {{date}}",
        save: "Gravar",
        clear: "Apagar",
        clearHint: "Volta ao preço da casa. Não é o mesmo que gravar zero.",
        feedback: {
          saved: "Preço deste canal atualizado.",
          cleared: "Decisão apagada: o canal volta a publicar o preço da casa.",
        },
        errors: {
          CHANNEL_PRICE_NOT_SET:
            "Este produto já não tinha preço próprio neste canal — a lista foi recarregada.",
          CHANNEL_PRICE_ALREADY_CLEARED:
            "Outra pessoa apagou este preço enquanto você olhava. A lista foi recarregada.",
          INTEGRATION_CONNECTION_TERMINAL:
            "Conexão desconectada não aceita preço novo. Apagar continua liberado.",
          unknown: "Não foi possível salvar o preço deste canal.",
        },
      },
      import: {
        confirmSourceLabel: "ID desta conexão (copie daqui):",
        confirmCopy: "Copiar",
        confirmCopied: "Copiado",
        confirmMismatch:
          "O valor digitado não confere com o ID acima — use o botão Copiar em vez de digitar.",
        confirmPublicId: "Confirme o ID da conexão de onde o cardápio vem",
        title: "Trazer o cardápio do parceiro",
        subtitle:
          "Espelha para cá o que já está publicado lá — categorias, itens, complementos e preços",
        brandLabel: "iFood",
        intro:
          "Para quem já tinha cardápio no parceiro antes de ter cardápio aqui. Nada é criado antes de você conferir o plano item por item; ler o catálogo é uma chamada ao vivo e só acontece quando você pede.",
        lockedTitle: "Importação indisponível nesta conexão",
        lockedBody:
          "Conexão pausada ou desconectada não lê o catálogo. Retome a conexão antes de importar.",
        review: "Conferir o cardápio do parceiro",
        reviewAgain: "Ler o catálogo de novo",
        reviewing: "Lendo o catálogo do parceiro…",
        reloadPlan: "Tentar ler de novo",
        planError: "Não foi possível ler o catálogo do parceiro.",
        emptyPlan:
          "O catálogo do parceiro está vazio. Cadastre os itens no portal dele ou publique o seu cardápio daqui.",
        readAt: "Plano lido às {{time}}",
        skippedSharedOption_one: "{{group}}: {{options}} não entra aqui.",
        skippedSharedOption_other: "{{group}}: {{options}} não entram aqui.",
        skippedSharedWhy_one:
          "Esse grupo também é usado por outra loja. Pedido do iFood não é afetado.",
        skippedSharedWhy_other:
          "Esses grupos também são usados por outra loja. Pedido do iFood não é afetado.",
        expiredTitle: "Este plano venceu",
        expiredBody:
          "A leitura tem mais de {{minutes}} minutos e o catálogo do parceiro pode ter mudado. Leia de novo antes de importar: os preços da tela deixam de valer.",
        staleTitle: "Algo mudou durante a revisão",
        staleBody:
          "O catálogo do parceiro ou o seu cardápio mudou depois da leitura: o plano confirmado não descreve mais os dois lados. Leia de novo e revise.",
        nothingTitle: "Seu cardápio já espelha o do parceiro",
        nothingBody_one:
          "{{count}} item do parceiro já corresponde a um produto daqui. Não há nada a trazer.",
        nothingBody_other:
          "{{count}} itens do parceiro já correspondem a produtos daqui. Não há nada a trazer.",
        preview: {
          aria: "Resumo do que seria trazido para o seu cardápio",
          itemsToCreate_one: "produto novo",
          itemsToCreate_other: "produtos novos",
          itemsToComplete_one: "produto a completar",
          itemsToComplete_other: "produtos a completar",
          itemsToLink_one: "produto a vincular",
          itemsToLink_other: "produtos a vincular",
          itemsUnchanged: "já iguais",
          categoriesToCreate_one: "seção nova",
          categoriesToCreate_other: "seções novas",
          groupsToCreate_one: "grupo de complemento",
          groupsToCreate_other: "grupos de complemento",
          optionsToCreate_one: "opção nova",
          optionsToCreate_other: "opções novas",
          localOnly_one: "só no seu cardápio",
          localOnly_other: "só no seu cardápio",
        },
        blockers: {
          title_one: "{{count}} item do parceiro será pulado",
          title_other: "{{count}} itens do parceiro serão pulados",
          body: "Estes itens não podem virar produto daqui. O resto da importação segue normalmente; corrija-os no portal do parceiro para trazê-los depois.",
          withoutName: "Item sem nome no parceiro não pode virar produto.",
          invalidPrice: "Preço inválido no parceiro: {{name}}.",
          duplicateName:
            "Outro item do parceiro já usa este nome: {{name}}. Dois produtos com o mesmo nome não convivem no cardápio.",
        },
        housePrice: {
          title_one:
            "{{count}} produto vai nascer com o preço do parceiro como preço da casa",
          title_other:
            "{{count}} produtos vão nascer com o preço do parceiro como preço da casa",
          body: "Não existe outra fonte de preço para um produto que ainda não existe aqui. O preço de marketplace costuma embutir a comissão: se o produto também vende no salão, revise o preço da casa depois de importar. O preço do parceiro fica gravado como preço de canal e não muda quando você ajustar o do salão.",
          fixInMenu: "Abrir o cardápio",
          acknowledge:
            "Entendi que o preço da casa vai nascer igual ao do parceiro e que preciso revisá-lo.",
        },
        nameMatch: {
          title_one:
            "{{count}} item será casado com um produto seu por semelhança de nome",
          title_other:
            "{{count}} itens serão casados com produtos seus por semelhança de nome",
          body: "Nome parecido não é prova. Confira na tabela abaixo se cada casamento é mesmo o produto certo: um casamento errado grava preço de canal e vínculo no produto errado, e desfazer exige mexer na reconciliação.",
          acknowledge: "Conferi os casamentos por nome na tabela.",
        },
        stockless: {
          title_one: "{{count}} produto vai vender sem baixar estoque",
          title_other: "{{count}} produtos vão vender sem baixar estoque",
          body: "Estes produtos não têm ficha técnica: a venda no iFood sai sem descontar insumo nenhum, e a diferença só aparece no inventário do fim do mês. O iFood não conhece os seus ingredientes; a ficha só pode ser cadastrada aqui. Dá para importar agora e cadastrar depois, mas quanto antes, menos estoque errado.",
          fixInStock: "Cadastrar fichas técnicas",
        },
        divergence: {
          title_one:
            "{{count}} produto tem preço de canal diferente do parceiro",
          title_other:
            "{{count}} produtos têm preço de canal diferente do parceiro",
          body: "Alguém já decidiu um preço de canal para estes produtos, e ele não bate com o publicado no parceiro. A importação não sobrescreve essa decisão. Publique para levar o seu preço, ou ajuste-o no cardápio.",
        },
        paused: {
          title_one: "{{count}} item chega indisponível",
          title_other: "{{count}} itens chegam indisponíveis",
          body: "Estão pausados no parceiro, então entram aqui como indisponíveis. Ative-os no cardápio quando voltarem a vender.",
        },
        overCap: {
          title_one: "{{count}} item ficará de fora desta importação",
          title_other: "{{count}} itens ficarão de fora desta importação",
          body: "A importação tem teto por rodada: só os primeiros {{limit}} entram agora. Importe, leia o plano de novo e traga o que sobrou.",
        },
        items: {
          title: "Item por item",
          aria: "O que cada item do parceiro faz no seu cardápio",
          colProduct: "Item no parceiro",
          colAction: "O que acontece",
          colPartnerPrice: "Preço no parceiro",
          colHousePrice: "Preço da casa",
          colStatus: "Disponibilidade",
          noCategory: "Sem seção no parceiro",
          houseKept: "Fica como está",
          channelKept: "Preço de canal daqui mantido: {{amount}}",
          statusAvailable: "Disponível",
          statusPaused: "Indisponível",
          hideUnchanged_one: "Ocultar {{count}} já igual",
          hideUnchanged_other: "Ocultar {{count}} já iguais",
          showUnchanged_one: "Ver {{count}} já igual",
          showUnchanged_other: "Ver {{count}} já iguais",
          groupsBadge_one: "{{count}} grupo",
          groupsBadge_other: "{{count}} grupos",
          optionsBadge_one: "{{count}} opção",
          optionsBadge_other: "{{count}} opções",
          action: {
            create: "Criar produto",
            complete: "Completar",
            link: "Vincular",
            unchanged: "Nada a fazer",
          },
          match: {
            externalCode: "publicado por você",
            mapping: "já vinculado",
            name: "casado por nome",
          },
          fill: {
            category: "preenche seção",
            description: "preenche descrição",
            image: "preenche foto",
            channelPrice: "grava preço de canal",
          },
        },
        localOnly: {
          title: "Existem só no seu cardápio",
          body_one: "{{count}} produto seu não tem correspondente no parceiro.",
          body_other:
            "{{count}} produtos seus não têm correspondente no parceiro.",
          keepNotice:
            "Nada será apagado nem enviado: importar traz de lá para cá. Para levá-los ao parceiro, use Publicar cardápio.",
        },
        station: {
          label: "Praça de produção dos produtos novos",
          placeholder: "Escolha a praça…",
          help: "Produto sem praça cai na praça padrão da filial. Escolha uma para todos os produtos novos agora; dá para trocar depois, produto a produto, no cardápio.",
          noneTitle: "Esta filial não tem praça de produção cadastrada",
          noneBody:
            "Os produtos vão nascer sem praça, e o pedido do iFood não vai aparecer na cozinha. Cadastre as praças em Cardápio › Produção.",
          openProduction: "Abrir Cardápio › Produção",
        },
        permissionTitle: "Você não tem permissão para alterar o cardápio",
        permissionBody:
          "Importar cria produto, seção e complemento no cardápio da casa. Peça a permissão de gestão de cardápio a quem administra o sistema.",
        import: "Trazer para o meu cardápio",
        importing: "Trazendo…",
        importError: "Não foi possível concluir a importação.",
        result: {
          title: "Importação concluída",
          created_one: "{{count}} produto criado",
          created_other: "{{count}} produtos criados",
          completed_one: "{{count}} completado",
          completed_other: "{{count}} completados",
          linked_one: "{{count}} vinculado",
          linked_other: "{{count}} vinculados",
          summary_one:
            "{{count}} item entrou no cardápio, com {{categories}} seção e {{groups}} grupo de complemento criados.",
          summary_other:
            "{{count}} itens entraram no cardápio, com {{categories}} seções e {{groups}} grupos de complemento criados.",
          skipped_one:
            "{{count}} item ficou para a próxima rodada por causa do teto. Leia o plano de novo para trazê-lo.",
          skipped_other:
            "{{count}} itens ficaram para a próxima rodada por causa do teto. Leia o plano de novo para trazê-los.",
          claim: {
            title_one: "Falta 1 passo: publique para fechar o vínculo",
            title_other:
              "Faltam {{count}} itens para fechar: publique o cardápio",
            body: "Os itens estão vinculados aqui, mas o parceiro ainda não carrega o código deste sistema. Publique o cardápio para carimbá-lo nos itens que já existem lá, sem criar cópias. Até lá, o vínculo depende desta conexão e se perde se ela for reiniciada.",
          },
          outcome: {
            created: "Produto criado",
            completed: "Completado",
            linked: "Vinculado",
            unchanged: "Já estava igual",
            skipped: "Ficou para a próxima",
          },
        },
        notices: {
          imported_one:
            "Importação concluída: {{count}} item no cardápio, {{pending}} aguardando publicação.",
          imported_other:
            "Importação concluída: {{count}} itens no cardápio, {{pending}} aguardando publicação.",
        },
      },
      publication: {
        confirmSourceLabel: "ID desta conexão (copie daqui):",
        confirmCopy: "Copiar",
        confirmCopied: "Copiado",
        confirmMismatch:
          "O valor digitado não confere com o ID acima — use o botão Copiar em vez de digitar.",
        title: "Publicar cardápio no parceiro",
        subtitle:
          "Confira cada alteração antes de enviar para a loja do parceiro",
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
        preservedPauses:
          "As pausas de grupos e complementos existentes serão mantidas.",
        expiredTitle: "Este plano venceu",
        expiredBody:
          "A leitura tem mais de {{minutes}} minutos e o catálogo do parceiro pode ter mudado. Leia de novo antes de publicar: os números da tela deixam de valer.",
        staleTitle: "O catálogo mudou durante a revisão",
        staleBody:
          "O catálogo do parceiro mudou depois da leitura: o plano confirmado não descreve mais a loja. Leia de novo e revise os números.",
        uncertainTitle: "Uma alteração anterior ainda está sem confirmação",
        uncertainBody:
          "O parceiro pode ainda estar processando uma alteração deste catálogo. Confira a pendência em “{{panel}}” e obtenha a conclusão da mesma operação antes de publicar de novo. O preço atual, sozinho, não comprova que ela terminou. Depois da resolução, leia o plano novamente.",
        nothingTitle: "Nenhuma alteração pendente neste plano",
        nothingBody_one:
          "{{count}} item sem mudanças de publicação. As pausas de grupos e complementos existentes continuam como estão.",
        nothingBody_other:
          "{{count}} itens sem mudanças de publicação. As pausas de grupos e complementos existentes continuam como estão.",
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
          zeroPrice:
            "{{name}} está com preço zero. O iFood não aceita item sem preço: defina um preço de canal maior que zero (brinde se monta como promoção no portal do parceiro).",
          nameTooLong:
            "{{name}}: o nome tem {{length}} caracteres e o iFood aceita até {{limit}}. Encurte o nome no cardápio e leia o plano de novo.",
          descriptionTooLong:
            "{{name}}: a descrição tem {{length}} caracteres e o iFood aceita até {{limit}}. Encurte a descrição no cardápio e leia o plano de novo.",
          missingCategory:
            "Produto sem categoria não pode ser publicado: {{name}}.",
          requiredGroupEmpty:
            "{{name}}: o grupo obrigatório “{{groupName}}” está sem nenhuma opção ativa — o cliente não conseguiria completar o pedido no parceiro. Reative uma opção do grupo no cardápio (ou torne o grupo opcional) e leia o plano de novo.",
        },
        housePrice: {
          title_one: "{{count}} item sem preço de canal",
          title_other: "{{count}} itens sem preço de canal",
          body: "Eles subiriam com o preço do salão. O marketplace retém comissão sobre cada venda: o preço do balcão vende lá com a margem reduzida pela taxa.",
          acknowledge:
            "Entendi que vou publicar preço de salão num canal que cobra comissão.",
          fixInMenu: "Definir preço de canal no cardápio",
        },
        priceRisk: {
          title: "Maior variação de preço: {{amount}}",
          body: "Preço que cai é perda que não volta: a loja vende mais barato até alguém perceber. Confira a coluna de variação antes de confirmar.",
          acknowledge: "Conferi as variações de preço da lista.",
        },
        paused: {
          title_one: "{{count}} item subiria pausado",
          title_other: "{{count}} itens subiriam pausados",
          body: "Item indisponível aqui sobe como indisponível lá: fica visível no parceiro sem aceitar pedido, em vez de desaparecer do cardápio.",
        },
        partnerPaused: {
          title_one: "{{count}} seção de destino está pausada no parceiro",
          title_other: "{{count}} seções de destino estão pausadas no parceiro",
          body: "O parceiro esconde os itens de uma seção pausada: eles subiriam invisíveis para o cliente até alguém reativar a seção no portal.",
        },
        overCap: {
          title_one: "{{count}} item ficará de fora desta publicação",
          title_other: "{{count}} itens ficarão de fora desta publicação",
          body: "O envio tem um teto por publicação: só os primeiros {{limit}} itens sobem agora. O restante volta como “Não enviado”: publique, leia o plano de novo e publique o que faltou.",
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
          body_one:
            "{{count}} item está publicado lá e não está no seu cardápio.",
          body_other:
            "{{count}} itens estão publicados lá e não estão no seu cardápio.",
          keepNotice:
            "Nada será apagado. Publicar não remove item nenhum da loja: se algum destes não deve mais vender, pause pelo portal do parceiro.",
        },
        confirmPublicId: "Confirme o ID público desta conexão",
        connectionBlockedTitle: "Esta conexão não pode publicar agora",
        permissionTitle: "Publicar exige autoridade de cardápio",
        permissionBody:
          "Rever o plano é permitido, mas publicar muda preço e disponibilidade na loja. Peça a um administrador a permissão de gerenciar cardápio.",
        publish: "Publicar cardápio agora",
        publishing: "Publicando item por item…",
        publishError: "Não foi possível concluir a publicação.",
        result: {
          title: "Resultado da publicação",
          published_one: "{{count}} item publicado",
          published_other: "{{count}} itens publicados",
          failed_one: "{{count}} falha",
          failed_other: "{{count}} falhas",
          unconfirmed_one: "{{count}} item sem confirmação",
          unconfirmed_other: "{{count}} itens sem confirmação",
          queued_one: "{{count}} item aguardando alterações dependentes",
          queued_other: "{{count}} itens aguardando alterações dependentes",
          partial_one: "{{count}} item com publicação incompleta",
          partial_other: "{{count}} itens com publicação incompleta",
          unconfirmedCategories_one: "{{count}} categoria sem confirmação",
          unconfirmedCategories_other: "{{count}} categorias sem confirmação",
          allOk:
            "Os itens do plano foram publicados ou já estavam iguais na loja.",
          hasFailures:
            "Confira o resultado de cada item e corrija o motivo informado. Uma recusa ou um item não enviado não comprova o estado atual da loja.",
          hasUnconfirmed:
            "O parceiro pode ter aplicado parte das alterações ou ainda estar processando. Não repita uma operação sem confirmação: obtenha sua conclusão pelo recibo ou pelo suporte do parceiro. Conferir o preço ou reler o catálogo não encerra essa pendência.",
          hasQueued:
            "Os dados do produto foram confirmados, mas as alterações dependentes de preço ou disponibilidade ainda estão na fila. Os novos valores ainda não estão confirmados no parceiro. Aguarde a conclusão; não publique novamente para tentar acelerar.",
          hasPartial:
            "Parte das alterações foi confirmada, mas há etapas que não foram enviadas e não serão retomadas automaticamente. Confira o detalhe de cada item e leia novamente o catálogo para revisar o que falta.",
          requiresReview:
            "Há resultados que exigem conferência. Aguarde as alterações na fila e resolva as operações sem confirmação; depois, leia um novo plano antes de decidir sobre outro envio.",
          outcome: {
            published: "Publicado",
            unchanged: "Sem mudança",
            queued: "Dados confirmados; alterações dependentes na fila",
            partial: "Publicação incompleta; revisão necessária",
            rejected: "Recusado pelo parceiro",
            retryable: "Falha temporária",
            unknown: "Sem confirmação",
            skipped: "Não enviado",
          },
          noReason: "O parceiro não informou o motivo.",
          rejection: {
            conflict:
              "Conflito no parceiro: já existe um item ou seção com esse nome lá. Ajuste o nome (ou importe o cardápio do iFood) e leia o plano de novo.",
            notFound:
              "O parceiro não encontrou o item ou a seção. Leia o plano de novo para recriar o que falta.",
            validation:
              "O parceiro recusou um campo do item. Veja o detalhe, corrija no cardápio e leia o plano de novo.",
            rejected: "O parceiro recusou o item.",
          },
          imageWarning: "Atenção à foto: {{reason}}",
        },
        notices: {
          published_one:
            "Resultado da publicação: {{count}} item publicado, {{failed}} com pendência.",
          published_other:
            "Resultado da publicação: {{count}} itens publicados, {{failed}} com pendência.",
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
