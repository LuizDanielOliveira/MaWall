import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  WAITER_OPERATION_PERMISSIONS,
  WAITER_VIEW_PERMISSION,
  canOperateFloorApp,
  resolveWaiterAppAccess,
} from "./waiter-app-access.js";
import {
  ACTIVE_PRODUCTION_TICKET_STATUSES,
  isActiveProductionTicket,
} from "./kitchen-production-status.js";

/**
 * A TELA E O SERVIDOR TEM DE CONCORDAR — NOS DOIS SENTIDOS.
 *
 * Este contrato guarda a familia inteira de defeitos de autoridade do app do
 * garcom, que sempre aparece de uma destas duas formas:
 *
 *   (1) a tela OFERECE o que o servidor vai negar — botao destrutivo sem a
 *       chave, "Fechar conta" com prato pronto no balcao, "Cortesia" com a
 *       cortesia desligada na filial. O operador toca, confirma, e leva 403/400
 *       depois de ja ter prometido algo ao cliente.
 *
 *   (2) a tela MOSTRA o que o servidor deveria esconder — totais da conta para
 *       um cargo montado de proposito para nao ver dinheiro.
 *
 * E ha o corolario que costuma ser esquecido: fechar (2) sem cuidado cria uma
 * MENTIRA (dado ausente virando "R$ 0,00"), que e pior que o vazamento.
 *
 * Normaliza CRLF -> LF na leitura: o repositorio guarda LF, mas o Windows
 * entrega CRLF na arvore de trabalho, e um contrato que so vale num sistema
 * operacional ensina a ignorar contrato.
 */
