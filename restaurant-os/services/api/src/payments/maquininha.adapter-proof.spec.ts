import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { MercadoPagoPointClient } from './mercadopago-point.client';
import {
  PointTerminalUnavailableError,
  type PointIntentInput,
} from './point-terminal.port';
import type { MercadoPagoCredential } from './mercadopago.client';

/**
 * PROVA DE ADAPTER DA MAQUININHA — o que sai pela rede, e em que unidade.
 *
 * O caso mais importante deste arquivo e o primeiro, e ele nao parece
 * importante: o valor. `POST /v1/payments` — o endpoint que o Pix e o cartao
 * online usam — recebe REAIS com casa decimal; a API da maquininha recebe
 * CENTAVOS inteiros. Mesmo host, mesma credencial, unidades diferentes.
 *
 * Um erro ali nao levanta excecao nenhuma: cobra R$ 0,45 de uma conta de
 * R$ 45,00, ou R$ 4.500,00 dela. O primeiro so aparece no fechamento do mes; o
 * segundo aparece na cara do cliente, na mesa. Nao ha teste de tipo que pegue
 * isso — `number` e `number` — entao ele so existe se alguem escrever.
 *
 * NADA AQUI FOI MEDIDO CONTRA UMA MAQUININHA. `BLK-TEF-001` e BLOCKED_HARDWARE:
 * a evidencia que o fecha e venda, cancelamento, queda, retomada e settlement em
 * aparelho real. O que o proprio registro do bloqueio autoriza — "protocolo
 * tipado e terminal fake" — e isto. Estes casos fixam o mapeamento contra o
 * contrato PUBLICADO; o valor deles nao e provar que o provedor se comporta
 * assim, e sim garantir que, quando a homologacao corrigir uma linha, ela
 * corrija UMA linha e o resto continue provado.
 */

const CONTA = '516844801';
const APARELHO = 'GERTEC_MP35P__8701234567890123';

function credencial(
  accessToken = 'TEST-token-da-filial',
): MercadoPagoCredential {
  return {
    accessToken,
    accountRef: CONTA,
    environment: 'sandbox',
    notificationUrl: 'https://api.exemplo/webhooks/mercadopago',
  };
}

type Enviado = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
};

function transporte(...respostas: Array<{ status: number; body?: unknown }>) {
  const enviados: Enviado[] = [];
  let indice = 0;
  const request = jest.fn().mockImplementation((req: Enviado) => {
    enviados.push(req);
    const resposta = respostas[Math.min(indice, respostas.length - 1)];
    indice += 1;
    return Promise.resolve({
      status: resposta.status,
      body: resposta.body,
    });
  });
  return { http: { request }, enviados };
}

const INTENCAO: PointIntentInput = {
  deviceId: APARELHO,
  amountCents: 4500,
  kind: 'credit',
  installments: 3,
  externalReference: 'ch-1',
  idempotencyKey: 'ch-1',
  printReceipt: true,
};

function intencaoAberta(extra: Record<string, unknown> = {}) {
  return {
    id: 'intent-1',
    state: 'OPEN',
    device_id: APARELHO,
    amount: 4500,
    ...extra,
  };
}

describe('adapter da maquininha — a unidade do valor', () => {
  it('o valor sai em CENTAVOS inteiros, e nao em reais', async () => {
    const { http, enviados } = transporte({
      status: 201,
      body: intencaoAberta(),
    });
    await new MercadoPagoPointClient(credencial(), http).createIntent(INTENCAO);

    const corpo = JSON.parse(enviados[0].body ?? '{}') as {
      amount: number;
    };
    expect(corpo.amount).toBe(4500);
    // As duas formas de errar, ditas explicitamente para que uma regressao
    // nomeie o defeito em vez de mostrar so um numero diferente.
    expect(corpo.amount).not.toBe(45);
    expect(corpo.amount).not.toBe(45.0);
    expect(Number.isInteger(corpo.amount)).toBe(true);
  });

  it.each([[1129], [7], [1], [999999]])(
    '%i centavos atravessam sem conversao',
    async (centavos) => {
      /*
       * Os valores nao sao aleatorios: 1129 e 7 sao exatamente os que quebram
       * `x / 100` em ponto flutuante (11.290000000000001, 0.07). Se algum dia
       * alguem "uniformizar" este adapter com o de Pix, e aqui que aparece.
       */
      const { http, enviados } = transporte({
        status: 201,
        body: intencaoAberta({ amount: centavos }),
      });
      await new MercadoPagoPointClient(credencial(), http).createIntent({
        ...INTENCAO,
        amountCents: centavos,
      });
      expect(JSON.parse(enviados[0].body ?? '{}').amount).toBe(centavos);
    },
  );

  it('o valor capturado volta em centavos, sem conversao na volta', async () => {
    const { http } = transporte({
      status: 200,
      body: intencaoAberta({
        state: 'FINISHED',
        amount: 4500,
        payment: { id: 987654321 },
      }),
    });
    const retrato = await new MercadoPagoPointClient(
      credencial(),
      http,
    ).consultIntent('intent-1');
    expect(retrato.paidCents).toBe(4500);
  });

  it('valor invalido nem chega a sair — recusa antes da rede', async () => {
    const { http, enviados } = transporte({ status: 201 });
    const client = new MercadoPagoPointClient(credencial(), http);
    await expect(
      client.createIntent({ ...INTENCAO, amountCents: 0 }),
    ).rejects.toBeInstanceOf(IntegrationAdapterError);
    await expect(
      client.createIntent({ ...INTENCAO, amountCents: 12.5 }),
    ).rejects.toBeInstanceOf(IntegrationAdapterError);
    expect(enviados).toHaveLength(0);
  });
});

