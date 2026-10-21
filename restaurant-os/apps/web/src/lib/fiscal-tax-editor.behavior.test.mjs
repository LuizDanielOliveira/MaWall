import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const api = loadComponent("lib/fiscal-api.ts", { "./api": {} });
const { FISCAL_TAX_FIELDS, FISCAL_TAX_CSV_FIELDS } = loadComponent(
  "lib/fiscal-tax-fields.ts",
);
const view = loadComponent("components/settings/fiscal/fiscal-view.ts", {
  "../../../lib/fiscal-api": api,
});
const { FiscalCodeFields } = loadComponent(
  "components/settings/fiscal/FiscalCodeFields.tsx",
  {
    "../../../lib/fiscal-api": api,
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
  },
);

test("valores tributarios preservam zero, quatro decimais e a base escolhida sem preencher aliquotas", () => {
  const draft = view.codesDraft(null);
  for (const field of FISCAL_TAX_FIELDS) assert.equal(draft[field], "");
  draft.icmsRate = "18,0000";
  draft.fcpRate = "0";
  draft.fcpBaseReduction = "33,3333";
  draft.pisCofinsBaseMode = "NET_OF_ICMS_FCP";
  draft.ibsMunRate = "0.0000";
  const body = view.codesBody(draft, api.FISCAL_CODE_FIELDS);
  assert.equal(body.icmsRate, "18.0000");
  assert.equal(body.fcpRate, "0");
  assert.equal(body.fcpBaseReduction, "33.3333");
  assert.equal(body.pisCofinsBaseMode, "NET_OF_ICMS_FCP");
  assert.equal(body.ibsMunRate, "0.0000");
  assert.equal(body.cbsRate, null);
  assert.deepEqual(
    view.changedCodeFields(null, draft, api.FISCAL_CODE_FIELDS).sort(),
    [
      "icmsRate",
      "fcpRate",
      "fcpBaseReduction",
      "pisCofinsBaseMode",
      "ibsMunRate",
    ].sort(),
  );
});

test("planilha do contador exporta e relê todos os parâmetros sem perder decimais ou códigos com zeros", () => {
  const codes = {
    icmsRate: "18.0000",
    icmsBaseReduction: "33.3333",
    fcpRate: "2.0000",
    fcpBaseReduction: "0.0000",
    icmsBenefitCode: "SP000001",
    pisCst: "01",
    pisRate: "1.6500",
    cofinsCst: "01",
    cofinsRate: "7.6000",
    pisCofinsBaseMode: "NET_OF_ICMS_FCP",
    ibsUfRate: "0.1000",
    ibsMunRate: "0.0000",
    cbsRate: "0.9000",
    ibsReduction: "40.0000",
    cbsReduction: "40.0000",
  };
  const csv = view.buildFiscalCsvTemplate({
    taxRegime: 3,
    categories: [{ categoryId: "c", name: "Refeições", codes }],
    products: [],
  });
  const [header, row] = csv
    .slice(1)
    .trimEnd()
    .split("\r\n")
    .map((line) => line.split(";"));
  for (const [column, field] of Object.entries(FISCAL_TAX_CSV_FIELDS)) {
    assert.equal(row[header.indexOf(column)], codes[field], column);
  }
});

test("categoria com erro tributario não aparece como confirmada e a prontidão aponta o cadastro correto", () => {
  const codes = {
    ncm: "22021000",
    cfop: "5102",
    csosn: "102",
    origin: 0,
    unit: "UN",
  };
  const taxIssues = [{ field: "fcpRate", reason: "TAX_PARAMETER_REQUIRED" }];
  assert.equal(
    view.categoryStatus({ codes, toConfirm: false, taxIssues }, 1),
    "incomplete",
  );
  assert.equal(
    view.blockerTarget({
      code: "TAX_CONFIGURATION_INVALID",
      products: [{ productId: "p" }],
      lines: [],
    }),
    "codes",
  );
  assert.equal(
    view.blockerTarget({
      code: "TAX_CONFIGURATION_INVALID",
      products: [],
      lines: [{ line: "SERVICE_FEE" }],
    }),
    "lines",
  );
  assert.equal(
    view.blockerCount({ code: "TAX_CONFIGURATION_INVALID", count: 3 }),
    3,
  );
});

