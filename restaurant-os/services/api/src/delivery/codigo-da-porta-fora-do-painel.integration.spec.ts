import { randomUUID } from 'node:crypto';
import { OrderQueryDto } from '../orders/dto/order-query.dto';
import { defineTenantIntegrationTest } from '../testing/tenant-integration-harness';
import {
  createJourneyWorld,
  type JourneyWorld,
} from '../journey/journey-harness';

jest.setTimeout(240_000);

/**
 * O CODIGO DA PORTA NAO SAI PARA QUEM OPERA, no banco (09/11/2026).
 *
 * A lista, o cursor e o detalhe de pedidos e a conta incluiam a entrega
 * inteira: `DeliveryOrder.deliveryCode`, o numero que so o cliente deve ter,
 * chegava a todo mundo com `order.view` ou `bill.view` — o garcom inclusive.
 * Aqui um pedido de entrega com codigo e lido pelos servicos reais como o
 * GARCOM, e o JSON inteiro de cada resposta e procurado: a entrega vem (o
 * endereco esta la), o codigo nao. A tela de entregas (que ja reduzia o
 * codigo a um booleano) entra junto, para a prova cobrir as tres portas.
 */
const CODIGO = 'PORTA-4417-SECRETA';
const ENDERECO = 'Rua da Porta Fechada, 4417';
const TOTAL = 12_000;

describe('o codigo da porta fora da lista, do detalhe e da conta', () => {
  let world: JourneyWorld;
  const ti = defineTenantIntegrationTest(() => world);

  beforeAll(async () => {
    world = await createJourneyWorld();
  });

  afterAll(async () => {
    if (world) await world.dispose();
  });

  async function pedidoComCodigo() {
    const prisma = world.services.prisma;
    const { tenantId, branchId } = world;
    const orderId = randomUUID();
    await prisma.order.create({
      data: {
        id: orderId,
        tenantId,
        branchId,
        code: `DLV-${randomUUID().slice(0, 8)}`,
        channel: 'DELIVERY',
        origin: 'PUBLIC_LINK',
        status: 'READY',
        createdBy: 'integration-actor',
        subtotalCents: TOTAL,
        totalCents: TOTAL,
      },
    });
    const bill = await prisma.bill.create({
      data: {
        tenantId,
        branchId,
        orderId,
        channel: 'DELIVERY',
        status: 'PAYMENT_REQUESTED',
        subtotalCents: TOTAL,
        totalCents: TOTAL,
        paidCents: 0,
      },
      select: { id: true },
    });
    await prisma.deliveryOrder.create({
      data: {
        tenantId,
        branchId,
        orderId,
        code: `#D-${randomUUID().slice(0, 4)}`,
        customerName: 'Cliente da porta',
        addressLine: ENDERECO,
        latitude: -23.52,
        longitude: -46.63,
        totalCents: TOTAL,
        status: 'DISPATCHED',
        dispatchedAt: new Date(),
        deliveryCode: CODIGO,
        deliveryCodeReason: 'VALOR_ALTO',
      },
    });
    return { orderId, billId: bill.id };
  }

  /** A entrega veio na resposta, e o codigo nao, em lugar nenhum do JSON. */
  function semCodigo(resposta: unknown) {
    const json = JSON.stringify(resposta);
    expect(json).toContain(ENDERECO);
    expect(json.includes(CODIGO)).toBe(false);
  }

  ti(
    'garcom: lista, cursor e detalhe do pedido e a conta trazem a entrega sem o codigo',
    async () => {
      const { orderId, billId } = await pedidoComCodigo();
      const garcom = world.actors.garcom.payload;

      semCodigo(
        await world.services.orders.findAll(garcom, new OrderQueryDto()),
      );
      semCodigo(
        await world.services.orders.findCursorPage(
          garcom,
          new OrderQueryDto(),
          {
            limit: 50,
            asOf: new Date(Date.now() + 60_000),
            after: null,
            scope: 'codigo-da-porta',
            expiresAt: Date.now() + 60_000,
          },
        ),
      );
      semCodigo(await world.services.orders.findOne(garcom, orderId));
      semCodigo(await world.services.bills.findOne(garcom, billId));
    },
  );

  ti('a tela de entregas mostra a entrega e nunca o codigo', async () => {
    await pedidoComCodigo();
    semCodigo(
      await world.services.delivery.overview(world.tenantId, world.branchId),
    );
  });
});
