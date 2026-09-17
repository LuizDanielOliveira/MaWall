import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const ler = (...partes) => readFileSync(join(...partes), "utf8");
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");

const tela = semComentarios(
  ler(lib, "..", "components", "delivery", "RoutesDeliveries.tsx"),
);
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
const ptBR = ler(lib, "..", "i18n", "locales", "pt-BR.ts");
const enUS = ler(lib, "..", "i18n", "locales", "en-US.ts");

/* ------------------------ nenhuma recusa em silencio -------------------- */

test("toda mutacao da Central tem onError", () => {
  /*
   * Contado, nao listado: uma mutacao NOVA sem `onError` reprova aqui sem
   * ninguem precisar lembrar de acrescenta-la a uma lista.
   */
  const mutacoes = tela.match(/useMutation\(\{/g) ?? [];
  const comErro = tela.match(/onError:/g) ?? [];
  assert.ok(mutacoes.length >= 7, `so ${mutacoes.length} mutacoes encontradas`);
  assert.equal(
    comErro.length,
    mutacoes.length,
    `${mutacoes.length} mutacoes e ${comErro.length} onError: alguma volta a falhar calada`,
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
  assert.match(
    tela,
    /onReassign\(d\.id, swapCourierId, swapReason\.trim\(\), d\.version\)/,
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
  assert.match(bloco, /min-block-size: 2\.75rem;/);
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
  const modal = tela.slice(
    tela.indexOf("function DeliverySettlementModal("),
    tela.indexOf("const ActiveRow = memo("),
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
  assert.match(
    servicoDelivery,
    /order: \{\s*select: \{ bill: \{ select: \{ totalCents: true, paidCents: true \} \} \},?\s*\},/,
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
  assert.match(
    clienteApi,
    /pay: \{\s*model: CourierPayModel;\s*cents: number;\s*calculadas: number;\s*pendentes: number;\s*motivos: string\[\];\s*\};/,
  );
  assert.match(modal, /\{money\(row\.pay\.cents\)\}/);
  assert.match(modal, /delivery\.couriers\.summary\.colPay/);
  /*
   * `pendentes` e `motivos` aparecem junto com o total: um numero sozinho
   * pareceria fechado, e a parte que precisa de decisao humana — "duas
   * entregas sem valor porque falta a regua" — e justamente a que sumiria.
   */
  assert.match(modal, /row\.pay\.pendentes > 0/);
  assert.match(modal, /title=\{row\.pay\.motivos\.join\(" · "\)\}/);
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
   * PENDING — as que ainda nao sairam. O rotulo dizia "a caminho", o conjunto
   * oposto.
   */
  assert.match(ptBR, /statOnTheWay: "aguardando saída"/);
  assert.match(enUS, /statOnTheWay: "waiting to leave"/);
});

test("a cor do entregador acompanha o tema", () => {
  assert.match(tela, /const themeName = useThemeName\(\);/);
  assert.match(tela, /\}, \[data\?\.couriers, themeName\]\);/);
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
    const catalogo = ler(lib, "..", "i18n", "locales", arquivo);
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
  tela.indexOf("function DeliverySettlementModal("),
);
const listas = tela.slice(
  tela.indexOf("const DeliveryLists = memo("),
  tela.indexOf("function RoutePlannerPanel("),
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
  assert.match(linhaPendente, /useDeliveryClock\(clock, true\)/);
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
    (mapa.match(/deliveryPinHtml\(meta\.color, label, waitingLong\)/g) ?? [])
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
  assert.match(folha, /\.rd-legend-wait \{\s*background: var\(--ros-danger\);/);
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
  assert.match(
    folha,
    /\.rd-row\[data-waiting="long"\] \.rd-row-dot \{[^}]*animation: rd-wait-breath 3s/,
  );
  assert.match(folha, /@keyframes rd-wait-breath/);
  assert.match(
    folha,
    /\.rd-pin-drop\[data-waiting="long"\] \{[^}]*animation: rd-pin-breath 3s/,
  );
  // Movimento reduzido: a cor fica, a respiracao para — nos dois lugares.
  const reduzido = folha.match(
    /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/g,
  );
  const texto = (reduzido ?? []).join("\n");
  assert.match(
    texto,
    /\[data-waiting="long"\] \.rd-row-dot \{\s*animation: none;/,
  );
  assert.match(
    texto,
    /\.rd-pin-drop\[data-waiting="long"\] \{\s*animation: none;/,
  );
});

test("os contadores do despacho sao filtros com aria-pressed e 44 px", () => {
  const chip = tela.slice(
    tela.indexOf("function StatFilter("),
    tela.indexOf("function useDeliveryClock("),
  );
  assert.match(chip, /type="button"/);
  assert.match(chip, /aria-pressed=\{active\}/);
  assert.match(chip, /data-tone=\{tone\}/);
  assert.equal(
    (tela.match(/<StatFilter\b/g) ?? []).length,
    3,
    "pendentes, em rota e entregues hoje filtram; o dinheiro parado nao",
  );
  for (const tom of ["pending", "dispatched", "delivered"]) {
    assert.ok(tela.includes(`tone="${tom}"`), `o chip ${tom} perdeu o tom`);
    assert.match(
      folha,
      new RegExp(
        `\\.rd-stat\\[data-tone="${tom}"\\] \\{\\s*--rd-tone: var\\(--ros-`,
      ),
    );
  }
  assert.match(
    folha,
    /\.rd-stats > button\.rd-stat \{[^}]*min-block-size: 2\.75rem;/,
  );
  // O filtro e uma dimensao a MAIS sobre busca e entregador, nunca no lugar.
  assert.match(
    listas,
    /statusFilter === "DISPATCHED" \|\| statusFilter === "DELIVERED"/,
  );
  assert.match(listas, /courierId: courierFilter,/);
  // "Entregues hoje" inclui quem ja voltou: o filtro liga o historico do
  // snapshot em vez de mostrar 3 de um "12".
  assert.match(tela, /if \(next === "DELIVERED"\) setShowDelivered\(true\);/);
});

test("os cabecalhos de faixa contam o conjunto verdadeiro", () => {
  assert.equal((tela.match(/className="rd-band-head"/g) ?? []).length, 2);
  assert.match(tela, /data-band="pending"/);
  assert.match(tela, /data-band="active"/);
  assert.match(folha, /\.rd-band-head i \{\s*flex: 1;/);
  /*
   * A PREMISSA da contagem: o snapshot do mapa traz TODAS as entregas vivas
   * da filial numa consulta so. Se um dia ela ganhar `take`, a contagem vira
   * pagina e o cabecalho passa a mentir — e alguem precisa saber por aqui.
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

test("o mapa continua com UM laco de animacao, e o que acontece uma vez nao usa timer", () => {
  assert.equal(
    (mapa.match(/requestAnimationFrame\(/g) ?? []).length,
    2,
    "um rAF para o viewport e um dentro do laco; um terceiro e outro laco",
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
  assert.equal(
    (mapa.match(/routesCollection\(vehicles\.current, focusId\)/g) ?? [])
      .length,
    2,
    "reconcile e selecao escrevem a MESMA colecao, com a selecao dentro",
  );
  // O percorrido por veiculo so e escrito quando o SEU estado muda.
  assert.match(mapa, /if \(entry\.dimmed === dimmed\) continue;/);
  // A camera so anda se o selecionado nao esta na tela, e pula sob
  // movimento reduzido.
  assert.match(mapa, /!routeIntersectsViewport\(entry\.bounds, viewport\)/);
  assert.equal((mapa.match(/animate: !reduceMotion/g) ?? []).length, 2);
  assert.doesNotMatch(
    mapa,
    /map\.panTo\(\[selectedDelivery\.lng, selectedDelivery\.lat\], \{\s*duration: 300,/,
    "o pan incondicional roubava a camera de quem ja estava olhando",
  );
});

test("a troca de filtro usa transicao de vista, com o nome so durante a troca", () => {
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
