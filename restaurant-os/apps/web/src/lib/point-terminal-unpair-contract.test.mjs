import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * DESPAREAR DEVOLVE O APARELHO AO MODO AUTONOMO — e a tela diz se devolveu.
 *
 * Parear liga o modo integrado numa maquininha fisica. Ate 03/09/2026 o
 * `unpair` so apagava a linha: o garcom ficava com um aparelho que nem recebe
 * ordem do sistema nem aceita valor digitado, e a tela prometia o contrario.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const service = read("../../../../services/api/src/payments/payment-terminals.service.ts");
const client = read("../../../../services/api/src/payments/mercadopago-point.client.ts");
const port = read("../../../../services/api/src/payments/point-terminal.port.ts");
const api = read("./api.ts");
const panel = read("../components/settings/PointTerminalPanel.tsx");
const ptBR = read("../i18n/locales/parts/pt-BR.settings.ts");
const enUS = read("../i18n/locales/parts/en-US.settings.ts");

test("o porto tem o verbo de volta, e o adaptador manda STANDALONE", () => {
  assert.match(port, /disableRemoteOrders\(deviceId: string\): Promise<void>;/);
  assert.match(client, /const MODO_AUTONOMO = 'STANDALONE';/);
  const method = client.slice(client.indexOf("async disableRemoteOrders("));
  assert.match(method.slice(0, 600), /operating_mode: MODO_AUTONOMO/);
});

test("o servico devolve o aparelho ANTES de apagar a linha, e nunca tranca a saida", () => {
  const unpair = service.slice(service.indexOf("  async unpair("), service.indexOf("  private async devolverAoModoAutonomo("));
  const restore = unpair.indexOf("this.devolverAoModoAutonomo(");
  const remove = unpair.indexOf("paymentTerminal.deleteMany(");
  assert.ok(restore > 0 && remove > restore, "modo primeiro, linha depois");
  assert.match(unpair, /unpaired: \{ deviceId: alvo\.deviceId, label: alvo\.label, \.\.\.modo \}/);
  const helper = service.slice(service.indexOf("  private async devolverAoModoAutonomo("));
  assert.match(helper, /modeRestored: 'restored', reason: null/);
  assert.match(helper, /modeRestored: 'failed', reason/);
  // a linha some ainda que o provedor recuse: o catch devolve, nao relanca
  assert.doesNotMatch(helper.slice(0, helper.indexOf("return { modeRestored: 'failed'")), /\bthrow\b/);
});

test("a tela mostra o desfecho, com alerta quando o modo NAO voltou", () => {
  assert.match(api, /modeRestored: "restored" \| "failed";/);
  assert.match(panel, /onSuccess: \(\{ unpaired, \.\.\.retrato \}\) => \{/);
  assert.match(panel, /setUltimaRemocao\(unpaired\)/);
  assert.match(panel, /data-ptp-unpaired="restored"/);
  assert.match(panel, /role="alert" data-ptp-unpaired="failed"/);
  assert.match(panel, /settings\.pointTerminal\.unpair\.restored/);
  assert.match(panel, /settings\.pointTerminal\.unpair\.notRestored/);
  for (const [name, source] of [["pt-BR", ptBR], ["en-US", enUS]]) {
    const block = source.slice(source.indexOf("      unpair: {"), source.indexOf("      unpair: {") + 1400);
    assert.match(block, /restored:\s*"\{\{label\}\}/, `${name} restored`);
    assert.match(block, /notRestored:\s*"\{\{label\}\}/, `${name} notRestored`);
  }
});
