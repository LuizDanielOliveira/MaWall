import { ConfigService } from '@nestjs/config';
import {
  FakePagSeguroTransport,
  pagseguroGoldenReplies,
  type FakePagSeguroScript,
} from '../../test/provider-harness';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { isControlledError } from '../../test/provider-harness/provider-contract-suite';
import {
  PagSeguroClient,
  looksLikeCardNumber,
  type PagSeguroCardChargeInput,
} from './pagseguro.client';

/**
 * PAY-CARD-001 — matriz de contrato/falha do trilho de CARTAO (PagSeguro)
 * sobre o FakePagSeguroTransport, com goldens versionados em
 * test/fixtures/providers/pagseguro.
 *
 * A COLUNA VERTEBRAL DESTE ARQUIVO E O ESCOPO PCI. O bloco `ESCOPO_PCI` prova
 * as tres coisas de que a propriedade depende: (1) um numero de cartao na
 * entrada e recusado ANTES de qualquer byte sair do processo; (2) um numero de
 * cartao que o PROVEDOR vaze na resposta nao atravessa para nada nosso; e (3)
 * em nenhum dos dois casos o numero aparece em log, em mensagem de erro ou no
 * corpo despachado. Sem esses tres, a empresa entra no escopo PCI-DSS e o custo
 * nao e um bug, e uma auditoria.
 *
 * O resto segue a mesma disciplina do trilho Pix: recusa do emissor e um FATO
 * devolvido (com texto para o cliente ler), e excecao fica reservada ao que nao
 * sabemos — HTTP fora do ar, corpo ilegivel, envelope novo.
 *
 * Fixture nao e homologacao. Verde aqui prova o contrato LOCAL; o cartao real
 * segue bloqueado por BLK-CARD-001 (BLOCKED_EXTERNAL_CONTRACT — provider, KYC,
 * 3DS, antifraude e escopo PCI sao decisao humana ainda pendente), e todo o
 * trilho nasce atras da capability desligada `PUBLIC_CARD_ONLINE`.
 */

const FAKE_TOKEN = 'token-fake-local-nunca-rede';
const ORDER_ID = 'ORDE_FAKECARD-0000-4000-8000-000000000010';
const AUTHORIZED_CHARGE_ID = 'CHAR_FAKECARD-0000-4000-8000-000000000010';
const PAID_CHARGE_ID = 'CHAR_FAKECARD-0000-4000-8000-000000000011';

/**
 * NUMEROS DE CARTAO DE TESTE — publicos, de bandeira, nunca de ninguem.
 *
 * `4111111111111111` e `5555555555554444` sao os numeros de teste que toda
 * bandeira publica em documentacao. Estao aqui porque para provar que o PAN
 * nunca vaza e preciso ter um PAN para procurar na saida.
 */
const TEST_PAN_VISA = '4111111111111111';
const TEST_PAN_MASTER = '5555555555554444';
const TEST_PAN_SPACED = '4111 1111 1111 1111';

/**
 * Blob no formato que o SDK do navegador produz: base64 longo e opaco.
 *
 * Fixo (e nao aleatorio) de proposito — um blob sorteado poderia, um dia,
 * conter 13 digitos que fecham Luhn e reprovar a suite por loteria.
 */
const ENCRYPTED_CARD =
  '7AFFLnoXlTUoybg9jXEwbaS2YlrFYT8CCLlAA7mlRqxG354PNRYxEKW3SfZwQOBTiHVxxAQFHoJGFtcU6dbMOQAA6NtFEoPoyFiw5FlwJVAdyZrxpRnnxFxONRzhLM2a6yrEAMfnf740y4QypfsGNlQEHn25baBffZTC4ho7skwNoAAAMj14kQrYCCjDgONmA4k9QrzAgG45oJ9YH51UrBLR7PFV9bcAiZ3WATKSClXnCDdvhZ0AEAs4dR6f5eKPdFtfdwAARVbbQFBBAUwndITep9Wl14JTxaWc1pDLfcYtrgnsbBSplQGlS4LJ5xMINFsjNICLr6MhHUIQMgYwTEHwjOGmvAAA2iuGNVhdgElNUdEAOPAwyPpQaaXTGBpTRjlAeae2AFVyU5VUCJpMj5NClt0f1P384hySR0QwQCoOmZ67QlpU5wAAadkAuxXExyxEHEKywuAVF87Xg6SauXfFDbVVAI3XAhQfB3LlEpmrxpilSCYx4wWOVczJ4uTm88iAgtQQiZ8y3gAA35NTggNv5gcFy9LhWOcf6DWAVWm5APzwnSqYAiuMeEXCpAuen9AIopTqVG39yObSpmdrVV4lyHfe4Q7fOIaAnQAAiV0YTRSb8YOlW9FVynAHTM3A2xIl2jbZ5oA4rCfF9WUZXyuzuMWeMe3KuJXUupTE0yHG';

