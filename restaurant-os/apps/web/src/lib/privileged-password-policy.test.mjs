import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import {
  evaluatePassword,
  isGuessablePattern,
  isPrivilegedPasswordRejection,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PRIVILEGED_COMFORT_LENGTH,
  PRIVILEGED_MIN_WORDS,
  PRIVILEGED_REJECTION_CODE,
} from "./privileged-password-policy.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const setPasswordSource = read("../auth/SetPasswordPage.tsx");
const serverPolicySource = read(
  "../../../../services/api/src/auth/password-policy.ts",
);
const identityServiceSource = read(
  "../../../../services/api/src/auth/identity-action.service.ts",
);

/*
 * O incidente: o dono do tenant recem-provisionado abriu o convite, leu
 * "Use pelo menos 8 caracteres", digitou 8 e tomou 400 duas vezes. O servidor
 * cobrava zxcvbn >= 3 para cargo privilegiado e a tela nunca disse isso.
 * Estes testes existem para que a tela e o servidor nao voltem a prometer
 * politicas diferentes — e para que a tela nao passe a mentir do outro lado,
 * prometendo aprovacao que so o servidor pode dar.
 */

test("a regra DURA e a unica que barra o submit", () => {
  assert.equal(evaluatePassword("1234567", { privileged: true }).canSubmit, false);
  // Fraca para o estimador, mas com 8 caracteres: o cliente NAO barra. Quem
  // recusa e o servidor, com a mensagem que diz o que falta.
  const fraca = evaluatePassword("admin123", { privileged: true });
  assert.equal(fraca.canSubmit, true);
  assert.equal(fraca.level, "risky");
  assert.equal(
    evaluatePassword("x".repeat(PASSWORD_MAX_LENGTH + 1), {}).canSubmit,
    false,
  );
  assert.equal(
    evaluatePassword("x".repeat(PASSWORD_MIN_LENGTH), {}).canSubmit,
    true,
  );
});

test("convite de cargo privilegiado mostra os requisitos REAIS, nao so o tamanho", () => {
  const avaliacao = evaluatePassword("", { privileged: true });
  const ids = avaliacao.checks.map((check) => check.id);
  assert.deepEqual(ids, ["length", "phrase", "noPattern", "noIdentity"]);
  assert.equal(avaliacao.level, "empty");
  assert.equal(avaliacao.filledSteps, 0);

  // Conta comum: 8..128 e TUDO o que este endpoint cobra. Inventar exigencia
  // seria o erro simetrico.
  assert.deepEqual(
    evaluatePassword("segredo1", {}).checks.map((check) => check.id),
    ["length"],
  );
});

test("o item que a tela NAO consegue verificar aparece como tal", () => {
  // A tela recebe um token opaco: nao conhece o e-mail nem o nome da conta, e
  // o servidor penaliza os dois. "MET" aqui seria uma promessa falsa.
  const identidade = evaluatePassword("tulipa vapor canoa 89", {
    privileged: true,
  }).checks.find((check) => check.id === "noIdentity");
  assert.equal(identidade.status, "UNVERIFIABLE");
});

test("o medidor nunca enche para senha que o servidor recusaria", () => {
  const casos = [
    ["admin123", "risky"],
    ["12345678", "risky"],
    ["aaaaaaaaaa", "risky"],
    ["senha1234", "risky"],
    ["Quaresma7", "uncertain"],
    ["tulipa-vapor-89-canoa", "likelyStrong"],
    ["Correto Cavalo Bateria Grampo 7", "likelyStrong"],
  ];
  for (const [senha, esperado] of casos) {
    assert.equal(
      evaluatePassword(senha, { privileged: true }).level,
      esperado,
      senha,
    );
  }
  assert.equal(
    evaluatePassword("tulipa-vapor-89-canoa", { privileged: true }).filledSteps,
    3,
  );
  assert.equal(
    evaluatePassword("admin123", { privileged: true }).filledSteps,
    1,
  );
});

test("padrao adivinhavel so acusa quando da para afirmar", () => {
  assert.equal(isGuessablePattern("qwerty12"), true);
  assert.equal(isGuessablePattern("aaaa1111"), true);
  assert.equal(isGuessablePattern("98765432"), true);
  // "senha" existe dentro da frase, mas nao a domina — acusar seria assustar
  // sem base, e o veredito e do servidor.
  assert.equal(isGuessablePattern("a senha do porao verde amanhece"), false);
  assert.equal(isGuessablePattern(""), false);
});

test("a tela reconhece a recusa pelo CODIGO do corpo, nunca pela frase", () => {
  assert.equal(
    isPrivilegedPasswordRejection({
      payload: { code: PRIVILEGED_REJECTION_CODE },
    }),
    true,
  );
  assert.equal(
    isPrivilegedPasswordRejection({ payload: { message: "Senha fraca" } }),
    false,
  );
  assert.equal(isPrivilegedPasswordRejection(new Error("falhou")), false);
  assert.equal(isPrivilegedPasswordRejection(null), false);
});

test("cliente e servidor citam os MESMOS numeros da politica", () => {
  assert.match(
    serverPolicySource,
    new RegExp(`PRIVILEGED_MIN_WORDS = ${PRIVILEGED_MIN_WORDS}\\b`),
  );
  assert.match(
    serverPolicySource,
    new RegExp(`PRIVILEGED_COMFORT_LENGTH = ${PRIVILEGED_COMFORT_LENGTH}\\b`),
  );
  assert.match(
    serverPolicySource,
    new RegExp(`PRIVILEGED_PASSWORD_CODE = '${PRIVILEGED_REJECTION_CODE}'`),
  );
});

