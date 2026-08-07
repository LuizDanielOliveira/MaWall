import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workflowsDirectory = resolve(root, "../.github/workflows");

const [
  webManifest,
  apiManifest,
  criticalWorkerManifest,
  outboundWorkerManifest,
  analyticsWorkerManifest,
  kafkaConsumerManifest,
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
] = await Promise.all([
  readJson("deploy/railway/web/railway.json"),
  readJson("deploy/railway/api/railway.json"),
  readJson("deploy/railway/worker/railway.json"),
  readJson("deploy/railway/worker-outbound/railway.json"),
  readJson("deploy/railway/worker-analytics/railway.json"),
  readJson("deploy/railway/kafka-consumer/railway.json"),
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

validateWebManifest(webManifest, rootManifest);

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
  rootPackage.engines?.node === "22.23.1" &&
    rootPackage.packageManager?.startsWith("pnpm@11.9.0+sha512."),
  "ROOT_RUNTIME_NOT_IMMUTABLY_PINNED",
);

invariant(
  apiPreDeploy.includes("deploy:preflight:api"),
  "API_PREFLIGHT_MISSING",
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

for (const [name, manifest, lane, startScript, drainingSeconds] of [
  ["critical", criticalWorkerManifest, "critical", "start:worker:critical", 60],
  ["outbound", outboundWorkerManifest, "outbound", "start:worker:outbound", 60],
  [
    "analytics",
    analyticsWorkerManifest,
    "analytics",
    "start:worker:analytics",
    90,
  ],
]) {
  validateWorkerManifest({
    name,
    manifest,
    lane,
    startScript,
    drainingSeconds,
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
  "Railway deploy contract passed: web/API manifests, migration owner, lane workers, TLS/SASL Kafka broker, consumer and readiness gates",
);

function validateWebManifest(manifest, rootManifest) {
  const deploy = manifest.deploy ?? {};
  invariant(
    manifest.build?.builder === "RAILPACK" &&
      manifest.build?.buildCommand ===
        "corepack enable && pnpm install --frozen-lockfile && pnpm --filter @restaurant-os/web build",
    "WEB_BUILD_CONTRACT_INVALID",
  );
  for (const requiredPath of [
    "/restaurant-os/apps/web/**",
    "/restaurant-os/Caddyfile",
    "/restaurant-os/packages/**",
    "/restaurant-os/patches/**",
    "/restaurant-os/.dockerignore",
    "/restaurant-os/package.json",
    "/restaurant-os/pnpm-lock.yaml",
    "/restaurant-os/pnpm-workspace.yaml",
    "/restaurant-os/turbo.json",
    "/restaurant-os/deploy/railway/RELEASE_TRIGGER.md",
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
    deploy.healthcheckPath === "/api/health/ready" &&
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
  // Ele NÃO declara `watchPatterns` de propósito: hoje o serviço tem a lista
  // vazia, o que significa "deploya em todo push". Introduzir padrões que não
  // dá para verificar agora (o CI vermelho já bloqueia tudo e mascararia a
  // diferença) arriscaria recriar exatamente o bloqueio silencioso que custou
  // horas para achar.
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
    rootManifest.build?.watchPatterns === undefined,
    "ROOT_RAILWAY_MANIFEST_MUST_NOT_NARROW_WATCH_PATTERNS",
  );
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
  for (const requiredPath of [
    sourcePattern,
    "/restaurant-os/packages/**",
    "/restaurant-os/patches/**",
    "/restaurant-os/.dockerignore",
    "/restaurant-os/package.json",
    "/restaurant-os/pnpm-lock.yaml",
    "/restaurant-os/pnpm-workspace.yaml",
    "/restaurant-os/turbo.json",
    "/restaurant-os/deploy/railway/RELEASE_TRIGGER.md",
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
    preDeploy.includes("BACKGROUND_JOBS_ROLE=worker") &&
      preDeploy.includes("BACKGROUND_JOBS_MODE=queue") &&
      preDeploy.includes("BACKGROUND_JOBS_TOPOLOGY=lanes") &&
      preDeploy.includes(`BACKGROUND_JOBS_WORKER_LANES=${lane}`) &&
      preDeploy.includes("WORKER_HEALTH_ENABLED=true"),
    `${prefix}_PROFILE_INVALID`,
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

function invariant(condition, code) {
  if (!condition) {
    throw new Error(`DEPLOY_CONTRACT_INVALID:${code}`);
  }
}
