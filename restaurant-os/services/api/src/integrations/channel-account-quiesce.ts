import type { TenantLifecycleStatus } from '@prisma/client';
import { storeAccountBlock } from '../public-store/store-account-gate';
import type { TenantAccountState } from '../tenants/tenant-account-state';

/**
 * OS DOIS ITENS QUE `channel-account-gate.ts` DEIXOU DECLARADOS POR ESCRITO.
 *
 * O portao de conta do canal recusa a VENDA de um pedido que chega para uma
 * conta cortada pela plataforma, e o proprio comentario da pendencia CRITICAL
 * que ele grava nomeia o que ficava faltando: "ou a plataforma reabre a conta,
 * ou alguem precisa fechar a loja no parceiro para que o pedido pare de
 * chegar". Sao dois buracos, e eles moram no mesmo territorio:
 *
 *   (A) O PEDIDO CONTINUA CHEGANDO. Recusar protege o sistema e nao protege o
 *       consumidor: ele segue pedindo, no iFood, de uma loja que nao vai
 *       atender. A unica acao que faz o pedido PARAR de chegar e fechar a loja
 *       no parceiro (interrupcao / estado do merchant).
 *
 *   (B) A CONTA CORTADA CONTINUA CUSTANDO. `enqueueDueConnections` enfileira um
 *       polling a cada 30 s para TODA conexao ACTIVE/DEGRADED, sem olhar
 *       `lifecycleStatus`. O orcamento de requisicoes do iFood e do APLICATIVO
 *       (Client ID), compartilhado por todos os clientes da plataforma: um
 *       cliente suspenso gastava 2.880 chamadas/dia do orcamento dos outros.
 *
 * A MEDIDA QUE ABRE ESTE ARQUIVO, em 30/08/2026:
 * `grep -rn "lifecycleStatus|tenantAccountState|storeAccountBlock"
 *  services/api/src/integrations services/api/src/webhooks` devolvia APENAS as
 * linhas do proprio `channel-account-gate.ts`. A corrida de polling era —
 * inteira — cega ao estado da conta.
 *
 * ---------------------------------------------------------------------------
 * (B) POR QUE NAO BASTA RECUSAR, E POR QUE A RECUSA NAO PODE LANCAR.
 * ---------------------------------------------------------------------------
 *
 * A frente anterior explicou por que nao fechou este item: a porta de entrada
 * da execucao (`executeClaimed`) reage a recusa LANCANDO — e o `catch` dela
 * marca o run como FAILED (a excecao de contrato nao e `retryable`) e rebaixa a
 * conexao para DEGRADED com `lastErrorCode`. Ou seja: a conta suspensa viraria
 * um incidente por ciclo, a cada 30 s, para sempre.
 *
 * Este arquivo e o estado que faltava. "Pausada por conta" nao e "falhou": a
 * decisao acontece ANTES de existir execucao — no enfileiramento — entao nao ha
 * run para marcar, nao ha conexao para rebaixar e nao ha uma unica chamada ao
 * parceiro. Zero requisicao gasta e zero linha vermelha inventada.
 *
 * ---------------------------------------------------------------------------
 * (B) O QUE A QUIESCENCIA NAO PODE FAZER: ABANDONAR O QUE JA TEM DINHEIRO.
 * ---------------------------------------------------------------------------
 *
 * "Recusa o NOVO, nunca abandona o que ja existe" e a lei da casa, e aqui ela
 * tem um custo concreto e medido: o POLLING E O CANAL POR ONDE CHEGAM OS
 * EVENTOS TERMINAIS dos pedidos que JA foram materializados. `CAN` cancela a
 * conta e devolve o insumo, `CON` conclui, `CFM` promove o DRAFT. O cabecalho
 * do portao promete exatamente isso: "O PEDIDO JA MATERIALIZADO SEGUE VIVO.
 * Status terminal, CAN do parceiro, liquidacao de conta, devolucao de estoque,
 * disputa e conciliacao financeira continuam sendo aplicados."
 *
 * Parar de polar uma conexao com pedido em voo quebraria essa promessa em
 * silencio: a conta ficaria aberta, o insumo nao voltaria e o estorno nunca
 * abriria. Por isso a decisao tem TRES saidas, e nao duas:
 *
 *   POLL     conta saudavel. Nada muda.
 *   DRAIN    conta cortada, mas AINDA HA PEDIDO VIVO nesta conexao. O polling
 *            continua, com o custo assumido, ate o ultimo terminar. O portao de
 *            conta ja impede que qualquer pedido NOVO vire venda.
 *   QUIESCE  conta cortada e nada em voo. O polling para. Custo zero.
 *
 * A quiescencia e o ESTADO ESTAVEL para o qual o DRAIN converge sozinho: cada
 * pedido que chega ao terminal aproxima a conexao do silencio, sem ninguem
 * decidir nada de novo.
 *
 * ---------------------------------------------------------------------------
 * (B) O EFEITO MEDIDO SOBRE A POLITICA DE USO INDEVIDO.
 * ---------------------------------------------------------------------------
 *
 * `ifood-misuse-metrics.ts` mede o que o parceiro pune, e a unidade e o
 * APLICATIVO. Parar de chamar:
 *
 *   TAXA DE ERRO  nao produz UM status novo. As amostras da conexao silenciada
 *                 saem do numerador E do denominador juntas. A aritmetica tem
 *                 um efeito de segunda ordem que precisa ser dito em voz alta:
 *                 remover uma conexao mais SAUDAVEL que a media eleva a taxa
 *                 agregada do aplicativo sem nenhum erro novo (2 conexoes de
 *                 2.880 chamadas, 20 erros em uma: 0,35% -> 0,69%). O piso
 *                 `minRequestsForErrorRate: 20` e a faixa de aviso em 70% do
 *                 limite existem exatamente para que isso apareca como aviso
 *                 muito antes de virar infracao.
 *   ACK           intocado. Evento nao recebido nao entra no denominador; a
 *                 conexao em DRAIN continua polando E confirmando como sempre.
 *                 Em nenhum momento um evento RECEBIDO deixa de ser ackado —
 *                 que e o unico jeito de derrubar o ratio.
 *   POLLING_TOO_FAST  impossivel piorar: o intervalo so cresce.
 *   INACTIVITY    e a UNICA contrapartida, e ela e nossa, nao do parceiro. Uma
 *                 conexao quiescente vai acender `INACTIVITY_NEAR` (60 dias) e
 *                 depois `INACTIVITY` (90) no retrato POR CONEXAO. Isso e a
 *                 verdade, e nao um falso positivo: aquela loja esta parada
 *                 mesmo. No retrato por APLICACAO — a unidade que o iFood pune
 *                 — o `lastActivityAtMs` e o da UNIAO das conexoes, entao
 *                 qualquer outra loja viva do mesmo Client ID mantem o
 *                 aplicativo ativo.
 *
 * ---------------------------------------------------------------------------
 * (A) FECHAR A LOJA E UMA ACAO PARA FORA, SOBRE A RECEITA DE OUTRA PESSOA.
 * ---------------------------------------------------------------------------
 *
 * PRIMEIRO: PARAR DE POLAR NAO E O INSTRUMENTO. Seria comodo dizer que a
 * quiescencia ja fecha a loja — o comentario de `enqueueDueConnections` afirma
 * que "a loja SAI DO AR" quando o polling para, porque o parceiro condiciona o
 * status online a um polling em no maximo 30 s. Mas o MESMO arquivo desmente a
 * generalizacao: `pollingIntervalSecondsFor` estica a cadencia para 120 s numa
 * conexao que declarou `ifoodEventDelivery = 'WEBHOOK'` e a loja continua no
 * ar, porque ali o estado online nao depende do nosso polling. Numa conexao
 * dessas o pedido continua CHEGANDO por webhook depois da quiescencia. Fechar a
 * loja precisa de um instrumento proprio: a INTERRUPCAO.
 *
 * SEGUNDO: A INTERRUPCAO NAO E UM ATO PERMANENTE. O teto do parceiro e de 7
 * dias (`INTERRUPTION_MAX_MINUTES = 10_080` em `channel-merchant.service.ts`).
 * Uma conta pode ficar suspensa por meses, entao "fechar a loja" e, na pratica,
 * RENOVAR uma pausa — uma escrita recorrente num endpoint que a politica MEDE
 * (`interruptions`, limite de 2% de erro). E o `POST` responde 409 quando
 * sobrepoe uma pausa existente, o que e um 4xx que conta contra o aplicativo
 * INTEIRO. Um laco automatico que insiste e exatamente a punicao coletiva que a
 * proibicao (2) do portao de conta existe para impedir.
 *
 * ---------------------------------------------------------------------------
 * (A) AUTOMATICO OU SOB COMANDO? A DECISAO, E AS CINCO MEDICOES QUE A SUSTENTAM.
 * ---------------------------------------------------------------------------
 *
 * A decisao e OFERECER, e o automatico nasce DESLIGADO atras de
 * `CHANNEL_ACCOUNT_AUTO_CLOSE_STORE`. Nao por gosto — por cinco precedentes
 * medidos no proprio repositorio, todos apontando para o mesmo lado:
 *
 *  1. `pollingIntervalSecondsFor`: "O recuo e EXPLICITO, nunca automatico (...)
 *     Esticar a cadencia sozinho (...) trocaria um risco de POLITICA por um
 *     risco de RECEITA. Uma indisponibilidade de vitrine e pior que uma leitura
 *     a mais, e a troca precisa ser uma decisao de quem opera a loja."
 *  2. `ProviderCommandType.REQUEST_DRIVER`: nao passa pelo diario "porque
 *     retentativa automatica de 'chamar entregador' pode alocar um segundo
 *     motoboy" — comando com consequencia no mundo real nao ganha laco.
 *  3. `ProviderCommandType.REPORT_GOING_TO_ORIGIN`: "SEM GATILHO AUTOMATICO, e
 *     a ausencia e deliberada". O valor existe, suportado, para ser emitido
 *     deliberadamente. E o formato exato de "mecanismo pronto e desligado".
 *  4. `TenantLifecycleService`: toda mutacao da plataforma sobre a conta de um
 *     cliente exige `SuperAdminGuard` + `StepUpGuard` + confirmacao literal
 *     derivada do alvo + motivo escrito de 10 a 500 caracteres + auditoria na
 *     mesma transacao. O `force` do degrau 1 nao ignora o trabalho vivo: ele o
 *     REGISTRA. Nenhum degrau dessa escada acontece sozinho.
 *  5. `channel-account-gate.ts`, proibicao (2): "ELE NAO ENFILEIRA CANCELAMENTO
 *     NO PARCEIRO". O portao ja recusou, por escrito, comandar o parceiro por
 *     conta propria.
 *
 * ENTAO O QUE ACONTECE POR PADRAO. Enquanto a conta estiver cortada e a loja
 * nao tiver sido fechada por nos, cada varredura RENOVA uma pendencia de
 * conexao (`CHANNEL_STORE_STILL_OPEN`, CRITICAL) com o estado da conta e o
 * motivo de nao ter agido. E a acao oferecida, e e tambem o registro de que ela
 * NAO foi usada — `firstSeenAt` diz desde quando, `lastSeenAt` diz que continua
 * verdade agora.
 *
 * ---------------------------------------------------------------------------
 * (A) A LOJA E DO OPERADOR: TRES REGRAS PARA NAO BRIGAR COM ELE.
 * ---------------------------------------------------------------------------
 *
 *  1. SO MEXEMOS NA PAUSA QUE NOS CRIAMOS, pelo id que gravamos. Pausa criada
 *     pelo operador, e pausa aplicada pelo proprio parceiro como penalidade
 *     (`reopenable: false` em `MerchantInterruption`, que nem reabre por API),
 *     nunca sao tocadas.
 *  2. FECHAMOS UMA VEZ, E NAO RE-FECHAMOS DENTRO DA JANELA. Se o operador (ou o
 *     suporte do parceiro) remover a nossa pausa, o plano volta a ser `NONE`
 *     ate a janela de 7 dias que gravamos terminar. Sem esta regra existiria um
 *     laco de `POST /interruptions` contra um `DELETE` humano — escrita
 *     recorrente num endpoint medido, que e o risco (2) acima.
 *  3. NUNCA PERGUNTAMOS AO PARCEIRO SE A LOJA ESTA ABERTA. `merchant-status` e
 *     medido com limite de 1% e a resposta nao mudaria a decisao: o que sabemos
 *     e que a conta esta cortada e que nao fechamos a loja. Sondar por isso
 *     gastaria orcamento de todos para confirmar o que ja esta gravado aqui.
 *
 * E A VOLTA E OBRIGATORIA. Um caminho de ida sem volta seria pior que o buraco
 * atual: `SUSPENDED` e reversivel com um clique (`TenantLifecycleService.resume`),
 * e uma loja que ficasse fechada depois da reativacao seria receita perdida por
 * causa de uma decisao NOSSA. Por isso o plano tem `REOPEN`, e ele nao depende
 * da chave: quem fechou tem que saber reabrir, esteja o automatico ligado ou
 * nao.
 */

