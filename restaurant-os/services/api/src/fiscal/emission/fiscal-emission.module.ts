import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CircuitBreakerHttpTransport } from '../../integrations/adapters/circuit-breaker-http.transport';
import { FetchHttpTransport } from '../../integrations/adapters/fetch-http.transport';
import { FiscalDanfeService } from '../documents/fiscal-danfe.service';
import { FiscalDocumentRepository } from '../documents/fiscal-document.repository';
import { createFiscalXmlStore } from '../documents/fiscal-xml-storage';
import { FiscalBillClosedEffect } from './fiscal-bill-closed.effect';
import { FiscalCancellationService } from './fiscal-cancellation.service';
import {
  FISCAL_ISSUER,
  FISCAL_XML_STORE,
  FiscalEmissionService,
} from './fiscal-emission.service';
import {
  FocusFiscalIssuerCredentials,
  FISCAL_ISSUER_CREDENTIALS,
} from './fiscal-issuer-credentials';
import { FocusNfeClient } from './focus-nfe.client';
import type { FiscalIssuerPort } from './focus-nfe.port';

/**
 * A EMISSAO DA NOTA (nota fiscal, passo F3), num modulo proprio: o job
 * `fiscal.issue` (em `BackgroundJobsModule`, que importa este) e o ouvinte do
 * `bill.closed` (no relay do outbox) leem o mesmo servico.
 *
 * O emissor e a Focus NFe sobre o transporte da casa (disjuntor + fetch, sem
 * redirecionamento); o token da empresa vem da conta principal em memoria
 * privada, com variavel explicita como opcao compativel; o XML vai
 * para o bucket privado (`FISCAL_XML_STORAGE_DRIVER=r2`) ou fica desligado,
 * com codigo, sem nunca cair no bucket publico de midia.
 */
@Module({
  providers: [
    FiscalDocumentRepository,
    {
      provide: FISCAL_ISSUER,
      useFactory: () =>
        new FocusNfeClient(
          new CircuitBreakerHttpTransport(new FetchHttpTransport()),
        ),
    },
    {
      provide: FISCAL_XML_STORE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        createFiscalXmlStore((key) => config.get<unknown>(key)),
    },
    {
      provide: FISCAL_ISSUER_CREDENTIALS,
      inject: [ConfigService, FISCAL_ISSUER],
      useFactory: (config: ConfigService, issuer: FiscalIssuerPort) =>
        new FocusFiscalIssuerCredentials(
          (key) => config.get<unknown>(key),
          issuer,
        ),
    },
    FiscalEmissionService,
    FiscalCancellationService,
    FiscalDanfeService,
    FiscalBillClosedEffect,
  ],
  exports: [
    FiscalEmissionService,
    FiscalCancellationService,
    FiscalDanfeService,
    FiscalDocumentRepository,
    FISCAL_ISSUER,
    FISCAL_ISSUER_CREDENTIALS,
    FISCAL_XML_STORE,
  ],
})
export class FiscalEmissionModule {}
