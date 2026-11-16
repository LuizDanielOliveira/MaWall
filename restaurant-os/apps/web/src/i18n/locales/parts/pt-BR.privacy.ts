/*
 * Parte "privacy" do catalogo pt-BR: os direitos do titular de quem trabalha
 * aqui, funcionario e entregador ("Meus dados", exportar e anonimizar).
 *
 * Fora do nucleo e fora de `LOCALE_PARTS` (16/11/2026). As tres telas que
 * leem estas chaves atravessam tres fronteiras lazy diferentes: o menu da
 * conta (o shell do painel e o do garcom), a aba de usuarios (Configuracoes)
 * e a ficha do entregador (Entregas). Uma parte de rota so e garantida junto
 * de UMA secao, e por isso o texto morava no nucleo, baixado por TODA rota.
 * Agora ele viaja com o CODIGO que o desenha:
 * `components/privacy/privacy-locale.ts` importa os dois idiomas de forma
 * estatica e os registra quando o modulo chega, e os dois componentes da
 * pasta o importam antes de qualquer render. Nenhum deles esta no fecho
 * estatico de rota alguma: todos chegam por `import()`.
 *
 * POR QUE SAIU DO NUCLEO: ~1,4 KiB comprimidos em cada rota do painel, que so
 * quem abre "Meus dados" ou anonimiza alguem le. Entregas e Configuracoes
 * estavam a menos de 50 B do teto de 400 KiB de script por rota
 * (`scripts/check-web-bundle-budget.mjs`).
 */
