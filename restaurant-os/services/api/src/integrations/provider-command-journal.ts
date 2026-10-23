import { createHash } from 'node:crypto';
import { ProviderCommandStatus, ProviderCommandType } from '@prisma/client';

/**
 * Regras de transicao do diario de comandos de saida.
 *
 * O caso que decide este desenho nao e o erro do provedor — e o TIMEOUT. Erro
 * explicito diz o que aconteceu; timeout nao diz nada, e o comando pode ter
 * sido aplicado do outro lado sem a resposta chegar. Repetir as cegas aceita o
 * mesmo pedido duas vezes; nao repetir deixa o pedido parado na cozinha do
 * parceiro.
 *
 * ATE 16/08/2026 ESTE ARQUIVO ESCOLHIA REPETIR, e a justificativa escrita aqui
 * era "repete com a mesma chave, deixando o provedor deduplicar". A premissa e
 * FALSA para o iFood: `idempotencyKey` nunca vai no fio. Nenhuma requisicao do
 * `ifood.adapter.ts` manda a chave em header ou corpo — ela so e devolvida como
 * `providerRef` no desfecho de sucesso. Ou seja, o parceiro nao tem como
 * deduplicar nada, e a repeticao apos um timeout produzia exatamente o efeito
 * duplicado que o diario existe para impedir: confirmar duas vezes, despachar
 * duas vezes, cancelar duas vezes.
 *
 * A regra agora separa as duas perguntas que estavam coladas:
 *
 * 1. O provedor PROCESSOU? — `TRANSIENT` prova que nao (recusa na porta: 5xx,
 *    429, rejeicao pre-flight). Repetir e seguro e continua acontecendo.
 * 2. Repetir ESTE comando pode duplicar efeito? — respondido por
 *    `PROVIDER_COMMAND_REPLAY_SAFETY`, comando a comando.
 *
 * Com efeito desconhecido (`UNKNOWN`) num comando que NAO converge por
 * reenvio, o diario para na primeira duvida e pede reconciliacao, em vez de
 * gastar as tentativas restantes disparando o mesmo efeito de novo.
 *
 * Por isso `REJECTED` e `FAILED` sao estados distintos: rejeitado e definitivo
 * e seguro de nao repetir; falhado significa EFEITO DESCONHECIDO.
 */

/** O que o transporte observou ao tentar entregar o comando. */
export type CommandOutcome =
  | { kind: 'SUCCESS'; providerRef?: string }
  /** O provedor respondeu recusando. Repetir devolve a mesma recusa. */
  | { kind: 'PERMANENT'; error: string }
  /** Indisponibilidade, 5xx, rate limit. O provedor nao processou. */
  | { kind: 'TRANSIENT'; error: string }
  /** Timeout, conexao cortada, resposta ilegivel. Efeito DESCONHECIDO. */
  | { kind: 'UNKNOWN'; error: string };

/**
 * Reenviar ESTE comando pode duplicar efeito no parceiro?
 *
 * `REPLAY_SAFE` exige convergencia PROVADA: o mesmo reenvio leva ao mesmo
 * estado final, seja porque carrega um estado absoluto (e nao um delta), seja
 * porque o parceiro so aceita o efeito uma vez por alvo. Qualquer outra coisa e
 * `REQUIRES_CONFIRMATION` — nao porque repetir com certeza duplica, mas porque
 * nada aqui PROVA que nao duplica, e a duvida num comando de dinheiro se paga
 * com reconciliacao, nunca com um segundo disparo.
 */
export type ProviderCommandReplaySafety =
  'REPLAY_SAFE' | 'REQUIRES_CONFIRMATION';

/**
 * Classificacao por comando. Chaveada por STRING, nao pelo enum do client.
 *
 * Nao e desleixo de tipo: e a unica forma de o preflight conseguir reprovar. O
 * proprio adapter ja compara varios comandos por string com o comentario
 * "antes do client regenerar o literal nao pertence ao tipo" — ou seja, neste
 * repositorio o enum do schema cresce por migration ANTES de o client conhecer
 * o valor. Um `Record<ProviderCommandType, ...>` daria erro de compilacao so
 * depois do `prisma generate`, que e exatamente o momento em que ninguem esta
 * mais olhando. Chaveado por string, a completude vira uma pergunta de RUNTIME
 * (`unclassifiedProviderCommandTypes`), e um comando novo sem classificacao
 * recusa o boot em vez de herdar um default silencioso.
 */
