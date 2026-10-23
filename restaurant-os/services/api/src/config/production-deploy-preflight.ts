import { isIP } from 'node:net';

import { envSchema, type Env } from './env.schema';
import {
  RedisConfigurationError,
  resolveRedisConnection,
} from './redis-connection';
import {
  productionApprovedAiProvider,
  releaseCapabilityIssues,
} from './release-capabilities';
import { unclassifiedProviderCommandTypes } from '../integrations/provider-command-journal';
import { configuredOrigins } from '../security/browser-origin-policy';
import { isValidProductionTrustProxy } from './trust-proxy';
import { tenantGuardEntrypointIssues } from './tenant-guard-entrypoint';

export type ProductionDeployProfile = 'api' | 'worker' | 'consumer';

export interface ProductionDeployIssue {
  code: string;
  name: string;
}

export interface ProductionDeployPreflightResult {
  ok: boolean;
  issues: ProductionDeployIssue[];
}

const LOCAL_HOSTNAMES = new Set([
  'localhost',
  '0.0.0.0',
  '::',
  '::1',
  'host.docker.internal',
]);

const AI_SCHEMA_ISSUE_CODES: Readonly<Record<string, string>> = {
  OPENAI_API_KEY: 'AI_OPENAI_API_KEY_REQUIRED',
  AI_SAFETY_IDENTIFIER_SECRET: 'AI_SAFETY_IDENTIFIER_SECRET_REQUIRED',
  AI_DAILY_COST_CAP_CENTS: 'AI_LEGACY_COST_CAP_INVALID',
  AI_ANTHROPIC_ROLLBACK_ENABLED: 'AI_ANTHROPIC_ROLLBACK_ACK_REQUIRED',
  ANTHROPIC_API_KEY: 'AI_ANTHROPIC_API_KEY_REQUIRED',
  OPENAI_STORE_RESPONSES: 'AI_RESPONSE_STORAGE_FORBIDDEN',
};

/**
 * Valida o contrato efetivo do deploy sem serializar nenhum valor recebido.
 * O schema sempre roda como producao; NODE_ENV e validado separadamente para
 * impedir que seu default de desenvolvimento esconda uma configuracao ausente.
 */
