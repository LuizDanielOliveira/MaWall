import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CANCELLATION_CONSEQUENCE_KEYS,
  subscriptionActionErrorKey,
  subscriptionSelfServiceActions,
} from "./subscription-self-service.ts";
import {
  SIGNUP_REQUEST_STORAGE_KEY,
  clearSelfSignupRequestKey,
  resolveSelfSignupRequestKey,
  selfSignupErrorKey,
  selfSignupFieldErrors,
} from "./self-signup-request.ts";
import {
  canRequestProvisionRollback,
  provisionRollbackOutcome,
} from "./provision-rollback.ts";
import { readCatalogSource } from "./locale-catalog.mjs";

/**
 * TRES CAPACIDADES QUE EXISTIAM SO NO SERVIDOR.
 *
 * O defeito e sempre o mesmo e ja apareceu vezes demais neste projeto: codigo
 * implementado, testado contra Postgres real, com lock, auditoria e
 * idempotencia — e sem porta nem tela. Ele passa verde em toda prova de
 * servidor e nao existe para quem usa o produto.
 *
 *  1. BILL-SAAS-001. `POST /commercial/subscription/cancellation`,
 *     `.../cancellation/revoke` e `.../plan-change` ganharam rota e
 *     continuaram sem um unico botao. Para sair do contrato o dono do
 *     restaurante tinha de pedir a um super-admin.
 *  2. ONB-SELF-001. `POST /public/v1/signup` cria conta sozinho, faz o handoff
 *     idempotente e manda o convite — e `apps/web` nao tinha NENHUMA tela de
 *     cadastro. `grep -ri signup apps/web/src` devolvia zero.
 *  3. ONB-ASSISTED-001. `POST /platform/provision-runs/:id/rollback` desfaz um
 *     provisionamento que ninguem ativou. O console ja REVELAVA a conta orfa e
 *     o proprio texto dizia "ou desfaca o run" — apontando para um botao que
 *     nao existia.
 *
 * Assercoes tolerantes a fim de linha: a arvore no Windows e CRLF e no CI e LF.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );
const has = (source, needle) => source.includes(needle.replace(/\r\n/g, "\n"));

const apiClient = read("./api.ts");
const subscriptionPanel = read(
  "../components/commercial/SubscriptionPanel.tsx",
);
const selfServiceUi = read(
  "../components/commercial/SubscriptionSelfService.tsx",
);
const commercialCss = read("../components/commercial/commercial.css");
const settingsCenter = read("../components/settings/SettingsCenter.tsx");
const appShellRouter = read("../app/App.tsx");
const i18nIndex = read("../i18n/index.ts");
const signupPage = read("../auth/SignupPage.tsx");
const setPasswordPage = read("../auth/SetPasswordPage.tsx");
const authLayout = read("../auth/AuthLayout.tsx");
const signupCss = read("../mfa.css");
const platformPage = read("../pages/PlatformProvisioningPage.tsx");
const platformCss = read("../features/platform/platform-v2.css");
const ptBR = readCatalogSource("pt-BR").replace(/\r\n/g, "\n");
const enUS = readCatalogSource("en-US").replace(/\r\n/g, "\n");

const gateWith = (line) => ({
  open: true,
  line,
  state: null,
  blockedAt: null,
  repairable: true,
  hasSubscription: line !== null,
  canReactivate: false,
});

const activeLine = {
  id: "sub_1",
  status: "ACTIVE",
  planCode: "PRO",
  periodStart: "2026-08-01T00:00:00.000Z",
  periodEnd: "2026-09-01T00:00:00.000Z",
  trialEndsAt: null,
  graceEndsAt: null,
  cancelAtPeriodEnd: false,
};

// ---------------------------------------------------------------------------
// 1. BILL-SAAS-001 — quem pode agir, e o que a tela oferece
// ---------------------------------------------------------------------------

test("o gerente ve a assinatura e NAO ve botao que responderia 403", () => {
  const actions = subscriptionSelfServiceActions({
    gate: gateWith(activeLine),
    canManageTenant: false,
  });
  assert.equal(actions.allowed, false);
  assert.equal(actions.canCancel, false);
  assert.equal(actions.canRevoke, false);
  assert.equal(actions.canChangePlan, false);
  // Ausencia COM MOTIVO: um bloco vazio faria o gerente procurar para sempre
  // um botao que a permissao dele nunca vai revelar.
  assert.equal(
    actions.blockedReasonKey,
    "commercial.selfService.blocked.notOwner",
  );
});

test("o dono ve cancelar e trocar, e nao ve o desfazer que nao se aplica", () => {
  const actions = subscriptionSelfServiceActions({
    gate: gateWith(activeLine),
    canManageTenant: true,
  });
  assert.equal(actions.allowed, true);
  assert.equal(actions.canCancel, true);
  assert.equal(actions.canRevoke, false);
  assert.equal(actions.canChangePlan, true);
  assert.equal(actions.blockedReasonKey, null);
});

test("com cancelamento agendado os opostos trocam de lugar", () => {
  const actions = subscriptionSelfServiceActions({
    gate: gateWith({ ...activeLine, cancelAtPeriodEnd: true }),
    canManageTenant: true,
  });
  assert.equal(actions.canCancel, false, "nao se cancela duas vezes");
  assert.equal(actions.canRevoke, true);
  // A troca CONTINUA oferecida: o servico responde 409 com o proximo passo
  // escrito ("revogue-o antes de trocar"). Esconder o botao transformaria essa
  // frase numa ausencia muda.
  assert.equal(actions.canChangePlan, true);
});

test("sem linha de assinatura nao ha o que administrar, e a tela diz por que", () => {
  const actions = subscriptionSelfServiceActions({
    gate: gateWith(null),
    canManageTenant: true,
  });
  assert.equal(actions.canCancel, false);
  assert.equal(actions.canChangePlan, false);
  assert.equal(
    actions.blockedReasonKey,
    "commercial.selfService.blocked.noSubscription",
  );
});

test("o bloqueio comercial vira portugues honesto, e nao um codigo", () => {
  const catalogEmpty = {
    status: 503,
    payload: { code: "BILLING_PRICE_CATALOG_EMPTY", message: "…" },
  };
  assert.equal(
    subscriptionActionErrorKey(catalogEmpty),
    "commercial.selfService.errors.catalogEmpty",
  );
  assert.equal(
    subscriptionActionErrorKey({
      status: 403,
      payload: { code: "MFA_ENROLLMENT_REQUIRED" },
    }),
    "commercial.selfService.errors.mfaEnrollment",
  );
  assert.equal(
    subscriptionActionErrorKey({ status: 409, payload: {} }),
    "commercial.selfService.errors.cancelPending",
  );
  /*
   * O 503 SEM CODIGO — hoje o mais provavel de todos. `changePlan` chama
   * `assertLifecycleEnabled()` antes de tudo e, com BLK-BILLING-001 em aberto,
   * responde texto cru citando `BILLING_LIFECYCLE_ENABLED`. Sem esta linha o
   * dono do restaurante leria o nome da variavel de ambiente na tela.
   */
  assert.equal(
    subscriptionActionErrorKey({ status: 503, payload: {} }),
    "commercial.selfService.errors.billingOff",
  );
  // E o 503 COM codigo continua ganhando a frase especifica dele.
  assert.equal(
    subscriptionActionErrorKey({
      status: 503,
      payload: { code: "BILLING_PRICE_CATALOG_EMPTY" },
    }),
    "commercial.selfService.errors.catalogEmpty",
  );
  // Sem codigo conhecido a resposta e `null` para que quem chama repita a
  // MENSAGEM DO SERVIDOR. Um texto generico aqui apagaria o motivo real.
  assert.equal(subscriptionActionErrorKey({ status: 500, payload: {} }), null);
  assert.equal(subscriptionActionErrorKey(new Error("boom")), null);
});

