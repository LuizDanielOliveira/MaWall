import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * PAINEL DE MFA — os oito achados da auditoria de 03/09/2026 (tela-auth.md),
 * cada um preso a uma linha do fonte para nao voltar em silencio.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const panel = read("../components/settings/MfaSecurityPanel.tsx");
const ptBR = read("../i18n/locales/parts/pt-BR.settings.ts");
const enUS = read("../i18n/locales/parts/en-US.settings.ts");
const css = read("../mfa.css");
const webPackage = JSON.parse(read("../../package.json"));

function mfaBlock(source) {
  const start = source.indexOf("\n    mfa: {\n");
  assert.ok(start >= 0, "settings.mfa block");
  const end = source.indexOf("\n    },\n", start);
  return source.slice(start, end);
}

const NEW_KEYS = [
  "supportSessionNotice",
  "noCodesWarning",
  "regenerateConfirmTitle",
  "regenerateConfirmDescription",
  "regenerateConsequenceOld",
  "regenerateConsequenceNew",
  "regenerateFootnote",
  "regenerateConfirm",
  "disableConsequenceProtection",
  "disableConsequenceCodes",
  "disableConsequenceDevices",
  "disableConsequenceReauth",
  "disableFootnote",
  "resumeTitle",
  "resumeBody",
  "resumeNewKeySummary",
  "resumeNewKeyBody",
  "resumeNewKey",
  "qrLabel",
  "qrHint",
  "qrAlt",
  "qrLoading",
];

test("cada chave nova existe nos dois catalogos e e usada pelo painel", () => {
  const pt = mfaBlock(ptBR);
  const en = mfaBlock(enUS);
  for (const key of NEW_KEYS) {
    assert.match(pt, new RegExp(`\\n      ${key}:`), `pt-BR settings.mfa.${key}`);
    assert.match(en, new RegExp(`\\n      ${key}:`), `en-US settings.mfa.${key}`);
    assert.ok(
      panel.includes(`"settings.mfa.${key}"`),
      `MfaSecurityPanel usa settings.mfa.${key}`,
    );
  }
});

