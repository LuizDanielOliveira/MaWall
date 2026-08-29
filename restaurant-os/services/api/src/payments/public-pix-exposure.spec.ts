import { PixChargeReconcilerMonitor } from './pix-charge-reconciler.monitor';
import {
  readPublicPixExposure,
  resetPublicPixExposure,
} from './public-pix-exposure';

/*
 * O MEDIDOR DA SEGUNDA CHAVE DO PIX PUBLICO.
 *
 * Contexto, porque sem ele estes casos parecem burocracia: o Pix do link
 * publico tem duas chaves em serie — a capacidade de release e
 * `BranchSettings.publicOrderOnlinePixMode`, uma coluna por filial. Enquanto a
 * primeira era parede, a segunda nao importava e ninguem olhava. Ao derrubar a
 * parede como canario em 25/08/2026, a conferencia MANUAL da producao achou uma
 * filial em `OFFERED`, com 2 links no ar, configurada muito antes e esquecida.
 *
 * Conferencia manual nao se repete sozinha. Estes casos existem para que ela
 * nunca mais precise ser lembrada.
 */
describe('medidor de exposicao do Pix publico', () => {
  beforeEach(() => resetPublicPixExposure());
  afterEach(() => resetPublicPixExposure());

  function monitor(groupBy: jest.Mock) {
    const prisma = { branchSettings: { groupBy } };
    const tenantContext = {
      runWithSystemScope: jest.fn((_escopo: unknown, executar: () => unknown) =>
        executar(),
      ),
    };
    return {
      instancia: new PixChargeReconcilerMonitor(
        { get: () => undefined } as never,
        {
          reconcileStuckCharges: jest.fn().mockResolvedValue({ scanned: 0 }),
        } as never,
        undefined,
        prisma as never,
        tenantContext as never,
      ),
      tenantContext,
    };
  }

  it('"nunca medido" NAO e zero — e a diferenca e o ponto', () => {
    // Zero significa "medi, e ninguem esta exposto". `null` significa "nao sei".
    // Se o medidor devolvesse zero antes de medir, um monitor desligado daria
    // exatamente a mesma leitura de uma plataforma segura.
    expect(readPublicPixExposure()).toBeNull();
  });

  it('conta filiais e contas distintas, sob escopo de sistema nomeado', async () => {
    const groupBy = jest.fn().mockResolvedValue([
      { tenantId: 't1', _count: { _all: 2 } },
      { tenantId: 't2', _count: { _all: 1 } },
    ]);
    const { instancia, tenantContext } = monitor(groupBy);

    await instancia.tick();

    const medida = readPublicPixExposure();
    expect(medida).toMatchObject({ branches: 3, tenants: 2 });
    expect(medida?.measuredAtMs).toBeGreaterThan(0);

    // A pergunta e da plataforma inteira; atravessar tenants exige escopo
    // nomeado e permitido, nunca uma consulta solta.
    expect(tenantContext.runWithSystemScope).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'public-pix-exposure-gauge' }),
      expect.any(Function),
    );

    // So conta o que NAO esta em DISABLED: o default de coluna e o estado seguro.
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { publicOrderOnlinePixMode: { not: 'DISABLED' } },
      }),
    );
  });

  it('zero filiais abertas produz zero medido, e nao ausencia', async () => {
    const { instancia } = monitor(jest.fn().mockResolvedValue([]));

    await instancia.tick();

    expect(readPublicPixExposure()).toMatchObject({ branches: 0, tenants: 0 });
  });

  it('falha do medidor nao derruba a reconciliacao nem inventa numero', async () => {
    // Observabilidade que quebra a coisa observada e pior do que observabilidade
    // nenhuma. A serie fica velha (ou ausente) e `measured_at` denuncia.
    const groupBy = jest.fn().mockRejectedValue(new Error('banco fora'));
    const { instancia } = monitor(groupBy);

    await expect(instancia.tick()).resolves.toBeUndefined();
    expect(readPublicPixExposure()).toBeNull();
  });

  it('sem prisma injetado o medidor e no-op silencioso', async () => {
    const instancia = new PixChargeReconcilerMonitor(
      { get: () => undefined } as never,
      {
        reconcileStuckCharges: jest.fn().mockResolvedValue({ scanned: 0 }),
      } as never,
    );

    await expect(instancia.tick()).resolves.toBeUndefined();
    expect(readPublicPixExposure()).toBeNull();
  });
});
