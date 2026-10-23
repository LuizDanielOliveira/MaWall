import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * AS CONTAS DA ABA "NOTA FISCAL" (nota fiscal, passo F1), executadas.
 *
 * `fiscal-view.ts` decide o que a tela mostra e o que ela manda ao
 * servidor: o que o regime exige, o patch do emitente (so o que mudou, na
 * forma que o servidor grava), o endereco que o CEP preenche, o corpo dos
 * codigos (o PUT e o conjunto inteiro), a previa do CSV linha a linha e o
 * modelo que o contador recebe. Cada teste afirma um comportamento que a
 * pessoa ve ou que o servidor recebe.
 */

const apiError = loadComponent("lib/api-error.ts");
const { ApiError } = apiError;
const FISCAL_CODE_FIELDS = [
  "ncm",
  "cfop",
  "csosn",
  "cstIcms",
  "cest",
  "origin",
  "unit",
  "cClassTrib",
  "cstIbsCbs",
];
const view = loadComponent("components/settings/fiscal/fiscal-view.ts", {
  "../../../lib/api-error": apiError,
  "../../../lib/fiscal-api": { FISCAL_CODE_FIELDS },
});

function profile(overrides = {}) {
  return {
    exists: true,
    cnpj: "11222333000181",
    stateRegistration: "110042490114",
    taxRegime: 1,
    legalName: "Cantina da Praca Ltda",
    tradeName: null,
    addressStreet: "Rua A",
    addressNumber: "10",
    addressComplement: null,
    addressDistrict: "Centro",
    addressPostalCode: "01001000",
    cityIbgeCode: "3550308",
    cityName: "Sao Paulo",
    state: "SP",
    nfceSeries: 1,
    sefazEnvironment: "HOMOLOGACAO",
    serviceFeeMode: "OMIT",
    deliveryFeeMode: "OTHER_EXPENSES",
    residualLineMode: "OTHER_EXPENSES",
    nonProductLineCodes: null,
    missingFields: [],
    issuerProvider: "FOCUS_NFE",
    issuerCompanyRegistered: false,
    certificateValidUntil: null,
    issuanceEnabledAt: null,
    updatedAt: "2026-10-16T12:00:00.000Z",
    ceiling: {
      open: false,
      environment: "homologation",
      productionAllowed: false,
    },
    ...overrides,
  };
}

test("o regime decide o que o item precisa: CSOSN no Simples, CST e IBS/CBS no normal", () => {
  assert.deepEqual(view.requiredFiscalFields(1), [
    "ncm",
    "cfop",
    "csosn",
    "origin",
    "unit",
  ]);
  assert.deepEqual(view.requiredFiscalFields(null), [
    "ncm",
    "cfop",
    "csosn",
    "origin",
    "unit",
  ]);
  assert.deepEqual(view.requiredFiscalFields(2), [
    "ncm",
    "cfop",
    "cstIcms",
    "origin",
    "unit",
  ]);
  assert.deepEqual(view.requiredFiscalFields(3), [
    "ncm",
    "cfop",
    "cstIcms",
    "origin",
    "unit",
    "cClassTrib",
    "cstIbsCbs",
  ]);
  // A tabela mostra o exigido e o CEST (opcional), na ordem do leiaute.
  assert.deepEqual(view.visibleFiscalFields(1), [
    "ncm",
    "cfop",
    "csosn",
    "cest",
    "origin",
    "unit",
  ]);
});

test("o formulario reenviado sem mudanca nao vira gravacao", () => {
  const stored = profile();
  const draft = view.profileDraft(stored);
  // A mascara de leitura (CNPJ e CEP) nao conta como mudanca.
  assert.equal(draft.cnpj, "11.222.333/0001-81");
  assert.equal(draft.addressPostalCode, "01001-000");
  assert.deepEqual(view.profilePatch(stored, draft), {
    patch: {},
    changed: [],
  });
});

