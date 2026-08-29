import { PaymentChargesService } from './payment-charges.service';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';

/**
 * AS DUAS REDES EMBAIXO DE UM PAGAMENTO, E O QUE ACONTECE QUANDO AS DUAS FALTAM.
 *
 * Uma cobranca Pix paga chega ate o razao por dois caminhos independentes: o
 * webhook do provedor (rapido) e a varredura de stuck-paid (lenta, mas que nao
 * depende de ninguem avisar). O desenho aceita que qualquer um dos dois falhe —
 * nunca os dois.
 *
 * Em 25/08/2026, com a entrada do Mercado Pago, os dois faltaram ao mesmo tempo
 * sem que nada ficasse vermelho:
 *
 *   1. `reconcileStuckCharges` abria com `if (!this.pagseguro.enabled()) return`
 *      e filtrava `provider: 'pagseguro'`. Numa instalacao sem token PagBank —
 *      que e o destino, com o Mercado Pago assumindo o Pix — a varredura INTEIRA
 *      virava no-op, e devolvia um resumo de zeros indistinguivel de "varri e
 *      nao achei nada".
 *   2. `settleFromWebhook` engolia a falha de liquidacao num `logger.warn` e o
 *      controller respondia 200. Para o provedor isso e "entregue": ele risca a
 *      notificacao e nao reentrega.
 *
 * Juntos: cliente paga, aviso chega, liquidacao falha por um soluco de banco, e
 * nao sobra ninguem para tentar de novo. O dinheiro fica no provedor e a conta
 * continua aberta.
 *
 * Estes testes existem para que a remocao de qualquer uma das duas redes volte a
 * ser visivel.
 */

function servico(opcoes: {
  pagseguroLigado: boolean;
  comRegistryDoPix: boolean;
  aoLiquidar?: () => Promise<unknown>;
}) {
  const findMany = jest.fn(async () => []);
  const prisma = {
    paymentCharge: {
      findMany,
      findFirst: jest.fn(async () => ({
        id: 'c1',
        tenantId: 't1',
        branchId: 'b1',
      })),
    },
  };
  const pagseguro = {
    enabled: () => opcoes.pagseguroLigado,
    environment: () => 'production' as const,
    consultCharge: jest.fn(),
  };
  const registry = opcoes.comRegistryDoPix
    ? { for: jest.fn(), availableFor: jest.fn(async () => true) }
    : undefined;

  const tenantContext = {
    runWithSystemScope: (_escopo: unknown, fn: () => unknown) => fn(),
    runWithTenantScope: (_e: unknown, fn: () => unknown) => fn(),
    runWithTenant: (_t: unknown, fn: () => unknown) => fn(),
  };

  const service = new PaymentChargesService(
    prisma as never,
    pagseguro as never,
    {} as never,
    tenantContext as never,
    undefined,
    registry,
  );

  if (opcoes.aoLiquidar) {
    // `settleIfPaid` e privado; o teste substitui o comportamento observavel
    // sem reimplementar o caminho inteiro de liquidacao.
    (service as unknown as Record<string, unknown>).settleIfPaid =
      opcoes.aoLiquidar;
  }

  return { service, findMany, prisma };
}

describe('a varredura de stuck-paid', () => {
  /*
   * O DEFEITO, escrito como teste. Sem token PagBank e COM o Mercado Pago
   * ligado, a varredura tem de varrer — antes ela devolvia zeros e ia embora.
   */
  it('varre mesmo sem token do PagBank, quando o Mercado Pago esta ligado', async () => {
    const { service, findMany } = servico({
      pagseguroLigado: false,
      comRegistryDoPix: true,
    });

    await service.reconcileStuckCharges({ scope: 'SYSTEM_SWEEP' });

    expect(findMany).toHaveBeenCalled();
    const where = findMany.mock.calls[0][0].where;
    expect(where.provider).toEqual({ in: [MERCADOPAGO_PROVIDER] });
  });

  it('inclui os dois trilhos quando os dois estao ligados', async () => {
    const { service, findMany } = servico({
      pagseguroLigado: true,
      comRegistryDoPix: true,
    });

    await service.reconcileStuckCharges({ scope: 'SYSTEM_SWEEP' });

    const where = findMany.mock.calls[0][0].where;
    expect(where.provider).toEqual({ in: ['pagseguro', MERCADOPAGO_PROVIDER] });
  });

  /*
   * O silencio continua sendo silencio quando ele e HONESTO: sem nenhum trilho
   * com consulta autoritativa nao ha o que varrer, e fazer chamada de rede
   * nesse estado seria pior do que nao varrer.
   */
  it('nao varre quando nenhum trilho tem consulta autoritativa', async () => {
    const { service, findMany } = servico({
      pagseguroLigado: false,
      comRegistryDoPix: false,
    });

    const resumo = await service.reconcileStuckCharges({
      scope: 'SYSTEM_SWEEP',
    });

    expect(findMany).not.toHaveBeenCalled();
    expect(resumo.scanned).toBe(0);
  });
});

describe('o webhook diante de uma liquidacao que falhou', () => {
  /*
   * Este e o teste que impede o 200 mentiroso. Se ele voltar a passar com o
   * servico devolvendo 'OK' num caminho de excecao, o provedor volta a riscar
   * notificacao de pagamento que nao foi liquidado.
   */
  it('pede reentrega em vez de dizer que deu certo', async () => {
    const { service } = servico({
      pagseguroLigado: true,
      comRegistryDoPix: true,
      aoLiquidar: async () => {
        throw new Error('banco indisponivel');
      },
    });

    await expect(
      service.settleFromWebhook('cobranca-1', 'pagseguro'),
    ).resolves.toBe('RETRY');
  });

  it('diz OK quando liquidou', async () => {
    const { service } = servico({
      pagseguroLigado: true,
      comRegistryDoPix: true,
      aoLiquidar: async () => undefined,
    });

    await expect(
      service.settleFromWebhook('cobranca-1', 'pagseguro'),
    ).resolves.toBe('OK');
  });

  /*
   * Aviso sobre cobranca que nao e nossa tambem e OK, e nao RETRY: reentregar
   * nao mudaria nada e criaria uma fila de reentrega perpetua para notificacoes
   * perfeitamente corretas de outra loja.
   */
  it('diz OK quando o aviso nao corresponde a nenhuma cobranca conhecida', async () => {
    const { service, prisma } = servico({
      pagseguroLigado: true,
      comRegistryDoPix: true,
    });
    prisma.paymentCharge.findFirst = jest.fn(async () => null);

    await expect(
      service.settleFromWebhook('desconhecida', MERCADOPAGO_PROVIDER),
    ).resolves.toBe('OK');
  });
});
