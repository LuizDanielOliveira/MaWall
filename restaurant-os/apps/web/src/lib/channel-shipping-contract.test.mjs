import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { QueryClient } from "@tanstack/react-query";
import { loadCjs } from "./testing/load-cjs.mjs";
import {
  extractCity,
  extractPostalCode,
  extractState,
  extractStreetAndNumber,
  formatBrazilPhone,
  suggestExternalOrderAddress,
} from "./external-order-address.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/**
 * Contrato do SOB DEMANDA na interface (entregador do iFood numa entrega
 * NOSSA, via /channel-shipping).
 *
 * O que este arquivo prende e exatamente o que perde dinheiro ou promete o que
 * nao existe:
 *  1. as SEIS rotas do backend, letra por letra, com os METODOS certos —
 *     um DELETE virado POST some atras do guard fail-closed como 404;
 *  2. o 202 do parceiro NAO e entregador: `REQUESTED` e "procurando", e so
 *     `ASSIGNED` pode falar em entregador a caminho. Pintar REQUESTED de verde
 *     faria a loja prometer ao cliente algo que talvez nunca chegue;
 *  3. REGISTRAR o pedido no parceiro nao e ter entregador — sao dois passos, e
 *     a tela precisa dizer qual aconteceu, senao o operador registra o MESMO
 *     pedido duas vezes e o cliente vira dois pedidos na loja do iFood;
 *  4. cotacao ANTES de confirmar, com preco e prazo — e cotacao VENCIDA nao
 *     pode virar solicitacao (o quoteId expira e o parceiro recusa);
 *  5. dado faltando tem NOME: o backend devolve a lista de campos e a tela
 *     abre o formulario neles. "Pedido incompleto" sozinho faz o dono adivinhar
 *     entre uma duzia de campos com o cliente na linha;
 *  6. `unavailable` e ESTADO com motivo (sem cobertura, fora de horario,
 *     modulo desabilitado), nunca um erro engolido nem um sucesso disfarcado;
 *  7. dinheiro em centavos INTEIROS e null nunca vira 0 — taxa desconhecida
 *     nao pode aparecer como "R$ 0,00" ao lado de um botao de confirmar;
 *  8. cancelar dispensa SO o entregador — o texto diz isso antes do clique;
 *  9. o botao exige a permissao que o backend cobra ('delivery.manage');
 * 10. toda string existe nos DOIS catalogos.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const apiSource = read("./api.ts");
const modal = read("../components/delivery/IfoodDriverModal.tsx");
const shippingService = read(
  "../../../../services/api/src/integrations/channel-shipping.service.ts",
);
const adapter = read(
  "../../../../services/api/src/integrations/adapters/ifood.adapter.ts",
);
const shippingController = read(
  "../../../../services/api/src/integrations/channel-shipping.controller.ts",
);
const routes = read("../components/delivery/RoutesDeliveries.tsx");
const css = read("../components/delivery/delivery-v2.css");
const realtimeRouter = read("../realtime/realtime-query-router.ts");

test("api.ts declares the six shipping routes with the right verbs", () => {
  assert.match(
    apiSource,
    /requestChannelShippingQuote\(token: string, deliveryOrderId: string\)/,
  );
  assert.match(
    apiSource,
    /apiFetch<ChannelShippingQuote>\("\/channel-shipping\/quotes", \{\s*method: "POST",\s*token,\s*body: \{ deliveryOrderId \},\s*\}\)/,
  );

  assert.match(
    apiSource,
    /apiFetch<ChannelDriverRequestResult>\("\/channel-shipping\/requests", \{\s*method: "POST",\s*token,\s*body,\s*\}\)/,
  );

  assert.match(
    apiSource,
    /cancelChannelDriverRequest\(token: string, id: string\)/,
  );
  assert.match(
    apiSource,
    /`\/channel-shipping\/requests\/\$\{id\}`,\s*\{ method: "DELETE", token \}/,
  );

  assert.match(
    apiSource,
    /channelDriverRequest\(token: string, deliveryOrderId: string\)/,
  );
  assert.match(
    apiSource,
    /apiFetch<ChannelDriverRequest \| null>\(\s*`\/channel-shipping\/requests\/\$\{deliveryOrderId\}`,\s*\{ token \},\s*\)/,
  );

  // Registro de pedido externo: leitura e escrita do que falta. O PUT e PUT de
  // proposito — o corpo e o rascunho inteiro, entao salvar duas vezes (duplo
  // clique) nao pode significar duas coisas diferentes.
  assert.match(
    apiSource,
    /channelExternalOrder\(token: string, deliveryOrderId: string\)/,
  );
  assert.match(
    apiSource,
    /apiFetch<ChannelExternalOrderRequirement>\(\s*`\/channel-shipping\/external-order\/\$\{deliveryOrderId\}`,\s*\{ token \},\s*\)/,
  );
  assert.match(
    apiSource,
    /apiFetch<ChannelExternalOrderRequirement>\(\s*`\/channel-shipping\/external-order\/\$\{deliveryOrderId\}`,\s*\{ method: "PUT", token, body \},\s*\)/,
  );

  // As rotas do backend, com o metodo e a permissao que cada uma cobra.
  // LEITURA e `delivery.view`; toda ESCRITA e `delivery.manage`, porque o que
  // sai daqui vira pedido de verdade e endereco de entregador de verdade.
  assert.match(
    shippingController,
    /@Get\('external-order\/:deliveryOrderId'\)\s*@RequirePermissions\('delivery\.view'\)/,
  );
  assert.match(
    shippingController,
    /@Put\('external-order\/:deliveryOrderId'\)\s*@HttpCode\(200\)\s*@RequirePermissions\('delivery\.manage'\)/,
  );
});

