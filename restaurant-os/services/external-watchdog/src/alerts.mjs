import { safeFleetProblems } from "./fleet-problems.mjs";
import { renderAlertMessage } from "./message.mjs";

// VERSAO 2 — e a subida de versao APAGA o estado da versao 1 de proposito.
//
// Ate 16/08/2026 o Worker media com `redirect: "error"`, opcao que o runtime de
// Workers recusa: TODA sonda falhava sem tocar a rede. Consertada a cegueira, o
// primeiro alerta que chegou ao dono dizia "Desde 15/08 as 16:10, ha 8 horas e
// 29 min" — uma duracao herdada daquele estado cego, isto e, o vigia relatando
// como "quebrado ha 8 horas" o tempo em que ele proprio nao enxergava nada.
// Estado escrito por um build que nao registrava O QUE media nao pode sustentar
// um "desde quando". Zerar e a leitura honesta; a deteccao nao se perde, porque
// a observacao atual continua contando como a primeira falha.
const STATE_VERSION = 2;
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;
const SAFE_DEFINITION = /^[a-f0-9]{8}$/u;
const SAFE_ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{0,31}$/u;
// `redirect: "error"` NAO EXISTE no runtime de Workers. O workerd rejeita a
// opcao com TypeError ANTES de abrir conexao ("Invalid redirect value, must be
// one of follow or manual"), e como TODO fetch deste Worker usava esse modo,
// nenhuma sonda e nenhum alerta jamais saiu da maquina: as sondas registravam
// HTTP_UNAVAILABLE (outage falso de servicos que estavam de pe) e a entrega
// registrava RECEIVER_NETWORK_ERROR (o Discord do dono mudo desde a ativacao).
// Em Node/undici a opcao e valida, por isso a suite ficava verde. "manual" e o
// modo suportado; quem chama trata 3xx como falha explicita, entao o
// fail-closed contra seguir redirecionamento continua de pe.
export const REDIRECT_MODE = "manual";
const SAFE_CHECK = /^[a-z][a-z0-9-]{0,63}$/u;
const SHA_40 = /^[a-f0-9]{40}$/u;
const SAFE_DEPLOYMENT_ID = /^[A-Za-z0-9._:-]{1,80}$/u;
// `chave=valor`, minusculas e hifen. O formato e a peneira: nada com espaco,
// dois-pontos, barra ou arroba passa, entao nem URL, nem credencial, nem
// frase de erro remota consegue virar texto na mensagem do dono.
const SAFE_DIAGNOSTIC = /^[a-z]+=[a-z0-9-]{1,32}$/u;
/** Ordem de gravidade: MENOR e mais grave, como em `alert-delivery.policy.ts`. */
const SEVERITY_ORDER = Object.freeze({ SEV1: 0, SEV2: 1, SEV3: 2 });
/**
 * Piso entre dois avisos do MESMO check quando so o modo de falha mudou. Mesma
 * janela que `index.mjs` usa para o erro de cron, e pelo mesmo motivo: avisar a
 * cada tick vira 288 mensagens por dia e o dono silencia o canal — que e
 * exatamente a doenca que se esta curando. Gravidade que PIORA nao passa por
 * aqui: essa sai na hora.
 */
const RENOTIFY_AFTER_MS = 60 * 60 * 1_000;

