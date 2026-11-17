import { readFile, readdir } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workflowsDirectory = resolve(root, "../.github/workflows");
const railwayDirectory = resolve(root, "deploy/railway");

// O marcador de release coordenado. Toda a §"roster" deste gate existe porque
// em 07/08/2026 a API servia `a65a8a70` e o storefront publico servia
// `5630e08b` — QUATRO commits atras — e ninguem viu: o manifesto do `menu` era
// o unico servico da aplicacao que nao observava este arquivo, entao a marca de
// release passava por ele sem pedir build. Nao era bug de codigo; era uma linha
// que faltava numa lista que ninguem afirmava.
const RELEASE_TRIGGER_PATTERN =
  "/restaurant-os/deploy/railway/RELEASE_TRIGGER.md";

/*
 * D11 (decisao do dono, onda R1, 02/10/2026): "redeploy so do servico
 * afetado". Cada servico observa SO os pacotes do workspace que consome — e
 * nunca `packages/**` inteiro, que fazia uma mudanca em `packages/contracts`
 * (so da API) reconstruir a loja e o painel. Quem prova que a lista e
 * COMPLETA (o app que passa a importar um pacote sem observa-lo reprova) e
 * `scripts/tests/railway-watch-scope.test.mjs`, que deriva o consumo do
 * `package.json` e do codigo-fonte; aqui ficam as listas exigidas.
 */
const BROAD_PACKAGES_PATTERN = "/restaurant-os/packages/**";
const MENU_PACKAGE_PATTERNS = ["/restaurant-os/packages/money-core/**"];
const WEB_PACKAGE_PATTERNS = [
  "/restaurant-os/packages/help-catalog/**",
  "/restaurant-os/packages/money-core/**",
  "/restaurant-os/packages/offline-sync/**",
];
const API_PACKAGE_PATTERNS = [
  "/restaurant-os/packages/contracts/**",
  "/restaurant-os/packages/help-catalog/**",
  "/restaurant-os/packages/money-core/**",
  "/restaurant-os/packages/offline-sync/**",
];

function forbidBroadPackages(manifest, code) {
  invariant(
    !manifest.build?.watchPatterns?.includes(BROAD_PACKAGES_PATTERN),
    code,
  );
}

// O `Custom Config File` do painel da Railway e o unico elo que o repositorio
// NAO consegue ler: se ele estiver vazio, a Railway ignora o manifesto inteiro
// e o servico roda com o que estiver no dashboard. Isso ja aconteceu — o `web`
// subiu assim e serviu producao sem CSP/HSTS ate 01/08/2026 (achado B2), e foi
// por isso que a ponte `railway.json` da raiz teve de ser inventada (ver o
// comentario longo em validateWebManifest). A unica
// alavanca versionada sobre esse campo e a tabela prescritiva do runbook
// ("configure exatamente"), entao ela e afirmada contra o roster: servico que
// existe em `deploy/railway/` e nao tem linha de painel escrita reprova aqui.
const PANEL_CONFIG_RUNBOOK = "docs/deploy-railway.md";
const PANEL_CONFIG_TABLE_HEADING = "## Configuracao dos servicos";

// Excecao NOMEADA, nunca omissao silenciosa. O broker nao e servico de
// aplicacao (imagem propria, volume persistente, fora do release coordenado) e
// tem runbook proprio; a linha de painel dele mora la. O gate exige que ela
// REALMENTE exista la — apagar a linha no runbook do broker tambem reprova, e
// e por isso que isto e um mapa de destino e nao uma lista de dispensa.
const PANEL_CONFIG_RUNBOOK_OVERRIDES = new Map([
  ["db-backup", "docs/runbooks/backup-r2.md"],
  ["db-backup-watchdog", "docs/runbooks/backup-r2.md"],
  ["redpanda", "docs/onda3-kafka-broker-railway.md"],
  ["synthetic-monitor", "docs/runbooks/synthetic-monitor.md"],
]);

const [
  webManifest,
  apiManifest,
  criticalWorkerManifest,
  outboundWorkerManifest,
  analyticsWorkerManifest,
  kafkaConsumerManifest,
  menuManifest,
  dbBackupManifest,
  dbBackupDockerfile,
  dbBackupDockerignore,
  dbBackupWatchdogManifest,
  dbBackupWatchdogDockerfile,
  dbBackupWatchdogDockerignore,
  syntheticMonitorManifest,
  syntheticMonitorDockerfile,
  syntheticMonitorDockerignore,
  syntheticMonitorEntrypoint,
  redpandaManifest,
  redpandaDockerfile,
  redpandaEntrypoint,
  redpandaSmokeProof,
  brokerDockerignore,
  sharedDockerignore,
  rootPackage,
  apiPackage,
  ciWorkflow,
  rootManifest,
  releaseTriggerDocument,
  gracefulShutdownSource,
  envSchemaSource,
  backgroundJobsServiceSource,
] = await Promise.all([
  readJson("deploy/railway/web/railway.json"),
  readJson("deploy/railway/api/railway.json"),
  readJson("deploy/railway/worker/railway.json"),
  readJson("deploy/railway/worker-outbound/railway.json"),
  readJson("deploy/railway/worker-analytics/railway.json"),
  readJson("deploy/railway/kafka-consumer/railway.json"),
  readJson("deploy/railway/menu/railway.json"),
  readJson("deploy/railway/db-backup/railway.json"),
  readText("deploy/railway/db-backup/Dockerfile"),
  readText("deploy/railway/db-backup/Dockerfile.dockerignore"),
  readJson("deploy/railway/db-backup-watchdog/railway.json"),
  readText("deploy/railway/db-backup-watchdog/Dockerfile"),
  readText("deploy/railway/db-backup-watchdog/Dockerfile.dockerignore"),
  readJson("deploy/railway/synthetic-monitor/railway.json"),
  readText("deploy/railway/synthetic-monitor/Dockerfile"),
  readText("deploy/railway/synthetic-monitor/Dockerfile.dockerignore"),
  readText("deploy/railway/synthetic-monitor/entrypoint.sh"),
  readJson("deploy/railway/redpanda/railway.json"),
  readText("deploy/railway/redpanda/Dockerfile"),
  readText("deploy/railway/redpanda/broker-entrypoint.sh"),
  readText("scripts/prove-redpanda-deploy.mjs"),
  readText("deploy/railway/redpanda/Dockerfile.dockerignore"),
  readText(".dockerignore"),
  readJson("package.json"),
  readJson("services/api/package.json"),
  readText("../.github/workflows/ci.yml"),
  readJson("railway.json"),
  readText("deploy/railway/RELEASE_TRIGGER.md"),
  readText("services/api/src/telemetry/graceful-shutdown.ts"),
  readText("services/api/src/config/env.schema.ts"),
  readText("services/api/src/background-jobs/background-jobs.service.ts"),
]);
const workflowFiles = (await readdir(workflowsDirectory))
  .filter((name) => /\.ya?ml$/i.test(name))
  .sort();
const workflows = await Promise.all(
  workflowFiles.map(async (name) => ({
    name,
    source: await readFile(resolve(workflowsDirectory, name), "utf8"),
  })),
);

const apiPreDeploy = command(apiManifest.deploy?.preDeployCommand);
const apiStart = command(apiManifest.deploy?.startCommand);

// O roster vem primeiro de proposito: ele e o unico check deste arquivo que
// descobre servicos varrendo o diretorio, entao e o unico capaz de falar sobre
// um servico que ninguem lembrou de citar aqui embaixo.
const releaseRoster = await validateReleaseTriggerRoster(
  releaseTriggerDocument,
);
await validatePanelConfigRoster(releaseRoster);
validateWebManifest(webManifest, rootManifest);
validateMenuManifest(menuManifest);
validateBackupCronManifest({
  service: "db-backup",
  manifest: dbBackupManifest,
  dockerfile: dbBackupDockerfile,
  dockerignore: dbBackupDockerignore,
  cronSchedule: "15 6 * * *",
  command: "backup",
  uid: 10001,
  requiresRestoreTools: true,
});
validateBackupCronManifest({
  service: "db-backup-watchdog",
  manifest: dbBackupWatchdogManifest,
  dockerfile: dbBackupWatchdogDockerfile,
  dockerignore: dbBackupWatchdogDockerignore,
  cronSchedule: "45 * * * *",
  command: "watchdog",
  uid: 10002,
  requiresRestoreTools: false,
});
validateSyntheticMonitorManifest({
  manifest: syntheticMonitorManifest,
  dockerfile: syntheticMonitorDockerfile,
  dockerignore: syntheticMonitorDockerignore,
  entrypoint: syntheticMonitorEntrypoint,
});

for (const [name, manifest, sourcePattern] of [
  ["api", apiManifest, "/restaurant-os/services/api/**"],
  ["critical", criticalWorkerManifest, "/restaurant-os/services/api/**"],
  ["outbound", outboundWorkerManifest, "/restaurant-os/services/api/**"],
  ["analytics", analyticsWorkerManifest, "/restaurant-os/services/api/**"],
  ["consumer", kafkaConsumerManifest, "/restaurant-os/services/api/**"],
]) {
  validateRailpackBuildContext(name, manifest, sourcePattern);
}

