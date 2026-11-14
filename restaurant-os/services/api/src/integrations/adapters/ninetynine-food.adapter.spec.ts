import { createHash } from 'node:crypto';
import type { ProviderCommandType } from '@prisma/client';
import { Test } from '@nestjs/testing';
import { AdapterRegistryService } from '../adapter-registry.service';
import { parseCanonicalRecord } from '../contracts/canonical-contract';
import type { AdapterContext } from '../contracts/integration-adapter';
import {
  ScriptedSecretResolver,
  ScriptedTransport,
  type ScriptEntry,
} from '../../../test/provider-harness';
import {
  merchantSponsoredBenefitsCents,
  planChannelOrderMaterialization,
  type ChannelOrderPayload,
} from '../channel-order-materializer';
import {
  NinetyNineFoodAdapter,
  jsonBody,
  menuTaskIdOf,
  orderRecord,
  readCredentials,
} from './ninetynine-food.adapter';
import { parseNinetyNineFoodJson } from './ninetynine-food.protocol';

const APP_SECRET = 'segredo-do-app';
const SECRET = JSON.stringify({ appSecret: APP_SECRET });
const ORDER_ID = '5764607801871631353';
const NOW = 1_800_000_000_000;

const context: AdapterContext = {
  tenantId: 't1',
  branchId: 'b1',
  connectionId: 'conn-99',
  secretRef: 'secret-99',
  config: { merchantId: 'mawall-teste-001', appId: '5764607720542439624' },
};

const commandType = (name: string) => name as unknown as ProviderCommandType;

const ok = (data: unknown = true): ScriptEntry => ({
  status: 200,
  body: { errno: 0, errmsg: 'ok', data },
});
const errno = (code: number, errmsg = 'recusado'): ScriptEntry => ({
  status: 200,
  body: { errno: code, errmsg },
});
const TOKEN = (token = 'tok-1'): ScriptEntry =>
  ok({
    auth_token: token,
    token_expiration_time: Math.floor(NOW / 1000) + 86_400,
  });

function harness(script: Record<string, ScriptEntry[]>) {
  const transport = new ScriptedTransport(script);
  const adapter = new NinetyNineFoodAdapter(
    new ScriptedSecretResolver(SECRET),
    transport,
    () => NOW,
  );
  return { adapter, transport };
}

const urls = (transport: ScriptedTransport) =>
  transport.calls.map((call) => `${call.method} ${new URL(call.url).pathname}`);

const ORDER_NEW_RAW = `{"app_id":5764607720542439624,"app_shop_id":"mawall-teste-001","timestamp":1615432308,"type":"orderNew","data":{"order_id":${ORDER_ID},"order_info":{"order_id":${ORDER_ID},"status":100,"order_index":2,"remark":"sem cebola","pay_type":2,"pay_method":2,"pay_channel":153,"change_for":5000,"delivery_type":2,"fulfillment_mode":0,"handover_code":"5000","create_time":1602832474,"pickup_code":"3316","price":{"order_price":2000,"real_price":2500,"delivery_price":500,"real_pay_price":2500,"items_discount":0,"delivery_discount":0,"customer_need_paying_money":2500,"others_fees":{"small_order_price":0,"service_price":0,"total_tip_money":0,"coupon_discount":0}},"receive_address":{"name":"Maria","phone":"00016004812","cpf":1234567890,"locator":"56244631","postal_code":"74160-010","poi_address":"R. Congonhas, 405","poi_lat":-19.9440597,"poi_lng":-43.9392454},"order_items":[{"app_item_id":"110003_2_1","app_external_id":"SKU-7","name":"Hamburguer","total_price":2000,"sku_price":1000,"amount":2,"remark":"","sub_item_list":[{"app_item_id":"110001","app_external_id":"","name":"Queijo extra","sku_price":0,"amount":1,"sub_item_list":[{"app_item_id":"x1","name":"Cheddar","sku_price":0,"amount":1,"sub_item_list":[]}]}]}]}}}`;