test("o patch leva so o que mudou, na forma que o servidor grava", () => {
  const stored = profile({ tradeName: "Cantina" });
  const draft = {
    ...view.profileDraft(stored),
    cnpj: "11.222.333/0001-81",
    stateRegistration: "110.042.490.114",
    tradeName: "  ",
    addressNumber: "12  B",
    taxRegime: "3",
    nfceSeries: "2",
  };
  const { patch, changed } = view.profilePatch(stored, draft);
  // CNPJ e IE iguais depois de tirar a pontuacao: nao vao.
  assert.deepEqual(patch, {
    tradeName: null,
    addressNumber: "12 B",
    taxRegime: 3,
    nfceSeries: 2,
  });
  assert.deepEqual(changed.sort(), [
    "addressNumber",
    "nfceSeries",
    "taxRegime",
    "tradeName",
  ]);
});

test("serie que nao e numero vai como texto, para o servidor recusar no campo certo", () => {
  const stored = profile();
  const { patch } = view.profilePatch(stored, {
    ...view.profileDraft(stored),
    nfceSeries: "",
  });
  assert.deepEqual(patch, { nfceSeries: "" });
});

test("a taxa como item leva os codigos; a que sai de item guarda o que tinha", () => {
  const stored = profile({
    serviceFeeMode: "ITEM",
    nonProductLineCodes: { SERVICE_FEE: { ncm: "00000000", cfop: "5102" } },
  });
  const draft = view.profileDraft(stored);
  assert.equal(draft.lineCodes.SERVICE_FEE.cfop, "5102");

  // Nada mudou nos codigos: o JSON nao vai.
  assert.equal(
    "nonProductLineCodes" in view.profilePatch(stored, draft).patch,
    false,
  );

  // Mudou o CFOP da taxa de servico: o JSON vai inteiro, sem os vazios.
  draft.lineCodes.SERVICE_FEE.cfop = "5405";
  assert.deepEqual(view.profilePatch(stored, draft).patch, {
    nonProductLineCodes: { SERVICE_FEE: { ncm: "00000000", cfop: "5405" } },
  });

  // A taxa saiu de "como item": o modo muda e os codigos ficam guardados.
  const back = { ...view.profileDraft(stored), serviceFeeMode: "OMIT" };
  assert.deepEqual(view.profilePatch(stored, back).patch, {
    serviceFeeMode: "OMIT",
  });
});

test("o CEP preenche o endereco e diz quais campos mudaram", () => {
  const draft = view.profileDraft(
    profile({
      addressStreet: null,
      addressDistrict: null,
      cityName: null,
      state: null,
      cityIbgeCode: null,
      addressPostalCode: null,
    }),
  );
  const result = view.applyPostalAddress(draft, {
    postalCode: "20040002",
    street: "Avenida Rio Branco",
    district: "Centro",
    cityName: "Rio de Janeiro",
    state: "RJ",
    cityIbgeCode: "3304557",
  });
  assert.equal(result.draft.addressPostalCode, "20040-002");
  assert.equal(result.draft.cityIbgeCode, "3304557");
  assert.deepEqual(result.filled, [
    "addressStreet",
    "addressDistrict",
    "cityName",
    "state",
    "cityIbgeCode",
  ]);
  assert.equal(result.ibgeMissing, false);
});

test("CEP geral sem rua e sem IBGE: nada e inventado e a tela pede para conferir", () => {
  const draft = {
    ...view.profileDraft(profile()),
    addressStreet: "Rua que eu digitei",
  };
  const result = view.applyPostalAddress(draft, {
    postalCode: "01001000",
    street: null,
    district: null,
    cityName: "Sao Paulo",
    state: "SP",
    cityIbgeCode: null,
  });
  assert.equal(result.draft.addressStreet, "Rua que eu digitei");
  assert.equal(result.draft.cityIbgeCode, "3550308", "o IBGE gravado continua");
  assert.deepEqual(result.filled, [], "cidade e UF iguais nao acendem");
  assert.equal(result.ibgeMissing, true);
});

