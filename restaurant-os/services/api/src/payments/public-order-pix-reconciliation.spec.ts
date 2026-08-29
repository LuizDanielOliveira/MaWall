import { PaymentChargeRail } from '@prisma/client';
import type {
  HttpRequest,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { MercadoPagoPixClient } from './mercadopago.client';
import { PaymentChargesService } from './payment-charges.service';
import {
  pixOnlineUnavailable,
  type PixOnlineProvider,
} from './pix-online-provider.port';

/**
 * A SEGUNDA CHANCE DO PIX DO LINK PUBLICO — e por que ela nao existia em
 * producao.
 *
 * O Pix sempre teve "webhook E varredura". So que a varredura morava no
 * `PixChargeReconcilerMonitor`, um timer que exige `legacyTimers` — e
 * `legacyTimers` e FALSO em producao (modo real = queue). Em producao o Pix
 * tinha exatamente UMA chance, o webhook, e webhook se perde. A varredura de
 * fila do link publico (`public-order.expire`) filtrava `rail: CARD` e deixava
 * o PIX de fora — auditoria de 27/08/2026.
 *
 * Esta familia prova a metade de PAGAMENTOS do conserto: a porta
 * `reconcilePublicOrderCharge` alcanca a cobranca PIX presa nos DOIS estados —
 * com `providerChargeId` (webhook perdido) e SEM (a criacao do QR lancou do
 * nosso lado, mas o provedor pode ter criado assim mesmo; a busca e pela nossa
 * referencia externa, que e o proprio id da cobranca).
 */

const T1 = 't1';
const B1 = 'b1';

type Cobranca = {
  id: string;
  providerChargeId: string | null;
  provider: string;
  rail: PaymentChargeRail;
  status: string;
};

function montar(opcoes: {
  cobranca: Cobranca | null;
  provedorPix?: Partial<PixOnlineProvider> | 'indisponivel' | 'ausente';
}) {
  const updateMany = jest.fn(async () => ({ count: 1 }));
  const prisma = {
    paymentCharge: {
      findUnique: jest.fn(async () => opcoes.cobranca),
      updateMany,
    },
  };
  const registry =
    opcoes.provedorPix === 'ausente'
      ? undefined
      : {
          for: jest.fn(async () => {
            if (opcoes.provedorPix === 'indisponivel') {
              throw pixOnlineUnavailable('ACCOUNT_REVOKED');
            }
            return opcoes.provedorPix as PixOnlineProvider;
          }),
          availableFor: jest.fn(async () => true),
        };
  const tenantContext = {
    runWithSystemScope: (_e: unknown, fn: () => unknown) => fn(),
    runWithTenantScope: (_e: unknown, fn: () => unknown) => fn(),
    runWithTenant: (_t: unknown, fn: () => unknown) => fn(),
  };
  const service = new PaymentChargesService(
    prisma as never,
    { enabled: () => false, environment: () => 'production' as const } as never,
    {} as never,
    tenantContext as never,
    undefined,
    registry,
  );
  /*
   * `settleIfPaid` e substituido DE PROPOSITO, e isso nao torna a prova
   * tautologica: a liquidacao em si (consulta autoritativa, conferencia por
   * centavo, exactly-once) tem familia propria — `pix-charge-lifecycle` e
   * `pagseguro-pix.contract`. O que ESTA familia afirma e o elo novo: achar a
   * linha sem id pela referencia, gravar o id com CAS e ENTAO entregar a
   * cobranca ao caminho de liquidacao de sempre.
   */
  const liquidar = jest.fn(async () => undefined);
  (service as unknown as Record<string, unknown>).settleIfPaid = liquidar;
  return { service, prisma, updateMany, liquidar };
}

const chamada = { tenantId: T1, branchId: B1, chargeId: 'ch-pix' };

describe('reconcilePublicOrderCharge — PIX com providerChargeId', () => {
  it('vai direto para a liquidacao, sem busca por referencia', async () => {
    const buscar = jest.fn();
    const { service, liquidar } = montar({
      cobranca: {
        id: 'ch-pix',
        providerChargeId: 'mp-123',
        provider: 'mercadopago',
        rail: PaymentChargeRail.PIX,
        status: 'PENDING',
      },
      provedorPix: { findChargeByReference: buscar },
    });

    await service.reconcilePublicOrderCharge(chamada);

    expect(buscar).not.toHaveBeenCalled();
    expect(liquidar).toHaveBeenCalledWith({
      tenantId: T1,
      branchId: B1,
      id: 'ch-pix',
    });
  });
});

describe('reconcilePublicOrderCharge — PIX SEM providerChargeId', () => {
  const presaSemId: Cobranca = {
    id: 'ch-pix',
    providerChargeId: null,
    provider: 'mercadopago',
    rail: PaymentChargeRail.PIX,
    status: 'PENDING',
  };

  it('acha pela NOSSA referencia, grava o id com CAS e liquida', async () => {
    /*
     * O pior caso do trilho: `createPixCharge` lancou do nosso lado, o
     * provedor criou (e talvez cobrou) assim mesmo, e a linha ficou sem id —
     * invisivel para qualquer consulta. A chave e o proprio id da cobranca.
     */
    const buscar = jest
      .fn()
      .mockResolvedValue({ providerChargeId: 'mp-achado' });
    const { service, updateMany, liquidar } = montar({
      cobranca: presaSemId,
      provedorPix: { findChargeByReference: buscar },
    });

    await service.reconcilePublicOrderCharge(chamada);

    expect(buscar).toHaveBeenCalledWith('ch-pix');
    // CAS: so escreve se NINGUEM gravou id no meio tempo — o webhook ou uma
    // segunda passada da varredura vencem, nunca sao sobrescritos.
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: T1,
        branchId: B1,
        id: 'ch-pix',
        status: 'PENDING',
        providerChargeId: null,
      },
      data: { providerChargeId: 'mp-achado' },
    });
    expect(liquidar).toHaveBeenCalledWith({
      tenantId: T1,
      branchId: B1,
      id: 'ch-pix',
    });
    expect(updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      liquidar.mock.invocationCallOrder[0],
    );
  });

  it('`null` da busca e resposta BOA: nada a gravar, e a linha segue para o caminho local', async () => {
    const buscar = jest.fn().mockResolvedValue(null);
    const { service, updateMany, liquidar } = montar({
      cobranca: presaSemId,
      provedorPix: { findChargeByReference: buscar },
    });

    await service.reconcilePublicOrderCharge(chamada);

    expect(updateMany).not.toHaveBeenCalled();
    // A rede que ja existia continua valendo: `settleIfPaid` expira a reserva
    // abandonada localmente depois do prazo.
    expect(liquidar).toHaveBeenCalled();
  });

  it('provedor SEM busca por referencia (trilho legado) nao explode nem trava a linha', async () => {
    const { service, updateMany, liquidar } = montar({
      cobranca: presaSemId,
      provedorPix: {},
    });

    await service.reconcilePublicOrderCharge(chamada);

    expect(updateMany).not.toHaveBeenCalled();
    expect(liquidar).toHaveBeenCalled();
  });

  it('vinculo revogado nao vira excecao — nao ha credencial para perguntar', async () => {
    const { service, updateMany, liquidar } = montar({
      cobranca: presaSemId,
      provedorPix: 'indisponivel',
    });

    await service.reconcilePublicOrderCharge(chamada);

    expect(updateMany).not.toHaveBeenCalled();
    expect(liquidar).toHaveBeenCalled();
  });

  it('falha de TRANSPORTE na busca sobe, para a varredura contar em vez de expirar dinheiro', async () => {
    const buscar = jest.fn().mockRejectedValue(new Error('gateway 502'));
    const { service, liquidar } = montar({
      cobranca: presaSemId,
      provedorPix: { findChargeByReference: buscar },
    });

    await expect(service.reconcilePublicOrderCharge(chamada)).rejects.toThrow(
      'gateway 502',
    );
    expect(liquidar).not.toHaveBeenCalled();
  });

  it('cobranca do trilho legado (pagseguro) nao e buscada na conta do Mercado Pago', async () => {
    /*
     * A busca usa a credencial do MP. Perguntar por uma cobranca do PagBank
     * ali consultaria a CONTA ERRADA — e um id encontrado por engano casaria
     * uma cobranca de outro provedor (`providerChargeId` so e unico DENTRO de
     * um provedor).
     */
    const buscar = jest.fn();
    const { service, liquidar } = montar({
      cobranca: { ...presaSemId, provider: 'pagseguro' },
      provedorPix: { findChargeByReference: buscar },
    });

    await service.reconcilePublicOrderCharge(chamada);

    expect(buscar).not.toHaveBeenCalled();
    expect(liquidar).toHaveBeenCalled();
  });
});

