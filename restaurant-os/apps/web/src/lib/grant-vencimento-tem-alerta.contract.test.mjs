import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readCatalogSource } from "./locale-catalog.mjs";
import { loadComponent } from "./test-support/component-harness.mjs";
import { GRANT_WARNING_DAYS } from "./ifood-production-grant-ui.js";

/*
 * VENCIMENTO DO GRANT DO IFOOD TEM ALERTA (26/09/2026).
 *
 * O grant de producao vale no maximo 30 dias. Vencido, o agendador do polling
 * apenas pula a conexao: nao ha erro, nao ha falha para contar, e o unico
 * aviso era o "Vence em breve" do console da plataforma — visto so por quem
 * abre a tela. O motor de alertas passou a abrir um alerta por conexao e por
 * faixa (`CHANNEL_GRANT_EXPIRING` a cinco dias, `CHANNEL_GRANT_EXPIRED`
 * vencido), e este contrato prende as pontas: o servidor usa a MESMA faixa de
 * dias do console, os tipos moram em SYSTEM como os outros de canal, e a tela
 * diz onde renovar nos dois idiomas.
 */

const read = async (path) =>
  (await readFile(new URL(path, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );
const lerServidor = (path) => read(`../../../../services/api/src/${path}`);

test("o servidor avalia as duas faixas com a faixa de dias do console", async () => {
  const constantes = await lerServidor("operational-alerts/alert.constants.ts");
  const motor = await lerServidor(
    "operational-alerts/alerts-engine.service.ts",
  );
  const validade = await lerServidor(
    "integrations/ifood-production-grant-expiry.ts",
  );

  assert.match(
    constantes,
    /export const CHANNEL_GRANT_EXPIRING = 'CHANNEL_GRANT_EXPIRING';/,
  );
  assert.match(
    constantes,
    /export const CHANNEL_GRANT_EXPIRED = 'CHANNEL_GRANT_EXPIRED';/,
  );
  // Modulo SYSTEM: visivel a todo o turno, como os outros de canal.
  assert.match(constantes, /\[CHANNEL_GRANT_EXPIRING\]: 'SYSTEM',/);
  assert.match(constantes, /\[CHANNEL_GRANT_EXPIRED\]: 'SYSTEM',/);

  // A mesma constante de cinco dias que esta tela usa, num lugar so do
  // servidor — e nao um segundo literal 5 escondido no motor.
  const faixa = /export const IFOOD_GRANT_WARNING_DAYS = (\d+);/.exec(validade);
  assert.ok(faixa, "servidor sem IFOOD_GRANT_WARNING_DAYS");
  assert.equal(Number(faixa[1]), GRANT_WARNING_DAYS);
  assert.match(validade, /export const IFOOD_GRANT_MAX_DAYS = 30;/);

  // O motor avalia na varredura periodica, por filial, e resolve por faixa.
  assert.match(motor, /await this\.checkIfoodGrantExpiry\(ctx, now, claim\);/);
  assert.match(
    motor,
    /await this\.resolveStaleAlerts\(claim, \[CHANNEL_GRANT_EXPIRING\], expiring\);/,
  );
  assert.match(
    motor,
    /await this\.resolveStaleAlerts\(claim, \[CHANNEL_GRANT_EXPIRED\], expired\);/,
  );
  // A instrucao do alerta e a que o dono consegue seguir.
  assert.match(
    motor,
    /'Renove em Pedidos do iFood no console da plataforma\.'/,
  );
});

/*
 * IDENTIDADE MUDADA TAMBEM ACENDE (D3, 26/09/2026). O agendador ignora em
 * silencio o grant vivo que nao repete a fonte (aplicativo, loja, credencial,
 * adapter, revisao) — o `stale` desta tela. O motor passou a julgar isso com
 * a MESMA funcao de identidade e as MESMAS cinco comparacoes que o quadro do
 * console usa, e sobe no tipo vencido com `reason: 'STALE'` (ou `'BLOCKED'`
 * quando a identidade nao e legivel). Este teste prende a reutilizacao nos
 * dois lados do servidor: duas copias da regra seriam duas verdades.
 */
test("identidade mudada tambem acende: o motor emite reason STALE com a funcao de identidade do console", async () => {
  const motor = await lerServidor(
    "operational-alerts/alerts-engine.service.ts",
  );
  const quadro = await lerServidor(
    "integrations/ifood-production-grants.service.ts",
  );
  const identidade = await lerServidor(
    "integrations/ifood-connection-identity.ts",
  );

  assert.match(
    identidade,
    /export async function resolveIfoodConnectionIdentity\(/,
  );
  // O motor: identidade do console, estado da linha do console, razao propria.
  assert.match(motor, /resolveIfoodConnectionIdentity\(/);
  assert.match(motor, /ifoodGrantRowState\(/);
  assert.match(motor, /ifoodGrantSourceMismatch\(/);
  assert.match(motor, /reason: 'STALE',/);
  assert.match(motor, /reason: 'BLOCKED',/);
  assert.match(
    motor,
    /'Emita uma nova autorização em Pedidos do iFood no console da plataforma\.'/,
  );
  // O motor monitora Orders; um grant de gestao nunca substitui o de polling.
  assert.match(motor, /module: 'ORDERS',/);
  // O quadro usa as mesmas cinco comparacoes, mas deriva a identidade de
  // cada modulo antes de comparar. Orders preserva a identidade historica.
  assert.match(quadro, /resolveIfoodConnectionIdentity\(/);
  assert.match(
    quadro,
    /ifoodGrantSourceMismatch\(grant, moduleIdentity, connection\)/,
  );
  const overview = quadro.slice(
    quadro.indexOf("async overview("),
    quadro.indexOf("async issue("),
  );
  assert.match(overview, /for \(const module of IFOOD_PRODUCTION_MODULES\)/);
  assert.match(
    overview,
    /credentialFingerprint:\s*ifoodModuleCredentialFingerprint\(\s*identity\.credentialFingerprint,\s*this\.grantKey\(\),\s*module,?\s*\)/,
  );
  assert.match(
    overview,
    /integrationProductionGrant\.findFirst\(\{\s*where:\s*\{\s*tenantId,\s*branchId: connection\.branchId,\s*connectionId: connection\.id,\s*provider: 'ifood',\s*module,\s*revokedAt: null,/,
  );
});

test("a identidade real preserva Orders e rejeita grants de outro modulo como STALE", () => {
  const server = (path) =>
    loadComponent(
      fileURLToPath(
        new URL(`../../../../services/api/src/${path}`, import.meta.url),
      ),
    );
  const {
    IFOOD_PRODUCTION_MODULES,
    ifoodCredentialFingerprint,
    ifoodModuleCredentialFingerprint,
  } = server("integrations/ifood-production-policy.ts");
  const { ifoodGrantRowState } = server(
    "integrations/ifood-production-grant-expiry.ts",
  );
  assert.deepEqual(IFOOD_PRODUCTION_MODULES, [
    "ORDERS",
    "MERCHANT",
    "REVIEW",
    "CATALOG",
  ]);
  const key = Buffer.alloc(32, 7).toString("base64");
  const base = ifoodCredentialFingerprint(
    {
      clientId: "test-app",
      clientSecret: "synthetic-test-secret",
    },
    key,
  );
  const identities = IFOOD_PRODUCTION_MODULES.map((module) => ({
    clientId: "test-app",
    merchantId: "test-store",
    credentialFingerprint: ifoodModuleCredentialFingerprint(base, key, module),
  }));
  assert.equal(identities[0].credentialFingerprint, base);
  assert.equal(
    new Set(identities.map((identity) => identity.credentialFingerprint)).size,
    4,
  );
  const connection = { adapterVersion: 1, executionRevision: 2 };
  for (const [index, module] of IFOOD_PRODUCTION_MODULES.entries()) {
    const identity = identities[index];
    const input = {
      identityError: null,
      identity,
      connection,
      now: new Date("2026-10-22T12:00:00Z"),
      grant: {
        ...identity,
        ...connection,
        expiresAt: new Date("2026-11-01T12:00:00Z"),
      },
    };
    assert.equal(
      ifoodGrantRowState(input),
      "VALID",
      `${module}: identidade propria`,
    );
    assert.equal(
      ifoodGrantRowState({
        ...input,
        connection: { ...connection, executionRevision: 3 },
      }),
      "STALE",
      `${module}: revisao alterada`,
    );
    assert.equal(
      ifoodGrantRowState({
        ...input,
        grant: {
          ...input.grant,
          ...identities[(index + 1) % identities.length],
        },
      }),
      "STALE",
      `${module}: grant de outro modulo`,
    );
  }
});

test("a tela diz onde renovar, nos dois idiomas, sem botao morto", async () => {
  const tela = await read("../components/alerts/AlertsCenter.tsx");
  assert.match(
    tela,
    /const CHANNEL_GRANT_TYPES = new Set\(\[\n\s*"CHANNEL_GRANT_EXPIRING",\n\s*"CHANNEL_GRANT_EXPIRED",\n\s*\]\);/,
  );
  // A renovacao mora no console da plataforma: a acao principal vira frase,
  // antes mesmo de perguntar se o perfil abre o destino.
  assert.match(
    tela,
    /\) : CHANNEL_GRANT_TYPES\.has\(alert\.type\) \? \(\n\s*<p className="atw-ctx-elsewhere" role="note">\n\s*\{t\("alerts\.actions\.renewIfoodGrantInConsole"\)\}\n\s*<\/p>/,
  );

  for (const [locale, frase] of [
    [
      "pt-BR",
      "A renovação é feita em Pedidos do iFood, no console da plataforma. Sem autorização vigente o polling para e a loja fica offline no iFood.",
    ],
    [
      "en-US",
      "Renewal happens in iFood Orders, in the platform console. Without a valid grant, polling stops and the store goes offline on iFood.",
    ],
  ]) {
    const catalogo = readCatalogSource(locale).replace(/\r\n/g, "\n");
    assert.ok(
      catalogo.includes(`renewIfoodGrantInConsole:\n        "${frase}"`),
      `${locale} sem o texto de renovacao do grant`,
    );
  }
});

test("vencimento do grant e regra deterministica: confianca alta", () => {
  const { priorityOf } = loadComponent("components/alerts/alerts-control.ts", {
    "../../ui/formatters": { minutesSince: () => 1 },
  });
  const agora = Date.parse("2026-09-26T15:00:00.000Z");
  const alerta = {
    id: "alerta-1",
    type: "CHANNEL_GRANT_EXPIRING",
    severity: "WARNING",
    status: "OPEN",
    module: "SYSTEM",
    title: "Autorização do iFood vence em 3 dias",
    message:
      "iFood Centro: a autorização de produção do iFood vence em 29/09/2026.",
    createdAt: new Date(agora - 60_000).toISOString(),
    updatedAt: new Date(agora - 60_000).toISOString(),
    assignedTo: null,
    snoozedUntil: null,
    metadata: { daysLeft: 3 },
    target: {
      section: "alerts",
      entity: "IntegrationConnection",
      entityId: "conn-1",
      label: "Abrir ocorrência",
    },
  };
  assert.equal(priorityOf(alerta, agora).confidence, "high");
  assert.equal(
    priorityOf({ ...alerta, type: "CHANNEL_GRANT_EXPIRED" }, agora).confidence,
    "high",
  );
});