test("o corpo dos codigos: vazio e null, origem e numero, o resto vai como esta", () => {
  const draft = view.codesDraft({ ncm: "22021000", origin: 0, csosn: "102" });
  draft.cfop = " 5102 ";
  draft.unit = "";
  const body = view.codesBody(draft, FISCAL_CODE_FIELDS);
  assert.deepEqual(body, {
    ncm: "22021000",
    cfop: "5102",
    csosn: "102",
    cstIcms: null,
    cest: null,
    origin: 0,
    unit: null,
    cClassTrib: null,
    cstIbsCbs: null,
  });
  draft.origin = "9x";
  assert.equal(view.codesBody(draft, ["origin"]).origin, "9x");
});

test("os campos que mudaram contam contra o gravado, nao contra o vazio", () => {
  const draft = view.codesDraft({ ncm: "22021000", cfop: "5102" });
  draft.cfop = "5405";
  assert.deepEqual(
    view.changedCodeFields({ ncm: "22021000", cfop: "5102" }, draft, [
      "ncm",
      "cfop",
    ]),
    ["cfop"],
  );
});

test("situacao da categoria: sem codigo, a confirmar, incompleta pelo regime, confirmada", () => {
  const full = {
    ncm: "22021000",
    cfop: "5102",
    csosn: "102",
    origin: 0,
    unit: "UN",
  };
  assert.equal(
    view.categoryStatus({ codes: null, toConfirm: false }, 1),
    "missing",
  );
  assert.equal(
    view.categoryStatus({ codes: full, toConfirm: true }, 1),
    "toConfirm",
  );
  assert.equal(
    view.categoryStatus({ codes: full, toConfirm: false }, 1),
    "confirmed",
  );
  // O mesmo codigo e incompleto no regime normal (falta CST e IBS/CBS).
  assert.equal(
    view.categoryStatus({ codes: full, toConfirm: false }, 3),
    "incomplete",
  );
});

test("o que falta e separado por dono e cada falta da filial aponta onde se resolve", () => {
  const blockers = [
    { code: "PROFILE_INCOMPLETE", owner: "BRANCH", fields: ["cnpj", "state"] },
    { code: "PRODUCTS_WITHOUT_CODES", owner: "BRANCH", count: 4 },
    {
      code: "NON_PRODUCT_LINE_CODES_MISSING",
      owner: "BRANCH",
      lines: [{ line: "SERVICE_FEE", missingFields: ["cfop"] }],
    },
    { code: "CERTIFICATE_MISSING", owner: "BRANCH" },
    { code: "PROVIDER_COMPANY_MISSING", owner: "BRANCH" },
    { code: "PROVIDER_TOKEN_MISSING", owner: "MAWALL" },
    { code: "CBS_REFERENCE_RATE_PENDING", owner: "REGULATOR" },
  ];
  const groups = view.blockerGroups(blockers);
  assert.deepEqual(
    groups.branch.map((b) => b.code),
    [
      "PROFILE_INCOMPLETE",
      "PRODUCTS_WITHOUT_CODES",
      "NON_PRODUCT_LINE_CODES_MISSING",
      "CERTIFICATE_MISSING",
      "PROVIDER_COMPANY_MISSING",
    ],
  );
  assert.deepEqual(
    groups.mawall.map((b) => b.code),
    ["PROVIDER_TOKEN_MISSING"],
  );
  assert.deepEqual(
    groups.regulator.map((b) => b.code),
    ["CBS_REFERENCE_RATE_PENDING"],
  );
  assert.equal(view.blockerTarget(groups.regulator[0]), null);
  assert.deepEqual(groups.branch.map(view.blockerTarget), [
    "profile",
    "codes",
    "lines",
    "activation",
    "activation",
  ]);
  assert.deepEqual(groups.branch.map(view.blockerCount), [2, 4, 1, 1, 1]);
  assert.equal(view.coverageRatio(0, 0), 0);
  assert.equal(view.coverageRatio(8, 6), 0.75);
});

