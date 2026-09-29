import {
  buildCourierRunView,
  checkCourierRun,
  hashRunToken,
  positionIsFresh,
  readItemNames,
  runTokenMatches,
  usableCourierPosition,
  COURIER_DECLARED_PAYMENT_METHODS,
  COURIER_POSITION_FRESH_MS,
  COURIER_LINK_PATH_PREFIX,
  COURIER_LINK_TOKEN_PATTERN,
  COURIER_LINK_TTL_MS,
  COURIER_RETURN_GRACE_MINUTES,
  COURIER_RETURN_GRACE_MS,
  courierLinkMessage,
  courierLinkPath,
  courierPortalOrigin,
  derivedCourierLinkToken,
  needsCourierDeclaration,
  randomCourierLinkToken,
  readCourierDeclaration,
  readItemLines,
  readReturnState,
  returnDueFrom,
  returnIsLate,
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

// ===========================================================================
// O LINK DO ENTREGADOR (18/09/2026): prazo, folga do retorno, token derivado,
// caminho, origem e a mensagem do WhatsApp.
// ===========================================================================

describe('o link do entregador', () => {
  it('vive 30 dias, e a folga do retorno e de 10 minutos', () => {
    // Decisoes do dono, cravadas: o link e UM por entregador e vive na
    // conversa de WhatsApp; a folga e a mesma para quem le a tela e para
    // quem esta na rua.
    expect(COURIER_LINK_TTL_MS).toBe(30 * 24 * 60 * 60 * 1_000);
    expect(COURIER_RETURN_GRACE_MINUTES).toBe(10);
    expect(COURIER_RETURN_GRACE_MS).toBe(10 * 60_000);
  });

  it('o token derivado e reproduzivel do id com o segredo, e nunca sai em claro', () => {
    const a = derivedCourierLinkToken('run-1', 'segredo-a');
    const b = derivedCourierLinkToken('run-1', 'segredo-a');
    expect(a.token).toBe(b.token);
    expect(a.hash).toBe(hashRunToken(a.token));
    expect(a.hash).not.toContain(a.token);
    expect(COURIER_LINK_TOKEN_PATTERN.test(a.token)).toBe(true);
    // Outro segredo ou outro id: outro link. O mesmo segredo nunca produz o
    // mesmo token para dois entregadores.
    expect(derivedCourierLinkToken('run-1', 'segredo-b').token).not.toBe(
      a.token,
    );
    expect(derivedCourierLinkToken('run-2', 'segredo-a').token).not.toBe(
      a.token,
    );
    expect(runTokenMatches(a.token, a.hash)).toBe(true);
  });

  it('o token aleatorio tem a mesma forma e tambem so vive como hash', () => {
    const { token, hash } = randomCourierLinkToken();
    expect(COURIER_LINK_TOKEN_PATTERN.test(token)).toBe(true);
    expect(runTokenMatches(token, hash)).toBe(true);
  });

  it('o caminho do portal e /pedir/e/<token>, e nunca colide com uma loja', () => {
    // A gramatica de slug da loja exige tres ou mais caracteres; `e` tem um.
    expect(COURIER_LINK_PATH_PREFIX).toBe('/pedir/e/');
    expect(courierLinkPath('abc')).toBe('/pedir/e/abc');
    expect(
      /^\/pedir\/([a-z0-9][a-z0-9-]{1,48}[a-z0-9])(\/.*)?$/.test(
        '/pedir/e/abc',
      ),
    ).toBe(false);
  });

  it('a origem do link e a ULTIMA de PUBLIC_STORE_ORIGIN, sem caminho, sem lixo', () => {
    expect(
      courierPortalOrigin(
        'https://storefront-production.up.railway.app, https://pedir.mawall.com.br',
      ),
    ).toBe('https://pedir.mawall.com.br');
    expect(courierPortalOrigin('https://pedir.mawall.com.br/')).toBe(
      'https://pedir.mawall.com.br',
    );
    // Origem torta nao vira link: caminho, query, credencial e esquema errado
    // caem fora, e a lista vazia devolve null em vez de inventar um host.
    expect(courierPortalOrigin('https://pedir.mawall.com.br/pedir')).toBeNull();
    expect(courierPortalOrigin('ftp://pedir.mawall.com.br')).toBeNull();
    expect(
      courierPortalOrigin('https://user:pw@pedir.mawall.com.br'),
    ).toBeNull();
    expect(courierPortalOrigin('')).toBeNull();
    expect(courierPortalOrigin(undefined)).toBeNull();
  });

  it('a mensagem tem a filial, as paradas em ordem (codigo + bairro) e o link na ULTIMA linha', () => {
    const message = courierLinkMessage({
      branchName: 'Cantina do Ze',
      courierName: 'Jo',
      stops: [
        { code: '#D-1042', neighborhood: 'Centro' },
        { code: '#D-1043', neighborhood: null },
      ],
      href: 'https://pedir.mawall.com.br/pedir/e/tok',
    });
    const lines = message.split('\n');
    expect(lines[0]).toContain('Cantina do Ze');
    expect(lines[1]).toBe('1. #D-1042 · Centro');
    expect(lines[2]).toBe('2. #D-1043');
    expect(lines[lines.length - 1]).toBe(
      'https://pedir.mawall.com.br/pedir/e/tok',
    );
  });

  it('a mensagem sem parada diz isso, e continua com o link', () => {
    const message = courierLinkMessage({
      branchName: 'Cantina',
      courierName: 'Jo',
      stops: [],
      href: 'https://x.test/pedir/e/tok',
    });
    expect(message).toContain('Nenhuma parada em rota agora.');
    expect(message.endsWith('https://x.test/pedir/e/tok')).toBe(true);
  });
});

describe('o relato do entregador', () => {
  it('itens em pares nome/quantidade, sem preco, quantidade minima 1', () => {
    expect(
      readItemLines([
        { name: 'Burger', qty: 2, priceCents: 5000 },
        { name: 'Coca', quantity: 0, unitPriceCents: 600 },
        { name: 'Agua' },
      ]),
    ).toEqual([
      { name: 'Burger', quantity: 2 },
      { name: 'Coca', quantity: 1 },
      { name: 'Agua', quantity: 1 },
    ]);
  });

  it('depois de "entreguei" a parada nao aceita nem chegar nem entregar de novo', () => {
    const view = buildCourierRunView({
      courierName: 'Jo',
      origin: null,
      deliveries: [
        delivery({
          id: 'relatada',
          courierReportedDeliveredAt: new Date('2026-08-17T17:55:00Z'),
        }),
        delivery({ id: 'aberta', code: '#D-2', routeSeq: 2 }),
      ],
    });
    const [relatada, aberta] = view.stops;
    expect(relatada.courierReportedDeliveredAt).toBe(
      '2026-08-17T17:55:00.000Z',
    );
    expect(relatada.canArrive).toBe(false);
    expect(relatada.canDeliver).toBe(false);
    expect(aberta.canDeliver).toBe(true);
    // A relatada saiu da conta de "paradas abertas": a tela grande do celular
    // mostra o que ainda falta, nao o que ele ja disse que fez.
    expect(view.remaining).toBe(1);
  });

  it('o retorno previsto e relato + volta medida; sem medida nao ha previsao', () => {
    const at = new Date('2026-08-17T18:00:00Z');
    expect(returnDueFrom(at, 600)?.toISOString()).toBe(
      '2026-08-17T18:10:00.000Z',
    );
    expect(returnDueFrom(at, null)).toBeNull();
    expect(returnDueFrom(at, -1)).toBeNull();
    expect(returnDueFrom(at, Number.NaN)).toBeNull();
  });

  it('o atraso vem SO do relogio do servidor, com 10 minutos de folga', () => {
    const due = new Date('2026-08-17T18:00:00Z');
    const at = (offsetMs: number) => new Date(due.getTime() + offsetMs);
    expect(returnIsLate({ returnDueAt: due, returnedAt: null }, at(0))).toBe(
      false,
    );
    expect(
      returnIsLate(
        { returnDueAt: due, returnedAt: null },
        at(COURIER_RETURN_GRACE_MS),
      ),
    ).toBe(false);
    expect(
      returnIsLate(
        { returnDueAt: due, returnedAt: null },
        at(COURIER_RETURN_GRACE_MS + 1),
      ),
    ).toBe(true);
    // Retorno confirmado nunca esta atrasado; sem previsao tambem nao.
    expect(
      returnIsLate({ returnDueAt: due, returnedAt: at(60_000) }, at(3_600_000)),
    ).toBe(false);
    expect(
      returnIsLate({ returnDueAt: null, returnedAt: null }, at(3_600_000)),
    ).toBe(false);
  });

  it('"voltei" so fica disponivel com toda parada despachada relatada, e uma vez', () => {
    const row = (
      overrides: Partial<Parameters<typeof readReturnState>[0][number]> = {},
    ) => ({
      status: 'DISPATCHED',
      courierReportedDeliveredAt: null,
      returnDueAt: null,
      returnedAt: null,
      courierReportedReturnAt: null,
      ...overrides,
    });
    // Parada sem relato: voltar seria contradicao (comida na mochila).
    expect(readReturnState([row()], NOW).canReturn).toBe(false);
    // Todas relatadas: pode dizer que voltou.
    const relatada = row({ courierReportedDeliveredAt: NOW, returnDueAt: NOW });
    expect(readReturnState([relatada], NOW)).toMatchObject({
      canReturn: true,
      returnDueAt: NOW.toISOString(),
      returnLate: false,
      courierReportedReturnAt: null,
    });
    // Ja disse que voltou: o botao fecha, o carimbo aparece.
    expect(
      readReturnState([{ ...relatada, courierReportedReturnAt: NOW }], NOW),
    ).toMatchObject({
      canReturn: false,
      courierReportedReturnAt: NOW.toISOString(),
    });
    // Baixada pelo operador e ainda sem retorno: continua esperando a volta.
    expect(
      readReturnState([row({ status: 'DELIVERED', returnDueAt: NOW })], NOW),
    ).toMatchObject({ canReturn: true });
    // Ainda na loja (ASSIGNED): nao ha volta a esperar.
    expect(readReturnState([row({ status: 'ASSIGNED' })], NOW)).toMatchObject({
      canReturn: false,
      returnDueAt: null,
    });
    // Sem parada nenhuma: nada a voltar.
    expect(readReturnState([], NOW)).toMatchObject({ canReturn: false });
  });

  it('o retorno atrasado aparece na vista, e o previsto e o da ULTIMA parada', () => {
    const early = new Date(NOW.getTime() - 20 * 60_000);
    const late = new Date(NOW.getTime() - 11 * 60_000);
    const state = readReturnState(
      [
        {
          status: 'DISPATCHED',
          courierReportedDeliveredAt: early,
          returnDueAt: early,
          returnedAt: null,
          courierReportedReturnAt: null,
        },
        {
          status: 'DISPATCHED',
          courierReportedDeliveredAt: late,
          returnDueAt: late,
          returnedAt: null,
          courierReportedReturnAt: null,
        },
      ],
      NOW,
    );
    expect(state.returnDueAt).toBe(late.toISOString());
    expect(state.returnLate).toBe(true);
  });

  /*
   * A CORRIDA ANTERIOR NAO SEQUESTRA A SEGUINTE (18/09/2026).
   *
   * Nao existe "corrida" no banco: o portal le TODA entrega nao-retornada do
   * entregador, e `returnedAt` e confirmado UMA A UMA pelo operador — a
   * confirmacao parcial e o caso NORMAL, nao a excecao.
   *
   * O dia real: o motoboy leva X e Y e toca "Voltei" as 19:42 (carimba as
   * duas). O operador baixa as duas e confirma o retorno so de X; Y fica
   * pendente, com o relato de 19:42 e a previsao de 19:50. As 20:10 a loja
   * despacha Z para o mesmo motoboy. Sem separar quem ainda espera a volta,
   * Y responde pela corrida de Z: o botao "Voltei" nunca reaparece e o
   * celular acusa meia hora de atraso com a comida de Z na mochila.
   */
  it('a parada esquecida da corrida anterior nao decide a corrida de agora', () => {
    // NOW e o despacho de Z: 28 minutos depois do "Voltei" de X e Y, e 20
    // depois da previsao de Y — ja fora da folga de 10 minutos.
    const relato = new Date(NOW.getTime() - 28 * 60_000);
    const previsto = new Date(NOW.getTime() - 20 * 60_000);
    // Y: baixada, retorno RELATADO e ainda sem a confirmacao do operador.
    const esquecida = {
      status: 'DELIVERED',
      courierReportedDeliveredAt: relato,
      returnDueAt: previsto,
      returnedAt: null,
      courierReportedReturnAt: relato,
    };
    // Z: acabou de sair para a rua, sem relato nenhum.
    const nova = {
      status: 'DISPATCHED',
      courierReportedDeliveredAt: null,
      returnDueAt: null,
      returnedAt: null,
      courierReportedReturnAt: null,
    };

    const naRua = readReturnState([esquecida, nova], NOW);
    expect(naRua).toMatchObject({
      // Com a comida de Z na mochila o botao continua fechado...
      canReturn: false,
      // ...mas o prazo de Y nao e o prazo de Z: sem previsao, sem atraso.
      returnDueAt: null,
      returnLate: false,
      // E o "voltei" das 19:42 era da corrida que acabou, nao desta.
      courierReportedReturnAt: null,
    });

    // Z relatado: o botao "Voltei" REAPARECE e a previsao passa a ser a dele.
    const previstoZ = new Date(NOW.getTime() + 10 * 60_000);
    expect(
      readReturnState(
        [
          esquecida,
          { ...nova, courierReportedDeliveredAt: NOW, returnDueAt: previstoZ },
        ],
        NOW,
      ),
    ).toMatchObject({
      canReturn: true,
      returnDueAt: previstoZ.toISOString(),
      returnLate: false,
      courierReportedReturnAt: null,
    });
  });

  it('o "voltei" da vista so fala quando toda parada pendente ja o tem', () => {
    const cedo = new Date(NOW.getTime() - 30 * 60_000);
    const antiga = {
      status: 'DELIVERED',
      courierReportedDeliveredAt: cedo,
      returnDueAt: cedo,
      returnedAt: null,
      courierReportedReturnAt: cedo,
    };
    const desta = {
      status: 'DELIVERED',
      courierReportedDeliveredAt: NOW,
      returnDueAt: NOW,
      returnedAt: null,
      courierReportedReturnAt: NOW,
    };
    // Toda parada pendente relatada: o carimbo aparece, e e o DESTA corrida —
    // dizer "voltou as 17:30" para quem acabou de tocar o botao seria mentir
    // com o carimbo de uma corrida encerrada.
    expect(readReturnState([antiga, desta], NOW).courierReportedReturnAt).toBe(
      NOW.toISOString(),
    );
    // Falta uma: a vista cala em vez de afirmar que a corrida voltou.
    expect(
      readReturnState(
        [antiga, { ...desta, courierReportedReturnAt: null }],
        NOW,
      ).courierReportedReturnAt,
    ).toBeNull();
  });

  it('a confirmacao do operador chega ao portal quando nada mais esta pendente', () => {
    // A consulta do portal traz tambem o que o operador confirmou nas ultimas
    // 2 horas, so para a tela poder dizer "retorno confirmado as HH:MM". Sem
    // isso o campo era codigo morto: nascia nulo e morria nulo.
    const confirmado = new Date(NOW.getTime() - 5 * 60_000);
    expect(
      readReturnState(
        [
          {
            status: 'DELIVERED',
            courierReportedDeliveredAt: new Date(NOW.getTime() - 40 * 60_000),
            returnDueAt: new Date(NOW.getTime() - 20 * 60_000),
            returnedAt: confirmado,
            courierReportedReturnAt: new Date(NOW.getTime() - 10 * 60_000),
          },
        ],
        NOW,
      ),
    ).toMatchObject({
      canReturn: false,
      returnedAt: confirmado.toISOString(),
      returnLate: false,
    });
  });
});

// ===========================================================================
// A DECLARACAO DO MOTOBOY NA PORTA (26/09/2026): o que ele disse sobre como o
// cliente pagou, e quando a tela deve perguntar.
// ===========================================================================

describe('a declaracao do motoboy na porta', () => {
  const AT = new Date('2026-09-26T18:00:00.000Z');

  it('as formas declaraveis sao as cinco que existem numa porta — e so elas', () => {
    // O DTO do controller e a escrita do servico leem a MESMA lista: e ela
    // que impede a validacao de aceitar o que a coluna nunca deveria guardar.
    expect([...COURIER_DECLARED_PAYMENT_METHODS]).toEqual([
      'CASH',
      'CREDIT_MACHINE',
      'DEBIT_MACHINE',
      'PIX_EXTERNAL',
      'VOUCHER',
    ]);
    // Cortesia e "pendente" nao sao coisa que o cliente estende na porta.
    expect(COURIER_DECLARED_PAYMENT_METHODS).not.toContain('COURTESY');
    expect(COURIER_DECLARED_PAYMENT_METHODS).not.toContain('PENDING');
  });

  it('le a declaracao da linha: forma e hora juntas, a nota so quando gravada', () => {
    expect(
      readCourierDeclaration({
        courierDeclaredPaymentMethod: 'CASH',
        courierDeclaredTenderedCents: 10_000,
        courierDeclaredAt: AT,
      }),
    ).toEqual({ method: 'CASH', tenderedCents: 10_000, at: AT.toISOString() });
    expect(
      readCourierDeclaration({
        courierDeclaredPaymentMethod: 'DEBIT_MACHINE',
        courierDeclaredTenderedCents: null,
        courierDeclaredAt: AT,
      }),
    ).toEqual({
      method: 'DEBIT_MACHINE',
      tenderedCents: null,
      at: AT.toISOString(),
    });
  });

  it('sem forma, sem hora ou sem linha e "nao declarado" — nunca uma hora inventada', () => {
    // A escrita grava forma e hora no mesmo `data`; uma linha com so uma das
    // duas nao foi escrita por esta casa, e a resposta honesta e nulo.
    expect(
      readCourierDeclaration({
        courierDeclaredPaymentMethod: null,
        courierDeclaredTenderedCents: null,
        courierDeclaredAt: null,
      }),
    ).toBeNull();
    expect(
      readCourierDeclaration({
        courierDeclaredPaymentMethod: 'CASH',
        courierDeclaredAt: null,
      }),
    ).toBeNull();
    expect(readCourierDeclaration({ courierDeclaredAt: AT })).toBeNull();
    // Chamador antigo, sem as colunas: nulo, e nao erro.
    expect(readCourierDeclaration({})).toBeNull();
    expect(readCourierDeclaration(undefined)).toBeNull();
  });

  it('pede declaracao so onde o recolhimento nao consegue calcular a especie', () => {
    const pede = (
      method: string,
      changeForCents: number | null = null,
      totalCents: number | null = 5_080,
    ) => needsCourierDeclaration({ method, changeForCents, totalCents }, null);
    // Cartao na porta: credito x debito e o que a maquininha decidiu.
    expect(pede('CARD_ON_DELIVERY')).toBe(true);
    // Balcao sem forma nenhuma: so quando ha saldo a receber.
    expect(pede('UNKNOWN')).toBe(true);
    expect(pede('UNKNOWN', null, 0)).toBe(false);
    expect(pede('UNKNOWN', null, null)).toBe(false);
    // Dinheiro: so quando a nota combinada nao existe.
    expect(pede('CASH_ON_DELIVERY')).toBe(true);
    expect(pede('CASH_ON_DELIVERY', 7_000)).toBe(false);
    // Pix e vale ja dizem a forma e nao tem nota; pago e cortesia nao tem o
    // que declarar.
    expect(pede('PIX_ON_DELIVERY')).toBe(false);
    expect(pede('VOUCHER_ON_DELIVERY')).toBe(false);
    expect(pede('PREPAID', null, null)).toBe(false);
    expect(pede('COURTESY', null, null)).toBe(false);
  });

  it('ja declarado nao pede de novo: a primeira vale, a correcao e do recolhimento', () => {
    const declared = {
      method: 'CREDIT_MACHINE' as const,
      tenderedCents: null,
      at: AT.toISOString(),
    };
    for (const method of ['CARD_ON_DELIVERY', 'UNKNOWN', 'CASH_ON_DELIVERY']) {
      expect(
        needsCourierDeclaration(
          { method, changeForCents: null, totalCents: 5_080 },
          declared,
        ),
      ).toBe(false);
    }
  });
});
