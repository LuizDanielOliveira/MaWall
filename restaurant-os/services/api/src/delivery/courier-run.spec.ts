import {
  buildCourierRunView,
  checkCourierRun,
  hashRunToken,
  positionIsFresh,
  readItemNames,
  runTokenMatches,
  usableCourierPosition,
  COURIER_POSITION_FRESH_MS,
} from './courier-run';

/**
 * A corrida do entregador — o modulo que decide o que o link mostra e permite.
 *
 * Esta e a UNICA rota anonima do sistema que muda uma entrega de verdade. O que
 * estes testes protegem nao e a forma do objeto: e o alcance do token, o que o
 * motoboy consegue ler sobre o cliente, e a regra de que nada retrocede.
 */

const NOW = new Date('2026-08-17T18:00:00.000Z');

function delivery(
  overrides: Partial<
    Parameters<typeof buildCourierRunView>[0]['deliveries'][number]
  > = {},
) {
  return {
    id: 'del-1',
    code: '#D-1042',
    routeSeq: 1,
    customerName: 'Ana',
    phone: '11999990000',
    addressLine: 'Rua A, 100',
    neighborhood: 'Centro',
    latitude: -23.5,
    longitude: -46.6,
    status: 'DISPATCHED',
    arrivedAt: null as Date | null,
    items: [{ name: 'Burger da Casa', qty: 2 }],
    ...overrides,
  };
}

describe('acesso a corrida', () => {
  it('corrida viva abre', () => {
    expect(
      checkCourierRun(
        { expiresAt: new Date(NOW.getTime() + 60_000), revokedAt: null },
        NOW,
      ),
    ).toEqual({ ok: true });
  });

  it('vencida e revogada tem motivos SEPARADOS', () => {
    // O motoboy precisa saber se pede outro link (venceu) ou se fala com a loja
    // (foi revogado). Um "acesso negado" unico manda ele para o lugar errado.
    expect(
      checkCourierRun(
        { expiresAt: new Date(NOW.getTime() - 1), revokedAt: null },
        NOW,
      ),
    ).toEqual({ ok: false, reason: 'EXPIRED' });

    expect(
      checkCourierRun(
        { expiresAt: new Date(NOW.getTime() + 60_000), revokedAt: NOW },
        NOW,
      ),
    ).toEqual({ ok: false, reason: 'REVOKED' });
  });

  it('revogacao vence vencimento — quem revogou tomou uma decisao', () => {
    expect(
      checkCourierRun(
        { expiresAt: new Date(NOW.getTime() - 1), revokedAt: NOW },
        NOW,
      ),
    ).toEqual({ ok: false, reason: 'REVOKED' });
  });

  it('o token nunca e comparado em claro', () => {
    const token = 'token-opaco-do-motoboy';
    const stored = hashRunToken(token);

    expect(stored).toHaveLength(64);
    expect(stored).not.toContain(token);
    expect(runTokenMatches(token, stored)).toBe(true);
    expect(runTokenMatches('outro-token', stored)).toBe(false);
    // Hash de tamanho errado nao pode derrubar a comparacao em tempo constante.
    expect(runTokenMatches(token, 'abc')).toBe(false);
  });
});

describe('o que o motoboy ve', () => {
  it('as paradas vem na ordem da rota, e o codigo desempata', () => {
    const view = buildCourierRunView({
      courierName: 'Jo',
      origin: { latitude: -23.5, longitude: -46.6 },
      deliveries: [
        delivery({ id: 'c', code: '#D-3', routeSeq: 2 }),
        delivery({ id: 'a', code: '#D-1', routeSeq: 1 }),
        delivery({ id: 'b', code: '#D-2', routeSeq: 1 }),
      ],
    });

    expect(view.stops.map((stop) => stop.deliveryId)).toEqual(['a', 'b', 'c']);
  });

  it('parada sem sequencia vai para o FIM, nunca para o comeco', () => {
    // Ela ainda nao entrou na rota otimizada. Coloca-la primeiro mandaria o
    // motoboy para o lugar errado antes das paradas ja planejadas.
    const view = buildCourierRunView({
      courierName: 'Jo',
      origin: null,
      deliveries: [
        delivery({ id: 'sem', code: '#D-9', routeSeq: null }),
        delivery({ id: 'com', code: '#D-1', routeSeq: 5 }),
      ],
    });

    expect(view.stops.map((stop) => stop.deliveryId)).toEqual(['com', 'sem']);
  });

  it('os itens aparecem SEM preco', () => {
    // Um link que vaza nao pode virar planilha de faturamento. O motoboy
    // precisa conferir a sacola, nao saber quanto o cliente pagou.
    const names = readItemNames([
      { name: 'Burger da Casa', qty: 2, priceCents: 5000 },
      { name: 'Coca', qty: 1, unitPriceCents: 600 },
    ]);

    expect(names).toEqual(['2x Burger da Casa', 'Coca']);
    expect(JSON.stringify(names)).not.toContain('5000');
    expect(JSON.stringify(names)).not.toContain('600');
  });

  it('itens ilegiveis nao derrubam a corrida', () => {
    expect(readItemNames(null)).toEqual([]);
    expect(readItemNames('texto')).toEqual([]);
    expect(readItemNames([null, {}, { name: '   ' }])).toEqual([]);
  });

  it('conta so as paradas ABERTAS', () => {
    const view = buildCourierRunView({
      courierName: 'Jo',
      origin: null,
      deliveries: [
        delivery({ id: '1', status: 'DISPATCHED' }),
        delivery({ id: '2', status: 'DELIVERED' }),
        delivery({ id: '3', status: 'CANCELLED' }),
        delivery({ id: '4', status: 'ASSIGNED' }),
      ],
    });

    expect(view.remaining).toBe(2);
  });
});