test("a previa do CSV: cada linha na ordem do arquivo, o erro no lugar da linha", () => {
  const report = {
    errors: [
      { line: 0, code: "CSV_TOO_MANY_ROWS" },
      {
        line: 4,
        code: "CSV_FIELD_INVALID",
        column: "NCM",
        field: "ncm",
        reason: "NCM_FORMAT",
      },
      {
        line: 4,
        code: "CSV_FIELD_INVALID",
        column: "CFOP",
        field: "cfop",
        reason: "CFOP_FORMAT",
      },
      { line: 2, code: "CSV_CATEGORY_NOT_FOUND", column: "CATEGORIA" },
    ],
    items: [
      {
        line: 3,
        kind: "CATEGORY",
        id: "c1",
        name: "Bebidas",
        action: "UPDATE",
        changedFields: ["ncm"],
      },
      {
        line: 5,
        kind: "PRODUCT",
        id: "p1",
        name: "Suco",
        action: "UNCHANGED",
        changedFields: [],
      },
    ],
    summary: {
      categories: { CREATE: 1, UPDATE: 2, CLEAR: 0, UNCHANGED: 3 },
      products: { CREATE: 0, UPDATE: 1, CLEAR: 1, UNCHANGED: 2 },
    },
  };
  const lines = view.csvPreviewLines(report);
  assert.deepEqual(
    lines.map((entry) => [entry.line, entry.kind]),
    [
      [2, "error"],
      [3, "item"],
      [4, "error"],
      [5, "item"],
    ],
  );
  assert.equal(
    lines[2].issues.length,
    2,
    "as duas recusas da linha 4 ficam juntas",
  );
  assert.deepEqual(
    view.csvFileIssues(report).map((issue) => issue.code),
    ["CSV_TOO_MANY_ROWS"],
  );
  assert.deepEqual(view.importTotals(report), {
    create: 1,
    update: 3,
    clear: 1,
    unchanged: 5,
    changed: 5,
  });
});

test("o modelo do contador: categorias com o gravado, so as excecoes de produto, celula segura", () => {
  const csv = view.buildFiscalCsvTemplate({
    taxRegime: 1,
    categories: [
      {
        categoryId: "c1",
        name: 'Bebidas; "geladas"',
        codes: {
          ncm: "22021000",
          cfop: "5102",
          csosn: "102",
          cstIcms: null,
          cest: null,
          origin: 0,
          unit: "UN",
          cClassTrib: null,
          cstIbsCbs: null,
        },
      },
      { categoryId: "c2", name: "=Sobremesas", codes: null },
    ],
    products: [
      {
        productId: "p1",
        name: "Suco",
        sku: "SUC-1",
        categoryName: "Bebidas",
        own: null,
      },
      {
        productId: "p2",
        name: "Cerveja",
        sku: null,
        categoryName: "Bebidas",
        own: {
          ncm: "22030000",
          cfop: null,
          csosn: "500",
          cstIcms: null,
          cest: "0302100",
          origin: null,
          unit: null,
          cClassTrib: null,
          cstIbsCbs: null,
          gtin: "7891234567895",
          source: "MANUAL",
        },
      },
    ],
  });
  assert.equal(csv.charCodeAt(0), 0xfeff, "BOM para o Excel ler o acento");
  const rows = csv.slice(1).trimEnd().split("\r\n");
  assert.equal(
    rows[0],
    "TIPO;CATEGORIA;PRODUTO;SKU;NCM;CFOP;CSOSN;CST_ICMS;CEST;ORIGEM;UNIDADE;CCLASSTRIB;CST_IBS_CBS;GTIN;ICMS_ALIQUOTA;ICMS_REDUCAO_BASE;FCP_ALIQUOTA;FCP_REDUCAO_BASE;ICMS_BENEFICIO;PIS_CST;PIS_ALIQUOTA;COFINS_CST;COFINS_ALIQUOTA;PIS_COFINS_BASE;IBS_UF_ALIQUOTA;IBS_MUN_ALIQUOTA;CBS_ALIQUOTA;IBS_REDUCAO;CBS_REDUCAO",
  );
  assert.equal(
    rows[1],
    'CATEGORIA;"Bebidas; ""geladas""";;;22021000;5102;102;;;0;UN;;;' +
      ";".repeat(15),
  );
  // Celula que viraria formula no Excel e desarmada por um espaco na frente.
  assert.equal(rows[2], "CATEGORIA; =Sobremesas;;;;;;;;;;;;" + ";".repeat(15));
  // So o produto com excecao entra; o que herda tudo fica de fora.
  assert.equal(rows.length, 4);
  assert.equal(
    rows[3],
    "PRODUTO;Bebidas;Cerveja;;22030000;;500;;0302100;;;;;7891234567895" +
      ";".repeat(15),
  );
});

