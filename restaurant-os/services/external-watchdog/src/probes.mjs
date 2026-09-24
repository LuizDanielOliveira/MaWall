import { REDIRECT_MODE, recordObservation, sanitizeDetail } from "./alerts.mjs";
import {
  CheckError,
  parseJsonBytes,
  validateApiFleet,
  validateApiLive,
  validateApiReady,
  validateApiVersion,
  validateBackupManifest,
  validateBackupObject,
  validateFrontendVersion,
  validatePublicStatus,
} from "./contracts.mjs";
import { fleetProblemsFrom, safeFleetProblems } from "./fleet-problems.mjs";

const MINUTE = 60 * 1_000;
const HOUR = 60 * MINUTE;
const MAX_BACKUP_LIST_PAGES = 5;
// Status que, numa rota fechada por token, significam "a credencial nao serve"
// e nunca "o servico caiu". O 404 esta aqui porque a API esconde a rota em vez
// de responder 401 — ver o comentario em `fetchJson`.
const UNAUTHORIZED_STATUS = new Set([401, 403, 404]);
// Como as quatro rotas de saude da API se apresentam em `service`. As duas que
// carregam identidade pertencem, no roster de release, a este nome.
const API_SERVICE = "restaurant-os-api";
const SHA_40 = /^[a-f0-9]{40}$/u;

/**
 * O QUE ESTA SUPERFICIE DEVE ESTAR SERVINDO.
 *
 * Sem roster, a resposta e o `--tag` do proprio Worker — a comparacao unica e
 * estrita que existia ate 29/08/2026. Com roster, a resposta e a entrada DO
 * SERVICO: o ultimo commit que tocou as `watchPatterns` dele. As duas coisas
 * respondem a mesma pergunta; a segunda so para de fingir que dez servicos
 * publicados por padroes diferentes trocam de versao juntos.
 *
 * Servico sem entrada cai na tag: nunca em "qualquer coisa serve". (O backup
 * nao passa por aqui: o contrato de deploy o exclui do rollout, e a versao
 * dele e log, nao veredito — ver `runBackupProbe`.)
 */
export function expectedReleaseShaFor(config, service) {
  const mapped = service
    ? config.releaseRoster?.services?.[service]
    : undefined;
  return mapped ?? config.expectedReleaseSha;
}

/**
 * O que esta superficie servia no release ANTERIOR — o unico outro valor que a
 * janela de publicacao aceita enquanto ela esta aberta.
 */
function previousExpectedShaFor(release, service) {
  if (!release) return null;
  const mapped = service ? release.previousServices?.[service] : undefined;
  return mapped ?? release.previousReleaseSha ?? null;
}

/** Copia validada de um mapa servico -> SHA vindo do KV. */
function sanitizeServiceMap(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const clean = {};
  for (const [service, sha] of Object.entries(value)) {
    if (typeof sha === "string" && SHA_40.test(sha)) clean[service] = sha;
  }
  return Object.keys(clean).length > 0 ? clean : null;
}

export const PROBES = Object.freeze([
  httpProbe("api-live", 5 * MINUTE, "/health/live", validateApiLive),
  httpProbe(
    "api-ready",
    5 * MINUTE,
    "/health/ready",
    validateApiReady,
    false,
    classifyReadiness,
  ),
  httpProbe(
    "api-fleet",
    5 * MINUTE,
    "/health/fleet",
    validateApiFleet,
    true,
    classifyFleetUnavailable,
    true,
  ),
  httpProbe(
    "api-version",
    5 * MINUTE,
    "/health/version",
    validateApiVersion,
    true,
    null,
    true,
  ),
  frontendProbe(
    "admin-health",
    15 * MINUTE,
    "adminOrigin",
    "/healthz",
    "restaurant-os-web",
  ),
  frontendProbe(
    "admin-version",
    15 * MINUTE,
    "adminOrigin",
    "/version.json",
    "restaurant-os-web",
  ),
  frontendProbe(
    "menu-health",
    15 * MINUTE,
    "menuOrigin",
    "/healthz",
    "restaurant-os-menu",
  ),
  frontendProbe(
    "menu-version",
    15 * MINUTE,
    "menuOrigin",
    "/version.json",
    "restaurant-os-menu",
  ),
  Object.freeze({
    check: "site",
    intervalMs: 15 * MINUTE,
    code: "SITE_UNAVAILABLE",
    definition: (config) =>
      fingerprint(`${config.siteOrigin}/`, "html", `${15 * MINUTE}`),
    // Sem SITE_ORIGIN a sonda nao roda e o resultado declara isso
    // explicitamente (SITE_NOT_CONFIGURED) — nunca um verde silencioso.
    configured: (config) => Boolean(config.siteOrigin),
    async run(config, context) {
      const body = await fetchHtml(`${config.siteOrigin}/`, {
        fetcher: context.fetcher,
        timeoutMs: config.requestTimeoutMs,
      });
      // Marcador simples de conteudo: um documento HTML completo. Uma resposta
      // 200 vazia ou truncada do CDN nao passa por pagina viva.
      if (!/<html[\s>]/iu.test(body) || !/<\/html>/iu.test(body)) {
        throw new CheckError("SITE_CONTENT_INVALID");
      }
      return {};
    },
  }),
  Object.freeze({
    check: "menu-status",
    intervalMs: 15 * MINUTE,
    code: "STOREFRONT_STATUS_UNAVAILABLE",
    // A `menuStatusUrl` carrega o slug da loja, que por decisao de projeto so
    // existe no binding secreto e nunca e serializado (ver config.mjs). Entao a
    // impressao digital usa a ORIGEM publica, nao a URL: troca de origem muda a
    // pergunta e invalida o historico; troca de slug nao vaza para o KV.
    definition: (config) =>
      fingerprint(config.apiOrigin, "menu-status", `${15 * MINUTE}`),
    async run(config, context) {
      const body = await fetchJson(config.menuStatusUrl, {
        fetcher: context.fetcher,
        timeoutMs: config.requestTimeoutMs,
      });
      return validatePublicStatus(body, context.now);
    },
  }),
  // O backup NAO porta identidade de release — ver `runBackupProbe`. Por isso
  // a tag do vigia saiu da impressao digital: ela deixou de ser parte da
  // pergunta que esta sonda faz.
  Object.freeze({
    check: "backup-r2",
    intervalMs: HOUR,
    code: "BACKUP_UNAVAILABLE",
    identityBearing: false,
    definition: (config) =>
      fingerprint(config.backupPrefix, "manifest", `${HOUR}`),
    run: runBackupProbe,
  }),
]);