/*
 * DUAS BOCAS ESCREVEM A MESMA CHAVE, E UMA DELAS E O HTTP.
 *
 * `recordObservation` NAO e chamado so pelo cron: `ingest.mjs` o chama de
 * dentro dos handlers de POST /heartbeat e de POST /alerts, e `deadman.mjs` na
 * varredura do tick — os tres escrevem `check:<ambiente>:<check>`. Entre a
 * LEITURA do estado e a GRAVACAO existe um await de rede inteiro (a entrega ao
 * Discord). Um Worker atende requisicoes concorrentes no mesmo isolate, entao
 * dois POST /alerts simultaneos liam ambos `failing` e ambos entregavam — o
 * duplo aviso que a deduplicacao promete impedir. Na ordem inversa, uma
 * observacao saudavel que leu o estado antes da promocao gravava `healthy` por
 * cima do `alerting` e a mensagem de "normalizado" nunca saia.
 *
 * A fila e POR CHAVE (checks diferentes seguem em paralelo) e vive no isolate.
 * KV nao tem compare-and-swap: dois isolates distintos ainda podem duplicar um
 * aviso, e essa continua sendo a troca aceita — duplicar e melhor que perder, e
 * a fila nunca engole a entrega, so ordena.
 */
const observationQueueByKey = new Map();

function serializeByKey(key, operation) {
  const previous = observationQueueByKey.get(key) ?? Promise.resolve();
  const settled = previous.then(operation, operation);
  // A fila guarda so o "acabou": a rejeicao de quem passou antes nao pode
  // derrubar quem vem depois, e a chave sai do mapa quando ninguem mais espera.
  const tail = settled.then(
    () => undefined,
    () => undefined,
  );
  observationQueueByKey.set(key, tail);
  void tail.then(() => {
    if (observationQueueByKey.get(key) === tail) {
      observationQueueByKey.delete(key);
    }
  });
  return settled;
}

export async function recordObservation(
  config,
  observation,
  { fetcher = fetch } = {},
) {
  // A validacao fica FORA da fila: observacao fora do contrato e recusada na
  // hora, sem ocupar o lugar de quem tem algo real para gravar.
  const normalized = normalizeObservation(config, observation);
  const key = stateKey(config.environment, normalized.check);
  return serializeByKey(key, () =>
    applyObservation(config, key, normalized, fetcher),
  );
}