/**
 * Tipo da pendencia de CONEXAO (nao de pedido) que oferece o fechamento.
 *
 * Vocabulario proprio, como o de `CHANNEL_ACCOUNT_BLOCKED_ISSUE`: aquele diz
 * "este pedido nao virou venda" e este diz "esta loja continua aceitando
 * pedidos que nao viraremos venda". Sao acoes diferentes — o primeiro nao tem
 * conserto dentro do restaurante, o segundo tem UM clique de conserto na
 * plataforma.
 */
export const CHANNEL_STORE_STILL_OPEN_ISSUE = 'CHANNEL_STORE_STILL_OPEN';

/**
 * Tipo da pendencia que REGISTRA a pausa criada por nos.
 *
 * Ela e o unico lugar onde mora o id da interrupcao, e e por isso que ela e uma
 * pendencia e nao um log: sem esse id nao ha reabertura possivel, e a regra (1)
 * acima — so mexer no que criamos — deixaria de ter como ser cumprida. Fica
 * OPEN enquanto a pausa e nossa e vira RESOLVED quando a removemos.
 */
export const CHANNEL_STORE_CLOSED_ISSUE = 'CHANNEL_STORE_CLOSED_BY_PLATFORM';

/** A chave do dono. Ver a secao "AUTOMATICO OU SOB COMANDO?" do cabecalho. */
export const CHANNEL_STORE_AUTO_CLOSE_ENV = 'CHANNEL_ACCOUNT_AUTO_CLOSE_STORE';

