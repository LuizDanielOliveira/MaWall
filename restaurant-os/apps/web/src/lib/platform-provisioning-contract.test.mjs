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

const platformPage = read("../pages/PlatformAccountsPage.tsx");
const tenantPanels = read("../components/platform/PlatformTenantPanels.tsx");
const apiClient = read("./api.ts");
const platformV2Css = read("../features/platform/platform-v2.css");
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

test("o console manda o onboardingRunId e trata activation nulo", () => {
  // O contrato do cliente HTTP: a chave e obrigatoria e `activation` pode ser
  // nulo (replay de conta cujo dono ja definiu a senha).
  assert.ok(has(apiClient, "onboardingRunId: string;"));
  assert.ok(
    has(
      apiClient,
      `      activation: {
        expiresAt: string;
        actionUrl: string;
      } | null;`,
    ),
    "activation nulo precisa estar no TIPO, senao o recibo quebra com TypeError",
  );
  assert.ok(has(apiClient, "replayed: boolean;"));
  assert.ok(
    has(apiClient, "platformProvisionRun(token: string, onboardingRunId: string)"),
    "sem a leitura do run nao existe saida do estado 'nao sei se criou'",
  );

  // A pagina gera a chave ANTES do POST e a envia.
  assert.ok(has(platformPage, "resolveProvisionRunKey(runStorage(), form)"));
  assert.ok(has(platformPage, "onboardingRunId: run.onboardingRunId,"));
  assert.ok(has(platformPage, "clearProvisionRunKey(runStorage());"));

  // O recibo nao acessa `.actionUrl` sem guarda.
  assert.ok(
    !/result\.activation\.actionUrl/.test(platformPage),
    "acesso direto a activation.actionUrl volta a quebrar no replay",
  );
  assert.ok(has(platformPage, "result.activation?.actionUrl ?? null"));
  assert.ok(has(platformPage, "created.actionUrl && created.expiresAt ?"));
  assert.ok(has(platformPage, "platformPage.accounts.provision.noInviteNeeded"));

  // Erro de provisionamento NAO e prova de que nada foi criado: a lista tem de
  // ser reconsultada tambem no ramo de falha, e o run precisa ser enderecavel.
  const ramoDeErro = platformPage.slice(
    platformPage.indexOf("    } catch (err) {\n      setError("),
    platformPage.indexOf("    } finally {\n      setProvisionPending(false);"),
  );
  assert.ok(ramoDeErro.length > 0, "o ramo catch do provisionamento sumiu");
  assert.ok(has(ramoDeErro, "setPendingRunId(run.onboardingRunId);"));
  assert.ok(
    has(ramoDeErro, 'queryClient.invalidateQueries({ queryKey: ["platform-tenants"] })'),
    "sem invalidar a lista, a conta recem-criada nao aparece e a tela sustenta a mentira",
  );
  assert.ok(has(platformPage, "api.platformProvisionRun(token ?? \"\", pendingRunId)"));
  assert.ok(has(platformPage, "err.status === 404"));

  assert.ok(has(ptBR, "Verificar o que foi criado"));
  assert.ok(has(ptBR, "Nada foi criado por esta tentativa"));
  assert.ok(has(enUS, "Check what was created"));
  assert.ok(has(enUS, "Nothing was created by this attempt"));
});

