import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

/**
 * Contrato da LOGISTICA DE CANAL na interface (iFood v2).
 *
 * O que este arquivo prende ja custou retrabalho em contratos vizinhos:
 *  1. as QUATRO rotas do backend, letra por letra — um typo aqui vira 404
 *     silencioso porque o guard fail-closed responde igual para rota errada e
 *     rota proibida;
 *  2. o codigo de coleta NUNCA vira texto corrido de status: e um <code>
 *     monospace selecionavel, porque quem confere compara digito a digito com
 *     o que o entregador fala;
 *  3. toda string nova existe nos DOIS catalogos (pt-BR e en-US) — chave
 *     faltando so aparece em runtime, na lingua do cliente;
 *  4. tracking indisponivel e um ESTADO com explicacao (inclusive "loja de
 *     teste nao mobiliza entregador"), nunca um erro engolido;
 *  5. a tela NAO chama o endpoint de tracking fora de deliveredBy==='IFOOD' —
 *     o parceiro responde 404 e limita a 1 leitura/30s; chamar fora disso e
 *     queimar o rate limit para receber erro.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const apiSource = read("./api.ts");
const detailPanel = read("../components/orders/OrderDetailPanel.tsx");
const ordersCss = read("../features/commerce/commerce-v2.css");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

test("api.ts declares the four channel logistics routes exactly as the backend serves them", () => {
  assert.match(
    apiSource,
    /fetchChannelOrderLogistics\(token: string, orderId: string\)/,
  );
  assert.match(apiSource, /`\/channel-orders\/\$\{orderId\}\/logistics`/);

  assert.match(
    apiSource,
    /validatePickupCode\(token: string, orderId: string, code: string\)/,
  );
  assert.match(
    apiSource,
    /`\/channel-orders\/\$\{orderId\}\/validate-pickup-code`/,
  );

  assert.match(
    apiSource,
    /verifyDeliveryCode\(token: string, orderId: string, code: string\)/,
  );
  assert.match(
    apiSource,
    /`\/channel-orders\/\$\{orderId\}\/verify-delivery-code`/,
  );

  assert.match(
    apiSource,
    /fetchChannelOrderTracking\(token: string, orderId: string\)/,
  );
  assert.match(apiSource, /`\/channel-orders\/\$\{orderId\}\/tracking`/);

  // Os dois POSTs mandam o codigo no corpo, como o controller espera.
  const validateBlock = apiSource.slice(
    apiSource.indexOf("validatePickupCode(token"),
    apiSource.indexOf("fetchChannelOrderTracking(token"),
  );
  const postWithCode =
    validateBlock.match(/method: "POST", token, body: \{ code \}/g) ?? [];
  assert.equal(
    postWithCode.length,
    2,
    "validate-pickup-code e verify-delivery-code precisam ser POST com { code }",
  );
});

test("the api types keep the pinned logistics shapes", () => {
  // Logistica: codigo, localizador, quem entrega, entregador, timeline.
  assert.match(
    apiSource,
    /export type ChannelOrderLogistics = \{\s*pickupCode: string \| null;\s*customerPhoneLocalizer: string \| null;\s*deliveredBy: string \| null;/,
  );
  assert.match(
    apiSource,
    /timeline: Array<\{ fullCode: string; at: string \}>;/,
  );
  // A validacao da coleta diz QUAL fonte respondeu.
  assert.match(apiSource, /source: "LOCAL" \| "PARTNER";/);
  // Tracking indisponivel e RESPOSTA tipada com motivo, nao excecao.
  assert.match(
    apiSource,
    /unavailable: true;\s*reason: "NOT_ALLOCATED" \| "NOT_IFOOD_LOGISTICS" \| "PROVIDER_ERROR";/,
  );
});

test("the pickup code renders only inside a selectable <code>, never as running status text", () => {
  // Toda interpolacao de pickupCode em JSX esta imediatamente dentro do
  // <code> dedicado — em texto corrido o operador leria por cima em vez de
  // conferir digito a digito.
  const renders = detailPanel.match(/\{logistics\.pickupCode\}/g) ?? [];
  assert.equal(
    renders.length,
    1,
    "pickupCode deve ser interpolado exatamente uma vez",
  );
  assert.match(
    detailPanel,
    /<code className="channel-pickup-code">\s*\{logistics\.pickupCode\}\s*<\/code>/,
  );
  // O localizador segue a mesma regra de destaque selecionavel.
  assert.match(
    detailPanel,
    /<code className="channel-pickup-code">\s*\{logistics\.customerPhoneLocalizer\}\s*<\/code>/,
  );
  // E o estilo garante monospace + selecao em um clique.
  const codeBlock = ordersCss.slice(ordersCss.indexOf(".channel-pickup-code"));
  assert.match(codeBlock, /font-family: var\(--ros-font-mono\)/);
  assert.match(codeBlock, /user-select: all/);
});

test("the panel never calls tracking without iFood logistics, and honors the unavailable state", () => {
  // O gate do useQuery: deliveredBy === 'IFOOD' E trackingAvailable (o campo
  // que o backend calcula do ASSIGN_DRIVER exatamente para isto — antes da
  // alocacao a chamada so queima o rate limit para ouvir 404).
  assert.match(
    detailPanel,
    /enabled:\s*Boolean\(token && orderId && trackingRequested\) &&\s*logistics\?\.deliveredBy === "IFOOD" &&\s*trackingAvailable,/,
    "o tracking so pode ser habilitado com deliveredBy === 'IFOOD' + trackingAvailable",
  );
  assert.match(
    detailPanel,
    /const trackingAvailable = logistics\?\.trackingAvailable === true;/,
    "trackingAvailable do backend precisa ser consumido, nao peso morto",
  );
  // O botao tambem respeita a alocacao — o gate nao e so invisivel.
  assert.match(
    detailPanel,
    /disabled=\{trackingQuery\.isFetching \|\| !trackingAvailable\}/,
  );
  // O botao tambem so existe nesse modo.
  assert.match(detailPanel, /\{logistics\.deliveredBy === "IFOOD" && \(/);
  // Confirmar entrega com codigo do cliente e da ENTREGA PROPRIA.
  assert.match(
    detailPanel,
    /\{logistics\.deliveredBy === "MERCHANT" &&\s*canConfirmDelivery &&\s*channelCommandAuthorityKnown && \(/,
  );
  // Os tres motivos de indisponibilidade tem texto proprio — inclusive o de
  // loja de teste, que nao mobiliza entregador fisico.
  assert.match(detailPanel, /tracking\.reason === "NOT_ALLOCATED"/);
  assert.match(detailPanel, /tracking\.reason === "NOT_IFOOD_LOGISTICS"/);
  assert.match(detailPanel, /trackingNotAllocated/);
  assert.match(detailPanel, /trackingNotIfood/);
  assert.match(detailPanel, /trackingError/);
});

test("a 2xx tracking payload with null coordinates renders a state, never null.toFixed", () => {
  // O adapter zera coordenada ausente/0,0 (Golfo da Guine, provado no
  // sandbox) e o backend repassa null — o ramo de posicao exige guarda de
  // tipo antes do toFixed, senao o painel inteiro cai em TypeError.
  assert.match(
    detailPanel,
    /typeof tracking\.latitude === "number" &&\s*typeof tracking\.longitude === "number" \? \(/,
  );
  assert.match(detailPanel, /trackingNoPosition/);
  // E o tipo nao pode esconder o null do TypeScript.
  assert.match(apiSource, /latitude\?: number \| null;/);
  assert.match(apiSource, /longitude\?: number \| null;/);
});

test("public-storefront orders never render (or query) channel logistics", () => {
  // PUBLIC_LINK nao tem ChannelOrderLink por desenho: o backend responde 404
  // para /logistics. Consultar pintaria erro permanente em toda venda do link
  // publico e encheria o log de 404 que mascara falha real do iFood.
  assert.match(
    detailPanel,
    /order\?\.origin !== "INTERNAL" &&\s*order\?\.origin !== "PUBLIC_LINK"/,
    "isChannelOrder precisa excluir PUBLIC_LINK alem de INTERNAL",
  );
});

test("code inputs honor the no-assumed-length contract (backend DTO accepts 1-32)", () => {
  // O parceiro manda NAO assumir tamanho nem formato: filtrar digitos ou
  // exigir 4-6 bloquearia no balcao o codigo que o backend aceita.
  const maxLen32 = detailPanel.match(/maxLength=\{32\}/g) ?? [];
  assert.equal(maxLen32.length, 2, "pickup e drop aceitam ate 32 caracteres");
  assert.doesNotMatch(
    detailPanel,
    /replace\(\/\\D\/g/,
    "nenhum input de codigo pode remover nao-digitos",
  );
  assert.doesNotMatch(
    detailPanel,
    /\^\\d\{4,/,
    "nenhum gate de regex pode exigir 4+ digitos",
  );
  // O texto da tela tambem nao pode prometer formato que o contrato proibe.
  assert.ok(!ptBR.includes("4 a 6 dígitos"), "pt-BR ainda promete 4-6 digitos");
  assert.ok(!enUS.includes("4 to 6 digits"), "en-US ainda promete 4-6 digitos");
});

test("the locator hint explains the COURIER dials it on the partner's 0800 line", () => {
  // O localizador NAO e codigo que o cliente apresenta: e o numero que o
  // entregador digita no 0800 do iFood para falar com o cliente (telefone
  // intermediado). O hint antigo invertia os papeis e ensinava errado.
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const block = catalogue.slice(
      catalogue.indexOf("channelLogistics: {"),
      catalogue.indexOf("courierFallback:"),
    );
    const hint = block.match(/localizerHint:\s*"([^"]+)"/)?.[1] ?? "";
    assert.match(hint, /0800/, `${name}: localizerHint sem o 0800`);
    assert.match(
      hint,
      /entregador|courier/i,
      `${name}: localizerHint sem dizer que e o entregador que usa`,
    );
    assert.doesNotMatch(
      hint,
      /cliente apresenta|customer presents/i,
      `${name}: localizerHint ainda diz que o cliente apresenta`,
    );
  }
});

test("the pickup check reports which source validated, and the drop check degrades honestly", () => {
  // Verde/vermelho nunca sozinho: o texto diz se foi conferencia LOCAL ou
  // confirmacao do PARCEIRO.
  assert.match(detailPanel, /pickupCheck\.data\.source === "PARTNER"/);
  assert.match(detailPanel, /sourcePartner/);
  assert.match(detailPanel, /sourceLocal/);
  // Parceiro indisponivel na confirmacao de entrega NAO vira "invalido" nem
  // sucesso: e o terceiro estado, com aviso de que a entrega nao foi
  // confirmada.
  assert.match(detailPanel, /dropVerify\.data\.unavailable \? \(/);
  assert.match(detailPanel, /dropUnavailable/);
});

test("every channel logistics string exists in BOTH catalogues", () => {
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    assert.ok(
      catalogue.includes("channelLogistics: {"),
      `${name} sem o bloco channelLogistics`,
    );
    for (const key of [
      "title:",
      "loading:",
      "loadError:",
      "pickupCodeLabel:",
      "pickupCodeHint:",
      "localizerLabel:",
      "localizerHint:",
      "courierFallback:",
      "checkPickup:",
      "pickupCheckLabel:",
      "checkAction:",
      "checking:",
      "pickupValid:",
      "pickupInvalid:",
      "sourceLocal:",
      "sourcePartner:",
      "checkUnavailable:",
      "confirmDelivery:",
      "dropConfirmLabel:",
      "confirmAction:",
      "confirming:",
      "dropValid:",
      "dropInvalid:",
      "dropUnavailable:",
      "trackingButton:",
      "trackingLoading:",
      "trackingPosition:",
      "trackingEta:",
      "trackingNoPosition:",
      "trackingNotAllocated:",
      "trackingNotIfood:",
      "trackingError:",
      "assignDriver:",
      "goingToOrigin:",
      "arrivedAtOrigin:",
      "collected:",
      "arrivedAtDestination:",
      "driverDeallocated:",
      "returningToOrigin:",
      "returnedToOrigin:",
      "addressChangeRequested:",
      "pickupCodeRequested:",
      "dropCodeRequested:",
      "pickupCodeValidated:",
      "dropCodeValidated:",
    ]) {
      const block = catalogue.slice(
        catalogue.indexOf("channelLogistics: {"),
        catalogue.indexOf("trackingError:") + 400,
      );
      assert.ok(block.includes(key), `${name} sem a chave ${key}`);
    }
  }
});

test("logistics events map by FULLCODE and unknown events surface raw instead of vanishing", () => {
  // So codigos LONGOS confirmados na doc — case por codigo curto nao
  // confirmado inventaria semantica.
  for (const fullCode of [
    "ASSIGN_DRIVER",
    "GOING_TO_ORIGIN",
    "ARRIVED_AT_ORIGIN",
    "COLLECTED",
    "ARRIVED_AT_DESTINATION",
    "DELIVERY_DRIVER_DEALLOCATED",
    "DELIVERY_RETURNING_TO_ORIGIN",
    "DELIVERY_RETURNED_TO_ORIGIN",
    "DELIVERY_ADDRESS_CHANGE_REQUESTED",
    "DELIVERY_PICKUP_CODE_REQUESTED",
    "DELIVERY_DROP_CODE_REQUESTED",
    "DELIVERY_PICKUP_CODE_VALIDATION_SUCCESS",
    "DELIVERY_DROP_CODE_VALIDATION_SUCCESS",
  ]) {
    assert.ok(
      detailPanel.includes(`${fullCode}:`),
      `mapa de eventos sem ${fullCode}`,
    );
  }
  // Evento desconhecido do parceiro aparece cru, nao some da timeline.
  assert.match(
    detailPanel,
    /return key \? t\(key\) : fullCode\.replaceAll\("_", " "\);/,
  );
});

test("every timeline code the backend can store has a label, in BOTH catalogues", () => {
  /*
   * O fallback cru existe para o evento que ninguem previu — nao para o que o
   * proprio backend ja grava. Em 12/09/2026 o CAN do parceiro (CANCELLED, de
   * ORDER_TIMELINE_FULLCODES) caia nele: todo pedido cancelado pelo iFood
   * terminava a logistica com "CANCELLED" em caixa alta. A lista aqui NAO e
   * copiada a mao: ela e lida dos dois Sets do materializador, entao o proximo
   * codigo que o backend passar a gravar reprova este teste ate ganhar rotulo.
   */
  const materializer = readFileSync(
    new URL(
      "../../../../services/api/src/integrations/channel-order-materializer.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const codesOf = (name) => {
    const block = materializer.match(
      new RegExp(`export const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\);`),
    );
    assert.ok(block, `materializador sem o Set ${name}`);
    const codes = [...block[1].matchAll(/'([A-Z_]+)'/g)].map((hit) => hit[1]);
    assert.ok(codes.length > 0, `${name} lido vazio`);
    return codes;
  };
  const backendCodes = [
    ...codesOf("DELIVERY_EVENT_FULLCODES"),
    ...codesOf("ORDER_TIMELINE_FULLCODES"),
  ];
  assert.ok(backendCodes.includes("CANCELLED"), "o CAN saiu da leitura");

  const mapBlock = detailPanel.slice(
    detailPanel.indexOf("const logisticsEventKeys"),
    detailPanel.indexOf("function logisticsEventLabel"),
  );
  const eventsBlock = (catalogue) => {
    const start = catalogue.indexOf("channelLogistics: {");
    const events = catalogue.indexOf("events: {", start);
    return catalogue.slice(events, catalogue.indexOf("},", events));
  };
  for (const code of backendCodes) {
    const entry = mapBlock.match(
      new RegExp(`\\b${code}:\\s*"orders\\.channelLogistics\\.events\\.(\\w+)"`),
    );
    assert.ok(entry, `o painel imprimiria ${code} cru: falta o rotulo`);
    for (const [name, catalogue] of [
      ["pt-BR", ptBR],
      ["en-US", enUS],
    ]) {
      assert.match(
        eventsBlock(catalogue),
        new RegExp(`\\b${entry[1]}:\\s*"[^"]+"`),
        `${name} sem channelLogistics.events.${entry[1]} (${code})`,
      );
    }
  }
});
