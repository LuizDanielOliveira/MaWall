import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";

import {
  alterTableActions,
  classifyStatement,
  splitSqlStatements,
} from "./migration-rollback.mjs";
import {
  RAILWAY_CRON_SCHEDULES,
  RAILWAY_INVENTORY_SCHEMA_VERSION,
  RAILWAY_RELEASE_PROJECT_ID,
  RAILWAY_PRODUCTION_ENVIRONMENT_ID,
  RAILWAY_RELEASE_SERVICE_DEFINITIONS,
  RAILWAY_RELEASE_SERVICES,
  RAILWAY_VERSIONED_INVENTORY_PATH,
  assertSanitizedRailwayInventory,
  canonicalJson as canonicalRailwayJson,
  railwayCronScheduleFinding,
  railwayInventoryIdentityProblems,
  railwayPlatformAuthorityFinding,
  railwayRequiredVariableNames,
  railwayRuntimeHealthProblemCodes,
} from "./railway-inventory.mjs";
import { versionManifestProblems } from "./release-identity.mjs";
import { convergenceExceptions } from "./migration-convergence.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/u;
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const SHA256 = /^sha256:[0-9a-f]{64}$/u;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;

export const RAILWAY_INVENTORY_MAX_AGE_MS = 24 * 60 * 60_000;
export const RAILWAY_INVENTORY_MAX_FUTURE_SKEW_MS = 5 * 60_000;

export const LOCAL_WORKTREE_ALLOWLIST = Object.freeze([
  "restaurant-os/.claude/settings.local.json",
]);

/**
 * O VALOR QUE O AMBIENTE PODE TER SEM INVALIDAR A EVIDÊNCIA, quando a
 * capacidade saiu da parede de catálogo com critério de reversão escrito.
 *
 * POR QUE ISTO EXISTE — um defeito de desenho apanhado por revisão adversarial
 * em 25/08/2026, antes de ir para produção. Ao virar `PUBLIC_PIX_ONLINE` para
 * `"true"` no `BETA_PROFILE`, e como `validateFeatureFlags` compara o ambiente
 * REAL por igualdade exata, desligar a variável passaria a produzir
 * `RELEASE_FEATURE_FLAG_MISMATCH`. Ou seja: a forma MAIS RÁPIDA de abortar o
 * canário — mexer numa variável — viraria uma ação que invalida a evidência de
 * release, e o critério de reversão nº 3 só seria executável por deploy, com o
 * relógio de 24h correndo.
 *
 * Um controle de segurança que custa caro puxar é um controle que não se puxa.
 * Essa é a falha, e ela é pior do que o risco que a igualdade exata protegia.
 *
 * A separação que resolve, e ela é deliberada:
 *   - o MANIFESTO (`docs/releases/*.json`) declara a INTENÇÃO e continua exato.
 *     Reverter é mudança de código — 8 arquivos, listados no critério de
 *     reversão — e o manifesto muda junto, como qualquer intenção muda.
 *   - o AMBIENTE pode legitimamente estar nos dois estados. Aqui a igualdade
 *     cede, e só para as chaves listadas abaixo.
 *
 * Quem conta o estado de FATO não é este arquivo: `/health/version` publica
 * `featureFlags` (o valor RESOLVIDO no processo) e `/health/fleet` publica o
 * `configFingerprint` de cada membro da frota. NINGUÉM confere isso sozinho.
 * Até 24/09/2026 esta nota dizia que "o watchdog o lê" — e não lê: o vigia
 * externo (`services/external-watchdog/src/contracts.mjs`,
 * `validateApiVersion`) só varre os NOMES das chaves à procura de dado
 * pessoal (`assertNoSensitiveKeys`) e extrai commit/deployment; nenhum valor
 * de `featureFlags` vira sinal, alerta ou comparação com o manifesto. Aceitar
 * aqui não esconde nada, mas também não entrega a pergunta a um vigia: o
 * estado de fato fica disponível para quem PERGUNTA (operador, com
 * METRICS_TOKEN). Quem vira uma destas chaves precisa conferir
 * `/health/version` e `/health/fleet` à mão depois — nada vai avisar sozinho.
 *
 * O CARTÃO ENTROU EM 26/08/2026, e entrou porque a decisão do dono nomeou
 * exatamente este mecanismo: *"kill-switch rápido, que não é reversão
 * definitiva: `PUBLIC_CARD_ONLINE=false` na env de produção. Por desenho, isso
 * não invalida a evidência de release"*
 * (docs/releases/cartao-online-decisao-do-dono-2026-08-26.md). Essa frase só é
 * verdade se a chave estiver aqui — sem ela, o freio do cartão custaria
 * evidência, que é a falha de 25/08 repetida com outro nome.
 *
 * ESTA LISTA É ESTREITA DE PROPÓSITO, e a estreiteza tem prova própria: em
 * `scripts/tests/release-rehearsal.test.mjs` há um caso negativo que exige que
 * uma capacidade FORA daqui continue reprovando ao divergir. Hoje esse caso usa
 * TERMINAL_PAYMENTS. Acrescentar uma chave aqui sem olhar aquele caso é como a
 * folga vira buraco.
 *
 * CUPOM E VALE NA ENTREGA ENTRARAM EM 24/09/2026 (tarefa 22), por decisão do
 * dono naquele dia: "preparar tudo; eu ligo depois". A trava de código
 * (`PUBLIC_LINK_NOT_REVALIDATED`) já tinha saído de
 * `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`, mas o perfil ainda exigia `"false"`
 * — então ligar `PUBLIC_COUPON`/`PUBLIC_VOUCHER_ON_DELIVERY` na Railway, que é
 * o único passo que falta ao dono, daria `RELEASE_FEATURE_FLAG_MISMATCH` no
 * ensaio sem nada de errado no sistema. Mesmo tratamento do Pix e do cartão:
 * o perfil declara `"true"` (a intenção) e o ambiente pode estar nos dois
 * estados — hoje desligado, amanhã ligado, e desligar de novo continua sendo
 * um freio que não custa evidência. A decisão, o que NÃO está certificado e o
 * critério de reversão estão em
 * `docs/releases/cupom-vale-decisao-do-dono-PENDENTE-2026-09-24.md`.
 *
 * OS PEDIDOS DO IFOOD ENTRARAM EM 25/09/2026, por decisão do dono naquele dia:
 * o iFood aprovou o aplicativo para Order e Events, e ele quer operar pedidos
 * reais só nesse escopo. `IFOOD_ORDERS_ENABLED` nunca esteve em
 * `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` (quem continua lá é `IFOOD_ENABLED` e
 * `INTEGRATION_WRITES_ENABLED`, com `INT_01_NOT_CERTIFIED`): a execução real
 * depende de grant por loja, emitido por super-admin, e o preflight exige
 * `INTEGRATION_SYNC_ENABLED` e `IFOOD_PRODUCTION_GRANT_KEY` quando ela está
 * ligada. O que faltava era o perfil, que exigia `"false"`. Mesmo tratamento
 * de cupom e vale: o perfil declara a intenção, e o ambiente pode estar nos
 * dois estados — publicado e ainda sem loja autorizada, ou ligado. Isto NÃO
 * fecha `BLK-IFOOD-001`: autorização da loja real, operação publicada e
 * evidência continuam pendentes. Decisão, passos e reversão em
 * `docs/releases/ifood-pedidos-decisao-do-dono-2026-09-25.md`.
 *
 * DELIVERY PÚBLICO E MAPA DO ENDEREÇO ENTRARAM EM 09/10/2026, e a decisão é de
 * 27/08/2026: `docs/releases/delivery-publico-decisao-do-dono-2026-08-27.md`
 * tirou `PUBLIC_DELIVERY` de `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` e mandou,
 * como passo operacional 1, `PUBLIC_DELIVERY=true` e `PUBLIC_ADDRESS_MAP=true`
 * na produção. O perfil nunca acompanhou: continuou `"false"` com o motivo da
 * parede que já tinha caído, e a leitura de 26/09/2026
 * (`docs/releases/evidence/owner-reports-2026-09-26-sessao-local.md`, A6)
 * achou a API em `true` — o valor decidido — contra o manifesto. O perfil
 * passa a declarar a decisão registrada. É CANÁRIO, não certificado: o piloto
 * do dono (critério 1 daquele arquivo) segue pendente e o critério de reversão
 * está escrito lá; por isso as duas chaves entram aqui com o freio `"false"`,
 * e desligar a entrega na Railway continua não custando evidência.
 *
 * O PORTAL DO ENTREGADOR (`COURIER_LINK`) ENTROU EM 09/10/2026, por decisão do
 * dono naquele dia: manter ligado em produção, onde já estava `true` nos cinco
 * serviços (leitura de 26/09, A6) sem registro nenhum
 * (`docs/releases/courier-link-decisao-do-dono-2026-10-09.md`). Nunca foi
 * parede de certificação; o perfil dizia `"false"` só porque ninguém tinha
 * decidido. Mesmo tratamento das outras: o perfil declara `"true"` e o freio
 * `"false"` fica aqui, porque desligar o portal precisa continuar barato.
 *
 * A MESA PELO QR (`PUBLIC_TABLE`) E A CONTA DO CLIENTE POR SENHA
 * (`PUBLIC_CUSTOMER_PASSWORD_LOGIN`) ENTRARAM EM 11/10/2026, por decisao do
 * dono naquele dia ("Incluir no GO"): as duas ja estavam `true` nos cinco
 * servicos desde antes da leitura de 10/10/2026
 * (`docs/releases/evidence/capacidades-publicas-alinhadas-2026-10-10.md`),
 * contra um perfil que dizia `"false"` so porque ninguem tinha decidido. O
 * perfil declara a decisao; as provas que o GO exige delas estao no escopo W1
 * (`docs/releases/release-scope-w1.json`: suites do gate e as leituras de
 * producao `mesa-qr` e `conta-cliente-senha`). Mesmo tratamento do portal: o
 * freio `"false"` fica aqui. A conta por CODIGO (`PUBLIC_CUSTOMER_LOGIN`)
 * continua `"false"` e fora daqui.
 *
 * A MAQUININHA PELA API DE ORDERS (`TERMINAL_ORDERS`) SAIU EM 17/10/2026:
 * o dono adiou a liberacao, e o catalogo voltou a bloquear producao enquanto
 * faltam o grant por filial e a prova fisica. O perfil exige `"false"` e a
 * chave sai deste mapa: `"true"` agora e contradicao, nao estado de canario.
 * Development/test explicitos preservam os testes do trilho; cobrancas ja
 * existentes continuam consultaveis, cancelaveis e liquidaveis. O LEGADO
 * (`TERMINAL_PAYMENTS`) tambem continua `"false"` e fora deste mapa.
 *
 * A SINAPSE COM ACOES CONFIRMADAS (`AI_MODE=confirm`, decisao do dono de
 * 12/10/2026) NAO ENTROU AQUI. `AI_MODE` nao e booleana, e esta lista so
 * conhece o freio `"false"` de uma chave que o perfil declara `"true"`; o
 * freio da IA (`read-only`) custa evidencia, como custava o `off` quando o
 * perfil dizia `read-only`. O motivo esta na linha de `AI_MODE` em
 * `BETA_PROFILE`.
 *
 * O QUE ESTA FOLGA RELAXA, e SÓ isto — conferido antes de acrescentar cada
 * chave (leia antes de acrescentar mais uma):
 *   1. `validateFeatureFlags` (release-rehearsal.mjs): ambiente REAL contra
 *      `BETA_PROFILE`. Aceita o valor do perfil OU o valor deste mapa.
 *   2. `flagsAcceptedAgainst` no cruzamento com o manifesto do candidato
 *      (release-rehearsal.mjs, `RELEASE_CANDIDATE_MANIFEST_FLAGS_MISMATCH`):
 *      a mesma regra, contra o `betaProfile` declarado.
 * O que NÃO relaxa: chave ausente ou sobrando continua reprovando (`exactKeys`);
 * qualquer terceiro valor (`"on"`, `"TRUE"`, vazio) continua reprovando; o
 * MANIFESTO continua exato (`candidateManifestProblems` compara com
 * `BETA_PROFILE` por igualdade); o preflight de boot da API
 * (`releaseCapabilityIssues`, `PUBLIC_STOREFRONT_REQUIRED`) não lê este mapa;
 * a resolução em runtime (`resolveReleaseCapabilities`, sempre
 * `&& PUBLIC_STOREFRONT`) não lê este mapa; `scripts/lib/go-promotion-*` não
 * o lê. E o valor aqui é SEMPRE o desligado: a folga só cede na direção do
 * freio, nunca na de ligar sem declarar.
 *
 * CADA ENTRADA SAI quando o trilho dela resolver: com a evidência batendo,
 * `"true"` vira o único valor legítimo; sem ela, a parede volta e o único
 * legítimo é `"false"`. Nos dois casos a entrada sai.
 */
export const BETA_PROFILE_CANARY_REVERSIBLE = Object.freeze({
  PUBLIC_PIX_ONLINE: "false",
  PUBLIC_CARD_ONLINE: "false",
  PUBLIC_VOUCHER_ON_DELIVERY: "false",
  PUBLIC_COUPON: "false",
  IFOOD_ORDERS_ENABLED: "false",
  PUBLIC_DELIVERY: "false",
  PUBLIC_ADDRESS_MAP: "false",
  COURIER_LINK: "false",
  PUBLIC_CUSTOMER_PASSWORD_LOGIN: "false",
  PUBLIC_TABLE: "false",
});

/**
 * O ambiente aceita o valor do perfil, ou o valor de reversão do canário
 * quando a chave for reversível. Manifesto NÃO usa isto — ver a nota acima.
 */
export function environmentFlagAccepted(key, value) {
  return flagAcceptedAgainst(key, value, BETA_PROFILE[key]);
}

/**
 * Mesma regra, contra um valor DECLARADO qualquer — usada para cruzar o
 * ambiente observado com o `betaProfile` do manifesto do candidato. São dois
 * cruzamentos diferentes (perfil e manifesto) e os dois precisam ceder juntos:
 * tolerar num e não no outro deixaria o kill-switch caro pelo outro caminho,
 * que é exatamente o defeito que esta folga existe para corrigir.
 */
export function flagAcceptedAgainst(key, value, declared) {
  if (value === declared) return true;
  return (
    Object.hasOwn(BETA_PROFILE_CANARY_REVERSIBLE, key) &&
    value === BETA_PROFILE_CANARY_REVERSIBLE[key]
  );
}

/** Todo par chave/valor observado é aceito contra o declarado, sem sobras. */
export function flagsAcceptedAgainst(observed, declared) {
  const chaves = new Set([...Object.keys(observed), ...Object.keys(declared)]);
  for (const key of chaves) {
    if (!flagAcceptedAgainst(key, observed[key], declared[key])) return false;
  }
  return true;
}

export const BETA_PROFILE = Object.freeze({
  PUBLIC_STOREFRONT: "true",
  PUBLIC_PICKUP: "true",
  // DELIVERY PUBLICO (decisao do dono de 27/08/2026, perfil alinhado em
  // 09/10/2026). Ate esta data a linha dizia "false" — era CONSEQUENCIA da
  // parede `DL_01_NOT_CERTIFIED`, que saiu do catalogo em 27/08 por decisao
  // registrada em docs/releases/delivery-publico-decisao-do-dono-2026-08-27.md
  // ("Env de producao: PUBLIC_DELIVERY=true, PUBLIC_ADDRESS_MAP=true"). O
  // perfil passa a declarar a decisao; o freio "false" esta em
  // BETA_PROFILE_CANARY_REVERSIBLE porque o piloto do dono ainda nao fechou.
  // Continua valendo a cascata do runtime: so resolve true com
  // PUBLIC_STOREFRONT e DELIVERY_ENABLED, e cada filial liga a entrega dela.
  PUBLIC_DELIVERY: "true",
  // CANARIO DO PIX (25/08/2026). Esta linha nao e so uma expectativa de
  // manifesto: `release-rehearsal.mjs` compara RELEASE_FEATURE_FLAGS do
  // ambiente REAL contra este perfil, entao virar "true" aqui OBRIGA a variavel
  // PUBLIC_PIX_ONLINE de producao a estar "true" — perfil e realidade nao podem
  // divergir em silencio. O motivo do canario, e o criterio que o reverte, estao
  // em services/api/src/config/release-capabilities.ts.
  PUBLIC_PIX_ONLINE: "true",
  // CARTAO ONLINE (26/08/2026). Ate esta data a linha dizia "false" e o
  // comentario explicava que o cartao estava em BLOCKED_EXTERNAL_CONTRACT
  // (provider, KYC, 3DS, antifraude e escopo PCI) — o valor era CONSEQUENCIA da
  // parede, nao escolha: producao resolvia "false" mesmo com a env pedindo
  // "true", entao declarar outra coisa aqui teria sido mentira.
  //
  // O dono aprovou BLK-CARD-001 e a parede saiu do catalogo; o valor virou
  // escolha, e a escolha esta em
  // docs/releases/cartao-online-decisao-do-dono-2026-08-26.md. Como no Pix,
  // esta linha nao e so expectativa de manifesto: `release-rehearsal.mjs`
  // compara RELEASE_FEATURE_FLAGS do ambiente REAL contra este perfil, entao
  // "true" aqui OBRIGA PUBLIC_CARD_ONLINE de producao a estar "true" — perfil e
  // realidade nao podem divergir em silencio. O freio continua barato: a chave
  // esta em BETA_PROFILE_CANARY_REVERSIBLE logo acima.
  PUBLIC_CARD_ONLINE: "true",
  // A maquininha esta em BLOCKED_HARDWARE (BLK-TEF-001): a evidencia que fecha
  // aquele bloqueio nao e um teste, e venda, cancelamento, QUEDA, retomada e
  // settlement em aparelho real — e a queda no meio de uma cobranca, com o
  // cliente segurando o cartao, e justamente o caso que so o hardware conta.
  TERMINAL_PAYMENTS: "false",
  // SMART PELA API DE ORDERS ADIADA EM 17/10/2026. O catalogo bloqueia novas
  // cobrancas em producao mesmo com env=true, enquanto faltam grant por filial
  // e prova fisica. Nao e canario reversivel: perfil e manifesto exigem false.
  // FULL_CAPABILITY_SANDBOX_CAPABILITIES preserva true para development/test
  // explicitos, sem abrir producao nem impedir convergencia de cobranca existente.
  TERMINAL_ORDERS: "false",
  // CUPOM E VALE NA ENTREGA (24/09/2026, tarefa 22). Ate esta data a linha
  // dizia "false" com o motivo "o link publico ainda nao foi revalidado no
  // mesmo SHA" — e o valor era CONSEQUENCIA da trava de codigo
  // `PUBLIC_LINK_NOT_REVALIDATED`, que ja caiu (release-capabilities.ts). A
  // revalidacao continua PENDENTE (BLK-PUBLIC-LINK-001: prova de navegador no
  // SHA final, publicacao), e por isso isto NAO certifica nada: "true" aqui e
  // a intencao declarada pelo dono ("preparar tudo; eu ligo depois"), e o
  // ambiente pode continuar "false" ate ele virar a chave — as duas estao em
  // BETA_PROFILE_CANARY_REVERSIBLE logo acima, entao nem ligar nem desligar
  // na Railway custa evidencia de release. Decisao, pendencias e reversao em
  // docs/releases/cupom-vale-decisao-do-dono-PENDENTE-2026-09-24.md.
  PUBLIC_VOUCHER_ON_DELIVERY: "true",
  // Certificados em 14/08/2026: AI read-only SOMENTE sobre o adapter
  // deterministico (docs/releases/ai01-readonly-certification-2026-08-14.md)
  // e o modulo admin de entregas via DL-01
  // (docs/releases/dl01-certification-2026-08-14.md). O preflight continua
  // recusando credencial/provider de rede de IA e o delivery do link publico.
  //
  // SINAPSE COM ACOES CONFIRMADAS (decisao do dono de 12/10/2026, "tudo
  // ativado"). Ate esta data a linha dizia "read-only", pela decisao de
  // 11/10/2026 ("So leitura no GO"). Agora "confirm": a IA PREPARA acoes
  // (prato novo com ficha tecnica e insumos novos no estoque, mudanca de
  // prato, configuracoes da filial) e uma pessoa com a permissao da acao
  // confirma cada uma no botao (#425). O dono ja aplicou `AI_MODE=confirm` nos
  // cinco servicos de backend. `confirm` nao esta na parede de codigo: e
  // decisao do dono (services/api/src/config/release-capabilities.ts);
  // `shadow` e `autonomous`, os modos que agem sem a confirmacao de uma
  // pessoa, continuam em BETA_BLOCKED_AI_MODES (`AI_01_AI_02_NOT_CERTIFIED`).
  // Decisao e provas: docs/releases/escopo-go-w1-decisao-do-dono-2026-10-11.md.
  //
  // AI_MODE NAO entra em BETA_PROFILE_CANARY_REVERSIBLE: aquele mapa e
  // booleano por desenho (o freio e sempre "false", so para chave que o
  // perfil declara "true"; um teste prende isso), e AI_MODE nunca esteve nele.
  // O freio imediato existe — `AI_MODE=read-only` nos cinco servicos tira as
  // ferramentas do chat e a rota de confirmacao responde 404 —, mas custa
  // evidencia: o ensaio reprova com RELEASE_FEATURE_FLAG_MISMATCH:AI_MODE e o
  // escopo W1 com `escopo-producao`/`ia-claude-producao`, ate o perfil e o
  // escopo voltarem junto.
  AI_MODE: "confirm",
  // INT-01 nao foi certificado. A auditoria de 20/08/2026 restaurou o
  // stop-ship: decisao de risco e credencial ausente nao substituem homologacao
  // nem evidence same-SHA de provider real.
  IFOOD_ENABLED: "false",
  // PEDIDOS DO IFOOD (25/09/2026). Ate esta data a linha dizia "false", junto
  // das duas de cima. O iFood aprovou o aplicativo para Order e Events, e o
  // dono decidiu operar pedidos reais so nesse escopo, por polling. A execucao
  // continua presa a grant por loja e ao preflight (sync e chave do grant);
  // catalogo, financeiro, avaliacoes, logistica e webhook seguem fechados.
  // "true" e a intencao, nao certificado: BLK-IFOOD-001 continua aberto, e a
  // chave esta em BETA_PROFILE_CANARY_REVERSIBLE, entao o ambiente pode ficar
  // "false" ate a primeira loja autorizada. Decisao e reversao em
  // docs/releases/ifood-pedidos-decisao-do-dono-2026-09-25.md.
  IFOOD_ORDERS_ENABLED: "true",
  // Decisao do dono de 22/10/2026: gestao iFood ligada em todos os servicos.
  // Merchant, Review e Catalog continuam exigindo grant por modulo, loja e
  // conexao; habilitar a superficie nao certifica nem autoriza o provedor.
  IFOOD_MANAGEMENT_ENABLED: "true",
  INTEGRATION_WRITES_ENABLED: "false",
  IMPERSONATION_ENABLED: "false",
  SELF_SERVICE_ONBOARDING: "false",
  DELIVERY_ENABLED: "true",
  // Mesmo motivo e mesma folga do vale acima (tarefa 22, 24/09/2026).
  PUBLIC_COUPON: "true",
  // Mesma decisao e mesma folga da entrega acima (27/08/2026): o mapa so
  // resolve true com PUBLIC_DELIVERY, e o preflight recusa o contrario.
  PUBLIC_ADDRESS_MAP: "true",
  // O portal do entregador por link (18/09/2026). Nao e parede de
  // certificacao — por isso NAO esta em BETA_BLOCKED_CONDITIONAL_CAPABILITIES —
  // e ligar e decisao do dono. Ate 09/10/2026 a linha dizia "false" enquanto a
  // producao rodava `true` nos cinco servicos sem registro; o dono decidiu
  // manter ligado (docs/releases/courier-link-decisao-do-dono-2026-10-09.md).
  // Freio "false" em BETA_PROFILE_CANARY_REVERSIBLE. Continua dependente de
  // DELIVERY_ENABLED no runtime e no preflight.
  COURIER_LINK: "true",
  // LOJA APP V5 (29/09/2026, D29). Decisao do dono, nao parede de
  // certificacao. O login do cliente POR CODIGO, alem da env, exige captcha
  // ativo + canal real (whatsapp|sms) + credencial do cofre — a parede externa
  // W2/W3 do plano; ate la a env fica "false" nos cinco servicos (W6).
  PUBLIC_CUSTOMER_LOGIN: "false",
  // CONTA POR SENHA E MESA PELO QR (decisao do dono de 11/10/2026, "Incluir
  // no GO"). Ate esta data as duas linhas diziam "false" enquanto a producao
  // rodava `true` nos cinco servicos. A senha so sobe com captcha ativo na API
  // (`PUBLIC_CUSTOMER_PASSWORD_CAPTCHA_REQUIRED`); a mesa so aceita pedido com
  // `publicOrderAcceptsTable` na filial e uma TableSession ABERTA. Freio
  // "false" em BETA_PROFILE_CANARY_REVERSIBLE; provas no escopo W1.
  PUBLIC_CUSTOMER_PASSWORD_LOGIN: "true",
  PUBLIC_TABLE: "true",
});

