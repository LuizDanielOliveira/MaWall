import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  pagseguroAuthenticityToken,
  PagSeguroWebhookAuthenticityPolicy,
  readPagSeguroWebhookVerdicts,
  resetPagSeguroWebhookVerdicts,
} from './pagseguro-webhook-authenticity';
import { PagSeguroWebhookController } from './pagseguro-webhook.controller';

const TOKEN = 'token-fake-local-nunca-rede';

function policy(env: Record<string, unknown> = {}) {
  return new PagSeguroWebhookAuthenticityPolicy(
    new ConfigService({ PAGSEGURO_TOKEN: TOKEN, ...env }),
  );
}

/** Requisicao ASSINADA como o PagBank assina: sha256(`${token}-${corpo cru}`). */
function signed(body: unknown) {
  const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
  return {
    request: { body, rawBody },
    header: pagseguroAuthenticityToken(TOKEN, rawBody),
  };
}

describe('PagSeguroWebhookController security boundary', () => {
  it('is default-off and does not inspect a callback without provider credentials', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(false),
      settleFromWebhook: jest.fn(),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy(),
    );
    const { request, header } = signed({
      reference_id: 'forged-charge',
      status: 'PAID',
    });

    await expect(controller.receive(request, header)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(charges.settleFromWebhook).not.toHaveBeenCalled();
  });

  it('reduces the untrusted body to a reference for authenticated re-consult', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy(),
    );
    const { request, header } = signed({
      reference_id: 'charge-1',
      status: 'PAID',
      amount: 999_999_999,
    });

    await expect(controller.receive(request, header)).resolves.toEqual({
      ok: true,
    });
    expect(charges.settleFromWebhook).toHaveBeenCalledWith(
      'charge-1',
      'pagseguro',
    );
    expect(charges.settleFromWebhook).toHaveBeenCalledTimes(1);
  });

  it('does not call the provider for a body without reference', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn(),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy(),
    );
    const { request, header } = signed({ status: 'PAID' });

    await expect(controller.receive(request, header)).resolves.toEqual({
      ok: true,
    });
    expect(charges.settleFromWebhook).not.toHaveBeenCalled();
  });

  it('rejects an unauthenticated callback with 401 before any provider call', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn(),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy(),
    );
    const { request } = signed({ reference_id: 'charge-1', status: 'PAID' });

    await expect(controller.receive(request, undefined)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(
      controller.receive(request, 'deadbeef'.repeat(8)),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(charges.settleFromWebhook).not.toHaveBeenCalled();
  });

  it('rejects a malformed (non-object) body with 400 even when authenticated', async () => {
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn(),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy(),
    );
    for (const body of ['"texto"', '[1,2]', 'null']) {
      const rawBody = Buffer.from(body, 'utf8');
      await expect(
        controller.receive(
          { body: JSON.parse(body), rawBody },
          pagseguroAuthenticityToken(TOKEN, rawBody),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(charges.settleFromWebhook).not.toHaveBeenCalled();
  });
  /*
   * MEDIDO EM 25/08/2026 CONTRA O SANDBOX REAL DO PAGBANK.
   *
   * Tres pagamentos simulados produziram tres callbacks, e os tres foram
   * recusados com `MISSING_HEADER`: o sandbox notifica SEM o
   * `x-authenticity-token`. Nao e assinatura divergente — o header nao existe.
   * Ha discussao aberta na comunidade do PagBank sobre isso desde 2024, sem
   * resposta oficial. A documentacao diz que producao assina; nos nao medimos
   * producao, e nao vamos medir com dinheiro de cliente.
   *
   * Consequencia que estas provas fixam: enquanto o caminho principal estiver
   * morto, o dinheiro continua salvo pelo reconciliador — mas isso PRECISA ser
   * visivel. Ate hoje a recusa era so uma linha de log, e log e o que se le
   * depois de desconfiar. A metrica e o que faz desconfiar.
   */
  it('CONTRACT: conta o veredito de CADA callback, aceito ou recusado', async () => {
    resetPagSeguroWebhookVerdicts();
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy(),
    );

    const bom = signed({ reference_id: 'cobranca-1', status: 'PAID' });
    await controller.receive(bom.request, bom.header);

    // O que o sandbox faz hoje: notifica sem header nenhum.
    const semHeader = signed({ reference_id: 'cobranca-2', status: 'PAID' });
    await expect(
      controller.receive(semHeader.request as never, undefined),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // E o caso que a documentacao descreve como ataque: header presente e errado.
    const errado = signed({ reference_id: 'cobranca-3', status: 'PAID' });
    await expect(
      controller.receive(errado.request as never, 'f'.repeat(64)),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(readPagSeguroWebhookVerdicts()).toEqual([
      { verdict: 'ACCEPTED_ENFORCED', count: 1 },
      { verdict: 'MISMATCH', count: 1 },
      { verdict: 'MISSING_HEADER', count: 1 },
    ]);
    // O denominador importa tanto quanto o numerador: sem o aceito contado,
    // "zero recusas" nao se distingue de "nenhum callback chegou", e as duas
    // situacoes pedem acoes opostas.
    expect(charges.settleFromWebhook).toHaveBeenCalledTimes(1);
  });

  it('CONTRACT: com a autenticidade desligada no sandbox, o aceite continua sendo CONTADO', async () => {
    // `off` existe para homologar contra um provedor que nao assina. O que ele
    // NAO pode fazer e apagar o sinal: um ambiente que aceita sem verificar
    // precisa ser distinguivel de um que aceita porque verificou.
    resetPagSeguroWebhookVerdicts();
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy({
        PAGSEGURO_ENV: 'sandbox',
        PAGSEGURO_WEBHOOK_AUTHENTICITY: 'off',
      }),
    );

    const semHeader = signed({ reference_id: 'cobranca-4', status: 'PAID' });
    await expect(
      controller.receive(semHeader.request as never, undefined),
    ).resolves.toEqual({ ok: true });

    expect(readPagSeguroWebhookVerdicts()).toEqual([
      { verdict: 'ACCEPTED_UNENFORCED', count: 1 },
    ]);
    expect(charges.settleFromWebhook).toHaveBeenCalledWith(
      'cobranca-4',
      'pagseguro',
    );
  });

  it('CONTRACT: em producao a autenticidade e obrigatoria mesmo com a variavel em off', async () => {
    // A variavel e um atalho de homologacao, nao um interruptor de producao.
    // Se ela escapar do contrato de ambiente, a policy ainda recusa.
    resetPagSeguroWebhookVerdicts();
    const charges = {
      webhookEnabled: jest.fn().mockReturnValue(true),
      settleFromWebhook: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new PagSeguroWebhookController(
      charges as never,
      policy({
        PAGSEGURO_ENV: 'production',
        PAGSEGURO_WEBHOOK_AUTHENTICITY: 'off',
      }),
    );

    const semHeader = signed({ reference_id: 'cobranca-5', status: 'PAID' });
    await expect(
      controller.receive(semHeader.request as never, undefined),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(readPagSeguroWebhookVerdicts()).toEqual([
      { verdict: 'MISSING_HEADER', count: 1 },
    ]);
    expect(charges.settleFromWebhook).not.toHaveBeenCalled();
  });
});