invariant(
  rootPackage.engines?.node === "22.23.4" &&
    rootPackage.packageManager?.startsWith("pnpm@11.26.0+sha512."),
  "ROOT_RUNTIME_NOT_IMMUTABLY_PINNED",
);

await validateRuntimeVersionPinning({ rootPackage, workflows });

invariant(
  apiPreDeploy.includes("deploy:preflight:api"),
  "API_PREFLIGHT_MISSING",
);
invariant(
  [apiPreDeploy, apiStart].every(
    (commandText) =>
      commandText.includes("FLEET_PROCESS_ROLE=api") &&
      commandText.includes("BACKGROUND_JOBS_ROLE=api") &&
      commandText.includes("BACKGROUND_JOBS_MODE=queue") &&
      commandText.includes("BACKGROUND_JOBS_TOPOLOGY=lanes"),
  ),
  "API_PROCESS_ROLE_INVALID",
);
invariant(
  apiPreDeploy.includes("db:migrate:deploy"),
  "API_MIGRATION_OWNER_MISSING",
);
invariant(
  apiPreDeploy.indexOf("deploy:preflight:api") <
    apiPreDeploy.indexOf("db:preflight:onda2c:pre") &&
    apiPreDeploy.indexOf("db:preflight:onda2c:pre") <
      apiPreDeploy.indexOf("db:migrate:deploy") &&
    apiPreDeploy.indexOf("db:preflight:onda2c:strict") >
      apiPreDeploy.indexOf("db:migrate:deploy") &&
    apiPreDeploy.indexOf("db:preflight:onda3:strict") >
      apiPreDeploy.indexOf("db:preflight:onda2c:strict"),
  "API_DATABASE_PREFLIGHT_PHASE_ORDER_INVALID",
);
invariant(
  apiStart.includes("deploy:preflight:api") &&
    apiStart.includes("db:preflight:onda2c:strict") &&
    apiStart.includes("db:preflight:onda3:strict") &&
    !apiStart.includes("db:preflight:onda2c:pre") &&
    apiStart.includes("start:prod") &&
    apiStart.indexOf("db:preflight:onda2c:strict") <
      apiStart.indexOf("db:preflight:onda3:strict") &&
    apiStart.indexOf("db:preflight:onda3:strict") <
      apiStart.indexOf("start:prod"),
  "API_START_NOT_GUARDED",
);
invariant(
  apiManifest.deploy?.healthcheckPath === "/api/health/ready",
  "API_READINESS_GATE_INVALID",
);
invariant(
  apiManifest.deploy?.healthcheckTimeout === 180,
  "API_HEALTHCHECK_TIMEOUT_INVALID",
);
invariant(
  apiManifest.deploy?.restartPolicyMaxRetries === 3,
  "API_RESTART_RETRIES_INVALID",
);
invariant(
  apiManifest.deploy?.overlapSeconds === 30 &&
    apiManifest.deploy?.drainingSeconds === 45,
  "API_TEARDOWN_TIMINGS_INVALID",
);

// ORCAMENTO DE ENCERRAMENTO x LOCK DOS JOBS x DRAINING DA RAILWAY.
//
// Tres numeros que viviam em tres arquivos e podiam divergir em silencio — e
// divergiam (CACE-03, medido em 02/09/2026): o processo se matava aos 30 s
// (`DEFAULT_GRACEFUL_SHUTDOWN_TIMEOUT_MS`), o job tinha `lockDuration` de
// 120 s e os manifestos concediam 60-90 s de draining que ninguem usava. Um
// deploy no meio de uma consolidacao matava o job com o lock ainda valido.
//
// A relacao que este bloco fixa, nos dois sentidos:
//   - a etapa de `application.close()` do worker BullMQ recebe >= lockDuration
//     (o orcamento e drenagem + lock + reserva de flush, derivado em
//     graceful-shutdown.ts, e o default do lock e espelhado la — o gate
//     reprova se o espelho e o schema divergirem);
//   - `drainingSeconds` de cada manifesto >= orcamento total do processo +
//     margem para o SIGKILL, para que o processo saia por conta propria antes
//     de a Railway mata-lo.
//
// Os numeros dos workers deixaram de ser 60/60/90 e passaram a UM valor
// derivado do lock: os tres workers compartilham o mesmo `lockDuration`, logo
// o mesmo direito a terminar o job em voo. O consumer Kafka roda com jobs
// `off` (sem worker BullMQ) e fica no orcamento curto, como a API.
const shutdownBudget = {
  apiTimeoutMs: readExportedMilliseconds(
    gracefulShutdownSource,
    "DEFAULT_API_GRACEFUL_SHUTDOWN_TIMEOUT_MS",
  ),
  lockDurationMs: readExportedMilliseconds(
    gracefulShutdownSource,
    "DEFAULT_BACKGROUND_JOBS_LOCK_DURATION_MS",
  ),
  telemetryReserveMs: readExportedMilliseconds(
    gracefulShutdownSource,
    "TELEMETRY_FLUSH_RESERVE_MS",
  ),
  drainDelayMs: readExportedMilliseconds(
    gracefulShutdownSource,
    "DEFAULT_DRAIN_DELAY_MS",
  ),
};
const lockDurationSchemaDefaultMs = readMilliseconds(
  envSchemaSource,
  /BACKGROUND_JOBS_LOCK_DURATION_MS: z\.coerce[\s\S]*?\.default\(([0-9_]+)\)/,
  "SHUTDOWN_LOCK_SCHEMA_DEFAULT_MISSING",
);
const lockDurationServiceFallbackMs = readMilliseconds(
  backgroundJobsServiceSource,
  /'BACKGROUND_JOBS_LOCK_DURATION_MS',\s*([0-9_]+),/,
  "SHUTDOWN_LOCK_SERVICE_FALLBACK_MISSING",
);
invariant(
  shutdownBudget.lockDurationMs === lockDurationSchemaDefaultMs &&
    shutdownBudget.lockDurationMs === lockDurationServiceFallbackMs,
  "SHUTDOWN_LOCK_DEFAULT_DRIFT",
);
const workerShutdownTimeoutMs =
  shutdownBudget.drainDelayMs +
  shutdownBudget.lockDurationMs +
  shutdownBudget.telemetryReserveMs;
// A primeira versao deste invariante (02/09/2026) fazia
// `(drain + lock + flush) - drain - flush >= lock`, verdadeiro para qualquer
// numero — nao afirmava nada. O que pode quebrar a relacao e CODIGO, nao
// aritmetica: (1) o orcamento do worker deixar de ser derivado do lock em
// `resolveGracefulShutdownTimeoutMs`; (2) a reparticao de `planShutdownBudget`
// mudar de forma sem que a etapa de `close()` continue recebendo o lock. Os
// dois regex abaixo prendem a forma do codigo, e o espelho numerico da
// reparticao real (flush = min(reserva, floor(total/3)); close() = total -
// drenagem - flush) prova a consequencia com os defaults lidos do fonte.
invariant(
  /DEFAULT_DRAIN_DELAY_MS \+ lockDurationMs \+ TELEMETRY_FLUSH_RESERVE_MS/.test(
    gracefulShutdownSource,
  ),
  "SHUTDOWN_WORKER_BUDGET_NOT_DERIVED_FROM_LOCK",
);
invariant(
  /Math\.min\(TELEMETRY_FLUSH_RESERVE_MS, Math\.floor\(timeoutMs \/ 3\)\)[\s\S]*?timeoutMs - drainDelayMs - telemetryMs/.test(
    gracefulShutdownSource,
  ),
  "SHUTDOWN_BUDGET_PARTITION_DRIFT",
);
const workerBudget = planShutdownBudgetMirror({
  timeoutMs: workerShutdownTimeoutMs,
  drainDelayMs: shutdownBudget.drainDelayMs,
  telemetryReserveMs: shutdownBudget.telemetryReserveMs,
});
invariant(
  workerBudget.applicationMs >= shutdownBudget.lockDurationMs,
  "WORKER_SHUTDOWN_BUDGET_BELOW_LOCK",
);
// Margem entre "o processo saiu sozinho" e "a Railway mandou SIGKILL".
const SIGKILL_MARGIN_MS = 10_000;
const WORKER_DRAINING_SECONDS = 150;
invariant(
  WORKER_DRAINING_SECONDS * 1000 >= workerShutdownTimeoutMs + SIGKILL_MARGIN_MS,
  "WORKER_DRAINING_BELOW_SHUTDOWN_BUDGET",
);
invariant(
  apiManifest.deploy?.drainingSeconds * 1000 >=
    shutdownBudget.apiTimeoutMs + SIGKILL_MARGIN_MS,
  "API_DRAINING_BELOW_SHUTDOWN_BUDGET",
);
invariant(
  kafkaConsumerManifest.deploy?.drainingSeconds * 1000 >=
    shutdownBudget.apiTimeoutMs + SIGKILL_MARGIN_MS,
  "CONSUMER_DRAINING_BELOW_SHUTDOWN_BUDGET",
);