export const PROVIDER_COMMAND_REPLAY_SAFETY: Readonly<
  Record<string, ProviderCommandReplaySafety>
> = {
  // Confirmar de novo os MESMOS ids de evento nao consome nada novo: a fila do
  // parceiro ja considerou aqueles eventos entregues.
  ACKNOWLEDGE_EVENTS: 'REPLAY_SAFE',
  // PATCH para um status ABSOLUTO (AVAILABLE/UNAVAILABLE). Reaplicar converge.
  PAUSE_CATALOG_ITEM: 'REPLAY_SAFE',
  RESUME_CATALOG_ITEM: 'REPLAY_SAFE',
  // PATCH para um preco ABSOLUTO (`{priceCents}` no payload). Reaplicar
  // converge: o item fica com o ultimo preco pedido, nunca soma.
  UPDATE_CATALOG_ITEM_PRICE: 'REPLAY_SAFE',
  // O "86" do COMPLEMENTO (03/09/2026). Mesma natureza dos tres acima: o
  // PATCH de `options/status` leva um status ABSOLUTO e o de `options/price`
  // um preco ABSOLUTO. Reaplicar converge para o mesmo estado, nunca soma.
  PAUSE_CATALOG_OPTION: 'REPLAY_SAFE',
  RESUME_CATALOG_OPTION: 'REPLAY_SAFE',
  UPDATE_CATALOG_OPTION_PRICE: 'REPLAY_SAFE',
  // Relatos de logistica da frota PROPRIA: cada um afirma um estado absoluto
  // do pedido ("saiu", "chegou"), nao um incremento, e nenhum move dinheiro. O
  // proprio adapter ja registra a prova ao mapear o 409 destes POSTs: "o pedido
  // ja passou desse marco — repetir nao muda nada" (`postLogisticsReport`).
  REPORT_DRIVER_ASSIGNED: 'REPLAY_SAFE',
  // Os dois degraus da ORIGEM (29/08/2026) seguem a mesma regra dos irmaos:
  // afirmam POSICAO do entregador ("indo para a loja", "na loja"), nao um
  // incremento, e o 409 do parceiro ja significa "esse marco ja passou".
  REPORT_GOING_TO_ORIGIN: 'REPLAY_SAFE',
  REPORT_ARRIVED_AT_ORIGIN: 'REPLAY_SAFE',
  REPORT_DISPATCHED: 'REPLAY_SAFE',
  REPORT_ARRIVED_AT_DESTINATION: 'REPLAY_SAFE',
  // O parceiro aceita UMA resposta por avaliacao — o proprio schema registra
  // isso como a razao de este comando poder ser enfileirado.
  ANSWER_REVIEW: 'REPLAY_SAFE',

  // Criar secao no catalogo. O proprio codigo da publicacao ja a documentava
  // como "o unico POST do fluxo que nao e idempotente (o parceiro nao deduplica
  // secao por nome)". Reenviar depois de um silencio poe "Bebidas" duas vezes
  // na vitrine do cliente, e a segunda so sai na mao, pelo Portal.
  CREATE_CATALOG_CATEGORY: 'REQUIRES_CONFIRMATION',
  // PUT estrutural assincrono: um lote aceito ainda pode aplicar seus efeitos.
  // Confirme pelo recibo/GET ou reconciliacao; nunca repita a publicacao na duvida.
  PUBLISH_CATALOG_ITEM: 'REQUIRES_CONFIRMATION',

  // Transicoes do ciclo do pedido. Sao as tres duplicatas que o dono nomeou:
  // confirmar duas vezes, despachar duas vezes, cancelar duas vezes.
  ACCEPT_ORDER: 'REQUIRES_CONFIRMATION',
  START_PREPARATION: 'REQUIRES_CONFIRMATION',
  READY_FOR_PICKUP: 'REQUIRES_CONFIRMATION',
  READY_TO_PICKUP: 'REQUIRES_CONFIRMATION',
  DISPATCH_ORDER: 'REQUIRES_CONFIRMATION',
  CONCLUDE_ORDER: 'REQUIRES_CONFIRMATION',
  REQUEST_CANCELLATION: 'REQUIRES_CONFIRMATION',
  // Resposta da loja ao cancelamento pedido pelo CLIENTE. O parceiro aceita
  // UMA decisao por pedido (409 depois), mas nada prova que um reenvio apos
  // timeout nao cruza com a decisao automatica por decurso de prazo — e e
  // dinheiro (estorno ao cliente). Mesma regra do REQUEST_CANCELLATION.
  ACCEPT_CONSUMER_CANCELLATION: 'REQUIRES_CONFIRMATION',
  DENY_CONSUMER_CANCELLATION: 'REQUIRES_CONFIRMATION',
  // Mobilizam gente e custam corrida. O proprio schema diz que estes dois nao
  // sao enfileirados justamente porque "retentativa automatica de chamar
  // entregador pode alocar um segundo motoboy".
  REQUEST_DRIVER: 'REQUIRES_CONFIRMATION',
  CANCEL_DRIVER_REQUEST: 'REQUIRES_CONFIRMATION',
};