/**
 * O CLIENTE — a mesma doutrina do cliente de cartao, no MESMO endpoint
 * (`/v1/payments/search`), porque no Mercado Pago pagamento e uma entidade so.
 */
describe('MercadoPagoPixClient.findChargeByReference', () => {
  const CREDENCIAL = {
    accessToken: 'APP_USR-token-de-teste',
    accountRef: '111111111',
    environment: 'production' as const,
    notificationUrl: 'https://webhook.exemplo.invalid/mp',
  };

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
    return { client: new MercadoPagoPixClient(CREDENCIAL, http), pedidos };
  }

  it('pergunta pela nossa referencia externa, com GET e sem chave de idempotencia', async () => {
    const { client, pedidos } = clienteCom({
      status: 200,
      body: {
        paging: { total: 1 },
        results: [
          { id: 'mp-achado', status: 'approved', status_detail: 'accredited' },
        ],
      },
    });

    const achado = await client.findChargeByReference('cobranca-123');

    expect(pedidos[0].method).toBe('GET');
    expect(pedidos[0].url).toContain('external_reference=cobranca-123');
    expect(pedidos[0].headers).not.toHaveProperty('X-Idempotency-Key');
    expect(achado).toEqual({ providerChargeId: 'mp-achado' });
  });

  it('lista vazia devolve null — a criacao realmente nao chegou', async () => {
    const { client } = clienteCom({
      status: 200,
      body: { paging: { total: 0 }, results: [] },
    });
    await expect(
      client.findChargeByReference('nao-existe'),
    ).resolves.toBeNull();
  });

  it('entre dois retratos do mesmo pedido, o APROVADO decide', async () => {
    const { client } = clienteCom({
      status: 200,
      body: {
        results: [
          { id: 'expirado', status: 'cancelled', status_detail: 'expired' },
          { id: 'aprovado', status: 'approved', status_detail: 'accredited' },
        ],
      },
    });
    await expect(client.findChargeByReference('ref')).resolves.toEqual({
      providerChargeId: 'aprovado',
    });
  });

  it('falha de transporte LANCA em vez de virar "nao existe"', async () => {
    const { client } = clienteCom({ status: 500, body: { message: 'oops' } });
    await expect(client.findChargeByReference('ref')).rejects.toThrow();
  });

  it('corpo ilegivel LANCA como retentavel — 200 com lixo nao e "pode expirar"', async () => {
    const { client } = clienteCom({
      status: 200,
      body: '<html>gateway</html>',
    });
    await expect(client.findChargeByReference('ref')).rejects.toThrow();
  });
});
