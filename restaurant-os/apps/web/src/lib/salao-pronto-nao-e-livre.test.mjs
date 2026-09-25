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
  partySize: 2, stateKey, tone: 'var(--status-ready)', detailLabel: '', riskLevel: 'calm', riskScore: 2,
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

/*
 * O ANEL DO CHAO — O CANAL QUE SOBREVIVE QUANDO OS BALOES FOREM EMBORA.
 *
 * O icone conserta o cracha, que e DOM. O anel do chao e material de three e
 * le `STATE_HEX`, em `studio-operational-marker.ts`. Esse anel foi engrossado,
 * subido de opacidade e tirado do mapeamento de tons justamente para ser o
 * sinal que resta quando o dono apagar os rotulos — e enquanto `free` e
 * `ready` sairem do mesmo verde, o que ele amplifica e a confusao.
 *
 * Este contrato tem duas metades, e as duas sao obrigatorias:
 *
 *   1. O 3D LE, NAO DECIDE. Os nove hex precisam ser, byte a byte, os tokens
 *      do tema escuro de `tokens.css`. Uma quarta paleta escondida num JSON de
 *      material e exatamente o que a casa proibe.
 *
 *   2. OU OS DOIS VERDES SE SEPARAM, OU O MODULO DIZ QUE NAO SE SEPARAM. A
 *      paleta e do sistema: enquanto ele nao tiver um "pronto" distinto do
 *      "livre", trocar o hex daqui seria inventar a quarta paleta, e a decisao
 *      e do dono. O que nao pode e o arquivo ficar calado enquanto o anel
 *      promete um sinal que nao entrega. No dia em que os tons se separarem,
 *      este teste cobra que a declaracao SAIA: comentario velho tambem mente.
 *
 * A regua da metade 2 nao e um numero inventado: e a propria paleta. `ready`
 * precisa guardar de todo outro estado pelo menos a mesma distancia que o par
 * mais apertado que a casa ja aceita SEM ele. O par mais apertado sem `ready`
 * e waiting/attention, a 12,0 de deltaE. Ate 24/09/2026 `ready` emprestava
 * `--ros-success` e `free`/`ready` ficavam a 7,7 — este teste passava pelo
 * ramo "o modulo declara". A mesma regua reprovava o atalho obvio: dar a
 * `ready` o `--ros-gold` que a fila de mesas usava para "pronto no passe" o
 * deixaria a 2,2 de `occupied`.
 *
 * Em 24/09/2026 o dono escolheu o oitavo token da paleta de mesa,
 * `--ros-table-ready` (Lima, #a6db43 no escuro): `free`/`ready` foram para
 * 48,3, que passa a ser tambem o pior par com `ready`. O teste agora passa
 * pelo ramo "separados", e cobra que a declaracao de colisao tenha saido do
 * modulo. As duas metades continuam de pe: se alguem devolver `ready` a um
 * verde colado no livre, o ramo antigo volta a exigir a frase.
 */

const tokens = ler('../../design-system/v2/tokens.css');
const inicioEscuro = tokens.indexOf('[data-theme="dark"]');
assert.ok(inicioEscuro > 0, 'tokens.css perdeu o bloco do tema escuro');
const escuro = tokens.slice(inicioEscuro);

/** Le `--nome` no bloco escuro, seguindo `var(--outro)` ate chegar num hex. */
function token(nome) {
  const bruto = new RegExp(`--${nome}:\\s*([^;]+);`).exec(escuro)?.[1]?.trim();
  assert.ok(bruto, `--${nome} nao existe no bloco escuro de tokens.css`);
  const ref = /^var\(--([a-z0-9-]+)\)$/.exec(bruto);
  return ref ? token(ref[1]) : bruto.toLowerCase();
}

const marcador = JSON.parse(ler('studio-materials/operational-marker.json'));
const fonteMarcador = ler('studio-operational-marker.ts');

/* --- a aritmetica da WCAG e o Lab da CIE, reimplementados aqui de proposito --- */
const canal = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const linear = (hex) => [1, 3, 5].map((i) => canal(Number.parseInt(hex.slice(i, i + 2), 16) / 255));
const luminancia = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const contraste = (a, b) => {
  const [la, lb] = [luminancia(linear(a)), luminancia(linear(b))];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};
