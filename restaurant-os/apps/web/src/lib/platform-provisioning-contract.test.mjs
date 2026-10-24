import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  PROVISION_RUN_STORAGE_KEY,
  clearProvisionRunKey,
  provisionFormFingerprint,
  resolveProvisionRunKey,
} from "./provision-run-key.ts";
import { readCatalogSource } from "./locale-catalog.mjs";

/**
 * PROVISIONAMENTO E ISOLAMENTO NO CONSOLE DA PLATAFORMA.
 *
 * Cinco defeitos da mesma familia, todos encontrados na jornada de um
 * super-admin abrindo a primeira conta de um cliente:
 *
 *  1. O console NUNCA enviava `onboardingRunId`. O servidor e idempotente por
 *     essa chave — replay devolve o tenant original e reemite o convite —, mas
 *     sem o cliente manda-la o replay era codigo morto: um POST interrompido em
 *     25s enquanto o servidor commitava em 30s deixava conta ORFA, com o link
 *     de ativacao de uso unico perdido junto com a resposta descartada, e a
 *     repeticao devolvia "ja existe um usuario com esse e-mail" sem que nada
 *     ligasse aquele e-mail a uma conta que o operador acredita nao existir.
 *  2. "Copiar convite" era `void navigator.clipboard.writeText(url)`: em
 *     contexto inseguro o `void` engolia o TypeError e nada mudava na tela. O
 *     operador concluia que copiara e fechava a aba — e o link (unico exemplar
 *     do segredo, so o hash fica no banco) sumia.
 *  3. Falha ao listar contas caia no EmptyState "nenhuma conta ainda": a
 *     plataforma negando a propria carteira de clientes, com clientes reais
 *     pagando.
 *  4. Falha ao ler o panorama pintava cinco travessoes em silencio,
 *     indistinguiveis dos travessoes de "ainda carregando".
 *  5. As abas "Integracoes" e "Saude de dados" eram 404 permanente em producao
 *     (capability de release desligada por decisao de produto) e a UI chamava
 *     isso de "erro ao carregar", com um Repetir que nunca funcionaria.
 *
 * Assercoes tolerantes a fim de linha: a arvore no Windows e CRLF e no CI e LF.
 */

/*
 * A NORMALIZACAO MORA NA LEITURA, e nao so no `has` — 29/08/2026.
 *
 * O cabecalho acima ja prometia tolerancia a fim de linha, e `has` cumpria a
 * promessa nos dois lados. Mas o recorte do ramo de erro (adiante) fatia o
 * fonte CRU com `indexOf` de literais que trazem `\n`: no Windows o arquivo e
 * CRLF, os dois `indexOf` devolvem -1, a fatia sai vazia e o teste acusa "o
 * ramo catch do provisionamento sumiu" — sobre um arquivo intacto. Falso
 * vermelho que so aparece nesta maquina (o CI e Linux, LF) e que ensina a
 * ignorar o CI, que e o custo mais caro de todos.
 *
 * Normalizar aqui conserta o recorte e nao enfraquece nada: `has` continua
 * normalizando o agulha, e nenhuma assercao deste arquivo depende de ver um
 * `\r`.
 */
const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

const has = (source, needle) =>
  source.replace(/\r\n/g, "\n").includes(needle.replace(/\r\n/g, "\n"));

const platformPage = read("../pages/PlatformProvisioningPage.tsx");
const shared = read("../pages/platform-page-shared.tsx");
const people = read("../pages/PlatformPeoplePage.tsx");
const tenantPanels = read("../components/platform/PlatformTenantPanels.tsx");
const apiClient = read("./api.ts");
const platformV2Css = read("../pages/platform-accounts.css");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

/** sessionStorage minimo, com o mesmo contrato de lancamento do navegador. */
function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

const form = {
  name: "Bar do Ze",
  ownerName: "Jose da Silva",
  ownerEmail: "Jose@Bar.Com",
  branchName: "Matriz",
};

test("a chave do run sobrevive a retentativa e morre quando o formulario muda", () => {
  const storage = fakeStorage();

  const primeira = resolveProvisionRunKey(storage, form);
  assert.match(
    primeira.onboardingRunId,
    /^console-[A-Za-z0-9-]{8,}$/,
    "a chave precisa casar com o alfabeto que o DTO do servidor valida",
  );
  assert.ok(primeira.onboardingRunId.length >= 8);

  // Retentativa do MESMO conteudo: mesma chave => o servidor faz replay do run
  // em vez de abrir uma segunda conta.
  assert.equal(
    resolveProvisionRunKey(storage, form).onboardingRunId,
    primeira.onboardingRunId,
  );

  // Ruido que o servidor tambem normaliza (espacos, caixa do e-mail, filial
  // vazia = Matriz) NAO pode virar chave nova, senao uma retentativa identica
  // aos olhos do operador criaria conta duplicada.
  const mesmoConteudo = {
    name: "  Bar do Ze  ",
    ownerName: "Jose da Silva ",
    ownerEmail: "jose@bar.com",
    branchName: "",
  };
  assert.equal(
    provisionFormFingerprint(mesmoConteudo),
    provisionFormFingerprint(form),
  );
  assert.equal(
    resolveProvisionRunKey(storage, mesmoConteudo).onboardingRunId,
    primeira.onboardingRunId,
  );

  // Corrigiu o e-mail digitado errado? E OUTRA tentativa. Reusar a chave aqui
  // renderia 409 PROVISION_IDEMPOTENCY_KEY_REUSED — troca de um erro confuso
  // por outro.
  const corrigido = { ...form, ownerEmail: "jose@bar.com.br" };
  const segunda = resolveProvisionRunKey(storage, corrigido);
  assert.notEqual(segunda.onboardingRunId, primeira.onboardingRunId);

  clearProvisionRunKey(storage);
  assert.equal(storage.map.has(PROVISION_RUN_STORAGE_KEY), false);
  assert.notEqual(
    resolveProvisionRunKey(storage, corrigido).onboardingRunId,
    segunda.onboardingRunId,
    "sem registro persistido, a proxima tentativa nasce com chave nova",
  );
});

