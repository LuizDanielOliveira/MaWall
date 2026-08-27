import type { HttpRequest } from '../integrations/contracts/integration-adapter';
import type { IntegrationHttpTransport } from '../integrations/contracts/integration-adapter';
import { MercadoPagoCardClient } from './mercadopago-card.client';

/**
 * OS TRES SINAIS QUE FALTAVAM NA ANALISE DE RISCO.
 *
 * O DEFEITO FOI MEDIDO AO VIVO, com dinheiro de verdade: a primeira cobranca
 * real desta loja voltou `cc_rejected_high_risk` — o antifraude do PROVEDOR
 * recusando, e nao o banco emissor. O cartao era bom, a integracao estava
 * certa, e a cobranca chegou la sem perfil de dispositivo, sem nome de
 * comprador e sem uma linha sequer dizendo o que estava sendo comprado.
 *
 * Do ponto de vista de um motor de risco, isso e indistinguivel de um teste de
 * cartao roubado. Esta suite prova que os tres passaram a viajar — e, mais
 * importante, prova COMO cada um viaja, porque cada um tem uma armadilha
 * propria:
 *
 *   `deviceId` vai em CABECALHO (`X-meli-session-id`), nao no corpo. No corpo
 *   ele e ignorado em silencio, e o sintoma seria nao ter sintoma nenhum.
 *
 *   `buyerName` e o nome de quem fez o PEDIDO, nunca o do titular do cartao —
 *   este ultimo foi retirado do caminho do servidor de proposito, por escopo
 *   PCI, e o provedor ja o recebe na tokenizacao.
 *
 *   `items` sao os mesmos que o ticket ja congelou. Nada novo atravessa nada.
 */

const CREDENCIAL = {
  accessToken: 'APP_USR-token-de-teste',
  accountRef: '111111111',
  publicKey: 'APP_USR-chave-publica',
  environment: 'production' as const,
  notificationUrl: 'https://webhook.exemplo.invalid/mp',
};

const BASE = {
  amountCents: 5_60,
  cardToken: 'CARD-TOKEN-TESTE',
  installments: 1,
  paymentMethodId: 'visa',
  payerEmail: 'cliente@exemplo.invalid',
  idempotencyKey: 'chave-idem-1',
};

