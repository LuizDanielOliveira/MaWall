import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  OrderChannel,
  PaymentChargeStatus,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { BackgroundJobName } from '../background-jobs/background-jobs.types';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { PublicOrderExpiryService } from './public-order-expiry.service';
import { PublicOrderInboxService } from './public-order-inbox.service';

jest.setTimeout(60_000);

/**
 * =====================================================================
 * E1 — O POS-PAGAMENTO NAO SE PERDE: crash entre o commit da liberacao e o
 * aviso deixa rastro, e o rastro e recuperado.
 * =====================================================================
 *
 * O DEFEITO (auditoria de 01/09/2026, CACE-DL-02). `releaseAfterPayment`
 * commitava `releasedToStoreAt` num `updateMany` isolado e SO DEPOIS emitia
 * `public_order.received` e tentava o aceite automatico. Uma falha entre os
 * dois — pool esgotado, pod reiniciado no deploy, socket fora do ar — era
 * definitiva: a proxima chamada (webhook reentregue, varredura) batia no CAS,
 * casava zero linhas e saia em silencio; `releaseStrandedPaid` so procurava
 * `releasedToStoreAt IS NULL`. O cliente pagou, o pedido estava na fila, e
 * ninguem foi avisado.
 *
 * A PROVA E CONTRA POSTGRES DE VERDADE e com o inbox de PRODUCAO como porta de
 * liberacao da varredura: o que esta em jogo e o que ficou GRAVADO no instante
 * do crash e o que a proxima passagem faz com isso — um banco de mentira
 * concordaria com o que eu acredito que a consulta faz.
 *
 * A "falha entre o commit e o efeito" e encenada pelo proprio efeito: o
 * emissor de tempo real (ou o aceite automatico) lanca na primeira chamada.
 * E o mesmo ponto do codigo em que um processo morto pararia.
 */

