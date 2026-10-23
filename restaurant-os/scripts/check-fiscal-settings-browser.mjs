import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  authenticatedQualityFixtureScript,
  availablePort,
  startCompressedPreview,
  stopPreview,
} from "./check-web-browser-quality.mjs";
import { findBrowserExecutable } from "./lib/headless-browser.mjs";
import { directorySha256 } from "./lib/web-browser-quality-evidence.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE_PATH || "playwright",
);
const output = resolve(
  process.env.FISCAL_BROWSER_OUTPUT || "artifacts/fiscal-settings-browser",
);
await mkdir(output, { recursive: false });
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const dist = resolve("apps/web/dist");
const sourceSha = process.env.FISCAL_BROWSER_SOURCE_SHA;
assert.match(sourceSha, /^[a-f0-9]{40}$/);
const report = {
  sourceSha,
  distSha256: await directorySha256(dist),
  scriptSha256: sha(await readFile(new URL(import.meta.url))),
  startedAt: new Date().toISOString(),
  checks: [],
  limits: [
    "Interface compilada real com API simulada, dados sintéticos e rede Docker desativada; não prova autenticação nem autorização no backend.",
    "Nenhum cadastro no emissor, certificado real, emissão, inutilização, consulta a provedor ou ativação fiscal foi executado.",
    "Chromium Linux em desktop/tablet; não comprova Safari, hardware Apple, impressão física, SEFAZ ou produção.",
    "Configuração e leitura do formulário foram verificadas. Persistência real, MFA e idempotência fiscal permanecem cobertas por testes separados, fora deste ensaio.",
  ],
};

function fixture(theme, scenario) {
  localStorage.setItem("ros-theme", theme);
  const baseFetch = window.fetch;
  window.__fiscalRequests = [];
  window.__fiscalUnknownReads = [];
  const now = "2026-10-22T18:00:00.000Z";
  const blocked = scenario === "blocked" || scenario === "readonly";
  const enabled = scenario === "homologation";
  const unsupported = scenario === "unsupported-year";
  const profile = {
    exists: true,
    cnpj: "11222333000181",
    stateRegistration: "110042490114",
    taxRegime: 1,
    legalName: "Restaurante Sintético de Qualidade Ltda",
    tradeName: "Restaurante de Teste",
    addressStreet: blocked ? null : "Rua de Teste",
    addressNumber: "10",
    addressComplement: null,
    addressDistrict: "Centro",
    addressPostalCode: "01001000",
    cityIbgeCode: "3550308",
    cityName: "São Paulo",
    state: "SP",
    nfceSeries: 1,
    sefazEnvironment: "HOMOLOGACAO",
    serviceFeeMode: "OMIT",
    deliveryFeeMode: "OTHER_EXPENSES",
    residualLineMode: "OTHER_EXPENSES",
    nonProductLineCodes: null,
    missingFields: blocked ? ["addressStreet"] : [],
    issuerProvider: "FOCUS_NFE",
    issuerCompanyRegistered: !blocked,
    certificateValidUntil: blocked ? null : "2027-10-22T18:00:00.000Z",
    issuanceEnabledAt: enabled ? now : null,
    updatedAt: now,
    ceiling: {
      open: !blocked,
      environment: "homologation",
      productionAllowed: false,
    },
  };
  const readiness = {
    state: enabled
      ? "ENABLED"
      : blocked || unsupported
        ? "NOT_ENABLED"
        : "READY_TO_ENABLE",
    cadastroComplete: !blocked,
    blockers: blocked
      ? [
          {
            code: "PROFILE_INCOMPLETE",
            owner: "BRANCH",
            fields: ["addressStreet"],
          },
          { code: "CERTIFICATE_MISSING", owner: "BRANCH" },
          { code: "PROVIDER_COMPANY_MISSING", owner: "MAWALL" },
          { code: "GLOBAL_CEILING_CLOSED", owner: "MAWALL" },
        ]
      : unsupported
        ? [{ code: "TAX_RULES_YEAR_UNSUPPORTED", owner: "MAWALL" }]
        : [],
    profile: {
      exists: true,
      missingFields: profile.missingFields,
      taxRegime: 1,
      sefazEnvironment: "HOMOLOGACAO",
      certificateValidUntil: profile.certificateValidUntil,
      issuanceEnabledAt: profile.issuanceEnabledAt,
    },
    products: {
      active: 2,
      covered: 2,
      missingCount: 0,
      missing: [],
      truncated: false,
    },
    categories: { total: 1, withCodes: 1, toConfirm: 0 },
    ceiling: profile.ceiling,
    taxRules: {
      version: "NFC-e-2026",
      supportedThrough: "2026-12-31",
      changesFrom: "2027-01-01",
      emissionDate: unsupported ? "2027-01-01" : "2026-10-22",
      status: unsupported ? "UNSUPPORTED" : "UPDATE_DUE",
      owner: "MAWALL",
    },
  };
  const codes = {
    taxRegime: 1,
    categories: [
      {
        categoryId: "quality-category",
        name: "Bebidas",
        isActive: true,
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
        source: "MANUAL",
        confirmedAt: now,
        toConfirm: false,
        updatedAt: now,
        productCount: 2,
      },
    ],
    products: [],
  };
  const json = (value, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  window.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url, location.href);
    if (
      url.pathname === "/api/auth/me" &&
      ["readonly", "noaccess"].includes(scenario)
    ) {
      const response = await baseFetch(input, init);
      const user = await response.json();
      user.permissions = user.permissions.filter(
        (p) =>
          p !== "settings.manage" &&
          (scenario !== "noaccess" || p !== "settings.view"),
      );
      user.roles = ["quality-restricted"];
      return json(user);
    }
    if (!url.pathname.startsWith("/api/fiscal/")) return baseFetch(input, init);
    window.__fiscalRequests.push({
      method: request.method,
      path: url.pathname,
    });
    if (request.method !== "GET")
      return json(
        { message: "Qualquer mutação fiscal está proibida neste ensaio." },
        403,
      );
    if (scenario === "noaccess")
      return json({ message: "Sem permissão fiscal." }, 403);
    if (url.pathname === "/api/fiscal/readiness") return json(readiness);
    if (url.pathname === "/api/fiscal/profile") return json(profile);
    if (url.pathname === "/api/fiscal/codes") return json(codes);
    if (url.pathname === "/api/fiscal/alerts")
      return json({
        checkedAt: now,
        certificate: null,
        alerts: [],
        truncated: false,
      });
    if (url.pathname === "/api/fiscal/number-voids")
      return json({ items: [], truncated: false });
    if (url.pathname === "/api/fiscal/documents")
      return json({
        day: url.searchParams.get("day") || "2026-10-22",
        timezone: "America/Sao_Paulo",
        documents: [],
        truncated: false,
        totals: {},
      });
    window.__fiscalUnknownReads.push(url.pathname);
    return json({ message: "Leitura fiscal sem fixture explícito." }, 404);
  };
}