/**
 * Falha FECHADA: comando sem classificacao e tratado como o caso perigoso.
 *
 * O boot nao chega a subir nesse estado (o preflight recusa antes), mas em
 * desenvolvimento a ausencia precisa custar uma reconciliacao a mais, nunca um
 * disparo duplicado a mais.
 */
export function isReplaySafe(type: string): boolean {
  return PROVIDER_COMMAND_REPLAY_SAFETY[type] === 'REPLAY_SAFE';
}

/**
 * Comandos que o schema conhece e o contrato acima nao classifica.
 *
 * Le o enum do client em RUNTIME de proposito: e assim que um comando novo,
 * entrado por migration, aparece aqui sem que ninguem precise lembrar de vir
 * neste arquivo. Vazio significa contrato completo.
 */
export function unclassifiedProviderCommandTypes(
  types: readonly string[] = Object.values(ProviderCommandType),
): string[] {
  return types
    .filter((type) => !(type in PROVIDER_COMMAND_REPLAY_SAFETY))
    .sort();
}

export type CommandState = {
  status: ProviderCommandStatus;
  attempts: number;
  maxAttempts: number;
  /**
   * Obrigatorio: e o tipo que decide se um efeito desconhecido pode ser
   * reenviado. Opcional com default seria um default silencioso justamente no
   * campo que separa "reconciliar" de "disparar de novo".
   *
   * `string`, e nao `ProviderCommandType`, pela mesma razao do mapa acima: o
   * valor pode vir de uma linha gravada por uma versao do schema que este
   * client ainda nao conhece, e estreitar o tipo aqui obrigaria um cast no
   * chamador sem ganhar seguranca nenhuma.
   */
  type: string;
  /**
   * Semente do JITTER do backoff (29/08/2026). Em producao e a chave de
   * idempotencia da linha — estavel entre tentativas e distinta entre
   * comandos, que e exatamente o que espalha um lote reprovado em bloco.
   *
   * Opcional porque a ausencia tem significado claro e seguro: sem semente o
   * agendamento e o valor NOMINAL da escada, identico ao de antes desta data.
   */
  seed?: string;
};

export type CommandTransition = {
  status: ProviderCommandStatus;
  attempts: number;
  /** Nulo quando nao ha proxima tentativa. */
  nextAttemptAt: Date | null;
  providerRef?: string | null;
  lastError?: string | null;
  respondedAt?: Date | null;
  /**
   * Verdadeiro quando o comando parou sem que o efeito no provedor seja
   * conhecido. Quem consome isto tem de abrir caso de reconciliacao — nunca
   * tratar como conclusao.
   */
  requiresReconciliation: boolean;
};

/** Base do backoff exponencial, em milissegundos. */
const BASE_BACKOFF_MS = 2_000;
/** Teto: alem disso a espera deixa de proteger e vira pedido parado. */
const MAX_BACKOFF_MS = 5 * 60_000;
/**
 * Amplitude do JITTER, como fracao do atraso: +-25% (fator 0,75 a 1,25).
 *
 * 29/08/2026 — CRITERIO DE HOMOLOGACAO DO IFOOD (modulo Shipping, "Nao
 * funcionais > Retry"): "Retry com backoff exponencial, multiplicador 2x COM
 * JITTER (1s, 2s, 4s, 8s), maximo 3-5 tentativas". O 2x e o teto ja existiam
 * neste arquivo desde sempre; o jitter nao existia NESTE caminho — que e
 * justamente o de confirmar/cancelar/despachar pedido.
 *
 * Por que importa alem do criterio: um pico do parceiro (5xx/429) reprova a
 * rodada inteira de comandos ao mesmo tempo, e sem jitter todos voltam no
 * MESMO milissegundo, batendo de novo em bloco no endpoint que acabou de
 * ceder. A politica de uso indevido conta cada resposta de erro na taxa de
 * 24 h que bloqueia a conta (>2% em /confirm e /requestCancellation), entao o
 * rebanho sincronizado nao e so ineficiente: ele custa strike.
 *
 * A disciplina e a MESMA que o projeto ja usa em dois lugares — o jitter
 * DETERMINISTICO derivado de um identificador estavel
 * (`integrationRetryDelayMs` no integration-sync, `retryDelayMs` no
 * webhook-delivery). Deterministico, e nao `Math.random()`, porque o
 * agendamento do diario precisa ser reproduzivel num teste sem relogio nem
 * gerador fixado, e porque dois processos que reprocessem a mesma linha
 * calculam o mesmo instante em vez de brigar.
 */
