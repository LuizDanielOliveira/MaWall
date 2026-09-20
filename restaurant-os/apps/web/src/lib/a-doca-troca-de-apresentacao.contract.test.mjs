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
  assert.match(
    regra('[data-ui-version="2"] .rd-chooser-band'),
    /background: var\(--ros-surface-raised\)/,
    "faixa grudada sem fundo deixa o nome do entregador atravessar o rotulo",
  );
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

  /* 4. OS FATOS EM PONTOS MEDIOS, com o separador no `::before` do vizinho —
        um fato que o servidor nao mandou nao deixa um "·" solto na frente. */
  assert.match(
    folha,
    /\.rd-stage-meta > span \+ span::before \{\s*content: "·";/,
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
