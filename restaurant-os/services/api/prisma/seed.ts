import 'dotenv/config';
import {
  AiInsightType,
  AiRecommendationStatus,
  AlertSeverity,
  AlertStatus,
  CashRegisterStatus,
  PrismaClient,
  ProductType,
  PurchaseOrderStatus,
  ReservationStatus,
  StationType,
  UnitOfMeasure,
  WaitlistStatus,
  WasteReason,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import {
  assertSafeResetTarget,
  effectiveResetHost,
  effectiveResetPort,
} from '../src/database/reset-target-gate';

/**
 * SEED DEMO — cria o tenant `demo` / filial `matriz` com contas de senha
 * conhecida e APAGA linhas (objetos do mapa da própria filial e movimentos de
 * caixa criados por seeds anteriores).
 *
 * Três exigências antes de qualquer escrita:
 *
 *   1. BANCO LOCAL. `NODE_ENV === 'production'` era a única defesa, e ela
 *      depende de alguém ter exportado a variável: um terminal apontado para o
 *      banco de produção com `NODE_ENV` em branco passava direto e ganhava um
 *      `admin@demo.com / admin123` dentro da base do cliente. Agora o
 *      julgamento é o mesmo gate de host EFETIVO dos scripts destrutivos.
 *   2. ALVO EXPLÍCITO. `demo` / `matriz` são constantes deste arquivo — o seed
 *      nunca procura "a primeira filial". O alvo é AFIRMADO no log.
 *   3. DRY-RUN por padrão. Sem `--execute` nada é escrito.
 *
 *   # ver o alvo (não escreve nada)
 *   pnpm --dir services/api exec tsx prisma/seed.ts
 *   # executar de verdade
 *   pnpm --dir services/api exec tsx prisma/seed.ts --execute
 *   # via prisma db seed
 *   pnpm --dir services/api exec prisma db seed -- --execute
 */

const SEED_TENANT_SLUG = 'demo';
const SEED_BRANCH_SLUG = 'matriz';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL não foi encontrada no .env');
}

if (
  process.env.NODE_ENV === 'production' &&
  process.env.ALLOW_DEMO_SEED !== 'true'
) {
  throw new Error(
    'Seed demo bloqueado em producao. Defina ALLOW_DEMO_SEED=true apenas se tiver certeza.',
  );
}

// Host EFETIVO (`?host=` vence o hostname). Remoto exige o token explícito.
assertSafeResetTarget(connectionString);

const EXECUTE = process.argv.slice(2).includes('--execute');

const adapter = new PrismaPg({
  connectionString,
});

const prisma = new PrismaClient({
  adapter,
});

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