export function checkProductionDeploy(
  environment: Record<string, unknown>,
  profile: ProductionDeployProfile,
): ProductionDeployPreflightResult {
  const issues: ProductionDeployIssue[] = [];

  if (environment.NODE_ENV !== 'production') {
    addIssue(issues, 'NODE_ENV_NOT_PRODUCTION', 'NODE_ENV');
  }
  if (
    environment.MFA_ENCRYPTION_KEY_VERSION === undefined ||
    environment.MFA_ENCRYPTION_KEY_VERSION === ''
  ) {
    addIssue(
      issues,
      'MFA_ENCRYPTION_KEY_VERSION_REQUIRED',
      'MFA_ENCRYPTION_KEY_VERSION',
    );
  }

  // As paredes condicionais sao avaliadas sobre o env cru antes do schema.
  // Assim uma ativacao proibida nao fica escondida por uma segunda falha de
  // configuracao (por exemplo, provider sem chave ou webhook sem Kafka).
  //
  // A parede de certificacao INT-01 vive em releaseCapabilityIssues; a prova de
  // durabilidade abaixo e defesa adicional e independente. Mesmo uma futura
  // remocao revisada do stop-ship nao libera comando sem recibo e desfecho
  // classificado para cada tipo de escrita externa.
  checkConditionalExternalProviders(environment, issues);
  if (
    environment.IFOOD_ORDERS_ENABLED === 'true' ||
    environment.IFOOD_MANAGEMENT_ENABLED === 'true'
  ) {
    if (environment.INTEGRATION_SYNC_ENABLED !== 'true')
      addIssue(
        issues,
        environment.IFOOD_ORDERS_ENABLED === 'true'
          ? 'IFOOD_ORDERS_SYNC_REQUIRED'
          : 'IFOOD_MANAGEMENT_SYNC_REQUIRED',
        'INTEGRATION_SYNC_ENABLED',
      );
    if (
      !/^[A-Za-z0-9+/]{43}=$/.test(text(environment.IFOOD_PRODUCTION_GRANT_KEY))
    )
      addIssue(
        issues,
        'IFOOD_PRODUCTION_GRANT_KEY_REQUIRED',
        'IFOOD_PRODUCTION_GRANT_KEY',
      );
  }
  checkProviderWriteDurability(environment, issues);
  checkTenantGuardRollout(environment, profile, issues);
  for (const issue of releaseCapabilityIssues({
    ...environment,
    NODE_ENV: 'production',
  })) {
    addIssue(issues, issue.code, issue.name);
  }

  const parsed = envSchema.safeParse({
    ...environment,
    NODE_ENV: 'production',
  });

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const name =
        typeof issue.path[0] === 'string' ? issue.path[0] : 'ENVIRONMENT';
      if (
        name === 'KAFKA_BROKERS' &&
        environment.KAFKA_ENABLED === 'true' &&
        !hasConfiguredKafkaBroker(environment.KAFKA_BROKERS)
      ) {
        addIssue(issues, 'KAFKA_BROKERS_REQUIRED', 'KAFKA_BROKERS');
        continue;
      }
      if (
        name === 'SECRETS_MASTER_KEY' &&
        (environment.NUVEM_FISCAL_ENABLED === 'true' ||
          environment.WEBHOOKS_ENABLED === 'true')
      ) {
        addIssue(issues, 'SECRETS_MASTER_KEY_REQUIRED', 'SECRETS_MASTER_KEY');
        continue;
      }
      if (
        name === 'OUTBOX_RELAY_ENABLED' &&
        environment.OUTBOX_RELAY_ENABLED === 'true'
      ) {
        addIssue(issues, 'OUTBOX_KAFKA_REQUIRED', 'KAFKA_ENABLED');
        continue;
      }
      if (name === 'KAFKA_CONSUMER_TOPICS') {
        addIssue(
          issues,
          'KAFKA_CONSUMER_TOPICS_INVALID',
          'KAFKA_CONSUMER_TOPICS',
        );
        continue;
      }
      if (name === 'KAFKA_CONSUMER_DLQ_TOPIC') {
        addIssue(
          issues,
          'KAFKA_CONSUMER_DLQ_TOPIC_INVALID',
          'KAFKA_CONSUMER_DLQ_TOPIC',
        );
        continue;
      }
      if (name === 'REALTIME_REDIS_EMITTER_ENABLED') {
        addIssue(
          issues,
          'REALTIME_REDIS_EMITTER_REQUIRED',
          'REALTIME_REDIS_EMITTER_ENABLED',
        );
        continue;
      }
      if (
        name === 'REDIS_URL' ||
        name === 'REDIS_HOST' ||
        name === 'REDIS_PORT'
      ) {
        addIssue(issues, 'REDIS_ENDPOINT_INVALID', name);
        continue;
      }
      if (name === 'FLEET_PROCESS_ROLE') {
        addIssue(issues, 'FLEET_PROCESS_ROLE_INVALID', 'FLEET_PROCESS_ROLE');
        continue;
      }
      const aiIssueCode = AI_SCHEMA_ISSUE_CODES[name];
      if (aiIssueCode) {
        addIssue(issues, aiIssueCode, name);
        continue;
      }
      // O schema so sabe dizer "muito curto" (1..31 caracteres), e um token
      // curto nem chega a dar erro de autenticacao: derruba a validacao do env
      // no boot do processo. Ausente e curto tem a MESMA correcao — gerar um
      // segredo de 32+ caracteres —, entao o operador recebe um unico codigo.
      if (name === 'METRICS_TOKEN') {
        addIssue(issues, 'METRICS_TOKEN_REQUIRED', 'METRICS_TOKEN');
        continue;
      }
      // Chave VAPID curta demais e chave VAPID ausente tem a MESMA correcao —
      // gerar o par com `pnpm --filter api gerar:chaves-vapid` e regravar as
      // duas linhas. Um unico codigo evita que o operador procure dois defeitos
      // diferentes onde ha um so.
      if (
        name === 'VAPID_PUBLIC_KEY' ||
        name === 'VAPID_PRIVATE_KEY' ||
        name === 'VAPID_SUBJECT'
      ) {
        addIssue(issues, 'ALERT_PUSH_CHANNEL_REQUIRED', name);
        continue;
      }
      if (name === 'TENANT_GUARD_CANARY_SCOPES') {
        addIssue(
          issues,
          'TENANT_GUARD_CANARY_SCOPES_INVALID',
          'TENANT_GUARD_CANARY_SCOPES',
        );
        continue;
      }
      if (name === 'TENANT_GUARD_MODE') {
        addIssue(
          issues,
          'TENANT_GUARD_CANARY_PROCESS_UNSAFE',
          'TENANT_GUARD_MODE',
        );
        continue;
      }
      if (name === 'PUBLIC_STORE_TOKEN_SECRET_PREVIOUS') {
        addIssue(
          issues,
          'PUBLIC_STORE_TOKEN_KEYRING_INVALID',
          'PUBLIC_STORE_TOKEN_SECRET_PREVIOUS',
        );
        continue;
      }
      if (
        name === 'PUBLIC_STORE_HMAC_VERSION' ||
        name === 'PUBLIC_STORE_HMAC_PREVIOUS_VERSION'
      ) {
        addIssue(issues, 'PUBLIC_STORE_TOKEN_KEYRING_VERSION_INVALID', name);
        continue;
      }
      // A admissao do canario (D6, 02/10/2026): segredo curto, slug fora do
      // formato, uma sem a outra ou segredo repetido tem a MESMA correcao —
      // gerar um segredo proprio de 32+ caracteres e gravar as DUAS envs
      // juntas, na API e (o segredo) no synthetic-monitor. Um codigo so.
      if (
        name === 'SYNTHETIC_MONITOR_ADMISSION_SECRET' ||
        name === 'SYNTHETIC_MONITOR_STORE_SLUG'
      ) {
        addIssue(issues, 'SYNTHETIC_MONITOR_ADMISSION_INVALID', name);
        continue;
      }
      // A ponte da loja (X11, 02/10/2026): curto ou repetido tem uma correcao
      // so — gerar um segredo proprio de 32+ e gravar o MESMO em `api` e `menu`.
      if (name === 'STOREFRONT_CLIENT_IP_SECRET') {
        addIssue(issues, 'STOREFRONT_CLIENT_IP_SECRET_INVALID', name);
        continue;
      }
      addIssue(issues, 'ENV_SCHEMA_INVALID', name);
    }

    return result(issues);
  }

  checkProfile(parsed.data, profile, issues);
  // Recebe o environment CRU: precisamos distinguir "ausente" de "default do
  // schema". `TRUST_PROXY` e `TENANT_GUARD_MODE` sao ambos `.optional()`, entao
  // `parsed.data` nao consegue provar que o operador os declarou.
  checkProxyAndIsolation(environment, profile, issues);
  checkBrowserBoundary(environment, profile, issues);
  checkAlertChannel(environment, profile, issues);
  checkRedis(parsed.data, issues);
  checkObservability(parsed.data, profile, issues);
  checkKafkaAndOutbox(parsed.data, issues);
  checkKafkaConsumer(environment, profile, issues);
  checkPausedAutonomy(parsed.data, issues);
  checkSinapseQueueCapacity(parsed.data, issues);
  checkReleaseIdentity(environment, issues);
  // Recebe o environment CRU pelo mesmo motivo de `checkProxyAndIsolation`: as
  // duas chaves tem default no schema, entao `parsed.data` responde 'false'
  // tanto para "o dono decidiu nao ligar" quanto para "ninguem sabia que a
  // variavel existia" — e a diferenca entre as duas e o ponto inteiro deste
  // preflight.
  checkRetentionDecision(environment, issues);

  return result(issues);
}

