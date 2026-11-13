import { createHash } from 'node:crypto';
import {
  NINETYNINE_FOOD_PROVIDER,
  ninetyNineFoodEventKey,
  ninetyNineFoodWebhookSignatureMatches,
  normalizeNinetyNineFoodEvent,
  parseNinetyNineFoodJson,
  signNinetyNineFoodRequest,
} from './ninetynine-food.protocol';

describe('99Food protocol', () => {
  describe('parseNinetyNineFoodJson', () => {
    it('preserva os IDs de 64 bits que o JSON.parse arredonda', () => {
      const raw =
        '{"app_id":5764607584567296012,"data":{"order_id":5764607801871631353}}';
      // A prova do defeito que a funcao existe para evitar.
      expect(
        String(
          (JSON.parse(raw) as { data: { order_id: number } }).data.order_id,
        ),
      ).not.toBe('5764607801871631353');

      expect(parseNinetyNineFoodJson(raw)).toEqual({
        app_id: '5764607584567296012',
        data: { order_id: '5764607801871631353' },
      });
    });

    it('deixa numeros curtos, negativos e decimais como numero', () => {
      expect(
        parseNinetyNineFoodJson(
          '{"phone":12345678902,"price":2500,"lat":-19.9440597,"n":-7,"e":1e3,"t":true,"z":null}',
        ),
      ).toEqual({
        phone: 12345678902,
        price: 2500,
        lat: -19.9440597,
        n: -7,
        e: 1000,
        t: true,
        z: null,
      });
    });

    it('nao mexe em digitos dentro de strings, nem com aspas escapadas', () => {
      const raw =
        '{"remark":"ligar \\"5764607801871631353\\" antes","id":"5764607801871631353"}';
      expect(parseNinetyNineFoodJson(raw)).toEqual({
        remark: 'ligar "5764607801871631353" antes',
        id: '5764607801871631353',
      });
    });

    it('trata inteiros longos em arrays e o limite de 15/16 digitos', () => {
      expect(
        parseNinetyNineFoodJson(
          '[999999999999999,1000000000000000,-5764607801871631353]',
        ),
      ).toEqual([999999999999999, '1000000000000000', '-5764607801871631353']);
    });

    it('aceita Buffer e lanca SyntaxError em texto que nao e JSON', () => {
      expect(parseNinetyNineFoodJson(Buffer.from('{"a":1}'))).toEqual({ a: 1 });
      expect(() => parseNinetyNineFoodJson('{"a":')).toThrow(SyntaxError);
    });
  });

  describe('ninetyNineFoodWebhookSignatureMatches', () => {
    const secret = 'segredo-de-teste';
    const body = '{"app_id":123,"type":"orderNew","data":{"order_id":1}}';
    const signature = createHash('md5')
      .update(body + secret)
      .digest('hex');

    it('aceita MD5(corpo cru + segredo), em qualquer caixa', () => {
      expect(
        ninetyNineFoodWebhookSignatureMatches(body, signature, secret),
      ).toBe(true);
      expect(
        ninetyNineFoodWebhookSignatureMatches(
          Buffer.from(body),
          ` ${signature.toUpperCase()} `,
          secret,
        ),
      ).toBe(true);
    });

    it('recusa corpo alterado, segredo errado e corpo reserializado', () => {
      expect(
        ninetyNineFoodWebhookSignatureMatches(`${body} `, signature, secret),
      ).toBe(false);
      expect(
        ninetyNineFoodWebhookSignatureMatches(body, signature, 'outro'),
      ).toBe(false);
      expect(
        ninetyNineFoodWebhookSignatureMatches(
          JSON.stringify(JSON.parse(body), null, 1),
          signature,
          secret,
        ),
      ).toBe(false);
    });

    it('recusa assinatura ausente, malformada ou segredo vazio', () => {
      for (const bad of [null, undefined, '', 'abc', `${signature}00`]) {
        expect(ninetyNineFoodWebhookSignatureMatches(body, bad, secret)).toBe(
          false,
        );
      }
      expect(ninetyNineFoodWebhookSignatureMatches(body, signature, '')).toBe(
        false,
      );
      expect(ninetyNineFoodWebhookSignatureMatches(body, signature, null)).toBe(
        false,
      );
      // MD5 do corpo SEM segredo nao pode fechar com segredo vazio.
      expect(
        ninetyNineFoodWebhookSignatureMatches(
          body,
          createHash('md5').update(body).digest('hex'),
          '',
        ),
      ).toBe(false);
    });
  });

  describe('signNinetyNineFoodRequest', () => {
    it('monta a string assinada do exemplo do portal', () => {
      // Parametros do exemplo PHP da pagina "Authentication & Signature
      // Mechanism". O `sign` IMPRESSO la (d471...e25a) nao e reproduzivel:
      // nem com o segredo declarado no codigo, nem com o que aparece no fim
      // da string `toSign` do proprio exemplo — a pagina mistura saidas de
      // execucoes diferentes. O que se prova aqui e o ALGORITMO descrito
      // (ordenar, `k=v` com `&`, segredo colado no fim, MD5); a prova contra
      // o servidor de verdade fica para a primeira chamada assinada no
      // sandbox (`/v1/shop/shop/list`).
      const secret = '1234567890abcdef1234567890abcdef';
      expect(
        signNinetyNineFoodRequest(
          { app_id: 12345, page_size: 30, page_no: 1, timestamp: 1623814795 },
          secret,
        ),
      ).toBe(
        createHash('md5')
          .update(
            `app_id=12345&page_no=1&page_size=30&timestamp=1623814795${secret}`,
          )
          .digest('hex'),
      );
    });

    it('ignora vazios e o proprio sign, e trata array/objeto como "Array"', () => {
      const secret = 's';
      const expected = createHash('md5')
        .update(`a=1&b=Array&c=Array&d=false${secret}`)
        .digest('hex');
      expect(
        signNinetyNineFoodRequest(
          {
            d: false,
            c: { x: 1 },
            b: [1, 2],
            a: '1',
            vazio: '',
            nulo: null,
            indefinido: undefined,
            sign: 'nao-entra',
          },
          secret,
        ),
      ).toBe(expected);
    });

    it('nao depende da ordem em que os parametros foram escritos', () => {
      expect(signNinetyNineFoodRequest({ b: 2, a: 1, app_id: '9' }, 'x')).toBe(
        signNinetyNineFoodRequest({ app_id: '9', a: 1, b: 2 }, 'x'),
      );
    });
  });

  describe('normalizeNinetyNineFoodEvent', () => {
    it('saneia o envelope de um orderNew com IDs como texto', () => {
      const raw =
        '{"app_id":5764607584567296012,"app_shop_id":"mawall-teste-001","timestamp":1615432308,"type":"orderNew","data":{"order_id":1152921547153933576,"order_info":{"status":100}}}';
      const event = normalizeNinetyNineFoodEvent(parseNinetyNineFoodJson(raw));
      expect(event).toMatchObject({
        appId: '5764607584567296012',
        appShopId: 'mawall-teste-001',
        type: 'orderNew',
        timestamp: 1615432308,
        orderId: '1152921547153933576',
        applyId: null,
      });
      expect(event.data).toEqual({
        order_id: '1152921547153933576',
        order_info: { status: 100 },
      });
    });

    it('le apply_id e aceita data como string JSON', () => {
      const event = normalizeNinetyNineFoodEvent({
        app_id: '1',
        app_shop_id: '0001',
        type: 'orderCancelApply',
        timestamp: 1592970557,
        data: '{"order_id":1152921654762996500,"apply_id":1152921654813328100}',
      });
      expect(event.orderId).toBe('1152921654762996500');
      expect(event.applyId).toBe('1152921654813328100');
    });

    it('descarta ID que ja chegou arredondado como number', () => {
      // Corpo do express.json(): o ID longo ja perdeu digitos e nao pode
      // seguir adiante fingindo ser o pedido certo.
      const event = normalizeNinetyNineFoodEvent(
        JSON.parse(
          '{"type":"orderCancel","data":{"order_id":5764607801871631353}}',
        ),
      );
      expect(event.orderId).toBeNull();
      expect(event.type).toBe('orderCancel');
    });

    it('nunca lanca com corpo torto', () => {
      for (const body of [null, undefined, 'x', 7, [], { data: 'nao-json' }]) {
        expect(() => normalizeNinetyNineFoodEvent(body)).not.toThrow();
      }
      expect(normalizeNinetyNineFoodEvent(null)).toEqual({
        appId: null,
        appShopId: null,
        type: null,
        timestamp: null,
        orderId: null,
        applyId: null,
        data: null,
      });
    });
  });

  describe('ninetyNineFoodEventKey', () => {
    it('e estavel para o mesmo corpo e muda quando o corpo muda', () => {
      const event = { type: 'orderNew', orderId: '42' };
      const key = ninetyNineFoodEventKey(event, '{"a":1}');
      expect(key).toBe(ninetyNineFoodEventKey(event, Buffer.from('{"a":1}')));
      expect(key).not.toBe(ninetyNineFoodEventKey(event, '{"a":2}'));
      expect(key.startsWith('orderNew:42:')).toBe(true);
      // O recibo guarda a chave em coluna de 191 caracteres.
      expect(key.length).toBeLessThanOrEqual(191);
    });
  });

  it('a chave do provider passa na regra do registro de adapters', () => {
    expect(NINETYNINE_FOOD_PROVIDER).toMatch(/^[a-z][a-z0-9-]{1,62}$/);
  });
});
