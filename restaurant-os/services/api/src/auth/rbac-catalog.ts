/**
 * CATÁLOGO DE RBAC — a única fonte de verdade sobre "quais permissões existem"
 * e "que poder cada cargo de fábrica recebe".
 *
 * Este arquivo NASCEU de um recorte de `prisma/seed.ts`, e o motivo é de prova,
 * não de estética: enquanto o catálogo morava dentro do `main()` de um script
 * que só roda com banco em pé, era impossível escrever um teste que afirmasse
 * o que um cargo NÃO pode. A matriz negativa (`role-negative-authority.spec.ts`)
 * importa daqui, o seed importa daqui, e o provisionamento de tenant novo clona
 * os cargos do tenant-template — que também nasce daqui. Mudar o poder de um
 * cargo passa, obrigatoriamente, por este arquivo e pela matriz.
 *
 * REGRA: chave nova aqui exige (1) entrada no catálogo, (2) decisão explícita
 * em cada cargo de fábrica e (3) migração de dados para os tenants que já
 * existem — o catálogo descreve tenants NOVOS; os antigos só mudam por SQL.
 */
import { WAITER_FINANCIAL_PERMISSIONS } from './waiter-financial-boundary';

export type PermissionDefinition = {
  key: string;
  name: string;
  module: string;
};

export type SeedRoleDefinition = {
  key: string;
  name: string;
  description: string;
  permissions: readonly string[];
};

