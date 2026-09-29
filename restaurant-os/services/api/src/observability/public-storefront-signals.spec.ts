import { MetricsService } from './metrics.service';
import {
  PublicStorefrontSignalsService,
  type PublicStorefrontPressure,
} from './public-storefront-signals.service';

/**
 * O LINK PUBLICO PASSA A ACENDER ALGUMA COISA (AF7).
 *
 * Antes disto o `/metrics` desta API so tinha as series da cota de COTACAO.
 * Ticket criado, ticket recusado por teto e ticket recusado pelo operador nao
 * existiam em serie nenhuma, e a degradacao do throttler por IP nao existia em
 * lugar nenhum do sistema. O 503 do teto — o sinal mais forte que existe, o que
 * significa "a loja acabou de fechar a porta" — morria dentro de uma excecao, e
 * quem descobria o ataque era a cozinha.
 *
 * O que estes testes fixam:
 *
 *   1. as tres series do pedido publico saem SEMPRE, inclusive zeradas: sem
 *      isso o alerta nao separa "nenhuma recusa" de "a metrica sumiu";
 *   2. a quebra por motivo bate exatamente com o total de recusas — as duas
 *      alturas do mesmo evento nao podem divergir;
 *   3. o `/metrics` continua LIVRE de identificador de cliente mesmo agora que
 *      quem alimenta a contagem passa tenant e filial na chamada;
 *   4. a pressao vira aviso no ritmo certo: uma recusa de teto e noite cheia,
 *      dez em dez minutos e enxurrada; a cota de cotacao avisa na primeira,
 *      porque ali a loja inteira ficou sem entrega.
 */