describe('NinetyNineFoodAdapter', () => {
  describe('manifesto', () => {
    it('declara um stream DELTA sem baseline e pagina vazia sem rede', async () => {
      const { adapter, transport } = harness({});
      expect(adapter.provider).toBe('ninetynine-food');
      expect(adapter.baselineStreams).toEqual([]);
      await expect(
        adapter.pull(context, { stream: 'orders', cursor: null, limit: 50 }),
      ).resolves.toEqual({ records: [], nextCursor: null });
      expect(transport.calls).toHaveLength(0);
    });
  });

  describe('encaixe no kernel', () => {
    it('passa nas validacoes de manifesto do registro de adapters', () => {
      const registry = new AdapterRegistryService([
        new NinetyNineFoodAdapter(),
      ]);
      expect(registry.list()).toEqual([
        expect.objectContaining({
          provider: 'ninetynine-food',
          displayName: '99Food',
          capabilities: ['orders', 'store', 'activity', 'health', 'settings'],
          streams: ['orders'],
          baselineStreams: [],
        }),
      ]);
    });

    it('e construido pelo container do Nest sem dependencias extras', async () => {
      const moduleRef = await Test.createTestingModule({
        providers: [NinetyNineFoodAdapter],
      }).compile();
      const adapter = moduleRef.get(NinetyNineFoodAdapter);
      // Sem resolvedor de segredos o adapter recusa, mas nao quebra.
      await expect(adapter.testConnection(context)).resolves.toEqual({
        ok: false,
        code: 'NINETYNINE_FOOD_CREDENTIALS_DISABLED',
      });
    });
  });

  describe('handleWebhook', () => {
    it('transforma orderNew em pedido canonico sem ir a rede', async () => {
      const { adapter, transport } = harness({});
      const result = await adapter.handleWebhook(context, {
        providerEventId: 'e1',
        headers: {},
        body: parseNinetyNineFoodJson(ORDER_NEW_RAW),
      });
      expect(transport.calls).toHaveLength(0);
      expect(result.records).toHaveLength(1);
      const record = result.records[0];
      // O contrato canonico do kernel aceita o registro como esta.
      expect(() => parseCanonicalRecord(record)).not.toThrow();
      expect(record.externalId).toBe(ORDER_ID);
      expect(record.reference).toBe('2');
      expect(record.payload).toMatchObject({
        channel: '99FOOD',
        status: 'PLACED',
        providerStatus: 'orderNew',
        totalCents: 2500,
        subTotalCents: 2000,
        deliveryFeeCents: 500,
        itemCount: 1,
        customerName: 'Maria',
        pickupCode: '5000',
        orderObservations: 'sem cebola',
        createdAt: '2020-10-16T07:14:34.000Z',
        // Vocabulario que o materializador do kernel le.
        orderType: 'DELIVERY',
        deliveredBy: 'MERCHANT',
        pendingCents: 2500,
        benefitsCents: 0,
        additionalFeesCents: 0,
        customerDocument: '01234567890',
        customerPhoneLocalizer: '56244631',
        paymentMethodsDetail: [
          { method: 'CASH', brand: null, prepaid: false, changeForCents: 5000 },
        ],
      });
      const payload = record.payload as {
        items: Array<Record<string, unknown>>;
        deliveryAddress: Record<string, unknown>;
        providerFields: Record<string, unknown>;
      };
      expect(payload.deliveryAddress).toMatchObject({
        formatted: 'R. Congonhas, 405',
        latitude: -19.9440597,
        longitude: -43.9392454,
      });
      // Codigos sem documentacao seguem crus, sem interpretacao.
      expect(payload.providerFields).toMatchObject({
        status: 100,
        payType: 2,
        payMethod: 2,
        payChannel: 153,
        deliveryType: 2,
      });
      expect(payload.items[0]).toMatchObject({
        // O ID do item no NOSSO sistema vem antes do campo livre.
        externalRef: '110003_2_1',
        name: 'Hamburguer',
        quantity: 2,
        unitPriceCents: 1000,
        totalPriceCents: 2000,
        observations: null,
      });
      // Complementos aninhados achatados; sem codigo do restaurante cai no
      // identificador do item.
      expect(payload.items[0].options).toEqual([
        expect.objectContaining({
          externalRef: '110001',
          name: 'Queijo extra',
        }),
        expect.objectContaining({ externalRef: 'x1', name: 'Cheddar' }),
      ]);
    });

    it('o pedido passa pelo planejador de venda do kernel', async () => {
      const { adapter } = harness({});
      const { records } = await adapter.handleWebhook(context, {
        providerEventId: 'plan',
        headers: {},
        body: parseNinetyNineFoodJson(ORDER_NEW_RAW),
      });
      const payload = records[0].payload as ChannelOrderPayload;

      // Sem vinculo de produto o kernel pede o mapeamento, com o codigo certo.
      expect(planChannelOrderMaterialization(payload, new Map())).toEqual({
        kind: 'MAPPING_REQUIRED',
        missing: [
          expect.objectContaining({
            externalRef: '110003_2_1',
            name: 'Hamburguer',
            quantity: 2,
          }),
        ],
      });

      // Com o vinculo, vira um plano de venda aguardando aceite.
      const outcome = planChannelOrderMaterialization(
        payload,
        new Map([['110003_2_1', 'produto-local-1']]),
      );
      expect(outcome).toMatchObject({
        kind: 'PLANNED',
        plan: {
          awaitingAcceptance: true,
          order: {
            channel: 'DELIVERY',
            code: '2',
            customerName: 'Maria',
            status: 'DRAFT',
            subtotalCents: 2000,
            totalCents: 2500,
          },
          items: [{ productId: 'produto-local-1', quantity: 2 }],
          // 2500 total - 2000 itens - 500 entrega: nada sobra sem explicacao.
          totalDivergenceCents: 0,
        },
      });
    });

    it('le as promocoes uma a uma e separa o que a loja banca do que a 99Food banca', () => {
      const payload = orderRecord({
        orderId: '1',
        status: 'PLACED',
        eventType: 'orderNew',
        eventTimestamp: null,
        info: {
          delivery_type: 2,
          pay_method: 1,
          price: { order_price: 5000, real_price: 4000, items_discount: 1000 },
          order_items: [],
          promotions: [
            // Toda da loja.
            { promo_type: 2, promo_discount: 300, shop_subside_price: 300 },
            // Dividida.
            { promo_type: 4, promo_discount: 500, shop_subside_price: 200 },
            // Toda da 99Food.
            { promo_type: 11, promo_discount: 200, shop_subside_price: 0 },
            // Sem desconto e lixo: ignorados.
            { promo_type: 9, promo_discount: 0, shop_subside_price: 0 },
            'lixo',
          ],
        },
      }).payload as ChannelOrderPayload;

      expect(payload.benefits).toEqual([
        {
          valueCents: 300,
          sponsor: 'MERCHANT',
          description: 'Promocao 99Food (tipo 2)',
        },
        {
          valueCents: 200,
          sponsor: 'MERCHANT',
          description: 'Promocao 99Food (tipo 4)',
        },
        {
          valueCents: 300,
          sponsor: '99FOOD',
          description: 'Promocao 99Food (tipo 4)',
        },
        {
          valueCents: 200,
          sponsor: '99FOOD',
          description: 'Promocao 99Food (tipo 11)',
        },
      ]);
      // O kernel soma so a parte da LOJA como custo dela.
      expect(merchantSponsoredBenefitsCents(payload)).toBe(500);
    });

    it('pedido sem promocoes sai com a lista vazia', () => {
      const payload = orderRecord({
        orderId: '1',
        status: 'PLACED',
        eventType: 'orderNew',
        eventTimestamp: null,
        info: { order_items: [] },
      }).payload as ChannelOrderPayload;
      expect(payload.benefits).toEqual([]);
    });

    it('le retirada, entrega da 99Food e pagamento online pelos codigos da doc', () => {
      const base = {
        orderId: '1',
        status: 'PLACED',
        eventType: 'orderNew',
        eventTimestamp: null,
      };
      const pickup = orderRecord({
        ...base,
        info: {
          delivery_type: 0,
          fulfillment_mode: 1,
          pay_method: 1,
          pay_channel: 150,
          takeaway_code: '3756',
          price: { order_price: 1000, real_price: 1000 },
          receive_address: { name: 'Luccas' },
          order_items: [
            {
              app_item_id: '',
              name: 'defaultItemWhenShopCreated',
              sku_price: 500,
              amount: 2,
              total_price: 1000,
              sub_item_list: [],
            },
          ],
        },
      }).payload;
      expect(pickup).toMatchObject({
        orderType: 'TAKEOUT',
        deliveredBy: null,
        deliveryAddress: null,
        pendingCents: 0,
        pickupCode: '3756',
      });
      expect((pickup.paymentMethodsDetail as unknown[])[0]).toMatchObject({
        method: 'CARD',
        prepaid: true,
      });
      // Item sem codigo: externalRef nulo, e o kernel casa pelo nome.
      expect(
        (pickup.items as Array<{ externalRef: unknown }>)[0].externalRef,
      ).toBeNull();

      const platform = orderRecord({
        ...base,
        info: {
          delivery_type: 1,
          fulfillment_mode: 0,
          pay_method: 2,
          pay_channel: 153,
          handover_code: '4000',
          price: {
            order_price: 4590,
            items_discount: 100,
            delivery_discount: 0,
          },
          order_items: [],
        },
      }).payload;
      expect(platform).toMatchObject({
        orderType: 'DELIVERY',
        deliveredBy: '99FOOD',
        // Dinheiro com entrega da 99Food: o valor so existe depois de alocado
        // o entregador. Ausente e "nao sei", nunca zero.
        pendingCents: null,
        totalCents: 4590,
        benefitsCents: 100,
        pickupCode: '4000',
      });
    });

    it('rele o detalhe nos eventos de status e usa o status do evento', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/detail': [
          ok({ order_info: { status: 400, price: { real_price: 2500 } } }),
        ],
      });
      const result = await adapter.handleWebhook(context, {
        providerEventId: 'e2',
        headers: {},
        body: parseNinetyNineFoodJson(
          `{"app_id":1,"app_shop_id":"mawall-teste-001","type":"orderCancel","timestamp":1592970557,"data":{"order_id":${ORDER_ID}}}`,
        ),
      });
      expect(result.records[0].payload).toMatchObject({
        status: 'CANCELLED',
        totalCents: 2500,
      });
      expect(result.records[0].externalId).toBe(ORDER_ID);
      // O order_id vai ao fio com TODOS os digitos.
      const detail = transport.calls.find((call) =>
        call.url.includes('/order/order/detail'),
      );
      expect(new URL(detail!.url).searchParams.get('order_id')).toBe(ORDER_ID);
    });

    it('aceita o detalhe sem o involucro order_info', async () => {
      const { adapter } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/detail': [ok({ price: { real_price: 900 } })],
      });
      const result = await adapter.handleWebhook(context, {
        providerEventId: 'e3',
        headers: {},
        body: {
          app_shop_id: 'mawall-teste-001',
          type: 'orderFinish',
          data: { order_id: ORDER_ID },
        },
      });
      expect(result.records[0].payload).toMatchObject({
        status: 'CONCLUDED',
        totalCents: 900,
      });
    });

    it('nao inventa registro para tipos que nao interpreta', async () => {
      const { adapter, transport } = harness({});
      // Pedido do cliente SEM apply_id nao tem a que responder; os demais
      // tipos ainda nao tem leitura (`deliveryStatus` nao esta documentado).
      for (const type of [
        'orderCancelApply',
        'orderRefundApply',
        'deliveryStatus',
        'tipoNovoQualquer',
      ]) {
        await expect(
          adapter.handleWebhook(context, {
            providerEventId: type,
            headers: {},
            body: { type, data: { order_id: ORDER_ID } },
          }),
        ).resolves.toEqual({ records: [] });
      }
      expect(transport.calls).toHaveLength(0);
    });

    it('falha de forma retentavel quando o detalhe esta fora do ar', async () => {
      const { adapter } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/detail': [{ status: 503, body: 'x' }],
      });
      await expect(
        adapter.handleWebhook(context, {
          providerEventId: 'e4',
          headers: {},
          body: { type: 'orderReady', data: { order_id: ORDER_ID } },
        }),
      ).rejects.toMatchObject({
        code: 'NINETYNINE_FOOD_ORDER_DETAIL_UNAVAILABLE',
        retryable: true,
      });
    });
  });

  describe('pedidos do cliente', () => {
    const APPLY_ID = '1152921654813328100';

    it('orderCancelApply vira CONSUMER_CANCELLATION_REQUESTED com o apply_id, sem rede', async () => {
      const { adapter, transport } = harness({});
      await expect(
        adapter.handleWebhook(context, {
          providerEventId: 'c1',
          headers: {},
          body: {
            type: 'orderCancelApply',
            timestamp: 1_800_000_000,
            data: {
              order_id: ORDER_ID,
              apply_id: APPLY_ID,
              apply_reason: 'do not want',
              reason_list: [{ reason: 'preparing' }],
            },
          },
        }),
      ).resolves.toEqual({
        records: [],
        channelEvents: [
          {
            orderId: ORDER_ID,
            fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
            at: new Date(1_800_000_000_000).toISOString(),
            metadata: { CANCEL_CODE: APPLY_ID, CANCEL_REASON: 'do not want' },
          },
        ],
      });
      expect(transport.calls).toHaveLength(0);
    });

    it('aceita e nega o cancelamento do cliente com o apply_id cru', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/apply/cancel': [ok(), ok()],
      });
      await expect(
        adapter.sendCommand(context, {
          type: commandType('ACCEPT_CONSUMER_CANCELLATION'),
          externalId: ORDER_ID,
          idempotencyKey: 'a1',
          payload: { decision: 'ACCEPT', consumerCode: APPLY_ID },
        }),
      ).resolves.toMatchObject({ kind: 'SUCCESS' });
      expect(transport.calls.at(-1)!.body).toBe(
        `{"auth_token":"tok-1","order_id":${ORDER_ID},"apply_id":${APPLY_ID},"agree":true}`,
      );
      await adapter.sendCommand(context, {
        type: commandType('DENY_CONSUMER_CANCELLATION'),
        externalId: ORDER_ID,
        idempotencyKey: 'a2',
        payload: { decision: 'DENY', consumerCode: APPLY_ID },
      });
      expect(transport.calls.at(-1)!.body).toBe(
        `{"auth_token":"tok-1","order_id":${ORDER_ID},"apply_id":${APPLY_ID},"agree":false,"reason":"preparing"}`,
      );
      await expect(
        adapter.sendCommand(context, {
          type: commandType('ACCEPT_CONSUMER_CANCELLATION'),
          externalId: ORDER_ID,
          idempotencyKey: 'a3',
          payload: {},
        }),
      ).resolves.toMatchObject({ kind: 'PERMANENT' });
    });

    it('orderRefundApply vira disputa `pedido:apply_id`, e a resposta vai ao /apply/refund', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/apply/refund': [ok(), ok()],
      });
      const result = await adapter.handleWebhook(context, {
        providerEventId: 'r1',
        headers: {},
        body: {
          type: 'orderRefundApply',
          timestamp: 1_800_000_000,
          data: {
            order_id: ORDER_ID,
            apply_id: APPLY_ID,
            apply_reason: 'faltou item',
            images: ['https://img/1.jpg', 7],
          },
        },
      });
      expect(result.records).toEqual([]);
      expect(result.channelEvents).toEqual([
        {
          orderId: ORDER_ID,
          fullCode: 'HANDSHAKE_DISPUTE',
          createdAt: new Date(1_800_000_000_000).toISOString(),
          metadata: {
            disputeId: `${ORDER_ID}:${APPLY_ID}`,
            action: 'REFUND',
            scenario: 'REFUND',
            message: 'faltou item',
            images: ['https://img/1.jpg'],
          },
        },
      ]);

      await expect(
        adapter.respondDispute(context, `${ORDER_ID}:${APPLY_ID}`, {
          kind: 'ACCEPT',
        }),
      ).resolves.toMatchObject({ ok: true });
      expect(transport.calls.at(-1)!.body).toBe(
        `{"auth_token":"tok-1","order_id":${ORDER_ID},"apply_id":${APPLY_ID},"agree":true}`,
      );
      await adapter.respondDispute(context, `${ORDER_ID}:${APPLY_ID}`, {
        kind: 'REJECT',
        body: { reason: 'entregue completo' },
      });
      expect(transport.calls.at(-1)!.body).toBe(
        `{"auth_token":"tok-1","order_id":${ORDER_ID},"apply_id":${APPLY_ID},"agree":false,"base_reason_id":"430008","base_reason":"Other","custom_reason":"entregue completo"}`,
      );
      await expect(
        adapter.respondDispute(context, 'torto', { kind: 'ACCEPT' }),
      ).rejects.toMatchObject({ code: 'NINETYNINE_FOOD_REFUND_ID_INVALID' });
    });

    it('orderPartialCancel entra na linha do tempo', async () => {
      const { adapter } = harness({});
      const result = await adapter.handleWebhook(context, {
        providerEventId: 'p1',
        headers: {},
        body: {
          type: 'orderPartialCancel',
          timestamp: 1_800_000_000,
          data: { order_id: ORDER_ID },
        },
      });
      expect(result).toEqual({
        records: [],
        channelEvents: [
          {
            orderId: ORDER_ID,
            fullCode: 'ORDER_PARTIALLY_CANCELLED',
            at: new Date(1_800_000_000_000).toISOString(),
          },
        ],
      });
    });
  });

  describe('loja', () => {
    const shop = (biz: number, sub: number) =>
      ok({
        shop_id: '5764619512030167840',
        app_shop_id: 'mawall-teste-001',
        name: 'Loja',
        biz_status: biz,
        sub_biz_status: sub,
      });

    it('le o estado: no ar e aberta = disponivel; fechada vira pausa sem fim', async () => {
      const open = harness({
        '/authtoken/get': [TOKEN()],
        '/shop/shop/detail': [shop(1, 1)],
      });
      await expect(open.adapter.fetchMerchantStatus(context)).resolves.toEqual([
        {
          operation: 'DELIVERY',
          state: 'OK',
          available: true,
          validations: [
            { id: 'sub_biz_status', state: 'OK', message: 'Loja aberta' },
          ],
        },
      ]);
      const closed = harness({
        '/authtoken/get': [TOKEN()],
        '/shop/shop/detail': [shop(2, 3)],
      });
      await expect(
        closed.adapter.fetchMerchantStatus(context),
      ).resolves.toMatchObject([{ state: 'CLOSED', available: false }]);
      await expect(closed.adapter.listInterruptions(context)).resolves.toEqual([
        {
          id: '99food-loja-fechada',
          description: 'Loja fechada na 99Food ate reabrir',
          start: null,
          end: null,
        },
      ]);
    });

    it('le a ficha uma vez por minuto, compartilhada, e fechar atualiza o estado guardado', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/shop/shop/detail': [shop(1, 1)],
        '/shop/shop/setStatus': [ok()],
      });
      await Promise.all([
        adapter.fetchMerchantStatus(context),
        adapter.fetchMerchantDetails(context),
        adapter.listInterruptions(context),
      ]);
      expect(
        transport.calls.filter((call) =>
          call.url.includes('/shop/shop/detail'),
        ),
      ).toHaveLength(1);
      await adapter.createInterruption(context);
      await expect(adapter.listInterruptions(context)).resolves.toHaveLength(1);
      await expect(adapter.fetchMerchantStatus(context)).resolves.toMatchObject(
        [{ state: 'CLOSED', available: false }],
      );
      expect(
        transport.calls.filter((call) =>
          call.url.includes('/shop/shop/detail'),
        ),
      ).toHaveLength(1);
    });

    it('fecha, reabre e liga os pedidos do cliente', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/shop/shop/setStatus': [ok(), ok()],
        '/shop/apply/set': [ok()],
      });
      await expect(adapter.createInterruption(context)).resolves.toEqual({
        id: '99food-loja-fechada',
      });
      expect(transport.calls.at(-1)!.body).toBe(
        '{"auth_token":"tok-1","biz_status":2,"auto_switch":1}',
      );
      await expect(
        adapter.deleteInterruption(context, '99food-loja-fechada'),
      ).resolves.toEqual({ removed: true });
      expect(transport.calls.at(-1)!.body).toBe(
        '{"auth_token":"tok-1","biz_status":1,"auto_switch":1}',
      );
      await expect(
        adapter.deleteInterruption(context, 'outra'),
      ).resolves.toEqual({
        removed: false,
      });
      await adapter.setCustomerRequests(context, {
        cancel: true,
        refund: false,
      });
      expect(transport.calls.at(-1)!.body).toBe(
        '{"auth_token":"tok-1","receive_cancel_apply":1,"receive_refund_apply":0}',
      );
    });

    it('recusa da 99Food ao fechar vira erro, nunca sucesso', async () => {
      const { adapter } = harness({
        '/authtoken/get': [TOKEN()],
        '/shop/shop/setStatus': [errno(40001, 'nao pode')],
      });
      await expect(adapter.createInterruption(context)).rejects.toMatchObject({
        code: 'NINETYNINE_FOOD_SHOP_WRITE_FAILED',
        retryable: false,
      });
    });
  });

  describe('cardapio', () => {
    it('envia o cardapio aninhado no corpo e devolve a tarefa', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/item/item/uploadV2': [ok({ taskID: 'T-1' })],
        '/item/item/getMenuTaskInfo': [ok({ status: 1, message: 'success' })],
      });
      await expect(
        adapter.uploadMenu(context, {
          menus: [{ app_menu_id: 'mawall' }],
          categories: [],
          items: [{ app_item_id: 'p1', price: '100' }],
        }),
      ).resolves.toEqual({ taskId: 'T-1' });
      expect(transport.calls.at(-1)!.body).toBe(
        '{"auth_token":"tok-1","menus":[{"app_menu_id":"mawall"}],"categories":[],"items":[{"app_item_id":"p1","price":"100"}]}',
      );
      await expect(adapter.menuTask(context, 'T-1')).resolves.toMatchObject({
        status: 1,
        message: 'success',
      });
    });
  });

  describe('autorizacao da loja e tarefa do cardapio', () => {
    it('pede o link com app_id cru e o AppShopID, sem token', async () => {
      const { adapter, transport } = harness({
        '/auth/authorizationpage/getUrl': [
          ok({ url: 'https://merchant.99app.com/pt-BR/manager/app-authorize' }),
        ],
      });
      await expect(adapter.authorizationUrl(context)).resolves.toEqual({
        url: 'https://merchant.99app.com/pt-BR/manager/app-authorize',
      });
      expect(transport.calls).toHaveLength(1);
      expect(transport.calls[0].body).toBe(
        '{"app_id":5764607720542439624,"app_shop_id":"mawall-teste-001"}',
      );
    });

    it('recusa da 99Food no link vira erro com o motivo', async () => {
      const { adapter } = harness({
        '/auth/authorizationpage/getUrl': [errno(110006, 'Get app error')],
      });
      await expect(adapter.authorizationUrl(context)).rejects.toMatchObject({
        code: 'NINETYNINE_FOOD_AUTHORIZATION_URL_ERRNO_110006',
      });
    });

    it('acha o numero da tarefa em objeto, lista ou embrulhado', () => {
      expect(menuTaskIdOf({ taskID: 'T-1' })).toBe('T-1');
      expect(menuTaskIdOf([{ taskId: '42' }])).toBe('42');
      expect(menuTaskIdOf({ taskInfo: { task_id: 'X9' } })).toBe('X9');
      expect(menuTaskIdOf({ outra: 1 })).toBeNull();
      expect(menuTaskIdOf(null)).toBeNull();
    });
  });

  describe('verifyWebhookSignature', () => {
    const body = Buffer.from(ORDER_NEW_RAW);
    const signature = createHash('md5')
      .update(ORDER_NEW_RAW + APP_SECRET)
      .digest('hex');

    it('confere MD5(corpo + segredo), pelo parametro ou pelo header', async () => {
      const { adapter } = harness({});
      await expect(
        adapter.verifyWebhookSignature(context, { rawBody: body, signature }),
      ).resolves.toBe(true);
      await expect(
        adapter.verifyWebhookSignature(context, {
          rawBody: body,
          headers: { 'didi-header-sign': signature },
        }),
      ).resolves.toBe(true);
    });

    it('recusa assinatura errada, ausente e credencial ilegivel', async () => {
      const { adapter } = harness({});
      await expect(
        adapter.verifyWebhookSignature(context, {
          rawBody: body,
          signature: 'f'.repeat(32),
        }),
      ).resolves.toBe(false);
      await expect(
        adapter.verifyWebhookSignature(context, { rawBody: body }),
      ).resolves.toBe(false);
      await expect(
        adapter.verifyWebhookSignature(
          { ...context, secretRef: null },
          { rawBody: body, signature },
        ),
      ).resolves.toBe(false);
    });
  });

  describe('entrega propria e motivos de cancelamento', () => {
    it('codigo certo conclui na 99Food; codigo errado e resposta, nao falha', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/selfdelivery/verifyDeliveryCode': [
          ok({}),
          errno(30001, 'code error'),
        ],
      });
      await expect(
        adapter.verifyDeliveryCode(context, ORDER_ID, ' 0173 '),
      ).resolves.toEqual({ valid: true });
      const call = transport.calls.at(-1)!;
      expect(`${call.method} ${new URL(call.url).pathname}`).toBe(
        'POST /v1/order/selfdelivery/verifyDeliveryCode',
      );
      // order_id sai como inteiro cru, sem perder digitos.
      expect(call.body).toBe(
        `{"auth_token":"tok-1","order_id":${ORDER_ID},"delivery_code":173}`,
      );
      await expect(
        adapter.verifyDeliveryCode(context, ORDER_ID, '9999'),
      ).resolves.toEqual({ valid: false });
    });

    it('codigo vazio ou com letra nem sai para a rede', async () => {
      const { adapter, transport } = harness({});
      await expect(
        adapter.verifyDeliveryCode(context, ORDER_ID, ''),
      ).resolves.toEqual({ valid: false });
      await expect(
        adapter.verifyDeliveryCode(context, ORDER_ID, '01a3'),
      ).resolves.toEqual({ valid: false });
      expect(transport.calls).toHaveLength(0);
    });

    it('porta fora do ar LANCA (a tela pede para tentar de novo)', async () => {
      const { adapter } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/selfdelivery/verifyDeliveryCode': [{ status: 503, body: '' }],
      });
      await expect(
        adapter.verifyDeliveryCode(context, ORDER_ID, '0173'),
      ).rejects.toMatchObject({
        code: 'NINETYNINE_FOOD_DELIVERY_CODE_UNAVAILABLE',
      });
    });

    it('lista os 12 motivos do portal, sem rede, e o texto do operador vai junto', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/cancel': [ok()],
      });
      const reasons = await adapter.fetchCancellationReasons(context, ORDER_ID);
      expect(reasons.map((r) => r.code)).toEqual([
        '1010',
        '1020',
        '1030',
        '1040',
        '1050',
        '1060',
        '1070',
        '1071',
        '1072',
        '1073',
        '1074',
        '1080',
      ]);
      expect(reasons.find((r) => r.code === '1060')!.description).toContain(
        'so entrega propria',
      );
      expect(transport.calls).toHaveLength(0);

      // O servico de revisao enfileira `{ code, description }`.
      await expect(
        adapter.sendCommand(context, {
          type: commandType('REQUEST_CANCELLATION'),
          externalId: ORDER_ID,
          idempotencyKey: 'c-1073',
          payload: { code: '1073', description: 'cliente nao existe' },
        }),
      ).resolves.toMatchObject({ kind: 'SUCCESS' });
      expect(transport.calls.at(-1)!.body).toBe(
        `{"auth_token":"tok-1","order_id":${ORDER_ID},"reason_id":1073,"reason":"cliente nao existe"}`,
      );
    });
  });

  describe('token por loja', () => {
    it('reaproveita o token em cache entre chamadas', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/ready': [ok()],
      });
      const ready = {
        type: commandType('READY_TO_PICKUP'),
        externalId: ORDER_ID,
        idempotencyKey: 'k',
      };
      await adapter.sendCommand(context, ready);
      await adapter.sendCommand(context, ready);
      expect(urls(transport)).toEqual([
        'GET /v1/auth/authtoken/get',
        'POST /v1/order/order/ready',
        'POST /v1/order/order/ready',
      ]);
    });

    it('renova quando a loja ainda nao tem token', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [errno(10102, 'no token'), TOKEN('tok-novo')],
        '/authtoken/refresh': [ok(true)],
      });
      await expect(adapter.testConnection(context)).resolves.toEqual({
        ok: true,
        code: 'NINETYNINE_FOOD_TOKEN_OK',
      });
      expect(urls(transport)).toEqual([
        'GET /v1/auth/authtoken/get',
        'GET /v1/auth/authtoken/refresh',
        'GET /v1/auth/authtoken/get',
      ]);
      const query = new URL(transport.calls[0].url).searchParams;
      expect(query.get('app_id')).toBe('5764607720542439624');
      expect(query.get('app_shop_id')).toBe('mawall-teste-001');
    });

    it('renova quando o token devolvido ja esta perto de vencer', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [
          ok({
            auth_token: 'velho',
            token_expiration_time: Math.floor(NOW / 1000) + 60,
          }),
          TOKEN('novo'),
        ],
        '/authtoken/refresh': [ok(true)],
      });
      await adapter.testConnection(context);
      expect(urls(transport)).toContain('GET /v1/auth/authtoken/refresh');
    });

    it('reporta credencial recusada sem lancar', async () => {
      const { adapter } = harness({
        '/authtoken/get': [errno(10001)],
        '/authtoken/refresh': [errno(10001)],
      });
      await expect(adapter.testConnection(context)).resolves.toEqual({
        ok: false,
        code: 'NINETYNINE_FOOD_CREDENTIALS_REFUSED',
      });
    });
  });

  describe('sendCommand', () => {
    const accept = {
      type: commandType('ACCEPT_ORDER'),
      externalId: ORDER_ID,
      idempotencyKey: 'k1',
    };

    it('confirma com o order_id escrito como numero de 64 bits', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN('tok-1')],
        '/order/order/confirm': [ok()],
      });
      await expect(adapter.sendCommand(context, accept)).resolves.toEqual({
        kind: 'SUCCESS',
      });
      const call = transport.calls.at(-1)!;
      expect(call.method).toBe('POST');
      expect(call.body).toBe(`{"auth_token":"tok-1","order_id":${ORDER_ID}}`);
    });

    it('guarda o requestId da 99Food no diario, no sucesso e na recusa', async () => {
      const sucesso = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/confirm': [
          {
            status: 200,
            body: { errno: 0, errmsg: 'ok', requestId: '1f48959a53c09f2d' },
          },
        ],
      });
      await expect(
        sucesso.adapter.sendCommand(context, accept),
      ).resolves.toEqual({
        kind: 'SUCCESS',
        providerRef: 'requestId:1f48959a53c09f2d',
      });

      const recusa = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/confirm': [
          {
            status: 200,
            body: {
              errno: 20301,
              errmsg: 'order status error',
              requestId: 'abc-123',
            },
          },
        ],
      });
      await expect(
        recusa.adapter.sendCommand(context, accept),
      ).resolves.toEqual({
        kind: 'PERMANENT',
        error:
          'NINETYNINE_FOOD_ERRNO_20301: order status error (requestId abc-123)',
      });

      // requestId torto nao entra em log nem em diario.
      const torto = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/confirm': [
          {
            status: 200,
            body: { errno: 0, errmsg: 'ok', requestId: 'x y\n<z>' },
          },
        ],
      });
      await expect(torto.adapter.sendCommand(context, accept)).resolves.toEqual(
        {
          kind: 'SUCCESS',
        },
      );
    });

    it('trata 200 com errno diferente de zero como recusa definitiva', async () => {
      const { adapter } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/confirm': [errno(20301, 'order status error')],
      });
      await expect(adapter.sendCommand(context, accept)).resolves.toEqual({
        kind: 'PERMANENT',
        error: 'NINETYNINE_FOOD_ERRNO_20301: order status error',
      });
    });

    it('renova o token e repete UMA vez quando a 99Food o recusa', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN('velho'), TOKEN('novo')],
        '/authtoken/refresh': [ok(true)],
        '/order/order/confirm': [errno(10100, 'token invalid'), ok()],
      });
      await expect(adapter.sendCommand(context, accept)).resolves.toEqual({
        kind: 'SUCCESS',
      });
      expect(urls(transport)).toEqual([
        'GET /v1/auth/authtoken/get',
        'POST /v1/order/order/confirm',
        'GET /v1/auth/authtoken/refresh',
        'GET /v1/auth/authtoken/get',
        'POST /v1/order/order/confirm',
      ]);
      expect(transport.calls.at(-1)!.body).toContain('"auth_token":"novo"');
    });

    it('separa indisponibilidade, recusa HTTP e efeito desconhecido', async () => {
      const cases: Array<[ScriptEntry, string]> = [
        [{ status: 503, body: 'x' }, 'TRANSIENT'],
        [{ status: 429, body: 'x' }, 'TRANSIENT'],
        [{ status: 400, body: 'x' }, 'PERMANENT'],
        [{ status: 200, body: '<html>' }, 'UNKNOWN'],
        [{ kind: 'timeout' }, 'UNKNOWN'],
      ];
      for (const [reply, kind] of cases) {
        const { adapter } = harness({
          '/authtoken/get': [TOKEN()],
          '/order/order/confirm': [reply],
        });
        await expect(
          adapter.sendCommand(context, accept),
        ).resolves.toMatchObject({ kind });
      }
    });

    it('cancela so com reason_id da lista aceita', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN('t')],
        '/order/order/cancel': [ok()],
      });
      const cancel = (payload?: Record<string, unknown>) =>
        adapter.sendCommand(context, {
          type: commandType('REQUEST_CANCELLATION'),
          externalId: ORDER_ID,
          idempotencyKey: 'k2',
          payload,
        });
      await expect(cancel()).resolves.toMatchObject({ kind: 'PERMANENT' });
      await expect(cancel({ reasonId: 9999 })).resolves.toMatchObject({
        kind: 'PERMANENT',
      });
      expect(transport.calls).toHaveLength(0);

      await expect(
        cancel({ reasonId: '1010', reason: 'sem estoque' }),
      ).resolves.toEqual({ kind: 'SUCCESS' });
      expect(transport.calls.at(-1)!.body).toBe(
        `{"auth_token":"t","order_id":${ORDER_ID},"reason_id":1010,"reason":"sem estoque"}`,
      );
    });

    it('comeco do preparo e sucesso sem rede; saiu para entrega usa o Order Ready', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/ready': [ok()],
      });
      await expect(
        adapter.sendCommand(context, {
          type: commandType('START_PREPARATION'),
          externalId: ORDER_ID,
          idempotencyKey: 'p1',
        }),
      ).resolves.toEqual({
        kind: 'SUCCESS',
        providerRef: 'sem-chamada:99food-nao-tem-inicio-de-preparo',
      });
      expect(transport.calls).toHaveLength(0);

      await expect(
        adapter.sendCommand(context, {
          type: commandType('DISPATCH_ORDER'),
          externalId: ORDER_ID,
          idempotencyKey: 'p2',
        }),
      ).resolves.toMatchObject({ kind: 'SUCCESS' });
      expect(urls(transport).at(-1)).toBe('POST /v1/order/order/ready');
      expect(adapter.supportedCommands).toEqual(
        expect.arrayContaining(['START_PREPARATION', 'DISPATCH_ORDER']),
      );
    });

    it('se a porta recusa o POST (405), tenta UMA vez por GET', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/ready': [{ status: 405, body: '' }, ok()],
      });
      await expect(
        adapter.sendCommand(context, {
          type: commandType('READY_TO_PICKUP'),
          externalId: ORDER_ID,
          idempotencyKey: 'p3',
        }),
      ).resolves.toMatchObject({ kind: 'SUCCESS' });
      expect(urls(transport).slice(-2)).toEqual([
        'POST /v1/order/order/ready',
        'GET /v1/order/order/ready',
      ]);
    });

    it('marca entregue por POST e recusa comando fora da lista e ID torto', async () => {
      const { adapter, transport } = harness({
        '/authtoken/get': [TOKEN()],
        '/order/order/delivered': [ok()],
      });
      await expect(
        adapter.sendCommand(context, {
          type: commandType('CONCLUDE_ORDER'),
          externalId: ORDER_ID,
          idempotencyKey: 'k3',
        }),
      ).resolves.toEqual({ kind: 'SUCCESS' });
      expect(urls(transport).at(-1)).toBe('POST /v1/order/order/delivered');

      const before = transport.calls.length;
      await expect(
        adapter.sendCommand(context, {
          type: commandType('REPORT_ARRIVED_AT_ORIGIN'),
          externalId: ORDER_ID,
          idempotencyKey: 'k4',
        }),
      ).resolves.toMatchObject({ kind: 'PERMANENT' });
      await expect(
        adapter.sendCommand(context, { ...accept, externalId: 'abc; drop' }),
      ).resolves.toMatchObject({ kind: 'PERMANENT' });
      expect(transport.calls).toHaveLength(before);
    });
  });

  describe('funcoes puras', () => {
    it('jsonBody escreve inteiro cru e escapa texto', () => {
      expect(
        jsonBody({
          a: 'x"y',
          order_id: { rawInteger: ORDER_ID },
          n: 3,
          vazio: null,
        }),
      ).toBe(`{"a":"x\\"y","order_id":${ORDER_ID},"n":3}`);
    });

    it('readCredentials aceita segredo em JSON ou texto puro e exige os tres', () => {
      const config = { merchantId: 'loja', appId: '123' };
      expect(readCredentials('{"appSecret":"s"}', config)).toEqual({
        appId: '123',
        appSecret: 's',
        appShopId: 'loja',
      });
      expect(readCredentials('texto-puro', config)).toMatchObject({
        appSecret: 'texto-puro',
      });
      expect(readCredentials('{"outro":1}', config)).toBeNull();
      expect(readCredentials('s', { merchantId: 'loja' })).toBeNull();
      expect(readCredentials('s', { appId: '123' })).toBeNull();
      expect(
        readCredentials('s', { ...config, appId: 'nao-numero' }),
      ).toBeNull();
    });
  });
});