export const BETA_BRANCH_CAPABILITIES = Object.freeze({
  CASH_CARD_ON_DELIVERY: "per-branch",
});

/**
 * Estado desejado do ensaio integral. Ele nao e o perfil beta e nunca e lido
 * pelo runtime de producao: serve para tornar visivel, em um unico contrato,
 * quais superficies precisam funcionar juntas no sandbox antes de W9.
 */
export const FULL_CAPABILITY_SANDBOX_CAPABILITIES = Object.freeze({
  PUBLIC_STOREFRONT: "true",
  PUBLIC_PICKUP: "true",
  PUBLIC_DELIVERY: "true",
  PUBLIC_PIX_ONLINE: "true",
  PUBLIC_CARD_ONLINE: "true",
  TERMINAL_PAYMENTS: "true",
  TERMINAL_ORDERS: "true",
  PUBLIC_VOUCHER_ON_DELIVERY: "true",
  AI_MODE: "autonomous",
  IFOOD_ENABLED: "true",
  IFOOD_ORDERS_ENABLED: "true",
  IFOOD_MANAGEMENT_ENABLED: "true",
  INTEGRATION_WRITES_ENABLED: "true",
  IMPERSONATION_ENABLED: "true",
  SELF_SERVICE_ONBOARDING: "true",
  DELIVERY_ENABLED: "true",
  PUBLIC_COUPON: "true",
  PUBLIC_ADDRESS_MAP: "true",
  COURIER_LINK: "true",
  // "false" ate a B2 entregar o adaptador de mensageria: o login do cliente
  // exige captcha + canal whatsapp|sms + credencial do cofre, e
  // FULL_CAPABILITY_REQUIRED_ADAPTERS nao tem "messaging" — com "true" o
  // release:verify do perfil full pararia em
  // PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED antes de provar o resto.
  PUBLIC_CUSTOMER_LOGIN: "false",
  PUBLIC_CUSTOMER_PASSWORD_LOGIN: "false",
  PUBLIC_TABLE: "true",
});

export const FULL_CAPABILITY_REQUIRED_ADAPTERS = Object.freeze([
  "ai",
  "billing",
  "captcha",
  "card",
  "delivery",
  "edge-print",
  "fiscal",
  "geocoding",
  "ifood",
  "integration-event-publisher",
  "mail",
  "media-storage",
  "pix",
  "tef",
]);

const SANDBOX_ADAPTER_MODES = new Set([
  "REAL_SANDBOX",
  "MISSING",
  "DISABLED",
  "FAKE",
  "MANUAL",
  "SHADOW",
  "DETERMINISTIC",
  "NOOP",
]);

