import { Module } from '@nestjs/common';
import { TemplatesModule } from '../templates/templates.module';
import { ImportController } from './import.controller';
import { ImportService } from './import.service';

@Module({
  imports: [TemplatesModule],
  controllers: [ImportController],
  providers: [ImportService],
})
export class ImportModule {}