/**
 * O PRAZO DE GUARDA PRECISA DE UMA DECISAO ESCRITA — 29/08/2026.
 *
 * O QUE ESTAVA ERRADO. `RETENTION_SWEEP_ENABLED` e `RETENTION_PURGE_ENABLED`
 * nasceram com default `'false'` e nunca foram declaradas em lugar nenhum: nao
 * estavam no schema, nao estavam aqui, nao estavam em nenhum documento de
 * deploy. O motor de retencao inteiro — politica versionada, arquivo cifrado,
 * legal hold, o relogio diario de 26/08 — existia e nao rodava, e NADA ficava
 * vermelho por causa disso. Um prazo de guarda que depende de alguem descobrir
 * que a variavel existe nao e um prazo de guarda.
 *
 * O QUE ESTE CHECK NAO FAZ: ligar a purga. Apagar dado de cliente em producao e
 * ato do dono, e um preflight que ligasse sozinho estaria fazendo exatamente o
 * que a LGPD chama de tratamento sem decisao de quem responde por ele.
 *
 * O QUE ELE FAZ: torna a OMISSAO visivel. Declarar `false` passa — e passa em
 * silencio, porque e uma decisao. Nao declarar reprova, com o nome da variavel
 * na tela de quem esta subindo o deploy.
 */
function checkRetentionDecision(
  environment: Record<string, unknown>,
  issues: ProductionDeployIssue[],
) {
  const sweep = text(environment.RETENTION_SWEEP_ENABLED);
  const purge = text(environment.RETENTION_PURGE_ENABLED);

  for (const [name, value] of [
    ['RETENTION_SWEEP_ENABLED', sweep],
    ['RETENTION_PURGE_ENABLED', purge],
  ] as const) {
    if (value !== 'true' && value !== 'false') {
      addIssue(issues, 'RETENTION_DECISION_REQUIRED', name);
    }
  }

  /*
   * AS DUAS CHAVES EM SERIE, e a armadilha que elas escondem.
   *
   * `RetentionMonitor.habilitado()` exige AS DUAS. Ligar so o agendador nao
   * produz erro nenhum: `onModuleInit` registra "Relogio de retencao
   * desabilitado (flag)" e volta — a mesma linha que apareceria se ninguem
   * tivesse ligado nada. Quem ligou leria o log, veria o relogio parado e nao
   * teria como saber qual das duas faltou.
   */
  if (sweep === 'true' && purge !== 'true') {
    addIssue(
      issues,
      'RETENTION_SWEEP_WITHOUT_PURGE',
      'RETENTION_PURGE_ENABLED',
    );
  }
}

function checkReleaseIdentity(
  environment: Record<string, unknown>,
  issues: ProductionDeployIssue[],
) {
  const explicit = text(environment.APP_GIT_SHA);
  const platform = text(environment.RAILWAY_GIT_COMMIT_SHA);
  if (!explicit && !platform) {
    addIssue(issues, 'RELEASE_SHA_REQUIRED', 'APP_GIT_SHA');
  }
  if (explicit && platform && explicit !== platform) {
    addIssue(issues, 'RELEASE_SHA_CONFLICT', 'APP_GIT_SHA');
  }
}

function checkTenantGuardRollout(
  environment: Record<string, unknown>,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  const mode = text(environment.TENANT_GUARD_MODE);
  if (mode !== 'enforce' && mode !== 'canary') {
    addIssue(issues, 'TENANT_GUARD_MODE_ENFORCE_REQUIRED', 'TENANT_GUARD_MODE');
    return;
  }
  if (mode !== 'canary') {
    if (text(environment.TENANT_GUARD_CANARY_SCOPES)) {
      addIssue(
        issues,
        'TENANT_GUARD_CANARY_SCOPES_FORBIDDEN',
        'TENANT_GUARD_CANARY_SCOPES',
      );
    }
    return;
  }
  for (const code of tenantGuardEntrypointIssues(environment, profile)) {
    addIssue(
      issues,
      code,
      code === 'TENANT_GUARD_CANARY_SCOPES_INVALID'
        ? 'TENANT_GUARD_CANARY_SCOPES'
        : 'TENANT_GUARD_MODE',
    );
  }
}

function checkPausedAutonomy(env: Env, issues: ProductionDeployIssue[]) {
  if (env.AUTOPILOT_ENABLED === 'true') {
    addIssue(issues, 'AUTOPILOT_ROLLOUT_PAUSED', 'AUTOPILOT_ENABLED');
  }
  if (env.INITIATIVE_ROLLOUT_ENABLED === 'true') {
    addIssue(issues, 'INITIATIVE_ROLLOUT_PAUSED', 'INITIATIVE_ROLLOUT_ENABLED');
  }
}

/*
 * PAGSEGURO_TOKEN NAO E MAIS UMA PAREDE DE DEPLOY (18/08/2026).
 *
 * O QUE EXISTIA AQUI. `checkPagSeguroIdempotency` reprovava o deploy INTEIRO —
 * cozinha, salao, caixa, entregas — assim que a credencial do PagBank tivesse
 * qualquer valor. Nao era exagero de zelo: as quatro rotas de pagamento eram
 * `CANONICAL_DEFAULT_OFF`, e nesse estado o interceptor lanca
 * `IDEMPOTENCY_DEFAULT_OFF_CAPABILITY_ENABLED` — com a credencial presente elas
 * respondiam 500 por construcao. A parede evitava um deploy que so descobriria
 * isso no primeiro cliente tentando pagar.
 *
 * POR QUE ELA SAIU. A condicao que ela vigiava deixou de existir. As quatro
 * rotas foram classificadas de verdade: `pix-charges` e `refund` viraram
 * comandos com recibo (`payment.pix-charge.create` e `payment.charge.refund`),
 * e `refresh`/`reconcile` viraram `PROVIDER_CONVERGENCE`, cuja exatidao vem da
 * chave derivada `payment-charge:{id}` — nao da chave HTTP do cliente. Nenhuma
 * delas ainda depende de `PAGSEGURO_TOKEN` para escolher entre parede e recibo,
 * entao a credencial nao ativa nada que o contrato recuse.
 *
 * O que impede a parede de voltar por acidente e o inventario de rotas
 * (`http-idempotency-route-inventory.spec.ts`): uma rota nova de pagamento em
 * `CANONICAL_DEFAULT_OFF` sob `PAGSEGURO_TOKEN` reprova la, na revisao, em vez
 * de derrubar o deploy da loja inteira aqui.
 */

