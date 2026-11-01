import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { loadCatalogWithParts } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * O TRILHO DE PAGAMENTO TEM UM NOME SO, E A TELA DIZ ESSE NOME — sobre o
 * catalogo que o app carrega e sobre o aviso que o operador le (auditoria de
 * testes, item 12, fase 2, continuacao).
 *
 * O provedor vivo e o Mercado Pago, uma conta por filial
 * (`payments/mercadopago-provider.registry.ts`). Em 17/09/2026 o aviso do Pix
 * integrado mandava o dono "configurar o PagSeguro nas credenciais do
 * servidor", nos dois idiomas: uma instrucao que manda procurar credencial de
 * um provedor que o sistema nao usa.
 *
 * `trilho-de-pagamento.contract.test.mjs` procurava os nomes no TEXTO dos dois
 * arquivos de nucleo, sem as partes por rota. Aqui o catalogo e o OBJETO que
 * o app funde (nucleo + todas as partes), e o aviso e o que o botao de Pix
 * mostra quando o servidor responde que o Pix integrado esta desligado.
 */
registerTsxHooks();
const require = createRequire(import.meta.url);
const i18next = require("i18next");

const partsDir = fileURLToPath(
  new URL("../i18n/locales/parts/", import.meta.url),
);
const parts = [
  ...new Set(
    readdirSync(partsDir)
      .map((name) => /^pt-BR\.(.+)\.ts$/.exec(name)?.[1])
      .filter(Boolean),
  ),
];
const catalogs = {
  "pt-BR": await loadCatalogWithParts("pt-BR", parts),
  "en-US": await loadCatalogWithParts("en-US", parts),
};

function* strings(node, path = []) {
  if (typeof node === "string") yield [path.join("."), node];
  else if (node && typeof node === "object")
    for (const [key, value] of Object.entries(node))
      yield* strings(value, [...path, key]);
}

/*
 * "Stone" so com maiuscula e palavra inteira: o estudio do salao tem material
 * "Light stone" (parte salonStudio), que e pedra, nao maquininha. Os nucleos
 * que o contrato antigo lia nao tinham essa frase.
 */
const OUTROS_PROVEDORES = /PagSeguro|PagBank|Pagar\.?me|Cielo/i;
const STONE = /\bStone\b/;
const citaOutroProvedor = (text) =>
  OUTROS_PROVEDORES.test(text) || STONE.test(text);

test("nenhuma frase do app manda configurar um provedor que nao e o trilho", () => {
  for (const [locale, catalog] of Object.entries(catalogs)) {
    const lidas = [...strings(catalog)];
    assert.ok(
      lidas.length > 5000,
      `${locale}: so ${lidas.length} frases lidas`,
    );
    // 31/10/2026: o dono pediu o PagBank COMO SEGUNDA OPCAO ao lado do
    // Mercado Pago ("tem que ser junto com o mercado pago, como se fosse mais
    // opcoes"). So o painel dele (`settings.pagbank.*`) pode nomea-lo; o resto
    // do app continua sem mandar configurar outro provedor.
    const achados = lidas.filter(
      ([key, text]) =>
        citaOutroProvedor(text) && !String(key).startsWith("settings.pagbank."),
    );
    assert.deepEqual(
      achados,
      [],
      `${locale}: o texto visivel cita outro provedor — o trilho e Mercado Pago`,
    );
  }
});

async function pixDesligadoNoServidor(locale) {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: locale,
    resources: { [locale]: { translation: catalogs[locale] } },
    interpolation: { escapeValue: false },
  });
  const toasts = [];
  const { PixChargeButton } = loadComponent(
    "components/billing/PixChargeButton.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: i18n.t.bind(i18n) }) },
      "@tanstack/react-query": {
        useQueryClient: () => ({ invalidateQueries: async () => {} }),
      },
      "../../auth/use-auth": { useAuth: () => ({ token: "fixture" }) },
      "../../app/use-effective-feature-flags": {
        useEffectiveFeatureFlags: () => ({
          releaseCapabilitiesKnown: true,
          releaseCapabilities: { PUBLIC_PIX_ONLINE: true },
        }),
      },
      "../../lib/api": {
        api: {
          payments: {
            // O servidor sem credencial do trilho responde 503.
            createPixCharge: async () => {
              throw Object.assign(new Error("Service Unavailable"), {
                status: 503,
                payload: null,
              });
            },
          },
        },
      },
      "../../ui/components": {
        useToast: () => ({
          danger: (message) => toasts.push(message),
          success: (message) => toasts.push(message),
        }),
      },
      "./billing.utils": { formatMoney: (cents) => String(cents) },
    },
  );
  const view = await mount(PixChargeButton, {
    billId: "bill-1",
    remainingCents: 1000,
  });
  try {
    await click(view.element.querySelector("button"));
    await waitFor(() => toasts.length > 0, "o clique nao explicou nada");
    return toasts;
  } finally {
    await view.unmount();
  }
}

for (const [locale, nome] of [
  ["pt-BR", /configure o Mercado Pago/],
  ["en-US", /configure Mercado Pago/],
]) {
  test(`o aviso do Pix desligado nomeia o Mercado Pago (${locale})`, async () => {
    const [aviso, ...resto] = await pixDesligadoNoServidor(locale);
    assert.deepEqual(resto, []);
    assert.match(aviso, nome);
    assert.equal(citaOutroProvedor(aviso), false);
    assert.doesNotMatch(
      aviso,
      /billing\.pix\./,
      "chave crua no lugar da frase",
    );
  });
}
