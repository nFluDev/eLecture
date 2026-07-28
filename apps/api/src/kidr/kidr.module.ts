import { Module } from '@nestjs/common';
import { AiService } from '../ai/ai.service';
import { KidrController } from './kidr.controller';
import { KidrReportsController } from './kidr-reports.controller';
import { KidrReportsService } from './kidr-reports.service';
import { KidrEntitlementGuard, KidrService } from './kidr.service';

@Module({
  controllers: [KidrReportsController, KidrController],
  providers: [KidrService, KidrEntitlementGuard, AiService, KidrReportsService],
  exports: [KidrService, AiService],
})
export class KidrModule {}
