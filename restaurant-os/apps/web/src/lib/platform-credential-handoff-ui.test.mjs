import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { provisionFormFingerprint } from "./provision-run-key.ts";

/**
 * A ENTREGA DA CREDENCIAL, DAS DUAS PONTAS — e o laco que ela precisa fechar.
 *
 * A dor original do dono foi dita em uma frase: "eu crio uma conta, nao crio
 * com senha, e nem posso trocar na hora". O servidor resolveu as duas metades
 * em 29/08/2026 (`ownerPassword` no provisionamento e
 * `POST /platform/users/:id/password`), e as duas metades tem o MESMO modo de
 * falhar do lado da tela: existir no servidor e nao ter campo, ou ter campo e
 * mentir sobre o que aconteceu.
 *
 * Este contrato cobra os tres pontos onde a mentira seria facil:
 *
 *  1. A senha inicial NAO pode entrar na chave de idempotencia do run. Se
 *     entrar, corrigir a senha digitada vira uma CONTA DUPLICADA — e o defeito
 *     so aparece em producao, com um cliente real de dono.
 *  2. Vazia tem de virar ausencia, nunca `""`. O DTO valida `@MinLength(8)`
 *     quando o campo existe: uma string vazia seria RECUSADA em vez de cair no
 *     caminho do convite, ou seja, ligar o campo quebraria quem nao o usa.
 *  3. O recibo so pode anunciar a senha quando ESTA chamada a gravou. Num
 *     replay o servidor devolve o tenant original e ignora a senha enviada;
 *     anunciar ali mandaria o operador ditar de viva-voz uma credencial que
 *     nao existe.
 *
 * E fecha com a trava de troca pendente: sem ela, a caixa "exigir troca no
 * primeiro acesso" e um enfeite — o titular entra, trabalha, e perde o acesso
 * em 72 horas sem nenhuma tela ter dito uma palavra.
 *
 * Assercoes tolerantes a fim de linha: a arvore no Windows e CRLF, o CI e LF.
 */