for (const [name, manifest, lane, startScript] of [
  ["critical", criticalWorkerManifest, "critical", "start:worker:critical"],
  ["outbound", outboundWorkerManifest, "outbound", "start:worker:outbound"],
  ["analytics", analyticsWorkerManifest, "analytics", "start:worker:analytics"],
]) {
  validateWorkerManifest({
    name,
    manifest,
    lane,
    startScript,
    drainingSeconds: WORKER_DRAINING_SECONDS,
  });
}

validateKafkaConsumerManifest(kafkaConsumerManifest);
validateRedpandaManifest({
  manifest: redpandaManifest,
  dockerfile: redpandaDockerfile,
  entrypoint: redpandaEntrypoint,
  smokeProof: redpandaSmokeProof,
  brokerDockerignore,
  sharedDockerignore,
});

invariant(
  rootPackage.scripts?.["test:redpanda:deploy"] ===
    "node ./scripts/prove-redpanda-deploy.mjs",
  "REDPANDA_SMOKE_SCRIPT_DRIFT",
);
invariant(
  ciWorkflow.includes("pnpm test:redpanda:deploy"),
  "CI_REDPANDA_PRODUCTION_PROOF_MISSING",
);

invariant(
  apiPackage.scripts?.["deploy:preflight:api"] ===
    "node dist/config/production-deploy-preflight.js api",
  "API_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["deploy:preflight:worker"] ===
    "node dist/config/production-deploy-preflight.js worker",
  "WORKER_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["deploy:preflight:consumer"] ===
    "node dist/config/production-deploy-preflight.js consumer",
  "CONSUMER_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["db:preflight:onda2c"] ===
    "node dist/database/onda2c-preflight.cli.js strict",
  "API_DATABASE_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["db:preflight:onda2c:pre"] ===
    "node dist/database/onda2c-preflight.cli.js pre-migration",
  "API_DATABASE_PRE_MIGRATION_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["db:preflight:onda2c:strict"] ===
    "node dist/database/onda2c-preflight.cli.js strict",
  "API_DATABASE_STRICT_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["db:preflight:onda2c:wait"] ===
    "node dist/database/onda2c-preflight.cli.js wait-strict",
  "WORKER_DATABASE_WAIT_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["db:preflight:onda3:strict"] ===
    "node dist/database/onda3-schema-preflight.cli.js strict",
  "ONDA3_DATABASE_STRICT_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["db:preflight:onda3:wait"] ===
    "node dist/database/onda3-schema-preflight.cli.js wait-strict",
  "ONDA3_DATABASE_WAIT_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  ciWorkflow.indexOf("db:preflight:onda2c:pre") >= 0 &&
    ciWorkflow.indexOf("db:preflight:onda2c:pre") <
      ciWorkflow.indexOf("db:migrate:deploy") &&
    ciWorkflow.indexOf("db:migrate:deploy") <
      ciWorkflow.indexOf("db:preflight:onda2c:strict") &&
    ciWorkflow.indexOf("db:preflight:onda2c:strict") <
      ciWorkflow.indexOf("db:preflight:onda3:strict"),
  "CI_DATABASE_PREFLIGHT_PHASE_ORDER_INVALID",
);
for (const writerFlag of [
  "PATTERN_MONITOR_ENABLED",
  "CONSOLIDATION_MONITOR_ENABLED",
  "ALERTS_ENGINE_ENABLED",
  "DEADLINE_MONITOR_ENABLED",
  "OUTCOME_MONITOR_ENABLED",
  "INITIATIVE_MONITOR_ENABLED",
  // Pronto pelo tempo (15/11/2026): o vigia do pronto vencido escreve avisos
  // na Central a cada 30 s, e o inline de teste nao pode disputar o banco.
  "READY_OVERDUE_SCAN_ENABLED",
]) {
  invariant(
    new RegExp(`^\\s*${writerFlag}:\\s*["']false["']\\s*$`, "m").test(
      ciWorkflow,
    ),
    `CI_WRITER_NOT_QUIESCED:${writerFlag}`,
  );
}

for (const workflow of workflows) {
  for (const match of workflow.source.matchAll(
    /^\s*uses:\s*([^\s#]+)(?:\s+#\s*(\S+))?\s*$/gm,
  )) {
    const target = match[1];
    const versionComment = match[2] ?? "";
    if (target.startsWith("./") || target.startsWith("docker://")) continue;
    const actionName = target.split("@")[0];
    invariant(
      /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.\/-]+)?@[a-f0-9]{40}$/.test(
        target,
      ),
      `WORKFLOW_ACTION_NOT_SHA_PINNED:${workflow.name}:${actionName}`,
    );
    invariant(
      /^v\d+(?:\.\d+){0,2}$/.test(versionComment),
      `WORKFLOW_ACTION_VERSION_COMMENT_MISSING:${workflow.name}:${actionName}`,
    );
  }
}

console.log(
  "Railway deploy contract passed: release-trigger roster, web/menu/API manifests, backup/watchdog/synthetic crons, migration owner, lane workers, TLS/SASL Kafka broker, consumer and readiness gates",
);

function validateWebManifest(manifest, rootManifest) {
  const deploy = manifest.deploy ?? {};
  invariant(
    manifest.build?.builder === "RAILPACK" &&
      manifest.build?.buildCommand ===
        "corepack enable && pnpm install --frozen-lockfile && pnpm --filter @restaurant-os/web build",
    "WEB_BUILD_CONTRACT_INVALID",
  );
  forbidBroadPackages(manifest, "WEB_WATCHES_ALL_PACKAGES");
  for (const requiredPath of [
    "/restaurant-os/apps/web/**",
    "/restaurant-os/Caddyfile",
    ...WEB_PACKAGE_PATTERNS,
    "/restaurant-os/patches/**",
    "/restaurant-os/.dockerignore",
    "/restaurant-os/package.json",
    "/restaurant-os/pnpm-lock.yaml",
    "/restaurant-os/pnpm-workspace.yaml",
    "/restaurant-os/turbo.json",
    RELEASE_TRIGGER_PATTERN,
    "/restaurant-os/deploy/railway/web/railway.json",
  ]) {
    invariant(
      manifest.build?.watchPatterns?.includes(requiredPath),
      `WEB_WATCH_PATTERN_MISSING:${requiredPath}`,
    );
  }
  // O Railpack classifica o web como imagem estática: ela contém Caddy, não Node.
  // O Caddyfile controla cabeçalhos e o proxy first-party. Reintroduzir o
  // startCommand do serve.mjs faz o container morrer por falta de Node/corepack
  // e esse servidor local não representa o proxy usado em produção.
  invariant(
    deploy.startCommand === undefined,
    "WEB_STATIC_IMAGE_MUST_NOT_START_NODE",
  );
  invariant(
    // Readiness local: nunca volta a acoplar a promocao do web ao estado da API.
    deploy.healthcheckPath === "/healthz" &&
      deploy.healthcheckTimeout === 180 &&
      deploy.restartPolicyType === "ON_FAILURE" &&
      deploy.restartPolicyMaxRetries === 3 &&
      deploy.overlapSeconds === 30 &&
      deploy.drainingSeconds === 30,
    "WEB_LIFECYCLE_CONTRACT_INVALID",
  );

  // POR QUE EXISTE UM `railway.json` NA RAIZ DE restaurant-os/.
  //
  // O serviço web do Railway está com `railwayConfigFile` VAZIO — foi assim que
  // ele passou a ignorar este manifesto, subir pelo Railpack estático com Caddy
  // e nunca executar o `serve.mjs`. Resultado medido em 01/08/2026: a origem de
  // produção respondia sem X-Frame-Options, HSTS, Referrer-Policy,
  // Permissions-Policy e CSP `frame-ancestors` — o achado B2 da auditoria, vivo,
  // enquanto o gate de segurança dava verde por ler só arquivo.
  //
  // Quando o campo está vazio, o Railway procura `railway.json` na RAIZ do
  // diretório do serviço (`/restaurant-os`). O arquivo da raiz é essa ponte: ele
  // entrega o `startCommand` e o healthcheck sem depender de ninguém lembrar de
  // configurar o painel. Só o serviço web o enxerga — todos os outros serviços
  // do repo apontam para um caminho explícito, e Postgres/Redis vêm de imagem.
  //
  // HISTÓRIA DAS `watchPatterns` DA RAIZ, em duas eras. Em 01/08 a raiz NÃO
  // declarava padrões de propósito: o CI estava vermelho por cota, padrões não
  // verificáveis arriscavam recriar o bloqueio silencioso, e "deploya em todo
  // push" era o estado mais seguro. Em 21/08 o custo do outro lado foi medido
  // três vezes na mesma noite: merges de docs rebuildavam SÓ o web, o carimbo
  // de release da frota divergia e o vigia externo (corretamente) abria SEV2
  // RELEASE_IDENTITY_DIVERGED até um re-tag manual. O contexto que justificava
  // a lista vazia acabou — required checks rodam em todo merge, o vigia flagra
  // identidade ao vivo e a lista de padrões é validada acima linha a linha.
  // A raiz agora ESPELHA as watchPatterns do manifesto do web, byte a byte,
  // pela mesma razão do loop de deploy: os dois arquivos não podem divergir em
  // silêncio.
  //
  // Ele NÃO declara `startCommand`, e isso foi APRENDIDO em produção, não
  // escolhido: com o comando do manifesto o deploy falhou duas vezes com
  // `corepack: command not found`. O Railpack detecta o web como site estático e
  // entrega uma imagem que só tem Caddy — sem Node, sem corepack, sem pnpm. O
  // `serve.mjs` não tem como executar ali. (Nas duas tentativas o healthcheck
  // barrou a troca e o site seguiu no ar; é para isso que ele existe.)
  //
  // Consequência de desenho: em produção quem serve é o Caddy, então os
  // cabeçalhos de segurança precisam vir do `Caddyfile` do repositório — não do
  // serve.mjs, que segue sendo o servidor local e de preview.
  //
  // Esta asserção é o que impede os dois arquivos de divergirem em silêncio:
  // toda chave que a raiz declara tem de valer o mesmo que no manifesto do web.
  for (const [key, value] of Object.entries(rootManifest.deploy ?? {})) {
    invariant(
      JSON.stringify(deploy[key]) === JSON.stringify(value),
      `ROOT_RAILWAY_MANIFEST_OUT_OF_SYNC_WITH_WEB:${key}`,
    );
  }
  invariant(
    rootManifest.deploy?.startCommand === undefined,
    "ROOT_RAILWAY_MANIFEST_MUST_NOT_START_NODE_ON_STATIC_IMAGE",
  );
  invariant(
    rootManifest.build?.builder === manifest.build?.builder &&
      rootManifest.build?.buildCommand === manifest.build?.buildCommand,
    "ROOT_RAILWAY_BUILD_OUT_OF_SYNC_WITH_WEB",
  );
  invariant(
    JSON.stringify(rootManifest.build?.watchPatterns) ===
      JSON.stringify(manifest.build?.watchPatterns),
    "ROOT_RAILWAY_WATCH_PATTERNS_OUT_OF_SYNC_WITH_WEB",
  );
}