/**
 * Duracao da pausa, em minutos: 7 dias, que e o TETO do parceiro
 * (`INTERRUPTION_MAX_MINUTES` em `channel-merchant.service.ts`, privado de la).
 *
 * O teto, e nao um numero menor, por aritmetica de politica: a janela maxima e
 * a que produz MENOS escritas no endpoint medido `interruptions` para cobrir o
 * mesmo periodo de suspensao. Uma pausa de 24 h custaria sete vezes mais
 * chamadas do orcamento compartilhado para o mesmo efeito.
 */
export const CHANNEL_STORE_CLOSURE_MINUTES = 10_080;

/**
 * O motivo que o operador do restaurante le no Portal do Parceiro.
 *
 * Ele NAO diz "conta suspensa": a situacao comercial de um cliente nosso nao e
 * assunto do marketplace, e este texto fica visivel no painel do iFood. E a
 * mesma proibicao (3) do portao de conta, aplicada a um campo de texto livre.
 */
export const CHANNEL_STORE_CLOSURE_DESCRIPTION =
  'Loja indisponivel temporariamente.';

/** Veredito do enfileiramento. Ver as tres saidas no cabecalho. */
export type ChannelPollingVerdict =
  | { action: 'POLL' }
  | {
      action: 'DRAIN';
      accountState: TenantAccountState | null;
      /** Pedidos ja materializados que ainda esperam terminal do parceiro. */
      inFlight: number;
    }
  | { action: 'QUIESCE'; accountState: TenantAccountState | null };