describe('adapter da maquininha — a ordem que sai', () => {
  it('debito nao parcela, mesmo que quem chame peca parcelas', async () => {
    // Defesa em profundidade: o servico ja recusa antes. Aqui a garantia e que
    // NENHUM caminho consegue mandar `installments: 3` num debito, porque o
    // provedor ignoraria o campo, cobraria a vista, e a comanda ficaria com um
    // parcelamento gravado que nunca existiu.
    const { http, enviados } = transporte({
      status: 201,
      body: intencaoAberta(),
    });
    await new MercadoPagoPointClient(credencial(), http).createIntent({
      ...INTENCAO,
      kind: 'debit',
      installments: 3,
    });
    const corpo = JSON.parse(enviados[0].body ?? '{}');
    expect(corpo.payment.type).toBe('debit_card');
    expect(corpo.payment.installments).toBe(1);
  });

  it('os juros do parcelamento sao da LOJA, e nao do cliente', async () => {
    /*
     * `buyer` mudaria o valor que a maquininha pede para um numero DIFERENTE do
     * que esta na comanda. A conta fecharia com um total e o extrato traria
     * outro, e o operador passaria o fechamento procurando a diferenca.
     */
    const { http, enviados } = transporte({
      status: 201,
      body: intencaoAberta(),
    });
    await new MercadoPagoPointClient(credencial(), http).createIntent(INTENCAO);
    expect(JSON.parse(enviados[0].body ?? '{}').payment.installments_cost).toBe(
      'seller',
    );
  });

  it('a nossa referencia viaja, e e ela que amarra o webhook a linha', async () => {
    const { http, enviados } = transporte({
      status: 201,
      body: intencaoAberta(),
    });
    await new MercadoPagoPointClient(credencial(), http).createIntent(INTENCAO);
    const corpo = JSON.parse(enviados[0].body ?? '{}');
    expect(corpo.additional_info.external_reference).toBe('ch-1');
    expect(enviados[0].headers['X-Idempotency-Key']).toBe('ch-1');
    // E a ordem vai para O APARELHO DA URL. Uma filial cobrando na maquininha
    // de outra e a mesma classe de defeito que cobrar na conta errada, com um
    // cliente parado esperando um aparelho que esta longe dele.
    expect(enviados[0].url).toContain(encodeURIComponent(APARELHO));
  });

  it('cada filial fala com o provedor pelo token dela', async () => {
    const a = transporte({ status: 201, body: intencaoAberta() });
    const b = transporte({ status: 201, body: intencaoAberta() });
    await new MercadoPagoPointClient(
      credencial('TEST-token-da-filial-a'),
      a.http,
    ).createIntent(INTENCAO);
    await new MercadoPagoPointClient(
      credencial('TEST-token-da-filial-b'),
      b.http,
    ).createIntent(INTENCAO);

    expect(a.enviados[0].headers.Authorization).toBe(
      'Bearer TEST-token-da-filial-a',
    );
    expect(a.enviados[0].headers.Authorization).not.toBe(
      b.enviados[0].headers.Authorization,
    );
  });
});

