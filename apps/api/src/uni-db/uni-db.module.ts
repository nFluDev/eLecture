import { Global, Module } from '@nestjs/common';
import { CryptoService } from '../crypto/crypto.service';
import { TemplatesModule } from '../templates/templates.module';
import { UniDbController } from './uni-db.controller';
import { UniDbService } from './uni-db.service';

@Global()
@Module({
  imports: [TemplatesModule],
  controllers: [UniDbController],
  providers: [UniDbService, CryptoService],
  exports: [UniDbService, CryptoService],
})
export class UniDbModule {}
