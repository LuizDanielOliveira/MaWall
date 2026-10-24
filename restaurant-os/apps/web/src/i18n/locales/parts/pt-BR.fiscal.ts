/*
 * Parte "fiscal" do catalogo pt-BR: a aba "Nota fiscal" de Configuracoes e o
 * painel fiscal do produto no inspetor do cardapio (nota fiscal, passo F1).
 * So `components/settings/fiscal/` le estes ramos, e os dois paineis chegam
 * por `import()`: nem Configuracoes nem o cardapio pagam por este texto na
 * abertura. O nome da aba fica na parte `settings`.
 *
 * Nenhuma frase promete o que o cadastro nao faz: aqui nada liga a nota
 * (isso e do assistente com a equipe do MaWall, dentro do teto global), e
 * os cálculos usam exclusivamente os parâmetros confirmados pelo contador.
 */
const ptBRFiscal = {
  fiscal: {
    tax: {
      title: "Cálculo de tributos",
      hint: "Preencha com o contador. Percentuais aceitam até quatro casas decimais. Zero significa alíquota zero; vazio significa não informado ou herdado da categoria. Nenhuma alíquota é escolhida automaticamente.",
      netOfIcms: "Valor da operação menos ICMS",
      netOfIcmsFcp: "Valor da operação menos ICMS e FCP",
      gross: "Valor da operação",
      invalidNfce: "não permitido nesta NFC-e",
      reviewFields: "Revisar com o contador: {{fields}}.",
      affectedRecords: "Cadastros com pendência tributária: {{count}}",
      openProductHint:
        "No Cardápio, abra o produto listado e a seção Nota fiscal para revisar os campos próprios e herdados da categoria.",
      editLine: "Revisar taxa",
      moreRecords:
        "Mais {{count}} cadastros com pendência. Corrija os itens listados e atualize para conferir os próximos.",
    },
    workspace: {
      next: "Próximo passo",
      resolve: "Resolver esta pendência",
      review: "Conferir as pendências",
      reviewAndTest: "Revisar e testar",
      testEnvironment:
        "Teste sem valor fiscal · a produção é ativada separadamente.",
      everyday: "No dia a dia",
      documentsHint:
        "Consulte autorizações, baixe os XML e prepare os arquivos para o contador.",
      waitingServer: "A preparação do servidor ainda precisa ser concluída",
      reviewActivation: "Revise as condições antes de ligar a emissão",
      followDocuments: "Acompanhe as notas emitidas nesta filial",
      seeDocuments: "Notas e arquivos do contador",
      numbering: "Numeração e inutilizações",
      navigation: "Áreas da nota fiscal",
      branchPending: "Pendências da filial",
      serverPending: "Pendências do MaWall",
      serverHint: "A equipe MaWall precisa resolver:",
      documentsPending:
        "As notas e os arquivos para o contador aparecem aqui depois que a emissão for ligada. Primeiro conclua o cadastro, as credenciais e as verificações do assistente.",
    },
    panel: {
      kicker: "Nota fiscal (NFC-e)",
      optional: "Configuração pendente",
      loading: "Lendo o cadastro fiscal…",
      loadFailed: "Não foi possível ler o cadastro fiscal.",
      retry: "Tentar de novo",
      readOnly: "Você vê o cadastro; quem gerencia as configurações altera.",
    },
    state: {
      NOT_ENABLED: {
        title: "Nota não ligada",
        body: "A emissão automática está desligada nesta filial. Resolva as pendências abaixo antes de ligar.",
      },
      READY_TO_ENABLE: {
        title: "Pronta para ligar",
        body: "O cadastro está pronto. A emissão continua desligada até você revisar as condições e ativá-la.",
      },
      ENABLED: {
        title: "Nota ligada",
        body: "A emissão automática está ligada neste ambiente. Acompanhe a autorização de cada nota e a guarda do XML em Notas do dia.",
      },
      homologationWarning:
        "Homologação: as notas são apenas testes, sem valor fiscal. Ligar este ambiente não ativa notas oficiais de produção.",
      taxRulesUpdateDue:
        "As regras de cálculo desta versão cobrem emissões até {{supportedThrough}}. Para emitir a partir de {{changesFrom}}, ainda são necessárias publicações oficiais e atualização e validação do MaWall. Alterar apenas o cadastro não libera o novo período. Este aviso não bloqueia notas do período atual.",
      steps: {
        label: "Etapas da nota fiscal",
        cadastro: "Cadastro",
        ready: "Pronta para ligar",
        enabled: "Ligada",
        done: "concluída",
        current: "etapa atual",
      },
      environment: {
        HOMOLOGACAO: "Ambiente de teste",
        PRODUCAO: "Ambiente de produção",
      },
    },
    counters: {
      of: "{{covered}} de {{total}}",
      products: "produtos ativos com código",
      categories: "categorias com código",
      toConfirm: "a confirmar pelo contador",
      coverage: "{{percent}}% dos produtos ativos com código",
    },
    blockers: {
      CBS_REFERENCE_RATE_PENDING: {
        title: "Aguardar a publicação oficial da CBS",
        detail:
          "A fonte oficial consultada ainda não define a alíquota CBS deste período. Informar um percentual no cadastro não libera a emissão. O MaWall precisa incorporar e validar a regra publicada.",
      },
      RTC_2027_REGIME_RULES_PENDING: {
        title: "Aguardar as regras oficiais deste regime",
        detail:
          "A emissão deste período depende das orientações oficiais aplicáveis ao Simples Nacional e MEI. Não é possível usar automaticamente as regras do regime normal.",
      },
      RTC_2027_CALCULATION_PENDING: {
        title: "Concluir o cálculo fiscal do novo período",
        detail:
          "A equipe MaWall precisa implementar e validar bases, totais e regras por regime. A emissão permanece bloqueada; o valor cobrado do cliente não será aumentado para acomodar tributos.",
      },
      RTC_PERIOD_NOT_IMPLEMENTED: {
        title: "Implementar as regras deste período",
        detail:
          "A equipe MaWall precisa revisar a legislação e implementar o período antes da emissão. Alíquotas transitórias de anos anteriores não serão reutilizadas automaticamente.",
      },
      TAX_ISSUANCE_CONTEXT_INVALID: {
        title: "Conferir a data e a UF da emissão",
        detail:
          "Não foi possível determinar o período fiscal com segurança. Confira os dados da filial e procure o suporte se a pendência continuar.",
      },
      TAX_RULES_YEAR_UNSUPPORTED: {
        title: "Atualizar as regras fiscais do MaWall",
        detail:
          "A emissão está bloqueada porque as regras implementadas não cobrem esta data. A equipe MaWall precisa atualizar o cálculo, os totais e as regras por regime antes de liberar novas notas. Alterar apenas os dados do cadastro não resolve.",
      },
      TAX_CONFIGURATION_INVALID: {
        title: "Conferir a tributação dos itens",
        detail_one:
          "{{count}} item tem códigos ou parâmetros de cálculo incompatíveis. Confira os campos indicados no cadastro fiscal.",
        detail_other:
          "{{count}} itens têm códigos ou parâmetros de cálculo incompatíveis. Confira os campos indicados no cadastro fiscal.",
      },
      branchTitle: "O que falta",
      mawallTitle: "Com a equipe do MaWall",
      mawallHint:
        "Estas pendências precisam da equipe MaWall. Procure o suporte se continuarem aqui.",
      regulatorTitle: "Aguardando publicação oficial",
      regulatorHint:
        "Estas definições dependem das autoridades fiscais. Depois da publicação, a equipe MaWall precisa incorporá-las e validá-las antes de liberar a emissão.",
      none: "Nada falta no cadastro.",
      go: "Resolver",
      more_one: "{{names}} e mais {{count}}",
      more_other: "{{names}} e mais {{count}}",
      PROFILE_INCOMPLETE: {
        title: "Completar os dados da empresa",
        detail_one: "Falta {{count}} campo: {{fields}}.",
        detail_other: "Faltam {{count}} campos: {{fields}}.",
      },
      NO_ACTIVE_PRODUCTS: {
        title: "Ativar produtos no cardápio",
        detail: "A nota precisa de pelo menos um produto ativo.",
      },
      PRODUCTS_WITHOUT_CODES: {
        title: "Dar código aos produtos",
        detail_one:
          "{{count}} produto ativo sem código, próprio ou da categoria.",
        detail_other:
          "{{count}} produtos ativos sem código, próprio ou da categoria.",
      },
      CODES_TO_CONFIRM: {
        title: "Confirmar com o contador",
        detail_one: "{{count}} sugestão ainda não conferida.",
        detail_other: "{{count}} sugestões ainda não conferidas.",
      },
      NON_PRODUCT_LINE_CODES_MISSING: {
        title: "Códigos das taxas que saem como item",
        detail_one: "{{count}} taxa sem os códigos: {{lines}}.",
        detail_other: "{{count}} taxas sem os códigos: {{lines}}.",
      },
      CERTIFICATE_MISSING: {
        title: "Enviar o certificado digital A1",
        detail: "Vá para a etapa 2, Certificado e CSC, e envie o A1 da filial.",
      },
      CERTIFICATE_EXPIRED: {
        title: "Renovar o certificado digital A1",
        detail:
          "O certificado venceu. Renove com sua certificadora e envie o novo A1 na etapa 2, Certificado e CSC.",
      },
      PROVIDER_COMPANY_MISSING: {
        title: "Cadastrar a filial na Focus",
        detail:
          "Vá para a etapa 2, Certificado e CSC, confira os dados e cadastre a filial no emissor.",
      },
      PROVIDER_TOKEN_MISSING: {
        title: "Concluir a conexão com o emissor",
        detail:
          "A conexão da filial não ficou pronta. Tente atualizar o cadastro ou procure o suporte MaWall.",
      },
      GLOBAL_CEILING_CLOSED: {
        title: "Liberar a emissão",
        detail: "A emissão de notas ainda não está aberta no MaWall.",
      },
      XML_STORAGE_UNAVAILABLE: {
        title: "Falta o arquivo seguro dos XML",
        detail:
          "A equipe MaWall precisa configurar a guarda dos XML antes de ligar a emissão.",
      },
      HOMOLOGATION_REQUIRED: {
        title: "Falta a nota de teste",
        detail:
          "Use o ambiente de homologação e autorize uma nota com XML guardado para este CNPJ antes de ligar a produção.",
      },
      PRODUCTION_NOT_RELEASED: {
        title: "Liberar a produção",
        detail: "A produção ainda não está liberada para esta filial.",
      },
    },
    missing: {
      title_one: "{{count}} produto sem código",
      title_other: "{{count}} produtos sem código",
      show: "Ver os produtos",
      hide: "Esconder os produtos",
      noCategory:
        "Sem categoria: dê uma categoria no cardápio ou um código próprio.",
      fields: "Falta: {{fields}}",
      openCategory: "Abrir {{category}}",
      more_one: "E mais {{count}} produto.",
      more_other: "E mais {{count}} produtos.",
    },
    fields: {
      icmsRate: "Alíquota ICMS (%)",
      icmsBaseReduction: "Redução da base ICMS (%)",
      fcpRate: "Alíquota FCP (%)",
      fcpBaseReduction: "Redução da base FCP (%)",
      icmsBenefitCode: "Benefício fiscal ICMS (cBenef)",
      pisCst: "CST PIS",
      pisRate: "Alíquota PIS (%)",
      cofinsCst: "CST COFINS",
      cofinsRate: "Alíquota COFINS (%)",
      pisCofinsBaseMode: "Base de cálculo PIS/COFINS",
      ibsUfRate: "Alíquota IBS estadual (%)",
      ibsMunRate: "Alíquota IBS municipal (%)",
      cbsRate: "Alíquota CBS (%)",
      ibsReduction: "Redução da alíquota IBS (%)",
      cbsReduction: "Redução da alíquota CBS (%)",
      ncm: "NCM",
      cfop: "CFOP",
      csosn: "CSOSN",
      cstIcms: "CST do ICMS",
      cest: "CEST",
      origin: "Origem",
      unit: "Unidade",
      cClassTrib: "cClassTrib",
      cstIbsCbs: "CST do IBS/CBS",
      gtin: "GTIN",
    },
    hints: {
      icmsRate:
        "Percentual confirmado pelo contador; não informe um valor estimado.",
      icmsBaseReduction:
        "Redução aplicável à base do ICMS, conforme o enquadramento.",
      fcpRate: "Informe 0 quando não houver FCP, após conferir com o contador.",
      fcpBaseReduction:
        "Redução própria do FCP. Não é copiada da redução do ICMS; informe 0 quando a base for integral.",
      icmsBenefitCode: "Código da UF quando o benefício fiscal exigir cBenef.",
      pisCst: "Código de dois dígitos definido pelo contador.",
      pisRate: "Percentual do PIS quando o CST exigir cálculo.",
      cofinsCst: "Código de dois dígitos definido pelo contador.",
      cofinsRate: "Percentual da COFINS quando o CST exigir cálculo.",
      pisCofinsBaseMode:
        "O contador confirma se o ICMS deve ser excluído da base.",
      ibsUfRate:
        "Alíquota estadual antes da redução, conforme o período e a classificação.",
      ibsMunRate:
        "Alíquota municipal antes da redução; zero também precisa ser informado.",
      cbsRate: "Alíquota da CBS antes da redução.",
      ibsReduction:
        "Redução compatível com a classificação tributária informada.",
      cbsReduction:
        "Redução compatível com a classificação tributária informada.",
      ncm: "8 números",
      cfop: "Venda no estado: 5xxx",
      csosn: "Simples Nacional",
      cstIcms: "Regime normal",
      cest: "Só com substituição tributária",
      origin: "De onde vem a mercadoria",
      unit: "UN, KG, L…",
      cClassTrib: "6 números",
      cstIbsCbs: "3 números",
      gtin: "Código de barras; vazio se não tiver",
    },
    origins: {
      "0": "0 · Nacional",
      "1": "1 · Estrangeira, importação direta",
      "2": "2 · Estrangeira, mercado interno",
      "3": "3 · Nacional, mais de 40% importado",
      "4": "4 · Nacional, processo produtivo básico",
      "5": "5 · Nacional, até 40% importado",
      "6": "6 · Estrangeira direta, sem similar",
      "7": "7 · Estrangeira interna, sem similar",
      "8": "8 · Nacional, mais de 70% importado",
    },
    choose: "Escolha",
    reasons: {
      CBS_REFERENCE_RATE_PENDING:
        "A alíquota CBS deste período aguarda publicação oficial; preencher um percentual não libera a emissão.",
      RTC_2027_REGIME_RULES_PENDING:
        "As orientações oficiais para este regime no novo período ainda precisam ser incorporadas e validadas.",
      RTC_2027_CALCULATION_PENDING:
        "O MaWall precisa concluir e validar o cálculo fiscal deste período antes da emissão.",
      RTC_PERIOD_NOT_IMPLEMENTED:
        "O MaWall ainda precisa implementar as regras deste período.",
      TAX_ISSUANCE_CONTEXT_INVALID:
        "Não foi possível determinar a data civil e a UF da emissão. Confira a filial com o suporte.",
      NFCE_ICMS_NOT_ALLOWED:
        "Este enquadramento de ICMS não é permitido na NFC-e. Confira com o contador.",
      NFCE_CFOP_INCOMPATIBLE:
        "O CFOP não combina com este enquadramento para NFC-e nesta UF.",
      TAX_PARAMETER_REQUIRED:
        "Informe este parâmetro com o contador; campo vazio não significa zero.",
      TAX_PARAMETER_INVALID:
        "Confira o valor e o formato deste parâmetro tributário.",
      TAX_PARAMETER_INAPPLICABLE:
        "Este parâmetro não se aplica ao enquadramento selecionado.",
      TAX_COMBINATION_UNSUPPORTED:
        "Esta combinação tributária ainda não é suportada para emissão. Fale com o suporte e o contador.",
      IBS_CBS_CLASSIFICATION_INVALID:
        "Confira o cClassTrib e seu CST na tabela de classificações permitidas para NFC-e.",
      IBS_CBS_CLASSIFICATION_EXPIRED:
        "Esta classificação não está vigente na data da emissão.",
      IBS_CBS_REDUCTION_MISMATCH:
        "A redução deve corresponder à classificação tributária confirmada pelo contador.",
      IBS_CBS_RATE_MISMATCH:
        "A alíquota não corresponde às regras vigentes para a data da emissão.",
      TAX_RULES_YEAR_UNSUPPORTED:
        "As regras fiscais desta data precisam de atualização no MaWall antes da emissão.",
      NCM_FORMAT: "O NCM tem 8 números.",
      CFOP_FORMAT: "O CFOP tem 4 números.",
      CFOP_NOT_INTERNAL_SALE: "Na NFC-e o CFOP começa com 5.",
      CSOSN_UNKNOWN: "CSOSN fora da tabela.",
      CST_ICMS_UNKNOWN: "CST do ICMS fora da tabela.",
      CEST_FORMAT: "O CEST tem 7 números.",
      ORIGIN_RANGE: "A origem vai de 0 a 8.",
      UNIT_FORMAT: "Até 6 letras ou números.",
      CCLASSTRIB_FORMAT: "O cClassTrib tem 6 números.",
      CST_IBS_CBS_FORMAT: "O CST do IBS/CBS tem 3 números.",
      GTIN_FORMAT: "GTIN inválido: confira os números.",
      NOT_TEXT: "Valor inválido.",
      generic: "Confira este campo.",
    },
    profile: {
      title: "Dados da empresa",
      intro:
        "Como a empresa aparece na nota. Salve aos poucos: nada liga sozinho.",
      groups: {
        company: "Empresa",
        address: "Endereço",
        nfce: "Numeração e ambiente",
        lines: "Taxas e valores sem produto",
      },
      labels: {
        cnpj: "CNPJ",
        stateRegistration: "Inscrição estadual",
        taxRegime: "Regime tributário",
        legalName: "Razão social",
        tradeName: "Nome fantasia",
        addressPostalCode: "CEP",
        addressStreet: "Rua",
        addressNumber: "Número",
        addressComplement: "Complemento",
        addressDistrict: "Bairro",
        cityName: "Cidade",
        state: "UF",
        cityIbgeCode: "Código IBGE do município",
        nfceSeries: "Série da NFC-e",
        sefazEnvironment: "Ambiente da SEFAZ",
        serviceFeeMode: "Taxa de serviço",
        deliveryFeeMode: "Taxa de entrega",
        residualLineMode: "Outros valores do canal",
        nonProductLineCodes: "Códigos das taxas",
      },
      hints: {
        cnpj: "14 caracteres, com ou sem pontuação",
        stateRegistration: "Só os números",
        taxRegime: "O contador confirma",
        tradeName: "Opcional",
        addressPostalCode: "Preenche o endereço",
        addressComplement: "Opcional",
        cityIbgeCode: "Vem com o CEP",
        nfceSeries: "Em geral, 1",
      },
      regimes: {
        "1": "Simples Nacional",
        "2": "Simples Nacional, acima do sublimite",
        "3": "Regime normal (Lucro Presumido ou Real)",
        "4": "MEI",
      },
      environments: {
        HOMOLOGACAO: "Teste (homologação)",
        PRODUCAO: "Produção",
      },
      productionClosed: "A produção abre com o assistente de ligar a nota.",
      postal: {
        searching: "Buscando o endereço…",
        found: "Endereço preenchido pelo CEP.",
        ibgeMissing: "Confira a cidade: o código IBGE não veio com o CEP.",
      },
      lines: {
        SERVICE_FEE: "Taxa de serviço",
        DELIVERY_FEE: "Taxa de entrega",
        RESIDUAL: "Outros valores do canal",
      },
      modes: {
        OMIT: "Fora da nota",
        OTHER_EXPENSES: "Outras despesas",
        ITEM: "Como item, com códigos",
      },
      linesIntro:
        "Como cada valor que não é produto aparece na nota. Na dúvida, pergunte ao contador.",
      lineCodes: "Códigos de {{line}}",
      locked: "Com a nota ligada, isto muda pelo assistente.",
      save: "Salvar os dados",
      saved: "Dados salvos.",
      savedWithDraft:
        "Dados enviados salvos. As alterações feitas durante o envio continuam aqui para salvar.",
      nothing: "Nada mudou para salvar.",
      changedElsewhere:
        "Os dados mudaram em outro lugar. O que você digitou continua aqui.",
      invalid: "Confira os campos marcados.",
      failed: "Não foi possível salvar agora.",
      reasons: {
        CNPJ_INVALID: "CNPJ inválido: confira os dígitos.",
        STATE_REGISTRATION_FORMAT: "De 2 a 14 números.",
        TAX_REGIME_RANGE: "Escolha um regime.",
        TEXT_TOO_SHORT: "Muito curto.",
        TEXT_TOO_LONG: "Até 60 caracteres.",
        TEXT_INVALID: "Tem um caractere que não vale.",
        POSTAL_CODE_FORMAT: "O CEP tem 8 números.",
        CITY_IBGE_FORMAT: "O código IBGE tem 7 números.",
        STATE_UNKNOWN: "UF desconhecida.",
        CITY_STATE_MISMATCH: "Este município não é desta UF.",
        NFCE_SERIES_RANGE: "Série de 0 a 889.",
        SEFAZ_ENVIRONMENT_UNKNOWN: "Ambiente desconhecido.",
        LINE_MODE_UNKNOWN: "Escolha como o valor sai.",
        LINE_CODES_REQUIRED: "Como item, a taxa precisa dos códigos.",
        LINE_CODES_INVALID: "Confira os códigos desta taxa.",
        NOT_TEXT: "Valor inválido.",
        LOCKED: "Com a nota ligada, isto não muda aqui.",
        generic: "Confira este campo.",
      },
    },
    codes: {
      title: "Códigos por categoria",
      intro:
        "O contador confirma uma vez por categoria e cada produto herda. O produto só guarda a exceção.",
      regime: "Pelo regime da filial: {{fields}}.",
      filterLabel: "Mostrar",
      filter: {
        all: "Todas",
        pending: "Só o que falta",
      },
      category: "Categoria",
      status: "Situação",
      actions: "Ações",
      products_one: "{{count}} produto",
      products_other: "{{count}} produtos",
      inactive: "inativa",
      states: {
        missing: "Sem código",
        toConfirm: "A confirmar pelo contador",
        incomplete: "Incompleta",
        confirmed: "Confirmada",
      },
      edit: "Editar",
      editAria: "Editar os códigos de {{name}}",
      cancel: "Cancelar",
      save: "Salvar",
      confirm: "Confirmar",
      confirmAria: "Confirmar os códigos de {{name}}",
      saved: "Salvo.",
      confirmed: "Confirmado.",
      unchanged: "Nada mudou.",
      finishFirst: "Salve ou cancele esta categoria antes de abrir outra.",
      invalid: "Confira os campos marcados.",
      failed: "Não salvou. Tente de novo.",
      empty: "Nenhuma categoria no cardápio desta filial.",
      emptyPending: "Nenhuma categoria pendente.",
      suggested: "Sugestão do MaWall",
    },
    import: {
      title: "Planilha do contador",
      intro:
        "Baixe o modelo, mande ao contador e envie o arquivo de volta. Antes de gravar, você vê o que muda em cada linha.",
      template: "Baixar o modelo",
      choose: "Escolher o arquivo",
      chooseAgain: "Escolher outro",
      reading: "Lendo o arquivo…",
      previewing: "Montando a prévia…",
      size: "{{size}} KB",
      summaryTitle: "O que o arquivo faz",
      totals: {
        create: "novos",
        update: "atualizados",
        clear: "limpos",
        unchanged: "iguais",
        errors: "com erro",
      },
      lines: "Linhas do arquivo",
      line: "Linha {{line}}",
      kinds: {
        CATEGORY: "Categoria",
        PRODUCT: "Produto",
      },
      actions: {
        CREATE: "Cria",
        UPDATE: "Atualiza",
        CLEAR: "Limpa",
        UNCHANGED: "Igual",
      },
      changes: "muda {{fields}}",
      ignored: "Colunas ignoradas: {{columns}}",
      showMore_one: "Mostrar mais {{count}} linha",
      showMore_other: "Mostrar mais {{count}} linhas",
      truncated: "A prévia mostra as primeiras linhas; a gravação leva todas.",
      blocked: "Corrija as linhas marcadas e envie de novo. Nada foi gravado.",
      nothing: "O arquivo não muda nada do que já está gravado.",
      apply_one: "Gravar {{count}} mudança",
      apply_other: "Gravar {{count}} mudanças",
      discard: "Descartar",
      applied: "Gravado. Os produtos já herdam os códigos novos.",
      failed: "Não gravou. Nada mudou.",
      readFailed: "Não foi possível ler o arquivo.",
      issues: {
        CSV_EMPTY: "O arquivo está vazio.",
        CSV_TOO_LARGE: "O arquivo passa de 512 KB.",
        CSV_TOO_MANY_ROWS: "O arquivo passa de 5.000 linhas.",
        CSV_UNCLOSED_QUOTE: "Uma aspa abre e não fecha.",
        CSV_TYPE_COLUMN_MISSING: "Falta a coluna TIPO.",
        CSV_NO_CODE_COLUMNS: "Nenhuma coluna de código (NCM, CFOP…).",
        CSV_DUPLICATE_COLUMN: "A coluna {{column}} aparece duas vezes.",
        CSV_COLUMN_COUNT: "Número de colunas diferente do cabeçalho.",
        CSV_TYPE_INVALID: "TIPO deve ser CATEGORIA ou PRODUTO.",
        CSV_CATEGORY_REQUIRED: "Falta o nome da categoria.",
        CSV_PRODUCT_REQUIRED: "Falta o produto ou o SKU.",
        CSV_GTIN_ON_CATEGORY: "GTIN só vale para produto.",
        CSV_FIELD_INVALID: "{{column}}: {{reason}}",
        CSV_CATEGORY_NOT_FOUND: "Categoria não encontrada no cardápio.",
        CSV_CATEGORY_AMBIGUOUS: "Duas categorias com esse nome.",
        CSV_PRODUCT_NOT_FOUND: "Produto não encontrado no cardápio.",
        CSV_PRODUCT_AMBIGUOUS: "Dois produtos com esse nome.",
        CSV_PRODUCT_MISMATCH: "O SKU é de outro produto.",
        CSV_CATEGORY_MISMATCH: "O produto é de outra categoria.",
        CSV_DUPLICATE_TARGET: "Este item já apareceu em outra linha.",
        generic: "Linha com problema.",
      },
    },
    product: {
      title: "Nota fiscal",
      open: "Ver os códigos fiscais",
      intro: "Vazio herda da categoria. Preencha só o que for exceção.",
      summary: {
        inherits: "Herda de {{category}}",
        own: "Tem exceção própria",
        noCategory: "Sem categoria",
        missing_one: "Falta {{count}} código",
        missing_other: "Faltam {{count}} códigos",
      },
      origin: {
        own: "próprio",
        inherited: "de {{category}}",
        missing: "falta",
        empty: "vazio",
      },
      inheritPlaceholder: "Herda: {{value}}",
      edit: "Editar",
      save: "Salvar",
      cancel: "Cancelar",
      clear: "Voltar a herdar tudo",
      saved: "Salvo.",
      cleared: "Volta a herdar da categoria.",
      invalid: "Confira os campos marcados.",
      failed: "Não salvou. Tente de novo.",
      toConfirm: "A confirmar pelo contador",
      loading: "Lendo os códigos…",
      loadFailed: "Não foi possível ler os códigos.",
      retry: "Tentar de novo",
    },
    setup: {
      title: "Nota fiscal em três etapas",
      intro:
        "Prepare com o contador, confira os dados e teste antes de emitir em produção.",
      position: "Etapa {{current}} de {{total}}",
      unsaved:
        "Você tem alterações não salvas. Salve na própria etapa antes de sair.",
      stepHints: {
        company: "Dados da filial e códigos do contador",
        credentials: "A1 e códigos de segurança da SEFAZ",
        activate: "Conferir pendências e fazer o teste",
      },
      beforeStart: {
        title: "Antes de começar",
        intro:
          "Mesmo para testar, use o CNPJ real e um certificado A1 válido do estabelecimento. Separe os dados abaixo antes de configurar.",
        open: "O que preparar e como conferir antes de vender",
        company: {
          title: "Empresa e credenciamento · contador",
          body: "Confirme CNPJ, inscrição estadual e credenciamento para NFC-e na SEFAZ do estado. O contador verifica a situação e orienta a regularização que faltar. Preencha os dados na etapa 1, Empresa; Buscar dados do CNPJ ajuda a começar, e você confere antes de salvar.",
        },
        certificate: {
          title: "Certificado A1 e senha · certificadora",
          body: "Obtenha o arquivo A1 (.pfx) válido para o CNPJ do estabelecimento e sua senha com a certificadora. O A1 da empresa de software não substitui o do restaurante. Selecione o arquivo e informe a senha na etapa 2, Certificado e CSC.",
        },
        csc: {
          title: "CSC e ID de cada ambiente · SEFAZ",
          body: "Peça ao contador o CSC e seu ID para homologação e, separadamente, para produção. Em São Paulo, após o credenciamento, o portal NFC-e oferece o menu Gerenciar Cód Segurança. Informe cada par nos campos do respectivo ambiente na etapa 2, Certificado e CSC.",
        },
        rules: {
          title: "Regras e numeração · contador",
          body: "Confirme regime tributário, códigos fiscais dos produtos, série e próximo número antes de emitir. Na etapa 1, informe o regime, abra Ajustes fiscais avançados para a numeração e Códigos do contador para preencher ou importar os códigos. Se já usa outro emissor, peça ao contador para conferir a continuidade da numeração; não reinicie por conta própria.",
        },
        rehearsalTitle: "Antes da primeira venda em produção",
        rehearsal:
          "Ainda em homologação, ensaie a impressão do DANFE, a leitura do QR Code, o cancelamento de uma nota de teste e a consulta de uma emissão pendente após recuperar a conexão, sem emitir em duplicidade. Só passe para produção após essas conferências e as liberações necessárias.",
        responsibilities:
          "O contador confere os dados fiscais; a MaWall resolve pendências de conexão e guarda dos XML; o operador faz o ensaio no fluxo de atendimento. Cadastrar ou validar os dados, sozinho, não comprova uma autorização da SEFAZ.",
        copy: "Copiar pedido ao contador",
        copyHint:
          "Copia apenas este roteiro, sem dados preenchidos, senhas ou códigos. Nada é enviado.",
        copied:
          "Pedido copiado. Você escolhe como compartilhar com o contador.",
        manualHint:
          "O navegador não permitiu a cópia automática. O texto está selecionado abaixo: use o comando Copiar do seu aparelho.",
        manualLabel: "Pedido ao contador para copiar manualmente",
        request:
          "Olá! Vou configurar a NFC-e do estabelecimento no MaWall. Preciso da sua orientação para:\n1. Confirmar CNPJ, inscrição estadual e credenciamento NFC-e na SEFAZ.\n2. Obter um certificado A1 válido do estabelecimento e saber como inserir sua senha com segurança.\n3. Obter CSC e ID específicos para homologação e para produção. Em SP: portal NFC-e, menu Gerenciar Cód Segurança.\n4. Confirmar regime tributário, códigos fiscais dos produtos, série e próximo número, considerando o emissor anterior.\n5. Conferir as condições para passar de testes sem valor fiscal à produção, após autorização da SEFAZ e XML guardado para o mesmo CNPJ.\nEste roteiro não contém credenciais. Oriente o uso de um canal seguro para certificados, senhas e CSC.",
      },
      stepsLabel: "Etapas do cadastro fiscal",
      steps: {
        company: "Empresa",
        credentials: "Certificado e CSC",
        activate: "Testar e ligar",
      },
      back: "Voltar",
      next: "Continuar",
      saveReminder: "Salve as alterações de cada etapa antes de continuar.",
      accountantTitle: "Códigos do contador",
      advancedTitle: "Ajustes fiscais avançados",
      advancedSummary: "Série {{series}} · {{environment}}",
      accountantHint:
        "Seu contador pode enviar uma planilha para importar de uma vez. Também é possível confirmar os códigos por categoria; os produtos herdam esses códigos.",
      credentialsTitle: "Certificado e código de segurança",
      testHint:
        "Após ligar a emissão em homologação, conclua uma conta de teste no fluxo normal de mesa, balcão ou delivery. Em Notas do dia, confira o status Autorizada pela SEFAZ e baixe o XML do mesmo CNPJ. Testes não têm valor fiscal. Essa prova e a liberação da filial são necessárias para ativar a produção.",
      noCsc: "Não tenho o CSC. Como conseguir?",
      cscHelp:
        "Em São Paulo, abra o portal NFC-e da SEFAZ e procure Gerenciar Cód Segurança. O acesso depende do credenciamento da empresa. Peça ajuda ao contador para obter os códigos de homologação e produção.",
      cscLink: "Abrir o portal oficial da SEFAZ-SP",
      ownCertificate:
        "O A1 e o CSC devem pertencer ao CNPJ desta filial. O certificado da empresa de software não substitui o certificado de cada restaurante.",
      providerPending:
        "A conexão do emissor ainda está sendo preparada pela equipe MaWall. Você não precisa configurar tokens.",
      companyLookup: "Buscar dados do CNPJ",
      companyLookupHint:
        "Preenche os campos vazios. Você confere antes de salvar.",
      companyFound:
        "Dados encontrados. Confira endereço, inscrição estadual e regime tributário com o contador e salve.",
      companyFailed:
        "Não foi possível buscar o CNPJ. Você pode preencher os dados manualmente.",
    },
    activation: {
      title: "Ligar a nota fiscal",
      intro:
        "O certificado, a senha e o CSC vão direto para a Focus NFe, o emissor. O MaWall não guarda nenhum deles.",
      certificate: "Certificado digital A1 (.pfx)",
      certificateHint: "O arquivo que a certificadora entregou.",
      certificateChosen: "Arquivo: {{name}}",
      password: "Senha do certificado",
      cscId: "ID do CSC (homologação)",
      cscCode: "CSC (homologação)",
      cscHint: "Gerado no site da SEFAZ do seu estado. Peça ao contador.",
      productionToggle: "Também tenho o CSC de produção",
      cscProductionId: "ID do CSC (produção)",
      cscProductionCode: "CSC (produção)",
      validate: "Validar sem cadastrar",
      register: "Cadastrar na Focus",
      update: "Atualizar na Focus",
      validated: "A Focus aceitou os dados. Nada foi cadastrado ainda.",
      registered: "Certificado e dados da filial cadastrados no emissor.",
      validUntil: "Certificado válido até {{date}}.",
      cnpjMismatch:
        "Atenção: o certificado é de outro CNPJ. A SEFAZ vai recusar as notas.",
      tokenTitle: "Token da empresa no servidor",
      tokenReady: "{{environment}}: pronto",
      tokenMissing:
        "{{environment}}: falta configurar {{name}} (equipe MaWall)",
      companyRef: "Empresa na Focus: {{ref}}",
      enable: "Ligar emissão · {{environment}}",
      disable: "Desligar nota fiscal",
      enabled:
        "Emissão em produção ligada. Acompanhe as autorizações e os XML em Notas do dia.",
      enabledTest:
        "Emissão de teste ligada. As notas de homologação não têm valor fiscal; a produção continua separada.",
      disabled:
        "Emissão automática desligada. Novas notas não serão emitidas automaticamente.",
      enabledSince: "Ligada desde {{date}}.",
      disableHint: "A nota que já está a caminho termina normalmente.",
      notReady: "Resolva o que falta acima para ligar.",
      readOnly: "Quem gerencia as configurações liga a nota.",
      failed: "Não deu para concluir. Tente de novo.",
    },
    voids: {
      title: "Avançado: inutilizar números não utilizados",
      intro:
        "Use somente para uma lacuna de numeração confirmada com o contador. Não cancela notas já emitidas. O ano é o ano corrente da filial, definido pelo servidor.",
      range: "Faixa de numeração",
      series: "Série",
      first: "Primeiro número",
      last: "Último número",
      reason: "Justificativa para a SEFAZ",
      hint: "De 15 a 255 caracteres. Confira série e faixa com o contador.",
      review: "Revisar inutilização",
      confirmRange:
        "Inutilizar números {{firstNumber}} a {{lastNumber}} da série {{series}}?",
      irreversible:
        "Se a SEFAZ autorizar, esses números não poderão ser utilizados. Esta operação não pode ser desfeita.",
      confirm: "Confirmar inutilização",
      back: "Voltar e conferir",
      readOnly:
        "Somente quem gerencia as configurações pode solicitar inutilizações.",
      loading: "Lendo inutilizações…",
      refresh: "Atualizar histórico",
      empty: "Nenhuma inutilização solicitada nesta filial.",
      failed:
        "Não foi possível concluir. Consulte o histórico antes de tentar novamente.",
      record: "{{year}} · Série {{series}} · {{firstNumber}} a {{lastNumber}}",
      protocol: "Protocolo: {{protocol}}",
      reconcile: "Consultar resultado na SEFAZ",
      retry: "Tentar novamente",
      retryTitle: "Conferir novo envio da faixa recusada",
      retryHint:
        "Confirme que a causa da recusa foi corrigida. Serão enviados os mesmos números, ano e justificativa desta solicitação.",
      retryConfirm: "Confirmar novo envio",
      xml: "Baixar XML da inutilização",
      truncated: "Mostrando as últimas 100 solicitações.",
      status: {
        PROCESSING: "Processando",
        UNKNOWN: "Resultado incerto",
        AUTHORIZED: "Faixa inutilizada",
        REJECTED: "Recusada",
      },
      result: {
        PROCESSING:
          "Solicitação em processamento. Consulte o resultado no histórico.",
        UNKNOWN:
          "A resposta ainda é incerta. Consulte o resultado no histórico; não altere a faixa para forçar outro envio.",
        AUTHORIZED: "A SEFAZ autorizou a inutilização desta faixa.",
        REJECTED:
          "A SEFAZ recusou a inutilização. Confira o motivo no histórico com o contador.",
      },
    },
    alerts: {
      title: "Atenção à nota fiscal",
      intro: "Certificado e notas que precisam de acompanhamento nesta filial.",
      refresh: "Atualizar alertas",
      loading: "Conferindo a situação fiscal…",
      failed: "Não foi possível atualizar os alertas. Tente novamente.",
      clear: "Nenhum alerta fiscal nesta conferência.",
      checkedAt: "Conferido em {{date}}.",
      truncated: "Há mais notas para conferir. Os totais abaixo são parciais.",
      renew: "Atualizar certificado",
      codes: {
        CERTIFICATE_EXPIRED: "Certificado vencido",
        CERTIFICATE_EXPIRING: "Certificado vence em {{days}} dias",
        DOCUMENTS_REJECTED: "Notas recusadas: {{count}}",
        DOCUMENTS_REPEATEDLY_REJECTED: "Notas com recusas repetidas: {{count}}",
        DOCUMENTS_PENDING: "Notas pendentes: {{count}}",
        DELIVERY_AWAITS_RECIPIENT: "Entregas aguardando CPF/CNPJ: {{count}}",
        XML_MISSING: "Notas sem XML arquivado: {{count}}",
        XML_STORAGE_UNAVAILABLE: "Arquivo de XML indisponível",
      },
      hints: {
        CERTIFICATE_EXPIRED:
          "Envie o A1 renovado no assistente antes de emitir novas notas.",
        CERTIFICATE_EXPIRING:
          "Providencie a renovação e atualize o A1 no assistente.",
        DOCUMENTS_REJECTED:
          "Confira o motivo em Notas do dia e corrija os dados antes de emitir de novo.",
        DOCUMENTS_REPEATEDLY_REJECTED:
          "Peça ao contador para conferir os códigos; repetir sem corrigir pode gerar outra recusa.",
        DOCUMENTS_PENDING:
          "Acompanhe as notas na lista. Se continuarem pendentes, procure o suporte.",
        DELIVERY_AWAITS_RECIPIENT:
          "Abra a conta em Contas ou pela entrega e informe o CPF/CNPJ do destinatário no quadro Nota fiscal para permitir a emissão. Se não tiver acesso, peça a quem gerencia as contas.",
        XML_MISSING:
          "O pacote do contador só fica completo depois que os XML forem arquivados. Procure o suporte.",
        XML_STORAGE_UNAVAILABLE:
          "A equipe MaWall precisa restabelecer a guarda segura dos XML.",
      },
    },
    email: {
      open: "Enviar por e-mail",
      recipient: "E-mail do cliente",
      send: "Enviar nota",
      sending: "Enviando…",
      queued:
        "Envio solicitado ao emissor. A entrega depende do serviço de e-mail.",
      failed: "Não foi possível solicitar o envio. Tente novamente.",
    },
    emission: {
      reviewTitle: "Revisão necessária",
      reviewRetry: "Tentar após revisão",
      reviewRetryHint:
        "Depois de conferir a venda e a configuração fiscal, confirme a nova tentativa. O sistema validará os dados e poderá enviar a nota ao emissor. Se houver impedimento, ela continuará em revisão.",
      reviewRetryConfirm: "Confirmar nova tentativa",
      reviewRetryCancel: "Cancelar tentativa",
      reviewUnknown:
        "Os dados desta tentativa precisam de revisão antes de um novo envio.",
      reviewHelp:
        "Peça ao responsável fiscal para conferir esta tentativa e consultar o resultado no emissor. O reenvio automático está suspenso.",
      authorized: "Nota autorizada. Confira o documento atualizado.",
      contingency:
        "Nota em contingência, ainda sem autorização definitiva. Confira as instruções de impressão.",
      pending:
        "Ainda não há confirmação da emissão. Acompanhe a situação da nota antes de tentar novamente.",
      dispatchExpired:
        "Esta tentativa terminou antes do envio. A nota continua pendente de uma nova tentativa.",
      awaitsRecipient:
        "A nota aguarda o CPF ou CNPJ do cliente. Confira o destinatário nesta conta.",
      waiting:
        "A nota aguarda as condições da venda para emissão. Confira a situação da conta.",
      skipped:
        "O reenvio não foi realizado. Confira a situação da nota e, se necessário, procure o responsável fiscal.",
      alreadyDone:
        "Esta tentativa já tem um resultado registrado. Confira a situação atual da nota.",
    },
    documents: {
      monthlyTitle: "Arquivo mensal do contador",
      monthlyHint:
        "Todas as notas do mês da filial. O ZIP inclui os XML, o CSV e a relação dos arquivos; se faltar um XML obrigatório, o pacote não é baixado.",
      month: "Mês de referência",
      monthlyCsv: "Baixar CSV do mês",
      monthlyZip: "Baixar XML e CSV (ZIP)",
      exported: "Arquivo preparado. Confira o download no navegador.",
      title: "Notas do dia",
      intro:
        "Toda nota da filial no dia escolhido, com o link da nota para o cliente.",
      day: "Dia",
      empty: "Nenhuma nota neste dia.",
      loading: "Lendo as notas…",
      loadFailed: "Não foi possível ler as notas.",
      truncated: "Mostrando as primeiras {{count}} notas do dia.",
      csv: "Baixar CSV do contador",
      columns: {
        time: "Hora",
        number: "Número",
        total: "Valor",
        status: "Situação",
        actions: "Ações",
      },
      totals: "{{count}} notas · {{total}}",
      status: {
        PENDING: "Na fila",
        PROCESSING: "Enviando",
        AUTHORIZED: "Autorizada",
        CONTINGENCY: "Em contingência",
        REJECTED: "Recusada",
        DENIED: "Denegada",
        CANCELLED: "Cancelada",
        DISCARDED: "Descartada",
      },
      environment: { HOMOLOGACAO: "teste", PRODUCAO: "produção" },
      open: "Abrir nota",
      cancel: "Cancelar",
      cancelLeft: "Cancelar ({{minutes}} min)",
      cancelReason: "Motivo do cancelamento",
      cancelHint: "De 15 a 255 letras. Vai para a SEFAZ.",
      cancelConfirm: "Confirmar cancelamento",
      cancelBack: "Voltar",
      cancelled: "Nota cancelada.",
      reissue: "Emitir de novo",
      failed: "Não deu para concluir. Tente de novo.",
    },
    bill: {
      loadFailed: "Não foi possível consultar a nota desta conta.",
      retry: "Consultar novamente",
      title: "Nota fiscal",
      test: "teste",
      recipientLabel: "CPF ou CNPJ na nota (opcional)",
      recipientHint:
        "Na entrega é obrigatório. Depois que a nota sai, não muda.",
      recipientInvalid: "CPF ou CNPJ inválido. Confira os números.",
      recipientSave: "Colocar na nota",
      recipientSaved: "CPF guardado para a nota desta conta.",
      recipient: "Na nota: {{kind}} {{value}}",
      issuing: "Emitindo a nota fiscal…",
      slow: "A nota está demorando. Ela aparece em Notas do dia quando sair.",
      status: {
        AUTHORIZED: "Nota nº {{number}} autorizada",
        CONTINGENCY: "Nota nº {{number}} em contingência",
        REJECTED: "A SEFAZ recusou a nota",
        DENIED: "A SEFAZ denegou a nota",
        CANCELLED: "Nota cancelada",
        DISCARDED: "Esta conta não gerou nota",
      },
      providerPrintHint:
        "Abra o DANFE original da Focus, imprima e confira o papel antes de confirmar.",
      providerPrintWaiting:
        "O DANFE original ainda não está disponível. Aguardando o provedor; tente novamente pela nota se a espera continuar.",
      providerPrint: "Abrir DANFE original para imprimir",
      paperConfirmed: "Confirmei que o papel saiu",
      paperRecorded: "Impressão confirmada neste caixa.",
      contingencyHint:
        "A SEFAZ estava fora do ar. Imprima e entregue: a confirmação chega sozinha.",
      print: "Imprimir nota",
      whatsapp: "Enviar por WhatsApp",
      whatsappText: "Sua nota fiscal: {{link}}",
      open: "Abrir nota",
      reissue: "Emitir de novo",
      dismiss: "Agora não",
      autoPrint: "Abrir a impressão da nota automaticamente neste caixa",
      failed: "Não deu para concluir. Tente de novo.",
    },
    danfe: {
      title:
        "DANFE NFC-e - Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica",
      cnpj: "CNPJ {{cnpj}}",
      ie: "IE {{ie}}",
      homologation: "EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL",
      contingency: "EMITIDA EM CONTINGÊNCIA - pendente de autorização",
      itemCount: "Qtde. total de itens",
      gross: "Valor total",
      discount: "Desconto",
      other: "Acréscimos",
      total: "Valor a pagar",
      change: "Troco",
      taxes: "Tributos totais incidentes (Lei Federal 12.741/2012): {{value}}",
      consult: "Consulte pela Chave de Acesso",
      consumer: "CONSUMIDOR {{kind}}: {{value}}",
      noConsumer: "CONSUMIDOR NÃO IDENTIFICADO",
      number: "NFC-e nº {{number}} Série {{series}} {{date}}",
      protocol: "Protocolo de autorização: {{protocol}}",
      authorizedAt: "Data de autorização: {{date}}",
      qrAlt: "QR Code da nota fiscal",
    },
    errors: {
      FISCAL_SNAPSHOT_LEGACY_REVIEW:
        "Esta tentativa antiga não tem os dados originais necessários para um reenvio seguro. Peça ao responsável fiscal para conferir o resultado no emissor.",
      FISCAL_SNAPSHOT_INVALID:
        "Os dados fiscais guardados nesta tentativa estão inconsistentes. Peça ao responsável fiscal e ao suporte para revisar o registro antes de reenviar.",
      FISCAL_SNAPSHOT_PERIOD_CHANGED:
        "A vigência fiscal mudou desde esta tentativa. Peça ao responsável fiscal para revisar os dados originais antes de um novo envio.",
      FISCAL_SNAPSHOT_ISSUER_CHANGED:
        "O emitente ou o ambiente fiscal mudou desde esta tentativa. Peça ao responsável fiscal para conferir o resultado no emissor original.",
      FISCAL_SNAPSHOT_SALE_CHANGED:
        "Os dados da venda mudaram desde esta tentativa. Peça ao responsável fiscal para conferir a venda e a nota antes de reenviar.",
      FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE:
        "Não foi possível confirmar a configuração fiscal original desta tentativa. Peça ao responsável fiscal e ao suporte para revisar o registro.",
      FISCAL_NUMBER_VOID_INVALID:
        "Confira a série, os números e a justificativa de 15 a 255 caracteres.",
      FISCAL_NUMBER_VOID_RETRY_NOT_ALLOWED:
        "Só uma solicitação recusada pode ser enviada novamente. Consulte o resultado atual.",
      FISCAL_NUMBER_VOID_YEAR_CLOSED:
        "O ano desta solicitação já terminou. Peça orientação ao contador.",
      FISCAL_NUMBER_VOID_ATTEMPTS_EXHAUSTED:
        "O limite de tentativas foi atingido. Procure o suporte.",
      FISCAL_NUMBER_VOID_PROFILE_CHANGED:
        "O cadastro da filial mudou. Confira a solicitação com o suporte antes de continuar.",
      FISCAL_NUMBER_VOID_OVERLAP:
        "Esta faixa se sobrepõe a uma solicitação existente. Consulte o histórico.",
      FISCAL_NUMBER_VOID_NUMBER_USED:
        "A faixa contém um número já utilizado. Confira a numeração com o contador.",
      FISCAL_NUMBER_VOID_UNAVAILABLE:
        "O serviço está indisponível. Consulte o histórico antes de tentar novamente.",
      FISCAL_NUMBER_VOID_NOT_FOUND: "Inutilização não encontrada nesta filial.",
      FISCAL_NUMBER_VOID_XML_PENDING:
        "O XML da inutilização ainda não está disponível. Consulte o resultado novamente.",
      FISCAL_NUMBER_VOID_XML_UNAVAILABLE:
        "Não foi possível recuperar o XML da inutilização. Procure o suporte.",
      FISCAL_NUMBER_VOID_DISABLED:
        "A inutilização não está liberada para esta filial. Confira o cadastro e procure o suporte.",
      FISCAL_COMPANY_LOOKUP_INVALID:
        "A consulta aceita CNPJ com 14 números. Se o CNPJ tiver letras, preencha os dados manualmente.",
      FISCAL_COMPANY_LOOKUP_NOT_FOUND:
        "CNPJ não encontrado. Confira os números ou preencha os dados manualmente.",
      FISCAL_COMPANY_LOOKUP_UNAVAILABLE:
        "A consulta de CNPJ está indisponível. Tente novamente ou preencha os dados manualmente.",
      FISCAL_EXPORT_XML_PENDING:
        "Há notas com XML ainda não arquivado. Aguarde a recuperação dos arquivos antes de baixar o ZIP.",
      FISCAL_EXPORT_XML_UNAVAILABLE:
        "Não foi possível ler os XML arquivados. Tente novamente ou procure o suporte.",
      FISCAL_EXPORT_INVALID_DOCUMENT:
        "Uma nota tem dados inconsistentes para exportação. Procure o suporte.",
      FISCAL_EXPORT_TOO_LARGE:
        "O volume deste mês ultrapassa o limite de exportação. Solicite o arquivo completo ao suporte.",
      FISCAL_MONTH_INVALID: "Escolha um mês válido.",
      FISCAL_DANFE_NOT_PRINTABLE:
        "Só a nota autorizada tem DANFE para imprimir.",
      FISCAL_DANFE_UNAVAILABLE:
        "Não deu para montar o DANFE. Abra a nota pela página da Focus.",
      FISCAL_RECIPIENT_INVALID: "CPF ou CNPJ inválido. Confira os números.",
      FISCAL_RECIPIENT_LOCKED:
        "A nota desta conta já saiu; o CPF não muda mais.",
      FISCAL_RECIPIENT_NOT_APPLICABLE: "Esta conta não vai gerar nota fiscal.",
      FISCAL_COMPANY_INVALID:
        "A Focus recusou o cadastro. Confira os campos marcados.",
      FISCAL_CERTIFICATE_REJECTED:
        "A Focus recusou o certificado. Confira o arquivo, a senha e a validade.",
      FISCAL_PROVIDER_ACCOUNT_MISSING:
        "A conta do MaWall na Focus ainda não está configurada. Fale com o suporte.",
      FISCAL_PROVIDER_ACCOUNT_REJECTED:
        "A Focus recusou a conta do MaWall. Fale com o suporte.",
      FISCAL_PROVIDER_UNAVAILABLE:
        "Não deu para falar com a Focus agora. Tente de novo.",
      FISCAL_COMPANY_CHANGED:
        "O cadastro na Focus mudou agora. Recarregue e confira.",
      FISCAL_NOT_READY: "Resolva o que falta antes de ligar a nota.",
      FISCAL_CANCEL_REASON_INVALID:
        "Escreva o motivo do cancelamento (15 a 255 letras).",
      FISCAL_NOT_CANCELLABLE: "Só a nota autorizada pode ser cancelada.",
      FISCAL_CANCEL_WINDOW_CLOSED:
        "Passou o prazo de 30 minutos. Fale com o contador.",
      FISCAL_CANCEL_REFUSED: "A SEFAZ recusou o cancelamento.",
      FISCAL_CANCEL_PENDING: "A SEFAZ não respondeu. Tente cancelar de novo.",
      FISCAL_DOCUMENT_BUSY:
        "Outra tentativa está em andamento. Aguarde e consulte a situação da nota.",
      FISCAL_ATTEMPTS_EXHAUSTED:
        "Esta conta já tentou a nota muitas vezes. Fale com o suporte.",
      FISCAL_DOCUMENT_NOT_FOUND: "Nota não encontrada nesta filial.",
      ACTIVE_BRANCH_REQUIRED: "Escolha uma filial para cuidar da nota fiscal.",
      FISCAL_PROFILE_INVALID: "Confira os campos marcados.",
      FISCAL_PRODUCTION_CLOSED:
        "Produção ainda não liberada. A filial segue em teste.",
      FISCAL_ENABLED_PROFILE_LOCKED:
        "Com a nota ligada, estes dados mudam pelo assistente.",
      FISCAL_CODES_INVALID: "Confira os códigos marcados.",
      FISCAL_CATEGORY_NOT_FOUND: "Esta categoria não existe mais nesta filial.",
      FISCAL_PRODUCT_NOT_FOUND: "Este produto não existe mais nesta filial.",
      FISCAL_POSTAL_CODE_INVALID: "O CEP tem 8 números.",
      FISCAL_POSTAL_CODE_NOT_FOUND:
        "CEP não encontrado. Confira ou preencha à mão.",
      FISCAL_POSTAL_CODE_UNAVAILABLE:
        "A busca de CEP não respondeu. Tente de novo ou preencha à mão.",
      FISCAL_CSV_INVALID:
        "O arquivo tem linhas para corrigir. Nada foi gravado.",
      FISCAL_CSV_CHANGED:
        "O arquivo mudou desde a prévia. Escolha o arquivo de novo.",
      FISCAL_CODES_CONFLICT:
        "Outra pessoa mudou os códigos agora. Abra de novo.",
      FISCAL_STORAGE_REJECTED:
        "Algum dado fiscal está fora do formato. Confira e salve.",
      IDEMPOTENCY_COMMAND_PENDING:
        "Ainda gravando o toque anterior. Toque de novo em instantes.",
      IDEMPOTENCY_COMMAND_STILL_PENDING:
        "Ainda gravando o toque anterior. Toque de novo em instantes.",
      IDEMPOTENCY_OUTCOME_UNKNOWN:
        "Não deu para saber se gravou. Toque de novo para conferir.",
      IDEMPOTENCY_KERNEL_UNAVAILABLE:
        "O servidor não respondeu. Toque de novo; nada grava duas vezes.",
    },
  },
} as const;

export default ptBRFiscal;
export type PtBRFiscalResource = typeof ptBRFiscal;