const read = async (path) =>
  (await readFile(new URL(path, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );

const waiterApp = await read("../waiter/WaiterApp.tsx");
const waiterData = await read("../waiter/waiter-data.ts");
const detail = await read("../waiter/routes/WaiterTableDetail.tsx");
const tables = await read("../waiter/routes/WaiterTables.tsx");
const viewportAccess = await read("./use-viewport-access.ts");
const paymentPanel = await read("../components/table-action/PaymentPanel.tsx");
const drawer = await read("../components/table-action/TableActionDrawer.tsx");
const billingCenter = await read("../components/billing/BillingCenter.tsx");
const adminUtils = await read("../components/admin/admin.utils.ts");
const tableActionUtils = await read(
  "../components/table-action/table-action.utils.ts",
);
const ptBR = await read("../i18n/locales/parts/pt-BR.waiter.ts");
const enUS = await read("../i18n/locales/parts/en-US.waiter.ts");
const ptBRCore = await read("../i18n/locales/pt-BR.ts");
const enUSCore = await read("../i18n/locales/en-US.ts");
const tablesController = await read(
  "../../../../services/api/src/tables/tables.controller.ts",
);
const tablesService = await read(
  "../../../../services/api/src/tables/tables.service.ts",
);
const sessionsController = await read(
  "../../../../services/api/src/table-sessions/table-sessions.controller.ts",
);
const sessionsService = await read(
  "../../../../services/api/src/table-sessions/table-sessions.service.ts",
);
const billsService = await read(
  "../../../../services/api/src/bills/bills.service.ts",
);

/* ---- Quem entra no app de salao ------------------------------------------ */

const viewer = { permissions: ["table.view", "order.view", "bill.view"] };
const waiter = {
  permissions: ["table.view", "table.session.open", "order.item.add"],
};
const cashier = {
  permissions: ["table.view", "bill.payment.register", "bill.view"],
};

test("ver mesa nao e operar mesa: o cargo somente-visualizacao nao entra", () => {
  // O cargo de fabrica "Visualizador" tem `table.view` e recebia o app
  // OPERACIONAL inteiro: mesas, valores, fila de prioridades, botao de acao em
  // cada linha e o checkout acessivel por URL direta. Quase tudo desabilitado,
  // mas a PROMESSA da tela era "voce opera o salao" — o oposto do cargo.
  assert.equal(canOperateFloorApp(viewer), false);
  assert.equal(resolveWaiterAppAccess(viewer).reason, "no-permission");
  assert.equal(canOperateFloorApp(waiter), true);
});

test("a chave do caixa NAO abre o app do garcom", () => {
  // Regressao especifica: a formulacao ingenua ("table.view + qualquer chave
  // operacional, inclusive bill.payment.register") deixaria o cargo Caixa
  // entrar — que e justamente a porta pela qual acoes de mesa que ele nao pode
  // executar ficavam visiveis. O eixo e MESA/PEDIDO, nao caixa.
  assert.equal(canOperateFloorApp(cashier), false);
  assert.ok(
    !WAITER_OPERATION_PERMISSIONS.includes("bill.payment.register"),
    "receber pagamento nao pode ser criterio de entrada no app de salao",
  );
  assert.equal(WAITER_VIEW_PERMISSION, "table.view");
});

test("a visao de rua vale em TODA superficie, inclusive /waiter", () => {
  // O dono ligava "Visao de rua" e o recorte funcionava no shell
  // administrativo, mas /waiter entregava o salao completo — e o celular
  // MANDAVA o operador para la pela tela de contencao. O recorte que o dono
  // achava que aplicou nao existia nesse endereco.
  const street = { ...waiter, operationalView: "STREET" };
  assert.equal(canOperateFloorApp(street), false);
  assert.equal(resolveWaiterAppAccess(street).reason, "street-view");
  assert.equal(
    canOperateFloorApp({ ...waiter, operationalView: "FULL" }),
    true,
    "a visao completa nao pode ser afetada",
  );
});

test("falta de permissao vence a visao de rua na explicacao", () => {
  // Um Visualizador em visao de rua e barrado pelas DUAS coisas. Dizer "sua
  // visao e de rua" mandaria a pessoa pedir ao gerente uma troca de visao que
  // nao a deixaria entrar mesmo assim.
  assert.equal(
    resolveWaiterAppAccess({ ...viewer, operationalView: "STREET" }).reason,
    "no-permission",
  );
});

test("as DUAS travas leem o mesmo predicado — senao vira laco fechado", () => {
  // Se a montagem do app negasse e a tela de contencao continuasse oferecendo,
  // o operador cairia num laco: botao "abrir modo garcom" -> tela de negacao ->
  // "Voltar" -> mesma tela de contencao -> mesmo botao.
  assert.match(viewportAccess, /canOperateFloorApp\(user\)/);
  assert.match(waiterApp, /resolveWaiterAppAccess\(user\)/);
  assert.match(waiterData, /from "\.\.\/lib\/waiter-app-access"/);
  for (const source of [viewportAccess, waiterData]) {
    assert.doesNotMatch(
      source,
      /includes\("table\.view"\)/,
      "a regra nao pode ser reescrita a mao fora de waiter-app-access",
    );
  }
});

test("a negacao por visao de rua tem copy propria nos DOIS catalogos", () => {
  // Reusar "Seu usuario nao tem permissao para operar mesas" seria FALSO: o
  // garcom em visao de rua TEM as chaves de mesa. Manda o operador abrir
  // chamado pedindo o que ele ja possui.
  assert.match(waiterApp, /waiter\.denied\.streetTitle/);
  assert.match(waiterApp, /waiter\.denied\.streetBody/);
  for (const catalog of [ptBR, enUS]) {
    assert.match(catalog, /streetTitle:/);
    assert.match(catalog, /streetBody:/);
  }
});

/* ---- (1) A tela oferece o que o servidor nega ----------------------------- */

test("o botao destrutivo de cancelar rascunho exige order.item.cancel", () => {
  // Qualquer cargo com `table.view` via o botao vermelho "Cancelar" em "Mais
  // acoes". Tocava, confirmava, e recebia 403: uma acao destrutiva prometida a
  // um cargo que nunca a teve.
  assert.match(
    detail,
    /canCancelItem = Boolean\(\s*user\?\.permissions\.includes\("order\.item\.cancel"\)/,
  );
  assert.match(
    detail,
    /\{draftOrder && canCancelItem && \(/,
    "o tile de cancelar precisa ser gateado pela chave, nao apenas pela existencia do rascunho",
  );
});

test("READY conta como producao pendente — a lista e uma so", () => {
  // O servidor bloqueia solicitar a conta com ticket OPEN, IN_PREPARATION ou
  // READY. READY e comida PRONTA no balcao e ainda nao entregue. A copia local
  // do app do garcom omitia exatamente esse status: a tela oferecia "Fechar
  // conta" e ESCONDIA a faixa da regra no unico estado em que a regra morde.
  assert.deepEqual([...ACTIVE_PRODUCTION_TICKET_STATUSES], [
    "OPEN",
    "IN_PREPARATION",
    "READY",
  ]);
  assert.equal(isActiveProductionTicket("READY"), true);
  assert.equal(isActiveProductionTicket("DELIVERED"), false);

  // O servidor continua sendo a fonte: se ele mudar a lista, isto falha.
  const serverRule = billsService.slice(
    billsService.indexOf("blockBillRequestWithPendingProduction"),
  );
  for (const status of ACTIVE_PRODUCTION_TICKET_STATUSES) {
    assert.ok(
      serverRule.includes(`KitchenTicketStatus.${status}`),
      `o servidor precisa listar ${status} na producao pendente`,
    );
  }
});

test("os DOIS consumidores leem a lista canonica, sem copia local", () => {
  for (const [name, source] of [
    ["waiter-data", waiterData],
    ["table-action.utils", tableActionUtils],
  ]) {
    assert.match(
      source,
      /kitchen-production-status/,
      `${name} precisa importar a lista canonica`,
    );
    assert.doesNotMatch(
      source,
      /"IN_PREPARATION",\s*\n\s*"READY",\s*\n\s*\]\)/,
      `${name} nao pode manter uma copia local da lista`,
    );
  }
});

test('"Fechar conta" respeita a flag da filial, e nao bloqueia sozinho', () => {
  // Desabilitar incondicionalmente roubaria uma acao legitima de quem DESLIGOU
  // a regra em Configuracoes; nao consultar a flag oferece um botao que o
  // servidor recusa. As duas metades sao necessarias.
  assert.match(detail, /useOperationalFlags\(token\)/);
  assert.match(
    detail,
    /closeBillBlocked =\s*\n?\s*blockBillRequestWithPendingProduction && pendingProduction/,
  );
  assert.match(detail, /disabled=\{\s*\n?\s*requestBill\.isPending \|\| demoMode \|\| closeBillBlocked/);
  assert.match(
    detail,
    /hint=\{\s*\n?\s*closeBillBlocked/,
    "desabilitar sem motivo visivel e outro beco sem saida",
  );
});

test("a copia da regra de producao para de hedgear e cita o PRONTO", () => {
  // "pode ser bloqueado" era um hedge de quando a tela nao sabia. Agora ela le
  // a mesma lista do servidor e a flag da filial: se a faixa aparece, esta
  // bloqueado.
  assert.match(ptBR, /pronto aguardando entrega/);
  assert.match(enUS, /ready and awaiting delivery/);
  assert.doesNotMatch(ptBR, /O fechamento pode ser bloqueado/);
  assert.doesNotMatch(enUS, /Closing may be blocked/);
});

test("a cortesia do PDV segue as flags da filial", () => {
  // Conta nova nasce com `allowCourtesy: false` e o metodo continuava la,
  // colorido, com icone de presente, indistinguivel dos que funcionam — ate o
  // 400 "Cortesia esta desabilitada nas configuracoes da filial".
  assert.match(paymentPanel, /useOperationalFlags\(token\)/);
  assert.match(
    paymentPanel,
    /selectableMethods = methodOptions\.filter\(/,
    "o filtro precisa ser uma lista DERIVADA",
  );
  assert.match(paymentPanel, /\{selectableMethods\.map\(/);
});

test("o historico de pagamentos NAO pode ser falsificado pelo filtro", () => {
  // `methodMeta` rotula pagamentos JA registrados. Se o filtro caisse sobre
  // `methodOptions`, uma cortesia lancada antes de o dono desligar a flag
  // passaria a aparecer como "Pendente" — historico falsificado.
  const meta = paymentPanel.slice(
    paymentPanel.indexOf("function methodMeta"),
    paymentPanel.indexOf("function errorMessage"),
  );
  assert.match(meta, /methodOptions\.find\(/);
  assert.doesNotMatch(
    meta,
    /selectableMethods/,
    "o rotulo do historico precisa ler a lista COMPLETA",
  );
});

test("cortesia exige motivo quando a filial exige — com campo para digitar", () => {
  // Sem o campo, habilitar `allowCourtesy` deixaria a cortesia falhando em 100%
  // das tentativas com "Informe o motivo da cortesia", porque
  // `requireCourtesyReason` nasce true.
  assert.match(paymentPanel, /method === "COURTESY" && requireCourtesyReason/);
  assert.match(paymentPanel, /courtesyReason\.trim\(\) \|\| undefined/);
  assert.match(
    paymentPanel,
    /if \(method === "COURTESY" && !allowCourtesy\) \{\s*\n\s*setMethod\(/,
    "o metodo selecionado nao pode sobreviver ao sumico do proprio botao",
  );
  for (const catalog of [ptBRCore, enUSCore]) {
    assert.match(catalog, /courtesyReasonLabel:/);
    assert.match(catalog, /courtesyReasonRequired:/);
    assert.match(catalog, /courtesyDisabled:/);
  }
});

test("perdoar a conta exige a chave de perdao nas TRES telas", () => {
  // A autoridade foi separada no servidor (`bill.courtesy.apply`). Fechar so o
  // backend trocaria o buraco de autoridade por um dead-end: o operador
  // escolheria "Cortesia" e levaria 403 sem explicacao. A flag da filial e a
  // permissao sao condicoes INDEPENDENTES — as duas precisam valer.
  assert.match(
    paymentPanel,
    /flags\.allowCourtesy &&\s*\n?\s*Boolean\(user\?\.permissions\?\.includes\("bill\.courtesy\.apply"\)\)/,
  );
  assert.match(
    drawer,
    /allowCourtesy=\{flags\.allowCourtesy && can\("bill\.courtesy\.apply"\)\}/,
  );
  assert.match(
    billingCenter,
    /flags\.allowCourtesy && billingPermissions\.canApplyCourtesy/,
  );
});

test('a chave FANTASMA "bill.courtesy" da tela de Cargos vira a chave real', () => {
  // `admin.utils.ts` listava "bill.courtesy" entre as permissoes sensiveis —
  // uma chave que NUNCA existiu no catalogo do backend. Alguem projetou esta
  // autoridade e ela nunca foi implementada; a linha nunca marcou nada.
  assert.match(adminUtils, /"bill\.courtesy\.apply"/);
  assert.doesNotMatch(adminUtils, /^\s*"bill\.courtesy",$/m);
});

/* ---- (2) A tela mostra o que o servidor deveria esconder ------------------ */

test("os totais da conta so viajam com bill.view — nas QUATRO selects", () => {
  // `bill.view` guardava a rota canonica e era decorativa: total, pago e
  // restante viajavam embutidos em quatro payloads cujo portao e `table.view`.
  // A tela do garcom prefere `detail.bill`, entao cortar so /tables nao mudaria
  // nada no que o operador enxerga.
  assert.match(tablesService, /canViewBillAmounts\(permissions\)/);
  assert.match(sessionsService, /canViewBillAmounts\(permissions\)/);
  assert.equal(
    (tablesService.match(/showBill/g) ?? []).length >= 3,
    true,
    "findAll e findOne de tables precisam gatear a conta",
  );
  assert.equal(
    (sessionsService.match(/showBill/g) ?? []).length >= 4,
    true,
    "findOpen e findOne de table-sessions precisam gatear a conta",
  );
});

test("a autoridade vem de request.authUser, nunca do JwtPayload", () => {
  // `JwtPayload` NAO tem `permissions` — quem tentar ler `user.permissions` de
  // um `@CurrentUser()` recebe `undefined` e escreve um gate que nunca fecha.
  for (const [name, controller] of [
    ["tables", tablesController],
    ["table-sessions", sessionsController],
  ]) {
    assert.match(
      controller,
      /import \{ CurrentPermissions \} from '\.\.\/auth\/decorators\/current-permissions\.decorator';/,
      `${name} precisa do decorator de permissoes reais`,
    );
    assert.match(
      controller,
      /@CurrentPermissions\(\) permissions: string\[\]/,
      `${name} precisa passar as permissoes ao service`,
    );
  }
});

test("dado ausente NAO vira zero: sem bill.view a tela diz que nao pode ver", () => {
  // Cortar no servidor sem tocar na UI trocaria vazamento por MENTIRA:
  // `bill?.totalCents ?? 0` imprimiria "R$ 0,00" numa mesa que deve dinheiro, e
  // `canFinish` herdaria "pode finalizar" pelo ramo `!bill`.
  assert.match(
    detail,
    /canViewBill = Boolean\(user\?\.permissions\.includes\("bill\.view"\)\)/,
  );
  assert.match(detail, /canViewBill \? money\(total\) : hidden/);
  assert.match(detail, /canViewBill \? money\(remaining\) : hidden/);
  assert.match(
    detail,
    /!draftOrder &&\s*\n\s*canViewBill &&/,
    "canFinish nao pode afirmar nada sobre dinheiro que nao pode ler",
  );
  for (const catalog of [ptBR, enUS]) {
    assert.match(catalog, /summaryHidden:/);
  }
});

/* ---- O motivo do botao apagado ------------------------------------------- */

test("o motivo so existe sob !allowed — botao que funciona nao ganha desculpa", () => {
  // `operationalAction` preenche `requiredPermission` com
  // `missing ?? requiredPermissions[0]`, entao o campo tem valor mesmo quando a
  // acao E permitida — ali ele aponta uma permissao que o usuario TEM. A guarda
  // mora DENTRO do helper para que nenhum consumidor possa errar.
  const helper = waiterData.slice(
    waiterData.indexOf("export function waiterActionDenialReason"),
    waiterData.indexOf("export type WaiterPermissionSet"),
  );
  assert.match(helper, /if \(action\.allowed\) return null;/);
  assert.match(
    helper,
    /PERMISSION_REASON_KEYS\[action\.requiredPermission\]/,
    "a frase sai de um mapa de chave -> texto",
  );
  assert.match(
    helper,
    /waiter\.permissions\.generic/,
    "chave nova sem frase propria ainda cai numa explicacao verdadeira",
  );
});

test("a chave interna NUNCA e impressa para o operador", () => {
  // "Sem permissao: bill.payment.register" nao diz nada a um garcom e ainda
  // expoe o catalogo interno.
  for (const catalog of [ptBR, enUS]) {
    const block = catalog.slice(
      catalog.indexOf("permissions: {"),
      catalog.indexOf("denied: {"),
    );
    assert.ok(block.length > 0, "o bloco de motivos precisa existir");
    assert.doesNotMatch(
      block,
      /bill\.payment\.register|table\.session\.open|order\.item\.add/,
      "a frase do operador nao pode conter a chave do catalogo",
    );
  }
});

test("o motivo e TEXTO VISIVEL, nao tooltip — nas tres casas de CTA", () => {
  // /waiter e PWA de toque: `title` nunca dispara em toque, e o browser suprime
  // evento de mouse em elemento `disabled`. Um motivo que so existe no hover e
  // um motivo que o garcom nunca le.
  const reasonLine = /className="wt-denial-reason" role="status"/;
  assert.match(detail, reasonLine, "CTA principal do detalhe");
  assert.equal(
    (tables.match(/wt-denial-reason/g) ?? []).length,
    2,
    'a linha da mesa E o cartao "Agora" precisam do motivo',
  );
  assert.match(detail, /waiterActionDenialReason\(resolved\.primaryAction\)/);
  assert.match(tables, /waiterActionDenialReason\(priority\.action\)/);
});

test("as frases de motivo existem nos DOIS catalogos, com a mesma arvore", () => {
  const keys = (source) => {
    const block = source.slice(
      source.indexOf("permissions: {"),
      source.indexOf("denied: {"),
    );
    return [...block.matchAll(/^\s{8}(\w+):/gm)].map((match) => match[1]);
  };
  const pt = keys(ptBR);
  assert.ok(pt.length >= 8, "o mapa precisa cobrir as chaves reais");
  assert.deepEqual(keys(enUS), pt, "en-US nao pode ficar para tras");
});
