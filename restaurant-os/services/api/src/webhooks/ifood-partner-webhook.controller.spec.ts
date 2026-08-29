import { HTTP_CODE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { Request } from 'express';
import { handlerOf } from '../testing/controller-metadata';
import { PUBLIC_ROUTE_KEY } from '../auth/decorators/public-route.decorator';
import {
  IfoodPartnerWebhookController,
  ifoodSafeHeaders,
} from './ifood-partner-webhook.controller';

describe('fronteira de headers do webhook do iFood', () => {
  it('repassa so metadado publico ao adapter', () => {
    const result = ifoodSafeHeaders({
      authorization: 'Bearer segredo',
      cookie: 'session=segredo',
      'x-ifood-signature': 'assinatura',
      'x-ifood-event-type': 'PLACED',
      'content-type': 'application/json',
    });

    // A assinatura NAO atravessa: o que nao chega no adapter nao vaza no log
    // dele.
    expect(result).toEqual({
      'content-type': 'application/json',
      'x-ifood-event-type': 'PLACED',
    });
  });
});

describe('contrato da rota do webhook do iFood', () => {
  it('responde 202, que e o que mantem a loja marcada como online', () => {
    const code = Reflect.getMetadata(
      HTTP_CODE_METADATA,
      handlerOf(IfoodPartnerWebhookController.prototype, 'receive'),
    );

    expect(code).toBe(202);
  });

  it('fica no caminho combinado com o parceiro', () => {
    const controller = Reflect.getMetadata(
      PATH_METADATA,
      IfoodPartnerWebhookController,
    );
    const handler = Reflect.getMetadata(
      PATH_METADATA,
      handlerOf(IfoodPartnerWebhookController.prototype, 'receive'),
    );

    expect(`${controller}/${handler}`).toBe(
      'webhooks/providers/ifood/:publicId',
    );
  });

  it('a URL UNICA por app (P1-3) existe, responde 202 e mora ao lado da antiga', () => {
    // O Portal do parceiro aceita UMA URL HTTPS por app; os eventos de todos
    // os merchants chegam nela sem publicId. A rota antiga continua, por
    // compat com cadastros ja feitos.
    const handler = handlerOf(
      IfoodPartnerWebhookController.prototype,
      'receiveForApp',
    );
    const controller = Reflect.getMetadata(
      PATH_METADATA,
      IfoodPartnerWebhookController,
    );

    expect(`${controller}/${Reflect.getMetadata(PATH_METADATA, handler)}`).toBe(
      'webhooks/providers/ifood',
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(202);
  });

  it('a URL unica entrega publicId NULO e o IP de origem ao servico', async () => {
    const receive = jest.fn();
    const controller = new IfoodPartnerWebhookController({
      receive,
    } as never);

    // `await`: a rota devolve promessa. Solta, uma rejeicao dela escapava do
    // caso como unhandled rejection e o teste continuava verde.
    await controller.receiveForApp('sig', {
      headers: { 'content-type': 'application/json' },
      body: { id: 'evt-1', merchantId: 'merchant-1' },
      rawBody: Buffer.from('{}'),
      ip: '34.202.11.230',
    } as never);

    expect(receive).toHaveBeenCalledWith(
      expect.objectContaining({
        publicId: null,
        signature: 'sig',
        ip: '34.202.11.230',
        body: { id: 'evt-1', merchantId: 'merchant-1' },
      }),
    );
  });

  it('a URL por conexao tambem leva o IP (a allowlist vale nas duas)', async () => {
    const receive = jest.fn();
    const controller = new IfoodPartnerWebhookController({
      receive,
    } as never);

    await controller.receive('public-1', undefined, {
      headers: {},
      body: undefined,
      ip: '::ffff:34.202.11.230',
    } as never);

    expect(receive).toHaveBeenCalledWith(
      expect.objectContaining({
        publicId: 'public-1',
        ip: '::ffff:34.202.11.230',
      }),
    );
  });

  it('declara quem a autentica, ja que o JWT nao a alcanca', () => {
    const reason = Reflect.getMetadata(
      PUBLIC_ROUTE_KEY,
      IfoodPartnerWebhookController,
    );

    expect(reason).toMatch(/assinatura/i);
    expect(reason).toMatch(/HMAC/);
  });

  it('entrega corpo vazio quando o raw body nao existe, em vez de quebrar', async () => {
    // Sem raw body nao ha o que assinar: a requisicao segue e o verificador
    // reprova. Quebrar aqui daria 500 onde o certo e 401.
    const receive = jest.fn();
    const controller = new IfoodPartnerWebhookController({
      receive,
    } as never);

    // O `await` e parte da prova deste caso: "em vez de quebrar" so vale se a
    // promessa RESOLVER. Sem ele, uma rejeicao passaria despercebida.
    await controller.receive('public-1', undefined, {
      headers: {},
      body: undefined,
    } as never);

    expect(receive).toHaveBeenCalledWith(
      expect.objectContaining({
        signature: null,
        rawBody: Buffer.alloc(0),
        // Sem IP no socket a allowlist ligada recusa; o servico decide.
        ip: null,
      }),
    );
  });
});