describe('adapter da maquininha — os estados, sem balde de "outros"', () => {
  async function consultar(state: string, extra: Record<string, unknown> = {}) {
    const { http } = transporte({
      status: 200,
      body: intencaoAberta({ state, ...extra }),
    });
    return new MercadoPagoPointClient(credencial(), http).consultIntent(
      'intent-1',
    );
  }

  it.each([
    ['OPEN', 'OPEN'],
    ['ON_TERMINAL', 'ON_TERMINAL'],
    ['PROCESSING', 'PROCESSING'],
    ['FINISHED', 'FINISHED'],
    ['CANCELED', 'CANCELED'],
    // O provedor tambem abandona intencoes que ninguem atendeu. Do ponto de
    // vista da comanda isso e um cancelamento: nao houve pagamento.
    ['ABANDONED', 'CANCELED'],
    ['ERROR', 'ERROR'],
  ])('%s vira %s', async (bruto, esperado) => {
    expect((await consultar(bruto)).state).toBe(esperado);
  });

  it('estado DESCONHECIDO derruba a leitura, e nao vira desfecho inventado', async () => {
    /*
     * A alternativa seria um `default`, e as duas opcoes sao ruins de um jeito
     * diferente: `ERROR` inventaria uma recusa que o emissor nao deu, e
     * `PROCESSING` deixaria a cobranca esperando para sempre um estado que
     * nunca mais muda. Erro RETENTAVEL mantem a linha aberta e faz alguem
     * olhar — que e o unico caminho em que a informacao nova nao se perde.
     */
    await expect(
      consultar('ALGO_QUE_O_PROVEDOR_INVENTOU'),
    ).rejects.toMatchObject({
      code: 'MERCADOPAGO_POINT_UNKNOWN_STATE',
      retryable: true,
    });
  });

  it('intencao e pagamento sao ids DIFERENTES, e o retrato nao os confunde', async () => {
    /*
     * Confundi-los quebra a conciliacao de um jeito caro: consultar o endpoint
     * de pagamentos com um id de intencao devolve 404, e quem le isso conclui
     * "a cobranca nao existe" com o cliente ainda com o cartao na mao.
     */
    const retrato = await consultar('FINISHED', { payment: { id: 987654321 } });
    expect(retrato.intentId).toBe('intent-1');
    expect(retrato.paymentId).toBe('987654321');
  });

  it('sem pagamento aprovado nao ha id de pagamento', async () => {
    expect((await consultar('ON_TERMINAL')).paymentId).toBeNull();
  });

  it('um PAN no campo dos ultimos quatro vira null', async () => {
    const retrato = await consultar('FINISHED', {
      payment: { id: 1, card: { last_four_digits: '4111111111111111' } },
    });
    expect(retrato.card.last4).toBeNull();
    expect(JSON.stringify(retrato)).not.toContain('4111111111111111');
  });

  it('resposta sem id e recusada como retentavel, e nao completada', async () => {
    const { http } = transporte({ status: 200, body: { state: 'FINISHED' } });
    await expect(
      new MercadoPagoPointClient(credencial(), http as never).consultIntent(
        'intent-1',
      ),
    ).rejects.toMatchObject({ retryable: true });
  });
});

describe('adapter da maquininha — a corrida do cancelamento', () => {
  async function cancelar(resposta: { status: number; body?: unknown }) {
    const { http } = transporte(resposta);
    return new MercadoPagoPointClient(credencial(), http).cancelIntent({
      deviceId: APARELHO,
      intentId: 'intent-1',
    });
  }

  it('200 e cancelamento confirmado', async () => {
    expect(await cancelar({ status: 200 })).toBe('CANCELED');
  });

  it('409 e a corrida PERDIDA — e isso e informacao, nao falha', async () => {
    /*
     * O provedor esta dizendo "tarde demais, ja processei". Quem chama precisa
     * disso para LIQUIDAR a comanda em vez de reabri-la. Tratar como excecao
     * faria a tela dizer "nao foi possivel cancelar", o garcom cobraria de
     * novo, e a conta receberia dois pagamentos — um deles descoberto so no
     * extrato.
     */
    expect(await cancelar({ status: 409 })).toBe('ALREADY_PAID');
  });

  it('404 e cancelado: nao ha pagamento a proteger', async () => {
    // A intencao nao existe mais no provedor — expirou sozinha, ou alguem
    // cancelou na propria maquininha. Nos dois casos nao ha dinheiro em jogo.
    expect(await cancelar({ status: 404 })).toBe('CANCELED');
  });

  it.each([[500], [502], [429]])(
    'HTTP %i e UNKNOWN — a linha fica aberta',
    async (status) => {
      expect(await cancelar({ status })).toBe('UNKNOWN');
    },
  );

  it('rede caida no cancelamento e UNKNOWN, e nunca "cancelei"', async () => {
    /*
     * A resposta mais perigosa que este metodo poderia dar. `CANCELED` aqui
     * reabriria a conta de um cliente que talvez ja tenha pago: dinheiro na
     * conta do lojista sem cobranca correspondente, e ninguem procura o que nao
     * esta registrado em lugar nenhum.
     */
    const http = {
      request: jest.fn().mockRejectedValue(new Error('socket hang up')),
    };
    const veredito = await new MercadoPagoPointClient(
      credencial(),
      http,
    ).cancelIntent({ deviceId: APARELHO, intentId: 'intent-1' });
    expect(veredito).toBe('UNKNOWN');
  });
});