export const PERMISSION_CATALOG: readonly PermissionDefinition[] = [
  // System
  { key: 'system.access', name: 'Acessar sistema', module: 'system' },

  // Tenant / Branch
  { key: 'tenant.manage', name: 'Gerenciar empresa', module: 'tenant' },
  { key: 'branch.manage', name: 'Gerenciar filial', module: 'branch' },

  // Users
  { key: 'user.view', name: 'Visualizar usuários', module: 'user' },
  { key: 'user.manage', name: 'Gerenciar usuários', module: 'user' },

  // Roles
  { key: 'role.view', name: 'Visualizar perfis', module: 'role' },
  {
    key: 'role.manage',
    name: 'Gerenciar perfis e permissões',
    module: 'role',
  },

  // Floor map
  {
    key: 'floor_map.view',
    name: 'Visualizar mapa do salão',
    module: 'floor_map',
  },
  {
    key: 'floor_map.edit',
    name: 'Editar mapa do salão',
    module: 'floor_map',
  },

  // Tables
  { key: 'table.view', name: 'Visualizar mesas', module: 'table' },
  { key: 'table.manage', name: 'Gerenciar mesas', module: 'table' },
  { key: 'table.session.open', name: 'Abrir mesa', module: 'table' },
  { key: 'table.session.close', name: 'Fechar mesa', module: 'table' },
  { key: 'table.session.transfer', name: 'Transferir mesa', module: 'table' },
  { key: 'table.session.merge', name: 'Juntar mesas', module: 'table' },

  // Products
  { key: 'product.view', name: 'Visualizar produtos', module: 'product' },
  { key: 'product.manage', name: 'Gerenciar produtos', module: 'product' },
  { key: 'menu.manage', name: 'Gerenciar cardápio', module: 'menu' },

  // Orders
  { key: 'order.view', name: 'Visualizar pedidos', module: 'order' },
  { key: 'order.create', name: 'Criar pedido', module: 'order' },
  {
    key: 'order.item.add',
    name: 'Adicionar item ao pedido',
    module: 'order',
  },
  {
    key: 'order.item.cancel',
    name: 'Cancelar item do pedido',
    module: 'order',
  },
  {
    key: 'order.send_to_kitchen',
    name: 'Enviar pedido para cozinha/bar',
    module: 'order',
  },
  /**
   * "Avisar que está pronto" (readyToPickup do canal).
   *
   * Separada de `order.send_to_kitchen` de propósito: quem dá o PASSE é a
   * cozinha, e `order.send_to_kitchen` também é a permissão que ACEITA
   * pedido de canal — a cozinha não pode assumir o compromisso comercial da
   * loja. Sem esta chave própria, o sinal de pronto (obrigatório em TAKEOUT)
   * não tinha nenhum dono operacional: o KDS não podia disparar e a sacola
   * esperava no balcão sem o cliente ser chamado.
   */
  {
    key: 'order.notify_ready',
    name: 'Avisar o canal que o pedido está pronto',
    module: 'order',
  },

  // Delivery — ações separadas evitam que order.create conceda poderes de
  // configuração, despacho, baixa financeira ou retorno de entregador.
  { key: 'delivery.view', name: 'Visualizar delivery', module: 'delivery' },
  { key: 'delivery.create', name: 'Criar entrega', module: 'delivery' },
  { key: 'delivery.assign', name: 'Atribuir entrega', module: 'delivery' },
  {
    key: 'delivery.dispatch',
    name: 'Despachar e otimizar entregas',
    module: 'delivery',
  },
  {
    key: 'delivery.deliver',
    name: 'Confirmar entrega e recebimento',
    module: 'delivery',
  },
  {
    key: 'delivery.return',
    name: 'Confirmar retorno do entregador',
    module: 'delivery',
  },
  // Cancelar e decidir PERDER a venda — nao pode herdar de `delivery.deliver`,
  // que e de quem recebe dinheiro na porta. Ate esta chave existir, uma entrega
  // que o cliente desistiu nao tinha saida nenhuma: ficava em `stats.pending` e
  // em `awaitingSettlement` para sempre.
  {
    key: 'delivery.cancel',
    name: 'Cancelar entrega',
    module: 'delivery',
  },
  // Liberar a entrega SEM o codigo da porta (19/09/2026). Chave PROPRIA, e nao
  // `delivery.cancel`, porque as duas decisoes tem sinais opostos: cancelar
  // MATA a entrega — a mercadoria volta e a venda se perde —, enquanto liberar
  // deixa ela SEGUIR sem a prova de que o motoboy chegou na porta certa. Quem
  // pode desistir de uma venda nao necessariamente pode dispensar a prova, e
  // quem dispensa a prova (o atendente que esta no telefone com o cliente sem
  // bateria) nao precisa poder perder a venda. Reusar `delivery.cancel` aqui
  // faria a unica saida da entrega presa na rua custar a autoridade de jogar a
  // venda fora — e o operador escolheria a porta errada por nao ter a certa.
  {
    key: 'delivery.code.waive',
    name: 'Liberar entrega sem o código da porta',
    module: 'delivery',
  },
  {
    key: 'delivery.config.manage',
    name: 'Gerenciar configuração do delivery',
    module: 'delivery',
  },
  {
    key: 'delivery.courier.manage',
    name: 'Gerenciar entregadores',
    module: 'delivery',
  },
  // Onda 3 (Sob Demanda): contratar/cancelar entregador do PARCEIRO custa
  // dinheiro e mexe com a entrega de um cliente real — separada de
  // `delivery.dispatch`, que é de quem opera a frota própria.
  {
    key: 'delivery.manage',
    name: 'Gerenciar logística de terceiros (Sob Demanda)',
    module: 'delivery',
  },

  // Kitchen / Bar
  {
    key: 'kitchen.queue.view',
    name: 'Visualizar fila da cozinha',
    module: 'kitchen',
  },
  { key: 'kitchen.item.start', name: 'Iniciar preparo', module: 'kitchen' },
  {
    key: 'kitchen.item.ready',
    name: 'Marcar item como pronto',
    module: 'kitchen',
  },
  { key: 'bar.queue.view', name: 'Visualizar fila do bar', module: 'bar' },
  { key: 'bar.item.start', name: 'Iniciar preparo no bar', module: 'bar' },
  { key: 'bar.item.ready', name: 'Marcar bebida como pronta', module: 'bar' },

  // Bill / Cash
  { key: 'bill.view', name: 'Visualizar conta', module: 'bill' },
  { key: 'bill.request_payment', name: 'Solicitar conta', module: 'bill' },
  { key: 'bill.close', name: 'Fechar conta', module: 'bill' },
  { key: 'bill.discount.apply', name: 'Aplicar desconto', module: 'bill' },
  // AJUSTES DO PEDIDO (10/11/2026): o caixa desconta ate R$ 49,99; dali para
  // cima o gerente aprova na tela dele com o codigo do app. Mudar o servico
  // da mesa para outro percentual e trocar a taxa de entrega tambem sao do
  // gerente. Owner e manager recebem as tres pelo catalogo inteiro.
  { key: 'bill.discount.high', name: 'Aprovar desconto alto', module: 'bill' },
  {
    key: 'bill.service.adjust',
    name: 'Mudar o serviço da conta',
    module: 'bill',
  },
  {
    key: 'order.delivery_fee.override',
    name: 'Mudar a taxa de entrega',
    module: 'order',
  },
  {
    // O rótulo mudou junto com o escopo: esta chave deixou de abranger tudo que
    // se faz com dinheiro na conta. Quem for revisar a cortesia na tela de
    // Cargos precisa ler o que sobra aqui. A migração atualiza o nome no banco.
    key: 'bill.payment.register',
    name: 'Registrar pagamento recebido',
    module: 'bill',
  },
  /**
   * PERDOAR DINHEIRO É OUTRA AUTORIDADE — não é uma forma de receber.
   *
   * Cortesia liquida a conta sem que nada entre no caixa: é desconto de até
   * 100%, com outro nome. Ela vivia sob `bill.payment.register`, a chave que o
   * caixa usa para receber cartão — então um cargo que não podia dar
   * R$ 1,00 de desconto podia zerar uma conta de R$ 500,00, sem step-up e sem
   * segunda aprovação. Bastava a filial ligar `allowCourtesy`, o que qualquer
   * restaurante faz para tratar reclamação de mesa.
   *
   * A rota recebe o método no CORPO, então nenhum `@RequirePermissions`
   * estático decide sozinho: quem cobra esta chave é o
   * `BillPaymentAuthorityGuard`, no mesmo molde do movimento manual de caixa.
   */
  {
    key: 'bill.courtesy.apply',
    name: 'Conceder cortesia (perdoar a conta)',
    module: 'bill',
  },
  {
    key: 'bill.payment.reverse',
    name: 'Estornar ou reembolsar pagamento',
    module: 'bill',
  },
  {
    key: 'cash_register.view',
    name: 'Visualizar caixa',
    module: 'cash_register',
  },
  /**
   * SEGREGAÇÃO DE FUNÇÃO NO CAIXA — três chaves, não uma.
   *
   * Até 07/08/2026 `cash_register.manage` sozinha autorizava abrir, fechar,
   * reabrir, conferir, SANGRAR e AJUSTAR. Quem confere a gaveta era exatamente
   * quem tira dinheiro dela e quem reescreve o saldo esperado — o mesmo par de
   * mãos fecha o buraco que abriu, e a diferença de fechamento nunca aparece.
   *
   *   `cash_register.manage`   abrir / fechar / reabrir / conferir (vincular
   *                            pagamento, marcar conferido fora, ignorar,
   *                            guardar e liquidar carteira) e entrada de
   *                            dinheiro (`IN`).
   *   `cash_register.withdraw` TIRAR dinheiro da gaveta: `WITHDRAWAL`
   *                            (sangria), `OUT` (saída/despesa) e a retirada da
   *                            carteira da filial para o cofre. `OUT` entra
   *                            aqui de propósito: deixá-la em `manage` faria a
   *                            separação virar teatro — bastaria trocar o
   *                            rótulo do movimento para sacar do mesmo jeito.
   *   `cash_register.adjust`   `ADJUSTMENT`: reescrever o saldo esperado sem
   *                            que dinheiro nenhum se mova. É a chave que
   *                            transforma um furo em "conferido".
   *
   * DUAS DECISÕES SEPARADAS, PORQUE OS DOIS MUNDOS SÃO DIFERENTES:
   *
   *  1. TENANT QUE JÁ EXISTE — migração compatível, de propósito.
   *     `20260807230000_cash_register_duty_segregation` concede as duas chaves
   *     novas a TODO cargo que já tinha `manage`: ninguém perde poder no
   *     deploy, nenhuma operação para no meio do turno. Lá o ganho é a
   *     FACULDADE — o dono revoga `withdraw`/`adjust` de quem confere (tela de
   *     Cargos, `PUT /roles/:id/permissions`) sem perder o fechamento.
   *  2. TENANT NOVO — nasce na postura correta, sem depender de ninguém
   *     lembrar. O cargo `Caixa` de fábrica sai daqui SEM `adjust` (ver
   *     `SEED_ROLES` e `FACTORY_WITHHELD_PERMISSIONS`), porque conta que ainda
   *     não abriu a porta não tem turno para interromper. Faculdade que
   *     ninguém exerce não protege ninguém.
   *
   * A regra que as duas perseguem: quem fecha o caixa não reescreve o saldo
   * esperado; quem sangra não silencia a própria diferença.
   */
  {
    key: 'cash_register.manage',
    name: 'Abrir, fechar e conferir caixa',
    module: 'cash_register',
  },
  {
    key: 'cash_register.withdraw',
    name: 'Sangria e saída de dinheiro do caixa',
    module: 'cash_register',
  },
  {
    key: 'cash_register.adjust',
    name: 'Ajustar saldo esperado do caixa',
    module: 'cash_register',
  },
  { key: 'shift.view', name: 'Visualizar turnos', module: 'shift' },
  { key: 'shift.manage', name: 'Gerenciar turnos', module: 'shift' },

  // Inventory
  { key: 'inventory.view', name: 'Visualizar estoque', module: 'inventory' },
  { key: 'inventory.manage', name: 'Gerenciar estoque', module: 'inventory' },
  {
    key: 'supplier.manage',
    name: 'Gerenciar fornecedores',
    module: 'supplier',
  },

  // Customers / reservations
  { key: 'customer.view', name: 'Visualizar clientes', module: 'customer' },
  { key: 'customer.manage', name: 'Gerenciar clientes', module: 'customer' },
  {
    key: 'reservation.manage',
    name: 'Gerenciar reservas',
    module: 'reservation',
  },
  {
    key: 'waitlist.manage',
    name: 'Gerenciar fila de espera',
    module: 'waitlist',
  },

  // Settings
  {
    key: 'settings.view',
    name: 'Visualizar configurações da filial',
    module: 'settings',
  },
  {
    key: 'settings.manage',
    name: 'Gerenciar configurações da filial',
    module: 'settings',
  },

  // Reports
  { key: 'report.view', name: 'Visualizar relatórios', module: 'report' },
  { key: 'report.export', name: 'Exportar relatórios', module: 'report' },

  // Documents / impressão
  {
    key: 'document.view',
    name: 'Visualizar documentos',
    module: 'document',
  },
  { key: 'document.print', name: 'Imprimir documentos', module: 'document' },
  {
    key: 'document.reprint',
    name: 'Reimprimir documentos',
    module: 'document',
  },
  {
    key: 'document.print_kitchen',
    name: 'Imprimir comanda da cozinha',
    module: 'document',
  },
  {
    key: 'document.print_bar',
    name: 'Imprimir comanda do bar',
    module: 'document',
  },
  {
    key: 'document.print_bill',
    name: 'Imprimir conta / recibo',
    module: 'document',
  },
  {
    key: 'document.print_cash',
    name: 'Imprimir resumo de caixa',
    module: 'document',
  },
  {
    key: 'document.print_report',
    name: 'Imprimir relatório',
    module: 'document',
  },
  {
    key: 'document.print_purchase_order',
    name: 'Imprimir pedido de compra',
    module: 'document',
  },

  // Alerts
  { key: 'alert.view', name: 'Visualizar alertas', module: 'alert' },
  { key: 'alert.manage', name: 'Gerenciar alertas', module: 'alert' },

  // AI
  { key: 'ai.insight.view', name: 'Visualizar insights de IA', module: 'ai' },
  {
    key: 'ai.recommendation.apply',
    name: 'Aplicar recomendação de IA',
    module: 'ai',
  },

  // Audit
  { key: 'audit.view', name: 'Visualizar auditoria', module: 'audit' },
];