function validateMenuManifest(manifest) {
  const deploy = manifest.deploy ?? {};
  invariant(
    manifest.build?.builder === "RAILPACK" &&
      manifest.build?.buildCommand ===
        "corepack enable && pnpm install --frozen-lockfile && pnpm --filter @restaurant-os/menu build",
    "MENU_BUILD_CONTRACT_INVALID",
  );
  // A loja importa UM pacote do workspace (money-core), e so ele entra na lista
  // (D11, 02/10/2026). O dia em que ela importar outro, o teste
  // `railway-watch-scope.test.mjs` reprova ate a lista crescer: sem o padrao o
  // artefato publico continuaria sendo servido com a versao velha do pacote e
  // ninguem veria, que e exatamente a classe de falha que esta lista barra.
  // `Caddyfile` NAO entra: quem serve esta loja e o apps/menu/serve.mjs, que ja
  // esta dentro de `/restaurant-os/apps/menu/**`.
  forbidBroadPackages(manifest, "MENU_WATCHES_ALL_PACKAGES");
  for (const requiredPath of [
    "/restaurant-os/apps/menu/**",
    ...MENU_PACKAGE_PATTERNS,
    "/restaurant-os/patches/**",
    "/restaurant-os/.dockerignore",
    "/restaurant-os/package.json",
    "/restaurant-os/pnpm-lock.yaml",
    "/restaurant-os/pnpm-workspace.yaml",
    "/restaurant-os/turbo.json",
    RELEASE_TRIGGER_PATTERN,
    "/restaurant-os/deploy/railway/menu/railway.json",
  ]) {
    invariant(
      manifest.build?.watchPatterns?.includes(requiredPath),
      `MENU_WATCH_PATTERN_MISSING:${requiredPath}`,
    );
  }
  // Ao contrario do `web` — que o Railpack classifica como imagem estatica de
  // Caddy e por isso NAO pode declarar startCommand — a loja publica sobe pelo
  // seu proprio servidor Node: e o `serve.mjs` que emite `frame-ancestors`,
  // `X-Frame-Options: DENY` e o `/version.json` com `no-store`. Sem ele a
  // pagina de pedido anonimo volta a ser enquadravel por terceiro.
  invariant(
    deploy.startCommand ===
      "corepack enable && pnpm --filter @restaurant-os/menu start",
    "MENU_STATIC_SERVER_CONTRACT_INVALID",
  );
  invariant(
    // A home e fallback de SPA e aprova ate artefato sem identidade; /healthz
    // exige que o proprio servidor leia o version.json deste build.
    deploy.healthcheckPath === "/healthz" &&
      deploy.healthcheckTimeout === 120 &&
      deploy.restartPolicyType === "ON_FAILURE" &&
      deploy.restartPolicyMaxRetries === 3 &&
      deploy.overlapSeconds === 30 &&
      deploy.drainingSeconds === 30,
    "MENU_LIFECYCLE_CONTRACT_INVALID",
  );
}

/**
 * Backups nao sao processos HTTP: cada cron nasce, prova uma operacao e sai.
 * O contrato afirma a imagem e o lifecycle completos para impedir que o painel
 * transforme silenciosamente um job finito em servico publico ou reiniciavel.
 */
function validateBackupCronManifest({
  service,
  manifest,
  dockerfile,
  dockerignore,
  cronSchedule,
  command,
  uid,
  requiresRestoreTools,
}) {
  const prefix = service.toUpperCase().replaceAll("-", "_");
  const expectedPatterns = [
    "/restaurant-os/services/db-backup/src/**",
    `/restaurant-os/deploy/railway/${service}/**`,
  ];
  invariant(
    manifest.build?.builder === "DOCKERFILE" &&
      manifest.build?.dockerfilePath ===
        `deploy/railway/${service}/Dockerfile` &&
      JSON.stringify(manifest.build?.watchPatterns) ===
        JSON.stringify(expectedPatterns),
    `${prefix}_BUILD_CONTRACT_INVALID`,
  );

  const deploy = manifest.deploy ?? {};
  invariant(
    deploy.cronSchedule === cronSchedule &&
      deploy.restartPolicyType === "NEVER" &&
      // O schema do Railway passou a exigir maxRetries >= 1; com politica
      // NEVER o campo e ruido e o parser do painel recusa `0` (medido em
      // 13/08/2026 no deploy do mawall-backup). Ausente e o unico valor valido.
      deploy.restartPolicyMaxRetries === undefined &&
      deploy.numReplicas === 1 &&
      deploy.startCommand === undefined &&
      deploy.healthcheckPath === undefined &&
      deploy.healthcheckTimeout === undefined &&
      deploy.domain === undefined,
    `${prefix}_LIFECYCLE_CONTRACT_INVALID`,
  );
  invariant(
    Object.keys(deploy).sort().join(",") ===
      ["cronSchedule", "numReplicas", "restartPolicyType"].sort().join(","),
    `${prefix}_UNREVIEWED_DEPLOY_SETTING`,
  );

  invariant(
    /node:22\.23\.4-bookworm-slim@sha256:[a-f0-9]{64}/u.test(dockerfile) &&
      dockerfile.includes(`USER ${uid}:${uid}`) &&
      dockerfile.includes("HEALTHCHECK NONE") &&
      dockerfile.includes("STOPSIGNAL SIGTERM") &&
      dockerfile.includes(
        'ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/node", "/opt/mawall-backup/src/cli.mjs"]',
      ) &&
      dockerfile.includes(`CMD ["${command}"]`) &&
      !/\bUSER\s+(?:root|0)(?::0)?\s*$/mu.test(dockerfile),
    `${prefix}_IMAGE_RUNTIME_CONTRACT_INVALID`,
  );
  invariant(
    requiresRestoreTools
      ? /postgres:18-bookworm@sha256:[a-f0-9]{64}/u.test(dockerfile) &&
          /\bage\b/u.test(dockerfile) &&
          /\bawscli\b/u.test(dockerfile)
      : !dockerfile.includes("postgres:18") &&
          !/\bage\b/u.test(dockerfile) &&
          /\bawscli\b/u.test(dockerfile),
    `${prefix}_TOOLING_CONTRACT_INVALID`,
  );
  invariant(
    dockerignore.startsWith("**") &&
      dockerignore.includes("!services/db-backup/src/*.mjs") &&
      dockerignore.includes(`!deploy/railway/${service}/Dockerfile`) &&
      !dockerignore.includes("!.env") &&
      !dockerignore.includes("!node_modules"),
    `${prefix}_DOCKER_CONTEXT_NOT_ALLOWLISTED`,
  );
}

