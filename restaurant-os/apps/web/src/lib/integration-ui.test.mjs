import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import {
  buildChannelFeeConfigPatch,
  buildIntegrationConnectionPayload,
  canRunIntegrationOperations,
  CHANNEL_FEE_CONFIG_KEYS,
  commissionBpsToPercentText,
  IFOOD_FEE_PRESETS,
  integrationRequiresSealedSecret,
  isCommissionBpsValid,
  isIntegrationConfigReady,
  isIntegrationDataStale,
  parseCommissionPercent,
} from "./integration-ui.js";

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

const base = {
  provider: "fixture-br-pos",
  displayName: " Fixture de homologação ",
  externalAccountRef: "",
  secret: "",
  sourceRef: "",
  clientId: "",
  documentIds: "",
  merchantId: "",
};

/**
 * Espelha o que `GET /integrations/providers` devolve. O `mode` de cada entrada
 * e o que o adapter declara no servidor — nao uma preferencia da tela.
 */
const catalogue = [
  { provider: "fixture-br-pos", mode: "SHADOW_READ_ONLY" },
  { provider: "csv-br-pos", mode: "SHADOW_READ_ONLY" },
  { provider: "nuvem-fiscal", mode: "SHADOW_READ_ONLY" },
  { provider: "ifood", mode: "READ_ONLY" },
];

test("keeps Nuvem Fiscal sandbox-only and sends only the scoped opaque handle to connection creation", () => {
  const plaintext = "client-secret-never-persisted-by-the-browser";
  const payload = buildIntegrationConnectionPayload({
    ...base,
    provider: "nuvem-fiscal",
    displayName: " Fiscal ",
    secret: plaintext,
    clientId: " sandbox-client ",
    documentIds: "nfce-1\nnfce-2, nfce-3",
  }, "scoped:v2:tenant-branch-provider:opaque-ciphertext", catalogue);
  assert.deepEqual(payload, {
    provider: "nuvem-fiscal",
    displayName: "Fiscal",
    mode: "SHADOW_READ_ONLY",
    secretRef: "scoped:v2:tenant-branch-provider:opaque-ciphertext",
    config: {
      environment: "sandbox",
      clientId: "sandbox-client",
      documentIds: ["nfce-1", "nfce-2", "nfce-3"],
    },
  });
  assert.equal(JSON.stringify(payload).includes(plaintext), false);
  assert.equal(JSON.stringify(payload.config).includes("secret"), false);
});

test("passes a CSV source reference without pretending to upload a local file", () => {
  assert.deepEqual(buildIntegrationConnectionPayload({ ...base, provider: "csv-br-pos", sourceRef: " storage://catalog.csv " }, undefined, catalogue), {
    provider: "csv-br-pos",
    displayName: "Fixture de homologação",
    mode: "SHADOW_READ_ONLY",
    config: { sourceRef: "storage://catalog.csv" },
  });
});

/**
 * A regressao que tornava o iFood inconectavel pela tela: o payload fixava
 * `SHADOW_READ_ONLY`, o adapter declara `READ_ONLY` e `assertAdapterMode`
 * respondia `INTEGRATION_MODE_NOT_ALLOWED` na ultima etapa do wizard.
 */
test("adopts the mode each adapter declares instead of assuming shadow mode", () => {
  const payload = buildIntegrationConnectionPayload(
    { ...base, provider: "ifood", displayName: "iFood" },
    undefined,
    catalogue,
  );
  assert.equal(payload.mode, "READ_ONLY");
});

test("refuses to guess a mode for a provider missing from the catalogue", () => {
  assert.throws(
    () => buildIntegrationConnectionPayload({ ...base, provider: "keeta" }, undefined, catalogue),
    /INTEGRATION_PROVIDER_NOT_CATALOGUED: keeta/,
  );
  // Sem catalogo nenhum tambem falha: um default silencioso reintroduziria a
  // mesma falha, so que mais tarde e mais dificil de ligar a causa.
  assert.throws(
    () => buildIntegrationConnectionPayload(base),
    /INTEGRATION_PROVIDER_NOT_CATALOGUED: fixture-br-pos/,
  );
});