async function applyObservation(config, key, normalized, fetcher) {
  const stored = await readState(config.state, key);

  // UMA SONDA QUE PASSOU A MEDIR OUTRA COISA NAO HERDA O PLACAR DA ANTERIOR.
  //
  // `firstFailureAt` e `consecutiveFailures` sao afirmacoes sobre uma pergunta
  // especifica ("/api/health/version, autorizada, validada por
  // validateApiVersion, a cada 5 min"). Trocado o endereco, o prefixo, o
  // contrato ou o intervalo, a pergunta e outra e o placar antigo responde por
  // ela sem ter medido nada — que e exatamente como uma configuracao corrigida
  // as 3h vira "quebrado desde ontem as 16h" no celular do dono.
  //
  // Zera o PLACAR, nunca a DETECCAO: a observacao atual segue valendo como
  // falha numero 1 e o alerta sai no ciclo seguinte pela regra normal.
  const definitionChanged =
    Boolean(stored) && stored.definition !== normalized.definition;
  const previous = definitionChanged ? null : stored;

  if (normalized.ok) {
    if (stored?.phase === "alerting") {
      const recovery = buildAlert(config, {
        ...normalized,
        severity: "SEV3",
        code: "RECOVERED",
        // O "resolvido" ainda sai — o dono viu o alerta e merece o fecho —, mas
        // sem duracao inventada: com a definicao trocada, `null` faz a mensagem
        // dizer "Normalizado em <hora>" em vez de "ficou com problema por Xh".
        firstFailureAt: definitionChanged ? null : stored.firstFailureAt,
        consecutiveFailures: 0,
        releaseSha: normalized.releaseSha ?? stored.releaseSha,
        deploymentId: normalized.deploymentId ?? stored.deploymentId,
      });
      await deliverAlert(config, recovery, { fetcher });
    }
    const healthy = {
      version: STATE_VERSION,
      phase: "healthy",
      definition: normalized.definition,
      consecutiveFailures: 0,
      firstFailureAt: null,
      lastObservedAt: normalized.observedAt,
      lastAlertAt: previous?.lastAlertAt ?? null,
      code: "OK",
      releaseSha: normalized.releaseSha ?? previous?.releaseSha ?? null,
      deploymentId: normalized.deploymentId ?? previous?.deploymentId ?? null,
    };
    /*
     * DIETA DE ESCRITA (21/08): saudavel igual a saudavel nao e noticia.
     * Regravar o mesmo estado a cada ciclo somava ~2.800 escritas KV/dia e
     * estourava a cota free de 1.000/dia toda manha (erro 10048 medido) —
     * matando dedupe e delivery na hora em que eram necessarios. Estado
     * IDENTICO (mesma definicao, sha e deployment) so ganha refresh de
     * relogio no maximo 1x/hora, para o age do /metrics nao mentir mais que
     * isso. Qualquer MUDANCA (transicao, sha novo, definicao nova) grava na
     * hora, como sempre.
     */
    const unchangedHealthy =
      previous?.phase === "healthy" &&
      previous.definition === healthy.definition &&
      previous.releaseSha === healthy.releaseSha &&
      previous.deploymentId === healthy.deploymentId &&
      Number.isFinite(Date.parse(previous.lastObservedAt ?? "")) &&
      Date.parse(normalized.observedAt) - Date.parse(previous.lastObservedAt) <
        60 * 60 * 1_000;
    if (!unchangedHealthy) {
      await writeState(config.state, key, healthy);
    }
    return { alerted: false, recovered: stored?.phase === "alerting" };
  }

  const consecutiveFailures =
    previous?.phase === "healthy" || !previous
      ? 1
      : Math.min(previous.consecutiveFailures + 1, 1_000_000);
  const firstFailureAt =
    previous?.phase === "failing" || previous?.phase === "alerting"
      ? previous.firstFailureAt
      : normalized.observedAt;
  const shouldAlert = normalized.immediate || consecutiveFailures >= 2;

  if (previous?.phase === "alerting") {
    /*
     * DEDUPLICAR O MESMO PROBLEMA, NUNCA ENGOLIR UM PROBLEMA PIOR.
     *
     * Ate 29/08/2026 este ramo devolvia `deduplicated` para QUALQUER
     * observacao, sem olhar o que tinha mudado. Medido em producao no mesmo
     * dia: sete dos dez checks estavam parados em `alerting` com
     * RELEASE_IDENTITY_DIVERGED — a tag do proprio vigia envelhecida, um SEV2
     * que nunca se resolve sozinho — e o canal do dono estava mudo havia 2
     * dias e 13 horas. Se o admin, a vitrine, a frota ou o backup tivessem
     * caido de verdade nesse intervalo, a falha nova so trocaria o `code`
     * gravado em KV: nada sairia da maquina.
     *
     * Duas portas, e so duas:
     *   - a gravidade PIOROU em relacao a que ja foi avisada: sai na hora, sem
     *     janela. E a mesma regra que o motor de alertas da API ja aplica
     *     (`alert-delivery.policy.ts`): escalar de WARNING para CRITICAL e
     *     informacao nova e interrompe de novo.
     *   - o MODO de falha mudou com a mesma gravidade: sai depois de uma hora
     *     do ultimo aviso. A janela existe para um servico que oscila entre
     *     dois codigos nao render 288 mensagens por dia — que e a doenca de
     *     silenciar o canal, so que pelo outro lado.
     *
     * A comparacao usa `alertedCode`/`alertedSeverity`, o que foi DITO ao
     * dono, e nao `code`, que e o que foi VISTO por ultimo. Sem essa separacao
     * uma mudanca de codigo represada pela janela ficaria gravada e nunca
     * anunciada: uma hora depois o codigo visto ja seria igual ao gravado e o
     * vigia concluiria "nada mudou" sobre um fato que ninguem ouviu.
     */
    const severidade = normalized.severity ?? severityFor(normalized);
    const jaAvisado = avisadoAnteriormente(previous, normalized);
    const desdeOUltimoAviso =
      Date.parse(normalized.observedAt) -
      Date.parse(previous.lastAlertAt ?? "");
    const escalou =
      SEVERITY_ORDER[severidade] < SEVERITY_ORDER[jaAvisado.severity];
    const modoDeFalhaMudou = jaAvisado.code !== normalized.code;
    const janelaAberta =
      !Number.isFinite(desdeOUltimoAviso) ||
      desdeOUltimoAviso >= RENOTIFY_AFTER_MS;

    if (escalou || (modoDeFalhaMudou && janelaAberta)) {
      const alert = buildAlert(config, {
        ...normalized,
        severity: severidade,
        firstFailureAt,
        consecutiveFailures,
      });
      // Mesma invariante do primeiro aviso: o estado so avanca depois que a
      // entrega foi aceita. Receiver quebrado nao queima a janela.
      await deliverAlert(config, alert, { fetcher });
      await writeState(config.state, key, {
        version: STATE_VERSION,
        phase: "alerting",
        definition: normalized.definition,
        consecutiveFailures,
        // O incidente NAO recomeca: mentir a duracao para o dono e o defeito
        // que o STATE_VERSION 2 existe para nao repetir.
        firstFailureAt,
        lastObservedAt: normalized.observedAt,
        lastAlertAt: normalized.observedAt,
        alertedCode: normalized.code,
        alertedSeverity: severidade,
        code: normalized.code,
        releaseSha: normalized.releaseSha ?? previous.releaseSha ?? null,
        deploymentId: normalized.deploymentId ?? previous.deploymentId ?? null,
      });
      return { alerted: true, recovered: false, escalated: true };
    }

    // Mesma dieta do estado saudavel: um incidente longo regravava contadores
    // a cada ciclo (ate 288 escritas/dia por check). O fato que importa para a
    // deduplicacao (lastAlertAt) nao muda aqui; codigo/sha/definicao novos
    // gravam na hora, contador identico ganha refresh no maximo 1x/hora.
    const unchangedAlerting =
      previous.definition === normalized.definition &&
      previous.code === normalized.code &&
      previous.releaseSha === (normalized.releaseSha ?? previous.releaseSha) &&
      previous.deploymentId ===
        (normalized.deploymentId ?? previous.deploymentId) &&
      Number.isFinite(Date.parse(previous.lastObservedAt ?? "")) &&
      Date.parse(normalized.observedAt) - Date.parse(previous.lastObservedAt) <
        60 * 60 * 1_000;
    if (!unchangedAlerting) {
      await writeState(config.state, key, {
        ...previous,
        definition: normalized.definition,
        consecutiveFailures,
        lastObservedAt: normalized.observedAt,
        code: normalized.code,
        releaseSha: normalized.releaseSha ?? previous.releaseSha,
        deploymentId: normalized.deploymentId ?? previous.deploymentId,
      });
    }
    return { alerted: false, recovered: false, deduplicated: true };
  }

  if (shouldAlert) {
    const severidade = normalized.severity ?? severityFor(normalized);
    const alert = buildAlert(config, {
      ...normalized,
      severity: severidade,
      firstFailureAt,
      consecutiveFailures,
    });
    // Persist `alerting` only after a successful delivery. A broken receiver
    // must not burn the dedupe key and turn the next attempt into a false no-op.
    await deliverAlert(config, alert, { fetcher });
    await writeState(config.state, key, {
      version: STATE_VERSION,
      phase: "alerting",
      definition: normalized.definition,
      consecutiveFailures,
      firstFailureAt,
      lastObservedAt: normalized.observedAt,
      lastAlertAt: normalized.observedAt,
      // O que foi DITO ao dono, guardado ao lado do que foi VISTO: e contra
      // isto que o proximo agravamento se compara.
      alertedCode: normalized.code,
      alertedSeverity: severidade,
      code: normalized.code,
      releaseSha: normalized.releaseSha ?? null,
      deploymentId: normalized.deploymentId ?? null,
    });
    return { alerted: true, recovered: false };
  }

  await writeState(config.state, key, {
    version: STATE_VERSION,
    phase: "failing",
    definition: normalized.definition,
    consecutiveFailures,
    firstFailureAt,
    lastObservedAt: normalized.observedAt,
    lastAlertAt: previous?.lastAlertAt ?? null,
    code: normalized.code,
    releaseSha: normalized.releaseSha ?? previous?.releaseSha ?? null,
    deploymentId: normalized.deploymentId ?? previous?.deploymentId ?? null,
  });
  return { alerted: false, recovered: false };
}

