import {
  EMPTY_SERVICE_AREA,
  serviceAreaFromPlace,
  boundingBox,
  boxRadiusKm,
  classifyAddress,
  cityKey,
  hasServiceArea,
  normalizeServiceArea,
  normalizeState,
  serviceAreaCacheKey,
  siftAddresses,
} from './service-area';

/**
 * A REGRA QUE O DONO PEDIU, E OS DOIS JEITOS DE ERRAR NELA.
 *
 * Errar para o lado frouxo é o defeito que ele fotografou: endereço do Brasil
 * inteiro na lista. Errar para o lado apertado é pior e mais silencioso:
 * recusar a rua da esquina porque o provedor escreveu a UF de outro jeito, e o
 * operador ficar olhando "nada encontrado" com o cliente no telefone.
 *
 * Os casos abaixo cobrem os dois lados de propósito, e o caso da ÁREA VAZIA é
 * o mais importante do arquivo: enquanto a filial não souber que cidade
 * atende, ninguém filtra nada.
 */

const SOROCABA = { cities: [{ name: 'Sorocaba', state: 'SP' }] };

describe('a area atendida', () => {
  it('area vazia NAO recusa o mundo — ela significa "ainda nao sei"', () => {
    expect(hasServiceArea(EMPTY_SERVICE_AREA)).toBe(false);
    expect(hasServiceArea(null)).toBe(false);
    // O ponto inteiro: sem area, tudo passa. Filtrar contra lista vazia
    // recusaria ate a casa em frente a loja, e a tela diria "nada encontrado".
    expect(
      classifyAddress({ city: 'Manaus', state: 'AM' }, EMPTY_SERVICE_AREA),
    ).toBe('dentro');
  });

  it('a cidade da loja entra e a de fora sai', () => {
    expect(classifyAddress({ city: 'Sorocaba', state: 'SP' }, SOROCABA)).toBe(
      'dentro',
    );
    expect(classifyAddress({ city: 'Votorantim', state: 'SP' }, SOROCABA)).toBe(
      'fora',
    );
    // Votorantim fica a 8 km do centro de Sorocaba: um raio de 10 km a
    // aceitaria. E por isso que a regra e o NOME, e nao a distancia.
  });

  it('acento e caixa nao decidem nada', () => {
    const area = normalizeServiceArea({
      cities: [{ name: 'São Paulo', state: 'SP' }],
    });
    expect(classifyAddress({ city: 'sao paulo', state: 'sp' }, area)).toBe(
      'dentro',
    );
    expect(classifyAddress({ city: 'SÃO  PAULO', state: 'SP' }, area)).toBe(
      'dentro',
    );
  });

  it('a UF vem de tres jeitos diferentes dos provedores, e os tres valem', () => {
    // ViaCEP diz "SP"; a Mapbox diz "Sao Paulo" no contexto de regiao; o
    // Nominatim diz "State of Sao Paulo". Sem esta conversao a mesma cidade
    // teria tres chaves e o filtro recusaria o endereco certo.
    expect(normalizeState('SP')).toBe('sp');
    expect(normalizeState('São Paulo')).toBe('sp');
    expect(normalizeState('State of São Paulo')).toBe('sp');
    for (const uf of ['SP', 'São Paulo', 'State of São Paulo'])
      expect(classifyAddress({ city: 'Sorocaba', state: uf }, SOROCABA)).toBe(
        'dentro',
      );
  });

  it('cidade homonima em outro estado NAO entra — o par e a identidade', () => {
    const area = normalizeServiceArea({
      cities: [{ name: 'Bom Jesus', state: 'RS' }],
    });
    expect(classifyAddress({ city: 'Bom Jesus', state: 'RS' }, area)).toBe(
      'dentro',
    );
    expect(classifyAddress({ city: 'Bom Jesus', state: 'PB' }, area)).toBe(
      'fora',
    );
  });

  it('sem cidade ou sem UF o veredito e INCERTO, nunca "fora"', () => {
    // Esconder o que nao se sabe e o mesmo defeito de cabeca para baixo: some
    // da tela um endereco que talvez fosse o certo, sem dizer por que.
    expect(classifyAddress({ city: null, state: 'SP' }, SOROCABA)).toBe(
      'incerto',
    );
    expect(classifyAddress({ city: 'Sorocaba', state: null }, SOROCABA)).toBe(
      'incerto',
    );
    expect(classifyAddress({}, SOROCABA)).toBe('incerto');
  });

  it('cidade sem UF na configuracao e ignorada, em vez de virar regra pela metade', () => {
    const area = normalizeServiceArea({
      cities: [
        { name: 'Sorocaba', state: 'SP' },
        { name: 'Bom Jesus', state: '' },
        { name: '', state: 'SP' },
        { name: 'Sorocaba', state: 'sp' },
      ],
    });
    expect(area.cities).toEqual([{ name: 'Sorocaba', state: 'SP' }]);
  });

  it('a UF por extenso na configuracao vira sigla', () => {
    const area = normalizeServiceArea({
      cities: [{ name: 'Sorocaba', state: 'São Paulo' }],
    });
    expect(area.cities).toEqual([{ name: 'Sorocaba', state: 'SP' }]);
  });

  it('configuracao ausente ou torta vira area vazia, e nao explode', () => {
    expect(normalizeServiceArea(undefined)).toEqual(EMPTY_SERVICE_AREA);
    expect(normalizeServiceArea({ cities: 'Sorocaba' })).toEqual(
      EMPTY_SERVICE_AREA,
    );
    expect(normalizeServiceArea({ cities: [null, 7, 'x'] })).toEqual(
      EMPTY_SERVICE_AREA,
    );
  });
});

