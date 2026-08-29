import { Module } from '@nestjs/common';
import { EdgePrintSpoolService } from './edge-print-spool.service';
import { PrintFeedWatchController } from './print-feed-watch.controller';
import { PrintFeedWatchService } from './print-feed-watch.service';

/**
 * EDGE-PRINT-FOUNDATION-001 — fundacao do spool de impressao de borda.
 *
 * O SPOOL segue sem controller de proposito: o transporte real (pull/ack/
 * pairing por HTTP ou WS, autenticado por credencial de dispositivo) exige
 * entrada no contrato de inventario de rotas e fica como followup. Hoje quem
 * fala com o spool e o fake device dos specs, in-process.
 * Protocolo: packages/contracts/PROTOCOL.md.
 *
 * O VIGIA do feed (`PrintFeedWatch*`) e outra coisa e tem rota: ele nao
 * imprime nada — registra que existe navegador consumindo o feed de impressao
 * automatica, para que a queda dele deixe de ser invisivel.
 */
// Sem `imports`: `JwtAuthGuard` e `PermissionGuard` vem do AuthModule, que e
// @Global. Importar UsersModule aqui so para alcancar o guard puxaria
// Commercial e Realtime para dentro da fundacao de impressao.
@Module({
  controllers: [PrintFeedWatchController],
  providers: [EdgePrintSpoolService, PrintFeedWatchService],
  exports: [EdgePrintSpoolService, PrintFeedWatchService],
})
export class EdgePrintModule {}