// Excecoes revisadas para a janela base..candidate. A identidade inclui o
// statement normalizado pelo mesmo parser da policy: qualquer byte semantico
// diferente volta a ser bloqueado. Nunca adicione curingas aqui.
export const REVIEWED_BETA_MIGRATION_EXCEPTIONS = Object.freeze([
  // ENTREGAS V3 (27/09/2026): revisao do portal do entregador e recibo da
  // corrida, nos bytes FINAIS (revisao v2). SQL original executado em
  // PostgreSQL 18.4 privado sobre o historico N-1 aplicado pelo Prisma
  // instalado, linhas sinteticas:
  // docs/releases/evidence/migration-entregas-v3-local-2026-09-27.json.
  // Cada excecao prende o arquivo inteiro: mudar tabela, coluna, CHECK, FK ou o
  // envelope BEGIN/COMMIT volta a bloquear as funcoes. A revisao do portal e
  // duas migrations: 20260927180000 (tabela e coluna attemptNo) nao gera
  // finding e commita sozinha; as seis funcoes e o bloco dos gatilhos moram em
  // 20260927180100, sem pg_notify nenhum. O recibo prende as CHECKs sem
  // passagem por NULL (commandId, diferenca e schema). O indice CONCURRENTLY
  // (20260927200100) nao gera finding.
  {
    path: "services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "2f364f68634a348b4c6cc711b08e84b6a1719e9d91cb27b58b7197daa4f14645",
    migrationSha256:
      "d4e11ecd75e1a722839e8dd6b557435de14a1e1055f533a5946f24fb551da416",
    rationale:
      "courier_portal_bump sem pg_notify: upsert da revisao so no COMMIT, uma vez por transacao pelo xmin (tupla congelada guarda o xid original); PG18 prova seis escritas numa transacao com uma revisao, rollback e savepoint sem revisao, nenhum aviso em courier_portal e nenhum backfill",
  },
  {
    path: "services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "55ac9b1b180b54a5b78bf456be0046a53aa10476d6db34cbc6bc57b6d2f6f3e4",
    migrationSha256:
      "d4e11ecd75e1a722839e8dd6b557435de14a1e1055f533a5946f24fb551da416",
    rationale:
      "courier_portal_bump_pair trava as duas revisoes em ordem de chave; PG18 prova reatribuicao subindo os dois entregadores e duas reatribuicoes cruzadas commitando; eventos separados de entregadores diferentes seguem a ordem de escrita e o 40P01 reverte a transacao perdedora inteira (fronteira registrada)",
  },
  {
    path: "services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "910e170318b129191ea57f447af77ba5112e8ee9bc9abcc12ff52857a31b7447",
    migrationSha256:
      "d4e11ecd75e1a722839e8dd6b557435de14a1e1055f533a5946f24fb551da416",
    rationale:
      "Gatilho da entrega: PG18 prova as 40 colunas observadas subindo o entregador antigo e o novo, as 27 demais em silencio, escrita de mesmo valor sem evento e escritor N-1 sem attemptNo recebendo 0 com linhas antigas intactas",
  },
  {
    path: "services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "c7d0a7e49bca7a9995c015c25d30fa4f7364e69c6a6adfeb05dde18556653fbe",
    migrationSha256:
      "d4e11ecd75e1a722839e8dd6b557435de14a1e1055f533a5946f24fb551da416",
    rationale:
      "Gatilho da corrida: PG18 prova INSERT e as 9 colunas observadas subindo o entregador (os dois na troca), as 10 demais e receiptSeq em silencio e escritor N-1 de DeliveryRun intacto",
  },
  {
    path: "services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "18e0adf8d14f57f2d3258e0fc37df3e411880856ed050b6607c22d7eb4a6c4e2",
    migrationSha256:
      "d4e11ecd75e1a722839e8dd6b557435de14a1e1055f533a5946f24fb551da416",
    rationale:
      "Conta e ticket resolvem o entregador pela entrega do pedido; PG18 prova conta de mesa sem nenhuma chamada, conta de balcao sem entrega sem revisao, troca de pedido subindo os dois entregadores e demais colunas em silencio",
  },
  {
    path: "services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "c82486b3afbe3298ca753150c7359139023d943feba15d1d993f1f11c7648a6b",
    migrationSha256:
      "d4e11ecd75e1a722839e8dd6b557435de14a1e1055f533a5946f24fb551da416",
    rationale:
      "Gatilho do entregador: PG18 prova INSERT e as 8 colunas de nome, status e pagamento subindo a propria revisao, telefone e foto em silencio e GPS, presenca, rastreio e traco sem gatilho nenhum",
  },
  {
    path: "services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql",
    rule: "do-block",
    statementSha256:
      "8a95da6a384518c4b4ca637a9cf64e6e69d0876acd47db740462c5a0aab4664e",
    migrationSha256:
      "d4e11ecd75e1a722839e8dd6b557435de14a1e1055f533a5946f24fb551da416",
    rationale:
      "Bloco cria os dez gatilhos de restricao adiados so quando ausentes, depois da coluna ja commitada; PG18 prova reexecucao no-op com os mesmos OIDs, leitura livre e escrita recusada em 150 ms durante a espera, lock_timeout de 5 s revertendo so funcoes e gatilhos, e prisma migrate deploy parando ate o resolve",
  },
  {
    path: "services/api/prisma/migrations/20260927200000_recibo_da_corrida/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "7240625b189500aaaa7dfb9d5712511d51c5aac8f6d29ec09040e8df4f945e29",
    migrationSha256:
      "b18477040654f93704db14581f3187a08000435cc85d91a8a648d166157e9dc7",
    rationale:
      "Funcao nova so levanta 55000 na tabela aditiva append-only, padrao do livro do repasse; PG18 prova INSERT livre, recusa mesmo sem linha e falha tardia revertendo coluna, tabela, constraints e indices",
  },
  {
    path: "services/api/prisma/migrations/20260927200000_recibo_da_corrida/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "45cff0f29370f26e471fcf1aca7b067d8c2ba8d18b1cc7da0bbf20a568884a2a",
    migrationSha256:
      "b18477040654f93704db14581f3187a08000435cc85d91a8a648d166157e9dc7",
    rationale:
      "Gatilho BEFORE por statement so na tabela nova; PG18 prova UPDATE DELETE TRUNCATE recusados, cascata da chave da corrida recusada, RESTRICT de corrida e tenant, fato e revisao revertendo juntos, escritor N-1 com receiptSeq 0 e as formas com NULL recusadas pela CHECK nomeada",
  },
  // ENTREGAS V3 3.6 (28/09/2026): o aviso do canal de mudancas do portal.
  // SQL original executado em PostgreSQL 18.4 privado sobre o historico N-1
  // aplicado pelo Prisma instalado, linhas sinteticas:
  // docs/releases/evidence/migration-entregas-v3-canal-local-2026-09-28.json.
  // Cada excecao prende o arquivo inteiro: mudar o envelope BEGIN/COMMIT, o
  // lock_timeout, o payload ou os gatilhos do link volta a bloquear as tres.
  {
    path: "services/api/prisma/migrations/20260928090000_courier_portal_notify/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "e44461a69d0c51ecd90a744d08df2960bad058258df837f1f5a86fd978db0c58",
    migrationSha256:
      "9529573e6edb68e19d80e1dab4272e312cbb2fddaeafca14bc9dab3c57461080",
    rationale:
      "courier_portal_bump com o mesmo upsert e o mesmo filtro por xmin do 3.1 mais pg_notify so quando subiu; PG18 prova nada enquanto o escritor esta aberto, um aviso por transacao com a revisao do COMMIT, nada no ROLLBACK nem no savepoint desfeito, reatribuicao avisando os dois, so ids, e o lock_timeout devolvendo a bump silenciosa byte a byte",
  },
  {
    path: "services/api/prisma/migrations/20260928090000_courier_portal_notify/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "f305ba5b2085f68f5e1a06cedd30a244d7d516bd168d06c070228109c36199bf",
    migrationSha256:
      "9529573e6edb68e19d80e1dab4272e312cbb2fddaeafca14bc9dab3c57461080",
    rationale:
      "courier_link_revoked_notify nova so chama pg_notify com revoked:<linkId>; PG18 prova revogacao, prazo mexido e DELETE do link avisando, nada no ROLLBACK nem na escrita de mesmo valor, GPS presenca e rastreio em silencio e nenhuma revisao movida",
  },
  {
    path: "services/api/prisma/migrations/20260928090000_courier_portal_notify/migration.sql",
    rule: "do-block",
    statementSha256:
      "e402a8787d31eea7d19902d8964316391e29ec76fa16c346d451d461e4514d8d",
    migrationSha256:
      "9529573e6edb68e19d80e1dab4272e312cbb2fddaeafca14bc9dab3c57461080",
    rationale:
      "Bloco cria os dois gatilhos AFTER por linha de CourierRunToken so quando ausentes; PG18 prova reexecucao no-op com os mesmos OIDs, espera so em CourierRunToken com leitura livre e escrita nova recusada em 150 ms, lock_timeout de 5 s revertendo a migration inteira e a repeticao aplicando",
  },
  // ENTREGAS V3 4.4 (28/09/2026): as ocorrencias da entrega. SQL commitado em
  // cb0d0371 executado em PostgreSQL 18.4 privado sobre o historico N-1
  // aplicado pelo Prisma instalado, linhas sinteticas:
  // docs/releases/evidence/migration-entregas-v3-ocorrencias-local-2026-09-28.json.
  // As duas excecoes prendem o arquivo inteiro: mudar tabela, CHECK, indice,
  // chave, a lista de colunas observadas, o envelope BEGIN/COMMIT ou o
  // lock_timeout volta a bloquear as duas.
  {
    path: "services/api/prisma/migrations/20260928140000_ocorrencias_da_entrega/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "dc38de25097383c6730fd0a30b6adb290fbd82313a5ea4f5f6623e07530cfe43",
    migrationSha256:
      "611fa0bd5b85d8934400a675bcde1d46579d7b56e5e6c1174c9275c908d61089",
    rationale:
      "Funcao nova so chama courier_portal_bump/courier_portal_bump_pair do 3.1/3.6 para o entregador que a ocorrencia congelou; PG18 prova instalacao sem revisao nem aviso, relato + fio + repeticao + escrita da parada numa transacao com uma revisao e um aviso no COMMIT, nada no ROLLBACK nem no savepoint desfeito, as 17 colunas observadas subindo uma vez (os dois entregadores na troca), leitura da instrucao, autores, texto, encaminhamento, fio e ocorrencia sem entregador em silencio, so ids no aviso",
  },
  {
    path: "services/api/prisma/migrations/20260928140000_ocorrencias_da_entrega/migration.sql",
    rule: "do-block",
    statementSha256:
      "c7d9adda3926b8a9e4f3b3726983c03d47212575a7c613fe940cae9ef68a09a8",
    migrationSha256:
      "611fa0bd5b85d8934400a675bcde1d46579d7b56e5e6c1174c9275c908d61089",
    rationale:
      "Bloco cria os dois gatilhos de restricao adiados so na tabela NOVA e so quando ausentes; PG18 prova reexecucao da funcao e do bloco no-op com os mesmos OIDs, arquivo inteiro repetido recusado com 42P07 sem mudar nada, e lock_timeout de 5 s (escritor segurando DeliveryOrder na chave composta; leitor longo no ADD COLUMN) revertendo tabelas, funcao, gatilhos e colunas, com a repeticao aplicando",
  },
  // ENTREGAS V3 5.5 (28/09/2026): o replanejamento acorda o portal. SQL
  // original executado em PostgreSQL 18 privado sobre o historico N-1
  // aplicado pelo Prisma instalado, linhas sinteticas:
  // docs/releases/evidence/migration-entregas-v3-plano-local-2026-09-28.json.
  // A excecao prende o arquivo inteiro: mudar o envelope BEGIN/COMMIT, o
  // lock_timeout, as colunas ou as funcoes dos gatilhos volta a bloquear.
  {
    path: "services/api/prisma/migrations/20260928140000_revisao_do_plano_no_portal/migration.sql",
    rule: "do-block",
    statementSha256:
      "2f8bbd68f91e3598fb63c81524b49f1beb881b9d3fb98372a84d459c0c002813",
    migrationSha256:
      "dbca4c14f5de6ed941f4df1060bcbac9eb019662a21c418734c365f7dac6bde3",
    rationale:
      "Bloco cria so quando ausentes dois gatilhos de restricao adiados em legPlanRevision e planRevision que chamam as funcoes do 3.1, sem funcao nova; PG18 prova uma subida e um aviso por transacao de replanejamento, nada no ROLLBACK, na escrita de mesmo valor nem nas linhas da revisao do plano, reexecucao no-op com os mesmos OIDs, e lock_timeout de 5 s revertendo tudo com a repeticao aplicando",
  },
  // SINAPSE CHEGADA 8.3 (28/09/2026): a chave do tenant
  // SINAPSE_ARRIVAL_ASSIST_ENABLED, sozinha no proprio arquivo. SQL original
  // executado em PostgreSQL 18.4 privado sobre o schema V3 (N-1), com um
  // cliente Prisma gerado do enum da base 4700860c:
  // docs/releases/evidence/migration-sinapse-chegada-local-2026-09-28.json.
  // A excecao prende o arquivo inteiro; a tabela da configuracao
  // (20260928120000) nao gera finding.
  {
    path: "services/api/prisma/migrations/20260928120100_sinapse_chegada_chave_do_tenant/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "db9436ed297df096552ea41eb1a995d182e2d0ad3e4b71a9caa5e408ec058a0f",
    migrationSha256:
      "ed369f64eb3fa2464deba60cea3b98d69e4680196676440cc382b733e0b2ebe0",
    rationale:
      "Valor de enum novo sem padrao nem backfill, no fim do tipo; PG18 prova linhas antigas e leitura N-1 por chave iguais, escritor N-1 da propria chave, reexecucao idempotente e que nenhuma leitura N-1 do livro deixa de filtrar pela chave; so o tenant decide ligar, e o teto do ambiente continua valendo",
  },
  // Grant migration reviewed with the actual SQL on private PostgreSQL 18.
  // Legacy rows/writers stay NULL (unproven); supplied revisions are fenced
  // against concurrent source changes. This does not approve provider writes.
  {
    path: "services/api/prisma/migrations/20260923150000_ifood_orders_production_grants/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "29733d70c00ce7a2a734abe8029f0b2f6221760fbd7b73016caeb06ca4181e12",
    migrationSha256:
      "dfaa3f27860c80331591798835a04dcb22e8d7ab691d7cd24ec65c39fec1ec05",
    rationale:
      "Trigger valida revisao fornecida e escopo sem carimbar legado NULL; PG18 comprova escrita antiga, conflito de revisao, lock concorrente e rollback atomico; nao autoriza operacao externa",
  },
  {
    path: "services/api/prisma/migrations/20260923150000_ifood_orders_production_grants/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "8cd5e07870c7198439bbec8801f2b846b2aa1f867450923ac1a88658f2f7a43e",
    migrationSha256:
      "dfaa3f27860c80331591798835a04dcb22e8d7ab691d7cd24ec65c39fec1ec05",
    rationale:
      "Instalacao BEFORE INSERT preserva comandos existentes e escritores sem revisao; testes no SQL integral impedem escopo alheio e revisao vencida; grants falhos revertem junto com journal",
  },
  // Revisao de 21/10/2026: caminho, regra e hashes permanecem imutaveis.
  // A prova PG de 23/09 mostra que o leitor PRE-enum REJEITA o valor novo;
  // ela nao certifica convivencia com escritores Orders habilitados.
  // O alvo de retorno desta entrega e 0f26a9a8e77bcd3763fa17296578453a9b95780b:
  // seu schema Prisma foi conferido e JA reconhece os tres valores abaixo.
  // Isso prova vocabulario de enum, nao rollback funcional/frota/hardware.
  // O perfil beta continua false, e o legado permanece hard-off. Novas
  // Orders reais exigem software pronto + opt-in + PRODUCTION_CERTIFIED e
  // grant vigente com evidencia da filial/conta, revisto antes de reservar e
  // de cada envio. Publicacao/ativacao nao podem conviver com leitor PRE-enum;
  // qualquer troca do alvo de retorno exige nova verificacao dessa premissa.
  // Evidencia historica (limite preservado):
  // docs/releases/evidence/migration-terminal-enum-review-2026-09-23.md.
  // Condicoes desta entrega: docs/releases/fiscal-terminal-readiness-2026-10-21.md.
  {
    path: "services/api/prisma/migrations/20260826160000_maquininha_pareada_por_filial/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "d42f275ae524b8fad8a0891af333701e2f0e00f3c1960504c39b73bcb4d6f132",
    migrationSha256:
      "24e31eff55f0d84b6a533c47e9aa4e6e0805335e14052ce4218c92f40f836791",
    rationale:
      "TERMINAL aditivo sem default/backfill. PG historico preserva valores antigos, mas leitor pre-enum rejeita TERMINAL. Alvo de retorno 0f26a9a8 ja declara o valor; nao aprova retorno a leitor pre-enum. Perfil beta off e legado hard-off; Orders exige opt-in, PRODUCTION_CERTIFIED e grant vigente da filial/conta antes da reserva/envio. Excecao de schema nao habilita operacao.",
  },
  {
    path: "services/api/prisma/migrations/20260826160000_maquininha_pareada_por_filial/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "de5ce9fa92992fce8ecc1325bd016a96d8ba6b4cec3d958686bf0e949d6aad3b",
    migrationSha256:
      "24e31eff55f0d84b6a533c47e9aa4e6e0805335e14052ce4218c92f40f836791",
    rationale:
      "CARD_TERMINAL_CREDIT sem default/backfill; alvo de retorno 0f26a9a8 ja declara o metodo, sem estender a prova ao cliente pre-enum. Registro humano externo preserva seu metodo; ledger terminal exige cobranca confirmada. Perfil beta off, legado hard-off e novas Orders condicionadas a certificacao e grant vigente da filial/conta. Hardware/provedor nao homologados por esta excecao.",
  },
  {
    path: "services/api/prisma/migrations/20260826160000_maquininha_pareada_por_filial/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "59a5f695af68306ffc279a4ac409ccf014885f31c3c6bfe8a84c4678ceee094b",
    migrationSha256:
      "24e31eff55f0d84b6a533c47e9aa4e6e0805335e14052ce4218c92f40f836791",
    rationale:
      "CARD_TERMINAL_DEBIT sem default/backfill; alvo de retorno 0f26a9a8 ja declara o metodo, e leitor pre-enum continua incompativel com valores novos. Perfil beta off e legado hard-off; software pronto/env isolada nao substituem certificacao e grant vigente da filial/conta. Liquidacao/recuperacao existente preservadas; ativacao exige frota/leitor de retorno compativeis e prova externa.",
  },
  // PG18 pre-migration fixtures and historical readers: see
  // docs/releases/evidence/migration-review-local-2026-09-23.md.
  // These exceptions bind the entire migration, not only DROP/CREATE: changing
  // the paired ADD, validation, transaction or trigger returns to fail-closed.
  {
    path: "services/api/prisma/migrations/20260826135000_money01_caixa_zerado/migration.sql",
    rule: "drop-constraint",
    statementSha256:
      "49e6764aed66916ccd9c700fad733368b86e607ccc68ab15d9598461d8648990",
    migrationSha256:
      "09a8b2d105efd0ef2a3273ddd114619a37bd64d077b6e27f6df44b27ab4f4ebd",
    rationale:
      "CHECK recomposto e validado na mesma transacao; PG18 confirma 42 fronteiras, rollback e bloqueio concorrente; calculadora N-1 aceita zero e ajuste assinado",
  },
  {
    path: "services/api/prisma/migrations/20260922121000_retention_personal_classes/migration.sql",
    rule: "drop-constraint",
    statementSha256:
      "4641b18281021ecbee887ba411a8fa2772817564e75a7fb409f99c5ec84c102d",
    migrationSha256:
      "a27ec41d6a395daceb14c81b8b4a1a2d2090b106623a5dcc3532a8e87da52512",
    rationale:
      "Run CHECK recomposto na mesma transacao; PG18 prova dominios, rollback e lock; politica N-1 executada ja reconhece as 12 classes",
  },
  {
    path: "services/api/prisma/migrations/20260922121000_retention_personal_classes/migration.sql",
    rule: "drop-constraint",
    statementSha256:
      "c4a0ce11895739c169640d4e48227552993a5c24ce810e2dead8bca672cb4fca",
    migrationSha256:
      "a27ec41d6a395daceb14c81b8b4a1a2d2090b106623a5dcc3532a8e87da52512",
    rationale:
      "Hold CHECK recomposto na mesma transacao; falha de validacao do segundo CHECK reverte ambos; politica N-1 reconhece todas as classes preservadas",
  },
  {
    path: "services/api/prisma/migrations/20260829160000_livro_do_repasse_do_canal/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "6ba190eb6cfdde3246e063bf98af80018b6ff6f35afacca1baab40529b1b92ab",
    migrationSha256:
      "75fec2a737345cf775b82abdc0625f4b72b8a8e05674d445adc29241c6def586",
    rationale:
      "Funcao nova protege tabela aditiva sem consumidor N-1; PG18 recusa UPDATE DELETE TRUNCATE com 55000 e preserva atomicidade/unicidade de revisoes concorrentes",
  },
  {
    path: "services/api/prisma/migrations/20260829160000_livro_do_repasse_do_canal/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "9086695077712982ea7d8b3c9f6487cf07fc046e8390144a94eaefa5e21ae29c",
    migrationSha256:
      "75fec2a737345cf775b82abdc0625f4b72b8a8e05674d445adc29241c6def586",
    rationale:
      "Trigger novo somente na tabela aditiva append-only; prova PG18 das tres operacoes, rejeicao de revisao duplicada e rollback preservando vinculo",
  },
  /*
   * IP E DADO PESSOAL (LGPD), e tres colunas o guardavam em texto claro.
   *
   * Estes tres `DROP COLUMN` sao destrutivos DE PROPOSITO: apagar o dado
   * pessoal e a acao pedida, e nao um efeito colateral dela. E a unica excecao
   * desta lista em que a perda de dado E o objetivo declarado.
   *
   * Converter o historico em pseudonimo exigiria o HMAC dentro do SQL, com a
   * chave viajando para dentro de um arquivo versionado e aplicada por qualquer
   * um que rode `migrate deploy`. O ganho seria correlacionar tentativas
   * antigas; o custo, transformar material de chave em conteudo de
   * repositorio.
   *
   * N-1: as colunas `...Ref` entram ANTES dos drops, no mesmo arquivo, e o
   * codigo da versao anterior nao le nenhuma das tres (o unico leitor era
   * `mfa.service.ts`, migrado na mesma revisao).
   */
  {
    path: "services/api/prisma/migrations/20260826120000_ip_e_dado_pessoal/migration.sql",
    rule: "drop-column",
    statementSha256:
      "d653407b936b6b6fda0877ff7d85e0f48cd6ca4856e9e238507b996efc878a85",
    rationale:
      "descarta AccountActionToken.requestedIp, endereco IP em texto claro; a coluna requestedIpRef com HMAC entra antes no mesmo arquivo",
  },
  {
    path: "services/api/prisma/migrations/20260826120000_ip_e_dado_pessoal/migration.sql",
    rule: "drop-column",
    statementSha256:
      "a4628b372ab2570a6945eea77079e6aa8012bb5b1326e06ffc523fe4f284a135",
    rationale:
      "descarta MfaLoginChallenge.ip, endereco IP em texto claro; a coluna ipRef com HMAC entra antes no mesmo arquivo",
  },
  {
    path: "services/api/prisma/migrations/20260826120000_ip_e_dado_pessoal/migration.sql",
    rule: "drop-column",
    statementSha256:
      "f50581b5115b1ceda66a30a9a3b2273623ff1abd664333b0e140458570b3b3e2",
    rationale:
      "descarta SignupAttempt.requestIp, endereco IP em texto claro; a coluna requestIpRef com HMAC entra antes no mesmo arquivo",
  },
  {
    path: "services/api/prisma/migrations/20260812010000_tenant_isolation_public_coupon_relations/migration.sql",
    rule: "drop-constraint",
    statementSha256:
      "92b5d1069c0ca5f08fe2d2f1e4c8dfbe1b1e624ef9a94d8efef0f6200c21bad9",
    rationale:
      "remove FK simples redundante somente depois de ADD e VALIDATE da FK composta tenant-branch com o mesmo CASCADE",
  },
  {
    path: "services/api/prisma/migrations/20260812010000_tenant_isolation_public_coupon_relations/migration.sql",
    rule: "drop-constraint",
    statementSha256:
      "fc395f7db89a46c89f9a0331b574c8b95e22112ef44c854f2c060217a007e1e3",
    rationale:
      "remove FK SET NULL que anularia NO ACTION composta; N-1 nao possui rota de delete de Coupon",
  },
  {
    path: "services/api/prisma/migrations/20260812043000_money01_regionalization_expand/migration.sql",
    rule: "data-write",
    statementSha256:
      "48bd4bc2018eeef8b996a746fe5664626ee8a2672c1d0a3f2ee0c21f9355e8b4",
    rationale:
      "backfill Branch somente a partir da autoridade regional legada, sob lock e na mesma transacao",
  },
  {
    path: "services/api/prisma/migrations/20260812043000_money01_regionalization_expand/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "d572f9d977aef5d4f1f8bca5b87c45a872f70d36900af41fa0e3965c5021681b",
    rationale:
      "funcao de espelhamento unidirecional que preserva writers N-1 durante rolling deploy",
  },
  {
    path: "services/api/prisma/migrations/20260812043000_money01_regionalization_expand/migration.sql",
    rule: "function-or-procedure",
    statementSha256:
      "26ea875203c672ae88b6be431ce485fbeb72f09a27b26df436801722f8e74293",
    rationale:
      "trigger de compatibilidade N-1 exercitado pela suite PostgreSQL MONEY-01",
  },
  {
    path: "services/api/prisma/migrations/20260812045000_pub01_public_order_idempotency/migration.sql",
    rule: "data-write",
    statementSha256:
      "3cf25903c2dd98213010c1953ccfe1fdef05be563a4b53a8bc2d69dbcad30a8b",
    rationale:
      "scrub fail-closed transforma receipt publico com bearer em FAILED legado sem abrir a lane retryable versionada",
  },
  {
    path: "services/api/prisma/migrations/20260815060000_backfill_default_floor_objects/migration.sql",
    rule: "data-write",
    statementSha256:
      "bdf016a14c9eb7fdfc4f16aa983ea4173b88e8490aa6bb805b650520e6dcfb19",
    rationale:
      "materializa o FloorObject que faltava nas plantas ATIVAS sem nenhuma linha, so a partir da geometria legada do proprio mapa e de mesa REAL da filial; idempotente pelo guard NOT EXISTS e executado verbatim por default-floor-objects-backfill.integration.spec.ts",
  },
  // PERMISSOES DE DOCUMENTO (document.*). As 9 chaves nasciam de um script
  // manual e nunca de migracao: conta cujo cargo owner foi clonado antes de
  // alguem rodar o script fica sem elas, o dono leva 403 ao imprimir, e como
  // owner e cargo protegido a tela recusa devolver a chave. Sem isto, a tela
  // honesta (que passou a LER o dado em vez de desenhar tudo marcado) exibiria
  // corretamente um buraco que o produto se recusa a fechar.
  {
    path: "services/api/prisma/migrations/20260815130000_document_permissions_backfill/migration.sql",
    rule: "data-write",
    statementSha256:
      "9bc9c3f6bb03c0ec876d394ba4f85711a84ab471a154604e3ea086cf58d51f49",
    rationale:
      "insere as 9 chaves document.* no catalogo GLOBAL de Permission com ids deterministicos, idempotente por ON CONFLICT (key) DO UPDATE apenas de rotulo/modulo",
  },
  {
    path: "services/api/prisma/migrations/20260815130000_document_permissions_backfill/migration.sql",
    rule: "data-write",
    statementSha256:
      "8183592f24b2ec8ca7ea433dc74e82f5354165fdf2e19d17f8a2c7128ad90fad",
    rationale:
      "vincula as chaves de documento SOMENTE aos cargos owner e admin (os que a tela nao deixa corrigir), alcancando tambem a conta-modelo para consertar clones futuros; cargos operacionais ficam de fora de proposito e idempotente por ON CONFLICT DO NOTHING",
  },
  // AUTORIDADE DE CORTESIA (bill.courtesy.apply). Perdoar ate 100% da conta
  // morava dentro de "bill.payment.register", a chave que o garcom precisa ter
  // para receber cartao. As tres escritas abaixo separam as duas autoridades
  // sem interromper turno de ninguem.
  {
    path: "services/api/prisma/migrations/20260815160000_bill_courtesy_authority/migration.sql",
    rule: "data-write",
    statementSha256:
      "8add4a3a9ea39203690243407d241374547fb402a7d2ff0be7a07c0355cd8085",
    rationale:
      "insere a chave nova no catalogo GLOBAL de Permission (sem tenantId no schema), idempotente por ON CONFLICT (key) DO NOTHING",
  },
  {
    path: "services/api/prisma/migrations/20260815160000_bill_courtesy_authority/migration.sql",
    rule: "data-write",
    statementSha256:
      "f39bafe0f3b5604cc229faa4e1ea81b85c376f79f6ade4efe86826babc5de209",
    rationale:
      "compatibilidade: concede a chave nova somente a cargo que JA tinha bill.payment.register, excluindo o cargo de sistema 'waiter' que e o defeito relatado; idempotente por ON CONFLICT (roleId, permissionId) DO NOTHING",
  },
  {
    path: "services/api/prisma/migrations/20260815160000_bill_courtesy_authority/migration.sql",
    rule: "data-write",
    statementSha256:
      "9a3be5abeb14101982e1613bd84b77696958971269ad132b5279b870e96a2826",
    rationale:
      "renomeia o rotulo da chave antiga, que passou a abranger menos do que dizia na tela de Cargos; guardado pelo proprio WHERE, reexecucao nao atualiza linha",
  },
  // AJUSTE NEGATIVO DE CAIXA. A checagem de 20260812044000 exigia
  // `amountCents BETWEEN 1 AND 1e8` para TODO CashMovement, e o dominio grava
  // valor NEGATIVO no ADJUSTMENT que reduz o esperado. "Reduzir esperado"
  // morria em erro cru do PostgreSQL desde 12/08/2026. O DROP abaixo so existe
  // porque PostgreSQL nao tem ALTER CONSTRAINT para CHECK: o par DROP+ADD roda
  // na MESMA transacao e o nome nao muda.
  {
    path: "services/api/prisma/migrations/20260815170000_money01_cash_adjustment_signed_amount/migration.sql",
    rule: "drop-constraint",
    statementSha256:
      "49e6764aed66916ccd9c700fad733368b86e607ccc68ab15d9598461d8648990",
    rationale:
      "derruba a checagem MONEY-01 de CashMovement so para recria-la com o MESMO nome na mesma transacao, em versao estritamente mais forte: os demais tipos seguem em 1..1e8 e o ADJUSTMENT ganha o sinal do delta e perde o zero",
  },
  // ENUMS ADITIVOS POS-BASE. PostgreSQL nao remove estes valores de modo
  // simples; por isso cada statement e preso por digest e pela condicao que
  // impede writers novos durante a convivencia com N-1.
  {
    path: "services/api/prisma/migrations/20260816120000_recibo_da_secao_do_catalogo/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "e18b593c1d6cb1f921dcf29fa7da70f6c84e9758aa6bb628b8019eebe3fae417",
    rationale:
      "adiciona somente CREATE_CATALOG_CATEGORY ao diario, sem default ou backfill; a porta CatalogPublicationController exige IFOOD_MANAGEMENT_ENABLED e grant Catalog por conexao/loja. A flag esta true por decisao do dono de 22/10/2026; nao se presume hard-off para rollback: o ensaio N-1 e a concessao do modulo continuam sendo evidencias separadas",
  },
  {
    path: "services/api/prisma/migrations/20260817230000_pix_online_metodo_proprio/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "377e37f995a4d6e427b0140cb0a3cb27c3338885bbc1d594cc720a7355d02e47",
    rationale:
      "adiciona PIX_ONLINE sem default nem backfill; a janela N-1 desta migracao fechou por CONVERGENCIA (a frota inteira roda SHA posterior a 17/08/2026 e conhece o valor), nao pela flag — por isso o canario de 25/08 que liga PUBLIC_PIX_ONLINE nao a reabre: nenhum leitor vivo desconhece PIX_ONLINE",
  },
  // Ate 24/09/2026 a justificativa terminava em "a global fica hard-off
  // durante N-1". Deixou de ser verdade quando `PUBLIC_LINK_NOT_REVALIDATED`
  // saiu do catalogo: a global passou a ser opt-in por env, sem hard-off. O
  // argumento que segura a excecao e outro, e e o mesmo do enum irmao logo
  // abaixo: o commit que trouxe esta migration (fd517386) e ANCESTRAL do que
  // trouxe CARD_ONLINE (45e65d00), entao toda instancia que conhece
  // CARD_ONLINE conhece VOUCHER_ON_DELIVERY.
  {
    path: "services/api/prisma/migrations/20260818010000_vale_refeicao_no_link/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "a8a5df359faaecd5f5786220aa0d07c97e4e87a763779dae6556a8e5b426ba7f",
    rationale:
      "adiciona VOUCHER_ON_DELIVERY sem tocar linhas existentes; a janela N-1 desta migracao fechou por CONVERGENCIA, nao pela flag: o commit dela (fd517386) e ancestral do que trouxe CARD_ONLINE (45e65d00), cuja convergencia de frota esta registrada na excecao irma abaixo — por isso ligar PUBLIC_VOUCHER_ON_DELIVERY (decisao do dono de 24/09/2026) nao a reabre; a politica da filial continua sendo a segunda chave",
  },
  {
    path: "services/api/prisma/migrations/20260818020000_cartao_online_no_link/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "dba7d8cb53b5acf8d8f72fb4ed293561029ac412649ee606790529735762bc8b",
    rationale:
      "adiciona CARD_ONLINE a PaymentMethod sem default ou backfill; a janela N-1 desta migracao fechou por CONVERGENCIA (a migracao e de 18/08/2026 e a frota inteira roda SHA posterior — o vigia externo de 26/08 acusou RELEASE_IDENTITY_DIVERGED, e nao FLEET_UNHEALTHY, o que prova frota internamente consistente servindo o HEAD do main), nao pela flag — por isso a decisao do dono de 26/08 que liga PUBLIC_CARD_ONLINE nao a reabre: nenhum leitor vivo desconhece CARD_ONLINE",
  },
  {
    path: "services/api/prisma/migrations/20260818020000_cartao_online_no_link/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "2e59d53aaf382b6b5a14c41b1af0e6bed1935a333781e7a0cd55522189c6ca41",
    rationale:
      "adiciona CARD_ONLINE a PublicOrderPaymentIntent sem default ou backfill; mesma convergencia do enum irmao acima, e pela mesma data — o argumento nao pode ser o stop-ship, que saiu em 26/08/2026, e nao precisa ser: o valor novo e de 18/08 e nao ha processo vivo anterior a ele",
  },
  /*
   * A REGUA DE INADIMPLENCIA (25/08/2026) — quatro excecoes, e o argumento e o
   * mesmo para as quatro: NENHUM ESCRITOR PRODUZ OS VALORES NOVOS.
   *
   * O relogio que promoveria uma assinatura a LIMITED ou SUSPENSION_SCHEDULED e
   * `SubscriptionLifecycleService.tick()`, e ele so roda com
   * `BILLING_LIFECYCLE_ENABLED=true` E um provider de cobranca diferente de
   * `disabled` — os dois default-off, e o enum de provider nem sequer admite um
   * valor real. Ou seja: a janela N-1 se fecha por CONSTRUCAO, sem flag nova,
   * porque a primeira linha com o valor novo so pode nascer depois de uma
   * decisao explicita de producao. Uma instancia N-1 nunca LE o que ninguem
   * escreveu.
   */
  {
    path: "services/api/prisma/migrations/20260825120000_regua_de_inadimplencia_limited_e_agendada/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "a5f82ef17109e5b9437b30e0321c06233ad38a4323f2d1ce80ca2c368d3bd4c8",
    rationale:
      "adiciona LIMITED a SubscriptionStatus sem default nem backfill; o unico escritor e o tick do lifecycle, default-off em duas camadas (BILLING_LIFECYCLE_ENABLED e BILLING_CHARGE_PROVIDER), entao nenhuma linha usa o valor durante a convivencia com N-1",
  },
  {
    path: "services/api/prisma/migrations/20260825120000_regua_de_inadimplencia_limited_e_agendada/migration.sql",
    rule: "alter-type-add-value",
    statementSha256:
      "fa0208501b5fff1df8596c5616911c3b89c775b37b4cd82be4a84a72629f3ed4",
    rationale:
      "adiciona SUSPENSION_SCHEDULED a SubscriptionStatus sob a mesma condicao do LIMITED; alem do default-off do tick, o CHECK do banco exige suspensionScheduledFor, entao o estado nem pode ser gravado incompleto",
  },
  {
    path: "services/api/prisma/migrations/20260825120100_regua_de_inadimplencia_invariantes/migration.sql",
    rule: "drop-index",
    statementSha256:
      "cd33bea84d3bab498f4996c03b40c236894d8ca4ca31ad9e8662becd36e51513",
    rationale:
      "derruba TenantSubscription_one_current_per_tenant_key so para recria-lo na MESMA transacao com predicado ESTRITAMENTE mais abrangente (os dois estados novos entram na lista de status vivos); em nenhum instante existe janela sem indice, e a garantia de uma assinatura viva por conta so fica mais forte",
  },
  {
    path: "services/api/prisma/migrations/20260825120100_regua_de_inadimplencia_invariantes/migration.sql",
    rule: "drop-constraint",
    statementSha256:
      "5697dba71b9eeabdb9f3a3e62cf69d613d4b163c18056c3f633d59a204155b15",
    rationale:
      "DROP CONSTRAINT IF EXISTS de uma constraint que ainda nao existe em nenhum ambiente — e a metade idempotente de um par DROP+ADD que CRIA a exigencia de suspensionScheduledFor; nao remove garantia nenhuma porque nao havia garantia a remover",
  },
  // LOJA APP V5 (09/10/2026): as tres escritas de dados da janela 278 -> 296.
  // Aprovadas pelo dono em 09/10/2026, na sessao que produziu a prova, depois
  // de ela passar. Prova: PostgreSQL 16.14 local sobre o historico N-1 exato
  // de df8bfda7 aplicado pelo `prisma migrate deploy` instalado, linhas
  // sinteticas, as 18 migrations uma a uma —
  //   docs/releases/evidence/migration-loja-v5-local-2026-10-09.json
  //     sha256 67f0354914d0baf51d8ead55bd507a2aac5fc6682b8236a9a3ac6c597c8f29df
  //   docs/releases/evidence/migration-loja-v5-review-2026-10-09.md
  //     sha256 ef5213a7c6674f4a964c75609d243443d003dceb384fb9acf429fbb9a9cf7f06
  //     (10/10/2026: a revisao ganhou a secao da base da politica e do alvo de
  //     rollback; as tuplas e a prova nao mudaram — antes era dc8005c0…876782)
  // Cada excecao prende o arquivo inteiro (`migrationSha256`), e
  // scripts/tests/migration-review-local.test.mjs confere que estas tuplas
  // sao exatamente as do recibo. NAO entram aqui: o drop-index de 25/09
  // (20260925140000) e os 20 findings historicos — sem decisao.
  {
    path: "services/api/prisma/migrations/20261001005000_customer_persistent_identity/migration.sql",
    rule: "data-write",
    statementSha256:
      "3ceb2d975444f1d61b386bcf0fde0b775ad0b489b53b7d5f40316aacd42a58bb",
    migrationSha256:
      "60c2174c566abf359939b8bb3bdd620895fa4814296c83614e2e032f68e3ca80",
    rationale:
      "INSERT SELECT de StoreCustomerBranchContact so para conta com dono unico e explicito do CRM, na filial do CRM e no proprio tenant, sem adocao por telefone; PG16 local prova a matriz (dono unico, CRM compartilhado, conta apagada, sem CRM, outro tenant) e que a reexecucao manual cai no indice unico (23505) sem escrever",
  },
  {
    path: "services/api/prisma/migrations/20261002180000_loja_r1_optin_legado/migration.sql",
    rule: "data-write",
    statementSha256:
      "6907f51eb509005cd152304ece0b7df483ff8a5af207eaa51db7e140073fe6be",
    migrationSha256:
      "54a54cd5af6e28f333ffd915e0de8c9f126f1429f9d48049947ee3b9a8b21adc",
    rationale:
      "UPDATE do espelho do CRM grava marketingOptInUsable=false so nos espelhos da loja (PUBLIC_CUSTOMER_ACCOUNT/PASSWORD) sem a chave, preservando as demais chaves; PG16 local prova PDV, sem origem, NULL, array, texto e chave ja gravada intactos e reexecucao com 0 linhas e digest igual",
  },
  {
    path: "services/api/prisma/migrations/20261003120000_loja_r4_agendamento_desligado/migration.sql",
    rule: "data-write",
    statementSha256:
      "d74fc8c80740d20d7ade62f4ac182654e9db10557369107f47d6fc2c67689a6b",
    migrationSha256:
      "dfc8bd709c604b8d7009c7b8a2a6d7e8ff454141d4774257d50d465d0c116764",
    rationale:
      "UPDATE desliga publicScheduleEnabled em toda filial junto com o default false (decisao do dono de 02/10/2026), sem tocar a janela de cada filial; PG16 local prova as filiais desligadas, janela intacta e reexecucao com 0 linhas; o estado anterior nao e restauravel, so religavel por escolha",
  },
  // PRONTO PELO TEMPO (15/11/2026): os dois blocos DO das migrations da
  // filial (20261115120000) e da comanda (20261115120100). Cada bloco so
  // repete UM ALTER TABLE aditivo ate pegar a trava (lock_timeout de 2 s, 20
  // tentativas, captura so lock_not_available) e no fim levanta excecao, que
  // desfaz a transacao implicita inteira. Prova: PostgreSQL 16.14 local
  // (Docker), ensaio K9 de 15/11 sobre o historico ate 20261113120000
  // aplicado pelo `prisma migrate deploy` instalado, roteiro em
  // docs/runbook-migracao-pronto-pelo-tempo.md (secao 6). Cada excecao prende
  // o arquivo inteiro (`migrationSha256`): mudar coluna, CHECK, lock_timeout,
  // numero de tentativas ou o RAISE volta a bloquear.
  {
    path: "services/api/prisma/migrations/20261115120000_pronto_pelo_tempo_filial/migration.sql",
    rule: "do-block",
    statementSha256:
      "2583adab7713c5a91fce76d6ef86782d053c7ab77eac8a6f4b1069e4815cb1dd",
    migrationSha256:
      "72a5387c15b1250ee6ddbb20a79c072d62f0a6d12869b1025f692efef48f2669",
    rationale:
      "Bloco so repete o ALTER aditivo de BranchSettings (tres colunas com padrao e duas CHECK do vocabulario) em ate 20 tentativas de 2 s, capturando so lock_not_available, e levanta excecao no fim; PG16 local prova banco novo com as 359 migrations, trava de 70 s falhando em 62 s com P0001 sem coluna ready nenhuma, resolve --rolled-back e novo deploy aplicando",
  },
  {
    path: "services/api/prisma/migrations/20261115120100_pronto_pelo_tempo_comanda/migration.sql",
    rule: "do-block",
    statementSha256:
      "450dd3fab2359cb5c60d612f17ac446770041c4c23609d3eccf7063dfab9928a",
    migrationSha256:
      "446fef402e2bc43974a587b066a311d97596da4a26fc7e3eb188e66c87c6ed23",
    rationale:
      "Bloco so repete o ALTER aditivo de KitchenTicket (seis colunas nulas sem padrao e a CHECK NOT VALID) em ate 20 tentativas de 2 s, capturando so lock_not_available, e levanta excecao no fim; PG16 local prova trava de 5 s vencida pela repeticao (6 s), trava de 70 s falhando em 62 s com P0001 sem coluna ready em KitchenTicket, resolve --rolled-back e novo deploy aplicando",
  },
]);

