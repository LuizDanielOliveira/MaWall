import './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

/*
 * A CENA FALA SOZINHA, E A TELA RESPONDE AO DEDO.
 *
 * Quatro decisoes do salao 3D que o TypeScript nao enxerga e que sao faceis de
 * desfazer sem querer:
 *
 *  - o anel de estado no chao (o unico canal que nao cobre ninguem, nao some e
 *    nao custa DOM) estava com 6% de espessura, opacidade .7 e sem
 *    `toneMapped:false` — a cor de estado chegava ao olho dessaturada;
 *  - o rotulo de estacao era um <button> que nao selecionava nada e roubava o
 *    clique da cena;
 *  - o alvo de toque da mesa tinha 29px (27px no celular) e o foco de teclado
 *    estava apagado a mao;
 *  - um dedo GIRAVA a sala no tablet, e a selecao acontecia no apertar, sem
 *    limiar, entao qualquer arrasto de camera trocava a mesa ativa.
 */

const require = createRequire(import.meta.url);
const mapa = new URL('../components/floor-map/', import.meta.url);
const semComentarios = (texto) => texto
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n')
  .filter((linha) => !linha.trimStart().startsWith('//') && !linha.trimStart().startsWith('*'))
  .join('\n');
const ler = (nome) => semComentarios(readFileSync(new URL(nome, mapa), 'utf8').replace(/\r\n/g, '\n'));
const cena = ler('SalonStudioScene.tsx');
/** Comentario de folha nao e regra: um `outline:none` citado dentro de um
 *  comentario nao pode fazer o contrato passar nem falhar. */
