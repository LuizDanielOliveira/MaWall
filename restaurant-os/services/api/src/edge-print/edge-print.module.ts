import { Module } from '@nestjs/common';
import { EdgePrintSpoolService } from './edge-print-spool.service';

/**
 * EDGE-PRINT-FOUNDATION-001 — fundacao do spool de impressao de borda.
 *
 * SEM controller de proposito: o transporte real (pull/ack/pairing por HTTP
 * ou WS, autenticado por credencial de dispositivo) exige entrada no contrato
 * de inventario de rotas e fica como followup. Hoje quem fala com o spool e o
 * fake device dos specs, in-process. Protocolo: packages/contracts/PROTOCOL.md.
 */
@Module({
  providers: [EdgePrintSpoolService],
  exports: [EdgePrintSpoolService],
})
export class EdgePrintModule {}
