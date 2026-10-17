export default {
  common: {
    start: "Comece por aqui",
    open: "Abrir",
    loading: "Carregando os controles desta tarefa…",
    topics: "Ajuda com os controles",
    live: {
      loading: "Conferindo a situação…",
      unread: "Situação não confirmada",
      retry: "Consultar novamente",
      products: "Produtos com códigos",
      requirements: "Pendências para revisar",
      environment: {
        HOMOLOGACAO: "Homologação · testes",
        PRODUCAO: "Produção · notas reais",
      },
      fiscal: {
        ENABLED: "Emissão ativada",
        READY_TO_ENABLE: "Pronta para ativar",
        NOT_ENABLED: "Configuração pendente",
      },
      fiscalNext: {
        ENABLED:
          "Abra o painel para acompanhar notas, pendências e arquivos do contador.",
        READY_TO_ENABLE:
          "Confira o ambiente e revise a confirmação antes de ativar.",
        NOT_ENABLED:
          "Abra o assistente e resolva as pendências indicadas para esta filial.",
      },
      account: {
        unavailable: "Conexão indisponível",
        branch: "Selecione uma filial",
        linked: "Conta vinculada",
        pending: "Autorização pendente",
        revoked: "Vínculo revogado",
        suspended: "Vínculo suspenso",
        unlinked: "Conta não vinculada",
      },
      accountEnvironment: {
        production: "Produção",
        sandbox: "Ambiente de testes",
      },
      cardReady: "Integração de cartão disponível na conta.",
      cardPending: "O cartão ainda precisa de configuração.",
    },
  },
  guides: {
    "fiscal-regime": {
      title: "Regime tributário",
      what: "Informa o regime fiscal da empresa emitente, usado para interpretar os códigos e tributos da NFC-e.",
      where: "Cadastro da empresa e tributação das notas",
      how: "Selecione o regime confirmado pelo contador. A opção deve corresponder ao cadastro fiscal da empresa, não ao tipo de restaurante ou ao faturamento estimado na tela.",
      impact:
        "A escolha interfere nos campos tributários exigidos. Alterar o regime sem atualizar os códigos relacionados pode impedir a emissão ou gerar uma classificação inadequada.",
    },
    "auth-recovery": {
      title: "Códigos de recuperação",
      what: "São uma alternativa ao autenticador quando você perde o acesso a ele.",
      where: "Entrada na sua conta pessoal",
      how: "Guarde os códigos entregues após a ativação fora do aparelho do autenticador. Use um código quando precisar recuperar o acesso.",
      impact:
        "Gerar uma nova lista invalida a anterior. Não compartilhe esses códigos com a equipe: eles permitem entrar na sua conta.",
    },
    "fiscal-company": {
      title: "CNPJ e inscrição estadual",
      what: "Identificam a empresa que emite a NFC-e. O CNPJ consultado ajuda a preencher o cadastro; não confirma sozinho a habilitação fiscal.",
      where: "Passo Empresa e identificação das notas",
      how: "Use o CNPJ do restaurante emitente e confira nome, endereço e inscrição estadual com o contador. Confirme também o credenciamento de NFC-e na SEFAZ do estado.",
      impact:
        "A nota pertence à empresa cadastrada. Um certificado de outra empresa ou um cadastro incompleto pode impedir a emissão.",
    },
    "fiscal-certificate": {
      title: "Certificado A1 e senha",
      what: "O arquivo A1 identifica digitalmente a empresa. A senha abre esse arquivo; ela é diferente da senha de acesso ao MaWall.",
      where: "Passo Certificado e CSC",
      how: "Selecione o arquivo .pfx ou .p12 da empresa emitente e informe a senha fornecida na emissão do certificado. Se não a tiver, procure o responsável pelo certificado ou o contador.",
      impact:
        "A integração verifica os dados do certificado antes de usá-lo. Não divulgue o arquivo e a senha no atendimento ou em mensagens de ajuda. Certificado vencido exige renovação.",
    },
    "fiscal-csc": {
      title: "CSC e identificador do CSC",
      what: "O Código de Segurança do Contribuinte e seu identificador são fornecidos pela SEFAZ para a NFC-e. Eles não são o token da Focus nem a senha do certificado.",
      where: "Passo Certificado e CSC, para o ambiente escolhido",
      how: "Obtenha o CSC e o identificador no portal da SEFAZ do estado, após o credenciamento, ou peça ao contador. Em São Paulo, procure Gerenciar Código de Segurança no portal NFC-e.",
      impact:
        "Use o par do ambiente correto. Credenciais de homologação e produção não devem ser trocadas entre si. Um código incorreto pode impedir a autorização da nota.",
    },
    "fiscal-environment": {
      title: "Homologação e produção",
      what: "Homologação permite validar a integração em ambiente de teste. Produção é o ambiente das notas com validade fiscal.",
      where: "Cadastro fiscal e ativação da emissão",
      how: "Conclua os dados de homologação, valide uma emissão autorizada e confira o documento. Depois configure as credenciais correspondentes de produção e siga as verificações para ativar.",
      impact:
        "Escrever ‘teste’ na descrição não transforma uma emissão de produção em teste. A ativação só deve ocorrer no ambiente pretendido e com os dados da empresa emitente.",
    },
    "fiscal-codes": {
      title: "Códigos dos produtos e planilha do contador",
      what: "Os códigos descrevem a classificação e o tratamento tributário dos itens vendidos. As sugestões precisam ser conferidas por quem responde pela contabilidade.",
      where: "Categorias e itens usados na NFC-e",
      how: "Confira NCM, CFOP e os demais campos exibidos com o contador. Para muitas categorias, importe a planilha e revise a prévia antes de confirmar as linhas.",
      impact:
        "Códigos incorretos podem causar rejeição ou uma nota com tributação inadequada. A importação só deve ser confirmada depois da revisão; a sugestão automática não substitui essa conferência.",
    },
    "fiscal-archive": {
      title: "CSV e XML do mês",
      what: "O CSV ajuda na conferência; o pacote XML reúne os documentos disponíveis para a contabilidade, incluindo inutilizações autorizadas no período selecionado.",
      where: "Notas e arquivos do contador",
      how: "Selecione o mês e baixe o arquivo desejado. Confira eventuais avisos de pendência e entregue os XML ao contador pelo canal combinado.",
      impact:
        "Baixar o CSV ou o ZIP não envia nada ao contador e não resolve notas pendentes. O XML é o documento eletrônico; o DANFE é sua representação para consulta e impressão.",
    },
    "fiscal-void": {
      title: "Inutilizar numeração",
      what: "Comunica à SEFAZ que uma faixa de números não utilizada não será usada. É uma operação diferente de cancelar uma nota já autorizada.",
      where: "Numeração da NFC-e desta filial e ambiente",
      how: "Com o contador, confira série, primeiro e último número e justificativa. Revise a confirmação antes de enviar. Se o resultado estiver incerto, use a consulta indicada para reconciliar o pedido.",
      impact:
        "Uma faixa autorizada como inutilizada não pode ser usada para emitir notas. Resultado desconhecido não significa rejeição; não repita o envio por conta própria. O sistema permite nova tentativa apenas nos casos explicitamente indicados.",
    },
    "arrival-mode": {
      title: "Modo solicitado e modo efetivo",
      what: "A escolha da filial é limitada pelo que está liberado na conta e no ambiente. O modo efetivo mostra o que pode funcionar agora.",
      where: "Planejamento da Sinapse nesta filial",
      how: "Leia o modo efetivo e a explicação de eventuais travas antes de escolher outro modo. Informe o motivo solicitado e salve a revisão.",
      impact:
        "Selecionar um modo não remove limites do servidor nem autoriza novas ações da Sinapse. Alterações valem conforme a configuração efetivamente aceita.",
    },
    "arrival-routing": {
      title: "Roteirizador e capacidade dos entregadores",
      what: "Os parâmetros orientam o cálculo das rotas e a carga operacional considerada para cada entregador.",
      where: "Planejamento das entregas e estimativas",
      how: "Confira as políticas, os limites e a situação do provedor mostrados no painel. Registre capacidades reais e revise o motivo antes de salvar.",
      impact:
        "A configuração influencia a qualidade dos próximos planos. Provedor indisponível, limite ou bloqueio deve ser lido no estado mostrado; selecionar uma opção não comprova que o serviço está liberado.",
    },
    "team-users": {
      title: "Cadastro e situação do usuário",
      what: "Cada cadastro identifica uma pessoa que poderá acessar o sistema com os cargos atribuídos.",
      where: "Acesso individual à conta",
      how: "Confira nome, identificação e cargo no formulário. Use o detalhe da pessoa para revisar sua situação e as ações permitidas. Siga a orientação exibida para o primeiro acesso.",
      impact:
        "As credenciais são pessoais. Bloquear alguém afeta seu acesso, enquanto alterar um cargo pode afetar outras pessoas que o utilizam.",
    },
    "team-roles": {
      title: "Cargos e permissões sensíveis",
      what: "O cargo reúne as ações que seus usuários podem realizar. Ver, cadastrar, alterar e administrar são permissões diferentes.",
      where: "Todas as pessoas que usam o cargo",
      how: "Abra a matriz do cargo, leia a descrição de cada permissão e marque apenas o necessário. Confira permissões sensíveis antes de salvar.",
      impact:
        "Uma mudança no cargo pode liberar ou remover ações de vários usuários. A interface e o servidor continuam aplicando as permissões; esconder um botão não altera a autorização.",
    },
    "team-flags": {
      title: "Recursos da conta",
      what: "Controlam funcionalidades disponibilizadas para a conta, separadamente das permissões individuais.",
      where: "Conta inteira, conforme o recurso",
      how: "A área aparece para quem tem autorização de administrar a conta. Leia a descrição e as consequências do recurso antes de alterar.",
      impact:
        "Uma alteração pode afetar várias filiais e usuários. Ativar um recurso não concede automaticamente as permissões necessárias para cada pessoa usá-lo.",
    },
  },
  "personal-security": {
    summary: "Sua conta protegida",
    scope: "Segurança do seu acesso pessoal ao MaWall.",
    lead: "Proteja o acesso antes de precisar recuperar a conta.",
    description:
      "Configure o autenticador e guarde os códigos de recuperação. A situação atual e cada confirmação aparecem dentro do painel.",
    areas: {
      inicio: { label: "Início", question: "Como proteger meu acesso?" },
    },
    panels: {
      authentication: {
        title: "Autenticador e recuperação",
        question: "Como ativar ou revisar a proteção da minha conta?",
        where: "Sua conta, em todos os aparelhos",
        brief:
          "Segundo fator, chave de configuração e códigos para recuperar o acesso.",
        saveHint:
          "Cada ação pede sua própria confirmação. Fechar este painel não ativa nem desativa a proteção.",
        help: {
          what: "O segundo fator pede um código temporário além da senha. Os códigos de recuperação ajudam se você perder o acesso ao autenticador.",
          how: "Confirme sua senha, adicione a chave ou o QR Code ao autenticador e informe o código de seis dígitos. Depois guarde os códigos de recuperação em local seguro.",
          impact:
            "A proteção só é ativada depois da confirmação do código. Gerar novos códigos invalida os anteriores. Desativar reduz a proteção e exige confirmação. Sessões de suporte não alteram a segurança da sua conta.",
        },
      },
    },
  },
  personalization: {
    summary: "A aparência da operação",
    scope:
      "Cor da filial e desempenho deste aparelho, com alcances diferentes.",
    lead: "Uma identidade consistente, em um painel confortável.",
    description:
      "Escolha a cor que representa a filial e ajuste os efeitos para o aparelho que está usando. A prévia da cor permite conferir antes de salvar.",
    areas: {
      inicio: { label: "Início", question: "Como quero usar o painel?" },
    },
    panels: {
      color: {
        title: "Cor do sistema",
        question: "Qual cor representa esta filial?",
        where: "Painel da filial e loja pública",
        brief:
          "Confira a prévia clara e escura antes de aplicar a cor à operação.",
        saveHint:
          "A prévia não é uma gravação. Use o botão de salvar a cor para aplicar à filial.",
        help: {
          what: "A cor de destaque identifica a filial nos botões e elementos do painel e também na loja pública.",
          how: "Escolha uma cor sugerida ou informe um código hexadecimal. Confira a prévia e salve. A restauração permite voltar à cor padrão.",
          impact:
            "A escolha só passa a valer para a filial depois de salva. Ela também muda a aparência vista pelos clientes na loja pública; não altera produtos, preços ou pedidos.",
        },
      },
      performance: {
        title: "Modo leve",
        question: "Como deixar este aparelho mais confortável?",
        where: "Somente este aparelho e navegador",
        brief:
          "Reduza efeitos visuais quando o aparelho precisar de uma interface mais leve.",
        saveHint: "A escolha do modo leve aplica imediatamente neste aparelho.",
        help: {
          what: "O modo leve reduz efeitos visuais. O automático escolhe a apresentação conforme o aparelho; você também pode ligar ou desligar manualmente.",
          how: "Escolha Automático, Ligado ou Desligado e confira a linha que informa qual modo está valendo agora.",
          impact:
            "A preferência é local e não muda os aparelhos da equipe. Os recursos e as permissões continuam os mesmos.",
        },
      },
    },
  },
  "alert-delivery": {
    summary: "Os avisos chegam até você",
    scope: "Notificações deste navegador para a sua conta.",
    lead: "Receba avisos mesmo sem acompanhar a tela.",
    description:
      "Ative as notificações neste aparelho e confira se o navegador permitiu. O painel explica bloqueios e oferece o próximo passo possível.",
    areas: {
      inicio: {
        label: "Início",
        question: "Como receber avisos neste aparelho?",
      },
    },
    panels: {
      notifications: {
        title: "Avisos no aparelho",
        question: "Este navegador pode me avisar?",
        where: "Sua conta neste navegador",
        brief: "Permissão do navegador e ligação dos avisos externos.",
        saveHint:
          "Use o botão de ligar ou desligar os avisos e responda à solicitação do navegador.",
        help: {
          what: "Os avisos externos levam notificações operacionais até este aparelho. Quais alertas você recebe depende das permissões da sua conta.",
          how: "Ligue os avisos e aceite a solicitação do navegador. Se a permissão foi negada, libere as notificações nas configurações do site no navegador e tente novamente.",
          impact:
            "A escolha vale para este navegador. Desligar aqui não resolve nem apaga os alertas da operação; eles continuam na central conforme suas permissões.",
        },
      },
    },
  },
  "payment-account": {
    summary: "Receber e conferir",
    scope: "Conta, maquininha e conciliação da filial atual.",
    lead: "Primeiro a conta. Depois a maquininha e a conferência.",
    description:
      "Vincule a conta que recebe, escolha o aparelho usado no salão e compare as liberações do provedor com os registros da filial.",
    areas: {
      inicio: { label: "Início", question: "Como esta filial recebe?" },
    },
    panels: {
      account: {
        title: "Conta que recebe",
        question: "Em qual conta entram os recebimentos?",
        where: "Recebimentos desta filial",
        brief:
          "Vínculo e situação da conta Mercado Pago, confirmados pelo servidor.",
        saveHint:
          "Vincular, trocar ou desvincular têm confirmações próprias. O retorno do provedor é conferido novamente.",
        help: {
          what: "O vínculo identifica a conta do provedor usada pela filial. O painel informa o estado real do vínculo e o ambiente escolhido.",
          how: "Confira a conta e o ambiente antes de vincular. A autorização abre no provedor e retorna ao MaWall. Para ações protegidas, configure primeiro o segundo fator em Minha segurança.",
          impact:
            "Trocar a conta muda o destino dos novos recebimentos e pede confirmação. Desvincular interrompe o uso desse vínculo; não transfere valores já recebidos.",
        },
      },
      terminal: {
        title: "Maquininha do salão",
        question: "Qual aparelho recebe os pagamentos da operação?",
        where: "Pagamentos com maquininha nesta filial",
        brief:
          "Procure os aparelhos, identifique o correto e escolha qual fica ativo.",
        saveHint:
          "Buscar aparelhos apenas consulta. Parear, ativar e remover usam os próprios botões e confirmações.",
        help: {
          what: "O pareamento associa uma maquininha compatível à filial. O aparelho ativo é usado nas cobranças integradas que solicitam terminal.",
          how: "Vincule a conta primeiro. Depois procure os aparelhos disponíveis, confira a identificação física e escolha o que deve atender a filial.",
          impact:
            "Ativar outro aparelho muda onde as próximas cobranças integradas serão apresentadas. A associação não comprova uma transação física: confira uma operação real autorizada antes de usar no atendimento.",
        },
      },
      reconciliation: {
        title: "Conferência dos repasses",
        question: "O que o provedor liberou confere com a filial?",
        where: "Relatórios de recebimento desta filial",
        brief:
          "Importe o relatório de liberações e acompanhe as diferenças por dia.",
        saveHint:
          "Confira o arquivo e use a ação de importar. A tabela mostra o resultado da conferência.",
        help: {
          what: "A conciliação compara as liberações informadas pelo provedor com os lançamentos registrados na filial.",
          how: "Exporte o relatório compatível no provedor, selecione o arquivo no painel e revise o período antes da importação. Use as diferenças para investigar os lançamentos.",
          impact:
            "Importar registra evidência para conferência. Uma diferença não é corrigida automaticamente e a comparação não movimenta dinheiro.",
        },
      },
    },
  },
  fiscal: {
    summary: "Nota fiscal do restaurante",
    scope: "NFC-e e dados fiscais da filial atual.",
    lead: "Da configuração à nota, com cada etapa explicada.",
    description:
      "Cadastre a empresa, conecte certificado e CSC, confira as pendências e valide a emissão em homologação. As notas e os arquivos do contador ficam no mesmo painel.",
    areas: {
      inicio: {
        label: "Início",
        question: "Como preparar e acompanhar as NFC-e?",
      },
    },
    panels: {
      invoices: {
        title: "Configuração e notas",
        question: "O que falta para emitir e como acompanhar as notas?",
        where: "NFC-e desta filial",
        brief:
          "Assistente de três etapas, notas emitidas, arquivos do contador e numeração.",
        saveHint:
          "Cada etapa tem sua ação de salvar. Ativação e operações fiscais exigem as confirmações indicadas no painel.",
        help: {
          what: "Este painel configura a NFC-e do restaurante e acompanha sua emissão. A situação mostrada depende das verificações do servidor e das respostas fiscais.",
          how: "Use os dados e o certificado A1 da empresa emitente, com sua senha, CSC e identificador do ambiente correto. Confirme regime e códigos dos produtos com o contador. Resolva as pendências do assistente e faça a validação em homologação antes da produção.",
          impact:
            "Homologação é o ambiente de testes. Produção emite documentos fiscais reais. Ligar a emissão automática afeta os próximos fechamentos elegíveis. Cancelamento e inutilização têm consequências próprias e pedem revisão antes do envio.",
        },
      },
    },
  },
  "sinapse-arrival": {
    summary: "Chegadas e planejamento",
    scope: "Regras da Sinapse para as entregas desta filial.",
    lead: "Ajuste o planejamento à operação que existe.",
    description:
      "Revise o modo permitido, os tempos da operação e as capacidades. Veja o que está funcionando e salve sem sobrescrever ajustes feitos por outra pessoa.",
    areas: {
      inicio: {
        label: "Início",
        question: "Como a Sinapse deve apoiar as entregas?",
      },
    },
    panels: {
      arrival: {
        title: "Modo e regras de chegada",
        question: "Como orientar o planejamento das entregas?",
        where: "Planejamento das entregas desta filial",
        brief:
          "Modo efetivo, tempos, qualidade, roteirizador e capacidade dos entregadores.",
        saveHint:
          "Revise as alterações e informe o motivo quando solicitado. Os grupos indicam seus próprios botões de salvar.",
        help: {
          what: "As regras descrevem a operação usada nas estimativas e no planejamento. O modo efetivo também depende dos limites liberados para a conta e para o ambiente.",
          how: "Comece pelo modo e confira o que o servidor permite. Ajuste tempos e capacidades com dados da operação, leia o efeito de cada política e salve com o motivo solicitado.",
          impact:
            "Os ajustes influenciam os próximos planejamentos. Se outra pessoa salvar antes, o painel informa o conflito de revisão para você conferir os valores atuais. Esta tela não libera ações acima do limite autorizado.",
        },
      },
    },
  },
  users: {
    summary: "Acesso com responsabilidade",
    scope: "Pessoas, cargos e recursos permitidos na conta.",
    lead: "Cada pessoa com o acesso de que precisa.",
    description:
      "Cadastre a equipe e revise os cargos. As opções disponíveis respeitam as permissões do seu usuário; recursos da conta ficam reservados a quem pode administrá-los.",
    areas: {
      inicio: {
        label: "Início",
        question: "Quem pode usar cada parte do sistema?",
      },
    },
    panels: {
      team: {
        title: "Equipe e permissões",
        question: "Como organizar os acessos da equipe?",
        where: "Usuários, cargos e recursos da conta",
        brief:
          "Cadastro de pessoas, atribuição de cargos e permissões por responsabilidade.",
        saveHint:
          "Cadastros e matrizes de permissão têm salvamento próprio. Revise as permissões sensíveis antes de confirmar.",
        help: {
          what: "O usuário identifica a pessoa. O cargo reúne permissões de leitura e alteração. Recursos da conta controlam funcionalidades disponibilizadas para o tenant.",
          how: "Confira os cargos e suas permissões antes de cadastrar ou alterar uma pessoa. Na matriz de um cargo, revise as ações sensíveis e salve. Use o detalhe do usuário para ações individuais.",
          impact:
            "Alterar um cargo pode mudar o acesso de várias pessoas. Bloquear um usuário afeta seu acesso. Ler uma lista não concede autorização para editá-la, e os controles seguem as permissões do servidor.",
        },
      },
    },
  },
  subscription: {
    summary: "Plano e uso da conta",
    scope: "Contrato, períodos e limites da conta inteira.",
    lead: "Saiba o que está contratado e acompanhe o uso.",
    description:
      "Confira plano, prazos e consumo com os dados do servidor. As ações de contrato ficam disponíveis somente para quem pode administrar a conta.",
    areas: {
      inicio: {
        label: "Início",
        question: "Qual plano está valendo e como está o consumo?",
      },
    },
    panels: {
      plan: {
        title: "Plano, prazos e consumo",
        question: "Como acompanhar e administrar a assinatura?",
        where: "Assinatura da conta inteira",
        brief:
          "Contrato atual, situação de acesso, limites e ações disponíveis ao responsável.",
        saveHint:
          "Atualizar apenas consulta. Ações de contrato mostram condições e pedem confirmação própria.",
        help: {
          what: "O painel reúne a assinatura, os períodos contratados e os limites e consumos informados pelo servidor.",
          how: "Confira o plano, o período e os avisos de prazo. Use Atualizar para reler a situação. Se tiver a permissão necessária, revise as condições de cada ação de contrato antes de confirmar.",
          impact:
            "A assinatura vale para a conta inteira. Mudanças de plano ou cancelamento seguem as condições e datas mostradas na confirmação. Acesso de leitura não autoriza mudanças no contrato.",
        },
      },
    },
  },
};