export async function deliverAlert(config, alert, { fetcher = fetch } = {}) {
  const outcome = await sendToChannel(
    config.alertChannel,
    renderAlertMessage(alert),
    { fetcher, timeoutMs: config.requestTimeoutMs },
  );
  await writeDelivery(config, alert.observedAt, outcome);
  if (!outcome.delivered) {
    // O Worker roda com observabilidade ligada: registrar aqui e a diferenca
    // entre "o vigia esta quieto porque esta tudo bem" e "o vigia esta quieto
    // porque nao consegue falar". O texto cru do erro fica SO no log, nunca em
    // KV: e a unica coisa nesta funcao que pode carregar uma URL com token.
    console.error(
      `WATCHDOG_DELIVERY_FAILED channel=${outcome.channel} code=${outcome.code} ${outcome.detail} reason=${outcome.reason}`,
    );
    throw new Error("RECEIVER_DELIVERY_FAILED");
  }
}

/**
 * Envia um texto ja pronto para o canal do dono e DESCREVE a falha em vez de
 * agrupar tudo em "erro de rede". Toda falha volta classificada: quem le
 * `delivery:<ambiente>:latest` precisa saber se o receiver recusou, demorou,
 * redirecionou, ou se o proprio runtime rejeitou a requisicao.
 *
 * Dois campos, de proposito: `detail` e limitado (nome do erro ou status HTTP)
 * porque vai para KV; `reason` e o texto do erro, so para log. Mensagem de erro
 * e texto arbitrario do runtime e pode carregar a URL do webhook — que carrega
 * o token no caminho — entao ela nunca vira estado persistido.
 */