test("storage bloqueado nao derruba o provisionamento", () => {
  const hostil = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("SecurityError");
    },
    removeItem: () => {
      throw new Error("SecurityError");
    },
  };
  const chave = resolveProvisionRunKey(hostil, form);
  assert.ok(chave.onboardingRunId.length >= 8);
  clearProvisionRunKey(hostil);
  // E sem storage nenhum (SSR, modo privado agressivo).
  assert.ok(resolveProvisionRunKey(null, form).onboardingRunId.length >= 8);
});

test("memory fallback reuses the run only for the same actor and normalized form", () => {
  for (const storage of [
    null,
    {
      getItem() {
        throw Error("blocked");
      },
      setItem() {
        throw Error("blocked");
      },
      removeItem() {
        throw Error("blocked");
      },
    },
  ]) {
    const first = resolveProvisionRunKey(storage, form, {
      actorScope: "actor-A",
    });
    assert.equal(
      resolveProvisionRunKey(
        storage,
        { ...form, ownerPassword: "changed" },
        { actorScope: "actor-A", previous: first },
      ).onboardingRunId,
      first.onboardingRunId,
    );
    assert.notEqual(
      resolveProvisionRunKey(storage, form, {
        actorScope: "actor-B",
        previous: first,
      }).onboardingRunId,
      first.onboardingRunId,
    );
    assert.notEqual(
      resolveProvisionRunKey(
        storage,
        { ...form, name: "Other" },
        { actorScope: "actor-A", previous: first },
      ).onboardingRunId,
      first.onboardingRunId,
    );
    assert.doesNotMatch(JSON.stringify(first), /ownerPassword|changed/);
  }
});
test("provision preserves run recovery and separates activation from creation", () => {
  assert.ok(
    platformPage.indexOf("resolveProvisionRunKey(runStorage(), form") <
      platformPage.indexOf("await api.provisionTenant"),
  );
  assert.match(platformPage, /onboardingRunId: run.onboardingRunId/);
  assert.match(platformPage, /created.activation \?/);
  assert.match(platformPage, /noInviteNeeded/);
  assert.match(
    platformPage,
    /finally[\s\S]*invalidatePlatformPortfolioQueries/,
  );
  assert.match(
    platformPage,
    /err\.status\s*===\s*404\s*\?\s*t\("platformPage.redesign.runNotFound"\)/,
  );
  assert.doesNotMatch(platformPage, /runNothingCreated|Nothing was created/);
  assert.match(platformPage, /setConflictRun\(payloadRun\(err\)\)/);
  assert.match(platformPage, /inspectPendingRun\(conflictRun\)/);
  assert.doesNotMatch(
    platformPage,
    /currentRun.current\s*=\s*(?:conflictRun|foundRun)/,
  );
});
test("one-time secrets use local state and manual copy fallback", () => {
  assert.doesNotMatch(platformPage + people, /useMutation|setQueryData/);
  assert.match(shared, /await navigator.clipboard.writeText\(value\)/);
  assert.match(shared, /setState\("copied"\)/);
  assert.match(shared, /setState\("failed"\)/);
  assert.match(shared, /className="pc-copy-failed" role="alert"/);
  assert.equal(
    ((platformPage + people).match(/<CopyLinkButton/g) ?? []).length,
    2,
  );
  assert.match(
    platformV2Css,
    /\.pc-action-link code\s*\{[^}]*user-select:\s*all;/,
  );
  assert.match(
    platformV2Css,
    /\.pc-action-link code\s*\{[^}]*overflow-wrap:\s*anywhere;/,
  );
  assert.ok(has(ptBR, "O navegador bloqueou a cópia"));
  assert.ok(has(enUS, "The browser blocked the copy"));
});
test("release-disabled integrations preserve the deep link and explain unavailability", () => {
  assert.match(
    tenantPanels,
    /releaseCapabilityQueryPolicy\([\s\S]*"INTEGRATION_WRITES_ENABLED"/,
  );
  assert.match(tenantPanels, /enabled: releasePolicy === "mount"/);
  const start = tenantPanels.indexOf('if (releasePolicy === "unavailable")');
  const unavailable = tenantPanels.slice(
    start,
    tenantPanels.indexOf('if (releasePolicy === "hold"', start),
  );
  assert.match(unavailable, /role="status"/);
  assert.doesNotMatch(unavailable, /onRetry/);
  assert.match(unavailable, /platformPage.tenant.integrations.unavailable/);
  const route = read("./platform-tenant-route.js");
  for (const tab of ["integrations", "data-health", "ifood-orders"])
    assert.ok(route.includes('"' + tab + '"'));
});