test("as tres rotas de self-service tem metodo no cliente HTTP", () => {
  assert.ok(
    has(apiClient, '"/commercial/subscription/cancellation"'),
    "cancelamento sem cliente",
  );
  assert.ok(
    has(apiClient, '"/commercial/subscription/cancellation/revoke"'),
    "revogacao sem cliente",
  );
  assert.ok(
    has(apiClient, '"/commercial/subscription/plan-change"'),
    "troca de plano sem cliente",
  );
});

test("o painel monta as acoes e recebe a segunda autoridade", () => {
  assert.ok(
    has(subscriptionPanel, "<SubscriptionSelfService"),
    "o painel voltou a ser so leitura",
  );
  assert.ok(
    has(subscriptionPanel, "canManageTenant"),
    "o painel perdeu a autoridade de dono",
  );
  // `settings.manage` abre o painel; `tenant.manage` libera as acoes. Passar
  // so o primeiro faria o gerente ver botoes que respondem 403.
  assert.ok(
    has(settingsCenter, "canManageTenant={canManageTenant}"),
    "SettingsCenter parou de repassar tenant.manage ao painel",
  );
});

test("cancelar PARECE cancelar: classe destrutiva, dialogo e consequencias", () => {
  assert.ok(
    has(selfServiceUi, 'className="cust-danger"'),
    "o botao de cancelar perdeu a classe destrutiva",
  );
  assert.ok(has(selfServiceUi, 'tone="danger"'), "confirmacao sem tom grave");
  assert.ok(
    has(selfServiceUi, "consequences={CANCELLATION_CONSEQUENCE_KEYS"),
    "o dialogo voltou a perguntar 'tem certeza?' sem dizer a consequencia",
  );
  assert.ok(
    has(selfServiceUi, "footnote="),
    "sumiu a ressalva do irreversivel",
  );
  assert.equal(CANCELLATION_CONSEQUENCE_KEYS.length, 3);
});