const variants = [
  { name: "desktop-light", width: 1440, height: 900, theme: "light" },
  { name: "desktop-dark", width: 1440, height: 900, theme: "dark" },
  { name: "tablet-light", width: 768, height: 1024, theme: "light" },
  { name: "tablet-dark", width: 768, height: 1024, theme: "dark" },
];
const scenarios = [
  "blocked",
  "ready",
  "homologation",
  "readonly",
  "noaccess",
  "unsupported-year",
];
const port = await availablePort(),
  origin = `http://127.0.0.1:${port}`;
const preview = await startCompressedPreview(port, dist);
let browser;
try {
  browser = await chromium.launch({
    executablePath: findBrowserExecutable(),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  report.browser = browser.version();
  for (const variant of variants)
    for (const scenario of scenarios) {
      const entry = {
        variant: variant.name,
        scenario,
        status: "running",
        assertions: [],
        errors: [],
        externalRequests: [],
        screenshots: [],
      };
      report.checks.push(entry);
      const context = await browser.newContext({
        viewport: { width: variant.width, height: variant.height },
        colorScheme: variant.theme,
        locale: "pt-BR",
        serviceWorkers: "block",
      });
      await context.route("**/*", (route) => {
        if (new URL(route.request().url()).origin === origin)
          return route.continue();
        entry.externalRequests.push(route.request().url());
        return route.abort();
      });
      await context.addInitScript({
        content:
          authenticatedQualityFixtureScript() +
          `\n(${fixture.toString()})(${JSON.stringify(variant.theme)},${JSON.stringify(scenario)});`,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on("pageerror", (error) => entry.errors.push(error.message));
      const capture = async (name) => {
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(
            document
              .getAnimations()
              .filter((a) => a.effect?.getTiming().iterations !== Infinity)
              .map((a) => a.finished.catch(() => undefined)),
          );
        });
        const path = resolve(output, `${variant.name}-${scenario}-${name}.png`);
        await page.screenshot({ path });
        entry.screenshots.push({
          name,
          path,
          sha256: sha(await readFile(path)),
        });
      };
      try {
        await page.goto(`${origin}/app/settings/fiscal`, {
          waitUntil: "domcontentloaded",
        });
        await page.locator(".set-page").waitFor();
        if (scenario === "noaccess") {
          assert.equal(await page.locator(".fsc").count(), 0);
          assert.equal(
            await page
              .locator(".set-page")
              .getByRole("button", { name: "Nota fiscal", exact: true })
              .count(),
            0,
          );
          entry.assertions.push(
            "Sem settings.view: painel e navegação fiscal ausentes; nenhuma chamada fiscal.",
          );
          await capture("access-restricted");
        } else {
          const fiscal = page.locator(".fsc");
          const expectedTitle =
            scenario === "homologation"
              ? "Nota ligada"
              : scenario === "ready"
                ? "Pronta para ligar"
                : "Nota não ligada";
          await fiscal
            .locator(".fsc-workspace-overview")
            .getByRole("heading", { name: expectedTitle, exact: true })
            .waitFor();
          assert.ok((await fiscal.innerText()).includes("Ambiente de teste"));
          await capture("overview");
          entry.assertions.push(
            `Estado ${expectedTitle} e ambiente de teste explícitos.`,
          );
          const steps = fiscal.locator(".fsc-setup-nav");
          await steps.getByRole("button", { name: /Empresa/ }).click();
          const company = fiscal.locator('[data-fiscal-step="company"]');
          assert.equal(await company.isVisible(), true);
          await company.evaluate((node) =>
            node.scrollIntoView({ block: "start", behavior: "auto" }),
          );
          await capture("company");
          if (scenario === "readonly") {
            assert.equal(
              await company
                .getByRole("button", { name: "Salvar os dados", exact: true })
                .count(),
              0,
            );
            const editable = await company
              .locator("input, select, textarea")
              .evaluateAll((nodes) =>
                nodes
                  .filter(
                    (n) =>
                      n.getClientRects().length && !n.disabled && !n.readOnly,
                  )
                  .map((n) => ({ name: n.name, type: n.type })),
              );
            assert.deepEqual(editable, []);
            entry.assertions.push(
              "Somente leitura: campos sem edição e botão salvar ausente.",
            );
          } else {
            const save = company.getByRole("button", {
              name: "Salvar os dados",
              exact: true,
            });
            assert.equal(await save.isEnabled(), true);
            entry.assertions.push(
              "Formulário de gestão e ação de salvar acessíveis; nenhuma gravação solicitada.",
            );
          }
          await steps
            .getByRole("button", { name: /Certificado e CSC/ })
            .click();
          const credentials = fiscal.locator(
            '[data-fiscal-step="credentials"]',
          );
          assert.equal(await credentials.isVisible(), true);
          await credentials.scrollIntoViewIfNeeded();
          await capture("credentials");
          if (scenario === "readonly") {
            assert.equal(
              await credentials.locator('input[type="file"]').count(),
              0,
            );
            assert.match(
              await credentials.innerText(),
              /Quem gerencia as configurações liga a nota/,
            );
          } else {
            assert.equal(
              await credentials
                .getByRole("button", {
                  name: "Validar sem cadastrar",
                  exact: true,
                })
                .isDisabled(),
              true,
            );
            assert.equal(
              await credentials
                .getByRole("button", {
                  name: /Cadastrar na Focus|Atualizar na Focus/,
                })
                .isDisabled(),
              true,
            );
            entry.assertions.push(
              "Certificado vazio: validação e cadastro desabilitados.",
            );
          }
          await steps.getByRole("button", { name: /Testar e ligar/ }).click();
          const activation = fiscal.locator('[data-fiscal-step="activate"]');
          assert.equal(await activation.isVisible(), true);
          if (scenario !== "unsupported-year") {
            const rulesNotice = activation.locator(
              "[data-fiscal-rules-update]",
            );
            assert.match(
              await rulesNotice.innerText(),
              /alterar apenas os dados do cadastro não resolve/,
            );
            const noticeGeometry = await rulesNotice.evaluate((node) => ({
              height: node.clientHeight,
              contentHeight: node.scrollHeight,
              clamp: getComputedStyle(node).webkitLineClamp,
            }));
            assert.ok(
              noticeGeometry.contentHeight <= noticeGeometry.height + 1,
              "Tax rules notice must not be clipped",
            );
            assert.ok(
              !noticeGeometry.clamp || noticeGeometry.clamp === "none",
              "Tax rules notice must not use a line clamp",
            );
            entry.assertions.push(
              "Aviso fiscal de 2027 completo, sem corte ou line clamp.",
            );
          } else {
            assert.match(
              await activation.innerText(),
              /Atualizar as regras fiscais do MaWall/,
            );
            entry.assertions.push(
              "Data fora da vigência continua bloqueada mesmo com o cadastro completo.",
            );
          }
          if (scenario === "homologation") {
            assert.match(
              await activation.innerText(),
              /Homologação: as notas são apenas testes, sem valor fiscal/,
            );
            assert.match(
              await activation.innerText(),
              /não ativa notas oficiais de produção/,
            );
            assert.equal(
              await activation
                .getByRole("button", {
                  name: "Desligar nota fiscal",
                  exact: true,
                })
                .isEnabled(),
              true,
            );
            await fiscal
              .getByText("Nenhuma nota neste dia.", { exact: true })
              .waitFor();
            entry.assertions.push(
              "Homologação ligada permanece sem valor fiscal; lista vazia não simula notas autorizadas.",
            );
          } else if (scenario === "readonly") {
            assert.equal(
              await activation
                .getByRole("button", {
                  name: /Ligar emissão|Desligar nota fiscal/,
                })
                .count(),
              0,
            );
            entry.assertions.push(
              "Sem gestão: controles de ativar/desativar ausentes.",
            );
          } else {
            const enable = activation.getByRole("button", {
              name: "Ligar emissão · Ambiente de teste",
              exact: true,
            });
            assert.equal(await enable.isEnabled(), scenario === "ready");
            if (scenario === "blocked") {
              assert.match(
                await activation.innerText(),
                /Completar os dados da empresa/,
              );
              assert.match(await activation.innerText(), /Liberar a emissão/);
            }
            entry.assertions.push(
              scenario === "ready"
                ? "Cadastro pronto apresenta ativação ainda não realizada; botão inspecionado sem clicar."
                : "Pendências do cadastro/servidor impedem ligar a emissão.",
            );
          }
          await activation.scrollIntoViewIfNeeded();
          await capture("activation");
          await fiscal.locator(".fsc-number-voids summary").click();
          await fiscal
            .locator(".fsc-number-voids")
            .getByText("Nenhuma inutilização solicitada nesta filial.", {
              exact: true,
            })
            .waitFor();
          if (scenario === "readonly")
            assert.match(
              await fiscal.locator(".fsc-number-voids").innerText(),
              /Somente quem gerencia as configurações/,
            );
          else
            assert.equal(
              await fiscal
                .locator(".fsc-number-voids")
                .getByRole("button", {
                  name: "Revisar inutilização",
                  exact: true,
                })
                .isDisabled(),
              true,
            );
          entry.assertions.push(
            "Numeração avançada aberta apenas para leitura; faixa vazia não pode ser confirmada.",
          );
          assert.doesNotMatch(
            await fiscal.innerText(),
            /fiscal\.(?:panel|state|setup|activation|workspace)\./,
          );
        }
        entry.geometry = await page.evaluate(() => ({
          viewport: innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          controlsOutsideViewport: [
            ...document.querySelectorAll(
              ".fsc input,.fsc select,.fsc textarea,.fsc button",
            ),
          ]
            .filter((n) => n.getClientRects().length)
            .map((n) => ({
              label:
                n.getAttribute("aria-label") ||
                n.textContent?.trim().slice(0, 70),
              left: n.getBoundingClientRect().left,
              right: n.getBoundingClientRect().right,
            }))
            .filter((b) => b.left < -1 || b.right > innerWidth + 1),
        }));
        assert.ok(entry.geometry.scrollWidth <= entry.geometry.viewport + 1);
        assert.deepEqual(entry.geometry.controlsOutsideViewport, []);
        entry.requests = await page.evaluate(() => window.__fiscalRequests);
        assert.equal(
          entry.requests.filter((r) => r.method !== "GET").length,
          0,
        );
        if (scenario === "noaccess") assert.equal(entry.requests.length, 0);
        assert.deepEqual(
          await page.evaluate(() => window.__fiscalUnknownReads),
          [],
        );
        assert.deepEqual(entry.errors, []);
        assert.deepEqual(entry.externalRequests, []);
        entry.status = "passed";
        console.log(
          JSON.stringify({
            variant: variant.name,
            scenario,
            status: entry.status,
          }),
        );
      } catch (error) {
        entry.status = "failed";
        entry.failure = String(error);
        await capture("failure");
        throw error;
      } finally {
        await context.close();
      }
    }
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.failure = String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await stopPreview(preview);
  report.completedAt = new Date().toISOString();
  report.distUnchanged = (await directorySha256(dist)) === report.distSha256;
  if (
    !report.distUnchanged ||
    report.checks.length !== variants.length * scenarios.length ||
    report.checks.some((entry) => entry.status !== "passed")
  ) {
    report.status = "failed";
    process.exitCode = 1;
  }
  await writeFile(
    resolve(output, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
    { flag: "wx" },
  );
}
console.log(
  JSON.stringify({
    status: report.status,
    output,
    cases: report.checks.length,
  }),
);