const BACKOFF_JITTER_RATIO = 0.25;

/**
 * `seed` ausente = SEM jitter (o valor puro de antes de 29/08/2026). Nao e
 * default silencioso: quem agenda de verdade (`nextCommandState` a partir de
 * `CommandState.seed`, alimentado pela chave de idempotencia em
 * `dispatchProviderCommand`) sempre tem semente. A forma sem semente segue
 * existindo para quem quer o valor NOMINAL da escada (1s, 2s, 4s...), que e o
 * que o criterio do portal enuncia.
 */
export function backoffMs(attempts: number, seed?: string): number {
  const exponent = Math.max(0, attempts - 1);
  const base = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** exponent);
  if (!seed) return base;
  // Espalha em [1-ratio, 1+ratio] e RECORTA no teto: o jitter nao pode
  // empurrar a retentativa para alem do maximo que o diario aceita esperar.
  return Math.min(
    MAX_BACKOFF_MS,
    Math.round(base * jitterFactor(seed, attempts)),
  );
}

/**
 * Fator de jitter em [1-ratio, 1+ratio], derivado de (semente, tentativa).
 *
 * Mesma construcao de `integrationRetryDelayMs`: os 8 primeiros hex do sha256
 * viram um inteiro de 32 bits e ele e normalizado. Depende da TENTATIVA
 * tambem, senao um comando teria sempre o mesmo desvio relativo e duas linhas
 * com sementes proximas andariam coladas por toda a escada.
 */
function jitterFactor(seed: string, attempts: number): number {
  const bucket = Number.parseInt(
    createHash('sha256')
      .update(`${seed}:${attempts}`)
      .digest('hex')
      .slice(0, 8),
    16,
  );
  return (
    1 -
    BACKOFF_JITTER_RATIO +
    (bucket / 0xffffffff) * (2 * BACKOFF_JITTER_RATIO)
  );
}

/**
 * Calcula o proximo estado do comando.
 *
 * `now` entra por parametro para o agendamento ser testavel sem relogio real.
 */
export function nextCommandState(
  current: CommandState,
  outcome: CommandOutcome,
  now: Date,
): CommandTransition {
  const attempts = current.attempts + 1;

  if (outcome.kind === 'SUCCESS') {
    return {
      status: ProviderCommandStatus.SUCCEEDED,
      attempts,
      nextAttemptAt: null,
      providerRef: outcome.providerRef ?? null,
      lastError: null,
      respondedAt: now,
      requiresReconciliation: false,
    };
  }

  if (outcome.kind === 'PERMANENT') {
    // O provedor respondeu: sabemos que NAO aplicou. Nada a reconciliar, e
    // repetir so gastaria a mesma recusa.
    return {
      status: ProviderCommandStatus.REJECTED,
      attempts,
      nextAttemptAt: null,
      lastError: outcome.error,
      respondedAt: now,
      requiresReconciliation: false,
    };
  }

  // EFEITO DESCONHECIDO NUM COMANDO QUE NAO CONVERGE POR REENVIO.
  //
  // Este e o caso que motivou o diario inteiro, e ate 16/08/2026 era o unico
  // que ele tratava errado: `UNKNOWN` com tentativas sobrando caia no reagendar
  // logo abaixo e o drain disparava o MESMO comando de novo. Como a chave nunca
  // vai no fio (ver o cabecalho deste arquivo), o parceiro nao deduplica, e o
  // timeout de um `dispatch` aceito virava um segundo `dispatch`.
  //
  // Parar aqui NAO perde o comando: `requiresReconciliation` abre o caso, o
  // estado real chega pelo polling/webhook do pedido, e a reemissao deliberada
  // continua possivel por `attemptEpoch` depois que alguem souber o que
  // aconteceu. A troca e explicita — um comando parado esperando conferencia no
  // lugar de um efeito duplicado que nao se desfaz com deploy.
  if (outcome.kind === 'UNKNOWN' && !isReplaySafe(current.type)) {
    return {
      status: ProviderCommandStatus.FAILED,
      attempts,
      nextAttemptAt: null,
      lastError: outcome.error,
      respondedAt: null,
      requiresReconciliation: true,
    };
  }

  const exhausted = attempts >= current.maxAttempts;
  if (!exhausted) {
    return {
      status: ProviderCommandStatus.PENDING,
      attempts,
      nextAttemptAt: new Date(
        now.getTime() + backoffMs(attempts, current.seed),
      ),
      lastError: outcome.error,
      requiresReconciliation: false,
    };
  }

  // Tentativas esgotadas. `TRANSIENT` significa que o provedor nunca processou,
  // entao nao ha efeito para reconciliar. `UNKNOWN` significa que pode haver —
  // e essa diferenca e a razao de os dois nao colapsarem no mesmo estado.
  //
  // O `UNKNOWN` que chega ate aqui e so o de comando REPLAY_SAFE: o outro parou
  // na primeira duvida, acima. Mesmo convergindo por reenvio, ele esgotou sem
  // resposta conhecida, entao continua pedindo conferencia — o que converge e o
  // efeito, nao a certeza sobre ele.
  return {
    status: ProviderCommandStatus.FAILED,
    attempts,
    nextAttemptAt: null,
    lastError: outcome.error,
    requiresReconciliation: outcome.kind === 'UNKNOWN',
  };
}