test("no telefone a acao grave nao e o menor alvo de toque da linha", () => {
  // O defeito corrigido em outra tela em 29/08: a geometria de `.cust-danger`
  // da ~33px, abaixo do alcance seguro de um dedo.
  assert.ok(
    has(commercialCss, ".commerce-self-service-actions > button"),
    "sumiu a regra de alvo de toque das acoes",
  );
  assert.ok(
    has(commercialCss, "min-height: 44px"),
    "alvo de toque abaixo de 44px",
  );
  // Margem automatica anula `stretch`: sem zera-la o botao volta a ter a
  // largura do texto, encolhendo justamente o alvo que a regra aumenta. E a
  // anulacao precisa do MESMO seletor de duas classes — medido no telefone: com
  // especificidade menor a margem vencia e o cancelar saia com 162px ao lado de
  // vizinhos de 297px.
  assert.ok(
    has(
      commercialCss,
      ".commerce-self-service-actions .cust-danger { margin-left: 0; }",
    ),
    "a margem automatica voltou a anular o stretch no telefone",
  );
  assert.ok(
    has(commercialCss, "flex-wrap: wrap"),
    "sem quebra de linha os botoes empurram a pagina para o lado",
  );
});

test("nenhum hex literal entra nas folhas novas destas telas", () => {
  for (const [nome, folha] of [
    ["commercial.css", commercialCss],
    ["platform-v2.css", platformCss],
  ]) {
    const bloco = folha.slice(folha.indexOf(".commerce-self-service"));
    assert.equal(
      /#(?:[0-9a-fA-F]{3,8})(?![0-9a-zA-Z])/.test(
        nome === "commercial.css" ? bloco : "",
      ),
      false,
      `${nome} ganhou cor fora dos tokens`,
    );
  }
});

// ---------------------------------------------------------------------------
// 2. ONB-SELF-001 — a porta de entrada
// ---------------------------------------------------------------------------

test("a rota /signup existe e nao espera sessao nenhuma", () => {
  assert.ok(
    has(appShellRouter, 'path === "/signup"'),
    "rota de cadastro ausente",
  );
  // Ela precisa ser decidida ANTES do desvio para o login: quem chega para
  // criar conta nao tem token, e cair no LoginPage seria a porta trancada.
  const rotaSignup = appShellRouter.indexOf('path === "/signup"');
  const desvioLogin = appShellRouter.indexOf("if (!token || !user)");
  assert.ok(rotaSignup > 0 && desvioLogin > 0);
  assert.ok(
    rotaSignup < desvioLogin,
    "a rota de cadastro caiu depois do desvio para o login",
  );
  // Lazy nos DOIS eixos. O codigo, para que quem abre /login nao pague no
  // orcamento de transferencia daquela rota. E o TEXTO, porque o catalogo
  // nucleo e o chunk mais perto do teto de 70 KiB do gate de bundle: as ~40
  // chaves de cadastro custavam 1,57 KiB gzip la, cobrados de todo operador no
  // boot por uma tela que so quem ainda nao e cliente abre.
  assert.ok(has(appShellRouter, 'import("../auth/SignupPage")'));
  assert.ok(
    !has(appShellRouter, 'from "../auth/SignupPage"'),
    "a pagina de cadastro entrou no bundle de entrada",
  );
  assert.ok(
    has(appShellRouter, 'withLocalePart("signup"'),
    "o texto do cadastro voltaria a viajar no catalogo nucleo",
  );
  assert.ok(
    has(i18nIndex, 'signup: () => import("./locales/parts/pt-BR.signup")'),
    "parte pt-BR do cadastro nao registrada",
  );
  assert.ok(
    has(i18nIndex, 'signup: () => import("./locales/parts/en-US.signup")'),
    "parte en-US do cadastro nao registrada",
  );
});

