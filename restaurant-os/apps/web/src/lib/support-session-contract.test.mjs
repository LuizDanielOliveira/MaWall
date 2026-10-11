import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = (path) =>
  readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("support start requires ticket, reason and recorded consent", async () => {
  const [accounts, api] = await Promise.all([
    source("pages/PlatformAccountsPage.tsx"),
    source("lib/api.ts"),
  ]);

  for (const marker of [
    "ticketId",
    "reason",
    "consentGranted: true",
    "consentReference",
  ]) {
    assert.ok(accounts.includes(marker), `start UI missing ${marker}`);
    assert.ok(api.includes(marker), `API client missing ${marker}`);
  }
});

test("persistent banner identifies the read-only subject and exposes explicit stop", async () => {
  const [shell, styles, ptBr, enUs] = await Promise.all([
    source("components/layout/AppShell.tsx"),
    source("features/shell/operations-shell-v2.css"),
    source("i18n/locales/pt-BR.ts"),
    source("i18n/locales/en-US.ts"),
  ]);

  assert.match(shell, /t\("supportSession\.readOnlyTitle"\)/);
  assert.match(shell, /subjectName/);
  assert.match(shell, /subjectEmail/);
  assert.match(shell, /t\("supportSession\.stop"\)/);
  assert.match(shell, /handleStopSupportSession/);
  assert.match(ptBr, /readOnlyTitle: "Leitura de suporte ativa"/);
  assert.match(ptBr, /stop: "Encerrar acesso de suporte"/);
  assert.match(enUs, /readOnlyTitle: "Support access is active"/);
  assert.match(enUs, /stop: "End support access"/);
  assert.match(
    styles,
    /\.ros-support-session-banner\s*\{[\s\S]*position:\s*fixed/,
  );
  assert.match(styles, /z-index:\s*1200/);
});

// "Sair durante o suporte encerra o suporte e devolve o ator" saiu daqui na
// auditoria de testes (item 12, 10/10/2026): agora e provado com o
// AuthProvider real em `auth-session-restore.behavior.test.mjs`, que tambem
// reprova quando o caminho do suporte revoga a sessao do ator (o regex nao via).
// Fica aqui so o que mora no cliente HTTP, que aquele teste substitui.
test("the HTTP client stops support on its own route, outside the refresh retry", async () => {
  const api = await source("lib/api.ts");
  assert.match(api, /"\/auth\/support\/stop"/);
  assert.match(api, /path\.startsWith\("\/auth\/support\/stop"\)/);
});
