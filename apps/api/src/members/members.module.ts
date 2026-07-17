import { Module } from '@nestjs/common';
import { JoinRequestsController } from './join-requests.controller';
import { MembersController } from './members.controller';
import { MembersService } from './members.service';

@Module({
  controllers: [MembersController, JoinRequestsController],
  providers: [MembersService],
})
export class MembersModule {}
