import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadCompiledFixture } from "./testing/compiled-fixture.mjs";

/*
 * O SALÃO QUE PISCAVA A CADA 30 SEGUNDOS (09/09/2026).
 *
 * Relato: "fica piscando, carregando, o desempenho ainda ta ruim, como se
 * tivesse a 15 fps". O console trazia a assinatura exata do defeito, aos pares:
 * um `THREE.Clock` novo (uma raiz nova do react-three-fiber) seguido de
 * `THREE.WebGLRenderer: Context Lost.`
 *
 * A causa nao estava no 3D. `AuthProvider` roda `/me` de 30 em 30 segundos e
 * avancava `authorizationRevision` a CADA resposta confirmada, mesmo quando a
 * autorizacao nao havia mudado em nada. O salao usava esse numero em duas
 * chaves — `<FloorStudioBridge key={...}>` e a chave da consulta do estudio —
 * entao de 30 em 30 segundos a ponte inteira desmontava, a consulta perdia o
 * dado, o painel "Carregando dados" voltava e um contexto WebGL novo nascia.
 * Passado o limite de contextos do navegador, o Chromium derrubava os antigos.
 *
 * Um numero so respondia duas perguntas diferentes. Este contrato separa as
 * duas e prende as chaves na resposta certa.
 */

const { decideAuthorizationAdvance, authorizationFingerprint } =
  await loadCompiledFixture(
    new URL("./authorization-session.ts", import.meta.url),
  );

const ler = (caminho) =>
  readFileSync(new URL(caminho, import.meta.url), "utf8").replace(/\r\n/g, "\n");

/**
 * O contrato le CODIGO, nunca prosa: o comentario que explica por que a chave
 * NAO pode usar `authorizationRevision` cita o nome, e sem isto o teste ficaria
 * vermelho por causa da propria explicacao que existe para impedir a regressao.
 */
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");

const operador = () => ({
  id: "user-1",
  tenantId: "tenant-1",
  branchId: "branch-1",
  status: "ACTIVE",
  operationalView: "floor",
  isSuperAdmin: false,
  roles: ["WAITER"],
  permissions: ["floor_map.view", "orders.create"],
  name: "Ana",
});

test("um /me que nao mudou nada confirma, mas nao muda a identidade", () => {
  const usuario = operador();
  const primeiro = decideAuthorizationAdvance(null, usuario);
  assert.equal(primeiro.changed, true, "a primeira leitura estabelece a identidade");
  assert.equal(primeiro.verified, true);

  // O caso que quebrava o salao: a mesma autorizacao, 30 segundos depois.
  const segundo = decideAuthorizationAdvance(primeiro.fingerprint, operador());
  assert.equal(segundo.verified, true, "o pulso continua: o realtime depende dele");
  assert.equal(segundo.changed, false, "nada mudou, entao nada pode remontar");
  assert.equal(segundo.fingerprint, primeiro.fingerprint);
});

test("trocar de foto nao e trocar de autorizacao", () => {
  const base = decideAuthorizationAdvance(null, operador());
  const renomeado = decideAuthorizationAdvance(base.fingerprint, {
    ...operador(),
    name: "Ana Paula",
    avatarUrl: "https://exemplo/nova.png",
  });
  assert.equal(renomeado.changed, false, "nome e foto ficam fora da impressao digital");
});

test("mudanca de verdade continua remontando e limpando o cache", () => {
  const base = decideAuthorizationAdvance(null, operador());
  for (const mudanca of [
    { permissions: ["floor_map.view"] },
    { roles: ["MANAGER"] },
    { branchId: "branch-2" },
    { tenantId: "tenant-2" },
    { status: "SUSPENDED" },
    { isSuperAdmin: true },
    { operationalView: "kitchen" },
  ]) {
    const depois = decideAuthorizationAdvance(base.fingerprint, {
      ...operador(),
      ...mudanca,
    });
    assert.equal(
      depois.changed,
      true,
      `${JSON.stringify(mudanca)} tem de contar como mudanca de autorizacao`,
    );
  }
});

test("a ordem das permissoes e dos papeis nao inventa mudanca", () => {
  const base = decideAuthorizationAdvance(null, operador());
  const trocado = decideAuthorizationAdvance(base.fingerprint, {
    ...operador(),
    permissions: ["orders.create", "floor_map.view"],
    roles: ["WAITER"],
  });
  assert.equal(trocado.changed, false, "a impressao digital ordena antes de comparar");
});

test("sessao de suporte nao confirma a autorizacao do operador", () => {
  const suporte = decideAuthorizationAdvance(null, {
    ...operador(),
    supportSession: { id: "s1", actorUserId: "a1", subjectUserId: "user-1" },
  });
  assert.equal(suporte.verified, false);
});

test("a impressao digital nao carrega dado pessoal para alem do necessario", () => {
  const digital = authorizationFingerprint({
    ...operador(),
    email: "ana@exemplo.com",
    phone: "+5511999999999",
  });
  assert.ok(!digital.includes("ana@exemplo.com"), "e-mail nao entra na impressao digital");
  assert.ok(!digital.includes("5511999999999"), "telefone nao entra na impressao digital");
  assert.ok(!digital.includes("Ana"), "nome nao entra na impressao digital");
});

test("as duas chaves do salao usam a IDENTIDADE, nunca o pulso", () => {
  const secao = ler("../features/floor/FloorSection.tsx");
  const ponte = ler("../features/floor/FloorStudioBridge.tsx");

  assert.match(
    secao,
    /const studioIdentity = `\$\{studioScope\}:\$\{sessionVersion\}:\$\{authorizationIdentity\}`;/,
    "a chave de montagem da ponte 3D",
  );
  assert.match(
    ponte,
    /const identity = `\$\{scope\}:\$\{auth\.sessionVersion\}:\$\{auth\.authorizationIdentity\}`;/,
    "a identidade que entra na chave da consulta do estudio",
  );
  for (const [nome, fonte] of [
    ["FloorSection", secao],
    ["FloorStudioBridge", ponte],
  ]) {
    assert.ok(
      !semComentarios(fonte).includes("authorizationRevision"),
      `${nome} nao pode voltar a usar o pulso de /me como chave`,
    );
  }
});

test("o contexto de autenticacao mantem o pulso separado da identidade", () => {
  const contexto = ler("../auth/auth-context.tsx");
  // O pulso avanca fora de qualquer guarda de mudanca; a identidade, dentro.
  assert.match(
    contexto,
    /if \(advance\.verified\) \{[\s\S]*?setAuthorizationRevision\(\(revision\) => revision \+ 1\);[\s\S]*?if \(advance\.changed\) \{\s*setAuthorizationIdentity\(\(identity\) => identity \+ 1\);/,
    "revisao sempre que confirma; identidade so quando muda",
  );
  // E um /me identico nao pode re-renderizar o aplicativo inteiro.
  assert.match(
    contexto,
    /setUser\(\(previous\) =>\s*previous && JSON\.stringify\(previous\) === JSON\.stringify\(currentUser\)\s*\? previous\s*: currentUser,\s*\);/,
    "bytes iguais devolvem o mesmo objeto",
  );
  // O realtime continua ouvindo o pulso, nao a identidade.
  const realtime = ler("../realtime/RealtimeProvider.tsx");
  assert.match(realtime, /\}, \[authorizationRevision\]\);/);
});
