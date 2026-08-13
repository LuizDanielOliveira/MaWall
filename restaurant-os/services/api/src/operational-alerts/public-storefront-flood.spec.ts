import { Logger } from '@nestjs/common';
import { AlertSeverity } from '@prisma/client';
import { MetricsService } from '../observability/metrics.service';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import {
  DeliveryQuoteQuotaExceededException,
  QuoteQuotaService,
} from '../public-store/quote-quota.service';
import { MemoryQuoteQuotaStore } from '../public-store/quote-quota.store';
import type { AlertInput } from './operational-alerts.service';
import { PublicStorefrontFloodService } from './public-storefront-flood.service';

/** Deixa o `void ... .catch()` do servico terminar antes da asserção. */
const drenar = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A ENXURRADA NO LINK PUBLICO VIRA ALERTA (AF7 + AF9a).
 *
 * O 503 do teto era a coisa mais informativa que este sistema produzia sobre o
 * link publico e nao virava nada: nenhuma regra em `operational-alerts` citava
 * `public_order`, e a recusa por cota de cotacao existia apenas como
 * `logger.warn` — um log que ninguem le, sobre uma condicao em que TODO cliente
 * de entrega daquela loja esta recebendo 503 ate a hora virar.
 *
 * O que estes testes fixam:
 *
 *   1. a recusa por cota abre alerta na central, com a hora em que a cotacao
 *      volta e no fuso da FILIAL (o restaurante le o relogio da parede dele);
 *   2. a enxurrada de recusa por teto abre alerta com a acao que o dono tem;
 *   3. as duas causas nao brigam pela mesma linha, porque a acao e outra;
 *   4. a segunda recusa da mesma janela NAO vira uma segunda escrita — este
 *      caminho dispara justamente quando o volume esta alto;
 *   5. o alerta carrega `activeUntilMs`, que e como a varredura (outro
 *      processo) sabe quando encerra-lo sozinha.
 */