describe('MercadoPagoCardClient risk signals', () => {
  it('sends the device profile as a header, never in the body', async () => {
    const { pedido } = await cobrar({ deviceId: 'DEVICE-SESSION-ABC123' });
    expect(pedido.headers?.['X-meli-session-id']).toBe('DEVICE-SESSION-ABC123');
    // No corpo ele seria ignorado em silencio — o pior desfecho possivel,
    // porque nao produz erro nenhum e a nota de risco continua ruim.
    expect(JSON.stringify(pedido.body)).not.toContain('DEVICE-SESSION-ABC123');
  });

  it('omits the header entirely when there is no device profile', async () => {
    /*
     * Cabecalho vazio afirma uma coleta que nao aconteceu. Ausencia e legitima
     * — bloqueador de conteudo, rede lenta, toque em "Pagar" antes de a coleta
     * terminar — e a cobranca precisa sair assim mesmo.
     */
    const { pedido } = await cobrar({ deviceId: null });
    expect(pedido.headers).not.toHaveProperty('X-meli-session-id');
  });

  it('splits the buyer name keeping every middle name', async () => {
    /*
     * "LUIZ DANIEL DE OLIVEIRA" vira `LUIZ` + `DANIEL DE OLIVEIRA`, e nao
     * `LUIZ` + `OLIVEIRA`. Descartar o meio inventaria um nome que ninguem
     * digitou, e nome que nao bate e sinal RUIM na analise, nao neutro.
     */
    const { corpo } = await cobrar({
      buyerName: '  LUIZ   DANIEL DE OLIVEIRA ',
      items: [{ title: 'Traira', quantity: 1, unitPriceCents: 5_60 }],
    });
    expect(corpo.additional_info.payer).toEqual({
      first_name: 'LUIZ',
      last_name: 'DANIEL DE OLIVEIRA',
    });
  });

  it('never puts the buyer name inside payer — that object is the cardholder', async () => {
    /*
     * `payer` descreve o titular para o provedor; `additional_info.payer`
     * descreve o comprador. Misturar os dois afirmaria que quem pediu e quem e
     * dono do cartao, o que nem sempre e verdade e piora a analise quando nao e.
     */
    const { corpo } = await cobrar({
      buyerName: 'MARIA SOUZA',
      payerDocument: '51067230866',
      items: [{ title: 'Traira', quantity: 1, unitPriceCents: 5_60 }],
    });
    expect(corpo.payer).toEqual({
      email: BASE.payerEmail,
      identification: { type: 'CPF', number: '51067230866' },
    });
  });

  it('sends the items with prices in reais, as the provider expects', async () => {
    const { corpo } = await cobrar({
      items: [
        { title: 'Traira frita', quantity: 2, unitPriceCents: 2_50 },
        { title: 'Refrigerante', quantity: 1, unitPriceCents: 60 },
      ],
    });
    expect(corpo.additional_info.items).toEqual([
      { id: '1', title: 'Traira frita', quantity: 2, unit_price: 2.5 },
      { id: '2', title: 'Refrigerante', quantity: 1, unit_price: 0.6 },
    ]);
  });

  it('asks for the 3DS challenge, so a risky card can be authenticated instead of refused', async () => {
    /*
     * O CAMPO QUE FALTAVA PARA A MAQUINARIA INTEIRA FUNCIONAR.
     *
     * Sem `three_d_secure_mode` o provedor assume `not_supported`, e isso nao
     * quer dizer "sem 3DS": quer dizer que o antifraude NAO TEM PARA ONDE
     * ESCALAR. Diante de uma compra de risco a unica saida e recusar — que e o
     * `cc_rejected_high_risk` que esta suite existe para atacar.
     *
     * Do lado de ca ja havia `desfecho()` lendo `pending_challenge`,
     * `desafioDe()` montando o bloco, `challenge` na porta e tela na vitrine.
     * Tudo pronto, nada capaz de disparar. Esta prova e o interruptor.
     */
    const { corpo } = await cobrar({});
    expect(corpo.three_d_secure_mode).toBe('optional');
  });

  it('never asks for a MANDATORY challenge: atrito em toda compra custa mais que a recusa', async () => {
    /*
     * `mandatory` poria uma tela do banco no meio de TODA compra, inclusive a
     * de baixo risco que ja ia passar direto. Trocar recusa ocasional por
     * atrito permanente e o negocio errado para uma loja de comida — e um
     * `mandatory` digitado sem querer nao produziria erro nenhum, so uma queda
     * silenciosa de conversao.
     */
    const { corpo } = await cobrar({});
    expect(corpo.three_d_secure_mode).not.toBe('mandatory');
  });

  it('omits additional_info entirely rather than claiming an empty order', async () => {
    /*
     * `items: []` afirma "esta compra nao tem itens", que e falso e pior que o
     * silencio: um pedido sem item nenhum e mais suspeito que um pedido sem
     * informacao.
     */
    const { corpo } = await cobrar({ items: [] });
    expect(corpo).not.toHaveProperty('additional_info');
  });

  async function cobrar(extra: Record<string, unknown>) {
    const enviados: HttpRequest[] = [];
    const http: IntegrationHttpTransport = {
      request: (pedido) => {
        enviados.push(pedido);
        // O transporte entrega o corpo JA DESSERIALIZADO — `exigeCorpo` le
        // `response.body` como objeto. Devolver string aqui reprovaria com
        // "resposta fora do contrato", que e o erro de um dublê mal feito e nao
        // do codigo sob teste.
        return Promise.resolve({
          status: 201,
          headers: {},
          body: {
            id: 'pagamento-1',
            status: 'approved',
            collector_id: 111111111,
            transaction_amount: 5.6,
          },
        } as never);
      },
    };
    const client = new MercadoPagoCardClient(CREDENCIAL, http);
    await client.createCardCharge({ ...BASE, ...extra } as never);
    const pedido = enviados[0];
    return {
      pedido,
      corpo: JSON.parse(String(pedido.body)) as Record<string, never>,
    };
  }
});
