import { ChatSummaryService } from './chat/chat-summary.service';
import { ChatAttachmentsService } from './chat/chat-attachments.service';
import { RestaurantMemoryService } from './memory/restaurant-memory.service';
import { RestaurantMemoryController } from './memory/restaurant-memory.controller';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { KitchenModule } from '../kitchen/kitchen.module';
import { TablesModule } from '../tables/tables.module';
import { BillsModule } from '../bills/bills.module';
import { UsersModule } from '../users/users.module';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';
import { CommercialModule } from '../commercial/commercial.module';
import { ProductsModule } from '../products/products.module';
import { InventoryModule } from '../inventory/inventory.module';
import { FeatureFlagsModule } from '../feature-flags/feature-flags.module';
import { ReportsModule } from '../reports/reports.module';
import { CategoriesModule } from '../categories/categories.module';
import { SettingsModule } from '../settings/settings.module';
import { ChatActionService } from './chat-actions/chat-action.service';
import { ChatActionAccessGuard } from './chat-actions/chat-action-access.guard';
import { RealtimeCoreModule } from '../realtime/realtime-core.module';
import { ReleaseCapabilityGuard } from '../config/release-capability.guard';
import { AiController } from './ai.controller';
import { EvidenceService } from './retrieval/evidence.service';
import { AssistantService } from './reasoning/assistant.service';
import { ProviderComposer } from './reasoning/provider-composer';
import { FeedbackService } from './feedback/feedback.service';
import { LearningService } from './learning/learning.service';
import { BanditService } from './learning/bandit.service';
import { ObservationalAssociationService } from './learning/causal.service';
import { PatternService } from './patterns/pattern.service';
import { ForecastService } from './patterns/forecast.service';
import { ForecastAccuracyService } from './patterns/forecast-accuracy.service';
import { PatternMonitor } from './patterns/pattern.monitor';
import { PatternCycleService } from './patterns/pattern-cycle.service';
import { OutcomeService } from './outcomes/outcome.service';
import { OutcomeMonitor } from './outcomes/outcome.monitor';
import { OutcomeEvaluationRunner } from './outcomes/outcome-evaluation.runner';
import { ActionService } from './actions/action.service';
import { AutopilotService } from './actions/autopilot.service';
import { AssistantChatService } from './chat/assistant-chat.service';
import { ChatConversationService } from './chat/chat-conversation.service';
import { ChatExecutionGovernorService } from './chat/chat-execution-governor.service';
import { ChatDistributedAdmissionService } from './chat/chat-distributed-admission.service';
import { AgentsService } from './agents/agents.service';
import { CouncilService } from './council/council.service';
import { MenuIntelService } from './menu/menu-intel.service';
import { DemandService } from './stock/demand.service';
import { CrmService } from './crm/crm.service';
import { DailySummaryService } from './daily/daily-summary.service';
import { BenchmarkService } from './benchmark/benchmark.service';
import { EpisodeService } from './memory/episode.service';
import { CalibrationService } from './metacognition/calibration.service';
import { ConsolidationService } from './consolidation/consolidation.service';
import { ConsolidationMonitor } from './consolidation/consolidation.monitor';
import { ConsolidationCycleService } from './consolidation/consolidation-cycle.service';
import { InitiativeService } from './initiative/initiative.service';
import { InitiativeMonitor } from './initiative/initiative.monitor';
import { EventCognitionService } from './cognition/event-cognition.service';
import { InterventionExposureService } from './exposure/intervention-exposure.service';
import { LaborService } from './labor/labor.service';
import { EconomicsService } from './economics/economics.service';
import { AutonomyService } from './autonomy/autonomy.service';
import { LeaderLockService } from './common/leader-lock.service';
import { CostGuardService } from './common/cost-guard.service';
import { AiUsageQuotaService } from './common/ai-usage-quota.service';
import { OpenAiResponsesAdapter } from './providers/openai/openai-responses.adapter';
import { AnthropicMessagesAdapter } from './providers/anthropic/anthropic-messages.adapter';
import { ProviderRouterService } from './providers/provider-router.service';
import { AiProviderTelemetry } from './providers/ai-provider.telemetry';
import { AiProviderGateway } from './providers/ai-provider.gateway';
import { ReviewedHelpService } from './help/reviewed-help.service';
import { ArrivalController } from './arrival/arrival.controller';
import { ArrivalDataService } from './arrival/arrival-data.service';
import { ArrivalConfigService } from './arrival/arrival-config';
import { ArrivalQualityConfigService } from './arrival/arrival-quality-config';
import {
  ArrivalMatrixProvider,
  SINAPSE_MATRIX_QUOTA_STORE,
} from './arrival/arrival-matrix-provider';
import { createQuoteQuotaStore } from '../common/quota-window.store';
import { ArrivalOutcomeService } from './arrival/arrival-outcome.service';
import { ArrivalService } from './arrival/arrival.service';

