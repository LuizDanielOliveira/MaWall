import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * A DOCA TROCA DE APRESENTACAO — 20/09/2026, a pedido do dono.
 *
 * COM AS PALAVRAS DELE: "trabalhar MUUUITO nessa doca, ela precisa ser
 * dinamica, igual o dynamic island da apple, alias e um bom exemplo de ui ux
 * a se seguir ... selecionando motoboy, com ele ja partindo, com ele
 * voltando, tem muita coisa agrupada, em cima do outro".
 *
 * O QUE HAVIA: "Atribuir" abria uma segunda linha DENTRO do cartao de 84px e
 * despejava ali as quatro pessoas, cada uma como uma pilula que envolvia,
 * numa doca de 340px. O cartao pulava de altura, a fila descia junto, e a
 * etiqueta "sem regra de pagamento" atravessava a pilula — a borda de cima
 * dela virava um risco cortando o nome. Era um formulario morando num item
 * de lista.
 *
 * A GRAMATICA DO DYNAMIC ISLAND E OUTRA: a superficie e UMA so, com
 * identidade fixa, e ela troca de APRESENTACAO. Duas coisas nasceram disso, e
 * este contrato guarda as duas:
 *
 *   O PALCO   escolher entregador vira uma apresentacao da doca, com o pedido
 *             nomeado no alto. Nao e modal — o mapa atras continua visivel,
 *             porque e nele que o operador confere de onde a moto vai sair.
 *
 *   A CAPSULA o repouso (dinheiro parado) e o evento (alguem acabou de sair)
 *             dividem a MESMA linha, e nunca aparecem juntos.
 */

const tela = await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);
const folha = await readFile(
  new URL("../components/delivery/delivery-v2.css", import.meta.url),
  "utf8",
);

/**
 * O corpo do `DockStage`. Ele mora DEPOIS de `DeliveryLists` no arquivo (o
 * seletor e o palco sao detalhes da lista, e a lista vem primeiro), entao o
 * recorte vai do nome dele ate o proximo topo de nivel — `paraSoNoBotao`, o
 * utilitario logo abaixo.
 */
function trechoDoPalco() {
  const de = tela.indexOf("const DockStage = memo(");
  assert.notEqual(de, -1, "o palco sumiu da tela");
  const ate = tela.indexOf("\nfunction paraSoNoBotao(", de);
  assert.notEqual(ate, -1, "o fim do palco mudou de vizinho");
  return tela.slice(de, ate);
}

/** Corpo da primeira regra cujo seletor casa exatamente. */
function regra(seletor) {
  const alvo = `${seletor} {`;
  const de = folha.indexOf(alvo);
  assert.notEqual(de, -1, `regra ${seletor} nao existe`);
  return folha.slice(de + alvo.length, folha.indexOf("\n}", de));
}

test("o formulario saiu de dentro do cartao: nenhuma linha abre seletor de entregador", () => {
  /*
   * A PROVA E POR AUSENCIA, e e ela que impede a volta: enquanto o seletor
   * puder nascer dentro de `.rd-row-more`, o cartao volta a crescer e a
   * etiqueta volta a atravessar a pilula.
   */
  const cartaoPendente = tela.slice(
    tela.indexOf("const DeliveryRow = memo("),
    tela.indexOf("const ActiveRow = memo("),
  );
  assert.ok(cartaoPendente.length > 0, "o cartao pendente mudou de nome");
  assert.doesNotMatch(
    cartaoPendente,
    /<CourierChooser/,
    "o seletor voltou para dentro do cartao pendente",
  );
  const cartaoAtivo = tela.slice(tela.indexOf("const ActiveRow = memo("));
  assert.doesNotMatch(
    cartaoAtivo,
    /<CourierChooser/,
    "o seletor voltou para dentro do cartao ativo",
  );

  /* E os dois cartoes pedem o palco pela MESMA porta. */
  assert.match(cartaoPendente, /onStage\("assign", d\.id\)/);
  assert.match(cartaoAtivo, /onStage\("swap", d\.id\)/);
});