const lab = (hex) => {
  const [r, g, b] = linear(hex);
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
const distancia = (a, b) => {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

/** O token do sistema por tras de cada estado do anel. */
const TOKEN_DE_ESTADO = {
  free: 'ros-table-available', occupied: 'ros-table-occupied', waiting: 'ros-table-service',
  producing: 'ros-table-progress', ready: 'ros-table-ready', payment: 'ros-table-payment',
  cleaning: 'ros-table-dirty', blocked: 'ros-table-blocked', attention: 'ros-danger',
};
const hexDoAnel = (estado) => marcador[`stateHex${estado[0].toUpperCase()}${estado.slice(1)}`];

test('o anel LE a paleta do sistema: nenhum hex e decisao do 3D', () => {
  assert.deepEqual(Object.keys(TOKEN_DE_ESTADO).sort(), [...ESTADOS].sort());
  for (const estado of ESTADOS) {
    const hex = hexDoAnel(estado);
    assert.ok(/^#[0-9a-f]{6}$/.test(hex ?? ''), `${estado} nao tem hex no JSON do marcador`);
    assert.equal(hex, token(TOKEN_DE_ESTADO[estado]),
      `${estado} saiu de --${TOKEN_DE_ESTADO[estado]}: uma quarta paleta nasceu no JSON do material`);
  }
});

test('o anel: ou "pronto" sai do verde de "livre", ou o modulo declara isso em voz alta', () => {
  const pares = [];
  for (let i = 0; i < ESTADOS.length; i += 1) {
    for (let j = i + 1; j < ESTADOS.length; j += 1) {
      pares.push({ a: ESTADOS[i], b: ESTADOS[j], de: distancia(hexDoAnel(ESTADOS[i]), hexDoAnel(ESTADOS[j])) });
    }
  }
  const comPronto = pares.filter((p) => p.a === 'ready' || p.b === 'ready');
  const semPronto = pares.filter((p) => p.a !== 'ready' && p.b !== 'ready');
  const piorComPronto = comPronto.reduce((pior, p) => (p.de < pior.de ? p : pior));
  const regua = Math.min(...semPronto.map((p) => p.de));
  const separados = piorComPronto.de >= regua;

  const prosa = fonteMarcador.replace(/^\s*\*\s?/gm, '').replace(/\s+/g, ' ');
  const declara = /NAO distingue mesa LIVRE de mesa PRONTA/.test(prosa);
  const medida =
    `free ${hexDoAnel('free')} x ready ${hexDoAnel('ready')}: ` +
    `${contraste(hexDoAnel('free'), hexDoAnel('ready')).toFixed(3)}:1 de WCAG, ` +
    `${distancia(hexDoAnel('free'), hexDoAnel('ready')).toFixed(1)} de deltaE. ` +
    `Pior par com pronto: ${piorComPronto.a}/${piorComPronto.b} a ${piorComPronto.de.toFixed(1)}; ` +
    `regua da paleta sem pronto: ${regua.toFixed(1)}.`;

  if (separados) {
    assert.ok(!declara,
      `os tons se separaram (${medida}) — a declaracao de colisao virou comentario que mente, apague-a`);
    return;
  }
  assert.ok(declara,
    'o anel amplificado nao distingue livre de pronto e o modulo nao diz isso. ' +
    `Enquanto a paleta do sistema nao separar, studio-operational-marker.ts precisa declarar ` +
    `a colisao em voz alta (a frase "NAO distingue mesa LIVRE de mesa PRONTA"). Medido: ${medida}`);
});

/*
 * "PRONTO" NAO APAGA A CONTA PEDIDA NEM O CHAMADO (24/09/2026).
 *
 * O dono levou para o mapa a ordem da fila de Mesas: com prato no passe, o
 * estado da mesa e "pronto" mesmo que ela tenha pedido a conta ou chamado o
 * garcom. Na planta 2D o pedido do cliente continuava visivel pelo halo de
 * atencao; na maquete 3D nao havia halo nenhum, e o pedido sumia. Agora a
 * etiqueta 3D le `telemetry.attention`, que vem do STATUS da mesa, e desenha o
 * mesmo halo, no vermelho de defeito da maquete.
 */
test('a mesa pronta que pediu a conta mantem o halo de atencao na maquete', () => {
  const props = { table: mesa, label: 'Mesa', selected: false, editing: false, onSelect() {} };
  const render = (extra) => renderToStaticMarkup(React.createElement(StudioTableBadge, { ...props, ...extra }));
  const classes = (html) => (/class="(studio-table-marker[^"]*)"/.exec(html)?.[1] ?? '').split(' ');
  const comPedido = render({ telemetry: { ...telemetria('ready'), attention: true } });
  const semPedido = render({ telemetry: { ...telemetria('ready'), attention: false } });
  const editando = render({ editing: true, telemetry: { ...telemetria('ready'), attention: true } });

  assert.ok(classes(comPedido).includes('is-attention'), 'o pedido do cliente sumiu da maquete');
  assert.ok(classes(comPedido).includes('state-ready'), 'o estado continua sendo pronto');
  assert.ok(!classes(semPedido).includes('is-attention'), 'mesa sem pedido nao ganha halo');
  assert.ok(!classes(editando).includes('is-attention'), 'no editor o halo nao aparece');

  // A cor e a de atencao da propria maquete (`--ros-danger`), nunca uma nova.
  const marcador = JSON.parse(ler('studio-materials/operational-marker.json'));
  assert.ok(comPedido.includes(`--table-attention:${marcador.stateHexAttention}`), 'o halo nao le o token de atencao');
  const folha = ler('studio-table-badge.css');
  assert.match(folha, /\.studio-table-marker\.is-attention \.studio-table-badge:after\{[^}]*var\(--table-attention\)/);
  assert.match(folha, /@media\(prefers-reduced-motion:reduce\)\{\.studio-table-marker\.is-attention \.studio-table-badge:after\{animation:none\}\}/);
});
