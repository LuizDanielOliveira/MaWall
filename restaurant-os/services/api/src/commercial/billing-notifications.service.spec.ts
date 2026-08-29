import { BillingNotificationsService } from './billing-notifications.service';
import type {
  MailService,
  SendTransactionalMailInput,
} from '../mail/mail.service';
import type { PrismaService } from '../database/prisma.service';

/**
 * O AVISO DE COBRANCA — o template que existia e nunca era enviado.
 *
 * Estas provas cobrem o que esta classe decide: QUEM recebe, com QUE
 * identidade (a chave que deduplica), e o que ela faz quando algo falta. O
 * envio em si e do `MailService`, que ja tem journal, supressao e deduplicacao
 * provados em MAIL-001 — repetir aquilo aqui seria testar o dublê.
 */
/** A consulta que escolhe o destinatario, guardada tipada para ser afirmada. */
type ConsultaDeTitular = {
  where: Record<string, unknown>;
  orderBy: Record<string, unknown>;
};

describe('BillingNotificationsService', () => {
  const FATURA = {
    id: 'invoice-1',
    externalInvoiceId: 'slc:sub-1:2026-08-01T12:00:00.000Z',
    amountCents: 9_900,
    currency: 'BRL',
    dueAt: new Date('2026-08-01T12:00:00.000Z'),
    createdAt: new Date('2026-08-01T12:00:00.000Z'),
  };

  function montar(
    opcoes: {
      fatura?: Record<string, unknown> | null;
      faturaAberta?: Record<string, unknown> | null;
      titular?: Record<string, unknown> | null;
      filial?: Record<string, unknown> | null;
      falharEnvio?: boolean;
    } = {},
  ) {
    /*
     * Cada envio e guardado TIPADO, e nao lido de `mock.calls` com asserção.
     * A diferenca importa: aqui um campo renomeado em
     * `SendTransactionalMailInput` quebra a COMPILACAO deste spec, em vez de
     * virar `undefined` numa comparacao que continua passando.
     */
    const enviados: SendTransactionalMailInput[] = [];
    const consultasDeTitular: ConsultaDeTitular[] = [];
    const enviar = jest.fn((input: SendTransactionalMailInput) => {
      if (opcoes.falharEnvio) {
        return Promise.reject(new Error('provedor de e-mail fora do ar'));
      }
      enviados.push(input);
      return Promise.resolve({
        status: 'SKIPPED_DISABLED' as const,
        attemptId: 'attempt-1',
        idempotencyKey: 'chave',
        providerMessageId: null,
      });
    });
    const billingInvoiceFindFirst = jest.fn(
      (args: { where: Record<string, unknown> }) =>
        // A busca por status OPEN e a do aviso de suspensao; a busca por id e a
        // do envio. Um dublê so as distingue pelo `where`, como o banco faz.
        Promise.resolve(
          args.where.status !== undefined
            ? opcoes.faturaAberta !== undefined
              ? opcoes.faturaAberta
              : { id: FATURA.id }
            : opcoes.fatura !== undefined
              ? opcoes.fatura
              : FATURA,
        ),
    );
    const prisma = {
      billingInvoice: { findFirst: billingInvoiceFindFirst },
      user: {
        findFirst: jest.fn((args: ConsultaDeTitular) => {
          consultasDeTitular.push(args);
          return Promise.resolve(
            opcoes.titular !== undefined
              ? opcoes.titular
              : { email: 'dono@restaurante.invalid' },
          );
        }),
      },
      branch: {
        findFirst: jest.fn(() =>
          Promise.resolve(
            opcoes.filial !== undefined
              ? opcoes.filial
              : { locale: 'pt-BR', timezone: 'America/Sao_Paulo' },
          ),
        ),
      },
      tenant: {
        findFirst: jest.fn(() =>
          Promise.resolve({ name: 'Restaurante do Ze' }),
        ),
      },
    };
    const service = new BillingNotificationsService(
      prisma as unknown as PrismaService,
      { send: enviar } as unknown as MailService,
    );
    return { service, prisma, enviar, enviados, consultasDeTitular };
  }

  it('manda a fatura emitida ao TITULAR, com a regionalizacao da filial', async () => {
    const { service, enviar, consultasDeTitular } = montar();

    await service.notifyInvoiceIssued({
      tenantId: 'tenant-1',
      invoiceId: 'invoice-1',
    });

    /*
     * QUEM RECEBE E O DONO, e nao "um usuario do tenant". `owner` e o unico
     * papel com `tenant.manage` — a mesma autoridade que a rota de cancelamento
     * exige. Um aviso de suspensao no e-mail do gerente de uma filial conta a
     * metade errada da historia para a pessoa errada.
     */
    expect(consultasDeTitular).toHaveLength(1);
    expect(consultasDeTitular[0].where).toMatchObject({
      tenantId: 'tenant-1',
      status: 'ACTIVE',
      roles: { some: { role: { key: 'owner' } } },
    });
    // Empate resolvido pelo mais ANTIGO: sem ordem estavel, o mesmo tenant
    // trocaria de destinatario entre o aviso de D+1 e o de D+25 — e a chave de
    // deduplicacao inclui o destinatario, entao o mesmo aviso sairia duas
    // vezes, para duas pessoas.
    expect(consultasDeTitular[0].orderBy).toEqual({ createdAt: 'asc' });
    expect(enviar).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        recipient: 'dono@restaurante.invalid',
        template: 'billing-invoice',
        referenceId: 'saas-billing:invoice-issued:invoice-1',
        regionalization: {
          locale: 'pt-BR',
          timeZone: 'America/Sao_Paulo',
        },
      }),
    );
  });

  it('o numero que o cliente ve e o id EXTERNO da fatura, nunca o uuid interno', async () => {
    const { service, enviados } = montar();

    await service.notifyInvoiceIssued({
      tenantId: 'tenant-1',
      invoiceId: 'invoice-1',
    });

    const enviado = enviados[0];
    // O id externo e o unico que sobrevive a uma conversa com o suporte: e o
    // mesmo que o provedor de cobranca conhece.
    expect(enviado.template).toBe('billing-invoice');
    expect(enviado.data).toMatchObject({
      invoiceNumber: FATURA.externalInvoiceId,
      amountDueCents: 9_900,
    });
    expect(JSON.stringify(enviado.data)).not.toContain('invoice-1');
  });

  /*
   * A IDENTIDADE DE CADA AVISO — o que impede o mesmo e-mail de sair duas vezes
   * e, ao mesmo tempo, impede tres avisos diferentes de virarem um.
   *
   * O `MailService` deduplica por (tenant, template, destinatario, referencia).
   * Como o template e o mesmo nos tres momentos, a referencia e a UNICA coisa
   * que os distingue: se ela colidir, o cliente recebe um aviso e nunca mais
   * ouve falar da divida.
   */
  it('cada momento e cada tentativa tem identidade propria', async () => {
    const { service, enviados } = montar();

    await service.notifyInvoiceIssued({
      tenantId: 'tenant-1',
      invoiceId: 'invoice-1',
    });
    await service.notifyChargeFailed({
      tenantId: 'tenant-1',
      invoiceId: 'invoice-1',
      attempt: 1,
    });
    await service.notifyChargeFailed({
      tenantId: 'tenant-1',
      invoiceId: 'invoice-1',
      attempt: 2,
    });
    await service.notifySuspensionScheduled({
      tenantId: 'tenant-1',
      subscriptionId: 'sub-1',
      scheduledFor: new Date('2026-09-15T12:00:00.000Z'),
    });

    const referencias = enviados.map((envio) => envio.referenceId);
    expect(referencias).toEqual([
      'saas-billing:invoice-issued:invoice-1',
      'saas-billing:charge-failed:invoice-1:a1',
      'saas-billing:charge-failed:invoice-1:a2',
      'saas-billing:suspension-scheduled:sub-1:2026-09-15T12:00:00.000Z',
    ]);
    expect(new Set(referencias).size).toBe(4);
  });

  it('sem fatura aberta nao ha aviso de suspensao — seria cobranca sem cobranca', async () => {
    const { service, enviar } = montar({ faturaAberta: null });

    await service.notifySuspensionScheduled({
      tenantId: 'tenant-1',
      subscriptionId: 'sub-1',
      scheduledFor: new Date('2026-09-15T12:00:00.000Z'),
    });

    expect(enviar).not.toHaveBeenCalled();
  });

  it('sem titular ativo o aviso nao sai, e a ausencia nao passa em silencio', async () => {
    const { service, enviar } = montar({ titular: null });
    const avisado = jest
      .spyOn(
        (service as unknown as { logger: { warn: (m: string) => void } })
          .logger,
        'warn',
      )
      .mockImplementation(() => undefined);

    await service.notifyInvoiceIssued({
      tenantId: 'tenant-1',
      invoiceId: 'invoice-1',
    });

    expect(enviar).not.toHaveBeenCalled();
    expect(avisado).toHaveBeenCalledWith(
      expect.stringContaining('saas_billing_notice_without_recipient'),
    );
  });

  /*
   * A PROPRIEDADE MAIS IMPORTANTE DESTE ARQUIVO.
   *
   * O e-mail e um aviso SOBRE o dinheiro, e nunca o dinheiro. Um provedor de
   * e-mail fora do ar nao pode impedir uma fatura de abrir, uma recusa de virar
   * degrau ou uma suspensao de acontecer — a regua nao pode parar por causa da
   * caixa de entrada de ninguem. Sem esta prova, a costura que veio consertar o
   * silencio poderia ter trocado o silencio por uma parada.
   */
  it('falha de envio nao derruba a regua', async () => {
    const { service } = montar({ falharEnvio: true });
    jest
      .spyOn(
        (service as unknown as { logger: { error: (m: string) => void } })
          .logger,
        'error',
      )
      .mockImplementation(() => undefined);

    await expect(
      service.notifyChargeFailed({
        tenantId: 'tenant-1',
        invoiceId: 'invoice-1',
        attempt: 1,
      }),
    ).resolves.toBeUndefined();
  });
});