export async function sendToChannel(
  channel,
  text,
  { fetcher = fetch, timeoutMs = 4_000 } = {},
) {
  const kind = channel?.kind === "telegram" ? "telegram" : "discord";
  let response;
  try {
    response =
      kind === "discord"
        ? await fetcher(channel.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content: text }),
            redirect: REDIRECT_MODE,
            signal: AbortSignal.timeout(timeoutMs),
          })
        : await fetcher(
            `https://api.telegram.org/bot${channel.token}/sendMessage`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                chat_id: channel.chatId,
                text,
                disable_web_page_preview: true,
              }),
              redirect: REDIRECT_MODE,
              signal: AbortSignal.timeout(timeoutMs),
            },
          );
  } catch (error) {
    return { delivered: false, channel: kind, ...classifyThrow(error) };
  }
  // Resposta malformada (nem Response, sem status inteiro) e veredito tipado
  // com status=0 — nunca um TypeError que escapa e pula o registro de entrega.
  const status = Number.isInteger(response?.status) ? response.status : 0;
  if (status >= 300 && status < 400) {
    return failure(kind, "RECEIVER_REDIRECTED", `status=${status}`);
  }
  if (!response?.ok) {
    return failure(kind, "RECEIVER_HTTP_ERROR", `status=${status}`);
  }
  return {
    delivered: true,
    channel: kind,
    code: "DELIVERED",
    detail: null,
    reason: null,
  };
}