export const RELEASE_SERVICES = RAILWAY_RELEASE_SERVICES;

export const PROMOTION_BLOCKER_CODES = Object.freeze([
  "FULL_CAPABILITY_SANDBOX_BLOCKED",
  "PROGRAM_GATES_INCONCLUSIVE",
  "PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING",
  "RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL",
  "REQUIRED_SERVICE_ABSENT",
  "ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE",
]);

/**
 * Extrai somente versoes exatas do contrato versionado. Faixas como `>=22`
 * tornariam duas maquinas diferentes igualmente "aprovadas", eliminando a
 * reprodutibilidade que este gate existe para criar.
 */
export function parseExpectedToolchain(packageJson) {
  const node = String(packageJson?.engines?.node ?? "").trim();
  const packageManager = String(packageJson?.packageManager ?? "").trim();
  const pnpm = packageManager.match(/^pnpm@([^+]+)(?:\+.+)?$/u)?.[1] ?? "";
  if (!EXACT_VERSION.test(node)) {
    throw new Error(
      `package.json engines.node deve declarar versao exata; recebido ${JSON.stringify(node)}`,
    );
  }
  if (!EXACT_VERSION.test(pnpm)) {
    throw new Error(
      `package.json packageManager deve declarar pnpm em versao exata; recebido ${JSON.stringify(packageManager)}`,
    );
  }
  return { node, pnpm };
}

export function toolchainProblems({ expected, actual }) {
  const problems = [];
  if (actual.node !== expected.node) {
    problems.push(
      `Node ${actual.node || "ausente"}; esperado exatamente ${expected.node}`,
    );
  }
  if (actual.pnpm !== expected.pnpm) {
    problems.push(
      `pnpm ${actual.pnpm || "ausente"}; esperado exatamente ${expected.pnpm}`,
    );
  }
  return problems;
}

export function candidateIdentityProblems({
  candidateSha,
  candidateBranch,
  actualSha,
  actualBranch,
}) {
  const problems = [];
  if (!FULL_SHA.test(String(candidateSha ?? ""))) {
    problems.push(
      "--candidate-sha deve ser um SHA completo de 40 hex minusculos",
    );
  } else if (candidateSha !== actualSha) {
    problems.push(`candidate SHA ${candidateSha} diverge do HEAD ${actualSha}`);
  }
  if (!String(candidateBranch ?? "").trim()) {
    problems.push("--candidate-branch e obrigatorio");
  } else if (candidateBranch !== actualBranch) {
    problems.push(
      `candidate branch ${JSON.stringify(candidateBranch)} diverge da branch atual ${JSON.stringify(actualBranch)}`,
    );
  }
  return problems;
}

/**
 * Parser propositalmente pequeno para `git status --porcelain=v1`. O gate usa
 * caminhos ASCII conhecidos e desliga quotePath no comando; renames conservam
 * origem e destino para que mover um arquivo PARA a allowlist nao esconda a
 * origem modificada.
 */
export function parseGitStatus(output) {
  return String(output ?? "")
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => {
      const status = line.slice(0, 2);
      const payload = line.slice(3);
      const paths = payload.includes(" -> ")
        ? payload.split(" -> ").map(normalizeGitPath)
        : [normalizeGitPath(payload)];
      return { status, paths };
    });
}

export function worktreeProblems(
  entries,
  allowlist = LOCAL_WORKTREE_ALLOWLIST,
) {
  const allowed = new Set(allowlist);
  const problems = [];
  for (const entry of entries) {
    const explicitlyAllowed =
      entry.status === "??" &&
      entry.paths.length === 1 &&
      allowed.has(entry.paths[0]);
    if (!explicitlyAllowed) {
      problems.push(
        `${entry.status || "??"} ${entry.paths.join(" -> ")} nao esta na allowlist local`,
      );
    }
  }
  return problems;
}

export function candidateManifestProblems(manifest) {
  const problems = [];
  if (!plainObject(manifest)) return ["manifesto deve ser um objeto JSON"];

  exactKeys(
    manifest,
    [
      "betaProfile",
      "branchCapabilities",
      "candidate",
      "migrationPolicy",
      "promotion",
      "railwayInventoryBinding",
      "releaseId",
      "runtimePrerequisites",
      "schemaActual",
      "schemaVersion",
      "services",
    ],
    "manifesto",
    problems,
  );
  if (manifest.schemaVersion !== 2) {
    problems.push("schemaVersion deve ser 2");
  }

  if (!plainObject(manifest.schemaActual)) {
    problems.push("schemaActual deve ser um objeto");
  } else {
    exactKeys(
      manifest.schemaActual,
      [
        "datamodelFingerprint",
        "migrationCount",
        "migrationHead",
        "schemaFingerprint",
        "source",
      ],
      "schemaActual",
      problems,
    );
    if (manifest.schemaActual.source !== "candidate-tree") {
      problems.push('schemaActual.source deve ser "candidate-tree"');
    }
    if (
      !/^\d{14}_[a-z0-9_]+$/u.test(
        String(manifest.schemaActual.migrationHead ?? ""),
      )
    ) {
      problems.push(
        "schemaActual.migrationHead deve identificar a ultima migration",
      );
    }
    if (
      !/^sha256:[0-9a-f]{16}$/u.test(
        String(manifest.schemaActual.schemaFingerprint ?? ""),
      )
    ) {
      problems.push("schemaActual.schemaFingerprint deve ser sha256:<16 hex>");
    }
    if (
      !/^sha256:[0-9a-f]{64}$/u.test(
        String(manifest.schemaActual.datamodelFingerprint ?? ""),
      )
    ) {
      problems.push(
        "schemaActual.datamodelFingerprint deve ser sha256:<64 hex>",
      );
    }
    if (
      !Number.isInteger(manifest.schemaActual.migrationCount) ||
      manifest.schemaActual.migrationCount < 1
    ) {
      problems.push("schemaActual.migrationCount deve ser inteiro positivo");
    }
  }
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/u.test(String(manifest.releaseId ?? ""))) {
    problems.push("releaseId deve ser um identificador humano em kebab-case");
  }

  if (!plainObject(manifest.runtimePrerequisites)) {
    problems.push("runtimePrerequisites deve ser um objeto");
  } else {
    exactKeys(
      manifest.runtimePrerequisites,
      ["PUBLIC_STORE_ENABLED"],
      "runtimePrerequisites",
      problems,
    );
    if (manifest.runtimePrerequisites.PUBLIC_STORE_ENABLED !== "true") {
      problems.push(
        'runtimePrerequisites.PUBLIC_STORE_ENABLED deve ser "true" para compatibilidade N-1',
      );
    }
  }

  if (!plainObject(manifest.branchCapabilities)) {
    problems.push("branchCapabilities deve ser um objeto");
  } else {
    exactKeys(
      manifest.branchCapabilities,
      Object.keys(BETA_BRANCH_CAPABILITIES),
      "branchCapabilities",
      problems,
    );
    for (const [capability, expected] of Object.entries(
      BETA_BRANCH_CAPABILITIES,
    )) {
      if (manifest.branchCapabilities[capability] !== expected) {
        problems.push(
          `branchCapabilities.${capability} deve ser ${JSON.stringify(expected)}`,
        );
      }
    }
  }

  if (!plainObject(manifest.candidate)) {
    problems.push("candidate deve ser um objeto");
  } else {
    exactKeys(
      manifest.candidate,
      ["branch", "shaBinding"],
      "candidate",
      problems,
    );
    if (!String(manifest.candidate.branch ?? "").trim()) {
      problems.push("candidate.branch e obrigatoria");
    }
    if (manifest.candidate.shaBinding !== "operator-supplied-full-sha") {
      problems.push(
        'candidate.shaBinding deve ser "operator-supplied-full-sha"',
      );
    }
  }

  if (!plainObject(manifest.migrationPolicy)) {
    problems.push("migrationPolicy deve ser um objeto");
  } else {
    exactKeys(
      manifest.migrationPolicy,
      [
        "baseSha",
        ...(manifest.migrationPolicy.rollbackTargetSha === undefined
          ? []
          : ["rollbackTargetSha"]),
      ],
      "migrationPolicy",
      problems,
    );
    if (!FULL_SHA.test(String(manifest.migrationPolicy.baseSha ?? ""))) {
      problems.push("migrationPolicy.baseSha deve ser SHA completo");
    }
    if (
      manifest.migrationPolicy.rollbackTargetSha !== undefined &&
      !FULL_SHA.test(manifest.migrationPolicy.rollbackTargetSha)
    ) {
      problems.push("migrationPolicy.rollbackTargetSha deve ser SHA completo");
    }
  }

  if (!plainObject(manifest.railwayInventoryBinding)) {
    problems.push("railwayInventoryBinding deve ser um objeto");
  } else {
    exactKeys(
      manifest.railwayInventoryBinding,
      ["path", "sha256", "state"],
      "railwayInventoryBinding",
      problems,
    );
    if (
      manifest.railwayInventoryBinding.path !==
      `restaurant-os/${RAILWAY_VERSIONED_INVENTORY_PATH}`
    ) {
      problems.push(
        "railwayInventoryBinding.path diverge do inventario canonico",
      );
    }
    if (
      !/^sha256:[0-9a-f]{64}$/u.test(
        String(manifest.railwayInventoryBinding.sha256 ?? ""),
      )
    ) {
      problems.push("railwayInventoryBinding.sha256 deve ser sha256:<64 hex>");
    }
    if (
      !["AUTHENTICATED_PARTIAL", "AUTHENTICATED_COMPLETE"].includes(
        manifest.railwayInventoryBinding.state,
      )
    ) {
      problems.push("railwayInventoryBinding.state e invalido");
    }
  }

  if (!plainObject(manifest.betaProfile)) {
    problems.push("betaProfile deve ser um objeto");
  } else {
    exactKeys(
      manifest.betaProfile,
      Object.keys(BETA_PROFILE),
      "betaProfile",
      problems,
    );
    for (const [flag, expected] of Object.entries(BETA_PROFILE)) {
      if (manifest.betaProfile[flag] !== expected) {
        problems.push(
          `betaProfile.${flag} deve ser ${JSON.stringify(expected)}; recebido ${JSON.stringify(manifest.betaProfile[flag])}`,
        );
      }
    }
  }

  if (!plainObject(manifest.services)) {
    problems.push("services deve ser um objeto");
  } else {
    exactKeys(manifest.services, RELEASE_SERVICES, "services", problems);
    for (const service of RELEASE_SERVICES) {
      validateService(service, manifest.services[service], problems);
    }
  }

  if (!plainObject(manifest.promotion)) {
    problems.push("promotion deve ser um objeto");
  } else {
    exactKeys(
      manifest.promotion,
      ["blockerCodes", "decision", "promotionEligible", "waivers"],
      "promotion",
      problems,
    );
    const blockers = Array.isArray(manifest.promotion.blockerCodes)
      ? manifest.promotion.blockerCodes
      : [];
    if (!Array.isArray(manifest.promotion.blockerCodes)) {
      problems.push("promotion.blockerCodes deve ser um array");
    } else if (
      blockers.some(
        (code) =>
          typeof code !== "string" || !PROMOTION_BLOCKER_CODES.includes(code),
      ) ||
      new Set(blockers).size !== blockers.length ||
      blockers.join("\n") !== [...blockers].sort().join("\n")
    ) {
      problems.push(
        "promotion.blockerCodes deve conter apenas codigos reconhecidos, unicos e ordenados",
      );
    }
    if (!Array.isArray(manifest.promotion.waivers)) {
      problems.push("promotion.waivers deve ser um array");
    } else if (manifest.promotion.waivers.length > 0) {
      problems.push(
        "promotion.waivers deve permanecer vazio; waiver silencioso e proibido",
      );
    }
    if (blockers.length > 0) {
      if (manifest.promotion.decision !== "NO_GO") {
        problems.push("promotion com blocker deve declarar decision NO_GO");
      }
      if (manifest.promotion.promotionEligible !== false) {
        problems.push(
          "promotion com blocker deve declarar promotionEligible=false",
        );
      }
    } else if (
      manifest.promotion.decision !== "PENDING_FINAL_GATES" ||
      manifest.promotion.promotionEligible !== false
    ) {
      problems.push(
        "promotion sem blocker ainda deve aguardar W9 com PENDING_FINAL_GATES",
      );
    }
  }
  return problems;
}