test("de onde vem cada codigo do produto: proprio, herdado, falta ou vazio", () => {
  const product = {
    own: { ncm: "22030000", gtin: null },
    inherited: ["cfop", "origin"],
    missing: ["unit"],
  };
  assert.equal(view.productFieldOrigin(product, "ncm"), "own");
  assert.equal(view.productFieldOrigin(product, "cfop"), "inherited");
  assert.equal(view.productFieldOrigin(product, "unit"), "missing");
  assert.equal(view.productFieldOrigin(product, "cest"), "empty");
  assert.equal(view.productFieldOrigin(product, "gtin"), "empty");
});

test("a recusa estruturada vira campo e motivo; texto do servidor nunca vira copy", () => {
  const error = new ApiError("Confira", 400, {
    code: "FISCAL_PROFILE_INVALID",
    message: "Confira os campos marcados do emitente.",
    fields: [
      { field: "cnpj", reason: "CNPJ_INVALID" },
      {
        field: "nonProductLineCodes.SERVICE_FEE",
        reason: "LINE_CODES_INVALID",
        codeField: "cfop",
        codeReason: "CFOP_FORMAT",
      },
      { field: 42, reason: "X" },
    ],
  });
  const issues = view.serverFieldErrors(error);
  assert.deepEqual(
    [...issues.keys()],
    ["cnpj", "nonProductLineCodes.SERVICE_FEE.cfop"],
  );
  assert.deepEqual(issues.get("nonProductLineCodes.SERVICE_FEE.cfop"), {
    reason: "LINE_CODES_INVALID",
    codeField: "cfop",
    codeReason: "CFOP_FORMAT",
  });
  // A nota ligada recusa com a lista de nomes: cada um vira "travado".
  const locked = view.serverFieldErrors(
    new ApiError("x", 409, {
      code: "FISCAL_ENABLED_PROFILE_LOCKED",
      fields: ["cnpj", "taxRegime"],
    }),
  );
  assert.deepEqual(Object.fromEntries(locked), {
    cnpj: { reason: "LOCKED" },
    taxRegime: { reason: "LOCKED" },
  });
  assert.equal(view.serverFieldErrors(new Error("x")).size, 0);

  const t = (key) =>
    key === "fiscal.errors.FISCAL_CSV_CHANGED" ? "Mudou o arquivo." : key;
  assert.equal(
    view.fiscalErrorMessage(
      new ApiError("x", 409, { code: "FISCAL_CSV_CHANGED" }),
      t,
      "falhou",
    ),
    "Mudou o arquivo.",
  );
  // Codigo sem frase no catalogo cai no tradutor geral, nunca na chave crua.
  assert.equal(
    view.fiscalErrorMessage(
      new ApiError("Erro HTTP 500 em /fiscal/codes", 500, null),
      t,
      "falhou",
    ),
    "falhou",
  );
});

test("formatacao de leitura: CNPJ alfanumerico e CEP com hifen", () => {
  assert.equal(view.formatCnpj("12abc34501de35"), "12.ABC.345/01DE-35");
  assert.equal(view.formatCnpj("1122"), "11.22");
  assert.equal(view.formatPostalCode("01001000"), "01001-000");
  assert.equal(view.formatPostalCode("0100"), "0100");
});