function classifyThrow(error) {
  const name = SAFE_ERROR_NAME.test(error?.name ?? "") ? error.name : "Error";
  const detail = `name=${name}`;
  const reason = sanitizeDetail(error?.message);
  if (name === "TimeoutError" || name === "AbortError") {
    return { code: "RECEIVER_TIMEOUT", detail, reason };
  }
  // O runtime recusar a requisicao (opcao invalida de fetch, por exemplo) nunca
  // foi "erro de rede" — e foi assim, disfarcado, que o canal do dono ficou
  // mudo. Um nome proprio para essa familia aponta para o lugar certo.
  if (name === "TypeError") {
    return { code: "RECEIVER_REQUEST_REJECTED", detail, reason };
  }
  return { code: "RECEIVER_NETWORK_ERROR", detail, reason };
}

function failure(channel, code, detail) {
  return { delivered: false, channel, code, detail, reason: detail };
}

/**
 * O texto do erro vai para o log do Worker — nunca para o dono e nunca para KV
 * — e mesmo assim passa por aqui antes: nenhuma URL (a do webhook carrega o
 * token no caminho), nenhuma sequencia longa que possa ser segredo colado numa
 * mensagem, nenhum caractere de controle.
 */
export function sanitizeDetail(message) {
  if (typeof message !== "string" || !message.trim()) return "sem detalhe";
  return message
    .replaceAll(/[\u0000-\u001f\u007f]/gu, " ")
    .replaceAll(/[a-z][a-z0-9+.-]*:\/\/\S*/giu, "[url]")
    .replaceAll(/[A-Za-z0-9._-]{24,}/gu, "[redigido]")
    .trim()
    .slice(0, 200);
}

// O registro de ENTREGA tem forma e ciclo de vida proprios: ele conta se o
// canal do dono respondeu, nada sobre o placar de falhas de um check. Enquanto
// os dois dividiam a mesma constante, subir a versao do estado dos checks
// reescrevia a versao de um registro que nao mudou em nada.
const DELIVERY_VERSION = 1;

async function writeDelivery(config, observedAt, outcome) {
  await writeState(config.state, `delivery:${config.environment}:latest`, {
    version: DELIVERY_VERSION,
    observedAt,
    status: outcome.delivered ? "delivered" : "failed",
    channel: outcome.channel,
    code: outcome.code,
    detail: outcome.detail,
  });
}

export function buildAlert(config, value) {
  const alert = {
    severity: value.severity,
    environment: config.environment,
    check: value.check,
    observedAt: value.observedAt,
    releaseSha: shortSha(value.releaseSha),
    expectedReleaseSha: shortSha(value.expectedReleaseSha),
    code: value.code,
    diagnostic: safeDiagnostic(value.diagnostic),
    // Qual peca da frota reprovou. Revalidado aqui porque este e o ultimo
    // ponto antes do texto do dono: token fora da lista fechada nao chega.
    fleetProblems: safeFleetProblems(value.fleetProblems),
    firstFailureAt: value.firstFailureAt,
    consecutiveFailures: value.consecutiveFailures,
    runbook: "observability-watchdog",
  };
  return Object.freeze(alert);
}

/**
 * UM CORTE SO PARA OS DOIS LADOS DA COMPARACAO. Encontrado e esperado existem
 * na mensagem para serem lidos um contra o outro de bater o olho; bastaria um
 * deles sair com outro comprimento — 12 aqui, 40 ali — para o dono precisar
 * contar caracteres antes de concluir qualquer coisa. Cortar nos dois lugares
 * com regras separadas e como as duas regras divergem em silencio, entao existe
 * uma so.
 */
function shortSha(value) {
  return value ? value.slice(0, 12) : null;
}

export function stateKey(environment, check) {
  return `check:${environment}:${check}`;
}

export async function readState(kv, key) {
  const value = await kv.get(key, "json");
  if (!isValidState(value)) return null;
  return value;
}

