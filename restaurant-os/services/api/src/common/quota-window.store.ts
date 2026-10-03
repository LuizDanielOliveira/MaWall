import { Logger, type OnModuleDestroy } from '@nestjs/common';
/*
 * O CONTADOR DE JANELA ATOMICO, NEUTRO (Entregas V3 8.6). Nasceu para a cota
 * de cotacao da loja publica (`public-store/quote-quota.service.ts`) e mora
 * aqui para a Sinapse usar o MESMO script, o mesmo fallback degradado e a
 * mesma memoizacao de conexao sem importar a loja publica (a fronteira da
 * Sinapse proibe). `reserve` ganhou `amount`: a Sinapse reserva ELEMENTOS da
 * matriz de uma vez; a cotacao continua reservando 1.
 */
import type { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

/**
 * Resultado de uma tentativa de gastar UMA cotacao do orcamento da filial.
 *
 * `used` e o consumo DEPOIS desta chamada quando ela foi aceita, e o consumo
 * corrente quando foi recusada — nos dois casos e o numero que o dono ve.
 */
export type QuotaReservation = {
  allowed: boolean;
  used: number;
  limit: number;
  /** Quanto falta para a janela reabrir. Vira `Retry-After` na recusa. */
  resetInMs: number;
  /**
   * A contagem saiu da memoria DESTE processo em vez do Redis compartilhado.
   *
   * Nao e detalhe interno: com N instancias da API cada uma passa a enforcar o
   * teto sozinha, entao o teto efetivo vira N vezes o configurado. E melhor que
   * fechar toda cotacao de todas as lojas por causa de um Redis piscando, mas
   * precisa aparecer em metrica — senao o dono acha que o teto esta valendo.
   */
  degraded: boolean;
};

export type QuotaSnapshot = {
  used: number;
  resetInMs: number;
  degraded: boolean;
};

/**
 * O contador agregado por filial.
 *
 * A interface tem UM metodo de escrita de proposito: reservar e um passo
 * atomico. Se fosse `peek()` seguido de `increment()`, duas requisicoes
 * simultaneas na borda do teto leriam o mesmo valor e as duas passariam — que e
 * exatamente o furo que a frente existe para fechar. `peek` existe so para
 * LEITURA de painel e nunca decide nada.
 *
 * UMA EXCECAO, escrita e com o motivo (02/10/2026): o teto de cadastro por
 * filial (`public-store/customer/customer-registration-cap.ts`) consulta com
 * `peek` antes e soma com `reserve` so DEPOIS do commit. Ali a corrida de poucos
 * e o preco aceito: reservar antes deixava quem paga captcha esgotar a cota com
 * cadastros que nunca existiram (revisao de seguranca da R1+R2, M1).
 */
export interface QuoteQuotaStore {
  /**
   * Reserva `amount` unidades (padrao 1) se couberem inteiras: nunca uma
   * parte. Recusada, nada e somado.
   */
  reserve(
    key: string,
    limit: number,
    windowMs: number,
    amount?: number,
  ): Promise<QuotaReservation>;
  peek(key: string): Promise<QuotaSnapshot>;
  close(): Promise<void>;
}

/**
 * Quantas janelas distintas o processo guarda antes de varrer as vencidas.
 * A chave e (tenant, filial), entao o conjunto e limitado pelo numero de
 * filiais — a varredura existe para o caso de uma plataforma grande, nao para
 * conter entrada do visitante.
 */
const MEMORY_SWEEP_ABOVE_ENTRIES = 1_000;

/**
 * Contagem em memoria do processo.
 *
 * E o fallback de quando nao ha Redis (o `pnpm dev` sobe sem ele) e o plano B
 * de quando o Redis cai. Tambem e o que os testes usam: a mesma logica de
 * janela, sem depender de infraestrutura.
 *
 * ATOMICIDADE. Todo o ler-decidir-escrever de `reserve` acontece num unico
 * trecho SINCRONO. O laco de eventos do Node nao interrompe codigo sincrono,
 * entao duas requisicoes concorrentes no mesmo processo nao conseguem
 * intercalar leitura e escrita. E por isso que nao existe `await` no meio deste
 * metodo, e mover qualquer coisa para fora dele reabriria a corrida.
 */
export class MemoryQuoteQuotaStore implements QuoteQuotaStore {
  private readonly windows = new Map<
    string,
    { used: number; expiresAtMs: number }
  >();

  reserve(
    key: string,
    limit: number,
    windowMs: number,
    amount = 1,
  ): Promise<QuotaReservation> {
    const now = Date.now();
    this.sweep(now);

    const current = this.windows.get(key);
    const open = current && current.expiresAtMs > now ? current : null;

    // `amount` inteiro ou nada: com 1 (a cotacao) e o `used >= limit` de
    // sempre; com N (os elementos da matriz) a reserva que nao cabe inteira e
    // recusada, inclusive na janela vazia.
    if ((open?.used ?? 0) + amount > limit) {
      return Promise.resolve({
        allowed: false,
        used: open?.used ?? 0,
        limit,
        resetInMs: open ? open.expiresAtMs - now : windowMs,
        degraded: false,
      });
    }

    // A janela e ancorada na PRIMEIRA cotacao dela, e nao no relogio de parede.
    // Janelas alinhadas para todas as filiais concentrariam o reinicio no mesmo
    // instante em todo o parque; ancorar no primeiro uso espalha.
    const window = open ?? { used: 0, expiresAtMs: now + windowMs };
    window.used += amount;
    this.windows.set(key, window);

    return Promise.resolve({
      allowed: true,
      used: window.used,
      limit,
      resetInMs: window.expiresAtMs - now,
      degraded: false,
    });
  }

  peek(key: string): Promise<QuotaSnapshot> {
    const now = Date.now();
    const current = this.windows.get(key);
    if (!current || current.expiresAtMs <= now) {
      return Promise.resolve({ used: 0, resetInMs: 0, degraded: false });
    }
    return Promise.resolve({
      used: current.used,
      resetInMs: current.expiresAtMs - now,
      degraded: false,
    });
  }

  close(): Promise<void> {
    this.windows.clear();
    return Promise.resolve();
  }

  private sweep(now: number) {
    if (this.windows.size <= MEMORY_SWEEP_ABOVE_ENTRIES) return;
    for (const [key, window] of this.windows) {
      if (window.expiresAtMs <= now) this.windows.delete(key);
    }
  }
}

/**
 * O CONTADOR CONDICIONAL, do lado do Redis.
 *
 * Duas decisoes explicitas:
 *
 *   1. O incremento so acontece se couber. Um contador que soma tambem as
 *      recusas deixaria um robo manter a janela cheia para sempre: passada a
 *      hora, as tentativas dele ja teriam gasto a hora seguinte, e a loja
 *      ficaria sem cotacao enquanto o ataque durasse. Aqui a conta mede GASTO
 *      REAL com o provedor pago — recusa nao custa nada e por isso nao conta.
 *
 *   2. A politica cabe inteira no script porque ela precisa ser atomica com a
 *      leitura. Comparar em TypeScript e incrementar depois seria o mesmo
 *      check-then-act que duas requisicoes simultaneas furam.
 *
 * LIMITE CONHECIDO: janela fixa ancorada no primeiro uso admite, na virada,
 * ate 2x o teto em um intervalo curto (o fim de uma janela colado no comeco da
 * outra). E o mesmo comportamento do throttler por IP que ja roda aqui, e para
 * um teto de CUSTO o que importa e o gasto sustentado por hora, nao o pico de
 * poucos segundos — que continua contido pelo teto por IP.
 */
const RESERVE_SCRIPT = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local amount = tonumber(ARGV[3]) or 1
-- GET devolve false quando a chave nao existe, e tonumber(false) e nil.
-- O "or 0" fica FORA do tonumber de proposito: assim um valor nao numerico na
-- chave (que so apareceria se algo de fora escrevesse neste namespace) vira
-- zero em vez de estourar o script e fechar a cotacao da loja.
local used = tonumber(redis.call('get', key)) or 0

if used + amount > limit then
  local blocked = redis.call('pttl', key)
  if blocked < 0 then blocked = windowMs end
  return { 0, used, blocked }
end

used = redis.call('incrby', key, amount)
if used == amount then
  redis.call('pexpire', key, windowMs)
end

local remaining = redis.call('pttl', key)
if remaining < 0 then remaining = windowMs end
return { 1, used, remaining }
`;

export class RedisQuoteQuotaStore implements QuoteQuotaStore, OnModuleDestroy {
  private readonly logger = new Logger(RedisQuoteQuotaStore.name);
  private readonly fallback = new MemoryQuoteQuotaStore();
  private readonly redis: Redis;
  private lastWarnAtMs = 0;

  constructor(redisUrl: string) {
    this.redis = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      // Sem fila offline: uma cotacao nao pode ficar pendurada esperando o
      // Redis voltar. O erro chega rapido e o fallback assume.
      enableOfflineQueue: false,
    });
  }

  async reserve(
    key: string,
    limit: number,
    windowMs: number,
    amount = 1,
  ): Promise<QuotaReservation> {
    try {
      await this.connected();
      const result = (await this.redis.eval(
        RESERVE_SCRIPT,
        1,
        key,
        limit,
        windowMs,
        amount,
      )) as [number, number, number];

      return {
        allowed: Number(result[0] ?? 0) === 1,
        used: Number(result[1] ?? 0),
        limit,
        resetInMs: Number(result[2] ?? windowMs),
        degraded: false,
      };
    } catch (error) {
      // Redis fora do ar NAO pode fechar a loja. Cair para memoria enfraquece o
      // teto (cada instancia passa a contar sozinha) mas mantem um teto; falhar
      // fechado tiraria a entrega de todos os storefronts da plataforma por
      // causa de uma dependencia de contagem.
      this.warnOnce(error);
      const local = await this.fallback.reserve(key, limit, windowMs, amount);
      return { ...local, degraded: true };
    }
  }

  async peek(key: string): Promise<QuotaSnapshot> {
    try {
      await this.connected();
      const [used, ttl] = await Promise.all([
        this.redis.get(key),
        this.redis.pttl(key),
      ]);
      return {
        used: Number(used ?? 0),
        resetInMs: ttl > 0 ? ttl : 0,
        degraded: false,
      };
    } catch (error) {
      this.warnOnce(error);
      const local = await this.fallback.peek(key);
      return { ...local, degraded: true };
    }
  }

  async close() {
    await this.fallback.close();
    if (this.redis.status === 'end') return;
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }

  /**
   * O provider e criado por factory (`QUOTE_QUOTA_STORE`), e o Nest so chama
   * o hook se o objeto o expuser: sem isto o cliente do parque ficava aberto
   * no shutdown da API e do worker.
   */
  async onModuleDestroy() {
    await this.close();
  }

  /**
   * Uma conexao para TODOS os chamadores concorrentes.
   *
   * A versao anterior perguntava `status === 'wait'` e so entao conectava. Numa
   * rajada fria isso vazava o teto: a PRIMEIRA cotacao via `wait` e comecava a
   * conectar, e as outras — que agora viam `connecting` — pulavam a espera e
   * mandavam o comando direto. Como `enableOfflineQueue` e falso de proposito
   * (cotacao nao pode ficar pendurada), esses comandos falhavam na hora e caiam
   * para a memoria local, cada instancia contando sozinha. Resultado medido no
   * CI: 42 aceitas para um teto de 20.
   *
   * Memoizar a promessa faz todo mundo esperar a MESMA conexao. Se ela falhar,
   * a memoizacao e desfeita para a proxima cotacao tentar de novo, em vez de
   * herdar uma promessa quebrada para sempre. Queda REAL do Redis continua
   * caindo para memoria com `degraded: true` — isso e politica deliberada, nao
   * acidente: fechar toda cotacao da plataforma por causa de um contador seria
   * pior que um teto enfraquecido e medido.
   */
  private connecting: Promise<void> | null = null;

  private async connected() {
    if (this.redis.status === 'ready') return;
    this.connecting ??= this.redis.connect().catch((error: unknown) => {
      this.connecting = null;
      throw error;
    });
    await this.connecting;
  }

  /**
   * Uma linha por queda, e nao uma por cotacao: o caminho degradado e
   * exatamente o caminho em que o volume esta alto.
   */
  private warnOnce(error: unknown) {
    const now = Date.now();
    if (now - this.lastWarnAtMs < 30_000) return;
    this.lastWarnAtMs = now;
    const detail = error instanceof Error ? error.message : String(error);
    this.logger.warn(
      `Quota de cotacao caiu para memoria local: Redis indisponivel (${detail})`,
    );
  }
}

/**
 * Sem `REDIS_URL` (o caso do `pnpm dev`) a contagem e local. Em producao a
 * variavel existe e o teto vale para o parque inteiro.
 */
export function createQuoteQuotaStore(config: ConfigService): QuoteQuotaStore {
  const redisUrl = config.get<string>('REDIS_URL', '');
  return redisUrl
    ? new RedisQuoteQuotaStore(redisUrl)
    : new MemoryQuoteQuotaStore();
}
