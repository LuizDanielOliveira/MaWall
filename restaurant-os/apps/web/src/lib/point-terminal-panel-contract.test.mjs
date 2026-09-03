import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * O painel da maquininha depois da varredura de 03/09/2026 (15 achados alem
 * do bloqueante do #189). Le o componente, o servidor, a folha e os
 * catalogos: se alguem voltar a trocar a maquininha ativa sem confirmar, a
 * trancar a saida sob a parede de release, a devolver 500 em ingles do
 * provedor, ou a declarar subcomponente dentro do componente, reprova pelo
 * nome.
 */
const painel = readFileSync(
  new URL("../components/settings/PointTerminalPanel.tsx", import.meta.url),
  "utf8",
);
const servico = readFileSync(
  new URL(
    "../../../../services/api/src/payments/payment-terminals.service.ts",
    import.meta.url,
  ),
  "utf8",
);
const porta = readFileSync(
  new URL("../../../../services/api/src/payments/point-terminal.port.ts", import.meta.url),
  "utf8",
);
const dto = readFileSync(
  new URL(
    "../../../../services/api/src/payments/payment-terminals.controller.ts",
    import.meta.url,
  ),
  "utf8",
);
const styles = readFileSync(
  new URL("../components/settings/point-terminal-panel.css", import.meta.url),
  "utf8",
);
const ptBR = readFileSync(
  new URL("../i18n/locales/parts/pt-BR.settings.ts", import.meta.url),
  "utf8",
);
const enUS = readFileSync(
  new URL("../i18n/locales/parts/en-US.settings.ts", import.meta.url),
  "utf8",
);

test("trocar a maquininha ativa pede confirmacao dizendo qual sai do ar", () => {
  assert.match(painel, /const ativa = retrato\.terminals\.find\(\(terminal\) => terminal\.active\) \?\? null;/);
  assert.match(painel, /if \(ativa && ativa\.publicId !== terminal\.publicId\) \{\s*setConfirmandoTroca\(/);
  assert.match(painel, /if \(ativa\) \{\s*setConfirmandoTroca\(\{ kind: "pair"/);
  assert.match(painel, /function ConfirmacaoDeTroca\(/);
  assert.match(painel, /role="alertdialog"[\s\S]{0,200}data-ptp-switch-confirm/);
  assert.match(painel, /t\("settings\.pointTerminal\.switchActive\.body", \{\s*current: atual,\s*next: proxima,/);
});

test("a parede de release nao tranca a saida: a lista e o desemparelhar ficam", () => {
  assert.match(painel, /enabled: Boolean\(token\) && releasePolicy !== "hold"/);
  assert.match(painel, /const paredeFechada = releasePolicy === "unavailable";/);
  // Sob a parede: faixa informativa (nao a pintura de erro) e subtitulo que
  // nao promete no presente.
  assert.match(painel, /<div className="ptp__notice" role="status">/);
  assert.match(painel, /paredeFechada\s*\? t\("settings\.pointTerminal\.subtitleReleaseOff"\)/);
  assert.match(painel, /canManage && !paredeFechada && situacao !== "SEM_CONTA"/);
  assert.match(painel, /\{!paredeFechada && \(!terminal\.active \|\| autonoma\) \? \(/);
  assert.match(styles, /\.ptp__notice \{/);
});

test("o provedor confirma o modo real: discover reconcilia e a tela adota o retrato", () => {
  assert.match(servico, /const devices = await this\.noProvedor\(\(\) => provedor\.listDevices\(\)\);/);
  assert.match(servico, /acceptsRemoteOrders: device\.acceptsRemoteOrders,\s*lastSeenAt: agora,/);
  assert.match(servico, /return \{ devices, panel: await this\.panel\(user\) \};/);
  assert.match(painel, /onSuccess: \(\{ devices: encontrados, panel \}\) => \{\s*adotarRetrato\(panel\);/);
  // "Vista pela ultima vez" saiu: o rotulo diz o que o campo e.
  assert.match(ptBR, /lastSeen: "Confirmada pelo provedor em",/);
  assert.match(enUS, /lastSeen: "Confirmed by the provider at",/);
  assert.doesNotMatch(ptBR, /lastSeen: "Vista pela última vez"/);
});

test("recusa do aparelho e do provedor sai como 503 traduzido, com o setimo motivo", () => {
  assert.match(porta, /\| 'PROVIDER_UNREACHABLE';/);
  assert.match(porta, /PROVIDER_UNREACHABLE:\s*'O provedor da maquininha nao respondeu agora/);
  assert.match(servico, /await this\.noProvedor\(\(\) => provedor\.enableRemoteOrders\(input\.deviceId\)\);/);
  assert.match(servico, /await this\.noProvedor\(\(\) => provedor\.enableRemoteOrders\(alvo\.deviceId\)\);/);
  assert.match(servico, /if \(error instanceof IntegrationAdapterError\) \{\s*const motivo = pointUnavailable\('PROVIDER_UNREACHABLE'\);/);
  for (const catalogo of [ptBR, enUS]) {
    assert.match(catalogo, /^\s+PROVIDER_UNREACHABLE:/m);
  }
});

test("o modo autonomo tem botao de saida, o apelido respeita o DTO, e a busca vazia fecha", () => {
  assert.match(painel, /const LABEL_MAX = 40;/);
  assert.match(dto, /@MaxLength\(40\)/);
  assert.match(painel, /maxLength=\{LABEL_MAX\}/);
  assert.match(painel, /t\("settings\.pointTerminal\.labelCounter", \{/);
  assert.match(painel, /t\("settings\.pointTerminal\.actions\.enableRemote"\)/);
  // O botao de fechar o card de busca fica fora do ramo `devices.length === 0`.
  const discover = painel.slice(painel.indexOf('<section className="ptp__card ptp__discover">'), painel.indexOf("</section>", painel.indexOf('ptp__discover')));
  const emptyBranch = discover.indexOf("devices.length === 0 ? (");
  const closeButton = discover.indexOf('t("settings.pointTerminal.actions.cancel")');
  assert.ok(emptyBranch !== -1 && closeButton > discover.indexOf(") : (", emptyBranch));
  // A frase de TERMINAL_NOT_ACCEPTING aponta o botao desta tela, nao o app.
  assert.match(ptBR, /TERMINAL_NOT_ACCEPTING:\s*"[^"]*Ligar o modo integrado ao lado dele nesta tela/);
  assert.doesNotMatch(ptBR, /TERMINAL_NOT_ACCEPTING:\s*"[^"]*no aplicativo do Mercado Pago/);
});

test("subcomponentes no modulo, confirmacao anunciada e com foco, radiogroup navegavel, dica ligada ao campo", () => {
  const componente = painel.slice(painel.indexOf("export function PointTerminalPanel("), painel.indexOf("function Cabecalho("));
  assert.doesNotMatch(componente, /\n  function (Cabecalho|Aparelho)\(/);
  assert.match(painel, /^function Cabecalho\(/m);
  assert.match(painel, /^function Aparelho\(/m);
  assert.match(painel, /^function ListaDeAparelhos\(/m);
  assert.match(painel, /if \(confirmandoRemocao\) confirmRef\.current\?\.focus\(\);/);
  assert.match(painel, /role="alertdialog"\s*aria-labelledby=\{`\$\{confirmId\}-text`\}\s*tabIndex=\{-1\}/);
  assert.match(painel, /<li key=\{device\.id\} role="none">/);
  assert.match(painel, /tabIndex=\{selecionado \? 0 : -1\}/);
  assert.match(painel, /function onKeyDown\(event: KeyboardEvent<HTMLUListElement>\)/);
  assert.match(painel, /aria-describedby=\{hintId\}/);
  assert.match(painel, /<p className="ptp__hint" id=\{hintId\} aria-live="polite">/);
});

test("rotulo por acao, disabled escopado ao aparelho, 'Manter pareada' na confirmacao, chave duplicada saiu", () => {
  assert.match(painel, /type AcaoEmVoo =/);
  assert.match(painel, /const ativando =\s*acaoEmVoo\?\.kind === "activate" && acaoEmVoo\.publicId === terminal\.publicId;/);
  assert.match(painel, /aria-busy=\{ativando\}/);
  assert.match(painel, /aria-busy=\{removendo\}/);
  assert.match(painel, /t\("settings\.pointTerminal\.actions\.keepPaired"\)/);
  assert.doesNotMatch(painel, /settings\.pointTerminal\.actions\.retry/);
  for (const catalogo of [ptBR, enUS]) {
    for (const key of ["activating", "enablingRemote", "unpairing", "keepPaired", "keepCurrent", "subtitleReleaseOff", "releaseOffExit", "reconciled", "labelCounter"]) {
      assert.match(catalogo, new RegExp(`^\\s+${key}:`, "m"), `falta ${key}`);
    }
    assert.doesNotMatch(catalogo, /^\s+retry: "(Tentar de novo|Try again)",\n\s+\},\n\s+discover: \{/m);
  }
});