test("sends the iFood merchant and client id in config, never the client secret", () => {
  const clientSecret = "ifood-client-secret-never-in-config";
  const payload = buildIntegrationConnectionPayload(
    {
      ...base,
      provider: "ifood",
      displayName: " Loja Centro ",
      merchantId: " 11111111-2222-3333-4444-555555555555 ",
      clientId: " app-client-id ",
      secret: clientSecret,
    },
    "scoped:v2:tenant-branch-ifood:opaque-ciphertext",
    catalogue,
  );

  assert.deepEqual(payload, {
    provider: "ifood",
    displayName: "Loja Centro",
    mode: "READ_ONLY",
    secretRef: "scoped:v2:tenant-branch-ifood:opaque-ciphertext",
    config: {
      merchantId: "11111111-2222-3333-4444-555555555555",
      clientId: "app-client-id",
    },
  });
  assert.equal(JSON.stringify(payload).includes(clientSecret), false);
});

/**
 * O `configReady` era um allowlist de tres providers. Qualquer adapter novo
 * ficava travado na etapa 2 do wizard sem explicacao na tela — o iFood
 * inclusive, mesmo depois de o modo estar correto.
 */
test("gates the wizard by declared requirement instead of a provider allowlist", () => {
  assert.equal(isIntegrationConfigReady({ ...base, provider: "fixture-br-pos" }), true);

  assert.equal(isIntegrationConfigReady({ ...base, provider: "csv-br-pos" }), false);
  assert.equal(
    isIntegrationConfigReady({ ...base, provider: "csv-br-pos", sourceRef: "storage://a.csv" }),
    true,
  );

  const ifood = { ...base, provider: "ifood" };
  assert.equal(isIntegrationConfigReady(ifood), false);
  assert.equal(isIntegrationConfigReady({ ...ifood, merchantId: "m-1" }), false);
  assert.equal(
    isIntegrationConfigReady({ ...ifood, merchantId: "m-1", clientId: "c-1" }),
    false,
  );
  assert.equal(
    isIntegrationConfigReady({ ...ifood, merchantId: "m-1", clientId: "c-1", secret: "s" }),
    true,
  );

  // Um provider ainda sem tela dedicada avanca com os campos genericos em vez
  // de travar de forma invisivel.
  assert.equal(isIntegrationConfigReady({ ...base, provider: "keeta" }), true);
});

/**
 * A comissao vive em BASIS POINTS inteiros porque dinheiro aqui e centavo
 * inteiro; Math.round e obrigatorio — truncar roubaria o meio ponto de "12,5".
 * E `null` NUNCA vira zero: 0% e uma afirmacao, ausencia e falta de resposta.
 */
test("converts the typed percentage to integer basis points, comma or dot", () => {
  assert.equal(parseCommissionPercent("12,5"), 1250);
  assert.equal(parseCommissionPercent("12.5"), 1250);
  assert.equal(parseCommissionPercent(" 12,5 % "), 1250);
  assert.equal(parseCommissionPercent("0"), 0);
  assert.equal(parseCommissionPercent("50"), 5000);
  // Math.round, nao truncamento: 12,345% => 1234,5 bps arredonda para 1235.
  assert.equal(parseCommissionPercent("12,345"), 1235);
  // Vazio e "nao configurada" — null, jamais 0.
  assert.equal(parseCommissionPercent(""), null);
  assert.equal(parseCommissionPercent("   "), null);
  assert.equal(parseCommissionPercent(null), null);
  assert.equal(parseCommissionPercent(undefined), null);
  // Texto que nao e percentual vira NaN (a tela bloqueia), nao um palpite.
  assert.ok(Number.isNaN(parseCommissionPercent("abc")));
  assert.ok(Number.isNaN(parseCommissionPercent("12,5,0")));
  assert.ok(Number.isNaN(parseCommissionPercent("-5")));
});

test("validates commission bps as integer 0..5000, with absence as a legitimate state", () => {
  assert.equal(isCommissionBpsValid(null), true);
  assert.equal(isCommissionBpsValid(undefined), true);
  assert.equal(isCommissionBpsValid(0), true);
  assert.equal(isCommissionBpsValid(1250), true);
  assert.equal(isCommissionBpsValid(5000), true);
  assert.equal(isCommissionBpsValid(5001), false);
  assert.equal(isCommissionBpsValid(-1), false);
  assert.equal(isCommissionBpsValid(12.5), false);
  assert.equal(isCommissionBpsValid(Number.NaN), false);
});