/**
 * Credencial ou ativacao de provider tambem e uma ativacao parcial: mesmo com
 * AI_MODE efetivamente off, deixa o processo pronto para enviar dados por uma
 * refatoracao que leia apenas o provider.
 *
 * O beta aceita um unico provedor de rede: o Claude, com o aceite explicito
 * do dono (`AI_PROVIDER=anthropic` + `AI_PRODUCTION_APPROVED_PROVIDER=
 * anthropic`, liberado em 09/10/2026 — BLK-AI-CLAUDE-001). Chave do Claude sem
 * esse par e ativacao parcial. A OpenAI esta em retirada (BLK-AI-RETIRE-001):
 * provider e chave dela continuam recusados, com ou sem aceite.
 */
function checkConditionalExternalProviders(
  environment: Record<string, unknown>,
  issues: ProductionDeployIssue[],
) {
  const provider = text(environment.AI_PROVIDER);
  const claudeApproved = productionApprovedAiProvider(environment);
  if (provider === 'anthropic' && !claudeApproved) {
    addIssue(issues, 'AI_CLAUDE_PRODUCTION_NOT_APPROVED', 'AI_PROVIDER');
  } else if (
    provider &&
    provider !== 'deterministic' &&
    provider !== 'anthropic'
  ) {
    addIssue(issues, 'AI_EXTERNAL_PROVIDER_NOT_CERTIFIED', 'AI_PROVIDER');
  }
  if (text(environment.ANTHROPIC_API_KEY) && !claudeApproved) {
    addIssue(issues, 'AI_CLAUDE_PRODUCTION_NOT_APPROVED', 'ANTHROPIC_API_KEY');
  }
  if (text(environment.OPENAI_API_KEY)) {
    addIssue(
      issues,
      'AI_EXTERNAL_PROVIDER_KEY_NOT_CERTIFIED',
      'OPENAI_API_KEY',
    );
  }
  if (environment.AI_ANTHROPIC_ROLLBACK_ENABLED === 'true') {
    addIssue(
      issues,
      'AI_EXTERNAL_PROVIDER_NOT_CERTIFIED',
      'AI_ANTHROPIC_ROLLBACK_ENABLED',
    );
  }
  // Webhook de parceiro e fan-out de saida pertencem ao mesmo pacote INT-01.
  // Nao basta o runtime depender de outras flags: um candidato de producao
  // recusa o opt-in cru ate homologacao real e evidência same-SHA.
  for (const name of ['IFOOD_WEBHOOK_ENABLED', 'WEBHOOKS_ENABLED'] as const) {
    if (environment[name] === 'true') {
      addIssue(issues, 'INT_01_NOT_CERTIFIED', name);
    }
  }
  // O header de homologacao do Financial v3 faz o iFood responder dado
  // SINTETICO de homologacao. Em producao isso seria comissao, repasse e
  // conciliacao inventados com carimbo de extrato real — a tela financeira
  // inteira mentiria para o dono. E parede propria (nao INT-01) porque
  // continua proibido mesmo depois da certificacao do provedor.
  if (environment.IFOOD_FINANCIAL_HOMOLOGATION_HEADER === 'true') {
    addIssue(
      issues,
      'FINANCIAL_HOMOLOGATION_HEADER_IN_PRODUCTION',
      'IFOOD_FINANCIAL_HOMOLOGATION_HEADER',
    );
  }
}

/**
 * ESCREVER NO PROVIDER SO E LIBERADO COM RECIBO QUE SABE O QUE FAZER NA DUVIDA.
 *
 * A parede antiga (`PROVIDER_IDEMPOTENCY_REQUIRED` ligada apenas a
 * `INTEGRATION_WRITES_ENABLED=true`) tratava a escrita como proibida por
 * natureza. Isso e o oposto do objetivo: o recibo duravel EXISTE — o
 * `ProviderCommandJournal` grava a intencao antes do fio, com chave
 * idempotente estavel, e `nextCommandState` carimba o desfecho. O que faltava
 * era a decisao do caso INDETERMINADO, e ela agora vive em
 * `PROVIDER_COMMAND_REPLAY_SAFETY`, comando a comando.
 *
 * Entao a pergunta do boot mudou de "a escrita esta ligada?" para "todo
 * comando que pode sair tem desfecho classificado?". Um comando sem
 * classificacao nao e um detalhe de estilo: e um caminho onde a decisao entre
 * reconciliar e disparar de novo nunca foi tomada por ninguem.
 *
 * A checagem TEM COMO reprovar, e nao e decorativa. O enum de comandos deste
 * repositorio cresce por migration antes de o client Prisma conhecer o valor —
 * o proprio `ifood.adapter.ts` compara varios comandos por string com essa
 * justificativa escrita. Logo, um comando novo entra sem que nenhum erro de
 * compilacao apareca, e so uma leitura de RUNTIME do enum percebe a falta. E
 * ela percebe onde importa: a imagem de producao e construida com
 * `prisma generate`, entao o client que este processo carrega SEMPRE conhece o
 * enum inteiro do schema — o descompasso client-velho e fenomeno de maquina de
 * desenvolvimento, nao de deploy.
 *
 * O import de `provider-command-journal` traz `@prisma/client` para um arquivo
 * que ate aqui nao dependia dele. E aceitavel porque nao cria modo de falha
 * novo: sem client gerado a API inteira nao sobe (todo servico o importa), e um
 * preflight que passasse nesse cenario estaria dando um "ok" sobre uma imagem
 * morta. O modulo importado nao puxa Nest, banco nem rede — so `node:crypto` e
 * o enum.
 *
 * Cobrado somente com a escrita LIGADA: com ela desligada nenhum comando sai,
 * e recusar o boot por um contrato incompleto que ninguem pode exercer seria a
 * mesma proibicao cega que esta funcao substitui.
 */