describe('a peneira que a tela usa', () => {
  const lista = [
    { id: '1', city: 'Sorocaba', state: 'SP' },
    { id: '2', city: 'Votorantim', state: 'SP' },
    { id: '3', city: null, state: null },
    { id: '4', city: 'São Paulo', state: 'SP' },
    { id: '5', city: 'Votorantim', state: 'SP' },
  ];

  it('separa em tres e CONTA o que descartou', () => {
    const r = siftAddresses(lista, SOROCABA);
    expect(r.dentro.map((c) => c.id)).toEqual(['1']);
    expect(r.incertos.map((c) => c.id)).toEqual(['3']);
    // O numero nao e estatistica: e o que a tela usa para dizer "descartei 3
    // de outras cidades" em vez de encolher a lista em silencio e deixar o
    // operador digitar de novo achando que errou.
    expect(r.descartados).toBe(3);
    expect(r.cidadesDescartadas).toEqual(['Votorantim', 'São Paulo']);
  });

  it('sem area, a peneira devolve a lista inteira e nao descarta nada', () => {
    const r = siftAddresses(lista, EMPTY_SERVICE_AREA);
    expect(r.dentro).toHaveLength(5);
    expect(r.descartados).toBe(0);
    expect(r.incertos).toEqual([]);
  });

  it('lista vazia nao inventa nada', () => {
    const r = siftAddresses([], SOROCABA);
    expect(r).toEqual({
      dentro: [],
      incertos: [],
      descartados: 0,
      cidadesDescartadas: [],
    });
  });
});

describe('a caixa que vai para o provedor', () => {
  const LOJA = { lat: -23.5015, lng: -47.4526 }; // Sorocaba

  it('cresce com o raio e cerca a loja', () => {
    const caixa = boundingBox(LOJA, 25)!;
    expect(caixa.minLat).toBeLessThan(LOJA.lat);
    expect(caixa.maxLat).toBeGreaterThan(LOJA.lat);
    expect(caixa.minLng).toBeLessThan(LOJA.lng);
    expect(caixa.maxLng).toBeGreaterThan(LOJA.lng);
    // ~25 km em latitude sao ~0,2246 grau.
    expect(caixa.maxLat - LOJA.lat).toBeCloseTo(25 / 111.32, 3);
  });

  it('a folga sobre o raio de entrega cabe a cidade inteira', () => {
    // Sorocaba tem ~25 km de ponta a ponta e o raio de entrega tipico e 10.
    // Sem folga, um bairro da propria cidade a 14 km ficaria fora da caixa e o
    // provedor nem o ofereceria — o filtro de cidade nunca teria a chance de
    // aprova-lo.
    expect(boxRadiusKm(10)).toBe(30);
    expect(boxRadiusKm(3)).toBe(25);
    expect(boxRadiusKm(0)).toBe(30);
    expect(boxRadiusKm(Number.NaN)).toBe(30);
  });

  it('entrada impossivel devolve null em vez de uma caixa errada', () => {
    expect(boundingBox({ lat: Number.NaN, lng: 0 }, 10)).toBeNull();
    expect(boundingBox(LOJA, 0)).toBeNull();
    expect(boundingBox(LOJA, Number.NaN)).toBeNull();
  });

  it('nao passa dos limites do globo', () => {
    const caixa = boundingBox({ lat: 89.9, lng: 179.9 }, 500)!;
    expect(caixa.maxLat).toBeLessThanOrEqual(90);
    expect(caixa.maxLng).toBeLessThanOrEqual(180);
  });
});