test("renders bps back as field text without inventing a value for absence", () => {
  assert.equal(commissionBpsToPercentText(1250), "12,5");
  assert.equal(commissionBpsToPercentText(1200), "12");
  assert.equal(commissionBpsToPercentText(5), "0,05");
  assert.equal(commissionBpsToPercentText(0), "0");
  assert.equal(commissionBpsToPercentText(null), "");
  assert.equal(commissionBpsToPercentText(undefined), "");
});

/**
 * O financeiro do iFood responde 404 no sandbox: a comissao e uma ESTIMATIVA
 * configurada por conexao. Vazia fica AUSENTE do config — mandar 0 em silencio
 * faria o relatorio afirmar "sem taxa" onde ninguem respondeu.
 */
test("sends the configured commission as bps and omits it entirely when empty", () => {
  const ifood = {
    ...base,
    provider: "ifood",
    displayName: "Loja",
    merchantId: "m-1",
    clientId: "c-1",
    secret: "s",
  };
  const withCommission = buildIntegrationConnectionPayload(
    { ...ifood, commissionPercent: "12,5" },
    "scoped:v2:x",
    catalogue,
  );
  assert.equal(withCommission.config.commissionBps, 1250);

  const without = buildIntegrationConnectionPayload(ifood, "scoped:v2:x", catalogue);
  assert.equal("commissionBps" in without.config, false);

  assert.throws(
    () =>
      buildIntegrationConnectionPayload(
        { ...ifood, commissionPercent: "51" },
        "scoped:v2:x",
        catalogue,
      ),
    /INTEGRATION_COMMISSION_OUT_OF_RANGE/,
  );
});

test("an invalid commission blocks the wizard step, but an empty one does not", () => {
  const ifood = {
    ...base,
    provider: "ifood",
    merchantId: "m-1",
    clientId: "c-1",
    secret: "s",
  };
  assert.equal(isIntegrationConfigReady(ifood), true);
  assert.equal(isIntegrationConfigReady({ ...ifood, commissionPercent: "12,5" }), true);
  assert.equal(isIntegrationConfigReady({ ...ifood, commissionPercent: "abc" }), false);
  assert.equal(isIntegrationConfigReady({ ...ifood, commissionPercent: "51" }), false);
});

test("seals the credential for every provider that authenticates, not just the fiscal one", () => {
  assert.equal(integrationRequiresSealedSecret("nuvem-fiscal"), true);
  assert.equal(integrationRequiresSealedSecret("ifood"), true);
  assert.equal(integrationRequiresSealedSecret("csv-br-pos"), false);
  assert.equal(integrationRequiresSealedSecret("fixture-br-pos"), false);
});

test("treats absent, invalid and older integration readings as stale", () => {
  const now = Date.parse("2026-07-14T12:00:00.000Z");
  assert.equal(isIntegrationDataStale(null, now), true);
  assert.equal(isIntegrationDataStale("invalid", now), true);
  assert.equal(isIntegrationDataStale("2026-07-13T11:59:59.000Z", now), true);
  assert.equal(isIntegrationDataStale("2026-07-14T11:00:00.000Z", now), false);
});

test("blocks provider operations after pause or disconnect", () => {
  assert.equal(canRunIntegrationOperations("ACTIVE"), true);
  assert.equal(canRunIntegrationOperations("DEGRADED"), true);
  assert.equal(canRunIntegrationOperations("DRAFT"), false);
  assert.equal(canRunIntegrationOperations("PAUSED"), false);
  assert.equal(canRunIntegrationOperations("DISCONNECTED"), false);
});

/**
 * A revisao e a ultima tela antes de gravar. Enquanto ela escrevia
 * `SHADOW_READ_ONLY` fixo, afirmava um modo e o payload enviava outro; e
 * enquanto tratava segredo vazio como "nao requerida", reportava ausencia como
 * dispensa — o operador seguia e so descobria no 400 do servidor.
 */