test("a mensagem do servidor diz o que falta, e nao apenas 'senha fraca'", () => {
  // Nota apurada + minimo exigido + lista executavel dentro da propria frase:
  // quem usa curl ou outro cliente recebe a mesma verdade que a tela mostra.
  assert.match(serverPolicySource, /força \$\{result\.score\} de 4/);
  assert.match(serverPolicySource, /mínimo é \$\{MIN_PRIVILEGED_SCORE\}/);
  assert.match(
    serverPolicySource,
    /PRIVILEGED_PASSWORD_REQUIREMENTS\.join\(' '\)/,
  );
  assert.match(
    identityServiceSource,
    /throw new BadRequestException\(\{[\s\S]{0,200}code: verdict\.code[\s\S]{0,200}requirements: verdict\.requirements/,
  );
  // A recusa nao pode queimar o convite: o token so e consumido depois.
  const complete =
    identityServiceSource.match(
      /private async completeWithinSystemScope[\s\S]*?\n {2}\}/,
    )?.[0] ?? "";
  assert.notEqual(complete, "", "corpo de completeWithinSystemScope");
  assert.ok(
    complete.indexOf("privilegedPasswordVerdict") <
      complete.indexOf("data: { consumedAt: now }"),
    "a politica de senha roda ANTES de consumir o token",
  );
});

test("a tela de ativacao renderiza a politica antes do submit", () => {
  assert.match(setPasswordSource, /evaluatePassword\(password, \{ privileged \}\)/);
  assert.match(setPasswordSource, /const privileged = invite \|\| serverDemandsStrong/);
  assert.match(setPasswordSource, /isPrivilegedPasswordRejection\(cause\)/);
  assert.match(setPasswordSource, /id="identity-password-policy"/);
  assert.match(setPasswordSource, /aria-describedby="identity-password-policy"/);
  // Guia NAO barra envio: o unico bloqueio do cliente e a regra dura.
  assert.match(setPasswordSource, /if \(!evaluation\.canSubmit\)/);
  assert.doesNotMatch(setPasswordSource, /disabled=\{[^}]*evaluation\.level/);
});

test("a ativacao compartilha a casca que declara todas as cores do formulario", () => {
  // A tela reusa as classes do formulario de login, mas nao nasce dentro de
  // `.login-shell` — onde essas variaveis sao declaradas. Faltando uma, o
  // `var()` fica invalido: era assim que `.login-submit` renderizava com fundo
  // transparente e texto branco (botao "Salvar senha" invisivel) na tela do
  // incidente. Este teste falha se `login.css` passar a consumir uma variavel
  // nova sem que `.identity-action-card` a declare.
  const loginCss = read("../login.css");
  const layout = read("../auth/AuthLayout.tsx");
  assert.match(setPasswordSource, /<AuthLayout/);
  assert.match(layout, /data-ui-version="2"/);
  const reusedClasses = [
    "login-access-form",
    "login-field-group",
    "login-field-control",
    "login-eye",
    "login-message",
    "login-submit",
  ];
  const declared = new Set(
    (
      loginCss
        .match(/\.login-shell \{[\s\S]*?\n\}/)?.[0]
        ?.match(/--auth-[a-z-]+(?=:)/g) ?? []
    ).map((name) => name),
  );
  assert.ok(declared.size > 0, "paleta da casca nao encontrada");

  const consumed = new Set();
  for (const bloco of loginCss.split(/\n(?=\.)/)) {
    const seletor = bloco.slice(0, bloco.indexOf("{"));
    if (!reusedClasses.some((name) => seletor.includes(`.${name}`))) continue;
    for (const usada of bloco.match(/var\(\s*(--auth-[a-z-]+)/g) ?? []) {
      consumed.add(usada.replace(/var\(\s*/, ""));
    }
  }
  assert.ok(consumed.size > 0, "nenhuma cor da casca consumida");
  for (const variavel of consumed) {
    assert.ok(declared.has(variavel), `.identity-action-card sem ${variavel}`);
  }
});

test("os dois catalogos traduzem cada requisito e cada nivel do medidor", () => {
  const niveis = [
    "empty",
    "short",
    "long",
    "risky",
    "uncertain",
    "likelyStrong",
    "ok",
  ];
  const requisitos = [
    "length",
    "phrase",
    "noPattern",
    "noIdentity",
    "privilegedIntro",
    "standardIntro",
    "serverNote",
  ];
  for (const catalogo of ["pt-BR", "en-US"]) {
    const fonte = read(`../i18n/locales/${catalogo}.ts`);
    const bloco = fonte.match(/accountAction: \{[\s\S]*?\n {4}\},/)?.[0] ?? "";
    assert.notEqual(bloco, "", `${catalogo} sem bloco accountAction`);
    for (const chave of requisitos) {
      assert.match(bloco, new RegExp(`\\b${chave}:`), `${catalogo}: ${chave}`);
    }
    for (const nivel of niveis) {
      assert.match(bloco, new RegExp(`\\b${nivel}:`), `${catalogo}: ${nivel}`);
    }
    for (const status of ["MET", "UNMET", "UNVERIFIABLE"]) {
      assert.match(bloco, new RegExp(`\\b${status}:`), `${catalogo}: ${status}`);
    }
    // O texto antigo prometia so o tamanho — foi ele que produziu o 400.
    assert.doesNotMatch(bloco, /passwordMin: "Use pelo menos 8/);
    assert.doesNotMatch(bloco, /passwordMin: "Use at least 8/);
    assert.match(bloco, /passwordMin: "[^"]*\{\{min\}\}/);
  }
});