function checkProviderWriteDurability(
  environment: Record<string, unknown>,
  issues: ProductionDeployIssue[],
) {
  if (
    environment.INTEGRATION_WRITES_ENABLED !== 'true' &&
    environment.IFOOD_ORDERS_ENABLED !== 'true' &&
    environment.IFOOD_MANAGEMENT_ENABLED !== 'true'
  )
    return;
  if (unclassifiedProviderCommandTypes().length > 0) {
    addIssue(
      issues,
      'PROVIDER_IDEMPOTENCY_REQUIRED',
      'INTEGRATION_WRITES_ENABLED',
    );
  }
}

/*
 * O QUE EXISTIA AQUI, E POR QUE SAIU EM 18/08/2026.
 *
 * `checkPublicPixDurability` recusava `PUBLIC_PIX_ONLINE=true` com
 * `PUBLIC_PIX_REFUND_DURABILITY_REQUIRED`. A justificativa escrita era precisa e
 * nomeava a condicao de saida: "o estorno do provedor ainda nao tem RefundIntent
 * atomico anterior ao fio. Ate existir intent persistido e consumidor de
 * retomada, o Pix do storefront permanece uma parede externa".
 *
 * As TRES condicoes passaram a existir, e foram conferidas uma a uma antes de
 * remover — guarda de dinheiro nao se apaga por conveniencia:
 *
 *   1. INTENT PERSISTIDO — `model RefundIntent` no schema, com
 *      `paymentChargeId @unique`, que deduplica manual x cancelamento x expiracao.
 *   2. OUTBOX JUNTO DA DECISAO — `refund-intent.service.ts` grava intent e outbox
 *      na MESMA transacao; nenhum fio externo e tocado no request.
 *   3. CONSUMIDOR DE RETOMADA — o worker do PX-02 faz provider-first e so
 *      compensa o razao com recibo autoritativo. ATENCAO (corrigido em
 *      27/08/2026): a versao original desta nota dizia que quem o injetava era
 *      o `pix-charge-reconciler.monitor` — premissa FALSA em producao, porque
 *      aquele monitor exige `legacyTimers` (inline/dev) e o modo real de
 *      producao e queue. A condicao 3 so passou a ser verdadeira com o job de
 *      fila `payment.reconcile` (BackgroundJobProcessor, lane critica, 5 min,
 *      ligado por padrao), que chama `RefundIntentService.processDue`.
 *
 * Ou seja: esta parede foi construida esperando um trabalho que foi entregue —
 * mas a condicao 3 ficou meses sendo atendida apenas em desenvolvimento, e o
 * registro acima existe para que ninguem volte a aceitar um monitor inline
 * como consumidor de producao. O que a mantinha de pe era a propria checagem,
 * nao o risco que ela descrevia.
 *
 * Esta checagem especifica saiu por merito: a condicao escrita foi cumprida.
 *
 * ATUALIZACAO 25/08/2026 — o stop-ship mais amplo de PUBLIC_PIX_ONLINE, que
 * esta nota dizia continuar de pe, tambem saiu. Emissao/settle/reconcile foram
 * fechados no mesmo candidato e estao provados contra o provedor real; a prova
 * financeira externa (conciliacao D+1) ficou como canario com criterio de
 * reversao, porque a API de extrato do PagBank nao tem ambiente de teste e a
 * parede proibia justamente a cobranca que geraria o extrato. O registro
 * completo — incluindo o que reverte — vive em release-capabilities.ts.
 */

function checkSinapseQueueCapacity(env: Env, issues: ProductionDeployIssue[]) {
  const enabledCycles = [
    env.PATTERN_MONITOR_ENABLED,
    env.OUTCOME_MONITOR_ENABLED,
    env.CONSOLIDATION_MONITOR_ENABLED,
  ].filter((value) => value === 'true').length;
  const analyticCapacity = Math.max(0, env.BACKGROUND_JOBS_CONCURRENCY - 1);
  if (enabledCycles > analyticCapacity) {
    addIssue(
      issues,
      'SINAPSE_QUEUE_CAPACITY_EXCEEDED',
      'BACKGROUND_JOBS_CONCURRENCY',
    );
  }
}

export function productionDeployPreflightCli(
  argv: readonly string[] = process.argv.slice(2),
  environment: Record<string, unknown> = process.env,
  write: (line: string) => void = (line) => console.log(line),
): 0 | 1 {
  const profile = argv[0];
  if (profile !== 'api' && profile !== 'worker' && profile !== 'consumer') {
    write(
      JSON.stringify({
        code: 'DEPLOY_PROFILE_INVALID',
        name: 'DEPLOY_PROFILE',
      }),
    );
    return 1;
  }

  try {
    const preflight = checkProductionDeploy(environment, profile);
    if (preflight.ok) {
      write(
        JSON.stringify({
          code: 'PRODUCTION_DEPLOY_PREFLIGHT_OK',
          name: profile,
        }),
      );
      return 0;
    }

    for (const issue of preflight.issues) {
      write(JSON.stringify(issue));
    }
    return 1;
  } catch {
    write(
      JSON.stringify({
        code: 'PRODUCTION_DEPLOY_PREFLIGHT_INTERNAL_ERROR',
        name: 'PREFLIGHT',
      }),
    );
    return 1;
  }
}

