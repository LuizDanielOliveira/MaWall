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
  const bloco = /const cancelMut = useMutation\(\{[\s\S]*?\n  \}\);/.exec(tela)?.[0];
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