test("os dois idiomas da parte fiscal tem exatamente as mesmas chaves", async () => {
  const { default: ptBR } =
    await import("../i18n/locales/parts/pt-BR.fiscal.ts");
  const { default: enUS } =
    await import("../i18n/locales/parts/en-US.fiscal.ts");
  const keys = (node, prefix = "") =>
    Object.entries(node).flatMap(([key, value]) =>
      value && typeof value === "object"
        ? keys(value, `${prefix}${key}.`)
        : [`${prefix}${key}`],
    );
  assert.deepEqual(
    Object.keys(ptBR),
    ["fiscal"],
    "a parte so carrega o ramo fiscal",
  );
  assert.deepEqual(keys(enUS).sort(), keys(ptBR).sort());
  // Toda chave montada em tempo de execucao pela tela existe: motivos dos dois
  // crivos, os estados, as recusas do CSV e os rotulos dos campos.
  for (const field of [...FISCAL_CODE_FIELDS, "gtin"]) {
    assert.equal(typeof ptBR.fiscal.fields[field], "string", `fields.${field}`);
    assert.equal(typeof ptBR.fiscal.hints[field], "string", `hints.${field}`);
  }
  for (const state of ["NOT_ENABLED", "READY_TO_ENABLE", "ENABLED"]) {
    assert.equal(typeof ptBR.fiscal.state[state].title, "string");
  }
  for (const status of ["missing", "toConfirm", "incomplete", "confirmed"]) {
    assert.equal(typeof ptBR.fiscal.codes.states[status], "string");
  }
});

/* ---------------------- o modelo volta pelo servidor ---------------------- */

// O parser REAL do servidor (puro: texto entra, linhas saem), para a ida e
// volta do modelo ser provada contra quem de fato le o arquivo.
const serverCsv = loadComponent(
  fileURLToPath(
    new URL(
      "../../../../services/api/src/fiscal/fiscal-codes-csv.ts",
      import.meta.url,
    ),
  ),
);

test("o nome que comeca por = + - @ sai desarmado e volta casando com o cardapio", () => {
  const names = ["-Promo", "+Bebidas", "=Sobremesas", "@Casa", "Porcoes"];
  const csv = view.buildFiscalCsvTemplate({
    taxRegime: 1,
    categories: names.map((name, index) => ({
      categoryId: `c${index}`,
      name,
      codes: {
        ...Object.fromEntries(FISCAL_CODE_FIELDS.map((field) => [field, null])),
        ncm: "21069090",
      },
    })),
    products: [
      {
        productId: "p1",
        name: "-Agua",
        sku: "@1",
        categoryName: "-Promo",
        own: {
          ...Object.fromEntries(
            FISCAL_CODE_FIELDS.map((field) => [field, null]),
          ),
          cfop: "5405",
          gtin: null,
          source: "MANUAL",
        },
      },
    ],
  });
  // Nenhuma celula do arquivo comeca por um caractere de formula.
  const cells = csv
    .slice(1)
    .trimEnd()
    .split("\r\n")
    .flatMap((row) => row.split(";"));
  assert.equal(cells.filter((cell) => /^[=+\-@]/.test(cell)).length, 0);

  const parsed = serverCsv.parseFiscalCodesCsv(csv);
  assert.deepEqual(parsed.errors, []);
  const categories = parsed.rows.filter((row) => row.kind === "CATEGORY");
  assert.deepEqual(
    categories.map((row) => row.categoryName),
    names,
    "o servidor le o nome original, sem o espaco que desarmou a formula",
  );
  // E o nome casa com o cardapio pela mesma dobra que o servidor usa.
  for (const [index, row] of categories.entries()) {
    assert.equal(
      serverCsv.foldName(row.categoryName),
      serverCsv.foldName(names[index]),
    );
  }
  const [product] = parsed.rows.filter((row) => row.kind === "PRODUCT");
  assert.equal(product.productName, "-Agua");
  assert.equal(product.sku, "@1");
  assert.equal(product.categoryName, "-Promo");
});

/* ------------------------- o arquivo do contador ------------------------- */

