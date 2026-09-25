import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * PEDIDO DO IFOOD RETIDO TEM ALERTA (25/09/2026).
 *
 * No piloto de pedidos do iFood, um pedido com item sem produto daqui fica
 * retido: nao entra na fila de aceite, e o iFood o cancela em 8 minutos. A
 * pendencia aparecia so no cartao da conexao, em Integracoes, e quem opera o
 * turno esta na tela de pedidos. O motor de alertas passou a abrir um alerta
 * critico por conexao (`CHANNEL_ORDER_HELD`), e este contrato prende as duas
 * pontas: o servidor manda o destino certo, e a tela diz o que fazer nos dois
 * idiomas.
 */

const read = async (path) =>
  (await readFile(new URL(path, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );
const lerServidor = (path) => read(`../../../../services/api/src/${path}`);

test("o servidor manda o alerta de pedido retido para Integracoes", async () => {
  const constantes = await lerServidor("operational-alerts/alert.constants.ts");
  const servico = await lerServidor(
    "operational-alerts/operational-alerts.service.ts",
  );
  const motor = await lerServidor(
    "operational-alerts/alerts-engine.service.ts",
  );

  assert.match(
    constantes,
    /export const CHANNEL_ORDER_HELD = 'CHANNEL_ORDER_HELD';/,
  );
  // Modulo SYSTEM: visivel a todo o turno, como os outros de canal.
  assert.match(constantes, /\[CHANNEL_ORDER_HELD\]: 'SYSTEM',/);
  // O destino e proprio, e ele existe no tipo do cliente.
  assert.match(
    servico,
    /if \(alert\.type === CHANNEL_ORDER_HELD\) \{[\s\S]{0,120}section: 'integrations'/,
  );
  // O motor le a pendencia do item, nao participa da sincronizacao.
  assert.match(motor, /await this\.checkChannelOrdersHeld\(ctx, now, claim\);/);
  assert.match(
    motor,
    /await this\.resolveStaleAlerts\(claim, \[CHANNEL_ORDER_HELD\], held\);/,
  );

  const cliente = await read("./api.ts");
  assert.match(
    cliente,
    /export type OperationalAlertTarget = \{\n  section:[\s\S]{0,200}\| "integrations"/,
  );
});

test("a tela diz o que fazer, nos dois idiomas", async () => {
  const tela = await read("../components/alerts/AlertsCenter.tsx");
  assert.match(tela, /const CHANNEL_ORDER_HELD = "CHANNEL_ORDER_HELD";/);
  assert.match(
    tela,
    /alert\.type === CHANNEL_ORDER_HELD\n\s*\? t\("alerts\.actions\.linkHeldChannelItem"\)/,
  );
  // O botao principal usa o texto proprio, e navega para o destino do servidor.
  assert.match(
    tela,
    /onClick=\{\(\) => props\.onNavigate\(target\)\}\n\s*>\n\s*\{targetLabel\}/,
  );

  for (const [locale, frase] of [
    ["pt-BR", "Vincular o item em Integrações › iFood"],
    ["en-US", "Link the item in Integrations › iFood"],
  ]) {
    const catalogo = readCatalogSource(locale);
    assert.ok(
      catalogo.includes(`linkHeldChannelItem: "${frase}"`),
      `${locale} sem o texto da acao do pedido retido`,
    );
  }
});

test("quem nao abre Integracoes ve quem chamar, nunca um botao morto", async () => {
  const tela = await read("../components/alerts/AlertsCenter.tsx");
  const painel = await read("../pages/OperationalDashboard.tsx");

  // O clique e o botao perguntam a MESMA coisa: um predicado so no painel.
  assert.match(
    painel,
    /function openOperationalTarget\(target: OperationalAlertTarget\) \{\n\s*if \(!canOpenOperationalTarget\(target\)\) return;/,
  );
  assert.match(
    painel,
    /onNavigate=\{openOperationalTarget\}\n\s*canOpenTarget=\{canOpenOperationalTarget\}/,
  );
  // Sem acesso, a acao principal vira frase; o botao so existe no outro ramo.
  assert.match(
    tela,
    /\) : props\.canOpenTarget && !props\.canOpenTarget\(target\) \? \([\s\S]{0,600}<p className="atw-ctx-elsewhere" role="note">\n\s*\{alert\.type === CHANNEL_ORDER_HELD\n\s*\? t\("alerts\.actions\.linkHeldChannelItemElsewhere"\)\n\s*: t\("alerts\.actions\.targetElsewhere"\)\}\n\s*<\/p>\n\s*\) : \(\n\s*<button/,
  );

  for (const [locale, frases] of [
    [
      "pt-BR",
      [
        "Só quem gerencia as integrações vincula o item. Chame essa pessoa agora: o iFood cancela o pedido em 8 minutos.",
        "Seu perfil não abre a tela desta ação. Chame quem cuida dela.",
      ],
    ],
    [
      "en-US",
      [
        "Only someone who manages integrations can link the item. Call them now: iFood cancels the order in 8 minutes.",
        "Your profile can't open the screen for this action. Call whoever handles it.",
      ],
    ],
  ]) {
    const catalogo = readCatalogSource(locale);
    for (const frase of frases) {
      assert.ok(catalogo.includes(`"${frase}"`), `${locale} sem: ${frase}`);
    }
  }
});

test("pedido retido e regra deterministica: confianca alta, nao sugestao", () => {
  const { priorityOf } = loadComponent("components/alerts/alerts-control.ts", {
    "../../ui/formatters": { minutesSince: () => 1 },
  });
  const agora = Date.parse("2026-09-25T15:00:00.000Z");
  const alerta = {
    id: "alerta-1",
    type: "CHANNEL_ORDER_HELD",
    severity: "CRITICAL",
    status: "OPEN",
    module: "SYSTEM",
    title: "Pedido do iFood retido: item sem produto",
    message: "iFood Centro: “Coca Lata 350” sem produto daqui.",
    createdAt: new Date(agora - 60_000).toISOString(),
    updatedAt: new Date(agora - 60_000).toISOString(),
    assignedTo: null,
    snoozedUntil: null,
    metadata: { heldItems: 1 },
    target: {
      section: "integrations",
      entity: "IntegrationConnection",
      entityId: "conn-1",
      label: "Vincular o item em Integrações",
    },
  };
  const prioridade = priorityOf(alerta, agora);
  assert.equal(prioridade.confidence, "high");
  const comum = priorityOf({ ...alerta, type: "CHANNEL_QUALQUER" }, agora);
  assert.equal(comum.confidence, "medium");
});