export async function writeState(kv, key, value) {
  await kv.put(key, JSON.stringify(value));
}

function normalizeObservation(config, observation) {
  if (!SAFE_CHECK.test(observation.check ?? "")) {
    throw new Error("OBSERVATION_CHECK_INVALID");
  }
  if (!isInstant(observation.observedAt)) {
    throw new Error("OBSERVATION_TIME_INVALID");
  }
  if (observation.ok) {
    return {
      check: observation.check,
      ok: true,
      observedAt: observation.observedAt,
      definition: safeDefinition(observation.definition),
      releaseSha: safeSha(observation.releaseSha),
      deploymentId: safeDeploymentId(observation.deploymentId),
    };
  }
  if (!SAFE_CODE.test(observation.code ?? "")) {
    throw new Error("OBSERVATION_CODE_INVALID");
  }
  if (
    observation.severity !== undefined &&
    !new Set(["SEV1", "SEV2", "SEV3"]).has(observation.severity)
  ) {
    throw new Error("OBSERVATION_SEVERITY_INVALID");
  }
  return {
    check: observation.check,
    ok: false,
    observedAt: observation.observedAt,
    definition: safeDefinition(observation.definition),
    code: observation.code,
    immediate: Boolean(observation.immediate),
    severity: observation.severity,
    releaseSha: safeSha(observation.releaseSha),
    // So o caminho de FALHA carrega o esperado, e so ele precisa: a comparacao
    // e o conteudo do alerta de divergencia. Levar isso tambem para a
    // observacao saudavel colocaria o campo dentro do "resolvido", onde nao ha
    // divergencia nenhuma para comparar — texto a mais sem pergunta por tras.
    expectedReleaseSha: safeSha(observation.expectedReleaseSha),
    deploymentId: safeDeploymentId(observation.deploymentId),
    diagnostic: safeDiagnostic(observation.diagnostic),
    // Como o `diagnostic`: vai para o alerta e NAO para o estado em KV. O
    // placar de deduplicacao continua sendo so o codigo e a gravidade — qual
    // peca caiu muda o texto, nunca quando o dono e interrompido.
    fleetProblems: safeFleetProblems(observation.fleetProblems),
  };
}

/**
 * SEV1 e o marcador vermelho "URGENTE" no celular do dono, de madrugada. Ele
 * significa uma coisa so: o restaurante nao consegue vender ou nao consegue
 * gravar o que vendeu. Tudo que o dono pode resolver de manha e SEV2.
 *
 * A gravidade nao pode contradizer o texto. "🔴 URGENTE" seguido de "nao afeta
 * o atendimento nem o caixa" ensina a pessoa que o vermelho nao quer dizer
 * nada — e a proxima vez que o vermelho aparecer, com a casa cheia, ela vai
 * deslizar a notificacao para o lado.
 */
const SEVERITY_BY_CODE = new Map([
  // A venda continua e o pedido continua sendo gravado.
  ["READY_JOBS_DOWN", "SEV2"],
  ["READY_FLEET_DOWN", "SEV2"],
  ["FLEET_JOBS_DOWN", "SEV2"],
  // O sistema esta de pe; quem esta errado, cego ou desatualizado e o vigia.
  ["HTTP_OBSERVABILITY_UNAUTHORIZED", "SEV2"],
  ["HTTP_ROUTE_NOT_FOUND", "SEV2"],
  ["HTTP_REDIRECTED", "SEV2"],
  ["CONTRACT_INVALID", "SEV2"],
  ["RESPONSE_TOO_LARGE", "SEV2"],
  ["RELEASE_IDENTITY_DIVERGED", "SEV2"],
]);

