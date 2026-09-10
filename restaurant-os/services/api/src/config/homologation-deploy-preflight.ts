import {
  BACKGROUND_JOB_DEFINITIONS,
  BackgroundJobName,
} from '../background-jobs/background-jobs.types';
import { envSchema } from './env.schema';

/**
 * PREFLIGHT DO AMBIENTE DE HOMOLOGACAO — a prova de que ele NAO e producao.
 *
 * ============================================================================
 * POR QUE ESTE ARQUIVO EXISTE
 * ============================================================================
 * A homologacao do iFood nao pode rodar contra producao: `IFOOD_ENABLED` e
 * `INTEGRATION_WRITES_ENABLED` estao em BETA_BLOCKED_CONDITIONAL_CAPABILITIES
 * com o codigo `INT_01_NOT_CERTIFIED` (release-capabilities.ts:178-179), entao
 * em `NODE_ENV=production` as duas resolvem `false` e nao existe poller. O
 * wizard do Portal geraria pedidos de teste e nao teria com quem falar.
 *
 * A saida e um servico separado com `NODE_ENV` != production. Mas o
 * `startCommand` da API roda `deploy:preflight:api`, e esse preflight REPROVA
 * qualquer `NODE_ENV` != production (production-deploy-preflight.ts:54). Logo o
 * servico de homologacao precisa PULAR o preflight de producao.
 *
 * Um servico que pula o preflight de producao e exatamente o tipo de coisa que
 * um dia recebe a `DATABASE_URL` errada num copiar-e-colar de madrugada. Este
 * arquivo e o preco de pular aquele: em vez de provar "isto e producao", ele
 * prova o INVERSO, e recusa o boot quando a prova falha.
 *
 * ============================================================================
 * O QUE ELE PROVA, E POR QUE CADA PROVA
 * ============================================================================
 * Nenhuma destas checagens e opiniao: cada uma fecha um caminho pelo qual este
 * servico causaria dano real com dado real.
 *
 * 1. INTENCAO EXPLICITA (`HOMOLOGATION_SANDBOX=true`). Ninguem chega aqui
 *    copiando o env de producao: a variavel nao existe la. E o unico jeito de
 *    ligar este perfil e escreve-la a mao.
 *
 * 2. NAO E PRODUCAO (`NODE_ENV`). Redundante de proposito com a #1: se um dia
 *    alguem exportar `HOMOLOGATION_SANDBOX=true` no servico errado, esta linha
 *    ainda segura.
 *
 * 3. O BANCO NAO E O DE PRODUCAO (nome com marca de sandbox). Este e o dano
 *    caro: pedido de TESTE do iFood gravado no banco da loja real, misturado
 *    com dinheiro de verdade, comanda de verdade e estoque de verdade. O banco
 *    de homologacao e criado por nos e nomeado com `homolog`/`sandbox`; a
 *    `DATABASE_URL` de producao nao carrega essas marcas, entao colar a de
 *    producao aqui NAO BOOTA. E uma marca positiva, nao uma lista negra: uma
 *    lista de hosts proibidos envelhece e falha aberta.
 *
 * 4. DINHEIRO REAL DESLIGADO. `PUBLIC_PIX_ONLINE` e `PUBLIC_CARD_ONLINE` sao o
 *    trilho do Mercado Pago; credencial de producao TRANSACIONA (nao ha portao
 *    de sandbox nesse trilho). Um ambiente de ensaio nunca pode cobrar ninguem.
 *
 * 5. E-MAIL E CADASTRO PUBLICO DESLIGADOS. Um sandbox com `MAIL_ENABLED=true`
 *    manda e-mail de verdade para endereco de verdade; com
 *    `SELF_SIGNUP_ENABLED=true` ele aceita cadastro de estranho.
 *
 * 6. O QUE O ENSAIO PRECISA ESTAR LIGADO. Sem `IFOOD_ENABLED`,
 *    `INTEGRATION_WRITES_ENABLED` e `INTEGRATION_SYNC_ENABLED` este servico nao
 *    tem razao de existir — e a etapa 1 do wizard (conectividade = polling)
 *    falharia depois de o dono ja ter gasto a tentativa. O wizard permite UMA
 *    tentativa por app a cada 4 horas: reprovar no boot e barato, reprovar no
 *    wizard custa quatro horas.
 *
 *    `INTEGRATION_SYNC_ENABLED` precisa ser o LITERAL `true`. A primeira versao
 *    desta prova aceitava `auto` porque o schema aceita `auto` — mas a
 *    capacidade (`release-capabilities.ts`, `integrationWrites`) e o scheduler
 *    (`background-jobs.service.ts`, `isDefinitionEnabled`) so acendem com
 *    `=== 'true'`. Com `auto` o servico SUBIA, `IFOOD_ENABLED` resolvia false,
 *    a rota de prontidao respondia 404 e nao havia poller: um boot verde que
 *    nao provava nada. Aceitar aqui o que o codigo de baixo recusa e a forma
 *    mais silenciosa de reprovar no wizard.
 *
 * 7. O AGENDADOR ARMADO — E ALGUEM CONSUMINDO O QUE ELE AGENDA. Este servico e
 *    um processo SO: nao existe worker separado como em producao. Logo:
 *    - `BACKGROUND_JOBS_MODE=queue`: `inline` NAO arma o poller
 *      (docs/ifood-homologacao-runbook.md §1), e sem poller nao ha evento.
 *    - `BACKGROUND_JOBS_ROLE=all`: com `api` o processo e produtor sem
 *      consumidor (`runtime-flags.ts`, `resolveBackgroundJobsRuntime`:
 *      consumer = role worker|all). O scheduler enfileiraria o
 *      `integration.sync` a cada segundo e ninguem o executaria — a fila
 *      cresce, o polling nunca acontece, e `polling_recent` nunca fica READY.
 *      A primeira versao aceitava `api` "porque arma o scheduler"; armar sem
 *      consumir e o mesmo que nao armar.
 *    - em `BACKGROUND_JOBS_TOPOLOGY=lanes`, o worker so consome as lanes que
 *      declara em `BACKGROUND_JOBS_WORKER_LANES` (`background-job-topology.ts`),
 *      e o `integration.sync` vive na lane lida de BACKGROUND_JOB_DEFINITIONS
 *      (hoje `outbound`). Sem essa variavel o schema ja reprova, mas com o
 *      codigo generico `HOMOLOGATION_ENV_SCHEMA_INVALID`; com `critical` so, o
 *      schema PASSA e o poller morre de fome. O manifesto
 *      `deploy/railway/api-homologacao/railway.json` exporta `lanes` sem
 *      declarar lane nenhuma ate 10/09/2026 — foi assim que esta prova nasceu.
 *
 * 8. O COFRE PODE SELAR. O `clientSecret` do iFood e digitado na tela de
 *    Integracoes e selado por envelope (`secrets/master-key.provider.ts`,
 *    `EnvMasterKeyProvider.keyFor`). Sem `SECRETS_MASTER_KEY` valida a selagem
 *    responde 503 `SECRET_KEY_UNAVAILABLE` — depois de o dono ja ter copiado
 *    um segredo que o Portal nao mostra de novo. A chave e NOVA deste
 *    ambiente, nunca a de producao: sao dominios de confianca diferentes.
 *
 * 9. O SEGUNDO FATOR PODE EXISTIR. Selar a credencial, criar/editar/testar a
 *    conexao e publicar o catalogo passam por `StepUpGuard`
 *    (`integrations.controller.ts`, `catalog-publication.controller.ts`), que
 *    exige segundo fator CADASTRADO — quem nunca cadastrou recebe
 *    `MFA_ENROLLMENT_REQUIRED`. Cadastrar exige `MFA_ENCRYPTION_KEY` (em
 *    development ausente, o MFA falha fechado). Sem ela nada em Integracoes
 *    acontece e o wizard nao abre. Chave NOVA, pelo mesmo motivo da #8.
 *
 * 10. OBSERVABILIDADE FECHADA. `observabilityAccessGranted`
 *    (`build-identity.ts`) libera sem token quando NODE_ENV != production:
 *    sem `METRICS_TOKEN`, /api/metrics, /api/health/version, /api/health/fleet
 *    e /api/health/operations/outbox respondem a qualquer um — e o web faz
 *    proxy de /api/*, entao "sem dominio publico na API" nao protege nada.
 *
 * 11. SEGREDOS DE SESSAO COM A REGUA DE PRODUCAO. O schema so cobra >= 32
 *    caracteres e segredos distintos em `NODE_ENV=production`; um sandbox
 *    alcancavel pela internet nao merece regua menor.
 *
 * 12. ORIGENS DO NAVEGADOR NO FORMATO QUE O BOOTSTRAP ACEITA. A politica de
 *    origem (`security/browser-origin-policy.ts`) e construida DEPOIS deste
 *    preflight e lanca em qualquer entrada com caminho, query, hash ou
 *    credencial: o processo passaria aqui e morreria em seguida, sem nomear
 *    a variavel.
 *
 * O QUE ESTE PREFLIGHT NAO PROVA, e o README diz em voz alta: que o banco tem
 * alguem dentro (seed), que o tenant tem ASSINATURA (sem ela a integracao
 * responde 403 COMMERCIAL_CAPABILITY_DISABLED), e que o operador esta em
 * `SUPER_ADMIN_EMAILS` para atribui-la. Sao estados do banco, nao do ambiente.
 */