test("o CSV do Excel em portugues (Windows-1252) chega com o acento", () => {
  // "Pao;Porcoes" com til e cedilha, em Windows-1252: a-til = 0xE3,
  // o-til = 0xF5, c-cedilha = 0xE7.
  const accented = "Pão;Porções";
  const latin = new Uint8Array([
    0x50, 0xe3, 0x6f, 0x3b, 0x50, 0x6f, 0x72, 0xe7, 0xf5, 0x65, 0x73,
  ]);
  assert.equal(view.decodeCsvBytes(latin), accented);
  assert.equal(
    view.decodeCsvBytes(latin).includes("�"),
    false,
    "nenhum caractere de substituicao",
  );
  // O euro existe no Windows-1252 (0x80) e nao no latin1 puro.
  assert.equal(view.decodeCsvBytes(new Uint8Array([0x80])), "€");
  // UTF-8 (o modelo que o MaWall entrega) continua UTF-8, e o BOM sai.
  const utf8 = new TextEncoder().encode(`﻿${accented}`);
  assert.equal(view.decodeCsvBytes(utf8), accented);
  assert.equal(view.decodeCsvBytes(new Uint8Array([])), "");
});

/* --------------------------------- gesto --------------------------------- */

test("a retentativa de timeout leva a mesma chave; recusa nomeada, sucesso ou corpo novo trocam", () => {
  let minted = 0;
  const mint = (command) => `fiscal.${command}.k${(minted += 1)}`;
  const slot = { current: null };
  const body = { legalName: "Cantina Nova" };

  const first = view.gestureKeyFor(slot, "profile", body, mint);
  // O pedido venceu o tempo (ou a rede caiu): a chave fica.
  view.settleGesture(
    slot,
    new ApiError("timeout", 0, null, "timeout", "timeout"),
  );
  assert.equal(
    view.gestureKeyFor(slot, "profile", { legalName: "Cantina Nova" }, mint),
    first,
  );
  view.settleGesture(slot, new ApiError("indisponivel", 503, null));
  assert.equal(
    view.gestureKeyFor(slot, "profile", body, mint),
    first,
    "5xx sem codigo nao e recusa nomeada",
  );

  // Recusa nomeada fecha o gesto: o proximo toque e outro gesto.
  view.settleGesture(
    slot,
    new ApiError("x", 400, { code: "FISCAL_PROFILE_INVALID" }),
  );
  const second = view.gestureKeyFor(slot, "profile", body, mint);
  assert.notEqual(second, first);

  // Outro corpo (a pessoa mudou o rascunho) ou outro comando: chave nova.
  const third = view.gestureKeyFor(
    slot,
    "profile",
    { legalName: "Outra" },
    mint,
  );
  assert.notEqual(third, second);
  const fourth = view.gestureKeyFor(
    slot,
    "product-clear",
    { legalName: "Outra" },
    mint,
  );
  assert.notEqual(fourth, third);

  // Sucesso fecha o gesto.
  view.settleGesture(slot, null);
  assert.equal(slot.current, null);
  assert.notEqual(
    view.gestureKeyFor(slot, "product-clear", { legalName: "Outra" }, mint),
    fourth,
  );
});

test("o kernel diz 'ainda gravando' ou 'resultado incerto': a terceira tentativa leva a MESMA chave", () => {
  let minted = 0;
  const mint = (command) => `fiscal.${command}.k${(minted += 1)}`;
  const body = { categoryId: "c2", body: { ncm: "21069090" } };
  for (const code of [
    "IDEMPOTENCY_COMMAND_PENDING",
    "IDEMPOTENCY_COMMAND_STILL_PENDING",
    "IDEMPOTENCY_OUTCOME_UNKNOWN",
    "IDEMPOTENCY_KERNEL_UNAVAILABLE",
  ]) {
    const slot = { current: null };
    const first = view.gestureKeyFor(slot, "category", body, mint);
    // O cliente desistiu do pedido que o servidor ainda roda.
    view.settleGesture(
      slot,
      new ApiError("timeout", 0, null, "timeout", "timeout"),
    );
    assert.equal(view.gestureKeyFor(slot, "category", body, mint), first);
    // A retentativa com a mesma chave encontra o primeiro pedido no ar.
    view.settleGesture(
      slot,
      new ApiError("x", 409, { code, message: "Repita com a mesma chave." }),
    );
    assert.equal(
      view.gestureStillOpen(new ApiError("x", 409, { code })),
      true,
      code,
    );
    assert.equal(
      view.gestureKeyFor(slot, "category", body, mint),
      first,
      `${code}: chave nova rodaria o comando de novo`,
    );
  }
  // Outro codigo do kernel que e recusa de verdade fecha o gesto.
  const slot = { current: null };
  const key = view.gestureKeyFor(slot, "category", body, mint);
  view.settleGesture(
    slot,
    new ApiError("x", 409, { code: "IDEMPOTENCY_FINGERPRINT_MISMATCH" }),
  );
  assert.notEqual(view.gestureKeyFor(slot, "category", body, mint), key);
  assert.equal(
    view.gestureStillOpen(
      new ApiError("x", 400, { code: "FISCAL_CODES_INVALID" }),
    ),
    false,
  );
  assert.equal(view.gestureStillOpen(null), false);
});

