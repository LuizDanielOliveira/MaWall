/**
 * Entrada de processo da disposicao dos estornos mortos.
 *
 *   pnpm --filter api refunds:dead-letter-disposition            (leitura)
 *   pnpm --filter api refunds:dead-letter-disposition --apply \
 *     --intent=<id>[,<id>] --actor=<quem> --reason="<motivo>" --confirm-db=<banco>
 *
 * O nucleo, os gates e os testes moram em
 * src/payments/refund-dead-letter-disposition(.cli).ts; este arquivo so liga
 * o processo. Runbook: docs/runbooks/refund-dead-letter-disposition.md.
 */
import 'dotenv/config';
import { runRefundDispositionCli } from '../src/payments/refund-dead-letter-disposition.cli';

runRefundDispositionCli(process.argv.slice(2)).catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : 'Erro desconhecido na disposicao';
  process.stderr.write(`[refund-disposition] ${message}\n`);
  process.exitCode = 1;
});