async function main() {
  const host = effectiveResetHost(connectionString!);
  const port = effectiveResetPort(connectionString!);
  const database = decodeURIComponent(
    new URL(connectionString!).pathname.replace(/^\//, ''),
  );
  console.log(
    `[seed] escopo=tenant=${SEED_TENANT_SLUG} filial=${SEED_BRANCH_SLUG} ` +
      `banco=${database}@${host}${port ? `:${port}` : ''} ` +
      `modo=${EXECUTE ? 'EXECUTAR' : 'DRY-RUN'}`,
  );

  if (!EXECUTE) {
    console.log(
      '[seed] DRY-RUN: nada foi escrito. Este seed cria contas de senha conhecida ' +
        'e apaga objetos do mapa e movimentos de caixa marcados como "seed". ' +
        'Repita com --execute para aplicar.',
    );
    return;
  }

  console.log('Iniciando seed completo do Restaurant OS...');

  const passwordHash = await argon2.hash('admin123');

  /**
   * =========================
   * TENANT / BRANCH
   * =========================
   */

  const tenant = await prisma.tenant.upsert({
    where: { slug: 'demo' },
    update: {
      name: 'Restaurante Demo',
    },
    create: {
      name: 'Restaurante Demo',
      slug: 'demo',
    },
  });

  const branch = await prisma.branch.upsert({
    where: {
      tenantId_slug: {
        tenantId: tenant.id,
        slug: 'matriz',
      },
    },
    update: {
      name: 'Matriz',
      timezone: 'America/Sao_Paulo',
      currency: 'BRL',
    },
    create: {
      tenantId: tenant.id,
      name: 'Matriz',
      slug: 'matriz',
      timezone: 'America/Sao_Paulo',
      currency: 'BRL',
    },
  });

  /**
   * =========================
   * PERMISSIONS / ROLES
   * =========================
   */

  const permissions = [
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
    {
      key: 'bill.payment.register',
      name: 'Registrar pagamento externo',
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
    {
      key: 'cash_register.manage',
      name: 'Gerenciar caixa',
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

  const permissionRecords: Array<{ id: string; key: string }> = [];

  for (const permission of permissions) {
    const record = await prisma.permission.upsert({
      where: { key: permission.key },
      update: {
        name: permission.name,
        module: permission.module,
      },
      create: {
        key: permission.key,
        name: permission.name,
        module: permission.module,
      },
    });

    permissionRecords.push(record);
  }

  const roles = [
    {
      key: 'owner',
      name: 'Proprietário',
      description: 'Acesso total ao sistema.',
      permissions: permissions.map((permission) => permission.key),
    },
    {
      key: 'manager',
      name: 'Gerente',
      description:
        'Gerencia operação, salão, equipe, produtos, caixa e relatórios.',
      permissions: permissions
        .map((permission) => permission.key)
        .filter((key) => !['tenant.manage', 'role.manage'].includes(key)),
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
        'bill.close',
        'bill.payment.register',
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
        'cash_register.view',
        'cash_register.manage',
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

  const roleRecords: Record<string, { id: string; key: string }> = {};

  for (const role of roles) {
    const record = await prisma.role.upsert({
      where: {
        tenantId_key: {
          tenantId: tenant.id,
          key: role.key,
        },
      },
      update: {
        name: role.name,
        description: role.description,
        isSystem: true,
      },
      create: {
        tenantId: tenant.id,
        key: role.key,
        name: role.name,
        description: role.description,
        isSystem: true,
      },
    });

    roleRecords[role.key] = record;

    for (const permissionKey of role.permissions) {
      const permission = permissionRecords.find(
        (item) => item.key === permissionKey,
      );

      if (!permission) {
        continue;
      }

      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: record.id,
            permissionId: permission.id,
          },
        },
        update: {},
        create: {
          roleId: record.id,
          permissionId: permission.id,
        },
      });
    }
  }

  /**
   * =========================
   * USERS
   * =========================
   */

  const users = [
    {
      name: 'Administrador',
      email: 'admin@demo.com',
      password: 'admin123',
      roleKey: 'owner',
    },
    {
      name: 'Gerente Demo',
      email: 'gerente@demo.com',
      password: 'gerente123',
      roleKey: 'manager',
    },
    {
      name: 'Garçom Demo',
      email: 'garcom@demo.com',
      password: 'garcom123',
      roleKey: 'waiter',
    },
    {
      name: 'Cozinha Demo',
      email: 'cozinha@demo.com',
      password: 'cozinha123',
      roleKey: 'kitchen',
    },
    {
      name: 'Bar Demo',
      email: 'bar@demo.com',
      password: 'bar12345',
      roleKey: 'bar',
    },
    {
      name: 'Caixa Demo',
      email: 'caixa@demo.com',
      password: 'caixa123',
      roleKey: 'cashier',
    },
  ];

  for (const userInput of users) {
    const userPasswordHash = await argon2.hash(userInput.password);

    const user = await prisma.user.upsert({
      where: { email: userInput.email },
      update: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: userInput.name,
        passwordHash: userPasswordHash,
        passwordConfiguredAt: new Date(),
        status: 'ACTIVE',
      },
      create: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: userInput.name,
        email: userInput.email,
        passwordHash: userPasswordHash,
        passwordConfiguredAt: new Date(),
        status: 'ACTIVE',
      },
    });

    const role = roleRecords[userInput.roleKey];

    if (role) {
      await prisma.userRole.upsert({
        where: {
          userId_roleId: {
            userId: user.id,
            roleId: role.id,
          },
        },
        update: {},
        create: {
          tenantId: tenant.id,
          userId: user.id,
          roleId: role.id,
        },
      });
    }
  }

  const adminUser = await prisma.user.findUnique({
    where: { email: 'admin@demo.com' },
  });
  if (!adminUser) {
    throw new Error('Usuário administrador não foi criado pelo seed');
  }

  /**
   * =========================
   * KITCHEN / BAR STATIONS
   * =========================
   */

  const stationInputs = [
    { name: 'Cozinha Principal', type: StationType.KITCHEN, sortOrder: 1 },
    { name: 'Chapa', type: StationType.GRILL, sortOrder: 2 },
    { name: 'Bar', type: StationType.BAR, sortOrder: 3 },
    { name: 'Sobremesas', type: StationType.DESSERT, sortOrder: 4 },
    { name: 'Café', type: StationType.COFFEE, sortOrder: 5 },
  ];

  const stationRecords: Record<string, { id: string; name: string }> = {};

  for (const station of stationInputs) {
    const existing = await prisma.kitchenStation.findFirst({
      where: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: station.name,
      },
    });

    const record = existing
      ? await prisma.kitchenStation.update({
          where: { id: existing.id },
          data: {
            type: station.type,
            sortOrder: station.sortOrder,
            isActive: true,
          },
        })
      : await prisma.kitchenStation.create({
          data: {
            tenantId: tenant.id,
            branchId: branch.id,
            name: station.name,
            type: station.type,
            sortOrder: station.sortOrder,
            isActive: true,
          },
        });

    stationRecords[station.name] = record;
  }

  /**
   * =========================
   * CATEGORIES
   * =========================
   */

  const categoryInputs = [
    { name: 'Burgers', sortOrder: 1 },
    { name: 'Porções', sortOrder: 2 },
    { name: 'Bebidas', sortOrder: 3 },
    { name: 'Drinks', sortOrder: 4 },
    { name: 'Sobremesas', sortOrder: 5 },
    { name: 'Cafés', sortOrder: 6 },
  ];

  const categoryRecords: Record<string, { id: string; name: string }> = {};

  for (const category of categoryInputs) {
    const existing = await prisma.category.findFirst({
      where: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: category.name,
      },
    });

    const record = existing
      ? await prisma.category.update({
          where: { id: existing.id },
          data: {
            sortOrder: category.sortOrder,
            isActive: true,
          },
        })
      : await prisma.category.create({
          data: {
            tenantId: tenant.id,
            branchId: branch.id,
            name: category.name,
            sortOrder: category.sortOrder,
            isActive: true,
          },
        });

    categoryRecords[category.name] = record;
  }

  /**
   * =========================
   * MODIFIERS
   * =========================
   */

  const modifierGroups = [
    {
      name: 'Ponto da carne',
      description: 'Escolha obrigatória do ponto de preparo da carne.',
      minSelected: 1,
      maxSelected: 1,
      isRequired: true,
      modifiers: [
        { name: 'Mal passada', priceCents: 0 },
        { name: 'Ao ponto', priceCents: 0 },
        { name: 'Bem passada', priceCents: 0 },
      ],
    },
    {
      name: 'Adicionais Burger',
      description: 'Complementos opcionais cobrados por unidade.',
      minSelected: 0,
      maxSelected: 5,
      isRequired: false,
      modifiers: [
        { name: 'Bacon extra', priceCents: 600 },
        { name: 'Queijo extra', priceCents: 500 },
        { name: 'Ovo', priceCents: 400 },
        { name: 'Cebola caramelizada', priceCents: 450 },
      ],
    },
    {
      name: 'Gelo e limão',
      description: 'Preferências de serviço para bebidas.',
      minSelected: 0,
      maxSelected: 2,
      isRequired: false,
      modifiers: [
        { name: 'Com gelo', priceCents: 0 },
        { name: 'Sem gelo', priceCents: 0 },
        { name: 'Com limão', priceCents: 0 },
      ],
    },
  ];

  const modifierGroupRecords: Record<string, { id: string; name: string }> = {};

  for (const [groupIndex, group] of modifierGroups.entries()) {
    const existingGroup = await prisma.modifierGroup.findFirst({
      where: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: group.name,
      },
    });

    const groupRecord = existingGroup
      ? await prisma.modifierGroup.update({
          where: { id: existingGroup.id },
          data: {
            description: group.description,
            minSelected: group.minSelected,
            maxSelected: group.maxSelected,
            isRequired: group.isRequired,
            isActive: true,
            sortOrder: groupIndex + 1,
          },
        })
      : await prisma.modifierGroup.create({
          data: {
            tenantId: tenant.id,
            branchId: branch.id,
            name: group.name,
            description: group.description,
            minSelected: group.minSelected,
            maxSelected: group.maxSelected,
            isRequired: group.isRequired,
            isActive: true,
            sortOrder: groupIndex + 1,
          },
        });

    modifierGroupRecords[group.name] = groupRecord;

    for (const [index, modifier] of group.modifiers.entries()) {
      const existingModifier = await prisma.modifier.findFirst({
        where: {
          tenantId: tenant.id,
          branchId: branch.id,
          modifierGroupId: groupRecord.id,
          name: modifier.name,
        },
      });

      if (existingModifier) {
        await prisma.modifier.update({
          where: { id: existingModifier.id },
          data: {
            priceCents: modifier.priceCents,
            sortOrder: index + 1,
            isActive: true,
          },
        });
      } else {
        await prisma.modifier.create({
          data: {
            tenantId: tenant.id,
            branchId: branch.id,
            modifierGroupId: groupRecord.id,
            name: modifier.name,
            priceCents: modifier.priceCents,
            sortOrder: index + 1,
            isActive: true,
          },
        });
      }
    }
  }

  /**
   * =========================
   * PRODUCTS
   * =========================
   */

  const productInputs = [
    {
      name: 'Burger Artesanal',
      description:
        'Burger da casa com pão brioche, blend bovino, queijo e molho especial.',
      priceCents: 3490,
      costCents: 1550,
      categoryName: 'Burgers',
      stationName: 'Chapa',
      preparationTimeMinutes: 18,
      type: ProductType.SIMPLE,
      modifierGroups: ['Ponto da carne', 'Adicionais Burger'],
    },
    {
      name: 'Smash Duplo',
      description: 'Dois smash burgers, cheddar e molho da casa.',
      priceCents: 3890,
      costCents: 1680,
      categoryName: 'Burgers',
      stationName: 'Chapa',
      preparationTimeMinutes: 16,
      type: ProductType.SIMPLE,
      modifierGroups: ['Ponto da carne', 'Adicionais Burger'],
    },
    {
      name: 'Batata Trufada',
      description: 'Porção de batata com finalização trufada e parmesão.',
      priceCents: 2890,
      costCents: 920,
      categoryName: 'Porções',
      stationName: 'Cozinha Principal',
      preparationTimeMinutes: 12,
      type: ProductType.SIMPLE,
      modifierGroups: [],
    },
    {
      name: 'Água sem Gás',
      description: 'Garrafa 500ml.',
      priceCents: 600,
      costCents: 220,
      categoryName: 'Bebidas',
      stationName: 'Bar',
      preparationTimeMinutes: 2,
      type: ProductType.SIMPLE,
      modifierGroups: ['Gelo e limão'],
    },
    {
      name: 'Refrigerante Lata',
      description: 'Lata 350ml.',
      priceCents: 800,
      costCents: 350,
      categoryName: 'Bebidas',
      stationName: 'Bar',
      preparationTimeMinutes: 2,
      type: ProductType.SIMPLE,
      modifierGroups: ['Gelo e limão'],
    },
    {
      name: 'Drink Autoral',
      description: 'Drink especial da casa com cítrico e espuma aromática.',
      priceCents: 3200,
      costCents: 980,
      categoryName: 'Drinks',
      stationName: 'Bar',
      preparationTimeMinutes: 7,
      type: ProductType.SIMPLE,
      modifierGroups: ['Gelo e limão'],
    },
    {
      name: 'Pudim da Casa',
      description: 'Pudim cremoso com calda de caramelo.',
      priceCents: 1800,
      costCents: 520,
      categoryName: 'Sobremesas',
      stationName: 'Sobremesas',
      preparationTimeMinutes: 5,
      type: ProductType.SIMPLE,
      modifierGroups: [],
    },
    {
      name: 'Café Espresso',
      description: 'Café espresso curto.',
      priceCents: 700,
      costCents: 180,
      categoryName: 'Cafés',
      stationName: 'Café',
      preparationTimeMinutes: 3,
      type: ProductType.SIMPLE,
      modifierGroups: [],
    },
  ];

  const productRecords: Record<string, { id: string; name: string }> = {};

  for (const product of productInputs) {
    const existing = await prisma.product.findFirst({
      where: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: product.name,
      },
    });

    const category = categoryRecords[product.categoryName];
    const station = stationRecords[product.stationName];

    const record = existing
      ? await prisma.product.update({
          where: { id: existing.id },
          data: {
            categoryId: category?.id ?? null,
            kitchenStationId: station?.id ?? null,
            type: product.type,
            description: product.description,
            priceCents: product.priceCents,
            costCents: product.costCents,
            preparationTimeMinutes: product.preparationTimeMinutes,
            isActive: true,
            isAvailable: true,
          },
        })
      : await prisma.product.create({
          data: {
            tenantId: tenant.id,
            branchId: branch.id,
            categoryId: category?.id ?? null,
            kitchenStationId: station?.id ?? null,
            type: product.type,
            name: product.name,
            description: product.description,
            priceCents: product.priceCents,
            costCents: product.costCents,
            preparationTimeMinutes: product.preparationTimeMinutes,
            isActive: true,
            isAvailable: true,
          },
        });

    productRecords[product.name] = record;

    for (const [groupIndex, groupName] of product.modifierGroups.entries()) {
      const group = modifierGroupRecords[groupName];

      if (!group) {
        continue;
      }

      await prisma.productModifierGroup.upsert({
        where: {
          productId_modifierGroupId: {
            productId: record.id,
            modifierGroupId: group.id,
          },
        },
        update: {
          sortOrder: groupIndex + 1,
        },
        create: {
          // Escopo vindo do produto: a FK composta exige que o grupo pertenca
          // ao mesmo tenant e filial.
          tenantId: record.tenantId,
          branchId: record.branchId,
          productId: record.id,
          modifierGroupId: group.id,
          sortOrder: groupIndex + 1,
        },
      });
    }
  }

  /**
   * =========================
   * MENU VERSION
   * =========================
   */

  let menuVersion = await prisma.menuVersion.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      name: 'Cardápio Principal',
    },
  });

  if (menuVersion) {
    menuVersion = await prisma.menuVersion.update({
      where: { id: menuVersion.id },
      data: {
        isActive: true,
        description: 'Cardápio principal de demonstração.',
      },
    });
  } else {
    menuVersion = await prisma.menuVersion.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Cardápio Principal',
        description: 'Cardápio principal de demonstração.',
        isActive: true,
      },
    });
  }

  for (const product of Object.values(productRecords)) {
    await prisma.menuVersionProduct.upsert({
      where: {
        menuVersionId_productId: {
          menuVersionId: menuVersion.id,
          productId: product.id,
        },
      },
      update: {
        isAvailable: true,
      },
      create: {
        menuVersionId: menuVersion.id,
        productId: product.id,
        isAvailable: true,
      },
    });
  }

  /**
   * =========================
   * FLOOR MAP / TABLES
   * =========================
   */

  let floorMap = await prisma.floorMap.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      isActive: true,
    },
  });

  const floorMapData = {
    version: 1,
    width: 900,
    height: 620,
    theme: 'premium-operational',
    objects: Array.from({ length: 12 }).map((_, index) => ({
      id: `table_${String(index + 1).padStart(2, '0')}`,
      type: 'table',
      tableCode: String(index + 1).padStart(2, '0'),
      x: 80 + (index % 4) * 160,
      y: 100 + Math.floor(index / 4) * 140,
      width: 86,
      height: 86,
      rotation: 0,
      shape: index >= 8 ? 'rect' : 'round',
      capacity: index < 8 ? 4 : 6,
    })),
    fixedObjects: [
      {
        id: 'bar_main',
        type: 'bar',
        label: 'Bar',
        x: 40,
        y: 20,
        width: 300,
        height: 54,
      },
      {
        id: 'kitchen_main',
        type: 'kitchen',
        label: 'Cozinha',
        x: 560,
        y: 20,
        width: 260,
        height: 80,
      },
      {
        id: 'entrance_main',
        type: 'entrance',
        label: 'Entrada',
        x: 380,
        y: 560,
        width: 140,
        height: 40,
      },
    ],
  };

  if (floorMap) {
    floorMap = await prisma.floorMap.update({
      where: { id: floorMap.id },
      data: {
        name: 'Layout Principal',
        version: 1,
        isActive: true,
        data: floorMapData,
      },
    });
  } else {
    floorMap = await prisma.floorMap.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Layout Principal',
        version: 1,
        isActive: true,
        data: floorMapData,
      },
    });
  }

  let mainArea = await prisma.floorArea.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      floorMapId: floorMap.id,
      name: 'Salão Principal',
    },
  });

  if (mainArea) {
    mainArea = await prisma.floorArea.update({
      where: { id: mainArea.id },
      data: {
        description: 'Área principal de atendimento.',
        sortOrder: 1,
      },
    });
  } else {
    mainArea = await prisma.floorArea.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        floorMapId: floorMap.id,
        name: 'Salão Principal',
        description: 'Área principal de atendimento.',
        sortOrder: 1,
      },
    });
  }

  let loungeArea = await prisma.floorArea.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      floorMapId: floorMap.id,
      name: 'Lounge',
    },
  });

  if (loungeArea) {
    loungeArea = await prisma.floorArea.update({
      where: { id: loungeArea.id },
      data: {
        description: 'Área com mesas maiores e permanência maior.',
        sortOrder: 2,
      },
    });
  } else {
    loungeArea = await prisma.floorArea.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        floorMapId: floorMap.id,
        name: 'Lounge',
        description: 'Área com mesas maiores e permanência maior.',
        sortOrder: 2,
      },
    });
  }

  const tableRecords: Record<string, { id: string; code: string }> = {};

  for (let i = 1; i <= 12; i++) {
    const code = String(i).padStart(2, '0');

    const table = await prisma.restaurantTable.upsert({
      where: {
        branchId_code: {
          branchId: branch.id,
          code,
        },
      },
      update: {
        name: `Mesa ${i}`,
        capacity: i <= 8 ? 4 : 6,
        minCapacity: i <= 8 ? 1 : 2,
        floorAreaId: i <= 8 ? mainArea.id : loungeArea.id,
        sortOrder: i,
      },
      create: {
        tenantId: tenant.id,
        branchId: branch.id,
        floorAreaId: i <= 8 ? mainArea.id : loungeArea.id,
        code,
        name: `Mesa ${i}`,
        capacity: i <= 8 ? 4 : 6,
        minCapacity: i <= 8 ? 1 : 2,
        sortOrder: i,
      },
    });

    tableRecords[code] = table;
  }

  await prisma.floorObject.deleteMany({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      floorMapId: floorMap.id,
    },
  });

  for (let i = 1; i <= 12; i++) {
    const code = String(i).padStart(2, '0');
    const table = tableRecords[code];

    await prisma.floorObject.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        floorMapId: floorMap.id,
        tableId: table.id,
        type: 'table',
        label: `Mesa ${code}`,
        x: 80 + ((i - 1) % 4) * 160,
        y: 100 + Math.floor((i - 1) / 4) * 140,
        width: 86,
        height: 86,
        rotation: 0,
        zIndex: 10,
        metadata: {
          shape: i > 8 ? 'rect' : 'round',
          capacity: i <= 8 ? 4 : 6,
        },
      },
    });
  }

  const fixedObjects = [
    {
      type: 'bar',
      label: 'Bar',
      x: 40,
      y: 20,
      width: 300,
      height: 54,
      zIndex: 2,
    },
    {
      type: 'kitchen',
      label: 'Cozinha',
      x: 560,
      y: 20,
      width: 260,
      height: 80,
      zIndex: 2,
    },
    {
      type: 'cashier',
      label: 'Caixa',
      x: 40,
      y: 560,
      width: 160,
      height: 44,
      zIndex: 2,
    },
    {
      type: 'entrance',
      label: 'Entrada',
      x: 380,
      y: 560,
      width: 140,
      height: 40,
      zIndex: 2,
    },
  ];

  for (const object of fixedObjects) {
    await prisma.floorObject.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        floorMapId: floorMap.id,
        type: object.type,
        label: object.label,
        x: object.x,
        y: object.y,
        width: object.width,
        height: object.height,
        rotation: 0,
        zIndex: object.zIndex,
      },
    });
  }

  /**
   * =========================
   * INVENTORY / RECIPES
   * =========================
   */

  const ingredientInputs = [
    {
      name: 'Pão brioche',
      unit: UnitOfMeasure.UNIT,
      currentStock: '180',
      minimumStock: '60',
      averageCostCents: 180,
    },
    {
      name: 'Blend bovino 160g',
      unit: UnitOfMeasure.UNIT,
      currentStock: '120',
      minimumStock: '40',
      averageCostCents: 680,
    },
    {
      name: 'Queijo cheddar',
      unit: UnitOfMeasure.G,
      currentStock: '8000',
      minimumStock: '2500',
      averageCostCents: 4,
    },
    {
      name: 'Batata congelada',
      unit: UnitOfMeasure.KG,
      currentStock: '35',
      minimumStock: '10',
      averageCostCents: 890,
    },
    {
      name: 'Gin',
      unit: UnitOfMeasure.ML,
      currentStock: '5000',
      minimumStock: '1500',
      averageCostCents: 7,
    },
    {
      name: 'Limão',
      unit: UnitOfMeasure.UNIT,
      currentStock: '90',
      minimumStock: '30',
      averageCostCents: 120,
    },
    {
      name: 'Café em grãos',
      unit: UnitOfMeasure.G,
      currentStock: '3500',
      minimumStock: '1000',
      averageCostCents: 8,
    },
  ];

  const ingredientRecords: Record<string, { id: string; name: string }> = {};

  for (const ingredient of ingredientInputs) {
    const existing = await prisma.ingredient.findFirst({
      where: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: ingredient.name,
      },
    });

    const record = existing
      ? await prisma.ingredient.update({
          where: { id: existing.id },
          data: {
            unit: ingredient.unit,
            currentStock: ingredient.currentStock,
            minimumStock: ingredient.minimumStock,
            averageCostCents: ingredient.averageCostCents,
            isActive: true,
          },
        })
      : await prisma.ingredient.create({
          data: {
            tenantId: tenant.id,
            branchId: branch.id,
            name: ingredient.name,
            unit: ingredient.unit,
            currentStock: ingredient.currentStock,
            minimumStock: ingredient.minimumStock,
            averageCostCents: ingredient.averageCostCents,
            isActive: true,
          },
        });

    ingredientRecords[ingredient.name] = record;
  }

  const recipeInputs = [
    {
      productName: 'Burger Artesanal',
      instructions: 'Montar pão, molho, blend, cheddar e finalizar na chapa.',
      items: [
        { ingredientName: 'Pão brioche', quantity: '1' },
        { ingredientName: 'Blend bovino 160g', quantity: '1' },
        { ingredientName: 'Queijo cheddar', quantity: '40' },
      ],
    },
    {
      productName: 'Smash Duplo',
      instructions: 'Preparar dois discos smash, cheddar e montar com molho.',
      items: [
        { ingredientName: 'Pão brioche', quantity: '1' },
        { ingredientName: 'Blend bovino 160g', quantity: '2' },
        { ingredientName: 'Queijo cheddar', quantity: '60' },
      ],
    },
    {
      productName: 'Batata Trufada',
      instructions: 'Fritar batata e finalizar com azeite trufado e parmesão.',
      items: [{ ingredientName: 'Batata congelada', quantity: '0.35' }],
    },
    {
      productName: 'Drink Autoral',
      instructions: 'Preparar na coqueteleira, finalizar com espuma cítrica.',
      items: [
        { ingredientName: 'Gin', quantity: '50' },
        { ingredientName: 'Limão', quantity: '1' },
      ],
    },
    {
      productName: 'Café Espresso',
      instructions: 'Moer e extrair espresso curto.',
      items: [{ ingredientName: 'Café em grãos', quantity: '18' }],
    },
  ];

  for (const recipeInput of recipeInputs) {
    const product = productRecords[recipeInput.productName];

    if (!product) {
      continue;
    }

    const recipe = await prisma.recipe.upsert({
      where: { productId: product.id },
      update: {
        instructions: recipeInput.instructions,
      },
      create: {
        tenantId: tenant.id,
        branchId: branch.id,
        productId: product.id,
        instructions: recipeInput.instructions,
      },
    });

    for (const item of recipeInput.items) {
      const ingredient = ingredientRecords[item.ingredientName];

      if (!ingredient) {
        continue;
      }

      await prisma.recipeItem.upsert({
        where: {
          recipeId_ingredientId: {
            recipeId: recipe.id,
            ingredientId: ingredient.id,
          },
        },
        update: {
          quantity: item.quantity,
        },
        create: {
          tenantId: tenant.id,
          branchId: branch.id,
          recipeId: recipe.id,
          ingredientId: ingredient.id,
          quantity: item.quantity,
        },
      });
    }
  }

  /**
   * =========================
   * SUPPLIERS / PURCHASE / WASTE
   * =========================
   */

  let supplier = await prisma.supplier.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      name: 'Fornecedor Demo',
    },
  });

  if (supplier) {
    supplier = await prisma.supplier.update({
      where: { id: supplier.id },
      data: {
        phone: '(15) 99999-0000',
        email: 'fornecedor@demo.com',
        isActive: true,
      },
    });
  } else {
    supplier = await prisma.supplier.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Fornecedor Demo',
        phone: '(15) 99999-0000',
        email: 'fornecedor@demo.com',
        notes: 'Fornecedor inicial para demonstração.',
        isActive: true,
      },
    });
  }

  const existingPurchaseOrder = await prisma.purchaseOrder.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      supplierId: supplier.id,
      notes: 'Compra inicial do seed.',
    },
  });

  if (!existingPurchaseOrder) {
    const purchaseOrder = await prisma.purchaseOrder.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        supplierId: supplier.id,
        status: PurchaseOrderStatus.RECEIVED,
        receivedAt: new Date(),
        totalCents: 185000,
        notes: 'Compra inicial do seed.',
        createdBy: 'seed',
      },
    });

    const brioche = ingredientRecords['Pão brioche'];
    const blend = ingredientRecords['Blend bovino 160g'];
    const batata = ingredientRecords['Batata congelada'];

    if (brioche) {
      await prisma.purchaseOrderItem.create({
        data: {
          purchaseOrderId: purchaseOrder.id,
          ingredientId: brioche.id,
          quantity: '180',
          receivedQuantity: '180',
          unitCostCents: 180,
          totalCents: 32400,
        },
      });
    }

    if (blend) {
      await prisma.purchaseOrderItem.create({
        data: {
          purchaseOrderId: purchaseOrder.id,
          ingredientId: blend.id,
          quantity: '120',
          receivedQuantity: '120',
          unitCostCents: 680,
          totalCents: 81600,
        },
      });
    }

    if (batata) {
      await prisma.purchaseOrderItem.create({
        data: {
          purchaseOrderId: purchaseOrder.id,
          ingredientId: batata.id,
          quantity: '35',
          receivedQuantity: '35',
          unitCostCents: 890,
          totalCents: 31150,
        },
      });
    }
  }

  const existingWasteRecord = await prisma.wasteRecord.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      note: 'Registro inicial de perda para demonstração.',
    },
  });

  if (!existingWasteRecord && ingredientRecords['Limão']) {
    await prisma.wasteRecord.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        ingredientId: ingredientRecords['Limão'].id,
        quantity: '3',
        reason: WasteReason.DAMAGED,
        note: 'Registro inicial de perda para demonstração.',
        costCents: 360,
        createdBy: 'seed',
      },
    });
  }

  /**
   * =========================
   * CUSTOMERS / RESERVATIONS / WAITLIST
   * =========================
   */

  let customer = await prisma.customer.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      phone: '(15) 98888-0001',
    },
  });

  if (customer) {
    customer = await prisma.customer.update({
      where: { id: customer.id },
      data: {
        name: 'Cliente Recorrente Demo',
        email: 'cliente@demo.com',
        preferences: {
          favoriteTable: '04',
          notes: ['Prefere lugar próximo ao bar', 'Gosta de drink cítrico'],
        },
        privacyConsentAt: new Date(),
      },
    });
  } else {
    customer = await prisma.customer.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Cliente Recorrente Demo',
        phone: '(15) 98888-0001',
        email: 'cliente@demo.com',
        preferences: {
          favoriteTable: '04',
          notes: ['Prefere lugar próximo ao bar', 'Gosta de drink cítrico'],
        },
        privacyConsentAt: new Date(),
      },
    });
  }

  const existingCustomerNote = await prisma.customerNote.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      customerId: customer.id,
      note: 'Cliente costuma pedir Drink Autoral.',
    },
  });

  if (!existingCustomerNote) {
    await prisma.customerNote.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        customerId: customer.id,
        note: 'Cliente costuma pedir Drink Autoral.',
        isImportant: true,
        createdBy: 'seed',
      },
    });
  }

  const reservationExists = await prisma.reservation.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      customerId: customer.id,
      status: ReservationStatus.CONFIRMED,
    },
  });

  if (!reservationExists) {
    await prisma.reservation.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        customerId: customer.id,
        tableId: tableRecords['04']?.id,
        name: customer.name,
        phone: customer.phone,
        partySize: 4,
        status: ReservationStatus.CONFIRMED,
        startsAt: addDays(new Date(), 1),
        endsAt: addDays(new Date(), 1),
        notes: 'Reserva demo gerada pelo seed.',
      },
    });
  }

  const waitlistExists = await prisma.waitlistEntry.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      phone: '(15) 97777-0002',
      status: WaitlistStatus.WAITING,
    },
  });

  if (!waitlistExists) {
    await prisma.waitlistEntry.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Grupo em Espera Demo',
        phone: '(15) 97777-0002',
        partySize: 6,
        status: WaitlistStatus.WAITING,
        quotedWaitMinutes: 25,
        notes: 'Entrada de fila de espera para demonstração.',
      },
    });
  }

  /**
   * =========================
   * CASH REGISTER / SHIFT
   * =========================
   */

  let cashRegister = await prisma.cashRegister.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      name: 'Caixa Principal',
    },
  });

  if (cashRegister) {
    cashRegister = await prisma.cashRegister.update({
      where: { id: cashRegister.id },
      data: {
        status: CashRegisterStatus.CLOSED,
        openingAmountCents: 20000,
        closingAmountCents: 20000,
        expectedCashCents: 20000,
        differenceCents: 0,
        openedBy: adminUser.id,
        closedBy: adminUser.id,
        openedAt: new Date('2026-06-09T10:00:00-03:00'),
        closedAt: new Date('2026-06-09T18:00:00-03:00'),
        note: 'Caixa de demonstração conferido.',
      },
    });
  } else {
    cashRegister = await prisma.cashRegister.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Caixa Principal',
        status: CashRegisterStatus.CLOSED,
        openingAmountCents: 20000,
        closingAmountCents: 20000,
        expectedCashCents: 20000,
        differenceCents: 0,
        openedBy: adminUser.id,
        closedBy: adminUser.id,
        openedAt: new Date('2026-06-09T10:00:00-03:00'),
        closedAt: new Date('2026-06-09T18:00:00-03:00'),
        note: 'Caixa de demonstração conferido.',
      },
    });
  }

  await prisma.cashMovement.deleteMany({
    where: {
      cashRegisterId: cashRegister.id,
      createdBy: 'seed',
    },
  });
  await prisma.cashMovement.createMany({
    data: [
      {
        tenantId: tenant.id,
        branchId: branch.id,
        cashRegisterId: cashRegister.id,
        type: 'OPENING',
        amountCents: 20000,
        reason: 'Abertura do caixa',
        createdBy: 'seed',
        createdAt: new Date('2026-06-09T10:00:00-03:00'),
      },
      {
        tenantId: tenant.id,
        branchId: branch.id,
        cashRegisterId: cashRegister.id,
        type: 'CLOSING',
        amountCents: 20000,
        reason: 'Fechamento do caixa',
        createdBy: 'seed',
        createdAt: new Date('2026-06-09T18:00:00-03:00'),
      },
    ],
  });

  const shiftExists = await prisma.shift.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      name: 'Turno Demo',
    },
  });

  if (!shiftExists) {
    await prisma.shift.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Turno Demo',
        status: 'CLOSED',
        openedBy: adminUser.id,
        closedBy: adminUser.id,
        openedAt: new Date('2026-06-09T09:45:00-03:00'),
        closedAt: new Date('2026-06-09T18:10:00-03:00'),
        note: 'Turno de demonstração concluído.',
      },
    });
  } else {
    await prisma.shift.update({
      where: { id: shiftExists.id },
      data: {
        status: 'CLOSED',
        openedBy: adminUser.id,
        closedBy: adminUser.id,
        openedAt: new Date('2026-06-09T09:45:00-03:00'),
        closedAt: new Date('2026-06-09T18:10:00-03:00'),
        note: 'Turno de demonstração concluído.',
      },
    });
  }

  /**
   * =========================
   * AI / ALERTS / NOTIFICATIONS / AUDIT
   * =========================
   */

  const insightExists = await prisma.aiInsight.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      type: AiInsightType.DAILY_SUMMARY,
      title: 'Resumo operacional demo',
    },
  });

  if (!insightExists) {
    await prisma.aiInsight.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        type: AiInsightType.DAILY_SUMMARY,
        title: 'Resumo operacional demo',
        summary:
          'Seed inicial criado. O sistema está preparado para mapa, pedidos, cozinha, caixa, estoque e IA operacional.',
        data: {
          expectedFlow: [
            'abrir mesa',
            'lançar pedido',
            'enviar para cozinha/bar',
            'preparar',
            'entregar',
            'fechar conta',
          ],
        },
        confidence: '0.9200',
      },
    });
  }

  const recommendationExists = await prisma.aiRecommendation.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      title: 'Sugestão demo de upsell',
    },
  });

  if (!recommendationExists) {
    await prisma.aiRecommendation.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        type: AiInsightType.UPSELL,
        title: 'Sugestão demo de upsell',
        description:
          'Quando o cliente pedir Burger Artesanal, sugerir Batata Trufada ou Drink Autoral para aumentar ticket médio.',
        actionKey: 'SUGGEST_UPSELL',
        actionData: {
          triggerProduct: 'Burger Artesanal',
          suggestions: ['Batata Trufada', 'Drink Autoral'],
        },
        status: AiRecommendationStatus.PENDING,
        confidence: '0.8700',
      },
    });
  }

  const forecastExists = await prisma.aiForecast.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      targetType: 'ingredient',
      targetId: ingredientRecords['Pão brioche']?.id,
    },
  });

  if (!forecastExists && ingredientRecords['Pão brioche']) {
    await prisma.aiForecast.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        targetType: 'ingredient',
        targetId: ingredientRecords['Pão brioche'].id,
        startsAt: new Date(),
        endsAt: addDays(new Date(), 7),
        prediction: {
          expectedConsumption: 95,
          risk: 'low',
          recommendation: 'Estoque suficiente para os próximos dias.',
        },
        confidence: '0.8100',
      },
    });
  }

  const alertExists = await prisma.operationalAlert.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      title: 'Alerta demo de mesa sem atendimento',
    },
  });

  if (!alertExists) {
    await prisma.operationalAlert.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        severity: AlertSeverity.WARNING,
        status: AlertStatus.OPEN,
        type: 'TABLE_WAITING_SERVICE',
        title: 'Alerta demo de mesa sem atendimento',
        message:
          'Exemplo de alerta operacional: uma mesa pode ser sinalizada caso fique muito tempo sem interação.',
        entity: 'RestaurantTable',
        entityId: tableRecords['08']?.id,
        metadata: {
          tableCode: '08',
          satisfactionRisk: 62,
        },
      },
    });
  }

  if (adminUser) {
    const notificationExists = await prisma.notification.findFirst({
      where: {
        tenantId: tenant.id,
        branchId: branch.id,
        userId: adminUser.id,
        title: 'Bem-vindo ao Restaurant OS',
      },
    });

    if (!notificationExists) {
      await prisma.notification.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          userId: adminUser.id,
          title: 'Bem-vindo ao Restaurant OS',
          message:
            'Base inicial criada com sucesso: usuários, permissões, mapa, produtos, estoque e IA demo.',
          metadata: {
            source: 'seed',
          },
        },
      });
    }
  }

  const auditExists = await prisma.auditLog.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      action: 'seed.completed',
      entity: 'System',
    },
  });

  if (!auditExists) {
    await prisma.auditLog.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        userId: adminUser?.id,
        action: 'seed.completed',
        entity: 'System',
        entityId: tenant.id,
        after: {
          tenant: tenant.name,
          branch: branch.name,
          products: Object.keys(productRecords).length,
          tables: Object.keys(tableRecords).length,
        },
        metadata: {
          version: 1,
          source: 'prisma/seed.ts',
        },
      },
    });
  }

  console.log('');
  console.log('Seed completo concluído.');
  console.log('');
  console.log('Acessos demo:');
  console.log('admin@demo.com / admin123');
  console.log('gerente@demo.com / gerente123');
  console.log('garcom@demo.com / garcom123');
  console.log('cozinha@demo.com / cozinha123');
  console.log('bar@demo.com / bar12345');
  console.log('caixa@demo.com / caixa123');
  console.log('');
  console.log('Dados criados:');
  console.log('- Tenant e filial');
  console.log('- Usuários');
  console.log('- Roles e permissões');
  console.log('- Estações de cozinha/bar');
  console.log('- Categorias, produtos, adicionais e cardápio');
  console.log('- Mapa, áreas, mesas e objetos visuais');
  console.log('- Ingredientes, fichas técnicas, fornecedor, compra e perda');
  console.log('- Cliente, reserva e fila de espera');
  console.log('- Caixa e turno');
  console.log('- IA demo, alerta, notificação e auditoria');
}

main()
  .catch((error) => {
    console.error('');
    console.error('Erro ao executar seed:');
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
