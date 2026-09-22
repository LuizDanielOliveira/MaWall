import { PaymentChargeRail } from '@prisma/client';
import { MercadoPagoCardClient } from './mercadopago-card.client';
import type {
  HttpRequest,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';

/**
 * A SEGUNDA CHANCE DO CARTAO — e o defeito que ela fecha, que foi medido em
 * producao com dinheiro de verdade.
 *
 * ATE 27/08/2026 O CARTAO LIQUIDAVA UMA VEZ SO. A resposta sincrona de
 * `createCardCharge` era a unica oportunidade: qualquer coisa diferente de
 * `approved` + `accredited` naquele instante deixava a cobranca `PENDING`, e
 * `resolveAuthoritativeProvider` — o unico caminho que reconsulta um provedor —
 * resolvia o provedor de PIX para TODA cobranca do Mercado Pago. Uma cobranca
 * de cartao ou era perguntada no caminho errado, ou (filial sem Pix vinculado)
 * caia no `catch` e devolvia `null`: nunca mais liquidada.
 *
 * O PRECO DISSO nao e uma cobranca aberta: e um pedido invisivel. O ticket
 * nasce RETIDO quando a filial exige pagamento antes, e a fila do lojista
 * filtra por `releasedToStoreAt: { not: null }`. Cobranca presa em `PENDING`
 * significa ticket preso em retido — fora da fila, fora da cozinha, fora da
 * lista — enquanto a tela do cliente diz "aguardando a confirmacao da loja".
 */
const CREDENCIAL = {
  accessToken: 'APP_USR-token-de-teste',
  accountRef: '111111111',
  publicKey: 'APP_USR-chave-publica',
  environment: 'production' as const,
  notificationUrl: 'https://webhook.exemplo.invalid/mp',
};
const IDENTITY = {
  collector_id: 111111111,
  currency_id: 'BRL',
  external_reference: 'ref',
  live_mode: true,
  transaction_amount: 16,
};
const EXPECTED = { referenceId: 'ref', amountCents: 1600 };

function clienteCom(resposta: { status: number; body: unknown }) {
  const pedidos: HttpRequest[] = [];
  const http: IntegrationHttpTransport = {
    request: (pedido) => {
      pedidos.push(pedido);
      return Promise.resolve({
        status: resposta.status,
        headers: {},
        body: resposta.body,
      } as never);
    },
  };
  return { client: new MercadoPagoCardClient(CREDENCIAL, http), pedidos };
}

describe('consultCharge do cartao', () => {
  it('pergunta pelo pagamento com GET, e sem chave de idempotencia', async () => {
    /*
     * A CHAVE DE IDEMPOTENCIA NAO PODE VIAJAR NUMA CONSULTA. Ela pertence a
     * CRIACAO; reaproveita-la aqui e pedir ao provedor a resposta GRAVADA
     * daquela criacao em vez do estado de AGORA — que e a unica coisa que esta
     * consulta quer saber.
     */
    const { client, pedidos } = clienteCom({
      status: 200,
      body: {
        ...IDENTITY,
        id: 'pagamento-1',
        status: 'approved',
        status_detail: 'accredited',
        transaction_amount: 16,
        money_release_date: '2026-08-27T12:00:00.000Z',
      },
    });

    const estado = await client.consultCharge('pagamento-1', EXPECTED);

    expect(pedidos[0].method).toBe('GET');
    expect(pedidos[0].url).toContain('/v1/payments/pagamento-1');
    expect(pedidos[0].headers).not.toHaveProperty('X-Idempotency-Key');
    expect(estado.paid).toBe(true);
    expect(estado.paidCents).toBe(1_600);
  });

  it('`approved` SEM `accredited` nao e pago — a mesma regra do caminho sincrono', async () => {
    /*
     * "Aceito, ainda nao creditado" existe. Dar por pago ali liberaria a comida
     * antes de o dinheiro entrar. Como a varredura reconsulta no proximo ciclo,
     * esperar custa minutos; errar custa o prato.
     */
    const { client } = clienteCom({
      status: 200,
      body: {
        ...IDENTITY,
        id: 'p2',
        status: 'approved',
        status_detail: 'pending_capture',
        transaction_amount: 16,
      },
    });

    const estado = await client.consultCharge('p2', EXPECTED);

    expect(estado.paid).toBe(false);
    // Os campos de dinheiro ficam NULOS: preencher `paidCents` de um pagamento
    // nao aprovado seria afirmar um valor recebido que nao foi — e e esse
    // numero que a conciliacao compara.
    expect(estado.paidCents).toBeNull();
    expect(estado.feeCents).toBeNull();
    expect(estado.settlementDateIso).toBeNull();
    // O cru sobe para auditoria mesmo quando nao ha dinheiro.
    expect(estado.providerStatusDetail).toBe('pending_capture');
  });

  it('recusa do provedor LANCA em vez de virar "nao pago"', async () => {
    /*
     * Um 5xx nao e um veredito sobre dinheiro. Devolver `paid: false` aqui
     * faria a varredura GRAVAR uma afirmacao que ela nao tem — e o proximo
     * passo dela e decidir sobre um pedido que alguem ja pagou.
     */
    const { client } = clienteCom({ status: 502, body: { message: 'oops' } });
    await expect(client.consultCharge('p3', EXPECTED)).rejects.toThrow();
  });
});

describe('findChargeByReference — a cobranca sem id do provedor', () => {
  it('acha o pagamento pela nossa propria referencia externa', async () => {
    /*
     * O CASO QUE ISTO SALVA e o pior do trilho. Quando a CRIACAO da cobranca
     * lanca — credencial recem-trocada, 4xx, timeout no meio do envio — a linha
     * fica `PENDING` SEM `providerChargeId`, e a excecao aconteceu do NOSSO
     * lado da conversa: ela nao prova que o provedor deixou de criar e cobrar.
     *
     * Sem esta busca aquela linha nao tem id para consultar e some da
     * conciliacao: dinheiro cobrado la, invisivel aqui, ticket retido ate
     * expirar. Era o furo que a primeira versao da varredura deixou aberto — e
     * ele ficava exatamente no caso mais provavel.
     */
    const { client, pedidos } = clienteCom({
      status: 200,
      body: {
        paging: { total: 1 },
        results: [
          {
            ...IDENTITY,
            external_reference: 'cobranca-123',
            id: 'pagamento-achado',
            status: 'approved',
            status_detail: 'accredited',
            transaction_amount: 16,
            money_release_date: '2026-08-27T12:00:00.000Z',
          },
        ],
      },
    });

    const achado = await client.findChargeByReference('cobranca-123', 1600);

    expect(pedidos[0].url).toContain('external_reference=cobranca-123');
    expect(achado?.providerChargeId).toBe('pagamento-achado');
    expect(achado?.paid).toBe(true);
    expect(achado?.paidCents).toBe(1_600);
  });

  it('lista vazia devolve null — e isso e uma resposta BOA', async () => {
    /*
     * `null` significa que o provedor nao conhece a referencia: a criacao
     * realmente nao chegou, e a linha pode seguir para a expiracao sem medo de
     * estar deixando dinheiro preso. Confundir isso com falha faria a varredura
     * repetir para sempre uma busca que ja respondeu.
     */
    const { client } = clienteCom({
      status: 200,
      body: { paging: { total: 0 }, results: [] },
    });
    await expect(
      client.findChargeByReference('nao-existe', 1600),
    ).resolves.toBeNull();
  });

  it('entre dois retratos do mesmo pedido, o APROVADO decide', async () => {
    /*
     * Por construcao a referencia e unica, entao mais de um resultado nao
     * deveria acontecer. Se acontecer, o que tem dinheiro e o que importa —
     * pegar o primeiro da lista poderia escolher uma tentativa recusada e
     * declarar nao-pago um pedido que foi cobrado.
     */
    const { client } = clienteCom({
      status: 200,
      body: {
        results: [
          {
            ...IDENTITY,
            id: 'recusado',
            status: 'rejected',
            status_detail: 'cc_rejected_high_risk',
          },
          {
            ...IDENTITY,
            id: 'aprovado',
            status: 'approved',
            status_detail: 'accredited',
            transaction_amount: 16,
          },
        ],
      },
    });

    const achado = await client.findChargeByReference('ref', 1600);

    expect(achado?.providerChargeId).toBe('aprovado');
    expect(achado?.paid).toBe(true);
  });

  it('falha de transporte LANCA em vez de virar "nao existe"', async () => {
    /*
     * Um 5xx nao e a afirmacao "nao ha pagamento com essa referencia". Trata-lo
     * como `null` faria a varredura desistir de uma cobranca que pode estar
     * paga — e desistir em silencio.
     */
    const { client } = clienteCom({ status: 500, body: { message: 'oops' } });
    await expect(client.findChargeByReference('ref', 1600)).rejects.toThrow();
  });
});

describe('o trilho escolhe o provedor', () => {
  it('CARD e PIX sao trilhos distintos no enum, e a conciliacao ramifica por ele', () => {
    /*
     * Esta prova e curta de proposito: ela fixa o VOCABULARIO de que
     * `resolveAuthoritativeProvider` depende. O bug nao foi um `if` errado —
     * foi nao existir `if` nenhum: todo Mercado Pago ia para o Pix. Se alguem
     * renomear ou remover `CARD`, a ramificacao volta a ser cega e o pedido
     * pago volta a sumir.
     */
    expect(PaymentChargeRail.CARD).toBeDefined();
    expect(PaymentChargeRail.PIX).toBeDefined();
    expect(PaymentChargeRail.CARD).not.toBe(PaymentChargeRail.PIX);
  });
});
