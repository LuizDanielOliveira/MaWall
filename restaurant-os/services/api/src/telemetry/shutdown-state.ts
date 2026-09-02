/**
 * ESTADO DE ENCERRAMENTO DO PROCESSO — um unico bit, compartilhado.
 *
 * Quem escreve e o handler de sinal (`installGracefulShutdown`), que roda
 * FORA do Nest, no entrypoint. Quem le sao as sondas de readiness: o
 * `HealthController` da API e o health server do worker (`worker-health.ts`),
 * que tambem vive fora do Nest. Nao ha injecao de dependencia que atravesse
 * essa fronteira, entao o elo e um singleton de modulo — `processShutdownState`
 * — e uma fabrica para os testes nao dividirem estado entre si.
 *
 * Por que existe (CACE-13, 02/09/2026): ate entao o SIGTERM ia direto para
 * `application.close()`. Nao existia um instante em que `/health/ready`
 * dissesse "estou saindo" enquanto as requisicoes em voo terminavam; num
 * restart fora da malha de roteamento, um POST de pedido que chegasse entre o
 * sinal e o fechamento do listener recebia connection reset. Com este bit, a
 * readiness responde 503 `draining` ANTES de o socket fechar, o balanceador
 * observa e para de mandar trafego novo, e so entao a aplicacao fecha.
 *
 * `beginDraining` e idempotente: dois sinais (SIGTERM e SIGINT) nao podem
 * mover o carimbo de inicio.
 */
export type ShutdownState = {
  isDraining(): boolean;
  /** ISO-8601 do primeiro `beginDraining`; `null` enquanto nao drena. */
  drainingSince(): string | null;
  beginDraining(now?: Date): void;
  /** Somente testes: devolve o estado ao boot. */
  reset(): void;
};

export function createShutdownState(): ShutdownState {
  let drainingSince: string | null = null;
  return {
    isDraining: () => drainingSince !== null,
    drainingSince: () => drainingSince,
    beginDraining(now = new Date()) {
      drainingSince ??= now.toISOString();
    },
    reset() {
      drainingSince = null;
    },
  };
}

/** Token de injecao para quem vive dentro do Nest (HealthModule). */
export const SHUTDOWN_STATE = 'ShutdownState';

/** O estado DESTE processo. Entrypoint escreve, sondas leem. */
export const processShutdownState: ShutdownState = createShutdownState();