/**
 * Valida o perfil FULL_CAPABILITY_SANDBOX sem transformar ausencia em waiver.
 * Adapter diferente de REAL_SANDBOX precisa aparecer nominalmente como
 * blocker, e qualquer blocker obriga NO_GO/promotionEligible=false.
 */
export function fullCapabilitySandboxProblems(profile) {
  const problems = [];
  if (!plainObject(profile)) return ["perfil sandbox deve ser um objeto JSON"];
  exactKeys(
    profile,
    [
      "adapters",
      "blockingAdapters",
      "capabilities",
      "decision",
      "environment",
      "profileId",
      "promotionEligible",
      "schemaVersion",
      "status",
    ],
    "perfil sandbox",
    problems,
  );
  if (profile.schemaVersion !== 1) {
    problems.push("perfil sandbox schemaVersion deve ser 1");
  }
  if (profile.profileId !== "FULL_CAPABILITY_SANDBOX") {
    problems.push(
      'perfil sandbox profileId deve ser "FULL_CAPABILITY_SANDBOX"',
    );
  }
  if (profile.environment !== "sandbox") {
    problems.push('perfil sandbox environment deve ser "sandbox"');
  }

  if (!plainObject(profile.capabilities)) {
    problems.push("perfil sandbox capabilities deve ser um objeto");
  } else {
    exactKeys(
      profile.capabilities,
      Object.keys(FULL_CAPABILITY_SANDBOX_CAPABILITIES),
      "perfil sandbox capabilities",
      problems,
    );
    for (const [name, expected] of Object.entries(
      FULL_CAPABILITY_SANDBOX_CAPABILITIES,
    )) {
      if (profile.capabilities[name] !== expected) {
        problems.push(
          `perfil sandbox capabilities.${name} deve ser ${JSON.stringify(expected)}`,
        );
      }
    }
  }

  const computedBlockers = [];
  if (!plainObject(profile.adapters)) {
    problems.push("perfil sandbox adapters deve ser um objeto");
  } else {
    exactKeys(
      profile.adapters,
      FULL_CAPABILITY_REQUIRED_ADAPTERS,
      "perfil sandbox adapters",
      problems,
    );
    for (const name of FULL_CAPABILITY_REQUIRED_ADAPTERS) {
      const adapter = profile.adapters[name];
      if (!plainObject(adapter)) {
        problems.push(`perfil sandbox adapters.${name} deve ser um objeto`);
        computedBlockers.push(name);
        continue;
      }
      exactKeys(
        adapter,
        ["evidenceId", "mode"],
        `perfil sandbox adapters.${name}`,
        problems,
      );
      if (!SANDBOX_ADAPTER_MODES.has(adapter.mode)) {
        problems.push(`perfil sandbox adapters.${name}.mode e invalido`);
      }
      if (adapter.mode === "REAL_SANDBOX") {
        if (
          typeof adapter.evidenceId !== "string" ||
          adapter.evidenceId.trim().length < 8
        ) {
          problems.push(
            `perfil sandbox adapters.${name} REAL_SANDBOX exige evidenceId`,
          );
        }
        problems.push(
          `perfil sandbox adapters.${name} REAL_SANDBOX exige receipt externo; schemaVersion 1 nao pode promover evidenceId declarativo`,
        );
      } else {
        computedBlockers.push(name);
        if (adapter.evidenceId !== null) {
          problems.push(
            `perfil sandbox adapters.${name} bloqueado deve usar evidenceId null`,
          );
        }
      }
    }
  }

  const declaredBlockers = Array.isArray(profile.blockingAdapters)
    ? [...profile.blockingAdapters]
    : [];
  if (!Array.isArray(profile.blockingAdapters)) {
    problems.push("perfil sandbox blockingAdapters deve ser um array");
  } else if (
    declaredBlockers.some((name) => typeof name !== "string") ||
    new Set(declaredBlockers).size !== declaredBlockers.length ||
    declaredBlockers.join("\n") !== [...declaredBlockers].sort().join("\n")
  ) {
    problems.push(
      "perfil sandbox blockingAdapters deve conter nomes unicos e ordenados",
    );
  }
  const expectedBlockers = [...computedBlockers].sort();
  if (declaredBlockers.join("\n") !== expectedBlockers.join("\n")) {
    problems.push(
      `perfil sandbox blockingAdapters diverge dos adapters nao reais: esperado ${JSON.stringify(expectedBlockers)}`,
    );
  }
  if (expectedBlockers.length > 0) {
    if (profile.status !== "BLOCKED") {
      problems.push(
        "perfil sandbox com adapter bloqueado deve declarar status BLOCKED",
      );
    }
    if (profile.decision !== "NO_GO") {
      problems.push("perfil sandbox com adapter bloqueado deve declarar NO_GO");
    }
    if (profile.promotionEligible !== false) {
      problems.push(
        "perfil sandbox com adapter bloqueado deve declarar promotionEligible=false",
      );
    }
  } else if (
    profile.status !== "READY_FOR_FINAL_GATES" ||
    profile.decision !== "PENDING_FINAL_GATES" ||
    profile.promotionEligible !== false
  ) {
    problems.push(
      "perfil sandbox sem blocker ainda deve aguardar W9 com status READY_FOR_FINAL_GATES, PENDING_FINAL_GATES e promotionEligible=false",
    );
  }
  return problems;
}

export function railwayInventoryProblems(
  inventory,
  {
    expectedEnvironment = "production",
    expectedProjectId = RAILWAY_RELEASE_PROJECT_ID,
    expectedEnvironmentId = expectedEnvironment === "production"
      ? RAILWAY_PRODUCTION_ENVIRONMENT_ID
      : null,
  } = {},
) {
  const problems = [];
  if (!plainObject(inventory))
    return ["inventario Railway deve ser um objeto JSON"];

  try {
    assertSanitizedRailwayInventory(inventory);
  } catch (error) {
    problems.push(
      `inventario Railway viola a politica sanitizada: ${sanitizeEvidenceText(error?.message ?? "RAILWAY_INVENTORY_INVALID")}`,
    );
  }
  exactKeys(
    inventory,
    [
      "collection",
      "capturedAt",
      "environment",
      "expectedDeploymentSha",
      "findings",
      "platformServices",
      "project",
      "repositoryHead",
      "schemaVersion",
      "services",
      "source",
      "state",
      "volumes",
    ],
    "inventario Railway",
    problems,
  );
  if (inventory.schemaVersion !== RAILWAY_INVENTORY_SCHEMA_VERSION) {
    problems.push(
      `inventario Railway schemaVersion deve ser ${RAILWAY_INVENTORY_SCHEMA_VERSION}`,
    );
  }
  if (inventory.source !== "railway-authenticated-cli-read-only") {
    problems.push("inventario Railway source e invalida");
  }
  if (!FULL_SHA.test(String(inventory.repositoryHead ?? ""))) {
    problems.push("inventario Railway repositoryHead deve ser SHA completo");
  }
  if (!FULL_SHA.test(String(inventory.expectedDeploymentSha ?? ""))) {
    problems.push(
      "inventario Railway expectedDeploymentSha deve ser SHA completo",
    );
  }
  if (
    !["AUTHENTICATED_PARTIAL", "AUTHENTICATED_COMPLETE"].includes(
      inventory.state,
    )
  ) {
    problems.push("inventario Railway state e invalido");
  }
  if (!validIsoUtc(inventory.capturedAt)) {
    problems.push("inventario Railway capturedAt deve ser ISO UTC");
  }
  validateInventoryCollection(inventory.collection, problems);
  validateInventoryScope("project", inventory.project, problems);
  validateInventoryScope("environment", inventory.environment, problems);
  if (!UUID.test(expectedProjectId ?? "")) {
    problems.push("inventario Railway expectedProjectId deve ser UUID");
  } else if (inventory.project?.id !== expectedProjectId) {
    problems.push("inventario Railway project.id diverge do UUID esperado");
  }
  // Staging recebe seu UUID da politica autenticada do GO; a verificacao
  // estrutural de rehearsal nao possui essa autoridade externa.
  if (expectedEnvironmentId !== null) {
    if (!UUID.test(expectedEnvironmentId ?? "")) {
      problems.push("inventario Railway expectedEnvironmentId deve ser UUID");
    } else if (inventory.environment?.id !== expectedEnvironmentId) {
      problems.push(
        "inventario Railway environment.id diverge do UUID esperado",
      );
    }
  }
  if (inventory.environment?.name !== expectedEnvironment) {
    problems.push(
      `inventario Railway environment.name deve ser ${JSON.stringify(expectedEnvironment)}`,
    );
  }
  if (
    inventory.state === "AUTHENTICATED_COMPLETE" &&
    (inventory.project?.id === null || inventory.environment?.id === null)
  ) {
    problems.push(
      "inventario Railway AUTHENTICATED_COMPLETE exige timestamp e IDs de projeto/ambiente",
    );
  }

  if (!plainObject(inventory.services)) {
    problems.push("inventario Railway services deve ser um objeto");
  } else {
    exactKeys(
      inventory.services,
      RELEASE_SERVICES,
      "inventario Railway services",
      problems,
    );
    for (const service of RELEASE_SERVICES) {
      validateInventoryServiceV2(
        service,
        inventory.services[service],
        inventory,
        problems,
      );
    }
  }

  validateInventoryVolumes(inventory.volumes, "volumes", problems);
  validatePlatformServices(inventory.platformServices, inventory, problems);
  validateInventoryFindings(inventory.findings, inventory.state, problems);
  validateOperationalFindingCoherence(inventory, problems);
  validateExpectedDeploymentFindings(inventory, problems);
  validateInventoryVolumeBindings(inventory, problems);
  problems.push(
    ...railwayInventoryIdentityProblems(inventory).map(
      (problem) => `inventario Railway ${problem}`,
    ),
  );
  return problems;
}

function validateOperationalFindingCoherence(inventory, problems) {
  if (
    !plainObject(inventory?.services) ||
    !Array.isArray(inventory?.platformServices) ||
    !Array.isArray(inventory?.findings)
  ) {
    return;
  }

  const expectedExact = [];
  const expectedActive = [];
  for (const service of RELEASE_SERVICES) {
    const observed = inventory.services[service];
    if (!plainObject(observed) || observed.observationState === "ABSENT") {
      continue;
    }
    const cron = Object.hasOwn(RAILWAY_CRON_SCHEDULES, service);
    const activeCount = observed.activeDeploymentCount ?? null;
    if (
      (cron && ![0, 1].includes(activeCount)) ||
      (!cron && activeCount !== 1)
    ) {
      expectedActive.push({
        code: "ACTIVE_DEPLOYMENT_COUNT_INVALID",
        service,
        detail: { count: activeCount },
      });
    }

    if (!observed.runtime?.plan) {
      expectedExact.push({
        code: "RUNTIME_PLAN_MISSING",
        service,
        detail: {},
      });
    }
    if (!observed.runtime?.runtime) {
      expectedExact.push({
        code: "RUNTIME_ENGINE_MISSING",
        service,
        detail: {},
      });
    }
    if (
      !Number.isSafeInteger(observed.runtime?.replicas) ||
      observed.runtime.replicas < 1
    ) {
      expectedExact.push({
        code: "RUNTIME_REPLICAS_INVALID",
        service,
        detail: {},
      });
    }
    for (const code of railwayRuntimeHealthProblemCodes(observed.runtime, {
      cron,
    })) {
      expectedExact.push({ code, service, detail: {} });
    }
    const cronScheduleFinding = railwayCronScheduleFinding(
      service,
      observed.runtime,
    );
    if (cronScheduleFinding) expectedExact.push(cronScheduleFinding);
  }

  // Todo volume retido declarado no snapshot exige o finding correspondente,
  // e nenhum finding de retencao pode existir sem o volume — dupla direcao.
  for (const volume of Array.isArray(inventory.volumes)
    ? inventory.volumes
    : []) {
    if (volume?.retained === true) {
      expectedExact.push({
        code: "VOLUME_RETAINED_WITHOUT_OWNER",
        service: "platform",
        detail: { name: volume.name ?? null, volumeId: volume.id ?? null },
      });
    }
  }

  for (const options of [
    {
      codePrefix: "POSTGRES",
      namePattern: /^postgres(?:-|$)/iu,
      requiredMountPath: "/var/lib/postgresql/data",
    },
    {
      codePrefix: "REDIS",
      namePattern: /^redis(?:-|$)/iu,
      requiredMountPath: "/data",
    },
  ]) {
    const authorityFinding = railwayPlatformAuthorityFinding(
      inventory.platformServices,
      options,
    );
    if (authorityFinding) expectedExact.push(authorityFinding);
  }

  const exactCodes = new Set([
    "CRON_SCHEDULE_INVALID",
    "POSTGRES_AUTHORITY_AMBIGUOUS",
    "POSTGRES_AUTHORITY_INCOMPLETE",
    "REDIS_AUTHORITY_AMBIGUOUS",
    "REDIS_AUTHORITY_INCOMPLETE",
    "RUNTIME_ENGINE_MISSING",
    "RUNTIME_INSTANCE_COUNT_INVALID",
    "RUNTIME_INSTANCE_UNHEALTHY",
    "RUNTIME_PLAN_MISSING",
    "RUNTIME_REPLICAS_INVALID",
    "VOLUME_RETAINED_WITHOUT_OWNER",
  ]);
  const render = (finding) =>
    `${String(finding?.code)}\0${String(finding?.service)}\0${canonicalRailwayJson(finding?.detail)}`;
  const expectedExactRendered = expectedExact.map(render).sort();
  const actualExactRendered = inventory.findings
    .filter((finding) => exactCodes.has(finding?.code))
    .map(render)
    .sort();
  let incoherent =
    expectedExactRendered.join("\n") !== actualExactRendered.join("\n");

  const actualActive = inventory.findings.filter(
    (finding) => finding?.code === "ACTIVE_DEPLOYMENT_COUNT_INVALID",
  );
  const actualActiveRendered = new Set(actualActive.map(render));
  if (
    expectedActive.some((finding) => !actualActiveRendered.has(render(finding)))
  ) {
    incoherent = true;
  }
  for (const finding of actualActive) {
    const observed = inventory.services[finding?.service];
    if (
      !plainObject(observed) ||
      observed.observationState === "ABSENT" ||
      finding?.detail?.count !== observed.activeDeploymentCount
    ) {
      incoherent = true;
    }
  }

  if (incoherent) {
    problems.push(
      "inventario Railway findings operacionais divergem da projecao de saude, convergencia, cron ou plataforma",
    );
  }
}

function validateExpectedDeploymentFindings(inventory, problems) {
  if (
    !plainObject(inventory?.services) ||
    !Array.isArray(inventory?.findings)
  ) {
    return;
  }
  const actual = new Set(
    inventory.findings
      .filter((finding) => finding?.code === "DEPLOYMENT_SHA_DIVERGES")
      .map(
        (finding) =>
          `${finding.service}\0${finding.detail?.actualSha}\0${finding.detail?.expectedSha}`,
      ),
  );
  const expected = new Set();
  for (const [service, record] of Object.entries(inventory.services)) {
    const actualSha = record?.currentDeployment?.gitSha;
    if (
      FULL_SHA.test(String(actualSha ?? "")) &&
      actualSha !== inventory.expectedDeploymentSha
    ) {
      expected.add(
        `${service}\0${actualSha}\0${inventory.expectedDeploymentSha}`,
      );
    }
  }
  if (
    actual.size !== expected.size ||
    [...actual].some((entry) => !expected.has(entry))
  ) {
    problems.push(
      "inventario Railway findings DEPLOYMENT_SHA_DIVERGES divergem dos deployments observados",
    );
  }
}

export function railwayInventoryFreshnessProblems(
  inventory,
  {
    now,
    maxAgeMs = RAILWAY_INVENTORY_MAX_AGE_MS,
    maxFutureSkewMs = RAILWAY_INVENTORY_MAX_FUTURE_SKEW_MS,
  } = {},
) {
  const problems = [];
  if (!validIsoUtc(now)) {
    return ["inventario Railway freshness exige now ISO UTC explicito"];
  }
  if (!validIsoUtc(inventory?.capturedAt)) {
    return ["inventario Railway freshness exige capturedAt ISO UTC valido"];
  }
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0) {
    problems.push("inventario Railway freshness maxAgeMs e invalido");
  }
  if (!Number.isSafeInteger(maxFutureSkewMs) || maxFutureSkewMs < 0) {
    problems.push("inventario Railway freshness maxFutureSkewMs e invalido");
  }
  if (problems.length > 0) return problems;
  const nowMs = Date.parse(now);
  const capturedMs = Date.parse(inventory.capturedAt);
  if (capturedMs > nowMs + maxFutureSkewMs) {
    problems.push("inventario Railway capturedAt esta no futuro");
  }
  if (capturedMs < nowMs - maxAgeMs) {
    problems.push("inventario Railway capturedAt esta stale");
  }
  return problems;
}

/**
 * Boundary usado pelo coletor antes de publicar qualquer projeção. Mantê-lo
 * neste módulo reutiliza exatamente o mesmo contrato do gate, sem criar o
 * ciclo railway-inventory -> release-candidate -> railway-inventory.
 */
export function assertValidRailwayInventoryProjection(inventory, options = {}) {
  const problems = railwayInventoryProblems(inventory, options);
  if (problems.length > 0) {
    /*
     * O ERRO CARREGA A LISTA — 29/08/2026.
     *
     * Ate aqui este boundary lancava so o codigo, e o coletor imprimia
     * `NO_GO: RAILWAY_INVENTORY_PROJECTION_INVALID` e nada mais. Quem captura
     * o inventario ficava com um veredito sem reu: a projecao tem dezenas de
     * campos por servico, e adivinhar qual deles divergiu custa mais que a
     * captura inteira. Uma ferramenta que reprova sem dizer o que reprovou
     * ensina a contornar a ferramenta.
     *
     * Os problemas sao estruturais (nome de servico, status, campo divergente)
     * e a projecao ja nasce sanitizada — `NAMES_ONLY`, sem valor de segredo —,
     * entao publicar a lista nao abre nada que o proprio arquivo nao publique.
     */
    const error = new Error("RAILWAY_INVENTORY_PROJECTION_INVALID");
    error.problems = problems;
    throw error;
  }
  return inventory;
}

/**
 * Valida a fronteira byte-a-byte do snapshot Railway. O objeto em memoria nao
 * pode normalizar BOM, whitespace, UTF-8 invalido, chaves duplicadas ou dados
 * escondidos fora da serializacao canonica.
 */
export function exactRailwayInventoryBytesProblems({
  inventory,
  inventoryText,
  label = "railwayInventoryBinding",
}) {
  const problems = [];
  const inventoryBytes = byteSourceBuffer(inventoryText);
  const canonicalInventoryBytes = canonicalRailwayBytes(inventory);
  if (
    inventoryBytes === null ||
    canonicalInventoryBytes === null ||
    !inventoryBytes.equals(canonicalInventoryBytes)
  ) {
    problems.push(
      `${label}.bytes devem ser o JSON canonico exato do inventario`,
    );
  }
  const parsedInventory = parseBoundInventoryBytes(inventoryBytes);
  if (parsedInventory === null) {
    problems.push(`${label}.bytes nao sao JSON UTF-8 valido`);
  } else {
    const parsedInventoryBytes = canonicalRailwayBytes(parsedInventory);
    if (
      parsedInventoryBytes === null ||
      canonicalInventoryBytes === null ||
      !parsedInventoryBytes.equals(canonicalInventoryBytes)
    ) {
      problems.push(`${label}.objeto diverge dos bytes versionados`);
    }
  }
  return problems;
}

/**
 * A BASE DA POLITICA DE MIGRATIONS E O QUE A PRODUCAO JA APLICOU (10/10/2026).
 *
 * `candidate-migration-policy` julga as migrations de `baseSha..candidato`.
 * O que ela protege e a producao contra migration NAO revisada que ESTE deploy
 * vai aplicar — nao e uma auditoria vitalicia do historico. Migration que a
 * producao ja aplicou nao e desfeita por um NO_GO; o risco dela e o do
 * rollback, e esse e julgado a parte, pela convergencia com o alvo de rollback
 * (`verifyMigrationConvergence`).
 *
 * Por isso a base pode — e deve — acompanhar a producao, mas NUNCA por
 * declaracao: ela tem de ser o SHA do deployment atual `SUCCESS` da API no
 * inventario autenticado vinculado ao manifesto (a API roda `prisma migrate
 * deploy` no pre-deploy, entao esse deployment so existe com as migrations do
 * SHA aplicadas), o mesmo SHA que o inventario declara como esperado, e
 * anterior a captura. Mover a base sem a producao estar la reprova aqui; um
 * inventario capturado depois de promover o candidato tambem.
 */
