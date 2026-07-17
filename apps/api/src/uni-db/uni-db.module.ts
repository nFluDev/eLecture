import { Global, Module } from '@nestjs/common';
import { CryptoService } from '../crypto/crypto.service';
import { UniDbController } from './uni-db.controller';
import { UniDbService } from './uni-db.service';

@Global()
@Module({
  controllers: [UniDbController],
  providers: [UniDbService, CryptoService],
  exports: [UniDbService, CryptoService],
})
export class UniDbModule {}
