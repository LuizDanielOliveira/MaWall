import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KitchenModule } from '../kitchen/kitchen.module';
import { AiController } from './ai.controller';
import { EvidenceService } from './retrieval/evidence.service';
import { AssistantService } from './reasoning/assistant.service';
import { AnthropicComposer } from './reasoning/anthropic-composer';
import { FeedbackService } from './feedback/feedback.service';
import { LearningService } from './learning/learning.service';

/**
 * CoreAI (Fase 6): retrieval de evidência do spine + reasoning + guard da
 * hierarquia da verdade + log de decisão. A chamada a um LLM (Claude) é o
 * último passo plugável; a saída dele passaria pelo mesmo guard.
 * Fase 7.5 (learning): o feedback humano vira memória por filial e re-calibra
 * os briefings seguintes (re-ranking + contexto de prompt), sempre auditável.
 */
@Module({
  imports: [AuthModule, KitchenModule],
  controllers: [AiController],
  providers: [
    EvidenceService,
    AssistantService,
    AnthropicComposer,
    FeedbackService,
    LearningService,
  ],
  exports: [AssistantService, FeedbackService, LearningService],
})
export class CoreAiModule {}
