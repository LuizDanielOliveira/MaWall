import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KitchenModule } from '../kitchen/kitchen.module';
import { AiController } from './ai.controller';
import { EvidenceService } from './retrieval/evidence.service';
import { AssistantService } from './reasoning/assistant.service';
import { AnthropicComposer } from './reasoning/anthropic-composer';
import { FeedbackService } from './feedback/feedback.service';

/**
 * CoreAI (Fase 6): retrieval de evidência do spine + reasoning + guard da
 * hierarquia da verdade + log de decisão. A chamada a um LLM (Claude) é o
 * último passo plugável; a saída dele passaria pelo mesmo guard.
 */
@Module({
  imports: [AuthModule, KitchenModule],
  controllers: [AiController],
  providers: [EvidenceService, AssistantService, AnthropicComposer, FeedbackService],
  exports: [AssistantService, FeedbackService],
})
export class CoreAiModule {}