const read = async (relative) =>
  (await readFile(new URL(relative, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );

const [page, app, gate, apiClient, ptBR, enUS, ptPlatform, enPlatform] =
  await Promise.all([
    read("../pages/PlatformProvisioningPage.tsx"),
    read("../app/App.tsx"),
    read("../auth/MustChangePasswordGate.tsx"),
    read("./api.ts"),
    read("../i18n/locales/pt-BR.ts"),
    read("../i18n/locales/en-US.ts"),
    read("../i18n/locales/parts/pt-BR.platform.ts"),
    read("../i18n/locales/parts/en-US.platform.ts"),
  ]);

test("a senha inicial nao muda a chave do run — senao corrigir a senha duplica a conta", () => {
  const base = {
    name: "Bar do Ze",
    ownerName: "Maria Souza",
    ownerEmail: "Maria@Aurora.com.BR",
    branchName: "Matriz",
  };

  // O defeito reproduzido: se a impressao digital lesse a senha, estes dois
  // formularios teriam identidades diferentes e o segundo POST criaria uma
  // segunda conta em vez de reaproveitar o run.
  assert.equal(
    provisionFormFingerprint({ ...base, ownerPassword: "frase-longa-1" }),
    provisionFormFingerprint({ ...base, ownerPassword: "frase-longa-2" }),
    "a senha entrou na impressao digital do run",
  );
  assert.equal(
    provisionFormFingerprint({ ...base, ownerPassword: "" }),
    provisionFormFingerprint(base),
    "ausencia e presenca vazia precisam ser a mesma identidade",
  );

  // E corrigir um campo que o servidor NORMALIZA continua gerando chave nova.
  assert.notEqual(
    provisionFormFingerprint(base),
    provisionFormFingerprint({ ...base, ownerEmail: "outro@aurora.com.br" }),
    "trocar o e-mail tem de ser uma tentativa nova",
  );
});

test("senha vazia vira AUSENCIA no corpo, nunca string vazia", () => {
  assert.match(
    page,
    /const initialPassword = ownerPasswordOpen \? form\.ownerPassword\.trim\(\) : "";/,
    "o console precisa normalizar antes de decidir",
  );
  assert.match(
    page,
    /\.\.\.\(initialPassword\s*\n?\s*\?\s*\{\s*\n?\s*ownerPassword: initialPassword,/,
    'o campo so pode existir no corpo quando ha senha: `""` seria recusado pelo @MinLength(8)',
  );
  assert.ok(
    !/ownerPassword: form\.ownerPassword,/.test(page),
    "mandar o valor cru reintroduz a string vazia no corpo",
  );
  // O cliente HTTP declara os dois campos como opcionais.
  assert.match(apiClient, /ownerPassword\?: string;/);
  assert.match(apiClient, /ownerPasswordRequireChange\?: boolean;/);
});

test("o recibo so anuncia a senha quando ESTA chamada a gravou", () => {
  assert.match(
    page,
    /passwordSet: hadPassword && !result\.replayed,/,
    "num replay a senha enviada e ignorada pelo servidor",
  );
  // E o texto do recibo distingue provisoria de permanente pelo que foi
  // ENVIADO, nao pelo estado atual do formulario (que ja foi limpo).
  assert.match(page, /provisional = form\.ownerPasswordRequireChange/);
  assert.match(
    page,
    /created\.passwordProvisional\s*\n?\s*\? "platformPage\.accounts\.provision\.passwordSetProvisional"/,
  );

  assert.ok(ptPlatform.includes("Senha definida como provisória"));
  assert.ok(enPlatform.includes("Password set as provisional"));
});

test("a senha do dono passa pela MESMA regua da tela de ativacao", () => {
  assert.match(page, /import \{ evaluatePassword \}/);
  assert.match(
    page,
    /const ownerPasswordEvaluation = evaluatePassword\(form\.ownerPassword, \{\s*privileged: true/,
    "o dono e conta privilegiada: a regua tem de ser a privilegiada",
  );
  // Opcional de verdade: vazia nao bloqueia o envio.
  assert.match(
    page,
    /form\.ownerPassword\.trim\(\)\.length\s*===\s*0\s*\|\|\s*ownerPasswordEvaluation\.canSubmit/,
    "exigir senha quebraria o caminho do convite, que continua sendo o padrao",
  );
});

test("a troca pendente para a navegacao, e para logo depois de autenticar", () => {
  assert.match(apiClient, /mustChangePassword\?: boolean;/);

  const loginIndex = app.indexOf("return <LoginPage />;");
  const gateIndex = app.indexOf("<MustChangePasswordGate />");
  const viewportIndex = app.indexOf("if (!access.allowed)");
  const platformIndex = app.indexOf("loader={loadPlatformAccountsPage}");

  assert.ok(gateIndex > loginIndex, "so faz sentido depois de haver sessao");
  assert.ok(
    gateIndex < viewportIndex,
    "a pendencia nao depende de largura de tela: precisa vir antes da trava",
  );
  assert.ok(
    gateIndex < platformIndex,
    "nenhuma superficie pode montar por cima da troca pendente",
  );

  // `=== true` e nao truthy: backend antigo manda `undefined` e a ausencia do
  // campo nao pode trancar a operacao inteira.
  assert.match(
    app,
    /user\.mustChangePassword === true && !user\.supportSession/,
    "leitura truthy trancaria a operacao por um campo ausente, e prenderia o operador em sessao de suporte",
  );
});

test("a trava tem saida e nao promete e-mail que pode nao ter saido", async () => {
  const recovery = await read("../auth/use-password-recovery.ts");
  assert.match(gate, /recovery\.request\(user\.email\)/);
  assert.match(recovery, /api\.requestPasswordReset\(email\)/);
  assert.match(recovery, /if \(!result\.accepted\)/);
  assert.match(gate, /onClick=\{logout\}/, "a trava nao pode virar armadilha");
  assert.match(gate, /role="alert"/, "falha de pedido precisa ser anunciada");
  assert.ok(
    !/api\.(setPassword|changeOwnPassword|updateMyPassword)/.test(gate),
    "nao existe rota autenticada de troca da propria senha: inventar uma daria 404",
  );

  // O prazo e o motivo da tela existir: ele precisa estar escrito.
  assert.ok(ptBR.includes("Esta senha vence em 72 horas"));
  assert.ok(enUS.includes("This password expires in 72 hours"));
  // E a resposta uniforme e dita como tal — "se estiver ativo", nao "enviamos".
  assert.ok(ptBR.includes("Se {{email}} estiver ativo"));
  assert.ok(enUS.includes("If {{email}} is active"));
});