test("editor expõe cada parâmetro, mantém zero explícito e abre os campos recusados", async () => {
  let latest;
  function Editor() {
    const [draft, setDraft] = React.useState(() => view.codesDraft(null));
    latest = draft;
    return React.createElement(FiscalCodeFields, {
      idPrefix: "tax",
      fields: api.FISCAL_CODE_FIELDS,
      draft,
      errors: new Map([
        [
          "fcpBaseReduction",
          { field: "fcpBaseReduction", reason: "TAX_PARAMETER_REQUIRED" },
        ],
      ]),
      onChange: (field, value) =>
        setDraft((old) => ({ ...old, [field]: value })),
    });
  }
  const editor = await mount(Editor);
  try {
    const q = (selector) => editor.element.querySelector(selector);
    assert.equal(q("details").open, true);
    for (const field of FISCAL_TAX_FIELDS) assert.ok(q(`#tax-${field}`), field);
    assert.equal(
      q("#tax-fcpBaseReduction").getAttribute("aria-invalid"),
      "true",
    );
    assert.equal(q("#tax-fcpBaseReduction").inputMode, "decimal");
    assert.equal(q("#tax-icmsRate").value, "");
    await input(q("#tax-icmsRate"), "18,0000");
    await input(q("#tax-fcpRate"), "0");
    assert.equal(latest.icmsRate, "18,0000");
    assert.equal(latest.fcpRate, "0");
    assert.ok(q('#tax-pisCofinsBaseMode option[value="NET_OF_ICMS_FCP"]'));
    assert.equal(q('#tax-csosn option[value="101"]'), null);
  } finally {
    await editor.unmount();
  }
});

test("código legado proibido fica visível para correção e nunca é substituído silenciosamente", async () => {
  const editor = await mount(FiscalCodeFields, {
    idPrefix: "legacy",
    fields: api.FISCAL_CODE_FIELDS,
    draft: view.codesDraft({ csosn: "101" }),
    onChange() {},
  });
  try {
    const select = editor.element.querySelector("#legacy-csosn");
    assert.equal(select.value, "101");
    assert.equal(select.querySelector('[value="101"]').disabled, true);
  } finally {
    await editor.unmount();
  }
});

test("corrigir o último erro mantém o editor aberto durante a digitação e erros novos reabrem os campos", async () => {
  let replaceErrors;
  function Editor() {
    const [draft, setDraft] = React.useState(() => view.codesDraft(null));
    const [errors, setErrors] = React.useState(
      () =>
        new Map([
          ["icmsRate", { field: "icmsRate", reason: "TAX_PARAMETER_REQUIRED" }],
        ]),
    );
    replaceErrors = setErrors;
    return React.createElement(FiscalCodeFields, {
      idPrefix: "correction",
      fields: api.FISCAL_CODE_FIELDS,
      draft,
      errors,
      onChange(field, value) {
        setDraft((old) => ({ ...old, [field]: value }));
        setErrors((old) => {
          const next = new Map(old);
          next.delete(field);
          return next;
        });
      },
    });
  }
  const editor = await mount(Editor);
  try {
    const disclosure = editor.element.querySelector("details");
    const rate = editor.element.querySelector("#correction-icmsRate");
    assert.equal(disclosure.open, true);
    await input(rate, "1");
    assert.equal(disclosure.open, true);
    await input(rate, "18,0000");
    assert.equal(disclosure.open, true);
    assert.equal(rate.value, "18,0000");
    disclosure.open = false;
    await act(async () => {
      replaceErrors(
        new Map([
          ["fcpRate", { field: "fcpRate", reason: "TAX_PARAMETER_REQUIRED" }],
        ]),
      );
    });
    assert.equal(disclosure.open, true);
  } finally {
    await editor.unmount();
  }
});