describe('a chave de cache', () => {
  it('areas diferentes produzem chaves diferentes — senao uma filial le a resposta da outra', () => {
    const a = serviceAreaCacheKey(SOROCABA);
    const b = serviceAreaCacheKey(
      normalizeServiceArea({ cities: [{ name: 'Campinas', state: 'SP' }] }),
    );
    expect(a).not.toBe(b);
  });

  it('a ordem em que o dono digitou as cidades nao muda a chave', () => {
    const uma = normalizeServiceArea({
      cities: [
        { name: 'Sorocaba', state: 'SP' },
        { name: 'Votorantim', state: 'SP' },
      ],
    });
    const outra = normalizeServiceArea({
      cities: [
        { name: 'Votorantim', state: 'SP' },
        { name: 'Sorocaba', state: 'SP' },
      ],
    });
    expect(serviceAreaCacheKey(uma)).toBe(serviceAreaCacheKey(outra));
  });

  it('sem area tem chave propria, e ela nao colide com area nenhuma', () => {
    expect(serviceAreaCacheKey(EMPTY_SERVICE_AREA)).toBe('sem-area');
    expect(serviceAreaCacheKey(SOROCABA)).not.toBe('sem-area');
  });
});

describe('cityKey', () => {
  it('e o par, e nao o nome', () => {
    expect(cityKey('Sorocaba', 'SP')).toBe(cityKey('SOROCABA', 'São Paulo'));
    expect(cityKey('Sorocaba', 'SP')).not.toBe(cityKey('Sorocaba', 'MG'));
  });
});

describe('a area nasce do endereco da propria loja', () => {
  it('marcar o ponto da loja ja define a cidade atendida', () => {
    const area = serviceAreaFromPlace(
      { city: 'Sorocaba', state: 'São Paulo' },
      EMPTY_SERVICE_AREA,
    );
    expect(area.cities).toEqual([{ name: 'Sorocaba', state: 'SP' }]);
  });

  it('as cidades que o dono acrescentou a mao NAO somem quando a loja muda', () => {
    const antes = normalizeServiceArea({
      cities: [
        { name: 'Sorocaba', state: 'SP' },
        { name: 'Votorantim', state: 'SP' },
      ],
    });
    const depois = serviceAreaFromPlace({ city: 'Itu', state: 'SP' }, antes);
    // Itu na frente (e a loja agora), e a lista do dono preservada.
    expect(depois.cities).toEqual([
      { name: 'Itu', state: 'SP' },
      { name: 'Sorocaba', state: 'SP' },
      { name: 'Votorantim', state: 'SP' },
    ]);
  });

  it('provedor calado NAO apaga a area que ja existia', () => {
    // Um silencio do geocodificador nao pode desfazer uma regra do dono.
    const antes = normalizeServiceArea({
      cities: [{ name: 'Sorocaba', state: 'SP' }],
    });
    expect(serviceAreaFromPlace({ city: null, state: null }, antes)).toEqual(
      antes,
    );
    expect(
      serviceAreaFromPlace({ city: 'Sorocaba', state: '' }, antes),
    ).toEqual(antes);
  });

  it('remarcar a MESMA cidade nao duplica', () => {
    const antes = normalizeServiceArea({
      cities: [{ name: 'Sorocaba', state: 'SP' }],
    });
    expect(
      serviceAreaFromPlace({ city: 'SOROCABA', state: 'São Paulo' }, antes)
        .cities,
    ).toHaveLength(1);
  });
});