test("outra gravacao chega com rascunho aberto: o que a pessoa mudou fica, o resto vem do servidor", () => {
  const before = view.profileDraft(profile());
  const after = view.profileDraft(
    profile({
      legalName: "Cantina Renomeada Ltda",
      addressNumber: "99",
      serviceFeeMode: "ITEM",
      nonProductLineCodes: { SERVICE_FEE: { cfop: "5102", ncm: "00000000" } },
    }),
  );
  const typed = {
    ...before,
    addressStreet: "Rua que eu digitei",
    lineCodes: {
      ...before.lineCodes,
      SERVICE_FEE: { ...before.lineCodes.SERVICE_FEE, cfop: "5405" },
    },
  };
  const rebased = view.rebaseProfileDraft(before, after, typed);
  assert.equal(rebased.kept, true);
  assert.equal(
    rebased.draft.addressStreet,
    "Rua que eu digitei",
    "o digitado fica",
  );
  assert.equal(
    rebased.draft.legalName,
    "Cantina Renomeada Ltda",
    "o campo intocado vem do servidor",
  );
  assert.equal(rebased.draft.addressNumber, "99");
  assert.equal(rebased.draft.serviceFeeMode, "ITEM");
  // Codigo a codigo na taxa: o CFOP digitado fica, o NCM vem do servidor.
  assert.equal(rebased.draft.lineCodes.SERVICE_FEE.cfop, "5405");
  assert.equal(rebased.draft.lineCodes.SERVICE_FEE.ncm, "00000000");
  // O proximo salvar nao devolve o valor velho do que a pessoa nao tocou.
  const { patch } = view.profilePatch(
    profile({
      legalName: "Cantina Renomeada Ltda",
      addressNumber: "99",
      serviceFeeMode: "ITEM",
      nonProductLineCodes: { SERVICE_FEE: { cfop: "5102", ncm: "00000000" } },
    }),
    rebased.draft,
  );
  assert.equal("legalName" in patch, false);
  assert.equal("addressNumber" in patch, false);
  assert.equal(patch.addressStreet, "Rua que eu digitei");

  // Sem nada digitado, o rascunho e o retrato novo e a tela nao avisa.
  const clean = view.rebaseProfileDraft(before, after, before);
  assert.equal(clean.kept, false);
  assert.deepEqual(clean.draft, after);
});

test("so o que falta segura a linha em edicao e a que acabou de gravar", () => {
  const full = {
    ncm: "22021000",
    cfop: "5102",
    csosn: "102",
    origin: 0,
    unit: "UN",
  };
  const rows = [
    { categoryId: "c1", codes: full, toConfirm: false },
    { categoryId: "c2", codes: null, toConfirm: false },
    { categoryId: "c3", codes: full, toConfirm: false },
  ];
  assert.deepEqual(
    view.pendingCategories(rows, 1).map((row) => row.categoryId),
    ["c2"],
  );
  assert.deepEqual(
    view
      .pendingCategories(rows, 1, new Set(["c3"]))
      .map((row) => row.categoryId),
    ["c2", "c3"],
    "a ordem da tabela nao muda",
  );
});

test("a fila tem teto no oitavo filho", () => {
  assert.deepEqual(
    [-1, 0, 1, 6, 7, 8, 59].map((index) => view.cascadeIndex(index)),
    [0, 0, 1, 6, 7, 7, 7],
  );
});
