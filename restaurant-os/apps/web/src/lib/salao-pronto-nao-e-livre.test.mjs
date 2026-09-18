import './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

/*
 * "PRONTO" NAO PODE DESENHAR O MESMO QUE "LIVRE".
 *
 * Na captura do dono (15/09/2026), sete das oito mesas do salao 3D mostravam o
 * mesmo sinal: `free` e `ready` usavam ambos o icone `Check`, em #4cbe85 e
 * #55d39a — 1,24:1 de contraste num chip de 21px. Um salao tranquilo desenhava
 * a mesma imagem que um salao em panico desenharia.
 *
 * E as duas telas do salao nem concordavam entre si: a planta 2D dava `BellRing`
 * a `waiting`, `Banknote` a `payment` e `Droplets` a `cleaning`; a maquete 3D
 * dava `Clock3`, `CreditCard` e `Sparkles`. Duas tabelas, duas verdades.
 *
 * Agora existe UMA tabela, em `salon-view-model.ts`, ao lado da cor
 * (`stateToneVar`) e do rotulo (`statusLabelOf`).
 */

const require = createRequire(import.meta.url), React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const mapa = new URL('../components/floor-map/', import.meta.url);
const ler = (nome) => readFileSync(new URL(nome, mapa), 'utf8');

const modelo = await loadCompiledFixture(new URL('salon-view-model.ts', mapa));
const { StudioTableBadge } = await loadCompiledFixture(new URL('StudioTableBadge.tsx', mapa), {
  overrides: { './studio-table-badge.css': {} },
});

const ESTADOS = ['free', 'occupied', 'waiting', 'producing', 'ready', 'payment', 'cleaning', 'blocked', 'attention'];
const telemetria = (stateKey) => ({
  id: 't1', code: '01', name: 'Mesa da janela', statusLabel: 'Pronto para servir', capacity: 4,
  partySize: 2, stateKey, tone: 'var(--ros-success)', detailLabel: '', riskLevel: 'calm', riskScore: 2,
  heat: 0, predictionLabel: null, customerName: null, showCustomer: false,
});
const mesa = { id: 't1', code: '01', status: 'OCCUPIED', sessions: [] };
const desenho = (html) => [...html.matchAll(/class="lucide ([a-z-]+)"/g)].map((match) => match[1]);

test('livre nao desenha estado nenhum, e pronto tem desenho so dele', () => {
  const { salonStateIcon } = modelo;
  assert.equal(salonStateIcon.free, null, 'livre e a AUSENCIA de estado');
  assert.ok(salonStateIcon.ready, 'prato pronto esfriando precisa de sinal proprio');
  assert.notEqual(salonStateIcon.ready, salonStateIcon.free);

  // Nenhum par de estados pode compartilhar desenho: dois estados com o mesmo
  // icone dependem so da cor, e foi a cor que falhou.
  const vistos = new Map();
  for (const estado of ESTADOS) {
    const icone = salonStateIcon[estado];
    if (!icone) continue;
    assert.ok(!vistos.has(icone), `${estado} repete o desenho de ${vistos.get(icone)}`);
    vistos.set(icone, estado);
  }
  assert.equal(vistos.size, ESTADOS.length - 1, 'todo estado menos `free` desenha algo');
});

test('a tabela cobre os nove estados e os sete status crus caem nela', () => {
  const { salonStateIcon, tableStatusStateKey } = modelo;
  assert.deepEqual(Object.keys(salonStateIcon).sort(), [...ESTADOS].sort());
  for (const [status, estado] of Object.entries(tableStatusStateKey)) {
    assert.ok(ESTADOS.includes(estado), `${status} aponta para um estado que nao existe`);
  }
  assert.equal(tableStatusStateKey.AVAILABLE, 'free');
  assert.equal(tableStatusStateKey.WAITING_PAYMENT, 'payment');
});

test('o cracha 3D nao desenha icone na mesa livre e desenha um proprio na mesa pronta', () => {
  const props = { table: mesa, label: 'Mesa', selected: false, editing: false, onSelect() {} };
  const livre = renderToStaticMarkup(React.createElement(StudioTableBadge, { ...props, telemetry: telemetria('free') }));
  const pronto = renderToStaticMarkup(React.createElement(StudioTableBadge, { ...props, telemetry: telemetria('ready') }));
  const ocupada = renderToStaticMarkup(React.createElement(StudioTableBadge, { ...props, telemetry: telemetria('occupied') }));

  assert.ok(!livre.includes('studio-table-state-icon'), 'mesa livre nao carrega chip de estado');
  assert.deepEqual(desenho(livre), [], 'mesa livre nao desenha icone nenhum');
  assert.ok(pronto.includes('studio-table-state-icon'), 'mesa pronta carrega o chip de estado');
  assert.ok(desenho(pronto).length > 0);
  assert.notDeepEqual(desenho(pronto), desenho(ocupada), 'pronto e ocupada nao podem desenhar igual');
  // O cracha e o balao interno leem o MESMO icone; o de livre some dos dois.
  assert.equal(new Set(desenho(pronto)).size, 1);
  assert.equal(desenho(pronto).length, 2);
});

test('sem telemetria o status cru cai na mesma tabela, e AVAILABLE tambem fica sem icone', () => {
  const props = { label: 'Mesa', selected: false, editing: false, status: { name: 'Livre', color: '#4cbe85' }, onSelect() {} };
  const livre = renderToStaticMarkup(React.createElement(StudioTableBadge, { ...props, table: { ...mesa, status: 'AVAILABLE' } }));
  const conta = renderToStaticMarkup(React.createElement(StudioTableBadge, { ...props, table: { ...mesa, status: 'WAITING_PAYMENT' }, status: { name: 'Conta', color: '#a06fd8' } }));
  assert.deepEqual(desenho(livre), []);
  assert.notDeepEqual(desenho(conta), []);
});

test('as duas telas do salao leem a MESMA tabela — nenhuma mantem a sua', () => {
  for (const arquivo of ['SalonLiveScene.tsx', 'StudioTableBadge.tsx']) {
    const fonte = ler(arquivo);
    assert.match(fonte, /salonStateIcon/, `${arquivo} precisa ler a tabela compartilhada`);
    assert.match(fonte, /from ["']\.\/salon-view-model["']/, `${arquivo} precisa importar de salon-view-model`);
    assert.ok(
      !/const\s+(STATE_ICONS|ICONS)\b/.test(fonte),
      `${arquivo} voltou a manter a propria tabela de icones`,
    );
  }
  // E a definicao mora num lugar so.
  assert.match(ler('salon-view-model.ts'), /export const salonStateIcon/);
});