/**
 * IDENTIDADE DO QUE A SONDA MEDE — nunca do resultado.
 *
 * Entra: endereco (publico), se a rota e autorizada, qual contrato valida a
 * resposta e de quanto em quanto tempo. NAO entra nenhum segredo: nem o token
 * de observabilidade, nem o slug da loja. O valor vive em KV ao lado do estado
 * do check, e KV nao e lugar de segredo.
 *
 * FNV-1a de 32 bits: precisa ser sincrono (a impressao e calculada tambem para
 * a sonda que FALHOU, antes de qualquer await), estavel entre deploys e curto o
 * bastante para caber no `SAFE_DEFINITION` do estado. Nao e hash criptografico
 * e nao precisa ser: comparar igualdade consigo mesmo e todo o trabalho.
 */
export function fingerprint(...parts) {
  const text = parts.join("|");
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Janela de PUBLICACAO. Os 10 servicos da frota nao trocam de versao no mesmo
 * instante: a API termina em 1 min, o consumidor Kafka em 6, e por esse
 * intervalo a frota esta legitimamente em duas versoes — a anterior e a que
 * a tag do Worker espera. Ate 22/08/2026 cada publicacao rendia um SEV2
 * "versoes misturadas" para o dono, sem nada a fazer. A janela diz: durante
 * RELEASE_TRANSITION_MS a partir do primeiro tick sob a tag nova, a versao
 * ANTERIOR tambem e aceita; depois dela, versao antiga no ar e divergencia
 * de verdade (publicacao travada no meio). Uma escrita KV por release.
 */
export const RELEASE_TRANSITION_MS = 20 * MINUTE;

export async function loadReleaseWindow(config, now) {
  const releaseKey = `release:${config.environment}:first-seen`;
  const stored = await config.state.get(releaseKey, "json");
  const currentServices = config.releaseRoster?.services ?? null;
  if (
    stored &&
    stored.releaseSha === config.expectedReleaseSha &&
    Number.isFinite(Date.parse(stored.at ?? ""))
  ) {
    const window = {
      expectedReleaseSha: config.expectedReleaseSha,
      firstSeenMs: Date.parse(stored.at),
      previousReleaseSha:
        typeof stored.previousReleaseSha === "string" &&
        SHA_40.test(stored.previousReleaseSha)
          ? stored.previousReleaseSha
          : null,
      previousServices: sanitizeServiceMap(stored.previousServices),
    };
    // O ROSTER CORRENTE PRECISA CABER NO REGISTRO — se nao, a janela do
    // PROXIMO release nasce cega. O registro so e reescrito quando a TAG muda,
    // e o primeiro deploy com roster reusa a tag que ja estava la (foi
    // exatamente o caso em 29/08/2026, com o dono tendo re-etiquetado a mao
    // horas antes). Sem esta gravacao o `services` ficaria ausente, o
    // `previousServices` do release seguinte seria `null`, e o painel em pleno
    // rollout voltaria a ser comparado com o numero global: o alarme falso de
    // volta pelos sete minutos da publicacao.
    //
    // UMA escrita, nao uma por tick: ela so acontece enquanto o gravado
    // discorda do roster em vigor, e o proprio put faz os dois convergirem. O
    // `firstSeenMs` nao se move — quem carimba o inicio da janela e a troca de
    // tag, e reiniciar a contagem aqui reabriria uma janela ja fechada.
    if (
      JSON.stringify(sanitizeServiceMap(stored.services)) !==
      JSON.stringify(currentServices)
    ) {
      await config.state.put(
        releaseKey,
        JSON.stringify({
          version: 3,
          releaseSha: config.expectedReleaseSha,
          services: currentServices,
          previousReleaseSha: window.previousReleaseSha,
          previousServices: window.previousServices,
          at: new Date(window.firstSeenMs).toISOString(),
        }),
      );
    }
    return window;
  }
  const previousReleaseSha =
    stored &&
    typeof stored.releaseSha === "string" &&
    SHA_40.test(stored.releaseSha) &&
    stored.releaseSha !== config.expectedReleaseSha
      ? stored.releaseSha
      : null;
  // O que o release ANTERIOR esperava de cada servico. Registro v2 (anterior
  // ao roster) nao tem `services`, e ai o previous continua sendo um numero
  // so — exatamente a janela que existia antes.
  const previousServices = previousReleaseSha
    ? sanitizeServiceMap(stored?.services)
    : null;
  await config.state.put(
    releaseKey,
    JSON.stringify({
      version: 3,
      releaseSha: config.expectedReleaseSha,
      services: currentServices,
      previousReleaseSha,
      previousServices,
      at: now.toISOString(),
    }),
  );
  return {
    expectedReleaseSha: config.expectedReleaseSha,
    firstSeenMs: now.getTime(),
    previousReleaseSha,
    previousServices,
  };
}

/**
 * Leitura SEM ESCRITA da janela, para quem nao e dono dela.
 *
 * Quem carimba o inicio da janela e o laco de sondas (`loadReleaseWindow`).
 * O receptor de batimento so precisa CONSULTAR — e nao pode escrever: ele
 * responde antes da decisao de autoridade, e um KV gravado ali quebraria a
 * regra de que nada e persistido sem essa decisao (test/ingest.test.mjs).
 *
 * Quando o registro ainda aponta para a tag ANTERIOR, a troca acabou de
 * acontecer e o laco de sondas ainda nao carimbou: nesse instante a versao
 * anterior e a do registro, e a janela conta a partir de agora. O carimbo
 * verdadeiro chega no proximo tick (<= 5 min) e substitui esta estimativa.
 */
export async function readReleaseWindow(config, now) {
  const stored = await config.state.get(
    `release:${config.environment}:first-seen`,
    "json",
  );
  if (!stored || typeof stored.releaseSha !== "string") return null;
  if (stored.releaseSha === config.expectedReleaseSha) {
    const at = Date.parse(stored.at ?? "");
    if (!Number.isFinite(at)) return null;
    return {
      expectedReleaseSha: config.expectedReleaseSha,
      firstSeenMs: at,
      previousReleaseSha:
        typeof stored.previousReleaseSha === "string" &&
        SHA_40.test(stored.previousReleaseSha)
          ? stored.previousReleaseSha
          : null,
      previousServices: sanitizeServiceMap(stored.previousServices),
    };
  }
  if (!SHA_40.test(stored.releaseSha)) return null;
  return {
    expectedReleaseSha: config.expectedReleaseSha,
    firstSeenMs: now.getTime(),
    previousReleaseSha: stored.releaseSha,
    previousServices: sanitizeServiceMap(stored.services),
  };
}

export function withinReleaseTransition(release, now) {
  return (
    release !== null &&
    release !== undefined &&
    release.previousReleaseSha !== null &&
    now.getTime() - release.firstSeenMs < RELEASE_TRANSITION_MS
  );
}

export async function runDueProbes(
  config,
  { now = new Date(), fetcher = fetch, force = false } = {},
) {
  const results = [];
  const release = await loadReleaseWindow(config, now);
  for (const probe of PROBES) {
    if (probe.configured && !probe.configured(config)) {
      // Deliberadamente sem fetch, sem escrita em KV e sem alerta: a falta de
      // configuracao e um estado explicito e visivel, nao um incidente que
      // acorda alguem — e nunca vira "healthy" por omissao.
      results.push({
        check: probe.check,
        ok: false,
        code: `${probe.check.replaceAll("-", "_").toUpperCase()}_NOT_CONFIGURED`,
        notificationError: null,
      });
      continue;
    }
    if (!force && !isDue(probe, now)) continue;
    const observedAt = now.toISOString();
    // Calculada ANTES do `run`, porque a sonda que falha e justamente a que
    // precisa dizer sob qual definicao ela falhou.
    const definition = probe.definition(config);
    let observation;
    try {
      const detail = await probe.run(config, { now, fetcher, release });
      assertExpectedReleaseIdentity(
        config,
        detail,
        probe.identityBearing === true,
        { release, now, service: probe.releaseService ?? null },
      );
      observation = {
        check: probe.check,
        ok: true,
        observedAt,
        definition,
        ...detail,
      };
    } catch (error) {
      const checked = normalizeCheckError(error, probe.code);
      observation = {
        check: probe.check,
        ok: false,
        observedAt,
        definition,
        code: checked.code,
        immediate: checked.immediate,
        releaseSha: checked.releaseSha,
        expectedReleaseSha: checked.expectedReleaseSha,
        deploymentId: checked.deploymentId,
        diagnostic: checked.diagnostic,
        fleetProblems: checked.fleetProblems,
      };
    }

    let notificationError = null;
    try {
      await recordObservation(config, observation, { fetcher });
    } catch (error) {
      // O ROTULO TEM QUE APONTAR PARA O LUGAR CERTO. `recordObservation` falha
      // por dois motivos bem diferentes: o canal do dono recusou a entrega
      // (`RECEIVER_DELIVERY_FAILED`) ou o KV de estado saiu do ar. Carimbar os
      // dois como falha do receiver manda quem le o resultado investigar o
      // Discord enquanto o problema esta no estado — e foi assim que a suite
      // ficou verde afirmando "receiver fora" num cenario de KV fora.
      notificationError =
        error?.message === "RECEIVER_DELIVERY_FAILED"
          ? "RECEIVER_DELIVERY_FAILED"
          : "OBSERVATION_NOT_RECORDED";
    }
    results.push({
      check: probe.check,
      ok: observation.ok,
      code: observation.ok ? "OK" : observation.code,
      notificationError,
    });
  }
  return results;
}

async function runBackupProbe(config, { now, release = null }) {
  const listed = [];
  const seenCursors = new Set();
  let cursor;
  let completed = false;
  for (let page = 0; page < MAX_BACKUP_LIST_PAGES; page += 1) {
    const result = await config.backups.list({
      prefix: config.backupPrefix,
      limit: 1_000,
      ...(cursor ? { cursor } : {}),
    });
    if (!result || !Array.isArray(result.objects)) {
      throw new CheckError("BACKUP_LIST_INCOMPLETE");
    }
    for (const object of result.objects) {
      if (
        typeof object.key === "string" &&
        object.key.startsWith(config.backupPrefix) &&
        object.key.endsWith(".manifest.json") &&
        !object.key.includes("..")
      ) {
        listed.push(object);
      }
    }
    if (result.truncated === false) {
      if (result.cursor !== undefined && result.cursor !== null) {
        throw new CheckError("BACKUP_LIST_INCOMPLETE");
      }
      completed = true;
      break;
    }
    if (
      result.truncated !== true ||
      typeof result.cursor !== "string" ||
      !result.cursor ||
      seenCursors.has(result.cursor)
    ) {
      throw new CheckError("BACKUP_LIST_INCOMPLETE");
    }
    seenCursors.add(result.cursor);
    cursor = result.cursor;
  }
  if (!completed) throw new CheckError("BACKUP_LIST_INCOMPLETE");
  listed.sort((left, right) => right.key.localeCompare(left.key));
  const latest = listed[0];
  if (!latest) throw new CheckError("BACKUP_MANIFEST_MISSING");
  if (latest.size > 256 * 1_024) {
    throw new CheckError("BACKUP_CORRUPT", { immediate: true });
  }
  const object = await config.backups.get(latest.key);
  if (!object) {
    throw new CheckError("BACKUP_CORRUPT", { immediate: true });
  }
  const bytes = await object.arrayBuffer();
  let raw;
  try {
    raw = parseJsonBytes(bytes, 256 * 1_024);
  } catch {
    throw new CheckError("BACKUP_CORRUPT", { immediate: true });
  }
  const manifest = await validateBackupManifest(raw, {
    environment: config.environment,
    manifestKey: latest.key,
    backupPrefix: config.backupPrefix,
    now,
  });
  const head = await config.backups.head(manifest.objectKey);
  validateBackupObject(head, manifest, config.environment);
  if (now.getTime() - manifest.finishedAt > config.backupMaxAgeMs) {
    throw new CheckError("BACKUP_STALE");
  }
  // So grava quando o valor MUDA (um backup novo): a releitura custa quota de
  // leitura (100k/dia), a escrita repetida custava a de escrita (1k/dia).
  const finishedAtIso = new Date(manifest.finishedAt).toISOString();
  const metricKey = `metric:${config.environment}:backup-finished-at`;
  if ((await config.state.get(metricKey)) !== finishedAtIso) {
    await config.state.put(metricKey, finishedAtIso);
  }
  // O BACKUP NAO PORTA IDENTIDADE DE RELEASE — O CONTRATO DE DEPLOY MANDA.
  //
  // `deploy/railway/RELEASE_TRIGGER.md` EXCLUI `db-backup` do rollout, com
  // justificativa propria: e um cron de continuidade independente, reconstruido
  // so quando `services/db-backup/src/**` ou a imagem dele mudam, e "um release
  // comum nao deve iniciar um dump extraordinario nem reiniciar o job". Logo o
  // `gitSha` do manifest fica atras da frota POR DESENHO, e nenhuma janela
  // alcanca isso — o mesmo argumento que tirou o `synthetic-monitor` desta
  // cobranca em 24/08/2026 (`noteHeartbeatReleaseDrift` em `ingest.mjs`).
  //
  // Ate 02/09/2026 este check exigia do manifest o `--tag` do vigia, com uma
  // regua temporal ("backup concluido ANTES de a tag ser esperada e o ultimo da
  // versao anterior") que so fechava se o job fosse reconstruido a cada
  // release. Ele nao e. Medido em producao em 02/09, 04:01: `backup-r2` abriu
  // SEV2 RELEASE_IDENTITY_DIVERGED com `versão=c1ccaabd` (ultimo build do job,
  // de 24/08) contra `versão esperada=ea370077` (a frota), e
  // `git diff c1ccaabd..main -- services/db-backup/src deploy/railway/db-backup`
  // era VAZIO: o motor de backup no ar era byte a byte o do HEAD. Um SEV2 sem
  // acao possivel so ensina o dono a ignorar o proximo.
  //
  // O que CONTINUA vigiado, sem afrouxar nada: `gitSha` precisa ser um SHA-40
  // (`validateBackupManifest`, senao BACKUP_CORRUPT), o dump precisa ser
  // recente (BACKUP_STALE), integro e no prefixo canonico. A versao vira LOG,
  // para a deriva ficar visivel a quem procurar sem acordar ninguem.
  noteBackupReleaseDrift(manifest, config, release, now);
  return { deploymentId: manifest.deploymentId };
}

function noteBackupReleaseDrift(manifest, config, release, now) {
  if (manifest.releaseSha === config.expectedReleaseSha) return;
  console.log(
    JSON.stringify({
      event: "WATCHDOG_BACKUP_RELEASE_DRIFT",
      check: "backup-r2",
      releaseSha: manifest.releaseSha,
      expectedReleaseSha: config.expectedReleaseSha,
      backupFinishedAt: new Date(manifest.finishedAt).toISOString(),
      // Publicacao em andamento continua distinguivel no log, mesmo sem mudar
      // desfecho: e a diferenca entre "o proximo dump ja vem novo" e "o job
      // nao foi reconstruido de proposito".
      withinReleaseTransition: withinReleaseTransition(release, now),
    }),
  );
}

function httpProbe(
  check,
  intervalMs,
  path,
  validator,
  authorized = false,
  classifyUnavailable = null,
  identityBearing = false,
) {
  return Object.freeze({
    check,
    intervalMs,
    code: `${check.replaceAll("-", "_").toUpperCase()}_UNAVAILABLE`,
    identityBearing,
    releaseService: identityBearing ? API_SERVICE : null,
    definition: (config) =>
      fingerprint(
        `${config.apiOrigin}${config.apiPathPrefix}${path}`,
        `auth=${authorized}`,
        validator.name,
        ...(identityBearing
          ? [`expected=${expectedReleaseShaFor(config, API_SERVICE)}`]
          : []),
        `${intervalMs}`,
      ),
    async run(config, context) {
      const body = await fetchJson(
        `${config.apiOrigin}${config.apiPathPrefix}${path}`,
        {
          fetcher: context.fetcher,
          timeoutMs: config.requestTimeoutMs,
          authorization: authorized ? config.apiObservabilityToken : undefined,
          classifyUnavailable,
        },
      );
      return validator(body, context.now);
    },
  });
}

function frontendProbe(check, intervalMs, originKey, path, expectedService) {
  return Object.freeze({
    check,
    intervalMs,
    code: `${check.replaceAll("-", "_").toUpperCase()}_UNAVAILABLE`,
    identityBearing: true,
    // `expectedService` ja E o nome do servico no roster de release: e o mesmo
    // literal que o artefato publica em `service` e que o manifesto da Railway
    // nomeia. Nao ha segunda tabela para desalinhar.
    releaseService: expectedService,
    definition: (config) =>
      fingerprint(
        `${config[originKey]}${path}`,
        expectedService,
        `expected=${expectedReleaseShaFor(config, expectedService)}`,
        `${intervalMs}`,
      ),
    async run(config, context) {
      const body = await fetchJson(`${config[originKey]}${path}`, {
        fetcher: context.fetcher,
        timeoutMs: config.requestTimeoutMs,
      });
      return validateFrontendVersion(body, expectedService);
    },
  });
}

async function fetchJson(
  url,
  { fetcher, timeoutMs, authorization = undefined, classifyUnavailable = null },
) {
  const headers = { Accept: "application/json" };
  if (authorization) headers.Authorization = `Bearer ${authorization}`;
  let response;
  try {
    response = await fetcher(url, {
      method: "GET",
      headers,
      redirect: REDIRECT_MODE,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw unavailable(error);
  }
  // Com `manual` o 3xx volta como resposta em vez de excecao. Um redirect numa
  // rota de saude e regressao de roteamento, nao saude: continua fail-closed,
  // agora com nome proprio em vez de virar "indisponivel" generico.
  if (isRedirect(response.status)) throw new CheckError("HTTP_REDIRECTED");
  // 404 numa rota de saude nunca significa "o servico caiu": significa que o
  // vigia esta perguntando no endereco errado. Separar os dois evita gritar
  // "o sistema saiu do ar" para o dono quando o restaurante esta funcionando e
  // quem esta errado e a configuracao do proprio vigia.
  //
  // ... MAS num endereco AUTORIZADO o 404 quer dizer outra coisa. A API esconde
  // `/health/version` e `/health/fleet` de quem nao apresenta o METRICS_TOKEN:
  // `assertObservabilityAuthorized` lanca `NotFoundException` de proposito, para
  // nao confirmar a existencia da rota a um terceiro. Medido em 16/08/2026:
  // `/api/health/version` sem cabecalho devolve 404, e com o token devolve 200.
  // Ler esse 404 como "endereco errado" mandaria o suporte corrigir a unica
  // coisa que esta certa — o endereco — em vez da credencial.
  if (authorization && UNAUTHORIZED_STATUS.has(response.status)) {
    throw new CheckError("HTTP_OBSERVABILITY_UNAUTHORIZED");
  }
  if (response.status === 404) throw new CheckError("HTTP_ROUTE_NOT_FOUND");
  if (response.status === 401 || response.status === 403) {
    throw new CheckError("HTTP_OBSERVABILITY_UNAUTHORIZED");
  }
  // UMA ROTA DE SAUDE QUE REPROVA DIZ NO CORPO QUAL PECA REPROVOU — e jogar
  // esse corpo fora custa caro. Medido em 16/08/2026: `/api/health/ready`
  // devolveu 503 com `database: up`, `fleet: up` e SO `backgroundJobs: down`,
  // e o dono recebeu "perdeu a ligacao com o banco de dados ... pare de lancar
  // pedidos, nao feche o caixa". O banco estava respondendo em 2,44 ms. Nao ha
  // conselho mais caro para um restaurante do que parar de vender por um
  // motivo que nao existe.
  if (!response.ok) {
    // O classificador pode devolver so o codigo (string) ou o codigo com o
    // motivo. As duas formas convivem: uma rota que nao sabe explicar continua
    // devolvendo a string que sempre devolveu.
    const classified =
      classifyUnavailable && classifyUnavailable(await readJsonBody(response));
    const code =
      (typeof classified === "string" ? classified : classified?.code) ||
      "HTTP_UNAVAILABLE";
    throw new CheckError(code, {
      diagnostic:
        typeof classified === "object" ? classified?.diagnostic : undefined,
      fleetProblems:
        typeof classified === "object" ? classified?.fleetProblems : undefined,
    });
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 64 * 1_024) {
    throw new CheckError("RESPONSE_TOO_LARGE");
  }
  const bytes = await response.arrayBuffer();
  return parseJsonBytes(bytes);
}

/**
 * Le o corpo de uma resposta que JA reprovou. Nunca lanca: aqui o diagnostico e
 * um bonus, e uma falha ao ler so faz o codigo cair no generico
 * `HTTP_UNAVAILABLE` — que e a verdade quando nao se sabe mais que isso.
 */
async function readJsonBody(response) {
  try {
    // Mesmo teto do caminho feliz, e checado ANTES de puxar os bytes: uma
    // pagina de erro gigante de CDN nao pode virar memoria dentro do Worker so
    // porque o diagnostico seria simpatico de ter.
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > 64 * 1_024) return null;
    return parseJsonBytes(await response.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * TRADUZ O 503 DA READINESS NA PECA QUE REALMENTE CAIU.
 *
 * A ordem importa e nao e alfabetica: e a ordem do dano ao restaurante. Banco
 * fora significa pedido que nao grava (pare de vender). Frota ou fila fora
 * significa tarefa automatica parada com a venda intacta (continue vendendo).
 * Trocar essas duas frases de lugar e o defeito que este mapeamento existe para
 * impedir.
 */
function classifyReadiness(body) {
  if (!body || typeof body !== "object") return null;
  // Caminho do timeout de banco: a rota responde sem a chave `checks`.
  if (body.database === "unavailable") return "READY_DATABASE_DOWN";
  const checks = body.checks;
  if (!checks || typeof checks !== "object") return null;
  if (checks.database?.status === "down") return "READY_DATABASE_DOWN";
  if (checks.fleet?.status === "down") {
    // A readiness de antes de 02/09/2026 publicava a lista da frota aqui; a
    // de hoje nem tem `checks.fleet`. Se a lista vier, ela diz qual peca —
    // pela mesma peneira da sonda da frota. Se nao vier, o alerta diz que
    // esta verificacao nao sabe qual.
    return {
      code: "READY_FLEET_DOWN",
      fleetProblems: fleetProblemsFrom(checks.fleet),
    };
  }
  if (checks.backgroundJobs?.status === "down") return "READY_JOBS_DOWN";
  return null;
}

/**
 * A FROTA REPROVA POR DOIS MOTIVOS QUE NAO SE PARECEM.
 *
 * Processo ausente ou parado (`missing`/`stale`) e peca de verdade faltando.
 * `jobs-unready` e a MESMA fila que a readiness ja reporta — medido em
 * 16/08/2026: os cinco processos presentes, `problems` com um unico item
 * `jobs-unready`. Sem separar os dois, o dono recebia um 🟡 da readiness e um
 * 🔴 da frota sobre exatamente o mesmo problema, e duas gravidades para um fato
 * so ensinam que nenhuma delas quer dizer nada.
 */
export function classifyFleet(body) {
  if (!body || typeof body !== "object") return null;
  if (!Array.isArray(body.problems) || body.problems.length === 0) return null;
  if (!body.problems.every((problem) => problem?.kind === "jobs-unready")) {
    return null;
  }
  return { code: "FLEET_JOBS_DOWN", diagnostic: fleetJobsCause(body.problems) };
}

/**
 * O 503 DA FROTA QUE NAO E SO A FILA CONTINUA SENDO `HTTP_UNAVAILABLE` — com a
 * mesma gravidade, a mesma regra de duas observacoes e a mesma deduplicacao de
 * sempre, porque a tarefa 138 era dizer QUAL peca, nao mudar quando o dono e
 * acordado. O que muda e que a lista de pecas viaja junto, em tokens de lista
 * fechada (`fleet-problems.mjs`): `worker-critical:missing`, nunca o nome que
 * veio da rede. Sem lista reconhecivel no corpo (pagina de erro do proxy,
 * corpo vazio), nada viaja e a mensagem diz que nao sabe qual peca.
 *
 * `classifyFleet` fica como estava — so a fila vira FLEET_JOBS_DOWN — e esta
 * funcao so acrescenta os nomes quando ela nao reconhece o caso.
 */
export function classifyFleetUnavailable(body) {
  const jobsOnly = classifyFleet(body);
  if (jobsOnly) return jobsOnly;
  const fleetProblems = fleetProblemsFrom(body);
  return fleetProblems ? { code: "HTTP_UNAVAILABLE", fleetProblems } : null;
}

/**
 * O MOTIVO ATRAVESSA UMA PENEIRA, NAO UM CANO.
 *
 * A API diz `causa=<token>` no detalhe do problema, e so esse token viaja: um
 * dos cinco que `apiJobsUnreadyCause` produz. Nada mais da resposta entra na
 * mensagem — nem o resto do detalhe, nem outro campo do corpo. Um vigia que
 * repassa texto remoto para o canal do dono e um vigia que vaza, e a lista
 * fechada e o que impede uma API comprometida (ou so mal configurada) de
 * escrever no Discord atraves dele.
 *
 * Token desconhecido e tratado como ausente: melhor um alerta sem motivo do
 * que um alerta com um motivo que ninguem sabe de onde veio.
 */
const FLEET_JOBS_CAUSES = new Set([
  "mode-not-queue",
  "role-not-api",
  "producer-disabled",
  "producer-down",
  "fleet-not-ready",
]);

function fleetJobsCause(problems) {
  for (const problem of problems) {
    if (typeof problem?.detail !== "string") continue;
    const found = /\bcausa=([a-z-]{1,32})\b/u.exec(problem.detail);
    if (found && FLEET_JOBS_CAUSES.has(found[1])) return `causa=${found[1]}`;
  }
  return undefined;
}

const SITE_MAX_BYTES = 2 * 1_024 * 1_024;

async function fetchHtml(url, { fetcher, timeoutMs }) {
  let response;
  try {
    response = await fetcher(url, {
      method: "GET",
      headers: { Accept: "text/html" },
      redirect: REDIRECT_MODE,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw unavailable(error);
  }
  if (isRedirect(response.status)) throw new CheckError("HTTP_REDIRECTED");
  // Exatamente 200: um 204/206 ou redirect no documento principal do site
  // institucional e regressao de publicacao, nao pagina viva.
  if (response.status !== 200) throw new CheckError("HTTP_UNAVAILABLE");
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > SITE_MAX_BYTES) {
    throw new CheckError("RESPONSE_TOO_LARGE");
  }
  const bytes = await response.arrayBuffer();
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > SITE_MAX_BYTES) {
    throw new CheckError("RESPONSE_TOO_LARGE");
  }
  return new TextDecoder().decode(bytes);
}

function isRedirect(status) {
  return status >= 300 && status < 400;
}

/**
 * O codigo que chega ao dono continua sendo `HTTP_UNAVAILABLE` — para ele a
 * consequencia e a mesma. O motivo tecnico, que o `catch` engolia inteiro, vai
 * para o log do Worker: foi um `TypeError` do runtime engolido assim que fez
 * TODAS as sondas mentirem que os servicos estavam fora.
 */
function unavailable(error) {
  const timedOut =
    error?.name === "TimeoutError" || error?.name === "AbortError";
  console.error(
    `WATCHDOG_PROBE_FETCH_FAILED name=${error?.name ?? "Error"} detail=${sanitizeDetail(error?.message)}`,
  );
  return new CheckError(timedOut ? "HTTP_TIMEOUT" : "HTTP_UNAVAILABLE");
}

/*
 * AGENDA POR GRADE DE RELOGIO, SEM ESTADO.
 *
 * A versao anterior persistia `schedule:<env>:<check>` a cada execucao:
 * ~1.500 escritas KV/dia so de agenda. O plano free tem 1.000 escritas/dia
 * NO TOTAL — a cota morria toda manha (verbatim da API em 21/08: "your
 * account has reached the free usage limit for this operation for today
 * [code: 10048]") e levava junto dedupe, delivery e deadman, que era a
 * verdadeira causa dos SEV1 repetidos sem dedupe.
 *
 * A grade dispensa estado: o Cron bate a cada 5 minutos; uma sonda de
 * intervalo N roda no primeiro tick de cada janela alinhada de N a partir
 * da epoch. Deterministico, idempotente entre colos, e um tick perdido so
 * pula uma janela — o mesmo custo da versao com KV. O jitter de
 * milissegundos do Cron nao muda o slot (a janela tem 5 minutos de
 * largura), entao a tolerancia antiga tambem se foi.
 */
function isDue(probe, now) {
  const slotMs = 5 * MINUTE;
  const slots = Math.max(1, Math.round(probe.intervalMs / slotMs));
  // O jitter do Cron so ATRASA o disparo (fires-at + ms), nunca adianta;
  // floor puro coloca cada tick na janela certa. Re-invocar dentro da mesma
  // janela re-roda a sonda — idempotente por janela, e em producao o Cron
  // dispara uma unica vez por janela.
  return Math.floor(now.getTime() / slotMs) % slots === 0;
}

function normalizeCheckError(error, fallback) {
  if (
    error &&
    typeof error.code === "string" &&
    /^[A-Z][A-Z0-9_]{0,63}$/u.test(error.code)
  ) {
    return {
      code: error.code,
      immediate: Boolean(error.immediate),
      releaseSha:
        typeof error.releaseSha === "string" &&
        /^[a-f0-9]{40}$/u.test(error.releaseSha)
          ? error.releaseSha
          : undefined,
      // Mesma regua do encontrado, de proposito: um "esperado" que passasse por
      // aqui com formato diferente viraria uma comparacao entre coisas que nao
      // se comparam, que e pior do que nao mostrar comparacao nenhuma.
      expectedReleaseSha:
        typeof error.expectedReleaseSha === "string" &&
        /^[a-f0-9]{40}$/u.test(error.expectedReleaseSha)
          ? error.expectedReleaseSha
          : undefined,
      diagnostic:
        typeof error.diagnostic === "string" &&
        /^[a-z]+=[a-z0-9-]{1,32}$/u.test(error.diagnostic)
          ? error.diagnostic
          : undefined,
      deploymentId:
        typeof error.deploymentId === "string" &&
        /^[A-Za-z0-9._:-]{1,80}$/u.test(error.deploymentId)
          ? error.deploymentId
          : undefined,
      fleetProblems: safeFleetProblems(error.fleetProblems) ?? undefined,
    };
  }
  return { code: fallback, immediate: false };
}

export function assertExpectedReleaseIdentity(
  config,
  detail,
  identityRequired = false,
  { release = null, now = new Date(), service = null } = {},
) {
  const releaseSha = detail?.releaseSha;
  const expectedReleaseSha = expectedReleaseShaFor(config, service);
  if (releaseSha === undefined && !identityRequired) return;
  // Publicacao em andamento: a versao ANTERIOR ainda e legitima por
  // RELEASE_TRANSITION_MS a partir do primeiro tick sob a tag nova. Com roster,
  // "a versao anterior" tambem e por servico — a vitrine que ficou parada tres
  // releases tem uma anterior diferente da que a API tem.
  if (
    typeof releaseSha === "string" &&
    withinReleaseTransition(release, now) &&
    releaseSha === previousExpectedShaFor(release, service)
  ) {
    return;
  }
  if (typeof releaseSha !== "string" || !SHA_40.test(releaseSha)) {
    throw new CheckError("RELEASE_IDENTITY_INVALID", { immediate: true });
  }
  if (releaseSha !== expectedReleaseSha) {
    // O ESPERADO SAI JUNTO PORQUE O VIGIA NAO SABE QUEM ESTA VELHO.
    //
    // `config.expectedReleaseSha` e o `--tag` do deploy do PROPRIO Worker: ele
    // julga a frota inteira contra a versao que ele mesmo recebeu por ultimo.
    // Uma publicacao que esqueca o Worker produz exatamente este erro com a
    // frota impecavel — foi o caso de 26/08/2026, quando a API servia o HEAD do
    // `main` e quem estava atrasado era o vigia. Mandar so o encontrado obriga
    // quem le a abrir o painel da Cloudflare para descobrir contra o que a
    // comparacao foi feita, e quem nao abre chuta — o chute errado aqui e uma
    // reversao de producao.
    //
    // COM ROSTER, O "ESPERADO" E O DESTA SUPERFICIE, e a diferenca importa
    // justamente aqui: mandar a tag global quando a comparacao foi feita
    // contra a entrada da vitrine faria o dono comparar dois numeros que
    // ninguem comparou, e a acao errada nesta leitura e uma reversao.
    //
    // UM TICK DE GRACA, NAO UM VERDE. Medido em 05/09/2026, 18:00 UTC: as
    // vitrines (admin e menu) passaram a servir o release novo as 17:59 e o
    // `watchdog-release-tag` so reetiquetou o vigia as 18:02:17 — ele escuta o
    // `deployment_status: success` da Railway, que chega DEPOIS de a frota
    // convergir. Nessa fresta de dois a tres minutos a sonda bateu, o codigo
    // saiu `immediate` e o dono recebeu dois SEV2 para uma publicacao
    // impecavel. A janela de transicao (RELEASE_TRANSITION_MS) nao cobre este
    // caso: ela perdoa quem ainda serve a versao ANTERIOR, e aqui quem estava
    // atrasado era o esperado. A divergencia continua reprovando (`ok: false`,
    // fase `failing`, contador em 1): o que muda e que o aviso sai na segunda
    // observacao seguida (regra geral de `alerts.mjs`), uma janela de sonda
    // depois (5 min na API, 15 nas vitrines) — a mistura real, a que persiste,
    // continua chegando ao dono como SEV2. Identidade AUSENTE ou ilegivel
    // (`RELEASE_IDENTITY_INVALID`, acima) segue imediata: nao ha reetiquetagem
    // que a explique.
    throw new CheckError("RELEASE_IDENTITY_DIVERGED", {
      immediate: false,
      releaseSha,
      expectedReleaseSha,
      deploymentId: detail.deploymentId,
    });
  }
}