describe('nada retrocede', () => {
  it('quem ja chegou nao chega de novo', () => {
    // O toque repetido no bolso reescreveria a hora da chegada e apagaria o
    // tempo de porta — e, pior, faria o iFood receber "cheguei" duas vezes.
    const view = buildCourierRunView({
      courierName: 'Jo',
      origin: null,
      deliveries: [delivery({ arrivedAt: new Date('2026-08-17T17:50:00Z') })],
    });

    expect(view.stops[0].canArrive).toBe(false);
    // Entregar continua liberado: chegar e entregar e a sequencia normal.
    expect(view.stops[0].canDeliver).toBe(true);
    expect(view.stops[0].arrivedAt).toBe('2026-08-17T17:50:00.000Z');
  });

  it('entrega ja encerrada nao aceita nem chegar nem entregar', () => {
    const view = buildCourierRunView({
      courierName: 'Jo',
      origin: null,
      deliveries: [
        delivery({ id: 'ok', status: 'DELIVERED' }),
        delivery({ id: 'can', status: 'CANCELLED' }),
      ],
    });

    for (const stop of view.stops) {
      expect(stop.canArrive).toBe(false);
      expect(stop.canDeliver).toBe(false);
    }
  });

  it('entrega ainda na loja nao pode ser entregue da rua', () => {
    const view = buildCourierRunView({
      courierName: 'Jo',
      origin: null,
      deliveries: [delivery({ status: 'ASSIGNED' })],
    });

    expect(view.stops[0].canArrive).toBe(false);
    expect(view.stops[0].canDeliver).toBe(false);
  });
});

describe('posicao reportada', () => {
  it('0,0 e recusado — e o Golfo da Guine, nao a rua do cliente', () => {
    // Alguns navegadores devolvem exatamente isso quando a permissao de
    // localizacao e negada. Plotar o motoboy no Atlantico e pior que nao ter
    // ponto: quem olha o mapa confia no ponto.
    expect(usableCourierPosition(0, 0)).toBeNull();
  });

  it('recusa o que nao e coordenada', () => {
    expect(usableCourierPosition('-23.5', -46.6)).toBeNull();
    expect(usableCourierPosition(Number.NaN, -46.6)).toBeNull();
    expect(usableCourierPosition(91, 0)).toBeNull();
    expect(usableCourierPosition(0, 181)).toBeNull();
  });

  it('aceita coordenada valida, inclusive com um eixo em zero', () => {
    // Zero sozinho e legitimo (Equador, Greenwich); o par e que nao e.
    expect(usableCourierPosition(-23.5, -46.6)).toEqual({
      latitude: -23.5,
      longitude: -46.6,
    });
    expect(usableCourierPosition(0, -46.6)).toEqual({
      latitude: 0,
      longitude: -46.6,
    });
  });

  it('posicao velha nao e "ao vivo"', () => {
    // A tela precisa dizer "ha 12 min" em vez de desenhar um ponto parado como
    // se fosse atual: o motoboy pode ter perdido sinal ou fechado o navegador.
    expect(positionIsFresh(new Date(NOW.getTime() - 1_000), NOW)).toBe(true);
    expect(
      positionIsFresh(
        new Date(NOW.getTime() - COURIER_POSITION_FRESH_MS - 1),
        NOW,
      ),
    ).toBe(false);
    expect(positionIsFresh(null, NOW)).toBe(false);
  });
});