/**
 * Chave de idempotencia estavel para um comando.
 *
 * Deriva de (conexao, merchant, pedido externo, tipo) e NAO da tentativa: e
 * exatamente por repetir a mesma chave que a retentativa de um timeout deixa
 * de duplicar o efeito. Trocar a chave a cada tentativa reintroduziria o
 * problema que o diario existe para resolver.
 *
 * `attemptEpoch` existe para o caso legitimo de RECOMECO deliberado — um
 * operador que, apos reconciliar, quer emitir o comando de novo como um evento
 * novo. Ele nunca deve ser incrementado por retentativa automatica.
 */
export function deriveCommandIdempotencyKey(input: {
  connectionId: string;
  merchantRef: string;
  externalId: string;
  type: ProviderCommandType;
  attemptEpoch?: number;
}): string {
  const material = [
    input.connectionId,
    input.merchantRef,
    input.externalId,
    input.type,
    String(input.attemptEpoch ?? 0),
  ].join(' ');
  return createHash('sha256').update(material).digest('hex').slice(0, 48);
}

/**
 * O comando do RECIBO da secao de catalogo.
 *
 * Literal com cast pelo mesmo motivo que o adapter ja usa em
 * `supportedCommands`: o enum do schema cresce por migration ANTES de o client
 * ser regenerado, e amarrar este arquivo ao membro gerado faria o build quebrar
 * na janela entre a migration e o `prisma generate`.
 */
export const CREATE_CATALOG_CATEGORY_COMMAND =
  'CREATE_CATALOG_CATEGORY' as ProviderCommandType;

/**
 * Chave do recibo de UMA secao: (conexao, catalogo, nome normalizado).
 *
 * Deriva da MESMA funcao dos comandos de pedido, so que o alvo aqui nao e um
 * pedido: e um par (catalogo, secao). Por isso `merchantRef` carrega o
 * `catalogId` e `externalId` o nome ja normalizado — o mesmo trio
 * (merchantRef, externalId, type) que o indice `ProviderCommandJournal_target_idx`
 * ja indexa, sem inventar coluna nem tabela.
 *
 * O nome entra NORMALIZADO de proposito: "Bebidas" e "BEBIDAS" viram UMA secao
 * no parceiro (a publicacao ja as colapsa por `categoryKey`), e duas chaves
 * diferentes para a mesma secao devolveriam o recibo vazio justamente no replay
 * que ele existe para cobrir.
 */
export function deriveCatalogCategoryReceiptKey(input: {
  connectionId: string;
  catalogId: string;
  categoryKey: string;
}): string {
  return deriveCommandIdempotencyKey({
    connectionId: input.connectionId,
    merchantRef: input.catalogId,
    externalId: input.categoryKey,
    type: CREATE_CATALOG_CATEGORY_COMMAND,
  });
}

/**
 * O que fazer com uma secao que ja tem recibo.
 *
 * `CREATE` exige PROVA de que nada foi criado do outro lado. Qualquer duvida e
 * `UNCONFIRMED`, pela mesma razao que fez o diario parar de reenviar comando
 * indeterminado: um segundo POST nao se desfaz com deploy.
 */