test("o palco nomeia o pedido, e com o tom do proprio pedido", () => {
  const palco = trechoDoPalco();
  assert.ok(palco.length > 0, "o palco sumiu da tela");
  /* Sem o pedido nomeado, o palco pergunta "para quem vai?" sobre coisa
     nenhuma — e a fila, que respondia isso, e justamente o que ele cobriu. */
  assert.match(palco, /className="rd-stage-who">\{d\.customerName\}/);
  assert.match(palco, /className="rd-stage-num">\{d\.code\}/);
  assert.match(palco, /brl\(d\.totalCents\)/);
  /* O estado desce como DADO; a cor nasce na folha, no mesmo bloco do cartao
     (`delivery-honest-states` e o contrato de tom cobrem o par). */
  assert.match(palco, /data-status=\{d\.status\}/);
  assert.match(
    folha,
    /\.rd-stage\[data-status="PENDING"\]/,
    "o palco nao le a mesma tabela de tons do cartao",
  );
});

test("o palco nao e modal: ele ocupa a fila, e a doca continua inteira", () => {
  /*
   * Um dialogo apagaria o mapa atras — e o mapa e onde o operador confere de
   * onde a moto vai sair. Por isso o palco e conteudo da lista, e nao um
   * portal: quem monta dialogo nesta tela passa por `createPortal`, e o
   * palco nao pode estar nessa lista.
   */
  const palco = trechoDoPalco();
  assert.doesNotMatch(palco, /createPortal/);
  assert.doesNotMatch(palco, /aria-modal/);
  assert.doesNotMatch(palco, /role="dialog"/);

  /*
   * A CABECA FICA, A LISTA ROLA, O PE FICA — e quem rola e a LISTA, nao a
   * calha da doca (20/09/2026, equipe de dez ou mais).
   *
   * A primeira versao grudava o recibo E as faixas de grupo na MESMA calha,
   * os dois em `inset-block-start: 0`. Dois grudados no mesmo topo nao se
   * empilham: o segundo sobe por cima do primeiro, e "JA EM ROTA" ia parar
   * em cima do nome do cliente. Descontar a altura do recibo seria um numero
   * magico que quebra no primeiro nome de duas linhas.
   */
  assert.match(
    folha,
    /\.rd-dock-scroll:has\(> \.rd-stage\) \{[^}]*overflow: hidden;/,
    "a calha da doca voltou a rolar por baixo do palco",
  );
  assert.match(
    regra('[data-ui-version="2"] .rd-chooser-list'),
    /overflow-y: auto/,
    "a lista da equipe parou de rolar por dentro",
  );
  /* E a faixa do grupo gruda no topo DA LISTA: com doze linhas, o rotulo sai
     da tela e o operador escolhe sem saber se a pessoa esta parada ou na rua
     — que e a decisao inteira desta tela. */
  assert.match(
    regra('[data-ui-version="2"] .rd-chooser-band'),
    /position: sticky;\s*inset-block-start: 0;/,
  );
  /*
   * A FAIXA E O MESMO MATERIAL DO PAINEL (21/09/2026).
   *
   * A GARANTIA NUNCA MUDOU: faixa grudada sem fundo deixa o rosto do
   * entregador atravessar o rotulo — medido na bancada, com a lista rolada.
   * O que mudou duas vezes foi COMO cumpri-la, e as duas tentativas erraram
   * por procurar uma COR:
   *
   *   `--ros-surface-raised` era a cor da LINHA, e sumiu dentro do grupo
   *   encaixado quando o grupo inteiro virou essa cor.
   *
   *   `--ros-surface` mede rgb(37, 37, 41) no escuro, entre o vidro do painel
   *   (rgba(23, 23, 25, 0.8)) e a linha (rgb(44, 44, 49)): uma tira MAIS
   *   CLARA que o fundo, de canto vivo, numa coluna onde tudo e arredondado.
   *   Le como caixa sobreposta.
   *
   * A faixa nao esta sobre uma cor — esta sobre o VIDRO, que e translucido e
   * muda com o mapa. Nenhum opaco fixo desaparece ali; o que desaparece e o
   * proprio material.
   */
  const faixa = regra('[data-ui-version="2"] .rd-chooser-band');
  assert.match(
    faixa,
    /background: var\(--ros-glass\);\s*backdrop-filter: blur\(10px\);/,
    "faixa grudada sem o material do painel: ou vaza, ou vira tira clara",
  );
  for (const tinta of ["--ros-surface-raised", "--ros-surface"]) {
    assert.doesNotMatch(
      faixa,
      new RegExp(`background: var\\(${tinta}\\)`),
      `a faixa voltou a ser uma cor opaca (${tinta}) sobre o vidro`,
    );
  }
});