describe('adapter da maquininha — os aparelhos e o modo', () => {
  it('so aparelho em modo integrado aceita ordens da rede', async () => {
    /*
     * O modo autonomo e a maquininha operando sozinha, com o garcom digitando o
     * valor nela. Nesse modo ela IGNORA intencoes vindas da API — e ignora em
     * silencio, que e o pior jeito de recusar: o garcom toca "Debito", nada
     * acende, e nao ha erro em lugar nenhum.
     */
    const { http } = transporte({
      status: 200,
      body: {
        devices: [
          { id: 'A__1', operating_mode: 'PDV' },
          { id: 'B__2', operating_mode: 'STANDALONE' },
        ],
      },
    });
    const aparelhos = await new MercadoPagoPointClient(
      credencial(),
      http,
    ).listDevices();
    expect(aparelhos.map((a) => a.acceptsRemoteOrders)).toEqual([true, false]);
  });

  it('um item ilegivel no meio da lista nao derruba os outros', async () => {
    // O lojista consegue parear o que apareceu, em vez de ficar sem tela porque
    // o provedor mandou um registro estranho junto.
    const { http } = transporte({
      status: 200,
      body: { devices: [{ operating_mode: 'PDV' }, { id: 'B__2' }] },
    });
    const aparelhos = await new MercadoPagoPointClient(
      credencial(),
      http,
    ).listDevices();
    expect(aparelhos).toHaveLength(1);
    expect(aparelhos[0].id).toBe('B__2');
  });

  it('o nome mostra o MODELO, e nao o numero de serie colado', async () => {
    // Escolher entre dois aparelhos por um sufixo hexadecimal e como escolher
    // entre duas chaves iguais no escuro.
    const { http } = transporte({
      status: 200,
      body: { devices: [{ id: APARELHO, operating_mode: 'PDV' }] },
    });
    const [aparelho] = await new MercadoPagoPointClient(
      credencial(),
      http,
    ).listDevices();
    expect(aparelho.label).toBe('GERTEC MP35P');
  });

  it('ligar o modo integrado manda o PATCH com o modo certo', async () => {
    const { http, enviados } = transporte({ status: 200, body: {} });
    await new MercadoPagoPointClient(credencial(), http).enableRemoteOrders(
      APARELHO,
    );
    expect(enviados[0].method).toBe('PATCH');
    expect(JSON.parse(enviados[0].body ?? '{}').operating_mode).toBe('PDV');
  });

  it('devolver ao modo autonomo manda o PATCH de volta, com STANDALONE', async () => {
    const { http, enviados } = transporte({ status: 200, body: {} });
    await new MercadoPagoPointClient(credencial(), http).disableRemoteOrders(
      APARELHO,
    );
    const [pedido] = enviados as Array<{ method: string; body?: string }>;
    expect(pedido.method).toBe('PATCH');
    const corpo = JSON.parse(pedido.body ?? '{}') as {
      operating_mode?: string;
    };
    expect(corpo.operating_mode).toBe('STANDALONE');
  });
});

describe('adapter da maquininha — recusa do provedor, sem eco', () => {
  it('401 e vinculo revogado, e nao provedor fora do ar', async () => {
    // A diferenca decide o que a tela diz: "tente em alguns minutos" para um
    // vinculo revogado e um lojista esperando por nada.
    const { http } = transporte({ status: 401, body: {} });
    await expect(
      new MercadoPagoPointClient(credencial(), http as never).createIntent(
        INTENCAO,
      ),
    ).rejects.toBeInstanceOf(PointTerminalUnavailableError);
  });

  it('o corpo do erro do provedor NAO sobe na mensagem', async () => {
    const { http } = transporte({
      status: 400,
      body: {
        error: 'bad_request',
        message: `aparelho ${APARELHO} recusou o token TEST-token-da-filial`,
      },
    });
    const erro = await new MercadoPagoPointClient(credencial(), http as never)
      .createIntent(INTENCAO)
      .catch((e: Error) => e);
    expect(erro.message).not.toContain('TEST-token-da-filial');
    expect(erro.message).toContain('bad_request');
  });
});