const lerFolha = (nome) => readFileSync(new URL(nome, mapa), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const cracha = lerFolha('studio-table-badge.css');
const modelo = await loadCompiledFixture(new URL('salon-view-model.ts', mapa));

/* ----------------------------------------------------------------- 5 ----- */

test('o anel de estado no chao e grosso, exato na cor e com halo radial', () => {
  // Espessura: o anel ia de .94 a 1 (6% do raio). Menos que isso e uma linha.
  const anel = /<ringGeometry args=\{\[(\.\d+), 1, 48\]\} \/>/.exec(cena);
  assert.ok(anel, 'o anel de estado sumiu da cena');
  assert.ok(Number(anel[1]) <= .9, `anel com ${(1 - Number(anel[1])) * 100}% de espessura: fino demais para ler de longe`);

  // `toneMapped:false` e o que impede o mapeamento de tons da cena de comer a
  // cor de estado. Vale para o anel E para o halo — sao a mesma leitura.
  const halo = cena.slice(cena.indexOf('<ringGeometry'), cena.indexOf('{selected && editing'));
  assert.equal((halo.match(/toneMapped=\{false\}/g) ?? []).length, 2, 'anel e halo precisam sair do mapeamento de tons');

  // Opacidade do anel: .7 era o terceiro motivo de ele nao aparecer.
  const opacidade = /const haloOpacity = dimmed \? \.\d+ : selected \|\| eligible \? [\d.]+ : (\.\d+);/.exec(cena);
  assert.ok(opacidade, 'a conta da opacidade do anel mudou de forma');
  assert.ok(Number(opacidade[1]) >= .85, `anel de mesa nao selecionada em ${opacidade[1]} continua apagado`);

  // O colchao chapado virou halo radial com o degrade que a cena ja compartilha.
  assert.match(cena, /map=\{studioRadialFalloff\(\)\}/, 'o halo precisa usar o degrade compartilhado');
  assert.ok(!/<boxGeometry \/><meshBasicMaterial color=\{haloTone\}/.test(cena), 'o colchao chapado voltou');
});

test('o anel novo nao acrescenta uma unica chamada de desenho por quadro', () => {
  // ZERO draws novos: o grupo do halo continua com as MESMAS duas malhas (anel
  // + halo), so que a segunda deixou de ser uma caixa de 12 triangulos e virou
  // um plano de 2. E a textura e a mesma instancia para o salao inteiro —
  // `studioRadialFalloff` guarda uma DataTexture em modulo, entao nem upload
  // novo existe (a sombra de contato e a poca de luz ja a usam).
  const grupo = cena.slice(cena.indexOf('{(selected || (!editing && status))'), cena.indexOf('{selected && editing'));
  assert.equal((grupo.match(/<mesh\b/g) ?? []).length, 2, 'o halo de estado continua sendo duas malhas');
  assert.equal((grupo.match(/<boxGeometry\b/g) ?? []).length, 0);
  assert.equal((grupo.match(/<planeGeometry\b/g) ?? []).length, 1);
  assert.equal((cena.match(/studioRadialFalloff\(\)/g) ?? []).length, 1, 'uma chamada, e ela devolve a textura compartilhada');
  const compartilhada = readFileSync(new URL('studio-radial-falloff.ts', mapa), 'utf8');
  assert.match(compartilhada, /if \(shared\) return shared;/, 'a textura precisa continuar sendo uma so');
});

/* ----------------------------------------------------------------- 6 ----- */

test('o rotulo de estacao e legenda, nao botao — e continua sendo lido em voz alta', () => {
  const rotulo = /return <Html position=\{\[0, stationLabelLift\(appearance\), 0\]\}[\s\S]*?<\/Html>;/.exec(cena);
  assert.ok(rotulo, 'o rotulo de estacao mudou de forma');
  const fonte = rotulo[0];
  assert.ok(!/<button/.test(fonte), 'o rotulo de estacao voltou a fingir que e botao');
  assert.ok(!/aria-hidden/.test(fonte), 'a legenda voltou a ser apagada do leitor de tela');
  assert.match(fonte, /<span className=/, 'legenda e um span comum: nao recebe foco nem alvo de ponteiro');
  assert.ok(!/pointerEvents: 'auto'/.test(fonte), 'a legenda nao pode roubar o clique da cena');
  assert.ok(!/onClick/.test(fonte), 'clicar na legenda nao faz nada — e nao deve fingir que faz');
  assert.ok(!/operation\.selectObject/.test(fonte), 'o aria-label prometia uma selecao que nunca acontecia');

  // E A LEGENDA NAO PODE SUMIR DO LEITOR DE TELA. O conserto que tirou o botao
  // marcou `aria-hidden` alegando que o nome ja estaria "no aria-label da
  // propria peca da cena": nao esta, e nao pode estar — as pecas do salao sao
  // malhas WebGL num unico <canvas>, sem no de DOM. Com o atributo, o nome da
  // estacao e o valor da area sumiam INTEIROS da arvore de acessibilidade da
  // tela 3D de operacao. Quem tira o alvo de ponteiro e o <Html> do drei.
  assert.ok(!/role="presentation"/.test(fonte), 'nem por outro caminho');
  assert.match(fonte, /<strong>\{object\.label\}<\/strong>/, 'o nome da estacao fica legivel');
  assert.match(fonte, /<small className="studio-station-signal">\{stationSignal\.value\} · \{stationSignal\.detail\}<\/small>/, 'e o valor da area junto dele');
  assert.match(fonte, /style=\{\{ pointerEvents: 'none' \}\}/, 'o Html do drei e quem tira o alvo de ponteiro');
  // E a prova de que o aria-label prometido nunca existiu: o arquivo inteiro
  // da cena nao tem nenhum, nem no painel de erro. Uma malha WebGL nao tem no
  // de DOM onde pendurar um.
  assert.deepEqual(cena.match(/aria-label/g) ?? [], [], 'apareceu um aria-label na cena: o rotulo pode voltar a se esconder atras dele');

  // E o motivo: `select` volta sem efeito para qualquer objeto sem `tableId`.
  const operacional = ler('SalonStudioOperational.tsx');
  assert.match(operacional, /if \(objectId && !tableId\) return;/);

  // A folha tambem nao pode continuar prometendo mao de clique.
  const folha = lerFolha('salon-studio.css');
  const regra = /\.studio-object-label\{[^}]*\}/.exec(folha);
  assert.ok(regra, '.studio-object-label sumiu da folha');
  assert.ok(!/cursor:pointer/.test(regra[0]), 'legenda com cursor de mao promete um clique que nao existe');
  assert.match(regra[0], /pointer-events:none/);
});