export function migrationPolicyBaseProblems({ manifest, inventory }) {
  const base = manifest?.migrationPolicy?.baseSha;
  const problems = [];
  if (!FULL_SHA.test(String(base ?? ""))) {
    return ["migrationPolicy.baseSha deve ser SHA completo"];
  }
  if (inventory?.expectedDeploymentSha !== base) {
    problems.push(
      `migrationPolicy.baseSha ${base} diverge do SHA de producao do inventario (${String(inventory?.expectedDeploymentSha ?? "ausente")})`,
    );
  }
  const api = inventory?.services?.api;
  const current = api?.currentDeployment;
  if (
    api?.observationState !== "DEPLOYMENT_SUCCESS" ||
    current?.gitSha !== base ||
    current?.status !== "SUCCESS" ||
    !(Date.parse(current?.createdAt) < Date.parse(inventory?.capturedAt))
  ) {
    problems.push(
      `migrationPolicy.baseSha ${base} nao e o deployment atual SUCCESS da API no inventario (a API aplica as migrations no pre-deploy)`,
    );
  }
  return problems;
}

/**
 * OS QUATRO BLOQUEIOS DE PROGRAMA, COM E SEM ESCOPO DE RELEASE (11/10/2026).
 *
 * SEM `scopeContext` (nenhum `docs/releases/release-scope-w1.json` na arvore
 * do candidato) a regra e a de sempre, e ela e a direcao segura:
 * `PROGRAM_GATES_INCONCLUSIVE` e `PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING`
 * saem sempre, o sandbox integral bloqueia por qualquer adaptador e o
 * inventario PARCIAL bloqueia por existir.
 *
 * COM o escopo carregado (`scripts/lib/release-scope.mjs`,
 * `loadScopeContextFromTree`), cada um passa a sair de uma avaliacao:
 *   - PROGRAM_GATES_INCONCLUSIVE: algum gate aplicavel ao escopo (G-1..G6) tem
 *     prova versionada ausente ou invalida em `docs/releases/evidence/go-w1/`;
 *   - PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING: o source do Program Truth nao
 *     declara a autoridade REPO_VERSIONED_OWNER_SIGNED apontando para este
 *     escopo e para a decisao do dono (o control plane v4 externo nunca foi
 *     versionado; a autoridade passa a ser o repositorio mais o recibo
 *     assinado pelo dono);
 *   - FULL_CAPABILITY_SANDBOX_BLOCKED: algum adaptador bloqueado do perfil
 *     integral e exigido em sandbox pelo escopo (os do W1 estao fora do escopo
 *     ou provados em producao, e essa prova conta no gate);
 *   - RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL: o inventario e PARCIAL e algum
 *     finding nao tem explicacao mecanica (ver `explainInventoryFindings`).
 * Escopo presente mas invalido nao relaxa nada: volta aos quatro bloqueios.
 */
function scopedProgramBlockerCodes({
  inventory,
  sandboxProfile,
  scopeContext,
}) {
  const codes = new Set();
  const blockingAdapters = sandboxProfile?.blockingAdapters ?? [];
  const partial = inventory?.state === "AUTHENTICATED_PARTIAL";
  if (!scopeContext || (scopeContext.problems ?? []).length > 0) {
    codes.add("PROGRAM_GATES_INCONCLUSIVE");
    codes.add("PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING");
    if (blockingAdapters.length > 0)
      codes.add("FULL_CAPABILITY_SANDBOX_BLOCKED");
    if (partial) codes.add("RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL");
    return [...codes];
  }
  if (scopeContext.gateEvaluation?.inconclusive !== false) {
    codes.add("PROGRAM_GATES_INCONCLUSIVE");
  }
  if ((scopeContext.authorityProblems ?? ["sem autoridade"]).length > 0) {
    codes.add("PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING");
  }
  const adapters = scopeContext.scope?.sandboxAdapters ?? {};
  if (
    blockingAdapters.some(
      (adapter) =>
        !["OUT", "PRODUCTION_PROOF"].includes(adapters[adapter]?.scope),
    )
  ) {
    codes.add("FULL_CAPABILITY_SANDBOX_BLOCKED");
  }
  const findings = scopeContext.inventoryFindings ?? [];
  if (
    partial &&
    (findings.length !== (inventory?.findings?.length ?? 0) ||
      findings.some((finding) => finding.explained !== true))
  ) {
    codes.add("RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL");
  }
  return [...codes];
}

/**
 * Os codigos de bloqueio que o estado observado IMPOE ao manifesto — a mesma
 * derivacao que `candidateInventoryBindingProblems` confere contra
 * `promotion.blockerCodes`. Exportada para que religar o manifesto a um
 * inventario novo (`release-manifest.mjs inventory-binding`) use a regra do
 * gate, e nao uma copia dela.
 */
export function derivedPromotionBlockerCodes({
  manifest,
  inventory,
  sandboxProfile,
  candidateSha = null,
  scopeContext = null,
}) {
  const derivedBlockers = new Set(
    scopedProgramBlockerCodes({ inventory, sandboxProfile, scopeContext }),
  );
  for (const service of RELEASE_SERVICES) {
    const observed = inventory?.services?.[service];
    const rollback = manifest?.services?.[service]?.rollback;
    if (rollback?.strategy === "RETAIN") continue;
    if (observed?.observationState === "ABSENT") {
      derivedBlockers.add("REQUIRED_SERVICE_ABSENT");
    }
    if (
      railwayRollbackTargetProblems({
        inventory,
        service,
        targetRef: rollback?.targetRef,
        candidateSha,
      }).length > 0
    ) {
      derivedBlockers.add("ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE");
    }
  }
  return [...derivedBlockers].sort();
}

/**
 * Prende candidato, bytes do inventario e perfil full-capability sem confundir
 * integridade local com elegibilidade de promocao. Estados bloqueados sao
 * aceitos somente quando aparecem nominalmente em promotion.blockerCodes.
 */
export function candidateInventoryBindingProblems({
  manifest,
  inventory,
  inventoryText,
  sandboxProfile,
  candidateSha = null,
  scopeContext = null,
}) {
  const problems = [];
  const inventoryBytes = byteSourceBuffer(inventoryText);
  const actualHash = inventoryBytes
    ? `sha256:${createHash("sha256").update(inventoryBytes).digest("hex")}`
    : null;
  if (actualHash === null) {
    problems.push("railwayInventoryBinding.bytes invalidos");
  } else if (manifest?.railwayInventoryBinding?.sha256 !== actualHash) {
    problems.push(
      `railwayInventoryBinding.sha256 diverge dos bytes versionados: atual=${actualHash}`,
    );
  }
  problems.push(
    ...exactRailwayInventoryBytesProblems({ inventory, inventoryText }),
  );
  if (railwayInventoryProblems(inventory).length > 0) {
    problems.push("railwayInventoryBinding exige inventario Railway v2 valido");
  }
  if (manifest?.railwayInventoryBinding?.state !== inventory?.state) {
    problems.push("railwayInventoryBinding.state diverge do inventario");
  }

  const candidateProfileNames = candidateRequiredVariableNames(manifest);
  for (const service of RELEASE_SERVICES) {
    const variables = inventory?.services?.[service]?.variables;
    const expectedRequiredNames = railwayRequiredVariableNames(service, {
      candidateProfileNames,
    });
    const declaredRequiredNames = Array.isArray(variables?.requiredNames)
      ? variables.requiredNames
      : [];
    if (declaredRequiredNames.join("\n") !== expectedRequiredNames.join("\n")) {
      problems.push(
        `services.${service}.variables.requiredNames diverge do catalogo operacional: esperado ${JSON.stringify(expectedRequiredNames)}`,
      );
    }
    const observedNames = new Set(
      Array.isArray(variables?.names) ? variables.names : [],
    );
    const expectedMissingRequiredNames = expectedRequiredNames.filter(
      (name) => !observedNames.has(name),
    );
    const declaredMissingRequiredNames = Array.isArray(
      variables?.missingRequiredNames,
    )
      ? variables.missingRequiredNames
      : [];
    if (
      declaredMissingRequiredNames.join("\n") !==
      expectedMissingRequiredNames.join("\n")
    ) {
      problems.push(
        `services.${service}.variables.missingRequiredNames diverge dos nomes observados: esperado ${JSON.stringify(expectedMissingRequiredNames)}`,
      );
    }
  }

  for (const service of RELEASE_SERVICES) {
    const observed = inventory?.services?.[service];
    const rollback = manifest?.services?.[service]?.rollback;
    if (
      rollback?.strategy === "RETAIN" &&
      (rollback.targetRef !== null ||
        service !== "redpanda" ||
        !railwayRetainedServiceIsStable(observed))
    ) {
      problems.push(
        `services.${service}.rollback RETAIN diverge do inventario Railway`,
      );
    }
  }
  const expected = derivedPromotionBlockerCodes({
    manifest,
    inventory,
    sandboxProfile,
    candidateSha,
    scopeContext,
  });
  const declared = Array.isArray(manifest?.promotion?.blockerCodes)
    ? manifest.promotion.blockerCodes
    : [];
  if (declared.join("\n") !== expected.join("\n")) {
    problems.push(
      `promotion.blockerCodes diverge do estado derivado: esperado ${JSON.stringify(expected)}`,
    );
  }
  return problems;
}

/**
 * Resolve um alvo observado sem promover `previousSuccessfulDeployment` por
 * conveniencia. O targetRef do manifesto continua autoritativo. Um snapshot
 * pre-promocao so e executavel quando o deployment pode ser reimplantado, e
 * anterior tanto a captura quanto ao SHA candidato que sera promovido.
 */
export function railwayRollbackTargetProblems({
  inventory,
  service,
  targetRef,
  candidateSha = null,
}) {
  const problems = [];
  const observed = inventory?.services?.[service];
  if (!plainObject(observed)) return ["servico observado ausente"];
  if (observed.observationState !== "DEPLOYMENT_SUCCESS") {
    problems.push(`estado ${String(observed.observationState ?? "ausente")}`);
  }
  if (
    !["currentDeployment", "previousSuccessfulDeployment"].includes(targetRef)
  ) {
    problems.push("targetRef invalido");
    return problems;
  }
  const target = observed[targetRef];
  if (!plainObject(target)) return [...problems, "target nao observado"];
  if (target.canRedeploy !== true) problems.push("target nao redeployable");
  if (!["SUCCESS", "REMOVED"].includes(target.status)) {
    problems.push("status do target nao executavel");
  }
  if (
    !validIsoUtc(target.createdAt) ||
    !validIsoUtc(inventory?.capturedAt) ||
    Date.parse(target.createdAt) >= Date.parse(inventory.capturedAt)
  ) {
    problems.push("target nao e anterior a captura");
  }
  if (FULL_SHA.test(String(candidateSha ?? ""))) {
    if (target.gitSha === candidateSha) {
      problems.push("target aponta para o SHA candidato");
    }
  }
  return problems;
}

function byteSourceBuffer(source) {
  if (typeof source === "string") return Buffer.from(source, "utf8");
  if (!ArrayBuffer.isView(source)) return null;
  return Buffer.from(source.buffer, source.byteOffset, source.byteLength);
}

function validateInventoryCollection(value, problems) {
  if (!plainObject(value)) {
    problems.push("inventario Railway collection deve ser um objeto");
    return;
  }
  exactKeys(
    value,
    ["railwayCliVersion", "secretValuesPersisted", "variableProjection"],
    "inventario Railway collection",
    problems,
  );
  if (
    !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(
      String(value.railwayCliVersion ?? ""),
    )
  ) {
    problems.push("inventario Railway collection.railwayCliVersion e invalido");
  }
  if (
    value.secretValuesPersisted !== false ||
    value.variableProjection !== "NAMES_ONLY"
  ) {
    problems.push("inventario Railway collection viola a politica de secrets");
  }
}

function validateInventoryScope(label, value, problems) {
  if (!plainObject(value)) {
    problems.push(`inventario Railway ${label} deve ser um objeto`);
    return;
  }
  exactKeys(value, ["id", "name"], `inventario Railway ${label}`, problems);
  if (
    typeof value.name !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._ -]{0,127}$/u.test(value.name)
  ) {
    problems.push(`inventario Railway ${label}.name e obrigatorio`);
  }
  if (value.id !== null && !UUID.test(String(value.id))) {
    problems.push(`inventario Railway ${label}.id deve ser UUID ou null`);
  }
}

function validateInventoryServiceV2(service, value, inventory, problems) {
  if (!plainObject(value)) {
    problems.push(`inventario Railway services.${service} deve ser um objeto`);
    return;
  }
  exactKeys(
    value,
    [
      "activeDeploymentCount",
      "currentDeployment",
      "deploymentStatus",
      "domains",
      "environmentServiceInstanceId",
      "latestAttempt",
      "manifest",
      "observationState",
      "previousSuccessfulDeployment",
      "railwayServiceId",
      "railwayServiceName",
      "runtime",
      "source",
      "variables",
      "volumes",
    ],
    `inventario Railway services.${service}`,
    problems,
  );
  if (
    value.activeDeploymentCount !== null &&
    (!Number.isSafeInteger(value.activeDeploymentCount) ||
      value.activeDeploymentCount < 0)
  ) {
    problems.push(
      `inventario Railway services.${service}.activeDeploymentCount deve ser inteiro nao negativo ou null`,
    );
  }
  if (
    value.railwayServiceName !== null &&
    (typeof value.railwayServiceName !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._ -]{0,127}$/u.test(value.railwayServiceName))
  ) {
    problems.push(
      `inventario Railway services.${service}.railwayServiceName e invalido`,
    );
  }
  if (
    value.railwayServiceId !== null &&
    !UUID.test(String(value.railwayServiceId))
  ) {
    problems.push(
      `inventario Railway services.${service}.railwayServiceId deve ser UUID ou null`,
    );
  }
  if (
    value.environmentServiceInstanceId !== null &&
    !UUID.test(String(value.environmentServiceInstanceId))
  ) {
    problems.push(
      `inventario Railway services.${service}.environmentServiceInstanceId deve ser UUID ou null`,
    );
  }
  const state = value.observationState;
  if (
    ![
      "DEPLOYMENT_SUCCESS",
      "BUILD_ONLY",
      "NO_GIT_DEPLOYMENT",
      "ABSENT",
      "DEPLOYMENT_NOT_SUCCESSFUL",
    ].includes(state)
  ) {
    problems.push(
      `inventario Railway services.${service}.observationState e invalido`,
    );
  }
  if (
    value.deploymentStatus !== null &&
    !/^[A-Z][A-Z0-9_-]{0,63}$/u.test(String(value.deploymentStatus))
  ) {
    problems.push(
      `inventario Railway services.${service}.deploymentStatus e invalido`,
    );
  }
  validateNullableDeploymentRecord(
    `inventario Railway services.${service}.currentDeployment`,
    value.currentDeployment,
    problems,
  );
  validateNullableDeploymentRecord(
    `inventario Railway services.${service}.previousSuccessfulDeployment`,
    value.previousSuccessfulDeployment,
    problems,
  );
  validateLatestDeploymentAttempt(
    `inventario Railway services.${service}.latestAttempt`,
    value.latestAttempt,
    problems,
  );
  validateServiceSource(service, value.source, problems);
  validateRuntime(
    `inventario Railway services.${service}.runtime`,
    value.runtime,
    problems,
  );
  validateDomains(
    `inventario Railway services.${service}.domains`,
    value.domains,
    problems,
  );
  validateInventoryVolumes(
    value.volumes,
    `services.${service}.volumes`,
    problems,
  );
  validateServiceVariables(service, value.variables, problems);
  validateServiceManifest(service, value.manifest, problems);

  if (state === "ABSENT" && !serviceIsEmpty(value)) {
    problems.push(
      `inventario Railway services.${service} ABSENT deve permanecer vazio`,
    );
  }
  if (
    state === "NO_GIT_DEPLOYMENT" &&
    (value.currentDeployment !== null ||
      value.previousSuccessfulDeployment !== null)
  ) {
    problems.push(
      `inventario Railway services.${service} NO_GIT_DEPLOYMENT deve ter deployments null`,
    );
  }
  if (state === "DEPLOYMENT_SUCCESS") {
    if (!plainObject(value.currentDeployment)) {
      problems.push(
        `inventario Railway services.${service}.currentDeployment e obrigatorio`,
      );
    } else if (
      value.currentDeployment.status !== "SUCCESS" ||
      value.deploymentStatus !== "SUCCESS"
    ) {
      problems.push(
        `inventario Railway services.${service} DEPLOYMENT_SUCCESS exige status SUCCESS`,
      );
    }
  }
  validateLatestCurrentCoherence(service, value, problems);
  validateNoGitDeploymentCoherence(service, value, problems);
  validateDeploymentStatusCoherence(service, value, problems);
  validateDeploymentChronology(service, value, inventory.capturedAt, problems);
  if (inventory.state === "AUTHENTICATED_COMPLETE") {
    validateCompleteInventoryService(service, value, inventory, problems);
  }
}

function validateNullableDeploymentRecord(label, value, problems) {
  if (value === null) return;
  if (!plainObject(value)) {
    problems.push(`${label} deve ser um objeto`);
    return;
  }
  exactKeys(
    value,
    ["canRedeploy", "createdAt", "deploymentId", "gitSha", "status"],
    label,
    problems,
  );
  if (!UUID.test(String(value.deploymentId ?? ""))) {
    problems.push(`${label}.deploymentId deve ser UUID`);
  }
  if (!FULL_SHA.test(String(value.gitSha ?? ""))) {
    problems.push(`${label}.gitSha deve ser SHA completo`);
  }
  if (!validIsoUtc(value.createdAt)) {
    problems.push(`${label}.createdAt deve ser ISO UTC`);
  }
  if (!/^[A-Z][A-Z0-9_-]{0,63}$/u.test(String(value.status ?? ""))) {
    problems.push(`${label}.status e obrigatorio`);
  }
  if (![true, false, null].includes(value.canRedeploy)) {
    problems.push(`${label}.canRedeploy deve ser boolean ou null`);
  }
}

function parseBoundInventoryBytes(bytes) {
  if (!Buffer.isBuffer(bytes)) return null;
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
}

function candidateRequiredVariableNames(manifest) {
  const names = [];
  for (const source of [
    manifest?.betaProfile,
    manifest?.runtimePrerequisites,
  ]) {
    if (plainObject(source)) names.push(...Object.keys(source));
  }
  return [...new Set(names)].sort();
}

function canonicalRailwayBytes(value) {
  if (!plainObject(value)) return null;
  try {
    return Buffer.from(canonicalRailwayJson(value), "utf8");
  } catch {
    return null;
  }
}

function validIsoUtc(value) {
  const input = String(value ?? "");
  if (!ISO_UTC.test(input)) return false;
  const normalizedInput = input.includes(".")
    ? input
    : input.replace(/Z$/u, ".000Z");
  const parsed = new Date(input);
  return (
    !Number.isNaN(parsed.valueOf()) && parsed.toISOString() === normalizedInput
  );
}

function validateLatestDeploymentAttempt(label, value, problems) {
  if (value === null) return;
  if (!plainObject(value)) {
    problems.push(`${label} deve ser um objeto ou null`);
    return;
  }
  exactKeys(
    value,
    ["buildOnly", "createdAt", "deploymentId", "gitSha", "status"],
    label,
    problems,
  );
  if (value.deploymentId !== null && !UUID.test(String(value.deploymentId))) {
    problems.push(`${label}.deploymentId deve ser UUID ou null`);
  }
  if (value.gitSha !== null && !FULL_SHA.test(String(value.gitSha))) {
    problems.push(`${label}.gitSha deve ser SHA completo ou null`);
  }
  if (value.createdAt !== null && !validIsoUtc(value.createdAt)) {
    problems.push(`${label}.createdAt deve ser ISO UTC ou null`);
  }
  if (
    value.status !== null &&
    !/^[A-Z][A-Z0-9_-]{0,63}$/u.test(String(value.status))
  ) {
    problems.push(`${label}.status deve ser string ou null`);
  }
  if (typeof value.buildOnly !== "boolean") {
    problems.push(`${label}.buildOnly deve ser boolean`);
  }
}

function validateServiceSource(service, value, problems) {
  const label = `inventario Railway services.${service}.source`;
  if (!plainObject(value)) {
    problems.push(`${label} deve ser um objeto`);
    return;
  }
  exactKeys(
    value,
    ["branch", "configFile", "repository", "rootDirectory"],
    label,
    problems,
  );
  for (const key of ["branch", "configFile", "repository", "rootDirectory"]) {
    if (value[key] !== null && typeof value[key] !== "string") {
      problems.push(`${label}.${key} deve ser string ou null`);
    }
  }
}