/**
 * CoreAI (Fase 6): retrieval de evidência do spine + reasoning + guard da
 * hierarquia da verdade + log de decisão. A chamada a um LLM (Claude) é o
 * último passo plugável; a saída dele passaria pelo mesmo guard.
 * Fase 7.5 (learning): o feedback humano vira memória por filial e re-calibra
 * os briefings seguintes (re-ranking + contexto de prompt), sempre auditável.
 * Fase 8-A (memória temporal): PatternService destila o histórico em perfil
 * operacional (AiInsight) e ForecastService antecipa a ocupação (AiForecast);
 * PatternMonitor mantém ambos vivos — tudo determinístico, sem LLM.
 */
@Module({
  imports: [
    AuthModule,
    KitchenModule,
    TablesModule,
    BillsModule,
    UsersModule,
    OperationalAlertsModule,
    CommercialModule,
    ProductsModule,
    InventoryModule,
    FeatureFlagsModule,
    // Dinheiro da Sinapse = o mesmo calculo da tela de Relatorios.
    ReportsModule,
    // Acoes confirmadas (AI_MODE=confirm) usam os servicos das telas.
    CategoriesModule,
    SettingsModule,
    // Emissao dos eventos de revisao da Sinapse (ai.*) sem o ciclo
    // Users -> RealtimeGateway -> Users; ver common/ai-revision-events.ts.
    RealtimeCoreModule,
  ],
  /*
   * SINAPSE CHEGADA (26/09/2026): `ArrivalController` mora aqui, e nao em
   * `DeliveryModule`, porque le o nucleo puro de core-ai/routing e
   * core-ai/arrival e so precisa do Prisma (global) — importar Delivery ou
   * Kitchen para reaproveitar um select criaria ciclo por nada. Rollback:
   * remover as tres linhas `Arrival*` deste modulo (ou deixar
   * `SINAPSE_ARRIVAL_MODE` em OBSERVE, que so registra).
   */
  controllers: [AiController, ArrivalController, RestaurantMemoryController],
  providers: [
    ReleaseCapabilityGuard,
    ArrivalDataService,
    ArrivalService,
    ArrivalConfigService,
    ArrivalQualityConfigService,
    // 8.8: o resultado das sugestoes de saida (quarto subciclo do runner de
    // resultados e o resumo da filial).
    ArrivalOutcomeService,
    // 8.6: a matriz do roteirizador, com o MESMO contador atomico da cota de
    // cotacao (Redis do parque; memoria sem REDIS_URL). Desligada por padrao.
    ArrivalMatrixProvider,
    {
      provide: SINAPSE_MATRIX_QUOTA_STORE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => createQuoteQuotaStore(config),
    },
    LeaderLockService,
    CostGuardService,
    AiUsageQuotaService,
    OpenAiResponsesAdapter,
    AnthropicMessagesAdapter,
    ProviderRouterService,
    AiProviderTelemetry,
    AiProviderGateway,
    ReviewedHelpService,
    EvidenceService,
    AssistantService,
    ProviderComposer,
    FeedbackService,
    LearningService,
    BanditService,
    ObservationalAssociationService,
    PatternService,
    ForecastService,
    ForecastAccuracyService,
    PatternMonitor,
    PatternCycleService,
    OutcomeService,
    OutcomeMonitor,
    OutcomeEvaluationRunner,
    ActionService,
    AutopilotService,
    ChatConversationService,
    ChatSummaryService,
    ChatAttachmentsService,
    RestaurantMemoryService,
    ChatDistributedAdmissionService,
    ChatExecutionGovernorService,
    AssistantChatService,
    ChatActionService,
    ChatActionAccessGuard,
    AgentsService,
    CouncilService,
    MenuIntelService,
    DemandService,
    CrmService,
    DailySummaryService,
    BenchmarkService,
    EpisodeService,
    CalibrationService,
    ConsolidationService,
    ConsolidationMonitor,
    ConsolidationCycleService,
    InitiativeService,
    InitiativeMonitor,
    EventCognitionService,
    InterventionExposureService,
    LaborService,
    EconomicsService,
    AutonomyService,
  ],
  exports: [
    AiProviderGateway,
    ReleaseCapabilityGuard,
    AssistantService,
    FeedbackService,
    LearningService,
    BanditService,
    ObservationalAssociationService,
    PatternService,
    ForecastService,
    ForecastAccuracyService,
    PatternCycleService,
    OutcomeService,
    OutcomeEvaluationRunner,
    AutopilotService,
    AgentsService,
    CouncilService,
    MenuIntelService,
    DemandService,
    DailySummaryService,
    BenchmarkService,
    EpisodeService,
    CalibrationService,
    ConsolidationService,
    ConsolidationCycleService,
    InitiativeService,
    EconomicsService,
    AutonomyService,
  ],
})
export class CoreAiModule {}