/** A sonda funcional e um cron sem porta publica e sem dependencias npm. */
function validateSyntheticMonitorManifest({
  manifest,
  dockerfile,
  dockerignore,
  entrypoint,
}) {
  const expectedPatterns = [
    "/restaurant-os/services/synthetic-monitor/src/**",
    "/restaurant-os/deploy/railway/synthetic-monitor/**",
  ];
  invariant(
    manifest.build?.builder === "DOCKERFILE" &&
      manifest.build?.dockerfilePath ===
        "deploy/railway/synthetic-monitor/Dockerfile" &&
      JSON.stringify(manifest.build?.watchPatterns) ===
        JSON.stringify(expectedPatterns),
    "SYNTHETIC_MONITOR_BUILD_CONTRACT_INVALID",
  );
  const deploy = manifest.deploy ?? {};
  invariant(
    deploy.cronSchedule === "*/15 * * * *" &&
      deploy.requiredMountPath === "/var/lib/mawall-synthetic" &&
      deploy.restartPolicyType === "NEVER" &&
      // Railway recusa maxRetries `0` (schema exige >= 1); com NEVER o campo
      // fica ausente — mesma medicao de 13/08/2026 do deploy do mawall-backup.
      deploy.restartPolicyMaxRetries === undefined &&
      deploy.numReplicas === 1 &&
      deploy.startCommand === undefined &&
      deploy.healthcheckPath === undefined &&
      deploy.domain === undefined,
    "SYNTHETIC_MONITOR_LIFECYCLE_CONTRACT_INVALID",
  );
  invariant(
    Object.keys(deploy).sort().join(",") ===
      ["cronSchedule", "numReplicas", "requiredMountPath", "restartPolicyType"]
        .sort()
        .join(","),
    "SYNTHETIC_MONITOR_UNREVIEWED_DEPLOY_SETTING",
  );
  invariant(
    /node:22\.23\.4-bookworm-slim@sha256:[a-f0-9]{64}/u.test(dockerfile) &&
      dockerfile.includes("RUN command -v setpriv >/dev/null") &&
      dockerfile.includes("HEALTHCHECK NONE") &&
      dockerfile.includes("STOPSIGNAL SIGTERM") &&
      dockerfile.includes(
        'ENTRYPOINT ["/usr/local/bin/mawall-synthetic-entrypoint"]',
      ) &&
      dockerfile.includes(
        'CMD ["/usr/local/bin/node", "/opt/mawall-synthetic/src/cli.mjs"]',
      ) &&
      dockerfile.includes(
        "SYNTHETIC_STATE_FILE=/var/lib/mawall-synthetic/pending.json",
      ) &&
      !/\bUSER\s+(?:root|0)(?::0)?\s*$/mu.test(dockerfile),
    "SYNTHETIC_MONITOR_IMAGE_RUNTIME_CONTRACT_INVALID",
  );
  invariant(
    entrypoint.startsWith("#!/bin/sh\nset -eu\n") &&
      entrypoint.includes(
        'readonly expected_mount="/var/lib/mawall-synthetic"',
      ) &&
      entrypoint.includes(
        '"${RAILWAY_VOLUME_MOUNT_PATH:-}" != "${expected_mount}"',
      ) &&
      entrypoint.includes('chown "${runtime_uid}:${runtime_gid}"') &&
      entrypoint.includes('chmod 0700 "${expected_mount}"') &&
      entrypoint.includes('--reuid="${runtime_uid}"') &&
      entrypoint.includes('--regid="${runtime_gid}"') &&
      entrypoint.includes("--clear-groups") &&
      entrypoint.includes("--no-new-privs") &&
      entrypoint.includes('-- "$@"'),
    "SYNTHETIC_MONITOR_VOLUME_PRIVILEGE_DROP_INVALID",
  );
  invariant(
    dockerignore.startsWith("**") &&
      dockerignore.includes("!services/synthetic-monitor/src/*.mjs") &&
      dockerignore.includes("!deploy/railway/synthetic-monitor/Dockerfile") &&
      dockerignore.includes(
        "!deploy/railway/synthetic-monitor/entrypoint.sh",
      ) &&
      !dockerignore.includes("!.env") &&
      !dockerignore.includes("!node_modules"),
    "SYNTHETIC_MONITOR_DOCKER_CONTEXT_NOT_ALLOWLISTED",
  );
}

/**
 * A trava contra a proxima deriva de release.
 *
 * As demais assercoes deste arquivo afirmam servicos NOMEADOS: quem nao esta na
 * lista escrita a mao nao e verificado — foi assim que o `menu` viveu meses sem
 * uma unica linha de contrato. Aqui a fonte e o DIRETORIO: todo servico que
 * existir em `deploy/railway/` precisa se declarar no roster do
 * RELEASE_TRIGGER.md, como observador ou como excluido justificado. Servico
 * novo nasce reprovando ate alguem decidir — e escrever — de que lado ele esta.
 *
 * As tres perguntas que o gate responde por servico:
 *  1. ele esta no roster? (senao, ninguem decidiu nada sobre ele);
 *  2. ele observa o proprio manifesto? (senao, consertar o manifesto nao chega
 *     na Railway — a correcao fica no repo, achando que subiu);
 *  3. ele observa o marcador se for observador, e NAO observa se for excluido?
 *     (o documento e o manifesto nao podem discordar em silencio).
 */
