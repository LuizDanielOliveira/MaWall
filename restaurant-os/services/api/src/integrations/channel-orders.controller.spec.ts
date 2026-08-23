import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { PERMISSION_KEYS, seedRolePermissionKeys } from '../auth/rbac-catalog';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import { requiredPermissions } from '../testing/controller-metadata';
import type { ChannelOrderReviewService } from './channel-order-review.service';
import { ChannelOrdersController } from './channel-orders.controller';

/**
 * O que este spec prende: verify-delivery-code MUDA ESTADO NO PARCEIRO (apos
 * o sucesso o iFood conclui o pedido sozinho) — nunca pode ficar atras de
 * `order.view`, a permissao de leitura. Um perfil somente-leitura, que nao
 * pode nem aceitar o pedido, nao pode conclui-lo no marketplace.
 */
describe('ChannelOrdersController permissions', () => {
  const permissionFor = (method: keyof ChannelOrdersController) =>
    requiredPermissions(
      REQUIRED_PERMISSIONS_KEY,
      ChannelOrdersController.prototype,
      method,
    );

  it('verify-delivery-code exige a permissao de concluir entrega, nunca order.view', () => {
    expect(permissionFor('verifyDeliveryCode')).toEqual(['delivery.deliver']);
  });

  it.each([
    ['awaiting', 'order.view'],
    ['logistics', 'order.view'],
    ['validatePickupCode', 'order.view'],
    ['tracking', 'order.view'],
    ['accept', 'order.send_to_kitchen'],
    ['reject', 'order.item.cancel'],
    // Cancelar pedido JA ACEITO pelo parceiro e o mesmo ato da recusa, depois
    // do aceite: mesma permissao. Nunca `order.view` — muda estado no iFood.
    ['cancel', 'order.item.cancel'],
    // Homologacao onda 1: quem VE os motivos de cancelamento e quem pode
    // recusar; responder disputa mexe em dinheiro no parceiro (nunca leitura).
    ['cancellationReasons', 'order.item.cancel'],
    ['disputes', 'order.view'],
    ['respondDispute', 'order.item.cancel'],
    // "Avisar que esta pronto" tem permissao PROPRIA. Com
    // `order.send_to_kitchen` — a mesma que ACEITA o pedido de canal — o
    // papel 'Cozinha' semeado nao conseguia disparar o sinal por caminho
    // nenhum, e o readyToPickup e obrigatorio em TAKEOUT.
    ['ready', 'order.notify_ready'],
    // "Saiu para entrega" e o mesmo ato do despacho na Central de Rotas — e um
    // dos passos que a homologacao testa. Nunca `order.notify_ready` (aviso de
    // producao) nem `order.send_to_kitchen` (que ACEITA pedido de canal).
    ['dispatch', 'delivery.dispatch'],
    // Responder ao cancelamento pedido pelo CLIENTE: aceitar cancela o pedido
    // (o CAN vem em seguida) — a mesma permissao de cancelar, nunca leitura.
    ['acceptConsumerCancellation', 'order.item.cancel'],
    ['denyConsumerCancellation', 'order.item.cancel'],
  ] as Array<[keyof ChannelOrdersController, string]>)(
    '%s requer %s',
    (method, permission) => {
      expect(permissionFor(method)).toEqual([permission]);
    },
  );
});

/**
 * A permissao do sinal de PRONTO precisa ter DONO no papel que da o passe.
 *
 * O readyToPickup e obrigatorio em TAKEOUT — e ele que chama o cliente para
 * buscar — e o gatilho natural e o passe do KDS. Enquanto a rota exigia
 * `order.send_to_kitchen` (a MESMA permissao que ACEITA pedido de canal), o
 * papel "Cozinha" semeado nao conseguia disparar por caminho nenhum: nem
 * pelo KDS, nem pelo painel de pedidos. A sacola esperava no balcao e o
 * criterio obrigatorio de homologacao nao era cumprido em operacao real,
 * apesar de backend e adapter estarem prontos e testados.
 */
describe('order.notify_ready tem dono nos papeis semeados', () => {
  // Antes isto era um `readFileSync` de `prisma/seed.ts` com busca de texto e
  // uma janela de 900 caracteres — quebrava a cada reindentacao e podia ler o
  // bloco do cargo errado. O catalogo agora e um modulo (`src/auth/
  // rbac-catalog.ts`, extraido do seed para que a matriz negativa pudesse
  // existir), entao a mesma pergunta e feita ao dado, nao ao arquivo.
  it('a permissao existe no catalogo', () => {
    expect(PERMISSION_KEYS).toContain('order.notify_ready');
  });

  it('Cozinha e Bar recebem a permissao — quem produz e quem sabe que ficou pronto', () => {
    for (const roleKey of ['kitchen', 'bar']) {
      const permissions = seedRolePermissionKeys(roleKey);
      expect(permissions).toContain('order.notify_ready');
      // E a permissao de ACEITAR pedido de canal continua fora: a cozinha
      // nao pode assumir o compromisso comercial da loja.
      expect(permissions).not.toContain('order.send_to_kitchen');
    }
  });
});

describe('ChannelOrdersController awaiting cursor sort', () => {
  it('vincula sort ao HMAC e rejeita reutilizar cursor oldest como recent', async () => {
    const createdAt = new Date(Date.now() - 10_000);
    const review = {
      listAwaitingPage: jest.fn(() =>
        Promise.resolve({
          rows: [
            { id: 'oldest', createdAt },
            { id: 'newer', createdAt: new Date(createdAt.getTime() + 1_000) },
          ],
          summary: {
            total: 2,
            oldestCreatedAt: createdAt.toISOString(),
            overdueCount: 0,
            overdueAfterSeconds: 480,
          },
        }),
      ),
    };
    const codec = new OpaqueCursorCodec({
      getOrThrow: () => 'awaiting-controller-test-secret-32-bytes',
    } as unknown as ConfigService);
    const controller = new ChannelOrdersController(
      review as unknown as ChannelOrderReviewService,
      {} as never,
      codec,
    );
    const user = {
      sub: 'user-a',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      email: 'operator@test.local',
    };

    const firstResult: unknown = await controller.awaiting(user, {
      pagination: 'cursor',
      limit: 1,
      sort: 'oldest',
    });
    const first = firstResult as {
      items: Array<{ id: string }>;
      nextCursor: string | null;
    };

    expect(first.items).toEqual([{ id: 'oldest', createdAt }]);
    expect(review.listAwaitingPage).toHaveBeenCalledWith(
      user,
      expect.any(Object),
      'oldest',
    );
    if (!first.nextCursor) throw new Error('Expected a next cursor');
    await expect(
      controller.awaiting(user, {
        pagination: 'cursor',
        limit: 1,
        sort: 'recent',
        cursor: first.nextCursor,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
