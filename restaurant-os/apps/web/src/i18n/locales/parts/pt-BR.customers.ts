/*
 * Parte "customers" do catalogo pt-BR.
 *
 * Vive fora do nucleo porque so aparece atras de uma unica fronteira lazy,
 * a rota de Clientes (`/app/customers`): nenhum `t("customers.")` existe
 * fora de `components/customers/`. Quem carrega a rota carrega a parte
 * junto (`withLocalePart("customers")`), entao ninguem renderiza chave crua.
 *
 * Saiu do nucleo em 03/09/2026 junto com `cash` e `admin`, quando o chunk
 * base passou dos 70 KiB gzip do gate de bundle (ver
 * `pt-BR.cash.ts`).
 */
const ptBRCustomers = {
  customers: {
    kicker: "Pessoas",
    title: "Clientes",
    subtitle:
      "Quem é o cliente, quando veio e o que prefere — tudo em um lugar.",
    brandScope: "Quem já pediu em {{name}} pelo link ou no balcão.",
    newCustomer: "Novo cliente",
    noAccessTitle: "Sem acesso aos clientes",
    noAccessText: "Você não tem permissão para visualizar a base de clientes.",
    metricRegistered: "Cadastrados",
    metricRecentVisit: "Visita recente (30d)",
    metricAvgTicket: "Ticket médio",
    searchPlaceholder: "Buscar por nome, telefone ou email",
    loading: "Carregando clientes…",
    emptyTitle: "Nenhum cliente encontrado",
    emptySearchHint: "Tente outro termo de busca.",
    emptyCreateHint:
      "Crie clientes para acompanhar histórico, reservas e preferências.",
    noContact: "Sem contato",
    noVisit: "Sem visita",
    selectTitle: "Selecione um cliente",
    selectHint: "Escolha um cliente na lista para ver o histórico.",
    errors: {
      duplicate: "Possível cliente duplicado.",
      save: "Erro ao salvar cliente.",
    },
    detail: {
      edit: "Editar",
      visits: "Visitas",
      totalSpent: "Total gasto",
      lastVisit: "Última visita",
      never: "Nunca",
      reservations: "Reservas",
      favoriteTable: "Mesa preferida",
    },
    // Direitos do titular (LGPD art. 18) — 29/08/2026.
    privacy: {
      export: "Exportar dados",
      exporting: "Preparando...",
      erase: "Apagar cliente",
      eraseTitle: "Eliminar os dados deste cliente",
      eraseSubtitle:
        "Esta ação é definitiva e atende a um pedido de {{name}} sobre os próprios dados.",
      eraseConfirm: "Eliminar definitivamente",
      consequenceProfile:
        "O cadastro (nome, telefone, e-mail e nascimento) é apagado do banco.",
      consequenceNotes:
        "As anotações da equipe sobre esta pessoa são apagadas.",
      consequenceReservations:
        "O nome e o telefone guardados em reservas e fila de espera são substituídos.",
      consequenceFiscal:
        "Contas fechadas e pedidos com pagamento permanecem por obrigação fiscal, sem vínculo com a pessoa.",
      confirmLabel: "Confirmação",
      confirmHint: "Digite exatamente: {{name}}",
      reasonLabel: "Motivo do pedido",
      reasonHint:
        "Fica registrado na trilha de auditoria. Mínimo de 10 caracteres.",
      doneTitle: "Dados eliminados",
      doneSubtitle: "Guarde este resumo para responder ao titular.",
      doneClose: "Entendi",
      deletedRow: "{{resource}}: {{count}} registro(s) apagado(s).",
      redactedRow:
        "{{resource}}: {{count}} registro(s) com os dados removidos.",
      remaindersTitle: "O que permanece, e por quê",
      remainderCount: "{{resource}} — {{count}} registro(s)",
      remainderClearsAt: "Sai automaticamente até {{date}}.",
      // O ESCOPO POR FILIAL, dito em vez de assumido (02/09/2026).
      // Sem esta frase o operador respondia "pronto, apagamos" sem saber que a
      // unidade ao lado continuava com tudo.
      elsewhereTitle: "Fora desta filial",
      elsewhereCustomers:
        "Cadastros da mesma pessoa em outras filiais: {{count}}.",
      elsewhereRecords:
        "Outros registros ligados a este telefone fora desta filial: {{count}}.",
      // O ARQUIVO DA EXPORTAÇÃO — 02/09/2026.
      // Ele sai em texto claro para o disco do operador e contém tudo: nome,
      // telefone, anotações internas da equipe, endereços e coordenadas. Não há
      // cifragem porque não há primitiva pronta nesta base sem dependência nova;
      // o que existe é o aviso e o prazo, escritos no arquivo e na tela.
      exportWarningTitle: "Arquivo com dados pessoais, sem senha",
      exportWarning:
        "O arquivo baixado está em texto claro e contém tudo o que o sistema guarda sobre esta pessoa. Entregue-o ao titular por um canal que você confie e apague a cópia do computador depois.",
      exportExpiresAt: "Válido até {{date}} — depois disso, gere um novo.",
    },
    notes: {
      kicker: "Notas e preferências",
      placeholder: "Ex: prefere mesa na janela, alergia a camarão…",
      markImportant: "Marcar como importante",
      empty: "Sem notas ainda.",
      saveError: "Não foi possível salvar a nota. Tente novamente.",
    },
    visits: {
      kicker: "Visitas recentes",
      empty: "Nenhuma visita registrada.",
      table: "Mesa {{code}}",
      session: "Sessão",
      peopleUnit: "pessoa(s)",
      orders_one: "{{count}} pedido",
      orders_other: "{{count}} pedidos",
    },
    dialog: {
      editTitle: "Editar cliente",
      subtitle: "Identificação, contato e preferências do cliente",
      cancel: "Cancelar",
      createAnyway: "Criar mesmo assim",
      save: "Salvar",
      create: "Criar cliente",
      name: "Nome*",
      namePlaceholder: "Nome do cliente",
      phone: "Telefone",
      email: "Email",
      birthDate: "Nascimento",
      initialNote: "Nota inicial",
      initialNotePlaceholder: "Preferência, observação… (opcional)",
      duplicateHint: "Clique em salvar novamente para criar mesmo assim.",
    },
  },
} as const;

export default ptBRCustomers;
export type PtBRCustomersResource = typeof ptBRCustomers;