const ptBRPrivacy = {
  privacy: {
    common: {
      close: "Fechar",
      cancel: "Cancelar",
      export: "Exportar meus dados",
      exporting: "Exportando…",
      exportDone:
        "Arquivo gerado. Ele saiu do sistema: entregue só ao titular.",
      retry: "Tentar novamente",
      saving: "Salvando…",
      processing: "Processando…",
      anonymizeConfirm: "Anonimizar definitivamente",
      confirmLabel: "Confirmação",
      confirmHint: 'Digite exatamente "{{name}}" para liberar o botão.',
      reasonLabel: "Motivo do pedido",
      reasonHint:
        "Mínimo de 10 caracteres. Fica na trilha de auditoria e é a única resposta possível a “por que essa pessoa sumiu da lista?” meses depois.",
      none: "Nenhum",
      never: "Nunca",
      yes: "Sim",
      no: "Não",
    },
    me: {
      title: "Meus dados",
      subtitle:
        "O que este sistema guarda sobre você, e o que você pode corrigir sozinho.",
      loadError: "Não foi possível ler seus dados agora.",
      identityTitle: "Identificação",
      name: "Nome",
      email: "E-mail",
      roles: "Cargos",
      since: "Cadastrado em",
      lastLogin: "Último acesso",
      permissions: "Permissões",
      accessTitle: "Acesso",
      activeSessions: "Sessões ativas",
      mfa: "Segundo fator",
      devices: "Aparelhos com aviso",
      workTitle: "Trabalho registrado",
      ordersCreated: "Pedidos lançados",
      registersOpened: "Caixas abertos",
      auditRows: "Atos na trilha",
      correctTitle: "Corrigir meu nome",
      correctBody:
        "Só o nome. O e-mail é o identificador de login: trocá-lo derruba a sessão e revoga links da conta, então ele passa pelo administrador, com segundo fator.",
      nameLabel: "Nome",
      nameHint: "Entre 2 e 100 caracteres.",
      saveName: "Corrigir nome",
      nameSaved:
        "Nome corrigido para “{{name}}”. O cabeçalho passa a exibi-lo no próximo acesso.",
      nameUnconfirmed:
        "O servidor respondeu, mas não confirmou o nome enviado. Confira o valor antes de tentar de novo.",
      exported: "Arquivo gerado com os seus dados.",
    },
    user: {
      export: "Exportar dados",
      anonymize: "Anonimizar",
      anonymizeTitle: "Anonimizar funcionário",
      anonymizeSubtitle: "Eliminação dos dados pessoais de {{name}}.",
      reasonWhy:
        "A anonimização é irreversível e tira a pessoa do ar. O motivo escrito fica na trilha junto de quem executou.",
      consequenceIdentity:
        "Nome e e-mail são substituídos por marcadores; a linha do usuário permanece, sem ninguém atrás dela.",
      consequenceSessions:
        "Sessões, aparelhos e segundo fator são apagados, e os links de conta pendentes são revogados.",
      consequenceAudit:
        "A trilha de auditoria fica: ela é a autoria de todo movimento de dinheiro registrado por esta pessoa.",
      consequenceIrreversible: "Não há como desfazer.",
    },
    courier: {
      export: "Exportar dados",
      anonymize: "Anonimizar",
      anonymizeTitle: "Anonimizar entregador",
      anonymizeSubtitle: "Eliminação dos dados pessoais de {{name}}.",
      reasonWhy:
        "O entregador não tem login neste sistema: quem executa é o restaurante, por um pedido que chegou por fora. O motivo escrito é o único registro de COMO o pedido chegou — “pediu por telefone hoje”, “pediu na saída do turno”.",
      consequenceIdentity:
        "Nome, telefone, documento, placa e anotações da equipe são substituídos por marcadores.",
      consequenceRuns: "Os links de corrida abertos são apagados.",
      consequenceDeliveries:
        "As entregas feitas ficam: são evidência de serviço prestado e de valor a receber.",
      consequenceIrreversible: "Não há como desfazer.",
    },
    /**
     * CADA RECUSA COM A SUA RAZÃO. Todas são resolvíveis — feche o caixa,
     * encerre a comanda, espere o entregador voltar —, e um "não foi possível"
     * genérico transformaria cada uma numa parede sem porta.
     */
    refusal: {
      confirmationMismatch:
        "A confirmação precisa repetir exatamente o nome do titular.",
      self: "Ninguém anonimiza a própria identidade: o registro do ato ficaria atribuído a quem o ato acabou de apagar. Peça a outro administrador.",
      legalHold:
        "Existe uma retenção legal ativa nesta conta. A anonimização só pode ocorrer depois que ela for liberada — e a recusa ficou registrada na trilha.",
      openCashRegister:
        "Esta pessoa tem {{total}} caixa(s) em aberto. Feche o caixa antes: a conferência de fechamento precisa do autor da abertura.",
      openOrders:
        "Esta pessoa tem {{total}} pedido(s) em aberto lançados por ela. Encerre ou transfira o atendimento antes.",
      deliveryInFlight:
        "Este entregador tem {{total}} entrega(s) em rota. Quem está com o pedido do cliente precisa continuar tendo nome até ele chegar.",
      awaitingReturn:
        "Este entregador entregou {{total}} pedido(s) e ainda não confirmou retorno. Feche o acerto do turno antes.",
      lostRace:
        "O cadastro mudou durante a anonimização e nada foi escrito. Tente novamente.",
      unconfirmed:
        "O servidor respondeu sem confirmar a anonimização. Recarregue e confira antes de repetir.",
      unknown: "Não foi possível concluir o pedido do titular.",
    },
    report: {
      title: "Anonimização concluída",
      subtitle: "Executada em {{at}}.",
      redacted:
        "{{resource}}: {{total}} registro(s) com o dado pessoal apagado.",
      deleted: "{{resource}}: {{total}} registro(s) excluído(s).",
      revoked: "{{resource}}: {{total}} registro(s) revogado(s).",
      remaindersTitle: "O que ficou, e por quê",
      remainder: "{{resource}}: {{total}} registro(s)",
    },
  },
};

export default ptBRPrivacy;
export type PrivacyResource = typeof ptBRPrivacy;