test("copiar o link responde, e falha de copia nunca passa por sucesso", () => {
  assert.ok(
    !/void navigator\.clipboard\.writeText/.test(platformPage),
    "o `void` engolia TypeError e rejeicao: a mentira era exatamente essa",
  );
  assert.ok(
    !/navigator\.clipboard\?\./.test(platformPage),
    "optional chaining troca o erro por undefined silencioso — mesma mentira",
  );
  // A escrita fica DENTRO do try de uma funcao async: o await cobre o lanco
  // sincrono (clipboard undefined) e a rejeicao (permissao negada).
  assert.ok(has(platformPage, "await navigator.clipboard.writeText(value);"));
  assert.ok(has(platformPage, 'setState("copied");'));
  assert.ok(has(platformPage, 'setState("failed");'));
  assert.ok(has(platformPage, 'state === "failed" && ('));
  assert.ok(has(platformPage, 'className="pc-copy-failed" role="alert"'));
  // Estado por BOTAO: convite e recuperacao sao segredos distintos.
  assert.equal(
    (platformPage.match(/<CopyLinkButton/g) ?? []).length,
    2,
    "os dois links de uso unico passam pelo mesmo componente com estado proprio",
  );

  // E o `<code>` precisa ser selecionavel de verdade, senao o proprio texto de
  // fallback ("copie manualmente") aponta para algo impossivel de copiar.
  assert.ok(has(platformV2Css, ".pc-action-link code {"));
  assert.ok(has(platformV2Css, "user-select: all;"));
  assert.ok(has(platformV2Css, "overflow-wrap: anywhere;"));
  assert.ok(
    !/\.pc-action-link code \{[^}]*white-space: nowrap/.test(
      platformV2Css.replace(/\r\n/g, "\n"),
    ),
    "nowrap em fonte minuscula era metade do problema de selecao",
  );

  assert.ok(has(ptBR, "O navegador bloqueou a cópia"));
  assert.ok(has(enUS, "The browser blocked the copy"));
});

test("falha de leitura nunca vira 'nenhuma conta ainda' nem contagem zero", () => {
  const lista = platformPage.slice(
    platformPage.indexOf('<div className="pc-clients-list">'),
    platformPage.indexOf("ranking.map((c) =>"),
  );
  assert.ok(lista.length > 0, "a lista de clientes mudou de forma");

  /*
   * OS DEGRAUS LEEM A APRESENTACAO DA LEITURA (Beta.8, #420), e nao o estado
   * cru da consulta. O TanStack apaga `isError` quando o `refetchInterval`
   * tenta de novo sem dado — e a lista voltava a "carregando" no meio de uma
   * falha conhecida. `platformReadPresentation` guarda a falha ate uma leitura
   * dar certo (`platform-read-presentation*.behavior.test.mjs` provam). A
   * ordem dos degraus e o que este contrato segura: carregando, falhou, vazio.
   */
  assert.ok(
    has(platformPage, "const tenantsRead = platformReadPresentation(tenantsQuery);"),
  );
  const carregando = lista.indexOf("tenantsRead.loading ?");
  const erro = lista.indexOf("tenantsRead.failed ?");
  const vazio = lista.indexOf("tenants.length === 0 ?");
  assert.ok(carregando >= 0);
  assert.ok(erro > carregando, "o degrau de erro vem depois do de carregando");
  assert.ok(
    vazio > erro,
    "o EmptyState so pode ser alcancado depois de o erro ser descartado",
  );
  assert.ok(has(lista, 'role="alert"'));
  assert.ok(has(lista, "platformPage.accounts.errors.tenantsLoad"));
  assert.ok(has(lista, "onClick={() => void tenantsQuery.refetch()}"));

  // A mentira quantitativa do cabecalho: "Clientes — 0 contas" sobrevivia ao
  // degrau de erro porque o contador esta FORA do ternario.
  assert.ok(
    has(platformPage, "const tenantsUnknown = tenantsRead.failed || tenantsRead.loading;"),
  );
  assert.ok(has(platformPage, "tenantsUnknown\n                    ? PLATFORM_KPI_UNKNOWN"));

  assert.ok(has(ptBR, "Não foi possível ler a carteira de clientes."));
  assert.ok(has(enUS, "The customer portfolio could not be read."));
});