async function validateReleaseTriggerRoster(document) {
  const roster = parseReleaseTriggerRoster(document);
  const declared = [...roster.watchers, ...roster.excluded];
  invariant(
    new Set(declared).size === declared.length,
    "RELEASE_TRIGGER_ROSTER_DUPLICATED",
  );

  const services = (await readdir(railwayDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  invariant(services.length > 0, "RELEASE_TRIGGER_NO_SERVICE_DISCOVERED");

  for (const service of declared) {
    invariant(
      services.includes(service),
      `RELEASE_TRIGGER_ROSTER_SERVICE_UNKNOWN:${service}`,
    );
  }

  for (const service of services) {
    invariant(
      declared.includes(service),
      `RELEASE_TRIGGER_SERVICE_NOT_IN_ROSTER:${service}`,
    );

    const manifest = await readJson(`deploy/railway/${service}/railway.json`);
    const patterns = manifest.build?.watchPatterns;
    invariant(
      Array.isArray(patterns) && patterns.length > 0,
      `RELEASE_TRIGGER_WATCH_PATTERNS_MISSING:${service}`,
    );
    invariant(
      patterns.includes(
        `/restaurant-os/deploy/railway/${service}/railway.json`,
      ) || patterns.includes(`/restaurant-os/deploy/railway/${service}/**`),
      `RELEASE_TRIGGER_MANIFEST_NOT_SELF_WATCHED:${service}`,
    );

    const watchesMarker = patterns.includes(RELEASE_TRIGGER_PATTERN);
    if (roster.watchers.includes(service)) {
      invariant(watchesMarker, `RELEASE_TRIGGER_WATCHER_NOT_WIRED:${service}`);
    } else {
      invariant(
        !watchesMarker,
        `RELEASE_TRIGGER_EXCLUDED_SERVICE_WIRED:${service}`,
      );
    }
  }

  return roster;
}

/**
 * A metade da deriva que mora FORA do repositorio.
 *
 * O roster acima prova que o manifesto do servico pede build no release. Isso
 * so vale se a Railway estiver LENDO aquele manifesto — e quem manda ela ler e
 * o campo `Custom Config File` do painel, que nenhum gate consegue inspecionar.
 * O que da para afirmar e a instrucao: a tabela de `PANEL_CONFIG_RUNBOOK` diz
 * "configure exatamente", ou seja, e prescricao versionada, nao relatorio do
 * estado do painel — logo pode e deve ser mantida completa por gate.
 *
 * As quatro perguntas:
 *  1. todo servico do roster tem linha de painel no runbook que lhe cabe?
 *     (sem linha, o operador nunca soube que caminho colar — foi assim que o
 *     `menu` ficou de fora da tabela mesmo depois de entrar no roster);
 *  2. a tabela manda configurar so servico que existe? (linha orfa faz o
 *     operador criar servico fantasma ou apontar caminho morto);
 *  3. o runbook cita so caminhos de servico do roster? (path velho no texto);
 *  4. todo servico do roster aparece no runbook em algum lugar? (a lista de
 *     "manifests versionados" e a tabela sao DUAS listas do mesmo conjunto, e
 *     elas discordavam em silencio ate aqui).
 */
async function validatePanelConfigRoster(roster) {
  const services = [...roster.watchers, ...roster.excluded].sort();
  const runbooks = new Map();
  const runbook = async (path) => {
    if (!runbooks.has(path)) {
      runbooks.set(path, normalizeNewlines(await readText(path)));
    }
    return runbooks.get(path);
  };

  const mainRunbook = await runbook(PANEL_CONFIG_RUNBOOK);
  const tableServices = parsePanelConfigTable(mainRunbook);

  // Dispensa de servico que nao existe mais e dispensa que ninguem revisita: o
  // dia em que o broker sair de `deploy/railway/`, esta entrada tem de cair
  // junto, senao ela vira permissao guardada para um nome qualquer.
  for (const service of PANEL_CONFIG_RUNBOOK_OVERRIDES.keys()) {
    invariant(
      services.includes(service),
      `PANEL_CONFIG_OVERRIDE_SERVICE_UNKNOWN:${service}`,
    );
  }

  for (const service of services) {
    const override = PANEL_CONFIG_RUNBOOK_OVERRIDES.get(service);
    if (override) {
      invariant(
        panelConfigRowDeclared(await runbook(override), service),
        `PANEL_CONFIG_RUNBOOK_ROW_MISSING:${service}:${override}`,
      );
      continue;
    }
    invariant(
      tableServices.includes(service),
      `PANEL_CONFIG_ROW_MISSING:${service}:${PANEL_CONFIG_RUNBOOK}`,
    );
  }

  for (const service of tableServices) {
    invariant(
      services.includes(service),
      `PANEL_CONFIG_ROW_UNKNOWN_SERVICE:${service}`,
    );
  }

  const citedServices = parseManifestPaths(mainRunbook);
  for (const service of citedServices) {
    invariant(
      services.includes(service),
      `RUNBOOK_MANIFEST_PATH_UNKNOWN_SERVICE:${service}`,
    );
  }
  for (const service of services) {
    const override = PANEL_CONFIG_RUNBOOK_OVERRIDES.get(service);
    if (override) {
      invariant(
        parseManifestPaths(await runbook(override)).includes(service),
        `RUNBOOK_MANIFEST_PATH_MISSING:${service}:${override}`,
      );
      continue;
    }
    invariant(
      citedServices.includes(service),
      `RUNBOOK_MANIFEST_PATH_MISSING:${service}`,
    );
  }
}

/**
 * So as linhas da tabela prescritiva contam. O runbook cita os mesmos caminhos
 * na prosa ("os manifests versionados sao"), e aceitar qualquer mencao faria o
 * gate passar exatamente no caso que ele existe para pegar: o `menu` estava na
 * prosa e faltava na tabela.
 */
function parsePanelConfigTable(document) {
  const section = sliceSection(document, PANEL_CONFIG_TABLE_HEADING);
  const rows = [
    ...section.matchAll(
      /^\|[^|\n]*\|\s*`\/restaurant-os\/deploy\/railway\/([a-z0-9-]+)\/railway\.json`\s*\|/gm,
    ),
  ].map((match) => match[1]);
  invariant(rows.length > 0, "PANEL_CONFIG_TABLE_EMPTY");
  return rows;
}

function panelConfigRowDeclared(document, service) {
  return new RegExp(
    `^\\|\\s*Custom Config File\\s*\\|\\s*\`/restaurant-os/deploy/railway/${service}/railway\\.json\`\\s*\\|`,
    "m",
  ).test(document);
}

function parseManifestPaths(document) {
  return [
    ...document.matchAll(
      /`\/restaurant-os\/deploy\/railway\/([a-z0-9-]+)\/railway\.json`/g,
    ),
  ].map((match) => match[1]);
}

// `core.autocrlf=true` deixa a arvore no Windows com \r\n: regex ancorada em
// \n literal passa no CI Linux e reprova na maquina do dono.
function normalizeNewlines(document) {
  return document.replace(/\r\n/g, "\n");
}

function sliceSection(document, heading) {
  const start = document.indexOf(`\n${heading}\n`);
  invariant(start >= 0, `RUNBOOK_SECTION_MISSING:${heading}`);
  const body = document.slice(start + heading.length + 2);
  const end = body.indexOf("\n## ");
  return end >= 0 ? body.slice(0, end) : body;
}

function parseReleaseTriggerRoster(document) {
  const normalized = normalizeNewlines(document);
  return {
    watchers: parseRosterSection(normalized, "### Watchers"),
    excluded: parseRosterSection(normalized, "### Excluded"),
  };
}

function parseRosterSection(document, heading) {
  const start = document.indexOf(`\n${heading}\n`);
  invariant(start >= 0, `RELEASE_TRIGGER_ROSTER_SECTION_MISSING:${heading}`);
  const body = document.slice(start + heading.length + 2);
  const end = body.indexOf("\n#");
  const section = end >= 0 ? body.slice(0, end) : body;
  const names = [...section.matchAll(/^-\s+`([a-z0-9-]+)`/gm)].map(
    (match) => match[1],
  );
  invariant(
    names.length > 0,
    `RELEASE_TRIGGER_ROSTER_SECTION_EMPTY:${heading}`,
  );
  return names;
}

function validateRailpackBuildContext(name, manifest, sourcePattern) {
  // O sufixo grava dist/build-info.json DEPOIS do build: e o unico ponto em
  // que sha e instante do build existem juntos sem depender de variavel de
  // runtime configurada a mao. `build-identity.ts` le esse arquivo como
  // fallback de /health/version — sem ele, producao volta a responder
  // `builtAt: null` (o estado medido pela auditoria de 04/08).
  //
  // E um SCRIPT-ARQUIVO (scripts/write-build-info.mjs), nunca `node -e`
  // inline: o Railpack passa o buildCommand por duas avaliacoes de shell e
  // come as aspas simples do one-liner — foi exatamente assim que o deploy
  // dos 5 servicos quebrou em 07/08/2026 (deployment d8e1efb7).
  invariant(
    manifest.build?.builder === "RAILPACK" &&
      manifest.build?.buildCommand ===
        "corepack enable && pnpm install --frozen-lockfile && pnpm --filter api exec prisma generate && pnpm --filter api build" +
          " && node scripts/write-build-info.mjs services/api/dist/build-info.json",
    `RAILPACK_BUILD_CONTRACT_INVALID:${name}`,
  );
  forbidBroadPackages(manifest, `RAILPACK_WATCHES_ALL_PACKAGES:${name}`);
  for (const requiredPath of [
    sourcePattern,
    ...API_PACKAGE_PATTERNS,
    "/restaurant-os/patches/**",
    "/restaurant-os/.dockerignore",
    "/restaurant-os/package.json",
    "/restaurant-os/pnpm-lock.yaml",
    "/restaurant-os/pnpm-workspace.yaml",
    "/restaurant-os/turbo.json",
    RELEASE_TRIGGER_PATTERN,
  ]) {
    invariant(
      manifest.build?.watchPatterns?.includes(requiredPath),
      `RAILPACK_WATCH_PATTERN_MISSING:${name}:${requiredPath}`,
    );
  }
}

function validateRedpandaManifest({
  manifest,
  dockerfile,
  entrypoint,
  smokeProof,
  brokerDockerignore,
  sharedDockerignore,
}) {
  invariant(
    manifest.build?.builder === "DOCKERFILE" &&
      manifest.build?.dockerfilePath === "deploy/railway/redpanda/Dockerfile" &&
      manifest.build?.watchPatterns?.includes(
        "/restaurant-os/deploy/railway/redpanda/**",
      ),
    "REDPANDA_BUILD_CONTRACT_INVALID",
  );
  invariant(
    manifest.deploy?.healthcheckPath === "/health/ready" &&
      manifest.deploy?.healthcheckTimeout === 180 &&
      manifest.deploy?.requiredMountPath === "/var/lib/redpanda/data" &&
      manifest.deploy?.restartPolicyType === "ON_FAILURE" &&
      manifest.deploy?.restartPolicyMaxRetries === 3 &&
      manifest.deploy?.overlapSeconds === 0 &&
      manifest.deploy?.drainingSeconds === 120 &&
      manifest.deploy?.numReplicas === 1,
    "REDPANDA_LIFECYCLE_CONTRACT_INVALID",
  );

  for (const digest of [
    "busybox:1.37.0-uclibc@sha256:39e0df8c4d65953b55c344f017e1ff2e0031a7454b3c24e6b76d402f207e315a",
    "redpanda:v26.1.12@sha256:c07c65173ceb323b2dc41fe3d8cb84a501086e5eaf3f52cbcf917255ccc255dc",
  ]) {
    invariant(
      dockerfile.includes(digest),
      `REDPANDA_IMAGE_NOT_PINNED:${digest}`,
    );
  }
  invariant(
    /^USER root\s*$/m.test(dockerfile) &&
      /^STOPSIGNAL SIGTERM\s*$/m.test(dockerfile) &&
      /^ENTRYPOINT \["\/opt\/restaurant-os\/bin\/broker-entrypoint"\]\s*$/m.test(
        dockerfile,
      ) &&
      !/^USER redpanda\s*$/m.test(dockerfile) &&
      !/\b(?:latest|dev-container)\b/i.test(dockerfile),
    "REDPANDA_CONTAINER_PRIVILEGE_INVALID",
  );

  for (const requiredSource of [
    "REDPANDA_TLS_CA_B64",
    "REDPANDA_TLS_CERT_B64",
    "REDPANDA_TLS_KEY_B64",
    "RAILWAY_VOLUME_MOUNT_PATH",
    '[[ "$RAILWAY_VOLUME_MOUNT_PATH" == "$DATA_DIRECTORY" ]]',
    'chown redpanda:redpanda "$DATA_DIRECTORY"',
    'chmod 0700 "$DATA_DIRECTORY"',
    "exec /usr/bin/setpriv",
    "--reuid=redpanda",
    "--regid=redpanda",
    "--bounding-set=-all",
    "--no-new-privs",
    'openssl verify -purpose sslserver -CAfile "$ca_file" "$cert_file"',
    'openssl x509 -in "$cert_file" -noout -checkhost "$advertised_host"',
    'openssl x509 -in "$cert_file" -noout -checkip 127.0.0.1',
    "SCRAM-SHA-512",
    'kafka_api:\n    - name: internal\n      address: "::"',
    "- name: bootstrap\n      address: 127.0.0.1",
    "authentication_method: sasl",
    "enable_sasl: true",
    "auto_create_topics_enabled: false",
    "admin:\n    - address: 127.0.0.1",
    "REDPANDA_APP_USER_MUST_NOT_BE_SUPERUSER",
    "--resource-pattern-type prefixed",
    "--operation idempotent-write",
    '--set segment.ms="$TOPIC_SEGMENT_MS"',
    "rpk cluster info",
    "REDPANDA_KAFKA_API_UNREACHABLE",
    'RPK_BROKERS="127.0.0.1:${BOOTSTRAP_BROKER_PORT}"',
    "readonly TOPIC_SEGMENT_MS=86400000",
    'readonly DLQ_TOPIC="restaurant.consumer.dlq.v1"',
    "BROKER_READY:tls=true,sasl=SCRAM-SHA-512,topics=%d,replicas=1",
  ]) {
    invariant(
      entrypoint.includes(requiredSource),
      `REDPANDA_ENTRYPOINT_GUARD_MISSING:${requiredSource}`,
    );
  }
  invariant(
    !entrypoint.includes("--mode dev-container") &&
      !entrypoint.includes("--unsafe-bypass-fsync") &&
      !entrypoint.includes("tls.insecure_skip_verify=true") &&
      !entrypoint.includes(
        "kafka_api:\n    - name: internal\n      address: 0.0.0.0",
      ),
    "REDPANDA_UNSAFE_RUNTIME_MODE",
  );
  invariant(
    smokeProof.includes("subjectAltName=DNS:${advertisedHost},IP:127.0.0.1"),
    "REDPANDA_SMOKE_CERTIFICATE_SAN_INVALID",
  );
  invariant(
    brokerDockerignore.startsWith(
      "# The broker Dockerfile has a dedicated allowlisted context",
    ) &&
      /^\*\*\s*$/m.test(brokerDockerignore) &&
      brokerDockerignore.includes("!deploy/railway/redpanda/Dockerfile") &&
      brokerDockerignore.includes(
        "!deploy/railway/redpanda/broker-entrypoint.sh",
      ) &&
      !brokerDockerignore.includes("!services/") &&
      !brokerDockerignore.includes("!node_modules/"),
    "REDPANDA_DOCKER_CONTEXT_NOT_ALLOWLISTED",
  );
  invariant(
    !/^\*\*\s*$/m.test(sharedDockerignore) &&
      sharedDockerignore.includes("**/node_modules/") &&
      sharedDockerignore.includes("**/.env.*") &&
      sharedDockerignore.includes("!**/.env.example") &&
      !sharedDockerignore.includes("services/") &&
      !sharedDockerignore.includes("apps/"),
    "SHARED_RAILPACK_CONTEXT_UNSAFE_OR_APPLICATION_EXCLUDED",
  );
  invariant(
    smokeProof.includes("BROKER_SMOKE_PASSED") &&
      smokeProof.includes("app_user_non_superuser=true") &&
      smokeProof.includes("negative_auth=true") &&
      smokeProof.includes("group_acl=true") &&
      smokeProof.includes("idempotent_write=true") &&
      smokeProof.includes("persistence=true") &&
      smokeProof.includes("credential_rotation=true") &&
      smokeProof.includes("graceful_shutdown=true") &&
      smokeProof.includes("non_root=true") &&
      smokeProof.includes(
        'findNamedValue(parsed, "segment.ms") === "86400000"',
      ) &&
      smokeProof.includes("BROKER_SMOKE_GROUP_PREFIX_ACL_MISSING") &&
      smokeProof.includes("BROKER_SMOKE_READ_WRITE_MISMATCH") &&
      smokeProof.includes("BROKER_SMOKE_TOPIC_CATALOG_MISMATCH"),
    "REDPANDA_SMOKE_COVERAGE_INCOMPLETE",
  );
}

function validateWorkerManifest({
  name,
  manifest,
  lane,
  startScript,
  drainingSeconds,
}) {
  const preDeploy = command(manifest.deploy?.preDeployCommand);
  const start = command(manifest.deploy?.startCommand);
  const prefix = `WORKER_${name.toUpperCase()}`;

  invariant(
    preDeploy.includes("deploy:preflight:worker"),
    `${prefix}_PREFLIGHT_MISSING`,
  );
  invariant(
    preDeploy.includes("db:preflight:onda2c:wait") &&
      preDeploy.includes("db:preflight:onda3:wait") &&
      !preDeploy.includes("db:preflight:onda2c:strict") &&
      !preDeploy.includes("db:preflight:onda3:strict") &&
      preDeploy.indexOf("deploy:preflight:worker") <
        preDeploy.indexOf("db:preflight:onda2c:wait") &&
      preDeploy.indexOf("db:preflight:onda2c:wait") <
        preDeploy.indexOf("db:preflight:onda3:wait"),
    `${prefix}_DATABASE_PREFLIGHT_MISSING`,
  );
  invariant(
    !preDeploy.includes("migrate") && !start.includes("migrate"),
    `${prefix}_MUST_NOT_RUN_MIGRATIONS`,
  );
  invariant(
    preDeploy.includes(`FLEET_PROCESS_ROLE=${name}`) &&
      start.includes(`FLEET_PROCESS_ROLE=${name}`) &&
      preDeploy.includes("BACKGROUND_JOBS_ROLE=worker") &&
      preDeploy.includes("BACKGROUND_JOBS_MODE=queue") &&
      preDeploy.includes("BACKGROUND_JOBS_TOPOLOGY=lanes") &&
      preDeploy.includes(`BACKGROUND_JOBS_WORKER_LANES=${lane}`) &&
      preDeploy.includes("WORKER_HEALTH_ENABLED=true"),
    `${prefix}_PROFILE_INVALID`,
  );
  // Duas vagas dividem esta faixa com o envio de eventos e webhooks: duas lojas
  // do iFood lentas ao mesmo tempo paravam tudo (medido em producao, 04/11/2026).
  invariant(
    name !== "outbound" ||
      (preDeploy.includes("BACKGROUND_JOBS_OUTBOUND_CONCURRENCY=4") &&
        start.includes("BACKGROUND_JOBS_OUTBOUND_CONCURRENCY=4")),
    `${prefix}_CONCURRENCY_TOO_LOW`,
  );
  invariant(
    start.includes("deploy:preflight:worker") &&
      start.includes("db:preflight:onda2c:strict") &&
      start.includes("db:preflight:onda3:strict") &&
      start.includes(startScript) &&
      start.indexOf("db:preflight:onda2c:strict") <
        start.indexOf("db:preflight:onda3:strict") &&
      start.indexOf("db:preflight:onda3:strict") < start.indexOf(startScript),
    `${prefix}_START_NOT_GUARDED`,
  );
  invariant(
    manifest.deploy?.healthcheckPath === "/health/ready" &&
      manifest.deploy?.healthcheckTimeout === 180,
    `${prefix}_READINESS_GATE_INVALID`,
  );
  invariant(
    manifest.deploy?.restartPolicyType === "ON_FAILURE" &&
      manifest.deploy?.restartPolicyMaxRetries === 3,
    `${prefix}_RESTART_POLICY_INVALID`,
  );
  invariant(
    manifest.deploy?.overlapSeconds === 30 &&
      manifest.deploy?.drainingSeconds === drainingSeconds,
    `${prefix}_TEARDOWN_TIMINGS_INVALID`,
  );
}

function validateKafkaConsumerManifest(manifest) {
  const preDeploy = command(manifest.deploy?.preDeployCommand);
  const start = command(manifest.deploy?.startCommand);

  invariant(
    preDeploy.includes("deploy:preflight:consumer") &&
      preDeploy.includes("db:preflight:onda2c:wait") &&
      preDeploy.includes("db:preflight:onda3:wait") &&
      !preDeploy.includes("db:preflight:onda2c:strict") &&
      !preDeploy.includes("db:preflight:onda3:strict") &&
      preDeploy.indexOf("deploy:preflight:consumer") <
        preDeploy.indexOf("db:preflight:onda2c:wait") &&
      preDeploy.indexOf("db:preflight:onda2c:wait") <
        preDeploy.indexOf("db:preflight:onda3:wait"),
    "CONSUMER_DATABASE_PREFLIGHT_MISSING",
  );
  invariant(
    !preDeploy.includes("migrate") && !start.includes("migrate"),
    "CONSUMER_MUST_NOT_RUN_MIGRATIONS",
  );
  invariant(
    preDeploy.includes("FLEET_PROCESS_ROLE=kafka") &&
      start.includes("FLEET_PROCESS_ROLE=kafka") &&
      preDeploy.includes("BACKGROUND_JOBS_ROLE=worker") &&
      preDeploy.includes("BACKGROUND_JOBS_MODE=off") &&
      preDeploy.includes("KAFKA_CONSUMER_ENABLED=true") &&
      preDeploy.includes("REALTIME_REDIS_EMITTER_ENABLED=true") &&
      preDeploy.includes("WORKER_HEALTH_ENABLED=true"),
    "CONSUMER_PROFILE_INVALID",
  );
  invariant(
    start.includes("deploy:preflight:consumer") &&
      start.includes("db:preflight:onda2c:strict") &&
      start.includes("db:preflight:onda3:strict") &&
      start.includes("start:worker:kafka-consumer") &&
      start.indexOf("db:preflight:onda2c:strict") <
        start.indexOf("db:preflight:onda3:strict") &&
      start.indexOf("db:preflight:onda3:strict") <
        start.indexOf("start:worker:kafka-consumer"),
    "CONSUMER_START_NOT_GUARDED",
  );
  invariant(
    manifest.deploy?.healthcheckPath === "/health/ready" &&
      manifest.deploy?.healthcheckTimeout === 180,
    "CONSUMER_READINESS_GATE_INVALID",
  );
  invariant(
    manifest.deploy?.restartPolicyType === "ON_FAILURE" &&
      manifest.deploy?.restartPolicyMaxRetries === 3 &&
      manifest.deploy?.overlapSeconds === 30 &&
      manifest.deploy?.drainingSeconds === 60,
    "CONSUMER_LIFECYCLE_POLICY_INVALID",
  );
}

/**
 * UMA versao de runtime para o repositorio inteiro — declarada em `engines` e
 * OBEDECIDA por todo lugar que instancia esse runtime.
 *
 * O que este check corrige, medido em 07/08/2026: `.github/workflows/ci.yml`
 * pedia `node-version: 22` (FLUTUANTE — o que o setup-node resolver naquele
 * dia) enquanto `security.yml` pedia `22.23.1` e `package.json` fixava
 * `engines.node = 22.23.1`. Consequencia: o MESMO commit era compilado e
 * testado em runtimes diferentes conforme o workflow, e a imagem que grava as
 * baselines visuais (`scripts/Dockerfile.browser-gate`, `FROM
 * node:22-bookworm-slim`) podia flutuar sozinha — a baseline e comparada com
 * tolerancia de 8px, entao trocar a minor do Node por baixo dos panos e uma
 * fonte de vermelho que nao aponta para nenhuma mudanca de codigo.
 *
 * Nao ha "gate que passa por nao achar nada": cada familia de declaracao tem um
 * contador conferido contra a quantidade de DECLARANTES encontrados (um
 * `node-version` por `actions/setup-node`, um `version` por
 * `pnpm/action-setup`), e as imagens e o documento de deploy precisam declarar
 * ao menos uma vez. Apagar a declaracao nao e um jeito de ficar verde.
 *
 * ESCOPO. Workflows: apenas `/.github/workflows` da RAIZ — e o unico diretorio
 * que o GitHub executa (o `restaurant-os/.github/workflows` aninhado e morto e
 * nao roda nada). Imagens: receitas de container (`.sh`, `.yml`, `.yaml`,
 * `Dockerfile*`) sob `deploy/`, `scripts/`, os workflows e o `docker-compose`
 * da raiz. `.mjs`/`.ts` ficam de fora de proposito: ali `node:` e o prefixo dos
 * modulos nativos (`node:crypto`), nao uma imagem — e o padrao so casa
 * `node:<digito>` justamente para nao confundir os dois.
 */
async function validateRuntimeVersionPinning({ rootPackage, workflows }) {
  const expectedNode = String(rootPackage.engines?.node ?? "");
  const expectedPnpm = String(rootPackage.packageManager ?? "")
    .replace(/^pnpm@/, "")
    .split("+")[0];
  invariant(
    /^\d+\.\d+\.\d+$/.test(expectedNode),
    `RUNTIME_ENGINES_NODE_NOT_EXACT:${expectedNode}`,
  );
  invariant(
    /^\d+\.\d+\.\d+$/.test(expectedPnpm),
    `RUNTIME_PACKAGE_MANAGER_NOT_EXACT:${expectedPnpm}`,
  );

  let setupNodeSteps = 0;
  let nodeVersionDeclarations = 0;
  let setupPnpmSteps = 0;
  let pnpmVersionDeclarations = 0;
  for (const workflow of workflows) {
    const source = workflow.source.replace(/\r\n/g, "\n");
    setupNodeSteps += (source.match(/uses:\s*actions\/setup-node@/g) ?? [])
      .length;
    setupPnpmSteps += (source.match(/uses:\s*pnpm\/action-setup@/g) ?? [])
      .length;

    for (const match of source.matchAll(
      /^[ \t]*node-version:[ \t]*["']?([^"'\s#]+)["']?[ \t]*$/gm,
    )) {
      nodeVersionDeclarations += 1;
      invariant(
        match[1] === expectedNode,
        `WORKFLOW_NODE_VERSION_NOT_PINNED:${workflow.name}:${match[1]}:expected-${expectedNode}`,
      );
    }
    for (const match of source.matchAll(
      /uses:[ \t]*pnpm\/action-setup@\S+[^\n]*\n(?:[ \t]+[^\n]*\n){0,6}?[ \t]+version:[ \t]*["']?([^"'\s#]+)["']?/g,
    )) {
      pnpmVersionDeclarations += 1;
      invariant(
        match[1] === expectedPnpm,
        `WORKFLOW_PNPM_VERSION_NOT_PINNED:${workflow.name}:${match[1]}:expected-${expectedPnpm}`,
      );
    }
  }
  invariant(
    setupNodeSteps > 0 && nodeVersionDeclarations === setupNodeSteps,
    `WORKFLOW_NODE_VERSION_DECLARATION_MISSING:${nodeVersionDeclarations}/${setupNodeSteps}`,
  );
  invariant(
    setupPnpmSteps > 0 && pnpmVersionDeclarations === setupPnpmSteps,
    `WORKFLOW_PNPM_VERSION_DECLARATION_MISSING:${pnpmVersionDeclarations}/${setupPnpmSteps}`,
  );

  let nodeImageDeclarations = 0;
  for (const recipe of await collectContainerRecipes()) {
    for (const match of recipe.source.matchAll(/\bnode:(\d[^\s"'`]*)/g)) {
      nodeImageDeclarations += 1;
      invariant(
        match[1] === expectedNode || match[1].startsWith(`${expectedNode}-`),
        `CONTAINER_NODE_IMAGE_NOT_PINNED:${recipe.name}:node:${match[1]}:expected-${expectedNode}`,
      );
    }
  }
  invariant(
    nodeImageDeclarations > 0,
    "CONTAINER_NODE_IMAGE_DECLARATION_MISSING",
  );

  // A Railway resolve o Node do Railpack por esta variavel. Ela nao mora em
  // arquivo versionado do servico — mora no painel — entao o repositorio so
  // consegue afirmar o VALOR que manda usar; o runbook e a unica copia
  // versionada dele, e uma copia que diverge de `engines` e pior que nenhuma.
  const deployRunbook = await readText("docs/deploy-railway.md");
  let railpackDeclarations = 0;
  for (const match of deployRunbook.matchAll(
    /RAILPACK_NODE_VERSION=(\d[^\s`'"]*)/g,
  )) {
    railpackDeclarations += 1;
    invariant(
      match[1] === expectedNode,
      `RAILPACK_NODE_VERSION_NOT_PINNED:${match[1]}:expected-${expectedNode}`,
    );
  }
  invariant(
    railpackDeclarations > 0,
    "RAILPACK_NODE_VERSION_DECLARATION_MISSING",
  );
}

async function collectContainerRecipes() {
  const recipes = [];
  const isRecipe = (name) =>
    /\.(?:sh|ya?ml)$/i.test(name) || /^Dockerfile/i.test(name);

  for (const directory of ["deploy", "scripts", "../.github/workflows"]) {
    const absolute = resolve(root, directory);
    const entries = await readdir(absolute, {
      recursive: true,
      withFileTypes: true,
    }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || !isRecipe(entry.name)) continue;
      const file = resolve(
        entry.parentPath ?? entry.path ?? absolute,
        entry.name,
      );
      recipes.push({
        name: relative(root, file).replaceAll("\\", "/"),
        source: await readFile(file, "utf8"),
      });
    }
  }
  recipes.push({
    name: "docker-compose.yml",
    source: await readText("docker-compose.yml"),
  });
  return recipes;
}

async function readJson(relativePath) {
  try {
    return JSON.parse(await readFile(resolve(root, relativePath), "utf8"));
  } catch {
    throw new Error(`DEPLOY_CONTRACT_JSON_INVALID:${relativePath}`);
  }
}

async function readText(relativePath) {
  try {
    return await readFile(resolve(root, relativePath), "utf8");
  } catch {
    throw new Error(`DEPLOY_CONTRACT_FILE_INVALID:${relativePath}`);
  }
}

function command(value) {
  return Array.isArray(value) ? value.join(" && ") : String(value ?? "");
}

function planShutdownBudgetMirror({
  timeoutMs,
  drainDelayMs,
  telemetryReserveMs,
}) {
  const drain = Math.min(drainDelayMs, Math.max(0, timeoutMs - 2));
  const telemetryMs = Math.max(
    1,
    Math.min(telemetryReserveMs, Math.floor(timeoutMs / 3)),
  );
  const applicationMs = Math.max(1, timeoutMs - drain - telemetryMs);
  return { drainDelayMs: drain, applicationMs, telemetryMs };
}

function readExportedMilliseconds(source, name) {
  return readMilliseconds(
    source,
    new RegExp(`export const ${name} = ([0-9_]+);`),
    `SHUTDOWN_CONSTANT_MISSING:${name}`,
  );
}

function readMilliseconds(source, pattern, code) {
  const match = source.match(pattern);
  invariant(match, code);
  const value = Number(match[1].replaceAll("_", ""));
  invariant(Number.isSafeInteger(value) && value > 0, code);
  return value;
}

function invariant(condition, code) {
  if (!condition) {
    throw new Error(`DEPLOY_CONTRACT_INVALID:${code}`);
  }
}