test("the api types keep money in integer cents and nulls that mean 'unknown'", () => {
  assert.match(
    apiSource,
    /export type ChannelShippingQuote =\s*\| \{ unavailable: true; reason: string \}/,
  );
  assert.match(
    apiSource,
    /unavailable\?: false;\s*quoteId: string;\s*feeCents: number \| null;\s*etaMinutes: number \| null;\s*expiresAt: string \| null;/,
  );
  assert.match(
    apiSource,
    /export type ChannelDriverRequestStatus =\s*\|?\s*"QUOTED"\s*\| "REQUESTED"\s*\| "ASSIGNED"\s*\| "FAILED"\s*\| "CANCELLED";/,
  );
  for (const field of [
    "deliveryOrderId: string | null;",
    "externalOrderId: string | null;",
    "externalOrderAt: string | null;",
    "quoteId: string | null;",
    "feeCents: number | null;",
    "etaMinutes: number | null;",
    "status: ChannelDriverRequestStatus;",
    "trackingUrl: string | null;",
    "failureReason: string | null;",
    "safeDeliveryScore: number | null;",
  ]) {
    assert.ok(
      apiSource.includes(field),
      `ChannelDriverRequest sem o campo ${field}`,
    );
  }
});

test("REQUESTED is 'searching', never a green success", () => {
  assert.match(modal, /state\.status === "REQUESTED"/);
  assert.match(modal, /rd-ifood-state is-searching/);
  assert.match(modal, /searchingTitle/);
  assert.match(modal, /searchingBody/);
  assert.match(modal, /state\.status === "ASSIGNED"/);
  assert.match(modal, /assignedTitle/);
  // Tom visual: procurando usa WARNING; so ASSIGNED usa SUCCESS.
  const searching = css.slice(
    css.indexOf(".rd-ifood-state.is-searching {"),
    css.indexOf(".rd-ifood-state.is-assigned {"),
  );
  assert.match(searching, /var\(--ros-warning-soft\)/);
  assert.ok(
    !searching.includes("--ros-success"),
    "o estado 'procurando' nao pode usar token de sucesso",
  );
  const assigned = css.slice(css.indexOf(".rd-ifood-state.is-assigned {"));
  assert.match(assigned.slice(0, 200), /var\(--ros-success-soft\)/);
  // A pilula da linha segue a mesma regra.
  const pill = css.slice(
    css.indexOf(".rd-ifood-pill.is-requested {"),
    css.indexOf(".rd-ifood-pill.is-assigned {"),
  );
  assert.match(pill, /var\(--ros-warning-soft\)/);
});

test("the quote comes BEFORE the request and an expired quote cannot be sent", () => {
  // Passo explicito: cotar e um clique separado de confirmar.
  assert.match(modal, /quoteCta/);
  assert.match(modal, /confirmCta/);
  assert.match(
    modal,
    /const quoteExpired = expiresMs !== null && expiresMs <= nowTs;/,
  );
  // Tolerante a quebra de linha: o prettier decide onde quebrar a expressao, e
  // a REGRA aqui e a condicao, nao a formatacao dela.
  assert.match(
    modal,
    /disabled=\{\s*busy \|\| quoteExpired \|\| blockedByMissingData\s*\}/,
  );
  assert.match(modal, /quoteExpired/);
  assert.match(
    modal,
    /onClick=\{\(\) => requestMut\.mutate\(quote\.quoteId\)\}/,
  );
  // Preco e prazo aparecem antes do botao de confirmar.
  assert.match(modal, /quoteFee/);
  assert.match(modal, /quoteEta/);
});

