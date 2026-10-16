import {
  buildChatPlaces,
  parsePlaceRequests,
  parseStoredPlaces,
} from './chat-places';
import type { ChatWebSource } from './chat-web-research';

const guia: ChatWebSource = {
  ref: 'web:1',
  site: 'guia.com.br',
  titulo: 'Onde comer na Nova Sorocaba',
  url: 'https://guia.com.br/nova-sorocaba',
  trechos: ['Cantina Bella, massas a partir de R$ 39,90 na Nova Sorocaba.'],
  idade: null,
};
const insta: ChatWebSource = {
  ref: 'web:2',
  site: 'instagram.com',
  titulo: 'Bar do Zé (@bardoze) • Instagram',
  url: 'https://www.instagram.com/bardoze/',
  trechos: [],
  idade: null,
  perfil: '@bardoze',
  soResultado: true,
};
const sources = new Map([
  [guia.ref, guia],
  [insta.ref, insta],
]);
const request = (overrides: Partial<Record<string, string>> = {}) => ({
  name: 'Cantina Bella',
  ref: 'web:1',
  path: '/trechos/0',
  area: 'Nova Sorocaba, Sorocaba',
  note: '',
  ...overrides,
});

describe('chat places: o mapa mostra so lugar escrito na fonte', () => {
  it('monta a consulta do mapa com nome e regiao, e o link e o @ saem da fonte', () => {
    expect(
      buildChatPlaces(
        [
          request(),
          request({
            name: 'Bar do Zé',
            ref: 'web:2',
            path: '/titulo',
            area: '',
          }),
        ],
        sources,
        'Sorocaba - SP',
      ),
    ).toEqual([
      {
        id: 'place:1',
        name: 'Cantina Bella',
        area: 'Nova Sorocaba, Sorocaba',
        mapQuery: 'Cantina Bella, Nova Sorocaba, Sorocaba',
        ref: 'web:1',
        site: 'guia.com.br',
        url: 'https://guia.com.br/nova-sorocaba',
        handle: null,
        note: null,
      },
      {
        id: 'place:2',
        name: 'Bar do Zé',
        area: 'Sorocaba - SP',
        mapQuery: 'Bar do Zé, Sorocaba - SP',
        ref: 'web:2',
        site: 'instagram.com',
        url: 'https://www.instagram.com/bardoze/',
        handle: '@bardoze',
        note: null,
      },
    ]);
  });

  it('recusa nome fora da fonte, ref desconhecida, caminho errado e repeticao', () => {
    expect(
      buildChatPlaces(
        [
          request({ name: 'Restaurante Inventado' }),
          request({ ref: 'web:9' }),
          request({ path: '/titulo' }),
          request(),
          request({ name: 'cantina bella' }),
        ],
        sources,
        null,
      ).map((place) => place.name),
    ).toEqual(['Cantina Bella']);
  });

  it('a nota so leva numero que esta na propria fonte', () => {
    const [kept] = buildChatPlaces(
      [request({ note: 'Massas a partir de R$ 39,90' })],
      sources,
      null,
    );
    expect(kept.note).toBe('Massas a partir de R$ 39,90');
    const [dropped] = buildChatPlaces(
      [request({ note: 'Massas a partir de R$ 25,00' })],
      sources,
      null,
    );
    expect(dropped.note).toBeNull();
  });

  it('pedido ausente vale vazio; formato errado invalida', () => {
    expect(parsePlaceRequests(undefined)).toEqual([]);
    expect(parsePlaceRequests('x')).toBeNull();
    expect(
      parsePlaceRequests([{ name: 1, ref: 'web:1', path: '/' }]),
    ).toBeNull();
  });

  it('historico gravado so devolve lugar bem formado com link http', () => {
    const [place] = buildChatPlaces([request()], sources, null);
    expect(
      parseStoredPlaces([place, { ...place, url: 'javascript:alert(1)' }, 'x']),
    ).toEqual([place]);
    expect(parseStoredPlaces(undefined)).toEqual([]);
  });
});