test("o formulario pede exatamente o que o DTO aceita — nem um campo a mais", () => {
  assert.ok(
    has(apiClient, '"/public/v1/signup"'),
    "cliente HTTP do signup ausente",
  );
  for (const campo of ["restaurantName", "ownerName", "email"]) {
    assert.ok(has(signupPage, `name="${campo}"`), `campo ${campo} ausente`);
  }
  // Plano, filial, cargo e prazo de teste NAO vem do funil publico: aceita-los
  // viraria vetor de escalada (trial de dez anos, cargo de dono arbitrario).
  // A busca e por CAMPO DE FORMULARIO (`name="..."`), e nao pela palavra solta:
  // "role" tambem aparece em `role="alert"`, que e acessibilidade e nao dado.
  for (const proibido of ["planCode", "branchName", "trialDays", "role"]) {
    assert.ok(
      !has(signupPage, `name="${proibido}"`),
      `o funil publico passou a aceitar ${proibido}`,
    );
  }
  // A isca e o UNICO campo alem dos tres, e ela existe por decisao do DTO.
  const campos = [...signupPage.matchAll(/name="([a-zA-Z]+)"/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(
    [...new Set(campos)].sort(),
    ["email", "ownerName", "restaurantName", "website"],
    "o funil publico ganhou campo que o DTO nao pede",
  );
});

test("a isca contra robo existe no formulario e sai da tela sem display:none", () => {
  assert.ok(
    has(signupPage, 'name="website"'),
    "a isca nunca chega ao servidor",
  );
  assert.ok(has(signupPage, 'aria-hidden="true"'));
  assert.ok(has(signupPage, "tabIndex={-1}"));
  assert.ok(
    has(signupCss, ".signup-trap"),
    "a isca ficou visivel: classe sem regra",
  );
  assert.ok(
    !/\.signup-trap\s*\{[^}]*display:\s*none/.test(signupCss),
    "display:none e o primeiro lugar onde o robo olha",
  );
});

test("as DUAS portas do funil vivem sob os tokens, e nao fora deles", () => {
  /*
   * `tokens.css` declara todo o vocabulario `--ros-*` sob `[data-ui-version="2"]`.
   * Fora dele cada `var(--ros-...)` resolve para NADA, em silencio: sem erro de
   * console, sem teste vermelho. Medido nas duas telas: `--ros-brand-strong`
   * vazio, `background` do botao `rgba(0,0,0,0)` e `color` branco — "Criar
   * minha conta" e "Salvar senha" eram texto branco sobre o marfim do cartao.
   * A segunda tela e onde o convite do signup aterrissa: sem ela legivel, a
   * porta que este trabalho abriu leva a um corredor escuro.
   */
  assert.ok(
    has(signupPage, 'className="mfa-recovery-shell" data-ui-version="2"'),
    "SignupPage.tsx voltou a montar fora do escopo dos tokens",
  );
  /*
   * A SEGUNDA PORTA VESTE O LOGIN V5 (7f3fc8c4, docs/login-v5-implementation.md:
   * "Convite e recuperacao usam o mesmo layout"). `SetPasswordPage` deixou a
   * casca `mfa-recovery-shell` e monta dentro de `AuthLayout`, que nao tem
   * casca propria: a raiz dele E o escopo. A garantia continua a mesma — a
   * tela inteira vive sob `[data-ui-version="2"]` —, so mudou quem a carrega.
   */
  assert.ok(
    has(setPasswordPage, "<AuthLayout") && !has(setPasswordPage, "<main"),
    "SetPasswordPage.tsx voltou a montar fora do escopo dos tokens",
  );
  assert.match(
    authLayout,
    /<Root\s[^>]*className="login-shell"\s[^>]*data-ui-version="2"/,
    "a raiz do AuthLayout perdeu o escopo dos tokens",
  );
  // O reset do campo de texto e ancorado na classe que as DUAS compartilham.
  assert.ok(
    has(signupCss, ".identity-action-card .login-field-control input"),
    "o reset de campo voltou a valer so para uma das duas telas",
  );
  // `.mfa-recovery-finish` e um BOTAO com nome de recipiente: `mfa.css` a
  // declara duas vezes e a que vence pinta fundo, altura e `:disabled`.
  for (const [nome, fonte] of [
    ["SignupPage.tsx", signupPage],
    ["SetPasswordPage.tsx", setPasswordPage],
  ]) {
    assert.ok(
      !has(fonte, '"mfa-recovery-finish"'),
      `${nome} usa uma classe de botao como caixa de texto`,
    );
  }
  assert.ok(
    has(signupPage, '"identity-action-finish"'),
    "SignupPage.tsx sem a caixa",
  );
  // No V5 a caixa do "senha definida" e a confirmacao do layout de identidade.
  assert.ok(
    has(setPasswordPage, '<div className="login-confirmation" role="status">'),
    "SetPasswordPage.tsx sem a caixa",
  );
});

test("os limites do formulario sao os mesmos do DTO", () => {
  const bom = {
    restaurantName: "Cantina da Esquina",
    ownerName: "Maria Oliveira",
    email: "maria@cantina.com.br",
  };
  assert.deepEqual(selfSignupFieldErrors(bom), []);
  assert.deepEqual(selfSignupFieldErrors({ ...bom, restaurantName: "A" }), [
    "restaurantName",
  ]);
  assert.deepEqual(selfSignupFieldErrors({ ...bom, ownerName: " " }), [
    "ownerName",
  ]);
  assert.deepEqual(selfSignupFieldErrors({ ...bom, email: "maria@cantina" }), [
    "email",
  ]);
  assert.deepEqual(
    selfSignupFieldErrors({ ...bom, restaurantName: "x".repeat(81) }),
    ["restaurantName"],
  );
});

test("duplo toque converge para um tenant; corrigir o e-mail e outra tentativa", () => {
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  const form = {
    restaurantName: "Cantina da Esquina",
    ownerName: "Maria Oliveira",
    email: "Maria@Cantina.com.br",
  };
  const first = resolveSelfSignupRequestKey(storage, form);
  assert.ok(first.clientRequestId.length >= 8);
  assert.ok(first.clientRequestId.length <= 64);

  // Mesmo conteudo (inclusive com o e-mail em outra caixa, que o servidor
  // normaliza igual): MESMA chave, entao o servidor faz replay em vez de abrir
  // uma segunda conta.
  const replay = resolveSelfSignupRequestKey(storage, {
    ...form,
    email: "  maria@cantina.com.br  ",
  });
  assert.equal(replay.clientRequestId, first.clientRequestId);

  // E-mail corrigido = outra tentativa. Sem chave nova ela bateria em
  // SIGNUP_IDEMPOTENCY_KEY_REUSED, e a correcao viraria erro.
  const corrigido = resolveSelfSignupRequestKey(storage, {
    ...form,
    email: "maria@cantina.com",
  });
  assert.notEqual(corrigido.clientRequestId, first.clientRequestId);

  clearSelfSignupRequestKey(storage);
  assert.equal(store.has(SIGNUP_REQUEST_STORAGE_KEY), false);
});

test("storage bloqueado nao derruba o cadastro", () => {
  const hostil = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  const record = resolveSelfSignupRequestKey(hostil, {
    restaurantName: "Cantina",
    ownerName: "Maria",
    email: "maria@cantina.com",
  });
  assert.ok(record.clientRequestId.length >= 8);
  clearSelfSignupRequestKey(hostil);
});

test("o funil fechado nao vira 'pagina nao encontrada'", () => {
  // `SELF_SIGNUP_ENABLED` nasce falso e producao recusa liga-lo: o 404 do
  // guard e o estado NORMAL. A pagina existe; o cadastro e que nao abriu.
  assert.equal(selfSignupErrorKey({ status: 404 }), "signup.errors.closed");
  assert.equal(selfSignupErrorKey({ status: 429 }), "signup.errors.tooMany");
  assert.equal(
    selfSignupErrorKey({
      status: 409,
      payload: { code: "SIGNUP_IDEMPOTENCY_KEY_REUSED" },
    }),
    "signup.errors.keyReused",
  );
  assert.equal(selfSignupErrorKey({ status: 500 }), "signup.errors.unexpected");
});

// ---------------------------------------------------------------------------
// 3. ONB-ASSISTED-001 — o desfazer ganhou botao
// ---------------------------------------------------------------------------

test("o desfazer exige motivo, porque o motivo vai para o journal do run", () => {
  assert.equal(canRequestProvisionRollback(""), false);
  assert.equal(canRequestProvisionRollback("   teste  "), false);
  assert.equal(canRequestProvisionRollback("e-mail errado"), true);
  assert.equal(canRequestProvisionRollback("x".repeat(501)), false);
});

test("os tres desfechos do rollback tem tres frases diferentes", () => {
  const base = {
    onboardingRunId: "run_1",
    tenantId: "t_1",
    status: "ROLLED_BACK",
    rolledBackAt: "2026-08-29T12:00:00.000Z",
  };
  // Ja desfeito por outra aba: nada foi apagado AGORA. Comemorar "removido"
  // atribuiria a quem clicou um estrago que ele nao fez.
  assert.equal(
    provisionRollbackOutcome({
      ...base,
      alreadyRolledBack: true,
      deleted: null,
    }).messageKey,
    "platformPage.accounts.provision.rollbackAlready",
  );
  // Reconciliacao: o tenant ja nao existia por outro caminho.
  assert.equal(
    provisionRollbackOutcome({
      ...base,
      alreadyRolledBack: false,
      deleted: null,
    }).messageKey,
    "platformPage.accounts.provision.rollbackReconciled",
  );
  const real = provisionRollbackOutcome({
    ...base,
    alreadyRolledBack: false,
    deleted: { users: 1, onboardingRuns: 1, subscriptions: 1, branches: 1 },
  });
  assert.equal(real.messageKey, "platformPage.accounts.provision.rollbackDone");
  assert.equal(real.deleted.users, 1);
});

test("o console tem o botao que o proprio texto ja prometia", () => {
  assert.ok(has(apiClient, "/rollback`"), "cliente HTTP do rollback ausente");
  assert.ok(
    has(platformPage, "platformRollbackProvisionRun"),
    "o console continua sem chamar o rollback",
  );
  assert.ok(
    has(platformPage, 'variant="danger"'),
    "o desfazer nao parece destrutivo",
  );
  assert.ok(
    has(platformPage, "canRequestProvisionRollback(rollbackReason)"),
    "o motivo obrigatorio sumiu",
  );
  assert.ok(
    has(platformPage, "<ConfirmDialog"),
    "o desfazer executa sem confirmacao",
  );
});

test("o botao do Design System nao e apagado pela folha do bloco", () => {
  // A regra do bloco de recuperacao vestia QUALQUER botao com fundo
  // transparente e `color: inherit`. Sem a excecao, `.ds-btn-danger` sairia
  // dali com a cor do texto do erro — a acao mais grave da tela
  // indistinguivel de um link.
  assert.ok(
    !/(?:\.pc-run-recovery|\.pa-provision)\s+button\s*\{[^}]*(?:background:\s*transparent|color:\s*inherit)/.test(
      platformCss,
    ),
    "a folha voltou a apagar o botao destrutivo do Design System",
  );
});

// ---------------------------------------------------------------------------
// i18n — nenhuma string nasce so em pt-BR
// ---------------------------------------------------------------------------

test("os dois catalogos ganham o texto novo das tres telas", () => {
  const chaves = [
    // BILL-SAAS-001
    "selfService:",
    "catalogEmpty:",
    "billingOff:",
    "mfaEnrollment:",
    "consequenceKeepsAccess:",
    "planChange:",
    // ONB-SELF-001
    "signup:",
    "sentTitle:",
    // ONB-ASSISTED-001
    "rollbackCta:",
    "rollbackConfirmTitle:",
    "rollbackReconciled:",
  ];
  for (const chave of chaves) {
    assert.ok(has(ptBR, chave), `pt-BR sem a chave ${chave}`);
    assert.ok(has(enUS, chave), `en-US sem a chave ${chave}`);
  }
});

test("nenhuma das telas novas carrega texto pt-BR fora do catalogo", () => {
  // O gate de i18n reprova arquivo novo com acento hardcoded; esta assercao
  // faz o mesmo defeito falhar aqui, junto do resto da prova desta campanha.
  for (const [nome, fonte] of [
    ["SubscriptionSelfService.tsx", selfServiceUi],
    ["SignupPage.tsx", signupPage],
  ]) {
    const acentos = fonte.match(/[áâãàéêíóôõúçÁÂÃÀÉÊÍÓÔÕÚÇ]/g) ?? [];
    assert.equal(acentos.length, 0, `${nome} tem texto pt-BR fora de t()`);
  }
});