describe('alerta de enxurrada no link publico', () => {
  const loja = { tenantId: 'tenant-a', branchId: 'branch-a' };

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  function build(timezone = 'America/Sao_Paulo') {
    const metrics = new MetricsService();
    const signals = new PublicStorefrontSignalsService(metrics);
    // Dubles TIPADOS: `jest.fn()` cru devolve `any`, e todo `mock.calls` lido
    // depois viraria `any` — o que apagaria exatamente as asserções sobre o
    // conteudo do alerta, que e o que este arquivo existe para fixar.
    const createOrUpdate = jest
      .fn<Promise<{ id: string }>, [AlertInput]>()
      .mockResolvedValue({ id: 'a' });
    const getRegionalizationByScope = jest
      .fn<
        Promise<{ locale: string; currency: string; timeZone: string }>,
        [string, string]
      >()
      .mockResolvedValue({
        locale: 'pt-BR',
        currency: 'BRL',
        timeZone: timezone,
      });
    const flood = new PublicStorefrontFloodService(
      signals,
      { createOrUpdate } as never,
      { getRegionalizationByScope } as never,
    );
    flood.onModuleInit();
    return {
      metrics,
      signals,
      createOrUpdate,
      getRegionalizationByScope,
      flood,
    };
  }

  it('abre alerta critico com a hora de reabertura quando a cota de cotacao fecha', async () => {
    const { signals, createOrUpdate } = build();
    jest
      .spyOn(Date, 'now')
      .mockReturnValue(new Date('2026-08-10T21:32:00.000Z').getTime());

    // 43 minutos ate a janela reabrir: 18:32 -03 + 43min = 19:15 local.
    signals.deliveryQuoteQuotaExhausted(loja, 43 * 60_000);
    await drenar();

    expect(createOrUpdate).toHaveBeenCalledTimes(1);
    const alerta = createOrUpdate.mock.calls[0][0];
    expect(alerta).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      type: 'PUBLIC_STOREFRONT_FLOOD',
      severity: AlertSeverity.CRITICAL,
      entity: 'Branch',
      entityId: 'branch-a:delivery_quote',
    });
    expect(alerta.message).toContain('19:15');
    expect(alerta.message).toContain('retirada continua funcionando');
    expect(alerta.metadata).toMatchObject({ cause: 'delivery_quote' });
    expect(alerta.metadata?.activeUntilMs).toBeGreaterThan(Date.now());
  });

  it('respeita o fuso da filial na hora de reabertura', async () => {
    const { signals, createOrUpdate } = build('America/Manaus');
    jest
      .spyOn(Date, 'now')
      .mockReturnValue(new Date('2026-08-10T21:32:00.000Z').getTime());

    signals.deliveryQuoteQuotaExhausted(loja, 43 * 60_000);
    await drenar();

    // Manaus e -04: a mesma reabertura vira 18:15, e nao 19:15.
    expect(createOrUpdate.mock.calls[0][0].message).toContain('18:15');
  });

  it('abre alerta de aviso com a acao do dono quando os tetos passam a recusar', async () => {
    const { signals, createOrUpdate } = build();

    for (let i = 0; i < 10; i += 1) {
      signals.orderRefusedByCap(loja, 'hourly_cap');
    }
    await drenar();

    expect(createOrUpdate).toHaveBeenCalledTimes(1);
    const alerta = createOrUpdate.mock.calls[0][0];
    expect(alerta).toMatchObject({
      type: 'PUBLIC_STOREFRONT_FLOOD',
      severity: AlertSeverity.WARNING,
      entityId: 'branch-a:order_cap',
    });
    expect(alerta.message).toContain('10 pedidos');
    expect(alerta.message).toContain('Link público');
    expect(alerta.metadata).toMatchObject({
      cause: 'order_cap',
      refusalReason: 'hourly_cap',
    });
  });

  it('separa as duas causas em linhas diferentes, porque a acao e outra', async () => {
    const { signals, createOrUpdate } = build();

    signals.deliveryQuoteQuotaExhausted(loja, 600_000);
    for (let i = 0; i < 10; i += 1) {
      signals.orderRefusedByCap(loja, 'value_cap');
    }
    await drenar();

    const ids = createOrUpdate.mock.calls.map((call) => call[0].entityId);
    expect(ids).toEqual(['branch-a:delivery_quote', 'branch-a:order_cap']);
  });

  it('nao escreve duas vezes pela mesma causa dentro do minuto', async () => {
    // Uma enxurrada de 500 pedidos nao pode virar 500 transacoes cujo resultado
    // e sempre a mesma linha.
    const { signals, createOrUpdate } = build();

    for (let i = 0; i < 40; i += 1) {
      signals.orderRefusedByCap(loja, 'hourly_cap');
    }
    await drenar();

    expect(createOrUpdate).toHaveBeenCalledTimes(1);
  });

  it('escreve o alerta ainda que a leitura do fuso falhe', async () => {
    // O aviso e mais importante que o fuso: sem esta garantia, um banco lento
    // apagaria justamente o alerta que existe para uma hora ruim.
    const { signals, createOrUpdate, getRegionalizationByScope } = build();
    getRegionalizationByScope.mockRejectedValue(new Error('db down'));

    signals.deliveryQuoteQuotaExhausted(loja, 600_000);
    await drenar();

    expect(createOrUpdate).toHaveBeenCalledTimes(1);
    expect(createOrUpdate.mock.calls[0][0].message).toContain('UTC');
  });

  it('nao derruba a recusa quando a central de alertas esta fora do ar', async () => {
    const { signals, createOrUpdate } = build();
    createOrUpdate.mockRejectedValue(new Error('postgres down'));

    expect(() =>
      signals.deliveryQuoteQuotaExhausted(loja, 600_000),
    ).not.toThrow();
    await drenar();
  });

  /**
   * AF9 de ponta a ponta, sem controller e sem banco: a cota de verdade recusa,
   * e o alerta nasce. E o caminho que antes terminava num `logger.warn`.
   */
  it('a cota de cotacao real acende o alerta ao estourar', async () => {
    const { metrics, signals, createOrUpdate } = build();
    const quota = new QuoteQuotaService(
      new MemoryQuoteQuotaStore(),
      metrics,
      signals,
    );

    const primeira = await quota.reserve(loja, 1);
    expect(primeira.allowed).toBe(true);

    const segunda = await quota.reserve(loja, 1);
    expect(segunda.allowed).toBe(false);
    await drenar();

    expect(createOrUpdate).toHaveBeenCalledTimes(1);
    expect(createOrUpdate.mock.calls[0][0].entityId).toBe(
      'branch-a:delivery_quote',
    );
  });

  /**
   * AF9b: o numero do `Retry-After` deixa de ser derivado na borda.
   *
   * A tela mandava "aguarde alguns segundos" contra uma janela de uma hora
   * porque o instante real nunca saia do serviço em forma utilizavel.
   */
  it('entrega ao chamador os segundos de espera e o instante de reabertura', async () => {
    const metrics = new MetricsService();
    const quota = new QuoteQuotaService(new MemoryQuoteQuotaStore(), metrics);
    const antes = Date.now();

    await quota.reserve(loja, 1);
    const recusada = await quota.reserve(loja, 1);

    expect(recusada.allowed).toBe(false);
    // Uma hora de janela, e nao "alguns segundos".
    expect(recusada.retryAfterSeconds).toBeGreaterThan(3_500);
    expect(recusada.retryAfterSeconds).toBeLessThanOrEqual(3_600);
    expect(recusada.resetAtMs).toBeGreaterThan(antes);
    // Nunca zero: `Retry-After: 0` devolve o cliente para a mesma recusa.
    expect(recusada.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    // E a frase que o cliente le passa a dizer a mesma coisa que o cabecalho.
    const corpo = new DeliveryQuoteQuotaExceededException(
      recusada.retryAfterSeconds,
    ).getResponse() as { message: string; retryAfterSeconds: number };
    expect(corpo.message).toContain('uma hora');
    expect(corpo.message).not.toContain('alguns minutos');
    expect(corpo.retryAfterSeconds).toBe(recusada.retryAfterSeconds);
  });
});
