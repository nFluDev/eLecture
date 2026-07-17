import { Controller, Get } from '@nestjs/common';
import { config } from './config/config';

@Controller('health')
export class HealthController {
  @Get()
  health() {
    return { status: 'ok', app: config.appName, env: config.nodeEnv };
  }
}