/**
 * O QUE JA FOI DITO AO DONO SOBRE ESTE CHECK.
 *
 * Estado gravado por um build anterior nao tem `alertedCode`/`alertedSeverity`
 * — e os sete checks que estavam presos em `alerting` em producao no dia deste
 * conserto sao exatamente esses. Recusar-se a escalar por falta de um campo
 * novo manteria mudos justamente os checks que motivaram o conserto, ate que
 * cada um recebesse um aviso sob o build novo. Entao a compatibilidade nao e
 * cortesia: o codigo guardado E o codigo avisado nesses estados (eles nunca
 * chegaram a divergir), e a gravidade sai dele pela mesma regra de sempre.
 */
function avisadoAnteriormente(previous, normalized) {
  const code = SAFE_CODE.test(previous.alertedCode ?? "")
    ? previous.alertedCode
    : previous.code;
  const severity = Object.hasOwn(SEVERITY_ORDER, previous.alertedSeverity ?? "")
    ? previous.alertedSeverity
    : severityFor({ ...normalized, code, immediate: false });
  return { code, severity };
}

function severityFor(observation) {
  const byCode = SEVERITY_BY_CODE.get(observation.code);
  if (byCode) return byCode;
  // Vazamento no BACKUP e o arquivo que sai da casa com dado de cliente. O
  // mesmo codigo numa rota tecnica e um campo com nome infeliz: avisa rapido
  // (segue `immediate`), sem acordar ninguem gritando.
  if (observation.code === "POSSIBLE_DATA_LEAK") {
    return observation.check === "backup-r2" ? "SEV1" : "SEV2";
  }
  if (
    observation.immediate ||
    observation.check === "api-ready" ||
    observation.check === "api-fleet" ||
    observation.check === "synthetic-monitor"
  ) {
    return "SEV1";
  }
  return "SEV2";
}

/**
 * `null` para quem nao e sonda de rede. O dead-man e o ingest observam sinais
 * que chegam ate o vigia, nao um endereco que ele escolhe consultar: nao existe
 * definicao para mudar, entao `null === null` e o historico deles atravessa
 * deploys normalmente.
 */
function safeDefinition(value) {
  return typeof value === "string" && SAFE_DEFINITION.test(value)
    ? value
    : null;
}

function safeSha(value) {
  return typeof value === "string" && SHA_40.test(value) ? value : undefined;
}

function safeDiagnostic(value) {
  return typeof value === "string" && SAFE_DIAGNOSTIC.test(value)
    ? value
    : null;
}

function safeDeploymentId(value) {
  return typeof value === "string" && SAFE_DEPLOYMENT_ID.test(value)
    ? value
    : undefined;
}

function isValidState(value) {
  return (
    value &&
    value.version === STATE_VERSION &&
    new Set(["healthy", "failing", "alerting"]).has(value.phase) &&
    Number.isSafeInteger(value.consecutiveFailures) &&
    value.consecutiveFailures >= 0 &&
    (value.firstFailureAt === null || isInstant(value.firstFailureAt)) &&
    isInstant(value.lastObservedAt) &&
    (value.lastAlertAt === null || isInstant(value.lastAlertAt)) &&
    (value.definition === null ||
      SAFE_DEFINITION.test(value.definition ?? "")) &&
    SAFE_CODE.test(value.code ?? "") &&
    // Os dois campos do que JA FOI AVISADO sao opcionais (estado de build
    // anterior nao os tem) mas nunca invalidos: um valor fora do contrato
    // decidiria se o dono e interrompido, entao ele derruba o estado inteiro
    // em vez de virar palpite.
    (value.alertedCode === undefined ||
      value.alertedCode === null ||
      SAFE_CODE.test(value.alertedCode)) &&
    (value.alertedSeverity === undefined ||
      value.alertedSeverity === null ||
      Object.hasOwn(SEVERITY_ORDER, value.alertedSeverity)) &&
    (value.releaseSha === null || SHA_40.test(value.releaseSha ?? "")) &&
    (value.deploymentId === null ||
      SAFE_DEPLOYMENT_ID.test(value.deploymentId ?? ""))
  );
}

function isInstant(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}