function validateRuntime(label, value, problems) {
  if (!plainObject(value)) {
    problems.push(`${label} deve ser um objeto`);
    return;
  }
  exactKeys(
    value,
    [
      "cronSchedule",
      "drainingSeconds",
      "healthcheckPath",
      "healthcheckTimeout",
      "instances",
      "overlapSeconds",
      "plan",
      "regions",
      "replicas",
      "restartPolicyMaxRetries",
      "restartPolicyType",
      "runtime",
    ],
    label,
    problems,
  );
  for (const key of [
    "cronSchedule",
    "healthcheckPath",
    "plan",
    "restartPolicyType",
    "runtime",
  ]) {
    if (value[key] !== null && typeof value[key] !== "string") {
      problems.push(`${label}.${key} deve ser string ou null`);
    }
  }
  for (const key of [
    "drainingSeconds",
    "healthcheckTimeout",
    "overlapSeconds",
    "replicas",
    "restartPolicyMaxRetries",
  ]) {
    if (
      value[key] !== null &&
      (!Number.isSafeInteger(value[key]) || value[key] < 0)
    ) {
      problems.push(`${label}.${key} deve ser inteiro nao negativo ou null`);
    }
  }
  if (!Array.isArray(value.regions)) {
    problems.push(`${label}.regions deve ser array`);
  } else {
    for (const [index, region] of value.regions.entries()) {
      const item = `${label}.regions[${index}]`;
      if (!plainObject(region)) {
        problems.push(`${item} deve ser objeto`);
        continue;
      }
      exactKeys(region, ["region", "replicas"], item, problems);
      if (typeof region.region !== "string" || region.region.trim() === "") {
        problems.push(`${item}.region e obrigatorio`);
      }
      if (
        region.replicas !== null &&
        (!Number.isSafeInteger(region.replicas) || region.replicas < 0)
      ) {
        problems.push(`${item}.replicas e invalido`);
      }
    }
    validateSortedUniqueArray(
      `${label}.regions`,
      value.regions,
      (region) => String(region?.region ?? ""),
      (region) => String(region?.region ?? ""),
      problems,
    );
  }
  if (!Array.isArray(value.instances)) {
    problems.push(`${label}.instances deve ser array`);
  } else {
    for (const [index, instance] of value.instances.entries()) {
      const item = `${label}.instances[${index}]`;
      if (!plainObject(instance)) {
        problems.push(`${item} deve ser objeto`);
        continue;
      }
      exactKeys(instance, ["id", "status"], item, problems);
      if (instance.id !== null && !UUID.test(String(instance.id))) {
        problems.push(`${item}.id deve ser UUID ou null`);
      }
      if (instance.status !== null && typeof instance.status !== "string") {
        problems.push(`${item}.status deve ser string ou null`);
      }
    }
    validateSortedUniqueArray(
      `${label}.instances`,
      value.instances,
      (instance) =>
        `${String(instance?.id ?? "")}\0${String(instance?.status ?? "")}`,
      (instance) => String(instance?.id ?? ""),
      problems,
    );
  }
}

function runtimeIsHealthy(value, { cron = false } = {}) {
  if (!plainObject(value) || !Array.isArray(value.instances)) return false;
  const ids = value.instances.map((instance) => instance?.id);
  const allowedStatuses = cron
    ? new Set(["EXITED", "REMOVED", "RUNNING"])
    : new Set(["REMOVED", "RUNNING"]);
  if (
    ids.some((id) => !UUID.test(String(id ?? ""))) ||
    new Set(ids).size !== ids.length ||
    value.instances.some((instance) => !allowedStatuses.has(instance?.status))
  ) {
    return false;
  }
  const expected = value.replicas;
  const regions = Array.isArray(value.regions) ? value.regions : [];
  const regionalReplicas = regions.reduce(
    (total, region) =>
      total + (Number.isSafeInteger(region?.replicas) ? region.replicas : 0),
    0,
  );
  const servingCount = value.instances.filter(
    (instance) => instance?.status === "RUNNING",
  ).length;
  return (
    Number.isSafeInteger(expected) &&
    expected > 0 &&
    (regions.length === 0 || regionalReplicas === expected) &&
    (cron
      ? value.instances.length > 0 && [0, expected].includes(servingCount)
      : servingCount === expected)
  );
}

function validateDomains(label, value, problems) {
  if (!Array.isArray(value)) {
    problems.push(`${label} deve ser array`);
    return;
  }
  for (const [index, domain] of value.entries()) {
    const item = `${label}[${index}]`;
    if (!plainObject(domain)) {
      problems.push(`${item} deve ser objeto`);
      continue;
    }
    exactKeys(domain, ["domain", "id", "kind", "targetPort"], item, problems);
    if (!["CUSTOM", "RAILWAY"].includes(domain.kind)) {
      problems.push(`${item}.kind e invalido`);
    }
    if (
      domain.domain !== null &&
      !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(
        String(domain.domain),
      )
    ) {
      problems.push(`${item}.domain deve ser hostname ou null`);
    }
    if (domain.id !== null && !UUID.test(String(domain.id))) {
      problems.push(`${item}.id deve ser UUID ou null`);
    }
    if (
      domain.targetPort !== null &&
      (!Number.isSafeInteger(domain.targetPort) ||
        domain.targetPort < 1 ||
        domain.targetPort > 65_535)
    ) {
      problems.push(`${item}.targetPort e invalido`);
    }
  }
  validateSortedUniqueArray(
    label,
    value,
    (domain) =>
      `${String(domain?.kind ?? "")}\0${String(domain?.domain ?? "")}\0${String(domain?.id ?? "")}`,
    (domain) =>
      `${String(domain?.kind ?? "")}\0${String(domain?.domain ?? "")}`,
    problems,
  );
}

function validateInventoryVolumes(value, label, problems) {
  if (!Array.isArray(value)) {
    problems.push(`inventario Railway ${label} deve ser array`);
    return;
  }
  for (const [index, volume] of value.entries()) {
    const item = `inventario Railway ${label}[${index}]`;
    if (!plainObject(volume)) {
      problems.push(`${item} deve ser objeto`);
      continue;
    }
    exactKeys(
      volume,
      [
        "currentSizeMB",
        "id",
        "mountPath",
        "name",
        "pendingDeletion",
        "retained",
        "serviceName",
        "sizeMB",
        "state",
      ],
      item,
      problems,
    );
    if (volume.id !== null && !UUID.test(String(volume.id))) {
      problems.push(`${item}.id deve ser UUID ou null`);
    }
    for (const key of ["mountPath", "name", "serviceName", "state"]) {
      if (volume[key] !== null && typeof volume[key] !== "string") {
        problems.push(`${item}.${key} deve ser string ou null`);
      }
    }
    for (const key of ["currentSizeMB", "sizeMB"]) {
      if (
        volume[key] !== null &&
        (typeof volume[key] !== "number" ||
          !Number.isFinite(volume[key]) ||
          volume[key] < 0)
      ) {
        problems.push(`${item}.${key} deve ser numero nao negativo ou null`);
      }
    }
    if (typeof volume.pendingDeletion !== "boolean") {
      problems.push(`${item}.pendingDeletion deve ser boolean`);
    }
    if (typeof volume.retained !== "boolean") {
      problems.push(`${item}.retained deve ser boolean`);
    }
  }
  validateSortedUniqueArray(
    `inventario Railway ${label}`,
    value,
    (volume) =>
      `${String(volume?.serviceName ?? "")}\0${String(volume?.mountPath ?? "")}\0${String(volume?.id ?? "")}`,
    (volume) =>
      label === "volumes"
        ? `${String(volume?.serviceName ?? "")}\0${String(volume?.mountPath ?? "")}`
        : String(volume?.mountPath ?? ""),
    problems,
  );
}

function validateServiceVariables(service, value, problems) {
  const label = `inventario Railway services.${service}.variables`;
  if (!plainObject(value)) {
    problems.push(`${label} deve ser objeto`);
    return;
  }
  exactKeys(
    value,
    ["missingRequiredNames", "names", "requiredNames", "valuesPersisted"],
    label,
    problems,
  );
  for (const key of ["missingRequiredNames", "names", "requiredNames"]) {
    if (!sortedUniqueEnvironmentNames(value[key])) {
      problems.push(`${label}.${key} deve conter nomes unicos e ordenados`);
    }
  }
  if (value.valuesPersisted !== false) {
    problems.push(`${label}.valuesPersisted deve ser false`);
  }
  if (
    Array.isArray(value.names) &&
    Array.isArray(value.requiredNames) &&
    Array.isArray(value.missingRequiredNames)
  ) {
    const names = new Set(value.names);
    const expectedMissing = value.requiredNames.filter(
      (name) => !names.has(name),
    );
    if (expectedMissing.join("\n") !== value.missingRequiredNames.join("\n")) {
      problems.push(`${label}.missingRequiredNames diverge da projecao`);
    }
  }
}

function sortedUniqueEnvironmentNames(value) {
  return (
    Array.isArray(value) &&
    value.every((name) => /^[A-Z][A-Z0-9_]*$/u.test(String(name))) &&
    value.join("\n") === [...new Set(value)].sort().join("\n")
  );
}

function validateServiceManifest(service, value, problems) {
  const label = `inventario Railway services.${service}.manifest`;
  if (!plainObject(value)) {
    problems.push(`${label} deve ser objeto`);
    return;
  }
  exactKeys(
    value,
    ["deployedSha256", "drift", "effectiveDrift", "path", "repositorySha256"],
    label,
    problems,
  );
  if (
    value.path !== RAILWAY_RELEASE_SERVICE_DEFINITIONS[service]?.manifestPath
  ) {
    problems.push(`${label}.path diverge do manifesto canonico`);
  }
  if (!SHA256.test(String(value.repositorySha256 ?? ""))) {
    problems.push(`${label}.repositorySha256 e invalido`);
  }
  if (
    value.deployedSha256 !== null &&
    !SHA256.test(String(value.deployedSha256))
  ) {
    problems.push(`${label}.deployedSha256 deve ser sha256 ou null`);
  }
  for (const key of ["drift", "effectiveDrift"]) {
    if (!Array.isArray(value[key])) {
      problems.push(`${label}.${key} deve ser array`);
      continue;
    }
    for (const [index, drift] of value[key].entries()) {
      const item = `${label}.${key}[${index}]`;
      if (!plainObject(drift)) {
        problems.push(`${item} deve ser objeto`);
        continue;
      }
      exactKeys(drift, ["change", "path"], item, problems);
      if (
        ![
          "FIELD_MISSING",
          "LIVE_MANIFEST_MISSING",
          "UNEXPECTED_FIELD",
          "VALUE_CHANGED",
        ].includes(drift.change) ||
        typeof drift.path !== "string"
      ) {
        problems.push(`${item} e invalido`);
      }
    }
    validateSortedUniqueArray(
      `${label}.${key}`,
      value[key],
      (drift) => `${String(drift?.path ?? "")}\0${String(drift?.change ?? "")}`,
      (drift) => `${String(drift?.path ?? "")}\0${String(drift?.change ?? "")}`,
      problems,
    );
  }
}

function validateSortedUniqueArray(
  label,
  value,
  orderKey,
  semanticKey,
  problems,
) {
  if (!Array.isArray(value)) return;
  const order = value.map(orderKey);
  if (order.join("\n") !== [...order].sort().join("\n")) {
    problems.push(`${label} deve estar ordenado canonicamente`);
  }
  const identities = value.map(semanticKey);
  if (new Set(identities).size !== identities.length) {
    problems.push(`${label} nao pode conter duplicatas semanticas`);
  }
}

function validateDeploymentChronology(service, value, capturedAt, problems) {
  const latest = value.latestAttempt;
  const current = value.currentDeployment;
  const previous = value.previousSuccessfulDeployment;
  const captureMs = validIsoUtc(capturedAt) ? Date.parse(capturedAt) : null;
  for (const [name, deployment] of [
    ["latestAttempt", value.latestAttempt],
    ["currentDeployment", current],
    ["previousSuccessfulDeployment", previous],
  ]) {
    if (
      plainObject(deployment) &&
      captureMs !== null &&
      validIsoUtc(deployment.createdAt) &&
      Date.parse(deployment.createdAt) >= captureMs
    ) {
      problems.push(
        `inventario Railway services.${service}.${name} deve ser anterior a captura`,
      );
    }
  }
  if (plainObject(current) && plainObject(previous)) {
    if (current.deploymentId === previous.deploymentId) {
      problems.push(
        `inventario Railway services.${service} repete deployment atual como anterior`,
      );
    }
    if (
      validIsoUtc(current.createdAt) &&
      validIsoUtc(previous.createdAt) &&
      Date.parse(previous.createdAt) >= Date.parse(current.createdAt)
    ) {
      problems.push(
        `inventario Railway services.${service}.previousSuccessfulDeployment nao e anterior ao currentDeployment`,
      );
    }
  }
  if (
    plainObject(latest) &&
    plainObject(current) &&
    latest.deploymentId !== current.deploymentId &&
    validIsoUtc(latest.createdAt) &&
    validIsoUtc(current.createdAt) &&
    Date.parse(latest.createdAt) <= Date.parse(current.createdAt)
  ) {
    problems.push(
      `inventario Railway services.${service}.latestAttempt distinto deve ser estritamente posterior ao currentDeployment`,
    );
  }
}

function validateLatestCurrentCoherence(service, value, problems) {
  const latest = value.latestAttempt;
  const current = value.currentDeployment;
  if (
    !plainObject(latest) ||
    !plainObject(current) ||
    !UUID.test(String(latest.deploymentId ?? "")) ||
    latest.deploymentId !== current.deploymentId
  ) {
    return;
  }
  if (
    latest.gitSha !== current.gitSha ||
    latest.status !== current.status ||
    latest.createdAt !== current.createdAt ||
    (!Object.hasOwn(RAILWAY_CRON_SCHEDULES, service) &&
      latest.buildOnly !== (value.observationState === "BUILD_ONLY"))
  ) {
    problems.push(
      `inventario Railway services.${service}.latestAttempt igual ao currentDeployment exige id, gitSha, status e createdAt exatos e buildOnly coerente`,
    );
  }
}

function validateNoGitDeploymentCoherence(service, value, problems) {
  if (
    service !== "redpanda" ||
    value.observationState !== "NO_GIT_DEPLOYMENT" ||
    !plainObject(value.latestAttempt)
  ) {
    return;
  }
  if (
    value.latestAttempt.gitSha !== null ||
    value.latestAttempt.status !== "SUCCESS" ||
    value.deploymentStatus !== value.latestAttempt.status
  ) {
    problems.push(
      "inventario Railway services.redpanda NO_GIT_DEPLOYMENT exige latest SUCCESS, gitSha null e deploymentStatus coerente",
    );
  }
}

function validateDeploymentStatusCoherence(service, value, problems) {
  const expected = plainObject(value.currentDeployment)
    ? value.currentDeployment.status
    : plainObject(value.latestAttempt)
      ? value.latestAttempt.status
      : null;
  if (value.deploymentStatus !== expected) {
    problems.push(
      `inventario Railway services.${service}.deploymentStatus diverge do deployment observado`,
    );
  }
  if (
    ["BUILD_ONLY", "DEPLOYMENT_SUCCESS"].includes(value.observationState) &&
    expected !== "SUCCESS"
  ) {
    problems.push(
      `inventario Railway services.${service}.${value.observationState} exige deployment SUCCESS`,
    );
  }
  if (
    value.observationState === "DEPLOYMENT_NOT_SUCCESSFUL" &&
    (expected === null || expected === "SUCCESS")
  ) {
    problems.push(
      `inventario Railway services.${service}.DEPLOYMENT_NOT_SUCCESSFUL exige status terminal nao SUCCESS`,
    );
  }
}

function validateCompleteInventoryService(service, value, inventory, problems) {
  const label = `inventario Railway AUTHENTICATED_COMPLETE services.${service}`;
  if (
    !value.railwayServiceName ||
    !value.railwayServiceId ||
    !value.environmentServiceInstanceId
  ) {
    problems.push(`${label} exige identidade completa`);
  }
  validateCompleteLatestAttempt(service, value, problems);
  if (
    plainObject(value.previousSuccessfulDeployment) &&
    !["SUCCESS", "REMOVED"].includes(value.previousSuccessfulDeployment.status)
  ) {
    problems.push(
      `${label}.previousSuccessfulDeployment.status deve ser SUCCESS ou REMOVED`,
    );
  }
  if (service === "redpanda") {
    if (!railwayRetainedServiceIsStable(value)) {
      problems.push(`${label} RETAIN nao esta presente e estavel`);
    }
  } else if (
    value.observationState !== "DEPLOYMENT_SUCCESS" ||
    !plainObject(value.currentDeployment) ||
    !plainObject(value.previousSuccessfulDeployment) ||
    value.currentDeployment.status !== "SUCCESS" ||
    value.currentDeployment.canRedeploy !== true ||
    value.previousSuccessfulDeployment.canRedeploy !== true
  ) {
    problems.push(`${label} exige current e previous redeployable`);
  }
  if (
    value.observationState === "DEPLOYMENT_SUCCESS" &&
    value.currentDeployment?.gitSha !== inventory.expectedDeploymentSha
  ) {
    problems.push(
      `${label}.currentDeployment diverge de expectedDeploymentSha`,
    );
  }
  if (
    value.source?.repository !== "LuizDanielOliveira/MaWall" ||
    value.source?.branch !== "main" ||
    value.source?.rootDirectory !== "/restaurant-os" ||
    value.source?.configFile !==
      RAILWAY_RELEASE_SERVICE_DEFINITIONS[service]?.configFile
  ) {
    problems.push(`${label} exige source canonica`);
  }
  if (
    !value.runtime?.plan ||
    !value.runtime?.runtime ||
    !Number.isSafeInteger(value.runtime?.replicas) ||
    value.runtime.replicas < 1
  ) {
    problems.push(`${label} exige plano, runtime e replicas`);
  }
  const expectedCronSchedule = RAILWAY_CRON_SCHEDULES[service] ?? null;
  const cron = expectedCronSchedule !== null;
  if (value.runtime?.cronSchedule !== expectedCronSchedule) {
    problems.push(`${label} exige cronSchedule canonico`);
  }
  if (
    (cron && ![0, 1].includes(value.activeDeploymentCount)) ||
    (!cron && value.activeDeploymentCount !== 1)
  ) {
    problems.push(`${label} exige convergencia de deployment ativo`);
  }
  if (!runtimeIsHealthy(value.runtime, { cron })) {
    problems.push(`${label} exige instancias runtime saudaveis`);
  }
  if ((value.variables?.missingRequiredNames ?? []).length > 0) {
    problems.push(`${label} nao pode ter variavel obrigatoria ausente`);
  }
  if (
    (value.manifest?.drift ?? []).length > 0 ||
    (value.manifest?.effectiveDrift ?? []).length > 0 ||
    !SHA256.test(String(value.manifest?.deployedSha256 ?? "")) ||
    value.manifest?.deployedSha256 !== value.manifest?.repositorySha256
  ) {
    problems.push(`${label} exige manifesto implantado sem drift`);
  }
}

function validateCompleteLatestAttempt(service, value, problems) {
  const label = `inventario Railway AUTHENTICATED_COMPLETE services.${service}.latestAttempt`;
  const latest = value.latestAttempt;
  if (!plainObject(latest)) {
    problems.push(`${label} exige material completo`);
    return;
  }
  const noGitDeployment =
    service === "redpanda" && value.observationState === "NO_GIT_DEPLOYMENT";
  const cron = Object.hasOwn(RAILWAY_CRON_SCHEDULES, service);
  const sameAsCurrent =
    plainObject(value.currentDeployment) &&
    latest.deploymentId === value.currentDeployment.deploymentId;
  // A cron keeps its built artifact while idle and starts that same deployment
  // on schedule. Both observed buildOnly values are valid for this identity;
  // a separate/latest candidate and continuous services still require false.
  const buildOnlyCoherent =
    cron && sameAsCurrent
      ? typeof latest.buildOnly === "boolean"
      : latest.buildOnly === false;
  const hasMaterial =
    UUID.test(String(latest.deploymentId ?? "")) &&
    (noGitDeployment
      ? latest.gitSha === null
      : FULL_SHA.test(String(latest.gitSha ?? ""))) &&
    typeof latest.status === "string" &&
    latest.status.trim() !== "" &&
    validIsoUtc(latest.createdAt) &&
    buildOnlyCoherent;
  if (!hasMaterial) {
    problems.push(`${label} exige material completo e buildOnly canonico`);
  }

  const current = value.currentDeployment;
  if (plainObject(current) && latest.deploymentId === current.deploymentId) {
    return;
  }
  if (!["SKIPPED", "SUCCESS"].includes(latest.status)) {
    problems.push(`${label} distinto deve ter status SKIPPED ou SUCCESS`);
  }
}

function serviceIsEmpty(value) {
  return (
    value.activeDeploymentCount === null &&
    value.railwayServiceName === null &&
    value.railwayServiceId === null &&
    value.environmentServiceInstanceId === null &&
    value.deploymentStatus === null &&
    value.latestAttempt === null &&
    value.currentDeployment === null &&
    value.previousSuccessfulDeployment === null &&
    Object.values(value.source ?? {}).every((entry) => entry === null) &&
    (value.domains ?? []).length === 0 &&
    (value.volumes ?? []).length === 0
  );
}