export type CatalogCategoryReceiptDecision =
  /** Sem recibo, ou recibo que prova que a secao nao foi criada. */
  | 'CREATE'
  /** A secao existe no parceiro e o id dela esta gravado aqui. */
  | 'REUSE'
  /** Efeito desconhecido: nao cria de novo e pede conferencia. */
  | 'UNCONFIRMED';

/**
 * `now` e `trustWindowMs` entram por parametro, como em `nextCommandState`: a
 * decisao e testavel sem relogio real e a janela e do chamador, nao uma
 * constante escondida aqui.
 *
 * A JANELA E O PONTO SUTIL. O recibo so precisa vencer o catalogo do parceiro
 * enquanto a listagem dele pode nao ter propagado a escrita — depois disso, o
 * catalogo volta a ser a unica verdade. Recibo vencido devolve `CREATE` de
 * proposito: sem isso, o operador que apagou a secao no Portal ficaria preso
 * para sempre reusando um id morto, sem caminho nenhum para recria-la.
 */
export function catalogCategoryReceiptDecision(
  receipt: {
    status: ProviderCommandStatus;
    providerRef: string | null;
    /** Quando o desfecho foi carimbado. */
    updatedAt: Date;
  } | null,
  now: Date,
  trustWindowMs: number,
): CatalogCategoryReceiptDecision {
  if (!receipt) return 'CREATE';
  if (now.getTime() - receipt.updatedAt.getTime() > trustWindowMs) {
    return 'CREATE';
  }
  switch (receipt.status) {
    case ProviderCommandStatus.SUCCEEDED:
      // Sucesso sem `providerRef` e recibo mutilado: nao da para reusar um id
      // que nao foi gravado, e criar de novo duplicaria a secao que o proprio
      // sucesso afirma existir. Fica com o operador.
      return receipt.providerRef ? 'REUSE' : 'UNCONFIRMED';
    case ProviderCommandStatus.REJECTED:
    case ProviderCommandStatus.PENDING:
      // As duas unicas provas de que nada foi criado. REJECTED e a recusa
      // explicita do parceiro; PENDING so e gravado a partir de `TRANSIENT`, e
      // quem escreve este recibo so classifica TRANSIENT quando a requisicao
      // comprovadamente nao saiu do processo (`requestNeverDispatched`).
      //
      // O reaper do escoamento NAO alcanca esta linha (ele so devolve a PENDING
      // comando de tipo que aquele adapter envia), entao PENDING aqui nunca e
      // um IN_FLIGHT rebaixado por tempo.
      return 'CREATE';
    default:
      // IN_FLIGHT (o processo morreu entre a gravacao e a resposta), FAILED
      // (timeout, socket cortado) e ABANDONED (mao humana que nao passou por
      // este caminho): em todos, a secao PODE existir la.
      return 'UNCONFIRMED';
  }
}

export class ProviderCommandUnsupportedError extends Error {
  constructor(
    readonly provider: string,
    readonly type: ProviderCommandType,
  ) {
    super(
      `O provider ${provider} nao suporta o comando ${type}. A acao permanece indisponivel em vez de simular sucesso.`,
    );
    this.name = 'ProviderCommandUnsupportedError';
  }
}

/**
 * Falha FECHADA para capability ausente.
 *
 * Marketplaces nao tem comandos simetricos: um aceita cancelamento, outro so
 * informa. Deixar a acao "funcionar" sem suporte real produz o pior desfecho
 * possivel — o operador acredita ter cancelado e o pedido continua na fila do
 * parceiro.
 */
export function assertCommandSupported(
  provider: string,
  supported: readonly ProviderCommandType[],
  type: ProviderCommandType,
): void {
  if (!supported.includes(type)) {
    throw new ProviderCommandUnsupportedError(provider, type);
  }
}

/**
 * Um comando so pode ser tentado agora?
 *
 * `IN_FLIGHT` responde `false` de proposito: dois workers pegando o mesmo
 * comando produziriam a dupla escrita que o diario existe para impedir.
 */
export function isCommandDue(
  command: { status: ProviderCommandStatus; nextAttemptAt: Date | null },
  now: Date,
): boolean {
  if (command.status !== ProviderCommandStatus.PENDING) return false;
  if (!command.nextAttemptAt) return true;
  return command.nextAttemptAt.getTime() <= now.getTime();
}
