import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CoreAiModule } from '../core-ai/core-ai.module';
import { PublicMenuService } from '../public-store/public-menu.service';
import { MarketingAiService } from './marketing-ai.service';
import { MarketingContextService } from './marketing-context.service';
import { MarketingController } from './marketing.controller';
import { MarketingService } from './marketing.service';

@Module({
  imports: [AuthModule, CoreAiModule],
  controllers: [MarketingController],
  providers: [
    PublicMenuService,
    MarketingContextService,
    MarketingAiService,
    MarketingService,
  ],
})
export class MarketingModule {}