export function railwayRetainedServiceIsStable(value) {
  if (!plainObject(value)) return false;
  const stableState = ["DEPLOYMENT_SUCCESS", "NO_GIT_DEPLOYMENT"].includes(
    value.observationState,
  );
  const deploymentStable =
    (value.observationState === "NO_GIT_DEPLOYMENT" &&
      value.deploymentStatus === "SUCCESS" &&
      UUID.test(String(value.latestAttempt?.deploymentId ?? "")) &&
      value.latestAttempt?.gitSha === null &&
      value.latestAttempt?.status === "SUCCESS" &&
      validIsoUtc(value.latestAttempt?.createdAt) &&
      value.latestAttempt?.buildOnly === false) ||
    (value.deploymentStatus === "SUCCESS" &&
      value.currentDeployment?.status === "SUCCESS");
  const readyVolumes = Array.isArray(value.volumes)
    ? value.volumes.filter(
        (volume) =>
          volume?.id &&
          volume.mountPath === "/var/lib/redpanda/data" &&
          volume.state === "READY" &&
          volume.pendingDeletion === false,
      )
    : [];
  return (
    stableState &&
    deploymentStable &&
    Boolean(value.railwayServiceId) &&
    Boolean(value.environmentServiceInstanceId) &&
    Boolean(value.runtime?.runtime) &&
    Number.isSafeInteger(value.runtime?.replicas) &&
    value.runtime.replicas > 0 &&
    value.activeDeploymentCount === 1 &&
    runtimeIsHealthy(value.runtime) &&
    readyVolumes.length === 1
  );
}

function validatePlatformServices(value, inventory, problems) {
  if (!Array.isArray(value)) {
    problems.push("inventario Railway platformServices deve ser array");
    return;
  }
  const serviceIds = new Set();
  for (const [index, service] of value.entries()) {
    const label = `inventario Railway platformServices[${index}]`;
    if (!plainObject(service)) {
      problems.push(`${label} deve ser objeto`);
      continue;
    }
    exactKeys(
      service,
      [
        "activeDeploymentCount",
        "deploymentStatus",
        "domains",
        "environmentServiceInstanceId",
        "latestDeployment",
        "railwayServiceId",
        "railwayServiceName",
        "runtime",
        "volumes",
      ],
      label,
      problems,
    );
    if (
      !Number.isSafeInteger(service.activeDeploymentCount) ||
      service.activeDeploymentCount < 0
    ) {
      problems.push(`${label}.activeDeploymentCount e invalido`);
    }
    for (const key of ["environmentServiceInstanceId", "railwayServiceId"]) {
      if (service[key] !== null && !UUID.test(String(service[key]))) {
        problems.push(`${label}.${key} deve ser UUID ou null`);
      }
    }
    if (service.railwayServiceId) {
      if (serviceIds.has(service.railwayServiceId)) {
        problems.push(`${label}.railwayServiceId duplicado`);
      }
      serviceIds.add(service.railwayServiceId);
    }
    if (
      service.railwayServiceName !== null &&
      (typeof service.railwayServiceName !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9._ -]{0,127}$/u.test(
          service.railwayServiceName,
        ))
    ) {
      problems.push(`${label}.railwayServiceName deve ser string ou null`);
    }
    if (
      service.deploymentStatus !== null &&
      !/^[A-Z][A-Z0-9_-]{0,63}$/u.test(String(service.deploymentStatus))
    ) {
      problems.push(`${label}.deploymentStatus deve ser string ou null`);
    }
    validatePlatformDeployment(
      `${label}.latestDeployment`,
      service.latestDeployment,
      inventory.capturedAt,
      problems,
    );
    validateRuntime(`${label}.runtime`, service.runtime, problems);
    validateDomains(`${label}.domains`, service.domains, problems);
    validateInventoryVolumes(
      service.volumes,
      `platformServices[${index}].volumes`,
      problems,
    );
  }
  validateSortedUniqueArray(
    "inventario Railway platformServices",
    value,
    (service) =>
      `${String(service?.railwayServiceName ?? "")}\0${String(service?.railwayServiceId ?? "")}`,
    (service) => String(service?.railwayServiceId ?? ""),
    problems,
  );
  if (inventory.state === "AUTHENTICATED_COMPLETE") {
    validatePlatformAuthority(
      value,
      /^postgres(?:-|$)/iu,
      "/var/lib/postgresql/data",
      "PostgreSQL",
      problems,
    );
    validatePlatformAuthority(
      value,
      /^redis(?:-|$)/iu,
      "/data",
      "Redis",
      problems,
    );
  }
}

function validatePlatformDeployment(label, value, capturedAt, problems) {
  if (value === null) return;
  if (!plainObject(value)) {
    problems.push(`${label} deve ser objeto ou null`);
    return;
  }
  exactKeys(value, ["createdAt", "deploymentId", "status"], label, problems);
  if (value.deploymentId !== null && !UUID.test(String(value.deploymentId))) {
    problems.push(`${label}.deploymentId deve ser UUID ou null`);
  }
  if (value.createdAt !== null && !validIsoUtc(value.createdAt)) {
    problems.push(`${label}.createdAt deve ser ISO UTC ou null`);
  } else if (
    validIsoUtc(value.createdAt) &&
    validIsoUtc(capturedAt) &&
    Date.parse(value.createdAt) >= Date.parse(capturedAt)
  ) {
    problems.push(`${label}.createdAt deve ser anterior a captura`);
  }
  if (value.status !== null && typeof value.status !== "string") {
    problems.push(`${label}.status deve ser string ou null`);
  }
}

function validatePlatformAuthority(
  services,
  pattern,
  mountPath,
  label,
  problems,
) {
  const matches = services.filter((service) =>
    pattern.test(String(service?.railwayServiceName ?? "")),
  );
  if (matches.length !== 1) {
    problems.push(
      `inventario Railway AUTHENTICATED_COMPLETE exige uma autoridade ${label}`,
    );
    return;
  }
  const service = matches[0];
  const readyVolumes = Array.isArray(service.volumes)
    ? service.volumes.filter(
        (volume) =>
          volume?.id &&
          volume.name &&
          volume.mountPath === mountPath &&
          volume.state === "READY" &&
          volume.pendingDeletion === false,
      )
    : [];
  if (
    !service.railwayServiceId ||
    !service.environmentServiceInstanceId ||
    service.deploymentStatus !== "SUCCESS" ||
    service.latestDeployment?.status !== "SUCCESS" ||
    !service.latestDeployment?.deploymentId ||
    !validIsoUtc(service.latestDeployment?.createdAt) ||
    !service.runtime?.runtime ||
    !Number.isSafeInteger(service.runtime?.replicas) ||
    service.runtime.replicas < 1 ||
    service.activeDeploymentCount !== 1 ||
    !runtimeIsHealthy(service.runtime) ||
    readyVolumes.length !== 1
  ) {
    problems.push(`inventario Railway autoridade ${label} esta incompleta`);
  }
}

function validateInventoryFindings(value, state, problems) {
  if (!Array.isArray(value)) {
    problems.push("inventario Railway findings deve ser array");
    return;
  }
  const rendered = [];
  for (const [index, finding] of value.entries()) {
    const label = `inventario Railway findings[${index}]`;
    if (!plainObject(finding)) {
      problems.push(`${label} deve ser objeto`);
      continue;
    }
    exactKeys(finding, ["code", "detail", "service"], label, problems);
    const detailKeys = inventoryFindingDetailKeys(finding.code);
    if (detailKeys === null) {
      problems.push(`${label}.code e desconhecido`);
    }
    if (typeof finding.service !== "string" || finding.service.length === 0) {
      problems.push(`${label}.service e obrigatorio`);
    }
    if (!plainObject(finding.detail)) {
      problems.push(`${label}.detail deve ser objeto`);
    } else if (detailKeys !== null) {
      exactKeys(finding.detail, detailKeys, `${label}.detail`, problems);
    }
    rendered.push(
      `${String(finding.code)}\u0000${String(finding.service)}\u0000${canonicalRailwayJson(finding.detail)}`,
    );
  }
  if (rendered.join("\n") !== [...rendered].sort().join("\n")) {
    problems.push("inventario Railway findings deve estar ordenado");
  }
  if (new Set(rendered).size !== rendered.length) {
    problems.push("inventario Railway findings nao pode conter duplicatas");
  }
  if (
    (state === "AUTHENTICATED_COMPLETE" && value.length !== 0) ||
    (state === "AUTHENTICATED_PARTIAL" && value.length === 0)
  ) {
    problems.push("inventario Railway state diverge de findings");
  }
}

function inventoryFindingDetailKeys(code) {
  if (
    [
      "CURRENT_DEPLOYMENT_UNPROVEN",
      "DEPLOYMENT_NOT_SUCCESSFUL",
      "ENVIRONMENT_ID_MISSING",
      "LATEST_DEPLOYMENT_BUILD_ONLY",
      "PROJECT_ID_MISSING",
      "REQUIRED_SERVICE_ABSENT",
      "ROLLBACK_DEPLOYMENT_UNPROVEN",
      "RUNTIME_ENGINE_MISSING",
      "RUNTIME_INSTANCE_COUNT_INVALID",
      "RUNTIME_INSTANCE_UNHEALTHY",
      "RUNTIME_PLAN_MISSING",
      "RUNTIME_REPLICAS_INVALID",
      "SERVICE_BUILD_ONLY",
      "SERVICE_ID_MISSING",
      "SERVICE_INSTANCE_ID_MISSING",
      "SERVICE_NAME_MISSING",
    ].includes(code)
  ) {
    return [];
  }
  if (code === "ACTIVE_DEPLOYMENT_COUNT_INVALID") return ["count"];
  if (["EFFECTIVE_MANIFEST_DRIFT", "MANIFEST_DRIFT"].includes(code)) {
    return ["count"];
  }
  if (code === "LATEST_DEPLOYMENT_NOT_SETTLED") return ["status"];
  if (code === "DEPLOYMENT_SHA_DIVERGES") {
    return ["actualSha", "expectedSha"];
  }
  if (code === "REQUIRED_VARIABLE_NAMES_MISSING") return ["names"];
  if (code === "REQUIRED_VOLUME_MISSING") return ["mountPath"];
  if (code === "VOLUME_RETAINED_WITHOUT_OWNER") return ["name", "volumeId"];
  if (code === "CRON_SCHEDULE_INVALID") return ["actual", "expected"];
  if (
    [
      "CONFIG_FILE_DIVERGES",
      "ROOT_DIRECTORY_DIVERGES",
      "SOURCE_BRANCH_DIVERGES",
      "SOURCE_REPOSITORY_DIVERGES",
    ].includes(code)
  ) {
    return ["actual", "expected"];
  }
  if (
    [
      "CURRENT_DEPLOYMENT_NOT_REDEPLOYABLE",
      "ROLLBACK_DEPLOYMENT_NOT_REDEPLOYABLE",
    ].includes(code)
  ) {
    return ["deploymentId", "status"];
  }
  if (
    ["POSTGRES_AUTHORITY_AMBIGUOUS", "REDIS_AUTHORITY_AMBIGUOUS"].includes(code)
  ) {
    return ["serviceIds"];
  }
  if (
    ["POSTGRES_AUTHORITY_INCOMPLETE", "REDIS_AUTHORITY_INCOMPLETE"].includes(
      code,
    )
  ) {
    return ["environmentServiceInstanceId", "missing", "serviceId"];
  }
  return null;
}

function validateInventoryVolumeBindings(inventory, problems) {
  if (!Array.isArray(inventory?.volumes)) return;
  const byId = new Map();
  for (const [index, volume] of inventory.volumes.entries()) {
    if (!volume?.id) {
      problems.push(
        `inventario Railway volumes[${index}] sem id nao pode provar owner`,
      );
      continue;
    }
    if (byId.has(volume.id)) {
      problems.push(`inventario Railway volume duplicado: ${volume.id}`);
    }
    byId.set(volume.id, volume);
  }
  const nestedOwnersById = new Map();
  const nested = [
    ...(plainObject(inventory.services)
      ? Object.entries(inventory.services).map(([name, service]) => [
          `services.${name}`,
          service,
        ])
      : []),
    ...(Array.isArray(inventory.platformServices)
      ? inventory.platformServices.map((service, index) => [
          `platformServices[${index}]`,
          service,
        ])
      : []),
  ];
  for (const [label, service] of nested) {
    for (const volume of Array.isArray(service?.volumes)
      ? service.volumes
      : []) {
      if (volume?.id) {
        const owners = nestedOwnersById.get(volume.id) ?? [];
        owners.push(label);
        nestedOwnersById.set(volume.id, owners);
      }
      if (!volume?.id || !byId.has(volume.id)) {
        problems.push(
          `inventario Railway ${label} referencia volume nao global`,
        );
      } else if (
        canonicalRailwayJson(byId.get(volume.id)) !==
        canonicalRailwayJson(volume)
      ) {
        problems.push(`inventario Railway ${label} diverge do volume global`);
      }
      if (
        plainObject(volume) &&
        volume.serviceName !== service?.railwayServiceName
      ) {
        problems.push(
          `inventario Railway ${label} volume ${String(volume.id ?? "sem-id")} serviceName diverge do owner`,
        );
      }
    }
  }
  for (const id of byId.keys()) {
    const owners = nestedOwnersById.get(id) ?? [];
    // Volume retido por decisao do dono (declarado no proprio snapshot) e a
    // UNICA excecao ao espelho global<->owner: ele existe sem dono de
    // proposito e precisa aparecer como finding, nunca sumir da contagem.
    const retained = byId.get(id)?.retained === true;
    if (retained && owners.length !== 0) {
      problems.push(
        `inventario Railway volume global ${id} declarado retido nao pode ter owner aninhado; encontrado ${owners.length}`,
      );
    } else if (!retained && owners.length !== 1) {
      problems.push(
        `inventario Railway volume global ${id} exige exatamente um owner aninhado; encontrado ${owners.length}`,
      );
    }
  }
  if (
    inventory.state === "AUTHENTICATED_COMPLETE" &&
    inventory.volumes.some((volume) => !volume?.id)
  ) {
    problems.push(
      "inventario Railway AUTHENTICATED_COMPLETE exige IDs de volume",
    );
  }
}

/**
 * Liga o snapshot aos nomes que o backend realmente trata como kill switches.
 * A fonte TypeScript e lida no proprio SHA candidato; regex ancora em duas
 * colunas para capturar apenas as propriedades de primeiro nivel do objeto.
 */
export function canonicalCapabilityKeyProblems({ source, manifestProfile }) {
  const block = String(source ?? "").match(
    /export const RELEASE_CAPABILITY_DEFINITIONS\s*=\s*\{([\s\S]*?)^\}\s+as const;/mu,
  )?.[1];
  if (!block) {
    return ["catalogo RELEASE_CAPABILITY_DEFINITIONS nao foi encontrado"];
  }
  const sourceKeys = [...block.matchAll(/^  ([A-Z][A-Z0-9_]+):/gmu)].map(
    (match) => match[1],
  );
  const manifestKeys = plainObject(manifestProfile)
    ? Object.keys(manifestProfile)
    : [];
  if (
    [...sourceKeys].sort().join("\n") !== [...manifestKeys].sort().join("\n")
  ) {
    return [
      `flags do manifesto ${JSON.stringify(manifestKeys.sort())} divergem do catalogo canonico ${JSON.stringify(sourceKeys.sort())}`,
    ];
  }
  return [];
}

/**
 * Inspeciona apenas migrations que entraram na janela base..candidate. O
 * parser e o mesmo do ensaio de rollback, inclusive a quebra de ALTER TABLE
 * multiacao que ja encontrou inversos pela metade no corpus real.
 *
 * O resultado nunca carrega SQL cru: evidence de release nao e lugar para
 * dados literais de backfill ou comentarios acidentalmente sensiveis.
 */
export function migrationPolicyFindings(files, convergenceContext) {
  const findings = [];
  const exceptions = [
    ...REVIEWED_BETA_MIGRATION_EXCEPTIONS,
    ...convergenceExceptions(convergenceContext),
  ];
  for (const file of files) {
    const migrationSha256 = createHash("sha256")
      .update(file.sql.replace(/\r\n/gu, "\n"), "utf8")
      .digest("hex");
    const entries = splitSqlStatements(file.sql)
      .flatMap((statement) => alterTableActions(statement) ?? [statement])
      .map(classifyStatement);
    for (const entry of entries) {
      if (!blocksBetaMigration(entry)) continue;
      const statementSha256 = createHash("sha256")
        .update(entry.statement, "utf8")
        .digest("hex");
      if (
        exceptions.some(
          (exception) =>
            exception.path === file.path &&
            exception.rule === entry.rule &&
            exception.statementSha256 === statementSha256 &&
            (!exception.migrationSha256 ||
              exception.migrationSha256 === migrationSha256),
        )
      ) {
        continue;
      }
      findings.push({
        path: file.path,
        rule: entry.rule,
        statementSha256,
        reason: migrationFindingReason(entry),
      });
    }
  }
  return findings;
}

export function migrationHistoryProblems(nameStatusOutput) {
  return String(nameStatusOutput ?? "")
    .split(/\r?\n/u)
    .filter(Boolean)
    .map(
      (line) => `migration historica alterada, removida ou renomeada: ${line}`,
    );
}

export function strictVersionIdentityProblems(
  manifest,
  { expectedService, expectedCommit },
) {
  const problems = versionManifestProblems(manifest, { expectedService });
  if (!plainObject(manifest)) return problems;
  if (manifest.commit === null || manifest.commit === undefined) {
    problems.push("commit nulo e proibido em release candidate strict");
  } else if (manifest.commit !== expectedCommit) {
    problems.push(
      `commit ${JSON.stringify(manifest.commit)} diverge do candidate SHA ${expectedCommit}`,
    );
  }
  return [...new Set(problems)];
}

/** Defesa em profundidade. O evidence usa campos curados, e esta funcao ainda
 * redige qualquer mensagem de erro antes de persisti-la. */
export function sanitizeEvidenceText(value) {
  return String(value ?? "")
    .replace(
      /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/giu,
      "$1[REDACTED]@",
    )
    .replace(
      /\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|DATABASE_URL)[A-Z0-9_]*)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s]+)/giu,
      "$1=[REDACTED]",
    )
    .replace(
      /\b(?:sk|tk)\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/gu,
      "[REDACTED_TOKEN]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~-]{12,}/giu, "Bearer [REDACTED]")
    .slice(0, 500);
}

export async function writeJsonAtomic(target, value) {
  const directory = dirname(target);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = `${directory}/.${basename(target)}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporary, target);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

function validateService(service, value, problems) {
  if (!plainObject(value)) {
    problems.push(`services.${service} deve ser um objeto`);
    return;
  }
  exactKeys(value, ["platform", "rollback"], `services.${service}`, problems);
  if (value.platform !== "railway") {
    problems.push(`services.${service}.platform deve ser "railway"`);
  }
  if (!plainObject(value.rollback)) {
    problems.push(`services.${service}.rollback deve ser um objeto`);
    return;
  }
  exactKeys(
    value.rollback,
    ["strategy", "targetRef"],
    `services.${service}.rollback`,
    problems,
  );
  if (value.rollback.strategy === "RETAIN") {
    if (service !== "redpanda" || value.rollback.targetRef !== null) {
      problems.push(
        `services.${service}.rollback RETAIN so e valido para redpanda com targetRef null`,
      );
    }
  } else if (value.rollback.strategy === "REDEPLOY_OBSERVED_DEPLOYMENT") {
    if (
      !["currentDeployment", "previousSuccessfulDeployment"].includes(
        value.rollback.targetRef,
      )
    ) {
      problems.push(
        `services.${service}.rollback.targetRef deve referenciar deployment observado`,
      );
    }
  } else {
    problems.push(`services.${service}.rollback.strategy e invalida`);
  }
}

function blocksBetaMigration(entry) {
  const definitelyBlocked = new Set([
    "alter-column-type",
    "alter-type-add-value",
    "do-block",
    "drop-column",
    "drop-constraint",
    "drop-default",
    "drop-index",
    "drop-routine",
    "drop-table",
    "function-or-procedure",
    "rename",
    "desconhecido",
  ]);
  if (definitelyBlocked.has(entry.rule)) return true;
  if (entry.rule === "data-write") return true;
  return /^DROP\b|\bDROP\s+(?:COLUMN|CONSTRAINT|DEFAULT|NOT\s+NULL)\b/iu.test(
    entry.statement,
  );
}

function migrationFindingReason(entry) {
  if (
    ["do-block", "function-or-procedure", "desconhecido"].includes(entry.rule)
  ) {
    return "efeito nao demonstravelmente aditivo; revisao explicita obrigatoria";
  }
  if (entry.rule === "data-write") {
    return "escrita de dados exige excecao exata e revisada no candidato beta";
  }
  return "operacao destrutiva, irreversivel ou incompativel com N-1";
}

function normalizeGitPath(value) {
  return String(value).replaceAll("\\", "/");
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, expected, label, problems) {
  const actual = plainObject(value) ? Object.keys(value).sort() : [];
  const wanted = [...expected].sort();
  if (actual.join("\n") !== wanted.join("\n")) {
    problems.push(
      `${label} tem chaves ${JSON.stringify(actual)}; esperado exatamente ${JSON.stringify(wanted)}`,
    );
  }
}
