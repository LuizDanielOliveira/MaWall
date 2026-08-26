import { TenantContextService } from '../database/tenant-context.service';
import { ConfigService } from '@nestjs/config';
import { BillingInvoiceReconcilerMonitor } from './billing-invoice-reconciler.monitor';

/**
 * A SEGUNDA REDE EMBAIXO DA MENSALIDADE.
 *
 * Uma cobranca que ESPERA o pagador chega ao razao por dois caminhos
 * independentes: o webhook (rapido, e depende de o provedor entregar) e esta
 * varredura (lenta, e nao depende de aviso nenhum). O desenho aceita que UM
 * falhe — e a razao de isto existir e que, no trilho do Pix do salao, os dois
 * estavam quebrados ao mesmo tempo e ninguem sabia.
 *
 * O indice que esta consulta usa foi criado em julho e ate hoje nenhuma query o
 * usava: a varredura que ele existe para servir nunca tinha sido escrita.
 */

function monitor(opcoes: {
  faturas?: Array<{ pendingChargeId: string | null }>;
  converge?: jest.Mock;
  enabled?: boolean;
}) {
  const consultas: Array<Record<string, unknown>> = [];
  const prisma = {
    tenant: {
      findMany: jest.fn(async () => [{ id: 't-1' }]),
    },
    billingInvoice: {
      findMany: jest.fn(async (args: Record<string, unknown>) => {
        consultas.push(args);
        return opcoes.faturas ?? [{ pendingChargeId: 'pay-1' }];
      }),
    },
  };
  const converge =
    opcoes.converge ?? jest.fn(async () => 'SETTLED' as const);
  return {
    consultas,
    prisma,
    converge,
    instancia: new BillingInvoiceReconcilerMonitor(
      new ConfigService({
        BILLING_LIFECYCLE_ENABLED: opcoes.enabled === false ? 'false' : 'true',
      }),
      prisma as never,
      { convergePendingCharge: converge } as never,
      new TenantContextService(),
    ),
  };
}

describe('o reconciliador da mensalidade', () => {
  it('so olha cobranca perto de vencer ou ja vencida', async () => {
    /*
     * Uma cobranca emitida ha dez minutos nao precisa ser reconsultada: o
     * webhook tem tempo de sobra, e perguntar por ela so gastaria rate-limit
     * da conta do MaWall. O valor de uma varredura esta na CAUDA, que e onde o
     * aviso se perdeu.
     */
    const { instancia, consultas } = monitor({});
    await instancia.tick();

    const where = (consultas[0].where ?? {}) as Record<string, unknown>;
    /*
     * TENANT NA PROPRIA CONSULTA.
     *
     * A forma obvia seria um `findMany` unico atravessando todos os tenants, e
     * e exatamente o que `TENANT_GUARD_MODE=enforce` existe para impedir. O
     * gate de escopo reprova arquivo novo com query assim — e reprovou a
     * primeira versao deste arquivo.
     */
    expect(where.tenantId).toBe('t-1');
    expect(where.status).toBe('OPEN');
    expect(where.pendingChargeId).toEqual({ not: null });
    expect(where.pendingChargeExpiresAt).toHaveProperty('lte');
    // Mais antigas primeiro: sao as que ha mais tempo estao sem desfecho.
    expect(consultas[0].orderBy).toEqual({ pendingChargeExpiresAt: 'asc' });
  });

  it('converge pelo MESMO caminho do webhook', async () => {
    /*
     * Dois caminhos separados divergiriam no primeiro conserto, e o desenho
     * inteiro depende de que um possa falhar sem o dinheiro sumir.
     */
    const { instancia, converge } = monitor({
      faturas: [{ pendingChargeId: 'pay-1' }, { pendingChargeId: 'pay-2' }],
    });
    const relatorio = await instancia.tick();

    expect(converge).toHaveBeenCalledWith('pay-1');
    expect(converge).toHaveBeenCalledWith('pay-2');
    expect(relatorio.settled).toBe(2);
  });

  it('uma cobranca que falha nao para as outras', async () => {
    /*
     * Sem isto, um unico provedor recusando uma consulta deixaria toda a cauda
     * depois dela sem reconciliacao — e em silencio, porque o log falaria de
     * uma so.
     */
    const converge = jest.fn(async (id: string) => {
      if (id === 'pay-1') throw new Error('provedor fora');
      return 'SETTLED' as const;
    });
    const { instancia } = monitor({
      faturas: [{ pendingChargeId: 'pay-1' }, { pendingChargeId: 'pay-2' }],
      converge,
    });
    const relatorio = await instancia.tick();

    expect(relatorio.failures).toBe(1);
    expect(relatorio.settled).toBe(1);
  });

  it('nao roda duas varreduras sobrepostas', async () => {
    /*
     * A convergencia e idempotente, entao a sobreposicao nao duplicaria
     * pagamento — mas duplicaria chamadas ao provedor, e o rate-limit e da
     * conta do MaWall.
     */
    let abrir = () => {};
    const tranca = new Promise<void>((resolve) => {
      abrir = resolve;
    });
    const converge = jest.fn(async () => {
      await tranca;
      return 'SETTLED' as const;
    });
    const { instancia } = monitor({ converge });

    const primeira = instancia.tick();
    const segunda = await instancia.tick();
    expect(segunda.scanned).toBe(0);

    abrir();
    await primeira;
    expect(converge).toHaveBeenCalledTimes(1);
  });

  it('conta separadamente o que liquidou, o que liberou e o que continua esperando', async () => {
    const converge = jest
      .fn()
      .mockResolvedValueOnce('SETTLED')
      .mockResolvedValueOnce('RELEASED')
      .mockResolvedValueOnce('STILL_AWAITING');
    const { instancia } = monitor({
      faturas: [
        { pendingChargeId: 'a' },
        { pendingChargeId: 'b' },
        { pendingChargeId: 'c' },
      ],
      converge,
    });

    const relatorio = await instancia.tick();
    expect(relatorio).toMatchObject({
      scanned: 3,
      settled: 1,
      released: 1,
      stillAwaiting: 1,
      failures: 0,
    });
  });

  it('a chave que liga e a MESMA do relogio da regua', () => {
    /*
     * Um interruptor separado permitiria o estado em que a cobranca e emitida
     * e a convergencia esta desligada — cobrancas nascendo e nunca liquidando,
     * que e pior que nao cobrar.
     */
    const { instancia } = monitor({ enabled: false });
    instancia.onModuleInit();
    expect(
      (instancia as never as { active: boolean }).active,
    ).toBe(false);
  });
});
