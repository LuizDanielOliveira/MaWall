import assert from "node:assert/strict";
import { readFileSync } from "../../../../scripts/lib/read-contract-source.mjs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * A CENTRAL DE ENTREGAS PARA DE FALHAR EM SILENCIO (17/09/2026).
 *
 * Dois defeitos que se sustentavam um ao outro.
 *
 * 1. O botao "Trocar" da linha chamava `POST /delivery/:id/assign`. E `assign`
 *    RECUSA com 409 `DELIVERY_REASSIGN_REQUIRED` justamente quando a entrega ja
 *    tem OUTRO entregador — que e o unico estado em que o botao aparece
 *    (`canReassign = canAssign && d.status === "ASSIGNED"`). O controle era
 *    oferecido exatamente onde nao podia funcionar.
 *
 * 2. As cinco mutacoes da tela nasceram SEM `onError`. Entao a recusa acima —
 *    e a de despachar, e a de baixar, e a falta de permissao — nao chegava a
 *    lugar nenhum. O operador tocava, o botao voltava ao normal, e nada era
 *    dito. Um defeito escondia o outro: a troca nunca funcionava e ninguem
 *    conseguia descobrir por que.
 *
 * A rota certa (`/reassign`, com motivo e `If-Match`) sempre existiu no
 * servidor, com a justificativa escrita no controlador. O que faltava do lado
 * do navegador era o cliente — e a `version`, que o servidor SEMPRE mandou e o
 * tipo do cliente descartava.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const raiz = join(lib, "..", "..", "..", "..");
const ler = (...partes) =>
  readFileSync(join(...partes), "utf8").replace(/\r\n/g, "\n");
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");

const tela = semComentarios(
  ler(lib, "..", "components", "delivery", "RoutesDeliveries.tsx"),
);
// O modal de acerto saiu da tela para um chunk proprio (Entregas V3 5.4):
// as mesmas perguntas, feitas ao arquivo dele.
const modalAcerto = semComentarios(
  ler(lib, "..", "components", "delivery", "DeliverySettlementModal.tsx"),
);
const telaDaCentral = tela;
const clienteApi = semComentarios(ler(lib, "api.ts"));
const folha = ler(lib, "..", "components", "delivery", "delivery-v2.css");
const controlador = ler(
  raiz,
  "services",
  "api",
  "src",
  "delivery",
  "delivery.controller.ts",
);
const servico = ler(
  raiz,
  "services",
  "api",
  "src",
  "delivery",
  "delivery.service.ts",
);
const dto = ler(raiz, "services", "api", "src", "delivery", "delivery.dto.ts");
const portao = ler(raiz, "scripts", "check-web-browser-quality.mjs");
/*
 * Nucleo + parte `delivery`: desde 27/09/2026 os ramos de `delivery` que so a
 * Central le (routes, settlement, dock...) moram em
 * `parts/<locale>.delivery.ts`. O texto e o mesmo de antes, em dois arquivos
 * — inclusive para as AUSENCIAS que este contrato afirma.
 */
const catalogoDaCentral = (idioma) =>
  [
    ler(lib, "..", "i18n", "locales", `${idioma}.ts`),
    ler(lib, "..", "i18n", "locales", "parts", `${idioma}.delivery.ts`),
  ].join("\n");
const ptBR = catalogoDaCentral("pt-BR");
const enUS = catalogoDaCentral("en-US");

/* ------------------------ nenhuma recusa em silencio -------------------- */