describe('a liberacao pos-pagamento sobrevive a falha entre commit e efeito', () => {
  const tenantHarness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let emitToBranch: jest.Mock;
  let inbox: PublicOrderInboxService;
  let aceitarAutomaticamente: jest.SpyInstance;
  let varredura: PublicOrderExpiryService;

  const fixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      tenantHarness.runInTenant(tenantId, callback),
  };

  /** A varredura como o job a executa: escopo de sistema, subject do job. */
  const varrer = (now: Date) =>
    tenantHarness.tenantContext.runWithSystemScope(
      {
        name: 'background-job-execution',
        owner: 'BackgroundJobProcessor.process',
        reason: 'Varredura global do reparo, como o job a executa',
        subject: BackgroundJobName.PublicOrderExpire,
      },
      () => varredura.releaseStrandedPaid(now),
    );

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = tenantHarness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();

    tenantId = randomUUID();
    await tenantHarness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Liberacao Proof',
        slug: `liberacao-${tenantId.slice(0, 8)}`,
      },
    });
    await fixture.runInTenant(async () => {
      branchId = randomUUID();
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Filial principal',
          slug: `liberacao-${branchId.slice(0, 8)}`,
        },
      });
      await prisma.branchSettings.create({
        data: { tenantId, branchId, publicOrderAutoAccept: true },
      });
    });
  });

  beforeEach(() => {
    emitToBranch = jest.fn();
    const audit = new AuditLogService(prisma);
    // Materializacao nunca e alcancada aqui: o aceite automatico e espiado.
    // O que esta suite mede e a ENTREGA do efeito, nao o efeito em si.
    inbox = new PublicOrderInboxService(
      prisma,
      {} as never,
      { emitToBranch } as unknown as RealtimeService,
      audit,
      {} as never,
      {} as never,
      {} as never,
    );
    aceitarAutomaticamente = jest
      .spyOn(inbox, 'aceitarAutomaticamente')
      .mockResolvedValue(true);
    varredura = new PublicOrderExpiryService(
      prisma,
      { emitToBranch: jest.fn() } as unknown as RealtimeService,
      audit,
      undefined,
      inbox,
    );
  });

  afterAll(async () => {
    await fixture.runInTenant(async () => {
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.paymentCharge.deleteMany({ where: { tenantId } });
      await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
      await prisma.branchSettings.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
    await prisma.onModuleDestroy();
  });

  it('crash entre o commit e o AVISO: o webhook reentregue recupera o aviso e o aceite', async () => {
    await fixture.runInTenant(async () => {
      const ticketId = await seedTicketPago();
      const entrada = { tenantId, branchId, ticketId };

      // O EFEITO FALHA depois de a liberacao ter commitado — o mesmo ponto em
      // que um pod morto pararia.
      emitToBranch.mockImplementationOnce(() => {
        throw new Error('socket fora do ar');
      });
      await expect(inbox.releaseAfterPayment(entrada)).rejects.toThrow(
        'socket fora do ar',
      );

      // O QUE FICOU GRAVADO: a liberacao, a auditoria (na mesma transacao) e
      // o marcador de "efeito pendente". Antes desta correcao o marcador nao
      // existia e este era um fim de linha silencioso.
      const depoisDaFalha = await lerTicket(ticketId);
      expect(depoisDaFalha.releasedToStoreAt).toBeInstanceOf(Date);
      expect(depoisDaFalha.releaseEffectsPendingAt).toBeInstanceOf(Date);
      expect(await auditorias(ticketId)).toBe(1);
      expect(aceitarAutomaticamente).not.toHaveBeenCalled();

      // A REENTREGA IMEDIATA NAO DUPLICA: dentro da carencia o marcador e lido
      // como "entrega em voo noutro processo", e a chamada sai em silencio.
      await inbox.releaseAfterPayment(entrada);
      expect(emitToBranch).toHaveBeenCalledTimes(1);
      expect(aceitarAutomaticamente).not.toHaveBeenCalled();

      // Passada a carencia, a MESMA chamada (o webhook reentregue pelo
      // provedor) entrega o que faltou — e limpa o marcador.
      await envelhecerMarcador(ticketId);
      await inbox.releaseAfterPayment(entrada);

      expect(emitToBranch).toHaveBeenCalledTimes(2);
      expect(emitToBranch).toHaveBeenLastCalledWith(
        tenantId,
        branchId,
        'public_order.received',
        { ticketId, totalCents: 3_000 },
      );
      expect(aceitarAutomaticamente).toHaveBeenCalledTimes(1);
      expect(aceitarAutomaticamente).toHaveBeenCalledWith(
        tenantId,
        branchId,
        ticketId,
      );
      const recuperado = await lerTicket(ticketId);
      expect(recuperado.releaseEffectsPendingAt).toBeNull();
      // A auditoria NAO e reescrita: ela ja tinha commitado junto com a
      // liberacao. Reentregar efeito nao e liberar de novo.
      expect(await auditorias(ticketId)).toBe(1);
    });
  });

  it('crash entre o AVISO e o ACEITE AUTOMATICO: a varredura reexecuta os dois', async () => {
    await fixture.runInTenant(async () => {
      const ticketId = await seedTicketPago();
      const entrada = { tenantId, branchId, ticketId };

      aceitarAutomaticamente.mockRejectedValueOnce(new Error('pool esgotado'));
      await expect(inbox.releaseAfterPayment(entrada)).rejects.toThrow(
        'pool esgotado',
      );
      expect(emitToBranch).toHaveBeenCalledTimes(1);
      expect(
        (await lerTicket(ticketId)).releaseEffectsPendingAt,
      ).toBeInstanceOf(Date);

      // A varredura de reparo — a mesma que resgata ticket pago retido — acha
      // o marcador envelhecido e passa o ticket de volta pela porta de
      // liberacao. O aviso sai DE NOVO (ao menos uma vez e o contrato do
      // aviso); o aceite e tentado de novo (no maximo uma vez e o contrato do
      // aceite, garantido pelo CAS de `status` no proprio aceite).
      await envelhecerMarcador(ticketId);
      const resultado = await varrer(new Date());

      expect(resultado).toMatchObject({
        redelivered: 1,
        released: 0,
        failed: 0,
      });
      expect(emitToBranch).toHaveBeenCalledTimes(2);
      expect(aceitarAutomaticamente).toHaveBeenCalledTimes(2);
      expect((await lerTicket(ticketId)).releaseEffectsPendingAt).toBeNull();
      expect(await auditorias(ticketId)).toBe(1);

      // E a varredura seguinte nao tem mais nada a reentregar.
      await expect(varrer(new Date())).resolves.toMatchObject({
        redelivered: 0,
        released: 0,
      });
      expect(emitToBranch).toHaveBeenCalledTimes(2);
    });
  });

  it('ticket que nunca foi retido continua saindo em silencio', async () => {
    await fixture.runInTenant(async () => {
      // A filial que nao exige pagar antes: o ticket nasce ja entregue a loja
      // e o aviso saiu no proprio `create`. A liquidacao da cobranca dele NAO
      // pode acender a fila de novo.
      const ticketId = await seedTicketPago({ retido: false });
      await inbox.releaseAfterPayment({ tenantId, branchId, ticketId });

      expect(emitToBranch).not.toHaveBeenCalled();
      expect(aceitarAutomaticamente).not.toHaveBeenCalled();
      expect(await auditorias(ticketId)).toBe(0);
      expect((await lerTicket(ticketId)).releaseEffectsPendingAt).toBeNull();
    });
  });

  it('marcador pendente num ticket ja decidido e limpo sem aviso', async () => {
    await fixture.runInTenant(async () => {
      // O operador aceitou a mao durante a janela do crash (a fila mostra o
      // ticket assim que `releasedToStoreAt` commita). Reexecutar o efeito
      // avisaria "PEDIDO NOVO" de um pedido que ja esta na cozinha.
      const ticketId = await seedTicketPago({ retido: false });
      await prisma.publicOrderTicket.updateMany({
        where: { tenantId, branchId, id: ticketId },
        data: {
          status: PublicOrderTicketStatus.ACCEPTED,
          releaseEffectsPendingAt: new Date(Date.now() - 5 * 60_000),
        },
      });

      await inbox.releaseAfterPayment({ tenantId, branchId, ticketId });

      expect(emitToBranch).not.toHaveBeenCalled();
      expect(aceitarAutomaticamente).not.toHaveBeenCalled();
      expect((await lerTicket(ticketId)).releaseEffectsPendingAt).toBeNull();
    });
  });

  async function seedTicketPago(
    options: { retido?: boolean } = {},
  ): Promise<string> {
    const id = randomUUID();
    await prisma.publicOrderTicket.create({
      data: {
        id,
        tenantId,
        branchId,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomUUID(),
        channel: OrderChannel.TAKEAWAY,
        customerName: 'Cliente que pagou',
        customerPhone: '11900000000',
        itemsSnapshot: [],
        subtotalCents: 3_000,
        totalCents: 3_000,
        menuEtag: 'etag-teste',
        expiresAt: new Date(Date.now() + 6 * 3_600_000),
        sourceIpHash: 'hash-teste',
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
        releasedToStoreAt: options.retido === false ? new Date() : null,
      },
    });
    await prisma.paymentCharge.create({
      data: {
        tenantId,
        branchId,
        publicOrderTicketId: id,
        provider: 'mercadopago',
        amountCents: 3_000,
        status: PaymentChargeStatus.PAID,
        createdBy: 'liberacao-proof',
      },
    });
    return id;
  }

  /** Simula o tempo passando: o marcador fica mais velho que a carencia. */
  async function envelhecerMarcador(ticketId: string) {
    await prisma.publicOrderTicket.updateMany({
      where: { tenantId, branchId, id: ticketId },
      data: { releaseEffectsPendingAt: new Date(Date.now() - 5 * 60_000) },
    });
  }

  function lerTicket(ticketId: string) {
    return prisma.publicOrderTicket.findFirstOrThrow({
      where: { tenantId, branchId, id: ticketId },
      select: { releasedToStoreAt: true, releaseEffectsPendingAt: true },
    });
  }

  function auditorias(ticketId: string) {
    return prisma.auditLog.count({
      where: {
        tenantId,
        branchId,
        action: 'public_order.released_after_payment',
        entityId: ticketId,
      },
    });
  }
});

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