/* ----------------------------------------------------------------- 7 ----- */

test('o cracha da mesa tem 44px de alvo sem crescer o desenho', () => {
  // O desenho continua pequeno: ele pousa em cima da maquete.
  assert.match(cracha, /\.studio-table-badge\{[^}]*height:29px/, 'o desenho do cracha nao deve crescer');
  assert.match(cracha, /@media\(max-width:640px\)\{\.studio-table-badge\{height:27px/);

  // Quem cresce e a area que recebe o dedo, por pseudo-elemento.
  const alvo = /\.studio-table-badge:before\{[^}]*\}/.exec(cracha);
  assert.ok(alvo, 'o alvo de toque de 44px nao existe');
  // E ELE E DA TELA DE OPERACAO, SO DELA. O colchao herda `pointer-events:auto`
  // do cracha e o botao chama stopPropagation no pointerdown: tudo que cai nos
  // 44 por 44 e engolido e nunca chega a peca 3D. Na operacao e o que se quer.
  // No EDITOR o cracha encolhe para 26 por 32 e sobrava um anel de ~9px em
  // volta de cada um onde nao se conseguia mais COMECAR a arrastar a peca —
  // zona morta de ponteiro em cima da ferramenta de desenho.
  assert.match(cracha, /\.studio-operational-map \.studio-table-badge:before\{/, 'o colchao de 44px precisa ficar preso a raiz da operacao');
  assert.match(alvo[0], /position:absolute/);
  assert.match(alvo[0], /min-inline-size:44px/);
  assert.match(alvo[0], /min-block-size:44px/);
  // Sem pintura: alvo nao pode virar desenho.
  assert.ok(!/background(?!-)/.test(alvo[0]), 'o alvo de toque nao pinta nada');
  assert.match(cracha, /\.studio-table-badge\{[^}]*position:relative/, 'o pseudo-elemento precisa de contexto');
});

test('o foco de teclado do cracha vale nas DUAS telas, e no ambar do estudio', () => {
  assert.ok(!/outline:none/.test(cracha), 'o anel de foco foi apagado a mao de novo');
  const foco = /\.studio-table-badge:focus-visible\{[^}]*\}/.exec(cracha);
  assert.ok(foco, 'nao ha anel de foco proprio');
  assert.match(foco[0], /outline-offset:/);
  assert.ok(!/!important/.test(foco[0]));

  // ONDE O FOCO ESTAVA MESMO APAGADO: na OPERACAO. O `outline:none` escrito a
  // mao tinha (0,2,0); no editor ele ja perdia para `.mawall-studio
  // button:focus-visible` (0,2,1), que desenha o ambar do estudio. A tela de
  // operacao nao fica dentro de `.mawall-studio`, e la o `outline:none`
  // ganhava. Um substituto tambem em (0,2,0) seria inerte no editor — trocaria
  // um empate por outro —, por isso a regra carrega o prefixo do marcador.
  assert.match(cracha, /\.studio-table-marker \.studio-table-badge:focus-visible\{/, 'a regra precisa passar de (0,2,0) para valer nas duas telas');
  const folhaEstudio = lerFolha('salon-studio.css');
  assert.match(folhaEstudio, /\.mawall-studio button:focus-visible[^{]*\{outline:2px solid #f4c363/, 'e a regra do editor que a nova precisa vencer');

  // E A COR E AMBAR, NAO O VERMELHO DA MARCA. `--ros-focus-color` e #c63817 no
  // claro e #ff6b4a no escuro; no MESMO cracha o anel de selecao e ambar, e
  // selecao ambar com foco vermelho leem como dois estados diferentes.
  assert.match(foco[0], /outline:2px solid var\(--studio-focus-ring\)/, 'a cor sai de um token, nao de um hex cravado na regra');
  assert.ok(!/--ros-focus-color/.test(cracha), 'o vermelho da marca voltou ao anel de foco do cracha');
  assert.match(cracha, /\.studio-table-marker\{[^}]*--studio-focus-ring:#f4c363/, 'o token mora no marcador, que existe nas duas telas');
  assert.match(cracha, /:focus-visible,\.is-selected>\.studio-table-badge\{border-color:#f0bf63/, 'o anel de selecao do cracha continua ambar');
});

/* ----------------------------------------------------------------- 8 ----- */

test('no toque, um dedo desloca e dois giram — e a sala nunca vira de costas', () => {
  assert.match(cena, /touches=\{\{ ONE: TOUCH\.PAN, TWO: TOUCH\.DOLLY_ROTATE \}\}/, 'um dedo precisa deslocar, como o botao esquerdo do mouse ja faz');
  assert.match(cena, /mouseButtons=\{\{ LEFT: MOUSE\.PAN,/, 'os dois lados dizem a mesma coisa');

  // As duas paredes ficam em z~0 e x~0; a camera nasce em (+13, +17). O azimute
  // do OrbitControls e atan2(x, z): preso ao primeiro quadrante, nenhum dos dois
  // sinais troca e nenhuma parede pode passar na frente do salao.
  assert.match(cena, /minAzimuthAngle=\{AZIMUTH_MIN\} maxAzimuthAngle=\{AZIMUTH_MAX\}/);
  const faixa = /const AZIMUTH_MIN = ([\d.]+), AZIMUTH_MAX = Math\.PI \/ 2 - ([\d.]+);/.exec(cena);
  assert.ok(faixa, 'a faixa de azimute sumiu');
  const minimo = Number(faixa[1]), maximo = Math.PI / 2 - Number(faixa[2]);
  assert.ok(minimo > 0 && maximo < Math.PI / 2, 'a faixa tem que caber DENTRO do primeiro quadrante');
  const nascimento = Math.atan2(13, 17);
  assert.ok(minimo < nascimento && nascimento < maximo, 'o angulo de nascimento da camera tem que caber na faixa');
  assert.ok(maximo - minimo > 1, 'faixa apertada demais para olhar por tras de uma coluna');

  // Inercia continua desligada: sob `frameloop="demand"` ela obrigaria quadros
  // continuos depois de a mao ja ter parado.
  assert.match(cena, /enableDamping=\{false\}/);
  assert.match(cena, /frameloop="demand"/);
});

/* ----------------------------------------------------------------- 9 ----- */

test('o limiar do toque aceita tremor de dedo e recusa arrasto de camera', () => {
  const { salonPointerWasTap, SALON_TAP_SLOP_PX } = modelo;
  assert.ok(SALON_TAP_SLOP_PX >= 6 && SALON_TAP_SLOP_PX <= 8, 'a folga classica de toque fica entre 6 e 8px');

  const inicio = { x: 100, y: 100 };
  assert.equal(salonPointerWasTap(inicio, { x: 100, y: 100 }), true, 'parado e clique');
  assert.equal(salonPointerWasTap(inicio, { x: 104, y: 103 }), true, '5px de tremor ainda e clique');
  assert.equal(salonPointerWasTap(inicio, { x: 100, y: 100 + SALON_TAP_SLOP_PX }), true, 'o limiar e inclusivo');
  assert.equal(salonPointerWasTap(inicio, { x: 100, y: 100 + SALON_TAP_SLOP_PX + 1 }), false, 'um pixel alem do limiar ja e arrasto');
  assert.equal(salonPointerWasTap(inicio, { x: 140, y: 100 }), false, 'arrasto de camera nao e clique');
  assert.equal(salonPointerWasTap(inicio, { x: 100, y: 60 }), false);
  // Diagonal: a conta e distancia, nao eixo a eixo. 5+5 por eixo passa de 7.
  assert.equal(salonPointerWasTap(inicio, { x: 105, y: 105 }), false);
  // Sem apertar registrado nao existe clique (soltar orfao apos pointercancel).
  assert.equal(salonPointerWasTap(null, { x: 100, y: 100 }), false);
});

test('gesto cancelado limpa o apertar TAMBEM na operacao', () => {
  // Palma no tablet, rolagem do sistema, ponteiro que sai do canvas: o
  // navegador manda `pointercancel` e o `pointerup` nunca chega. Enquanto essa
  // limpeza morava atras do retorno de "so no editor", na operacao
  // `press.current` sobrevivia ao gesto morto — e como o mouse reusa sempre o
  // mesmo `pointerId`, o soltar seguinte dentro do limiar selecionava a peca
  // sem o operador a ter tocado. A mesma troca de mesa fantasma que o limiar
  // existe para eliminar.
  const trecho = cena.slice(
    cena.indexOf('const finishDrag = useCallback'),
    cena.indexOf('function down(event: ThreeEvent<PointerEvent>)'),
  );
  assert.match(trecho, /const finishDrag = useCallback\(\(\) => \{\s*press\.current = null;/, 'quem zera o apertar e o finishDrag');
  const efeitos = trecho.split('useEffect(() => {').slice(1);
  const cancelamento = efeitos.filter((bloco) => bloco.includes("'pointercancel'"));
  assert.equal(cancelamento.length, 1, 'uma so inscricao de pointercancel');
  const corpo = cancelamento[0].slice(0, cancelamento[0].indexOf('}, ['));
  assert.ok(!/if \(!editing/.test(corpo), 'pointercancel voltou para tras do retorno de "so no editor"');
  const deps = /\}, \[([^\]]*)\]\)/.exec(cancelamento[0]);
  assert.ok(!/editing|locked/.test(deps[1]), `o efeito de pointercancel nao pode depender da edicao: [${deps[1]}]`);
  assert.match(corpo, /canvas\.addEventListener\('pointercancel', finishDrag\)/);
  assert.match(cancelamento[0], /removeEventListener\('pointercancel', finishDrag\)/, 'e ele precisa se desinscrever');
  // O resto continua sendo do editor: sem arrasto nao ha captura a devolver.
  const editor = efeitos.find((bloco) => bloco.includes("'lostpointercapture'"));
  assert.ok(editor && editor.includes('if (!editing || object.locked) return;'));
});

test('arrastar a camera para de trocar a mesa: quem seleciona e o soltar', () => {
  const abrir = cena.indexOf('function down(event: ThreeEvent<PointerEvent>)');
  const meio = cena.indexOf('function move(event: ThreeEvent<PointerEvent>)');
  const fim = cena.indexOf('const seatedIds =');
  const down = cena.slice(abrir, meio), up = cena.slice(cena.indexOf('function up(event: ThreeEvent<PointerEvent>)'), fim);

  // Na OPERACAO o apertar nao seleciona: a funcao volta antes de qualquer
  // `onSelect`. O unico `onSelect` que sobra em `down` esta depois do retorno
  // de `!editing`, no ramo em que o apertar ja e o comeco de uma edicao.
  assert.equal((down.match(/onSelect\(object\.id\)/g) ?? []).length, 1);
  assert.ok(
    down.indexOf('if (!editing || object.locked) return;') < down.indexOf('onSelect(object.id)'),
    'o apertar voltou a selecionar sem limiar na operacao',
  );
  assert.ok(down.indexOf('onDragStart()') < down.indexOf('onSelect(object.id)'));
  assert.match(down, /press\.current = \{ pointer: event\.pointerId, x: event\.nativeEvent\.clientX, y: event\.nativeEvent\.clientY \}/);
  assert.match(up, /salonPointerWasTap\(started, \{ x: event\.nativeEvent\.clientX, y: event\.nativeEvent\.clientY \}\)/);
  assert.match(up, /onSelect\(object\.id\)/, 'quem seleciona agora e o soltar');
  assert.match(up, /started\.pointer === event\.pointerId/, 'um soltar de outro ponteiro nao conta');

  // E o soltar precisa chegar TAMBEM fora do editor — antes so era ligado
  // durante a edicao, e na operacao nao existiria clique nenhum.
  assert.match(cena, /onPointerDown=\{down\} onPointerMove=\{editing \? move : undefined\} onPointerUp=\{up\}/);
  // Clique unico continua sendo selecionar; abrir a mesa segue no duplo clique.
  assert.match(cena, /onDoubleClick=\{table && onOpenTable && !editing && !picking \?/);
});
