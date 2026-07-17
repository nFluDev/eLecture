import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { config } from './config/config';
import { AuthModule } from './auth/auth.module';
import { MailModule } from './mail/mail.module';
import { PrismaModule } from './prisma/prisma.module';
import { UniversitiesModule } from './universities/universities.module';
import { NotificationsModule } from './notifications/notifications.module';
import { MembersModule } from './members/members.module';
import { ProfileModule } from './profile/profile.module';
import { UniDbModule } from './uni-db/uni-db.module';
import { ImportModule } from './imports/import.module';
import { TemplatesModule } from './templates/templates.module';
import { KidrModule } from './kidr/kidr.module';
import { RecordingsModule } from './recordings/recordings.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      {
        ttl: config.rateLimitWindow * 1000,
        limit: config.rateLimitMax,
      },
    ]),
    PrismaModule,
    MailModule,
    AuthModule,
    UniversitiesModule,
    NotificationsModule,
    MembersModule,
    ProfileModule,
    UniDbModule,
    ImportModule,
    TemplatesModule,
    KidrModule,
    RecordingsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
