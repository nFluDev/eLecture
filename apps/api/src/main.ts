import 'reflect-metadata';
import { config } from './config/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import { existsSync, mkdirSync } from 'fs';
import { join, resolve } from 'path';
import { AppModule } from './app.module';
import { PrismaService } from './prisma/prisma.service';
import { attachYjsServer } from './realtime/yjs-server';
import { attachRtcServer } from './realtime/rtc-server';

async function bootstrap() {
  // Persistent dirs (Dokploy volume mounts). Never crash when a volume is
  // missing — create the path and log a warning instead (project.md §17).
  for (const dir of [config.uploadsDir, config.recordingsDir, config.tmpDir]) {
    try {
      mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn(`Dizin oluşturulamadı: ${dir}`, e);
    }
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix('api');
  // CSP kapalı: SPA'nın index.html'i satır içi tema betiği kullanır; diğer
  // güvenlik başlıkları aktif kalır.
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cookieParser());
  app.set('trust proxy', 1);
  // Static avatar serving; express.static normalizes paths (no traversal).
  app.useStaticAssets(resolve(config.uploadsDir), {
    prefix: '/uploads/',
    index: false,
    dotfiles: 'deny',
  });

  // Production: serve the built SPA from the same process (Dokploy tek servis).
  const webDist = resolve(config.webDistDir);
  if (existsSync(join(webDist, 'index.html'))) {
    app.useStaticAssets(webDist, { index: false });
    app.use((req: Request, res: Response, next: NextFunction) => {
      const path = req.path;
      const isApiLike =
        path.startsWith('/api') ||
        path.startsWith('/uploads') ||
        path.startsWith('/yjs') ||
        path.startsWith('/rtc');
      if (req.method === 'GET' && !isApiLike && !path.includes('.')) {
        res.sendFile(join(webDist, 'index.html'));
      } else {
        next();
      }
    });
    console.log(`SPA servis ediliyor: ${webDist}`);
  }
  app.enableCors({
    origin: config.corsOrigins.length > 0 ? config.corsOrigins : [config.appUrl],
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  await app.listen(config.port);

  // Raw WS servers (JWT-verified at upgrade, project.md §15).
  const prisma = app.get(PrismaService);
  attachYjsServer(app.getHttpServer(), prisma);
  attachRtcServer(app.getHttpServer(), prisma);

  console.log(`${config.appName} API hazır: http://localhost:${config.port}/api`);
}

bootstrap();
