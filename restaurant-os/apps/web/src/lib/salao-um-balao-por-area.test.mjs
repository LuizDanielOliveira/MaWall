/**
 * UM SINAL POR AREA, ANCORADO NA PECA CERTA.
 *
 * A captura que o Luiz mandou tem quatro moveis de cozinha na mesma sala — a
 * pia, a geladeira, a bancada de preparo e a cozinha de pizzaria — e os quatro
 * repetem a MESMA frase, byte a byte: "1 · 1 em preparo, 0 pronto(s)". O texto
 * nao fala daquela peca: e o agregado do salao inteiro por familia. Uma pia
 * anunciando producao de cozinha nao e informacao, e eco.
 *
 * E a porta de vidro anunciava "28 lugares livres no salao". Porta nao tem
 * lotacao; o salao tem. Esse numero continua na faixa de sinais do cockpit,
 * que e onde ele significa alguma coisa.
 *
 * A regra nova: por SALA e por FAMILIA, no maximo UMA peca carrega o agregado.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

const { studioStationSignalAnchors, studioOperationalStationSignal } = await loadCompiledFixture(
  new URL('../components/floor-map/studio-operational-marker.ts', import.meta.url),
);

/** O agregado do salao, igual ao que buildAreaSignals devolve hoje. */
const AREA = {
  kitchen: { value: '1', detail: '1 em preparo, 0 pronto(s)' },
  bar: { value: '0', detail: 'Bar tranquilo' },
  cashier: { value: '2', detail: 'R$ 180 a receber' },
  entrance: { value: '28', detail: '28 lugares livres, 0 para limpar' },
};

const peca = (id, kind, width, height, extra = {}) => ({
  id, kind, type: kind, width, height, roomId: 'main', ...extra,
});

/** A sala exata da captura do dono. */
const CAPTURA = [
  peca('k-pia', 'kitchen', 180, 78),
  peca('k-geladeira', 'kitchen', 110, 78),
  peca('k-bancada', 'kitchen', 200, 85),
  peca('k-pizzaria', 'kitchen', 340, 130),
  peca('porta-vidro', 'door', 110, 20),
];

test('a captura do dono: quatro pecas de cozinha devolvem UM sinal, e a porta nenhum', () => {
  const ancoras = studioStationSignalAnchors(CAPTURA);
  const comSinal = CAPTURA.filter((objeto) =>
    studioOperationalStationSignal(objeto.id, objeto.kind, undefined, AREA, ancoras));
  assert.deepEqual(comSinal.map((o) => o.id), ['k-pizzaria'],
    'so a cozinha de pizzaria — a de maior area — fala pela familia');
  assert.equal(
    studioOperationalStationSignal('porta-vidro', 'door', undefined, AREA, ancoras),
    undefined,
    'uma porta nao anuncia a lotacao do salao inteiro',
  );
  assert.deepEqual(studioOperationalStationSignal('k-pizzaria', 'kitchen', undefined, AREA, ancoras), AREA.kitchen);
});

test('a porta sai da lista mesmo sem a regra de ancora ligada', () => {
  // Enquanto a cena nao passar as ancoras, a porta ja precisa calar: hoje ela
  // e o unico rotulo que diz algo de OUTRO lugar da planta.
  assert.equal(studioOperationalStationSignal('porta-vidro', 'door', undefined, AREA), undefined);
  assert.equal(studioOperationalStationSignal('entrada', 'entrance', undefined, AREA), undefined);
  assert.equal(
    studioOperationalStationSignal('porta-vidro', 'door', new Map([['porta-vidro', AREA.entrance]]), AREA),
    undefined,
    'nem por um sinal gravado no id da porta',
  );
});

test('a ancora do caixa e o caixa, nunca a recepcao', () => {
  // `reception` chega ao estudio com kind 'cashier' (kindFor em
  // salon-studio-model.ts). Area maior nao faz da recepcao um caixa.
  const sala = [
    peca('recepcao', 'cashier', 400, 120, { type: 'reception' }),
    peca('caixa', 'cashier', 130, 80),
  ];
  const ancoras = studioStationSignalAnchors(sala);
  assert.equal(ancoras.get('caixa'), 'cashier');
  assert.equal(ancoras.has('recepcao'), false);
  assert.equal(studioOperationalStationSignal('recepcao', 'cashier', undefined, AREA, ancoras), undefined);
  assert.deepEqual(studioOperationalStationSignal('caixa', 'cashier', undefined, AREA, ancoras), AREA.cashier);
});

test('sem tipo declarado a peca vale pela sua familia: o kind e a ultima palavra', () => {
  const ancoras = studioStationSignalAnchors([{ id: 'caixa', kind: 'cashier', width: 130, height: 80 }]);
  assert.equal(ancoras.get('caixa'), 'cashier');
});

test('cada sala tem a sua ancora: uma cozinha no terraco nao cala a cozinha do salao', () => {
  const ancoras = studioStationSignalAnchors([
    peca('cozinha-salao', 'kitchen', 340, 130),
    peca('cozinha-terraco', 'kitchen', 120, 60, { roomId: 'terraco' }),
    peca('pia-terraco', 'kitchen', 300, 90, { roomId: 'terraco' }),
  ]);
  assert.deepEqual([...ancoras.keys()].sort(), ['cozinha-salao', 'pia-terraco']);
});

test('sala sem a familia nao inventa um zero flutuando no vazio', () => {
  const ancoras = studioStationSignalAnchors([peca('mesa', 'table', 110, 110), peca('planta', 'plant', 60, 60)]);
  assert.equal(ancoras.size, 0);
  assert.equal(studioOperationalStationSignal('mesa', 'table', undefined, AREA, ancoras), undefined);
  assert.equal(studioOperationalStationSignal('planta', 'plant', undefined, AREA, ancoras), undefined);
});

test('empate de area desempata por id: a tela nao dança entre duas leituras', () => {
  const sala = [peca('bar-b', 'bar', 200, 80), peca('bar-a', 'bar', 200, 80)];
  const direto = studioStationSignalAnchors(sala);
  const invertido = studioStationSignalAnchors([...sala].reverse());
  assert.deepEqual([...direto.keys()], ['bar-a']);
  assert.deepEqual([...invertido.keys()], ['bar-a']);
});

test('familias convivem: bar, cozinha e caixa na mesma sala sao tres sinais, um cada', () => {
  const ancoras = studioStationSignalAnchors([
    peca('bar-grande', 'bar', 330, 80), peca('bar-pequeno', 'bar', 100, 60),
    peca('cozinha', 'kitchen', 320, 95), peca('caixa', 'cashier', 130, 80),
  ]);
  assert.deepEqual(
    Object.fromEntries([...ancoras].sort(([a], [b]) => a.localeCompare(b))),
    { 'bar-grande': 'bar', caixa: 'cashier', cozinha: 'kitchen' },
  );
});

test('nao muta a lista que recebeu nem devolve mapa vivo', () => {
  const sala = CAPTURA.map((o) => ({ ...o }));
  const copia = sala.map((o) => ({ ...o }));
  studioStationSignalAnchors(sala);
  assert.deepEqual(sala, copia);
});