/**
 * Dois controles que o preflight nao cobria e cujo defeito e SILENCIOSO: nada
 * quebra visivelmente quando estao errados, e por isso um ambiente novo sobe
 * comprometido sem aviso.
 *
 * TRUST_PROXY — atras de um reverse proxy (a Railway e um), sem `trust proxy`
 * o Express reporta o IP DO PROXY em `req.ip` para 100% das requisicoes. Isso
 * colapsa o tracker do rate limit (redis-throttler.storage.ts usa `req.ip`) num
 * unico bucket global: o teto de 5/min do /auth/login passa a valer para a
 * plataforma inteira, e a auditoria grava o balanceador no lugar do cliente.
 * Todas as defesas por IP (lockout, throttle, enumeracao) ficam sobre chao falso.
 *
 * TENANT_GUARD_MODE — produção aceita `canary` apenas no candidate API seguro,
 * ou `enforce` na frota promovida. `log` entrega a resposta após observar a
 * violação e `off` remove o guard; ambos são incompatíveis com produção.
 */
function checkProxyAndIsolation(
  environment: Record<string, unknown>,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  // Só a API termina requisição HTTP; worker e consumer não têm `req.ip`.
  if (profile === 'api') {
    const trustProxy =
      typeof environment.TRUST_PROXY === 'string'
        ? environment.TRUST_PROXY.trim()
        : '';
    // `api.bootstrap.ts` so aplica `app.set('trust proxy', ...)` quando a
    // variavel tem conteudo; 'false' e string vazia deixam o Express no default
    // (desligado), que e exatamente o estado silenciosamente quebrado.
    if (!trustProxy || trustProxy.toLowerCase() === 'false') {
      addIssue(issues, 'TRUST_PROXY_REQUIRED', 'TRUST_PROXY');
    } else if (!isValidProductionTrustProxy(trustProxy)) {
      addIssue(issues, 'TRUST_PROXY_INVALID', 'TRUST_PROXY');
    }
  }
}

function checkBrowserBoundary(
  environment: Record<string, unknown>,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  if (profile !== 'api') return;

  if (!text(environment.LOG_PSEUDONYM_KEY)) {
    addIssue(issues, 'LOG_PSEUDONYM_KEY_REQUIRED', 'LOG_PSEUDONYM_KEY');
  }

  if (environment.PARTNER_API_DOCS_ENABLED === 'true') {
    addIssue(
      issues,
      'PARTNER_API_DOCS_PRODUCTION_FORBIDDEN',
      'PARTNER_API_DOCS_ENABLED',
    );
  }

  const adminSources: Array<[string, string]> = [
    ['CORS_ORIGIN', text(environment.CORS_ORIGIN)],
    ['FRONTEND_URL', text(environment.FRONTEND_URL)],
  ];
  const adminOrigins = productionOrigins(adminSources, issues);
  if (adminOrigins.length === 0) {
    addIssue(issues, 'BROWSER_ADMIN_ORIGIN_REQUIRED', 'CORS_ORIGIN');
  }

  const publicOrigins = productionOrigins(
    [['PUBLIC_STORE_ORIGIN', text(environment.PUBLIC_STORE_ORIGIN)]],
    issues,
  );
  if (environment.PUBLIC_STORE_ENABLED === 'true') {
    if (publicOrigins.length === 0) {
      addIssue(issues, 'PUBLIC_STORE_ORIGIN_REQUIRED', 'PUBLIC_STORE_ORIGIN');
    }
    if (publicOrigins.some((origin) => adminOrigins.includes(origin))) {
      addIssue(
        issues,
        'PUBLIC_STORE_ORIGIN_NOT_ISOLATED',
        'PUBLIC_STORE_ORIGIN',
      );
    }
  }
}

/**
 * DETECTOR LIGADO EXIGE SIRENE LIGADA.
 *
 * O estado que este check torna impossivel foi medido em producao em
 * 15/08/2026 e e o pior dos tres: o motor de alertas escrevendo problema de
 * caixa, comanda e estoque no banco enquanto `VAPID_PUBLIC_KEY`,
 * `VAPID_PRIVATE_KEY` e `VAPID_SUBJECT` nao existem no servico — ou seja, um
 * detector rodando com a sirene desconectada, sem uma linha de log dizendo
 * isso. O dono acredita que sera avisado no telefone e nao sera; o alerta morre
 * dentro da tabela e so aparece se alguem abrir a Central Operacional.
 *
 * A CONDICAO E O PROPRIO MOTOR, e nao mais uma env de acknowledgement. Com
 * `ALERTS_ENGINE_ENABLED=false` o operador ja declarou, por escrito e de forma
 * visivel, que este servidor nao avisa ninguem — nao ha promessa quebrada, e o
 * arranque do transporte grita a mesma coisa de qualquer jeito
 * (`alert_push_channel_disabled`). Com `true` ou `auto` a promessa existe, e ai
 * a chave passa a ser condicao de deploy. Nao ha terceiro estado.
 *
 * `VAPID_SUBJECT` entra na exigencia mesmo tendo default no transporte: o
 * default e `mailto:ops@mawall.local`, um dominio que nao existe, e o servico
 * de push de cada navegador tem o direito de recusar entrega por isso. Uma
 * recusa dessas chega como falha por aparelho, meses depois — exatamente o tipo
 * de silencio que este preflight existe para nao deixar nascer.
 */
function checkAlertChannel(
  environment: Record<string, unknown>,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  // Somente a API instancia o transporte de push; worker e consumer criam
  // alerta pelo mesmo servico, mas a entrega sai do processo que serve HTTP.
  if (profile !== 'api') return;
  // `auto` e a ausencia da variavel resolvem para ligado num processo de
  // producao (BACKGROUND_JOBS_MODE=queue). So o `false` explicito desliga.
  if (text(environment.ALERTS_ENGINE_ENABLED) === 'false') return;

  for (const name of [
    'VAPID_PUBLIC_KEY',
    'VAPID_PRIVATE_KEY',
    'VAPID_SUBJECT',
  ] as const) {
    if (!text(environment[name])) {
      addIssue(issues, 'ALERT_PUSH_CHANNEL_REQUIRED', name);
    }
  }
}