/** A conta desta conexao esta cortada pela plataforma? */
export type ChannelAccountBlocked = {
  /** `null` so quando nao ha linha de `Tenant` — impossivel sem FK quebrada. */
  accountState: TenantAccountState | null;
};

/**
 * O eixo administrativo, com UMA diferenca deliberada em relacao ao portao.
 *
 * A REGRA — quais degraus fecham a conta — continua inteira em
 * `storeAccountBlock`, importado e nunca copiado: um degrau novo no enum fecha
 * este caminho sozinho, como fecha o do storefront e o do canal.
 *
 * O QUE MUDA E O DESCONHECIDO, e a assimetria e medida, nao estilistica. No
 * storefront `storeAccountBlock(null)` falha FECHADO, e o custo daquele
 * fail-closed e recusar um pedido. Aqui o custo seria PARAR DE POLAR uma loja
 * saudavel — e a leitura que alimenta esta funcao nao e um `findUnique` pelo id
 * exato da requisicao, e sim um mapa montado a partir de um `findMany` em lote
 * para a frota inteira. Um erro de montagem desse mapa (chave trocada, lote
 * truncado) devolveria "desconhecido" para TODOS os tenants de uma vez e
 * tiraria a frota inteira do ar em silencio, sem uma linha de erro.
 *
 * Por isso `undefined` — "esta conexao nao foi resolvida no lote" — vale POLL. E
 * a decisao sobre o desconhecido, tomada aqui e so aqui; ela nao contradiz o
 * mapa de degraus bloqueantes porque nao fala sobre nenhum degrau.
 *
 * O EIXO COMERCIAL NAO ENTRA NESTA DECISAO, e a ausencia e deliberada. Ele ja
 * tem dois donos na corrida de polling: `assertEntitled` recusa a conexao
 * inteira quando `integrations.connections.max` deixa de ser efetiva, e o
 * `PosCoreGate` recusa a materializacao dentro do portao de conta. O que ele
 * NAO deve fazer e tirar uma vitrine do ar: `BILLING_BLOCKED` mantem toda
 * sessao viva (o proprio `delivery-account-gate.ts` registra essa diferenca) e
 * a doutrina comercial da trinta dias de aviso antes de cortar. Silenciar a
 * loja de quem esta com um boleto atrasado seria transformar aviso em corte.
 */
