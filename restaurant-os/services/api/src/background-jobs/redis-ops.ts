/**
 * BullMQ expoe `Queue.client` por uma interface Redis minima, embora o client
 * concreto seja ioredis e suporte estes comandos. O cast fica isolado aqui e
 * o contrato e coberto pelos testes multiprocesso com Redis real.
 */
export interface BackgroundJobsRedisOps {
  get(key: string): Promise<string | null>;
  zadd(key: string, score: number, member: string): Promise<number>;
  zrem(key: string, member: string): Promise<number>;
  zremrangebyscore(
    key: string,
    min: string | number,
    max: string | number,
  ): Promise<number>;
  zrangebyscore(
    key: string,
    min: string | number,
    max: string | number,
    withScores: 'WITHSCORES',
  ): Promise<string[]>;
  expire(key: string, seconds: number): Promise<number>;
  set(
    key: string,
    value: string,
    expiryMode: 'PX',
    durationMs: number,
    condition: 'NX',
  ): Promise<'OK' | null>;
  eval(
    script: string,
    numberOfKeys: number,
    ...args: string[]
  ): Promise<unknown>;
}

export function backgroundJobsRedisOps(
  client: unknown,
): BackgroundJobsRedisOps {
  return client as BackgroundJobsRedisOps;
}