test("o palco devolve a fila sozinho: sem entrega, sem aba, e no Esc", () => {
  const listas = tela.slice(tela.indexOf("const DeliveryLists = memo("));
  /* 1. A entrega pode sair da lista por baixo (outro operador atribui, o
        cliente desiste). Sem esta busca, a escolha subiria para um 409. */
  assert.match(
    listas,
    /const stageDelivery = stage\s*\?\s*\(deliveries\.find/,
  );
  assert.match(listas, /if \(stage && stageDelivery\) \{/);

  /* 2. As abas ficam ACIMA do palco e continuam vivas: clicar "Entregues" e
        continuar vendo "Para quem vai?" era a aba acesa sobre a lista
        coberta. */
  assert.match(
    listas,
    /useEffect\(\(\) => \{\s*setLocalStage\(null\);\s*\}, \[statusFilter\]\)/,
    "trocar de aba deixou de fechar o palco",
  );

  /* 3. Esc volta — e o ouvinte mora no palco, nao no documento: a doca nao e
        modal, e um ouvinte global roubaria o Esc de quem tem um dialogo
        aberto por cima (acerto, entregadores, iFood). */
  const palco = trechoDoPalco();
  assert.match(palco, /if \(event\.key !== "Escape"\) return;/);
  assert.match(palco, /event\.stopPropagation\(\);/);
  assert.doesNotMatch(palco, /document\.addEventListener/);

  /* 4. E o foco vai junto: quem apertou "Atribuir" pelo teclado ficaria com o
        foco num botao que acabou de deixar de existir. */
  assert.match(palco, /palco\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(palco, /tabIndex=\{-1\}/);
});

test("o seletor e uma LISTA, com os grupos nomeados na tela", () => {
  const seletor = tela.slice(
    tela.indexOf("const CourierChooser = memo("),
    tela.indexOf("const DockStage = memo("),
  );
  /*
   * "Disponiveis" e "Ja em rota" existiam so como `title` — texto que so
   * aparece para quem para o ponteiro e espera. A diferenca entre dar um
   * pedido a quem esta parado e empilhar na moto de quem ja saiu e a decisao
   * inteira desta tela; ela nao pode morar num tooltip.
   */
  assert.match(seletor, /t\("delivery\.routes\.groupAvailable"\)/);
  assert.match(seletor, /t\("delivery\.routes\.groupOnRoute"\)/);
  /* E a faixa fala o idioma da casa — rotulo, contagem, linha — em vez de um
     sexto padrao de cabecalho inventado so para este bloco. */
  assert.match(seletor, /className="rd-chooser-band"/);

  /*
   * EQUIPE GRANDE: a busca por nome ou placa, e ela so nasce do setimo nome
   * em diante. "E para pensar em um ambiente com mais de 10 motoboys" — e
   * abaixo disso um campo a mais para quatro nomes e ruido.
   */
  assert.match(seletor, /const equipeGrande = couriers\.length >= EQUIPE_GRANDE;/);
  assert.match(seletor, /foldText\(c\.name\)\.includes\(termo\)/);
  assert.match(seletor, /foldText\(c\.plate\)\.includes\(termo\)/);
  /* A contagem da faixa nao mente com filtro: "N de M", a mesma gramatica da
     fila. Some o numero e o operador acha que a equipe encolheu. */
  assert.match(seletor, /t\("delivery\.routes\.bandCountFiltered"/);

  /* A pendencia de cadastro tem LINHA propria, dentro da coluna do nome: na
     pilula antiga a borda de cima dela virava um risco atravessando o nome. */
  const identidade = seletor.slice(seletor.indexOf('className="rd-chooser-id"'));
  assert.match(identidade, /className="rd-pay-chip"/);
  assert.match(
    regra('[data-ui-version="2"] .rd-chooser-id'),
    /flex-direction: column/,
    "a coluna do nome voltou a deitar, e com ela a etiqueta volta para o lado",
  );
  /* E a linha inteira e o alvo, nao uma pilula de 84px no meio de outras. */
  assert.match(regra('[data-ui-version="2"] .rd-chooser-opt'), /inline-size: 100%/);
  assert.match(regra('[data-ui-version="2"] .rd-chooser'), /flex-direction: column/);
});

test("o recibo do pedido fala a lingua da tela de Conta", () => {
  /*
   * O dono: "esse card precisa ser mais trabalhado ... as informacoes
   * importantes faceis de ver! ... a tela de contas, eu acertei em cheio o
   * design, e as animacoes dela ... eu quero naquele estilo".
   *
   * Entao o estilo tem de SAIR DE LA, e nao de quem escreve este arquivo.
   * Cada assercao abaixo casa uma decisao de `.bil-rc` (billing-v2.css) com a
   * sua copia aqui — se a Conta mudar de lingua, este contrato e onde a
   * divergencia aparece.
   */
  const palco = trechoDoPalco();
  const rc = regra('[data-ui-version="2"] .rd-stage-rc');

  /* 1. NASCE DE ONDE A MAO ESTAVA, como o recibo nasce do tiquete tocado. */
  assert.match(
    palco,
    /useLayoutEffect\(\(\) => \{\s*if \(palco\.current\) applyPressOrigin\(palco\.current\);/,
    "o recibo voltou a nascer do centro em vez do ponto do toque",
  );
  assert.match(
    rc,
    /transform-origin: var\(--ros-origin-x, 50%\) var\(--ros-origin-y, 50%\)/,
  );
  assert.match(rc, /animation: rd-stage-rc-in var\(--ros-duration-spring\)/);

  /* 2. A COLUNA DE ESTADO NA BORDA DE INICIO, e a superficie elevada. */
  assert.match(rc, /border-inline-start: 0\.25rem solid var\(--rd-tone\)/);
  assert.match(rc, /background: var\(--ros-surface-raised\)/);
  assert.match(rc, /box-shadow: var\(--ros-shadow-md\)/);

  /* 3. UM SALTO DE HIERARQUIA: titulo em fonte de DISPLAY. */
  assert.match(
    regra('[data-ui-version="2"] .rd-stage-who'),
    /font-family: var\(--ros-font-display\)/,
    "o nome do cliente voltou a ser um texto de lista",
  );

  /* 4. OS FATOS EM PONTOS MEDIOS, com o separador no `::after` de quem vem
        ANTES: um fato que o servidor nao mandou nao deixa um "·" solto, e o
        separador nunca pode ABRIR uma linha. Ele morava no `::before` do
        vizinho, e com `flex-wrap: wrap` a segunda linha comecava com o ponto
        toda vez que o bairro era comprido — o que, num painel de 348px, era
        quase sempre. */
  assert.match(
    folha,
    /\.rd-stage-meta > span:not\(:last-child\)::after \{\s*content: "·";/,
  );
  /* E a linha de metadados NAO QUEBRA: ela apara. Dois renques aqui
     empurrariam o dinheiro e a barra, e a MESMA entrega mediria alturas
     diferentes conforme o nome do bairro — que e exatamente a regua desigual
     que esta tela ja pagou para corrigir uma vez. */
  assert.match(
    regra('[data-ui-version="2"] .rd-stage-meta'),
    /flex-wrap: nowrap;/,
  );
  assert.match(
    regra('[data-ui-version="2"] .rd-stage-meta > span:nth-child(2)'),
    /text-overflow: ellipsis;/,
  );

  /* 5. UMA BARRA DE DADO REAL QUE ANDA, e pelo MESMO limite do cartao da
        fila: duas contas para a mesma espera dariam um cartao em perigo com
        um palco sereno por cima dele. */
  assert.match(palco, /esperandoMin >= PENDING_LONG_WAIT_MINUTES/);
  assert.match(
    regra('[data-ui-version="2"] .rd-stage-track > i'),
    /transition: inline-size var\(--ros-duration-context\)/,
    "a barra parou de andar: ela vira um desenho parado",
  );
  assert.match(
    folha,
    /\.rd-stage-rc\[data-wait="long"\] \{\s*--rd-tone: var\(--ros-danger\);/,
    "a espera longa voltou a tingir so um pedaco do recibo",
  );

  /* 6. E O PALCO NAO ANIMA A SI MESMO: duas molas sobre os mesmos pixels no
        mesmo quadro leem como tremor. Quem tem mola e o recibo (do toque) e
        a lista (em cascata). */
  assert.doesNotMatch(
    regra('[data-ui-version="2"] .rd-stage'),
    /animation: rd-stage-in var\(--ros-duration-spring\)/,
    "o palco voltou a disputar a mola com o recibo que ele contem",
  );
});

test("a linha carrega a PESSOA, e a cor dela e a do mapa", () => {
  /*
   * O dono: "o modo que fica os disponiveis ... ta muito padrao ... 'cara de
   * IA'". Eram quatro retangulos identicos com um circulo de iniciais e um
   * nome. Escolher entregador e uma COMPARACAO — quem esta parado, quem ja
   * leva tres, de quem eu tenho sinal — e nada disso estava na tela, embora
   * o servidor ja mandasse tudo.
   */
  const linha = tela.slice(
    tela.indexOf("const CourierOption = memo("),
    tela.indexOf("const DockStage = memo("),
  );
  assert.ok(linha.length > 0, "a linha da escolha sumiu");

  /* 1. A COR E A MESMA DO MAPA, e ela desce pela tela inteira em vez de
        nascer de uma segunda tabela que divergiria na troca de tema. */
  assert.match(tela, /courierColor=\{courierColor\}/);
  assert.match(linha, /"--rd-tone": tomDaPessoa/);
  /* 1b. E O AVISO VENCE A IDENTIDADE: estilo em linha ganha de qualquer
         regra da folha, entao a cor da pessoa NAO pode ser estampada quando
         ha retorno vencido — senao a folha nunca consegue pintar de perigo a
         unica linha que muda a decisao de empilhar mais uma entrega. */
  assert.match(
    linha,
    /report\?\.kind === "returnLate" \? null : color/,
    "a cor da pessoa voltou a abafar o aviso de retorno vencido",
  );
  assert.match(
    folha,
    /\.rd-chooser-opt\[data-report="returnLate"\] \{\s*--rd-tone: var\(--ros-danger\);/,
  );

  /* 2. O ROSTO, com as iniciais por baixo (o contrato da foto cobre a ordem). */
  assert.match(linha, /className="rd-chooser-face"/);
  assert.match(linha, /courier\.photoUrl && \(/);

  /* 3. O VEICULO E O DESENHO DA CASA, importado — nao um segundo desenho que
        diverge no primeiro retoque que so um dos dois recebe. */
  assert.match(
    tela,
    /import \{ CourierVehicleGlyph \} from "\.\/CourierVehicleGlyph";/,
  );
  assert.match(linha, /<CourierVehicleGlyph vehicle=\{courier\.vehicle\} \/>/);

  /*
   * 4. UMA REGUA SO, e uma segunda linha so.
   *
   * FOTO DO DONO, 20/09/2026: "veja que os espacamento entre cada card de
   * motoboy ali esta um diferente do outro". O vao era o MESMO em todas as
   * linhas (4px, medido); o que variava era a ALTURA — 77px em quem nao tem
   * regua de pagamento (a etiqueta abria uma terceira linha) e 68px em quem
   * tem nome comprido (ele quebrava em duas), contra 56px do caso comum. Numa
   * lista de COMPARACAO, altura desigual le como espacamento desigual.
   *
   * As tres causas estao presas aqui. Uma delas volta e a coluna desalinha de
   * novo, em silencio.
   */
  assert.match(
    regra('[data-ui-version="2"] .rd-chooser-opt'),
    /min-block-size: 3\.5rem/,
    "a linha perdeu a regua: cada altura de conteudo vira uma altura de linha",
  );
  assert.match(
    regra('[data-ui-version="2"] .rd-chooser-id > strong'),
    /white-space: nowrap;\s*text-overflow: ellipsis/,
    "o nome voltou a poder quebrar em duas linhas",
  );
  assert.match(
    regra('[data-ui-version="2"] .rd-chooser-id > .rd-pay-chip'),
    /line-height: 1/,
    "sem entrelinha presa, a etiqueta vira a regua da linha (medido: 56,73 contra 56)",
  );
  /* E a segunda linha e UMA: ou a pendencia, ou o sinal — nunca as duas, que
     era o que abria a terceira. A pendencia vence porque "nao sei quanto
     pagar esta pessoa" e uma decisao que ainda da para tomar; "vi ela ha
     11 h" e so contexto. */
  assert.match(linha, /const semRegua = courierPayReady\(courier\) === false;/);
  assert.match(
    linha,
    /const sinal = semRegua \? null : \(seenText \?\? courier\.plate \?\? null\);/,
  );
  assert.match(linha, /\{semRegua \? \(/);

  /* E o "ao vivo" virou um ponto NO ROSTO — presenca mora onde a pessoa mora,
     e e o que libera a segunda linha para dizer outra coisa. */
  assert.match(linha, /className="rd-chooser-live"/);
  assert.match(
    regra('[data-ui-version="2"] .rd-chooser-live'),
    /animation: rd-chooser-pulse/,
  );

  /* 5. A CARGA E FISICA, e zero nao desenha nada: a ausencia e a resposta, e
        e ela que faz "quem esta livre" saltar na varredura da coluna. */
  assert.match(linha, /courier\.activeCount > 0 && \(/);
  assert.match(linha, /className="rd-chooser-load"/);
  assert.doesNotMatch(
    linha,
    /activeCount === 0 \?/,
    "desenhar tracos vazios para quem esta livre devolve o ruido que saiu",
  );
});

test("a capsula viva tem duas apresentacoes, e nunca as duas juntas", () => {
  /*
   * REPOUSO so com dinheiro parado: "R$ 0,00 aguardando atribuicao" sobre uma
   * fila vazia era uma linha inteira para dizer o que a fila ja diz com a
   * moto em baixo-relevo.
   *
   * EVENTO no lugar do repouso: a saida que acabou de acontecer toma a
   * capsula pelos 30 segundos dela e devolve o repouso depois.
   */
  const capsula = tela.slice(
    tela.indexOf("{dispatchedCourier && courierLinkOn && canDispatch ? ("),
    tela.indexOf('<div className="rd-dock-scroll">'),
  );
  assert.ok(capsula.length > 0, "a capsula viva sumiu da doca");
  assert.match(capsula, /data-mode="event"/);
  assert.match(capsula, /data-mode="rest"/);
  assert.match(
    capsula,
    /\) : stats && stats\.pendingValueCents > 0 \? \(/,
    "o repouso voltou a nascer com a bancada vazia",
  );
  assert.match(capsula, /\) : null\}/, "os dois modos precisam de uma saida vazia");
  assert.doesNotMatch(
    tela,
    /data-zero=\{stats\.pendingValueCents === 0/,
    "o zero voltou a virar manchete, so que apagada",
  );

  /* E a acao do evento ocupa a linha de baixo: na doca (~348px uteis)
     "Mandar pelo WhatsApp" come 150px, e numa linha so a frase que diz QUEM
     saiu virava "Lucas saiu com…". */
  assert.match(capsula, /className="rd-link-prompt-do"/);
  assert.match(capsula, /compact\n/, "o rotulo longo do reenvio nao cabe na doca");
  assert.match(
    regra('[data-ui-version="2"] .rd-link-prompt-do'),
    /grid-column: 1 \/ -1/,
  );
});


/*
 * ----------------------------------------------------------------------------
 * OS DOIS ATOS QUE NAO ESCOLHEM — 20/09/2026, segunda leva.
 *
 * O DONO, continuando a mesma conversa: "nao so a doca ali ok? mas tambem
 * dentro dela quando vai selecionar motoboy, quando vai despachar como
 * aparece tudo, cada etapa do fluxo na doca".
 *
 * Sobravam duas etapas morando dentro do cartao: DESISTIR (na fila) e LIBERAR
 * SEM O CODIGO (na rua). As duas abriam a segunda linha do cartao e punham
 * ali, em 340px, um campo de ate 200 caracteres, um botao de perigo e um
 * "Voltar" — o campo ficava com largura para umas quinze letras. E a frase
 * que EXPLICA a consequencia de cada uma existia so no `title` do botao, um
 * balao que um tablet de balcao nunca mostra.
 *
 * No palco a pergunta e o titulo, a consequencia e o corpo e o motivo e o pe.
 * ----------------------------------------------------------------------------
 */

test("desistir e liberar tambem sao apresentacoes da doca, e nao formulario no cartao", () => {
  const cartaoPendente = tela.slice(
    tela.indexOf("const DeliveryRow = memo("),
    tela.indexOf("const ActiveRow = memo("),
  );
  const cartaoAtivo = tela.slice(tela.indexOf("const ActiveRow = memo("));
  /*
   * A PROVA E POR AUSENCIA. Enquanto o campo do motivo puder nascer dentro de
   * `.rd-row-more`, ele volta a dividir 340px com dois botoes — e a frase da
   * consequencia volta para o balao que ninguem le no toque.
   */
  assert.doesNotMatch(
    cartaoPendente,
    /className="rd-swap-reason"/,
    "o motivo de desistir voltou para dentro do cartao",
  );
  assert.doesNotMatch(
    cartaoAtivo,
    /className="rd-swap-reason"/,
    "o motivo de liberar voltou para dentro do cartao",
  );
  /* Os cartoes pedem o palco pela MESMA porta das outras etapas. */
  assert.match(cartaoPendente, /onStage\("cancel", d\.id\)/);
  assert.match(cartaoAtivo, /onStage\("waive", d\.id\)/);
  /* E nao mandam mais a acao direto: quem chama o servidor e o palco. */
  assert.doesNotMatch(cartaoPendente, /onCancel\(d\.id/);
  assert.doesNotMatch(cartaoAtivo, /onWaiveCode\(d\.id/);

  /* Os cinco atos da doca moram na MESMA uniao e na MESMA tabela de
     perguntas: um ato sem pergunta abriria um palco com o titulo em branco. */
  assert.match(
    tela,
    /type DockStageKind =\s*\| "assign"\s*\| "swap"\s*\| "dispatch"\s*\| "cancel"\s*\| "waive"|type DockStageKind = "assign" \| "swap" \| "dispatch" \| "cancel" \| "waive"/,
  );
  for (const [ato, chave] of [
    ["cancel", "delivery.routes.stageCancel"],
    ["waive", "delivery.routes.stageWaive"],
  ]) {
    assert.match(tela, new RegExp(`${ato}: "${chave.replace(/\./g, "\\.")}"`));
  }
});

test("o ato que nao escolhe mostra a CONSEQUENCIA no lugar da lista", () => {
  const palco = trechoDoPalco();
  /*
   * As duas frases ja existiam — `cancelTitle` e `codeWaiveTitle` — e moravam
   * no `title` dos botoes. No palco elas sao o corpo, porque nao ha lista: o
   * conteudo do ato e o que vai acontecer.
   */
  assert.match(
    tela,
    /const STAGE_NOTE: Partial<Record<DockStageKind, string>> = \{\s*cancel: "delivery\.routes\.cancelTitle",\s*waive: "delivery\.routes\.codeWaiveTitle",/,
  );
  assert.match(palco, /const aviso = STAGE_NOTE\[kind\] \?\? null;/);
  /* O aviso OCUPA o lugar da lista, e nao se soma a ela: uma lista vazia com
     um campo embaixo faria o palco parecer quebrado. */
  assert.match(
    palco,
    /\{aviso \? \([\s\S]*?className="rd-stage-note"[\s\S]*?\) : kind === "dispatch" \? \(/,
  );
  /*
   * O PALCO COM AVISO MUDA DE POSTURA, e isto e o que impede o buraco voltar.
   *
   * Nos atos que escolhem, o pe fica grudado embaixo porque uma lista rola
   * por tras dele. Aqui nao rola nada, e o pe grudado deixava o aviso sozinho
   * no meio de ~340px de vidro vazio — que le como lista que nao carregou.
   * Sem lista, os tres blocos descem do topo na mesma coluna e a folga sobra
   * embaixo, onde nao separa nada.
   */
  assert.match(
    regra('[data-ui-version="2"] .rd-stage-body:has(> .rd-stage-note)'),
    /flex: 0 0 auto;/,
  );
  assert.match(
    regra(
      '[data-ui-version="2"] .rd-stage:has(.rd-stage-note) .rd-stage-foot',
    ),
    /border-block-start: 0;/,
  );
  /* E O BOTAO NUNCA E DECEPADO: numa doca curta a calha esta em
     `overflow: hidden`, entao quem rola passa a ser o palco. Os 2px de
     respiro do anel de foco saem junto — sem linha de lista eles so deixavam
     o corpo 4px mais largo que o palco, e isso virava barra horizontal. */
  assert.match(
    regra('[data-ui-version="2"] .rd-stage:has(.rd-stage-note)'),
    /overflow-y: auto;/,
  );
  assert.match(
    regra('[data-ui-version="2"] .rd-stage-body:has(> .rd-stage-note)'),
    /padding: 0;\s*margin: 0;/,
  );
  /* E o palco inteiro veste o tom do ATO, nao o do estado do pedido: com o
     dedo sobre o botao, a pergunta que importa e o que voce esta prestes a
     fazer. A regra vem DEPOIS das de estado, senao perde por ordem. */
  assert.ok(
    folha.indexOf('.rd-stage[data-kind="cancel"]') >
      folha.indexOf('.rd-stage[data-status="DELIVERED"]'),
    "o tom do ato perdeu para o tom do estado por ordem de folha",
  );
  /*
   * E OS DOIS ATOS NAO PESAM IGUAL, entao nao vestem a mesma cor.
   *
   * DESISTIR DESTROI: a entrega sai da fila, o cliente nao recebe, e se a
   * conta ja tinha dinheiro ele precisa voltar. Nao ha desfazer.
   *
   * LIBERAR NAO DESTROI NADA: a entrega CONTINUA, e o que muda e que ela
   * passa sem a prova de que o motoboy chegou na porta, com o nome de quem
   * liberou no registro. E excecao autorizada, nao perda.
   *
   * Um vermelho que aparece nos dois deixa de querer dizer "isto nao tem
   * volta". Guardado para o caso em que nao tem, ele volta a dizer.
   */
  assert.match(
    regra('[data-ui-version="2"] .rd-stage[data-kind="cancel"]'),
    /--rd-tone: var\(--ros-danger\);/,
  );
  assert.match(
    regra('[data-ui-version="2"] .rd-stage[data-kind="waive"]'),
    /--rd-tone: var\(--ros-warning\);/,
  );
  /* E o botao do cartao que abre este palco carrega o MESMO ambar: liberar
     nao pode ser vermelho num lugar e ambar no outro. */
  assert.match(
    regra('[data-ui-version="2"] .rd-btn-waive'),
    /border-color: var\(--ros-warning\);/,
  );
});

test("o motivo continua obrigatorio, com o minimo do servidor, e no pe do palco", () => {
  const palco = trechoDoPalco();
  /*
   * O MINIMO E O DO SERVIDOR (3 a 200). Pedir menos aqui so empurraria a
   * recusa para depois do toque — o campo mudou de lugar, a regra nao.
   */
  assert.match(palco, /const giveReady = giveReason\.trim\(\)\.length >= 3;/);
  assert.match(palco, /const waiveReady = waiveReason\.trim\(\)\.length >= 3;/);
  /* Os tres motivos do palco usam o MESMO campo: trocar, desistir e liberar
     pedem a mesma coisa, e pedir de tres maneiras obrigaria o operador a
     aprender as tres. */
  assert.equal((tela.match(/className="rd-swap-reason"/g) ?? []).length, 3);
  assert.equal(
    (palco.match(/className="rd-swap-reason"/g) ?? []).length,
    3,
    "algum motivo saiu do palco",
  );
  for (const [pronto, acao, rotulo] of [
    ["giveReady", "onCancel", "delivery.routes.cancelConfirm"],
    ["waiveReady", "onWaiveCode", "delivery.routes.codeWaiveConfirm"],
  ]) {
    /* Sem motivo nao ha botao: o campo vazio nao vira 422 depois do toque. */
    assert.match(palco, new RegExp(`disabled=\\{busy \\|\\| !${pronto}\\}`));
    assert.match(
      palco,
      new RegExp(`if \\(!${pronto}\\) return;\\s*${acao}\\(d\\.id, \\w+\\.trim\\(\\)\\);`),
    );
    assert.match(palco, new RegExp(`t\\("${rotulo.replace(/\./g, "\\.")}"\\)`));
  }
  /* O botao dos dois e o MESMO, e a cor e que separa: no pe do palco, que e
     sempre o mesmo lugar da tela, so o tom distingue um ato do outro. Com a
     cor cravada no nome da classe seriam duas classes divergindo na primeira
     troca de tema. */
  assert.equal(
    (palco.match(/className="rd-btn rd-btn-confirm"/g) ?? []).length,
    2,
  );
  assert.match(
    regra('[data-ui-version="2"] .rd-stage-foot .rd-btn-confirm'),
    /border-color: var\(--rd-tone\);/,
  );
  /* E confirmar FECHA o palco: a fila volta como estava. */
  assert.equal(
    (palco.match(/\.trim\(\)\);\s*onClose\(\);/g) ?? []).length,
    2,
  );
});

test("a regua da fila so vale para quem esta na fila", () => {
  const palco = trechoDoPalco();
  /*
   * A BARRA MEDE `placedAt` CONTRA O LIMITE DA FILA, e so isso: o mesmo
   * `PENDING_LONG_WAIT_MINUTES` que pinta o cartao pendente de perigo e
   * acende o anel no pino do mapa.
   *
   * Nos palcos que abrem sobre uma entrega JA NA RUA (trocar, liberar,
   * despachar) ela mentia por construcao: toda entrega com mais de 15 minutos
   * de idade — ou seja, praticamente toda que ja saiu — aparecia com a barra
   * cheia e o recibo inteiro em vermelho dizendo "esperando ha muito" sobre
   * um pedido que esta chegando ao cliente. Uma barra sempre cheia nao
   * informa nada, e um vermelho que aparece sempre deixa de querer dizer
   * perigo.
   *
   * `DeliveryRow` so existe para PENDING, e e so ali que ele pinta
   * `data-waiting="long"`. O palco le a MESMA fronteira.
   */
  assert.match(palco, /const naFila = d\.status === "PENDING";/);
  assert.match(
    palco,
    /const esperaLonga =\s*naFila &&/,
    "o tom de perigo do recibo voltou a valer fora da fila",
  );
  assert.match(
    palco,
    /\{naFila && \(\s*<div className="rd-stage-wait">/,
    "a barra da fila voltou a aparecer em entrega que ja saiu",
  );
});