test("toda mutacao da Central tem onError", () => {
  /*
   * Contado, nao listado: uma mutacao NOVA sem `onError` reprova aqui sem
   * ninguem precisar lembrar de acrescenta-la a uma lista.
   */
  const mutacoes = tela.match(/useMutation\(\{/g) ?? [];
  const comErro = tela.match(/onError:/g) ?? [];
  /*
   * A emissao do link do entregador (18/09/2026) e uma mutacao que mora em
   * `courier-link.ts` — o MESMO botao serve o dock e a ficha, entao ela nao
   * podia ser escrita duas vezes. A tela entrega o `onError` dela na chamada
   * do hook, e por isso o hook conta como mutacao aqui: sem isto, uma emissao
   * de link que falha calada passaria pelo contador.
   */
  const delegadas = tela.match(/useCourierLinkSender\(\{/g) ?? [];
  assert.ok(mutacoes.length >= 7, `so ${mutacoes.length} mutacoes encontradas`);
  assert.equal(
    comErro.length,
    mutacoes.length + delegadas.length,
    `${mutacoes.length} mutacoes e ${comErro.length} onError: alguma volta a falhar calada`,
  );
  const linkSender = ler(
    lib,
    "..",
    "components",
    "delivery",
    "courier-link.ts",
  );
  assert.match(
    linkSender,
    /useMutation\(\{[\s\S]*?onError,/,
    "o hook do link precisa repassar o onError que a tela lhe deu",
  );
});

test("o erro vira frase de operador, nunca error.message", () => {
  assert.match(
    tela,
    /const failed = \(fallbackKey: string\) => \(error: unknown\) => \{\s*toast\.danger\(operatorErrorMessage\(error, t, t\(fallbackKey\)\)\);/,
  );
  assert.doesNotMatch(
    tela,
    /toast\.danger\(\s*(?:String\()?error/,
    "mandar o erro cru para a tela devolve 'Erro HTTP 409 em /delivery/...' ao operador",
  );
});

test("a recusa de permissao e ApiError, para poder ser traduzida", () => {
  /*
   * `new Error("FORBIDDEN")` nao passa por `operatorErrorMessage` — ele so
   * entende `ApiError` — e cairia no texto de reserva, dizendo "nao deu" onde a
   * resposta certa e "seu perfil nao pode fazer isso".
   */
  assert.match(
    tela,
    /throw new ApiError\("forbidden", 403, \{ code: "FORBIDDEN" \}\)/,
  );
  assert.doesNotMatch(tela, /throw new Error\("FORBIDDEN"\)/);
});

/* -------------------------- a troca que funciona ------------------------ */

test("o servidor recusa `assign` numa entrega ja atribuida a outro", () => {
  /*
   * Esta assercao guarda a PREMISSA do conserto. Se um dia `assign` passar a
   * aceitar a troca, o caminho novo continua correto mas deixa de ser
   * necessario — e alguem precisa saber disso por aqui, nao pelo balcao.
   */
  const bloco = servico.slice(
    servico.indexOf("async assign("),
    servico.indexOf("async reassign("),
  );
  assert.match(bloco, /code: 'DELIVERY_REASSIGN_REQUIRED'/);
  assert.match(bloco, /Use a troca explícita, com motivo e a versão atual/);
});

test("a tela chama a troca explicita, com motivo e versao", () => {
  assert.match(tela, /onReassign=\{onReassign\}/);
  assert.doesNotMatch(
    tela,
    /onReassign=\{onAssign\}/,
    "voltar a apontar a troca para `assign` reintroduz o 409 silencioso",
  );
  assert.match(
    tela,
    /api\.deliveryReassign\(\s*token as string,\s*v\.id,\s*\{ courierId: v\.courierId, reason: v\.reason \},\s*v\.version,/,
  );
  /* A chamada quebra em linhas dentro do cartao (17/09/2026, "o mapa e a
     tela"): o que se afirma sao os QUATRO argumentos, nesta ordem. */
  assert.match(
    tela,
    /onReassign\(\s*d\.id,\s*swapCourierId,\s*swapReason\.trim\(\),\s*d\.version,?\s*\)/,
  );
});

test("o motivo e exigido no cliente com o mesmo minimo do servidor", () => {
  assert.match(dto, /class ReassignDeliveryDto[\s\S]{0,200}@MinLength\(3\)/);
  assert.match(tela, /swapReason\.trim\(\)\.length >= 3/);
  assert.match(
    tela,
    /disabled=\{busy \|\| !swapReady\}/,
    "sem trava no botao, a recusa do servidor so apareceria depois do toque",
  );
});

test("o cliente manda If-Match, e o tipo carrega a versao", () => {
  assert.match(
    clienteApi,
    /deliveryReassign\([\s\S]{0,400}headers: \{ "If-Match": String\(version\) \}/,
  );
  assert.match(
    clienteApi,
    /export type DeliveryDto = \{\s*id: string;\s*version: number;/,
    "sem `version` no tipo, nenhum codigo do navegador pode montar o If-Match",
  );
  assert.match(controlador, /@Post\(':id\/reassign'\)/);
  assert.match(controlador, /this\.deliveryVersion\(ifMatch, true\)!/);
});

test("tirar o entregador existe no servidor E na tela", () => {
  assert.match(controlador, /@Post\(':id\/unassign'\)/);
  assert.match(clienteApi, /deliveryUnassign\(token: string, id: string\)/);
  assert.match(clienteApi, /`\/delivery\/\$\{id\}\/unassign`/);
  assert.match(tela, /onClick=\{\(\) => onUnassign\(d\.id\)\}/);
});

/* ------------------------------ o que se ve ----------------------------- */

test("o erro da baixa anterior nao recebe a proxima entrega", () => {
  /*
   * `deliverMut.error` sobrevive ao fechamento do modal — no react-query o
   * resultado so cai em `reset()` ou numa nova `mutate()`, e esta tela nunca
   * desmonta. Sem o reset, abrir o acerto da entrega B mostrava a tarja
   * vermelha da falha da entrega A: um erro de DINHEIRO sobre uma entrega em
   * que ninguem tinha tocado.
   */
  assert.match(tela, /const \{ reset: resetSettlementError \} = deliverMut;/);
  assert.match(
    tela,
    /const openSettlement = useCallback\(\s*\(id: string\) => \{\s*resetSettlementError\(\);/,
  );
  assert.match(
    tela,
    /const closeSettlement = useCallback\(\(\) => \{\s*resetSettlementError\(\);/,
  );
  assert.match(tela, /onDeliver=\{openSettlement\}/);
  assert.doesNotMatch(
    tela,
    /onDeliver=\{setSettlementId\}/,
    "abrir o acerto direto no setState devolve o erro velho",
  );
});

test("o campo de motivo respeita o piso de toque da Central", () => {
  const bloco = folha.slice(
    folha.indexOf('[data-ui-version="2"] .rd-btn,'),
    folha.indexOf('[data-ui-version="2"] .rd-swap-reason {'),
  );
  assert.match(bloco, /\.rd-swap-reason,/);
  // O piso passou a ler `--rd-action-h` (19/09/2026): a doca ganhou a regua
  // que a Cozinha tem desde a rodada dos alvos de toque. O teste cobra a
  // FONTE aqui e o VALOR logo abaixo — o piso de 44px continua cobrado.
  assert.match(bloco, /min-block-size: var\(--rd-action-h\);/);
  const regua = folha.match(/--rd-action-h: ([\d.]+)rem;/);
  assert.ok(regua, "a doca perdeu a regua de acao");
  assert.ok(Number(regua[1]) * 16 >= 44);
});

test("os dois catalogos dizem o que falhou, nos dois idiomas", () => {
  const chaves = [
    "assignError",
    "reassignError",
    "unassignError",
    "dispatchError",
    "returnError",
    "optimizeError",
    "reassignConfirm",
    "reassignReason",
    "unassign",
  ];
  const codigos = [
    "DELIVERY_REASSIGN_REQUIRED",
    "DELIVERY_REASSIGN_INVALID_STATE",
    "DELIVERY_VERSION_MISMATCH",
    "DELIVERY_PARTNER_DRIVER_LIVE",
  ];
  for (const [idioma, catalogo] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const chave of chaves) {
      assert.ok(
        new RegExp(`\\b${chave}:`).test(catalogo),
        `${idioma} perdeu delivery.routes.${chave}`,
      );
    }
    for (const codigo of codigos) {
      assert.ok(
        catalogo.includes(`${codigo}:`),
        `${idioma} perdeu operatorErrors.codes.${codigo}`,
      );
    }
  }
});

/* ------------------------- o portao ve os controles --------------------- */

test("o fixture do portao tem uma entrega ATRIBUIDA e versao em todas", () => {
  /*
   * "Trocar", "Tirar" e o campo de motivo so existem no estado ASSIGNED. Sem
   * uma entrega nesse estado, os tres controles novos nao apareciam em nenhum
   * dos 12 recortes gravados — e podiam quebrar inteiros sem mover um byte da
   * assinatura. `version` faltando mandaria `If-Match: undefined`.
   */
  const inicio = portao.indexOf('"/api/delivery/overview": {');
  const lista = portao.indexOf("deliveries: [", inicio);
  const bloco = portao.slice(lista, portao.indexOf("stats: {", lista));
  const entregas = bloco.match(/id: "quality-delivery-\d+"/g) ?? [];
  const versoes = bloco.match(/\n\s+version: \d+,/g) ?? [];
  assert.ok(entregas.length >= 2, "o fixture voltou a ter uma entrega so");
  assert.equal(
    versoes.length,
    entregas.length,
    "toda entrega do fixture precisa de `version`",
  );
  assert.match(bloco, /status: "ASSIGNED"/);
  assert.match(
    portao.slice(lista, lista + 12_000),
    /assigned: 1,/,
    "a contagem do topo tem de acompanhar a entrega nova",
  );
});

/* --------------------- a baixa cobra o que falta ------------------------ */

/*
 * A BAIXA COBRAVA O TOTAL CHEIO (17/09/2026).
 *
 * O modal de acerto prefixava o valor recebido com `delivery.totalCents` — o
 * total BRUTO do pedido — calculava o troco contra ele e DESABILITAVA o botao
 * de confirmar enquanto o valor digitado fosse menor. O operador literalmente
 * nao conseguia digitar o que era devido.
 *
 * Conta de R$ 120,00 com R$ 50,00 ja pagos no Pix: a tela manda cobrar
 * R$ 120,00; o servidor, que rele a conta sob trava, registra R$ 70,00 e
 * devolve R$ 50,00 de "troco". A gaveta espera `abertura + soma dos
 * pagamentos` e nunca subtrai troco — o caixa fecha com R$ 50,00 de sobra
 * inexplicada, e o unico registro que a explica e um troco que ninguem
 * devolveu. Quem pagou duas vezes foi o cliente.
 */

test("o modal de acerto pede o RESTANTE, nunca o total do pedido", () => {
  const modal = modalAcerto.slice(
    modalAcerto.indexOf("function DeliverySettlementModal("),
  );
  assert.ok(modal.length > 0, "o modal de acerto sumiu do arquivo");

  assert.match(
    modal,
    /const dueCents = delivery\.bill\?\.remainingCents \?\? delivery\.totalCents;/,
  );
  assert.match(modal, /useState\(\(\) => brl\(dueCents\)\)/);
  assert.match(modal, /Math\.max\(0, tenderedCents - dueCents\)/);
  assert.match(modal, /tenderedCents === null \|\| tenderedCents < dueCents/);

  /*
   * Nenhum uso de `delivery.totalCents` como VALOR A COBRAR sobrou. O unico
   * lugar em que o total ainda aparece e a linha "conta de X, Y ja pago", e
   * la ele vem de `delivery.bill.totalCents` — o total da CONTA, que pode
   * divergir do total do pedido por desconto ou taxa de servico.
   */
  assert.doesNotMatch(
    modal,
    /tenderedCents: delivery\.totalCents/,
    "o metodo nao-dinheiro voltou a mandar o total cheio",
  );
  assert.doesNotMatch(
    modal,
    /brl\(delivery\.totalCents\)/,
    "o numero grande do acerto voltou a ser o total do pedido",
  );
});

test("o servidor manda o estado de pagamento da conta, e nunca zero inventado", () => {
  const servicoDelivery = ler(
    raiz,
    "services",
    "api",
    "src",
    "delivery",
    "delivery.service.ts",
  );
  /*
   * O select do pedido cresceu em 26/09/2026: alem da conta, a corrida
   * (`runs[]`) le `origin` e `channelLink.prepaid` para nao cobrar na porta o
   * que o marketplace ja recebeu. O pino continua exigindo a CONTA com os dois
   * numeros — e o que o DTO precisa para "quanto falta" — e deixa de exigir
   * que ela seja a unica chave do select.
   */
  assert.match(
    servicoDelivery,
    /order: \{\s*select: \{\s*bill: \{ select: \{ totalCents: true, paidCents: true \} \},/,
    "sem a conta no select, o DTO nao tem como saber quanto falta",
  );
  assert.match(
    servicoDelivery,
    /bill: d\.order\?\.bill\s*\?\s*\{[\s\S]{0,260}remainingCents: Math\.max\(\s*0,\s*d\.order\.bill\.totalCents - d\.order\.bill\.paidCents,\s*\),\s*\}\s*: null,/,
    "entrega sem conta tem de devolver null: 'nao sei' e 'nao falta nada' sao respostas diferentes",
  );
  assert.match(
    clienteApi,
    /bill: \{\s*totalCents: number;\s*paidCents: number;\s*remainingCents: number;\s*\} \| null;/,
  );
});

test("o fixture do portao carrega o estado de pagamento de cada entrega", () => {
  const inicio = portao.indexOf('"/api/delivery/overview": {');
  const lista = portao.indexOf("deliveries: [", inicio);
  const bloco = portao.slice(lista, portao.indexOf("stats: {", lista));
  const entregas = bloco.match(/id: "quality-delivery-\d+"/g) ?? [];
  const contas = bloco.match(/\n\s+bill: \{ totalCents:/g) ?? [];
  assert.equal(
    contas.length,
    entregas.length,
    "toda entrega do fixture precisa do estado de pagamento da conta",
  );
  assert.match(
    bloco,
    /bill: \{ totalCents: 4_250, paidCents: 1_500, remainingCents: 2_750 \}/,
    "o caso PARCIALMENTE PAGO e o que o defeito cobrava errado; sem ele o fixture nao o representa",
  );
});

test("os dois catalogos nomeiam o que se cobra na porta", () => {
  for (const [idioma, catalogo] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const chave of ["due:", "alreadyPaid:"]) {
      assert.ok(
        catalogo.includes(`      ${chave}`),
        `${idioma} perdeu delivery.settlement.${chave.slice(0, -1)}`,
      );
    }
  }
});

/* ------------------------- a tela diz a verdade ------------------------- */

test("o pagamento do entregador chega a uma tela", () => {
  /*
   * O servidor SEMPRE calculou `pay` e SEMPRE o mandou — `courierSummary`
   * devolve `rows` verbatim, sem DTO e sem serializer. O tipo do cliente e que
   * nao declarava a chave, e nenhuma tela lia: o dono configurava a regua de
   * pagamento no formulario e nunca via o resultado. Contava entregas, somava
   * km na mao e multiplicava pela regua que tinha digitado — a planilha que a
   * funcionalidade dizia eliminar.
   */
  const modal = ler(
    lib,
    "..",
    "components",
    "delivery",
    "CourierOperationsModal.tsx",
  );
  /*
   * ESTE TESTE AFIRMAVA O DEFEITO SEGUINTE (reescrito em 18/09/2026).
   *
   * Ele cobrava `{money(row.pay.cents)}` — a chamada do formatador de moeda
   * sem uma unica condicional — e cobrava o motivo dentro de um atributo
   * `title`. Com o entregador sem regua de pagamento o servidor devolve um
   * total no estado `nada`, que nem sequer TEM campo de centavos: `row.pay.
   * cents` era `undefined` e a celula imprimia "R$ 0,00" na mesma linha em
   * que "R$ 0,00 diferenca" quer dizer "tudo bateu". O teste guardava o
   * defeito em vez de pega-lo.
   *
   * A assercao continua existindo, apontada para a verdade nova: a coluna
   * existe, e o valor passa pela porta que trata o caso sem numero. A prova
   * completa vive em `dinheiro-do-entregador-nao-vira-zero.contract.test.mjs`.
   */
  assert.match(
    clienteApi,
    /pay: \{ model: CourierPayModel \} & CourierPayTotal;/,
  );
  assert.match(modal, /delivery\.couriers\.summary\.colPay/);
  assert.match(modal, /<CourierPayAmount\s+pay=\{row\.pay\}/);
  assert.doesNotMatch(
    modal,
    /money\(row\.pay\.cents\)/,
    "a celula voltou a imprimir moeda sobre um total que pode nao ter centavos",
  );
  /*
   * `pendentes` e `motivos` continuam ao lado do valor: um numero sozinho
   * pareceria fechado, e a parte que precisa de decisao humana — "duas
   * entregas sem valor porque falta a regua" — e justamente a que sumiria.
   * Agora eles sao TEXTO na tela; `title` nao abre no toque, e este painel
   * roda em tablet.
   */
  assert.match(modal, /view\.pendentes > 0/);
  assert.doesNotMatch(modal, /title=\{row\.pay\.motivos\.join\(" · "\)\}/);
});

test("'atrasou' mede a promessa, e a folga so decide quem aparece", () => {
  const intel = ler(
    raiz,
    "services",
    "api",
    "src",
    "core-ai",
    "routing",
    "delivery-intel.ts",
  );
  assert.match(intel, /const promise = it\.etaMinutes \?\? fallbackMin;/);
  assert.match(intel, /if \(it\.minutesOut > promise \+ graceMin\)/);
  assert.match(
    intel,
    /overdueMin: Math\.round\(it\.minutesOut - promise\)/,
    "descontar a folga do numero exibido encolhe o atraso que o cliente esta sentindo",
  );
  assert.doesNotMatch(
    intel,
    /overdueMin: Math\.round\(it\.minutesOut - limit\)/,
    "o calculo antigo media contra promessa+folga e a tela rotula isso como 'atrasou'",
  );
});

test("o aviso ao cliente diz o que FALTA, nao o total da rota", () => {
  assert.match(
    tela,
    /delivery\.etaMinutes - delivery\.minutesOut/,
    "`etaMinutes` e o tempo total congelado no despacho",
  );
  assert.match(
    tela,
    /remaining != null && remaining > 0\s*\?\s*t\("delivery\.routes\.noticeEta", \{ count: remaining \}\)\s*: null/,
    "com o prazo estourado o aviso nao pode inventar um numero novo",
  );
  assert.doesNotMatch(
    tela,
    /noticeEta", \{ count: delivery\.etaMinutes \}/,
    "mandar o total cru avisa 'cerca de 25 min' no minuto 20 de uma rota de 25",
  );
});

test("o rotulo do dinheiro parado nao diz que ele esta na rua", () => {
  /*
   * O valor e `pendingValueCents`, somado pelo servidor SO sobre entregas
   * PENDING — sem entregador. O rotulo dizia "a caminho", o conjunto oposto;
   * depois "aguardando saida", que tambem e mais do que o dado: o contador
   * "pendentes" ao lado conta PENDING + ASSIGNED, e a atribuida NAO entra
   * nesta soma. O rotulo diz o que o servidor soma.
   */
  assert.match(ptBR, /statOnTheWay: "aguardando atribuição"/);
  assert.match(enUS, /statOnTheWay: "awaiting assignment"/);
  assert.match(
    servico,
    /pendingValueCents: deliveryDtos\s*\.filter\(\(d\) => d\.status === 'PENDING'\)/,
  );
});

test("a cor do entregador acompanha o tema", () => {
  assert.match(tela, /const themeName = useThemeName\(\);/);
  // Identity/colour behaviour is exercised with real React in
  // courier-colors.behavior.test.mjs; here pin the page's actual wiring.
  assert.match(
    tela,
    /const courierColor = useCourierColors\(\s*data\?\.couriers \?\? EMPTY_COURIERS,\s*themeName,/,
  );
  assert.match(tela, /attributeFilter: \["data-theme"\]/);
});

/*
 * DESISTIR DA ENTREGA (17/09/2026).
 *
 * A tarefa que trouxe `reassign` e `unassign` tinha "cancelar" no titulo e
 * cancelar NAO entrou. A rota existe no servidor desde antes, com permissao
 * propria, e nenhuma tela a chamava — entao uma entrega em PENDING so andava
 * para a FRENTE: atribuir entregador ou chamar o parceiro. Sem entregador, com
 * o cliente desistindo ou com endereco errado, ela ficava na fila do operador
 * para sempre, e a unica saida era mexer no banco.
 */

test("a rota de cancelar existe com permissao PROPRIA, e o cliente a chama", () => {
  assert.match(
    controlador,
    /@RequirePermissions\('delivery\.cancel'\)\s*\n\s*@Post\(':id\/cancel'\)/,
    "a premissa: cancelar nao herda de `delivery.deliver` — baixar e receber por uma venda que aconteceu, cancelar e decidir perder a venda",
  );
  assert.match(
    clienteApi,
    /deliveryCancel\(token: string, id: string, body: \{ reason: string \}\)/,
    "sem funcao no cliente, a rota do servidor e uma porta sem maçaneta",
  );
  assert.match(clienteApi, /`\/delivery\/\$\{id\}\/cancel`/);
});

test("a tela pede a permissao certa e nao engole a recusa", () => {
  assert.match(
    tela,
    /const canCancel = permissions\.includes\("delivery\.cancel"\)/,
    "a tela precisa ler a MESMA chave que o servidor exige",
  );
  const bloco = /const cancelMut = useMutation\(\{[\s\S]*?\n  \}\);/.exec(
    tela,
  )?.[0];
  assert.ok(bloco, "a mutacao de cancelamento sumiu da tela");
  assert.match(
    bloco,
    /requireCurrentPermission\("delivery\.cancel"\)/,
    "a guarda local evita o toque que o servidor recusaria com 403",
  );
  assert.match(
    bloco,
    /onError: failed\("delivery\.routes\.cancelError"\)/,
    [
      "o servidor recusa com codigo quando a entrega ja foi baixada, quando ha",
      "entregador de parceiro em campo e quando a conta mudou — engolir isso",
      "devolveria o operador ao silencio que esta familia de contratos fecha",
    ].join(" "),
  );
});

test("desistir exige motivo, e o minimo e o do servidor", () => {
  assert.match(
    dto,
    /class CancelDeliveryDto[\s\S]*?@MinLength\(3\)[\s\S]*?@MaxLength\(200\)/,
    "a premissa do minimo: o servidor aceita de 3 a 200",
  );
  assert.match(
    tela,
    /const giveReady = giveReason\.trim\(\)\.length >= 3/,
    "pedir menos que o servidor so empurraria a recusa para depois do toque",
  );
  assert.match(
    tela,
    /maxLength=\{200\}[\s\S]*?placeholder=\{t\("delivery\.routes\.cancelReason"\)\}/,
    "o teto tambem e o do servidor",
  );
  assert.match(
    tela,
    /disabled=\{busy \|\| !giveReady\}[\s\S]*?delivery\.routes\.cancelConfirm/,
    "o botao so destrava com motivo utilizavel",
  );
});

test("os dois catalogos dizem as mesmas coisas sobre desistir", () => {
  for (const arquivo of ["pt-BR.ts", "en-US.ts"]) {
    const catalogo = catalogoDaCentral(arquivo.replace(/\.ts$/, ""));
    for (const chave of [
      "cancel:",
      "cancelTitle:",
      "cancelReason:",
      "cancelReasonAria:",
      "cancelConfirm:",
      "cancelBack:",
      "cancelError:",
    ]) {
      assert.ok(
        catalogo.includes(chave),
        `falta \`${chave}\` em ${arquivo} — texto cru numa acao que perde uma venda`,
      );
    }
  }
});

/*
 * COR QUE SIGNIFICA — a Central recebe o design de Mesas (17/09/2026).
 *
 * O dono olhou as telas em producao e disse que so Mesas "parece nova". A
 * diferenca era esta: em Mesas a cor e ESTADO e se propaga (borda, selo,
 * numero, botao) e o movimento usa os tokens do design system; aqui a cor
 * chegava como um ponto de 20 px e o movimento era enfeite. Estes contratos
 * guardam o que o redesenho trouxe e, principalmente, o que ele NAO pode
 * trazer de volta: dado inventado e escrita por quadro no mapa.
 */

const mapa = semComentarios(
  ler(lib, "..", "components", "delivery", "MapboxDeliveryMap.tsx"),
);
const geoSim = ler(lib, "..", "components", "delivery", "geo-sim.ts");
const triagem = ler(lib, "..", "components", "delivery", "delivery-triage.js");
const triagemTipos = ler(
  lib,
  "..",
  "components",
  "delivery",
  "delivery-triage.d.ts",
);
const linhaPendente = tela.slice(
  tela.indexOf("const DeliveryRow = memo("),
  tela.indexOf("const ActiveRow = memo("),
);
const listas = tela.slice(
  tela.indexOf("const DeliveryLists = memo("),
  tela.indexOf("const CourierChooser = memo("),
);

test("a linha pendente recebe o relogio, e a espera vem de placedAt", () => {
  assert.ok(linhaPendente.length > 0, "a linha pendente sumiu do arquivo");
  /*
   * O tom "late" do cronometro da linha ativa deriva de `simulationArrived`,
   * que roda no MESMO relogio simulado do ETA — o entregador simulado chega
   * sempre na hora, entao "late" nunca acende. A espera longa da pendente
   * tem de nascer de `placedAt`, dado real do servidor, e de nada mais.
   */
  assert.match(linhaPendente, /clock: LiveClock;/);
  /*
   * A LINHA ASSINA O RELOGIO PELA PROJECAO (Beta.8, #420). O tique continua
   * chegando por `clock.subscribe`, mas `projectLiveClock` so entrega um
   * instante novo quando o minuto de espera (ou o agendamento) muda: a linha
   * deixa de re-renderizar 59 vezes por minuto para dizer a mesma coisa. Quem
   * prova o comportamento e `delivery-row-clock.behavior.test.mjs`; aqui fica
   * a forma — assinatura no relogio da pagina, chave em `placedAt`.
   */
  assert.match(linhaPendente, /projectLiveClock\(clock, \(nowMs\) =>/);
  assert.match(
    linhaPendente,
    /useSyncExternalStore\(\s*clock\.subscribe,\s*rowTime\.projection\.getSnapshot,/,
  );
  assert.match(linhaPendente, /Date\.parse\(d\.placedAt\)/);
  assert.match(linhaPendente, /waitedMinutes >= PENDING_LONG_WAIT_MINUTES/);
  assert.match(
    linhaPendente,
    /data-waiting=\{waitingLong \? "long" : undefined\}/,
  );
  assert.doesNotMatch(
    linhaPendente,
    /simulationArrived/,
    "derivar a espera do relogio simulado inventa atraso que nao existe",
  );
  assert.match(
    listas,
    /<DeliveryRow[\s\S]*?clock=\{clock\}/,
    "sem o relogio a linha pendente volta a nao saber a propria idade",
  );
  assert.match(triagem, /export const PENDING_LONG_WAIT_MINUTES = 15;/);
  assert.match(triagemTipos, /export const PENDING_LONG_WAIT_MINUTES: number;/);
});

test("o pino do mapa emite o mesmo sinal de espera, pelo mesmo limite", () => {
  assert.equal(
    (mapa.match(/deliveryPinHtml\(color, label, waitingLong\)/g) ?? [])
      .length,
    2,
    "criacao e atualizacao do pino precisam passar o sinal",
  );
  assert.match(mapa, /PENDING_LONG_WAIT_MINUTES/);
  assert.match(mapa, /Date\.parse\(d\.placedAt\)/);
  assert.doesNotMatch(mapa, /simulationArrived/);
  assert.match(geoSim, /data-waiting="long"/);
  // A legenda so ganha a entrada porque o pino a emite.
  assert.match(tela, /rd-legend-wait/);
  assert.match(tela, /delivery\.routes\.legendLongWait/);
  /* Na legenda o sinal e um ANEL (como no pino), nao um ponto cheio. */
  assert.match(
    folha,
    /\.rd-legend-wait \{[^}]*box-shadow: 0 0 0 2px var\(--ros-danger\);/,
  );
});

test("a regra de espera longa existe na folha, e o aviso de 'nao entrou' sumiu", () => {
  assert.doesNotMatch(
    folha,
    /NAO ENTROU AQUI/,
    "o comentario que adiava a regra nao pode conviver com a regra",
  );
  assert.match(
    folha,
    /\.rd-row\[data-waiting="long"\] \{\s*--rd-tone: var\(--ros-danger\);/,
  );
  /* "O mapa e a tela" (17/09/2026): o cartao nao tem mais ponto; quem
     respira e a COLUNA de estado de 4px (`::before`), em 1,6 s. */
  assert.match(
    folha,
    /\.rd-row\[data-waiting="long"\]::before \{[^}]*animation: rd-wait-breath 1\.6s/,
  );
  assert.match(folha, /@keyframes rd-wait-breath/);
  /* No pino o anel de perigo e um `::after` que respira em ESCALA (1 -> 1,15,
     1,6 s), para nao brigar com a rotacao da gota. */
  assert.match(
    folha,
    /\.rd-pin-drop\[data-waiting="long"\]::after \{[^}]*animation: rd-pin-breath 1\.6s/,
  );
  assert.match(
    folha,
    /@keyframes rd-pin-breath \{[\s\S]*?transform: scale\(1\.15\)/,
  );
  // Movimento reduzido: a cor fica, a respiracao para — nos dois lugares.
  const reduzido = folha.match(
    /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/g,
  );
  const texto = (reduzido ?? []).join("\n");
  assert.match(
    texto,
    /\.rd-row\[data-waiting="long"\]::before \{\s*animation: none;/,
  );
  assert.match(
    texto,
    /\.rd-pin-drop\[data-waiting="long"\]::after \{\s*animation: none;/,
  );
});

test("o filtro de status e a ABA, com aria-pressed, tom e alvo de 44px", () => {
  /*
   * ERAM DOIS CONTROLES PARA UMA COISA SO, ate 20/09/2026. A faixa de
   * contadores do topo e as abas da doca liam o mesmo `statusFilter`,
   * mostravam a mesma contagem do servidor e chamavam o mesmo
   * `toggleStatusFilter`; acendiam juntas, a cem pixels uma da outra. A faixa
   * saiu e a aba ficou, porque a aba mora colada na lista que ela recorta.
   *
   * O CONTRATO NAO ENCOLHEU — mudou de dono. Tudo que ele cobrava do chip
   * (tipo, `aria-pressed`, tom por `data-tone`, os tres tons na folha, a soma
   * do servidor e nunca a da pagina) continua cobrado, agora da aba.
   */
  const chip = tela.slice(
    tela.indexOf("function QueueTab("),
    tela.indexOf("function useDeliveryClock("),
  );
  assert.match(chip, /type="button"/);
  assert.match(chip, /aria-pressed=\{active\}/);
  assert.match(chip, /data-tone=\{tone\}/);
  /* QUATRO ABAS desde 26/09/2026: "Saidas", "Na rua", "Recolher" e
     "Entregues". "Recolher" e a custodia do dinheiro na volta — uma vista de
     TRABALHO, com um comando proprio (recolher a corrida), nao um segundo
     recorte do historico; e por isso ela e aba e nao filtro dentro de
     "Entregues". O dinheiro parado continua sem filtrar nada. */
  assert.equal(
    (tela.match(/<QueueTab\b/g) ?? []).length,
    4,
    "saidas, na rua, recolher e entregues filtram; o dinheiro parado nao",
  );
  /* E o gemeo nao volta: um `StatFilter` novo seria a duplicacao de novo. */
  assert.doesNotMatch(tela, /<StatFilter\b/);
  /* A DOCA EM ANDARES (27/09/2026): a fileira tem as TRES etapas de trabalho
     e so elas (a quarta quebrava a grade de tres e caia sozinha na linha de
     baixo — foto do dono); "Entregues" e o livro do dia e mora no cabecalho,
     ao lado do titulo. */
  const fileira = tela.slice(
    tela.indexOf('className="rd-tabs"'),
    tela.indexOf("</div>", tela.indexOf('className="rd-tabs"')),
  );
  assert.equal((fileira.match(/<QueueTab\b/g) ?? []).length, 3);
  assert.doesNotMatch(fileira, /tone="delivered"/);
  const cabecalho = tela.slice(
    tela.indexOf('<header className="rd-dock-header">'),
    tela.indexOf(
      "</header>",
      tela.indexOf('<header className="rd-dock-header">'),
    ),
  );
  assert.match(cabecalho, /<QueueTab\s+tone="delivered"/);
  assert.doesNotMatch(tela, /rd-dock-count|rd-dock-kicker/);
  for (const tom of ["pending", "dispatched", "collect", "delivered"]) {
    assert.ok(tela.includes(`tone="${tom}"`), `a aba ${tom} perdeu o tom`);
    assert.match(
      folha,
      new RegExp(
        `\\.rd-tab\\[data-tone="${tom}"\\] \\{\\s*--rd-tone: var\\(--ros-`,
      ),
    );
  }
  /* O alvo vem do piso de toque da tela (`--rd-action-h`), a MESMA fonte que
     o botao, a ficha e a alca leem — nao um numero solto neste bloco. */
  assert.match(
    folha,
    /\[data-ui-version="2"\] \.rd-tab,[^{]*\{\s*min-block-size: var\(--rd-action-h\);/,
  );
  const alturaAlvo = folha.match(/--rd-action-h: ([\d.]+)rem;/);
  assert.ok(alturaAlvo, "a folha precisa declarar --rd-action-h");
  assert.ok(Number(alturaAlvo[1]) * 16 >= 44);
  /*
   * "Pendentes" = o que ainda NAO saiu: PENDING + ASSIGNED, duas contagens do
   * servidor — o MESMO conjunto que a fila de saida lista sob a aba. Nenhum
   * conta a pagina.
   */
  assert.match(servico, /assigned: count\('ASSIGNED'\)/);
  assert.match(
    clienteApi,
    /pending: number;\s*assigned: number;\s*dispatched: number;/,
  );
  assert.match(
    tela,
    /count=\{stats \? stats\.pending \+ stats\.assigned : undefined\}/,
  );
  /*
   * O PRESSIONADO DA ABA INVERTE, e nao escurece o tom.
   *
   * O contador extinto resolvia o contraste com `--rd-tone-ink` (a variante
   * FORTE do tom sobre o vidro: warning e success base mediam 3,80 e 3,77 —
   * abaixo de 4,5:1 — e as fortes, 4,56 e 5,22). A aba resolve o mesmo
   * problema por outro caminho: o tom vira FUNDO e a tinta vira
   * `--ros-text-inverse`. Sao duas solucoes validas; o contrato cobra a que
   * a aba de fato usa, senao estaria cobrando um mecanismo que ela nao tem.
   */
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-tab[aria-pressed="true"] {'),
    /background: var\(--rd-tone\);\s*color: var\(--ros-text-inverse\);/,
  );
  /* "0 pendentes" e neutro mesmo pressionado (a vista de casa): o TSX emite
     `data-zero` e a folha o consome. */
  assert.match(chip, /data-zero=\{count === 0 \? "" : undefined\}/);
  assert.match(
    folha,
    /\.rd-tab\[aria-pressed="true"\]\[data-zero\] \{\s*--rd-tone: var\(--ros-text-soft\);/,
  );
  // O filtro e uma dimensao a MAIS sobre busca e entregador, nunca no lugar.
  /* "Recolher" (26/09/2026) e a terceira vista que RECORTA: a expressao
     ganhou um termo e quebrou linha; a regra e a mesma. */
  assert.match(
    listas,
    /statusFilter === "COLLECT" \|\|\s*statusFilter === "DISPATCHED" \|\|\s*statusFilter === "DELIVERED"/,
  );
  assert.match(listas, /courierId: courierFilter,/);
  // "Entregues hoje" inclui quem ja voltou: o filtro liga o historico do
  // snapshot em vez de mostrar 3 de um "12".
  assert.match(tela, /if \(next === "DELIVERED"\) setShowDelivered\(true\);/);
});

test("os cabecalhos de faixa contam o conjunto verdadeiro", () => {
  /*
   * "O mapa e a tela" (17/09/2026), composicao do mockup: a FILA DE SAIDA
   * (pendentes e atribuidas) vem sem cabecalho; "Em rota" e "Voltando" /
   * "Entregues" sao um fio com a contagem DO SERVIDOR (`stats` do overview,
   * o mesmo numero do contador do topo) — nunca a contagem da pagina.
   */
  /*
   * TRES FIOS desde 26/09/2026: "Na rua", "Recolher" e "Entregues". A fila
   * de saida continua sem cabecalho. A faixa "Voltando" (entregues sem
   * retorno) deixou de existir como lista de PARADAS: quem volta e a
   * CORRIDA, e ela mora em "Recolher" como cartao — a vista e decidida em
   * `delivery-dock-views.ts` (`viewOf`), por fato do servidor.
   */
  assert.equal((tela.match(/className="rd-band-head"/g) ?? []).length, 3);
  assert.match(tela, /data-band="queue"/);
  assert.match(tela, /data-band="dispatched"/);
  assert.match(tela, /data-band="collect"/);
  assert.match(tela, /data-band="delivered"/);
  assert.doesNotMatch(tela, /data-band="returning"/);
  assert.match(tela, /counts: DeliveryOverview\["stats"\] \| undefined;/);
  assert.match(listas, /bandCount\(done\.length, counts\.deliveredToday\)/);
  assert.doesNotMatch(
    listas,
    /bandCount\([a-z]+\.length, [a-z]+All\.length\)/,
    "contar a pagina no fio e o que o servidor ja conta melhor",
  );
  assert.match(tela, /counts=\{stats\}/);
  assert.match(folha, /\.rd-band-head i \{\s*flex: 1;/);
  /* "EM ROTA · 2 ————" (mockup): a contagem cola no rotulo e a linha vem
     por ultimo, preenchendo o resto. */
  /*
   * O FIO DAS CORRIDAS DIZ A UNIDADE (26/09/2026): "3 corridas · 7 paradas".
   * O numero de 19/09 ("· 2 motos", so quando havia agrupamento) virou a
   * contagem principal, porque a faixa agora DESENHA corridas, nao paradas:
   * um numero sem unidade ao lado de cartoes de corrida seria lido como
   * paradas por metade dos operadores e como motos pela outra metade. As
   * duas contagens vem da MESMA projecao que a lista desenha
   * (`countRuns`), e o instantaneo do mapa traz todas as entregas vivas da
   * filial numa consulta so — por isso contar a projecao e contar o
   * servidor, e por isso o "N de M" com filtro continua verdadeiro.
   */
  /* O rotulo da faixa repete a aba pressionada: desde 27/09/2026 fica so
     para leitor de tela (o cabecalho continua dizendo "Na rua · 3
     corridas"), e a contagem abre a linha na vista. */
  assert.match(
    listas,
    /<span className="ros-sr-only">\s*\{t\("delivery\.routes\.tabDispatched"\)\}\s*<\/span>\s*<b>\{runsHead\(onRoadFiltered, onRoadAll\)\}<\/b>\s*<i aria-hidden="true" \/>/,
  );
  assert.match(
    listas,
    /<span className="ros-sr-only">\s*\{t\("delivery\.routes\.tabCollect"\)\}\s*<\/span>\s*<b>\{runsHead\(collectFiltered, collectAll\)\}<\/b>/,
  );
  assert.match(
    listas,
    /<span className="ros-sr-only">\s*\{t\("delivery\.routes\.tabDelivered"\)\}\s*<\/span>/,
  );
  /* "37" solto nao diz o que conta: o fio do historico leva a unidade. */
  assert.match(
    listas,
    /t\("delivery\.dock\.countDelivered", \{ count: total \}\)/,
  );
  assert.match(
    listas,
    /t\("delivery\.dock\.runsCount", \{ count: allCounts\.runs \}\)/,
    "a unidade 'corridas' e do catalogo, com plural",
  );
  assert.match(
    listas,
    /t\("delivery\.dock\.stopsCount", \{ count: stops \}\)/,
    "a unidade 'paradas' e do catalogo, com plural",
  );
  /* E o atraso do retorno continua sendo do SERVIDOR, agora no fio de
     "Recolher": a tela repete `awaitingReturnLate`, nunca subtrai datas. */
  assert.match(listas, /counts && counts\.awaitingReturnLate > 0 && \(/);
  /* Sem o rotulo visivel, o ponto que colava a contagem nele abriria a
     linha sozinho ("· 3 corridas"): ele saiu junto. */
  assert.doesNotMatch(folha, /\.rd-band-head b::before/);
  /*
   * A PREMISSA do "N de M" com filtro: N e o que a pagina mostra do recorte,
   * e so e verdadeiro porque o snapshot do mapa traz TODAS as entregas vivas
   * da filial numa consulta so. Se um dia ela ganhar `take`, N vira pagina
   * — e alguem precisa saber por aqui.
   */
  const snapshot = servico.slice(
    servico.indexOf("private async readMapDeliveries("),
    servico.indexOf("/** Dashboard badges"),
  );
  assert.ok(snapshot.length > 0, "readMapDeliveries sumiu do servico");
  assert.doesNotMatch(
    snapshot,
    /\btake:/,
    "snapshot paginado: rotule ou omita a contagem",
  );
});

test("o mapa tem um laco estimado e um burst GPS finito; feedback de marcador nao usa timer", () => {
  assert.equal(
    (mapa.match(/requestAnimationFrame\(/g) ?? []).length,
    3,
    "viewport, laco estimado e um controlador GPS finito compartilhado",
  );
  // courier-gps-motion.test executes the scheduler with forty couriers and
  // proves the 900 ms end, no idle work, reduced motion and raced cleanup.
  assert.equal(
    (mapa.match(/const mountedGpsMotion = createCourierGpsMotion\(/g) ?? [])
      .length,
    1,
  );
  assert.match(mapa, /mountedGpsMotion\.dispose\(\)/);
  assert.ok(
    mapa.indexOf("mountedGpsMotion.dispose()") <
      mapa.indexOf("created.remove()"),
  );
  assert.equal((mapa.match(/createMapAnimationLoop/g) ?? []).length, 3);
  assert.doesNotMatch(mapa, /setInterval\(/);
  const flash = mapa.slice(
    mapa.indexOf("const flash = (className: string, animationName: string)"),
    mapa.indexOf("return {\n    marker,"),
  );
  assert.ok(flash.length > 0, "o `flash` do marcador sumiu");
  assert.match(flash, /addEventListener\("animationend", done\)/);
  assert.doesNotMatch(flash, /setTimeout/);
  // A chegada e uma classe trocada UMA vez, gated em reduce-motion, e so
  // quando `frac` cruza 1 nesta vida do laco.
  assert.match(
    mapa,
    /frac === 1 &&\s*entry\.lastFrac >= 0 &&\s*entry\.lastFrac < 1 &&\s*!reduceMotion\s*\) \{\s*entry\.marker\.flash\("is-arrived-burst", "rd-veh-arrive"\);/,
  );
  // Toda classe que a folha anima tem quem a ponha.
  for (const classe of ["is-arrived-burst", "is-new", "is-dispatch-ping"]) {
    assert.ok(mapa.includes(`"${classe}"`), `ninguem emite ${classe}`);
    assert.ok(folha.includes(`.${classe}`), `${classe} sem regra na folha`);
  }
});

test("a rota selecionada acende por expressao, nunca por N setPaintProperty", () => {
  assert.match(mapa, /\["get", "selected"\]/);
  assert.match(mapa, /\["get", "muted"\]/);
  assert.match(mapa, /"line-opacity": routeCase\(/);
  /*
   * REANCORADO em 19/09/2026: a colecao passou a ser POR CORRIDA.
   *
   * O traco duplicado do print do dono era uma feature por ENTREGA, cada uma
   * partindo da loja. Agora `planRuns` encadeia as pernas e `runLines` guarda
   * UMA linha por moto; o realce acende a corrida inteira (`focusRunId`),
   * porque selecionar a segunda parada tem de acender o caminho que leva ate
   * ela. O que este assert sempre guardou continua de pe: reconcile e selecao
   * escrevem a MESMA colecao, com a selecao dentro dela, num `setData` so.
   */
  assert.equal(
    (mapa.match(/routesCollection\(runLines\.current, focusRunId\)/g) ?? [])
      .length,
    2,
    "reconcile e selecao escrevem a MESMA colecao, com a selecao dentro",
  );
  // E a linha e da CORRIDA: uma feature por moto, nunca uma por entrega.
  assert.match(mapa, /for \(const \[id, run\] of runs\) \{/);
  assert.doesNotMatch(
    mapa,
    /routesCollection\(vehicles\.current/,
    "a colecao voltou a ser por entrega: duas rotas azuis para uma moto so",
  );
  // O percorrido por veiculo so e escrito quando o SEU estado muda.
  assert.match(mapa, /if \(entry\.dimmed === dimmed\) continue;/);
  // A camera so anda se o selecionado nao esta na tela, e pula sob
  // movimento reduzido.
  assert.match(mapa, /pin\.left >= host\.left \+ padding\.left/);
  assert.match(mapa, /pin\.bottom <= host\.bottom - padding\.bottom/);
  assert.match(mapa, /lastCameraSelection\.current !== selectedId/);
  assert.match(mapa, /lastCameraFrame\.current !== cameraFrame/);
  assert.match(mapa, /if \(!visible\) \{/);
  const mapSource = ler(
    lib,
    "..",
    "components",
    "delivery",
    "MapboxDeliveryMap.tsx",
  );
  const selectionEffect = semComentarios(
    mapSource.slice(
      mapSource.indexOf("// Selecao: classe do pin"),
      mapSource.indexOf("// Assinatura de quem esta em movimento"),
    ),
  );
  assert.equal(
    (selectionEffect.match(/deliveryCameraTransition\(reduceMotion\)/g) ?? [])
      .length,
    2,
    "fit e pan da selecao devem usar a mesma preferencia de movimento",
  );
  assert.doesNotMatch(
    mapa,
    /map\.panTo\(\[selectedDelivery\.lng, selectedDelivery\.lat\], \{\s*duration: 300,/,
    "o pan incondicional roubava a camera de quem ja estava olhando",
  );
});

test("a troca de filtro usa transicao de vista, com o nome so durante a troca", () => {
  /*
   * "O mapa e a tela" (17/09/2026): a transicao de vista fica com o filtro
   * por ENTREGADOR (as fichas) — cartoes que permanecem deslizam. A troca de
   * ABA remonta as faixas (`key` por filtro) e os cartoes chegam em cascata,
   * 40 ms entre vizinhos, o movimento do mockup; dois movimentos ao mesmo
   * tempo seria pior que um.
   */
  assert.match(
    tela,
    /withQueueTransition\(panelRef\.current, \(\) =>\s*setCourierFilter\(/,
  );
  assert.doesNotMatch(
    tela,
    /withQueueTransition\(panelRef\.current, \(\) => setStatusFilter/,
  );
  assert.match(listas, /key=\{`dispatched-\$\{statusFilter\}`\}/);
  assert.match(listas, /className="rd-list ros-cascade"/);
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-list {'),
    /--ros-stagger: 40ms;/,
  );
  assert.match(tela, /panel\.setAttribute\("data-vt", "on"\)/);
  assert.match(tela, /doc\.startViewTransition\(\(\) => flushSync\(update\)\)/);
  assert.match(tela, /prefers-reduced-motion: reduce/);
  assert.match(
    folha,
    /\.rd-panel\[data-vt="on"\] \.rd-row \{\s*view-transition-name: var\(--rd-vt, none\);/,
  );
  assert.equal(
    (tela.match(/"--rd-vt": `rd-\$\{d\.id\}`/g) ?? []).length,
    2,
    "as duas linhas (pendente e ativa) precisam do nome para deslizar",
  );
});

test("os dois catalogos dizem a espera e os filtros nos dois idiomas", () => {
  for (const [idioma, catalogo] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const chave of [
      "pendingFor_one:",
      "pendingFor_other:",
      "legendLongWait:",
      "bandCountFiltered:",
      "statFilterTitle:",
    ]) {
      assert.ok(
        catalogo.includes(`      ${chave}`),
        `${idioma} perdeu delivery.routes.${chave.slice(0, -1)}`,
      );
    }
  }
});

/*
 * SEGUNDA RODADA (17/09/2026) — o que o redesenho deixou torto, e o que o
 * critico de completude mostrou que faltava. Cada contrato abaixo casa a
 * correcao pelo texto que a produz: perturbar a folha ou a tela de volta ao
 * estado anterior reprova aqui, com a linha do motivo.
 */

const telaCrua = ler(
  lib,
  "..",
  "components",
  "delivery",
  "RoutesDeliveries.tsx",
);
const leaflet = semComentarios(
  ler(lib, "..", "components", "delivery", "LeafletDeliveryMap.tsx"),
);
const tokens = ler(lib, "..", "design-system", "v2", "tokens.css");
/** A regra que comeca em `seletor` (primeira ocorrencia) ate o seu `}`. */
const bloco = (texto, seletor) => {
  const inicio = texto.indexOf(seletor);
  assert.notEqual(inicio, -1, `a regra \`${seletor}\` sumiu`);
  return texto.slice(inicio, texto.indexOf("}", inicio) + 1);
};
/** Todos os blocos de movimento reduzido da folha, juntos. */
const reduzido = (
  folha.match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/g) ?? []
).join("\n");

test("o halo e o burst do veiculo redeclaram a caixa que a folha legada deixou", () => {
  /*
   * styles.css ja declara `.rd-veh::before`/`::after` (a seta de rumo: left e
   * top em 50%, width e height ZERO, transform-origin no canto, drop-shadow,
   * transicao; e um box-shadow de 7px no halo). `content: none` nao apaga
   * isso — sem os resets o burst virava um ponto de 6px no canto.
   */
  for (const seletor of [
    ".rd-mbx-marker.is-moving .rd-veh::before {",
    ".rd-mbx-marker.is-arrived-burst .rd-veh::after {",
  ]) {
    const regra = bloco(folha, seletor);
    for (const decl of [
      "inset:",
      "width: auto;",
      "height: auto;",
      "box-shadow: none;",
      "filter: none;",
      "transform-origin: center;",
      "transition: none;",
    ]) {
      assert.ok(regra.includes(decl), `${seletor} perdeu \`${decl}\``);
    }
    assert.doesNotMatch(
      regra,
      /\b(?:left|top): auto/,
      "left/top auto DEPOIS de inset desfaz a caixa do anel",
    );
  }
});

test("o pino so cai quando e novo no MESMO snapshot, nunca ao ligar o historico", () => {
  /*
   * `is-new` derivava de "nao havia marcador": ligar showDelivered montava
   * todas as entregues do dia de uma vez e todas caiam como novidade. O
   * conjunto de ids do snapshot anterior e guardado junto com o showDelivered
   * que o produziu, e `enter` consulta os dois.
   */
  assert.match(
    mapa,
    /const prevSnapshotIds = useRef<\{\s*ids: Set<string>;\s*showDelivered: boolean;\s*\} \| null>\(null\);/,
  );
  assert.match(
    mapa,
    /const sameLayer =\s*prevSnapshot !== null && prevSnapshot\.showDelivered === showDelivered;/,
  );
  const entradas = [...mapa.matchAll(/\benter:([^,]*),/g)];
  assert.equal(entradas.length, 1, "um unico ponto decide a queda do pino");
  for (const [, expressao] of entradas) {
    assert.match(
      expressao,
      /sameLayer && !prevSnapshot\.ids\.has\(deliveryId\)/,
      "`enter` calculado sem consultar o snapshot anterior faz todas as entregues do dia cairem ao ligar showDelivered",
    );
  }
  assert.match(
    mapa,
    /prevSnapshotIds\.current = \{ ids: desiredDeliveryIds, showDelivered \};/,
  );
});

test("flash nao acende marcador fora do DOM, e sair do DOM limpa o burst pendente", () => {
  /*
   * `syncVisibility` tira do DOM o ponto fora da tela. Uma classe posta num
   * elemento solto nao anima, `animationend` nunca chega e o burst tocava
   * minutos depois, no arraste que trazia o pino de volta.
   */
  const flash = mapa.slice(
    mapa.indexOf("const flash = (className: string, animationName: string)"),
    mapa.indexOf("return {\n    marker,"),
  );
  assert.match(flash, /if \(!root\.isConnected\) return;/);
  assert.match(flash, /pendingFlashes\.set\(className, done\);/);
  assert.match(
    mapa,
    /const detach = \(\) => \{\s*for \(const className of \[\.\.\.pendingFlashes\.keys\(\)\]\)\s*clearFlash\(className\);\s*marker\.remove\(\);/,
  );
  assert.match(
    mapa,
    /hide: \(\) => \{\s*if \(!visible\) return;\s*visible = false;\s*detach\(\);/,
  );
  assert.doesNotMatch(
    mapa,
    /else marker\.remove\(\);/,
    "syncVisibility tem de sair pelo mesmo `detach` que limpa as classes",
  );
});

test("o entregador carrega o estado e a folha o pinta com um anel de 2px no tom", () => {
  /*
   * A ficha virou FOLHA (18/09/2026, `CourierFiche`): so ela assina o relogio,
   * e so quando ha `lastPositionAt` sem posicao fresca para envelhecer. O
   * `data-status` continua sendo o mesmo dado, agora vindo da prop.
   */
  assert.match(
    tela,
    /className="rd-courier"\s*data-status=\{courier\.status\}/,
    "sem `data-status` o anel da ficha do entregador nao tem de onde tirar o tom",
  );
  /* A ficha (17/09/2026) e um avatar de 44px com anel de 2px no tom do
     estado — o mesmo `--rd-tone` que a borda de inicio carregava antes. */
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-courier-av {'),
    /box-shadow: 0 0 0 2px var\(--rd-tone\);/,
  );
  /* E a ficha e um FILTRO: pressionada, a fila mostra so aquele entregador.
     Quem compara os ids e o dock; a folha recebe a resposta pronta. */
  assert.match(tela, /pressed=\{courierFilter === c\.id\}/);
  assert.match(tela, /aria-pressed=\{pressed\}/);
  for (const estado of ["AVAILABLE", "ON_ROUTE"]) {
    assert.match(
      folha,
      new RegExp(
        `\\.rd-courier\\[data-status="${estado}"\\] \\{\\s*--rd-tone: var\\(--ros-`,
      ),
      `o estado ${estado} do entregador perdeu o tom`,
    );
  }
});

test("o comentario do relogio diz quem assina: a linha pendente assina", () => {
  assert.doesNotMatch(
    telaCrua,
    /pending rows do not render on clock ticks/,
    "DeliveryRow assina o relogio (pela projecao de minuto); o comentario nao pode dizer o contrario",
  );
  assert.match(
    telaCrua,
    /only the map and the dock chrome stay out of the tick/,
  );
  assert.match(
    linhaPendente,
    /useSyncExternalStore\(\s*clock\.subscribe,\s*rowTime\.projection\.getSnapshot,/,
  );
});

test("sob o filtro 'entregues hoje' a lista mostra o mesmo dia que o numero conta", () => {
  /*
   * O contador do servidor so conta `deliveredAt` a partir do inicio do dia
   * local da filial (delivery.service.ts, `localDay`). A lista filtrava por
   * DELIVERED de qualquer dia: "12" no topo e 15 linhas embaixo.
   */
  assert.match(
    servico,
    /Date\.parse\(d\.deliveredAt\) >= localDay\.startAt\.getTime\(\)/,
    "a premissa: o servidor conta por dia local",
  );
  assert.match(
    tela,
    /function localDayStartMs\(\): number \{\s*const day = new Date\(\);\s*day\.setHours\(0, 0, 0, 0\);\s*return day\.getTime\(\);/,
  );
  /*
   * O RAMO DE FORA DO FILTRO GANHOU O DINHEIRO (19/09/2026).
   *
   * Ele era `!delivery.returnedAt` e isso bastava enquanto DELIVERED
   * implicava dinheiro recebido. Desde que o toque do motoboy marca a
   * entrega, sem `settledAt` a entrega que ele acabou de tocar cairia na
   * faixa "Voltando" — o painel afirmando que ele esta voltando de uma
   * entrega cujo dinheiro ele ainda tem no bolso, na faixa onde o operador
   * procura quem ja acertou. O ramo do FILTRO nao muda: "entregues hoje"
   * conta pelo relogio da porta, que e o que a frase quer dizer.
   */
  /*
   * O RAMO DE FORA DO FILTRO SAIU (26/09/2026) — junto com a faixa que ele
   * alimentava. "Voltando" era uma lista de PARADAS entregues sem retorno,
   * e a parada nunca foi a unidade certa para "quem esta voltando": quem
   * volta e a CORRIDA (uma moto, N paradas, um retorno, um recolhimento).
   * Ela virou cartao em "Recolher", e o que decide se uma corrida esta
   * voltando, na loja ou com acerto pendente e `viewOf` em
   * `delivery-dock-views.ts` — SO por fato do servidor (`phase`,
   * `collect.eligible`, `courierReportedReturnAt`, `returnLate`,
   * `settlementPendingReason`), nunca por `settledAt` deduzido na tela.
   * Sob DELIVERED, o historico continua contando pelo relogio da porta.
   */
  assert.match(
    listas,
    /statusFilter === "DELIVERED"\s*\? deliveries\.filter\(\s*\(delivery\) =>\s*delivery\.status === "DELIVERED" &&\s*delivery\.deliveredAt !== null &&\s*Date\.parse\(delivery\.deliveredAt\) >= localDayStartMs\(\),?\s*\)\s*: EMPTY_DELIVERIES,/,
    "sob DELIVERED, `deliveredAt` no dia civil local do navegador (o do balcao); fora dele, nada",
  );
  assert.doesNotMatch(
    listas,
    /delivery\.settledAt !== null/,
    "a tela nao deduz mais 'voltando' de settledAt: a vista da corrida e do servidor",
  );
  const vistas = ler(
    lib,
    "..",
    "components",
    "delivery",
    "delivery-dock-views.ts",
  );
  assert.match(vistas, /if \(run\.phase === "CLOSED"\) return "closed";/);
  assert.match(vistas, /if \(run\.settlementPendingReason\) return "collect";/);
  assert.match(vistas, /if \(run\.phase === "AT_STORE"\) return "collect";/);
  assert.match(vistas, /if \(run\.collect\?\.eligible\) return "collect";/);
  assert.match(vistas, /if \(run\.courierReportedReturnAt\) return "collect";/);
  assert.match(vistas, /if \(run\.returnLate\) return "collect";/);
  assert.doesNotMatch(
    vistas,
    /settledAt/,
    "a projecao das vistas nao le settledAt: presenca e custodia vem do servidor",
  );
  assert.match(telaCrua, /o navegador que abre esta tela e o do balcao/);
});

test("o dinheiro parado e leitura: a regra existe e nao tem hover nem pressionado", () => {
  /*
   * ELE DESCEU PARA A DOCA EM 20/09/2026. Morava na faixa de contadores do
   * topo — que saiu por ser o mesmo filtro das abas, duas vezes — e foi para
   * junto da fila que ele conta: `pendingValueCents` e somado SO sobre
   * PENDING, e a primeira aba ao lado abre exatamente essa fila.
   *
   * O CONTRATO E O MESMO, e e o que importa: leitura nao vira botao. Sem
   * hover, sem pressionado, sem brasa, cursor normal. A classe mudou de
   * `.rd-stat.is-info` para `.rd-dock-money`; a regra, nao.
   */
  assert.match(tela, /<div\s+className="rd-dock-money"/);
  /* So em Saidas e so com valor (27/09/2026): "R$ 0,00" sobre a fila limpa
     pedia atencao para o nada, e em "Na rua"/"Recolher" o numero falava de
     outra lista. */
  assert.match(
    tela,
    /const showMoney =\s*statusFilter === "PENDING" && Boolean\(stats\?\.pendingValueCents\);/,
  );
  assert.match(
    tela,
    /\{showMoney && stats && \(\s*<div className="rd-dock-money">/,
  );
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-dock-money {'),
    /cursor: default;/,
  );
  assert.doesNotMatch(folha, /\.rd-dock-money:(?:hover|active)/);
  assert.doesNotMatch(folha, /\.rd-dock-money\.is-pressed/);
  assert.doesNotMatch(
    tela,
    /className="rd-dock-money"[^>]*onPointerDown/,
    "leitura nao acende brasa",
  );
  /* E nao volta a ser botao por outro nome: o `is-info` do contador extinto
     nao pode reaparecer em lugar nenhum. */
  assert.doesNotMatch(tela, /rd-stat is-info/);
  assert.doesNotMatch(folha, /\.rd-stat\.is-info/);
});

test("nenhuma chave orfa de contagem sobrou nos catalogos", () => {
  assert.doesNotMatch(tela, /countFiltered/);
  for (const [idioma, catalogo] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    assert.doesNotMatch(
      catalogo,
      /\bcountFiltered:/,
      `${idioma} ainda carrega delivery.routes.countFiltered, que nenhuma tela le`,
    );
  }
});

test("o piso de 2.75rem dos botoes de acao vence tudo o que vem depois na folha", () => {
  /*
   * Um bloco tardio repetia `min-block-size: 40px` para `.rd-btn` e para o
   * seletor de entregador DEPOIS do piso de 2.75rem: entre seletores iguais a
   * ordem decide, e Atribuir/Despachar/Entregue/Retornou saiam a 40px.
   */
  const piso = folha.indexOf(
    '[data-ui-version="2"] .rd-btn,\n[data-ui-version="2"] .rd-chooser-opt,',
  );
  assert.notEqual(piso, -1, "o bloco do piso de 2.75rem sumiu");
  const depois = folha.slice(piso);
  assert.match(
    bloco(depois, '[data-ui-version="2"] .rd-btn,'),
    /min-block-size: var\(--rd-action-h\);/,
  );
  /* `var(--rd-action-h)` resolve para o valor declarado em `.rd-page`, e e ele
     que o piso passa a valer. Resolver aqui em vez de aceitar a string mantem
     o teste medindo PIXEL, e nao texto: trocar o token por um menor continua
     reprovando. */
  const reguaDeAcao = folha.match(/--rd-action-h: ([\d.]+rem);/);
  assert.ok(reguaDeAcao, "a doca perdeu a regua de acao");
  const emRem = (valor) => {
    const bruto = valor === "var(--rd-action-h)" ? reguaDeAcao[1] : valor;
    const numero = Number.parseFloat(bruto);
    if (bruto.endsWith("rem")) return numero;
    if (bruto.endsWith("px")) return numero / 16;
    assert.fail(`min-block-size em unidade inesperada: ${valor}`);
  };
  let regras = 0;
  for (const [, seletor, corpo] of depois.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/\.rd-btn(?![\w-])|\.rd-chooser-opt/.test(seletor)) continue;
    const altura = corpo.match(/min-block-size:\s*([^;]+);/);
    if (!altura) continue;
    regras += 1;
    assert.ok(
      emRem(altura[1].trim()) >= 2.75,
      `\`${seletor.trim()}\` rebaixa o alvo para ${altura[1].trim()} depois do piso de 2.75rem`,
    );
  }
  assert.ok(regras >= 1);
  assert.doesNotMatch(depois, /min-block-size: 40px/);
});

test("toda superficie com brasa tem a regra que a acende, e vice-versa", () => {
  /*
   * `emberPointerDown` (ui/press-ember.ts) escreve a posicao do toque e poe
   * `is-pressed`. Sem um `.classe.is-pressed::after` na folha o handler roda
   * para nada; uma regra sem handler e brasa que nunca acende. Mesma tecnica
   * do contrato de Conta (conta-o-que-falta-entrar.contract.test.mjs).
   *
   * A TELA INCLUI O PAINEL DO ENSAIO, que virou modulo proprio sob demanda em
   * 28/09/2026 (`RouteSimulationPanel.tsx`, Entregas V3 5.6): o `.rd-sim-close`
   * dele continua desenhado por esta folha. E o modal de acerto, que saiu
   * para um chunk proprio no 5.4 (`DeliverySettlementModal.tsx`).
   */
  const tela = [
    telaDaCentral,
    modalAcerto,
    semComentarios(
      ler(lib, "..", "components", "delivery", "RouteSimulationPanel.tsx"),
    ),
  ].join("\n");
  const GATILHO = "onPointerDown={emberPointerDown}";
  const classesDaTag = (tag) => {
    const i = tag.indexOf("className=");
    assert.notEqual(i, -1, `tag com brasa sem className: ${tag.slice(0, 60)}`);
    const resto = tag.slice(i + "className=".length);
    if (resto[0] === '"') {
      return resto.slice(1, resto.indexOf('"', 1)).split(/\s+/).filter(Boolean);
    }
    let nivel = 0;
    let fim = -1;
    for (let k = 0; k < resto.length; k += 1) {
      if (resto[k] === "{") nivel += 1;
      else if (resto[k] === "}") {
        nivel -= 1;
        if (nivel === 0) {
          fim = k;
          break;
        }
      }
    }
    const expressao = resto.slice(1, fim);
    return [...expressao.matchAll(/"([^"]*)"|`([^`$]*)/g)]
      .map((m) => m[1] ?? m[2])
      .flatMap((l) => l.split(/\s+/))
      .filter(Boolean);
  };
  const classesComHandler = new Set();
  let handlers = 0;
  let cursor = tela.indexOf(GATILHO);
  while (cursor !== -1) {
    handlers += 1;
    let abre = -1;
    for (const m of tela.slice(0, cursor).matchAll(/<[A-Za-z]/g))
      abre = m.index;
    assert.notEqual(abre, -1, `handler #${handlers} fora de uma tag`);
    let fim = abre;
    let chaves = 0;
    let aspas = null;
    for (let i = abre + 1; i < tela.length; i += 1) {
      const c = tela[i];
      if (aspas) {
        if (c === aspas) aspas = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") aspas = c;
      else if (c === "{") chaves += 1;
      else if (c === "}") chaves -= 1;
      else if (c === ">" && chaves === 0) {
        fim = i;
        break;
      }
    }
    const tag = tela.slice(abre, fim + 1);
    assert.ok(tag.includes(GATILHO), `nao achei a tag do handler #${handlers}`);
    const classes = classesDaTag(tag);
    const acesa = classes.filter((classe) =>
      new RegExp(`\\.${classe}\\.is-pressed::after`).test(folha),
    );
    assert.ok(
      acesa.length > 0,
      `<${tag.slice(1, 40)}...> tem emberPointerDown mas nenhuma de [${classes}] tem .is-pressed::after na folha`,
    );
    for (const classe of acesa) classesComHandler.add(classe);
    cursor = tela.indexOf(GATILHO, cursor + GATILHO.length);
  }
  /* 37 em 17/09/2026 ("o mapa e a tela"): 3 contadores-filtro, 4 abas, 2
     cartoes (pendente e ativo), as fichas dos entregadores, o seletor em
     avatares, 5 botoes do trilho e os botoes de acao (`.rd-btn`, inclusive
     os links de aviso). */
  assert.ok(
    handlers >= 37,
    `a tela tinha 37 handlers de brasa; achei ${handlers}`,
  );
  for (const classe of [
    "rd-row",
    "rd-btn",
    "rd-tab",
    "rd-courier",
    "rd-chooser-opt",
    "rd-tool",
  ]) {
    assert.ok(classesComHandler.has(classe), `.${classe} perdeu a brasa`);
  }

  /* O inverso: regra sem handler e brasa que nunca acende. */
  const regras = [...folha.matchAll(/\.([a-z0-9-]+)\.is-pressed::after/g)].map(
    (m) => m[1],
  );
  assert.ok(regras.length >= 3);
  for (const classe of regras) {
    assert.ok(
      classesComHandler.has(classe),
      `.${classe}.is-pressed::after existe na folha, mas nenhum elemento .${classe} tem emberPointerDown`,
    );
    /* Acende na hora, apaga por transicao; sem movimento, sem esmaecer. */
    assert.match(
      bloco(folha, `.${classe}.is-pressed::after`),
      /opacity: 1;\s*transition: none;/,
    );
    assert.match(
      bloco(reduzido, `.${classe}::after`),
      /transition: none;/,
      `.${classe}::after esmaece mesmo com movimento reduzido`,
    );
  }
  /* Circulo cheio e desfocado no tom da superficie, nao gradiente. */
  const brasa = bloco(folha, '[data-ui-version="2"] .rd-row::after,');
  assert.match(brasa, /filter: blur\(1rem\);/);
  assert.match(
    brasa,
    /var\(--rd-tone, var\(--ros-brand\)\) 30%,\s*transparent/,
  );
  assert.doesNotMatch(folha, /radial-gradient/);
  const casca = bloco(
    folha,
    '[data-ui-version="2"] .rd-row,\n[data-ui-version="2"] .rd-island-opt,\n[data-ui-version="2"] .rd-btn {',
  );
  for (const decl of [
    "position: relative;",
    "overflow: hidden;",
    "isolation: isolate;",
  ]) {
    assert.ok(casca.includes(decl), `a casca da brasa perdeu \`${decl}\``);
  }
  /*
   * APERTAR UM BOTAO DA LINHA ACENDE O BOTAO, NAO A LINHA INTEIRA — E CLICAR
   * NO TEXTO AO LADO DELE SELECIONA O CARTAO.
   *
   * Ate 18/09/2026 esta regra era uma parada INCONDICIONAL no conteiner
   * (`onPointerDown={(e) => e.stopPropagation()}`), e `.rd-row-actions` tem
   * `display: contents`: ele nao desenha caixa nenhuma, mas continua no
   * caminho do evento. Dentro dele mora texto PURO — "saiu ha 17 min ·
   * R$ 48,00", o avatar, o cronometro —, ou seja, o canto direito do cartao.
   * Relato do dono: "eu fico clicando no card e nada muda". A intencao
   * continua valendo inteira; o que mudou foi a parada virar CONDICIONAL
   * (`paraSoNoBotao`, que pergunta ao `closest` se o alvo e interativo).
   * Por isso as duas familias de linha seguem contadas, agora nos dois
   * eventos, e a forma antiga fica proibida por nome.
   */
  assert.equal((tela.match(/onClick=\{paraSoNoBotao\}/g) ?? []).length, 2);
  assert.equal(
    (tela.match(/onPointerDown=\{paraSoNoBotao\}/g) ?? []).length,
    2,
  );
  /* So os dois eventos de SELECAO. O fundo do dialogo de acerto para o
     `mousedown` que fecharia a janela, e isso e outra coisa: la nao ha
     cartao por baixo para selecionar. */
  assert.doesNotMatch(
    tela,
    /on(?:Click|PointerDown)=\{\((?:e|event)\) => (?:e|event)\.stopPropagation\(\)\}/,
    "parada incondicional de volta ao conteiner: o clique no texto morre",
  );
});

test("a fila limpa e uma silhueta sem caixa; so o vazio do mapa tem caixa", () => {
  /* Quatro vazios de fila (fila de saida, na rua, recolher, entregues),
     nenhum em caixa. "Recolher" ganhou o seu em 26/09/2026: "Nenhuma corrida
     para recolher agora." — dito em palavras, so com instantaneo valido. */
  assert.equal((tela.match(/className="rd-empty"/g) ?? []).length, 4);
  assert.match(tela, /className="rd-map-empty"/);
  assert.match(
    tokens,
    /--ros-text-sm: 0\.875rem;/,
    "a premissa do piso de 0.85rem",
  );
  /*
   * "O mapa e a tela" (17/09/2026): "Nenhuma entrega pendente." numa caixa
   * saiu. A fila limpa e a silhueta de uma moto em baixo-relevo (SVG inline,
   * traco em --ros-border-strong) e uma frase curta — sem borda. So o vazio
   * do MAPA (sem origem) continua na caixa tracejada: ali falta dado.
   */
  const fila = bloco(folha, '[data-ui-version="2"] .rd-empty {');
  assert.doesNotMatch(fila, /border: 1px dashed/);
  assert.match(fila, /font-size: var\(--ros-text-sm\);/);
  assert.match(fila, /color: var\(--ros-text-soft\);/);
  assert.match(tela, /<MotoSilhouette \/>/);
  assert.match(tela, /className="rd-empty-moto"/);
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-empty-moto {'),
    /stroke: var\(--ros-border-strong\);/,
  );
  assert.match(ptBR, /emptyPending: "Fila limpa — nada esperando saída"/);
  const mapa = bloco(folha, '[data-ui-version="2"] .rd-map-empty {');
  assert.match(mapa, /border: 1px dashed var\(--ros-border-strong\);/);
  assert.match(mapa, /font-size: var\(--ros-text-sm\);/);
  assert.match(mapa, /color: var\(--ros-text-soft\);/);
  assert.match(mapa, /background: var\(--ros-glass\);/);
});

test("o Leaflet emite o mesmo sinal de espera longa que a legenda promete", () => {
  /*
   * A legenda "esperando ha muito" renderiza sob os dois motores. O Leaflet
   * monta o pino pelo MESMO `deliveryPinHtml`, entao recebe o mesmo
   * `waitingLong`, do mesmo `placedAt`, pelo mesmo limite.
   */
  assert.equal(
    (leaflet.match(/deliveryPinHtml\(meta\.color, label, waitingLong\)/g) ?? [])
      .length,
    2,
    "criacao e atualizacao do pino precisam passar o sinal",
  );
  assert.doesNotMatch(leaflet, /deliveryPinHtml\(meta\.color, label\)/);
  assert.match(leaflet, /PENDING_LONG_WAIT_MINUTES/);
  assert.match(leaflet, /Date\.parse\(d\.placedAt\)/);
  assert.match(leaflet, /const nowMs = Date\.now\(\) \+ clockOffsetMs;/);
  assert.match(leaflet, /waitingLong \? "wait" : "",\s*\]\.join\(":"\)/);
  assert.match(leaflet, /showZones,\s*clockOffsetMs,\s*t,\s*onSelect,\s*\]\);/);
  assert.doesNotMatch(leaflet, /simulationArrived/);
});

test("'atrasado' no painel tem o desenho da espera longa, e os entregadores chegam em cascata", () => {
  assert.match(tela, /className="rd-intel-card is-late"/);
  const regra = bloco(folha, '[data-ui-version="2"] .rd-intel-card.is-late {');
  assert.match(regra, /--rd-tone: var\(--ros-danger\);/);
  assert.match(regra, /border-inline-start: 0\.25rem solid var\(--rd-tone\);/);
  assert.match(regra, /color: var\(--rd-tone\);/);
  assert.match(
    folha,
    /\.rd-intel-card\.is-late \.rd-intel-body span \{\s*color: var\(--rd-tone\);/,
  );
  assert.match(
    tela,
    /<details\s+className="rd-couriers rd-team ros-cascade"[\s\S]*?<summary className="rd-team-toggle">/,
    "a equipe mantem a cascata dentro de uma secao que pode ser expandida por teclado",
  );
});

test("o planejador gira na marca e avisa em perigo, por token", () => {
  const planejador = ler(
    lib,
    "..",
    "components",
    "delivery",
    "RoutePlannerPanel.tsx",
  );
  assert.match(planejador, /className="rd-route-loading">\s*<i \/>/);
  assert.match(planejador, /className="rd-route-error"/);
  /* Na coluna zero: a copia indentada dentro do bloco de movimento reduzido
     vem antes na folha e so desliga o giro. */
  assert.match(
    bloco(folha, '\n[data-ui-version="2"] .rd-route-loading i {'),
    /border-top-color: var\(--ros-brand\);/,
  );
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-route-error {'),
    /color: var\(--ros-danger\);/,
  );
  assert.match(reduzido, /\.rd-route-loading i \{\s*animation: none;/);
});

test("nada nasce acima da doca quando o snapshot chega (CLS)", () => {
  /*
   * O DEFEITO ORIGINAL: os quatro contadores nasciam JUNTO com o dado e
   * empurravam a lista ~130px (tablet: dois por linha). O portao do navegador
   * mediu CLS 0,1018 em tablet-landscape, acima do teto de 0,1. A resposta
   * de entao foi um esqueleto que reservava a mesma grade com a mesma altura.
   *
   * EM 20/09/2026 A FAIXA SAIU INTEIRA — era o mesmo filtro das abas, duas
   * vezes — e com ela a fonte do salto. O esqueleto foi junto: reservar lugar
   * para algo que nao nasce mais e codigo morto.
   *
   * ENTAO O CONTRATO MUDOU DE FORMA, E NAO DE INTENCAO. Ele deixou de cobrar
   * a existencia do esqueleto e passou a cobrar o que torna o esqueleto
   * desnecessario: a doca nao pode ter o topo dependendo de nada que chegue
   * com o dado. Enquanto o topo dela for constante, nenhuma faixa nova pode
   * empurra-la ao carregar sem que este teste caia.
   */
  /* Ha DUAS regras `.rd-panel {`: a de contencao de pintura e a de geometria.
     O ancora e a largura, que so a segunda declara. */
  const doca = /\.rd-panel \{[^}]*inline-size: var\(--rd-dock-w\);[^}]*\}/.exec(
    folha,
  )?.[0];
  assert.ok(doca, "a regra de geometria da doca sumiu");
  const topo = /inset-block-start:\s*([^;]+);/.exec(doca);
  assert.ok(topo, "a doca precisa declarar o proprio topo");
  assert.equal(
    topo[1].trim(),
    "1rem",
    `topo da doca (${topo[1].trim()}) depende de algo acima dela; uma faixa que nasca com o dado volta a empurrar a lista`,
  );
  /* E a altura maxima dela tambem nao desconta banda nenhuma acima. A conta
     e sobre DECLARACAO, nao sobre prosa: o comentario da regra cita o token
     extinto de proposito, para contar de onde a doca veio. */
  const semComentarios = doca.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(semComentarios, /--rd-counters-h/);
  /* O esqueleto da faixa e o import dele nao voltam por engano. */
  assert.doesNotMatch(tela, /rd-stats/);
  assert.doesNotMatch(tela, /from "\.\.\/\.\.\/ui\/components\/Skeleton"/);
});

/*
 * TERCEIRA RODADA (17/09/2026) — a lingua do Movimento Brasa chega aos
 * dialogos da Central e o Leaflet ganha paridade de movimento com o Mapbox.
 */

const leafletCru = ler(
  lib,
  "..",
  "components",
  "delivery",
  "LeafletDeliveryMap.tsx",
);
const entregadores = semComentarios(
  ler(lib, "..", "components", "delivery", "CourierOperationsModal.tsx"),
);
const ifood = semComentarios(
  ler(lib, "..", "components", "delivery", "IfoodDriverModal.tsx"),
);
/*
 * A "Nova entrega" vive dentro do "Novo pedido" (W3, 09/11/2026): o dialogo e
 * o do modal novo, e o passo de cliente e endereco leva a folha propria.
 */
const novaEntrega = semComentarios(
  ler(lib, "..", "features", "novo-pedido", "NovoPedidoModal.tsx"),
);
const folhaNovoPedido = ler(lib, "..", "features", "novo-pedido", "novo-pedido.css");
const folhaNovaEntrega = ler(
  lib,
  "..",
  "features",
  "novo-pedido",
  "entrega",
  "novo-pedido-entrega.css",
);
const passoEntrega = semComentarios(
  ler(lib, "..", "features", "novo-pedido", "entrega", "ClienteEntrega.tsx"),
);
const portaoDesign = ler(raiz, "scripts", "check-web-design-contract.mjs");

test("o Leaflet emite os mesmos sinais de movimento que o Mapbox, pelos mesmos criterios", () => {
  /*
   * Cada classe que o Mapbox acende num marcador (`flash("is-...")` ou
   * `classList.toggle("is-...")`) o Leaflet acende tambem — ou o arquivo do
   * Leaflet diz, em comentario, por que nao (`sem paridade: is-...`). Lista
   * derivada do Mapbox, nao escrita aqui: um sinal novo la reprova aqui ate
   * ganhar o par ou a excecao.
   */
  const emitidasPeloMapbox = new Set(
    [...mapa.matchAll(/(?:flash|toggle)\(\s*"(is-[a-z-]+)"/g)].map((m) => m[1]),
  );
  for (const sinal of [
    "is-moving",
    "is-new",
    "is-arrived-burst",
    "is-dispatch-ping",
  ]) {
    assert.ok(
      emitidasPeloMapbox.has(sinal),
      `o Mapbox deixou de emitir ${sinal}`,
    );
  }
  for (const sinal of emitidasPeloMapbox) {
    const emite = new RegExp(
      `(?:flashMarkerClass\\([^;]*?|toggle\\()"${sinal}"`,
    ).test(leaflet);
    const excecao = leafletCru.includes(`sem paridade: ${sinal}`);
    assert.ok(
      emite || excecao,
      `o Mapbox emite ${sinal}; o Leaflet nem emite nem explica a excecao`,
    );
  }
  /* E a folha tem o par `.rd-lf-marker.is-*` de cada sinal de movimento que
     o Mapbox acende (`is-static`/`is-interactive` sao a raiz do marcador do
     Mapbox, nao movimento: o Leaflet resolve isso pelo `interactive` dele). */
  for (const sinal of emitidasPeloMapbox) {
    if (leafletCru.includes(`sem paridade: ${sinal}`)) continue;
    assert.ok(
      folha.includes(`.rd-mbx-marker.${sinal}`),
      `.rd-mbx-marker.${sinal} sem regra na folha`,
    );
    assert.ok(
      folha.includes(`.rd-lf-marker.${sinal}`),
      `.rd-mbx-marker.${sinal} tem regra e .rd-lf-marker.${sinal} nao`,
    );
  }
  assert.match(leaflet, /className: "rd-vehicle-marker rd-lf-marker"/);
  assert.equal(
    (leaflet.match(/className: "rd-lf-marker"/g) ?? []).length,
    3,
    "origem, pino novo e pino atualizado carregam a raiz `.rd-lf-marker`",
  );

  /* Os MESMOS criterios do Mapbox. */
  // 1. em movimento: trocada so na transicao, gated em reduce-motion.
  assert.match(
    leaflet,
    /function setVehicleMoving\(vehicle: Vehicle, nextMoving: boolean\) \{\s*if \(vehicle\.moving === nextMoving\) return;/,
  );
  // 26/09/2026: o criterio mora em `inMotion`, que tambem mantem o laco vivo
  // (antes o laco do Leaflet seguia acordado com `simSpeed` 0). Mesmo criterio
  // do Mapbox, agora nos dois usos.
  assert.match(
    leaflet,
    /const inMotion = fraction < 1 && simSpeed > 0 && vehicle\.total > 0;\s*moving \|\|= inMotion;\s*setVehicleMoving\(vehicle, inMotion && !reduceMotion\);/,
  );
  // 2. chegada: `fraction` cruza 1 nesta vida do laco.
  assert.match(
    leaflet,
    /fraction === 1 &&\s*vehicle\.lastFraction >= 0 &&\s*vehicle\.lastFraction < 1 &&\s*!reduceMotion\s*\) \{\s*flashMarkerClass\(vehicle\.root, "is-arrived-burst", "rd-veh-arrive"\);/,
  );
  // 3. pino novo: mesmo snapshot (mesmo showDelivered), depois do enquadramento.
  assert.match(
    leaflet,
    /const settled =\s*lastFitSignature\.current === "fitted" && !prefersReducedMotion\(\);/,
  );
  assert.match(
    leaflet,
    /const sameLayer =\s*prevSnapshot !== null && prevSnapshot\.showDelivered === showDelivered;/,
  );
  assert.match(
    leaflet,
    /const enter = settled && sameLayer && !prevSnapshot\.ids\.has\(d\.id\);/,
  );
  assert.match(
    leaflet,
    /prevSnapshotIds\.current = \{ ids: desiredDeliveryIds, showDelivered \};/,
  );
  // 4. veiculo novo (nao a troca de assinatura): a origem dispara o anel.
  assert.match(
    leaflet,
    /if \(!currentVehicle && settled\) \{\s*flashMarkerClass\(\s*originShape\.current\?\.marker\.getElement\(\),\s*"is-dispatch-ping",\s*"rd-dispatch-ping",/,
  );
  /* Sai no animationend/animationcancel do keyframe nomeado; sem timer;
     a unica porta rAF pertence ao scheduler compartilhado, sem laco extra. */
  assert.match(
    leaflet,
    /if \(\(event as AnimationEvent\)\.animationName !== animationName\) return;/,
  );
  assert.match(leaflet, /root\.addEventListener\("animationend", done\);/);
  assert.match(leaflet, /root\.addEventListener\("animationcancel", done\);/);
  assert.doesNotMatch(leaflet, /setTimeout\([^)]*classList/);
  assert.equal(
    (leaflet.match(/window\.requestAnimationFrame\(tick\)/g) ?? []).length,
    1,
  );
  assert.match(leaflet, /const loop = createMapAnimationLoop\(/);
  /* O sinal rapido pausa parado nos dois motores. */
  assert.match(
    folha,
    /\.rd-lf-marker:not\(\.is-moving\) \.rd-veh-signal,\s*\.rd-mbx-marker:not\(\.is-moving\) \.rd-veh-signal \{\s*animation-play-state: paused;/,
  );
});

test("os quatro dialogos nascem no toque, na mola do sistema, e param sem movimento", () => {
  /*
   * ORIGEM (docs/movimento-brasa.md): cada dialogo escreve --ros-origin-x/y
   * no proprio elemento antes do primeiro quadro (a mesma tecnica de
   * ui/components/Modal.tsx), e a folha escala a partir dali na mola.
   */
  const gancho =
    /useLayoutEffect\(\(\) => \{\s*if \(dialogRef\.current\) applyPressOrigin\(dialogRef\.current\);\s*\}, \[\]\);/;
  for (const [nome, fonte] of [
    ["acerto de contas", modalAcerto],
    ["entregadores", entregadores],
    ["entregador do iFood", ifood],
    ["nova entrega", novaEntrega],
  ]) {
    assert.match(fonte, gancho, `${nome}: o dialogo nao le a origem do toque`);
    assert.match(
      fonte,
      /import \{ applyPressOrigin \} from "\.\.\/\.\.\/ui\/press-origin";/,
      `${nome}: importa applyPressOrigin`,
    );
    /* O portal proprio continua (operational-dialogs-contract casa a linha). */
    assert.match(fonte, /import \{ createPortal \} from "react-dom";/);
  }
  const origem =
    /transform-origin: var\(--ros-origin-x, 50%\) var\(--ros-origin-y, 50%\);/;
  const abertura = bloco(
    folha,
    '[data-ui-version="2"] .rd-modal,\n[data-ui-version="2"] .rd-settlement,\n[data-ui-version="2"] .rd-ifood-driver {',
  );
  assert.match(abertura, origem);
  assert.match(
    abertura,
    /animation: rd-dialog-in var\(--ros-duration-spring\) var\(--ros-ease-spring\)\s*both;/,
  );
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-modal-backdrop {'),
    /animation: rd-backdrop-in var\(--ros-duration-base\) var\(--ros-ease-standard\)\s*both;/,
  );
  /* No celular a folha inferior sobe na mola de gaveta. */
  assert.match(
    folha,
    /@media \(max-width: 700px\) \{\s*\[data-ui-version="2"\] \.rd-settlement \{\s*transform-origin: 50% 100%;\s*animation: rd-sheet-in var\(--ros-duration-drawer\) var\(--ros-ease-drawer\)/,
  );
  /* O entregador do iFood partilha o .rd-modal-backdrop, que no celular cola
     no rodape: sobe como folha, igual ao .rd-modal (um comentario no CSS diz
     por que; a folha e lida crua, por isso o comentario e tolerado aqui). */
  assert.match(
    folha,
    /@media \(max-width: 640px\) \{\s*(?:\/\*[\s\S]*?\*\/\s*)?\[data-ui-version="2"\] \.rd-modal,\s*\[data-ui-version="2"\] \.rd-ifood-driver \{\s*transform-origin: 50% 100%;\s*animation: rd-sheet-in var\(--ros-duration-drawer\) var\(--ros-ease-drawer\)/,
  );
  /* Silencio: os quatro param. */
  for (const seletor of [
    '[data-ui-version="2"] .rd-modal-backdrop,',
    '[data-ui-version="2"] .rd-modal,',
    '[data-ui-version="2"] .rd-settlement,',
    '[data-ui-version="2"] .rd-ifood-driver,',
  ]) {
    assert.ok(reduzido.includes(seletor), `${seletor} nao para sem movimento`);
  }
  /* A "Nova entrega" abre dentro do "Novo pedido" (W3), sem a folha da
     Central: o dialogo nasce no toque na mola do sistema (folha do modal), o
     passo de endereco leva a folha propria, e as duas estao no portao de
     superficies planas desde o PR em que nasceram. */
  assert.match(novaEntrega, /import "\.\/novo-pedido\.css";/);
  assert.match(novaEntrega, /className="ds-modal-backdrop np-scrim"/);
  assert.match(novaEntrega, /className="ds-modal np-modal"/);
  assert.match(passoEntrega, /import "\.\/novo-pedido-entrega\.css";/);
  assert.match(bloco(folhaNovoPedido, ".np-modal.ds-modal {"), origem);
  assert.match(folhaNovoPedido, /animation: np-modal-in 360ms var\(--ros-ease-spring\) both;/);
  assert.match(
    folhaNovoPedido,
    /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*animation-name: np-fade !important/,
  );
  assert.match(
    folhaNovaEntrega,
    /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*animation-name: np-fade !important/,
  );
  assert.doesNotMatch(folhaNovoPedido, /gradient\(/);
  assert.doesNotMatch(folhaNovaEntrega, /gradient\(/);
  assert.match(portaoDesign, /"apps\/web\/src\/features\/novo-pedido\/novo-pedido\.css",/);
  assert.match(
    portaoDesign,
    /"apps\/web\/src\/features\/novo-pedido\/entrega\/novo-pedido-entrega\.css",/,
  );
});

test("o acerto de contas e superficie plana por token, com o total em mono e o metodo no tom", () => {
  /* O tom vem do `data-method` que a tela emite; um tom por metodo. */
  assert.match(modalAcerto, /data-method=\{option\.tone\}/);
  assert.match(modalAcerto, /aria-pressed=\{selected\}/);
  for (const metodo of ["cash", "pix", "card", "voucher", "prepaid"]) {
    assert.match(
      folha,
      new RegExp(
        `\\.rd-settlement-method\\[data-method="${metodo}"\\] \\{\\s*--rd-tone: var\\(--ros-`,
      ),
      `o metodo ${metodo} perdeu o tom`,
    );
  }
  const escolhido = bloco(
    folha,
    '[data-ui-version="2"] .rd-settlement-method.is-selected {',
  );
  assert.match(escolhido, /border-inline-start-color: var\(--rd-tone\);/);
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-settlement-method {'),
    /border-inline-start: 0\.25rem solid transparent;/,
  );
  const total = bloco(
    folha,
    '[data-ui-version="2"] .rd-settlement-total strong {',
  );
  assert.match(total, /font-family: var\(--ros-font-mono\);/);
  assert.match(total, /font-variant-numeric: tabular-nums;/);
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-settlement-total {'),
    /background: var\(--ros-surface-soft\);/,
  );
  /* Botoes com 2.75rem e brasa (o contrato bidirecional acima ja casa os
     handlers com as regras `.is-pressed::after`). */
  for (const seletor of [
    '[data-ui-version="2"] .rd-settlement-method {',
    '[data-ui-version="2"] .rd-settlement-action {',
    '[data-ui-version="2"] .rd-map-retry {',
    '[data-ui-version="2"] .rd-settlement > header button {',
  ]) {
    assert.match(bloco(folha, seletor), /min-block-size: 2\.75rem;/);
  }
  assert.equal(
    (
      modalAcerto.match(
        /className="rd-settlement-action(?: is-primary)?"\s*onPointerDown=\{emberPointerDown\}/g,
      ) ?? []
    ).length,
    2,
  );
  /* O troco no tom de sucesso por token, nunca hex cru. */
  const troco = bloco(folha, '[data-ui-version="2"] .rd-cash-received > div {');
  assert.match(troco, /--rd-tone: var\(--ros-success\);/);
  assert.match(troco, /border-inline-start: 0\.25rem solid var\(--rd-tone\);/);
  /* Nenhum hex cru entrou com esta rodada: os sete de antes (o branco do
     contorno dos pinos, a etiqueta do veiculo e o vermelho do iFood) sao o
     teto, e so tokens.css pode ter cor nova. */
  assert.ok(
    (folha.replace(/\/\*[\s\S]*?\*\//g, "").match(/#[0-9a-f]{3,8}\b/gi) ?? [])
      .length <= 7,
    "hex cru novo em delivery-v2.css: cor nova nasce em tokens.css",
  );
  /* Os selos do mapa na caixa tracejada, por token. O tamanho desceu um
     degrau em 19/09/2026 (`sm` -> `xs`), quando o dono pediu os avisos "bem
     menores"; o que este assert guarda e que ele continue vindo da ESCALA e
     nao de um valor solto. */
  const selo = bloco(folha, ".rd-map-degraded,\n.rd-map-notice {");
  assert.match(selo, /border: 1px dashed var\(--ros-border-strong\);/);
  assert.match(selo, /font-size: var\(--ros-text-xs\);/);
  /* E eles NAO ganham temporizador: sao ESTADO ("voce esta vendo o mapa
     simples", "a camada de alcance nao esta desenhando"), nao evento. Um selo
     de estado que evapora deixa a tela mentindo por omissao enquanto o estado
     continua valendo — e quem mede cobertura no mapa decide em cima disso.
     Quem some sozinha e a faixa do link, que e evento. */
  assert.doesNotMatch(
    tela,
    /setTimeout\([^)]*setMapboxFailed/,
    "o selo do motor degradado nao pode virar temporario",
  );
});

/*
 * SEGUNDA RODADA DO CORRETOR (18/09/2026) — o que os revisores derrubaram
 * ao perturbar a folha: o vidro, a coluna de 4px, o movimento novo sob
 * movimento reduzido, o cartao selecionado de 84px e a barra de progresso.
 */

test("o vidro e um material: o tom translucido nos DOIS temas, sem desfoque desde 04/10/2026", () => {
  /*
   * O defeito blocking da rodada 1 foi o vidro sem blur (uma copia
   * `-webkit-` DEPOIS da padrao fazia o minificador descartar a padrao).
   * Tirar o blur, ou o token do bloco escuro, passava por todos os portoes.
   *
   * 18/09/2026 (desempenho): o raio caiu de 16px para 10px e o tom subiu
   * (claro 0,78 -> 0,84; escuro 0,72 -> 0,80) porque o blur DESLIGA enquanto
   * o mapa se mexe (`data-map-busy`, delivery-map-performance.test.mjs) e o
   * texto apagado precisa ler sobre o vidro sem blur. As tres verdades novas
   * ficam presas aqui; voltar a 16px ou aos tons antigos reprova.
   *
   * 04/10/2026 (MacBook Intel do dono): o desfoque saiu de vez. A GPU
   * integrada foi a 93-95% com Entregas aberta — o compositor refazia o blur
   * de cada vidro a cada quadro do mapa por baixo. O material agora e o TOM
   * (os mesmos 0,84/0,80, que ja liam sem blur) e a borda; `none` explicito,
   * porque a folha legada (styles.css) ainda borra `.rd-legend` e
   * `.rd-map-tools`. Voltar a borrar, em qualquer raio, reprova.
   */
  const vidro = bloco(folha, '[data-ui-version="2"] .rd-glass {');
  assert.match(
    vidro,
    /background: var\(--ros-glass\);[\s\S]*backdrop-filter: none;/,
  );
  assert.doesNotMatch(vidro, /-webkit-backdrop-filter/);
  assert.match(vidro, /border: 1px solid var\(--ros-border\);/);
  assert.doesNotMatch(
    folha,
    /backdrop-filter:\s*blur\(/,
    "nenhum vidro desta folha volta a borrar o mapa",
  );
  assert.equal(
    (tokens.match(/^\s*--ros-glass:/gm) ?? []).length,
    2,
    "--ros-glass nasce nos dois blocos de tema",
  );
  assert.match(tokens, /--ros-glass: rgba\(243, 239, 231, 0\.84\);/);
  assert.match(tokens, /--ros-glass: rgba\(23, 23, 25, 0\.8\);/);
  /* Cada vidro da tela leva a classe. */
  for (const classe of [
    "rd-panel rd-glass",
    "rd-map-tools rd-glass",
    "rd-legend rd-glass",
  ]) {
    assert.ok(tela.includes(`className="${classe}"`), `${classe} sem vidro`);
  }
});

test("a coluna de 4px e o ESTADO, e o tom nasce do data-status", () => {
  /* O mockup: `.card::before { width:4px; background:var(--tone) }`. */
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-row::before {'),
    /inline-size: 0\.25rem;\s*background: var\(--rd-tone\);/,
  );
  for (const [estado, token] of [
    ["PENDING", "warning"],
    ["ASSIGNED", "info"],
    ["DISPATCHED", "table-payment"],
    ["DELIVERED", "success"],
  ]) {
    assert.match(
      folha,
      new RegExp(
        `\\.rd-row\\[data-status="${estado}"\\] \\{\\s*--rd-tone: var\\(--ros-${token}\\);`,
      ),
      `${estado} perdeu o tom ${token}`,
    );
  }
  assert.match(
    folha,
    /\.rd-row\[data-waiting="long"\] \{\s*--rd-tone: var\(--ros-danger\);/,
  );
  /* O tom tinge codigo e valor, como o mockup pede. */
  /* `flex: none` entrou na frente em 19/09/2026, quando o codigo e o nome do
     entregador deixaram de ser uma string so: o codigo nao encolhe, e quem
     recebe a reticencia passou a ser o nome — o unico campo legivel por
     gente, e o que a reticencia comia antes. */
  assert.match(
    folha,
    /\.rd-row-code \{\s*flex: none;\s*color: var\(--rd-tone\);/,
  );
  assert.match(
    folha,
    /\.rd-row-courier-name \{[^}]*text-overflow: ellipsis;/,
    "o nome do entregador perdeu a reticencia propria",
  );
  /* O VALOR MUDOU DE COLUNA em 19/09/2026, e o tom foi junto.

     O carimbo era uma FRASE com o dinheiro dentro ("saiu ha 17 min ·
     R$ 12,60") na coluna direita, que mede o botao (84px). Frase de 150px em
     84 quebra, e a captura do dono mostrou o pior caso: nome partido,
     dinheiro grudado nele e o separador sozinho numa terceira linha. O tempo
     foi para a coluna das frases; o dinheiro ficou sozinho na dos alinhados.
     O que este assert guarda continua sendo o mesmo: o tom tinge o VALOR. */
  assert.match(folha, /\.rd-row-money b \{\s*color: var\(--rd-tone\);/);
  /* E o tempo nao pode voltar a carregar dinheiro dentro dele. */
  assert.doesNotMatch(
    tela,
    /className="rd-row-ago"[\s\S]{0,400}?brl\(d\.totalCents\)/,
  );
});

test("todo movimento novo para sem movimento: vidros, cascata, coluna, pino", () => {
  for (const seletor of [
    '[data-ui-version="2"] .rd-panel,',
    '[data-ui-version="2"] .rd-map-tools,',
    '[data-ui-version="2"] .rd-map-kind,',
    '[data-ui-version="2"] .rd-sim,',
    '[data-ui-version="2"] .rd-legend {',
  ]) {
    assert.ok(reduzido.includes(seletor), `${seletor} nao para sem movimento`);
  }
  assert.match(
    reduzido,
    /\.rd-legend \{\s*animation: none;\s*transition: none;/,
  );
  assert.match(
    reduzido,
    /\.rd-row\[data-waiting="long"\]::before \{\s*animation: none;/,
  );
  assert.match(reduzido, /\.rd-row-prog i,/);
  /* A cascata e de ui/components.css: o bloco reduzido vem DEPOIS das regras
     `.ros-cascade > *` (antes vinha antes e perdia por ordem — todos os
     filhos animavam). */
  const cascata = ler(lib, "..", "ui", "components.css");
  const depois = cascata.slice(
    cascata.indexOf(".ros-cascade > :nth-child(n + 8)"),
  );
  assert.match(
    depois,
    /@media \(prefers-reduced-motion: reduce\) \{\s*\.ros-cascade > \*,\s*\.ros-cascade > :first-child \{\s*animation: none;/,
  );
});

test("o cartao selecionado fica nos 84px do mockup: a segunda linha abre a pedido", () => {
  /*
   * Selecionar so poe o anel, a superficie elevada e o botao da marca. As
   * acoes secundarias (iFood/Avisar/Desistir; Entregar/Retornou/Trocar/
   * Tirar/Avisar) abrem a segunda linha pelo botao "mais" (44px) — como o
   * seletor de entregadores, por cima do cartao — e sair da selecao a fecha.
   */
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-row {'),
    /min-block-size: 5\.25rem;\s*padding: 0 0\.75rem 0 1rem;/,
  );
  assert.equal((tela.match(/\(selected && moreOpen\)/g) ?? []).length, 2);
  assert.doesNotMatch(tela, /\(selected && secondary\)/);
  assert.equal(
    (tela.match(/if \(!selected\) setMoreOpen\(false\);/g) ?? []).length,
    2,
  );
  assert.equal((tela.match(/className="rd-btn rd-btn-more"/g) ?? []).length, 2);
  assert.match(tela, /aria-expanded=\{moreOpen\}/);
  assert.match(tela, /aria-label=\{t\("delivery\.routes\.moreActions"\)\}/);
  assert.match(ptBR, /moreActions: "Mais ações"/);
  assert.match(enUS, /moreActions: "More actions"/);
  /* O circulo le a MESMA regua nas duas dimensoes. Antes eram dois `2.75rem`
     escritos a mao em blocos separados por 900 linhas, que se encontravam por
     coincidencia de numeros. */
  assert.match(
    bloco(folha, '[data-ui-version="2"] .rd-btn-more {'),
    /inline-size: var\(--rd-action-h\);\s*block-size: var\(--rd-action-h\);\s*padding: 0;/,
  );
  /* Os handlers continuam os mesmos: nada de logica nova na segunda linha. */
  for (const handler of [
    "onClick={() => onDeliver(d.id)}",
    "onClick={() => onReturn(d.id)}",
    "onClick={() => onUnassign(d.id)}",
    "onClick={() => onCallIfoodDriver(d.id)}",
  ]) {
    assert.ok(tela.includes(handler), `${handler} sumiu da segunda linha`);
  }
});

test("a barra de progresso e do relogio real, e sai sob o acelerador", () => {
  /*
   * `dispatchedAt` e `routeDurationSec` sao do servidor; o tempo decorrido e
   * o do relogio da tela. O acelerador da simulacao (10x/60x) nao vira dado:
   * com ele ligado a barra nao e renderizada.
   */
  assert.match(
    tela,
    /const realElapsedSec = \(nowMs - Date\.parse\(d\.dispatchedAt\)\) \/ 1000;/,
  );
  assert.match(
    tela,
    /if \(simSpeed === 1\)\s*progress = Math\.min\(1, Math\.max\(0, realElapsedSec \/ countdownSec\)\);/,
  );
  /* `elapsedSec` e o relogio ACELERADO; so `realElapsedSec` pode dividir. */
  assert.doesNotMatch(tela, /[^l]elapsedSec \/ countdownSec/);
  /*
   * O DENOMINADOR DEIXOU DE SER A PERNA na parada encadeada (19/09/2026).
   *
   * `routeDurationSec` mede a perna (parada anterior -> esta) e `dispatchedAt`
   * marca a saida da LOJA: na parada 2 a barra enchia — e o cronometro vencia
   * — com a moto ainda na primeira casa. `promisedFromStoreSec` e o
   * `etaMinutes` cumulativo, o MESMO tempo contra o qual `simulationArrived`
   * ja media. Na primeira parada e na entrega solta nada muda: `countdownSec`
   * cai em `d.routeDurationSec`.
   */
  assert.match(
    tela,
    /const countdownSec =\s*\(runStop && runStop\.index > 1 \? promisedFromStoreSec\(d\) : null\) \?\?\s*d\.routeDurationSec;/,
  );
  assert.match(
    tela,
    /\{progress !== null && \(\s*<span className="rd-row-prog"/,
  );
});

test("no estreito a folha fechada usa a largura inteira (sem canto da Sinapse), e o kbd some", () => {
  const estreito = folha.slice(folha.indexOf("@media (max-width: 760px) {"));
  assert.match(estreito, /\.rd-triage-search kbd \{\s*display: none;/);
  /* Ate 03/10/2026 a linha "aba | busca" parava antes do botao flutuante da
     Sinapse; o botao saiu do painel (decisao do dono) e nenhuma regra das
     Entregas guarda mais o canto dele. */
  assert.doesNotMatch(
    estreito,
    /\.rd-page\[data-dock="closed"\] \.rd-panel \{\s*padding-inline-end:/,
  );
  assert.doesNotMatch(
    folha,
    /3\.875rem|3\.125rem \+ 0\.5rem/,
    "nenhum recuo do botao da Sinapse",
  );
  /* Tablet e estreito: a legenda e UMA linha rolavel, como a pilula do mockup. */
  const tablet = folha.slice(
    folha.indexOf("@media (max-width: 1024px) {"),
    folha.indexOf("@media (max-width: 760px) {"),
  );
  assert.match(
    tablet,
    /\.rd-map-kind ~ \.rd-legend \{\s*flex-wrap: nowrap;[\s\S]*?overflow-x: auto;\s*scrollbar-width: none;/,
  );
});

/*
 * O CODIGO DA PORTA CHEGA A DOCA (19/09/2026).
 *
 * O servidor sorteia seis digitos no despacho quando o motoboy vai receber
 * acima do limite na porta, ou quando o sistema NAO SABE quanto ele vai
 * receber (`delivery-door-code.ts` escreve as duas razoes). O cliente le o
 * numero no rastreio publico, o entregador o digita no Portal — e a Central
 * nao dizia nada. O operador atendia o telefone de um motoboy travado na porta
 * sem entender por que o "Entreguei" dele nao passava, e a unica saida
 * (liberar, com motivo escrito) ficava atras de um botao que a tela nao tinha
 * motivo para desenhar.
 *
 * Estes contratos guardam o que a doca passou a dizer e, principalmente, as
 * tres coisas que ela nao pode voltar a fazer: mostrar o codigo, inventar um
 * motivo que o servidor nao mandou, e oferecer a liberacao a quem nao pode.
 */

test("a rota de liberar existe com permissao PROPRIA, e o cliente a chama", () => {
  assert.match(
    controlador,
    /@RequirePermissions\('delivery\.code\.waive'\)\s*\n\s*@Post\(':id\/code\/waive'\)/,
    "a premissa: liberar nao herda de `delivery.cancel` — cancelar MATA a entrega, liberar deixa ela SEGUIR sem a prova de que o motoboy chegou",
  );
  assert.match(
    clienteApi,
    /deliveryCodeWaive\(token: string, id: string, reason: string\)/,
    "sem funcao no cliente, a rota do servidor e uma porta sem maçaneta",
  );
  assert.match(clienteApi, /`\/delivery\/\$\{id\}\/code\/waive`/);
  /*
   * A CHAVE DE IDEMPOTENCIA E SORTEADA POR ENVIO (19/09/2026), como a do
   * cancelamento. Ja foi estavel, amarrada a `(id, version)`, para que a
   * retentativa de um timeout voltasse com a primeira resposta em vez do 409
   * `DELIVERY_CODE_NOT_PENDING` do CAS. So que o kernel fecha a impressao
   * digital sobre o CORPO (`idempotency.service.ts`) e o corpo daqui e um
   * MOTIVO ESCRITO A MAO: quem liberava com "Cliente sem bateria", perdia a
   * resposta num timeout de gateway e reabria a tela — a `version` nao mudou,
   * porque nada voltou para muda-la — para escrever "sem bateria" mandava a
   * MESMA chave com corpo DIFERENTE e levava `CONFLICT_FINGERPRINT`, um
   * conflito que nao explica nada a ninguem, com a entrega travada na rua.
   * Sorteada, a segunda chamada volta como o 409 NOMEADO, que a tela sabe
   * dizer. Este contrato guarda a ausencia: uma chave estavel aqui e a
   * volta do conflito mudo.
   */
  const waive = /deliveryCodeWaive\([\s\S]*?\n  \},/.exec(clienteApi)?.[0];
  assert.ok(waive, "a funcao de liberar sumiu do cliente");
  assert.doesNotMatch(
    waive,
    /idempotencyKey/,
    "chave estavel aqui devolve CONFLICT_FINGERPRINT quando o operador reescreve o motivo na retentativa",
  );
  assert.match(
    servico,
    /deliveryCodeVerifiedAt: null,\s*deliveryCodeWaivedAt: null,/,
    "a premissa do CAS: o servidor so libera o que ainda esta pendente",
  );
});

test("a tela pede `delivery.code.waive` e nao engole a recusa", () => {
  assert.match(
    tela,
    /const canWaiveCode = permissions\.includes\("delivery\.code\.waive"\)/,
    "a tela precisa ler a MESMA chave que o servidor exige",
  );
  const mutacao = /const waiveCodeMut = useMutation\(\{[\s\S]*?\n  \}\);/.exec(
    tela,
  )?.[0];
  assert.ok(mutacao, "a mutacao da liberacao sumiu da tela");
  assert.match(
    mutacao,
    /requireCurrentPermission\("delivery\.code\.waive"\)/,
    "a guarda local evita o toque que o servidor recusaria com 403",
  );
  assert.match(
    mutacao,
    /onError: \(error: unknown\) => \{\s*failed\("delivery\.routes\.codeWaiveError"\)\(error\);\s*void invalidate\(\);/,
    "toda mutacao desta tela tem onError — e esta ainda refresca a linha, porque o 409 mais provavel e `DELIVERY_CODE_NOT_PENDING` e a entrega ja nao espera codigo",
  );
  assert.match(mutacao, /onSuccess: invalidate/);
  /* Sem a permissao nao ha botao morto: a acao NAO nasce. */
  assert.match(
    tela,
    /const canWaive = canWaiveCode && awaitsCode;/,
    "a acao so existe onde ha codigo pendente E quem pode liberar",
  );
  assert.match(tela, /\{canWaive && \(\s*<button/);
});

test("liberar exige motivo, no mesmo campo e no mesmo minimo do cancelamento", () => {
  assert.match(
    dto,
    /class WaiveDeliveryCodeDto[\s\S]*?@MinLength\(3\)[\s\S]*?@MaxLength\(200\)/,
    "a premissa do minimo: o servidor aceita de 3 a 200",
  );
  assert.match(
    tela,
    /const waiveReady = waiveReason\.trim\(\)\.length >= 3;/,
    "pedir menos que o servidor so empurraria a recusa para depois do toque",
  );
  /*
   * O CAMPO E O MESMO (`.rd-swap-reason`), e isso e a decisao: pedir a mesma
   * coisa de duas maneiras obrigaria o operador a aprender as duas.
   */
  assert.equal(
    (tela.match(/className="rd-swap-reason"/g) ?? []).length,
    3,
    "o motivo da troca, o da desistencia e o da liberacao usam o MESMO campo",
  );
  assert.match(
    tela,
    /placeholder=\{t\("delivery\.routes\.codeWaiveReason"\)\}/,
  );
  assert.match(
    tela,
    /disabled=\{busy \|\| !waiveReady\}[\s\S]*?delivery\.routes\.codeWaiveConfirm/,
    "o botao so destrava com motivo utilizavel",
  );
  assert.match(
    tela,
    /onWaiveCode\(d\.id, waiveReason\.trim\(\)\)/,
    "o motivo aparado e tudo que sobe: a `version` saiu junto com a chave estavel",
  );
});

test("o valor do codigo nao chega ao painel: nem no tipo, nem na tela, nem no catalogo", () => {
  /*
   * O servidor projeta TRES campos e nenhum deles e o numero: quem le o codigo
   * e o CLIENTE, no rastreio publico, e o motoboy o recebe da boca dele na
   * porta. Um codigo no painel viraria um codigo ditado por telefone — e ai
   * ele nao prova mais que alguem chegou.
   */
  for (const campo of [
    "requiresCode: boolean;",
    "codeReason: string | null;",
    "codeAttemptsLeft: number | null;",
  ]) {
    assert.ok(
      clienteApi.includes(campo),
      `\`${campo}\` sumiu do tipo da entrega — campo que o servidor manda e o cliente nao declara e campo que ninguem le`,
    );
  }
  assert.doesNotMatch(
    clienteApi,
    /\bdeliveryCode\b\s*[:?]/,
    "o cliente nao pode declarar o valor do codigo",
  );
  for (const [nome, fonte] of [
    ["a tela", tela],
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    assert.doesNotMatch(
      fonte,
      /d\.deliveryCode\b|\bdeliveryCode\b/,
      `${nome} nao pode tocar no valor do codigo da porta`,
    );
  }
  /* E o corpo da liberacao leva SO o motivo: quem libera nem sabe o numero. */
  const liberacao = /deliveryCodeWaive\([\s\S]*?\n  \},/.exec(clienteApi)?.[0];
  assert.ok(liberacao, "a funcao de liberar sumiu do cliente");
  const corpo = /body: \{[^}]*\}/.exec(liberacao)?.[0];
  assert.equal(
    corpo,
    "body: { reason }",
    "o corpo da liberacao leva SO o motivo — quem libera nem sabe o numero",
  );
});

test("o selo diz POR QUE espera — e cala quando o servidor nao manda motivo", () => {
  /*
   * `codeReason` e uma coluna: pode chegar vazia, e pode chegar com um motivo
   * que esta versao da tela nao conhece. Nos dois casos o selo diz so que a
   * parada espera codigo. Escolher `VALOR_ALTO` no chute poria um numero alto
   * na cabeca do operador numa entrega em que o sistema so admitiu nao saber —
   * e "R$ 0,00" no lugar de "nao sei" ja custou um PR inteiro neste repo.
   */
  assert.match(
    tela,
    /const CODE_REASON_KEYS: Record<string, string> = \{\s*VALOR_ALTO: "delivery\.routes\.codeReasonHighValue",\s*VALOR_DESCONHECIDO: "delivery\.routes\.codeReasonUnknownValue",\s*\};/,
    "os dois motivos do servidor precisam ter frase propria",
  );
  assert.match(
    servico,
    /codeReason: codigoPendente\(d\) \? \(d\.deliveryCodeReason \?\? null\) : null,/,
    "a premissa: o servidor manda `null` quando nao ha motivo a dizer",
  );
  assert.match(
    tela,
    /const codeReasonKey = d\.codeReason \? CODE_REASON_KEYS\[d\.codeReason\] : null;/,
  );
  assert.match(
    tela,
    /codeReasonKey\s*\?\s*t\(codeReasonKey\)\s*:\s*t\("delivery\.routes\.codeWaiting"\)/,
    "sem motivo conhecido, o selo diz apenas que a parada espera codigo",
  );
  /* A contagem so aparece quando o SERVIDOR a manda, e nunca no lugar dela. */
  assert.match(
    tela,
    /typeof codeAttemptsLeft === "number" && codeAttemptsLeft > 0/,
    "um numero suposto viraria `restam 5 tentativas` numa entrega que gastou quatro",
  );
});

test("tentativas esgotadas: a doca diz que so a loja destrava", () => {
  /*
   * Zero e zero; `null` e "nao ha codigo pendente", nao "cinco tentativas".
   * A comparacao estrita existe por isso: `!codeAttemptsLeft` diria "travada"
   * para a entrega que nunca exigiu codigo.
   */
  assert.match(
    tela,
    /const codeLocked = awaitsCode && codeAttemptsLeft === 0;/,
    "a comparacao tem de ser estrita",
  );
  assert.match(tela, /t\("delivery\.routes\.codeLocked"\)/);
  /*
   * A frase NAO manda tentar de novo — seria mentira, e o motoboy ficaria
   * tentando na calcada. E a mesma decisao que o Portal ja tomou.
   */
  assert.match(
    ptBR,
    /codeLocked:\s*\n\s*"As tentativas acabaram: o entregador não consegue mais tentar\. Só a loja libera esta entrega\.",/,
  );
  assert.match(
    enUS,
    /codeLocked:\s*\n\s*"Attempts are gone: the courier cannot try again\. Only the store can release this delivery\.",/,
  );
  assert.doesNotMatch(ptBR, /codeLocked:[^\n]*tente de novo/i);
});

test("a espera pelo codigo vai para a BORDA ESQUERDA, nunca no vermelho da marca", () => {
  /*
   * Borda ESQUERDA e ESTADO; o vermelho da marca (`--ros-focus-color`) diz "e
   * este cartao", nunca "este cartao esta preso". A coluna de 4px ja carrega
   * pendente/atribuida/em rota/entregue e o retorno vencido — esperar codigo
   * entra pela MESMA porta, com o mesmo `--rd-tone`.
   */
  assert.match(
    folha,
    /\.rd-row\[data-code="waiting"\] \{\s*--rd-tone: var\(--ros-warning\);/,
  );
  assert.match(
    folha,
    /\.rd-row\[data-code="locked"\] \{\s*--rd-tone: var\(--ros-danger\);/,
  );
  const selo = bloco(folha, '[data-ui-version="2"] .rd-code-seal {');
  assert.doesNotMatch(
    selo,
    /--ros-focus-color|--ros-brand/,
    "estado nao se pinta com a marca",
  );
  assert.doesNotMatch(
    selo,
    /#[0-9a-fA-F]{3,8}\b/,
    "cor aqui e token ou rgb(), nunca hex — ha uma catraca contando",
  );
  /* A ordem decide: as regras do codigo vem DEPOIS das de `data-status`. */
  assert.ok(
    folha.indexOf('.rd-row[data-code="waiting"]') >
      folha.indexOf('.rd-row[data-status="DISPATCHED"]'),
    "entre seletores de mesma especificidade quem vem depois vence",
  );
  /* E a respiracao da parada travada para sem movimento, como todo o resto. */
  assert.match(
    reduzido,
    /\.rd-row\[data-code="locked"\]::before,/,
    "movimento novo sem `prefers-reduced-motion` e movimento que nao para",
  );
});

test("os dois catalogos dizem as mesmas coisas sobre o codigo da porta", () => {
  for (const arquivo of ["pt-BR.ts", "en-US.ts"]) {
    const catalogo = catalogoDaCentral(arquivo.replace(/\.ts$/, ""));
    for (const chave of [
      "codeWaiting:",
      "codeReasonHighValue:",
      "codeReasonUnknownValue:",
      "codeAttempts_one:",
      "codeAttempts_other:",
      "codeLocked:",
      "codeWaive:",
      "codeWaiveTitle:",
      "codeWaiveReason:",
      "codeWaiveReasonAria:",
      "codeWaiveConfirm:",
      "codeWaiveError:",
    ]) {
      assert.ok(
        catalogo.includes(chave),
        `falta \`${chave}\` em ${arquivo} — texto cru numa acao que dispensa a prova de que o motoboy chegou`,
      );
    }
  }
});