function productionOrigins(
  sources: Array<[string, string]>,
  issues: ProductionDeployIssue[],
): string[] {
  const origins: string[] = [];
  for (const [name, raw] of sources) {
    if (!raw) continue;
    try {
      const configured = configuredOrigins(raw, name);
      if (configured.some((origin) => !isProductionHttpsOrigin(origin))) {
        addIssue(issues, 'BROWSER_ORIGIN_INVALID', name);
        continue;
      }
      origins.push(...configured);
    } catch {
      addIssue(issues, 'BROWSER_ORIGIN_INVALID', name);
    }
  }
  return [...new Set(origins)];
}

function isProductionHttpsOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' && !LOCAL_HOSTNAMES.has(url.hostname);
  } catch {
    return false;
  }
}

function checkProfile(
  env: Env,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  if (profile === 'api') {
    checkFleetProcessRole(env, 'api', issues);
    if (env.BACKGROUND_JOBS_ROLE !== 'api') {
      addIssue(issues, 'DEPLOY_PROFILE_ROLE_INVALID', 'BACKGROUND_JOBS_ROLE');
    }
    if (env.BACKGROUND_JOBS_MODE !== 'queue') {
      addIssue(issues, 'DEPLOY_PROFILE_MODE_INVALID', 'BACKGROUND_JOBS_MODE');
    }
    return;
  }

  if (env.BACKGROUND_JOBS_ROLE !== 'worker') {
    addIssue(issues, 'DEPLOY_PROFILE_ROLE_INVALID', 'BACKGROUND_JOBS_ROLE');
  }
  const expectedMode = profile === 'consumer' ? 'off' : 'queue';
  if (env.BACKGROUND_JOBS_MODE !== expectedMode) {
    addIssue(issues, 'DEPLOY_PROFILE_MODE_INVALID', 'BACKGROUND_JOBS_MODE');
  }
  if (env.WORKER_HEALTH_ENABLED !== 'true') {
    addIssue(issues, 'WORKER_HEALTH_REQUIRED', 'WORKER_HEALTH_ENABLED');
  }
  if (profile === 'consumer') {
    checkFleetProcessRole(env, 'kafka', issues);
  }
  if (profile === 'worker') {
    if (env.BACKGROUND_JOBS_TOPOLOGY !== 'lanes') {
      addIssue(
        issues,
        'BACKGROUND_JOBS_TOPOLOGY_INVALID',
        'BACKGROUND_JOBS_TOPOLOGY',
      );
    }
    const lanes = env.BACKGROUND_JOBS_WORKER_LANES.split(',')
      .map((lane) => lane.trim())
      .filter(Boolean);
    if (
      lanes.length === 1 &&
      ['critical', 'outbound', 'analytics'].includes(lanes[0] ?? '')
    ) {
      checkFleetProcessRole(
        env,
        lanes[0] as 'critical' | 'outbound' | 'analytics',
        issues,
      );
    }
    if (
      lanes.length !== 1 ||
      !['critical', 'outbound', 'analytics'].includes(lanes[0] ?? '')
    ) {
      addIssue(
        issues,
        'BACKGROUND_JOBS_WORKER_LANE_INVALID',
        'BACKGROUND_JOBS_WORKER_LANES',
      );
    }
  }
}

function checkFleetProcessRole(
  env: Env,
  expected: NonNullable<Env['FLEET_PROCESS_ROLE']>,
  issues: ProductionDeployIssue[],
) {
  if (env.FLEET_PROCESS_ROLE !== expected) {
    addIssue(issues, 'FLEET_PROCESS_ROLE_INVALID', 'FLEET_PROCESS_ROLE');
  }
}

function checkKafkaConsumer(
  environment: Record<string, unknown>,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  if (profile !== 'consumer') return;
  if (environment.KAFKA_CONSUMER_ENABLED !== 'true') {
    addIssue(issues, 'KAFKA_CONSUMER_NOT_ENABLED', 'KAFKA_CONSUMER_ENABLED');
  }
  if (!hasConfiguredKafkaBroker(environment.KAFKA_BROKERS)) {
    addIssue(issues, 'KAFKA_BROKERS_REQUIRED', 'KAFKA_BROKERS');
  }
  const topics =
    typeof environment.KAFKA_CONSUMER_TOPICS === 'string'
      ? environment.KAFKA_CONSUMER_TOPICS.split(',')
          .map((topic) => topic.trim())
          .filter(Boolean)
      : [];
  if (
    topics.length === 0 ||
    topics.some((topic) => !/^[A-Za-z0-9._-]{1,249}$/.test(topic))
  ) {
    addIssue(issues, 'KAFKA_CONSUMER_TOPICS_INVALID', 'KAFKA_CONSUMER_TOPICS');
  }
  const dlqTopic =
    typeof environment.KAFKA_CONSUMER_DLQ_TOPIC === 'string'
      ? environment.KAFKA_CONSUMER_DLQ_TOPIC.trim()
      : '';
  if (!/^[A-Za-z0-9._-]{1,249}$/.test(dlqTopic) || topics.includes(dlqTopic)) {
    addIssue(
      issues,
      'KAFKA_CONSUMER_DLQ_TOPIC_INVALID',
      'KAFKA_CONSUMER_DLQ_TOPIC',
    );
  }
  for (const [name, pattern] of [
    ['KAFKA_CONSUMER_CLIENT_ID', /^[a-zA-Z0-9._-]{1,64}$/],
    ['KAFKA_CONSUMER_GROUP_ID', /^[a-z][a-z0-9._-]{2,127}$/],
  ] as const) {
    const value = environment[name];
    if (typeof value !== 'string' || !pattern.test(value.trim())) {
      addIssue(issues, `${name}_INVALID`, name);
    }
  }
  if (
    environment.KAFKA_CONSUMER_FROM_BEGINNING !== 'false' &&
    environment.KAFKA_CONSUMER_FROM_BEGINNING !== 'true'
  ) {
    addIssue(
      issues,
      'KAFKA_CONSUMER_FROM_BEGINNING_INVALID',
      'KAFKA_CONSUMER_FROM_BEGINNING',
    );
  }
  if (environment.REALTIME_REDIS_ADAPTER_ENABLED !== 'true') {
    addIssue(
      issues,
      'REALTIME_REDIS_ADAPTER_REQUIRED',
      'REALTIME_REDIS_ADAPTER_ENABLED',
    );
  }
  if (environment.REALTIME_REDIS_EMITTER_ENABLED !== 'true') {
    addIssue(
      issues,
      'REALTIME_REDIS_EMITTER_REQUIRED',
      'REALTIME_REDIS_EMITTER_ENABLED',
    );
  }
}