test("null money and null eta render a state, never zero", () => {
  assert.match(
    modal,
    /typeof quote\.feeCents === "number"\s*\? brl\(quote\.feeCents\)/,
  );
  assert.match(
    modal,
    /typeof quote\.etaMinutes === "number"\s*\? t\("delivery\.ifoodDriver\.etaValue"/,
  );
  assert.match(
    modal,
    /typeof state\.safeDeliveryScore === "number"/,
    "score do Safe Delivery exige guarda de tipo — 0 e leitura valida",
  );
  assert.match(modal, /feeUnknown/);
  assert.match(modal, /etaUnknown/);
  assert.match(modal, /safeUnknown/);
  assert.ok(
    !/feeCents \?\? 0/.test(modal),
    "taxa desconhecida nao pode virar zero por coalescencia",
  );
  assert.ok(
    !/etaMinutes \?\? 0/.test(modal),
    "prazo desconhecido nao pode virar zero por coalescencia",
  );
});

test("an unavailable quote is a state with a reason, never a silent failure", () => {
  assert.match(modal, /quote\.unavailable === true \? \(/);
  // Motivo conhecido tem texto; desconhecido sai CRU, sem sumir do operador.
  assert.match(modal, /KNOWN_UNAVAILABLE_REASONS\.has\(quote\.reason\)/);
  assert.match(
    modal,
    /`delivery\.ifoodDriver\.unavailable\.\$\{quote\.reason\}`/,
  );
  assert.match(modal, /unavailableOther", \{\s*reason: quote\.reason,/);
});

/**
 * O corpo de UM metodo do adapter, delimitado pela declaracao do proximo
 * membro da classe (unica linha com exatamente dois espacos de indentacao).
 *
 * Nao e capricho: a versao anterior deste teste fatiava de `fetchDeliveryQuote`
 * ate `requestDriver`, e quando o registro de pedido externo nasceu ENTRE os
 * dois, os codigos dele passaram a contar como "erros da cotacao" e o teste
 * exigiu que a tela nomeasse motivos que ela nunca recebe naquele caminho.
 */
function adapterMethod(header) {
  const start = adapter.indexOf(header);
  assert.ok(start > -1, `metodo ${header.trim()} nao encontrado no adapter`);
  const rest = adapter.slice(start + header.length);
  const next = rest.search(/\n {2}(?:async )?[A-Za-z_$][\w$]*\(/);
  return rest.slice(0, next > -1 ? next : rest.length);
}

/**
 * O bloco `ifoodDriver` do catalogo, e nada alem dele.
 *
 * Os catalogos tem blocos HOMONIMOS (`unavailable`, `status`, `field`) em
 * outros namespaces, e `indexOf` a partir do zero cai no primeiro deles. Uma
 * busca desancorada aqui passava por acidente: a fatia ia de um `unavailable`
 * de OUTRA tela ate o `unavailableOther` desta, engolindo meio catalogo e
 * aprovando qualquer chave que existisse em qualquer lugar.
 *
 * DUAS METADES desde 27/09/2026. O texto do painel mora na parte
 * `ifoodDriver` (`parts/<locale>.ifoodDriver.ts`), que chega com o chunk do
 * modal; so a pilula e o botao da linha (`pill`, `rowCta`) ficam na parte
 * `delivery`, porque a fila os desenha antes de qualquer toque. Cada metade e
 * lida no SEU arquivo: uma chave do painel que escorregasse para a parte da
 * rota voltaria a pesar em toda abertura da Central, e uma da linha que
 * escorregasse para a do modal apareceria crua na fila.
 */
const parteDoCatalogo = (locale, parte) =>
  read(`../i18n/locales/parts/${locale}.${parte}.ts`);

function ifoodDriverBlock(locale) {
  const parte = parteDoCatalogo(locale, "ifoodDriver");
  const start = parte.indexOf("    ifoodDriver: {");
  assert.ok(start > -1, `${locale}: parte ifoodDriver sem o bloco`);
  return parte.slice(start);
}

/** O que a LINHA da fila le de `ifoodDriver`, na parte `delivery`. */
function ifoodDriverRowBlock(locale) {
  const parte = parteDoCatalogo(locale, "delivery");
  const start = parte.indexOf("    ifoodDriver: {");
  assert.ok(start > -1, `${locale}: parte delivery sem o bloco ifoodDriver`);
  const end = parte.indexOf("\n    },\n", start);
  assert.ok(end > start, `${locale}: bloco ifoodDriver da parte delivery sem fim`);
  return parte.slice(start, end);
}

/** Motivos que a tela declara saber nomear, lidos do FONTE. */
function declaredReasons() {
  const start = modal.indexOf("const KNOWN_UNAVAILABLE_REASONS");
  assert.ok(start > -1, "IfoodDriverModal sem KNOWN_UNAVAILABLE_REASONS");
  const block = modal.slice(start, modal.indexOf("]);", start));
  return new Set([...block.matchAll(/"([A-Z_]+)"/g)].map((match) => match[1]));
}

test("the reason vocabulary is the BACKEND's, not one the screen invented", () => {
  const declared = declaredReasons();

  // 1. Motivos que o proprio servico devolve em `{unavailable, reason}` — so
  //    o caminho da COTACAO (o do Safe Delivery nunca vira ChannelShippingQuote).
  const quoteMethod = shippingService.slice(
    shippingService.indexOf("  async quote("),
    shippingService.indexOf("  async request("),
  );
  const normalizeQuote = shippingService.slice(
    shippingService.indexOf("export function normalizeQuote("),
    shippingService.indexOf("export function normalizeSafeDelivery("),
  );
  assert.ok(quoteMethod.length > 0 && normalizeQuote.length > 0);
  const fromService = [
    ...[...quoteMethod.matchAll(/reason: '([A-Z_]+)'/g)].map((m) => m[1]),
    ...[...normalizeQuote.matchAll(/reason: '([A-Z_]+)'/g)].map((m) => m[1]),
    // `text(entry.reason, 120) ?? 'NO_COVERAGE'`
    ...[...normalizeQuote.matchAll(/\?\?\s*'([A-Z_]+)'/g)].map((m) => m[1]),
  ];
  assert.ok(
    fromService.includes("ADAPTER_WITHOUT_SHIPPING"),
    "a extracao do servico quebrou — reveja o slice antes de confiar no teste",
  );

  // 2. Codigos que o adapter lanca DENTRO da cotacao e que `shippingErrorCode`
  //    repassa cru para `reason`.
  const fetchQuote = adapterMethod("  async fetchDeliveryQuote(");
  assert.ok(fetchQuote.length > 0, "fetchDeliveryQuote nao encontrado");
  const fromAdapter = [
    ...fetchQuote.matchAll(/IntegrationAdapterError\(\s*'([A-Z_]+)'/g),
  ].map((match) => match[1]);
  assert.ok(
    fromAdapter.includes("IFOOD_SHIPPING_FORBIDDEN"),
    "a extracao do adapter quebrou — reveja o slice antes de confiar no teste",
  );

  // 3. Recusas TIPADAS do parceiro que sobem intactas por normalizeQuote.
  const typed = adapter.slice(
    adapter.indexOf("function shippingUnavailableReason("),
  );
  const fromTyped = [
    ...typed.slice(0, 1200).matchAll(/reason: '([A-Z_]+)'/g),
  ].map((match) => match[1]);

  // 4. Default de `shippingErrorCode` — o motivo mais provavel de todos.
  assert.match(shippingService, /return 'CHANNEL_SHIPPING_PROVIDER_ERROR';/);

  for (const reason of new Set([
    ...fromService,
    ...fromAdapter,
    ...fromTyped,
    "CHANNEL_SHIPPING_PROVIDER_ERROR",
  ])) {
    assert.ok(
      declared.has(reason),
      `o backend emite '${reason}' e a tela nao sabe nomear — o operador leria a sigla crua`,
    );
  }

  // O 403 de hoje (modulo Logistics sem homologacao) e o caso mais comum.
  assert.ok(declared.has("IFOOD_SHIPPING_FORBIDDEN"));

  // Motivo que NINGUEM emite nao pode ocupar lugar no mapa: ele nunca aparece
  // e ainda esconde que o codigo real caiu no texto generico.
  for (const dead of ["OUT_OF_HOURS", "FORBIDDEN", "PROVIDER_ERROR"]) {
    assert.ok(
      !declared.has(dead),
      `'${dead}' nao e emitido por ninguem no backend`,
    );
  }
});

test("every named reason has text in BOTH catalogues", () => {
  for (const reason of declaredReasons()) {
    for (const name of ["pt-BR", "en-US"]) {
      const scope = ifoodDriverBlock(name);
      const start = scope.indexOf("      unavailable: {");
      assert.ok(start > -1, `${name} sem o bloco unavailable de ifoodDriver`);
      const block = scope.slice(
        start,
        scope.indexOf("      unavailableOther:", start),
      );
      assert.ok(
        block.includes(`${reason}:`),
        `${name} sem texto para o motivo ${reason}`,
      );
    }
  }
});

/**
 * O erro caro desta feature: "o parceiro recusou" e "ninguem sabe o que
 * aconteceu" sao coisas OPOSTAS. O backend separa (REFUSED marca FAILED;
 * UNCONFIRMED deixa em REQUESTED porque pode haver motoboy a caminho) e a tela
 * nao pode jogar a separacao fora — dizer "nao foi possivel solicitar" no caso
 * UNCONFIRMED faz o operador despachar a propria moto por cima do entregador do
 * parceiro.
 */
test("the request error tells REFUSED apart from UNCONFIRMED", () => {
  assert.match(shippingService, /CHANNEL_SHIPPING_REQUEST_UNCONFIRMED/);
  assert.match(shippingService, /CHANNEL_SHIPPING_REQUEST_REFUSED/);

  for (const code of [
    "CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE",
    "CHANNEL_SHIPPING_OWN_COURIER_ASSIGNED",
    "CHANNEL_SHIPPING_QUOTE_EXPIRED",
    "CHANNEL_SHIPPING_QUOTE_MISMATCH",
    "CHANNEL_SHIPPING_QUOTE_REQUIRED",
    "CHANNEL_SHIPPING_NO_CONNECTION",
    "CHANNEL_SHIPPING_DELIVERY_NOT_QUOTABLE",
    "CHANNEL_SHIPPING_EXTERNAL_ORDER_INCOMPLETE",
    "CHANNEL_SHIPPING_EXTERNAL_ORDER_ALREADY_REGISTERED",
    "ADAPTER_WITHOUT_EXTERNAL_DELIVERY",
  ]) {
    assert.ok(
      shippingService.includes(`code: '${code}'`),
      `o backend deixou de emitir ${code}`,
    );
    assert.ok(
      modal.includes(`${code}:`),
      `a tela nao traduz o codigo ${code} e cairia no texto generico`,
    );
  }
  // Estes saem de um ternario (`code: registering ? A : B`), porque a MESMA
  // falha significa coisas diferentes conforme a chamada em que ela caiu:
  // registrar o pedido e pedir o entregador acontecem no mesmo clique.
  for (const code of [
    "CHANNEL_SHIPPING_REQUEST_UNCONFIRMED",
    "CHANNEL_SHIPPING_REQUEST_REFUSED",
    "CHANNEL_SHIPPING_EXTERNAL_ORDER_REFUSED",
    "CHANNEL_SHIPPING_EXTERNAL_ORDER_UNCONFIRMED",
  ]) {
    assert.ok(
      shippingService.includes(`'${code}'`),
      `o backend deixou de emitir ${code}`,
    );
    assert.ok(
      modal.includes(`${code}:`),
      `a tela nao traduz o codigo ${code} e cairia no texto generico`,
    );
  }
  // O texto sai do `code` do 4xx, nao de uma string unica.
  assert.match(
    modal,
    /function shippingErrorKey\(error: unknown, fallback: string\)/,
  );
  assert.match(modal, /error instanceof ApiError/);
  assert.match(modal, /shippingErrorKey\(requestMut\.error, "requestError"\)/);
  assert.match(modal, /shippingErrorKey\(quoteMut\.error, "quoteError"\)/);
});

test("a failed request reloads the state and drops the confirm button", () => {
  // Sem `onError` o `state` fica velho, `quotable` continua verdadeiro e o
  // cartao com "Confirmar" segue na tela convidando a um SEGUNDO pedido.
  const requestMut = modal.slice(
    modal.indexOf("const requestMut = useMutation("),
    modal.indexOf("const cancelMut = useMutation("),
  );
  assert.ok(requestMut.length > 0);
  assert.match(requestMut, /onError: \(\) => \{[\s\S]*?void refetchState\(\);/);
  const quoteMut = modal.slice(
    modal.indexOf("const quoteMut = useMutation("),
    modal.indexOf("const requestMut = useMutation("),
  );
  assert.match(quoteMut, /onError: \(\) => \{[\s\S]*?void refetchState\(\);/);

  // O aviso vive FORA do cartao de cotacao: dentro dele, sumiria no mesmo
  // instante em que o estado vira REQUESTED.
  const quoteCard = modal.slice(modal.indexOf("{quotable && ("));
  assert.ok(
    !quoteCard.includes("requestMut.isError"),
    "o erro da solicitacao nao pode viver dentro do cartao de cotacao",
  );
  assert.match(
    modal,
    /\{requestMut\.isError && !unconfirmed && !unconfirmedRegister && \(/,
  );
});

/**
 * A marca `RESPOSTA_NAO_CONFIRMADA` sobrevive ao fechar/reabrir o painel; o
 * estado de erro da mutation nao. Sem ler a marca, quem reabre le "o iFood
 * aceitou o pedido e esta procurando" sobre um pedido que talvez nunca tenha
 * chegado la.
 */
test("REQUESTED without partner confirmation says so, even after a reload", () => {
  assert.match(shippingService, /`RESPOSTA_NAO_CONFIRMADA:\$\{reason\}`/);
  assert.match(modal, /const UNCONFIRMED_MARKER = "RESPOSTA_NAO_CONFIRMADA";/);
  assert.match(modal, /const failureReason = state\?\.failureReason \?\? "";/);
  assert.match(modal, /failureReason\.startsWith\(UNCONFIRMED_MARKER\)/);
  assert.match(modal, /delivery\.ifoodDriver\.unconfirmedTitle/);
  assert.match(modal, /delivery\.ifoodDriver\.requestUnconfirmed/);
});

/**
 * REGISTRAR O PEDIDO NAO E TER ENTREGADOR.
 *
 * Sao duas chamadas ao parceiro dentro de um clique: criar o pedido do lado de
 * la e pedir a corrida. O pedido pode existir no iFood sem entregador nenhum —
 * e nesse estado a tela PRECISA dizer isso, porque a leitura errada ("nao deu
 * certo, vou registrar de novo") cria o mesmo cliente duas vezes na loja do
 * parceiro. Do lado do backend, a mesma regra e o `externalOrderId` gravado
 * ANTES de pedir entregador: perde-lo depois de um erro significaria registrar
 * de novo na tentativa seguinte.
 */
test("registering the external order is a step of its own, never a driver", () => {
  const request = shippingService.slice(
    shippingService.indexOf("  async request("),
    shippingService.indexOf("  /** Cancela SO o entregador"),
  );
  assert.ok(request.length > 0, "metodo request nao encontrado");

  // O id do pedido no parceiro e gravado ANTES do pedido de entregador.
  const registerAt = request.indexOf("createShippingExternalOrder!");
  const persistAt = request.indexOf("externalOrderAt: new Date()");
  // Sem o `!` de proposito. O `no-unnecessary-type-assertion` removeu a assercao
  // do fonte — corretamente: existe `if (typeof partner.adapter.requestDriver
  // !== 'function') throw` logo acima, entao o TypeScript ja estreita o tipo e o
  // `!` era ruido. O marcador aqui e a CHAMADA, que e o que este teste afirma
  // (ordem entre registrar, gravar o id e pedir entregador) — nao a sintaxe.
  const driverAt = request.indexOf("await partner.adapter.requestDriver(");
  assert.ok(registerAt > -1 && persistAt > -1 && driverAt > -1);
  assert.ok(
    registerAt < persistAt && persistAt < driverAt,
    "o externalOrderId precisa ser gravado entre registrar e pedir entregador",
  );

  // 2xx sem id e tratado como resposta NAO confirmada: sem a chave nao ha como
  // cancelar nem receber os eventos REQUEST_DRIVER_*.
  assert.match(request, /EXTERNAL_ORDER_WITHOUT_ID/);

  // A validacao de dado faltando acontece ANTES da reserva da linha: uma recusa
  // por falta de CEP nao pode deixar a entrega presa em REQUESTED.
  const gapsAt = request.indexOf("CHANNEL_SHIPPING_EXTERNAL_ORDER_INCOMPLETE");
  const claimAt = request.indexOf("const claimed =");
  assert.ok(gapsAt > -1 && claimAt > -1 && gapsAt < claimAt);

  // O status nunca vira ASSIGNED aqui — nem depois de registrar.
  assert.ok(
    !/status: 'ASSIGNED'/.test(request),
    "so o evento REQUEST_DRIVER_SUCCESS pode promover para ASSIGNED",
  );

  // Na tela: pedido registrado sem entregador tem cartao proprio, e ele nao
  // pode usar tom de sucesso.
  assert.match(modal, /const registeredWithoutDriver =/);
  assert.match(modal, /rd-ifood-state is-registered/);
  assert.match(modal, /registeredTitle/);
  assert.match(modal, /registeredBody/);
  const registered = css.slice(css.indexOf(".rd-ifood-state.is-registered {"));
  assert.match(registered.slice(0, 200), /var\(--ros-info-soft\)/);
  assert.ok(
    !registered.slice(0, 200).includes("--ros-success"),
    "'registrado' nao e sucesso: nao ha entregador nenhum nesse estado",
  );
});

/**
 * A distincao mais cara do REGISTRO: recusado (nada foi criado) x sem resposta
 * (pode existir um pedido la). Elas param na mesma linha do banco, entao a
 * marca em `failureReason` e a unica coisa que sobrevive ao fechar o painel.
 * A do registro COMECA com a generica — testar na ordem errada faria a tela
 * dizer "aguarde o entregador" quando o certo e "confira o Portal".
 */
test("an unconfirmed REGISTRATION is told apart from an unconfirmed driver", () => {
  assert.match(
    shippingService,
    /failureReason: registering\s*\?\s*`RESPOSTA_NAO_CONFIRMADA_REGISTRO:\$\{reason\}`\s*:\s*`RESPOSTA_NAO_CONFIRMADA:\$\{reason\}`/,
  );
  assert.match(
    modal,
    /const UNCONFIRMED_REGISTER_MARKER = "RESPOSTA_NAO_CONFIRMADA_REGISTRO";/,
  );
  const registerAt = modal.indexOf("const unconfirmedRegister =");
  const genericAt = modal.indexOf("const unconfirmed =");
  assert.ok(registerAt > -1 && genericAt > -1);
  assert.ok(
    registerAt < genericAt,
    "a marca do registro precisa ser testada ANTES da generica: ela a contem",
  );
  assert.match(
    modal,
    /!unconfirmedRegister &&\s*failureReason\.startsWith\(UNCONFIRMED_MARKER\)/,
  );
  assert.match(modal, /delivery\.ifoodDriver\.unconfirmedRegisterTitle/);
  assert.match(modal, /delivery\.ifoodDriver\.externalUnconfirmed/);
});

/**
 * Dado faltando tem NOME.
 *
 * O backend devolve a lista de campos no proprio 409; a tela transforma cada um
 * em campo de formulario (os que ela resolve) ou em aviso com a instrucao real
 * (os que ela nao resolve). Sem isso, "pedido incompleto" manda o dono adivinhar
 * entre uma duzia de campos com o cliente esperando.
 */
test("every missing-data code has a form field or a named instruction", () => {
  const gaps = [
    ...shippingService
      .slice(
        shippingService.indexOf("export const EXTERNAL_ORDER_GAPS"),
        shippingService.indexOf("export const EXTERNAL_ORDER_FIELD_EVIDENCE"),
      )
      .matchAll(/'([A-Z_]+)'/g),
  ].map((match) => match[1]);
  assert.ok(gaps.length >= 11, "a extracao dos gaps do servico quebrou");

  // Cada exigencia declara de qual 400 do parceiro ela saiu. Campo sem
  // reclamacao e payload inventado: passa aqui e e recusado em producao.
  const evidence = shippingService.slice(
    shippingService.indexOf("export const EXTERNAL_ORDER_FIELD_EVIDENCE"),
    shippingService.indexOf("/** O endereco estruturado que o operador"),
  );
  for (const gap of gaps) {
    assert.match(
      evidence,
      new RegExp(`${gap}: "400 do parceiro:`),
      `${gap} sem a reclamacao do parceiro que o justifica`,
    );
  }

  // O tipo da tela e o MESMO vocabulario — um codigo a mais no backend sem par
  // aqui cairia num texto inexistente.
  const apiGaps = apiSource.slice(
    apiSource.indexOf("export type ChannelExternalOrderGap ="),
    apiSource.indexOf("export type ChannelExternalOrderDraft ="),
  );
  for (const gap of gaps) {
    assert.ok(apiGaps.includes(`"${gap}"`), `api.ts sem o gap ${gap}`);
  }

  for (const name of ["pt-BR", "en-US"]) {
    const scope = ifoodDriverBlock(name);
    const block = scope.slice(
      scope.indexOf("      gap: {"),
      scope.indexOf("      unavailable: {"),
    );
    assert.ok(block.length > 0, `${name} sem o bloco gap de ifoodDriver`);
    for (const gap of gaps) {
      assert.ok(
        block.includes(`${gap}:`),
        `${name} sem texto para o gap ${gap}`,
      );
    }
  }

  // Os que o formulario resolve viram campo; o resto vira aviso com instrucao.
  assert.match(modal, /const FORM_GAPS = new Set<ChannelExternalOrderGap>/);
  assert.match(
    modal,
    /const otherGaps = missing\.filter\(\(gap\) => !FORM_GAPS\.has\(gap\)\)/,
  );
  assert.match(modal, /`delivery\.ifoodDriver\.gap\.\$\{gap\}`/);
  assert.match(modal, /`delivery\.ifoodDriver\.field\.\$\{field\.key\}`/);
  // O campo que o parceiro vai recusar e marcado ANTES do clique.
  assert.match(modal, /aria-invalid=\{invalid \|\| undefined\}/);
  // E o botao de confirmar nao fica cinza sem explicacao.
  assert.match(
    modal,
    /const blockedByMissingData = needsExternalOrder && missing\.length > 0;/,
  );
  assert.match(modal, /delivery\.ifoodDriver\.externalBlocked/);
});

/**
 * A sugestao de endereco e SUGESTAO: ela cai em campos editaveis que o operador
 * precisa salvar. O que nao pode e chutar — um CEP errado preenchido em
 * silencio e pior que um campo vazio, porque o vazio o operador enxerga.
 */
test("the address suggestion only fills what it can prove", () => {
  assert.deepEqual(
    extractStreetAndNumber("Rua das Flores, 100 - Centro, São Paulo - SP"),
    { street: "Rua das Flores", number: "100" },
  );
  // Numero no meio do NOME da rua nao pode virar numero da porta.
  assert.deepEqual(extractStreetAndNumber("Rua 25 de Março 100, Centro"), {
    street: "Rua 25 de Março",
    number: "100",
  });
  assert.deepEqual(extractStreetAndNumber("Av. Paulista 1000, Bela Vista"), {
    street: "Av. Paulista",
    number: "1000",
  });
  // Sem numero reconhecivel a rua ainda vale — o operador so digita a porta.
  assert.deepEqual(extractStreetAndNumber("Rua das Acácias"), {
    street: "Rua das Acácias",
    number: null,
  });
  assert.equal(
    extractStreetAndNumber("Rua A, s/n - Centro").number,
    "S/N",
    "endereco sem numero existe de verdade; campo vazio nao",
  );

  assert.equal(extractPostalCode("... , 01234-567"), "01234567");
  assert.equal(extractPostalCode("... , 01234567"), "01234567");
  assert.equal(
    extractPostalCode("Rua A, 1234567"),
    null,
    "sete digitos nao sao 'quase um CEP' — sao invalidos",
  );

  assert.equal(extractState("Rua A, 100 - Centro, São Paulo - SP"), "SP");
  assert.equal(
    extractState("Rua Sertão, 10 - Lapa, Rio de Janeiro - RJ"),
    "RJ",
    "a ULTIMA UF vence: o texto da rua nao pode virar estado",
  );
  assert.equal(
    extractState("rua se, 10 - centro"),
    null,
    "minusculas nao sao UF: 'se' de 'rua se' viraria Sergipe",
  );

  assert.equal(extractCity("Rua A, 100 - Centro, São Paulo - SP"), "São Paulo");
  assert.equal(extractCity("Rua A, 100 - Centro, Campinas, SP"), "Campinas");
  assert.equal(
    extractCity("Rua A, 100 - Centro"),
    null,
    "sem UF nao ha ancora: chutar transformaria bairro em cidade",
  );

  // O que ja foi salvo VENCE a releitura da linha livre.
  const suggested = suggestExternalOrderAddress(
    "Rua das Flores, 100 - Centro, São Paulo - SP, 01234-567",
    { number: "250", postalCode: null },
  );
  assert.equal(suggested.number, "250");
  assert.equal(suggested.street, "Rua das Flores");
  assert.equal(suggested.postalCode, "01234567");
  assert.equal(suggested.city, "São Paulo");
  assert.equal(suggested.state, "SP");

  // Digitos guardados viram forma legivel; tamanho que nao e telefone sai CRU.
  assert.equal(formatBrazilPhone("5511999990000"), "(11) 99999-0000");
  assert.equal(formatBrazilPhone("1133334444"), "(11) 3333-4444");
  assert.equal(formatBrazilPhone("123"), "123");
});

/**
 * O formulario so aparece quando ha o que registrar, e so salva quando ha onde
 * guardar. Entrega que NASCEU no iFood ja tem endereco validado do outro lado —
 * pedir CEP nela seria trabalho inventado.
 */
test("the address form only exists when there is an external order to register", () => {
  assert.match(
    modal,
    /const needsExternalOrder = requirement\?\.required === true;/,
  );
  assert.match(modal, /\{quotable && needsExternalOrder && form && \(/);
  // Sem linha gravada nao ha onde guardar o rascunho: a cotacao e que a cria.
  assert.match(
    modal,
    /const canSaveAddress = state !== null && !state\.externalOrderId;/,
  );
  assert.match(modal, /delivery\.ifoodDriver\.externalNeedQuote/);
  // O backend recusa reescrever o que ja foi enviado ao parceiro.
  assert.match(
    shippingService,
    /code: 'CHANNEL_SHIPPING_EXTERNAL_ORDER_ALREADY_REGISTERED'/,
  );
  // ...e recusa reescrever por baixo de um pedido VIVO.
  const save = shippingService.slice(
    shippingService.indexOf("  async saveExternalOrder("),
    shippingService.indexOf("  /** Junta entrega + rascunho"),
  );
  assert.match(save, /status: \{ notIn: \[\.\.\.LIVE_STATUSES\] \}/);
  // Entrega que ja existe no parceiro nao tem lacuna nenhuma para listar.
  assert.match(
    shippingService,
    /missing: required\s*\?\s*collectExternalOrderGaps\(/,
  );
});

/**
 * Null NUNCA vira 0 tambem no registro: taxa desconhecida e item sem preco
 * viram LACUNA, e nao um zero que o parceiro aceitaria como "entrega gratis" e
 * "item de brinde". Esse zero so apareceria na fatura do fim do mes.
 */
test("unknown money becomes a gap, never a zero", () => {
  const gaps = shippingService.slice(
    shippingService.indexOf("export function collectExternalOrderGaps("),
    shippingService.indexOf("export function buildExternalOrderInput("),
  );
  assert.ok(gaps.length > 0);
  assert.match(gaps, /input\.merchantFeeCents === null/);
  assert.match(gaps, /gaps\.add\('MERCHANT_FEE'\)/);
  assert.match(gaps, /item\.unitPriceCents === null/);
  assert.match(gaps, /gaps\.add\('ITEM_PRICE'\)/);
  assert.ok(
    !/\?\? 0/.test(gaps),
    "nenhum valor desconhecido pode ser coalescido para zero",
  );
  // Os itens sem preco do Json da entrega nascem null de proposito.
  const jsonItems = shippingService.slice(
    shippingService.indexOf("export function jsonDeliveryItems("),
    shippingService.indexOf("export function collectExternalOrderGaps("),
  );
  assert.match(jsonItems, /unitPriceCents: null/);
  // E na tela, `merchantFeeCents` continua anulavel.
  assert.match(apiSource, /merchantFeeCents: number \| null;/);
  assert.match(apiSource, /unitPriceCents: number \| null;/);
});

test("the tracking link is copyable and selectable — it is meant to be sent", () => {
  assert.match(modal, /navigator\.clipboard\.writeText\(trackingUrl\)/);
  assert.match(modal, /trackingCopy/);
  assert.match(modal, /trackingCopied/);
  assert.match(modal, /trackingHint/);
  // Clipboard bloqueado nao pode mentir "copiado".
  assert.match(modal, /\} catch \{[\s\S]*?setCopied\(false\);/);
  const tracking = css.slice(css.indexOf(".rd-ifood-tracking > code {"));
  assert.match(tracking.slice(0, 400), /user-select: all/);
  assert.match(tracking.slice(0, 400), /font-family: var\(--ros-font-mono\)/);
});

test("cancelling asks for confirmation and says it does NOT cancel the order", () => {
  assert.match(modal, /const \[confirmingCancel, setConfirmingCancel\]/);
  assert.match(modal, /cancelConfirmBody/);
  assert.match(modal, /cancelConfirmCta/);
  assert.match(modal, /onClick=\{\(\) => cancelMut\.mutate\(state\.id\)\}/);
  // Cancelar so existe enquanto ha entregador para dispensar.
  assert.match(
    modal,
    /state\.status === "REQUESTED" \|\|\s*state\.status === "ASSIGNED"/,
  );
  for (const name of ["pt-BR", "en-US"]) {
    // Ate o irmao seguinte, e nao "mais N caracteres": um bloco que cresce
    // passaria a cair fora da janela e o teste aprovaria por engano.
    const block = ifoodDriverBlock(name);
    assert.ok(
      block.includes("cancelConfirmBody:"),
      `${name} sem o aviso de que cancelar nao cancela o pedido`,
    );
  }
});

test("the row button requires the permission the backend enforces", () => {
  assert.match(
    routes,
    /const canCallIfoodDriver = permissions\.includes\("delivery\.manage"\);/,
  );
  assert.match(routes, /canCallIfoodDriver=\{canCallIfoodDriver\}/);
  assert.match(routes, /\{canCallIfoodDriver && \(/);
  assert.match(routes, /delivery\.ifoodDriver\.rowCta/);
  // A pilula so aparece com estado conhecido — ausencia nao vira pilula.
  assert.match(routes, /\{ifoodStatus !== null && \(/);
  assert.match(routes, /`delivery\.ifoodDriver\.pill\.\$\{ifoodStatus\}`/);
});

test("the realtime router invalidates shipping and operational delivery data without refetching geometry", async () => {
  const timers = [];
  const operationalRefresh = loadCjs("realtime/operational-query-refresh.ts");
  function load(
    source,
    require = () => {
      throw new Error("Unexpected runtime import");
    },
  ) {
    const module = { exports: {} };
    const output = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    vm.runInNewContext(output, {
      module,
      exports: module.exports,
      require: (name) => name === "./operational-query-refresh"
        ? operationalRefresh
        : require(name),
      setTimeout: (callback) => timers.push(callback),
    });
    return module.exports;
  }
  const deliveryInvalidation = load(
    readFileSync(
      new URL("../realtime/delivery-query-invalidation.ts", import.meta.url),
      "utf8",
    ),
  );
  const router = load(realtimeRouter, (name) => {
    assert.equal(name, "./delivery-query-invalidation");
    return deliveryInvalidation;
  });
  const client = new QueryClient();
  const operational = [
    "overview",
    "map-snapshot",
    "summary",
    "couriers",
    "route-options",
  ];
  const geometry = ["reachability", "location", "config"];
  try {
    for (const key of [...operational, ...geometry])
      client.setQueryData(["delivery", key], {});
    client.setQueryData(["channel-shipping", "delivery-1"], {});
    router.invalidateOperationalQueries(
      ["delivery.updated", "delivery.created"],
      client,
    );
    const refreshed = deliveryInvalidation.invalidateDeliveryQueries(client);
    assert.equal(
      timers.length,
      1,
      "the event batch must share one delivery refresh",
    );
    timers[0]();
    await refreshed;
    for (const key of operational)
      assert.equal(
        client.getQueryState(["delivery", key]).isInvalidated,
        true,
        key,
      );
    assert.equal(
      client.getQueryState(["channel-shipping", "delivery-1"]).isInvalidated,
      true,
    );
    for (const key of geometry)
      assert.equal(
        client.getQueryState(["delivery", key]).isInvalidated,
        false,
        key,
      );
  } finally {
    client.clear();
  }
});

test("only the iFood red may be a literal colour, and only on a border", () => {
  const section = css.slice(css.indexOf(".rd-btn-ifood {"));
  const literals = [
    ...new Set(
      (section.match(/#(?:[0-9a-fA-F]{3,8})(?![0-9a-zA-Z])/g) ?? []).map(
        (hex) => hex.toLowerCase(),
      ),
    ),
  ];
  assert.deepEqual(
    literals,
    ["#ea1d2c"],
    "so o vermelho do iFood pode ser literal nesta secao",
  );
  for (const line of section
    .split(/\r?\n/)
    .filter((line) => line.includes("#ea1d2c"))) {
    assert.match(
      line,
      /border|box-shadow/,
      `#ea1d2c fora de borda/trilho: ${line.trim()}`,
    );
  }
});

test("every shipping string exists in BOTH catalogues", () => {
  const keys = [
    "kicker:",
    "closeAria:",
    "loading:",
    "loadError:",
    "retry:",
    "quoteIntro:",
    "quoteCta:",
    "quoting:",
    "quoteError:",
    "quoteAgain:",
    "quoteFee:",
    "quoteEta:",
    "quoteValidFor:",
    "quoteNoExpiry:",
    "quoteExpired:",
    "confirmCta:",
    "requesting:",
    "requestError:",
    "requestRefused:",
    "requestUnconfirmed:",
    "requestAlreadyLive:",
    "requestOwnCourier:",
    "requestQuoteMismatch:",
    "requestQuoteRequired:",
    "requestNoConnection:",
    "requestNotQuotable:",
    "requestExternalDeliveryMissing:",
    "registerAndConfirmCta:",
    "registeredTitle:",
    "registeredBody:",
    "unconfirmedRegisterTitle:",
    "externalTitle:",
    "externalIntro:",
    "externalReference:",
    "externalNeedQuote:",
    "externalBlocked:",
    "externalSave:",
    "externalSaving:",
    "externalSaveError:",
    "externalReady:",
    "externalEdit:",
    "externalIncomplete:",
    "externalRefused:",
    "externalUnconfirmed:",
    "externalAlreadyDone:",
    "street:",
    "number:",
    "complement:",
    "district:",
    "city:",
    "state:",
    "postalCode:",
    "phone:",
    "unconfirmedTitle:",
    "searchingTitle:",
    "searchingBody:",
    "assignedTitle:",
    "assignedBody:",
    "failedTitle:",
    "failedNoReason:",
    "cancelledTitle:",
    "cancelledBody:",
    "feeLabel:",
    "feeUnknown:",
    "etaLabel:",
    "etaValue:",
    "etaUnknown:",
    "safeLabel:",
    "safeUnknown:",
    "trackingLabel:",
    "trackingCopy:",
    "trackingCopied:",
    "trackingHint:",
    "cancelCta:",
    "cancelConfirmBody:",
    "cancelConfirmCta:",
    "cancelBack:",
    "cancelling:",
    "cancelError:",
    "unavailableOther:",
    "NO_COVERAGE:",
  ];
  // O que a fila desenha antes de o modal (e a parte dele) chegar.
  const rowKeys = [
    "rowCta:",
    "QUOTED:",
    "REQUESTED:",
    "ASSIGNED:",
    "FAILED:",
    "CANCELLED:",
  ];
  for (const name of ["pt-BR", "en-US"]) {
    const block = ifoodDriverBlock(name);
    for (const key of keys) {
      assert.ok(
        block.includes(key),
        `${name} sem a chave ${key} na parte ifoodDriver`,
      );
    }
    const row = ifoodDriverRowBlock(name);
    for (const key of rowKeys) {
      assert.ok(
        row.includes(key),
        `${name} sem a chave ${key} de ifoodDriver na parte delivery`,
      );
    }
  }
});

/** Familias que sao geometria ou tipografia, nunca cor. `--ros-text-inverse`
 *  e cor e NAO casa aqui: so os tamanhos nomeados casam. */
const SEM_TEMA =
  /^--ros-(?:space|radius|duration|ease|tracking|font|z|text-(?:2xs|xs|sm|md|lg|xl|2xl|3xl))\b/;

test("every --ros token used by the shipping styles exists and flips in dark", () => {
  const tokens = read("../design-system/v2/tokens.css");
  const darkBlock = tokens.slice(tokens.indexOf('[data-theme="dark"]'));
  const section = css.slice(css.indexOf(".rd-btn-ifood {"));
  const used = new Set(
    [...section.matchAll(/var\(\s*(--ros-[a-z0-9-]+)/g)].map(
      (match) => match[1],
    ),
  );
  assert.ok(used.size > 0, "a secao do Sob Demanda precisa consumir tokens");
  for (const token of used) {
    assert.ok(
      tokens.includes(`${token}:`),
      `token inexistente em tokens.css: ${token}`,
    );
    /*
     * SO COR TEM TEMA.
     *
     * Espacamento, raio, tamanho de texto, duracao e curva nao tem — e nao
     * PODEM ter: um `--ros-space-3` diferente no escuro seria um layout
     * diferente no escuro. A assercao existe para que uma cor cravada num tema
     * so reprove aqui; exigir a mesma coisa de um token de geometria pede que
     * alguem escreva no `[data-theme="dark"]` uma linha que seria um defeito.
     *
     * `--ros-font-mono` ja era a excecao nominal desta regra desde que ela
     * nasceu; em 17/09/2026 o campo de motivo da troca de entregador trouxe
     * `--ros-space-3`, `--ros-radius-sm` e `--ros-text-xs` para dentro da
     * fatia, e a familia inteira ganhou nome em vez de mais um `if`.
     */
    if (SEM_TEMA.test(token)) continue;
    assert.ok(
      darkBlock.includes(`${token}:`),
      `token que nao flipa no dark: ${token}`,
    );
  }
});
