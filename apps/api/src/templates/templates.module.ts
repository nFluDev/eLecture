import { Module } from '@nestjs/common';
import { DataController } from '../data/data.controller';
import { QueryService } from '../data/query.service';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';

@Module({
  controllers: [TemplatesController, DataController],
  providers: [TemplatesService, QueryService],
  exports: [QueryService],
})
export class TemplatesModule {}