export interface HomologationDeployIssue {
  code: string;
  name: string;
}

export interface HomologationDeployPreflightResult {
  ok: boolean;
  issues: HomologationDeployIssue[];
}

/**
 * O nome do banco precisa carregar uma destas marcas. E deliberadamente uma
 * lista POSITIVA: uma lista de hosts proibidos falha ABERTA quando producao
 * ganha um host novo, e falhar aberta aqui significa gravar pedido de teste no
 * banco da loja.
 */
const SANDBOX_DATABASE_MARKERS = ['homolog', 'sandbox', 'staging'] as const;

/**
 * A lane onde o poller e executado, lida da DEFINICAO do job e nao de uma
 * constante local: se um dia `integration.sync` mudar de lane, esta prova
 * acompanha em vez de continuar aprovando a lane antiga.
 */
const POLLER_LANE: string =
  BACKGROUND_JOB_DEFINITIONS.find(
    (definition) => definition.name === BackgroundJobName.IntegrationSync,
  )?.lane ?? 'outbound';

/** Mesmo formato que `EnvMasterKeyProvider` e o schema do MFA exigem. */
const HEX_256_BIT = /^[a-fA-F0-9]{64}$/;

export function checkHomologationDeploy(
  environment: Record<string, unknown>,
): HomologationDeployPreflightResult {
  const issues: HomologationDeployIssue[] = [];

  // 1 e 2 — intencao explicita, e a prova de que nao e producao.
  if (text(environment.HOMOLOGATION_SANDBOX) !== 'true') {
    addIssue(issues, 'HOMOLOGATION_SANDBOX_REQUIRED', 'HOMOLOGATION_SANDBOX');
  }
  if (environment.NODE_ENV === 'production') {
    addIssue(issues, 'HOMOLOGATION_NODE_ENV_IS_PRODUCTION', 'NODE_ENV');
  }

  // 3 — o banco. Sem URL legivel nao ha como provar nada: recusa.
  const databaseName = databaseNameOf(text(environment.DATABASE_URL));
  if (databaseName === null) {
    addIssue(issues, 'HOMOLOGATION_DATABASE_URL_UNREADABLE', 'DATABASE_URL');
  } else if (
    !SANDBOX_DATABASE_MARKERS.some((marca) => databaseName.includes(marca))
  ) {
    addIssue(issues, 'HOMOLOGATION_DATABASE_NOT_SANDBOX', 'DATABASE_URL');
  }

  // 4 — dinheiro real. As duas capacidades publicas, e tambem o que o
  // preflight de producao ja recusa por outros caminhos: o vinculo OAuth do
  // Mercado Pago por filial (o segredo do app basta para o /link ficar vivo),
  // a cobranca SaaS (o token da conta MaWall fatura assinaturas de verdade) e
  // o token legado do PagSeguro. Nenhum deles e exigido pelo ensaio.
  for (const name of [
    'PUBLIC_PIX_ONLINE',
    'PUBLIC_CARD_ONLINE',
    'BILLING_LIFECYCLE_ENABLED',
  ] as const) {
    if (text(environment[name]) === 'true') {
      addIssue(issues, 'HOMOLOGATION_REAL_PAYMENTS_FORBIDDEN', name);
    }
  }
  for (const name of [
    'MERCADOPAGO_CLIENT_SECRET',
    'MERCADOPAGO_SAAS_ACCESS_TOKEN',
    'PAGSEGURO_TOKEN',
  ] as const) {
    if (text(environment[name])) {
      addIssue(issues, 'HOMOLOGATION_REAL_PAYMENTS_FORBIDDEN', name);
    }
  }

  // 5 — alcance externo: e-mail de verdade, cadastro de estranho, fan-out de
  // webhook para URL de terceiro, emissao fiscal, e o link de redefinicao de
  // senha devolvido no corpo da resposta PUBLICA (fora de producao
  // `AUTH_ACTION_LINK_DEV_EXPOSE=true` entrega o token a quem pedir com o
  // e-mail certo — e os e-mails do seed estao no repositorio).
  for (const name of [
    'MAIL_ENABLED',
    'SELF_SIGNUP_ENABLED',
    'WEBHOOKS_ENABLED',
    'NUVEM_FISCAL_ENABLED',
    'AUTH_ACTION_LINK_DEV_EXPOSE',
  ] as const) {
    if (text(environment[name]) === 'true') {
      addIssue(issues, 'HOMOLOGATION_EXTERNAL_REACH_FORBIDDEN', name);
    }
  }

  // 5-bis — a parede de producao que development NAO segura sozinho. Em
  // producao `IMPERSONATION_ENABLED` resolve false por SUP_01; aqui o valor
  // cru vale, e um sandbox alcancavel pela internet nao e lugar de abrir o
  // acesso de suporte que a producao ainda nao certificou.
  if (text(environment.IMPERSONATION_ENABLED) === 'true') {
    addIssue(
      issues,
      'HOMOLOGATION_BLOCKED_CAPABILITY_FORBIDDEN',
      'IMPERSONATION_ENABLED',
    );
  }

  // 5-ter — IA paga. O teto de AI_MODE e a parede de provider externo so
  // existem em producao (release-capabilities.ts); em development uma chave
  // copiada gera chamada cobrada. O ensaio do iFood nao usa IA.
  const aiProvider = text(environment.AI_PROVIDER);
  if (aiProvider && aiProvider !== 'deterministic') {
    addIssue(issues, 'HOMOLOGATION_PAID_AI_FORBIDDEN', 'AI_PROVIDER');
  }
  for (const name of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY'] as const) {
    if (text(environment[name])) {
      addIssue(issues, 'HOMOLOGATION_PAID_AI_FORBIDDEN', name);
    }
  }
  for (const name of [
    'AUTOPILOT_ENABLED',
    'INITIATIVE_ROLLOUT_ENABLED',
  ] as const) {
    if (text(environment[name]) === 'true') {
      addIssue(issues, 'HOMOLOGATION_PAID_AI_FORBIDDEN', name);
    }
  }

  // 6 — o que o ensaio exige ligado.
  for (const name of ['IFOOD_ENABLED', 'INTEGRATION_WRITES_ENABLED'] as const) {
    if (text(environment[name]) !== 'true') {
      addIssue(issues, 'HOMOLOGATION_IFOOD_DISABLED', name);
    }
  }
  // Literal `true`: `auto` passa no schema e nao acende nada (ver #6).
  if (text(environment.INTEGRATION_SYNC_ENABLED) !== 'true') {
    addIssue(issues, 'HOMOLOGATION_SYNC_DISABLED', 'INTEGRATION_SYNC_ENABLED');
  }

  // 7 — o agendador, e o consumidor do que ele agenda.
  if (text(environment.BACKGROUND_JOBS_MODE) !== 'queue') {
    addIssue(
      issues,
      'HOMOLOGATION_SCHEDULER_NOT_ARMED',
      'BACKGROUND_JOBS_MODE',
    );
  }
  const role = text(environment.BACKGROUND_JOBS_ROLE);
  if (role === 'api') {
    // Produtor sem consumidor: o job e enfileirado e nunca executado.
    addIssue(
      issues,
      'HOMOLOGATION_POLLER_HAS_NO_CONSUMER',
      'BACKGROUND_JOBS_ROLE',
    );
  } else if (role !== 'all') {
    addIssue(
      issues,
      'HOMOLOGATION_SCHEDULER_NOT_ARMED',
      'BACKGROUND_JOBS_ROLE',
    );
  }
  if (text(environment.BACKGROUND_JOBS_TOPOLOGY) === 'lanes') {
    const lanes = text(environment.BACKGROUND_JOBS_WORKER_LANES)
      .toLowerCase()
      .split(',')
      .map((lane) => lane.trim())
      .filter(Boolean);
    if (!lanes.includes('all') && !lanes.includes(POLLER_LANE)) {
      addIssue(
        issues,
        'HOMOLOGATION_POLLER_HAS_NO_CONSUMER',
        'BACKGROUND_JOBS_WORKER_LANES',
      );
    }
  }

  // 8 e 9 — as duas chaves sem as quais o ensaio para no meio: selar a
  // credencial do iFood e cadastrar o segundo fator que o step-up exige.
  if (!HEX_256_BIT.test(text(environment.SECRETS_MASTER_KEY))) {
    addIssue(issues, 'HOMOLOGATION_SECRETS_KEY_REQUIRED', 'SECRETS_MASTER_KEY');
  }
  if (!HEX_256_BIT.test(text(environment.MFA_ENCRYPTION_KEY))) {
    addIssue(issues, 'HOMOLOGATION_MFA_KEY_REQUIRED', 'MFA_ENCRYPTION_KEY');
  }

  // 10 — observabilidade fechada. Sem `METRICS_TOKEN`, fora de producao a
  // politica FALHA ABERTA (`observabilityAccessGranted`): /api/metrics,
  // /api/health/version, /api/health/fleet e /api/health/operations/outbox
  // respondem a qualquer um. O web faz proxy de /api/*, entao "sem dominio
  // publico na API" nao protege essas rotas.
  if (text(environment.METRICS_TOKEN).length < 32) {
    addIssue(
      issues,
      'HOMOLOGATION_OBSERVABILITY_TOKEN_REQUIRED',
      'METRICS_TOKEN',
    );
  }

  // 11 — segredos de sessao com a regua de producao. O schema so exige >= 32
  // caracteres e segredos distintos em producao; um sandbox na internet nao
  // merece regua menor, e segredos iguais fazem refresh valer como access.
  const jwtAccess = text(environment.JWT_ACCESS_SECRET);
  const jwtRefresh = text(environment.JWT_REFRESH_SECRET);
  if (jwtAccess.length < 32) {
    addIssue(issues, 'HOMOLOGATION_JWT_SECRET_WEAK', 'JWT_ACCESS_SECRET');
  }
  if (jwtRefresh.length < 32 || jwtRefresh === jwtAccess) {
    addIssue(issues, 'HOMOLOGATION_JWT_SECRET_WEAK', 'JWT_REFRESH_SECRET');
  }

  // 12 — origens do navegador no formato que o bootstrap aceita. A politica de
  // origem e construida DEPOIS deste preflight e lanca em qualquer entrada com
  // caminho, query, hash ou credencial (`browser-origin-policy.ts`): o boot
  // passaria aqui e morreria em seguida, sem nomear a variavel.
  for (const name of ['CORS_ORIGIN', 'FRONTEND_URL'] as const) {
    const raw = text(environment[name]);
    if (!raw) continue;
    const entries = raw
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (entries.length === 0 || entries.some((entry) => !isPureOrigin(entry))) {
      addIssue(issues, 'HOMOLOGATION_BROWSER_ORIGIN_INVALID', name);
    }
  }

  // O schema continua valendo: um env que nao passa nele nao sobe em lugar
  // nenhum. Rodado por ultimo para que os motivos acima aparecam primeiro.
  const parsed = envSchema.safeParse(environment);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      addIssue(
        issues,
        'HOMOLOGATION_ENV_SCHEMA_INVALID',
        String(issue.path[0] ?? 'ENV'),
      );
    }
  }

  return { ok: issues.length === 0, issues };
}