function checkRedis(env: Env, issues: ProductionDeployIssue[]) {
  let endpoint: ReturnType<typeof resolveRedisConnection>;
  try {
    endpoint = resolveRedisConnection({
      get: <T = unknown>(key: string) => env[key as keyof Env] as T | undefined,
    });
  } catch (error) {
    const name =
      error instanceof RedisConfigurationError
        ? redisIssueName(error.code)
        : 'REDIS_URL';
    addIssue(issues, 'REDIS_ENDPOINT_INVALID', name);
    return;
  }
  if (!endpoint) {
    addIssue(issues, 'REDIS_ENDPOINT_REQUIRED', 'REDIS_URL');
    return;
  }
  if (!isRemoteRedisHost(endpoint.host)) {
    addIssue(
      issues,
      'REDIS_ENDPOINT_NOT_REMOTE',
      endpoint.source === 'url' ? 'REDIS_URL' : 'REDIS_HOST',
    );
  }
}

/**
 * Sem `METRICS_TOKEN` em producao, TRES rotas somem de uma vez — `/api/metrics`,
 * `/api/health/version` e `/api/health/operations/outbox` — porque as duas
 * guardas (`metrics.controller.ts` e `health.controller.ts`) falham fechado
 * quando o segredo esta ausente. E falham com 404, nao com 401: para quem
 * coleta, o alvo fica indistinguivel de "rota nao implementada", e o deploy
 * sobe com observabilidade zerada sem nenhum sinal de que a causa e credencial.
 * O preflight passava feliz nesse estado — e por isso o token nunca foi criado.
 *
 * O comprimento e medido DEPOIS do trim porque e assim que as duas guardas leem
 * o valor: um segredo de 32 caracteres com espaco na ponta vale 31 na
 * comparacao real, e uma quebra de linha colada na variavel da plataforma vira
 * um 404 silencioso em vez de erro de configuracao.
 *
 * So a API exige o token. Worker e consumer tambem expoem `/health/version`
 * (`worker-health.ts`), mas com a mesma politica fail-closed de
 * `observabilityAccessGranted`: sem o segredo a rota responde 404 e nada vaza —
 * o processo sobe integro, apenas sem sonda de versao. Ja na API o 404
 * silencioso zera a coleta de metricas inteira, que e o estado que este check
 * existe para impedir. Quem quiser sondar a versao dos workers configura
 * METRICS_TOKEN neles tambem; o preflight nao transforma isso em obrigacao.
 */
function checkObservability(
  env: Env,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  if (profile !== 'api') return;
  if (env.METRICS_ENABLED !== 'true') {
    addIssue(issues, 'METRICS_ENABLED_REQUIRED', 'METRICS_ENABLED');
  }
  if ((env.METRICS_TOKEN?.trim() ?? '').length < 32) {
    addIssue(issues, 'METRICS_TOKEN_REQUIRED', 'METRICS_TOKEN');
  }
  const storageLimitBytes = env.DATABASE_STORAGE_LIMIT_BYTES;
  if (
    typeof storageLimitBytes !== 'number' ||
    !Number.isSafeInteger(storageLimitBytes) ||
    storageLimitBytes <= 0
  ) {
    addIssue(
      issues,
      'DATABASE_STORAGE_LIMIT_REQUIRED',
      'DATABASE_STORAGE_LIMIT_BYTES',
    );
  }
}

function checkKafkaAndOutbox(env: Env, issues: ProductionDeployIssue[]) {
  const hasBrokers = hasConfiguredKafkaBroker(env.KAFKA_BROKERS);
  const kafkaEnabled =
    env.KAFKA_ENABLED === 'true' ||
    (env.KAFKA_ENABLED === 'auto' && hasBrokers);

  if (env.KAFKA_ENABLED === 'true' && !hasBrokers) {
    addIssue(issues, 'KAFKA_BROKERS_REQUIRED', 'KAFKA_BROKERS');
  }
  if (env.OUTBOX_RELAY_ENABLED === 'true' && !kafkaEnabled) {
    addIssue(issues, 'OUTBOX_KAFKA_REQUIRED', 'KAFKA_ENABLED');
  }
}

function hasConfiguredKafkaBroker(value: unknown) {
  return Boolean(
    typeof value === 'string' &&
    value.split(',').some((broker) => broker.trim().length > 0),
  );
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function isRemoteRedisHost(hostname: string) {
  if (LOCAL_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost')) {
    return false;
  }

  if (isIP(hostname) === 4) {
    return hostname.split('.')[0] !== '127';
  }

  return true;
}

function redisIssueName(code: RedisConfigurationError['code']) {
  switch (code) {
    case 'REDIS_URL_INVALID':
      return 'REDIS_URL';
    case 'REDIS_PORT_INVALID':
      return 'REDIS_PORT';
    default:
      return 'REDIS_HOST';
  }
}

function addIssue(issues: ProductionDeployIssue[], code: string, name: string) {
  if (!issues.some((issue) => issue.code === code && issue.name === name)) {
    issues.push({ code, name });
  }
}

function result(
  issues: ProductionDeployIssue[],
): ProductionDeployPreflightResult {
  issues.sort((left, right) =>
    `${left.code}:${left.name}`.localeCompare(`${right.code}:${right.name}`),
  );
  return { ok: issues.length === 0, issues };
}

if (require.main === module) {
  process.exitCode = productionDeployPreflightCli();
}