describe('sinais do link publico', () => {
  const loja = {
    tenantId: '5c1e2a9c-0000-4000-8000-000000000001',
    branchId: 'b2f7d1aa-0000-4000-8000-000000000002',
  };

  function build() {
    const metrics = new MetricsService();
    const signals = new PublicStorefrontSignalsService(metrics);
    const pressoes: PublicStorefrontPressure[] = [];
    signals.onPressure((pressao) => pressoes.push(pressao));
    return { metrics, signals, pressoes };
  }

  it('emite as series do pedido publico zeradas quando nada aconteceu', () => {
    const output = new MetricsService().renderPrometheus();

    expect(output).toContain(
      'restaurant_os_public_order_tickets_total{outcome="created"} 0',
    );
    expect(output).toContain(
      'restaurant_os_public_order_tickets_total{outcome="accepted"} 0',
    );
    expect(output).toContain(
      'restaurant_os_public_order_tickets_total{outcome="cancelled"} 0',
    );
    expect(output).toContain(
      'restaurant_os_public_order_tickets_total{outcome="refused"} 0',
    );
    expect(output).toContain(
      'restaurant_os_public_order_tickets_total{outcome="rejected"} 0',
    );
    expect(output).toContain(
      'restaurant_os_public_order_refusals_total{reason="hourly_cap"} 0',
    );
    expect(output).toContain('restaurant_os_rate_limit_degraded_total 0');
  });

  it('conta criado, recusado por teto (com motivo) e recusado pelo operador', () => {
    const { metrics, signals } = build();

    signals.ticketCreated();
    signals.ticketCreated();
    signals.ticketAccepted();
    signals.ticketCancelledByCustomer();
    signals.ticketRejectedByOperator();
    signals.orderRefusedByCap(loja, 'hourly_cap');
    signals.orderRefusedByCap(loja, 'hourly_cap');
    signals.orderRefusedByCap(loja, 'value_cap');

    const output = metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_public_order_tickets_total{outcome="created"} 2',
    );
    expect(output).toContain(
      'restaurant_os_public_order_tickets_total{outcome="accepted"} 1',
    );
    expect(output).toContain(
      'restaurant_os_public_order_tickets_total{outcome="cancelled"} 1',
    );
    expect(output).toContain(
      'restaurant_os_public_order_tickets_total{outcome="rejected"} 1',
    );
    // O total de recusas e a soma da quebra por motivo: 2 + 1.
    expect(output).toContain(
      'restaurant_os_public_order_tickets_total{outcome="refused"} 3',
    );
    expect(output).toContain(
      'restaurant_os_public_order_refusals_total{reason="hourly_cap"} 2',
    );
    expect(output).toContain(
      'restaurant_os_public_order_refusals_total{reason="value_cap"} 1',
    );
  });

  it('nao deixa tenant nem filial vazarem para o corpo do /metrics', () => {
    // A regra de cardinalidade da §AF7: a filial vai para o log HASHEADO e
    // nunca para o rotulo da serie. Este teste passa os identificadores reais
    // pela porta de entrada e cobra o corpo inteiro do scrape.
    const { metrics, signals } = build();

    signals.orderRefusedByCap(loja, 'change_cap');
    signals.deliveryQuoteQuotaExhausted(loja, 600_000);

    const output = metrics.renderPrometheus();
    expect(output).not.toContain(loja.tenantId);
    expect(output).not.toContain(loja.branchId);
    expect(output).not.toContain('tenant_id');
    expect(output).not.toContain('branch_id');
  });

  it('so acusa enxurrada de teto na decima recusa da janela', () => {
    const { signals, pressoes } = build();

    for (let i = 0; i < 9; i += 1) {
      signals.orderRefusedByCap(loja, 'hourly_cap');
    }
    expect(pressoes).toHaveLength(0);

    signals.orderRefusedByCap(loja, 'hourly_cap');
    expect(pressoes).toHaveLength(1);
    expect(pressoes[0]).toMatchObject({
      kind: 'order_cap',
      refusals: 10,
      reason: 'hourly_cap',
      scope: loja,
    });
    expect(pressoes[0].activeUntilMs).toBeGreaterThan(Date.now());
  });

  it('acusa a cota de cotacao na PRIMEIRA recusa e carrega a hora de reabertura', () => {
    const { signals, pressoes } = build();
    const antes = Date.now();

    signals.deliveryQuoteQuotaExhausted(loja, 1_800_000);

    expect(pressoes).toHaveLength(1);
    expect(pressoes[0]).toMatchObject({ kind: 'delivery_quote', refusals: 1 });
    // A janela e a que a RESERVA calculou, e nao um numero inventado aqui.
    expect(pressoes[0].activeUntilMs).toBeGreaterThanOrEqual(antes + 1_800_000);
  });

  /*
   * 28/09/2026: a loja passou uma noite sem localizar endereco nenhum e so
   * soube por reclamacao de cliente.
   */
  it('endereco que nao vira ponto: acusa na terceira falha em dez minutos, com a causa, e conta por causa no /metrics', () => {
    const { metrics, signals, pressoes } = build();

    signals.addressLookupFailed(loja, 'postal_code');
    signals.addressLookupFailed(loja, 'postal_code');
    expect(pressoes).toHaveLength(0);

    signals.addressLookupFailed(loja, 'postal_code');
    expect(pressoes).toHaveLength(1);
    expect(pressoes[0]).toMatchObject({
      kind: 'address_lookup',
      refusals: 3,
      lookupCause: 'postal_code',
      scope: loja,
    });
    expect(pressoes[0].activeUntilMs).toBeGreaterThan(Date.now());

    const output = metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_public_address_lookup_failures_total{cause="postal_code"} 3',
    );
    expect(output).toContain(
      'restaurant_os_public_address_lookup_failures_total{cause="geocoder"} 0',
    );
    expect(output).not.toContain(loja.branchId);
  });

  it('conta a filial de cada loja na sua propria janela', () => {
    // Sem isto, nove recusas de uma loja mais uma de outra acenderiam alerta
    // para a segunda — que nao fez nada.
    const { signals, pressoes } = build();
    const outraLoja = { tenantId: loja.tenantId, branchId: 'outra-filial' };

    for (let i = 0; i < 9; i += 1) {
      signals.orderRefusedByCap(loja, 'hourly_cap');
    }
    signals.orderRefusedByCap(outraLoja, 'hourly_cap');

    expect(pressoes).toHaveLength(0);
  });

  it('nao deixa o assinante quebrado derrubar a recusa', () => {
    // Este caminho roda DENTRO da requisicao que devolve 503. Se o alerta
    // lancar, quem paga nao pode ser a defesa.
    const metrics = new MetricsService();
    const signals = new PublicStorefrontSignalsService(metrics);
    signals.onPressure(() => {
      throw new Error('central de alertas fora do ar');
    });

    expect(() =>
      signals.deliveryQuoteQuotaExhausted(loja, 60_000),
    ).not.toThrow();
  });

  it('conta a degradacao do throttler por IP, uma vez por requisicao degradada', () => {
    const metrics = new MetricsService();

    metrics.observeRateLimitDegraded();
    metrics.observeRateLimitDegraded();
    metrics.observeRateLimitDegraded();

    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_rate_limit_degraded_total 3',
    );
  });
});