function buildClient(
  script: FakePagSeguroScript,
  env: Record<string, string> = {},
) {
  const transport = new FakePagSeguroTransport(script);
  const client = new PagSeguroClient(
    new ConfigService({ PAGSEGURO_TOKEN: FAKE_TOKEN, ...env }),
    transport,
  );
  return { client, transport };
}

function cardInput(
  overrides: Partial<PagSeguroCardChargeInput> = {},
): PagSeguroCardChargeInput {
  return {
    referenceId: 'charge-local-cartao-1',
    amountCents: 5000,
    kind: 'CREDIT',
    encryptedCard: ENCRYPTED_CARD,
    installments: 1,
    holderName: 'CLIENTE COMPRADOR',
    capture: true,
    threeDSecureId: '3DS-FAKE-0000000010',
    idempotencyKey: 'charge-local-cartao-1',
    ...overrides,
  };
}

/** O corpo que o provedor de fato recebeu, ja desserializado. */
function orderBody(transport: FakePagSeguroTransport): Record<string, unknown> {
  const raw = transport.createOrderCalls()[0]?.body;
  return JSON.parse(typeof raw === 'string' ? raw : '{}') as Record<
    string,
    unknown
  >;
}

function chargeBody(
  transport: FakePagSeguroTransport,
): Record<string, unknown> {
  const charges = orderBody(transport).charges;
  return Array.isArray(charges)
    ? ((charges[0] ?? {}) as Record<string, unknown>)
    : {};
}

function paymentMethodBody(
  transport: FakePagSeguroTransport,
): Record<string, unknown> {
  const method = chargeBody(transport).payment_method;
  return (method ?? {}) as Record<string, unknown>;
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('esperava rejeicao e a promessa resolveu');
}

/**
 * TUDO o que um erro consegue carregar para fora — mensagem, codigo, pilha e
 * qualquer propriedade propria. E aqui que um vazamento apareceria se alguem
 * um dia interpolasse o payload numa mensagem "para facilitar o debug".
 */
function errorSurface(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const own = JSON.stringify(error, Object.getOwnPropertyNames(error));
  return `${String(error)}\n${error.message}\n${error.stack ?? ''}\n${own}`;
}

/**
 * Roda a operacao com TODA a saida do processo capturada.
 *
 * `console.*` e as duas escritas cruas (`stdout`/`stderr`) sao interceptadas
 * porque o Logger do Nest escreve pela segunda, e um `console.log` de
 * depuracao esquecido escreve pela primeira. Restaurar no `finally` e o que
 * impede a suite inteira de ficar muda se a operacao lancar.
 */
async function runCapturingOutput<T>(
  run: () => Promise<T>,
): Promise<{ result?: T; error?: unknown; output: string }> {
  const chunks: string[] = [];
  const methods = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
  const originalConsole = methods.map((name) => console[name].bind(console));
  const originalStdout = process.stdout.write.bind(process.stdout);
  const originalStderr = process.stderr.write.bind(process.stderr);
  const record = (parts: unknown[]) => {
    chunks.push(
      parts
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part instanceof Error) return errorSurface(part);
          try {
            return JSON.stringify(part);
          } catch {
            return String(part);
          }
        })
        .join(' '),
    );
  };
  for (const name of methods) {
    console[name] = ((...parts: unknown[]) => record(parts)) as never;
  }
  process.stdout.write = (chunk: unknown) => {
    chunks.push(String(chunk));
    return true;
  };
  process.stderr.write = (chunk: unknown) => {
    chunks.push(String(chunk));
    return true;
  };
  try {
    const result = await run();
    return { result, output: chunks.join('\n') };
  } catch (error) {
    chunks.push(errorSurface(error));
    return { error, output: chunks.join('\n') };
  } finally {
    methods.forEach((name, index) => {
      console[name] = originalConsole[index];
    });
    process.stdout.write = originalStdout;
    process.stderr.write = originalStderr;
  }
}

/** Toda string presente em qualquer profundidade de um valor JSON. */
function deepStrings(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') into.push(value);
  else if (Array.isArray(value))
    value.forEach((item) => deepStrings(item, into));
  else if (value && typeof value === 'object') {
    Object.values(value as Record<string, unknown>).forEach((item) =>
      deepStrings(item, into),
    );
  }
  return into;
}

/** Toda chave presente em qualquer profundidade de um valor JSON. */
function deepKeys(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => deepKeys(item, into));
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(
      value as Record<string, unknown>,
    )) {
      into.push(key);
      deepKeys(item, into);
    }
  }
  return into;
}

