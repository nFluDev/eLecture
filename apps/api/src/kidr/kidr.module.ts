import { Module } from '@nestjs/common';
import { GroqService } from '../ai/groq.service';
import { KidrController } from './kidr.controller';
import { KidrReportsController } from './kidr-reports.controller';
import { KidrReportsService } from './kidr-reports.service';
import { KidrEntitlementGuard, KidrService } from './kidr.service';

@Module({
  controllers: [KidrReportsController, KidrController],
  providers: [KidrService, KidrEntitlementGuard, GroqService, KidrReportsService],
  exports: [KidrService, GroqService],
})
export class KidrModule {}