test("os KPIs separam carregando de falhou, e a falha tem saida", () => {
  // Mesma apresentacao da carteira (#420): a falha conhecida nao vira
  // "carregando" enquanto o intervalo tenta de novo.
  assert.ok(
    has(platformPage, "const overviewRead = platformReadPresentation(overviewQuery);"),
  );
  assert.ok(
    has(platformPage, '<section className="pc-kpis" aria-busy={overviewRead.loading}>'),
    "carregando precisa ser anunciavel; travessao sozinho nao diz nada",
  );
  const faixa = platformPage.slice(
    platformPage.indexOf("{overviewRead.failed && ("),
    platformPage.indexOf("<BackgroundJobsDeadLetterPanel"),
  );
  assert.ok(faixa.length > 0, "falta a faixa de erro do panorama");
  assert.ok(has(faixa, 'role="alert"'));
  assert.ok(has(faixa, "platformPage.accounts.errors.overviewLoad"));
  assert.ok(has(faixa, "onClick={() => void overviewQuery.refetch()}"));
  assert.ok(
    has(faixa, "overviewQuery.error instanceof Error"),
    "o motivo do servidor chega a tela: 401 e 500 nao podem virar a mesma frase",
  );

  assert.ok(has(ptBR, "Não foi possível ler os indicadores da plataforma."));
  assert.ok(has(enUS, "The platform indicators could not be read."));
});

test("capability de release desligada nao se disfarca de falha de carregamento", () => {
  // O helper, nao o mapa cru: `hold` enquanto o mapa chega, `mount` quando o
  // servidor nao disse nada (API antiga, erro do proprio mapa). Ler o booleano
  // direto transformaria "falhou ao ler as flags" em "recurso desligado".
  assert.ok(
    has(
      tenantPanels,
      `  const releasePolicy = releaseCapabilityQueryPolicy(
    useEffectiveFeatureFlags(),
    "INTEGRATION_WRITES_ENABLED",
  );`,
    ),
  );
  assert.ok(
    has(tenantPanels, 'enabled: releasePolicy === "mount",'),
    "com a capability off a consulta nem pode montar: o guard responde 404 de proposito",
  );
  const indisponivel = tenantPanels.slice(
    tenantPanels.indexOf('if (releasePolicy === "unavailable")'),
    tenantPanels.indexOf('if (releasePolicy === "hold" || query.isLoading)'),
  );
  assert.ok(indisponivel.length > 0, "falta o estado de indisponivel");
  assert.ok(has(indisponivel, 'role="status"'));
  assert.ok(
    !has(indisponivel, 'role="alert"'),
    "desligado por decisao de produto nao e alarme",
  );
  assert.ok(
    !has(indisponivel, "onRetry"),
    "Repetir num 404 deliberado e um botao que nunca vai funcionar",
  );
  assert.ok(has(indisponivel, "platformPage.tenant.integrations.unavailable"));

  // A nav esconde as duas abas, mas a lista congelada continua intacta: ela e
  // quem valida o deep link, e mexer nela faria o bookmark cair em /platform
  // sem explicacao.
  assert.ok(has(platformPage, "visibleTenantTabs.map((tab) => ("));
  // 25/09/2026: o filtro passou a esconder tambem "ifood-orders" (grant de
  // pedidos do iFood), pelo gate do PILOTO. As duas abas de integracao seguem
  // saindo pelo gate do pacote amplo, exatamente como antes.
  assert.ok(
    has(
      platformPage,
      `          !(
            integrationsPolicy === "unavailable" &&
            (tab === "integrations" || tab === "data-health")
          ) && !(ifoodOrdersPolicy === "unavailable" && tab === "ifood-orders"),`,
    ),
  );
  assert.ok(
    has(
      platformPage,
      `releaseCapabilityQueryPolicy(
    effectiveFlags,
    "IFOOD_ORDERS_ENABLED",
  );`,
    ),
  );
  const rota = read("./platform-tenant-route.js");
  assert.ok(
    has(rota, '"integrations",') &&
      has(rota, '"data-health",') &&
      has(rota, '"ifood-orders",'),
    "a lista canonica de abas nao pode encolher: parsePlatformTenantRoute depende dela",
  );

  assert.ok(has(ptBR, "Integrações desligadas neste release"));
  assert.ok(has(enUS, "Integrations are off in this release"));
});
