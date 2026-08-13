import { randomUUID } from 'node:crypto';
import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OrderStatus } from '@prisma/client';
import {
  createOfflineAllowlist,
  createOfflineQueue,
  hasOnlyKeys,
  isPositiveQuantity,
  isRecord,
  isSafeId,
  isSafeText,
  type OfflineMutationSpec,
  type OfflineQueue,
  type OfflineSyncScope,
  type OfflineTransport,
} from '@restaurant-os/offline-sync';
import type { JwtPayload } from '../auth/auth.types';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { BillsController } from '../bills/bills.controller';
import { CashMovementAuthorityGuard } from '../cash-registers/cash-movement-authority.guard';
import { CashRegistersController } from '../cash-registers/cash-registers.controller';
import { DeliveryController } from '../delivery/delivery.controller';
import { PublicOrderInboxController } from '../public-store/public-order-inbox.controller';
import { defineTenantIntegrationTest } from '../testing/tenant-integration-harness';
import { createJourneyWorld, type JourneyWorld } from './journey-harness';

jest.setTimeout(240_000);

/**
 * G2 §9.6 — DIMENSÕES RESTANTES DA MATRIZ aplicáveis a backend, exercidas
 * contra o MESMO mundo da jornada (serviços reais + afirmador banco/journal):
 *
 * 1. OFFLINE/RECONEXÃO — a fila offline do garçom usando o kernel REAL
 *    (`@restaurant-os/offline-sync`, o mesmo de apps/web) com uma allowlist
 *    que espelha a do waiter (apps/web/src/waiter/offline-queue-schema.ts) e
 *    um transporte que reproduz a borda HTTP de verdade: cada replay passa
 *    pelo `IdempotencyService.run` com o MESMO escopo/chave que o
 *    `HttpIdempotencyInterceptor` usaria, e cai nos serviços reais.
 *
 * 2. TIMEOUT/RETRY — resposta perdida DEPOIS do efeito (replay com a mesma
 *    chave devolve o resultado gravado, zero duplicata) e 4xx transitório
 *    (429) que re-tenta sozinho com backoff, sem virar dead-letter.
 *
 * 3. ESTADOS DE ERRO — recusa PERMANENTE (o mundo mudou enquanto o garçom
 *    estava offline) vira dead-letter explicável com status preservado, e o
 *    banco não ganha efeito nenhum.
 *
 * 4. PERMISSÃO INSUFICIENTE — o `PermissionGuard` de PRODUÇÃO roda contra os
 *    handlers REAIS dos controllers de dinheiro, com usuários reais e cargos
 *    reais do mundo: quem não tem o papel leva 403 limpo ANTES de qualquer
 *    serviço; quem tem, passa. A prova é de RBAC, não de catálogo: o mesmo
 *    caixa que passa no recebimento é recusado no despacho de entrega.
 *
 * As dimensões de UI da matriz (pt-BR/en-US, light/dark) NÃO moram aqui — ver
 * a seção "FORA DO ALCANCE DESTE HARNESS" em journey-harness.ts.
 */

// ---------------------------------------------------------------------------
// localStorage de memória: o kernel persiste a fila como o navegador faria.
// ---------------------------------------------------------------------------

class MemoryStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.has(key) ? this.values.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, String(value));
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  clear(): void {
    this.values.clear();
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  get length(): number {
    return this.values.size;
  }
}

// ---------------------------------------------------------------------------
// Allowlist do garçom — espelho fiel do subconjunto usado aqui, com os MESMOS
// paths ancorados e validação de corpo de apps/web/src/waiter/offline-queue-
// schema.ts. Dinheiro/fiscal ficam fora por construção.
// ---------------------------------------------------------------------------

const waiterAllowlist = createOfflineAllowlist<
  'order_add_item' | 'order_send',
  'order'
>([
  {
    operation: 'order_add_item',
    labelKey: 'waiter.offline.addItem',
    resource: 'order',
    method: 'POST',
    path: /^\/orders\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/items$/,
    isValidBody: (body) =>
      isRecord(body) &&
      hasOnlyKeys(body, ['productId', 'quantity', 'notes']) &&
      isSafeId(body.productId) &&
      isPositiveQuantity(body.quantity) &&
      isSafeText(body.notes, { optional: true }),
  },
  {
    operation: 'order_send',
    labelKey: 'waiter.offline.sendOrder',
    resource: 'order',
    method: 'PATCH',
    path: /^\/orders\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/send$/,
    isValidBody: (body) =>
      isRecord(body) && hasOnlyKeys(body, ['note']) && isSafeText(body.note),
  },
]);