export function channelPollingBlock(
  lifecycleStatus: TenantLifecycleStatus | undefined,
): ChannelAccountBlocked | null {
  if (lifecycleStatus === undefined) return null;
  const block = storeAccountBlock(lifecycleStatus);
  return block ? { accountState: block.accountState } : null;
}

/**
 * A decisao do enfileiramento.
 *
 * `inFlight` e a contagem de pedidos JA materializados desta conexao que ainda
 * nao chegaram a um status terminal do parceiro. Ele e o que separa DRAIN de
 * QUIESCE — e um valor negativo ou nao finito e tratado como "ha trabalho",
 * porque na duvida entre gastar uma chamada e abandonar um pedido com dinheiro
 * dentro, a casa gasta a chamada.
 */
export function channelPollingVerdict(
  block: ChannelAccountBlocked | null,
  inFlight: number,
): ChannelPollingVerdict {
  if (!block) return { action: 'POLL' };
  const draining = !Number.isFinite(inFlight) || inFlight !== 0;
  return draining
    ? { action: 'DRAIN', accountState: block.accountState, inFlight }
    : { action: 'QUIESCE', accountState: block.accountState };
}

/**
 * A pausa que NOS criamos no parceiro, como ela fica gravada no `actual` da
 * pendencia `CHANNEL_STORE_CLOSED_BY_PLATFORM`.
 */
export type ChannelStoreClosureRecord = {
  interruptionId: string;
  /** Instante em que a pausa expira sozinha no parceiro. */
  expiresAtMs: number;
};

export type ChannelStoreClosureReason =
  /** A conta opera: nao ha o que fechar. */
  | 'ACCOUNT_HEALTHY'
  /** Ja fechamos, e a janela que gravamos ainda vale. */
  | 'ALREADY_CLOSED'
  /** A chave do dono esta desligada: a acao e oferecida, nao executada. */
  | 'NOT_ARMED'
  /** O kill switch nega `COMMAND_PROVIDER` nesta conexao. */
  | 'PROVIDER_COMMANDS_BLOCKED'
  /** O adapter deste provedor nao sabe pausar loja. */
  | 'ADAPTER_UNSUPPORTED';

export type ChannelStoreClosurePlan =
  /** Nada a fazer, e o motivo diz por que. */
  | { action: 'NONE'; reason: ChannelStoreClosureReason }
  /** Registrar a oferta (e o fato de ela nao ter sido usada). */
  | { action: 'OFFER'; reason: ChannelStoreClosureReason }
  /** Fechar a loja no parceiro agora. */
  | { action: 'CLOSE'; description: string; minutes: number }
  /** A conta voltou: desfazer a pausa que criamos. */
  | { action: 'REOPEN'; interruptionId: string };

/**
 * A chave do dono, lida do ambiente. DESLIGADA por padrao.
 *
 * So o literal `'true'` arma — mesma forma de `IFOOD_FINANCIAL_HOMOLOGATION_HEADER`,
 * e pelo mesmo motivo: `Boolean('false')` e `true`, e uma variavel de ambiente
 * que chega como a string "false" nao pode ligar uma acao que fecha a loja de um
 * cliente.
 */
export function channelStoreAutoCloseArmed(
  env: Record<string, string | undefined>,
): boolean {
  return String(env[CHANNEL_STORE_AUTO_CLOSE_ENV] ?? '').trim() === 'true';
}