describe('contrato de provider — pagseguro cartao (client sobre o harness)', () => {
  describe('HAPPY_PATH', () => {
    it('autoriza sem capturar e devolve o retrato do cartao', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.cardOrderAuthorized()],
      });
      const charge = await client.createCardCharge(
        cardInput({ capture: false }),
      );
      expect(charge.providerOrderId).toBe(ORDER_ID);
      expect(charge.providerChargeId).toBe(AUTHORIZED_CHARGE_ID);
      expect(charge.authorized).toBe(true);
      expect(charge.paid).toBe(false);
      expect(charge.declined).toBe(false);
      expect(charge.customerMessage).toBeNull();
      expect(charge.card).toEqual({
        brand: 'visa',
        last4: '1111',
        installments: 1,
        threeDSStatus: 'AUTHENTICATED',
        authorizationCode: 'AUTH-FAKE-0000000010',
      });
      expect(transport.createOrderCalls()[0]?.headers).toMatchObject({
        'x-idempotency-key': 'charge-local-cartao-1',
      });
    });

    it('autoriza e captura na mesma chamada, com as parcelas confirmadas', async () => {
      const { client } = buildClient({
        createOrder: [pagseguroGoldenReplies.cardOrderPaid()],
      });
      const charge = await client.createCardCharge(
        cardInput({ amountCents: 9000, installments: 3 }),
      );
      expect(charge.paid).toBe(true);
      expect(charge.authorized).toBe(false);
      expect(charge.capturedCents).toBe(9000);
      expect(charge.card.installments).toBe(3);
      expect(charge.card.last4).toBe('4444');
      expect(charge.card.brand).toBe('mastercard');
    });

    /*
     * O QUE VIAJA PELO FIO — e o que NAO viaja.
     *
     * O blob cifrado tem de chegar ao provedor BYTE A BYTE: qualquer
     * "sanitizacao" dele quebraria o pagamento sem quebrar nenhum teste que
     * olhasse so o nosso lado. E `store: false` e explicito porque guardar o
     * cartao no cofre do provedor sob nossa conta e decisao de Owner/Legal
     * (BLK-CARD-001), nunca default de implementacao.
     */
    it('despacha o blob cifrado intacto e recusa guardar o cartao', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.cardOrderAuthorized()],
      });
      await client.createCardCharge(cardInput({ capture: false }));
      const method = paymentMethodBody(transport);
      const card = method.card as Record<string, unknown>;
      expect(card.encrypted).toBe(ENCRYPTED_CARD);
      expect(card.store).toBe(false);
      expect(method.type).toBe('CREDIT_CARD');
      expect(method.capture).toBe(false);
      expect(method.installments).toBe(1);
      expect(method.authentication_method).toEqual({
        type: 'THREEDS',
        id: '3DS-FAKE-0000000010',
      });
    });

    it('debito vira DEBIT_CARD e leva a autenticacao junto', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.cardOrderPaid()],
      });
      await client.createCardCharge(cardInput({ kind: 'DEBIT' }));
      expect(paymentMethodBody(transport).type).toBe('DEBIT_CARD');
      expect(paymentMethodBody(transport).authentication_method).toMatchObject({
        type: 'THREEDS',
      });
    });

    it('declara o callback no pedido quando ha URL configurada', async () => {
      const { client, transport } = buildClient(
        { createOrder: [pagseguroGoldenReplies.cardOrderPaid()] },
        {
          PAGSEGURO_WEBHOOK_URL:
            'https://api.exemplo.test/api/payments/webhooks/pagseguro',
        },
      );
      await client.createCardCharge(cardInput());
      expect(orderBody(transport).notification_urls).toEqual([
        'https://api.exemplo.test/api/payments/webhooks/pagseguro',
      ]);
    });

    /*
     * ANTIFRAUDE PENSANDO NAO E RESPOSTA.
     *
     * `IN_ANALYSIS` nao e pago (nao ha dinheiro) nem recusado (nao ha o que
     * dizer ao cliente alem de "aguarde"). Colapsar esse estado em qualquer um
     * dos dois e o defeito classico do trilho de cartao: entregar comida de um
     * pedido que a analise ainda vai recusar, ou mandar o cliente pagar de novo
     * uma compra que vai ser aprovada.
     */
    it('IN_ANALYSIS nao e pago, nao e autorizado e nao e recusa', async () => {
      const { client } = buildClient({
        createOrder: [pagseguroGoldenReplies.cardOrderInAnalysis()],
      });
      const charge = await client.createCardCharge(cardInput());
      expect(charge.status).toBe('IN_ANALYSIS');
      expect(charge.paid).toBe(false);
      expect(charge.authorized).toBe(false);
      expect(charge.declined).toBe(false);
      expect(charge.declineReason).toBeNull();
      expect(charge.customerMessage).toBeNull();
    });

    it('consulta expoe a charge AUTORIZADA para a captura retentada', async () => {
      const golden = pagseguroGoldenReplies.cardOrderAuthorized();
      const { client } = buildClient({ consultOrder: [golden] });
      const status = await client.consultCharge(ORDER_ID);
      expect(status.paid).toBe(false);
      expect(status.paidChargeId).toBeNull();
      expect(status.authorizedChargeId).toBe(AUTHORIZED_CHARGE_ID);
      expect(status.card).toMatchObject({ last4: '1111', brand: 'visa' });
    });

    it('consulta de pedido Pix continua sem retrato de cartao', async () => {
      const { client } = buildClient({
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });
      const status = await client.consultCharge(ORDER_ID);
      expect(status.card).toBeNull();
      expect(status.authorizedChargeId).toBeNull();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // ESCOPO PCI — o bloco que decide se a empresa e auditavel ou nao.
  // ─────────────────────────────────────────────────────────────────────────
  describe('ESCOPO_PCI', () => {
    it('numero de cartao no lugar do blob e recusado ANTES de sair do processo', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.cardOrderPaid()],
      });
      const { error, output } = await runCapturingOutput(() =>
        client.createCardCharge(cardInput({ encryptedCard: TEST_PAN_VISA })),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      const typed = error as IntegrationAdapterError;
      expect(typed.code).toBe('PAGSEGURO_CARD_UNSAFE_PAYLOAD');
      expect(typed.retryable).toBe(false);
      // `neverDispatched` e a unica marca que autoriza tratar um comando de
      // dinheiro como TRANSIENT — e aqui ela e um fato, nao uma estimativa.
      expect(typed.neverDispatched).toBe(true);
      expect(transport.calls).toHaveLength(0);
      expect(errorSurface(error)).not.toContain(TEST_PAN_VISA);
      expect(output).not.toContain(TEST_PAN_VISA);
      // A mensagem nomeia o CAMPO, que e o que o operador precisa saber.
      expect(typed.message).toContain('cartao cifrado');
    });

    it('numero escondido em campo de texto tambem nao sai — com ou sem espacos', async () => {
      for (const value of [TEST_PAN_SPACED, TEST_PAN_MASTER]) {
        const { client, transport } = buildClient({
          createOrder: [pagseguroGoldenReplies.cardOrderPaid()],
        });
        const { error, output } = await runCapturingOutput(() =>
          client.createCardCharge(cardInput({ holderName: value })),
        );
        expect((error as IntegrationAdapterError).code).toBe(
          'PAGSEGURO_CARD_UNSAFE_PAYLOAD',
        );
        expect(transport.calls).toHaveLength(0);
        expect(errorSurface(error)).not.toContain(value);
        expect(output).not.toContain(value);
        expect(output).not.toContain(value.replace(/ /g, ''));
      }
    });

    /*
     * O CENARIO ADVERSARIO: quem vaza e o PROVEDOR.
     *
     * O golden devolve `card.number`, `security_code` e ate um `last_digits`
     * com o cartao inteiro. Nada disso pode atravessar — e repare no efeito do
     * funil: `last4` sai NULO em vez de guardar dezesseis digitos, porque a
     * coluna do banco aceita exatamente quatro e confiar no provedor aqui seria
     * o unico caminho para o numero completo chegar ao Postgres.
     */
    it('cartao vazado PELO PROVEDOR nao atravessa para nada nosso', async () => {
      const { client } = buildClient({
        createOrder: [pagseguroGoldenReplies.cardOrderPanLeak()],
      });
      const { result, output } = await runCapturingOutput(() =>
        client.createCardCharge(cardInput()),
      );
      expect(result?.paid).toBe(true);
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain(TEST_PAN_VISA);
      expect(serialized).not.toContain('security_code');
      expect(serialized).not.toContain('exp_month');
      expect(result?.card.last4).toBeNull();
      expect(result?.card.brand).toBe('visa');
      expect(output).not.toContain(TEST_PAN_VISA);
      expect(deepStrings(result).some(looksLikeCardNumber)).toBe(false);
    });

    /*
     * O CORPO DESPACHADO NAO TEM ONDE ESCONDER UM CARTAO.
     *
     * A varredura e por CHAVE e por VALOR, em qualquer profundidade: nenhuma
     * chave da familia do numero existe, e nenhum valor tem cara de PAN. E a
     * prova de que o unico caminho do cartao ate o provedor e o blob cifrado.
     */
    it('nenhuma chave nem valor com cara de cartao sai no corpo', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.cardOrderPaid()],
      });
      await client.createCardCharge(
        cardInput({
          holderTaxId: '12345678909',
          softDescriptor: 'MAWALL',
          description: 'Pedido do cardapio online',
          customer: {
            name: 'Cliente Comprador',
            email: 'cliente@exemplo.test',
            taxId: '12345678909',
          },
        }),
      );
      const body = orderBody(transport);
      const forbidden = [
        'number',
        'pan',
        'card_number',
        'cardnumber',
        'cvv',
        'cvc',
        'security_code',
        'securitycode',
        'exp_month',
        'exp_year',
        'expiration_month',
        'expiration_year',
      ];
      const keys = deepKeys(body).map((key) => key.toLowerCase());
      for (const key of forbidden) expect(keys).not.toContain(key);
      expect(deepStrings(body).some(looksLikeCardNumber)).toBe(false);
    });

    /*
     * O GUARD TEM DE DEIXAR O PAGAMENTO LEGITIMO PASSAR.
     *
     * Um guard que recusa tudo tambem "nunca vaza". Este caso trava a outra
     * metade: um blob base64 de 684 caracteres — o tamanho real do que o SDK
     * produz — atravessa sem disparar a heuristica.
     */
    it('blob cifrado realista nao dispara o guard (sem falso positivo)', () => {
      expect(ENCRYPTED_CARD.length).toBeGreaterThan(600);
      expect(looksLikeCardNumber(ENCRYPTED_CARD)).toBe(false);
      expect(looksLikeCardNumber('12345678909')).toBe(false);
      expect(looksLikeCardNumber('2026-08-18T12:00:00.000-03:00')).toBe(false);
      expect(
        looksLikeCardNumber('ORDE_FAKECARD-0000-4000-8000-000000000010'),
      ).toBe(false);
      expect(looksLikeCardNumber(TEST_PAN_VISA)).toBe(true);
      expect(looksLikeCardNumber(`ref ${TEST_PAN_SPACED} fim`)).toBe(true);
    });

    it('nenhum texto mostrado ao cliente carrega dado do portador', async () => {
      const messages: string[] = [];
      for (const mutation of [
        'NEGADO: SALDO/LIMITE INSUFICIENTE',
        'NEGADO: SUSPEITA DE FRAUDE — PORTADOR CLIENTE COMPRADOR',
        'NEGADO: CARTAO INVALIDO',
        'EMISSOR INDISPONIVEL',
        'ERRO XPTO NAO CATALOGADO',
      ]) {
        const golden = pagseguroGoldenReplies.cardOrderDeclined();
        const charges = (golden as { body: Record<string, unknown> }).body
          .charges as Array<Record<string, unknown>>;
        charges[0].payment_response = { code: '10001', message: mutation };
        const { client } = buildClient({ createOrder: [golden] });
        const charge = await client.createCardCharge(cardInput());
        expect(charge.customerMessage).toBeTruthy();
        messages.push(charge.customerMessage as string);
      }
      for (const message of messages) {
        // Sem numero de cartao, sem nome do portador, e sem repetir o texto
        // cru do provedor (que e onde os dois costumam viajar juntos).
        expect(looksLikeCardNumber(message)).toBe(false);
        expect(message).not.toContain('COMPRADOR');
        expect(message).not.toContain('NEGADO');
        expect(message.toUpperCase()).not.toContain('FRAUDE');
        expect(message).not.toMatch(/\d{4,}/);
      }
    });
  });

  describe('RECUSA', () => {
    it('recusa por limite volta como FATO com texto para o cliente', async () => {
      const { client } = buildClient({
        createOrder: [pagseguroGoldenReplies.cardOrderDeclined()],
      });
      const charge = await client.createCardCharge(cardInput());
      expect(charge.declined).toBe(true);
      expect(charge.paid).toBe(false);
      expect(charge.declineReason).toBe('INSUFFICIENT_FUNDS');
      expect(charge.customerMessage).toContain('limite');
      // O retrato sobrevive a recusa: e com ele que o cliente reconhece qual
      // cartao tentou, e e ele que a proxima tentativa evita repetir.
      expect(charge.card.last4).toBe('2222');
      expect(charge.card.brand).toBe('elo');
    });

    it('3DS nao autenticado classifica a recusa como autenticacao', async () => {
      const golden = pagseguroGoldenReplies.cardOrderDeclined();
      const charges = (golden as { body: Record<string, unknown> }).body
        .charges as Array<Record<string, unknown>>;
      const method = charges[0].payment_method as Record<string, unknown>;
      method.authentication_method = {
        type: 'THREEDS',
        id: '3DS-FAKE-0000000012',
        status: 'NOT_AUTHENTICATED',
      };
      const { client } = buildClient({ createOrder: [golden] });
      const charge = await client.createCardCharge(cardInput());
      expect(charge.declineReason).toBe('AUTHENTICATION');
      expect(charge.card.threeDSStatus).toBe('NOT_AUTHENTICATED');
      expect(charge.customerMessage).toContain('banco emissor');
    });

    it('suspeita de fraude vira recusa generica — o cliente nao le "fraude"', async () => {
      const golden = pagseguroGoldenReplies.cardOrderDeclined();
      const charges = (golden as { body: Record<string, unknown> }).body
        .charges as Array<Record<string, unknown>>;
      charges[0].payment_response = {
        code: '10004',
        message: 'NEGADO: SUSPEITA DE FRAUDE',
      };
      const { client } = buildClient({ createOrder: [golden] });
      const charge = await client.createCardCharge(cardInput());
      expect(charge.declineReason).toBe('ANTIFRAUD');
      expect(charge.customerMessage?.toUpperCase()).not.toContain('FRAUDE');
      expect(charge.customerMessage).toContain('outra forma de pagamento');
    });

    /*
     * "RECUSADA PELO EMISSOR" E RECUSA DURA.
     *
     * Cair em ISSUER_UNAVAILABLE aqui mandaria o cliente "tentar de novo em
     * alguns minutos" para uma compra que vai ser recusada todas as vezes —
     * uma mentira educada que custa a venda inteira em vez de oferecer outro
     * meio de pagamento.
     */
    it('recusa do emissor nao vira convite para tentar de novo', async () => {
      const golden = pagseguroGoldenReplies.cardOrderDeclined();
      const charges = (golden as { body: Record<string, unknown> }).body
        .charges as Array<Record<string, unknown>>;
      charges[0].payment_response = {
        code: '10000',
        message: 'TRANSACAO RECUSADA PELO EMISSOR',
      };
      const { client } = buildClient({ createOrder: [golden] });
      const charge = await client.createCardCharge(cardInput());
      expect(charge.declineReason).toBe('GENERIC');
      expect(charge.customerMessage).not.toContain('minutos');
    });

    it('emissor comprovadamente fora do ar admite nova tentativa', async () => {
      const golden = pagseguroGoldenReplies.cardOrderDeclined();
      const charges = (golden as { body: Record<string, unknown> }).body
        .charges as Array<Record<string, unknown>>;
      charges[0].payment_response = {
        code: '10099',
        message: 'EMISSOR INDISPONIVEL — SEM RESPOSTA',
      };
      const { client } = buildClient({ createOrder: [golden] });
      const charge = await client.createCardCharge(cardInput());
      expect(charge.declineReason).toBe('ISSUER_UNAVAILABLE');
      expect(charge.customerMessage).toContain('minutos');
    });
  });

  describe('CAPTURA', () => {
    it('captura confirmada POR CENTAVO vira comprovante', async () => {
      const { client, transport } = buildClient({
        captureCharge: [pagseguroGoldenReplies.cardCapturePaid()],
      });
      const capture = await client.captureCharge({
        providerChargeId: AUTHORIZED_CHARGE_ID,
        amountCents: 5000,
        idempotencyKey: 'capture:charge-local-cartao-1',
      });
      expect(capture.capturedCents).toBe(5000);
      expect(capture.status).toBe('PAID');
      expect(capture.card.last4).toBe('1111');
      const call = transport.captureCalls()[0];
      expect(call?.url).toContain(`/charges/${AUTHORIZED_CHARGE_ID}/capture`);
      expect(call?.headers).toMatchObject({
        'x-idempotency-key': 'capture:charge-local-cartao-1',
      });
    });

    it('valor divergente do pedido e MISMATCH, nunca comprovante', async () => {
      const { client } = buildClient({
        captureCharge: [pagseguroGoldenReplies.cardCapturePaid()],
      });
      const error = await captureError(
        client.captureCharge({
          providerChargeId: AUTHORIZED_CHARGE_ID,
          amountCents: 3000,
          idempotencyKey: 'k',
        }),
      );
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_CAPTURE_MISMATCH',
      );
      expect((error as IntegrationAdapterError).retryable).toBe(false);
    });

    it('comprovante sem summary.paid legivel e desfecho nao validavel', async () => {
      const blind = pagseguroGoldenReplies.cardCapturePaid();
      const amount = (blind as { body: Record<string, unknown> }).body
        .amount as Record<string, unknown>;
      delete amount.summary;
      const { client } = buildClient({ captureCharge: [blind] });
      const error = await captureError(
        client.captureCharge({
          providerChargeId: AUTHORIZED_CHARGE_ID,
          amountCents: 5000,
          idempotencyKey: 'k',
        }),
      );
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_CAPTURE_INVALID',
      );
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });

    it('captura que nao termina PAID nao vira dinheiro', async () => {
      const refused = pagseguroGoldenReplies.cardCapturePaid();
      (refused as { body: Record<string, unknown> }).body.status = 'DECLINED';
      const { client } = buildClient({ captureCharge: [refused] });
      const error = await captureError(
        client.captureCharge({
          providerChargeId: AUTHORIZED_CHARGE_ID,
          amountCents: 5000,
          idempotencyKey: 'k',
        }),
      );
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_CAPTURE_REFUSED',
      );
    });

    it('500 na captura e indisponibilidade retryable', async () => {
      const { client } = buildClient({ captureCharge: [{ status: 500 }] });
      const error = await captureError(
        client.captureCharge({
          providerChargeId: AUTHORIZED_CHARGE_ID,
          amountCents: 5000,
          idempotencyKey: 'k',
        }),
      );
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_CAPTURE_FAILED',
      );
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });
  });

  describe('CANCELAMENTO_DE_AUTORIZACAO', () => {
    /*
     * VOID NAO E ESTORNO — e por isso nao usa a validacao por centavo.
     *
     * Cancelar autorizacao devolve LIMITE: nada foi capturado, entao
     * `summary.refunded` vem zero. Exigir `refunded === valor` aqui (como o
     * estorno exige) reprovaria todo cancelamento legitimo e deixaria o limite
     * do cliente preso ate o provedor expirar sozinho.
     */
    it('autorizacao cancelada com refunded zero e comprovante valido', async () => {
      const { client, transport } = buildClient({
        refundCharge: [pagseguroGoldenReplies.cardVoidCanceled()],
      });
      const voided = await client.voidCharge({
        providerChargeId: AUTHORIZED_CHARGE_ID,
        amountCents: 5000,
        idempotencyKey: 'void:charge-local-cartao-1',
      });
      expect(voided.status).toBe('CANCELED');
      expect(voided.refundedCents).toBe(0);
      expect(transport.refundCalls()[0]?.headers).toMatchObject({
        'x-idempotency-key': 'void:charge-local-cartao-1',
      });
    });

    it('charge que continua PAID significa autorizacao de pe — e recusa', async () => {
      const stuck = pagseguroGoldenReplies.cardVoidCanceled();
      (stuck as { body: Record<string, unknown> }).body.status = 'PAID';
      const { client } = buildClient({ refundCharge: [stuck] });
      const error = await captureError(
        client.voidCharge({
          providerChargeId: AUTHORIZED_CHARGE_ID,
          amountCents: 5000,
          idempotencyKey: 'k',
        }),
      );
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_VOID_REFUSED',
      );
    });

    it('cancelamento 2xx com corpo ilegivel e desfecho desconhecido', async () => {
      const { client } = buildClient({
        refundCharge: [pagseguroGoldenReplies.orderPoison()],
      });
      const error = await captureError(
        client.voidCharge({
          providerChargeId: AUTHORIZED_CHARGE_ID,
          amountCents: 5000,
          idempotencyKey: 'k',
        }),
      );
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_VOID_INVALID',
      );
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });
  });

  describe('ESTORNO', () => {
    /*
     * O ESTORNO DE CARTAO E O MESMO CODIGO DO PIX, de proposito.
     *
     * Duas implementacoes seriam duas respostas para "quantos centavos
     * voltaram?", e a divergencia so apareceria no fechamento do mes. Os
     * codigos de erro tambem sao os mesmos: quem trata a fila de conciliacao
     * nao precisa saber se o dinheiro entrou por QR ou por cartao.
     */
    it('estorno de cartao capturado valida o valor por centavo', async () => {
      const { client, transport } = buildClient({
        refundCharge: [pagseguroGoldenReplies.cardRefundAccepted()],
      });
      const refund = await client.refundCardCharge({
        providerPaidChargeId: PAID_CHARGE_ID,
        amountCents: 9000,
        idempotencyKey: 'refund:charge-local-cartao-1',
      });
      expect(refund.providerRefundId).toBe(PAID_CHARGE_ID);
      expect(refund.status).toBe('CANCELED');
      expect(refund.refundedCents).toBe(9000);
      expect(transport.refundCalls()[0]?.headers).toMatchObject({
        'x-idempotency-key': 'refund:charge-local-cartao-1',
      });
    });

    it('valor divergente e MISMATCH com o MESMO codigo do trilho Pix', async () => {
      const { client } = buildClient({
        refundCharge: [pagseguroGoldenReplies.cardRefundAccepted()],
      });
      const error = await captureError(
        client.refundCardCharge({
          providerPaidChargeId: PAID_CHARGE_ID,
          amountCents: 2000,
          idempotencyKey: 'k',
        }),
      );
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_REFUND_MISMATCH',
      );
      expect((error as IntegrationAdapterError).retryable).toBe(false);
    });

    it('comprovante sem summary.refunded legivel e retryable, nao sucesso', async () => {
      const blind = pagseguroGoldenReplies.cardRefundAccepted();
      const amount = (blind as { body: Record<string, unknown> }).body
        .amount as Record<string, unknown>;
      delete amount.summary;
      const { client } = buildClient({ refundCharge: [blind] });
      const error = await captureError(
        client.refundCardCharge({
          providerPaidChargeId: PAID_CHARGE_ID,
          amountCents: 9000,
          idempotencyKey: 'k',
        }),
      );
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_REFUND_INVALID',
      );
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });
  });

  describe('TRANSPORTE', () => {
    it('prazo estourado na criacao permanece retryable e classificado', async () => {
      const { client } = buildClient({ createOrder: [{ kind: 'timeout' }] });
      const error = await captureError(client.createCardCharge(cardInput()));
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });

    it('401 na criacao e recusa classificada nao-retryable', async () => {
      const { client } = buildClient({ createOrder: [{ status: 401 }] });
      const error = await captureError(client.createCardCharge(cardInput()));
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_CARD_CHARGE_FAILED',
      );
      expect((error as IntegrationAdapterError).retryable).toBe(false);
    });

    it('429 e 500 na criacao sao pressao temporaria: retryable', async () => {
      for (const status of [429, 500]) {
        const { client } = buildClient({ createOrder: [{ status }] });
        const error = await captureError(client.createCardCharge(cardInput()));
        expect((error as IntegrationAdapterError).retryable).toBe(true);
      }
    });

    /*
     * O 4xx DO PROVEDOR ENTREGA CODIGO, NUNCA DESCRICAO.
     *
     * `error_messages[].description` e texto livre do provedor e
     * `parameter_name` aponta para o campo do cartao — os dois lugares por onde
     * um dado do portador sairia num log de erro. So o codigo, que e o que o
     * suporte pede, atravessa.
     */
    it('4xx nomeia so os codigos do provedor, nunca a descricao', async () => {
      const { client } = buildClient({
        createOrder: [
          {
            status: 400,
            body: {
              error_messages: [
                {
                  code: '40002',
                  description: `cartao ${TEST_PAN_VISA} do portador CLIENTE COMPRADOR invalido`,
                  parameter_name: 'charges[0].payment_method.card.encrypted',
                },
                { code: TEST_PAN_VISA, description: 'codigo com cara de PAN' },
              ],
            },
          },
        ],
      });
      const { error, output } = await runCapturingOutput(() =>
        client.createCardCharge(cardInput()),
      );
      const message = (error as IntegrationAdapterError).message;
      expect(message).toContain('40002');
      expect(message).not.toContain('CLIENTE COMPRADOR');
      expect(message).not.toContain('payment_method');
      expect(message).not.toContain(TEST_PAN_VISA);
      expect(errorSurface(error)).not.toContain(TEST_PAN_VISA);
      expect(output).not.toContain(TEST_PAN_VISA);
    });

    it('2xx com HTML de gateway nao inventa cobranca de cartao', async () => {
      const { client } = buildClient({
        createOrder: [pagseguroGoldenReplies.orderPoison()],
      });
      const error = await captureError(client.createCardCharge(cardInput()));
      expect(isControlledError(error)).toBe(true);
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_CARD_CHARGE_INVALID',
      );
    });

    it('envelope v2 sem id e recusado, nao adivinhado', async () => {
      const { client } = buildClient({
        createOrder: [pagseguroGoldenReplies.orderDrift()],
      });
      const error = await captureError(client.createCardCharge(cardInput()));
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_CARD_CHARGE_INVALID',
      );
    });

    /*
     * PEDIDO CRIADO E SEM CHARGE: o cartao PODE ter sido cobrado do outro lado.
     * Devolver "nao pago" aqui perderia dinheiro do cliente em silencio; o
     * unico desfecho honesto e desconhecido-e-retryable, porque a retentativa
     * com a MESMA chave e deduplicada pelo provedor.
     */
    it('pedido criado sem charge e desfecho desconhecido, nao recusa', async () => {
      const { client } = buildClient({
        createOrder: [
          { status: 201, body: { id: ORDER_ID, reference_id: 'x' } },
        ],
      });
      const error = await captureError(client.createCardCharge(cardInput()));
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_CARD_CHARGE_INVALID',
      );
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });
  });

  describe('DESLIGADO_E_ENTRADA_INVALIDA', () => {
    it('sem PAGSEGURO_TOKEN o cartao fica desligado e nada sai', async () => {
      const transport = new FakePagSeguroTransport({
        createOrder: [pagseguroGoldenReplies.cardOrderPaid()],
      });
      const client = new PagSeguroClient(new ConfigService({}), transport);
      expect(client.enabled()).toBe(false);
      const error = await captureError(client.createCardCharge(cardInput()));
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_DISABLED',
      );
      expect(transport.calls).toHaveLength(0);
    });

    it('debito sem 3DS e recusado sem despachar', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.cardOrderPaid()],
      });
      const error = await captureError(
        client.createCardCharge(
          cardInput({ kind: 'DEBIT', threeDSecureId: undefined }),
        ),
      );
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_CARD_3DS_REQUIRED',
      );
      expect((error as IntegrationAdapterError).neverDispatched).toBe(true);
      expect(transport.calls).toHaveLength(0);
    });

    it('debito parcelado, valor invalido e parcelas fora da faixa nao saem', async () => {
      const cases: Partial<PagSeguroCardChargeInput>[] = [
        { kind: 'DEBIT', installments: 3 },
        { amountCents: 0 },
        { amountCents: -100 },
        { amountCents: 10.5 },
        { installments: 0 },
        { installments: 25 },
        { encryptedCard: '   ' },
      ];
      for (const overrides of cases) {
        const { client, transport } = buildClient({
          createOrder: [pagseguroGoldenReplies.cardOrderPaid()],
        });
        const error = await captureError(
          client.createCardCharge(cardInput(overrides)),
        );
        expect(error).toBeInstanceOf(IntegrationAdapterError);
        expect((error as IntegrationAdapterError).neverDispatched).toBe(true);
        expect(transport.calls).toHaveLength(0);
      }
    });
  });
});