export const PERMISSION_KEYS: readonly string[] = PERMISSION_CATALOG.map(
  (permission) => permission.key,
);

export const SEED_ROLES: readonly SeedRoleDefinition[] = [
  {
    key: 'owner',
    name: 'Proprietário',
    description: 'Acesso total ao sistema.',
    permissions: PERMISSION_CATALOG.map((permission) => permission.key),
  },
  {
    key: 'manager',
    name: 'Gerente',
    description:
      'Gerencia operação, salão, equipe, produtos, caixa e relatórios.',
    permissions: PERMISSION_CATALOG.map((permission) => permission.key).filter(
      (key) => !['tenant.manage', 'role.manage'].includes(key),
    ),
  },
  {
    key: 'waiter',
    name: 'Garçom',
    description: 'Opera mesas, pedidos e atendimento.',
    permissions: [
      'system.access',
      'floor_map.view',
      'table.view',
      'table.manage',
      'table.session.open',
      'table.session.close',
      'table.session.transfer',
      'order.view',
      'order.create',
      'order.item.add',
      'order.item.cancel',
      'order.send_to_kitchen',
      'order.notify_ready',
      'delivery.view',
      'delivery.create',
      'product.view',
      'bill.view',
      'bill.request_payment',
      'customer.view',
      'document.view',
      'document.print',
      'document.print_bill',
    ],
  },
  {
    key: 'kitchen',
    name: 'Cozinha',
    description: 'Opera a fila da cozinha.',
    permissions: [
      'system.access',
      'kitchen.queue.view',
      'kitchen.item.start',
      'kitchen.item.ready',
      'order.view',
      // O passe do KDS dispara o readyToPickup do canal: quem produz é quem
      // sabe que ficou pronto.
      'order.notify_ready',
      'document.view',
      'document.print',
      'document.print_kitchen',
    ],
  },
  {
    key: 'bar',
    name: 'Bar',
    description: 'Opera a fila do bar.',
    permissions: [
      'system.access',
      'bar.queue.view',
      'bar.item.start',
      'bar.item.ready',
      'order.view',
      'order.notify_ready',
      'document.view',
      'document.print',
      'document.print_bar',
    ],
  },
  {
    key: 'cashier',
    name: 'Caixa',
    description: 'Fecha contas e registra pagamentos externos.',
    permissions: [
      'system.access',
      'table.session.close',
      'bill.view',
      'bill.request_payment',
      'bill.close',
      'bill.discount.apply',
      'bill.payment.register',
      // Quem já pode descontar deliberadamente também pode perdoar: a cortesia
      // é a mesma autoridade em grau máximo, e separá-las AQUI só criaria
      // atrito sem proteger ninguém. O corte que importa é o do garçom.
      'bill.courtesy.apply',
      'cash_register.view',
      'cash_register.manage',
      /**
       * SEGREGAÇÃO DE FUNÇÃO — a postura de fábrica, não a permissiva.
       *
       * `withdraw` FICA: sangria é ato rotineiro de quem opera a gaveta e ela
       * MOVE o saldo esperado junto com o dinheiro — a diferença de fechamento
       * continua honesta. Quem quiser a postura estrita (quem confere não tira)
       * revoga esta chave na tela de Cargos sem perder o fechamento, que é
       * exatamente a faculdade que a separação criou.
       *
       * `adjust` NÃO ENTRA: `ADJUSTMENT` não move dinheiro nenhum — reescreve o
       * que o sistema ESPERA encontrar na gaveta. É a chave que transforma um
       * furo em "conferido", a única cujo propósito inteiro é calar a diferença
       * que a conferência deveria acusar. Ela é supervisão (Dono e Gerente),
       * não operação. Sem ela o laço se quebra por PADRÃO: quem sangra não
       * silencia o próprio fechamento.
       *
       * Tenant que JÁ EXISTE não perde nada: a migração
       * `20260807230000_cash_register_duty_segregation` é compatível de
       * propósito e concede as duas chaves a todo cargo que tinha `manage`. As
       * duas decisões são separadas — compatibilidade para quem está no meio do
       * turno, postura correta para quem ainda não abriu a porta. A ponte entre
       * elas é `FACTORY_WITHHELD_PERMISSIONS`, logo abaixo: sem ela, a conta
       * nova herdaria o ajuste da conta-modelo e esta linha seria decorativa.
       */
      'cash_register.withdraw',
      'shift.view',
      'shift.manage',
      'table.view',
      'document.view',
      'document.print',
      'document.reprint',
      'document.print_bill',
      'document.print_cash',
    ],
  },
  {
    key: 'stock',
    name: 'Estoque',
    description: 'Gerencia estoque, fornecedores e compras.',
    permissions: [
      'system.access',
      'inventory.view',
      'inventory.manage',
      'supplier.manage',
      'product.view',
      'document.view',
      'document.print',
      'document.print_purchase_order',
    ],
  },
  {
    key: 'viewer',
    name: 'Visualizador',
    description: 'Somente visualização básica.',
    permissions: [
      'system.access',
      'floor_map.view',
      'table.view',
      'product.view',
      'bill.view',
      'ai.insight.view',
    ],
  },
];

