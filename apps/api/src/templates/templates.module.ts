import { Module } from '@nestjs/common';
import { DataController } from '../data/data.controller';
import { QueryService } from '../data/query.service';
import { TemplateSeederService } from './template-seeder.service';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';

@Module({
  controllers: [TemplatesController, DataController],
  providers: [TemplatesService, QueryService, TemplateSeederService],
  exports: [QueryService, TemplateSeederService],
})
export class TemplatesModule {}
