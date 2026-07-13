import { Controller, Get } from '@nestjs/common';
import { BackgroundJobsService } from './background-jobs.service';

@Controller('health/background-jobs')
export class BackgroundJobsController {
  constructor(private readonly backgroundJobs: BackgroundJobsService) {}

  /** Estado operacional sem URL, credencial, payload ou identificador de tenant. */
  @Get()
  status() {
    return this.backgroundJobs.status();
  }
}