type TransportMode = 'online' | 'offline' | 'commit-then-drop' | 'reject-429';

function networkError(): Error {
  return Object.assign(new Error('fetch failed'), {
    journeyNetworkError: true,
  });
}

describe('G2 §9.6 — dimensões da matriz: offline/reconexão, timeout/retry e permissão', () => {
  let world: JourneyWorld;
  const ti = defineTenantIntegrationTest(() => world);
  let queue: OfflineQueue;
  let scope: OfflineSyncScope;
  const transport = { mode: 'online' as TransportMode };
  const TOKEN = 'journey-waiter-session';

  const state = {} as {
    mainOrderId: string;
    draftOrderId: string;
    draftSessionId: string;
    mainSessionId: string;
  };

  beforeAll(async () => {
    (globalThis as { localStorage?: MemoryStorage }).localStorage =
      new MemoryStorage();
    world = await createJourneyWorld();
    scope = {
      tenantId: world.tenantId,
      branchId: world.branchId,
      userId: world.actors.garcom.userId,
    };
    queue = buildWaiterQueue();
  });

  afterAll(async () => {
    queue?.registerFlushContext(null, null);
    if (world) await world.dispose();
    delete (globalThis as { localStorage?: MemoryStorage }).localStorage;
  });

  /**
   * A borda HTTP reproduzida com honestidade: replay → IdempotencyService.run
   * (mesmo primitivo do HttpIdempotencyInterceptor, escopo `http:user:METHOD:
   * path` + chave) → serviço real. O modo controla a rede, nunca o efeito.
   */
  function buildWaiterTransport(): OfflineTransport {
    const dispatch = async (spec: OfflineMutationSpec): Promise<unknown> => {
      const garcom = world.actors.garcom.payload;
      const addItem = /^\/orders\/([A-Za-z0-9-]+)\/items$/.exec(spec.path);
      if (spec.method === 'POST' && addItem) {
        return world.services.orders.addItem(
          garcom,
          addItem[1],
          spec.body as { productId: string; quantity: number },
        );
      }
      const send = /^\/orders\/([A-Za-z0-9-]+)\/send$/.exec(spec.path);
      if (spec.method === 'PATCH' && send) {
        return world.services.orders.send(garcom, send[1], {});
      }
      throw new Error(`Rota fora da allowlist: ${spec.method} ${spec.path}`);
    };

    return {
      replay: async (token, spec, idempotencyKey) => {
        // O replay só roda com a credencial da MESMA identidade que criou a
        // fila — é o contrato que o registerFlushContext protege.
        expect(token).toBe(TOKEN);
        if (transport.mode === 'offline') throw networkError();
        if (transport.mode === 'reject-429') {
          throw Object.assign(new Error('Too Many Requests'), { status: 429 });
        }
        const result = await world.services.idempotency.run({
          tenantId: world.tenantId,
          branchId: world.branchId,
          scope: `http:${world.actors.garcom.userId}:${spec.method}:${spec.path}`,
          key: idempotencyKey,
          request: { body: spec.body ?? null },
          handler: () => dispatch(spec),
        });
        if (transport.mode === 'commit-then-drop') {
          // O servidor CONCLUIU e gravou a resposta; a rede caiu na volta.
          transport.mode = 'online';
          throw networkError();
        }
        return result;
      },
      isNetworkError: (error) =>
        Boolean(
          (error as { journeyNetworkError?: boolean })?.journeyNetworkError,
        ),
      errorStatus: (error) => {
        const candidate = error as {
          status?: number;
          getStatus?: () => number;
        };
        if (typeof candidate.getStatus === 'function') {
          return candidate.getStatus();
        }
        return typeof candidate.status === 'number' ? candidate.status : null;
      },
    };
  }

  function buildWaiterQueue(): OfflineQueue {
    return createOfflineQueue({
      queueStorageKey: 'journey.waiter.queue',
      deadLetterStorageKey: 'journey.waiter.dead',
      invalidPayloadLabelKey: 'waiter.offline.invalid',
      newId: () => randomUUID(),
      allowlist: waiterAllowlist,
      transport: buildWaiterTransport(),
      retry: { baseDelayMs: 40, maxDelayMs: 200 },
    });
  }

  async function waitUntil(
    predicate: () => boolean,
    label: string,
    timeoutMs = 5_000,
  ) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Tempo esgotado aguardando: ${label}`);
  }

  // -------------------------------------------------------------------------
  // OFFLINE / RECONEXÃO
  // -------------------------------------------------------------------------

  ti(
    'OFFLINE: as mutações ficam presas na fila e o banco NÃO ganha efeito',
    async () => {
      const garcom = world.actors.garcom.payload;
      const session = await world.services.tableSessions.open(garcom, {
        tableId: world.tables[0].id,
        partySize: 2,
      });
      state.mainSessionId = session.id;
      const order = await world.services.orders.create(garcom, {
        tableSessionId: session.id,
      });
      state.mainOrderId = order.id;

      transport.mode = 'offline';
      const addResult = await queue.execute(
        TOKEN,
        scope,
        'waiter.offline.addItem',
        {
          path: `/orders/${order.id}/items`,
          method: 'POST',
          body: { productId: world.menu.products.burgerId, quantity: 1 },
        },
      );
      const sendResult = await queue.execute(
        TOKEN,
        scope,
        'waiter.offline.sendOrder',
        {
          path: `/orders/${order.id}/send`,
          method: 'PATCH',
          body: { note: 'Enviado na reconexao' },
        },
      );
      expect(addResult.queued).toBe(true);
      expect(sendResult.queued).toBe(true);
      expect(queue.getSnapshot(scope).pending).toHaveLength(2);

      // Nada atravessou: pedido em rascunho, zero itens, zero envio no journal.
      const dbOrder = await world.services.prisma.order.findFirstOrThrow({
        where: { id: order.id, tenantId: world.tenantId },
        include: { items: true },
      });
      expect(dbOrder.status).toBe(OrderStatus.DRAFT);
      expect(dbOrder.items).toHaveLength(0);
      await world.effects.expectNotJournaled({
        aggregateType: 'Order',
        aggregateId: order.id,
        eventType: 'order.sent',
      });
    },
  );

  ti(
    'RECONEXÃO: o flush aplica NA ORDEM, com efeito no banco e no journal',
    async () => {
      transport.mode = 'online';
      await queue.flush(TOKEN, scope);

      const snapshot = queue.getSnapshot(scope);
      expect(snapshot.pending).toHaveLength(0);
      expect(snapshot.appliedCount).toBe(2);
      expect(snapshot.droppedCount).toBe(0);

      const dbOrder = await world.services.prisma.order.findFirstOrThrow({
        where: { id: state.mainOrderId, tenantId: world.tenantId },
        include: { items: true },
      });
      expect(dbOrder.status).toBe(OrderStatus.IN_PREPARATION);
      expect(dbOrder.items).toHaveLength(1);
      await world.effects.expectJournaled({
        aggregateType: 'Order',
        aggregateId: state.mainOrderId,
        eventType: 'order.sent',
        correlationId: state.mainSessionId,
      });
    },
  );

  // -------------------------------------------------------------------------
  // TIMEOUT / RETRY
  // -------------------------------------------------------------------------

  ti(
    'TIMEOUT: resposta perdida DEPOIS do efeito — o replay com a MESMA chave não duplica',
    async () => {
      const garcom = world.actors.garcom.payload;
      const session = await world.services.tableSessions.open(garcom, {
        tableId: world.tables[1].id,
        partySize: 2,
      });
      state.draftSessionId = session.id;
      const order = await world.services.orders.create(garcom, {
        tableSessionId: session.id,
      });
      state.draftOrderId = order.id;

      // O servidor conclui a escrita e grava a resposta idempotente; a rede cai
      // ANTES de a resposta chegar. Para o garçom é um timeout como outro
      // qualquer — a mutação fica na fila com a chave ORIGINAL.
      transport.mode = 'commit-then-drop';
      const result = await queue.execute(
        TOKEN,
        scope,
        'waiter.offline.addItem',
        {
          path: `/orders/${order.id}/items`,
          method: 'POST',
          body: { productId: world.menu.products.burgerId, quantity: 1 },
        },
      );
      expect(result.queued).toBe(true);

      const itemsAfterTimeout = await world.services.prisma.orderItem.count({
        where: { tenantId: world.tenantId, orderId: order.id },
      });
      expect(itemsAfterTimeout).toBe(1);
      expect(queue.getSnapshot(scope).pending).toHaveLength(1);

      // Reconexão: o replay usa a MESMA chave, o journal de idempotência
      // devolve a resposta gravada e o efeito NÃO se repete.
      await queue.flush(TOKEN, scope);
      expect(queue.getSnapshot(scope).pending).toHaveLength(0);
      await expect(
        world.services.prisma.orderItem.count({
          where: { tenantId: world.tenantId, orderId: order.id },
        }),
      ).resolves.toBe(1);
      // E o comando ficou registrado UMA vez, concluído.
      await expect(
        world.services.prisma.idempotencyKey.count({
          where: {
            tenantId: world.tenantId,
            scope: `http:${world.actors.garcom.userId}:POST:/orders/${order.id}/items`,
          },
        }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'RETRY: 429 transitório NÃO vira dead-letter — re-tenta sozinho com backoff e aplica',
    async () => {
      transport.mode = 'offline';
      const result = await queue.execute(
        TOKEN,
        scope,
        'waiter.offline.addItem',
        {
          path: `/orders/${state.draftOrderId}/items`,
          method: 'POST',
          body: { productId: world.menu.products.sucoId, quantity: 1 },
        },
      );
      expect(result.queued).toBe(true);

      // O servidor volta, mas sobrecarregado: 429. O item PERMANECE na fila e o
      // kernel agenda o retry — que só dispara para a identidade registrada.
      transport.mode = 'reject-429';
      queue.registerFlushContext(TOKEN, scope);
      await queue.flush(TOKEN, scope);
      const afterRejection = queue.getSnapshot(scope);
      expect(afterRejection.pending).toHaveLength(1);
      expect(afterRejection.droppedCount).toBe(0);

      // A sobrecarga passa; o backoff (40 ms) dispara o flush sozinho.
      transport.mode = 'online';
      await waitUntil(
        () => queue.getSnapshot(scope).pending.length === 0,
        'retry automático aplicar a mutação',
      );
      queue.registerFlushContext(null, null);

      await expect(
        world.services.prisma.orderItem.count({
          where: { tenantId: world.tenantId, orderId: state.draftOrderId },
        }),
      ).resolves.toBe(2);
      expect(queue.getSnapshot(scope).droppedCount).toBe(0);
    },
  );

  // -------------------------------------------------------------------------
  // ESTADOS DE ERRO (o mundo mudou enquanto o garçom estava offline)
  // -------------------------------------------------------------------------

  ti(
    'ERRO PERMANENTE: recusa 4xx vira dead-letter explicável, sem efeito e sem retry',
    async () => {
      const garcom = world.actors.garcom.payload;

      // O garçom enfileira o envio SEM rede...
      transport.mode = 'offline';
      const queued = await queue.execute(
        TOKEN,
        scope,
        'waiter.offline.sendOrder',
        {
          path: `/orders/${state.draftOrderId}/send`,
          method: 'PATCH',
          body: { note: 'Envio enfileirado offline' },
        },
      );
      expect(queued.queued).toBe(true);

      // ...e enquanto isso outro colega envia o MESMO pedido online.
      await world.services.orders.send(garcom, state.draftOrderId, {});
      await world.effects.expectJournaled({
        aggregateType: 'Order',
        aggregateId: state.draftOrderId,
        eventType: 'order.sent',
        correlationId: state.draftSessionId,
      });

      // Reconexão: o servidor recusa (400 — o pedido já não é rascunho). O item
      // NÃO fica re-tentando para sempre: vira dead-letter com o status
      // preservado, para reconciliação humana.
      transport.mode = 'online';
      await queue.flush(TOKEN, scope);
      const snapshot = queue.getSnapshot(scope);
      expect(snapshot.pending).toHaveLength(0);
      expect(snapshot.droppedCount).toBe(1);
      expect(snapshot.rejectedCount).toBe(1);
      expect(snapshot.conflictCount).toBe(0);

      // O efeito continua sendo UM envio: o journal não ganhou segundo evento.
      await world.effects.expectJournaled({
        aggregateType: 'Order',
        aggregateId: state.draftOrderId,
        eventType: 'order.sent',
        correlationId: state.draftSessionId,
      });
    },
  );

  // -------------------------------------------------------------------------
  // PERMISSÃO INSUFICIENTE (PermissionGuard de produção + handlers reais)
  // -------------------------------------------------------------------------

  type MoneyStep = {
    label: string;
    controller: { prototype: object };
    handler: string;
    /**
     * Corpo mínimo quando a autoridade do passo depende do que se pede, não
     * só da rota. A sangria é o caso: `POST /:id/movements` recebe quatro
     * tipos e a chave sai do `type` (ver `cash-authority.ts`).
     */
    body?: Record<string, unknown>;
  };

  const MONEY_STEPS: MoneyStep[] = [
    {
      label: 'registrar pagamento da conta',
      controller: BillsController,
      handler: 'registerPayment',
    },
    {
      label: 'fechar a conta',
      controller: BillsController,
      handler: 'close',
    },
    {
      label: 'abrir o caixa',
      controller: CashRegistersController,
      handler: 'open',
    },
    {
      label: 'movimentar o caixa (sangria)',
      controller: CashRegistersController,
      handler: 'createMovement',
      body: { type: 'WITHDRAWAL' },
    },
    {
      label: 'fechar o caixa',
      controller: CashRegistersController,
      handler: 'close',
    },
    {
      label: 'baixar a entrega na porta',
      controller: DeliveryController,
      handler: 'deliver',
    },
    {
      label: 'aceitar pedido do link público',
      controller: PublicOrderInboxController,
      handler: 'accept',
    },
  ];

  function permissionGuard() {
    return new PermissionGuard(new Reflector(), world.services.users);
  }

  function httpContext(step: MoneyStep, payload: JwtPayload) {
    const handler = Reflect.get(step.controller.prototype, step.handler) as (
      ...args: never[]
    ) => unknown;
    if (typeof handler !== 'function') {
      throw new Error(`Handler inexistente: ${step.label} (${step.handler})`);
    }
    // UM objeto de requisição por contexto: o `PermissionGuard` GRAVA
    // `request.authUser`, e é dele que o guard seguinte lê. Recriar o objeto a
    // cada `getRequest()` apagaria essa passagem de bastão.
    const request = { user: payload, body: step.body ?? {} };
    return {
      getHandler: () => handler,
      getClass: () => step.controller,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  }

  /**
   * A cadeia REAL do passo: `PermissionGuard` e, quando o handler declara,
   * o `CashMovementAuthorityGuard`. Sem o segundo, a sangria seria julgada só
   * pela chave de leitura da rota — que é o defeito que a separação de função
   * fechou (P0-06, item 10).
   */
  async function runGuards(step: MoneyStep, payload: JwtPayload) {
    const context = httpContext(step, payload);
    const allowed = await permissionGuard().canActivate(context);
    if (allowed !== true) return allowed;
    if (!step.body) return allowed;
    return new CashMovementAuthorityGuard().canActivate(context);
  }

  ti(
    'PERMISSÃO: garçom e cozinha levam 403 limpo em CADA passo de dinheiro — antes de qualquer serviço',
    async () => {
      for (const actor of [world.actors.garcom, world.actors.cozinha]) {
        for (const step of MONEY_STEPS) {
          const failure = await runGuards(step, actor.payload).then(
            () => null,
            (error: unknown) => error,
          );
          if (!(failure instanceof ForbiddenException)) {
            throw new Error(
              `${actor.kind} deveria ser recusado em "${step.label}" e não foi`,
            );
          }
          expect(failure.message).toBe('Permissão insuficiente');
        }
      }

      // Recusa LIMPA: o guard barra antes do serviço, então o mundo financeiro
      // continua exatamente como estava — sem pagamento e sem caixa.
      expect({
        pagamentos: await world.services.prisma.externalPaymentRecord.count({
          where: { tenantId: world.tenantId },
        }),
        caixas: await world.services.prisma.cashRegister.count({
          where: { tenantId: world.tenantId },
        }),
      }).toEqual({ pagamentos: 0, caixas: 0 });
    },
  );

  ti(
    'PERMISSÃO: o caixa PASSA nos passos de dinheiro e é recusado no despacho — a régua é o papel, não o ator',
    async () => {
      const guard = permissionGuard();
      for (const step of MONEY_STEPS) {
        await expect(runGuards(step, world.actors.caixa.payload)).resolves.toBe(
          true,
        );
      }

      // O MESMO caixa não despacha entrega (delivery.dispatch é do gerente):
      // a recusa é por permissão, não por identidade.
      const dispatchStep: MoneyStep = {
        label: 'despachar entrega',
        controller: DeliveryController,
        handler: 'dispatch',
      };
      await expect(
        guard.canActivate(
          httpContext(dispatchStep, world.actors.caixa.payload),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        guard.canActivate(
          httpContext(dispatchStep, world.actors.gerente.payload),
        ),
      ).resolves.toBe(true);
    },
  );

  ti(
    'PERMISSÃO: usuário inexistente e sessão revogada caem em 401, nunca em 500',
    async () => {
      const guard = permissionGuard();
      const step = MONEY_STEPS[0];

      const ghost: JwtPayload = {
        sub: randomUUID(),
        tenantId: world.tenantId,
        branchId: world.branchId,
        email: 'fantasma@mawall.invalid',
        authVersion: 1,
      };
      await expect(
        guard.canActivate(httpContext(step, ghost)),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      // Token antigo de um usuário real (authVersion defasado) = sessão
      // revogada — recusa de autenticação, não de autorização.
      const stale: JwtPayload = {
        ...world.actors.caixa.payload,
        authVersion: 99,
      };
      const failure = await guard.canActivate(httpContext(step, stale)).then(
        () => null,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(UnauthorizedException);
      expect((failure as UnauthorizedException).message).toBe(
        'Sessão revogada',
      );
    },
  );
});