test("the review step reports what will actually be sent", () => {
  const component = readFileSync(
    new URL("../components/integrations/IntegrationManagementCenter.tsx", import.meta.url),
    "utf8",
  );

  // O modo vem do catalogo do servidor.
  assert.doesNotMatch(component, /<dd>SHADOW_READ_ONLY<\/dd>/);
  assert.match(component, /<dd>\{catalogued\?\.mode \?\? "—"\}<\/dd>/);

  // Credencial tem TRES estados: lacrada, obrigatoria-e-ausente, dispensada.
  assert.match(component, /review\.missing/);
  assert.match(component, /secretRequired/);

  // A ultima etapa nao pode liberar um rascunho incompleto: voltar e avancar
  // de novo contornava a validacao da etapa anterior.
  assert.doesNotMatch(component, /step === 2\s*\n?\s*\?\s*ready\s*\n?\s*:\s*true/);
});

/**
 * Nem todo provider tem baseline: quem entrega fila de eventos declara
 * `baselineStreams` vazio de proposito. Enquanto a escolha do stream caia num
 * palpite fixo, o servidor recusava com "Stream products nao suportado".
 */
test("the sync button picks the stream from the catalogue, not a hardcoded guess", () => {
  const component = readFileSync(
    new URL("../components/integrations/IntegrationManagementCenter.tsx", import.meta.url),
    "utf8",
  );

  const helper = component.slice(
    component.indexOf("function streamFor("),
    component.indexOf("function streamLabel("),
  );
  // Baseline primeiro, streams do catalogo como segunda opcao.
  assert.match(helper, /baselineStreams\[0\]/);
  assert.match(helper, /catalogued\?\.streams\[0\]/);
  // O literal so pode aparecer DEPOIS das duas leituras do catalogo.
  assert.ok(
    helper.indexOf("catalogued?.streams[0]") < helper.indexOf('"products"'),
    "o palpite fixo nao pode preceder o catalogo",
  );
});

/**
 * Os planos oficiais do iFood (paginas oficiais, 2026) sao PONTO DE PARTIDA
 * editavel: Basico 12%, Entrega 23%, Flex 12%/23%, pagamento online 3,2%.
 * `null` = o preset nao opina (Plano Basico nao tem entrega pelo iFood) — o
 * campo fica vazio em vez de receber um zero inventado.
 */
test("the official iFood fee presets carry the published rates in integer bps", () => {
  const byId = Object.fromEntries(IFOOD_FEE_PRESETS.map((p) => [p.id, p]));
  assert.deepEqual(Object.keys(byId).sort(), ["basic", "delivery", "flex"]);
  assert.deepEqual(byId.basic, {
    id: "basic",
    commissionBps: 1200,
    commissionBpsIfoodDelivery: null,
    paymentFeeBps: 320,
  });
  assert.deepEqual(byId.delivery, {
    id: "delivery",
    commissionBps: null,
    commissionBpsIfoodDelivery: 2300,
    paymentFeeBps: 320,
  });
  assert.deepEqual(byId.flex, {
    id: "flex",
    commissionBps: 1200,
    commissionBpsIfoodDelivery: 2300,
    paymentFeeBps: 320,
  });
  // Todo preset e valido pela mesma regua dos campos digitados.
  for (const preset of IFOOD_FEE_PRESETS) {
    for (const key of CHANNEL_FEE_CONFIG_KEYS) {
      assert.equal(isCommissionBpsValid(preset[key]), true);
    }
  }
});

/**
 * O PATCH da conexao manda SO as chaves alteradas: o servidor mescla sobre o
 * config existente, e reenviar chave nao editada arriscaria sobrescrever com
 * dado velho de cache. Campo esvaziado nao vira patch — limpar uma taxa nao
 * pode virar zero em silencio.
 */
