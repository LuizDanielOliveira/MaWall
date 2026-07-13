import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { lockKeyOf } from './leader-lock';

/**
 * Trava de líder distribuída (hardening de produção). Envolve o tick de um
 * worker: só o pod que consegue o `pg_try_advisory_xact_lock` roda; os demais
 * pulam sem erro. A trava é liberada automaticamente no fim da transação (ou se
 * o pod morrer) — nada de trava órfã. Sem tabela, sem migração.
 *
 * Nota: a trava fica segura enquanto a transação estiver aberta, ou seja,
 * durante todo o `fn()`. Os ticks da IA são curtos/batch; para trabalho muito
 * longo o caminho seria um lease em tabela — aqui o advisory xact lock basta.
 */
@Injectable()
export class LeaderLockService {
  private readonly logger = new Logger(LeaderLockService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Roda `fn` só se este processo conseguir a trava `name`. Devolve `true` se
   * rodou (era o líder), `false` se outro pod já estava rodando. Com a trava
   * desabilitada (deploy de 1 réplica), roda sempre direto.
   */
  async runExclusive(
    name: string,
    fn: () => Promise<void>,
    timeoutMs = 120_000,
  ): Promise<boolean> {
    if (this.config.get<string>('LEADER_LOCK_ENABLED', 'true') === 'false') {
      await fn();
      return true;
    }

    const key = lockKeyOf(name);
    let acquired = false;
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`
            SELECT pg_try_advisory_xact_lock(${key}::int) AS locked
          `;
          if (!rows[0]?.locked) {
            this.logger.debug(
              `Trava "${name}" já está com outro pod — pulando tick.`,
            );
            return;
          }
          acquired = true;
          await fn();
        },
        { timeout: timeoutMs, maxWait: 5_000 },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Fail-closed: sem confirmar a trava não é seguro executar o worker. Além
      // de evitar trabalho duplicado, isso impede uma segunda chamada ao banco
      // quando a aquisição falhou por indisponibilidade de infraestrutura.
      if (!acquired) {
        this.logger.warn(
          `Trava "${name}" indisponível (${message}); tick ignorado.`,
        );
        return false;
      }
      throw error;
    }
    return acquired;
  }
}