test("gerar novos codigos passa por ConfirmDialog com a consequencia", () => {
  // o botao abre o dialogo; ele NAO chama a API direto
  assert.match(panel, /onClick=\{\(\) => setShowRegenerate\(true\)\}/);
  assert.doesNotMatch(
    panel,
    /onClick=\{\(\) => void regenerateRecoveryCodes\(\)\}/,
    "o botao nao pode apagar os codigos sem confirmacao",
  );
  const dialog = panel.slice(panel.indexOf("{showRegenerate && ("));
  assert.match(dialog, /consequences=\{\[/);
  assert.match(dialog, /settings\.mfa\.regenerateConsequenceOld/);
  assert.match(dialog, /count: status\.recoveryCodesRemaining/);
  assert.match(dialog, /footnote=\{t\("settings\.mfa\.regenerateFootnote"\)\}/);
  assert.match(dialog, /onConfirm=\{\(\) => void regenerateRecoveryCodes\(\)\}/);
});

test("inscricao expirada volta ao comeco em vez de pedir codigo contra um segredo morto", () => {
  const block = panel.slice(
    panel.indexOf('if (serverCode === "MFA_ENROLLMENT_EXPIRED")'),
    panel.indexOf('} else if (serverCode === "MFA_FACTOR_INVALID")'),
  );
  assert.match(block, /setEnrollment\(null\)/);
  assert.match(block, /invalidateQueries\(\{ queryKey: \["auth", "mfa"\] \}\)/);
  // e a frase vem do tradutor por codigo, nunca da message crua
  assert.match(panel, /import \{ serverErrorCode \} from "\.\.\/\.\.\/lib\/operator-error"/);
  assert.doesNotMatch(panel, /\b(error|err|erro|e)\.message\b/);
});

test("passo 2 sobrevive ao F5: enrollmentExpiresAt do servidor reabre o formulario de codigo", () => {
  assert.match(panel, /const resumable = !enrollment && Boolean\(enrollmentExpiresAt\);/);
  const resume = panel.slice(panel.indexOf(") : resumable ? ("), panel.indexOf(") : (\n        startForm"));
  assert.match(resume, /\{confirmForm\}/, "o formulario de confirmacao e o mesmo do passo 2");
  assert.match(resume, /settings\.mfa\.resumeBody/);
  assert.match(resume, /\{startForm\}/, "gerar chave nova continua possivel");
});

test("sessao de suporte nao consulta, nao tenta de novo e diz o motivo", () => {
  assert.match(panel, /const supportSession = Boolean\(user\?\.supportSession\);/);
  assert.match(panel, /enabled: !supportSession,/);
  const notice = panel.slice(panel.indexOf("if (supportSession) {"), panel.indexOf("if (statusQuery.isLoading) {"));
  assert.match(notice, /settings\.mfa\.supportSessionNotice/);
  assert.doesNotMatch(notice, /refetch/);
  // e o 403 de qualquer outra origem esconde o "Tentar novamente"
  assert.match(panel, /statusQuery\.error instanceof ApiError && statusQuery\.error\.status === 403/);
  assert.match(panel, /\{!forbidden && \(\s*<Button/);
});

test("zero codigos tem frase e tom proprios, distintos de poucos", () => {
  assert.match(panel, /status\.recoveryCodesRemaining === 0 \? \(/);
  assert.match(panel, /className="mfa-settings-warning is-danger" role="alert"/);
  assert.match(panel, /settings\.mfa\.noCodesWarning/);
  assert.match(panel, /status\.recoveryCodesRemaining <= 2 \? \(/);
  assert.match(css, /\.mfa-settings-warning\.is-danger \{/);
});

test("erro de campo fica no campo (Input.error), nao num alerta solto", () => {
  const codeInput = panel.slice(panel.indexOf('id="mfa-confirm-code"'), panel.indexOf("autoFocus={!resumable}"));
  assert.match(codeInput, /error=\{codeError\}/);
  const passwordInput = panel.slice(panel.indexOf('id="mfa-current-password"'), panel.indexOf('autoComplete="current-password"'));
  assert.match(passwordInput, /error=\{passwordError\}/);
  // senha invalida (401) e codigo invalido (MFA_FACTOR_INVALID) vao para o campo
  assert.match(panel, /startError instanceof ApiError && startError\.status === 401/);
  assert.match(panel, /setPasswordError\(message\)/);
  assert.match(panel, /serverCode === "MFA_FACTOR_INVALID"\) \{\s*setCodeError\(message\)/);
});

test("o QR code e desenhado da propria otpauthUri, sem sair para a rede", () => {
  assert.match(panel, /import\("qrcode-generator"\)/, "encoder carregado so no passo 1");
  assert.equal(typeof webPackage.dependencies["qrcode-generator"], "string");
  assert.match(panel, /code\.addData\(uri, "Byte"\)/);
  assert.match(panel, /<svg\s+className="mfa-qr-code"/);
  assert.match(panel, /aria-label=\{t\("settings\.mfa\.qrAlt"\)\}/);
  assert.doesNotMatch(panel, /<img/, "nada de imagem remota com a chave");
  assert.doesNotMatch(panel, /dangerouslySetInnerHTML/);
  assert.match(css, /\.mfa-qr-code \{/);
});

test("desativar diz as quatro consequencias, inclusive os aparelhos desconectados", () => {
  const dialog = panel.slice(panel.indexOf("{showDisable && ("));
  for (const key of [
    "disableConsequenceProtection",
    "disableConsequenceCodes",
    "disableConsequenceDevices",
    "disableConsequenceReauth",
  ]) {
    assert.match(dialog, new RegExp(`settings\\.mfa\\.${key}`));
  }
  assert.match(dialog, /footnote=\{t\("settings\.mfa\.disableFootnote"\)\}/);
  assert.match(dialog, /tone="danger"/);
  // a frase dos aparelhos fala de desconectar, nos dois idiomas
  assert.match(mfaBlock(ptBR), /disableConsequenceDevices:\s*"[^"]*desconectados/);
  assert.match(mfaBlock(enUS), /disableConsequenceDevices:\s*"[^"]*disconnected/);
});