test("builds the fee config patch with only the changed, valid keys", () => {
  const configured = { commissionBps: 1200, paymentFeeBps: 320 };

  // Nada mudou => nada a salvar.
  assert.deepEqual(
    buildChannelFeeConfigPatch(configured, {
      commissionBps: 1200,
      commissionBpsIfoodDelivery: null,
      paymentFeeBps: 320,
    }),
    {},
  );

  // So a chave que mudou entra; a igual e a vazia ficam de fora.
  assert.deepEqual(
    buildChannelFeeConfigPatch(configured, {
      commissionBps: 1200,
      commissionBpsIfoodDelivery: 2300,
      paymentFeeBps: 320,
    }),
    { commissionBpsIfoodDelivery: 2300 },
  );

  // Config inexistente (conexao nova): toda chave preenchida e mudanca.
  assert.deepEqual(
    buildChannelFeeConfigPatch(null, {
      commissionBps: 1200,
      commissionBpsIfoodDelivery: null,
      paymentFeeBps: 320,
    }),
    { commissionBps: 1200, paymentFeeBps: 320 },
  );

  // Zero e valor real ("este contrato nao cobra"), diferente de vazio.
  assert.deepEqual(
    buildChannelFeeConfigPatch(configured, {
      commissionBps: 1200,
      commissionBpsIfoodDelivery: null,
      paymentFeeBps: 0,
    }),
    { paymentFeeBps: 0 },
  );

  // Valor invalido bloqueia o patch inteiro — a tela nao salva metade.
  assert.equal(
    buildChannelFeeConfigPatch(configured, {
      commissionBps: Number.NaN,
      commissionBpsIfoodDelivery: null,
      paymentFeeBps: 320,
    }),
    null,
  );
  assert.equal(
    buildChannelFeeConfigPatch(configured, {
      commissionBps: 1200,
      commissionBpsIfoodDelivery: 5001,
      paymentFeeBps: 320,
    }),
    null,
  );
});

test("the credential wizard clears plaintext even when registration or creation fails", () => {
  const component = readFileSync(new URL("../components/integrations/IntegrationManagementCenter.tsx", import.meta.url), "utf8");
  assert.match(component, /finally\s*{\s*setDraft\(\(current\) => \(\{ \.\.\.current, secret: "" \}\)\);\s*}/);
  assert.match(component, /type="password"/);
  assert.doesNotMatch(component, /console\.(?:log|info|warn|error)/);
});

test("99Food: AppShopID vai em merchantId, APP ID em appId, e o segredo so como referencia lacrada", () => {
  const plaintext = "segredo-do-app-que-nao-pode-ir-no-config";
  const draft = {
    ...base,
    provider: "ninetynine-food",
    displayName: " 99Food teste ",
    merchantId: " mawall-teste-001 ",
    clientId: " 5764607720542439624 ",
    secret: plaintext,
  };
  const payload = buildIntegrationConnectionPayload(draft, "sealed:ref", [
    ...catalogue,
    { provider: "ninetynine-food", mode: "READ_ONLY" },
  ]);

  assert.deepEqual(payload, {
    provider: "ninetynine-food",
    displayName: "99Food teste",
    mode: "READ_ONLY",
    secretRef: "sealed:ref",
    // O APP ID segue como TEXTO: e um inteiro de 64 bits, e `Number` o
    // arredondaria para 5764607720542439000.
    config: { merchantId: "mawall-teste-001", appId: "5764607720542439624" },
  });
  assert.equal(JSON.stringify(payload).includes(plaintext), false);
  assert.equal(integrationRequiresSealedSecret("ninetynine-food"), true);
});

test("99Food: a etapa de configuracao so libera com loja, APP ID numerico e segredo", () => {
  const ready = {
    ...base,
    provider: "ninetynine-food",
    merchantId: "mawall-teste-001",
    clientId: "5764607720542439624",
    secret: "s",
  };
  assert.equal(isIntegrationConfigReady(ready), true);
  assert.equal(isIntegrationConfigReady({ ...ready, merchantId: " " }), false);
  assert.equal(isIntegrationConfigReady({ ...ready, clientId: "" }), false);
  assert.equal(isIntegrationConfigReady({ ...ready, clientId: "abc" }), false);
  assert.equal(isIntegrationConfigReady({ ...ready, secret: "" }), false);
});

test("99Food: sem o provider no catalogo do servidor a criacao falha em vez de chutar o modo", () => {
  assert.throws(
    () =>
      buildIntegrationConnectionPayload(
        {
          ...base,
          provider: "ninetynine-food",
          merchantId: "x",
          clientId: "1",
        },
        "sealed:ref",
        catalogue,
      ),
    /INTEGRATION_PROVIDER_NOT_CATALOGUED/,
  );
});
