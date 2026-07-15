import { Module } from '@nestjs/common';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { CommercialModule } from '../commercial/commercial.module';
import { OnboardingController } from './onboarding.controller';
import { OnboardingPlatformController } from './onboarding-platform.controller';
import { OnboardingService } from './onboarding.service';

@Module({
  imports: [CommercialModule],
  controllers: [OnboardingController, OnboardingPlatformController],
  providers: [SuperAdminGuard, OnboardingService],
  exports: [OnboardingService],
})
export class OnboardingModule {}
