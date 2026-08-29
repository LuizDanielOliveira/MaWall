import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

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

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const admin = read("../components/admin/AdminCenter.tsx");
const flags = read("../components/admin/FeatureFlagsPanel.tsx");
// O catalogo virou nucleo + partes por rota: ler so o nucleo daria falso
// negativo em toda chave que mudasse de arquivo.
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

/**
 * A TELA DE USUARIOS E CARGOS NAO PODE AFIRMAR O QUE NAO LEU.
 *
 * Todo achado desta area era da mesma familia: leitura que falha caindo no
 * ramo de lista vazia e virando afirmacao categorica sobre a conta. Estas
 * asserções sao de FONTE porque o defeito e de forma do codigo (a ordem das
 * guardas, o `?? []` alimentando um consumidor, o `checked` que ignora o dado),
 * e e exatamente isso que uma proxima edicao reintroduz sem perceber.
 */

test("cargo protegido desenha a permissao que TEM, nao a que se presume", () => {
  // O defeito: `checked={role.protected || selected.has(perm.id)}` afirmava que
  // o dono tinha toda chave enquanto a rota respondia 403 — e o cargo protegido
  // e justamente o que a tela nao deixa corrigir.
  assert.ok(
    !/checked=\{role\.protected \|\|/.test(admin),
    "a caixinha do cargo protegido voltou a ignorar role.permissionIds",
  );
  assert.ok(
    admin.includes("checked={selected.has(perm.id)}"),
    "a matriz de permissoes precisa ler o conjunto do cargo",
  );
  // O clique continua bloqueado: a mudanca e de verdade, nao de autoridade.
  assert.ok(admin.includes("disabled={!editable}"));
});

test("erro de leitura tem ramo proprio ANTES do teste de vazio, nos quatro paineis", () => {
  for (const marker of [
    "usersQuery.isError",
    "rolesQuery.isError",
    "detailQuery.isError",
    "permsQuery.isError",
  ]) {
    assert.ok(admin.includes(marker), `sem ramo de erro: ${marker}`);
  }

  // Ordem: em react-query v5, depois do retry estourar `isLoading` volta a
  // false com `isError` true. Testar carregando primeiro devolveria o erro
  // para o ramo de vazio, que e o defeito original.
  for (const [errorMarker, pendingMarker] of [
    ["usersQuery.isError ?", "usersQuery.isPending ?"],
    ["rolesQuery.isError ?", "rolesQuery.isPending ?"],
  ]) {
    const errorAt = admin.indexOf(errorMarker);
    const pendingAt = admin.indexOf(pendingMarker);
    assert.ok(errorAt >= 0 && pendingAt >= 0, `${errorMarker} / ${pendingMarker}`);
    assert.ok(
      errorAt < pendingAt,
      `${errorMarker} precisa ser testado antes de ${pendingMarker}`,
    );
  }
});

test("todo estado de erro carrega motivo traduzido e uma saida", () => {
  assert.ok(admin.includes('role="alert"'));
  assert.ok(admin.includes("errorMessage(usersQuery.error)"));
  assert.ok(admin.includes("errorMessage(rolesQuery.error)"));
  assert.ok(admin.includes("void usersQuery.refetch()"));
  assert.ok(admin.includes("void rolesQuery.refetch()"));
  assert.ok(admin.includes("void detailQuery.refetch()"));
});

test("lista vazia com leitura OK nao afirma 'nada cadastrado'", () => {
  // Todo tenant nasce com o dono e com os cargos do molde: vazio aqui e sempre
  // uma leitura que nao bate com o sistema.
  assert.ok(
    !admin.includes('t("admin.users.empty")'),
    "a frase 'Nenhum usuario cadastrado' voltou ao ramo de vazio",
  );
  assert.ok(admin.includes('t("admin.users.unexpectedEmpty")'));
  assert.ok(admin.includes('t("admin.roles.unexpectedEmpty")'));
  // Contador tambem nao afirma numero sem leitura boa.
  assert.ok(admin.includes("usersQuery.isSuccess"));
  assert.ok(admin.includes("rolesQuery.isSuccess"));
});

test("catalogo de cargos indisponivel nunca vira 'esta pessoa nao tem cargo'", () => {
  // A aba abre com `user.view`, mas GET /roles exige `role.view`: o 403 caia no
  // `?? []` e a matriz vazia dizia que a pessoa nao tem cargo nenhum.
  assert.ok(admin.includes("enabled: canViewRoles"));
  assert.ok(
    admin.includes("const rolesUnavailable = !canViewRoles || rolesQuery.isError"),
    "o booleano unico que separa sucesso-vazio de indisponivel sumiu",
  );
  assert.ok(admin.includes("rolesUnavailable={rolesUnavailable}"));
  assert.ok(admin.includes('t("admin.users.rolesNeedRoleView")'));
  assert.ok(admin.includes('t("admin.users.rolesLoadError")'));
  // Criar exige ao menos um cargo no backend: sem catalogo, bloqueio explicito
  // em vez de um botao que nunca funciona. E o motivo tem de ser o certo —
  // "recarregue os cargos" nao ajuda quem nao tem `role.view`.
  assert.ok(admin.includes('t("admin.users.createNeedsRoles")'));
  assert.ok(admin.includes('t("admin.users.createNeedsRoleView")'));
  assert.ok(admin.includes("const createBlockReason = canViewRoles"));
});

test("as regras de identidade e de piso sao ditas antes do submit", () => {
  assert.ok(admin.includes("const isSelf = me?.id === user.id"));
  // Troca do proprio cargo: o servidor recusa com 403; a tela agora conta a
  // mesma regra antes de gastar a acao.
  assert.ok(admin.includes("canManage && !isSelf && !rolesUnavailable"));
  assert.ok(admin.includes('t("admin.users.selfRoleLocked")'));
  // Piso de cargo: desmarcar tudo nao pode sumir com o botao sem explicar.
  assert.ok(admin.includes("const rolesEmptied = dirtyRoles && roleIds.length === 0"));
  assert.ok(admin.includes('t("admin.users.rolesFloor")'));
  // Encerrar as proprias sessoes derruba esta sessao: consequencia antes do
  // clique e logout depois, em vez de um 401 misterioso.
  assert.ok(admin.includes("setConfirmSelfRevoke(true)"));
  assert.ok(admin.includes('t("admin.users.revokeSessionsSelfConfirmBody")'));
  assert.ok(/revokeUserSessions\(token, user\.id\);\s*\n[\s\S]{0,400}?logout\(\);/.test(admin));
  // Editar o cargo que o proprio ator veste avisa antes de derrubar a sessao.
  assert.ok(admin.includes("me?.roles.includes(role.key)"));
  assert.ok(admin.includes('t("admin.roles.selfRoleConfirmBody")'));
});

test("feature flags so desenham interruptor sobre leitura bem-formada", () => {
  // `isError` sozinho nao pega o 200 malformado (`{}`, `{flags:null}`), que
  // reproduz a mesma mentira de "tudo desligado".
  assert.ok(flags.includes("const leituraConfirmada"));
  assert.ok(flags.includes("flagsQuery.isSuccess"));
  assert.ok(flags.includes('typeof flagsMap === "object"'));
  assert.ok(flags.includes("flagsQuery.isError || !leituraConfirmada"));
  assert.ok(
    !/flagsQuery\.data\.flags \?\? \{\}/.test(flags),
    "o mapa vazio voltou a alimentar os interruptores",
  );
});

test("as chaves novas existem nos DOIS catalogos", () => {
  const keys = [
    "countUnknown",
    "loadError",
    "detailLoadError",
    "unexpectedEmpty",
    "rolesNeedRoleView",
    "rolesLoadError",
    "createNeedsRoles",
    "createNeedsRoleView",
    "selfRoleLocked",
    "selfNotice",
    "rolesFloor",
    "blockSelf",
    "revokeSessionsSelf",
    "revokeSessionsSelfConfirmTitle",
    "revokeSessionsSelfConfirmBody",
    "revokeSessionsSelfConfirmYes",
    "permissionsLoadError",
    "selfRoleConfirmTitle",
    "selfRoleConfirmBody",
    "selfRoleConfirmYes",
    "noRoles",
  ];
  for (const key of keys) {
    assert.ok(ptBR.includes(`${key}:`), `pt-BR sem a chave ${key}`);
    assert.ok(enUS.includes(`${key}:`), `en-US sem a chave ${key}`);
  }
  // A nota do cargo protegido deixou de prometer "sempre tem acesso total":
  // com a caixinha honesta, essa frase brigaria com o que a tela mostra.
  assert.ok(!ptBR.includes("protegido e sempre tem acesso total"));
  assert.ok(!enUS.includes("protected and always has full access"));
});