/**
 * O PLANO, puro. Nenhuma chamada, nenhuma escrita: so a decisao.
 *
 * A ordem dos ramos e a garantia. A VOLTA vem primeiro e nao depende da chave:
 * quem fechou tem que saber reabrir mesmo com o automatico desligado depois —
 * desarmar a chave nao pode deixar uma loja fechada para sempre.
 */
export function planChannelStoreClosure(input: {
  /** A conta esta cortada pela plataforma? */
  blocked: boolean;
  /** `CHANNEL_ACCOUNT_AUTO_CLOSE_STORE`. */
  armed: boolean;
  /** O kill switch concede `COMMAND_PROVIDER` nesta conexao? */
  mayCommandProvider: boolean;
  /** O adapter deste provedor sabe criar e remover pausa? */
  adapterSupportsInterruption: boolean;
  /** A pausa que NOS criamos, se existir. */
  closedByUs: ChannelStoreClosureRecord | null;
  nowMs: number;
}): ChannelStoreClosurePlan {
  const { closedByUs } = input;

  if (!input.blocked) {
    if (!closedByUs) return { action: 'NONE', reason: 'ACCOUNT_HEALTHY' };
    if (!input.adapterSupportsInterruption) {
      return { action: 'NONE', reason: 'ADAPTER_UNSUPPORTED' };
    }
    if (!input.mayCommandProvider) {
      // Conexao pausada/desconectada pelo operador, ou matriz em modo espelho.
      // A pendencia continua OPEN e a proxima varredura tenta de novo: a pausa
      // expira sozinha em no maximo 7 dias, entao o pior caso e a loja voltar
      // um pouco depois, nunca ficar fechada para sempre.
      return { action: 'NONE', reason: 'PROVIDER_COMMANDS_BLOCKED' };
    }
    return { action: 'REOPEN', interruptionId: closedByUs.interruptionId };
  }

  // REGRA (2) DO CABECALHO — nao brigamos com a mao do operador. Enquanto a
  // janela que gravamos nao vencer, o plano e nada, INCLUSIVE quando a pausa ja
  // nao existe mais no parceiro porque alguem a removeu.
  if (closedByUs && closedByUs.expiresAtMs > input.nowMs) {
    return { action: 'NONE', reason: 'ALREADY_CLOSED' };
  }

  if (!input.adapterSupportsInterruption) {
    // Sem instrumento nao ha oferta: um clique que sempre falha e pior que
    // nenhum botao — a mesma razao pela qual o painel esconde "Reabrir agora"
    // numa pausa `reopenable: false`.
    return { action: 'NONE', reason: 'ADAPTER_UNSUPPORTED' };
  }
  if (!input.armed) return { action: 'OFFER', reason: 'NOT_ARMED' };
  if (!input.mayCommandProvider) {
    return { action: 'OFFER', reason: 'PROVIDER_COMMANDS_BLOCKED' };
  }
  return {
    action: 'CLOSE',
    description: CHANNEL_STORE_CLOSURE_DESCRIPTION,
    minutes: CHANNEL_STORE_CLOSURE_MINUTES,
  };
}

/**
 * Le o registro da nossa pausa de dentro do `actual` da pendencia.
 *
 * Tolerante de proposito: `actual` e `Json?` e pode ter sido gravado por uma
 * versao anterior, ou editado a mao numa investigacao. Registro ilegivel vale
 * "nao fechamos" — o que leva, no maximo, a uma pausa nova daqui a 7 dias, e
 * nunca a uma reabertura com um id inventado.
 */
export function readChannelStoreClosure(
  actual: unknown,
): ChannelStoreClosureRecord | null {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
    return null;
  }
  const row = actual as Record<string, unknown>;
  const interruptionId = row.interruptionId;
  const expiresAtMs = row.expiresAtMs;
  if (typeof interruptionId !== 'string' || interruptionId === '') return null;
  if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) {
    return null;
  }
  return { interruptionId, expiresAtMs };
}

/** A janela da pausa, em instantes ISO, do jeito que o parceiro recebe. */
export function channelStoreClosureWindow(
  nowMs: number,
  minutes: number = CHANNEL_STORE_CLOSURE_MINUTES,
): { start: string; end: string; expiresAtMs: number } {
  const expiresAtMs = nowMs + minutes * 60_000;
  return {
    start: new Date(nowMs).toISOString(),
    end: new Date(expiresAtMs).toISOString(),
    expiresAtMs,
  };
}