/**
 * As permissões de fábrica de um cargo — a mesma lista que o seed grava.
 *
 * Lança em cargo desconhecido de propósito: um teste que erra o nome do cargo
 * passaria vazio (nenhuma permissão => "não pode nada") e viraria um verde
 * falso na matriz negativa.
 */
export function seedRolePermissionKeys(roleKey: string): readonly string[] {
  const role = SEED_ROLES.find((candidate) => candidate.key === roleKey);
  if (!role) {
    throw new Error(`Cargo de fábrica inexistente: ${roleKey}`);
  }
  return role.permissions;
}

/**
 * CHAVES QUE UM CARGO DE SISTEMA NÃO HERDA AO NASCER — a segunda metade da
 * postura de fábrica.
 *
 * `SEED_ROLES` só descreve um banco semeado do zero. Uma conta nova em
 * instalação viva NÃO passa por ele: `TenantsService` clona os cargos da
 * conta-modelo (o tenant mais antigo que tem cargos), que numa instalação de
 * produção é uma conta REAL — corrigida pela migração compatível e, portanto,
 * com `cash_register.adjust` no Caixa. Sem esta lista, tirar a chave do seed
 * não mudaria nada onde importa: a conta criada amanhã continuaria nascendo
 * com o defeito, herdado do molde.
 *
 * Chaves de autoridade cuja postura de fábrica é "não". O ajuste do Caixa
 * pode ser concedido depois; a separação financeira do Garçom também tem um
 * teto em runtime e exige um cargo financeiro separado. `rbac-catalog.spec.ts`
 * confere esta retenção contra `SEED_ROLES` nos dois sentidos.
 *
 * Retenção só se aplica a cargo de SISTEMA reconhecido pela chave. Cargo que o
 * dono criou (chave própria) clona integralmente: o que ele montou é decisão
 * dele, e mexer nisso seria o produto reescrevendo o RBAC do cliente.
 */
export const FACTORY_WITHHELD_PERMISSIONS: Readonly<
  Record<string, readonly string[]>
> = {
  cashier: ['cash_register.adjust'],
  // Conta-modelo antiga também não pode devolver recebimento ao garçom.
  waiter: WAITER_FINANCIAL_PERMISSIONS,
};

/** Chaves retidas para um cargo — vazio para quem não tem retenção declarada. */
export function factoryWithheldPermissionKeys(
  roleKey: string,
): readonly string[] {
  return FACTORY_WITHHELD_PERMISSIONS[roleKey] ?? [];
}

/** Todas as chaves retidas, sem repetição — o `IN` da consulta do clone. */
export const FACTORY_WITHHELD_PERMISSION_KEYS: readonly string[] = [
  ...new Set(Object.values(FACTORY_WITHHELD_PERMISSIONS).flat()),
];