/**
 * O nome do banco e o ULTIMO segmento do caminho da URL. Extraido sem `new URL`
 * porque uma senha com caractere especial derruba o parser e a excecao viraria
 * um boot que passa por engano — aqui, falha de leitura e recusa (codigo
 * `HOMOLOGATION_DATABASE_URL_UNREADABLE`), nunca permissao.
 */
function databaseNameOf(url: string): string | null {
  if (!url) return null;
  const semQuery = url.split('?')[0] ?? '';
  // O nome vive DEPOIS da autoridade. Procurar a ultima barra sem pular o
  // `://` faz `postgresql://host:5432` (sem banco nenhum) devolver `host:5432`
  // como se fosse o nome — e um host que por acaso contivesse `staging` viraria
  // permissao. O corte comeca no fim do esquema.
  const esquema = semQuery.indexOf('://');
  const depois = esquema < 0 ? semQuery : semQuery.slice(esquema + 3);
  const barra = depois.indexOf('/');
  if (barra < 0) return null;
  const nome = depois.slice(barra + 1).toLowerCase();
  return nome.length > 0 && !nome.includes('/') ? nome : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * A mesma regra de `normalizeOrigin` em `security/browser-origin-policy.ts`,
 * repetida aqui em vez de importada: o preflight roda como CLI compilado antes
 * do bootstrap, e um import que puxasse o modulo de seguranca inteiro (e o que
 * ele importa) para dentro de um processo que so le strings seria mais
 * superficie do que prova. Se a regra de la mudar, o spec do preflight
 * (caso das origens) e o que acusa a deriva.
 */
function isPureOrigin(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    if (url.username || url.password || url.search || url.hash) return false;
    return url.pathname === '/' || url.pathname === '';
  } catch {
    return false;
  }
}

function addIssue(
  issues: HomologationDeployIssue[],
  code: string,
  name: string,
) {
  if (issues.some((issue) => issue.code === code && issue.name === name))
    return;
  issues.push({ code, name });
}

export function homologationDeployPreflightCli(
  environment: Record<string, unknown> = process.env,
  write: (line: string) => void = (line) => console.log(line),
): 0 | 1 {
  try {
    const preflight = checkHomologationDeploy(environment);
    if (preflight.ok) {
      write(
        JSON.stringify({
          code: 'HOMOLOGATION_DEPLOY_PREFLIGHT_OK',
          name: 'homologacao',
        }),
      );
      return 0;
    }
    for (const issue of preflight.issues) write(JSON.stringify(issue));
    return 1;
  } catch {
    write(
      JSON.stringify({
        code: 'HOMOLOGATION_DEPLOY_PREFLIGHT_INTERNAL_ERROR',
        name: 'PREFLIGHT',
      }),
    );
    return 1;
  }
}

if (require.main === module) {
  process.exitCode = homologationDeployPreflightCli();
}
